import Web3 from "web3";
import type { EncryptedLegalEnvelope, EncryptedLegalFile } from "../types/protocol";

const KEYSTORE_DB_NAME = "actechain_keystore_v1";
const KEYSTORE_STORE_NAME = "rsa_private_keys";
const KEYSTORE_DB_VERSION = 1;
const PBKDF2_ITERATIONS = 250_000;

export interface GeneratedRsaKeyPair {
  publicKeyHex: string;
  publicKeyBase64: string;
  privateKeyPkcs8Base64: string;
}

export interface EncryptedBundleResult {
  envelope: EncryptedLegalEnvelope;
  rawDekBase64: string;
}

export interface DecryptedLegalFile {
  name: string;
  mimeType: string;
  blobUrl: string;
  sha256Verified: boolean;
  sizeBytes: number;
  sha256Hex: string;
}

interface EncryptedKeyBackupPayload {
  version: "1.0";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  cipher: "AES-256-GCM";
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
  createdAt: string;
}

function requireSubtleCrypto(): SubtleCrypto {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    throw new Error(
      "Web Crypto API indisponible. Ouvrez l'application via HTTPS ou localhost."
    );
  }
  return window.crypto.subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "0x";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, "");
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Format hexadecimal invalide.");
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function sha256HexOfBuffer(buffer: ArrayBuffer): Promise<string> {
  const subtle = requireSubtleCrypto();
  const digest = await subtle.digest("SHA-256", buffer);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB est indisponible dans ce navigateur."));
      return;
    }

    const request = window.indexedDB.open(KEYSTORE_DB_NAME, KEYSTORE_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(KEYSTORE_STORE_NAME)) {
        db.createObjectStore(KEYSTORE_STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Impossible d'ouvrir le coffre IndexedDB."));
  });
}

export async function generateRsaKeyPair(): Promise<GeneratedRsaKeyPair> {
  const subtle = requireSubtleCrypto();
  const keyPair = await subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"]
  );

  const spkiBuffer = await subtle.exportKey("spki", keyPair.publicKey);
  const pkcs8Buffer = await subtle.exportKey("pkcs8", keyPair.privateKey);

  const spkiBytes = new Uint8Array(spkiBuffer);
  const pkcs8Bytes = new Uint8Array(pkcs8Buffer);

  return {
    publicKeyHex: bytesToHex(spkiBytes),
    publicKeyBase64: bytesToBase64(spkiBytes),
    privateKeyPkcs8Base64: bytesToBase64(pkcs8Bytes),
  };
}

export async function savePrivateKeyToIndexedDB(
  address: string,
  pkcs8Base64: string
): Promise<void> {
  const normalizedKey = address.trim().toLowerCase();
  if (!normalizedKey) {
    throw new Error("Adresse portefeuille requise pour enregistrer la cle privee.");
  }

  const db = await openKeystoreDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE_NAME, "readwrite");
      const store = tx.objectStore(KEYSTORE_STORE_NAME);
      store.put(pkcs8Base64, normalizedKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("Echec de l'enregistrement dans IndexedDB."));
    });
  } finally {
    db.close();
  }
}

export async function loadPrivateKeyFromIndexedDB(address: string): Promise<string | null> {
  const normalizedKey = address.trim().toLowerCase();
  if (!normalizedKey) return null;

  const db = await openKeystoreDb();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE_NAME, "readonly");
      const store = tx.objectStore(KEYSTORE_STORE_NAME);
      const req = store.get(normalizedKey);
      req.onsuccess = () => {
        resolve(typeof req.result === "string" ? req.result : null);
      };
      req.onerror = () =>
        reject(req.error ?? new Error("Echec de lecture de la cle dans IndexedDB."));
    });
  } finally {
    db.close();
  }
}

export async function hasPrivateKeyInIndexedDB(address: string): Promise<boolean> {
  try {
    const key = await loadPrivateKeyFromIndexedDB(address);
    return key !== null && key.length > 0;
  } catch {
    return false;
  }
}

export async function deletePrivateKeyFromIndexedDB(address: string): Promise<void> {
  const normalizedKey = address.trim().toLowerCase();
  if (!normalizedKey) return;

  const db = await openKeystoreDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE_NAME, "readwrite");
      const store = tx.objectStore(KEYSTORE_STORE_NAME);
      store.delete(normalizedKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("Echec de suppression de la cle dans IndexedDB."));
    });
  } finally {
    db.close();
  }
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = requireSubtleCrypto();
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    usages
  );
}

export async function exportEncryptedKeyBackup(
  pkcs8Base64: string,
  passphrase: string
): Promise<string> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error("La phrase de passe doit contenir au moins 6 caracteres.");
  }

  const subtle = requireSubtleCrypto();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await derivePassphraseKey(passphrase, salt, PBKDF2_ITERATIONS, ["encrypt"]);

  const plaintext = new TextEncoder().encode(pkcs8Base64);
  const ciphertext = await subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    aesKey,
    plaintext
  );

  const payload: EncryptedKeyBackupPayload = {
    version: "1.0",
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertext)),
    createdAt: new Date().toISOString(),
  };

  return JSON.stringify(payload, null, 2);
}

export async function importEncryptedKeyBackup(
  jsonStr: string,
  passphrase: string
): Promise<string> {
  if (!passphrase) {
    throw new Error("Phrase de passe requise pour dechiffrer la sauvegarde.");
  }

  let parsed: Partial<EncryptedKeyBackupPayload>;
  try {
    parsed = JSON.parse(jsonStr) as Partial<EncryptedKeyBackupPayload>;
  } catch {
    throw new Error("Fichier de sauvegarde JSON invalide.");
  }

  if (
    !parsed.saltBase64 ||
    !parsed.ivBase64 ||
    !parsed.ciphertextBase64 ||
    typeof parsed.iterations !== "number"
  ) {
    throw new Error("Structure de sauvegarde chiffree incomplete ou corrompue.");
  }

  const subtle = requireSubtleCrypto();
  const salt = base64ToBytes(parsed.saltBase64);
  const iv = base64ToBytes(parsed.ivBase64);
  const ciphertext = base64ToBytes(parsed.ciphertextBase64);
  const aesKey = await derivePassphraseKey(passphrase, salt, parsed.iterations, ["decrypt"]);

  let decrypted: ArrayBuffer;
  try {
    decrypted = await subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext)
    );
  } catch {
    throw new Error("Echec du dechiffrement : phrase de passe incorrecte ou fichier altere.");
  }

  const pkcs8Base64 = new TextDecoder().decode(decrypted).trim();
  // Validate that the decrypted bytes form a valid RSA-OAEP PKCS8 private key.
  const pkcs8Bytes = base64ToBytes(pkcs8Base64);
  await subtle.importKey(
    "pkcs8",
    toArrayBuffer(pkcs8Bytes),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"]
  );

  return pkcs8Base64;
}

export async function wrapDekForRecipient(
  rawDekBase64: string,
  recipientSpkiHex: string
): Promise<string> {
  const subtle = requireSubtleCrypto();
  const rawDekBytes = base64ToBytes(rawDekBase64);
  const spkiBytes = hexToBytes(recipientSpkiHex);

  const recipientPubKey = await subtle.importKey(
    "spki",
    toArrayBuffer(spkiBytes),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );

  const wrappedBuffer = await subtle.encrypt(
    { name: "RSA-OAEP" },
    recipientPubKey,
    toArrayBuffer(rawDekBytes)
  );

  return bytesToHex(new Uint8Array(wrappedBuffer));
}

export async function encryptLegalBundle(
  files: File[],
  issuerAddress: string,
  recipients: Record<string, string>
): Promise<EncryptedBundleResult> {
  if (files.length === 0) {
    throw new Error("Ajoutez au moins un document juridique au dossier chiffre.");
  }

  const subtle = requireSubtleCrypto();
  const normalizedIssuer = issuerAddress.trim().toLowerCase();

  const dek = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const rawDekBuffer = await subtle.exportKey("raw", dek);
  const rawDekBase64 = bytesToBase64(new Uint8Array(rawDekBuffer));

  const encoder = new TextEncoder();
  const encryptedFiles: EncryptedLegalFile[] = [];

  for (const file of files) {
    const plaintextBuffer = await file.arrayBuffer();
    const sha256Hex = await sha256HexOfBuffer(plaintextBuffer);
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const aad = encoder.encode(`${normalizedIssuer}|${file.name}`);

    const ciphertextBuffer = await subtle.encrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
      },
      dek,
      plaintextBuffer
    );

    encryptedFiles.push({
      name: file.name,
      mimeType: file.type || "application/octet-stream",
      ivBase64: bytesToBase64(iv),
      ciphertextBase64: bytesToBase64(new Uint8Array(ciphertextBuffer)),
      sha256Hex,
    });
  }

  const wrappedKeys: Record<string, string> = {};
  for (const [recipientAddress, spkiHex] of Object.entries(recipients)) {
    const cleanAddr = recipientAddress.trim().toLowerCase();
    if (!cleanAddr || !spkiHex || spkiHex === "0x") continue;
    wrappedKeys[cleanAddr] = await wrapDekForRecipient(rawDekBase64, spkiHex);
  }

  const documentIdBytes = window.crypto.getRandomValues(new Uint8Array(16));
  const documentId = bytesToHex(documentIdBytes).slice(2);

  const envelope: EncryptedLegalEnvelope = {
    version: "1.0",
    algorithm: "AES-256-GCM",
    keyWrapAlgorithm: "RSA-OAEP-2048-SHA256",
    issuerAddress: normalizedIssuer,
    documentId,
    createdAt: new Date().toISOString(),
    wrappedKeys,
    files: encryptedFiles,
  };

  return { envelope, rawDekBase64 };
}

function decodeWrappedKeyBytes(wrappedKeyHexOrBase64: string): Uint8Array {
  const trimmed = wrappedKeyHexOrBase64.trim();
  if (/^0x[0-9a-fA-F]+$/i.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  return base64ToBytes(trimmed);
}

export async function unwrapDekWithPrivateKey(
  wrappedKeyHexOrBase64: string,
  privateKeyPkcs8Base64: string
): Promise<string> {
  const subtle = requireSubtleCrypto();
  const pkcs8Bytes = base64ToBytes(privateKeyPkcs8Base64);

  const privateKey = await subtle.importKey(
    "pkcs8",
    toArrayBuffer(pkcs8Bytes),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"]
  );

  const wrappedKeyBytes = decodeWrappedKeyBytes(wrappedKeyHexOrBase64);
  try {
    const rawDekBuffer = await subtle.decrypt(
      { name: "RSA-OAEP" },
      privateKey,
      toArrayBuffer(wrappedKeyBytes)
    );
    return bytesToBase64(new Uint8Array(rawDekBuffer));
  } catch {
    throw new Error(
      "Impossible de dechiffrer la cle du dossier avec votre cle privee locale RSA-OAEP."
    );
  }
}

export async function decryptLegalBundle(
  envelope: EncryptedLegalEnvelope,
  wrappedKeyHexOrBase64: string,
  privateKeyPkcs8Base64: string
): Promise<DecryptedLegalFile[]> {
  const subtle = requireSubtleCrypto();
  const rawDekBase64 = await unwrapDekWithPrivateKey(
    wrappedKeyHexOrBase64,
    privateKeyPkcs8Base64
  );
  const rawDekBytes = base64ToBytes(rawDekBase64);

  const dek = await subtle.importKey(
    "raw",
    toArrayBuffer(rawDekBytes),
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );

  const encoder = new TextEncoder();
  const results: DecryptedLegalFile[] = [];

  for (const file of envelope.files) {
    const iv = base64ToBytes(file.ivBase64);
    const ciphertext = base64ToBytes(file.ciphertextBase64);

    let plaintextBuffer: ArrayBuffer;
    const primaryAad = encoder.encode(`${envelope.issuerAddress.toLowerCase()}|${file.name}`);
    try {
      plaintextBuffer = await subtle.decrypt(
        {
          name: "AES-GCM",
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(primaryAad),
        },
        dek,
        toArrayBuffer(ciphertext)
      );
    } catch {
      const fallbackAad = encoder.encode(`${envelope.issuerAddress}|${file.name}`);
      plaintextBuffer = await subtle.decrypt(
        {
          name: "AES-GCM",
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(fallbackAad),
        },
        dek,
        toArrayBuffer(ciphertext)
      );
    }

    const computedSha256 = await sha256HexOfBuffer(plaintextBuffer);
    const sha256Verified = computedSha256.toLowerCase() === file.sha256Hex.toLowerCase();
    const blob = new Blob([plaintextBuffer], {
      type: file.mimeType || "application/octet-stream",
    });

    results.push({
      name: file.name,
      mimeType: file.mimeType || "application/octet-stream",
      blobUrl: URL.createObjectURL(blob),
      sha256Verified,
      sizeBytes: plaintextBuffer.byteLength,
      sha256Hex: computedSha256,
    });
  }

  return results;
}

export async function computeSaltedIdentityHash(
  countryCode: string,
  cinNumber: string,
  notarySalt: string
): Promise<string> {
  const cleanCountry = countryCode.trim().toUpperCase();
  const cleanCin = cinNumber.trim().toUpperCase().replace(/\s+/g, "");
  const cleanSalt = notarySalt.trim();

  if (!cleanCountry || !cleanCin || !cleanSalt) {
    throw new Error("Code pays, numero CIN/passeport et sel notarial sont obligatoires.");
  }

  const canonical = `${cleanCountry}|${cleanCin}|${cleanSalt}`;
  const encoded = new TextEncoder().encode(canonical);
  const sha256Hex = await sha256HexOfBuffer(toArrayBuffer(encoded));
  return Web3.utils.keccak256(`0x${sha256Hex}`);
}

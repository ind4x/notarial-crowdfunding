import { webcrypto, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ethers } from "hardhat";

const PBKDF2_ITERATIONS = 250_000;
const subtle = webcrypto.subtle;

export interface GeneratedRsaKeyPair {
  publicKeyHex: string;
  pkcs8Base64: string;
}

export async function generateRsaOaepKeyPair(): Promise<GeneratedRsaKeyPair> {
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

  return {
    publicKeyHex: "0x" + Buffer.from(spkiBuffer).toString("hex"),
    pkcs8Base64: Buffer.from(pkcs8Buffer).toString("base64"),
  };
}

export async function exportEncryptedRsaBackup(
  pkcs8Base64: string,
  passphrase: string
): Promise<string> {
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();

  const baseKey = await subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  const aesKey = await subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );

  const ciphertext = await subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    encoder.encode(pkcs8Base64)
  );

  return (
    JSON.stringify(
      {
        version: "1.0",
        kdf: "PBKDF2-SHA256",
        iterations: PBKDF2_ITERATIONS,
        cipher: "AES-256-GCM",
        saltBase64: Buffer.from(salt).toString("base64"),
        ivBase64: Buffer.from(iv).toString("base64"),
        ciphertextBase64: Buffer.from(ciphertext).toString("base64"),
        createdAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n"
  );
}

export async function encryptMockLegalEnvelope(
  issuerAddress: string,
  documentTitle: string,
  documentBody: string,
  recipientPubKeysHex: Record<string, string>
): Promise<{
  envelope: Record<string, unknown>;
  wrappedKeys: Record<string, string>;
}> {
  const dek = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const rawDek = new Uint8Array(await subtle.exportKey("raw", dek));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const fileName = `${documentTitle.replace(/[^a-zA-Z0-9_-]+/g, "_")}.txt`;
  const plainBytes = new TextEncoder().encode(documentBody);
  const aad = new TextEncoder().encode(`${issuerAddress.toLowerCase()}|${fileName}`);
  const sha256Hex = createHash("sha256").update(plainBytes).digest("hex");

  const ciphertext = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    dek,
    plainBytes
  );

  const wrappedKeys: Record<string, string> = {};
  for (const [addr, pubHex] of Object.entries(recipientPubKeysHex)) {
    const cleanHex = pubHex.startsWith("0x") ? pubHex.slice(2) : pubHex;
    const spkiBytes = Buffer.from(cleanHex, "hex");
    const rsaPub = await subtle.importKey(
      "spki",
      spkiBytes,
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["encrypt"]
    );
    const wrapped = await subtle.encrypt({ name: "RSA-OAEP" }, rsaPub, rawDek);
    wrappedKeys[addr.toLowerCase()] = "0x" + Buffer.from(wrapped).toString("hex");
  }

  const envelope = {
    version: "1.0",
    algorithm: "AES-256-GCM",
    keyWrapAlgorithm: "RSA-OAEP-2048-SHA256",
    issuerAddress: issuerAddress.toLowerCase(),
    documentId: `doc-${Date.now()}-${sha256Hex.slice(0, 8)}`,
    createdAt: new Date().toISOString(),
    wrappedKeys,
    files: [
      {
        name: fileName,
        mimeType: "text/plain;charset=utf-8",
        ivBase64: Buffer.from(iv).toString("base64"),
        ciphertextBase64: Buffer.from(ciphertext).toString("base64"),
        sha256Hex,
      },
    ],
  };

  return { envelope, wrappedKeys };
}

export function readFrontendPinataJwt(): string {
  const envLocalPath = path.resolve(__dirname, "..", "frontend", ".env.local");
  if (!fs.existsSync(envLocalPath)) return "";
  const content = fs.readFileSync(envLocalPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("VITE_PINATA_JWT=")) {
      return line.slice("VITE_PINATA_JWT=".length).trim().replace(/^["']|["']$/g, "");
    }
  }
  return "";
}

export async function pinJsonIfPossible(obj: unknown, label: string): Promise<string> {
  const serialized = JSON.stringify(obj);
  const jwt = process.env.VITE_PINATA_JWT?.trim() || readFrontendPinataJwt();

  if (jwt) {
    try {
      const resp = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({
          pinataOptions: { cidVersion: 1 },
          pinataMetadata: { name: `actechain-seed-${label}.json` },
          pinataContent: obj,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { IpfsHash?: string };
        if (data.IpfsHash) return data.IpfsHash.trim();
      }
    } catch {
      // Fall back cleanly when offline or Pinata unreachable.
    }
  }

  const hashHex = createHash("sha256").update(serialized, "utf8").digest("hex");
  const cid = `bafylocal${hashHex.slice(0, 46)}`;
  const cacheDir = path.resolve(__dirname, "..", ".seed-keys", "local");
  fs.mkdirSync(cacheDir, { recursive: true });
  const cachePath = path.join(cacheDir, "ipfs-cache.json");
  let store: Record<string, string> = {};
  if (fs.existsSync(cachePath)) {
    try {
      store = JSON.parse(fs.readFileSync(cachePath, "utf8")) as Record<string, string>;
    } catch {
      store = {};
    }
  }
  store[cid] = serialized;
  fs.writeFileSync(cachePath, JSON.stringify(store, null, 2));
  return cid;
}

export function computeSaltedIdentityHash(
  countryCode: string,
  cinNumber: string,
  salt: string
): string {
  const normalized = `${countryCode.trim().toUpperCase()}|${cinNumber.trim().toUpperCase()}|${salt.trim()}`;
  const sha256Bytes = createHash("sha256").update(normalized, "utf8").digest();
  return ethers.keccak256(sha256Bytes);
}

export function writeSeedBackupFile(
  networkDir: "local" | "sepolia",
  filename: string,
  content: string
): string {
  const outDir = path.resolve(__dirname, "..", ".seed-keys", networkDir);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, filename);
  fs.writeFileSync(outPath, content, { mode: 0o600 });
  return outPath;
}

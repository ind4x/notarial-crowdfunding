import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  ShieldAlert,
} from "lucide-react";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import {
  decryptLegalBundle,
  loadPrivateKeyFromIndexedDB,
} from "../services/cryptoEnvelope.service";
import { fetchJsonFromIpfs } from "../services/ipfsKubo.service";
import type { EncryptedLegalEnvelope } from "../types/protocol";

export interface EncryptedDocumentViewerProps {
  legalDocCid: string;
  wrappedKeyHex: string;
  canAccess: boolean;
  onRequestAccessHint?: string;
}

interface DecryptedDocumentItem {
  name: string;
  mimeType: string;
  blobUrl: string;
  sha256Verified: boolean;
}

function isUsableWrappedKey(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== "0x";
}

function findEnvelopeWrappedKey(
  envelope: EncryptedLegalEnvelope,
  account: string | null
): string | null {
  if (!account || !envelope.wrappedKeys) return null;
  const direct = envelope.wrappedKeys[account];
  if (isUsableWrappedKey(direct)) return direct;

  const target = account.toLowerCase();
  for (const [addr, key] of Object.entries(envelope.wrappedKeys)) {
    if (addr.toLowerCase() === target && isUsableWrappedKey(key)) {
      return key;
    }
  }
  return null;
}

export function EncryptedDocumentViewer({
  legalDocCid,
  wrappedKeyHex,
  canAccess,
  onRequestAccessHint,
}: EncryptedDocumentViewerProps) {
  const { account } = useWeb3Wallet();
  const { hasLocalPrivateKey } = useIdentityAndKeys();

  const [decrypting, setDecrypting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [envelopeMeta, setEnvelopeMeta] = useState<{
    documentId: string;
    algorithm: string;
    keyWrapAlgorithm: string;
    createdAt: string;
  } | null>(null);
  const [files, setFiles] = useState<DecryptedDocumentItem[]>([]);
  const blobUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      for (const url of blobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      blobUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    for (const url of blobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    blobUrlsRef.current = [];
    setFiles([]);
    setEnvelopeMeta(null);
    setError(null);
  }, [legalDocCid, account]);

  async function handleDecrypt() {
    if (!account) {
      setError("Connectez votre portefeuille pour dechiffrer ce dossier.");
      return;
    }

    setDecrypting(true);
    setError(null);

    try {
      const envelope = await fetchJsonFromIpfs<EncryptedLegalEnvelope>(legalDocCid);
      if (!envelope) {
        throw new Error(
          "Impossible de recuperer l'enveloppe chiffree depuis IPFS Kubo ou le cache local."
        );
      }

      const effectiveWrappedKey = isUsableWrappedKey(wrappedKeyHex)
        ? wrappedKeyHex
        : findEnvelopeWrappedKey(envelope, account);

      if (!effectiveWrappedKey) {
        throw new Error(
          onRequestAccessHint ||
            "Aucune cle AES enveloppee n'est encore attribuee a votre adresse pour ce dossier."
        );
      }

      const privateKeyPkcs8 = await loadPrivateKeyFromIndexedDB(account);
      if (!privateKeyPkcs8) {
        throw new Error(
          "Votre cle privee RSA-OAEP est absente d'IndexedDB sur ce navigateur. Importez votre sauvegarde depuis Identite KYC."
        );
      }

      const decrypted: DecryptedDocumentItem[] = await decryptLegalBundle(
        envelope,
        effectiveWrappedKey,
        privateKeyPkcs8
      );

      for (const oldUrl of blobUrlsRef.current) {
        URL.revokeObjectURL(oldUrl);
      }
      blobUrlsRef.current = decrypted.map((item) => item.blobUrl);

      setEnvelopeMeta({
        documentId: envelope.documentId,
        algorithm: envelope.algorithm,
        keyWrapAlgorithm: envelope.keyWrapAlgorithm,
        createdAt: envelope.createdAt,
      });
      setFiles(decrypted);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Echec du dechiffrement local du dossier juridique."
      );
    } finally {
      setDecrypting(false);
    }
  }

  if (!legalDocCid) {
    return (
      <section className="rounded-[16px] bg-surface p-5 shadow-deed">
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          <Lock className="size-4 shrink-0" strokeWidth={1.75} />
          <span>Aucun dossier juridique chiffre n&apos;est associe a cet acte.</span>
        </div>
      </section>
    );
  }

  const isUnlocked = files.length > 0;

  return (
    <section className="rounded-[16px] bg-surface p-5 shadow-deed">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`flex size-10 shrink-0 items-center justify-center rounded-[10px] ${
              isUnlocked
                ? "bg-olive/12 text-olive"
                : "bg-surface-muted text-slate-ink"
            }`}
          >
            {isUnlocked ? (
              <LockOpen className="size-5" strokeWidth={1.75} />
            ) : (
              <Lock className="size-5" strokeWidth={1.75} />
            )}
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-ink">
              Dossier Juridique Chiffre
            </h3>
            <p className="mt-1 break-all font-mono text-xs text-ink-muted">
              CID : {legalDocCid}
            </p>
          </div>
        </div>

        {canAccess && hasLocalPrivateKey && (
          <button
            type="button"
            disabled={decrypting}
            onClick={() => void handleDecrypt()}
            className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-canvas hover:bg-ink disabled:opacity-60"
          >
            {decrypting ? (
              <>
                <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                <span>Dechiffrement en cours...</span>
              </>
            ) : (
              <>
                <KeyRound className="size-4" strokeWidth={1.75} />
                <span>
                  {isUnlocked ? "Recharger et verifier" : "Dechiffrer localement"}
                </span>
              </>
            )}
          </button>
        )}
      </div>

      {!canAccess && (
        <div className="mt-4 flex items-start gap-3 rounded-[10px] bg-canvas p-4">
          <ShieldAlert
            className="mt-0.5 size-4 shrink-0 text-sienna"
            strokeWidth={1.75}
          />
          <div className="text-sm text-ink-muted">
            <p className="font-medium text-ink">Acces restreint aux parties autorisees</p>
            <p className="mt-1 leading-relaxed">
              {onRequestAccessHint ||
                "Le dechiffrement des pieces notariales est reserve au porteur, au notaire designe et aux investisseurs detenteurs de parts disposant d'une cle enveloppee."}
            </p>
          </div>
        </div>
      )}

      {canAccess && !hasLocalPrivateKey && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-ivory/45 p-4">
          <div className="flex items-start gap-3 text-sm">
            <KeyRound
              className="mt-0.5 size-4 shrink-0 text-sienna"
              strokeWidth={1.75}
            />
            <div>
              <p className="font-medium text-ink">
                Cle privee RSA-OAEP introuvable dans ce navigateur
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Importez votre sauvegarde chiffree dans IndexedDB pour dechiffrer le
                dossier localement via Web Crypto API.
              </p>
            </div>
          </div>
          <Link
            to="/onboarding"
            className="btn-tactile inline-flex min-h-[36px] items-center rounded-[8px] bg-slate-ink px-3 py-1.5 text-xs font-medium text-canvas hover:bg-ink"
          >
            Gerer mes cles
          </Link>
        </div>
      )}

      {error && (
        <div className="mt-4 flex items-start gap-2.5 rounded-[10px] bg-carmine/10 p-3.5 text-sm text-carmine">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{error}</p>
        </div>
      )}

      {envelopeMeta && files.length > 0 && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5 text-xs text-ink-muted">
            <span>
              Enveloppe <span className="font-mono text-ink">{envelopeMeta.documentId}</span>
            </span>
            <span className="tabular">
              {envelopeMeta.algorithm} / {envelopeMeta.keyWrapAlgorithm}
            </span>
          </div>

          <ul className="space-y-2.5">
            {files.map((file) => (
              <li
                key={file.name}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-canvas p-3.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-surface text-slate-ink shadow-deed">
                    <FileText className="size-4" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {file.name}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-ink-muted">{file.mimeType}</span>
                      {file.sha256Verified ? (
                        <span className="inline-flex items-center gap-1 font-medium text-olive">
                          <CheckCircle2 className="size-3.5" strokeWidth={1.75} />
                          <span>SHA-256 verifie</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-carmine">
                          <AlertTriangle className="size-3.5" strokeWidth={1.75} />
                          <span>Integrite SHA-256 invalide</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={file.blobUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
                  >
                    <ExternalLink className="size-3.5" strokeWidth={1.75} />
                    <span>Apercu</span>
                  </a>
                  <a
                    href={file.blobUrl}
                    download={file.name}
                    className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-slate-ink px-3 py-1.5 text-xs font-medium text-canvas hover:bg-ink"
                  >
                    <Download className="size-3.5" strokeWidth={1.75} />
                    <span>Telecharger</span>
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

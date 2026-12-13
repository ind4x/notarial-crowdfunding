import { useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { decodeContractError, shortenAddress } from "../config/contracts";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import {
  exportEncryptedKeyBackup,
  generateRsaKeyPair,
  importEncryptedKeyBackup,
  loadPrivateKeyFromIndexedDB,
  savePrivateKeyToIndexedDB,
  type GeneratedRsaKeyPair,
} from "../services/cryptoEnvelope.service";
import { RoleGuard } from "../components/RoleGuard";
import { DetailPanelSkeleton } from "../components/Skeleton";
import { KycStatusPill } from "../components/StatusPill";
import { KycStatus } from "../types/protocol";

const ZERO_BYTES32 =
  "0x0000000000000000000000000000000000000000000000000000000000000000";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function formatUnixDate(timestamp: bigint): string {
  if (timestamp <= 0n) return "Non horodate";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(Number(timestamp) * 1000));
}

function getHexByteLength(hex: string | undefined): number {
  if (!hex || hex === "0x") return 0;
  const clean = hex.trim().replace(/^0x/i, "");
  return Math.floor(clean.length / 2);
}

function extractTxHash(receipt: unknown): string {
  if (
    receipt &&
    typeof receipt === "object" &&
    "transactionHash" in receipt &&
    typeof (receipt as { transactionHash?: unknown }).transactionHash === "string"
  ) {
    return (receipt as { transactionHash: string }).transactionHash;
  }
  return "";
}

function OnboardingContent() {
  const { account, getIdentityRegistry } = useWeb3Wallet();
  const {
    identity,
    kycStatus,
    isVerified,
    isIssuer,
    isInvestor,
    isNotary,
    hasLocalPrivateKey,
    loadingIdentity,
    refreshIdentity,
  } = useIdentityAndKeys();

  const [generatedPair, setGeneratedPair] =
    useState<GeneratedRsaKeyPair | null>(null);
  const [generatingKey, setGeneratingKey] = useState(false);
  const [submittingChain, setSubmittingChain] = useState(false);

  // Backup export state
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [exportPassphraseConfirm, setExportPassphraseConfirm] = useState("");
  const [exporting, setExporting] = useState(false);

  // Backup import state
  const [importJsonText, setImportJsonText] = useState("");
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importPassphrase, setImportPassphrase] = useState("");
  const [importing, setImporting] = useState(false);

  // Feedback state
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (loadingIdentity) {
    return <DetailPanelSkeleton />;
  }

  const onChainPubKeyBytes = getHexByteLength(identity?.encryptionPublicKey);
  const hasSaltedHash = Boolean(
    identity?.identityHash && identity.identityHash !== ZERO_BYTES32
  );
  const hasVerifier = Boolean(
    identity?.verifiedBy && identity.verifiedBy !== ZERO_ADDRESS
  );
  const isLockedStatus =
    kycStatus === KycStatus.SUSPENDED || kycStatus === KycStatus.REVOKED;
  const isRotationMode =
    kycStatus === KycStatus.PENDING || kycStatus === KycStatus.VERIFIED;

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleGenerateKeyPair() {
    if (!account) return;
    setGeneratingKey(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const pair = await generateRsaKeyPair();
      await savePrivateKeyToIndexedDB(account, pair.privateKeyPkcs8Base64);
      setGeneratedPair(pair);
      await refreshIdentity();
      setFeedbackSuccess(
        "Paire de cles RSA-OAEP-2048 generee et cle privee enregistree localement dans IndexedDB. Passez a l'etape 2 pour publier la cle publique on-chain."
      );
    } catch (err) {
      setFeedbackError(decodeContractError(err));
    } finally {
      setGeneratingKey(false);
    }
  }

  async function handleSubmitPublicKeyOnChain() {
    if (!account || !generatedPair) return;
    setSubmittingChain(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const registry = getIdentityRegistry(true);
      let receipt: unknown;

      if (kycStatus === KycStatus.NONE) {
        receipt = await registry.methods
          .submitIdentityRequest(generatedPair.publicKeyHex)
          .send({ from: account });
      } else {
        receipt = await registry.methods
          .updateEncryptionPublicKey(generatedPair.publicKeyHex)
          .send({ from: account });
      }

      const txHash = extractTxHash(receipt);
      await refreshIdentity();
      setFeedbackSuccess(
        kycStatus === KycStatus.NONE
          ? `Demande d'identite KYC et cle publique soumises on-chain${txHash ? ` (${shortenAddress(txHash, 10, 8)})` : ""}. Un notaire peut desormais verifier votre dossier.`
          : `Cle publique RSA-OAEP mise a jour on-chain${txHash ? ` (${shortenAddress(txHash, 10, 8)})` : ""}.`
      );
    } catch (err) {
      setFeedbackError(decodeContractError(err));
    } finally {
      setSubmittingChain(false);
    }
  }

  async function handleExportBackup(e: FormEvent) {
    e.preventDefault();
    if (!account) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (exportPassphrase.length < 6) {
      setFeedbackError(
        "La phrase de passe doit contenir au moins 6 caracteres."
      );
      return;
    }
    if (exportPassphrase !== exportPassphraseConfirm) {
      setFeedbackError(
        "La confirmation ne correspond pas a la phrase de passe saisie."
      );
      return;
    }

    setExporting(true);
    try {
      const pkcs8 = await loadPrivateKeyFromIndexedDB(account);
      if (!pkcs8) {
        throw new Error(
          "Aucune cle privee locale trouvee dans IndexedDB pour cette adresse."
        );
      }

      const backupJson = await exportEncryptedKeyBackup(pkcs8, exportPassphrase);
      const blob = new Blob([backupJson], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `actechain-rsa-backup-${account.slice(0, 10).toLowerCase()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);

      setExportPassphrase("");
      setExportPassphraseConfirm("");
      setFeedbackSuccess(
        "Sauvegarde chiffree (PBKDF2-SHA256 + AES-256-GCM) telechargee. Conservez ce fichier et sa phrase de passe hors ligne."
      );
    } catch (err) {
      setFeedbackError(
        err instanceof Error
          ? err.message
          : "Echec de l'export de la sauvegarde chiffree."
      );
    } finally {
      setExporting(false);
    }
  }

  function handleImportFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      setImportJsonText(typeof reader.result === "string" ? reader.result : "");
    };
    reader.readAsText(file);
  }

  async function handleImportBackup(e: FormEvent) {
    e.preventDefault();
    if (!account) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (!importJsonText.trim()) {
      setFeedbackError("Selectionnez un fichier JSON de sauvegarde chiffree.");
      return;
    }

    setImporting(true);
    try {
      const pkcs8 = await importEncryptedKeyBackup(
        importJsonText,
        importPassphrase
      );
      await savePrivateKeyToIndexedDB(account, pkcs8);
      await refreshIdentity();
      setImportPassphrase("");
      setImportJsonText("");
      setImportFileName(null);
      setFeedbackSuccess(
        "Cle privee RSA-OAEP dechiffree et restauree dans IndexedDB pour ce portefeuille."
      );
    } catch (err) {
      setFeedbackError(
        err instanceof Error
          ? err.message
          : "Impossible d'importer la sauvegarde chiffree."
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      {feedbackError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[14px] bg-carmine/10 p-4 text-sm text-carmine"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p className="leading-relaxed">{feedbackError}</p>
        </div>
      )}

      {feedbackSuccess && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-[14px] bg-olive/12 p-4 text-sm text-olive"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p className="leading-relaxed">{feedbackSuccess}</p>
        </div>
      )}

      {/* Current Identity & Keystore Overview */}
      <section className="rounded-[16px] bg-surface p-6 shadow-deed">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-ink/10 pb-5">
          <div>
            <h2 className="font-display text-2xl text-ink">
              Etat du dossier on-chain et du coffre local
            </h2>
            <p className="mt-1 font-mono text-xs text-ink-muted">{account}</p>
          </div>
          <div className="flex items-center gap-2.5">
            <KycStatusPill status={kycStatus} />
            <button
              type="button"
              onClick={() => void refreshIdentity()}
              className="btn-tactile inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/60"
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Roles */}
          <div className="rounded-[10px] bg-canvas p-4">
            <p className="text-xs font-medium text-ink-muted">
              Roles accredites
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {isInvestor && (
                <span className="rounded-[6px] bg-olive/12 px-2.5 py-1 text-xs font-medium text-olive">
                  Investisseur
                </span>
              )}
              {isIssuer && (
                <span className="rounded-[6px] bg-sienna/12 px-2.5 py-1 text-xs font-medium text-sienna">
                  Porteur de projet
                </span>
              )}
              {isNotary && (
                <span className="rounded-[6px] bg-slate-ink/12 px-2.5 py-1 text-xs font-medium text-slate-ink">
                  Notaire
                </span>
              )}
              {!isInvestor && !isIssuer && !isNotary && (
                <span className="text-xs text-ink-muted">
                  Aucun role attribue
                </span>
              )}
            </div>
          </div>

          {/* Local IndexedDB Key */}
          <div className="rounded-[10px] bg-canvas p-4">
            <p className="text-xs font-medium text-ink-muted">
              Cle privee locale (IndexedDB)
            </p>
            <div className="mt-2 flex items-center gap-2">
              {hasLocalPrivateKey ? (
                <>
                  <CheckCircle2
                    className="size-4 text-olive"
                    strokeWidth={1.75}
                  />
                  <span className="text-sm font-semibold text-olive">
                    Presente dans ce navigateur
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle
                    className="size-4 text-sienna"
                    strokeWidth={1.75}
                  />
                  <span className="text-sm font-semibold text-sienna">
                    Absente localement
                  </span>
                </>
              )}
            </div>
          </div>

          {/* On-chain Public Key */}
          <div className="rounded-[10px] bg-canvas p-4">
            <p className="text-xs font-medium text-ink-muted">
              Cle publique on-chain (RSA-OAEP)
            </p>
            <p className="tabular mt-2 text-sm font-semibold text-ink">
              {onChainPubKeyBytes > 0
                ? `Enregistree (${onChainPubKeyBytes} octets DER)`
                : "Non enregistree"}
            </p>
          </div>
        </div>

        {/* Salted Identity Hash & Verification metadata */}
        {hasSaltedHash && identity && (
          <div className="mt-4 space-y-2 rounded-[10px] bg-canvas p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-ink">
                Condensat d&apos;identite sale (saltedIdentityHash)
              </span>
              <button
                type="button"
                onClick={() => void handleCopy("hash", identity.identityHash)}
                className="btn-tactile inline-flex items-center gap-1 rounded-[6px] bg-surface px-2 py-1 text-[11px] font-medium text-ink shadow-deed hover:bg-surface-muted"
              >
                {copiedKey === "hash" ? (
                  <Check className="size-3 text-olive" strokeWidth={1.75} />
                ) : (
                  <Copy className="size-3" strokeWidth={1.75} />
                )}
                <span>{copiedKey === "hash" ? "Copie" : "Copier"}</span>
              </button>
            </div>
            <p className="break-all font-mono text-ink-muted">
              {identity.identityHash}
            </p>
            <div className="tabular flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-ink/8 pt-2 text-ink-muted">
              {hasVerifier && (
                <span>
                  Verifie par :{" "}
                  <span className="font-mono text-ink">
                    {shortenAddress(identity.verifiedBy)}
                  </span>
                </span>
              )}
              <span>
                Horodatage :{" "}
                <span className="text-ink">
                  {formatUnixDate(identity.updatedAt)}
                </span>
              </span>
            </div>
          </div>
        )}

        {isVerified && (
          <p className="mt-4 text-xs leading-relaxed text-olive">
            Votre identite KYC est active. Vous pouvez interagir avec les
            campagnes et le marche secondaire selon vos roles accredites.
          </p>
        )}
      </section>

      {/* Step-by-step Keypair Generation & On-Chain Registration */}
      <section className="rounded-[16px] bg-surface p-6 shadow-deed">
        <h2 className="font-display text-2xl text-ink">
          {isRotationMode
            ? "Rotation de la cle de chiffrement RSA-OAEP-2048"
            : "Enregistrement initial KYC et paire de cles"}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
          Votre cle privee est generee localement via Web Crypto API et ne
          quitte jamais ce navigateur. Seule la cle publique SPKI DER est publiee
          dans <span className="font-medium text-ink">IdentityRegistry</span>{" "}
          pour recevoir les cles AES des dossiers juridiques chiffres.
        </p>

        {isLockedStatus && (
          <div className="mt-4 flex items-start gap-3 rounded-[10px] bg-carmine/10 p-4 text-sm text-carmine">
            <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <p>
              Votre dossier est actuellement{" "}
              {kycStatus === KycStatus.SUSPENDED ? "suspendu" : "revoque"}. La
              soumission ou rotation de cle publique est verrouillee on-chain
              jusqu&apos;a intervention d&apos;un notaire.
            </p>
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Step 1 */}
          <div className="flex flex-col justify-between rounded-[10px] bg-canvas p-5">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="tabular flex size-7 items-center justify-center rounded-full bg-slate-ink text-xs font-semibold text-white">
                  1
                </span>
                <h3 className="text-sm font-semibold text-ink">
                  Generer la paire RSA-OAEP-2048
                </h3>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-ink-muted">
                Cree une paire asymetrique 2048 bits (SHA-256) et stocke la cle
                privee PKCS#8 dans IndexedDB pour l&apos;adresse connectee.
              </p>
              {hasLocalPrivateKey && !generatedPair && (
                <p className="mt-2 text-xs text-sienna">
                  Une cle privee existe deja dans IndexedDB. Exportez une
                  sauvegarde ci-dessous avant d&apos;en generer une nouvelle.
                </p>
              )}
              {generatedPair && (
                <div className="mt-3 rounded-[8px] bg-surface p-3 text-xs shadow-deed">
                  <p className="tabular font-medium text-olive">
                    Nouvelle cle prete (
                    {getHexByteLength(generatedPair.publicKeyHex)} octets DER)
                  </p>
                  <p className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                    {generatedPair.publicKeyHex}
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={generatingKey || isLockedStatus}
              aria-busy={generatingKey}
              onClick={() => void handleGenerateKeyPair()}
              className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
            >
              {generatingKey ? (
                <>
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Generation cryptographique...</span>
                </>
              ) : (
                <>
                  <KeyRound className="size-4" strokeWidth={1.75} />
                  <span>
                    {hasLocalPrivateKey
                      ? "Generer une nouvelle paire RSA"
                      : "Generer ma paire RSA-OAEP-2048"}
                  </span>
                </>
              )}
            </button>
          </div>

          {/* Step 2 */}
          <div className="flex flex-col justify-between rounded-[10px] bg-canvas p-5">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="tabular flex size-7 items-center justify-center rounded-full bg-sienna text-xs font-semibold text-white">
                  2
                </span>
                <h3 className="text-sm font-semibold text-ink">
                  {isRotationMode
                    ? "Mettre a jour la cle on-chain"
                    : "Soumettre la demande KYC on-chain"}
                </h3>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-ink-muted">
                {kycStatus === KycStatus.NONE
                  ? "Appelle submitIdentityRequest(publicKeyHex) sur IdentityRegistry. Votre dossier passe en statut PENDING pour validation par un notaire."
                  : "Appelle updateEncryptionPublicKey(publicKeyHex) sur IdentityRegistry pour remplacer votre cle publique de chiffrement."}
              </p>
              {!generatedPair && (
                <p className="mt-2 text-xs text-ink-muted">
                  Generez d&apos;abord une paire de cles a l&apos;etape 1 pour
                  activer la publication on-chain.
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={
                !generatedPair || submittingChain || isLockedStatus
              }
              aria-busy={submittingChain}
              onClick={() => void handleSubmitPublicKeyOnChain()}
              className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
            >
              {submittingChain ? (
                <>
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Transaction en cours...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="size-4" strokeWidth={1.75} />
                  <span>
                    {kycStatus === KycStatus.NONE
                      ? "Soumettre ma demande KYC"
                      : "Enregistrer la nouvelle cle publique"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Encrypted Backup Export & Import */}
      <section className="rounded-[16px] bg-surface p-6 shadow-deed">
        <h2 className="font-display text-2xl text-ink">
          Sauvegarde et restauration chiffree de la cle privee
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
          Exportez votre cle privee au format JSON chiffre (PBKDF2-SHA256{" "}
          <span className="tabular">250 000</span> iterations + AES-256-GCM) pour
          la restaurer sur un autre navigateur ou apres reinitialisation locale.
        </p>

        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
          {/* Export Backup */}
          <form
            onSubmit={handleExportBackup}
            className="flex flex-col justify-between rounded-[10px] bg-canvas p-5"
          >
            <div className="space-y-3.5">
              <div className="flex items-center gap-2">
                <Download className="size-4 text-slate-ink" strokeWidth={1.75} />
                <h3 className="text-sm font-semibold text-ink">
                  Exporter une sauvegarde chiffree
                </h3>
              </div>

              <div>
                <label
                  htmlFor="export-pass"
                  className="block text-xs font-medium text-ink"
                >
                  Phrase de passe (minimum 6 caracteres)
                </label>
                <input
                  id="export-pass"
                  type="password"
                  value={exportPassphrase}
                  onChange={(e) => setExportPassphrase(e.target.value)}
                  disabled={!hasLocalPrivateKey || exporting}
                  placeholder="Choisissez une phrase de passe robuste"
                  className="mt-1.5 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs text-ink disabled:opacity-50"
                />
              </div>

              <div>
                <label
                  htmlFor="export-pass-confirm"
                  className="block text-xs font-medium text-ink"
                >
                  Confirmer la phrase de passe
                </label>
                <input
                  id="export-pass-confirm"
                  type="password"
                  value={exportPassphraseConfirm}
                  onChange={(e) => setExportPassphraseConfirm(e.target.value)}
                  disabled={!hasLocalPrivateKey || exporting}
                  placeholder="Saisissez a nouveau la phrase de passe"
                  className="mt-1.5 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs text-ink disabled:opacity-50"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!hasLocalPrivateKey || exporting}
              aria-busy={exporting}
              className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
            >
              {exporting ? (
                <>
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Chiffrement en cours...</span>
                </>
              ) : (
                <>
                  <Download className="size-4" strokeWidth={1.75} />
                  <span>Telecharger le fichier .json chiffre</span>
                </>
              )}
            </button>
          </form>

          {/* Import Backup */}
          <form
            onSubmit={handleImportBackup}
            className="flex flex-col justify-between rounded-[10px] bg-canvas p-5"
          >
            <div className="space-y-3.5">
              <div className="flex items-center gap-2">
                <Upload className="size-4 text-sienna" strokeWidth={1.75} />
                <h3 className="text-sm font-semibold text-ink">
                  Importer une sauvegarde chiffree
                </h3>
              </div>

              <div>
                <label
                  htmlFor="import-file"
                  className="block text-xs font-medium text-ink"
                >
                  Fichier de sauvegarde JSON
                </label>
                <input
                  id="import-file"
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportFileSelected}
                  disabled={importing}
                  className="mt-1.5 block w-full text-xs text-ink-muted file:mr-3 file:rounded-[8px] file:border-0 file:bg-surface-muted file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-ink hover:file:bg-ivory/60"
                />
                {importFileName && (
                  <p className="mt-1 text-xs text-olive">
                    Fichier charge : {importFileName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="import-pass"
                  className="block text-xs font-medium text-ink"
                >
                  Phrase de passe de dechiffrement
                </label>
                <input
                  id="import-pass"
                  type="password"
                  value={importPassphrase}
                  onChange={(e) => setImportPassphrase(e.target.value)}
                  disabled={importing}
                  placeholder="Phrase de passe utilisee lors de l'export"
                  className="mt-1.5 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs text-ink"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!importJsonText.trim() || !importPassphrase || importing}
              aria-busy={importing}
              className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
            >
              {importing ? (
                <>
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Dechiffrement et verification...</span>
                </>
              ) : (
                <>
                  <Upload className="size-4" strokeWidth={1.75} />
                  <span>Restaurer dans IndexedDB</span>
                </>
              )}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}

export function OnboardingKycPage() {
  return (
    <div className="space-y-8">
      <header className="border-b border-slate-ink/10 pb-6">
        <h1 className="font-display text-3xl leading-tight text-ink sm:text-4xl">
          Identite notariale KYC et gestion des cles
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Preparez votre paire de cles RSA-OAEP-2048 pour le dechiffrement des
          actes juridiques, soumettez votre demande au registre IdentityRegistry
          et gerez vos sauvegardes chiffrees.
        </p>
      </header>

      <RoleGuard required="connected">
        <OnboardingContent />
      </RoleGuard>
    </div>
  );
}

export default OnboardingKycPage;

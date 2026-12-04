import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import Web3, { type EventLog } from "web3";
import {
  AlertTriangle,
  Ban,
  Calculator,
  CheckCircle2,
  ExternalLink,
  FileText,
  Gavel,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { EncryptedDocumentViewer } from "../components/EncryptedDocumentViewer";
import { RoleGuard } from "../components/RoleGuard";
import { DetailPanelSkeleton, TableRowSkeleton } from "../components/Skeleton";
import { CampaignStatusPill, KycStatusPill } from "../components/StatusPill";
import {
  decodeContractError,
  formatEth,
  shortenAddress,
} from "../config/contracts";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import {
  bytesToHex,
  computeSaltedIdentityHash,
} from "../services/cryptoEnvelope.service";
import { fetchJsonFromIpfs, uploadJsonToIpfs } from "../services/ipfsKubo.service";
import {
  CampaignState,
  KycStatus,
  type CampaignStateValue,
  type KycStatusValue,
  type PublicCampaignMetadata,
} from "../types/protocol";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const ROLE_MASK_INVESTOR = 1;
const ROLE_MASK_ISSUER = 2;

type NotaryTab = "kyc_queue" | "lifecycle" | "disputes";

interface RawIdentityTuple {
  status?: bigint | number | string;
  roleMask?: bigint | number | string;
  verifiedAt?: bigint | number | string;
  verifiedBy?: string;
  saltedIdentityHash?: string;
  encryptionPublicKey?: string;
  0?: bigint | number | string;
  1?: bigint | number | string;
  2?: bigint | number | string;
  3?: string;
  4?: string;
  5?: string;
}

interface RawMilestoneTuple {
  title?: string;
  percentageBps?: bigint | number | string;
  deadline?: bigint | number | string;
  rejectionCount?: bigint | number | string;
  proofCid?: string;
  0?: string;
  1?: bigint | number | string;
  2?: bigint | number | string;
  4?: bigint | number | string;
  7?: string;
}

interface RegistryAccountRow {
  address: string;
  status: KycStatusValue;
  roleMask: number;
  verifiedAt: bigint;
  saltedIdentityHash: string;
  pubKeyBytes: number;
}

interface DisputedCampaignItem {
  campaignId: bigint;
  address: string;
  title: string;
  issuer: string;
  state: CampaignStateValue;
  legalDocCid: string;
  principalEscrow: bigint;
  issuerDepositBalance: bigint;
  initialTotalShares: bigint;
  currentMilestoneIndex: number;
  milestoneTitle: string;
  milestoneDeadline: bigint;
  milestoneRejections: number;
  disputeOpenedAt: bigint;
  defaultConfirmVotes: bigint;
  reasonCid: string;
  notaryWrappedKey: string;
}

function toBigIntValue(raw: unknown): bigint {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number") return BigInt(raw);
  if (typeof raw === "string" && raw.trim().length > 0) return BigInt(raw);
  return 0n;
}

type PastEventsReader = {
  getPastEvents: (
    eventName: string,
    filter: { fromBlock: number | string; toBlock: number | string }
  ) => Promise<(string | EventLog)[]>;
};

function isEventLog(item: string | EventLog): item is EventLog {
  return typeof item !== "string" && typeof item === "object" && item !== null;
}

function toKycStatus(raw: unknown): KycStatusValue {
  const n = Number(raw ?? 0);
  if (n >= 0 && n <= 4) return n as KycStatusValue;
  return KycStatus.NONE;
}

function toCampaignState(raw: unknown): CampaignStateValue {
  const n = Number(raw ?? 0);
  if (n >= 0 && n <= 5) return n as CampaignStateValue;
  return CampaignState.Active;
}

function hexByteLength(hex: string): number {
  const clean = hex.trim().replace(/^0x/i, "");
  return clean.length / 2;
}

function formatUnixDate(ts: bigint): string {
  if (ts <= 0n) return "Non defini";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(Number(ts) * 1000));
}

function formatRoleMask(mask: number): string {
  const roles: string[] = [];
  if ((mask & ROLE_MASK_INVESTOR) !== 0) roles.push("Investisseur");
  if ((mask & ROLE_MASK_ISSUER) !== 0) roles.push("Porteur");
  return roles.length > 0 ? roles.join(" + ") : "Aucun";
}

function NotaryConsoleContent() {
  const {
    account,
    getIdentityRegistry,
    getCampaignFactory,
    getCampaignContract,
    refreshChainMeta,
  } = useWeb3Wallet();

  const [activeTab, setActiveTab] = useState<NotaryTab>("kyc_queue");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [knownAccounts, setKnownAccounts] = useState<RegistryAccountRow[]>([]);
  const [disputedCampaigns, setDisputedCampaigns] = useState<DisputedCampaignItem[]>([]);
  const [totalCampaignsCount, setTotalCampaignsCount] = useState(0);

  // Tab 1: Verification form + Salted Hash Calculator
  const [verifyAddress, setVerifyAddress] = useState("");
  const [countryCode, setCountryCode] = useState("MA");
  const [cinNumber, setCinNumber] = useState("");
  const [notarySalt, setNotarySalt] = useState("");
  const [computedHash, setComputedHash] = useState("");
  const [duplicateWalletWarning, setDuplicateWalletWarning] = useState<string | null>(
    null
  );
  const [grantInvestorRole, setGrantInvestorRole] = useState(true);
  const [grantIssuerRole, setGrantIssuerRole] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);

  // Tab 2: Lifecycle management
  const [lifecycleAddress, setLifecycleAddress] = useState("");
  const [inspectedRecord, setInspectedRecord] = useState<RegistryAccountRow | null>(null);
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [confirmRevokeChecked, setConfirmRevokeChecked] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState<
    "inspect" | "suspend" | "reactivate" | "revoke" | null
  >(null);

  // Tab 3: Dispute arbitration state per campaign address
  const [disputeDecisions, setDisputeDecisions] = useState<
    Record<
      string,
      {
        confirmDefault: boolean;
        extensionDays: string;
        resolutionCid: string;
        ordinanceNote: string;
      }
    >
  >({});
  const [publishingOrdinanceFor, setPublishingOrdinanceFor] = useState<string | null>(null);
  const [resolvingAddress, setResolvingAddress] = useState<string | null>(null);

  // Global feedback banners
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<{
    message: string;
    txHash?: string;
  } | null>(null);

  const loadConsoleData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    try {
      const registry = getIdentityRegistry(false);
      const factory = getCampaignFactory(false);

      const [reqEvents, verEvents, campaignsCountRaw] = await Promise.all([
        (registry as unknown as PastEventsReader).getPastEvents("IdentityRequested", {
          fromBlock: 0,
          toBlock: "latest",
        }),
        (registry as unknown as PastEventsReader).getPastEvents("IdentityVerified", {
          fromBlock: 0,
          toBlock: "latest",
        }),
        factory.methods.getCampaignsCount().call(),
      ]);

      const addressSet = new Set<string>();
      for (const ev of [...reqEvents, ...verEvents]) {
        if (!isEventLog(ev)) continue;
        const addr = ev.returnValues?.account;
        if (typeof addr === "string" && Web3.utils.isAddress(addr)) {
          addressSet.add(Web3.utils.toChecksumAddress(addr));
        }
      }

      const uniqueAddresses = Array.from(addressSet);
      const rows = await Promise.all(
        uniqueAddresses.map(async (addr): Promise<RegistryAccountRow> => {
          const raw = (await registry.methods
            .getIdentity(addr)
            .call()) as RawIdentityTuple;
          const pubHex = String(raw.encryptionPublicKey ?? raw[5] ?? "0x");
          return {
            address: addr,
            status: toKycStatus(raw.status ?? raw[0]),
            roleMask: Number(raw.roleMask ?? raw[1] ?? 0),
            verifiedAt: BigInt(raw.verifiedAt ?? raw[2] ?? 0),
            saltedIdentityHash: String(raw.saltedIdentityHash ?? raw[4] ?? ""),
            pubKeyBytes: hexByteLength(pubHex),
          };
        })
      );

      setKnownAccounts(rows);

      // Scan campaigns for EnLitige state
      const countNum = Number(campaignsCountRaw);
      setTotalCampaignsCount(countNum);

      const campaignAddrs =
        countNum > 0
          ? ((await factory.methods
              .getCampaignsPaginated(0, countNum)
              .call()) as string[])
          : [];

      const inspectedCampaigns = await Promise.all(
        campaignAddrs.map(async (rawAddr): Promise<DisputedCampaignItem | null> => {
          const addr = Web3.utils.toChecksumAddress(rawAddr);
          const c = getCampaignContract(addr, false);
          const stateRaw = await c.methods.state().call();
          const state = toCampaignState(stateRaw);
          if (state !== CampaignState.EnLitige) return null;

          const [
            campaignIdRaw,
            issuerRaw,
            legalDocCid,
            publicMetadataCid,
            principalEscrowRaw,
            depositBalRaw,
            totalSharesRaw,
            curIdxRaw,
            disputeOpenedAtRaw,
            defaultConfirmVotesRaw,
            notaryWrappedKey,
            disputeEvents,
          ] = await Promise.all([
            c.methods.campaignId().call(),
            c.methods.issuer().call(),
            c.methods.legalDocCid().call(),
            c.methods.publicMetadataCid().call(),
            c.methods.principalEscrow().call(),
            c.methods.issuerDepositBalance().call(),
            c.methods.initialTotalShares().call(),
            c.methods.currentMilestoneIndex().call(),
            c.methods.disputeOpenedAt().call(),
            c.methods.defaultConfirmVotes().call(),
            account ? c.methods.getWrappedDocumentKey(account).call() : Promise.resolve("0x"),
            (c as unknown as PastEventsReader).getPastEvents("DisputeInitiated", {
              fromBlock: 0,
              toBlock: "latest",
            }),
          ]);

          const curIdx = Number(curIdxRaw);
          const [rawMilestone, metadata] = await Promise.all([
            c.methods.getMilestone(curIdx).call() as Promise<RawMilestoneTuple>,
            publicMetadataCid
              ? fetchJsonFromIpfs<PublicCampaignMetadata>(String(publicMetadataCid))
              : Promise.resolve(null),
          ]);

          let latestReasonCid = "";
          for (const ev of disputeEvents) {
            if (isEventLog(ev) && ev.returnValues?.reasonCid) {
              latestReasonCid = String(ev.returnValues.reasonCid);
            }
          }

          const campaignIdVal = toBigIntValue(campaignIdRaw);

          return {
            campaignId: campaignIdVal,
            address: addr,
            title: metadata?.title || `Campagne #${campaignIdVal.toString()}`,
            issuer: Web3.utils.toChecksumAddress(String(issuerRaw)),
            state,
            legalDocCid: String(legalDocCid ?? ""),
            principalEscrow: toBigIntValue(principalEscrowRaw),
            issuerDepositBalance: toBigIntValue(depositBalRaw),
            initialTotalShares: toBigIntValue(totalSharesRaw),
            currentMilestoneIndex: curIdx,
            milestoneTitle: String(rawMilestone.title ?? rawMilestone[0] ?? `Jalon #${curIdx + 1}`),
            milestoneDeadline: toBigIntValue(rawMilestone.deadline ?? rawMilestone[2]),
            milestoneRejections: Number(rawMilestone.rejectionCount ?? rawMilestone[4] ?? 0),
            disputeOpenedAt: toBigIntValue(disputeOpenedAtRaw),
            defaultConfirmVotes: toBigIntValue(defaultConfirmVotesRaw),
            reasonCid: latestReasonCid,
            notaryWrappedKey: String(notaryWrappedKey ?? "0x"),
          };
        })
      );

      const disputes = inspectedCampaigns.filter(
        (d): d is DisputedCampaignItem => d !== null
      );
      setDisputedCampaigns(disputes);
      setDisputeDecisions((prev) => {
        const next = { ...prev };
        for (const d of disputes) {
          if (!next[d.address]) {
            next[d.address] = {
              confirmDefault: false,
              extensionDays: "14",
              resolutionCid: "",
              ordinanceNote: "",
            };
          }
        }
        return next;
      });
    } catch (err) {
      setLoadError(decodeContractError(err));
    } finally {
      setLoading(false);
    }
  }, [account, getCampaignContract, getCampaignFactory, getIdentityRegistry]);

  useEffect(() => {
    void loadConsoleData();
  }, [loadConsoleData]);

  const pendingAccounts = useMemo(
    () => knownAccounts.filter((r) => r.status === KycStatus.PENDING),
    [knownAccounts]
  );

  const managedAccounts = useMemo(
    () => knownAccounts.filter((r) => r.status !== KycStatus.PENDING && r.status !== KycStatus.NONE),
    [knownAccounts]
  );

  const selectedRoleMask =
    (grantInvestorRole ? ROLE_MASK_INVESTOR : 0) |
    (grantIssuerRole ? ROLE_MASK_ISSUER : 0);

  function handleGenerateSalt() {
    const randomBytes = window.crypto.getRandomValues(new Uint8Array(12));
    setNotarySalt(bytesToHex(randomBytes).slice(2));
  }

  async function handleComputeHash() {
    setActionError(null);
    setDuplicateWalletWarning(null);
    try {
      const hash = await computeSaltedIdentityHash(countryCode, cinNumber, notarySalt);
      setComputedHash(hash);

      const registry = getIdentityRegistry(false);
      const existing = String(
        await registry.methods.getWalletBySaltedHash(hash).call()
      );
      if (
        existing &&
        existing.toLowerCase() !== ZERO_ADDRESS &&
        existing.toLowerCase() !== verifyAddress.trim().toLowerCase()
      ) {
        setDuplicateWalletWarning(
          `Attention anti-Sybil : ce condensat d'identite est deja lie au portefeuille ${existing}.`
        );
      }
    } catch (err) {
      setActionError(decodeContractError(err));
    }
  }

  async function handleVerifyIdentity(e: FormEvent) {
    e.preventDefault();
    if (!account) return;

    const target = verifyAddress.trim();
    if (!Web3.utils.isAddress(target)) {
      setActionError("Adresse Ethereum a verifier invalide.");
      return;
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(computedHash.trim())) {
      setActionError(
        "Calculez ou renseignez un condensat sale bytes32 valide avant la verification."
      );
      return;
    }
    if (selectedRoleMask === 0) {
      setActionError(
        "Selectionnez au moins un role (INVESTOR_ROLE ou ISSUER_ROLE)."
      );
      return;
    }

    setVerifyBusy(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const checksumTarget = Web3.utils.toChecksumAddress(target);
      const registryWrite = getIdentityRegistry(true);
      const receipt = await registryWrite.methods
        .verifyIdentity(checksumTarget, computedHash.trim(), selectedRoleMask, "0x")
        .send({ from: account });

      setActionSuccess({
        message: `Identite ${shortenAddress(checksumTarget)} verifiee on-chain (${formatRoleMask(selectedRoleMask)}).`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      setVerifyAddress("");
      setCinNumber("");
      setComputedHash("");
      setDuplicateWalletWarning(null);
      await Promise.all([loadConsoleData(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleInspectLifecycleAccount(addrToInspect?: string) {
    const candidate = (addrToInspect ?? lifecycleAddress).trim();
    if (!Web3.utils.isAddress(candidate)) {
      setActionError("Adresse Ethereum invalide pour l'inspection KYC.");
      return;
    }

    setLifecycleBusy("inspect");
    setActionError(null);
    setConfirmRevokeChecked(false);

    try {
      const checksum = Web3.utils.toChecksumAddress(candidate);
      setLifecycleAddress(checksum);
      const registry = getIdentityRegistry(false);
      const raw = (await registry.methods
        .getIdentity(checksum)
        .call()) as RawIdentityTuple;
      const pubHex = String(raw.encryptionPublicKey ?? raw[5] ?? "0x");
      setInspectedRecord({
        address: checksum,
        status: toKycStatus(raw.status ?? raw[0]),
        roleMask: Number(raw.roleMask ?? raw[1] ?? 0),
        verifiedAt: BigInt(raw.verifiedAt ?? raw[2] ?? 0),
        saltedIdentityHash: String(raw.saltedIdentityHash ?? raw[4] ?? ""),
        pubKeyBytes: hexByteLength(pubHex),
      });
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setLifecycleBusy(null);
    }
  }

  async function handleLifecycleAction(action: "suspend" | "reactivate" | "revoke") {
    if (!account || !inspectedRecord) return;
    if ((action === "suspend" || action === "revoke") && !lifecycleReason.trim()) {
      setActionError("Precisez le motif notarial avant de modifier le statut KYC.");
      return;
    }
    if (action === "revoke" && !confirmRevokeChecked) {
      setActionError("Confirmez la case de revocation definitive avant de signer.");
      return;
    }

    setLifecycleBusy(action);
    setActionError(null);
    setActionSuccess(null);

    try {
      const registryWrite = getIdentityRegistry(true);
      let receipt;
      let label = "";

      if (action === "suspend") {
        receipt = await registryWrite.methods
          .suspendIdentity(inspectedRecord.address, lifecycleReason.trim())
          .send({ from: account });
        label = `Dossier KYC de ${shortenAddress(inspectedRecord.address)} suspendu.`;
      } else if (action === "reactivate") {
        receipt = await registryWrite.methods
          .reactivateIdentity(inspectedRecord.address)
          .send({ from: account });
        label = `Dossier KYC de ${shortenAddress(inspectedRecord.address)} reactive.`;
      } else {
        receipt = await registryWrite.methods
          .revokeIdentity(inspectedRecord.address, lifecycleReason.trim())
          .send({ from: account });
        label = `Dossier KYC de ${shortenAddress(inspectedRecord.address)} revoque definitivement.`;
      }

      setActionSuccess({
        message: label,
        txHash: String(receipt.transactionHash ?? ""),
      });
      setLifecycleReason("");
      setConfirmRevokeChecked(false);
      await loadConsoleData();
      await handleInspectLifecycleAccount(inspectedRecord.address);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setLifecycleBusy(null);
    }
  }

  function updateDisputeDecision(
    campaignAddr: string,
    patch: Partial<{
      confirmDefault: boolean;
      extensionDays: string;
      resolutionCid: string;
      ordinanceNote: string;
    }>
  ) {
    setDisputeDecisions((prev) => ({
      ...prev,
      [campaignAddr]: {
        confirmDefault: prev[campaignAddr]?.confirmDefault ?? false,
        extensionDays: prev[campaignAddr]?.extensionDays ?? "14",
        resolutionCid: prev[campaignAddr]?.resolutionCid ?? "",
        ordinanceNote: prev[campaignAddr]?.ordinanceNote ?? "",
        ...patch,
      },
    }));
  }

  async function handlePublishOrdinance(dispute: DisputedCampaignItem) {
    const decision = disputeDecisions[dispute.address];
    if (!decision || !decision.ordinanceNote.trim()) {
      setActionError("Redigez le texte de l'ordonnance arbitrale avant publication IPFS.");
      return;
    }

    setPublishingOrdinanceFor(dispute.address);
    setActionError(null);

    try {
      const payload = {
        type: "NotarialArbitrationOrdinance",
        campaignAddress: dispute.address,
        campaignId: dispute.campaignId.toString(),
        milestoneIndex: dispute.currentMilestoneIndex,
        notary: account,
        decision: decision.confirmDefault ? "CONFIRM_DEFAULT" : "GRANT_EXTENSION",
        extensionDays: decision.confirmDefault ? 0 : Number(decision.extensionDays),
        rationale: decision.ordinanceNote.trim(),
        issuedAt: new Date().toISOString(),
      };
      const cid = await uploadJsonToIpfs(payload);
      updateDisputeDecision(dispute.address, { resolutionCid: cid });
      setActionSuccess({
        message: `Ordonnance arbitrale publiee sur IPFS (${cid}).`,
      });
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setPublishingOrdinanceFor(null);
    }
  }

  async function handleResolveDispute(dispute: DisputedCampaignItem) {
    if (!account) return;
    const decision = disputeDecisions[dispute.address];
    if (!decision) return;

    const extDays = Number(decision.extensionDays);
    if (!decision.confirmDefault && (!Number.isFinite(extDays) || extDays <= 0)) {
      setActionError("La duree de prolongation doit etre superieure a 0 jour.");
      return;
    }

    setResolvingAddress(dispute.address);
    setActionError(null);
    setActionSuccess(null);

    try {
      const extensionSec = decision.confirmDefault
        ? "0"
        : (BigInt(Math.round(extDays)) * 86_400n).toString();

      const contractWrite = getCampaignContract(dispute.address, true);
      const receipt = await contractWrite.methods
        .resolveDispute(
          decision.confirmDefault,
          extensionSec,
          decision.resolutionCid.trim()
        )
        .send({ from: account });

      setActionSuccess({
        message: decision.confirmDefault
          ? `Defaut confirme sur ${dispute.title}. La caution et le principal sont affectes au remboursement pro-rata.`
          : `Prolongation de ${extDays} jours accordee sur ${dispute.title}. La campagne reprend son execution.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadConsoleData(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setResolvingAddress(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink sm:text-4xl">
            Console Notariale
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            Accreditation KYC avec empreinte salee anti-Sybil, gestion du cycle de vie des
            identites et arbitrage des campagnes en litige.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadConsoleData()}
          className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-surface px-3.5 py-2 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
          <span>Synchroniser le registre</span>
        </button>
      </div>

      {/* Metrics & Navigation Tabs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          {
            id: "kyc_queue" as NotaryTab,
            title: "File KYC & Verification",
            count: pendingAccounts.length,
            detail: "demandes en attente",
            icon: UserCheck,
          },
          {
            id: "lifecycle" as NotaryTab,
            title: "Cycle de vie KYC",
            count: managedAccounts.length,
            detail: "dossiers actifs / archives",
            icon: ShieldCheck,
          },
          {
            id: "disputes" as NotaryTab,
            title: "Arbitrage des litiges",
            count: disputedCampaigns.length,
            detail: `en litige sur ${totalCampaignsCount} campagnes`,
            icon: Gavel,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setActionError(null);
              }}
              className={`rounded-[16px] p-4 text-left transition-shadow ${
                active
                  ? "bg-surface shadow-deed-hover ring-1 ring-sienna/40"
                  : "bg-surface shadow-deed hover:shadow-deed-hover"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-ink">
                  <Icon
                    className={`size-4 ${active ? "text-sienna" : "text-slate-ink"}`}
                    strokeWidth={1.75}
                  />
                  <span>{tab.title}</span>
                </span>
                <span
                  className={`tabular rounded-full px-2 py-0.5 text-xs font-semibold ${
                    tab.id === "disputes" && tab.count > 0
                      ? "bg-carmine/12 text-carmine"
                      : active
                        ? "bg-ivory/70 text-sienna"
                        : "bg-surface-muted text-ink-muted"
                  }`}
                >
                  {tab.count}
                </span>
              </div>
              <p className="tabular mt-2 text-xs text-ink-muted">{tab.detail}</p>
            </button>
          );
        })}
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[16px] bg-carmine/10 p-4 text-sm text-carmine"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{loadError}</p>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[16px] bg-carmine/10 p-4 text-sm text-carmine"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{actionError}</p>
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-[16px] bg-olive/12 p-4 text-sm text-olive">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <div className="min-w-0">
              <p className="font-medium text-ink">{actionSuccess.message}</p>
              {actionSuccess.txHash && (
                <p className="mt-1 break-all font-mono text-xs text-ink-muted">
                  Tx : {actionSuccess.txHash}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: KYC QUEUE & VERIFICATION */}
      {activeTab === "kyc_queue" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Pending Queue */}
          <section className="rounded-[16px] bg-surface p-5 shadow-deed lg:col-span-5">
            <h2 className="font-display text-2xl text-ink">
              Demandes en attente (IdentityRequested)
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              Portefeuilles ayant soumis leur cle publique RSA-OAEP on-chain.
            </p>

            {loading ? (
              <div className="mt-4">
                <DetailPanelSkeleton />
              </div>
            ) : pendingAccounts.length === 0 ? (
              <div className="mt-4 rounded-[10px] bg-canvas p-4 text-xs text-ink-muted">
                Aucune demande KYC en attente dans les journaux d&apos;evenements. Vous pouvez
                saisir une adresse manuellement dans le formulaire de verification.
              </div>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {pendingAccounts.map((row) => {
                  const selected =
                    verifyAddress.trim().toLowerCase() === row.address.toLowerCase();
                  return (
                    <li
                      key={row.address}
                      className={`rounded-[10px] p-3.5 transition-colors ${
                        selected
                          ? "bg-ivory/45 ring-1 ring-sienna/45"
                          : "bg-canvas hover:bg-surface-muted/70"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium text-ink">
                          {row.address}
                        </span>
                        <KycStatusPill status={row.status} />
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                        <span className="tabular text-ink-muted">
                          Cle RSA SPKI : {row.pubKeyBytes} octets
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setVerifyAddress(row.address);
                            setDuplicateWalletWarning(null);
                          }}
                          className="btn-tactile rounded-[8px] bg-slate-ink px-2.5 py-1 text-xs font-medium text-white hover:bg-ink"
                        >
                          Selectionner
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Verification Form + Salted Identity Hash Calculator */}
          <section className="rounded-[16px] bg-surface p-5 shadow-deed lg:col-span-7">
            <h2 className="font-display text-2xl text-ink">
              Verification d&apos;identite et calculateur sale
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              Le condensat keccak256(SHA-256(pays | CIN | sel)) est calcule localement.
              Aucune donnee d&apos;etat civil n&apos;est inscrite sur la blockchain.
            </p>

            {/* Local Salted Hash Calculator */}
            <div className="mt-4 rounded-[12px] bg-canvas p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Calculator className="size-4 text-sienna" strokeWidth={1.75} />
                  <span>Calculateur de condensat sale</span>
                </span>
                <button
                  type="button"
                  onClick={handleGenerateSalt}
                  className="btn-tactile inline-flex items-center gap-1 rounded-[8px] bg-surface px-2.5 py-1 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
                >
                  <Sparkles className="size-3.5 text-sienna" strokeWidth={1.75} />
                  <span>Generer un sel</span>
                </button>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="kyc-country"
                    className="block text-xs font-medium text-ink-muted"
                  >
                    Code pays (ISO)
                  </label>
                  <input
                    id="kyc-country"
                    type="text"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    placeholder="MA"
                    className="mt-1 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs uppercase text-ink"
                  />
                </div>
                <div>
                  <label
                    htmlFor="kyc-cin"
                    className="block text-xs font-medium text-ink-muted"
                  >
                    CIN / Passeport
                  </label>
                  <input
                    id="kyc-cin"
                    type="text"
                    value={cinNumber}
                    onChange={(e) => setCinNumber(e.target.value)}
                    placeholder="Ex. CD458920"
                    className="mt-1 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs uppercase text-ink"
                  />
                </div>
                <div>
                  <label
                    htmlFor="kyc-salt"
                    className="block text-xs font-medium text-ink-muted"
                  >
                    Sel notarial secret
                  </label>
                  <input
                    id="kyc-salt"
                    type="text"
                    value={notarySalt}
                    onChange={(e) => setNotarySalt(e.target.value)}
                    placeholder="Sel aleatoire"
                    className="mt-1 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 font-mono text-xs text-ink"
                  />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handleComputeHash()}
                  className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-ivory/75 px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-ivory"
                >
                  <Calculator className="size-3.5 text-sienna" strokeWidth={1.75} />
                  <span>Calculer le condensat sale</span>
                </button>
                <span className="text-[11px] text-ink-muted">
                  Controle d&apos;unicite on-chain automatique
                </span>
              </div>
            </div>

            <form onSubmit={(e) => void handleVerifyIdentity(e)} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="verify-wallet-addr"
                  className="block text-xs font-semibold text-ink"
                >
                  Portefeuille a verifier
                </label>
                <input
                  id="verify-wallet-addr"
                  type="text"
                  required
                  value={verifyAddress}
                  onChange={(e) => setVerifyAddress(e.target.value)}
                  placeholder="0x..."
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-sm text-ink"
                />
              </div>

              <div>
                <label
                  htmlFor="verify-salted-hash"
                  className="block text-xs font-semibold text-ink"
                >
                  Empreinte salee bytes32 (saltedIdentityHash)
                </label>
                <input
                  id="verify-salted-hash"
                  type="text"
                  required
                  value={computedHash}
                  onChange={(e) => setComputedHash(e.target.value)}
                  placeholder="0x..."
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-xs text-ink"
                />
                {duplicateWalletWarning && (
                  <p className="mt-1.5 rounded-[8px] bg-carmine/10 px-3 py-2 text-xs text-carmine">
                    {duplicateWalletWarning}
                  </p>
                )}
              </div>

              <fieldset className="rounded-[10px] bg-canvas p-3.5">
                <legend className="text-xs font-semibold text-ink">
                  Roles protocolaires attribues (roleMask = {selectedRoleMask})
                </legend>
                <div className="mt-2.5 flex flex-wrap gap-5 text-sm">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-ink">
                    <input
                      type="checkbox"
                      checked={grantInvestorRole}
                      onChange={(e) => setGrantInvestorRole(e.target.checked)}
                      className="size-4 accent-slate-ink"
                    />
                    <span>INVESTOR_ROLE (bit 1)</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-ink">
                    <input
                      type="checkbox"
                      checked={grantIssuerRole}
                      onChange={(e) => setGrantIssuerRole(e.target.checked)}
                      className="size-4 accent-slate-ink"
                    />
                    <span>ISSUER_ROLE (bit 2)</span>
                  </label>
                </div>
              </fieldset>

              <button
                type="submit"
                disabled={verifyBusy || selectedRoleMask === 0 || Boolean(duplicateWalletWarning)}
                aria-busy={verifyBusy}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-5 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                {verifyBusy ? (
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <UserCheck className="size-4" strokeWidth={1.75} />
                )}
                <span>Verifier et accrediter sur IdentityRegistry</span>
              </button>
            </form>
          </section>
        </div>
      )}

      {/* TAB 2: KYC LIFECYCLE MANAGEMENT */}
      {activeTab === "lifecycle" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-[16px] bg-surface p-5 shadow-deed lg:col-span-7">
            <h2 className="font-display text-2xl text-ink">
              Registre des identites verifiees
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              Selectionnez un dossier pour le suspendre temporairement, le reactiver ou le
              revoquer definitivement.
            </p>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-ink/10 font-semibold text-ink-muted">
                    <th className="px-2.5 py-2">Adresse</th>
                    <th className="px-2.5 py-2">Statut</th>
                    <th className="px-2.5 py-2">Roles</th>
                    <th className="px-2.5 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <>
                      <TableRowSkeleton columns={4} />
                      <TableRowSkeleton columns={4} />
                    </>
                  ) : managedAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-8 text-center text-ink-muted">
                        Aucune identite verifiee enregistree pour le moment.
                      </td>
                    </tr>
                  ) : (
                    managedAccounts.map((row) => (
                      <tr
                        key={row.address}
                        className="border-b border-slate-ink/8 last:border-b-0"
                      >
                        <td className="px-2.5 py-3 font-mono text-ink">
                          {shortenAddress(row.address)}
                        </td>
                        <td className="px-2.5 py-3">
                          <KycStatusPill status={row.status} />
                        </td>
                        <td className="px-2.5 py-3 text-ink-muted">
                          {formatRoleMask(row.roleMask)}
                        </td>
                        <td className="px-2.5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleInspectLifecycleAccount(row.address)}
                            className="btn-tactile rounded-[8px] bg-surface-muted px-2.5 py-1 font-medium text-ink hover:bg-ivory/60"
                          >
                            Gerer
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-[16px] bg-surface p-5 shadow-deed lg:col-span-5">
            <h2 className="font-display text-2xl text-ink">
              Operations sur un dossier KYC
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              Inspectez n&apos;importe quelle adresse Ethereum pour appliquer une decision
              notariale.
            </p>

            <div className="mt-4 flex gap-2">
              <input
                type="text"
                value={lifecycleAddress}
                onChange={(e) => setLifecycleAddress(e.target.value)}
                placeholder="0x..."
                className="flex-1 rounded-[10px] border border-slate-ink/15 bg-canvas px-3 py-2 font-mono text-xs text-ink"
              />
              <button
                type="button"
                disabled={lifecycleBusy === "inspect"}
                onClick={() => void handleInspectLifecycleAccount()}
                className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-slate-ink px-3.5 py-2 text-xs font-medium text-white hover:bg-ink"
              >
                {lifecycleBusy === "inspect" ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Search className="size-3.5" strokeWidth={1.75} />
                )}
                <span>Inspecter</span>
              </button>
            </div>

            {inspectedRecord && (
              <div className="mt-4 space-y-4">
                <div className="rounded-[10px] bg-canvas p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-ink">
                      {shortenAddress(inspectedRecord.address)}
                    </span>
                    <KycStatusPill status={inspectedRecord.status} />
                  </div>
                  <p className="mt-2 text-ink-muted">
                    Roles : <span className="text-ink">{formatRoleMask(inspectedRecord.roleMask)}</span>
                  </p>
                  <p className="tabular mt-1 text-ink-muted">
                    Verifie le : {formatUnixDate(inspectedRecord.verifiedAt)}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="lifecycle-reason"
                    className="block text-xs font-semibold text-ink"
                  >
                    Motif notarial (requis pour suspension ou revocation)
                  </label>
                  <input
                    id="lifecycle-reason"
                    type="text"
                    value={lifecycleReason}
                    onChange={(e) => setLifecycleReason(e.target.value)}
                    placeholder="Ex. Piece d'identite expiree ou signalement conformite"
                    className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3 py-2 text-xs text-ink"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={
                      inspectedRecord.status !== KycStatus.VERIFIED ||
                      lifecycleBusy !== null
                    }
                    aria-busy={lifecycleBusy === "suspend"}
                    onClick={() => void handleLifecycleAction("suspend")}
                    className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] bg-ivory/80 px-3.5 py-2 text-xs font-semibold text-sienna hover:bg-ivory disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {lifecycleBusy === "suspend" ? (
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <PauseCircle className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span>Suspendre</span>
                  </button>

                  <button
                    type="button"
                    disabled={
                      inspectedRecord.status !== KycStatus.SUSPENDED ||
                      lifecycleBusy !== null
                    }
                    aria-busy={lifecycleBusy === "reactivate"}
                    onClick={() => void handleLifecycleAction("reactivate")}
                    className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] bg-olive/15 px-3.5 py-2 text-xs font-semibold text-olive hover:bg-olive/25 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {lifecycleBusy === "reactivate" ? (
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <PlayCircle className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span>Reactiver</span>
                  </button>
                </div>

                {inspectedRecord.status !== KycStatus.NONE &&
                  inspectedRecord.status !== KycStatus.REVOKED && (
                    <div className="rounded-[10px] bg-carmine/8 p-3.5">
                      <label className="flex cursor-pointer items-start gap-2 text-xs text-carmine">
                        <input
                          type="checkbox"
                          checked={confirmRevokeChecked}
                          onChange={(e) => setConfirmRevokeChecked(e.target.checked)}
                          className="mt-0.5 size-4 accent-carmine"
                        />
                        <span>
                          Je confirme la revocation definitive de ce portefeuille (les roles
                          ISSUER et INVESTOR seront retires de maniere irreversible).
                        </span>
                      </label>
                      <button
                        type="button"
                        disabled={!confirmRevokeChecked || lifecycleBusy !== null}
                        aria-busy={lifecycleBusy === "revoke"}
                        onClick={() => void handleLifecycleAction("revoke")}
                        className="btn-tactile mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-carmine px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {lifecycleBusy === "revoke" ? (
                          <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <Ban className="size-3.5" strokeWidth={1.75} />
                        )}
                        <span>Revoquer definitivement</span>
                      </button>
                    </div>
                  )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: DISPUTE ARBITRATION */}
      {activeTab === "disputes" && (
        <section className="space-y-5">
          {loading ? (
            <DetailPanelSkeleton />
          ) : disputedCampaigns.length === 0 ? (
            <div className="rounded-[16px] bg-surface p-8 text-center shadow-deed">
              <Scale className="mx-auto size-8 text-olive" strokeWidth={1.75} />
              <h2 className="mt-3 font-display text-2xl text-ink">
                Aucun litige ouvert
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Aucune des {totalCampaignsCount} campagnes enregistrees sur CampaignFactory
                n&apos;est actuellement en etat En litige.
              </p>
            </div>
          ) : (
            disputedCampaigns.map((dispute) => {
              const decision = disputeDecisions[dispute.address] ?? {
                confirmDefault: false,
                extensionDays: "14",
                resolutionCid: "",
                ordinanceNote: "",
              };
              const slashPoolWei =
                dispute.principalEscrow + dispute.issuerDepositBalance;
              const isBusy = resolvingAddress === dispute.address;

              return (
                <article
                  key={dispute.address}
                  className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CampaignStatusPill state={dispute.state} />
                        <span className="tabular text-xs text-ink-muted">
                          Campagne #{dispute.campaignId.toString()} — Jalon #
                          {dispute.currentMilestoneIndex + 1}
                        </span>
                      </div>
                      <h2 className="mt-2 font-display text-2xl text-ink">
                        {dispute.title}
                      </h2>
                      <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">
                        Contrat : {dispute.address} | Porteur :{" "}
                        {shortenAddress(dispute.issuer)}
                      </p>
                    </div>

                    <Link
                      to={`/campaigns/${dispute.address}`}
                      className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/50"
                    >
                      <ExternalLink className="size-3.5" strokeWidth={1.75} />
                      <span>Voir la campagne</span>
                    </Link>
                  </div>

                  {/* Dispute facts */}
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-[10px] bg-canvas p-3.5">
                      <p className="text-xs text-ink-muted">Jalon conteste</p>
                      <p className="mt-1 text-sm font-semibold text-ink">
                        {dispute.milestoneTitle}
                      </p>
                      <p className="tabular mt-0.5 text-xs text-carmine">
                        Rejets : {dispute.milestoneRejections}
                      </p>
                    </div>

                    <div className="rounded-[10px] bg-canvas p-3.5">
                      <p className="text-xs text-ink-muted">Ouverture du litige</p>
                      <p className="tabular mt-1 text-sm font-semibold text-ink">
                        {formatUnixDate(dispute.disputeOpenedAt)}
                      </p>
                      <p className="tabular mt-0.5 text-xs text-ink-muted">
                        Echeance jalon : {formatUnixDate(dispute.milestoneDeadline)}
                      </p>
                    </div>

                    <div className="rounded-[10px] bg-canvas p-3.5">
                      <p className="text-xs text-ink-muted">Fonds de defaut potentiel</p>
                      <p className="tabular mt-1 text-sm font-semibold text-carmine">
                        {formatEth(slashPoolWei, 4)} ETH
                      </p>
                      <p className="tabular mt-0.5 text-xs text-ink-muted">
                        Principal {formatEth(dispute.principalEscrow, 3)} + Caution{" "}
                        {formatEth(dispute.issuerDepositBalance, 3)}
                      </p>
                    </div>

                    <div className="rounded-[10px] bg-canvas p-3.5">
                      <p className="text-xs text-ink-muted">Vote defaut investisseurs</p>
                      <p className="tabular mt-1 text-sm font-semibold text-ink">
                        {dispute.defaultConfirmVotes.toString()} /{" "}
                        {dispute.initialTotalShares.toString()} parts
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        Seuil soupape : 66,67 % apres 3 jours
                      </p>
                    </div>
                  </div>

                  {dispute.reasonCid && (
                    <div className="mt-3 rounded-[10px] bg-canvas px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-ink">
                        CID motif du litige :{" "}
                      </span>
                      <span className="break-all font-mono text-ink-muted">
                        {dispute.reasonCid}
                      </span>
                    </div>
                  )}

                  {/* Notary Encrypted Document Inspection */}
                  {dispute.legalDocCid && (
                    <div className="mt-4">
                      <EncryptedDocumentViewer
                        legalDocCid={dispute.legalDocCid}
                        wrappedKeyHex={dispute.notaryWrappedKey}
                        canAccess={
                          dispute.notaryWrappedKey.length > 2
                        }
                        onRequestAccessHint="Demandez au porteur de partager la cle enveloppee du dossier ou utilisez la cle dechiffree lors du deploiement."
                      />
                    </div>
                  )}

                  {/* Arbitration Ruling Form */}
                  <div className="mt-5 rounded-[12px] bg-canvas p-4">
                    <h3 className="text-sm font-semibold text-ink">
                      Ordonnance arbitrale notariale (resolveDispute)
                    </h3>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() =>
                          updateDisputeDecision(dispute.address, {
                            confirmDefault: false,
                          })
                        }
                        className={`rounded-[10px] p-3.5 text-left transition-colors ${
                          !decision.confirmDefault
                            ? "bg-surface ring-1 ring-olive"
                            : "bg-surface/60 hover:bg-surface"
                        }`}
                      >
                        <p className="text-xs font-semibold text-olive">
                          Option 1 — Accorder une prolongation
                        </p>
                        <p className="mt-1 text-xs text-ink-muted">
                          Reinitialise le compteur de rejets, decale les echeances et remet la
                          campagne En execution.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          updateDisputeDecision(dispute.address, {
                            confirmDefault: true,
                          })
                        }
                        className={`rounded-[10px] p-3.5 text-left transition-colors ${
                          decision.confirmDefault
                            ? "bg-surface ring-1 ring-carmine"
                            : "bg-surface/60 hover:bg-surface"
                        }`}
                      >
                        <p className="text-xs font-semibold text-carmine">
                          Option 2 — Confirmer le defaut et saisir la caution
                        </p>
                        <p className="mt-1 text-xs text-ink-muted">
                          Bascule en EnDefaut, gele les transferts et transfere la caution au
                          remboursement pro-rata des investisseurs.
                        </p>
                      </button>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {!decision.confirmDefault && (
                        <div>
                          <label
                            htmlFor={`ext-days-${dispute.address}`}
                            className="block text-xs font-semibold text-ink"
                          >
                            Duree de prolongation accordee (jours)
                          </label>
                          <input
                            id={`ext-days-${dispute.address}`}
                            type="number"
                            min={1}
                            step={1}
                            value={decision.extensionDays}
                            onChange={(e) =>
                              updateDisputeDecision(dispute.address, {
                                extensionDays: e.target.value,
                              })
                            }
                            className="tabular mt-1.5 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-sm text-ink"
                          />
                        </div>
                      )}

                      <div className={decision.confirmDefault ? "sm:col-span-2" : ""}>
                        <label
                          htmlFor={`res-cid-${dispute.address}`}
                          className="block text-xs font-semibold text-ink"
                        >
                          CID IPFS de l&apos;ordonnance de resolution (resolutionCid)
                        </label>
                        <input
                          id={`res-cid-${dispute.address}`}
                          type="text"
                          value={decision.resolutionCid}
                          onChange={(e) =>
                            updateDisputeDecision(dispute.address, {
                              resolutionCid: e.target.value,
                            })
                          }
                          placeholder="bafy... (ou generez ci-dessous)"
                          className="mt-1.5 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 font-mono text-xs text-ink"
                        />
                      </div>
                    </div>

                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={decision.ordinanceNote}
                        onChange={(e) =>
                          updateDisputeDecision(dispute.address, {
                            ordinanceNote: e.target.value,
                          })
                        }
                        placeholder="Rediger un motif arbitral pour generer automatiquement un CID IPFS..."
                        className="flex-1 rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs text-ink"
                      />
                      <button
                        type="button"
                        disabled={
                          publishingOrdinanceFor === dispute.address ||
                          !decision.ordinanceNote.trim()
                        }
                        aria-busy={publishingOrdinanceFor === dispute.address}
                        onClick={() => void handlePublishOrdinance(dispute)}
                        className="btn-tactile inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[8px] bg-ivory/75 px-3 py-1.5 text-xs font-semibold text-ink hover:bg-ivory disabled:opacity-50"
                      >
                        {publishingOrdinanceFor === dispute.address ? (
                          <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <FileText className="size-3.5 text-sienna" strokeWidth={1.75} />
                        )}
                        <span>Publier ordonnance IPFS</span>
                      </button>
                    </div>

                    <div className="mt-4 flex justify-end border-t border-slate-ink/10 pt-4">
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-busy={isBusy}
                        onClick={() => void handleResolveDispute(dispute)}
                        className={`btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] px-5 py-2 text-sm font-medium text-white disabled:opacity-55 ${
                          decision.confirmDefault
                            ? "bg-carmine hover:opacity-90"
                            : "bg-slate-ink hover:bg-ink"
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <Gavel className="size-4" strokeWidth={1.75} />
                        )}
                        <span>
                          {decision.confirmDefault
                            ? "Confirmer le defaut et saisir la caution"
                            : `Accorder +${decision.extensionDays} jours et reprendre`}
                        </span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}
    </div>
  );
}

export function NotaryConsolePage() {
  return (
    <RoleGuard required="notary">
      <NotaryConsoleContent />
    </RoleGuard>
  );
}

export default NotaryConsolePage;

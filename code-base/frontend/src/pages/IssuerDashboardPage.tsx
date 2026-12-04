import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import Web3, { type EventLog } from "web3";
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  Coins,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Upload,
  UserCheck,
  Vault,
} from "lucide-react";
import { EncryptedDocumentViewer } from "../components/EncryptedDocumentViewer";
import { MilestoneTimeline } from "../components/MilestoneTimeline";
import { RoleGuard } from "../components/RoleGuard";
import { DetailPanelSkeleton } from "../components/Skeleton";
import { CampaignStatusPill } from "../components/StatusPill";
import {
  decodeContractError,
  formatEth,
  parseEthToWei,
  shortenAddress,
} from "../config/contracts";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import {
  bytesToBase64,
  loadPrivateKeyFromIndexedDB,
  unwrapDekWithPrivateKey,
  wrapDekForRecipient,
} from "../services/cryptoEnvelope.service";
import { fetchJsonFromIpfs, uploadJsonToIpfs } from "../services/ipfsKubo.service";
import {
  CampaignState,
  MilestoneStatus,
  type CampaignStateValue,
  type EncryptedLegalEnvelope,
  type MilestoneRecord,
  type MilestoneStatusValue,
  type PublicCampaignMetadata,
} from "../types/protocol";

const CAMPAIGN_DEK_STORAGE_PREFIX = "actechain_dek_v1:";

interface RawMilestoneTuple {
  title?: string;
  percentageBps?: bigint | number | string;
  deadline?: bigint | number | string;
  votingDeadline?: bigint | number | string;
  rejectionCount?: bigint | number | string;
  submissionRound?: bigint | number | string;
  status?: bigint | number | string;
  proofCid?: string;
  votesFor?: bigint | number | string;
  votesAgainst?: bigint | number | string;
  0?: string;
  1?: bigint | number | string;
  2?: bigint | number | string;
  3?: bigint | number | string;
  4?: bigint | number | string;
  5?: bigint | number | string;
  6?: bigint | number | string;
  7?: string;
  8?: bigint | number | string;
  9?: bigint | number | string;
}

interface RawIdentityQuery {
  encryptionPublicKey?: string;
  5?: string;
}

interface LoadedCampaignDetail {
  campaignId: bigint;
  address: string;
  issuer: string;
  fundingGoal: bigint;
  hardCap: bigint;
  sharePrice: bigint;
  deadline: bigint;
  issuerDeposit: bigint;
  milestoneVotePeriod: bigint;
  legalDocCid: string;
  publicMetadataCid: string;
  state: CampaignStateValue;
  totalRaised: bigint;
  initialTotalShares: bigint;
  principalEscrow: bigint;
  issuerDepositBalance: bigint;
  revenueEscrow: bigint;
  currentMilestoneIndex: number;
  milestones: MilestoneRecord[];
  metadata: PublicCampaignMetadata | null;
  issuerWrappedKey: string;
}

interface VerifiedInvestorOption {
  address: string;
  hasKeyOnChain: boolean;
  alreadyGranted: boolean;
}

function loadCachedDek(legalDocCid: string): string | null {
  if (typeof window === "undefined" || !legalDocCid) return null;
  try {
    return window.localStorage.getItem(`${CAMPAIGN_DEK_STORAGE_PREFIX}${legalDocCid}`);
  } catch {
    return null;
  }
}

function cacheDekLocally(legalDocCid: string, rawDekBase64: string): void {
  if (typeof window === "undefined" || !legalDocCid) return;
  try {
    window.localStorage.setItem(`${CAMPAIGN_DEK_STORAGE_PREFIX}${legalDocCid}`, rawDekBase64);
  } catch {
    // Ignore storage quota errors
  }
}

function toCampaignState(raw: unknown): CampaignStateValue {
  const n = Number(raw ?? 0);
  if (n >= 0 && n <= 5) return n as CampaignStateValue;
  return CampaignState.Active;
}

function toMilestoneStatus(raw: unknown): MilestoneStatusValue {
  const n = Number(raw ?? 0);
  if (n >= 0 && n <= 5) return n as MilestoneStatusValue;
  return MilestoneStatus.Pending;
}

function mapRawMilestone(index: number, raw: RawMilestoneTuple): MilestoneRecord {
  return {
    index,
    title: String(raw.title ?? raw[0] ?? ""),
    percentageBps: Number(raw.percentageBps ?? raw[1] ?? 0),
    deadline: BigInt(raw.deadline ?? raw[2] ?? 0),
    votingDeadline: BigInt(raw.votingDeadline ?? raw[3] ?? 0),
    rejectionCount: Number(raw.rejectionCount ?? raw[4] ?? 0),
    submissionRound: Number(raw.submissionRound ?? raw[5] ?? 0),
    status: toMilestoneStatus(raw.status ?? raw[6]),
    proofCid: String(raw.proofCid ?? raw[7] ?? ""),
    votesFor: BigInt(raw.votesFor ?? raw[8] ?? 0),
    votesAgainst: BigInt(raw.votesAgainst ?? raw[9] ?? 0),
  };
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

function IssuerDashboardContent() {
  const { address } = useParams<{ address: string }>();
  const {
    account,
    blockTimestamp,
    getCampaignContract,
    getIdentityRegistry,
    refreshChainMeta,
  } = useWeb3Wallet();

  const [campaign, setCampaign] = useState<LoadedCampaignDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Verified investors discovered from IdentityVerified events
  const [verifiedInvestors, setVerifiedInvestors] = useState<VerifiedInvestorOption[]>([]);
  const [grantedAddresses, setGrantedAddresses] = useState<string[]>([]);

  // Grant document access form
  const [investorAddrInput, setInvestorAddrInput] = useState("");
  const [grantBusy, setGrantBusy] = useState(false);

  // Milestone proof submission & withdrawal
  const [proofCidInput, setProofCidInput] = useState("");
  const [proofNote, setProofNote] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [milestoneBusyIndex, setMilestoneBusyIndex] = useState<number | null>(null);

  // Revenue & deposit & finalize
  const [revenueEthInput, setRevenueEthInput] = useState("1");
  const [revenueBusy, setRevenueBusy] = useState(false);
  const [depositBusy, setDepositBusy] = useState(false);
  const [finalizeBusy, setFinalizeBusy] = useState(false);

  // Feedback banners
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<{
    message: string;
    txHash?: string;
  } | null>(null);

  const effectiveNow =
    blockTimestamp > 0 ? blockTimestamp : Math.floor(Date.now() / 1000);

  const loadCampaign = useCallback(async () => {
    if (!address || !Web3.utils.isAddress(address)) {
      setLoadError("Adresse de contrat de campagne invalide.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    try {
      const contract = getCampaignContract(address, false);
      const registry = getIdentityRegistry(false);

      const [
        campaignId,
        issuer,
        fundingGoal,
        hardCap,
        sharePrice,
        deadline,
        issuerDeposit,
        milestoneVotePeriod,
        legalDocCid,
        publicMetadataCid,
        rawState,
        totalRaised,
        initialTotalShares,
        principalEscrow,
        issuerDepositBalance,
        revenueEscrow,
        currentMilestoneIndex,
        milestonesCount,
        issuerWrappedKey,
      ] = await Promise.all([
        contract.methods.campaignId().call(),
        contract.methods.issuer().call(),
        contract.methods.fundingGoal().call(),
        contract.methods.hardCap().call(),
        contract.methods.sharePrice().call(),
        contract.methods.deadline().call(),
        contract.methods.issuerDeposit().call(),
        contract.methods.milestoneVotePeriod().call(),
        contract.methods.legalDocCid().call(),
        contract.methods.publicMetadataCid().call(),
        contract.methods.state().call(),
        contract.methods.totalRaised().call(),
        contract.methods.initialTotalShares().call(),
        contract.methods.principalEscrow().call(),
        contract.methods.issuerDepositBalance().call(),
        contract.methods.revenueEscrow().call(),
        contract.methods.currentMilestoneIndex().call(),
        contract.methods.getMilestonesCount().call(),
        account ? contract.methods.getWrappedDocumentKey(account).call() : Promise.resolve("0x"),
      ]);

      const countNum = Number(milestonesCount);
      const rawMilestones = await Promise.all(
        Array.from({ length: countNum }, (_, idx) =>
          contract.methods.getMilestone(idx).call() as Promise<RawMilestoneTuple>
        )
      );

      const metadata = publicMetadataCid
        ? await fetchJsonFromIpfs<PublicCampaignMetadata>(String(publicMetadataCid))
        : null;

      setCampaign({
        campaignId: toBigIntValue(campaignId),
        address: Web3.utils.toChecksumAddress(address),
        issuer: Web3.utils.toChecksumAddress(String(issuer)),
        fundingGoal: toBigIntValue(fundingGoal),
        hardCap: toBigIntValue(hardCap),
        sharePrice: toBigIntValue(sharePrice),
        deadline: toBigIntValue(deadline),
        issuerDeposit: toBigIntValue(issuerDeposit),
        milestoneVotePeriod: toBigIntValue(milestoneVotePeriod),
        legalDocCid: String(legalDocCid ?? ""),
        publicMetadataCid: String(publicMetadataCid ?? ""),
        state: toCampaignState(rawState),
        totalRaised: toBigIntValue(totalRaised),
        initialTotalShares: toBigIntValue(initialTotalShares),
        principalEscrow: toBigIntValue(principalEscrow),
        issuerDepositBalance: toBigIntValue(issuerDepositBalance),
        revenueEscrow: toBigIntValue(revenueEscrow),
        currentMilestoneIndex: Number(currentMilestoneIndex),
        milestones: rawMilestones.map((raw, idx) => mapRawMilestone(idx, raw)),
        metadata,
        issuerWrappedKey: String(issuerWrappedKey ?? "0x"),
      });

      // Scan verified investors & already-granted access events in parallel
      const [verifiedEvents, accessEvents] = await Promise.allSettled([
        (registry as unknown as PastEventsReader).getPastEvents("IdentityVerified", {
          fromBlock: 0,
          toBlock: "latest",
        }),
        (contract as unknown as PastEventsReader).getPastEvents("DocumentAccessGranted", {
          fromBlock: 0,
          toBlock: "latest",
        }),
      ]);

      const grantedSet = new Set<string>();
      if (accessEvents.status === "fulfilled") {
        for (const ev of accessEvents.value) {
          if (!isEventLog(ev)) continue;
          const inv = ev.returnValues?.investor;
          if (typeof inv === "string" && Web3.utils.isAddress(inv)) {
            grantedSet.add(Web3.utils.toChecksumAddress(inv));
          }
        }
      }
      setGrantedAddresses(Array.from(grantedSet));

      if (verifiedEvents.status === "fulfilled") {
        const candidateSet = new Set<string>();
        for (const ev of verifiedEvents.value) {
          if (!isEventLog(ev)) continue;
          const acc = ev.returnValues?.account;
          if (typeof acc === "string" && Web3.utils.isAddress(acc)) {
            const checksum = Web3.utils.toChecksumAddress(acc);
            if (checksum.toLowerCase() !== String(issuer).toLowerCase()) {
              candidateSet.add(checksum);
            }
          }
        }

        const candidates = Array.from(candidateSet);
        const inspected = await Promise.all(
          candidates.map(async (cand): Promise<VerifiedInvestorOption | null> => {
            try {
              const [isInv, rawId, wrapped] = await Promise.all([
                registry.methods.isAuthorizedInvestor(cand).call() as Promise<boolean>,
                registry.methods.getIdentity(cand).call() as Promise<RawIdentityQuery>,
                contract.methods.getWrappedDocumentKey(cand).call() as Promise<string>,
              ]);
              if (!isInv) return null;
              const pubHex = String(rawId.encryptionPublicKey ?? rawId[5] ?? "0x");
              return {
                address: cand,
                hasKeyOnChain: pubHex.length > 2,
                alreadyGranted: String(wrapped ?? "0x").length > 2,
              };
            } catch {
              return null;
            }
          })
        );
        setVerifiedInvestors(
          inspected.filter((item): item is VerifiedInvestorOption => item !== null)
        );
      }
    } catch (err) {
      setLoadError(decodeContractError(err));
    } finally {
      setLoading(false);
    }
  }, [account, address, getCampaignContract, getIdentityRegistry]);

  useEffect(() => {
    void loadCampaign();
  }, [loadCampaign]);

  const isCampaignIssuer = Boolean(
    account &&
      campaign &&
      account.toLowerCase() === campaign.issuer.toLowerCase()
  );

  const hasCachedDek = Boolean(campaign && loadCachedDek(campaign.legalDocCid));

  const canFinalizeCampaign = Boolean(
    campaign &&
      campaign.state === CampaignState.Active &&
      (BigInt(effectiveNow) >= campaign.deadline ||
        campaign.totalRaised >= campaign.hardCap)
  );

  const canDistributeRevenue = Boolean(
    campaign &&
      (campaign.state === CampaignState.EnExecution ||
        campaign.state === CampaignState.Cloturee) &&
      campaign.initialTotalShares > 0n
  );

  const canWithdrawDeposit = Boolean(
    campaign &&
      (campaign.state === CampaignState.Cloturee ||
        campaign.state === CampaignState.Echouee) &&
      campaign.issuerDepositBalance > 0n
  );

  const estimatedDividendPerShare = useMemo(() => {
    if (!campaign || campaign.initialTotalShares <= 0n) return null;
    try {
      const wei = BigInt(parseEthToWei(revenueEthInput));
      if (wei <= 0n) return null;
      return wei / campaign.initialTotalShares;
    } catch {
      return null;
    }
  }, [campaign, revenueEthInput]);

  async function resolveCampaignRawDek(current: LoadedCampaignDetail): Promise<string> {
    const cached = loadCachedDek(current.legalDocCid);
    if (cached) return cached;

    if (!account) {
      throw new Error("Connectez votre portefeuille pour deverrouiller la cle du dossier.");
    }

    const privateKeyPkcs8 = await loadPrivateKeyFromIndexedDB(account);
    if (!privateKeyPkcs8) {
      throw new Error(
        "Cle DEK absente du cache local et cle privee RSA-OAEP introuvable dans IndexedDB. Importez votre sauvegarde sur Identite KYC."
      );
    }

    let wrappedForIssuer = current.issuerWrappedKey;
    if (!wrappedForIssuer || wrappedForIssuer === "0x") {
      const envelope = await fetchJsonFromIpfs<EncryptedLegalEnvelope>(current.legalDocCid);
      if (envelope?.wrappedKeys) {
        const lower = account.toLowerCase();
        for (const [addr, key] of Object.entries(envelope.wrappedKeys)) {
          if (addr.toLowerCase() === lower && key && key !== "0x") {
            wrappedForIssuer = key;
            break;
          }
        }
      }
    }

    if (!wrappedForIssuer || wrappedForIssuer === "0x") {
      throw new Error(
        "Aucune cle enveloppee disponible pour l'emetteur afin de re-partager le dossier."
      );
    }

    const rawDekBase64 = await unwrapDekWithPrivateKey(wrappedForIssuer, privateKeyPkcs8);
    cacheDekLocally(current.legalDocCid, rawDekBase64);
    return rawDekBase64;
  }

  async function handleGrantDocumentAccess(e: FormEvent) {
    e.preventDefault();
    if (!campaign || !account) return;

    const trimmed = investorAddrInput.trim();
    if (!Web3.utils.isAddress(trimmed)) {
      setActionError("Adresse Ethereum d'investisseur invalide.");
      return;
    }

    setGrantBusy(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const targetAddr = Web3.utils.toChecksumAddress(trimmed);
      const registry = getIdentityRegistry(false);
      const [verifiedFlag, rawIdentity] = await Promise.all([
        registry.methods.isVerified(targetAddr).call() as Promise<boolean>,
        registry.methods.getIdentity(targetAddr).call() as Promise<RawIdentityQuery>,
      ]);

      if (!verifiedFlag) {
        throw new Error(
          "Cet investisseur n'est pas encore verifie KYC (statut VERIFIED requis)."
        );
      }

      const recipientPubKeyHex = String(
        rawIdentity.encryptionPublicKey ?? rawIdentity[5] ?? "0x"
      ).trim();
      if (!recipientPubKeyHex || recipientPubKeyHex === "0x") {
        throw new Error(
          "Cet investisseur n'a pas encore enregistre de cle publique RSA-OAEP on-chain."
        );
      }

      const rawDekBase64 = await resolveCampaignRawDek(campaign);
      const wrappedKeyHex = await wrapDekForRecipient(rawDekBase64, recipientPubKeyHex);

      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .grantDocumentAccess(targetAddr, wrappedKeyHex)
        .send({ from: account });

      setActionSuccess({
        message: `Acces au dossier juridique chiffre accorde a ${shortenAddress(targetAddr)}.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      setInvestorAddrInput("");
      await loadCampaign();
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setGrantBusy(false);
    }
  }

  async function handleUploadProofToIpfs() {
    if (!campaign) return;
    if (!proofFile && !proofNote.trim()) {
      setActionError("Joignez un justificatif ou saisissez un rapport d'avancement.");
      return;
    }

    setUploadingProof(true);
    setActionError(null);

    try {
      let attachment: { name: string; mimeType: string; sizeBytes: number; contentBase64: string } | null =
        null;
      if (proofFile) {
        const buffer = await proofFile.arrayBuffer();
        attachment = {
          name: proofFile.name,
          mimeType: proofFile.type || "application/octet-stream",
          sizeBytes: proofFile.size,
          contentBase64: bytesToBase64(new Uint8Array(buffer)),
        };
      }

      const payload = {
        type: "MilestoneProof",
        campaignAddress: campaign.address,
        campaignId: campaign.campaignId.toString(),
        milestoneIndex: campaign.currentMilestoneIndex,
        submittedBy: account,
        submittedAt: new Date().toISOString(),
        note: proofNote.trim(),
        attachment,
      };

      const cid = await uploadJsonToIpfs(payload);
      setProofCidInput(cid);
      setActionSuccess({
        message: `Justificatif publie sur IPFS (${cid}). Vous pouvez maintenant soumettre le jalon on-chain.`,
      });
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setUploadingProof(false);
    }
  }

  async function handleSubmitMilestoneProof(mIndex: number) {
    if (!campaign || !account) return;
    const cid = proofCidInput.trim();
    if (!cid) {
      setActionError(
        "Indiquez un CID IPFS de preuve ou publiez votre justificatif sur IPFS avant de soumettre."
      );
      return;
    }

    setMilestoneBusyIndex(mIndex);
    setActionError(null);
    setActionSuccess(null);

    try {
      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .submitMilestoneProof(mIndex, cid)
        .send({ from: account });

      setActionSuccess({
        message: `Preuve du jalon #${mIndex + 1} soumise au vote des investisseurs.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      setProofCidInput("");
      setProofNote("");
      setProofFile(null);
      await Promise.all([loadCampaign(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setMilestoneBusyIndex(null);
    }
  }

  async function handleFinalizeMilestoneVote(mIndex: number) {
    if (!campaign || !account) return;
    setMilestoneBusyIndex(mIndex);
    setActionError(null);
    setActionSuccess(null);

    try {
      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .finalizeMilestoneVote(mIndex)
        .send({ from: account });

      setActionSuccess({
        message: `Scrutin du jalon #${mIndex + 1} cloture on-chain.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadCampaign(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setMilestoneBusyIndex(null);
    }
  }

  async function handleWithdrawMilestone(mIndex: number) {
    if (!campaign || !account) return;
    setMilestoneBusyIndex(mIndex);
    setActionError(null);
    setActionSuccess(null);

    try {
      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .withdrawMilestone(mIndex)
        .send({ from: account });

      setActionSuccess({
        message: `Tranche du jalon #${mIndex + 1} decaissee vers votre portefeuille porteur.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadCampaign(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setMilestoneBusyIndex(null);
    }
  }

  async function handleFinalizeCampaign() {
    if (!campaign || !account) return;
    setFinalizeBusy(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .finalizeCampaign()
        .send({ from: account });

      setActionSuccess({
        message: "Finalisation de la collecte executee avec succes.",
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadCampaign(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setFinalizeBusy(false);
    }
  }

  async function handleDistributeRevenue(e: FormEvent) {
    e.preventDefault();
    if (!campaign || !account) return;

    setRevenueBusy(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const weiStr = parseEthToWei(revenueEthInput);
      if (BigInt(weiStr) <= 0n) {
        throw new Error("Le montant des revenus a distribuer doit etre superieur a 0 ETH.");
      }

      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .distributeRevenue()
        .send({ from: account, value: weiStr });

      setActionSuccess({
        message: `${revenueEthInput} ETH verses dans le compartiment revenus ERC-2222.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadCampaign(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setRevenueBusy(false);
    }
  }

  async function handleWithdrawDeposit() {
    if (!campaign || !account) return;

    setDepositBusy(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const contractWrite = getCampaignContract(campaign.address, true);
      const receipt = await contractWrite.methods
        .withdrawIssuerDeposit()
        .send({ from: account });

      setActionSuccess({
        message: "Depot de garantie emetteur restitue avec succes.",
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadCampaign(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setDepositBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <DetailPanelSkeleton />
        <DetailPanelSkeleton />
      </div>
    );
  }

  if (loadError || !campaign) {
    return (
      <section className="mx-auto max-w-2xl rounded-[16px] bg-surface p-6 shadow-deed">
        <div className="flex items-start gap-3 text-carmine">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
          <div>
            <h1 className="font-display text-2xl text-ink">
              Campagne inaccessible
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              {loadError || "Impossible de charger les donnees de ce contrat."}
            </p>
            <Link
              to="/"
              className="btn-tactile mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              <span>Retour au catalogue</span>
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (!isCampaignIssuer) {
    return (
      <section className="mx-auto max-w-2xl rounded-[16px] bg-surface p-6 shadow-deed">
        <div className="flex items-start gap-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-carmine/10 text-carmine">
            <AlertTriangle className="size-5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl text-ink">
              Poste reserve au porteur de cette campagne
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Le portefeuille connecte ne correspond pas a l&apos;emetteur immutable de cet acte.
            </p>
            <div className="mt-4 space-y-1.5 rounded-[10px] bg-canvas p-3.5 text-xs">
              <p className="text-ink-muted">
                Porteur enregistre :{" "}
                <span className="font-mono text-ink">{campaign.issuer}</span>
              </p>
              <p className="text-ink-muted">
                Compte actif :{" "}
                <span className="font-mono text-ink">{account ?? "Non connecte"}</span>
              </p>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Link
                to={`/campaigns/${campaign.address}`}
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
              >
                <span>Consulter la fiche publique</span>
                <ExternalLink className="size-4" strokeWidth={1.75} />
              </Link>
              <Link
                to="/"
                className="btn-tactile inline-flex min-h-[40px] items-center rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
              >
                Retour au catalogue
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const computeTrancheWei = (m: MilestoneRecord): bigint => {
    const isLast = m.index === campaign.milestones.length - 1;
    if (isLast) return campaign.principalEscrow;
    const raw = (campaign.totalRaised * BigInt(m.percentageBps)) / 10_000n;
    return raw > campaign.principalEscrow ? campaign.principalEscrow : raw;
  };

  return (
    <div className="space-y-6">
      {/* Header Deed */}
      <section className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <CampaignStatusPill state={campaign.state} />
              <span className="tabular text-xs font-medium text-ink-muted">
                Acte #{campaign.campaignId.toString()}
              </span>
            </div>
            <h1 className="mt-2 font-display text-3xl text-ink">
              {campaign.metadata?.title || `Gestion Porteur — Campagne #${campaign.campaignId.toString()}`}
            </h1>
            <p className="mt-1 break-all font-mono text-xs text-ink-muted">
              {campaign.address}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadCampaign()}
              className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/50"
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>Actualiser</span>
            </button>
            <Link
              to={`/campaigns/${campaign.address}`}
              className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/50"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} />
              <span>Fiche publique</span>
            </Link>
            {canFinalizeCampaign && (
              <button
                type="button"
                disabled={finalizeBusy}
                aria-busy={finalizeBusy}
                onClick={() => void handleFinalizeCampaign()}
                className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-slate-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink disabled:opacity-55"
              >
                {finalizeBusy ? (
                  <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <CheckCircle2 className="size-3.5" strokeWidth={1.75} />
                )}
                <span>Finaliser la collecte</span>
              </button>
            )}
          </div>
        </div>

        {/* Tri-compartment escrow summary */}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[10px] bg-canvas p-3.5">
            <p className="text-xs text-ink-muted">Collecte / Objectif</p>
            <p className="tabular mt-1 text-lg font-semibold text-ink">
              {formatEth(campaign.totalRaised, 4)} ETH
            </p>
            <p className="tabular mt-0.5 text-xs text-ink-muted">
              Objectif {formatEth(campaign.fundingGoal, 2)} ETH — Cap{" "}
              {formatEth(campaign.hardCap, 2)} ETH
            </p>
          </div>

          <div className="rounded-[10px] bg-canvas p-3.5">
            <p className="text-xs text-ink-muted">Principal en sequestre</p>
            <p className="tabular mt-1 text-lg font-semibold text-ink">
              {formatEth(campaign.principalEscrow, 4)} ETH
            </p>
            <p className="tabular mt-0.5 text-xs text-ink-muted">
              {campaign.initialTotalShares.toString()} parts emises
            </p>
          </div>

          <div className="rounded-[10px] bg-canvas p-3.5">
            <p className="text-xs text-ink-muted">Depot de garantie</p>
            <p className="tabular mt-1 text-lg font-semibold text-sienna">
              {formatEth(campaign.issuerDepositBalance, 4)} ETH
            </p>
            <p className="tabular mt-0.5 text-xs text-ink-muted">
              Initial : {formatEth(campaign.issuerDeposit, 4)} ETH
            </p>
          </div>

          <div className="rounded-[10px] bg-canvas p-3.5">
            <p className="text-xs text-ink-muted">Compartiment revenus</p>
            <p className="tabular mt-1 text-lg font-semibold text-olive">
              {formatEth(campaign.revenueEscrow, 4)} ETH
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">
              Distribution O(1) ERC-2222
            </p>
          </div>
        </div>
      </section>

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

      {/* Section 1: Encrypted Document Access Management */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-[16px] bg-surface p-5 shadow-deed lg:col-span-7">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-ivory/60 text-sienna">
              <KeyRound className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="font-display text-2xl text-ink">
                Acces au dossier chiffre (grantDocumentAccess)
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Enveloppez la cle symetrique AES-256-GCM avec la cle publique RSA-OAEP d&apos;un
                investisseur verifie afin qu&apos;il puisse consulter les actes avant de signer.
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5 text-xs">
            <span className="text-ink-muted">Source de la cle symetrique (DEK) :</span>
            <span className={`font-medium ${hasCachedDek ? "text-olive" : "text-sienna"}`}>
              {hasCachedDek
                ? "Cache local disponible pour ce CID"
                : "Dechiffrement auto via votre cle privee IndexedDB"}
            </span>
          </div>

          <form
            onSubmit={(e) => void handleGrantDocumentAccess(e)}
            className="mt-4 space-y-3"
          >
            <div>
              <label
                htmlFor="grant-investor-addr"
                className="block text-xs font-semibold text-ink"
              >
                Adresse de l&apos;investisseur verifie
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <input
                  id="grant-investor-addr"
                  type="text"
                  value={investorAddrInput}
                  onChange={(e) => setInvestorAddrInput(e.target.value)}
                  placeholder="0x..."
                  className="flex-1 rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-sm text-ink"
                />
                <button
                  type="submit"
                  disabled={grantBusy || !investorAddrInput.trim()}
                  aria-busy={grantBusy}
                  className="btn-tactile inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {grantBusy ? (
                    <>
                      <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                      <span>Attribution...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="size-4" strokeWidth={1.75} />
                      <span>Accorder l&apos;acces</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>

          {verifiedInvestors.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-semibold text-ink">
                Investisseurs verifies detectes sur IdentityRegistry
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {verifiedInvestors.map((inv) => (
                  <button
                    key={inv.address}
                    type="button"
                    onClick={() => setInvestorAddrInput(inv.address)}
                    className={`btn-tactile inline-flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-xs ${
                      inv.alreadyGranted
                        ? "bg-olive/12 text-olive"
                        : "bg-canvas text-ink shadow-deed hover:bg-ivory/40"
                    }`}
                  >
                    <span className="font-mono">{shortenAddress(inv.address)}</span>
                    <span>
                      {inv.alreadyGranted
                        ? "Autorise"
                        : inv.hasKeyOnChain
                          ? "Selectionner"
                          : "Sans cle RSA"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {grantedAddresses.length > 0 && (
            <div className="mt-4 border-t border-slate-ink/10 pt-3">
              <p className="tabular text-xs text-ink-muted">
                Acces deja attribues ({grantedAddresses.length}) :{" "}
                <span className="font-mono text-ink">
                  {grantedAddresses.map((addr) => shortenAddress(addr)).join(", ")}
                </span>
              </p>
            </div>
          )}
        </section>

        <div className="lg:col-span-5">
          <EncryptedDocumentViewer
            legalDocCid={campaign.legalDocCid}
            wrappedKeyHex={campaign.issuerWrappedKey}
            canAccess={true}
          />
        </div>
      </div>

      {/* Section 2: Milestones Proof Submission & Tranche Withdrawals */}
      <section className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl text-ink">
              Execution des jalons et decaissements
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Soumettez les justificatifs IPFS pour le jalon courant afin d&apos;ouvrir le vote
              des porteurs, puis decaissez chaque tranche approuvee.
            </p>
          </div>
          <span className="tabular text-xs font-medium text-ink-muted">
            Jalon courant :{" "}
            {campaign.currentMilestoneIndex < campaign.milestones.length
              ? `#${campaign.currentMilestoneIndex + 1} / ${campaign.milestones.length}`
              : "Tous les jalons sont decaisses"}
          </span>
        </div>

        <div className="mt-5">
          <MilestoneTimeline
            milestones={campaign.milestones}
            currentMilestoneIndex={campaign.currentMilestoneIndex}
            totalShares={campaign.initialTotalShares}
            renderActions={(m) => {
              const isCurrentExecution =
                campaign.state === CampaignState.EnExecution &&
                m.index === campaign.currentMilestoneIndex;

              if (!isCurrentExecution) return null;

              const isBusy = milestoneBusyIndex === m.index;
              const canSubmit =
                (m.status === MilestoneStatus.Pending ||
                  m.status === MilestoneStatus.Rejected) &&
                m.rejectionCount < 2;

              if (canSubmit) {
                const deadlinePassed = BigInt(effectiveNow) > m.deadline;
                return (
                  <div className="w-full space-y-3">
                    {deadlinePassed && (
                      <p className="rounded-[8px] bg-carmine/10 px-3 py-2 text-xs text-carmine">
                        L&apos;echeance contractuelle de ce jalon est depassee. Une prolongation
                        notariale via arbitrage est requise pour soumettre une nouvelle preuve.
                      </p>
                    )}

                    <div className="grid grid-cols-1 gap-3 rounded-[10px] bg-canvas p-3.5 md:grid-cols-2">
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-ink">
                          Option A — Publier un justificatif sur IPFS Kubo
                        </p>
                        <input
                          type="text"
                          value={proofNote}
                          onChange={(e) => setProofNote(e.target.value)}
                          placeholder="Synthese du constat / facture / proces-verbal"
                          className="w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-xs text-ink"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="btn-tactile inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted">
                            <Upload className="size-3.5" strokeWidth={1.75} />
                            <span>{proofFile ? proofFile.name : "Joindre un fichier"}</span>
                            <input
                              type="file"
                              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                                setProofFile(e.target.files?.[0] ?? null)
                              }
                              className="sr-only"
                            />
                          </label>
                          <button
                            type="button"
                            disabled={uploadingProof || (!proofFile && !proofNote.trim())}
                            aria-busy={uploadingProof}
                            onClick={() => void handleUploadProofToIpfs()}
                            className="btn-tactile inline-flex items-center gap-1.5 rounded-[8px] bg-ivory/70 px-3 py-1.5 text-xs font-semibold text-ink hover:bg-ivory disabled:opacity-50"
                          >
                            {uploadingProof ? (
                              <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <FileCheck2 className="size-3.5 text-sienna" strokeWidth={1.75} />
                            )}
                            <span>Generer CID IPFS</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-ink">
                          Option B — Soumettre le CID on-chain
                        </p>
                        <input
                          type="text"
                          value={proofCidInput}
                          onChange={(e) => setProofCidInput(e.target.value)}
                          placeholder="bafy... ou Qm..."
                          className="w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 font-mono text-xs text-ink"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !proofCidInput.trim() || deadlinePassed}
                          aria-busy={isBusy}
                          onClick={() => void handleSubmitMilestoneProof(m.index)}
                          className="btn-tactile inline-flex min-h-[38px] items-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                          ) : (
                            <Send className="size-3.5" strokeWidth={1.75} />
                          )}
                          <span>Soumettre la preuve du jalon #{m.index + 1}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              if (m.status === MilestoneStatus.Submitted) {
                const totalVotes = m.votesFor + m.votesAgainst;
                const quorumReached =
                  campaign.initialTotalShares > 0n &&
                  totalVotes * 10_000n >= campaign.initialTotalShares * 5_000n;
                const irreversibleApproval =
                  quorumReached && m.votesFor * 2n > campaign.initialTotalShares;
                const votingEnded = BigInt(effectiveNow) >= m.votingDeadline;

                if (votingEnded || irreversibleApproval) {
                  return (
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-busy={isBusy}
                      onClick={() => void handleFinalizeMilestoneVote(m.index)}
                      className="btn-tactile inline-flex min-h-[38px] items-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-55"
                    >
                      {isBusy ? (
                        <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                      )}
                      <span>Cloturer le scrutin du jalon #{m.index + 1}</span>
                    </button>
                  );
                }

                return (
                  <p className="text-xs text-ink-muted">
                    Scrutin en cours aupres des detenteurs de parts ERC-1155.
                  </p>
                );
              }

              if (m.status === MilestoneStatus.Approved) {
                const trancheWei = computeTrancheWei(m);
                return (
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-busy={isBusy}
                    onClick={() => void handleWithdrawMilestone(m.index)}
                    className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-olive px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-55"
                  >
                    {isBusy ? (
                      <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Banknote className="size-4" strokeWidth={1.75} />
                    )}
                    <span className="tabular">
                      Decaisser la tranche ({formatEth(trancheWei, 4)} ETH)
                    </span>
                  </button>
                );
              }

              return null;
            }}
          />
        </div>
      </section>

      {/* Section 3: Revenue Distribution & Issuer Deposit Withdrawal */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <section className="rounded-[16px] bg-surface p-5 shadow-deed">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-olive/12 text-olive">
              <Coins className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="font-display text-2xl text-ink">
                Distribution de revenus
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Versement de dividendes repartis en temps constant O(1) entre tous les
                detenteurs de parts ERC-1155 (etats En execution ou Cloturee).
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleDistributeRevenue(e)} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="revenue-eth"
                className="block text-xs font-semibold text-ink"
              >
                Montant a distribuer (ETH)
              </label>
              <input
                id="revenue-eth"
                type="text"
                inputMode="decimal"
                value={revenueEthInput}
                onChange={(e) => setRevenueEthInput(e.target.value)}
                disabled={!canDistributeRevenue}
                className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink disabled:opacity-55"
              />
              {estimatedDividendPerShare !== null && (
                <p className="tabular mt-1 text-xs text-ink-muted">
                  Soit environ {formatEth(estimatedDividendPerShare, 6)} ETH par part sur{" "}
                  {campaign.initialTotalShares.toString()} parts.
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={!canDistributeRevenue || revenueBusy}
              aria-busy={revenueBusy}
              className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {revenueBusy ? (
                <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Coins className="size-4" strokeWidth={1.75} />
              )}
              <span>Distribuer les revenus</span>
            </button>

            {!canDistributeRevenue && (
              <p className="text-xs text-ink-muted">
                Disponible uniquement lorsque la campagne est En execution ou Cloturee.
              </p>
            )}
          </form>
        </section>

        <section className="rounded-[16px] bg-surface p-5 shadow-deed">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-ivory/60 text-sienna">
              <Vault className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="font-display text-2xl text-ink">
                Caution emetteur
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Restitution du depot de garantie (5 %) apres cloture complete des jalons ou
                en cas d&apos;echec de la collecte.
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-[10px] bg-canvas p-4">
            <p className="text-xs text-ink-muted">Solde sequestre restituable</p>
            <p className="tabular mt-1 text-2xl font-semibold text-ink">
              {formatEth(campaign.issuerDepositBalance, 4)} ETH
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {campaign.state === CampaignState.EnDefaut
                ? "Caution saisie et versee au fonds de remboursement des investisseurs suite au defaut."
                : canWithdrawDeposit
                  ? "Les conditions contractuelles de restitution sont reunies."
                  : campaign.issuerDepositBalance === 0n
                    ? "La caution a deja ete retiree."
                    : "La caution reste bloquee jusqu'a la cloture finale de tous les jalons."}
            </p>
          </div>

          <button
            type="button"
            disabled={!canWithdrawDeposit || depositBusy}
            aria-busy={depositBusy}
            onClick={() => void handleWithdrawDeposit()}
            className="btn-tactile mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            {depositBusy ? (
              <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
            ) : (
              <Vault className="size-4" strokeWidth={1.75} />
            )}
            <span>Retirer ma caution</span>
          </button>
        </section>
      </div>
    </div>
  );
}

export function IssuerDashboardPage() {
  return (
    <RoleGuard required="connected">
      <IssuerDashboardContent />
    </RoleGuard>
  );
}

export default IssuerDashboardPage;

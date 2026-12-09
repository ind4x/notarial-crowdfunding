import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import Web3 from "web3";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  ExternalLink,
  Gavel,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Wallet,
} from "lucide-react";
import {
  decodeContractError,
  formatEth,
  getExplorerTxUrl,
  parseEthToWei,
  shortenAddress,
} from "../config/contracts";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { signInvestmentConsent } from "../services/eip712Signer.service";
import { fetchJsonFromIpfs, uploadJsonToIpfs } from "../services/ipfsKubo.service";
import { EncryptedDocumentViewer } from "../components/EncryptedDocumentViewer";
import { MilestoneTimeline } from "../components/MilestoneTimeline";
import { DetailPanelSkeleton } from "../components/Skeleton";
import { CampaignStatusPill } from "../components/StatusPill";
import { TransactionStepper } from "../components/TransactionStepper";
import {
  CampaignState,
  MilestoneStatus,
  type CampaignStateValue,
  type MilestoneRecord,
  type MilestoneStatusValue,
  type PublicCampaignMetadata,
} from "../types/protocol";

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

interface CampaignDetailState {
  isRegistered: boolean;
  campaignId: bigint;
  address: string;
  issuer: string;
  fundingGoal: bigint;
  hardCap: bigint;
  sharePrice: bigint;
  deadline: bigint;
  issuerDeposit: bigint;
  issuerDepositBalance: bigint;
  milestoneVotePeriod: bigint;
  totalRaised: bigint;
  principalEscrow: bigint;
  revenueEscrow: bigint;
  initialTotalShares: bigint;
  state: CampaignStateValue;
  publicMetadataCid: string;
  legalDocCid: string;
  currentMilestoneIndex: number;
  investorsCount: number;
  quorumBps: number;
  defaultSupermajorityBps: number;
  disputeGracePeriod: bigint;
  disputeOpenedAt: bigint;
  disputeRound: bigint;
  defaultConfirmVotes: bigint;
  defaultRefundPool: bigint;
  defaultPoolRemaining: bigint;
  milestones: MilestoneRecord[];
  metadata: PublicCampaignMetadata | null;
}

interface UserCampaignState {
  contribution: bigint;
  initialSharesClaimed: boolean;
  wrappedKeyHex: string;
  shareBalance: bigint;
  withdrawableDividend: bigint;
  withdrawnDividend: bigint;
  hasVotedDefault: boolean;
  voteTransferLockUntil: bigint;
  hasVotedCurrentMilestone: boolean;
}

const EMPTY_USER_STATE: UserCampaignState = {
  contribution: 0n,
  initialSharesClaimed: false,
  wrappedKeyHex: "0x",
  shareBalance: 0n,
  withdrawableDividend: 0n,
  withdrawnDividend: 0n,
  hasVotedDefault: false,
  voteTransferLockUntil: 0n,
  hasVotedCurrentMilestone: false,
};

function normalizeCampaignState(raw: unknown): CampaignStateValue {
  const num = Number(raw ?? 0);
  if (
    num === CampaignState.Active ||
    num === CampaignState.Echouee ||
    num === CampaignState.EnExecution ||
    num === CampaignState.EnLitige ||
    num === CampaignState.EnDefaut ||
    num === CampaignState.Cloturee
  ) {
    return num;
  }
  return CampaignState.Active;
}

function normalizeMilestoneStatus(raw: unknown): MilestoneStatusValue {
  const num = Number(raw ?? 0);
  if (
    num === MilestoneStatus.Pending ||
    num === MilestoneStatus.Submitted ||
    num === MilestoneStatus.Approved ||
    num === MilestoneStatus.Rejected ||
    num === MilestoneStatus.Paid ||
    num === MilestoneStatus.Disputed
  ) {
    return num;
  }
  return MilestoneStatus.Pending;
}

function mapRawMilestone(index: number, raw: RawMilestoneTuple): MilestoneRecord {
  return {
    index,
    title: String(raw.title ?? raw[0] ?? `Jalon #${index + 1}`),
    percentageBps: Number(raw.percentageBps ?? raw[1] ?? 0),
    deadline: BigInt(raw.deadline ?? raw[2] ?? 0n),
    votingDeadline: BigInt(raw.votingDeadline ?? raw[3] ?? 0n),
    rejectionCount: Number(raw.rejectionCount ?? raw[4] ?? 0),
    submissionRound: Number(raw.submissionRound ?? raw[5] ?? 0),
    status: normalizeMilestoneStatus(raw.status ?? raw[6]),
    proofCid: String(raw.proofCid ?? raw[7] ?? ""),
    votesFor: BigInt(raw.votesFor ?? raw[8] ?? 0n),
    votesAgainst: BigInt(raw.votesAgainst ?? raw[9] ?? 0n),
  };
}

function formatDateTime(timestamp: bigint): string {
  if (timestamp <= 0n) return "Non definie";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(Number(timestamp) * 1000));
}

function formatDuration(seconds: bigint): string {
  const totalSec = Number(seconds);
  if (totalSec <= 0) return "0 h";
  if (totalSec % 86400 === 0) {
    const days = totalSec / 86400;
    return `${days} jour${days > 1 ? "s" : ""}`;
  }
  const hours = Math.round(totalSec / 3600);
  return `${hours} h`;
}

function computePercent(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  return Number((part * 10000n) / total) / 100;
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

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  if (typeof value === "string" && value.trim().length > 0) {
    return BigInt(value.trim());
  }
  return 0n;
}

export function CampaignDetailPage() {
  const { address: rawAddress = "" } = useParams<{ address: string }>();
  const {
    account,
    isConnected,
    isWrongNetwork,
    blockTimestamp,
    config,
    connectWallet,
    switchToLocalNetwork,
    refreshChainMeta,
    getCampaignFactory,
    getCampaignContract,
    getInvestmentShares,
  } = useWeb3Wallet();

  const { isVerified, isInvestor, isNotary } = useIdentityAndKeys();

  const [detail, setDetail] = useState<CampaignDetailState | null>(null);
  const [userState, setUserState] = useState<UserCampaignState>(EMPTY_USER_STATE);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Investment form state
  const [investEthInput, setInvestEthInput] = useState<string>("");
  const [disputeReasonInput, setDisputeReasonInput] = useState<string>("");

  // Transaction state
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [txSuccess, setTxSuccess] = useState<{ label: string; hash: string } | null>(
    null
  );

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<"overview" | "documents" | "milestones" | "dispute">("overview");
  const [investStep, setInvestStep] = useState<0 | 1 | 2>(0);

  const validAddress = useMemo(() => {
    if (!rawAddress || !Web3.utils.isAddress(rawAddress)) return null;
    try {
      return Web3.utils.toChecksumAddress(rawAddress);
    } catch {
      return rawAddress;
    }
  }, [rawAddress]);

  const effectiveNow = useMemo(() => {
    const localNow = Math.floor(Date.now() / 1000);
    return blockTimestamp > 0 ? blockTimestamp : localNow;
  }, [blockTimestamp]);

  const loadCampaign = useCallback(
    async (silent = false) => {
      if (!validAddress) {
        setLoadError("Adresse de contrat de campagne invalide.");
        setLoading(false);
        return;
      }

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const factory = getCampaignFactory(false);
        const isRegistered = Boolean(
          await factory.methods.isRegisteredCampaign(validAddress).call()
        );

        const campaign = getCampaignContract(validAddress, false);
        const [
          campaignIdRaw,
          issuerRaw,
          fundingGoalRaw,
          hardCapRaw,
          sharePriceRaw,
          deadlineRaw,
          issuerDepositRaw,
          issuerDepositBalanceRaw,
          milestoneVotePeriodRaw,
          totalRaisedRaw,
          principalEscrowRaw,
          revenueEscrowRaw,
          initialTotalSharesRaw,
          stateRaw,
          publicMetadataCidRaw,
          legalDocCidRaw,
          currentMilestoneIndexRaw,
          milestonesCountRaw,
          investorsCountRaw,
          quorumBpsRaw,
          defaultSupermajorityBpsRaw,
          disputeGracePeriodRaw,
          disputeOpenedAtRaw,
          disputeRoundRaw,
          defaultConfirmVotesRaw,
          defaultRefundPoolRaw,
          defaultPoolRemainingRaw,
        ] = await Promise.all([
          campaign.methods.campaignId().call(),
          campaign.methods.issuer().call(),
          campaign.methods.fundingGoal().call(),
          campaign.methods.hardCap().call(),
          campaign.methods.sharePrice().call(),
          campaign.methods.deadline().call(),
          campaign.methods.issuerDeposit().call(),
          campaign.methods.issuerDepositBalance().call(),
          campaign.methods.milestoneVotePeriod().call(),
          campaign.methods.totalRaised().call(),
          campaign.methods.principalEscrow().call(),
          campaign.methods.revenueEscrow().call(),
          campaign.methods.initialTotalShares().call(),
          campaign.methods.state().call(),
          campaign.methods.publicMetadataCid().call(),
          campaign.methods.legalDocCid().call(),
          campaign.methods.currentMilestoneIndex().call(),
          campaign.methods.getMilestonesCount().call(),
          campaign.methods.getInvestorsCount().call(),
          campaign.methods.QUORUM_BPS().call(),
          campaign.methods.DEFAULT_SUPERMAJORITY_BPS().call(),
          campaign.methods.DISPUTE_GRACE_PERIOD().call(),
          campaign.methods.disputeOpenedAt().call(),
          campaign.methods.disputeRound().call(),
          campaign.methods.defaultConfirmVotes().call(),
          campaign.methods.defaultRefundPool().call(),
          campaign.methods.defaultPoolRemaining().call(),
        ]);

        const milestonesCount = Number(milestonesCountRaw ?? 0);
        const rawMilestones = await Promise.all(
          Array.from({ length: milestonesCount }, (_, i) =>
            campaign.methods.getMilestone(i).call() as Promise<RawMilestoneTuple>
          )
        );
        const milestones = rawMilestones.map((m, idx) => mapRawMilestone(idx, m));

        const publicMetadataCid = String(publicMetadataCidRaw ?? "");
        const metadata = publicMetadataCid
          ? await fetchJsonFromIpfs<PublicCampaignMetadata>(publicMetadataCid)
          : null;

        const campaignId = toBigInt(campaignIdRaw);
        const sharePrice = toBigInt(sharePriceRaw);
        const currentMilestoneIndex = Number(currentMilestoneIndexRaw ?? 0);

        const nextDetail: CampaignDetailState = {
          isRegistered,
          campaignId,
          address: validAddress,
          issuer: String(issuerRaw ?? ""),
          fundingGoal: toBigInt(fundingGoalRaw),
          hardCap: toBigInt(hardCapRaw),
          sharePrice,
          deadline: toBigInt(deadlineRaw),
          issuerDeposit: toBigInt(issuerDepositRaw),
          issuerDepositBalance: toBigInt(issuerDepositBalanceRaw),
          milestoneVotePeriod: toBigInt(milestoneVotePeriodRaw),
          totalRaised: toBigInt(totalRaisedRaw),
          principalEscrow: toBigInt(principalEscrowRaw),
          revenueEscrow: toBigInt(revenueEscrowRaw),
          initialTotalShares: toBigInt(initialTotalSharesRaw),
          state: normalizeCampaignState(stateRaw),
          publicMetadataCid,
          legalDocCid: String(legalDocCidRaw ?? ""),
          currentMilestoneIndex,
          investorsCount: Number(investorsCountRaw ?? 0),
          quorumBps: Number(quorumBpsRaw ?? 5000),
          defaultSupermajorityBps: Number(defaultSupermajorityBpsRaw ?? 6667),
          disputeGracePeriod: toBigInt(disputeGracePeriodRaw),
          disputeOpenedAt: toBigInt(disputeOpenedAtRaw),
          disputeRound: toBigInt(disputeRoundRaw),
          defaultConfirmVotes: toBigInt(defaultConfirmVotesRaw),
          defaultRefundPool: toBigInt(defaultRefundPoolRaw),
          defaultPoolRemaining: toBigInt(defaultPoolRemainingRaw),
          milestones,
          metadata,
        };

        setDetail(nextDetail);
        setInvestEthInput((prev) =>
          prev.trim().length > 0 ? prev : formatEth(sharePrice, 6)
        );

        if (account) {
          const sharesContract = getInvestmentShares(false);
          const currentMilestone = milestones[currentMilestoneIndex];

          const voteKeyPromise =
            currentMilestone && currentMilestone.submissionRound > 0
              ? (() => {
                  const key = Web3.utils.soliditySha3(
                    { type: "uint256", value: currentMilestone.index.toString() },
                    {
                      type: "uint8",
                      value: currentMilestone.submissionRound.toString(),
                    },
                    { type: "address", value: account }
                  );
                  return key
                    ? (campaign.methods
                        .hasVotedInRound(key)
                        .call() as Promise<boolean>)
                    : Promise.resolve(false);
                })()
              : Promise.resolve(false);

          const [
            contributionRaw,
            initialClaimedRaw,
            wrappedKeyRaw,
            shareBalanceRaw,
            withdrawableRaw,
            withdrawnRaw,
            hasVotedDefaultRaw,
            transferLockRaw,
            hasVotedCurrentRaw,
          ] = await Promise.all([
            campaign.methods.contributions(account).call(),
            campaign.methods.initialSharesClaimedOrMinted(account).call(),
            campaign.methods.getWrappedDocumentKey(account).call(),
            sharesContract.methods
              .balanceOf(account, campaignId.toString())
              .call(),
            campaign.methods.withdrawableDividendOf(account).call(),
            campaign.methods.withdrawnDividends(account).call(),
            campaign.methods.hasVotedDefault(account).call(),
            campaign.methods.voteTransferLockUntil(account).call(),
            voteKeyPromise,
          ]);

          setUserState({
            contribution: toBigInt(contributionRaw),
            initialSharesClaimed: Boolean(initialClaimedRaw),
            wrappedKeyHex: String(wrappedKeyRaw ?? "0x"),
            shareBalance: toBigInt(shareBalanceRaw),
            withdrawableDividend: toBigInt(withdrawableRaw),
            withdrawnDividend: toBigInt(withdrawnRaw),
            hasVotedDefault: Boolean(hasVotedDefaultRaw),
            voteTransferLockUntil: toBigInt(transferLockRaw),
            hasVotedCurrentMilestone: Boolean(hasVotedCurrentRaw),
          });
        } else {
          setUserState(EMPTY_USER_STATE);
        }
      } catch (err) {
        setLoadError(decodeContractError(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      account,
      getCampaignContract,
      getCampaignFactory,
      getInvestmentShares,
      validAddress,
    ]
  );

  useEffect(() => {
    void loadCampaign(false);
  }, [loadCampaign, config.campaignFactory, config.rpcUrl]);

  async function copyToClipboard(key: string, value: string) {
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

  async function runTxAction(
    actionKey: string,
    successLabel: string,
    fn: () => Promise<unknown>
  ) {
    setBusyAction(actionKey);
    setTxError(null);
    setTxSuccess(null);

    try {
      const receipt = await fn();
      setTxSuccess({ label: successLabel, hash: extractTxHash(receipt) });
      await Promise.all([refreshChainMeta(), loadCampaign(true)]);
    } catch (err) {
      setTxError(decodeContractError(err));
    } finally {
      setBusyAction(null);
    }
  }

  // Investment validation
  const investmentPreview = useMemo(() => {
    if (!detail) {
      return {
        valid: false,
        amountWei: 0n,
        shares: 0n,
        error: null as string | null,
      };
    }

    const trimmed = investEthInput.trim();
    if (!trimmed) {
      return { valid: false, amountWei: 0n, shares: 0n, error: null };
    }

    let amountWei: bigint;
    try {
      amountWei = BigInt(parseEthToWei(trimmed));
    } catch {
      return {
        valid: false,
        amountWei: 0n,
        shares: 0n,
        error: "Saisissez un montant ETH numerique valide.",
      };
    }

    if (amountWei < detail.sharePrice) {
      return {
        valid: false,
        amountWei,
        shares: 0n,
        error: `Le montant minimal correspond a 1 part (${formatEth(detail.sharePrice, 6)} ETH).`,
      };
    }

    if (detail.sharePrice > 0n && amountWei % detail.sharePrice !== 0n) {
      return {
        valid: false,
        amountWei,
        shares: 0n,
        error: `Le montant doit etre un multiple exact de ${formatEth(detail.sharePrice, 6)} ETH.`,
      };
    }

    const remainingWei =
      detail.hardCap > detail.totalRaised
        ? detail.hardCap - detail.totalRaised
        : 0n;
    if (amountWei > remainingWei) {
      return {
        valid: false,
        amountWei,
        shares: 0n,
        error: `Depasse la capacite restante (${formatEth(remainingWei, 4)} ETH).`,
      };
    }

    return {
      valid: true,
      amountWei,
      shares: detail.sharePrice > 0n ? amountWei / detail.sharePrice : 0n,
      error: null,
    };
  }, [detail, investEthInput]);

  async function handleInvestSubmit(e: FormEvent) {
    e.preventDefault();
    if (!detail || !account || !investmentPreview.valid) return;

    setInvestStep(1);
    try {
      await runTxAction(
        "invest",
        `Souscription confirmee (${investmentPreview.shares.toString()} part${
          investmentPreview.shares > 1n ? "s" : ""
        })`,
        async () => {
          const campaignRead = getCampaignContract(detail.address, false);
          const nonceRaw = (await campaignRead.methods
            .nonces(account)
            .call()) as bigint | string | number;
          const nonce = BigInt(nonceRaw);
          const sigDeadline = BigInt(
            Math.max(effectiveNow, Math.floor(Date.now() / 1000)) + 3600
          );

          const signature = await signInvestmentConsent({
            chainId: config.chainId,
            campaignAddress: detail.address,
            campaignId: detail.campaignId,
            investor: account,
            legalDocCid: detail.legalDocCid,
            amountWei: investmentPreview.amountWei,
            nonce,
            sigDeadline,
          });

          setInvestStep(2);
          const campaignWrite = getCampaignContract(detail.address, true);
          return campaignWrite.methods
            .invest(detail.legalDocCid, sigDeadline.toString(), signature)
            .send({
              from: account,
              value: investmentPreview.amountWei.toString(),
            });
        }
      );
    } finally {
      setInvestStep(0);
    }
  }

  function handleStepShares(delta: number) {
    if (!detail || detail.sharePrice <= 0n) return;
    const currentShares = investmentPreview.shares > 0n ? investmentPreview.shares : 0n;
    const remainingShares =
      detail.hardCap > detail.totalRaised
        ? (detail.hardCap - detail.totalRaised) / detail.sharePrice
        : 0n;
    let next = currentShares + BigInt(delta);
    if (next < 1n) next = 1n;
    if (remainingShares > 0n && next > remainingShares) next = remainingShares;
    setInvestEthInput(formatEth(next * detail.sharePrice, 6));
  }

  async function handleFinalizeCampaign() {
    if (!detail || !account) return;
    await runTxAction("finalizeCampaign", "Campagne finalisee on-chain", async () => {
      const campaignWrite = getCampaignContract(detail.address, true);
      return campaignWrite.methods.finalizeCampaign().send({ from: account });
    });
  }

  async function handleRefund() {
    if (!detail || !account) return;
    await runTxAction("refund", "Remboursement integral transfere", async () => {
      const campaignWrite = getCampaignContract(detail.address, true);
      return campaignWrite.methods.refund().send({ from: account });
    });
  }

  async function handleClaimInitialShares() {
    if (!detail || !account) return;
    await runTxAction(
      "claimInitialShares",
      "Parts ERC-1155 initiales reclamees",
      async () => {
        const campaignWrite = getCampaignContract(detail.address, true);
        return campaignWrite.methods.claimInitialShares().send({ from: account });
      }
    );
  }

  async function handleClaimRevenue() {
    if (!detail || !account) return;
    await runTxAction("claimRevenue", "Dividendes retires avec succes", async () => {
      const campaignWrite = getCampaignContract(detail.address, true);
      return campaignWrite.methods.claimRevenue().send({ from: account });
    });
  }

  async function handleClaimDefaultRefund() {
    if (!detail || !account) return;
    await runTxAction(
      "claimDefaultRefund",
      "Remboursement pro rata de liquidation transfere",
      async () => {
        const campaignWrite = getCampaignContract(detail.address, true);
        return campaignWrite.methods.claimDefaultRefund().send({ from: account });
      }
    );
  }

  async function handleVoteMilestone(mIndex: number, support: boolean) {
    if (!detail || !account) return;
    await runTxAction(
      `vote-${mIndex}-${support ? "for" : "against"}`,
      support
        ? `Vote d'approbation enregistre pour le jalon #${mIndex + 1}`
        : `Vote de rejet enregistre pour le jalon #${mIndex + 1}`,
      async () => {
        const campaignWrite = getCampaignContract(detail.address, true);
        return campaignWrite.methods
          .voteOnMilestone(mIndex, support)
          .send({ from: account });
      }
    );
  }

  async function handleFinalizeMilestoneVote(mIndex: number) {
    if (!detail || !account) return;
    await runTxAction(
      `finalize-vote-${mIndex}`,
      `Scrutin du jalon #${mIndex + 1} cloture`,
      async () => {
        const campaignWrite = getCampaignContract(detail.address, true);
        return campaignWrite.methods
          .finalizeMilestoneVote(mIndex)
          .send({ from: account });
      }
    );
  }

  async function handleInitiateDispute(mIndex: number) {
    if (!detail || !account) return;
    await runTxAction(
      `dispute-${mIndex}`,
      `Litige ouvert sur le jalon #${mIndex + 1}`,
      async () => {
        const rawReason = disputeReasonInput.trim();
        let reasonCid = rawReason;
        if (
          !rawReason ||
          (!rawReason.startsWith("bafy") && !rawReason.startsWith("Qm"))
        ) {
          reasonCid = await uploadJsonToIpfs({
            type: "MilestoneDispute",
            campaignAddress: detail.address,
            campaignId: detail.campaignId.toString(),
            milestoneIndex: mIndex,
            initiatedBy: account,
            reason:
              rawReason ||
              "Conditions contractuelles de litige reunies (double rejet ou echeance depassee).",
            createdAt: new Date().toISOString(),
          });
        }

        const campaignWrite = getCampaignContract(detail.address, true);
        return campaignWrite.methods
          .initiateDispute(mIndex, reasonCid)
          .send({ from: account });
      }
    );
  }

  async function handleVoteConfirmDefault() {
    if (!detail || !account) return;
    await runTxAction(
      "voteConfirmDefault",
      "Vote de confirmation de defaut enregistre",
      async () => {
        const campaignWrite = getCampaignContract(detail.address, true);
        return campaignWrite.methods.voteConfirmDefault().send({ from: account });
      }
    );
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          <span>Retour au catalogue</span>
        </Link>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <DetailPanelSkeleton />
            <DetailPanelSkeleton />
          </div>
          <div className="lg:col-span-5">
            <DetailPanelSkeleton />
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !detail) {
    return (
      <div className="space-y-5">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          <span>Retour au catalogue</span>
        </Link>
        <section className="rounded-[16px] bg-surface p-6 shadow-deed">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-carmine/10 text-carmine">
              <AlertTriangle className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <h1 className="font-display text-2xl text-ink">
                Impossible de charger cet acte de campagne
              </h1>
              <p className="mt-1 text-sm text-carmine">
                {loadError || "Contrat de campagne introuvable."}
              </p>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const title =
    detail.metadata?.title ||
    `Campagne notariale #${detail.campaignId.toString()}`;
  const isCampaignIssuer = Boolean(
    account && detail.issuer.toLowerCase() === account.toLowerCase()
  );
  const hasWrappedKey = Boolean(
    userState.wrappedKeyHex && userState.wrappedKeyHex !== "0x"
  );
  const canAccessDocs = Boolean(
    account &&
      (hasWrappedKey ||
        isCampaignIssuer ||
        isNotary ||
        userState.shareBalance > 0n ||
        userState.contribution > 0n)
  );

  const goalPct = computePercent(detail.totalRaised, detail.fundingGoal);
  const hardCapPct = computePercent(detail.totalRaised, detail.hardCap);
  const remainingHardCap =
    detail.hardCap > detail.totalRaised
      ? detail.hardCap - detail.totalRaised
      : 0n;
  const remainingShares =
    detail.sharePrice > 0n ? remainingHardCap / detail.sharePrice : 0n;
  const canFinalizeCampaign =
    detail.state === CampaignState.Active &&
    (effectiveNow >= Number(detail.deadline) ||
      detail.totalRaised >= detail.hardCap);
  const campaignExpired = effectiveNow >= Number(detail.deadline);
  const ownershipPct = computePercent(
    userState.shareBalance,
    detail.initialTotalShares
  );

  const disputeGraceEndsAt = detail.disputeOpenedAt + detail.disputeGracePeriod;
  const gracePeriodElapsed =
    detail.disputeOpenedAt > 0n && effectiveNow >= Number(disputeGraceEndsAt);
  const defaultVotesPct = computePercent(
    detail.defaultConfirmVotes,
    detail.initialTotalShares
  );
  const defaultSupermajorityPct = detail.defaultSupermajorityBps / 100;

  const estimatedDefaultPayout =
    detail.state === CampaignState.EnDefaut &&
    detail.initialTotalShares > 0n &&
    userState.shareBalance > 0n
      ? (() => {
          const raw =
            (userState.shareBalance * detail.defaultRefundPool) /
            detail.initialTotalShares;
          return raw > detail.defaultPoolRemaining
            ? detail.defaultPoolRemaining
            : raw;
        })()
      : 0n;

  const hasPendingInitialShares =
    detail.state !== CampaignState.Active &&
    detail.state !== CampaignState.Echouee &&
    userState.contribution > 0n &&
    !userState.initialSharesClaimed;

  const isTransferLocked =
    userState.voteTransferLockUntil > 0n &&
    BigInt(effectiveNow) < userState.voteTransferLockUntil;

  return (
    <div className="space-y-6">
      {/* Top breadcrumb & refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          <span>Retour au registre des campagnes</span>
        </Link>

        <div className="flex items-center gap-2">
          {isCampaignIssuer && (
            <Link
              to={`/issuer/campaigns/${detail.address}`}
              className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-ivory/65 px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory"
            >
              <span>Espace porteur</span>
              <ArrowRight className="size-3.5" strokeWidth={1.75} />
            </Link>
          )}
          <button
            type="button"
            onClick={() => void loadCampaign(true)}
            disabled={refreshing}
            aria-busy={refreshing}
            className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted disabled:opacity-60"
          >
            <RefreshCw
              className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            <span>Actualiser</span>
          </button>
        </div>
      </div>

      {/* Transaction feedback banners */}
      {txError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[14px] bg-carmine/10 p-4 text-sm text-carmine"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p className="leading-relaxed">{txError}</p>
        </div>
      )}

      {txSuccess && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-olive/12 p-4 text-sm text-olive"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-4 shrink-0" strokeWidth={1.75} />
            <span className="font-medium">{txSuccess.label}</span>
          </div>
          {txSuccess.hash && (
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-xs text-ink">
                Tx : {shortenAddress(txSuccess.hash, 10, 8)}
              </span>
              {getExplorerTxUrl(config.chainId, txSuccess.hash) && (
                <a
                  href={getExplorerTxUrl(config.chainId, txSuccess.hash)!}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-ink hover:underline"
                >
                  <span>Etherscan</span>
                  <ExternalLink className="size-3.5" strokeWidth={1.75} />
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {!detail.isRegistered && (
        <div className="flex items-start gap-3 rounded-[14px] bg-carmine/10 p-4 text-sm text-carmine">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>
            Attention : ce contrat n&apos;est pas enregistre dans{" "}
            <span className="font-mono">CampaignFactory</span>.
          </p>
        </div>
      )}

      {/* Asymmetric 60/40 workspace */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN (60%) */}
        <div className="space-y-5 lg:col-span-7">
          {/* Focused section tabs */}
          <nav
            aria-label="Sections de l'acte"
            className="flex flex-wrap items-center gap-1.5 rounded-[12px] bg-surface p-1.5 shadow-deed"
          >
            {(
              [
                { id: "overview" as const, label: "Apercu de l'acte" },
                { id: "documents" as const, label: "Dossier chiffre (IPFS)" },
                {
                  id: "milestones" as const,
                  label: `Jalons & Votes (${detail.milestones.length})`,
                },
                ...(detail.state === CampaignState.EnLitige
                  ? [{ id: "dispute" as const, label: "Litige actif" }]
                  : []),
              ]
            ).map((tab) => {
              const active = detailTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDetailTab(tab.id)}
                  className={`btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? tab.id === "dispute"
                        ? "bg-carmine text-white"
                        : "bg-slate-ink text-white"
                      : tab.id === "dispute"
                        ? "bg-carmine/10 text-carmine hover:bg-carmine/15"
                        : "text-ink-muted hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Immutable on-chain deed summary */}
          {detailTab === "overview" && (
          <section className="rounded-[16px] bg-surface p-6 shadow-deed">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <CampaignStatusPill state={detail.state} />
                  <span className="tabular text-xs font-medium text-ink-muted">
                    Acte #{detail.campaignId.toString()}
                  </span>
                </div>
                <h1 className="mt-3 font-display text-3xl leading-tight text-ink sm:text-4xl">
                  {title}
                </h1>
                {(detail.metadata?.location ||
                  detail.metadata?.category ||
                  detail.metadata?.issuerName) && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                    {detail.metadata.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin
                          className="size-3.5 text-sienna"
                          strokeWidth={1.75}
                        />
                        <span>{detail.metadata.location}</span>
                      </span>
                    )}
                    {detail.metadata.category && (
                      <span>{detail.metadata.category}</span>
                    )}
                    {detail.metadata.issuerName && (
                      <span>Porteur : {detail.metadata.issuerName}</span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {detail.metadata?.summary && (
              <p className="mt-4 text-sm leading-relaxed text-ink-muted">
                {detail.metadata.summary}
              </p>
            )}

            {/* Funding progress bar */}
            <div className="mt-6 rounded-[10px] bg-canvas p-4">
              <div className="tabular flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <span className="font-display text-3xl text-ink">
                    {formatEth(detail.totalRaised, 4)}
                  </span>{" "}
                  <span className="text-sm font-medium text-ink-muted">
                    ETH collectes
                  </span>
                </div>
                <div className="text-right text-xs text-ink-muted">
                  <span className="font-semibold text-ink">
                    {goalPct.toFixed(1)} %
                  </span>{" "}
                  de l&apos;objectif ({formatEth(detail.fundingGoal, 2)} ETH)
                </div>
              </div>

              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    detail.totalRaised >= detail.fundingGoal
                      ? "bg-olive"
                      : "bg-sienna"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, goalPct))}%` }}
                />
              </div>

              <div className="tabular mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                <span>
                  Plafond (hard cap) : {formatEth(detail.hardCap, 2)} ETH (
                  {hardCapPct.toFixed(1)} %)
                </span>
                <span>
                  {detail.investorsCount} souscripteur
                  {detail.investorsCount > 1 ? "s" : ""}
                </span>
              </div>
            </div>

            {/* Financial & temporal parameters grid */}
            <dl className="tabular mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-[10px] bg-canvas p-3.5">
                <dt className="text-xs text-ink-muted">Prix d&apos;une part</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">
                  {formatEth(detail.sharePrice, 4)} ETH
                </dd>
              </div>
              <div className="rounded-[10px] bg-canvas p-3.5">
                <dt className="text-xs text-ink-muted">Caution emetteur</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">
                  {formatEth(detail.issuerDeposit, 4)} ETH
                </dd>
              </div>
              <div className="rounded-[10px] bg-canvas p-3.5">
                <dt className="text-xs text-ink-muted">Sequestre principal</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">
                  {formatEth(detail.principalEscrow, 4)} ETH
                </dd>
              </div>
              <div className="rounded-[10px] bg-canvas p-3.5">
                <dt className="text-xs text-ink-muted">Cloture collecte</dt>
                <dd className="mt-1 text-xs font-semibold text-ink">
                  {formatDateTime(detail.deadline)}
                </dd>
              </div>
              <div className="rounded-[10px] bg-canvas p-3.5">
                <dt className="text-xs text-ink-muted">Fenetre de vote</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">
                  {formatDuration(detail.milestoneVotePeriod)}
                </dd>
              </div>
              <div className="rounded-[10px] bg-canvas p-3.5">
                <dt className="text-xs text-ink-muted">Parts emises</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">
                  {detail.initialTotalShares > 0n
                    ? detail.initialTotalShares.toString()
                    : "A la finalisation"}
                </dd>
              </div>
            </dl>

            {/* Immutable addresses & CID */}
            <div className="mt-5 space-y-2.5 border-t border-slate-ink/10 pt-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5">
                <span className="font-medium text-ink-muted">
                  Contrat InvestmentCampaign
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-ink">
                    {shortenAddress(detail.address, 10, 8)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard("campaign", detail.address)}
                    className="btn-tactile inline-flex items-center gap-1 rounded-[6px] bg-surface px-2 py-1 text-[11px] font-medium text-ink shadow-deed hover:bg-surface-muted"
                  >
                    {copiedKey === "campaign" ? (
                      <Check className="size-3 text-olive" strokeWidth={1.75} />
                    ) : (
                      <Copy className="size-3" strokeWidth={1.75} />
                    )}
                    <span>{copiedKey === "campaign" ? "Copie" : "Copier"}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5">
                <span className="font-medium text-ink-muted">
                  Porteur de projet (emetteur)
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-ink">
                    {shortenAddress(detail.issuer, 10, 8)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard("issuer", detail.issuer)}
                    className="btn-tactile inline-flex items-center gap-1 rounded-[6px] bg-surface px-2 py-1 text-[11px] font-medium text-ink shadow-deed hover:bg-surface-muted"
                  >
                    {copiedKey === "issuer" ? (
                      <Check className="size-3 text-olive" strokeWidth={1.75} />
                    ) : (
                      <Copy className="size-3" strokeWidth={1.75} />
                    )}
                    <span>{copiedKey === "issuer" ? "Copie" : "Copier"}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5">
                <span className="font-medium text-ink-muted">
                  Controle notarial
                </span>
                <span className="text-ink">
                  Notaires accredites (IdentityRegistry)
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5">
                <span className="font-medium text-ink-muted">
                  CID dossier juridique (legalDocCid)
                </span>
                <div className="flex min-w-0 items-center gap-2">
                  <span className="max-w-[220px] truncate font-mono text-ink sm:max-w-[300px]">
                    {detail.legalDocCid || "Non renseigne"}
                  </span>
                  {detail.legalDocCid && (
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboard("legalCid", detail.legalDocCid)
                      }
                      className="btn-tactile inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-surface px-2 py-1 text-[11px] font-medium text-ink shadow-deed hover:bg-surface-muted"
                    >
                      {copiedKey === "legalCid" ? (
                        <Check
                          className="size-3 text-olive"
                          strokeWidth={1.75}
                        />
                      ) : (
                        <Copy className="size-3" strokeWidth={1.75} />
                      )}
                      <span>
                        {copiedKey === "legalCid" ? "Copie" : "Copier"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
          )}

          {/* Encrypted Legal Document Viewer */}
          {detailTab === "documents" && (
          <EncryptedDocumentViewer
            legalDocCid={detail.legalDocCid}
            wrappedKeyHex={userState.wrappedKeyHex}
            canAccess={canAccessDocs}
            onRequestAccessHint="Le porteur ou le notaire doit accorder l'acces via grantDocumentAccess apres votre verification KYC pour deposer votre cle AES enveloppee."
          />
          )}

          {/* Dispute Arbitration / Investor Default Supermajority Panel (when EnLitige) */}
          {detailTab === "dispute" && detail.state === CampaignState.EnLitige && (
            <section className="rounded-[16px] bg-surface p-6 shadow-deed ring-1 ring-carmine/25">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-carmine/12 text-carmine">
                  <Gavel className="size-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-2xl text-ink">
                    Procedure de litige et valve de defaut
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-ink-muted">
                    Un litige a ete ouvert le{" "}
                    <span className="tabular font-medium text-ink">
                      {formatDateTime(detail.disputeOpenedAt)}
                    </span>
                    . Le notaire dispose d&apos;une periode de grace de{" "}
                    <span className="tabular font-medium text-ink">
                      {formatDuration(detail.disputeGracePeriod)}
                    </span>{" "}
                    pour arbitrer (prolongation ou confirmation de defaut). Passe
                    ce delai, les investisseurs peuvent confirmer le defaut a la
                    supermajorite de{" "}
                    <span className="tabular font-medium text-ink">
                      {defaultSupermajorityPct.toFixed(2)} %
                    </span>
                    .
                  </p>
                </div>
              </div>

              <div className="mt-4 rounded-[10px] bg-canvas p-4">
                <div className="tabular flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-ink">
                    Votes de confirmation de defaut :{" "}
                    {detail.defaultConfirmVotes.toString()} /{" "}
                    {detail.initialTotalShares.toString()} parts
                  </span>
                  <span className="font-semibold text-carmine">
                    {defaultVotesPct.toFixed(2)} % /{" "}
                    {defaultSupermajorityPct.toFixed(2)} % requis
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full rounded-full bg-carmine transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.max(0, defaultVotesPct))}%`,
                    }}
                  />
                </div>
                <p className="tabular mt-2.5 text-xs text-ink-muted">
                  Fin de la periode de grace arbitrale :{" "}
                  <span className="font-medium text-ink">
                    {formatDateTime(disputeGraceEndsAt)}
                  </span>
                </p>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                {isConnected &&
                  !isWrongNetwork &&
                  isVerified &&
                  userState.shareBalance > 0n &&
                  !userState.hasVotedDefault && (
                    <button
                      type="button"
                      disabled={!gracePeriodElapsed || busyAction !== null}
                      aria-busy={busyAction === "voteConfirmDefault"}
                      onClick={() => void handleVoteConfirmDefault()}
                      className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-carmine px-4 py-2 text-sm font-medium text-white hover:bg-carmine/90 disabled:opacity-50"
                    >
                      {busyAction === "voteConfirmDefault" ? (
                        <Loader2
                          className="size-4 animate-spin"
                          strokeWidth={1.75}
                        />
                      ) : (
                        <Scale className="size-4" strokeWidth={1.75} />
                      )}
                      <span>
                        {gracePeriodElapsed
                          ? "Voter la confirmation du defaut"
                          : "Periode de grace notariale en cours"}
                      </span>
                    </button>
                  )}

                {userState.hasVotedDefault && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-olive">
                    <CheckCircle2 className="size-4" strokeWidth={1.75} />
                    <span>
                      Votre vote de confirmation de defaut est enregistre (parts
                      verrouillees durant le litige).
                    </span>
                  </span>
                )}

                {isNotary && (
                  <Link
                    to="/notary"
                    className="btn-tactile inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                  >
                    <span>Arbitrer dans la console notaire</span>
                    <ArrowRight className="size-4" strokeWidth={1.75} />
                  </Link>
                )}
              </div>
            </section>
          )}

          {/* Milestones & Governance */}
          {detailTab === "milestones" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-2xl text-ink">
                Echeancier des jalons et gouvernance
              </h2>
              <span className="tabular text-xs text-ink-muted">
                Quorum : {(detail.quorumBps / 100).toFixed(0)} % des parts emises
              </span>
            </div>

            <MilestoneTimeline
              milestones={detail.milestones}
              currentMilestoneIndex={detail.currentMilestoneIndex}
              totalShares={detail.initialTotalShares}
              quorumBps={detail.quorumBps}
              renderActions={(m) => {
                const isActiveExecutionMilestone =
                  detail.state === CampaignState.EnExecution &&
                  m.index === detail.currentMilestoneIndex;
                if (!isActiveExecutionMilestone) return null;

                const votingOpen =
                  m.status === MilestoneStatus.Submitted &&
                  effectiveNow < Number(m.votingDeadline);
                const totalVotes = m.votesFor + m.votesAgainst;
                const quorumReached =
                  detail.initialTotalShares > 0n &&
                  totalVotes * 10000n >=
                    detail.initialTotalShares * BigInt(detail.quorumBps);
                const irreversibleApproval =
                  quorumReached && m.votesFor * 2n > detail.initialTotalShares;
                const canFinalizeVote =
                  m.status === MilestoneStatus.Submitted &&
                  (effectiveNow >= Number(m.votingDeadline) ||
                    irreversibleApproval);

                const doubleRejected = m.rejectionCount >= 2;
                const expiredUnapproved =
                  effectiveNow > Number(m.deadline) &&
                  m.status !== MilestoneStatus.Approved &&
                  m.status !== MilestoneStatus.Paid;
                const canTriggerDispute =
                  (doubleRejected || expiredUnapproved) &&
                  (userState.shareBalance > 0n || isNotary);

                const canVoteNow =
                  votingOpen &&
                  isConnected &&
                  !isWrongNetwork &&
                  isVerified &&
                  userState.shareBalance > 0n &&
                  !userState.hasVotedCurrentMilestone;

                if (
                  !canVoteNow &&
                  !(votingOpen && userState.hasVotedCurrentMilestone) &&
                  !canFinalizeVote &&
                  !canTriggerDispute
                ) {
                  return null;
                }

                return (
                  <div className="w-full space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {canVoteNow && (
                        <>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            aria-busy={busyAction === `vote-${m.index}-for`}
                            onClick={() => void handleVoteMilestone(m.index, true)}
                            className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] bg-olive px-3.5 py-2 text-xs font-medium text-white hover:bg-olive/90 disabled:opacity-60"
                          >
                            {busyAction === `vote-${m.index}-for` ? (
                              <Loader2
                                className="size-3.5 animate-spin"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <ThumbsUp className="size-3.5" strokeWidth={1.75} />
                            )}
                            <span>Approuver</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            aria-busy={busyAction === `vote-${m.index}-against`}
                            onClick={() =>
                              void handleVoteMilestone(m.index, false)
                            }
                            className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] bg-carmine px-3.5 py-2 text-xs font-medium text-white hover:bg-carmine/90 disabled:opacity-60"
                          >
                            {busyAction === `vote-${m.index}-against` ? (
                              <Loader2
                                className="size-3.5 animate-spin"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <ThumbsDown
                                className="size-3.5"
                                strokeWidth={1.75}
                              />
                            )}
                            <span>Rejeter</span>
                          </button>
                        </>
                      )}

                      {votingOpen && userState.hasVotedCurrentMilestone && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-olive">
                          <CheckCircle2 className="size-4" strokeWidth={1.75} />
                          <span>
                            Votre vote ({userState.shareBalance.toString()} parts)
                            est enregistre pour ce tour.
                          </span>
                        </span>
                      )}

                      {canFinalizeVote && isConnected && !isWrongNetwork && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          aria-busy={busyAction === `finalize-vote-${m.index}`}
                          onClick={() =>
                            void handleFinalizeMilestoneVote(m.index)
                          }
                          className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] bg-slate-ink px-3.5 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-60"
                        >
                          {busyAction === `finalize-vote-${m.index}` ? (
                            <Loader2
                              className="size-3.5 animate-spin"
                              strokeWidth={1.75}
                            />
                          ) : (
                            <CheckCircle2
                              className="size-3.5"
                              strokeWidth={1.75}
                            />
                          )}
                          <span>Cloturer le scrutin</span>
                        </button>
                      )}
                    </div>

                    {canVoteNow && (
                      <p className="text-xs text-ink-muted">
                        Le vote verrouille temporairement le transfert de vos
                        parts ERC-1155 jusqu&apos;a la cloture du scrutin (
                        <span className="tabular">
                          {formatDateTime(m.votingDeadline)}
                        </span>
                        ).
                      </p>
                    )}

                    {canTriggerDispute && isConnected && !isWrongNetwork && (
                      <div className="rounded-[10px] bg-carmine/8 p-3.5">
                        <p className="text-xs font-semibold text-carmine">
                          Ouverture d&apos;un litige arbitral disponible
                        </p>
                        <p className="mt-1 text-xs text-ink-muted">
                          {doubleRejected
                            ? "Ce jalon a atteint 2 rejets consecutifs."
                            : "L'echeance contractuelle de ce jalon est depassee sans approbation."}
                        </p>
                        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                          <input
                            type="text"
                            value={disputeReasonInput}
                            onChange={(e) =>
                              setDisputeReasonInput(e.target.value)
                            }
                            placeholder="Motif du litige ou CID IPFS (optionnel)"
                            className="flex-1 rounded-[8px] border border-carmine/25 bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted/70"
                          />
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            aria-busy={busyAction === `dispute-${m.index}`}
                            onClick={() => void handleInitiateDispute(m.index)}
                            className="btn-tactile inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-carmine px-3.5 py-1.5 text-xs font-medium text-white hover:bg-carmine/90 disabled:opacity-60"
                          >
                            {busyAction === `dispute-${m.index}` ? (
                              <Loader2
                                className="size-3.5 animate-spin"
                                strokeWidth={1.75}
                              />
                            ) : (
                              <Gavel className="size-3.5" strokeWidth={1.75} />
                            )}
                            <span>Ouvrir un litige</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              }}
            />
          </section>
          )}
        </div>

        {/* RIGHT COLUMN (40% sticky action rail) */}
        <aside className="space-y-5 lg:sticky lg:top-[92px] lg:col-span-5">
          {/* STATE: ACTIVE */}
          {detail.state === CampaignState.Active && (
            <>
              <section className="rounded-[16px] bg-surface p-6 shadow-deed">
                <h2 className="font-display text-2xl text-ink">
                  Souscrire a cette campagne
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  Chaque souscription requiert une signature EIP-712{" "}
                  <span className="font-medium text-ink">InvestmentConsent</span>{" "}
                  engageant le montant et le CID du dossier juridique.
                </p>

                {userState.contribution > 0n && (
                  <div className="tabular mt-4 rounded-[10px] bg-olive/10 p-3.5 text-xs">
                    <p className="font-semibold text-olive">
                      Votre souscription enregistree
                    </p>
                    <p className="mt-1 text-ink">
                      {formatEth(userState.contribution, 4)} ETH (
                      {detail.sharePrice > 0n
                        ? (userState.contribution / detail.sharePrice).toString()
                        : "0"}{" "}
                      parts a la finalisation)
                    </p>
                  </div>
                )}

                {!isConnected ? (
                  <div className="mt-5 rounded-[10px] bg-canvas p-4">
                    <p className="text-sm text-ink-muted">
                      Connectez votre portefeuille MetaMask pour signer et
                      soumettre une souscription.
                    </p>
                    <button
                      type="button"
                      onClick={() => void connectWallet()}
                      className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                    >
                      <Wallet className="size-4" strokeWidth={1.75} />
                      <span>Connecter MetaMask</span>
                    </button>
                  </div>
                ) : isWrongNetwork ? (
                  <div className="mt-5 rounded-[10px] bg-carmine/10 p-4">
                    <p className="text-sm text-carmine">
                      Basculez sur le reseau local configure (Chain ID{" "}
                      <span className="tabular font-semibold">
                        {config.chainId}
                      </span>
                      ) pour investir.
                    </p>
                    <button
                      type="button"
                      onClick={() => void switchToLocalNetwork()}
                      className="btn-tactile mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                    >
                      <span>Basculer sur le reseau local</span>
                    </button>
                  </div>
                ) : !isVerified || !isInvestor ? (
                  <div className="mt-5 rounded-[10px] bg-ivory/50 p-4">
                    <p className="text-sm font-medium text-ink">
                      Accreditation Investisseur KYC requise
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      Votre compte doit disposer du statut VERIFIED et du role
                      INVESTOR_ROLE dans IdentityRegistry pour souscrire.
                    </p>
                    <Link
                      to="/onboarding"
                      className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                    >
                      <ShieldCheck className="size-4" strokeWidth={1.75} />
                      <span>Completer mon dossier KYC</span>
                    </Link>
                  </div>
                ) : campaignExpired || remainingHardCap === 0n ? (
                  <div className="mt-5 rounded-[10px] bg-canvas p-4 text-sm text-ink-muted">
                    {remainingHardCap === 0n
                      ? "Le plafond maximum (hard cap) est atteint. La campagne peut etre finalisee ci-dessous."
                      : "La date limite de collecte est echue. Lancez la finalisation pour ouvrir l'execution ou le remboursement."}
                  </div>
                ) : (
                  <form onSubmit={handleInvestSubmit} className="mt-5 space-y-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="invest-eth"
                          className="text-xs font-medium text-ink"
                        >
                          Montant a investir (ETH)
                        </label>
                        <span className="tabular text-xs text-ink-muted">
                          Disponible : {formatEth(remainingHardCap, 4)} ETH (
                          {remainingShares.toString()} parts)
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleStepShares(-1)}
                          className="btn-tactile flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-surface-muted text-sm font-semibold text-ink hover:bg-ivory/60"
                          aria-label="Retirer une part"
                        >
                          -
                        </button>
                        <input
                          id="invest-eth"
                          type="text"
                          inputMode="decimal"
                          value={investEthInput}
                          onChange={(e) => setInvestEthInput(e.target.value)}
                          placeholder={formatEth(detail.sharePrice, 4)}
                          className="tabular w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm font-medium text-ink"
                        />
                        <button
                          type="button"
                          onClick={() => handleStepShares(1)}
                          className="btn-tactile flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-surface-muted text-sm font-semibold text-ink hover:bg-ivory/60"
                          aria-label="Ajouter une part"
                        >
                          +
                        </button>
                      </div>

                      {investmentPreview.error && (
                        <p className="mt-1.5 text-xs text-carmine">
                          {investmentPreview.error}
                        </p>
                      )}
                    </div>

                    <div className="tabular space-y-1.5 rounded-[10px] bg-canvas p-3.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-ink-muted">Prix unitaire</span>
                        <span className="font-medium text-ink">
                          {formatEth(detail.sharePrice, 6)} ETH / part
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-ink-muted">
                          Parts equivalentes
                        </span>
                        <span className="font-semibold text-ink">
                          {investmentPreview.shares.toString()} part
                          {investmentPreview.shares > 1n ? "s" : ""}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-ink/8 pt-1.5">
                        <span className="text-ink-muted">CID signe EIP-712</span>
                        <span className="max-w-[160px] truncate font-mono text-ink">
                          {detail.legalDocCid}
                        </span>
                      </div>
                    </div>

                    {busyAction === "invest" && investStep > 0 && (
                      <TransactionStepper
                        title="Progression de la souscription"
                        chainId={config.chainId}
                        steps={[
                          {
                            label: "1. Signature EIP-712 (0 gaz)",
                            detail: "Confirmez l'acte dans MetaMask",
                            state: investStep === 1 ? "active" : "done",
                          },
                          {
                            label: "2. Envoi ETH sur la blockchain",
                            detail: "Confirmation du sequestre on-chain",
                            state: investStep === 2 ? "active" : "pending",
                          },
                        ]}
                      />
                    )}

                    <button
                      type="submit"
                      disabled={!investmentPreview.valid || busyAction !== null}
                      aria-busy={busyAction === "invest"}
                      className="btn-tactile inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-ink disabled:opacity-50"
                    >
                      {busyAction === "invest" ? (
                        <>
                          <Loader2
                            className="size-4 animate-spin"
                            strokeWidth={1.75}
                          />
                          <span>Signature EIP-712 et envoi...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="size-4" strokeWidth={1.75} />
                          <span>Signer le consentement et investir</span>
                        </>
                      )}
                    </button>
                  </form>
                )}
              </section>

              {/* Finalize campaign block */}
              {canFinalizeCampaign && (
                <section className="rounded-[16px] bg-surface p-6 shadow-deed ring-1 ring-sienna/30">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-ivory/60 text-sienna">
                      <Calendar className="size-4" strokeWidth={1.75} />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-ink">
                        Finalisation de la collecte disponible
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                        {detail.totalRaised >= detail.fundingGoal
                          ? "L'objectif est atteint : la finalisation fera passer la campagne en EnExecution et emettra les parts ERC-1155."
                          : "L'objectif n'a pas ete atteint avant l'echeance : la finalisation placera la campagne en Echouee et ouvrira les remboursements."}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={
                      !isConnected || isWrongNetwork || busyAction !== null
                    }
                    aria-busy={busyAction === "finalizeCampaign"}
                    onClick={() => void handleFinalizeCampaign()}
                    className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-sienna px-4 py-2 text-sm font-medium text-white hover:bg-sienna/90 disabled:opacity-50"
                  >
                    {busyAction === "finalizeCampaign" ? (
                      <>
                        <Loader2
                          className="size-4 animate-spin"
                          strokeWidth={1.75}
                        />
                        <span>Finalisation en cours...</span>
                      </>
                    ) : (
                      <span>Finaliser la campagne</span>
                    )}
                  </button>
                </section>
              )}
            </>
          )}

          {/* STATE: ECHOUEE */}
          {detail.state === CampaignState.Echouee && (
            <section className="rounded-[16px] bg-surface p-6 shadow-deed">
              <h2 className="font-display text-2xl text-ink">
                Campagne echouee — remboursement integral
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                L&apos;objectif minimal de{" "}
                <span className="tabular font-medium text-ink">
                  {formatEth(detail.fundingGoal, 2)} ETH
                </span>{" "}
                n&apos;a pas ete atteint. Chaque souscripteur peut retirer
                individuellement l&apos;integralite de sa contribution (modele
                Pull-over-Push).
              </p>

              <div className="tabular mt-4 rounded-[10px] bg-canvas p-4">
                <p className="text-xs text-ink-muted">
                  Montant remboursable pour votre portefeuille
                </p>
                <p className="mt-1 font-display text-3xl text-ink">
                  {formatEth(userState.contribution, 4)}{" "}
                  <span className="font-sans text-sm font-medium text-ink-muted">
                    ETH
                  </span>
                </p>
              </div>

              {!isConnected ? (
                <button
                  type="button"
                  onClick={() => void connectWallet()}
                  className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                >
                  <Wallet className="size-4" strokeWidth={1.75} />
                  <span>Connecter MetaMask</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    isWrongNetwork ||
                    userState.contribution === 0n ||
                    busyAction !== null
                  }
                  aria-busy={busyAction === "refund"}
                  onClick={() => void handleRefund()}
                  className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink disabled:opacity-50"
                >
                  {busyAction === "refund" ? (
                    <>
                      <Loader2
                        className="size-4 animate-spin"
                        strokeWidth={1.75}
                      />
                      <span>Remboursement en cours...</span>
                    </>
                  ) : (
                    <span>Reclamer mon remboursement</span>
                  )}
                </button>
              )}
            </section>
          )}

          {/* STATES: EN EXECUTION / CLOTUREE / EN LITIGE */}
          {(detail.state === CampaignState.EnExecution ||
            detail.state === CampaignState.Cloturee ||
            detail.state === CampaignState.EnLitige) && (
            <>
              <section className="rounded-[16px] bg-surface p-6 shadow-deed">
                <h2 className="font-display text-2xl text-ink">
                  Votre position et droits de gouvernance
                </h2>

                {!isConnected ? (
                  <div className="mt-4 rounded-[10px] bg-canvas p-4">
                    <p className="text-sm text-ink-muted">
                      Connectez votre portefeuille pour consulter vos parts
                      ERC-1155, voter sur les jalons ou retirer vos dividendes.
                    </p>
                    <button
                      type="button"
                      onClick={() => void connectWallet()}
                      className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                    >
                      <Wallet className="size-4" strokeWidth={1.75} />
                      <span>Connecter MetaMask</span>
                    </button>
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    <div className="tabular grid grid-cols-2 gap-3">
                      <div className="rounded-[10px] bg-canvas p-3.5">
                        <span className="block text-xs text-ink-muted">
                          Parts ERC-1155
                        </span>
                        <span className="mt-1 block font-display text-2xl text-ink">
                          {userState.shareBalance.toString()}
                        </span>
                      </div>
                      <div className="rounded-[10px] bg-canvas p-3.5">
                        <span className="block text-xs text-ink-muted">
                          Quote-part
                        </span>
                        <span className="mt-1 block font-display text-2xl text-ink">
                          {ownershipPct.toFixed(2)} %
                        </span>
                      </div>
                    </div>

                    {isTransferLocked && (
                      <div className="flex items-start gap-2.5 rounded-[10px] bg-ivory/50 p-3.5 text-xs text-ink">
                        <Lock
                          className="mt-0.5 size-4 shrink-0 text-sienna"
                          strokeWidth={1.75}
                        />
                        <p className="leading-relaxed">
                          Transferts verrouilles (protection anti-double vote)
                          jusqu&apos;a{" "}
                          <span className="tabular font-medium">
                            {userState.voteTransferLockUntil >
                            10_000_000_000n
                              ? "la resolution du litige"
                              : formatDateTime(userState.voteTransferLockUntil)}
                          </span>
                          .
                        </p>
                      </div>
                    )}

                    {/* Pending initial shares after KYC suspension or batch > 50 */}
                    {hasPendingInitialShares && (
                      <div className="rounded-[10px] bg-ivory/60 p-4">
                        <p className="text-sm font-semibold text-ink">
                          Parts initiales en attente de reclamation
                        </p>
                        <p className="tabular mt-1 text-xs leading-relaxed text-ink-muted">
                          Votre souscription de{" "}
                          {formatEth(userState.contribution, 4)} ETH donne droit
                          a{" "}
                          {detail.sharePrice > 0n
                            ? (
                                userState.contribution / detail.sharePrice
                              ).toString()
                            : "0"}{" "}
                          parts ERC-1155 non encore emises (suspension KYC lors
                          de la finalisation ou lot &gt; 50).
                        </p>
                        <button
                          type="button"
                          disabled={
                            isWrongNetwork ||
                            !isVerified ||
                            busyAction !== null
                          }
                          aria-busy={busyAction === "claimInitialShares"}
                          onClick={() => void handleClaimInitialShares()}
                          className="btn-tactile mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
                        >
                          {busyAction === "claimInitialShares" ? (
                            <Loader2
                              className="size-4 animate-spin"
                              strokeWidth={1.75}
                            />
                          ) : (
                            <CheckCircle2
                              className="size-4"
                              strokeWidth={1.75}
                            />
                          )}
                          <span>Reclamer mes parts initiales</span>
                        </button>
                      </div>
                    )}

                    {/* ERC-2222 Dividends */}
                    <div className="rounded-[10px] bg-canvas p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                          <Coins
                            className="size-4 text-sienna"
                            strokeWidth={1.75}
                          />
                          <span>Dividendes cumulables (ERC-2222)</span>
                        </span>
                        <span className="tabular text-xs text-ink-muted">
                          Sequestre revenus :{" "}
                          {formatEth(detail.revenueEscrow, 4)} ETH
                        </span>
                      </div>

                      <p className="tabular mt-2.5 font-display text-3xl text-ink">
                        {formatEth(userState.withdrawableDividend, 6)}{" "}
                        <span className="font-sans text-sm font-medium text-ink-muted">
                          ETH disponibles
                        </span>
                      </p>

                      {userState.withdrawnDividend > 0n && (
                        <p className="tabular mt-1 text-xs text-ink-muted">
                          Deja retires :{" "}
                          {formatEth(userState.withdrawnDividend, 6)} ETH
                        </p>
                      )}

                      <button
                        type="button"
                        disabled={
                          isWrongNetwork ||
                          !isVerified ||
                          userState.withdrawableDividend === 0n ||
                          busyAction !== null
                        }
                        aria-busy={busyAction === "claimRevenue"}
                        onClick={() => void handleClaimRevenue()}
                        className="btn-tactile mt-3.5 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
                      >
                        {busyAction === "claimRevenue" ? (
                          <>
                            <Loader2
                              className="size-4 animate-spin"
                              strokeWidth={1.75}
                            />
                            <span>Retrait en cours...</span>
                          </>
                        ) : (
                          <span>Reclamer mes dividendes</span>
                        )}
                      </button>
                    </div>

                    {userState.shareBalance > 0n && (
                      <div className="flex items-center justify-between border-t border-slate-ink/10 pt-3 text-xs">
                        <Link
                          to="/portfolio"
                          className="font-medium text-slate-ink hover:text-sienna"
                        >
                          Telecharger mon certificat PDF
                        </Link>
                        <Link
                          to="/market"
                          className="font-medium text-slate-ink hover:text-sienna"
                        >
                          Marche secondaire
                        </Link>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {isCampaignIssuer && (
                <section className="rounded-[16px] bg-surface p-5 shadow-deed">
                  <h3 className="text-sm font-semibold text-ink">
                    Administration porteur de projet
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    Accordez l&apos;acces au dossier chiffre, soumettez les
                    preuves de jalons, decaissez les tranches approuvees ou
                    distribuez des revenus.
                  </p>
                  <Link
                    to={`/issuer/campaigns/${detail.address}`}
                    className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink"
                  >
                    <span>Ouvrir le tableau de bord emetteur</span>
                    <ArrowRight className="size-4" strokeWidth={1.75} />
                  </Link>
                </section>
              )}
            </>
          )}

          {/* STATE: EN DEFAUT */}
          {detail.state === CampaignState.EnDefaut && (
            <>
              <section className="rounded-[16px] bg-surface p-6 shadow-deed ring-1 ring-carmine/25">
                <h2 className="font-display text-2xl text-ink">
                  Defaut confirme — liquidation pro rata
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                  Le sequestre principal restant et la caution emetteur saisie
                  forment le fonds de liquidation. Les transferts de parts sont
                  geles ; la reclamation brule vos parts contre votre quote-part
                  en ETH.
                </p>

                <dl className="tabular mt-4 space-y-2 rounded-[10px] bg-canvas p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <dt className="text-ink-muted">Fonds de liquidation initial</dt>
                    <dd className="font-semibold text-ink">
                      {formatEth(detail.defaultRefundPool, 4)} ETH
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-ink-muted">Solde restant a distribuer</dt>
                    <dd className="font-semibold text-ink">
                      {formatEth(detail.defaultPoolRemaining, 4)} ETH
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-ink/8 pt-2">
                    <dt className="text-ink-muted">Vos parts eligibles</dt>
                    <dd className="font-semibold text-ink">
                      {userState.shareBalance.toString()} parts
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-ink-muted">
                      Remboursement pro rata estime
                    </dt>
                    <dd className="font-semibold text-carmine">
                      {formatEth(estimatedDefaultPayout, 6)} ETH
                    </dd>
                  </div>
                </dl>

                {hasPendingInitialShares && (
                  <button
                    type="button"
                    disabled={
                      !isConnected ||
                      isWrongNetwork ||
                      !isVerified ||
                      busyAction !== null
                    }
                    aria-busy={busyAction === "claimInitialShares"}
                    onClick={() => void handleClaimInitialShares()}
                    className="btn-tactile mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-ivory/70 px-4 py-2 text-xs font-medium text-ink hover:bg-ivory disabled:opacity-50"
                  >
                    <span>
                      1. Reclamer d&apos;abord mes parts initiales en attente
                    </span>
                  </button>
                )}

                {!isConnected ? (
                  <button
                    type="button"
                    onClick={() => void connectWallet()}
                    className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
                  >
                    <Wallet className="size-4" strokeWidth={1.75} />
                    <span>Connecter MetaMask</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      isWrongNetwork ||
                      userState.shareBalance === 0n ||
                      busyAction !== null
                    }
                    aria-busy={busyAction === "claimDefaultRefund"}
                    onClick={() => void handleClaimDefaultRefund()}
                    className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-carmine px-4 py-2 text-sm font-medium text-white hover:bg-carmine/90 disabled:opacity-50"
                  >
                    {busyAction === "claimDefaultRefund" ? (
                      <>
                        <Loader2
                          className="size-4 animate-spin"
                          strokeWidth={1.75}
                        />
                        <span>Liquidation en cours...</span>
                      </>
                    ) : (
                      <span>Reclamer le remboursement pro rata</span>
                    )}
                  </button>
                )}
              </section>

              {/* Preserved ERC-2222 dividends in EnDefaut */}
              <section className="rounded-[16px] bg-surface p-6 shadow-deed">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-ink">
                    Dividendes acquis preserves
                  </h3>
                  <Clock className="size-4 text-olive" strokeWidth={1.75} />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  Conformement a la separation stricte des compartiments, les
                  revenus distribues avant le defaut demeurent retirables meme
                  apres liquidation du principal.
                </p>
                <p className="tabular mt-3 font-display text-2xl text-ink">
                  {formatEth(userState.withdrawableDividend, 6)}{" "}
                  <span className="font-sans text-xs font-medium text-ink-muted">
                    ETH disponibles
                  </span>
                </p>
                <button
                  type="button"
                  disabled={
                    !isConnected ||
                    isWrongNetwork ||
                    !isVerified ||
                    userState.withdrawableDividend === 0n ||
                    busyAction !== null
                  }
                  aria-busy={busyAction === "claimRevenue"}
                  onClick={() => void handleClaimRevenue()}
                  className="btn-tactile mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
                >
                  {busyAction === "claimRevenue" ? (
                    <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <Coins className="size-4" strokeWidth={1.75} />
                  )}
                  <span>Reclamer mes dividendes preserves</span>
                </button>
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

export default CampaignDetailPage;

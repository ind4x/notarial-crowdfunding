import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import Web3 from "web3";
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  FileSignature,
  Loader2,
  Lock,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Tag,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { DetailPanelSkeleton, TableRowSkeleton } from "../components/Skeleton";
import { CampaignStatusPill } from "../components/StatusPill";
import {
  decodeContractError,
  formatEth,
  getExplorerTxUrl,
  parseEthToWei,
  shortenAddress,
} from "../config/contracts";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { signShareTransferAgreement } from "../services/eip712Signer.service";
import { fetchJsonFromIpfs } from "../services/ipfsKubo.service";
import { TransactionStepper } from "../components/TransactionStepper";
import {
  CampaignState,
  type CampaignStateValue,
  type MarketListing,
  type PublicCampaignMetadata,
} from "../types/protocol";

interface RawListingTuple {
  listingId?: bigint | number | string;
  campaignId?: bigint | number | string;
  seller?: string;
  shareAmount?: bigint | number | string;
  totalPriceWei?: bigint | number | string;
  active?: boolean;
  0?: bigint | number | string;
  1?: bigint | number | string;
  2?: string;
  3?: bigint | number | string;
  4?: bigint | number | string;
  5?: boolean;
}

interface TradableCampaignInfo {
  campaignId: bigint;
  address: string;
  title: string;
  state: CampaignStateValue;
  legalDocCid: string;
  sharePrice: bigint;
  userBalance: bigint;
  voteLockUntil: bigint;
}

interface EnrichedListing extends MarketListing {
  campaignState: CampaignStateValue;
}

function toBigIntValue(raw: unknown): bigint {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number") return BigInt(raw);
  if (typeof raw === "string" && raw.trim().length > 0) return BigInt(raw);
  return 0n;
}

function toCampaignState(raw: unknown): CampaignStateValue {
  const n = Number(raw ?? 0);
  if (n >= 0 && n <= 5) return n as CampaignStateValue;
  return CampaignState.Active;
}

function formatUnixDate(ts: bigint): string {
  if (ts <= 0n) return "Non defini";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(Number(ts) * 1000));
}

export function SecondaryMarketPage() {
  const {
    account,
    isConnected,
    isWrongNetwork,
    blockTimestamp,
    config,
    connectWallet,
    switchToLocalNetwork,
    getCampaignFactory,
    getCampaignContract,
    getInvestmentShares,
    getSecondaryMarket,
    refreshChainMeta,
  } = useWeb3Wallet();

  const { isVerified, isInvestor } = useIdentityAndKeys();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listings, setListings] = useState<EnrichedListing[]>([]);
  const [campaigns, setCampaigns] = useState<TradableCampaignInfo[]>([]);
  const [isApprovedForMarket, setIsApprovedForMarket] = useState(false);
  const [pendingProceeds, setPendingProceeds] = useState<bigint>(0n);

  // Create listing form
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>("");
  const [sellShareAmount, setSellShareAmount] = useState("1");
  const [sellTotalPriceEth, setSellTotalPriceEth] = useState("0.5");
  const [approving, setApproving] = useState(false);
  const [creatingListing, setCreatingListing] = useState(false);

  // Buying flow
  const [buyingTarget, setBuyingTarget] = useState<EnrichedListing | null>(null);
  const [buyingBusy, setBuyingBusy] = useState(false);
  const [buyStep, setBuyStep] = useState<0 | 1 | 2>(0);

  // Cancel / Withdraw
  const [cancellingId, setCancellingId] = useState<bigint | null>(null);
  const [withdrawingProceeds, setWithdrawingProceeds] = useState(false);

  // Copy CID feedback
  const [copiedCid, setCopiedCid] = useState<string | null>(null);

  // Action feedback
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<{
    message: string;
    txHash?: string;
  } | null>(null);

  const effectiveNow =
    blockTimestamp > 0 ? blockTimestamp : Math.floor(Date.now() / 1000);

  const loadMarketData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    try {
      const factory = getCampaignFactory(false);
      const market = getSecondaryMarket(false);
      const shares = getInvestmentShares(false);

      const [campaignsCountRaw, nextListingIdRaw, approvedFlag, proceedsRaw] =
        await Promise.all([
          factory.methods.getCampaignsCount().call(),
          market.methods.nextListingId().call(),
          account
            ? (shares.methods
                .isApprovedForAll(account, config.secondaryMarket)
                .call() as Promise<boolean>)
            : Promise.resolve(false),
          account
            ? market.methods.pendingSellerProceeds(account).call()
            : Promise.resolve(0n),
        ]);

      setIsApprovedForMarket(Boolean(approvedFlag));
      setPendingProceeds(BigInt(proceedsRaw as bigint | number | string));

      const campaignsCount = Number(campaignsCountRaw);
      const campaignAddresses =
        campaignsCount > 0
          ? ((await factory.methods
              .getCampaignsPaginated(0, campaignsCount)
              .call()) as string[])
          : [];

      const campaignInfos = await Promise.all(
        campaignAddresses.map(async (addr): Promise<TradableCampaignInfo> => {
          const checksumAddr = Web3.utils.toChecksumAddress(addr);
          const c = getCampaignContract(checksumAddr, false);
          const [cidRaw, stateRaw, legalDocCid, publicMetadataCid, sharePriceRaw] =
            await Promise.all([
              c.methods.campaignId().call(),
              c.methods.state().call(),
              c.methods.legalDocCid().call(),
              c.methods.publicMetadataCid().call(),
              c.methods.sharePrice().call(),
            ]);

          const campaignId = toBigIntValue(cidRaw);
          const [metadata, userBalanceRaw, lockUntilRaw] = await Promise.all([
            publicMetadataCid
              ? fetchJsonFromIpfs<PublicCampaignMetadata>(String(publicMetadataCid))
              : Promise.resolve(null),
            account
              ? shares.methods.balanceOf(account, campaignId.toString()).call()
              : Promise.resolve(0n),
            account
              ? c.methods.voteTransferLockUntil(account).call()
              : Promise.resolve(0n),
          ]);

          return {
            campaignId,
            address: checksumAddr,
            title: metadata?.title || `Campagne #${campaignId.toString()}`,
            state: toCampaignState(stateRaw),
            legalDocCid: String(legalDocCid ?? ""),
            sharePrice: toBigIntValue(sharePriceRaw),
            userBalance: toBigIntValue(userBalanceRaw),
            voteLockUntil: toBigIntValue(lockUntilRaw),
          };
        })
      );

      setCampaigns(campaignInfos);

      const campaignMap = new Map<string, TradableCampaignInfo>();
      for (const info of campaignInfos) {
        campaignMap.set(info.campaignId.toString(), info);
      }

      const nextListingId = Number(nextListingIdRaw);
      const listingIds = Array.from(
        { length: Math.max(0, nextListingId - 1) },
        (_, i) => i + 1
      );

      const rawListings = await Promise.all(
        listingIds.map(
          (id) => market.methods.getListing(id).call() as Promise<RawListingTuple>
        )
      );

      const enriched: EnrichedListing[] = [];
      for (const raw of rawListings) {
        const listingId = BigInt(raw.listingId ?? raw[0] ?? 0);
        const active = Boolean(raw.active ?? raw[5]);
        if (listingId === 0n || !active) continue;

        const campaignId = BigInt(raw.campaignId ?? raw[1] ?? 0);
        const sellerRaw = String(raw.seller ?? raw[2] ?? "");
        const seller = Web3.utils.isAddress(sellerRaw)
          ? Web3.utils.toChecksumAddress(sellerRaw)
          : sellerRaw;
        const shareAmount = BigInt(raw.shareAmount ?? raw[3] ?? 0);
        const totalPriceWei = BigInt(raw.totalPriceWei ?? raw[4] ?? 0);
        const info = campaignMap.get(campaignId.toString());

        enriched.push({
          listingId,
          campaignId,
          campaignAddress: info?.address ?? "",
          campaignTitle: info?.title ?? `Campagne #${campaignId.toString()}`,
          legalDocCid: info?.legalDocCid ?? "",
          campaignState: info?.state ?? CampaignState.EnExecution,
          seller,
          shareAmount,
          totalPriceWei,
          active,
        });
      }

      enriched.sort((a, b) => (b.listingId > a.listingId ? 1 : -1));
      setListings(enriched);
    } catch (err) {
      setLoadError(decodeContractError(err));
    } finally {
      setLoading(false);
    }
  }, [
    account,
    config.secondaryMarket,
    getCampaignContract,
    getCampaignFactory,
    getInvestmentShares,
    getSecondaryMarket,
  ]);

  useEffect(() => {
    void loadMarketData();
  }, [loadMarketData]);

  // Holdings where connected user owns shares
  const userHoldings = useMemo(
    () => campaigns.filter((c) => c.userBalance > 0n),
    [campaigns]
  );

  // Auto-select first tradable holding when holdings load
  useEffect(() => {
    if (userHoldings.length === 0) {
      setSelectedCampaignId("");
      return;
    }
    const stillValid = userHoldings.some(
      (h) => h.campaignId.toString() === selectedCampaignId
    );
    if (!stillValid) {
      const tradable = userHoldings.find(
        (h) =>
          h.state === CampaignState.EnExecution ||
          h.state === CampaignState.Cloturee
      );
      setSelectedCampaignId((tradable ?? userHoldings[0]).campaignId.toString());
    }
  }, [selectedCampaignId, userHoldings]);

  const selectedHolding = useMemo(
    () =>
      userHoldings.find((h) => h.campaignId.toString() === selectedCampaignId) ??
      null,
    [selectedCampaignId, userHoldings]
  );

  const myListings = useMemo(
    () =>
      account
        ? listings.filter(
            (l) => l.seller.toLowerCase() === account.toLowerCase()
          )
        : [],
    [account, listings]
  );

  const impliedSellUnitWei = useMemo(() => {
    try {
      const qty = BigInt(sellShareAmount.trim());
      const total = BigInt(parseEthToWei(sellTotalPriceEth));
      if (qty <= 0n || total <= 0n) return null;
      return total / qty;
    } catch {
      return null;
    }
  }, [sellShareAmount, sellTotalPriceEth]);

  async function handleCopyCid(cid: string) {
    try {
      await navigator.clipboard.writeText(cid);
      setCopiedCid(cid);
      window.setTimeout(() => {
        setCopiedCid((cur) => (cur === cid ? null : cur));
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleApproveMarket() {
    if (!account) return;
    setApproving(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const sharesWrite = getInvestmentShares(true);
      const receipt = await sharesWrite.methods
        .setApprovalForAll(config.secondaryMarket, true)
        .send({ from: account });

      setIsApprovedForMarket(true);
      setActionSuccess({
        message: "Contrat SecondaryMarket approuve pour vos parts ERC-1155.",
        txHash: String(receipt.transactionHash ?? ""),
      });
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setApproving(false);
    }
  }

  async function handleCreateListing(e: FormEvent) {
    e.preventDefault();
    if (!account || !selectedHolding) return;

    setCreatingListing(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      if (!isApprovedForMarket) {
        throw new Error(
          "Approuvez d'abord le contrat SecondaryMarket sur InvestmentShares (setApprovalForAll)."
        );
      }

      const qty = BigInt(sellShareAmount.trim());
      if (qty <= 0n || qty > selectedHolding.userBalance) {
        throw new Error(
          `Quantite invalide. Solde disponible : ${selectedHolding.userBalance.toString()} parts.`
        );
      }

      const totalPriceWei = parseEthToWei(sellTotalPriceEth);
      if (BigInt(totalPriceWei) <= 0n) {
        throw new Error("Le prix total doit etre strictement positif.");
      }

      const marketWrite = getSecondaryMarket(true);
      const receipt = await marketWrite.methods
        .createListing(
          selectedHolding.campaignId.toString(),
          qty.toString(),
          totalPriceWei
        )
        .send({ from: account });

      setActionSuccess({
        message: `Offre de vente publiee : ${qty.toString()} parts de ${selectedHolding.title} pour ${sellTotalPriceEth} ETH.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadMarketData(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setCreatingListing(false);
    }
  }

  async function handleConfirmPurchase(listing: EnrichedListing) {
    if (!account) return;
    if (!isVerified || !isInvestor) {
      setActionError(
        "Un statut KYC VERIFIED avec le role INVESTOR_ROLE est requis pour acquerir des parts."
      );
      return;
    }

    setBuyingBusy(true);
    setBuyStep(1);
    setActionError(null);
    setActionSuccess(null);

    try {
      const marketRead = getSecondaryMarket(false);
      const nonceRaw = await marketRead.methods.nonces(account).call();
      const nonce = toBigIntValue(nonceRaw);
      const sigDeadline = BigInt(effectiveNow + 3600);

      const signature = await signShareTransferAgreement({
        chainId: config.chainId,
        marketAddress: config.secondaryMarket,
        listingId: listing.listingId,
        campaignId: listing.campaignId,
        seller: listing.seller,
        buyer: account,
        shareAmount: listing.shareAmount,
        totalPriceWei: listing.totalPriceWei,
        legalDocCid: listing.legalDocCid ?? "",
        nonce,
        sigDeadline,
      });

      setBuyStep(2);
      const marketWrite = getSecondaryMarket(true);
      const receipt = await marketWrite.methods
        .buyShares(
          listing.listingId.toString(),
          sigDeadline.toString(),
          signature
        )
        .send({
          from: account,
          value: listing.totalPriceWei.toString(),
        });

      setBuyingTarget(null);
      setActionSuccess({
        message: `Echange atomique execute : ${listing.shareAmount.toString()} parts acquises sur ${listing.campaignTitle}.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadMarketData(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setBuyingBusy(false);
      setBuyStep(0);
    }
  }

  async function handleCancelListing(listingId: bigint) {
    if (!account) return;
    setCancellingId(listingId);
    setActionError(null);
    setActionSuccess(null);

    try {
      const marketWrite = getSecondaryMarket(true);
      const receipt = await marketWrite.methods
        .cancelListing(listingId.toString())
        .send({ from: account });

      setActionSuccess({
        message: `Offre #${listingId.toString()} annulee avec succes.`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await loadMarketData();
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setCancellingId(null);
    }
  }

  async function handleWithdrawProceeds() {
    if (!account || pendingProceeds <= 0n) return;
    setWithdrawingProceeds(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const marketWrite = getSecondaryMarket(true);
      const receipt = await marketWrite.methods
        .withdrawProceeds()
        .send({ from: account });

      setActionSuccess({
        message: `Produit de vente retire (${formatEth(pendingProceeds, 4)} ETH).`,
        txHash: String(receipt.transactionHash ?? ""),
      });
      await Promise.all([loadMarketData(), refreshChainMeta()]);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setWithdrawingProceeds(false);
    }
  }

  const holdingTradable = Boolean(
    selectedHolding &&
      (selectedHolding.state === CampaignState.EnExecution ||
        selectedHolding.state === CampaignState.Cloturee)
  );
  const holdingVoteLocked = Boolean(
    selectedHolding &&
      selectedHolding.voteLockUntil > BigInt(effectiveNow)
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink sm:text-4xl">
            Marche Secondaire P2P
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            Cession reglementee de parts ERC-1155 par echange atomique avec consentement
            EIP-712 sur le dossier juridique et reglement vendeur Pull-over-Push.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadMarketData()}
          className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-surface px-3.5 py-2 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
          <span>Actualiser le carnet</span>
        </button>
      </div>

      {/* Overview strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-[16px] bg-surface p-4 shadow-deed">
          <p className="text-xs text-ink-muted">Offres actives sur le carnet</p>
          <p className="tabular mt-1 text-2xl font-semibold text-ink">
            {listings.length}
          </p>
        </div>
        <div className="rounded-[16px] bg-surface p-4 shadow-deed">
          <p className="text-xs text-ink-muted">Vos offres actives</p>
          <p className="tabular mt-1 text-2xl font-semibold text-ink">
            {myListings.length}
          </p>
        </div>
        <div className="rounded-[16px] bg-surface p-4 shadow-deed">
          <p className="text-xs text-ink-muted">Produit de vente a retirer</p>
          <p className="tabular mt-1 text-2xl font-semibold text-olive">
            {formatEth(pendingProceeds, 4)} ETH
          </p>
        </div>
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
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-ink-muted">
                    Tx : {shortenAddress(actionSuccess.txHash, 10, 8)}
                  </span>
                  {getExplorerTxUrl(config.chainId, actionSuccess.txHash) && (
                    <a
                      href={getExplorerTxUrl(config.chainId, actionSuccess.txHash)!}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-slate-ink hover:underline"
                    >
                      Voir sur Etherscan
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* EIP-712 Purchase Confirmation Panel */}
      {buyingTarget && (
        <section className="rounded-[16px] bg-surface p-5 shadow-deed ring-1 ring-sienna/40 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-ivory/65 text-sienna">
                <FileSignature className="size-5" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="font-display text-2xl text-ink">
                  Consentement EIP-712 et echange atomique (Offre #
                  {buyingTarget.listingId.toString()})
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  La signature typee ShareTransferAgreement atteste votre adhesion au dossier
                  juridique ancre et transfere simultanement les parts ERC-1155 et les ETH.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setBuyingTarget(null)}
              aria-label="Fermer la confirmation d'achat"
              className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface-muted hover:text-ink"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-3 rounded-[10px] bg-canvas p-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">Campagne</dt>
              <dd className="mt-0.5 font-semibold text-ink">
                {buyingTarget.campaignTitle} (ID #{buyingTarget.campaignId.toString()})
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Vendeur</dt>
              <dd className="mt-0.5 font-mono text-ink">{buyingTarget.seller}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Quantite et prix total</dt>
              <dd className="tabular mt-0.5 font-semibold text-ink">
                {buyingTarget.shareAmount.toString()} parts pour{" "}
                {formatEth(buyingTarget.totalPriceWei, 4)} ETH
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">CID du dossier juridique signe</dt>
              <dd className="mt-0.5 break-all font-mono text-ink">
                {buyingTarget.legalDocCid || "Non renseigne"}
              </dd>
            </div>
          </dl>

          {buyingBusy && buyStep > 0 && (
            <div className="mt-4">
              <TransactionStepper
                title="Progression de la cession P2P"
                chainId={config.chainId}
                steps={[
                  {
                    label: "1. Signature avenant EIP-712 (0 gaz)",
                    detail: "Adhesion au legalDocCid dans MetaMask",
                    state: buyStep === 1 ? "active" : "done",
                  },
                  {
                    label: "2. Echange atomique parts contre ETH",
                    detail: "Reglement SecondaryMarket.buyShares",
                    state: buyStep === 2 ? "active" : "pending",
                  },
                ]}
              />
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            {!isConnected ? (
              <button
                type="button"
                onClick={() => void connectWallet()}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
              >
                <Wallet className="size-4" strokeWidth={1.75} />
                <span>Connecter MetaMask</span>
              </button>
            ) : isWrongNetwork ? (
              <button
                type="button"
                onClick={() => void switchToLocalNetwork()}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-carmine px-4 py-2 text-sm font-medium text-white"
              >
                <span>Basculer sur le reseau local</span>
              </button>
            ) : !isVerified || !isInvestor ? (
              <div className="flex flex-wrap items-center gap-3 text-xs text-carmine">
                <span>
                  Votre compte doit disposer d&apos;un KYC VERIFIED avec le role Investisseur.
                </span>
                <Link
                  to="/onboarding"
                  className="btn-tactile rounded-[8px] bg-slate-ink px-3 py-1.5 font-medium text-white"
                >
                  Completer mon KYC
                </Link>
              </div>
            ) : (
              <button
                type="button"
                disabled={buyingBusy}
                aria-busy={buyingBusy}
                onClick={() => void handleConfirmPurchase(buyingTarget)}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-5 py-2 text-sm font-medium text-white hover:bg-ink disabled:opacity-55"
              >
                {buyingBusy ? (
                  <>
                    <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                    <span>Signature EIP-712 et reglement...</span>
                  </>
                ) : (
                  <>
                    <ArrowLeftRight className="size-4" strokeWidth={1.75} />
                    <span className="tabular">
                      Signer EIP-712 et payer {formatEth(buyingTarget.totalPriceWei, 4)} ETH
                    </span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setBuyingTarget(null)}
              className="btn-tactile rounded-[8px] px-3 py-2 text-xs font-medium text-ink-muted hover:text-ink"
            >
              Annuler
            </button>
          </div>
        </section>
      )}

      {/* Active Listings Order Book */}
      <section className="rounded-[16px] bg-surface p-5 shadow-deed">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl text-ink">
              Offres de cession actives
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Les dividendes ERC-2222 deja accumules restent acquis au vendeur lors du
              transfert.
            </p>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-ink/10 text-xs font-semibold text-ink-muted">
                <th className="px-3 py-2.5">Offre</th>
                <th className="px-3 py-2.5">Campagne &amp; CID legal</th>
                <th className="px-3 py-2.5">Vendeur</th>
                <th className="px-3 py-2.5 text-right">Parts</th>
                <th className="px-3 py-2.5 text-right">Prix total / unitaire</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <>
                  <TableRowSkeleton columns={6} />
                  <TableRowSkeleton columns={6} />
                  <TableRowSkeleton columns={6} />
                </>
              ) : listings.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-ink-muted">
                    Aucune offre active sur le marche secondaire pour le moment.
                  </td>
                </tr>
              ) : (
                listings.map((listing) => {
                  const isOwn =
                    Boolean(account) &&
                    listing.seller.toLowerCase() === account?.toLowerCase();
                  const unitWei =
                    listing.shareAmount > 0n
                      ? listing.totalPriceWei / listing.shareAmount
                      : 0n;

                  return (
                    <tr
                      key={listing.listingId.toString()}
                      className="border-b border-slate-ink/8 last:border-b-0"
                    >
                      <td className="tabular px-3 py-3.5 font-semibold text-ink">
                        #{listing.listingId.toString()}
                      </td>

                      <td className="px-3 py-3.5">
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {listing.campaignAddress ? (
                              <Link
                                to={`/campaigns/${listing.campaignAddress}`}
                                className="font-medium text-ink hover:text-sienna"
                              >
                                {listing.campaignTitle}
                              </Link>
                            ) : (
                              <span className="font-medium text-ink">
                                {listing.campaignTitle}
                              </span>
                            )}
                            <CampaignStatusPill state={listing.campaignState} />
                          </div>
                          {listing.legalDocCid && (
                            <div className="flex items-center gap-1.5 text-xs text-ink-muted">
                              <span className="max-w-[240px] truncate font-mono">
                                {listing.legalDocCid}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopyCid(listing.legalDocCid!)}
                                className="inline-flex items-center text-ink-muted hover:text-ink"
                                title="Copier le CID juridique"
                              >
                                {copiedCid === listing.legalDocCid ? (
                                  <Check className="size-3.5 text-olive" strokeWidth={1.75} />
                                ) : (
                                  <Copy className="size-3.5" strokeWidth={1.75} />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-3.5 font-mono text-xs text-ink-muted">
                        {shortenAddress(listing.seller)}
                      </td>

                      <td className="tabular px-3 py-3.5 text-right font-medium text-ink">
                        {listing.shareAmount.toString()}
                      </td>

                      <td className="tabular px-3 py-3.5 text-right">
                        <div className="font-semibold text-ink">
                          {formatEth(listing.totalPriceWei, 4)} ETH
                        </div>
                        <div className="text-xs text-ink-muted">
                          {formatEth(unitWei, 4)} ETH / part
                        </div>
                      </td>

                      <td className="px-3 py-3.5 text-right">
                        {isOwn ? (
                          <button
                            type="button"
                            disabled={cancellingId === listing.listingId}
                            aria-busy={cancellingId === listing.listingId}
                            onClick={() => void handleCancelListing(listing.listingId)}
                            className="btn-tactile inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] bg-carmine/10 px-3 py-1.5 text-xs font-medium text-carmine hover:bg-carmine/15 disabled:opacity-50"
                          >
                            {cancellingId === listing.listingId ? (
                              <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <XCircle className="size-3.5" strokeWidth={1.75} />
                            )}
                            <span>Annuler</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setActionError(null);
                              setBuyingTarget(listing);
                            }}
                            className="btn-tactile inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] bg-slate-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink"
                          >
                            <ArrowLeftRight className="size-3.5" strokeWidth={1.75} />
                            <span>Acquerir</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom 2-column grid: Sell Shares + My Listings & Proceeds */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Sell Shares */}
        <section className="rounded-[16px] bg-surface p-5 shadow-deed lg:col-span-7">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-ivory/60 text-sienna">
              <Tag className="size-5" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="font-display text-2xl text-ink">
                Vendre des parts ERC-1155
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Publiez une offre a prix fixe sur vos parts detenues dans des campagnes en
                execution ou cloturees.
              </p>
            </div>
          </div>

          {!isConnected ? (
            <div className="mt-5 rounded-[10px] bg-canvas p-4">
              <p className="text-sm text-ink-muted">
                Connectez votre portefeuille MetaMask pour consulter vos parts ERC-1155 et
                creer une offre de cession.
              </p>
              <button
                type="button"
                onClick={() => void connectWallet()}
                className="btn-tactile mt-3 inline-flex min-h-[38px] items-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink"
              >
                <Wallet className="size-3.5" strokeWidth={1.75} />
                <span>Connecter MetaMask</span>
              </button>
            </div>
          ) : loading ? (
            <div className="mt-4">
              <DetailPanelSkeleton />
            </div>
          ) : userHoldings.length === 0 ? (
            <div className="mt-5 rounded-[10px] bg-canvas p-4 text-sm text-ink-muted">
              Vous ne detenez actuellement aucune part ERC-1155 sur les campagnes
              enregistrees.
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              {/* Approval banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-canvas p-3.5">
                <div className="flex items-center gap-2.5 text-xs">
                  <ShieldCheck
                    className={`size-4 shrink-0 ${
                      isApprovedForMarket ? "text-olive" : "text-sienna"
                    }`}
                    strokeWidth={1.75}
                  />
                  <div>
                    <p className="font-semibold text-ink">
                      Approbation operateur SecondaryMarket (ERC-1155)
                    </p>
                    <p className="text-ink-muted">
                      {isApprovedForMarket
                        ? "Autorise sur InvestmentShares (setApprovalForAll actif)."
                        : "Autorisation ponctuelle requise pour executer l'echange atomique."}
                    </p>
                  </div>
                </div>
                {!isApprovedForMarket && (
                  <button
                    type="button"
                    disabled={approving}
                    aria-busy={approving}
                    onClick={() => void handleApproveMarket()}
                    className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-slate-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink disabled:opacity-55"
                  >
                    {approving ? (
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                    )}
                    <span>Approuver SecondaryMarket</span>
                  </button>
                )}
              </div>

              <form onSubmit={(e) => void handleCreateListing(e)} className="space-y-4">
                <div>
                  <label
                    htmlFor="sell-campaign-select"
                    className="block text-xs font-semibold text-ink"
                  >
                    Campagne detenue
                  </label>
                  <select
                    id="sell-campaign-select"
                    value={selectedCampaignId}
                    onChange={(e) => setSelectedCampaignId(e.target.value)}
                    className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  >
                    {userHoldings.map((h) => (
                      <option key={h.campaignId.toString()} value={h.campaignId.toString()}>
                        #{h.campaignId.toString()} — {h.title} ({h.userBalance.toString()} parts)
                      </option>
                    ))}
                  </select>
                </div>

                {selectedHolding && !holdingTradable && (
                  <p className="rounded-[10px] bg-carmine/10 px-3.5 py-2.5 text-xs text-carmine">
                    Les parts de cette campagne ne sont pas negociables dans son etat actuel
                    (seuls les etats En execution et Cloturee autorisent le marche secondaire).
                  </p>
                )}

                {selectedHolding && holdingVoteLocked && (
                  <p className="flex items-center gap-2 rounded-[10px] bg-ivory/50 px-3.5 py-2.5 text-xs text-sienna">
                    <Lock className="size-4 shrink-0" strokeWidth={1.75} />
                    <span className="tabular">
                      Verrou anti-double vote actif jusqu&apos;au{" "}
                      {formatUnixDate(selectedHolding.voteLockUntil)}.
                    </span>
                  </p>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="sell-share-amount"
                      className="block text-xs font-semibold text-ink"
                    >
                      Nombre de parts a ceder
                    </label>
                    <input
                      id="sell-share-amount"
                      type="number"
                      min={1}
                      max={selectedHolding ? Number(selectedHolding.userBalance) : undefined}
                      step={1}
                      value={sellShareAmount}
                      onChange={(e) => setSellShareAmount(e.target.value)}
                      className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                    />
                    {selectedHolding && (
                      <p className="tabular mt-1 text-xs text-ink-muted">
                        Disponible : {selectedHolding.userBalance.toString()} parts
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="sell-total-price"
                      className="block text-xs font-semibold text-ink"
                    >
                      Prix total demande (ETH)
                    </label>
                    <input
                      id="sell-total-price"
                      type="text"
                      inputMode="decimal"
                      value={sellTotalPriceEth}
                      onChange={(e) => setSellTotalPriceEth(e.target.value)}
                      className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                    />
                    {impliedSellUnitWei !== null && (
                      <p className="tabular mt-1 text-xs text-ink-muted">
                        Soit {formatEth(impliedSellUnitWei, 4)} ETH / part
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={
                    creatingListing ||
                    !isApprovedForMarket ||
                    !isVerified ||
                    !holdingTradable ||
                    holdingVoteLocked
                  }
                  aria-busy={creatingListing}
                  className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-5 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {creatingListing ? (
                    <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <PlusCircle className="size-4" strokeWidth={1.75} />
                  )}
                  <span>Publier l&apos;offre de cession</span>
                </button>
              </form>
            </div>
          )}
        </section>

        {/* My Listings & Seller Proceeds */}
        <section className="space-y-6 lg:col-span-5">
          <div className="rounded-[16px] bg-surface p-5 shadow-deed">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-olive/12 text-olive">
                <Banknote className="size-5" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="font-display text-2xl text-ink">
                  Produit de vente (Pull-over-Push)
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  Les fonds issus de vos cessions executees sont credites ici sans risque de
                  blocage de transfert.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-[10px] bg-canvas p-4">
              <p className="text-xs text-ink-muted">Montant disponible au retrait</p>
              <p className="tabular mt-1 text-2xl font-semibold text-olive">
                {formatEth(pendingProceeds, 4)} ETH
              </p>
            </div>

            <button
              type="button"
              disabled={!isConnected || pendingProceeds <= 0n || withdrawingProceeds}
              aria-busy={withdrawingProceeds}
              onClick={() => void handleWithdrawProceeds()}
              className="btn-tactile mt-4 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {withdrawingProceeds ? (
                <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
              ) : (
                <Banknote className="size-4" strokeWidth={1.75} />
              )}
              <span className="tabular">
                Retirer {formatEth(pendingProceeds, 4)} ETH
              </span>
            </button>
          </div>

          <div className="rounded-[16px] bg-surface p-5 shadow-deed">
            <h3 className="text-base font-semibold text-ink">
              Mes offres actives ({myListings.length})
            </h3>
            {myListings.length === 0 ? (
              <p className="mt-2 text-xs text-ink-muted">
                Vous n&apos;avez aucune offre active publiee avec ce portefeuille.
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {myListings.map((item) => (
                  <li
                    key={item.listingId.toString()}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">
                        Offre #{item.listingId.toString()} — {item.campaignTitle}
                      </p>
                      <p className="tabular mt-0.5 text-ink-muted">
                        {item.shareAmount.toString()} parts pour{" "}
                        {formatEth(item.totalPriceWei, 4)} ETH
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={cancellingId === item.listingId}
                      aria-busy={cancellingId === item.listingId}
                      onClick={() => void handleCancelListing(item.listingId)}
                      className="btn-tactile inline-flex min-h-[32px] items-center gap-1 rounded-[8px] bg-carmine/10 px-2.5 py-1 text-xs font-medium text-carmine hover:bg-carmine/15 disabled:opacity-50"
                    >
                      {cancellingId === item.listingId ? (
                        <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <XCircle className="size-3.5" strokeWidth={1.75} />
                      )}
                      <span>Annuler</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default SecondaryMarketPage;

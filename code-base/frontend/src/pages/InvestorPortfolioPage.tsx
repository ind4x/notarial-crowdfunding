import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  FileDown,
  Loader2,
  RefreshCw,
  Wallet,
} from "lucide-react";
import {
  decodeContractError,
  formatEth,
  shortenAddress,
} from "../config/contracts";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { fetchJsonFromIpfs } from "../services/ipfsKubo.service";
import { downloadShareCertificatePdf } from "../services/pdfCertificate.service";
import { RoleGuard } from "../components/RoleGuard";
import { TableRowSkeleton } from "../components/Skeleton";
import { CampaignStatusPill } from "../components/StatusPill";
import {
  CampaignState,
  type CampaignStateValue,
  type PublicCampaignMetadata,
} from "../types/protocol";

interface PortfolioHolding {
  campaignId: bigint;
  campaignAddress: string;
  title: string;
  state: CampaignStateValue;
  shares: bigint;
  initialTotalShares: bigint;
  sharePrice: bigint;
  legalDocCid: string;
  withdrawableDividend: bigint;
  withdrawnDividend: bigint;
}

interface PendingSubscription {
  campaignId: bigint;
  campaignAddress: string;
  title: string;
  state: CampaignStateValue;
  contribution: bigint;
  expectedShares: bigint;
  canClaimInitial: boolean;
}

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

function computeOwnershipPct(shares: bigint, total: bigint): string {
  if (total <= 0n || shares <= 0n) return "0.00";
  return (Number((shares * 10000n) / total) / 100).toFixed(2);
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

function PortfolioContent() {
  const {
    account,
    config,
    getCampaignFactory,
    getCampaignContract,
    getInvestmentShares,
  } = useWeb3Wallet();
  const { isVerified } = useIdentityAndKeys();

  const [holdings, setHoldings] = useState<PortfolioHolding[]>([]);
  const [pendingSubs, setPendingSubs] = useState<PendingSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [claimingAddress, setClaimingAddress] = useState<string | null>(null);
  const [pdfAddress, setPdfAddress] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const loadPortfolio = useCallback(
    async (silent = false) => {
      if (!account) return;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const factory = getCampaignFactory(false);
        const totalCountRaw = (await factory.methods
          .getCampaignsCount()
          .call()) as bigint | string | number;
        const totalCount = Number(totalCountRaw);

        if (!Number.isFinite(totalCount) || totalCount === 0) {
          setHoldings([]);
          setPendingSubs([]);
          return;
        }

        const addresses: string[] = [];
        const pageSize = 50;
        for (let offset = 0; offset < totalCount; offset += pageSize) {
          const page = (await factory.methods
            .getCampaignsPaginated(offset, pageSize)
            .call()) as string[];
          if (Array.isArray(page)) {
            addresses.push(...page);
          }
        }

        if (addresses.length === 0) {
          setHoldings([]);
          setPendingSubs([]);
          return;
        }

        // Hydrate base metadata & campaign IDs in parallel
        const baseCampaigns = await Promise.all(
          addresses.map(async (address) => {
            const campaign = getCampaignContract(address, false);
            const [
              campaignIdRaw,
              stateRaw,
              initialTotalSharesRaw,
              sharePriceRaw,
              legalDocCidRaw,
              publicMetadataCidRaw,
              contributionRaw,
              initialClaimedRaw,
            ] = await Promise.all([
              campaign.methods.campaignId().call(),
              campaign.methods.state().call(),
              campaign.methods.initialTotalShares().call(),
              campaign.methods.sharePrice().call(),
              campaign.methods.legalDocCid().call(),
              campaign.methods.publicMetadataCid().call(),
              campaign.methods.contributions(account).call(),
              campaign.methods.initialSharesClaimedOrMinted(account).call(),
            ]);

            const publicMetadataCid = String(publicMetadataCidRaw ?? "");
            const metadata = publicMetadataCid
              ? await fetchJsonFromIpfs<PublicCampaignMetadata>(publicMetadataCid)
              : null;

            const campaignId = toBigInt(campaignIdRaw);
            return {
              campaignId,
              address,
              title:
                metadata?.title ||
                `Campagne notariale #${campaignId.toString()}`,
              state: normalizeCampaignState(stateRaw),
              initialTotalShares: toBigInt(initialTotalSharesRaw),
              sharePrice: toBigInt(sharePriceRaw),
              legalDocCid: String(legalDocCidRaw ?? ""),
              contribution: toBigInt(contributionRaw),
              initialClaimed: Boolean(initialClaimedRaw),
            };
          })
        );

        // Single RPC call: InvestmentShares.balanceOfBatch(accounts, ids)
        const sharesContract = getInvestmentShares(false);
        const batchAccounts = baseCampaigns.map(() => account);
        const batchIds = baseCampaigns.map((c) => c.campaignId.toString());
        const balancesRaw = (await sharesContract.methods
          .balanceOfBatch(batchAccounts, batchIds)
          .call()) as Array<bigint | string | number>;

        const heldCandidates = baseCampaigns
          .map((c, idx) => ({
            campaign: c,
            balance: BigInt(balancesRaw[idx] ?? 0n),
          }))
          .filter((entry) => entry.balance > 0n);

        // Fetch dividends for held positions in parallel
        const hydratedHoldings = await Promise.all(
          heldCandidates.map(async ({ campaign, balance }): Promise<PortfolioHolding> => {
            const contract = getCampaignContract(campaign.address, false);
            const [withdrawableRaw, withdrawnRaw] = await Promise.all([
              contract.methods.withdrawableDividendOf(account).call(),
              contract.methods.withdrawnDividends(account).call(),
            ]);

            return {
              campaignId: campaign.campaignId,
              campaignAddress: campaign.address,
              title: campaign.title,
              state: campaign.state,
              shares: balance,
              initialTotalShares: campaign.initialTotalShares,
              sharePrice: campaign.sharePrice,
              legalDocCid: campaign.legalDocCid,
              withdrawableDividend: toBigInt(withdrawableRaw),
              withdrawnDividend: toBigInt(withdrawnRaw),
            };
          })
        );

        // Pending primary subscriptions (in Active / Echouee, or unclaimed initial shares)
        const pending: PendingSubscription[] = baseCampaigns
          .filter((c) => c.contribution > 0n && !c.initialClaimed)
          .map((c) => ({
            campaignId: c.campaignId,
            campaignAddress: c.address,
            title: c.title,
            state: c.state,
            contribution: c.contribution,
            expectedShares:
              c.sharePrice > 0n ? c.contribution / c.sharePrice : 0n,
            canClaimInitial:
              c.state !== CampaignState.Active &&
              c.state !== CampaignState.Echouee,
          }));

        hydratedHoldings.sort((a, b) => Number(b.campaignId - a.campaignId));
        setHoldings(hydratedHoldings);
        setPendingSubs(pending);
      } catch (err) {
        setLoadError(decodeContractError(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [account, getCampaignContract, getCampaignFactory, getInvestmentShares]
  );

  useEffect(() => {
    void loadPortfolio(false);
  }, [loadPortfolio, config.campaignFactory, config.investmentShares, config.rpcUrl]);

  async function handleClaimRevenue(holding: PortfolioHolding) {
    if (!account) return;
    setClaimingAddress(holding.campaignAddress);
    setActionError(null);
    setActionSuccess(null);

    try {
      const campaignWrite = getCampaignContract(holding.campaignAddress, true);
      const receipt = await campaignWrite.methods
        .claimRevenue()
        .send({ from: account });
      const txHash = extractTxHash(receipt);
      setActionSuccess(
        `Dividendes retires pour ${holding.title}${txHash ? ` (${shortenAddress(txHash, 10, 8)})` : ""}.`
      );
      await loadPortfolio(true);
    } catch (err) {
      setActionError(decodeContractError(err));
    } finally {
      setClaimingAddress(null);
    }
  }

  async function handleDownloadCertificate(holding: PortfolioHolding) {
    if (!account) return;
    setPdfAddress(holding.campaignAddress);
    setActionError(null);

    try {
      let txHash = "";
      try {
        const campaignRead = getCampaignContract(holding.campaignAddress, false);
        const events = await campaignRead.getPastEvents("allEvents", {
          fromBlock: config.deployBlock ?? 0,
          toBlock: "latest",
        });
        if (Array.isArray(events)) {
          const targetInvestor = account.toLowerCase();
          for (let i = events.length - 1; i >= 0; i -= 1) {
            const ev = events[i];
            if (typeof ev !== "object" || ev === null) continue;
            const rec = ev as {
              event?: string;
              returnValues?: Record<string, unknown>;
              transactionHash?: string;
            };
            const inv = String(rec.returnValues?.investor ?? "").toLowerCase();
            if (
              rec.event === "Invested" &&
              inv === targetInvestor &&
              typeof rec.transactionHash === "string"
            ) {
              txHash = rec.transactionHash;
              break;
            }
          }
        }
      } catch {
        // Fallback cleanly to current on-chain state verification when event lookup is unavailable
      }

      await downloadShareCertificatePdf({
        campaignAddress: holding.campaignAddress,
        campaignId: holding.campaignId.toString(),
        campaignTitle: holding.title,
        holderAddress: account,
        shares: holding.shares.toString(),
        legalDocCid: holding.legalDocCid,
        txHash,
        issuedAt: new Date().toISOString(),
      });
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Impossible de generer le certificat PDF."
      );
    } finally {
      setPdfAddress(null);
    }
  }

  const totalSharesHeld = useMemo(
    () => holdings.reduce((acc, item) => acc + item.shares, 0n),
    [holdings]
  );

  const totalWithdrawableDividends = useMemo(
    () => holdings.reduce((acc, item) => acc + item.withdrawableDividend, 0n),
    [holdings]
  );

  return (
    <div className="space-y-6">
      {/* Feedback banners */}
      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[14px] bg-carmine/10 p-4 text-sm text-carmine"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{actionError}</p>
        </div>
      )}

      {actionSuccess && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-[14px] bg-olive/12 p-4 text-sm text-olive"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{actionSuccess}</p>
        </div>
      )}

      {/* Portfolio summary metrics */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-[16px] bg-surface p-5 shadow-deed">
          <p className="text-xs font-medium text-ink-muted">
            Positions ERC-1155 actives
          </p>
          <p className="tabular mt-2 font-display text-3xl text-ink">
            {loading ? "—" : holdings.length}
          </p>
        </div>
        <div className="rounded-[16px] bg-surface p-5 shadow-deed">
          <p className="text-xs font-medium text-ink-muted">
            Total des parts detenues
          </p>
          <p className="tabular mt-2 font-display text-3xl text-ink">
            {loading ? "—" : totalSharesHeld.toString()}
          </p>
        </div>
        <div className="rounded-[16px] bg-surface p-5 shadow-deed">
          <p className="text-xs font-medium text-ink-muted">
            Dividendes retirables
          </p>
          <p className="tabular mt-2 font-display text-3xl text-olive">
            {loading ? "—" : formatEth(totalWithdrawableDividends, 6)}{" "}
            <span className="font-sans text-base font-medium text-ink-muted">
              ETH
            </span>
          </p>
        </div>
      </section>

      {/* Main holdings ledger */}
      <section className="rounded-[16px] bg-surface p-6 shadow-deed">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-ink/10 pb-4">
          <div>
            <h2 className="font-display text-2xl text-ink">
              Parts sociales detenues (ERC-1155)
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              Soldes synchronises en une requete groupee via{" "}
              <span className="font-mono text-ink">balanceOfBatch</span>.
            </p>
          </div>
          <button
            type="button"
            disabled={loading || refreshing}
            aria-busy={refreshing}
            onClick={() => void loadPortfolio(true)}
            className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/60 disabled:opacity-60"
          >
            <RefreshCw
              className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            <span>Actualiser</span>
          </button>
        </div>

        {loadError && (
          <div className="mt-4 flex items-start gap-3 rounded-[10px] bg-carmine/10 p-4 text-sm text-carmine">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <p>{loadError}</p>
          </div>
        )}

        {loading && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <tbody>
                <TableRowSkeleton columns={5} />
                <TableRowSkeleton columns={5} />
                <TableRowSkeleton columns={5} />
              </tbody>
            </table>
          </div>
        )}

        {!loading && !loadError && holdings.length === 0 && (
          <div className="mt-6 flex flex-col gap-5 rounded-[10px] bg-canvas p-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-surface text-slate-ink shadow-deed">
                <Wallet className="size-5" strokeWidth={1.75} />
              </div>
              <div className="max-w-xl">
                <h3 className="font-display text-2xl text-ink">
                  Aucune part ERC-1155 detenue pour ce portefeuille
                </h3>
                <p className="mt-1 text-sm text-ink-muted">
                  Les parts sociales sont emises lors de la finalisation d&apos;une
                  campagne financee ou acquises sur le marche secondaire P2P.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <Link
                to="/"
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink"
              >
                <span>Parcourir le catalogue</span>
                <ArrowRight className="size-3.5" strokeWidth={1.75} />
              </Link>
              <Link
                to="/market"
                className="btn-tactile inline-flex min-h-[40px] items-center rounded-[10px] bg-surface px-4 py-2 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
              >
                Consulter le marche secondaire
              </Link>
            </div>
          </div>
        )}

        {!loading && !loadError && holdings.length > 0 && (
          <div className="mt-5 space-y-4">
            {holdings.map((holding) => {
              const ownershipPct = computeOwnershipPct(
                holding.shares,
                holding.initialTotalShares
              );
              const isClaiming = claimingAddress === holding.campaignAddress;
              const isGeneratingPdf = pdfAddress === holding.campaignAddress;

              return (
                <article
                  key={holding.campaignAddress}
                  className="rounded-[12px] bg-canvas p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <CampaignStatusPill state={holding.state} />
                        <span className="tabular text-xs font-medium text-ink-muted">
                          Token ERC-1155 #{holding.campaignId.toString()}
                        </span>
                      </div>
                      <h3 className="mt-2 font-display text-2xl text-ink">
                        <Link
                          to={`/campaigns/${holding.campaignAddress}`}
                          className="hover:text-sienna"
                        >
                          {holding.title}
                        </Link>
                      </h3>
                      <p className="mt-0.5 font-mono text-xs text-ink-muted">
                        {holding.campaignAddress}
                      </p>
                    </div>

                    <Link
                      to={`/campaigns/${holding.campaignAddress}`}
                      className="btn-tactile inline-flex min-h-[34px] items-center gap-1 rounded-[8px] bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
                    >
                      <span>Fiche acte</span>
                      <ArrowRight className="size-3.5" strokeWidth={1.75} />
                    </Link>
                  </div>

                  <dl className="tabular mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-[8px] bg-surface p-3 shadow-deed">
                      <dt className="text-[11px] text-ink-muted">
                        Parts detenues
                      </dt>
                      <dd className="mt-1 text-base font-semibold text-ink">
                        {holding.shares.toString()}
                      </dd>
                    </div>
                    <div className="rounded-[8px] bg-surface p-3 shadow-deed">
                      <dt className="text-[11px] text-ink-muted">
                        Quote-part
                      </dt>
                      <dd className="mt-1 text-base font-semibold text-ink">
                        {ownershipPct} %
                      </dd>
                    </div>
                    <div className="rounded-[8px] bg-surface p-3 shadow-deed">
                      <dt className="text-[11px] text-ink-muted">
                        Dividendes retirables
                      </dt>
                      <dd className="mt-1 text-base font-semibold text-olive">
                        {formatEth(holding.withdrawableDividend, 6)} ETH
                      </dd>
                    </div>
                    <div className="rounded-[8px] bg-surface p-3 shadow-deed">
                      <dt className="text-[11px] text-ink-muted">
                        Dividendes deja retires
                      </dt>
                      <dd className="mt-1 text-base font-semibold text-ink">
                        {formatEth(holding.withdrawnDividend, 6)} ETH
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-ink/8 pt-4">
                    <button
                      type="button"
                      disabled={isGeneratingPdf}
                      aria-busy={isGeneratingPdf}
                      onClick={() => void handleDownloadCertificate(holding)}
                      className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[8px] bg-surface px-4 py-2 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted disabled:opacity-60"
                    >
                      {isGeneratingPdf ? (
                        <>
                          <Loader2
                            className="size-4 animate-spin"
                            strokeWidth={1.75}
                          />
                          <span>Generation du PDF...</span>
                        </>
                      ) : (
                        <>
                          <FileDown
                            className="size-4 text-sienna"
                            strokeWidth={1.75}
                          />
                          <span>Telecharger Certificat Notarie (PDF)</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={
                        !isVerified ||
                        holding.withdrawableDividend === 0n ||
                        claimingAddress !== null
                      }
                      aria-busy={isClaiming}
                      onClick={() => void handleClaimRevenue(holding)}
                      className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[8px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink disabled:opacity-50"
                    >
                      {isClaiming ? (
                        <>
                          <Loader2
                            className="size-4 animate-spin"
                            strokeWidth={1.75}
                          />
                          <span>Retrait en cours...</span>
                        </>
                      ) : (
                        <>
                          <Coins className="size-4" strokeWidth={1.75} />
                          <span>Reclamer mes dividendes</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Pending primary subscriptions (not yet minted as ERC-1155) */}
      {!loading && pendingSubs.length > 0 && (
        <section className="rounded-[16px] bg-surface p-6 shadow-deed">
          <h2 className="font-display text-2xl text-ink">
            Souscriptions primaires en cours ou a reclamer
          </h2>
          <p className="mt-1 text-xs text-ink-muted">
            Engagements enregistres sur des campagnes encore ouvertes, echouees
            ou dont les parts initiales doivent etre reclamees manuellement.
          </p>

          <ul className="mt-4 space-y-3">
            {pendingSubs.map((sub) => (
              <li
                key={sub.campaignAddress}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-canvas p-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CampaignStatusPill state={sub.state} />
                    <span className="text-sm font-semibold text-ink">
                      {sub.title}
                    </span>
                  </div>
                  <p className="tabular mt-1 text-xs text-ink-muted">
                    Contribution :{" "}
                    <span className="font-medium text-ink">
                      {formatEth(sub.contribution, 4)} ETH
                    </span>{" "}
                    ({sub.expectedShares.toString()} parts prevues)
                  </p>
                </div>

                <Link
                  to={`/campaigns/${sub.campaignAddress}`}
                  className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-slate-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink"
                >
                  <span>
                    {sub.canClaimInitial
                      ? "Reclamer mes parts"
                      : "Gerer ma souscription"}
                  </span>
                  <ArrowRight className="size-3.5" strokeWidth={1.75} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function InvestorPortfolioPage() {
  return (
    <div className="space-y-8">
      <header className="border-b border-slate-ink/10 pb-6">
        <h1 className="font-display text-3xl leading-tight text-ink sm:text-4xl">
          Portefeuille investisseur et certificats notaries
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Consultez l&apos;ensemble de vos parts ERC-1155, retirez vos
          dividendes cumules et generez vos certificats de detention PDF
          verifiables par QR code.
        </p>
      </header>

      <RoleGuard required="connected">
        <PortfolioContent />
      </RoleGuard>
    </div>
  );
}

export default InvestorPortfolioPage;

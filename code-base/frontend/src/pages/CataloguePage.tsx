import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  decodeContractError,
  formatEth,
  shortenAddress,
} from "../config/contracts";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { fetchJsonFromIpfs } from "../services/ipfsKubo.service";
import { CampaignCardSkeleton } from "../components/Skeleton";
import { CampaignStatusPill } from "../components/StatusPill";
import {
  CampaignState,
  type CampaignStateValue,
  type CampaignSummary,
  type PublicCampaignMetadata,
} from "../types/protocol";

type StateFilter =
  | "ALL"
  | "ACTIVE"
  | "EXECUTION"
  | "CLOSED"
  | "DISPUTE"
  | "FAILED_DEFAULT";

const FILTER_TABS: Array<{ id: StateFilter; label: string }> = [
  { id: "ALL", label: "Toutes" },
  { id: "ACTIVE", label: "Active" },
  { id: "EXECUTION", label: "En execution" },
  { id: "CLOSED", label: "Cloturee" },
  { id: "DISPUTE", label: "En litige" },
  { id: "FAILED_DEFAULT", label: "Echouee / En defaut" },
];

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

function matchesFilter(state: CampaignStateValue, filter: StateFilter): boolean {
  switch (filter) {
    case "ALL":
      return true;
    case "ACTIVE":
      return state === CampaignState.Active;
    case "EXECUTION":
      return state === CampaignState.EnExecution;
    case "CLOSED":
      return state === CampaignState.Cloturee;
    case "DISPUTE":
      return state === CampaignState.EnLitige;
    case "FAILED_DEFAULT":
      return state === CampaignState.Echouee || state === CampaignState.EnDefaut;
  }
}

function formatDeadline(timestamp: bigint): string {
  if (timestamp <= 0n) return "Non definie";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(Number(timestamp) * 1000));
}

function computeFundingPercent(raised: bigint, goal: bigint): number {
  if (goal <= 0n) return 0;
  return Number((raised * 1000n) / goal) / 10;
}

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  if (typeof value === "string" && value.trim().length > 0) {
    return BigInt(value.trim());
  }
  return 0n;
}

export function CataloguePage() {
  const { config, getCampaignFactory, getCampaignContract } = useWeb3Wallet();
  const { isIssuer, isVerified } = useIdentityAndKeys();

  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<StateFilter>("ALL");

  const loadCampaigns = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const factory = getCampaignFactory(false);
        const totalCountRaw = (await factory.methods
          .getCampaignsCount()
          .call()) as bigint | string | number;
        const totalCount = Number(totalCountRaw);

        if (!Number.isFinite(totalCount) || totalCount === 0) {
          setCampaigns([]);
          return;
        }

        const addresses: string[] = [];
        const pageSize = 50;
        for (let offset = 0; offset < totalCount; offset += pageSize) {
          const batch = (await factory.methods
            .getCampaignsPaginated(offset, pageSize)
            .call()) as string[];
          if (Array.isArray(batch)) {
            addresses.push(...batch);
          }
        }

        const hydrated = await Promise.all(
          addresses.map(async (address): Promise<CampaignSummary> => {
            const contract = getCampaignContract(address, false);
            const [
              campaignIdRaw,
              issuerRaw,
              fundingGoalRaw,
              hardCapRaw,
              sharePriceRaw,
              deadlineRaw,
              milestoneVotePeriodRaw,
              totalRaisedRaw,
              principalEscrowRaw,
              issuerDepositBalanceRaw,
              revenueEscrowRaw,
              initialTotalSharesRaw,
              stateRaw,
              publicMetadataCidRaw,
              legalDocCidRaw,
              milestoneCountRaw,
              currentMilestoneIndexRaw,
            ] = await Promise.all([
              contract.methods.campaignId().call(),
              contract.methods.issuer().call(),
              contract.methods.fundingGoal().call(),
              contract.methods.hardCap().call(),
              contract.methods.sharePrice().call(),
              contract.methods.deadline().call(),
              contract.methods.milestoneVotePeriod().call(),
              contract.methods.totalRaised().call(),
              contract.methods.principalEscrow().call(),
              contract.methods.issuerDepositBalance().call(),
              contract.methods.revenueEscrow().call(),
              contract.methods.initialTotalShares().call(),
              contract.methods.state().call(),
              contract.methods.publicMetadataCid().call(),
              contract.methods.legalDocCid().call(),
              contract.methods.getMilestonesCount().call(),
              contract.methods.currentMilestoneIndex().call(),
            ]);

            const publicMetadataCid = String(publicMetadataCidRaw ?? "");
            const metadata = publicMetadataCid
              ? await fetchJsonFromIpfs<PublicCampaignMetadata>(publicMetadataCid)
              : null;

            return {
              campaignId: toBigInt(campaignIdRaw),
              address,
              issuer: String(issuerRaw ?? ""),
              designatedNotary: "",
              fundingGoal: toBigInt(fundingGoalRaw),
              hardCap: toBigInt(hardCapRaw),
              sharePrice: toBigInt(sharePriceRaw),
              deadline: toBigInt(deadlineRaw),
              milestoneVotePeriod: toBigInt(milestoneVotePeriodRaw),
              totalRaised: toBigInt(totalRaisedRaw),
              principalEscrow: toBigInt(principalEscrowRaw),
              issuerDepositBalance: toBigInt(issuerDepositBalanceRaw),
              revenueEscrow: toBigInt(revenueEscrowRaw),
              initialTotalShares: toBigInt(initialTotalSharesRaw),
              state: normalizeCampaignState(stateRaw),
              publicMetadataCid,
              legalDocCid: String(legalDocCidRaw ?? ""),
              milestoneCount: Number(milestoneCountRaw ?? 0),
              currentMilestoneIndex: Number(currentMilestoneIndexRaw ?? 0),
              metadata,
            };
          })
        );

        hydrated.sort((a, b) => Number(b.campaignId - a.campaignId));
        setCampaigns(hydrated);
      } catch (err) {
        setError(decodeContractError(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [getCampaignContract, getCampaignFactory]
  );

  useEffect(() => {
    void loadCampaigns(false);
  }, [loadCampaigns, config.campaignFactory, config.rpcUrl]);

  const filterCounts = useMemo(() => {
    const counts: Record<StateFilter, number> = {
      ALL: campaigns.length,
      ACTIVE: 0,
      EXECUTION: 0,
      CLOSED: 0,
      DISPUTE: 0,
      FAILED_DEFAULT: 0,
    };

    for (const c of campaigns) {
      if (c.state === CampaignState.Active) counts.ACTIVE += 1;
      else if (c.state === CampaignState.EnExecution) counts.EXECUTION += 1;
      else if (c.state === CampaignState.Cloturee) counts.CLOSED += 1;
      else if (c.state === CampaignState.EnLitige) counts.DISPUTE += 1;
      else if (
        c.state === CampaignState.Echouee ||
        c.state === CampaignState.EnDefaut
      ) {
        counts.FAILED_DEFAULT += 1;
      }
    }
    return counts;
  }, [campaigns]);

  const filteredCampaigns = useMemo(
    () => campaigns.filter((c) => matchesFilter(c.state, activeFilter)),
    [campaigns, activeFilter]
  );

  const totalCapitalRaised = useMemo(
    () => campaigns.reduce((acc, item) => acc + item.totalRaised, 0n),
    [campaigns]
  );

  const totalIssuerDeposits = useMemo(
    () => campaigns.reduce((acc, item) => acc + item.issuerDepositBalance, 0n),
    [campaigns]
  );

  return (
    <div className="space-y-8">
      {/* Institutional header */}
      <header className="flex flex-col gap-5 border-b border-slate-ink/10 pb-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <p className="font-mono text-[11px] font-semibold tracking-[0.08em] text-sienna uppercase">
            Protocole ERC-1155 &middot; Consentement EIP-712 &middot; Stockage IPFS
          </p>
          <h1 className="mt-1.5 font-display text-3xl leading-tight text-ink sm:text-4xl">
            Registre des campagnes de financement notariees
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-muted">
            Consultez les operations immobilieres et entrepreneuriales ancrees sur
            Ethereum, leurs echeanciers de jalons et leurs dossiers juridiques
            chiffres sur IPFS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadCampaigns(true)}
            disabled={loading || refreshing}
            aria-busy={refreshing}
            className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-surface px-3.5 py-2 text-sm font-medium text-ink shadow-deed hover:bg-surface-muted disabled:opacity-60"
          >
            <RefreshCw
              className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            <span>Actualiser</span>
          </button>

          {isVerified && isIssuer ? (
            <Link
              to="/issuer/new"
              className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
            >
              <Plus className="size-4" strokeWidth={1.75} />
              <span>Nouvelle campagne</span>
            </Link>
          ) : (
            <Link
              to="/onboarding"
              className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
            >
              <ShieldCheck className="size-4" strokeWidth={1.75} />
              <span>Identite KYC et cles</span>
            </Link>
          )}
        </div>
      </header>

      {/* Protocol snapshot figures */}
      {!loading && !error && campaigns.length > 0 && (
        <section
          aria-label="Synthese du registre"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="rounded-[16px] bg-surface p-5 shadow-deed">
            <p className="text-xs font-medium text-ink-muted">
              Actes enregistres
            </p>
            <p className="tabular mt-2 font-display text-3xl text-ink">
              {campaigns.length}
            </p>
            <p className="mt-1 text-xs font-medium text-slate-ink">
              {filterCounts.EXECUTION} en execution
            </p>
          </div>
          <div className="rounded-[16px] bg-surface p-5 shadow-deed">
            <p className="text-xs font-medium text-ink-muted">
              Collectes actives
            </p>
            <p className="tabular mt-2 font-display text-3xl text-olive">
              {filterCounts.ACTIVE}
            </p>
            <p className="mt-1 text-xs font-medium text-ink-muted">
              Souscription ouverte
            </p>
          </div>
          <div className="rounded-[16px] bg-surface p-5 shadow-deed">
            <p className="text-xs font-medium text-ink-muted">
              Capital cumule engage
            </p>
            <p className="tabular mt-2 font-display text-3xl text-ink">
              {formatEth(totalCapitalRaised, 4)}{" "}
              <span className="font-sans text-base font-medium text-ink-muted">
                ETH
              </span>
            </p>
            <p className="mt-1 text-xs font-medium text-sienna">
              Sequestre isole par acte
            </p>
          </div>
          <div className="rounded-[16px] bg-surface p-5 shadow-deed">
            <p className="text-xs font-medium text-ink-muted">
              Cautions porteurs bloquees
            </p>
            <p className="tabular mt-2 font-display text-3xl text-ink">
              {formatEth(totalIssuerDeposits, 4)}{" "}
              <span className="font-sans text-base font-medium text-ink-muted">
                ETH
              </span>
            </p>
            <p className="mt-1 text-xs font-medium text-ink-muted">
              Garantie &ge; 5 % minimum
            </p>
          </div>
        </section>
      )}

      {/* State filter tabs */}
      <nav
        aria-label="Filtrer par etat de campagne"
        className="flex flex-wrap items-center gap-2"
      >
        {FILTER_TABS.map((tab) => {
          const isSelected = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id)}
              aria-pressed={isSelected}
              className={`btn-tactile inline-flex min-h-[38px] items-center gap-2 rounded-[10px] px-3.5 py-2 text-xs font-medium transition-colors ${
                isSelected
                  ? "bg-slate-ink text-white shadow-deed"
                  : "bg-surface text-ink-muted shadow-deed hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`tabular rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold ${
                  isSelected
                    ? "bg-white/15 text-white"
                    : "bg-canvas text-ink-muted"
                }`}
              >
                {filterCounts[tab.id]}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Error alert */}
      {error && (
        <section className="rounded-[16px] bg-surface p-6 shadow-deed">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-carmine/10 text-carmine">
                <AlertTriangle className="size-5" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Lecture du registre on-chain impossible
                </h2>
                <p className="mt-1 text-sm text-carmine">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadCampaigns(false)}
              className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
            >
              <RefreshCw className="size-4" strokeWidth={1.75} />
              <span>Reessayer</span>
            </button>
          </div>
        </section>
      )}

      {/* Loading skeletons */}
      {loading && (
        <section
          aria-label="Chargement des campagnes"
          className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
        >
          {Array.from({ length: 6 }).map((_, index) => (
            <CampaignCardSkeleton key={index} />
          ))}
        </section>
      )}

      {/* Empty state: no campaigns deployed */}
      {!loading && !error && campaigns.length === 0 && (
        <section className="rounded-[16px] bg-surface p-6 shadow-deed sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
                <Building2 className="size-6" strokeWidth={1.75} />
              </div>
              <div className="max-w-2xl">
                <h2 className="font-display text-2xl text-ink">
                  Aucune campagne n&apos;est encore deployee sur ce registre
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                  Pour initier une premiere collecte, verifiez un compte porteur de
                  projet dans le registre KYC puis deployez une campagne depuis
                  l&apos;assistant de creation.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <Link
                to="/issuer/new"
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
              >
                <Plus className="size-4" strokeWidth={1.75} />
                <span>Creer une campagne</span>
              </Link>
              <Link
                to="/onboarding"
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
              >
                <span>Onboarding KYC</span>
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Empty state: filter returned no match */}
      {!loading &&
        !error &&
        campaigns.length > 0 &&
        filteredCampaigns.length === 0 && (
          <section className="rounded-[16px] bg-surface p-7 shadow-deed">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Aucune campagne dans cette categorie
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  Reinitialisez le filtre pour afficher l&apos;ensemble des{" "}
                  <span className="tabular font-medium text-ink">
                    {campaigns.length}
                  </span>{" "}
                  actes enregistres.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveFilter("ALL")}
                className="btn-tactile inline-flex min-h-[38px] items-center rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
              >
                Afficher toutes les campagnes
              </button>
            </div>
          </section>
        )}

      {/* Campaign grid */}
      {!loading && !error && filteredCampaigns.length > 0 && (
        <section
          aria-label="Liste des campagnes"
          className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
        >
          {filteredCampaigns.map((campaign) => {
            const goalPct = computeFundingPercent(
              campaign.totalRaised,
              campaign.fundingGoal
            );
            const barWidth = Math.min(100, Math.max(0, goalPct));
            const goalReached =
              campaign.fundingGoal > 0n &&
              campaign.totalRaised >= campaign.fundingGoal;
            const title =
              campaign.metadata?.title ||
              `Campagne notariale #${campaign.campaignId.toString()}`;
            const location = campaign.metadata?.location;
            const category = campaign.metadata?.category;
            const summary = campaign.metadata?.summary;

            return (
              <article
                key={campaign.address}
                className="group flex flex-col justify-between rounded-[16px] bg-surface p-5 shadow-deed transition-shadow duration-150 hover:shadow-deed-hover"
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <CampaignStatusPill state={campaign.state} />
                    <span className="tabular text-xs font-medium text-ink-muted">
                      Acte #{campaign.campaignId.toString()}
                    </span>
                  </div>

                  <h2 className="mt-4 font-display text-2xl leading-snug text-ink">
                    <Link
                      to={`/campaigns/${campaign.address}`}
                      className="hover:text-sienna focus-visible:rounded-[4px]"
                    >
                      {title}
                    </Link>
                  </h2>

                  {(location || category) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                      {location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="size-3.5 text-sienna" strokeWidth={1.75} />
                          <span>{location}</span>
                        </span>
                      )}
                      {category && <span>{category}</span>}
                    </div>
                  )}

                  <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-ink-muted">
                    {summary ||
                      "Operation soumise a sequestre par jalons et vote pondere des detenteurs de parts ERC-1155."}
                  </p>

                  {/* Concentric financial progress box */}
                  <div className="mt-5 rounded-[10px] bg-canvas p-3.5">
                    <div className="tabular flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">
                        {formatEth(campaign.totalRaised, 4)} ETH
                      </span>
                      <span className="font-medium text-ink-muted">
                        {goalPct.toFixed(1)} % de l&apos;objectif
                      </span>
                    </div>

                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className={`h-full rounded-full transition-[width] duration-200 ${
                          goalReached
                            ? "bg-olive"
                            : "bg-gradient-to-r from-slate-ink to-ivory"
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>

                    <div className="tabular mt-3 grid grid-cols-2 gap-2 border-t border-slate-ink/8 pt-2.5 text-xs">
                      <div>
                        <span className="block text-ink-muted">Objectif / Plafond</span>
                        <span className="font-medium text-ink">
                          {formatEth(campaign.fundingGoal, 2)} /{" "}
                          {formatEth(campaign.hardCap, 2)} ETH
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-ink-muted">Part unitaire</span>
                        <span className="font-medium text-ink">
                          {formatEth(campaign.sharePrice, 4)} ETH
                        </span>
                      </div>
                    </div>

                    <div className="tabular mt-2.5 flex items-center justify-between gap-2 text-xs text-ink-muted">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="size-3.5" strokeWidth={1.75} />
                        <span>{formatDeadline(campaign.deadline)}</span>
                      </span>
                      <span>
                        Jalons : {campaign.currentMilestoneIndex}/
                        {campaign.milestoneCount}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-ink/8 pt-4">
                  <span
                    className="font-mono text-xs text-ink-muted"
                    title={campaign.address}
                  >
                    {shortenAddress(campaign.address)}
                  </span>

                  <Link
                    to={`/campaigns/${campaign.address}`}
                    className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-slate-ink px-3.5 py-1.5 text-xs font-medium text-white hover:bg-ink"
                  >
                    <span>Consulter l&apos;acte</span>
                    <ArrowRight className="size-3.5" strokeWidth={1.75} />
                  </Link>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

export default CataloguePage;

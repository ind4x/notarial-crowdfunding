import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Web3 from "web3";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  decodeContractError,
  formatEth,
  shortenAddress,
} from "../config/contracts";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { fetchJsonFromIpfs } from "../services/ipfsKubo.service";
import { CampaignStatusPill, KycStatusPill } from "../components/StatusPill";
import { DetailPanelSkeleton } from "../components/Skeleton";
import {
  CampaignState,
  KycStatus,
  type CampaignStateValue,
  type KycStatusValue,
  type PublicCampaignMetadata,
} from "../types/protocol";

interface RawIdentityTuple {
  status?: bigint | number | string;
  0?: bigint | number | string;
  verifiedAt?: bigint | number | string;
  2?: bigint | number | string;
  verifiedBy?: string;
  3?: string;
  saltedIdentityHash?: string;
  4?: string;
}

interface VerificationResult {
  campaignAddress: string;
  holderAddress: string;
  expectedCid: string;
  txHash: string;
  isRegisteredCampaign: boolean;
  campaignId: bigint;
  campaignTitle: string;
  campaignState: CampaignStateValue;
  onChainLegalCid: string;
  cidMatched: boolean | null;
  issuer: string;
  fundingGoal: bigint;
  totalRaised: bigint;
  sharePrice: bigint;
  initialTotalShares: bigint;
  holderBalance: bigint;
  holderOriginalContribution: bigint;
  holderOriginalShares: bigint;
  holderIsVerified: boolean;
  holderKycStatus: KycStatusValue;
  holderSaltedHash: string;
  txStatus: "none" | "confirmed" | "failed" | "not_found";
  txBlockNumber: number | null;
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

function normalizeKycStatus(raw: unknown): KycStatusValue {
  const num = Number(raw ?? 0);
  if (
    num === KycStatus.NONE ||
    num === KycStatus.PENDING ||
    num === KycStatus.VERIFIED ||
    num === KycStatus.SUSPENDED ||
    num === KycStatus.REVOKED
  ) {
    return num;
  }
  return KycStatus.NONE;
}

function computeOwnershipPct(balance: bigint, total: bigint): string {
  if (total <= 0n || balance <= 0n) return "0.00";
  const scaled = Number((balance * 10000n) / total) / 100;
  return scaled.toFixed(2);
}

function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  if (typeof value === "string" && value.trim().length > 0) {
    return BigInt(value.trim());
  }
  return 0n;
}

export function PublicVerifyPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    readWeb3,
    config,
    getCampaignFactory,
    getCampaignContract,
    getInvestmentShares,
    getIdentityRegistry,
  } = useWeb3Wallet();

  const [campaignInput, setCampaignInput] = useState(
    () => searchParams.get("campaign") ?? ""
  );
  const [holderInput, setHolderInput] = useState(
    () => searchParams.get("holder") ?? ""
  );
  const [cidInput, setCidInput] = useState(() => searchParams.get("cid") ?? "");
  const [txInput, setTxInput] = useState(() => searchParams.get("tx") ?? "");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);

  const runVerification = useCallback(
    async (
      rawCampaign: string,
      rawHolder: string,
      rawCid: string,
      rawTx: string
    ) => {
      const campaignAddr = rawCampaign.trim();
      const holderAddr = rawHolder.trim();
      const expectedCid = rawCid.trim();
      const txHash = rawTx.trim();

      if (!Web3.utils.isAddress(campaignAddr)) {
        setError("Adresse de contrat de campagne invalide.");
        setResult(null);
        return;
      }
      if (!Web3.utils.isAddress(holderAddr)) {
        setError("Adresse Ethereum du titulaire invalide.");
        setResult(null);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const checksumCampaign = Web3.utils.toChecksumAddress(campaignAddr);
        const checksumHolder = Web3.utils.toChecksumAddress(holderAddr);

        const factory = getCampaignFactory(false);
        const sharesContract = getInvestmentShares(false);
        const registry = getIdentityRegistry(false);

        const isRegistered = Boolean(
          await factory.methods.isRegisteredCampaign(checksumCampaign).call()
        );

        const [holderIsVerifiedRaw, rawIdentity] = await Promise.all([
          registry.methods.isVerified(checksumHolder).call(),
          registry.methods
            .getIdentity(checksumHolder)
            .call() as Promise<RawIdentityTuple>,
        ]);

        const holderIsVerified = Boolean(holderIsVerifiedRaw);
        const holderKycStatus = normalizeKycStatus(
          rawIdentity?.status ?? rawIdentity?.[0]
        );
        const holderSaltedHash = String(
          rawIdentity?.saltedIdentityHash ?? rawIdentity?.[4] ?? ""
        );

        let txStatus: VerificationResult["txStatus"] = "none";
        let txBlockNumber: number | null = null;
        if (/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
          try {
            const receipt = await readWeb3.eth.getTransactionReceipt(txHash);
            if (!receipt) {
              txStatus = "not_found";
            } else {
              const ok =
                receipt.status === 1n ||
                Number(receipt.status) === 1 ||
                String(receipt.status) === "0x1";
              txStatus = ok ? "confirmed" : "failed";
              txBlockNumber = Number(receipt.blockNumber);
            }
          } catch {
            txStatus = "not_found";
          }
        }

        if (!isRegistered) {
          setResult({
            campaignAddress: checksumCampaign,
            holderAddress: checksumHolder,
            expectedCid,
            txHash,
            isRegisteredCampaign: false,
            campaignId: 0n,
            campaignTitle: "Contrat non enregistre",
            campaignState: CampaignState.Active,
            onChainLegalCid: "",
            cidMatched: expectedCid ? false : null,
            issuer: "",
            fundingGoal: 0n,
            totalRaised: 0n,
            sharePrice: 0n,
            initialTotalShares: 0n,
            holderBalance: 0n,
            holderOriginalContribution: 0n,
            holderOriginalShares: 0n,
            holderIsVerified,
            holderKycStatus,
            holderSaltedHash,
            txStatus,
            txBlockNumber,
          });
          return;
        }

        const campaign = getCampaignContract(checksumCampaign, false);
        const [
          campaignIdRaw,
          legalDocCidRaw,
          publicMetadataCidRaw,
          stateRaw,
          initialTotalSharesRaw,
          issuerRaw,
          fundingGoalRaw,
          totalRaisedRaw,
          sharePriceRaw,
          holderContributionRaw,
        ] = await Promise.all([
          campaign.methods.campaignId().call(),
          campaign.methods.legalDocCid().call(),
          campaign.methods.publicMetadataCid().call(),
          campaign.methods.state().call(),
          campaign.methods.initialTotalShares().call(),
          campaign.methods.issuer().call(),
          campaign.methods.fundingGoal().call(),
          campaign.methods.totalRaised().call(),
          campaign.methods.sharePrice().call(),
          campaign.methods.contributions(checksumHolder).call(),
        ]);

        const campaignId = toBigInt(campaignIdRaw);
        const onChainLegalCid = String(legalDocCidRaw ?? "");
        const publicMetadataCid = String(publicMetadataCidRaw ?? "");
        const sharePrice = toBigInt(sharePriceRaw);
        const holderOriginalContribution = toBigInt(holderContributionRaw);
        const holderOriginalShares =
          sharePrice > 0n ? holderOriginalContribution / sharePrice : 0n;

        const [balanceRaw, metadata] = await Promise.all([
          sharesContract.methods
            .balanceOf(checksumHolder, campaignId.toString())
            .call(),
          publicMetadataCid
            ? fetchJsonFromIpfs<PublicCampaignMetadata>(publicMetadataCid)
            : Promise.resolve(null),
        ]);

        const holderBalance = toBigInt(balanceRaw);
        const cidMatched = expectedCid
          ? onChainLegalCid.trim() === expectedCid
          : null;

        setResult({
          campaignAddress: checksumCampaign,
          holderAddress: checksumHolder,
          expectedCid,
          txHash,
          isRegisteredCampaign: true,
          campaignId,
          campaignTitle:
            metadata?.title || `Campagne notariale #${campaignId.toString()}`,
          campaignState: normalizeCampaignState(stateRaw),
          onChainLegalCid,
          cidMatched,
          issuer: String(issuerRaw ?? ""),
          fundingGoal: toBigInt(fundingGoalRaw),
          totalRaised: toBigInt(totalRaisedRaw),
          sharePrice,
          initialTotalShares: toBigInt(initialTotalSharesRaw),
          holderBalance,
          holderOriginalContribution,
          holderOriginalShares,
          holderIsVerified,
          holderKycStatus,
          holderSaltedHash,
          txStatus,
          txBlockNumber,
        });
      } catch (err) {
        setError(decodeContractError(err));
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    [
      getCampaignContract,
      getCampaignFactory,
      getIdentityRegistry,
      getInvestmentShares,
      readWeb3,
    ]
  );

  // Sync and auto-verify when URL query parameters are provided (e.g. from PDF QR code)
  useEffect(() => {
    const qCampaign = searchParams.get("campaign") ?? "";
    const qHolder = searchParams.get("holder") ?? "";
    const qCid = searchParams.get("cid") ?? "";
    const qTx = searchParams.get("tx") ?? "";

    setCampaignInput(qCampaign);
    setHolderInput(qHolder);
    setCidInput(qCid);
    setTxInput(qTx);

    if (qCampaign.trim() && qHolder.trim()) {
      void runVerification(qCampaign, qHolder, qCid, qTx);
    }
  }, [searchParams, runVerification, config.campaignFactory, config.rpcUrl]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const nextParams = new URLSearchParams();
    if (campaignInput.trim()) nextParams.set("campaign", campaignInput.trim());
    if (holderInput.trim()) nextParams.set("holder", holderInput.trim());
    if (cidInput.trim()) nextParams.set("cid", cidInput.trim());
    if (txInput.trim()) nextParams.set("tx", txInput.trim());
    setSearchParams(nextParams);
    void runVerification(campaignInput, holderInput, cidInput, txInput);
  }

  function renderOriginSummary(res: VerificationResult) {
    if (res.holderBalance > 0n && res.holderOriginalShares === 0n) {
      return (
        <p className="mt-1 text-xs leading-relaxed text-sienna">
          Origine des parts : acquisition sur le marche secondaire
          (SecondaryMarket). Ce titulaire ne figure pas parmi les souscripteurs
          primaires initiaux.
        </p>
      );
    }
    if (
      res.holderBalance > 0n &&
      res.holderOriginalShares > 0n &&
      res.holderBalance !== res.holderOriginalShares
    ) {
      return (
        <p className="tabular mt-1 text-xs leading-relaxed text-ink-muted">
          Souscription primaire initiale : {res.holderOriginalShares.toString()}{" "}
          parts ({formatEth(res.holderOriginalContribution, 4)} ETH). Le solde
          actuel reflète un mouvement ulterieur sur le marche secondaire.
        </p>
      );
    }
    if (res.holderBalance > 0n && res.holderBalance === res.holderOriginalShares) {
      return (
        <p className="tabular mt-1 text-xs leading-relaxed text-olive">
          Correspondance exacte avec la souscription primaire initiale (
          {formatEth(res.holderOriginalContribution, 4)} ETH).
        </p>
      );
    }
    if (res.holderBalance === 0n && res.holderOriginalShares > 0n) {
      return (
        <p className="tabular mt-1 text-xs leading-relaxed text-ink-muted">
          Souscripteur primaire initial ({res.holderOriginalShares.toString()}{" "}
          parts) ne detenant plus de parts actives (cession secondaire,
          remboursement ou parts non encore emises).
        </p>
      );
    }
    return (
      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
        Aucune part ERC-1155 detenue et aucune souscription primaire enregistree
        pour cette adresse.
      </p>
    );
  }

  const verdict = (() => {
    if (!result) return null;
    if (!result.isRegisteredCampaign || result.cidMatched === false) {
      return {
        tone: "danger" as const,
        title: "Alerte : divergence cryptographique detectee",
        detail: !result.isRegisteredCampaign
          ? "Cette adresse de contrat n'est pas enregistree dans CampaignFactory."
          : "Le CID du dossier juridique presente ne correspond pas au CID immuable ancre dans le contrat.",
      };
    }
    if (result.holderBalance > 0n && result.holderIsVerified) {
      return {
        tone: "verified" as const,
        title: "Acte authentique et detention confirmee on-chain",
        detail:
          "La campagne est certifiee par CampaignFactory, le titulaire est verifie KYC et detient des parts ERC-1155 actives.",
      };
    }
    return {
      tone: "warning" as const,
      title: "Campagne authentique — verification titulaire a examiner",
      detail:
        result.holderBalance === 0n
          ? "La campagne est bien enregistree, mais le solde ERC-1155 courant de cette adresse est nul."
          : "La campagne et le solde sont confirmes, mais le statut KYC du titulaire n'est pas actuellement VERIFIED.",
    };
  })();

  return (
    <div className="space-y-8">
      <header className="border-b border-slate-ink/10 pb-6">
        <h1 className="font-display text-3xl leading-tight text-ink sm:text-4xl">
          Verification publique de certificat notarie
        </h1>
        <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Interrogez directement l&apos;etat canonique de la blockchain sans
          portefeuille connecte pour controler l&apos;authenticite d&apos;une
          campagne, l&apos;empreinte CID du dossier juridique et le solde
          ERC-1155 d&apos;un titulaire.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Form column */}
        <section className="rounded-[16px] bg-surface p-6 shadow-deed lg:col-span-5">
          <h2 className="text-base font-semibold text-ink">
            Parametres du certificat a verifier
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Ces champs se remplissent automatiquement lorsque vous scannez le QR
            code d&apos;un certificat PDF ActeChain.
          </p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="verify-campaign"
                className="block text-xs font-medium text-ink"
              >
                Adresse du contrat InvestmentCampaign
              </label>
              <input
                id="verify-campaign"
                type="text"
                required
                value={campaignInput}
                onChange={(e) => setCampaignInput(e.target.value)}
                placeholder="0x..."
                className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-xs text-ink placeholder:text-ink-muted/60"
              />
            </div>

            <div>
              <label
                htmlFor="verify-holder"
                className="block text-xs font-medium text-ink"
              >
                Adresse du titulaire des parts
              </label>
              <input
                id="verify-holder"
                type="text"
                required
                value={holderInput}
                onChange={(e) => setHolderInput(e.target.value)}
                placeholder="0x..."
                className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-xs text-ink placeholder:text-ink-muted/60"
              />
            </div>

            <div>
              <label
                htmlFor="verify-cid"
                className="block text-xs font-medium text-ink"
              >
                CID IPFS juridique attendu{" "}
                <span className="font-normal text-ink-muted">(optionnel)</span>
              </label>
              <input
                id="verify-cid"
                type="text"
                value={cidInput}
                onChange={(e) => setCidInput(e.target.value)}
                placeholder="bafy..."
                className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-xs text-ink placeholder:text-ink-muted/60"
              />
            </div>

            <div>
              <label
                htmlFor="verify-tx"
                className="block text-xs font-medium text-ink"
              >
                Empreinte de transaction (Tx Hash){" "}
                <span className="font-normal text-ink-muted">(optionnel)</span>
              </label>
              <input
                id="verify-tx"
                type="text"
                value={txInput}
                onChange={(e) => setTxInput(e.target.value)}
                placeholder="0x..."
                className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-xs text-ink placeholder:text-ink-muted/60"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="btn-tactile inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2.5 text-sm font-medium text-white hover:bg-ink disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                  <span>Interrogation du noeud RPC...</span>
                </>
              ) : (
                <>
                  <Search className="size-4" strokeWidth={1.75} />
                  <span>Verifier on-chain</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-5 rounded-[10px] bg-canvas p-3.5 text-xs text-ink-muted">
            <p className="font-medium text-ink">Lecture publique directe</p>
            <p className="mt-1 leading-relaxed">
              Noeud RPC :{" "}
              <span className="font-mono text-ink">{config.rpcUrl}</span>
            </p>
            <p className="mt-0.5 leading-relaxed">
              CampaignFactory :{" "}
              <span className="font-mono text-ink">
                {shortenAddress(config.campaignFactory)}
              </span>
            </p>
          </div>
        </section>

        {/* Verdict column */}
        <section className="space-y-5 lg:col-span-7">
          {loading && <DetailPanelSkeleton />}

          {!loading && error && (
            <div className="rounded-[16px] bg-surface p-6 shadow-deed">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-carmine/10 text-carmine">
                  <AlertTriangle className="size-5" strokeWidth={1.75} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-ink">
                    Verification interrompue
                  </h2>
                  <p className="mt-1 text-sm text-carmine">{error}</p>
                </div>
              </div>
            </div>
          )}

          {!loading && !error && !result && (
            <div className="rounded-[16px] bg-surface p-8 shadow-deed">
              <div className="flex items-start gap-4">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
                  <FileCheck2 className="size-5" strokeWidth={1.75} />
                </div>
                <div>
                  <h2 className="font-display text-2xl text-ink">
                    En attente d&apos;un certificat a controler
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    Renseignez l&apos;adresse du contrat de campagne et celle du
                    titulaire pour executer les quatre controles
                    cryptographiques : enregistrement officiel dans{" "}
                    <span className="font-medium text-ink">CampaignFactory</span>
                    , integrite du{" "}
                    <span className="font-medium text-ink">legalDocCid</span>,
                    solde courant dans{" "}
                    <span className="font-medium text-ink">
                      InvestmentShares
                    </span>{" "}
                    et statut KYC dans{" "}
                    <span className="font-medium text-ink">
                      IdentityRegistry
                    </span>
                    .
                  </p>
                </div>
              </div>
            </div>
          )}

          {!loading && !error && result && verdict && (
            <div className="space-y-5">
              {/* Verdict banner */}
              <div
                className={`rounded-[16px] p-6 shadow-deed ${
                  verdict.tone === "verified"
                    ? "bg-olive/10"
                    : verdict.tone === "danger"
                      ? "bg-carmine/10"
                      : "bg-ivory/50"
                }`}
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className={`flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-surface shadow-deed ${
                      verdict.tone === "verified"
                        ? "text-olive"
                        : verdict.tone === "danger"
                          ? "text-carmine"
                          : "text-sienna"
                    }`}
                  >
                    {verdict.tone === "verified" ? (
                      <ShieldCheck className="size-5" strokeWidth={1.75} />
                    ) : verdict.tone === "danger" ? (
                      <XCircle className="size-5" strokeWidth={1.75} />
                    ) : (
                      <ShieldAlert className="size-5" strokeWidth={1.75} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-2xl text-ink">
                      {verdict.title}
                    </h2>
                    <p className="mt-1 text-sm leading-relaxed text-ink-muted">
                      {verdict.detail}
                    </p>
                  </div>
                </div>
              </div>

              {/* Detailed verification ledger */}
              <div className="rounded-[16px] bg-surface p-6 shadow-deed">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-ink/10 pb-4">
                  <div>
                    <h3 className="font-display text-2xl text-ink">
                      {result.campaignTitle}
                    </h3>
                    <p className="mt-1 font-mono text-xs text-ink-muted">
                      {result.campaignAddress}
                    </p>
                  </div>
                  {result.isRegisteredCampaign && (
                    <CampaignStatusPill state={result.campaignState} />
                  )}
                </div>

                <ul className="mt-5 space-y-3">
                  {/* Check 1: Registered Campaign */}
                  <li className="rounded-[10px] bg-canvas p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        {result.isRegisteredCampaign ? (
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-olive"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <XCircle
                            className="mt-0.5 size-4 shrink-0 text-carmine"
                            strokeWidth={1.75}
                          />
                        )}
                        <div>
                          <p className="text-sm font-semibold text-ink">
                            1. Enregistrement CampaignFactory
                          </p>
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {result.isRegisteredCampaign
                              ? `Campagne officielle #${result.campaignId.toString()} deployee par le protocole.`
                              : "Contrat inconnu du registre CampaignFactory."}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          result.isRegisteredCampaign
                            ? "text-olive"
                            : "text-carmine"
                        }`}
                      >
                        {result.isRegisteredCampaign ? "Certifiee" : "Inconnue"}
                      </span>
                    </div>
                  </li>

                  {/* Check 2: Exact CID match */}
                  <li className="rounded-[10px] bg-canvas p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        {result.cidMatched === false ? (
                          <XCircle
                            className="mt-0.5 size-4 shrink-0 text-carmine"
                            strokeWidth={1.75}
                          />
                        ) : result.onChainLegalCid ? (
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-olive"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <AlertTriangle
                            className="mt-0.5 size-4 shrink-0 text-sienna"
                            strokeWidth={1.75}
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">
                            2. Integrite du dossier juridique (legalDocCid)
                          </p>
                          <p className="mt-1 break-all font-mono text-xs text-ink-muted">
                            On-chain :{" "}
                            {result.onChainLegalCid || "Non disponible"}
                          </p>
                          {result.expectedCid && (
                            <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">
                              Certificat : {result.expectedCid}
                            </p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-xs font-semibold ${
                          result.cidMatched === true
                            ? "text-olive"
                            : result.cidMatched === false
                              ? "text-carmine"
                              : "text-ink-muted"
                        }`}
                      >
                        {result.cidMatched === true
                          ? "Concordance exacte"
                          : result.cidMatched === false
                            ? "Non concordant"
                            : "CID lu on-chain"}
                      </span>
                    </div>
                  </li>

                  {/* Check 3: Current ERC-1155 Share Balance */}
                  <li className="rounded-[10px] bg-canvas p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        {result.holderBalance > 0n ? (
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-olive"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <AlertTriangle
                            className="mt-0.5 size-4 shrink-0 text-sienna"
                            strokeWidth={1.75}
                          />
                        )}
                        <div>
                          <p className="text-sm font-semibold text-ink">
                            3. Solde courant ERC-1155 (InvestmentShares)
                          </p>
                          <p className="tabular mt-0.5 text-xs text-ink">
                            <span className="font-semibold">
                              {result.holderBalance.toString()} parts
                            </span>{" "}
                            {result.initialTotalShares > 0n && (
                              <span className="text-ink-muted">
                                sur {result.initialTotalShares.toString()} parts
                                emises (
                                {computeOwnershipPct(
                                  result.holderBalance,
                                  result.initialTotalShares
                                )}{" "}
                                %)
                              </span>
                            )}
                          </p>
                          {result.isRegisteredCampaign &&
                            renderOriginSummary(result)}
                        </div>
                      </div>
                      <span
                        className={`tabular shrink-0 text-xs font-semibold ${
                          result.holderBalance > 0n
                            ? "text-olive"
                            : "text-ink-muted"
                        }`}
                      >
                        Token #{result.campaignId.toString()}
                      </span>
                    </div>
                  </li>

                  {/* Check 4: Holder KYC Status */}
                  <li className="rounded-[10px] bg-canvas p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        {result.holderIsVerified ? (
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-olive"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <AlertTriangle
                            className="mt-0.5 size-4 shrink-0 text-sienna"
                            strokeWidth={1.75}
                          />
                        )}
                        <div>
                          <p className="text-sm font-semibold text-ink">
                            4. Statut KYC du titulaire (IdentityRegistry)
                          </p>
                          <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">
                            {result.holderAddress}
                          </p>
                        </div>
                      </div>
                      <KycStatusPill status={result.holderKycStatus} />
                    </div>
                  </li>

                  {/* Optional Check 5: Tx receipt */}
                  {result.txStatus !== "none" && (
                    <li className="rounded-[10px] bg-canvas p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          {result.txStatus === "confirmed" ? (
                            <CheckCircle2
                              className="mt-0.5 size-4 shrink-0 text-olive"
                              strokeWidth={1.75}
                            />
                          ) : (
                            <AlertTriangle
                              className="mt-0.5 size-4 shrink-0 text-sienna"
                              strokeWidth={1.75}
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-ink">
                              5. Empreinte de transaction referencee
                            </p>
                            <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">
                              {result.txHash}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`tabular shrink-0 text-xs font-semibold ${
                            result.txStatus === "confirmed"
                              ? "text-olive"
                              : "text-sienna"
                          }`}
                        >
                          {result.txStatus === "confirmed"
                            ? `Bloc #${result.txBlockNumber}`
                            : result.txStatus === "failed"
                              ? "Rejetee"
                              : "Introuvable"}
                        </span>
                      </div>
                    </li>
                  )}
                </ul>

                {result.isRegisteredCampaign && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-ink/10 pt-4">
                    <span className="tabular text-xs text-ink-muted">
                      Capital collecte : {formatEth(result.totalRaised, 4)} /{" "}
                      {formatEth(result.fundingGoal, 4)} ETH
                    </span>
                    <Link
                      to={`/campaigns/${result.campaignAddress}`}
                      className="btn-tactile inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] bg-slate-ink px-4 py-2 text-xs font-medium text-white hover:bg-ink"
                    >
                      <span>Ouvrir la fiche campagne</span>
                      <ArrowRight className="size-3.5" strokeWidth={1.75} />
                    </Link>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between rounded-[12px] bg-surface px-4 py-3 text-xs text-ink-muted shadow-deed">
                <span>
                  Verification executee en lecture seule sans signature ni
                  portefeuille.
                </span>
                <Link
                  to="/"
                  className="inline-flex items-center gap-1 font-medium text-slate-ink hover:text-sienna"
                >
                  <span>Catalogue</span>
                  <ExternalLink className="size-3" strokeWidth={1.75} />
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default PublicVerifyPage;

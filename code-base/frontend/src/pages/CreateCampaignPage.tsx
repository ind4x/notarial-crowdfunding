import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import Web3 from "web3";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  FileKey2,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { RoleGuard } from "../components/RoleGuard";
import {
  decodeContractError,
  formatEth,
  parseEthToWei,
  shortenAddress,
} from "../config/contracts";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { encryptLegalBundle } from "../services/cryptoEnvelope.service";
import { uploadJsonToIpfs } from "../services/ipfsKubo.service";
import { TransactionStepper } from "../components/TransactionStepper";
import type { PublicCampaignMetadata } from "../types/protocol";

const DEFAULT_LOCAL_NOTARY = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const BPS_TARGET = 10_000;
const MAX_MILESTONES = 10;

const PROJECT_CATEGORIES = [
  "Immobilier patrimonial",
  "Energie renouvelable",
  "Infrastructure locale",
  "Artisanat et industrie",
  "Agriculture durable",
] as const;

interface MilestoneDraft {
  id: string;
  title: string;
  percentageBps: string;
  deadlineDays: string;
}

interface RawIdentityQuery {
  encryptionPublicKey?: string;
  5?: string;
}

interface DeploymentResult {
  campaignAddress: string;
  txHash: string;
  publicMetadataCid: string;
  legalDocCid: string;
}

type WizardStep = 1 | 2 | 3;

function tryParseWei(ethStr: string): bigint | null {
  try {
    if (!ethStr.trim()) return null;
    return BigInt(parseEthToWei(ethStr));
  } catch {
    return null;
  }
}

function formatDateFromOffset(baseUnixSec: number, offsetDays: number): string {
  if (!Number.isFinite(offsetDays) || offsetDays <= 0) return "Non definie";
  const targetMs = (baseUnixSec + Math.round(offsetDays * 86_400)) * 1000;
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
  }).format(new Date(targetMs));
}

function buildRiadDemoFile(): File {
  const deedText = [
    "ACTE NOTARIE DE FINANCEMENT PARTICIPATIF — PROJET RIAD DAR AL-ANDALUS (FES)",
    "===========================================================================",
    "Objet : Acquisition, restauration architecturale traditionnelle et mise en",
    "exploitation hoteliere du Riad Dar Al-Andalus, Medina de Fes (Maroc).",
    "",
    "1. Parametres financiers ancres on-chain",
    "   - Objectif minimal de financement : 50 ETH (100 parts ERC-1155)",
    "   - Plafond maximal (Hard Cap)       : 75 ETH (150 parts ERC-1155)",
    "   - Prix unitaire d'une part         : 0.5 ETH",
    "   - Depot de garantie emetteur       : 2.5 ETH (5 % de l'objectif)",
    "",
    "2. Calendrier des tranches de decaissement soumises au vote des porteurs",
    "   - Jalon 1 (40 % / 4000 BPS) : Acquisition fonciere et acte notarie",
    "   - Jalon 2 (35 % / 3500 BPS) : Gros oeuvre, zellige et bois de cedre",
    "   - Jalon 3 (25 % / 2500 BPS) : Ameublement, classement et ouverture",
    "",
    "3. Confidentialite cryptographique",
    "   Ce dossier est chiffre cote client en AES-256-GCM. Sa cle symetrique (DEK)",
    "   est enveloppee en RSA-OAEP-2048-SHA256 pour le porteur, le notaire designe",
    "   et les investisseurs verifies autorises via grantDocumentAccess().",
  ].join("\n");

  return new File([deedText], "Acte_Notarie_Riad_Dar_Al_Andalus_Fes.txt", {
    type: "text/plain;charset=utf-8",
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function extractPublicKeyHex(raw: RawIdentityQuery): string {
  const value = String(raw.encryptionPublicKey ?? raw[5] ?? "0x").trim();
  return value.length > 2 ? value : "0x";
}

function CreateCampaignContent() {
  const {
    account,
    blockTimestamp,
    readWeb3,
    getIdentityRegistry,
    getCampaignFactory,
    refreshChainMeta,
  } = useWeb3Wallet();
  const { hasLocalPrivateKey } = useIdentityAndKeys();

  const [step, setStep] = useState<WizardStep>(1);

  // Step 1: Public metadata
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [category, setCategory] = useState<string>(PROJECT_CATEGORIES[0]);
  const [issuerName, setIssuerName] = useState("");
  const [summary, setSummary] = useState("");

  // Step 2: Financial grid & milestones
  const [fundingGoalEth, setFundingGoalEth] = useState("10");
  const [hardCapEth, setHardCapEth] = useState("15");
  const [sharePriceEth, setSharePriceEth] = useState("0.5");
  const [deadlineDays, setDeadlineDays] = useState("30");
  const [milestoneVotePeriodHours, setMilestoneVotePeriodHours] = useState("72");
  const [designatedNotary, setDesignatedNotary] = useState(DEFAULT_LOCAL_NOTARY);
  const [issuerDepositEth, setIssuerDepositEth] = useState("0.5");
  const [milestones, setMilestones] = useState<MilestoneDraft[]>([
    {
      id: "m-1",
      title: "Acquisition et autorisations preliminaires",
      percentageBps: "4000",
      deadlineDays: "60",
    },
    {
      id: "m-2",
      title: "Travaux structurels et conformite technique",
      percentageBps: "3500",
      deadlineDays: "120",
    },
    {
      id: "m-3",
      title: "Reception finale et mise en exploitation",
      percentageBps: "2500",
      deadlineDays: "180",
    },
  ]);

  // Notary on-chain check
  const [notaryCheck, setNotaryCheck] = useState<{
    checking: boolean;
    isValidNotary: boolean | null;
    hasPubKey: boolean;
  }>({ checking: false, isValidNotary: null, hasPubKey: false });

  // Step 3: Confidential legal bundle
  const [legalFiles, setLegalFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [progressStage, setProgressStage] = useState<string | null>(null);
  const [deployStep, setDeployStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [error, setError] = useState<string | null>(null);
  const [deployed, setDeployed] = useState<DeploymentResult | null>(null);

  const effectiveNow =
    blockTimestamp > 0 ? blockTimestamp : Math.floor(Date.now() / 1000);

  // Check designated notary on-chain whenever address changes
  useEffect(() => {
    const trimmed = designatedNotary.trim();
    if (!Web3.utils.isAddress(trimmed)) {
      setNotaryCheck({ checking: false, isValidNotary: null, hasPubKey: false });
      return;
    }

    let cancelled = false;
    setNotaryCheck((prev) => ({ ...prev, checking: true }));

    const verifyNotary = async () => {
      try {
        const registry = getIdentityRegistry(false);
        const [notaryFlag, rawIdentity] = await Promise.all([
          registry.methods.isNotary(trimmed).call() as Promise<boolean>,
          registry.methods.getIdentity(trimmed).call() as Promise<RawIdentityQuery>,
        ]);
        if (cancelled) return;
        const pubKeyHex = extractPublicKeyHex(rawIdentity);
        setNotaryCheck({
          checking: false,
          isValidNotary: Boolean(notaryFlag),
          hasPubKey: pubKeyHex.length > 2,
        });
      } catch {
        if (!cancelled) {
          setNotaryCheck({ checking: false, isValidNotary: null, hasPubKey: false });
        }
      }
    };

    void verifyNotary();
    return () => {
      cancelled = true;
    };
  }, [designatedNotary, getIdentityRegistry]);

  // Financial & milestone real-time validation
  const financialChecks = useMemo(() => {
    const goalWei = tryParseWei(fundingGoalEth);
    const hardCapWei = tryParseWei(hardCapEth);
    const sharePriceWei = tryParseWei(sharePriceEth);
    const depositWei = tryParseWei(issuerDepositEth);
    const campaignDaysNum = Number(deadlineDays);
    const voteHoursNum = Number(milestoneVotePeriodHours);

    const gridPositive =
      goalWei !== null &&
      goalWei > 0n &&
      hardCapWei !== null &&
      hardCapWei >= goalWei &&
      sharePriceWei !== null &&
      sharePriceWei > 0n;

    const exactMultiples =
      gridPositive &&
      goalWei % sharePriceWei === 0n &&
      hardCapWei % sharePriceWei === 0n;

    const minDepositWei =
      goalWei !== null && goalWei > 0n ? (goalWei * 500n) / 10_000n : 0n;

    const depositSufficient =
      depositWei !== null && goalWei !== null && goalWei > 0n && depositWei >= minDepositWei;

    const goalShares =
      exactMultiples && goalWei && sharePriceWei ? goalWei / sharePriceWei : null;
    const hardCapShares =
      exactMultiples && hardCapWei && sharePriceWei ? hardCapWei / sharePriceWei : null;

    const campaignDeadlineValid =
      Number.isFinite(campaignDaysNum) && campaignDaysNum > 0;
    const votePeriodValid = Number.isFinite(voteHoursNum) && voteHoursNum > 0;
    const notaryAddressValid = Web3.utils.isAddress(designatedNotary.trim());

    let bpsSum = 0;
    let allBpsPositive = true;
    let allTitlesValid = true;
    let monotonicDeadlines = true;
    let prevDays = campaignDeadlineValid ? campaignDaysNum : 0;

    for (const m of milestones) {
      const bps = Number(m.percentageBps);
      const mDays = Number(m.deadlineDays);
      if (!m.title.trim()) allTitlesValid = false;
      if (!Number.isInteger(bps) || bps <= 0) {
        allBpsPositive = false;
      } else {
        bpsSum += bps;
      }
      if (!Number.isFinite(mDays) || mDays <= prevDays) {
        monotonicDeadlines = false;
      } else {
        prevDays = mDays;
      }
    }

    const bpsValid =
      milestones.length >= 1 &&
      milestones.length <= MAX_MILESTONES &&
      allBpsPositive &&
      bpsSum === BPS_TARGET;

    const step2Valid =
      exactMultiples &&
      depositSufficient &&
      campaignDeadlineValid &&
      votePeriodValid &&
      notaryAddressValid &&
      notaryCheck.isValidNotary !== false &&
      bpsValid &&
      allTitlesValid &&
      monotonicDeadlines;

    return {
      goalWei,
      hardCapWei,
      sharePriceWei,
      depositWei,
      minDepositWei,
      gridPositive,
      exactMultiples,
      depositSufficient,
      goalShares,
      hardCapShares,
      campaignDeadlineValid,
      votePeriodValid,
      notaryAddressValid,
      bpsSum,
      bpsValid,
      allTitlesValid,
      monotonicDeadlines,
      step2Valid,
    };
  }, [
    fundingGoalEth,
    hardCapEth,
    sharePriceEth,
    issuerDepositEth,
    deadlineDays,
    milestoneVotePeriodHours,
    designatedNotary,
    notaryCheck.isValidNotary,
    milestones,
  ]);

  const step1Valid =
    title.trim().length >= 3 &&
    location.trim().length >= 2 &&
    category.trim().length >= 2 &&
    issuerName.trim().length >= 2 &&
    summary.trim().length >= 15;

  function applyRiadPreset() {
    setTitle("Riad Dar Al-Andalus — Restauration et Exploitation Hoteliere");
    setLocation("Medina de Fes, Maroc");
    setCategory("Immobilier patrimonial");
    setIssuerName("Fondation Patrimoine Fes SARL");
    setSummary(
      "Acquisition, restauration architecturale traditionnelle (zellige, bois de cedre, tadelakt) et mise en exploitation hoteliere d'un riad historique du XVIIIe siecle dans la medina de Fes, avec distribution periodique des revenus nets aux detenteurs de parts ERC-1155."
    );
    setFundingGoalEth("50");
    setHardCapEth("75");
    setSharePriceEth("0.5");
    setDeadlineDays("30");
    setMilestoneVotePeriodHours("72");
    setDesignatedNotary(DEFAULT_LOCAL_NOTARY);
    setIssuerDepositEth("2.5");
    setMilestones([
      {
        id: "riad-1",
        title: "Acquisition fonciere et acte notarie",
        percentageBps: "4000",
        deadlineDays: "45",
      },
      {
        id: "riad-2",
        title: "Gros oeuvre et restauration zellige & bois de cedre",
        percentageBps: "3500",
        deadlineDays: "90",
      },
      {
        id: "riad-3",
        title: "Ameublement, classement touristique et ouverture",
        percentageBps: "2500",
        deadlineDays: "135",
      },
    ]);
    setLegalFiles((current) => (current.length > 0 ? current : [buildRiadDemoFile()]));
    setError(null);
  }

  function handleAddMilestone() {
    if (milestones.length >= MAX_MILESTONES) return;
    const last = milestones[milestones.length - 1];
    const nextDays = Math.max(
      Number(deadlineDays) + 30,
      (Number(last?.deadlineDays) || Number(deadlineDays) || 30) + 30
    );
    const remainingBps = Math.max(0, BPS_TARGET - financialChecks.bpsSum);
    setMilestones((prev) => [
      ...prev,
      {
        id: `m-${Date.now()}-${prev.length + 1}`,
        title: "",
        percentageBps: remainingBps > 0 ? String(remainingBps) : "1000",
        deadlineDays: String(nextDays),
      },
    ]);
  }

  function handleUpdateMilestone(
    id: string,
    field: keyof Omit<MilestoneDraft, "id">,
    value: string
  ) {
    setMilestones((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
    );
  }

  function handleRemoveMilestone(id: string) {
    if (milestones.length <= 1) return;
    setMilestones((prev) => prev.filter((item) => item.id !== id));
  }

  function handleFileSelection(e: ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    if (selected.length === 0) return;
    setLegalFiles((prev) => {
      const existingNames = new Set(prev.map((f) => `${f.name}-${f.size}`));
      const unique = selected.filter((f) => !existingNames.has(`${f.name}-${f.size}`));
      return [...prev, ...unique];
    });
    e.target.value = "";
  }

  function handleRemoveFile(index: number) {
    setLegalFiles((prev) => prev.filter((_, i) => i !== index));
  }

  function handleAttachDemoFile() {
    const demoFile = buildRiadDemoFile();
    setLegalFiles((prev) => {
      if (prev.some((f) => f.name === demoFile.name)) return prev;
      return [...prev, demoFile];
    });
  }

  async function handleDeployCampaign(e: FormEvent) {
    e.preventDefault();
    if (!account) {
      setError("Connectez votre portefeuille MetaMask pour deployer la campagne.");
      return;
    }
    if (!step1Valid || !financialChecks.step2Valid) {
      setError("Veuillez corriger les champs invalides dans les etapes precedentes.");
      return;
    }
    if (legalFiles.length === 0) {
      setError("Ajoutez au moins un fichier au dossier juridique chiffre.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setDeployStep(1);
    setProgressStage("Lecture des cles publiques RSA-OAEP sur IdentityRegistry...");

    try {
      const registry = getIdentityRegistry(false);
      const notaryChecksum = Web3.utils.toChecksumAddress(designatedNotary.trim());

      const [issuerRaw, notaryRaw, notaryRoleOk, latestBlock] = await Promise.all([
        registry.methods.getIdentity(account).call() as Promise<RawIdentityQuery>,
        registry.methods.getIdentity(notaryChecksum).call() as Promise<RawIdentityQuery>,
        registry.methods.isNotary(notaryChecksum).call() as Promise<boolean>,
        readWeb3.eth.getBlock("latest"),
      ]);

      if (!notaryRoleOk) {
        throw new Error(
          "L'adresse de notaire designe ne detient pas NOTARY_ROLE sur IdentityRegistry."
        );
      }

      const issuerPubKeyHex = extractPublicKeyHex(issuerRaw);
      const notaryPubKeyHex = extractPublicKeyHex(notaryRaw);

      if (issuerPubKeyHex === "0x") {
        throw new Error(
          "Aucune cle publique RSA-OAEP enregistree pour votre compte porteur sur IdentityRegistry."
        );
      }

      if (notaryPubKeyHex === "0x") {
        throw new Error(
          "Le notaire designe n'a pas encore enregistre sa cle publique RSA-OAEP sur IdentityRegistry (page /onboarding). Demandez-lui de publier sa cle avant de creer la campagne."
        );
      }

      const recipients: Record<string, string> = {
        [account.toLowerCase()]: issuerPubKeyHex,
        [notaryChecksum.toLowerCase()]: notaryPubKeyHex,
      };

      setDeployStep(2);
      setProgressStage("Chiffrement AES-256-GCM et enveloppement RSA-OAEP cote client...");
      const { envelope } = await encryptLegalBundle(
        legalFiles,
        account,
        recipients
      );

      setDeployStep(3);
      setProgressStage("Publication des metadonnees publiques et du dossier chiffre sur IPFS...");
      const publicMetadata: PublicCampaignMetadata = {
        title: title.trim(),
        location: location.trim(),
        category: category.trim(),
        summary: summary.trim(),
        issuerName: issuerName.trim(),
        createdAt: new Date().toISOString(),
      };

      const [publicMetadataCid, legalDocCid] = await Promise.all([
        uploadJsonToIpfs(publicMetadata),
        uploadJsonToIpfs(envelope),
      ]);

      const issuerWrappedKey = envelope.wrappedKeys[account.toLowerCase()] ?? "0x";
      const notaryWrappedKey = envelope.wrappedKeys[notaryChecksum.toLowerCase()] ?? "0x";

      const chainNow = Number(latestBlock.timestamp);
      const campaignDeadlineSec =
        BigInt(chainNow) + BigInt(Math.round(Number(deadlineDays) * 86_400));
      const votePeriodSec = BigInt(
        Math.round(Number(milestoneVotePeriodHours) * 3600)
      );

      let prevSec = campaignDeadlineSec;
      const milestoneInputs = milestones.map((m) => {
        let mDeadlineSec =
          BigInt(chainNow) + BigInt(Math.round(Number(m.deadlineDays) * 86_400));
        if (mDeadlineSec <= prevSec) {
          mDeadlineSec = prevSec + 86_400n;
        }
        prevSec = mDeadlineSec;
        return {
          title: m.title.trim(),
          percentageBps: Number(m.percentageBps),
          deadline: mDeadlineSec.toString(),
        };
      });

      const params = {
        fundingGoal: financialChecks.goalWei!.toString(),
        hardCap: financialChecks.hardCapWei!.toString(),
        sharePrice: financialChecks.sharePriceWei!.toString(),
        deadline: campaignDeadlineSec.toString(),
        milestoneVotePeriod: votePeriodSec.toString(),
        legalDocCid,
        publicMetadataCid,
        issuerWrappedKey,
        notaryWrappedKey,
        designatedNotary: notaryChecksum,
      };

      setDeployStep(4);
      setProgressStage(
        "Signature et deploiement du contrat InvestmentCampaign via CampaignFactory..."
      );
      const factoryWrite = getCampaignFactory(true);
      const receipt = await factoryWrite.methods
        .createCampaign(params, milestoneInputs)
        .send({
          from: account,
          value: financialChecks.depositWei!.toString(),
        });

      let campaignAddress = "";
      const rawEvents = receipt.events as
        | Record<string, { returnValues?: Record<string, unknown> }>
        | undefined;
      if (rawEvents?.CampaignCreated?.returnValues?.campaignAddress) {
        campaignAddress = String(rawEvents.CampaignCreated.returnValues.campaignAddress);
      }

      if (!campaignAddress) {
        const factoryRead = getCampaignFactory(false);
        const issuerCampaigns = (await factoryRead.methods
          .getCampaignsByIssuer(account)
          .call()) as string[];
        if (issuerCampaigns.length > 0) {
          campaignAddress = issuerCampaigns[issuerCampaigns.length - 1];
        }
      }

      const txHash =
        typeof receipt.transactionHash === "string"
          ? receipt.transactionHash
          : String(receipt.transactionHash ?? "");

      setDeployed({
        campaignAddress,
        txHash,
        publicMetadataCid,
        legalDocCid,
      });
      await refreshChainMeta();
    } catch (err) {
      setError(decodeContractError(err));
    } finally {
      setSubmitting(false);
      setProgressStage(null);
      setDeployStep(0);
    }
  }

  if (deployed) {
    return (
      <section className="max-w-3xl rounded-[16px] bg-surface p-6 shadow-deed sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-olive/12 text-olive">
            <CheckCircle2 className="size-6" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl text-ink">
              Campagne deployee et enregistree
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Le contrat d&apos;entiercement isole est actif sur la blockchain, enregistre
              sur InvestmentShares et SecondaryMarket, et votre cle symetrique AES-256-GCM
              a ete sauvegardee localement pour accorder l&apos;acces aux investisseurs verifies.
            </p>
          </div>
        </div>

        <dl className="mt-6 space-y-3 rounded-[12px] bg-canvas p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="font-medium text-ink-muted">Contrat InvestmentCampaign</dt>
            <dd className="break-all font-mono text-ink">
              {deployed.campaignAddress || "Consulter le catalogue"}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-ink/8 pt-3">
            <dt className="font-medium text-ink-muted">Transaction de deploiement</dt>
            <dd className="break-all font-mono text-ink">{deployed.txHash}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-ink/8 pt-3">
            <dt className="font-medium text-ink-muted">CID Metadonnees publiques</dt>
            <dd className="break-all font-mono text-ink">{deployed.publicMetadataCid}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-ink/8 pt-3">
            <dt className="font-medium text-ink-muted">CID Dossier juridique chiffre</dt>
            <dd className="break-all font-mono text-ink">{deployed.legalDocCid}</dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {deployed.campaignAddress && (
            <>
              <Link
                to={`/issuer/campaigns/${deployed.campaignAddress}`}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink"
              >
                <span>Ouvrir le poste de gestion porteur</span>
                <ArrowRight className="size-4" strokeWidth={1.75} />
              </Link>
              <Link
                to={`/campaigns/${deployed.campaignAddress}`}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
              >
                <span>Voir la fiche publique</span>
              </Link>
            </>
          )}
          <Link
            to="/"
            className="btn-tactile inline-flex min-h-[42px] items-center rounded-[10px] px-3 py-2 text-sm font-medium text-ink-muted hover:text-ink"
          >
            Retour au catalogue
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl text-ink sm:text-4xl">
            Constituer une campagne notariale
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            Deploiement d&apos;un sequestre isole avec grille financiere immutable, jalons
            gouvernes par parts ERC-1155 et dossier juridique chiffre cote client.
          </p>
        </div>

        <button
          type="button"
          onClick={applyRiadPreset}
          className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-ivory/65 px-3.5 py-2 text-xs font-semibold text-ink shadow-deed hover:bg-ivory"
        >
          <Sparkles className="size-4 text-sienna" strokeWidth={1.75} />
          <span>Pre-remplir modele Riad de Fes (50 ETH)</span>
        </button>
      </div>

      {!hasLocalPrivateKey && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-ivory/45 p-4 shadow-deed">
          <div className="flex items-start gap-3 text-sm">
            <KeyRound
              className="mt-0.5 size-4 shrink-0 text-sienna"
              strokeWidth={1.75}
            />
            <div>
              <p className="font-medium text-ink">
                Cle privee RSA-OAEP absente de ce navigateur
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Vous pouvez deployer la campagne, mais importez votre sauvegarde sur Identite
                KYC pour pouvoir dechiffrer l&apos;enveloppe sur d&apos;autres postes.
              </p>
            </div>
          </div>
          <Link
            to="/onboarding"
            className="btn-tactile inline-flex min-h-[36px] items-center rounded-[8px] bg-slate-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink"
          >
            Gerer mes cles
          </Link>
        </div>
      )}

      {/* Stepper */}
      <nav aria-label="Etapes de creation" className="rounded-[16px] bg-surface p-4 shadow-deed">
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            { num: 1 as WizardStep, label: "Identite du projet", icon: Building2 },
            { num: 2 as WizardStep, label: "Grille financiere et jalons", icon: ShieldCheck },
            { num: 3 as WizardStep, label: "Dossier chiffre et acte", icon: FileKey2 },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = step === item.num;
            const isCompleted = step > item.num;
            return (
              <li key={item.num}>
                <button
                  type="button"
                  onClick={() => {
                    if (item.num === 1) setStep(1);
                    else if (item.num === 2 && step1Valid) setStep(2);
                    else if (item.num === 3 && step1Valid && financialChecks.step2Valid) {
                      setStep(3);
                    }
                  }}
                  className={`flex w-full items-center gap-3 rounded-[10px] px-3.5 py-2.5 text-left transition-colors ${
                    isActive
                      ? "bg-canvas ring-1 ring-sienna/40"
                      : isCompleted
                        ? "bg-canvas/60 hover:bg-surface-muted/70"
                        : "opacity-65"
                  }`}
                >
                  <span
                    className={`tabular flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      isCompleted
                        ? "bg-olive text-white"
                        : isActive
                          ? "bg-sienna text-white"
                          : "bg-surface-muted text-ink-muted"
                    }`}
                  >
                    {isCompleted ? <Check className="size-4" strokeWidth={2} /> : item.num}
                  </span>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <Icon className="size-3.5 text-ink-muted" strokeWidth={1.75} />
                      <span className="truncate">{item.label}</span>
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[16px] bg-carmine/10 p-4 text-sm text-carmine"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{error}</p>
        </div>
      )}

      <form onSubmit={(e) => void handleDeployCampaign(e)} className="space-y-6">
        {/* STEP 1 */}
        {step === 1 && (
          <section className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6">
            <h2 className="font-display text-2xl text-ink">
              1. Presentation publique du projet
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Ces informations seront publiees en clair sur IPFS afin de presenter le projet
              dans le catalogue public. Aucune piece confidentielle ne doit y figurer.
            </p>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="campaign-title"
                  className="block text-xs font-semibold text-ink"
                >
                  Intitule de la campagne
                </label>
                <input
                  id="campaign-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex. Riad Dar Al-Andalus — Restauration patrimoniale"
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60"
                />
              </div>

              <div>
                <label
                  htmlFor="campaign-location"
                  className="block text-xs font-semibold text-ink"
                >
                  Localisation
                </label>
                <input
                  id="campaign-location"
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Ex. Medina de Fes, Maroc"
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60"
                />
              </div>

              <div>
                <label
                  htmlFor="campaign-category"
                  className="block text-xs font-semibold text-ink"
                >
                  Secteur d&apos;activite
                </label>
                <select
                  id="campaign-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                >
                  {PROJECT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="campaign-issuer-name"
                  className="block text-xs font-semibold text-ink"
                >
                  Denomination sociale du porteur de projet
                </label>
                <input
                  id="campaign-issuer-name"
                  type="text"
                  required
                  value={issuerName}
                  onChange={(e) => setIssuerName(e.target.value)}
                  placeholder="Ex. Fondation Patrimoine Fes SARL"
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="campaign-summary"
                  className="block text-xs font-semibold text-ink"
                >
                  Note de synthese publique
                </label>
                <textarea
                  id="campaign-summary"
                  rows={4}
                  required
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Decrivez l'objet economique du projet, l'affectation des fonds et la politique de distribution de revenus (minimum 15 caracteres)."
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-muted/60"
                />
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end border-t border-slate-ink/10 pt-4">
              <button
                type="button"
                disabled={!step1Valid}
                onClick={() => {
                  setError(null);
                  setStep(2);
                }}
                className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-5 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>Continuer vers la grille financiere</span>
                <ArrowRight className="size-4" strokeWidth={1.75} />
              </button>
            </div>
          </section>
        )}

        {/* STEP 2 */}
        {step === 2 && (
          <section className="space-y-6">
            <div className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6">
              <h2 className="font-display text-2xl text-ink">
                2. Grille financiere et gouvernance
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                L&apos;objectif et le plafond doivent etre des multiples exacts du prix d&apos;une
                part. Un depot de garantie d&apos;au moins 5 % de l&apos;objectif est sequestre au
                deploiement.
              </p>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="funding-goal"
                    className="block text-xs font-semibold text-ink"
                  >
                    Objectif de collecte (ETH)
                  </label>
                  <input
                    id="funding-goal"
                    type="text"
                    inputMode="decimal"
                    value={fundingGoalEth}
                    onChange={(e) => setFundingGoalEth(e.target.value)}
                    className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                  {financialChecks.goalShares !== null && (
                    <p className="tabular mt-1 text-xs text-olive">
                      {financialChecks.goalShares.toString()} parts ERC-1155
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="hard-cap"
                    className="block text-xs font-semibold text-ink"
                  >
                    Plafond Hard Cap (ETH)
                  </label>
                  <input
                    id="hard-cap"
                    type="text"
                    inputMode="decimal"
                    value={hardCapEth}
                    onChange={(e) => setHardCapEth(e.target.value)}
                    className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                  {financialChecks.hardCapShares !== null && (
                    <p className="tabular mt-1 text-xs text-olive">
                      Maximum {financialChecks.hardCapShares.toString()} parts
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="share-price"
                    className="block text-xs font-semibold text-ink"
                  >
                    Prix d&apos;une part (ETH)
                  </label>
                  <input
                    id="share-price"
                    type="text"
                    inputMode="decimal"
                    value={sharePriceEth}
                    onChange={(e) => setSharePriceEth(e.target.value)}
                    className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                </div>
              </div>

              {!financialChecks.exactMultiples && (
                <p className="mt-3 rounded-[10px] bg-carmine/10 px-3.5 py-2.5 text-xs text-carmine">
                  Grille invalide : verifiez que Hard Cap &ge; Objectif &gt; 0 et que les deux
                  montants sont des multiples exacts du prix d&apos;une part.
                </p>
              )}

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="issuer-deposit"
                    className="block text-xs font-semibold text-ink"
                  >
                    Caution emetteur (ETH)
                  </label>
                  <input
                    id="issuer-deposit"
                    type="text"
                    inputMode="decimal"
                    value={issuerDepositEth}
                    onChange={(e) => setIssuerDepositEth(e.target.value)}
                    className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                  <p
                    className={`tabular mt-1 text-xs ${
                      financialChecks.depositSufficient ? "text-olive" : "text-carmine"
                    }`}
                  >
                    Minimum requis (5 %) : {formatEth(financialChecks.minDepositWei, 4)} ETH
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="deadline-days"
                    className="block text-xs font-semibold text-ink"
                  >
                    Duree de collecte (jours)
                  </label>
                  <input
                    id="deadline-days"
                    type="number"
                    min={1}
                    step={1}
                    value={deadlineDays}
                    onChange={(e) => setDeadlineDays(e.target.value)}
                    className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                  <p className="tabular mt-1 text-xs text-ink-muted">
                    Cloture : {formatDateFromOffset(effectiveNow, Number(deadlineDays))}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="vote-period"
                    className="block text-xs font-semibold text-ink"
                  >
                    Fenetre de vote jalon (heures)
                  </label>
                  <input
                    id="vote-period"
                    type="number"
                    min={1}
                    step={1}
                    value={milestoneVotePeriodHours}
                    onChange={(e) => setMilestoneVotePeriodHours(e.target.value)}
                    className="tabular mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                  <p className="tabular mt-1 text-xs text-ink-muted">
                    Quorum fixe : 50 % des parts
                  </p>
                </div>
              </div>

              <div className="mt-4">
                <label
                  htmlFor="designated-notary"
                  className="block text-xs font-semibold text-ink"
                >
                  Adresse du notaire designe (NOTARY_ROLE)
                </label>
                <input
                  id="designated-notary"
                  type="text"
                  value={designatedNotary}
                  onChange={(e) => setDesignatedNotary(e.target.value)}
                  placeholder="0x..."
                  className="mt-1.5 w-full rounded-[10px] border border-slate-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-sm text-ink"
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                  {notaryCheck.checking && (
                    <span className="inline-flex items-center gap-1.5 text-ink-muted">
                      <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                      <span>Verification sur IdentityRegistry...</span>
                    </span>
                  )}
                  {!notaryCheck.checking && notaryCheck.isValidNotary === true && (
                    <span className="inline-flex items-center gap-1 font-medium text-olive">
                      <CheckCircle2 className="size-3.5" strokeWidth={1.75} />
                      <span>Notaire accredite confirme</span>
                    </span>
                  )}
                  {!notaryCheck.checking && notaryCheck.isValidNotary === false && (
                    <span className="inline-flex items-center gap-1 font-medium text-carmine">
                      <AlertTriangle className="size-3.5" strokeWidth={1.75} />
                      <span>Cette adresse ne possede pas NOTARY_ROLE</span>
                    </span>
                  )}
                  {!notaryCheck.checking &&
                    notaryCheck.isValidNotary === true &&
                    !notaryCheck.hasPubKey && (
                      <span className="text-sienna">
                        Cle RSA notariale non encore publiee : le partage chiffre pourra etre
                        effectue apres enregistrement de sa cle.
                      </span>
                    )}
                </div>
              </div>
            </div>

            {/* Dynamic Milestones */}
            <div className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-ink">
                    Calendrier des jalons de decaissement
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    De 1 a 10 jalons. Somme exacte de 10 000 BPS (100 %) et echeances
                    strictement croissantes apres la fin de la collecte.
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={`tabular rounded-[8px] px-3 py-1.5 text-xs font-semibold ${
                      financialChecks.bpsValid
                        ? "bg-olive/12 text-olive"
                        : "bg-carmine/10 text-carmine"
                    }`}
                  >
                    Total : {financialChecks.bpsSum} / 10 000 BPS (
                    {(financialChecks.bpsSum / 100).toFixed(2)} %)
                  </span>

                  <button
                    type="button"
                    disabled={milestones.length >= MAX_MILESTONES}
                    onClick={handleAddMilestone}
                    className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/50 disabled:opacity-45"
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    <span>Ajouter un jalon</span>
                  </button>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                {milestones.map((m, idx) => {
                  const bpsNum = Number(m.percentageBps);
                  const daysNum = Number(m.deadlineDays);
                  const prevThreshold =
                    idx === 0
                      ? Number(deadlineDays)
                      : Number(milestones[idx - 1].deadlineDays);
                  const deadlineOk =
                    Number.isFinite(daysNum) && daysNum > prevThreshold;

                  return (
                    <div
                      key={m.id}
                      className="grid grid-cols-1 gap-3 rounded-[10px] bg-canvas p-3.5 sm:grid-cols-12 sm:items-end"
                    >
                      <div className="sm:col-span-6">
                        <label
                          htmlFor={`ms-title-${m.id}`}
                          className="block text-xs font-medium text-ink-muted"
                        >
                          Jalon #{idx + 1} — Intitule
                        </label>
                        <input
                          id={`ms-title-${m.id}`}
                          type="text"
                          value={m.title}
                          onChange={(e) =>
                            handleUpdateMilestone(m.id, "title", e.target.value)
                          }
                          placeholder="Intitule de la tranche de travaux"
                          className="mt-1 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-sm text-ink"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`ms-bps-${m.id}`}
                          className="block text-xs font-medium text-ink-muted"
                        >
                          Part (BPS)
                        </label>
                        <input
                          id={`ms-bps-${m.id}`}
                          type="number"
                          min={1}
                          max={10000}
                          step={1}
                          value={m.percentageBps}
                          onChange={(e) =>
                            handleUpdateMilestone(m.id, "percentageBps", e.target.value)
                          }
                          className="tabular mt-1 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-3 py-2 text-sm text-ink"
                        />
                        <p className="tabular mt-0.5 text-[11px] text-ink-muted">
                          {Number.isFinite(bpsNum) ? (bpsNum / 100).toFixed(2) : "0.00"} %
                        </p>
                      </div>

                      <div className="sm:col-span-3">
                        <label
                          htmlFor={`ms-days-${m.id}`}
                          className="block text-xs font-medium text-ink-muted"
                        >
                          Echeance (jours J+)
                        </label>
                        <input
                          id={`ms-days-${m.id}`}
                          type="number"
                          min={1}
                          step={1}
                          value={m.deadlineDays}
                          onChange={(e) =>
                            handleUpdateMilestone(m.id, "deadlineDays", e.target.value)
                          }
                          className={`tabular mt-1 w-full rounded-[8px] border bg-surface px-3 py-2 text-sm text-ink ${
                            deadlineOk ? "border-slate-ink/15" : "border-carmine"
                          }`}
                        />
                        <p
                          className={`tabular mt-0.5 text-[11px] ${
                            deadlineOk ? "text-ink-muted" : "text-carmine"
                          }`}
                        >
                          {deadlineOk
                            ? formatDateFromOffset(effectiveNow, daysNum)
                            : `Doit depasser J+${prevThreshold}`}
                        </p>
                      </div>

                      <div className="flex justify-end sm:col-span-1">
                        <button
                          type="button"
                          disabled={milestones.length <= 1}
                          onClick={() => handleRemoveMilestone(m.id)}
                          aria-label={`Supprimer le jalon ${idx + 1}`}
                          className="btn-tactile inline-flex size-9 items-center justify-center rounded-[8px] text-ink-muted hover:bg-carmine/10 hover:text-carmine disabled:opacity-35"
                        >
                          <Trash2 className="size-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {!financialChecks.monotonicDeadlines && (
                <p className="mt-3 rounded-[10px] bg-carmine/10 px-3.5 py-2.5 text-xs text-carmine">
                  Les echeances des jalons doivent etre strictement croissantes et posterieures a
                  la cloture de la collecte (J+{deadlineDays}).
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-ink/10 pt-4">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
                >
                  <ArrowLeft className="size-4" strokeWidth={1.75} />
                  <span>Retour</span>
                </button>
                <button
                  type="button"
                  disabled={!financialChecks.step2Valid}
                  onClick={() => {
                    setError(null);
                    setStep(3);
                  }}
                  className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-slate-ink px-5 py-2 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>Continuer vers le dossier chiffre</span>
                  <ArrowRight className="size-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* STEP 3 */}
        {step === 3 && (
          <section className="space-y-6">
            <div className="rounded-[16px] bg-surface p-5 shadow-deed sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl text-ink">
                    3. Dossier juridique chiffre (AES-256-GCM + RSA-OAEP)
                  </h2>
                  <p className="mt-1 text-sm text-ink-muted">
                    Les pieces contractuelles sont chiffrees localement dans votre navigateur
                    avant publication sur IPFS. Seul le CID de l&apos;enveloppe est ancre
                    on-chain.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleAttachDemoFile}
                  className="btn-tactile inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink hover:bg-ivory/50"
                >
                  <FileText className="size-3.5 text-sienna" strokeWidth={1.75} />
                  <span>Ajouter un acte type (.txt)</span>
                </button>
              </div>

              <label
                htmlFor="legal-files-input"
                className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-[12px] border border-dashed border-slate-ink/25 bg-canvas px-5 py-8 text-center transition-colors hover:border-sienna/60 hover:bg-ivory/20"
              >
                <Upload className="size-6 text-sienna" strokeWidth={1.75} />
                <span className="mt-2.5 text-sm font-medium text-ink">
                  Selectionner des pieces notariales (PDF, statuts, titres fonciers)
                </span>
                <span className="mt-1 text-xs text-ink-muted">
                  Chiffrement authentifie AES-256-GCM avec empreinte SHA-256 individuelle
                </span>
                <input
                  id="legal-files-input"
                  type="file"
                  multiple
                  onChange={handleFileSelection}
                  className="sr-only"
                />
              </label>

              {legalFiles.length > 0 && (
                <ul className="mt-4 space-y-2">
                  {legalFiles.map((file, idx) => (
                    <li
                      key={`${file.name}-${idx}`}
                      className="flex items-center justify-between gap-3 rounded-[10px] bg-canvas px-3.5 py-2.5 text-sm"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Lock
                          className="size-4 shrink-0 text-olive"
                          strokeWidth={1.75}
                        />
                        <span className="truncate font-medium text-ink">{file.name}</span>
                        <span className="tabular shrink-0 text-xs text-ink-muted">
                          {formatFileSize(file.size)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(idx)}
                        aria-label={`Retirer ${file.name}`}
                        className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-carmine/10 hover:text-carmine"
                      >
                        <Trash2 className="size-4" strokeWidth={1.75} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {/* Summary before signature */}
              <div className="mt-6 rounded-[12px] bg-canvas p-4">
                <h3 className="text-xs font-semibold text-ink">
                  Recapitulatif avant deploiement on-chain
                </h3>
                <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Projet</dt>
                    <dd className="truncate font-medium text-ink">{title}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Objectif / Plafond</dt>
                    <dd className="tabular font-medium text-ink">
                      {fundingGoalEth} ETH / {hardCapEth} ETH
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Prix de la part</dt>
                    <dd className="tabular font-medium text-ink">
                      {sharePriceEth} ETH ({financialChecks.goalShares?.toString() ?? "0"} a{" "}
                      {financialChecks.hardCapShares?.toString() ?? "0"} parts)
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Caution envoyee (msg.value)</dt>
                    <dd className="tabular font-semibold text-sienna">
                      {issuerDepositEth} ETH
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Notaire designe</dt>
                    <dd className="font-mono text-ink">
                      {shortenAddress(designatedNotary.trim())}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-ink-muted">Jalons configures</dt>
                    <dd className="tabular font-medium text-ink">
                      {milestones.length} jalons (10 000 BPS)
                    </dd>
                  </div>
                </dl>
              </div>

              {submitting && deployStep > 0 && (
                <div className="mt-4">
                  <TransactionStepper
                    title="Deploiement de l'acte notarie"
                    steps={[
                      {
                        label: "1. Verification cles RSA-OAEP",
                        detail: "Porteur & Notaire sur IdentityRegistry",
                        state: deployStep === 1 ? "active" : deployStep > 1 ? "done" : "pending",
                      },
                      {
                        label: "2. Chiffrement AES-256-GCM local",
                        detail: "Enveloppe juridique dans le navigateur",
                        state: deployStep === 2 ? "active" : deployStep > 2 ? "done" : "pending",
                      },
                      {
                        label: "3. Epinglage IPFS (Pinata / Kubo)",
                        detail: "Generation des CIDs immuables",
                        state: deployStep === 3 ? "active" : deployStep > 3 ? "done" : "pending",
                      },
                      {
                        label: "4. Deploiement InvestmentCampaign",
                        detail: progressStage || "Confirmation MetaMask + caution ETH",
                        state: deployStep === 4 ? "active" : "pending",
                      },
                    ]}
                  />
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-ink/10 pt-4">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep(2)}
                  className="btn-tactile inline-flex min-h-[42px] items-center gap-2 rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50 disabled:opacity-50"
                >
                  <ArrowLeft className="size-4" strokeWidth={1.75} />
                  <span>Retour</span>
                </button>

                <button
                  type="submit"
                  disabled={submitting || legalFiles.length === 0}
                  aria-busy={submitting}
                  className="btn-tactile inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-slate-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-ink disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                      <span>Deploiement en cours...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="size-4" strokeWidth={1.75} />
                      <span>
                        Chiffrer, publier et deployer ({issuerDepositEth} ETH)
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>
        )}
      </form>
    </div>
  );
}

export function CreateCampaignPage() {
  return (
    <RoleGuard required="issuer">
      <CreateCampaignContent />
    </RoleGuard>
  );
}

export default CreateCampaignPage;

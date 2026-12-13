import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  FileSearch,
  KeyRound,
  Network,
  Scale,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { shortenAddress } from "../config/contracts";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { KycStatusPill } from "../components/StatusPill";

type RoleTabId = "investor" | "issuer" | "notary" | "verify";

interface GuideStep {
  number: string;
  title: string;
  description: string;
  actionLabel: string;
  actionTo: string;
}

interface RoleGuideConfig {
  id: RoleTabId;
  label: string;
  subtitle: string;
  callout?: {
    title: string;
    body: string;
    actionLabel: string;
    actionTo: string;
  };
  steps: GuideStep[];
}

interface AccordionItem {
  id: string;
  title: string;
  tag: string;
  content: string[];
  actionLabel?: string;
  actionTo?: string;
}

const ROLE_GUIDES: RoleGuideConfig[] = [
  {
    id: "investor",
    label: "Investisseur",
    subtitle:
      "Souscrivez aux campagnes notariees, votez sur les jalons d'execution et gerez vos parts ERC-1155.",
    steps: [
      {
        number: "01",
        title: "Preparer votre identite et votre cle RSA-OAEP",
        description:
          "Connectez MetaMask, generez votre paire de cles RSA-OAEP dans le navigateur et soumettez votre dossier KYC. Le notaire valide ensuite votre accreditation on-chain.",
        actionLabel: "Configurer mon KYC",
        actionTo: "/onboarding",
      },
      {
        number: "02",
        title: "Explorer le catalogue et analyser une campagne",
        description:
          "Parcourez les operations ouvertes, consultez les objectifs de collecte, le calendrier des jalons et l'empreinte IPFS des actes juridiques associes.",
        actionLabel: "Ouvrir le catalogue",
        actionTo: "/",
      },
      {
        number: "03",
        title: "Signer l'acte EIP-712 et souscrire des parts",
        description:
          "Depuis la fiche d'une campagne active, signez gratuitement votre consentement EIP-712 puis envoyez la transaction de souscription en ETH pour recevoir vos parts ERC-1155.",
        actionLabel: "Voir les campagnes",
        actionTo: "/",
      },
      {
        number: "04",
        title: "Suivre vos positions, votes et remboursements",
        description:
          "Accedez a votre portefeuille pour dechiffrer vos documents prives, voter sur la validation des jalons, reclamer vos dividendes ou un remboursement en cas d'echec.",
        actionLabel: "Acceder au portefeuille",
        actionTo: "/portfolio",
      },
      {
        number: "05",
        title: "Echanger des parts sur le marche secondaire",
        description:
          "Proposez vos parts ERC-1155 a la vente ou achetez des positions existantes entre investisseurs accredites KYC, avec reglement atomique on-chain.",
        actionLabel: "Consulter le marche",
        actionTo: "/market",
      },
    ],
  },
  {
    id: "issuer",
    label: "Porteur de projet",
    subtitle:
      "Structurez une levee de fonds jalonnee, chiffrez votre dossier juridique et pilotez les decaissements.",
    steps: [
      {
        number: "01",
        title: "Obtenir le role Porteur et publier votre cle publique",
        description:
          "Generez votre cle RSA-OAEP locale et soumettez votre accreditation sur la page KYC. Votre adresse doit disposer du role Porteur attribue par le notaire.",
        actionLabel: "Verifier mon statut KYC",
        actionTo: "/onboarding",
      },
      {
        number: "02",
        title: "Creer et deployer une campagne chiffree",
        description:
          "Definissez l'objectif, le prix unitaire des parts, la date limite et les jalons de decaissement. Le dossier confidentiel est chiffre en AES-256-GCM puis depose sur IPFS.",
        actionLabel: "Creer une campagne",
        actionTo: "/issuer/new",
      },
      {
        number: "03",
        title: "Suivre la collecte et soumettre les preuves de jalons",
        description:
          "Une fois l'objectif atteint, la campagne passe en execution. Depuis votre tableau de bord de campagne, deposez les justificatifs de chaque jalon pour ouvrir le vote des investisseurs.",
        actionLabel: "Voir mes campagnes",
        actionTo: "/",
      },
      {
        number: "04",
        title: "Declencher le decaissement et distribuer les revenus",
        description:
          "Apres approbation d'un jalon, debloquez la tranche correspondante vers votre tresorerie. En fin d'operation, deposez les produits de cession ou dividendes pour les porteurs.",
        actionLabel: "Ouvrir le catalogue",
        actionTo: "/",
      },
    ],
  },
  {
    id: "notary",
    label: "Notaire",
    subtitle:
      "Gouvernez le registre d'identites KYC, supervisez les actes chiffres et arbitrez les litiges.",
    callout: {
      title: "Prerequis imperatif avant toute creation de campagne",
      body: "Le notaire doit generer sa paire de cles RSA-OAEP et publier sa cle publique on-chain depuis la page KYC avant que les porteurs de projet puissent creer des campagnes chiffrees. Sans cle publique notariale enregistree dans IdentityRegistry, l'enveloppe hybride AES-256-GCM/RSA-OAEP ne peut pas inclure le notaire comme destinataire.",
      actionLabel: "Publier la cle notariale",
      actionTo: "/onboarding",
    },
    steps: [
      {
        number: "01",
        title: "Generer et publier la cle publique RSA-OAEP du notaire",
        description:
          "Connectez le compte notaire, generez votre cle RSA-OAEP locale sur la page KYC et enregistrez-la on-chain. Sauvegardez immediatement votre fichier chiffre PBKDF2.",
        actionLabel: "Aller sur KYC & Cles",
        actionTo: "/onboarding",
      },
      {
        number: "02",
        title: "Accrediter les comptes Investisseur et Porteur",
        description:
          "Dans la console notariale, examinez les demandes KYC en attente, attribuez les roles autorises ou suspendez/revoquez une identite en cas de non-conformite.",
        actionLabel: "Ouvrir la console notaire",
        actionTo: "/notary",
      },
      {
        number: "03",
        title: "Dechiffrer les dossiers juridiques et controler les actes",
        description:
          "Grace a votre cle privee locale, ouvrez les enveloppes chiffrees associees aux campagnes afin de verifier la coherence des pieces justificatives et des jalons.",
        actionLabel: "Consulter les campagnes",
        actionTo: "/",
      },
      {
        number: "04",
        title: "Arbitrer les litiges et constater les defauts",
        description:
          "En cas de contestation d'un jalon ou de manquement contractuel, tranchez le litige depuis la console notariale pour autoriser un deblocage, un rejet ou un passage en defaut.",
        actionLabel: "Gerer les arbitrages",
        actionTo: "/notary",
      },
    ],
  },
  {
    id: "verify",
    label: "Verification publique",
    subtitle:
      "Auditez librement l'authenticite d'une campagne, d'un certificat de parts ou d'une empreinte IPFS sans portefeuille.",
    steps: [
      {
        number: "01",
        title: "Rassembler les references du certificat",
        description:
          "Munissez-vous de l'adresse du contrat de campagne et de l'adresse Ethereum du titulaire. Le CID IPFS juridique et le hash de transaction sont optionnels mais renforcent le controle.",
        actionLabel: "Ouvrir la verification",
        actionTo: "/verify",
      },
      {
        number: "02",
        title: "Executer le controle cryptographique on-chain",
        description:
          "L'outil interroge directement le noeud RPC en lecture seule sans MetaMask : enregistrement dans CampaignFactory, solde ERC-1155 reel et statut KYC du titulaire.",
        actionLabel: "Lancer une verification",
        actionTo: "/verify",
      },
      {
        number: "03",
        title: "Comparer l'empreinte juridique IPFS",
        description:
          "Si vous fournissez le CID d'un acte, le verificateur confirme sa correspondance exacte avec l'empreinte immuable ancree dans le smart contract de la campagne.",
        actionLabel: "Verifier un CID",
        actionTo: "/verify",
      },
      {
        number: "04",
        title: "Consulter le registre public des operations",
        description:
          "Revenez au catalogue pour inspecter l'etat d'avancement des campagnes, les montants leves et l'historique public des jalons sans aucune connexion requise.",
        actionLabel: "Parcourir le catalogue",
        actionTo: "/",
      },
    ],
  },
];

const TROUBLESHOOTING_ITEMS: AccordionItem[] = [
  {
    id: "eip712-vs-tx",
    title: "Difference entre signature EIP-712 (0 gaz) et transaction blockchain",
    tag: "Protocole",
    content: [
      "Une signature EIP-712 est une preuve cryptographique hors chaine qui atteste votre accord sur un message structure (par exemple l'acceptation des conditions d'une souscription). Elle ne modifie pas l'etat de la blockchain et coute 0 ETH de frais de gaz.",
      "Une transaction blockchain (souscription, depot d'un jalon, publication de cle publique, achat sur le marche secondaire) ecrit dans les smart contracts. Elle consomme du gaz en ETH et peut transferer de la valeur vers le contrat de campagne.",
    ],
  },
  {
    id: "rsa-backup",
    title: "Sauvegarde et transfert de votre cle privee RSA-OAEP",
    tag: "Cryptographie",
    content: [
      "Votre cle privee RSA-OAEP est generee localement et stockee dans la base IndexedDB de votre navigateur. Elle n'est jamais transmise au serveur ni inscrite sur la blockchain : seule la cle publique est ancree dans IdentityRegistry.",
      "Si vous changez d'appareil, de navigateur ou videz vos donnees locales, vous perdrez l'acces aux enveloppes chiffrees. Utilisez la section Sauvegarde sur la page KYC pour exporter un fichier JSON chiffre par mot de passe (PBKDF2 + AES-GCM) et le reimporter sur un autre poste.",
    ],
    actionLabel: "Gerer mes sauvegardes sur /onboarding",
    actionTo: "/onboarding",
  },
  {
    id: "test-eth",
    title: "Obtenir de l'ETH de test (Hardhat local vs Testnet Sepolia)",
    tag: "Reseau",
    content: [
      "En environnement local (Hardhat 31337), le noeud pre-approvisionne automatiquement 20 comptes de test dotes chacun de 10 000 ETH fictifs. Importez simplement la cle privee d'un compte Hardhat dans MetaMask pour tester sans delai.",
      "Sur le reseau de test Ethereum Sepolia (11155111), recuperez des ETH de test gratuits via un faucet public Sepolia (Google Cloud Web3 Faucet, Alchemy ou PoW Faucet) en indiquant votre adresse MetaMask.",
    ],
  },
  {
    id: "nonce-too-low",
    title: "Erreur « Nonce too low » ou transaction bloquee apres redemarrage local",
    tag: "Depannage",
    content: [
      "Lorsque le noeud Hardhat local est redemarre, sa blockchain repart du bloc 0 alors que MetaMask conserve en cache l'historique des anciens nonces. Toute nouvelle transaction echoue alors avec l'erreur « Nonce too low » ou reste bloquee en attente.",
      "Pour corriger immediatement le probleme dans MetaMask : ouvrez Parametres > Avance > Effacer les donnees d'onglet d'activite (Clear activity tab data). Cette action reinitialise uniquement le cache local des nonces sans jamais affecter vos comptes ni vos cles privees.",
    ],
  },
];

function getHexByteLength(hex: string | undefined): number {
  if (!hex || hex === "0x") return 0;
  const clean = hex.trim().replace(/^0x/i, "");
  return Math.floor(clean.length / 2);
}

function getTargetNetworkLabel(chainId: number): string {
  if (chainId === 11155111) return "Sepolia (11155111)";
  if (chainId === 31337) return "Hardhat Local (31337)";
  return `Reseau (${chainId})`;
}

export function HelpGuidePage() {
  const {
    account,
    chainId,
    config,
    isConnected,
    isWrongNetwork,
    isConnecting,
    connectWallet,
    switchToLocalNetwork,
  } = useWeb3Wallet();

  const {
    identity,
    kycStatus,
    isVerified,
    isIssuer,
    isInvestor,
    isNotary,
    hasLocalPrivateKey,
    loadingIdentity,
  } = useIdentityAndKeys();

  const [activeTab, setActiveTab] = useState<RoleTabId>("investor");
  const [openAccordionId, setOpenAccordionId] = useState<string | null>("eip712-vs-tx");
  const [actionError, setActionError] = useState<string | null>(null);
  const [switchingNetwork, setSwitchingNetwork] = useState(false);

  const targetNetworkLabel = getTargetNetworkLabel(config.chainId);
  const networkReady = isConnected && !isWrongNetwork;
  const onChainPubKeyPublished = getHexByteLength(identity?.encryptionPublicKey) > 0;

  const activeRoles: string[] = [];
  if (isNotary) activeRoles.push("Notaire");
  if (isIssuer) activeRoles.push("Porteur");
  if (isInvestor) activeRoles.push("Investisseur");

  const readinessCount = [
    isConnected,
    networkReady,
    isConnected && hasLocalPrivateKey,
    isConnected && isVerified,
  ].filter(Boolean).length;

  const currentGuide =
    ROLE_GUIDES.find((guide) => guide.id === activeTab) ?? ROLE_GUIDES[0];

  async function handleConnect() {
    setActionError(null);
    try {
      await connectWallet();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Impossible de connecter MetaMask."
      );
    }
  }

  async function handleSwitchNetwork() {
    setActionError(null);
    setSwitchingNetwork(true);
    try {
      await switchToLocalNetwork();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Impossible de basculer vers le reseau cible."
      );
    } finally {
      setSwitchingNetwork(false);
    }
  }

  function renderTabIcon(id: RoleTabId) {
    switch (id) {
      case "investor":
        return <TrendingUp className="size-4 shrink-0" strokeWidth={1.75} />;
      case "issuer":
        return <Building2 className="size-4 shrink-0" strokeWidth={1.75} />;
      case "notary":
        return <Scale className="size-4 shrink-0" strokeWidth={1.75} />;
      case "verify":
        return <FileSearch className="size-4 shrink-0" strokeWidth={1.75} />;
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-10">
      {/* Page header */}
      <header className="flex flex-col gap-4 border-b border-slate-ink/10 pb-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-slate-ink/8 px-3 py-1 text-xs font-semibold text-slate-ink">
            <BookOpen className="size-3.5" strokeWidth={1.75} />
            <span>Guide interactif et prise en main</span>
          </div>
          <h1 className="font-display text-3xl text-ink sm:text-4xl">
            Aide et parcours utilisateur ActeChain
          </h1>
          <p className="text-sm leading-relaxed text-ink-muted sm:text-base">
            Verifiez l&apos;etat de votre poste en temps reel, suivez le parcours
            adapte a votre role et consultez les reperes essentiels pour operer sur
            le registre notarial.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-3 rounded-[14px] bg-surface px-4 py-3 shadow-deed">
          <div>
            <p className="text-xs font-medium text-ink-muted">
              Preparation du compte
            </p>
            <p className="tabular mt-0.5 text-lg font-bold text-ink">
              {readinessCount} / 4{" "}
              <span className="text-xs font-medium text-ink-muted">
                prerequis actifs
              </span>
            </p>
          </div>
          <div
            className={`flex size-10 items-center justify-center rounded-[10px] ${
              readinessCount === 4
                ? "bg-olive/12 text-olive"
                : "bg-ivory/25 text-sienna"
            }`}
            aria-hidden="true"
          >
            {readinessCount === 4 ? (
              <CheckCircle2 className="size-5" strokeWidth={1.75} />
            ) : (
              <ShieldCheck className="size-5" strokeWidth={1.75} />
            )}
          </div>
        </div>
      </header>

      {/* Section 1: Dynamic Account Readiness Checklist */}
      <section aria-labelledby="readiness-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id="readiness-heading"
              className="font-display text-xl text-ink sm:text-2xl"
            >
              1. Diagnostic de votre compte
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Lecture en direct de votre session MetaMask, du reseau actif et de
              votre accreditation IdentityRegistry.
            </p>
          </div>
          <span className="rounded-[8px] bg-surface-muted px-3 py-1.5 font-mono text-xs text-ink-muted">
            Cible : {targetNetworkLabel}
          </span>
        </div>

        {actionError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-[12px] bg-carmine/10 px-4 py-3 text-sm text-carmine"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <span>{actionError}</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {/* Card A: MetaMask Wallet */}
          <article className="flex flex-col justify-between rounded-[16px] bg-surface p-5 shadow-deed">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-10 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
                  <Wallet className="size-5" strokeWidth={1.75} />
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    isConnected
                      ? "bg-olive/12 text-olive"
                      : "bg-ivory/25 text-sienna"
                  }`}
                >
                  {isConnected ? (
                    <CheckCircle2 className="size-3.5" strokeWidth={2} />
                  ) : (
                    <CircleDashed className="size-3.5" strokeWidth={2} />
                  )}
                  <span>{isConnected ? "Connecte" : "Non connecte"}</span>
                </span>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Portefeuille MetaMask
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  {isConnected && account ? (
                    <>
                      Adresse active :{" "}
                      <span className="font-mono font-medium text-ink">
                        {shortenAddress(account)}
                      </span>
                    </>
                  ) : (
                    "Requis pour signer les actes EIP-712 et envoyer des transactions."
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-ink/8">
              {isConnected ? (
                <p className="text-xs font-medium text-olive">
                  Session portefeuille operationnelle
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnect()}
                  disabled={isConnecting}
                  className="btn-tactile inline-flex h-9 w-full items-center justify-center gap-2 rounded-[10px] bg-slate-ink px-3.5 text-xs font-medium text-canvas hover:bg-ink disabled:opacity-60"
                >
                  <Wallet className="size-3.5" strokeWidth={1.75} />
                  <span>
                    {isConnecting ? "Connexion en cours..." : "Connecter MetaMask"}
                  </span>
                </button>
              )}
            </div>
          </article>

          {/* Card B: Ethereum Network */}
          <article className="flex flex-col justify-between rounded-[16px] bg-surface p-5 shadow-deed">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-10 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
                  <Network className="size-5" strokeWidth={1.75} />
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    isWrongNetwork
                      ? "bg-carmine/10 text-carmine"
                      : isConnected
                        ? "bg-olive/12 text-olive"
                        : "bg-surface-muted text-ink-muted"
                  }`}
                >
                  {isWrongNetwork ? (
                    <AlertTriangle className="size-3.5" strokeWidth={2} />
                  ) : isConnected ? (
                    <CheckCircle2 className="size-3.5" strokeWidth={2} />
                  ) : (
                    <CircleDashed className="size-3.5" strokeWidth={2} />
                  )}
                  <span>
                    {isWrongNetwork
                      ? "Reseau incorrect"
                      : isConnected
                        ? "Aligne"
                        : "En attente"}
                  </span>
                </span>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Reseau Ethereum
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  Attendu :{" "}
                  <span className="tabular font-mono font-medium text-ink">
                    {targetNetworkLabel}
                  </span>
                  {isWrongNetwork && chainId !== null && (
                    <>
                      {" "}
                      (actuel :{" "}
                      <span className="tabular font-mono text-carmine">
                        {chainId}
                      </span>
                      )
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-ink/8">
              {isWrongNetwork ? (
                <button
                  type="button"
                  onClick={() => void handleSwitchNetwork()}
                  disabled={switchingNetwork}
                  className="btn-tactile inline-flex h-9 w-full items-center justify-center gap-2 rounded-[10px] bg-carmine px-3.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                >
                  <Network className="size-3.5" strokeWidth={1.75} />
                  <span>
                    {switchingNetwork
                      ? "Basculement..."
                      : `Basculer sur ${targetNetworkLabel}`}
                  </span>
                </button>
              ) : isConnected ? (
                <p className="text-xs font-medium text-olive">
                  Connecte au reseau attendu
                </p>
              ) : (
                <p className="text-xs text-ink-muted">
                  Connectez MetaMask pour verifier le Chain ID.
                </p>
              )}
            </div>
          </article>

          {/* Card C: Local RSA-OAEP Private Key */}
          <article className="flex flex-col justify-between rounded-[16px] bg-surface p-5 shadow-deed">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-10 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
                  <KeyRound className="size-5" strokeWidth={1.75} />
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                    isConnected && hasLocalPrivateKey
                      ? "bg-olive/12 text-olive"
                      : "bg-ivory/25 text-sienna"
                  }`}
                >
                  {isConnected && hasLocalPrivateKey ? (
                    <CheckCircle2 className="size-3.5" strokeWidth={2} />
                  ) : (
                    <CircleDashed className="size-3.5" strokeWidth={2} />
                  )}
                  <span>
                    {isConnected && hasLocalPrivateKey
                      ? "Presente"
                      : "Absente"}
                  </span>
                </span>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Cle privee RSA-OAEP locale
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  {!isConnected
                    ? "Stockee dans IndexedDB pour dechiffrer les enveloppes juridiques."
                    : hasLocalPrivateKey
                      ? onChainPubKeyPublished
                        ? "Cle locale detectee et cle publique ancree on-chain."
                        : "Cle locale detectee. Pensez a publier la cle publique on-chain."
                      : "Aucune cle privee trouvee dans ce navigateur pour ce compte."}
                </p>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-ink/8">
              <Link
                to="/onboarding"
                className="btn-tactile inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[10px] bg-surface-muted px-3.5 text-xs font-medium text-slate-ink hover:bg-slate-ink/12"
              >
                <span>
                  {hasLocalPrivateKey
                    ? "Sauvegarder / gerer ma cle"
                    : "Configurer sur KYC & Cles"}
                </span>
                <ArrowRight className="size-3.5" strokeWidth={1.75} />
              </Link>
            </div>
          </article>

          {/* Card D: KYC Accreditation */}
          <article className="flex flex-col justify-between rounded-[16px] bg-surface p-5 shadow-deed">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-10 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
                  <ShieldCheck className="size-5" strokeWidth={1.75} />
                </div>
                {isConnected && !loadingIdentity ? (
                  <KycStatusPill status={kycStatus} />
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-ink-muted">
                    <CircleDashed className="size-3.5" strokeWidth={2} />
                    <span>{loadingIdentity ? "Chargement..." : "Non connecte"}</span>
                  </span>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Accreditation KYC
                </h3>
                {isConnected ? (
                  activeRoles.length > 0 ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {activeRoles.map((role) => (
                        <span
                          key={role}
                          className="rounded-[6px] bg-slate-ink/10 px-2 py-0.5 text-[11px] font-semibold text-slate-ink"
                        >
                          {role}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {isVerified
                        ? "Identite verifiee sans role specifique attribue."
                        : "Soumettez votre dossier pour investir ou creer des campagnes."}
                    </p>
                  )
                ) : (
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    Indispensable pour souscrire, creer une campagne ou operer sur le
                    marche secondaire.
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-ink/8">
              <Link
                to="/onboarding"
                className="btn-tactile inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[10px] bg-surface-muted px-3.5 text-xs font-medium text-slate-ink hover:bg-slate-ink/12"
              >
                <span>
                  {isVerified ? "Voir mon dossier KYC" : "Completer l'accreditation"}
                </span>
                <ArrowRight className="size-3.5" strokeWidth={1.75} />
              </Link>
            </div>
          </article>
        </div>
      </section>

      {/* Section 2: Role-based Step-by-Step Guide */}
      <section aria-labelledby="role-guide-heading" className="space-y-5">
        <div>
          <h2
            id="role-guide-heading"
            className="font-display text-xl text-ink sm:text-2xl"
          >
            2. Parcours pas a pas selon votre role
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Selectionnez votre profil pour afficher la sequence recommandee et les
            acces directs aux ecrans correspondants.
          </p>
        </div>

        {/* Role Tabs */}
        <div
          role="tablist"
          aria-label="Parcours par role"
          className="flex flex-wrap gap-2 rounded-[14px] bg-surface p-1.5 shadow-deed"
        >
          {ROLE_GUIDES.map((guide) => {
            const selected = guide.id === activeTab;
            return (
              <button
                key={guide.id}
                type="button"
                role="tab"
                id={`tab-${guide.id}`}
                aria-selected={selected}
                aria-controls={`panel-${guide.id}`}
                onClick={() => setActiveTab(guide.id)}
                className={`btn-tactile inline-flex flex-1 items-center justify-center gap-2 rounded-[10px] px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  selected
                    ? "bg-slate-ink text-canvas shadow-sm"
                    : "text-ink-muted hover:bg-surface-muted hover:text-ink"
                }`}
              >
                {renderTabIcon(guide.id)}
                <span>{guide.label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`panel-${currentGuide.id}`}
          aria-labelledby={`tab-${currentGuide.id}`}
          className="rounded-[16px] bg-surface p-6 shadow-deed sm:p-7"
        >
          <div className="border-b border-slate-ink/10 pb-4">
            <h3 className="font-display text-lg text-ink">
              Parcours {currentGuide.label}
            </h3>
            <p className="mt-1 text-sm text-ink-muted">{currentGuide.subtitle}</p>
          </div>

          {currentGuide.callout && (
            <div className="mt-5 flex flex-col gap-3 rounded-[12px] border border-sienna/25 bg-ivory/25 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 size-5 shrink-0 text-sienna"
                  strokeWidth={1.75}
                />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-ink">
                    {currentGuide.callout.title}
                  </p>
                  <p className="text-xs leading-relaxed text-ink-muted">
                    {currentGuide.callout.body}
                  </p>
                </div>
              </div>
              <Link
                to={currentGuide.callout.actionTo}
                className="btn-tactile inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-slate-ink px-3.5 text-xs font-medium text-canvas hover:bg-ink"
              >
                <span>{currentGuide.callout.actionLabel}</span>
                <ArrowRight className="size-3.5" strokeWidth={1.75} />
              </Link>
            </div>
          )}

          <ol className="mt-6 space-y-3">
            {currentGuide.steps.map((step) => (
              <li
                key={step.number}
                className="flex flex-col gap-4 rounded-[12px] border border-slate-ink/10 bg-canvas p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3.5">
                  <span className="tabular flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-slate-ink/10 font-mono text-xs font-semibold text-slate-ink">
                    {step.number}
                  </span>
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold text-ink">
                      {step.title}
                    </h4>
                    <p className="text-xs leading-relaxed text-ink-muted sm:text-sm">
                      {step.description}
                    </p>
                  </div>
                </div>

                <Link
                  to={step.actionTo}
                  className="btn-tactile inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-surface px-3.5 text-xs font-semibold text-slate-ink ring-1 ring-slate-ink/15 hover:bg-surface-muted"
                >
                  <span>{step.actionLabel}</span>
                  <ArrowRight className="size-3.5" strokeWidth={1.75} />
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Section 3: Compact Accordion — Reperes Web3 & Depannage rapide */}
      <section aria-labelledby="troubleshooting-heading" className="space-y-4">
        <div>
          <h2
            id="troubleshooting-heading"
            className="font-display text-xl text-ink sm:text-2xl"
          >
            3. Reperes Web3 et depannage rapide
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Reponses concises aux questions frequentes sur les signatures, les cles
            chiffrees et le fonctionnement de MetaMask.
          </p>
        </div>

        <div className="divide-y divide-slate-ink/10 overflow-hidden rounded-[16px] bg-surface shadow-deed">
          {TROUBLESHOOTING_ITEMS.map((item) => {
            const isOpen = openAccordionId === item.id;
            return (
              <div key={item.id}>
                <button
                  type="button"
                  onClick={() =>
                    setOpenAccordionId((prev) => (prev === item.id ? null : item.id))
                  }
                  aria-expanded={isOpen}
                  aria-controls={`accordion-panel-${item.id}`}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-surface-muted/60 sm:px-6"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-[6px] bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-slate-ink">
                      {item.tag}
                    </span>
                    <span className="text-sm font-semibold text-ink">
                      {item.title}
                    </span>
                  </div>
                  <ChevronDown
                    className={`size-4 shrink-0 text-ink-muted transition-transform duration-150 ${
                      isOpen ? "rotate-180 text-slate-ink" : ""
                    }`}
                    strokeWidth={1.75}
                  />
                </button>

                {isOpen && (
                  <div
                    id={`accordion-panel-${item.id}`}
                    className="space-y-2.5 bg-canvas/60 px-5 py-4 text-sm leading-relaxed text-ink-muted sm:px-6"
                  >
                    {item.content.map((paragraph, index) => (
                      <p key={index}>{paragraph}</p>
                    ))}
                    {item.actionLabel && item.actionTo && (
                      <div className="pt-1">
                        <Link
                          to={item.actionTo}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-ink hover:underline"
                        >
                          <span>{item.actionLabel}</span>
                          <ArrowRight className="size-3.5" strokeWidth={1.75} />
                        </Link>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

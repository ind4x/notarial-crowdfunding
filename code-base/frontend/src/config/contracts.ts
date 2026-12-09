import Web3, { type ContractAbi } from "web3";
import campaignFactoryAbiJson from "../abi/CampaignFactory.json";
import identityRegistryAbiJson from "../abi/IdentityRegistry.json";
import investmentCampaignAbiJson from "../abi/InvestmentCampaign.json";
import investmentSharesAbiJson from "../abi/InvestmentShares.json";
import secondaryMarketAbiJson from "../abi/SecondaryMarket.json";
import localDeploymentsJson from "./deployments.local.json";
import sepoliaDeploymentsJson from "./deployments.sepolia.json";
import type { DeploymentConfig } from "../types/protocol";

const ACTIVE_NETWORK = String(import.meta.env.VITE_NETWORK ?? "local").trim().toLowerCase();
const defaultDeploymentsJson =
  ACTIVE_NETWORK === "sepolia" ? sepoliaDeploymentsJson : localDeploymentsJson;

const DEPLOYMENT_OVERRIDE_STORAGE_KEY = "actechain_deployment_override_v1";

export const IDENTITY_REGISTRY_ABI = identityRegistryAbiJson as unknown as ContractAbi;
export const CAMPAIGN_FACTORY_ABI = campaignFactoryAbiJson as unknown as ContractAbi;
export const INVESTMENT_CAMPAIGN_ABI = investmentCampaignAbiJson as unknown as ContractAbi;
export const INVESTMENT_SHARES_ABI = investmentSharesAbiJson as unknown as ContractAbi;
export const SECONDARY_MARKET_ABI = secondaryMarketAbiJson as unknown as ContractAbi;

export const DEFAULT_DEPLOYMENT_CONFIG: DeploymentConfig = {
  chainId: Number(defaultDeploymentsJson.chainId),
  rpcUrl: String(defaultDeploymentsJson.rpcUrl),
  deployBlock: Number(defaultDeploymentsJson.deployBlock ?? 0),
  identityRegistry: String(defaultDeploymentsJson.identityRegistry),
  investmentShares: String(defaultDeploymentsJson.investmentShares),
  secondaryMarket: String(defaultDeploymentsJson.secondaryMarket),
  campaignFactory: String(defaultDeploymentsJson.campaignFactory),
};

function isValidNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function getDeploymentConfig(): DeploymentConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_DEPLOYMENT_CONFIG };
  }

  try {
    const raw = window.localStorage.getItem(DEPLOYMENT_OVERRIDE_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_DEPLOYMENT_CONFIG };
    }

    const parsed = JSON.parse(raw) as Partial<DeploymentConfig>;
    return {
      chainId:
        typeof parsed.chainId === "number" && Number.isFinite(parsed.chainId) && parsed.chainId > 0
          ? parsed.chainId
          : DEFAULT_DEPLOYMENT_CONFIG.chainId,
      rpcUrl: isValidNonEmptyString(parsed.rpcUrl)
        ? parsed.rpcUrl.trim()
        : DEFAULT_DEPLOYMENT_CONFIG.rpcUrl,
      deployBlock:
        typeof parsed.deployBlock === "number" && Number.isFinite(parsed.deployBlock) && parsed.deployBlock >= 0
          ? parsed.deployBlock
          : DEFAULT_DEPLOYMENT_CONFIG.deployBlock,
      identityRegistry: isValidNonEmptyString(parsed.identityRegistry)
        ? parsed.identityRegistry.trim()
        : DEFAULT_DEPLOYMENT_CONFIG.identityRegistry,
      investmentShares: isValidNonEmptyString(parsed.investmentShares)
        ? parsed.investmentShares.trim()
        : DEFAULT_DEPLOYMENT_CONFIG.investmentShares,
      secondaryMarket: isValidNonEmptyString(parsed.secondaryMarket)
        ? parsed.secondaryMarket.trim()
        : DEFAULT_DEPLOYMENT_CONFIG.secondaryMarket,
      campaignFactory: isValidNonEmptyString(parsed.campaignFactory)
        ? parsed.campaignFactory.trim()
        : DEFAULT_DEPLOYMENT_CONFIG.campaignFactory,
    };
  } catch {
    return { ...DEFAULT_DEPLOYMENT_CONFIG };
  }
}

export function saveDeploymentOverride(partial: Partial<DeploymentConfig>): DeploymentConfig {
  const current = getDeploymentConfig();
  const merged: DeploymentConfig = {
    chainId:
      typeof partial.chainId === "number" && Number.isFinite(partial.chainId) && partial.chainId > 0
        ? partial.chainId
        : current.chainId,
    rpcUrl: isValidNonEmptyString(partial.rpcUrl) ? partial.rpcUrl.trim() : current.rpcUrl,
    deployBlock:
      typeof partial.deployBlock === "number" && Number.isFinite(partial.deployBlock) && partial.deployBlock >= 0
        ? partial.deployBlock
        : current.deployBlock,
    identityRegistry: isValidNonEmptyString(partial.identityRegistry)
      ? partial.identityRegistry.trim()
      : current.identityRegistry,
    investmentShares: isValidNonEmptyString(partial.investmentShares)
      ? partial.investmentShares.trim()
      : current.investmentShares,
    secondaryMarket: isValidNonEmptyString(partial.secondaryMarket)
      ? partial.secondaryMarket.trim()
      : current.secondaryMarket,
    campaignFactory: isValidNonEmptyString(partial.campaignFactory)
      ? partial.campaignFactory.trim()
      : current.campaignFactory,
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DEPLOYMENT_OVERRIDE_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors in restricted browser contexts.
    }
  }

  return merged;
}

export function resetDeploymentOverride(): DeploymentConfig {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(DEPLOYMENT_OVERRIDE_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
  }
  return { ...DEFAULT_DEPLOYMENT_CONFIG };
}

export function formatEth(wei: bigint | string | number, decimals = 4): string {
  let value: bigint;
  try {
    value = typeof wei === "bigint" ? wei : BigInt(wei);
  } catch {
    return "0";
  }

  const isNegative = value < 0n;
  const absValue = isNegative ? -value : value;
  const etherStr = Web3.utils.fromWei(absValue, "ether");
  const [integerPart = "0", rawFraction = ""] = etherStr.split(".");

  if (decimals <= 0 || rawFraction.length === 0) {
    return `${isNegative ? "-" : ""}${integerPart}`;
  }

  const clampedDecimals = Math.min(decimals, 18);
  const padded = rawFraction.padEnd(clampedDecimals + 1, "0");
  const head = padded.slice(0, clampedDecimals);
  const nextDigit = Number(padded[clampedDecimals] ?? "0");

  let roundedInt = BigInt(integerPart);
  let roundedFrac = BigInt(head);
  const scale = 10n ** BigInt(clampedDecimals);

  if (nextDigit >= 5) {
    roundedFrac += 1n;
    if (roundedFrac >= scale) {
      roundedFrac = 0n;
      roundedInt += 1n;
    }
  }

  const fracStr = roundedFrac.toString().padStart(clampedDecimals, "0").replace(/0+$/, "");
  const sign = isNegative && (roundedInt > 0n || fracStr.length > 0) ? "-" : "";

  return fracStr.length > 0 ? `${sign}${roundedInt.toString()}.${fracStr}` : `${sign}${roundedInt.toString()}`;
}

export function parseEthToWei(eth: string): string {
  const normalized = eth.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,18})?$/.test(normalized)) {
    throw new Error("Montant ETH invalide. Utilisez un nombre positif (maximum 18 decimales).");
  }
  return Web3.utils.toWei(normalized, "ether");
}

export function shortenAddress(addr: string, prefixLen = 6, suffixLen = 4): string {
  if (!addr) return "";
  if (addr.length <= prefixLen + suffixLen + 3) return addr;
  return `${addr.slice(0, prefixLen)}...${addr.slice(-suffixLen)}`;
}

export function getExplorerTxUrl(chainId: number, txHash: string): string | null {
  const clean = txHash.trim();
  if (!clean) return null;
  if (chainId === 11155111) {
    return `https://sepolia.etherscan.io/tx/${clean}`;
  }
  return null;
}

const CUSTOM_ERROR_MESSAGES: Record<string, string> = {
  // IdentityRegistry
  ZeroAddress: "Adresse Ethereum invalide (adresse nulle).",
  InvalidPublicKeyLength: "La cle publique RSA-OAEP fournie est trop courte (minimum 160 octets DER).",
  IdentityLocked: "Votre dossier d'identite est verrouille dans son statut KYC actuel.",
  EmptyIdentityHash: "L'empreinte salee d'identite ne peut pas etre vide.",
  InvalidRoleMask: "Masque de roles invalide (selectionnez Investisseur, Emetteur ou les deux).",
  DuplicateIdentityHash: "Cette identite civile (CIN + pays + sel) est deja associee a un autre portefeuille.",
  MissingEncryptionKey: "Aucune cle publique de chiffrement n'est enregistree pour ce compte.",
  InvalidKycTransition: "Transition de statut KYC interdite depuis l'etat actuel du dossier.",

  // CampaignFactory
  UnauthorizedIssuer: "Seul un emetteur verifie KYC (ISSUER_ROLE) peut creer une campagne.",
  InvalidDesignatedNotary: "Le notaire designe ne dispose pas du role NOTARY_ROLE actif.",
  InvalidFinancialGrid: "Grille financiere invalide : le plafond et l'objectif doivent etre des multiples exacts du prix d'une part.",
  InsufficientIssuerDeposit: "Depot de garantie insuffisant (minimum 5 % de l'objectif de financement requis).",
  InvalidCampaignMetadata: "Metadonnees de campagne invalides (date limite depassee, periode de vote nulle ou CID legal manquant).",
  InvalidMilestoneCount: "La campagne doit comporter entre 1 et 10 jalons.",
  InvalidMilestoneBpsSum: "La somme des pourcentages des jalons doit etre exactement egale a 100 % (10 000 BPS).",
  NonMonotonicMilestoneDeadlines: "Les echeances des jalons doivent etre strictement croissantes apres la date limite de collecte.",

  // InvestmentCampaign
  OnlyIssuer: "Action reservee exclusivement a l'emetteur de cette campagne.",
  OnlyInvestmentShares: "Appel interne reserve au contrat InvestmentShares.",
  UnauthorizedCaller: "Votre compte n'est pas autorise a executer cette action notariale ou de gestion.",
  UnauthorizedInvestor: "Votre compte doit etre verifie KYC avec le role Investisseur pour participer.",
  NotVerifiedAccount: "Le compte cible ou emetteur n'est pas verifie KYC (statut VERIFIED requis).",
  EmptyWrappedKey: "La cle symetrique chiffree (wrappedKey) ne peut pas etre vide.",
  InvalidCampaignState: "Cette operation est incompatible avec l'etat actuel de la campagne.",
  CampaignExpired: "La periode de souscription de cette campagne est expiree.",
  SignatureExpired: "La signature EIP-712 a expire. Veuillez signer a nouveau avant de soumettre.",
  InvalidShareMultiple: "Le montant investi doit etre un multiple exact du prix unitaire d'une part.",
  HardCapExceeded: "Cet investissement depasse le plafond maximum (hard cap) de la campagne.",
  CidMismatch: "Le CID du dossier juridique signe ne correspond pas a celui ancre dans la campagne.",
  InvalidEip712Signature: "Signature EIP-712 invalide ou ne correspondant pas au compte signataire.",
  CampaignStillOpen: "La campagne ne peut pas encore etre finalisee (date limite non atteinte et plafond non complet).",
  NoInitialSharesToClaim: "Aucune part initiale a reclamer pour ce compte.",
  NothingToRefund: "Aucun montant remboursable disponible pour ce compte.",
  EthTransferFailed: "Le transfert d'ETH vers le destinataire a echoue.",
  InvalidMilestoneIndex: "Indice de jalon invalide ou jalon non actif dans la sequence d'execution.",
  InvalidMilestoneState: "L'etat actuel du jalon ne permet pas cette action.",
  MaxRejectionsReached: "Ce jalon a atteint le nombre maximal de rejets (2). Un arbitrage notarial est requis.",
  MilestoneDeadlinePassed: "L'echeance contractuelle de soumission de ce jalon est depassee.",
  EmptyProofCid: "Le CID IPFS de la preuve du jalon est obligatoire.",
  VotingClosed: "La fenetre de vote pour ce jalon est cloturee.",
  AlreadyVoted: "Ce portefeuille a deja vote pour ce tour de scrutin.",
  ZeroVotingPower: "Vous ne detenez aucune part ERC-1155 donnant droit de vote sur cette campagne.",
  VotingStillActive: "Le scrutin est toujours en cours et la majorite irreversible n'est pas encore atteinte.",
  MilestoneNotApproved: "Le jalon doit etre approuve par les investisseurs avant le deblocage des fonds.",
  DepositUnavailable: "Le depot de garantie emetteur n'est pas restituable dans l'etat actuel.",
  DisputeConditionsNotMet: "Les conditions d'ouverture d'un litige ne sont pas reunies (2 rejets ou echeance depassee).",
  InvalidExtension: "La duree de prolongation accordee par le notaire doit etre strictement positive.",
  GracePeriodNotElapsed: "La periode de grace arbitrale de 3 jours n'est pas encore ecoulee.",
  NoSharesForDefaultRefund: "Vous ne detenez aucune part eligible au remboursement de defaut.",
  InvalidStateForRevenue: "La distribution ou la reclamation de revenus est impossible dans cet etat de campagne.",
  ZeroRevenueAmount: "Le montant de revenus a distribuer doit etre superieur a zero.",
  ZeroTotalShares: "Aucune part n'est en circulation sur cette campagne.",
  NoDividendAvailable: "Aucun dividende cumulatif disponible au retrait pour ce compte.",

  // InvestmentShares & SecondaryMarket
  OnlyFactory: "Action reservee au contrat CampaignFactory.",
  OnlyCampaignContract: "Action reservee au contrat de campagne proprietaire de cet identifiant de part.",
  CampaignAlreadyRegistered: "Cette campagne est deja enregistree.",
  UnknownCampaignToken: "Identifiant de part ERC-1155 inconnu.",
  UnknownCampaign: "Campagne introuvable sur le marche secondaire.",
  RecipientNotKycVerified: "Le destinataire des parts n'est pas verifie KYC.",
  SenderNotKycVerified: "L'expediteur des parts n'est pas verifie KYC.",
  SharesLockedDuringActiveVote: "Vos parts sont temporairement verrouillees pendant un vote actif (protection anti-double vote).",
  TransfersDisabledInDefault: "Les transferts de parts sont geles car la campagne est en etat de defaut.",
  SellerNotVerified: "Le vendeur n'est plus verifie KYC.",
  BuyerNotAuthorized: "L'acheteur doit etre un investisseur verifie KYC (INVESTOR_ROLE).",
  InvalidListingParams: "Parametres d'offre invalides (quantite de parts et prix total doivent etre positifs).",
  CampaignNotTradable: "Les parts de cette campagne ne sont negociables qu'en etat EnExecution ou Cloturee.",
  InsufficientShares: "Solde de parts ERC-1155 insuffisant pour cette offre.",
  MarketNotApproved: "Vous devez d'abord approuver le contrat SecondaryMarket sur InvestmentShares (setApprovalForAll).",
  ListingNotActive: "Cette offre du marche secondaire n'est plus active.",
  OnlySeller: "Seul le vendeur createur de l'offre peut l'annuler.",
  CannotBuyOwnListing: "Impossible d'acheter votre propre offre sur le marche secondaire.",
  IncorrectPaymentAmount: "Le montant ETH envoye ne correspond pas exactement au prix total de l'offre.",
  NothingToWithdraw: "Aucun produit de vente en attente de retrait.",

  // OpenZeppelin standard errors
  AccessControlUnauthorizedAccount: "Autorisation insuffisante : votre compte ne possede pas le role requis.",
  ReentrancyGuardReentrantCall: "Appel reentrant bloque par la securite du contrat.",
  ERC1155InsufficientBalance: "Solde de parts ERC-1155 insuffisant.",
  ERC1155MissingApprovalForAll: "Approbation ERC-1155 manquante pour l'operateur.",
};

interface AbiErrorInput {
  type: string;
  components?: AbiErrorInput[];
}

interface AbiErrorItem {
  type?: string;
  name?: string;
  inputs?: AbiErrorInput[];
}

function formatAbiInputType(input: AbiErrorInput): string {
  if (input.type.startsWith("tuple") && input.components) {
    const suffix = input.type.slice("tuple".length);
    return `(${input.components.map(formatAbiInputType).join(",")})${suffix}`;
  }
  return input.type;
}

function buildSelectorToErrorNameMap(): Map<string, string> {
  const map = new Map<string, string>();
  const allAbis: ContractAbi[] = [
    IDENTITY_REGISTRY_ABI,
    CAMPAIGN_FACTORY_ABI,
    INVESTMENT_CAMPAIGN_ABI,
    INVESTMENT_SHARES_ABI,
    SECONDARY_MARKET_ABI,
  ];

  for (const abi of allAbis) {
    for (const rawItem of abi) {
      const item = rawItem as AbiErrorItem;
      if (item.type !== "error" || !item.name) continue;
      const sig = `${item.name}(${(item.inputs ?? []).map(formatAbiInputType).join(",")})`;
      const selector = Web3.utils.keccak256(sig).slice(0, 10).toLowerCase();
      map.set(selector, item.name);
    }
  }
  return map;
}

const ERROR_SELECTOR_MAP = buildSelectorToErrorNameMap();

function collectErrorStringsAndHex(err: unknown): { messages: string[]; hexPayloads: string[]; codes: number[] } {
  const messages: string[] = [];
  const hexPayloads: string[] = [];
  const codes: number[] = [];
  const visited = new Set<unknown>();

  const inspect = (node: unknown, depth: number): void => {
    if (node == null || depth > 6 || visited.has(node)) return;
    if (typeof node === "string") {
      messages.push(node);
      const hexMatches = node.match(/0x[0-9a-fA-F]{8,}/g);
      if (hexMatches) {
        hexPayloads.push(...hexMatches);
      }
      return;
    }
    if (typeof node !== "object") return;

    visited.add(node);
    const rec = node as Record<string, unknown>;

    if (typeof rec.code === "number") {
      codes.push(rec.code);
    }
    if (typeof rec.errorName === "string") {
      messages.push(rec.errorName);
    }
    if (typeof rec.reason === "string") {
      messages.push(rec.reason);
    }
    if (typeof rec.shortMessage === "string") {
      messages.push(rec.shortMessage);
    }
    if (typeof rec.message === "string") {
      messages.push(rec.message);
    }
    if (typeof rec.data === "string" && rec.data.startsWith("0x")) {
      hexPayloads.push(rec.data);
    } else if (rec.data && typeof rec.data === "object") {
      inspect(rec.data, depth + 1);
    }
    if (rec.innerError) inspect(rec.innerError, depth + 1);
    if (rec.cause) inspect(rec.cause, depth + 1);
    if (rec.error) inspect(rec.error, depth + 1);
  };

  inspect(err, 0);
  return { messages, hexPayloads, codes };
}

export function decodeContractError(err: unknown): string {
  const { messages, hexPayloads, codes } = collectErrorStringsAndHex(err);
  const combined = messages.join(" | ");
  const lower = combined.toLowerCase();

  if (
    codes.includes(4001) ||
    lower.includes("user denied") ||
    lower.includes("user rejected") ||
    lower.includes("action_rejected")
  ) {
    return "Transaction annulee par l'utilisateur dans le portefeuille.";
  }

  for (const hex of hexPayloads) {
    if (hex.length >= 10) {
      const selector = hex.slice(0, 10).toLowerCase();
      const matchedName = ERROR_SELECTOR_MAP.get(selector);
      if (matchedName && CUSTOM_ERROR_MESSAGES[matchedName]) {
        return CUSTOM_ERROR_MESSAGES[matchedName];
      }
    }
  }

  for (const [errorName, frenchMessage] of Object.entries(CUSTOM_ERROR_MESSAGES)) {
    if (combined.includes(errorName)) {
      return frenchMessage;
    }
  }

  if (lower.includes("insufficient funds")) {
    return "Solde ETH insuffisant pour couvrir le montant et les frais de gaz.";
  }

  if (lower.includes("nonce too low") || lower.includes("nonce has already been used")) {
    return "Nonce de transaction invalide. Reinitialisez l'historique du compte dans MetaMask si le noeud local a redemarre.";
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("econnrefused") ||
    lower.includes("network error") ||
    lower.includes("connection not open")
  ) {
    return "Impossible de joindre le noeud RPC Ethereum. Verifiez que le noeud local est demarre.";
  }

  const cleanMessage = messages.find((m) => m.trim().length > 0 && !m.startsWith("0x"));
  if (cleanMessage) {
    return cleanMessage.length > 220 ? `${cleanMessage.slice(0, 217)}...` : cleanMessage;
  }

  return "Erreur inattendue lors de l'execution de la transaction.";
}

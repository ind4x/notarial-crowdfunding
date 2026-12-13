export const KycStatus = {
  NONE: 0,
  PENDING: 1,
  VERIFIED: 2,
  SUSPENDED: 3,
  REVOKED: 4,
} as const;

export type KycStatusValue = (typeof KycStatus)[keyof typeof KycStatus];

export const CampaignState = {
  Active: 0,
  Echouee: 1,
  EnExecution: 2,
  EnLitige: 3,
  EnDefaut: 4,
  Cloturee: 5,
} as const;

export type CampaignStateValue = (typeof CampaignState)[keyof typeof CampaignState];

export const MilestoneStatus = {
  Pending: 0,
  Submitted: 1,
  Approved: 2,
  Rejected: 3,
  Paid: 4,
  Disputed: 5,
} as const;

export type MilestoneStatusValue = (typeof MilestoneStatus)[keyof typeof MilestoneStatus];

export interface DeploymentConfig {
  chainId: number;
  rpcUrl: string;
  deployBlock?: number;
  identityRegistry: string;
  investmentShares: string;
  secondaryMarket: string;
  campaignFactory: string;
}

export interface IdentityRecord {
  status: KycStatusValue;
  identityHash: string;
  encryptionPublicKey: string;
  updatedAt: bigint;
  verifiedBy: string;
}

export interface MilestoneRecord {
  index: number;
  title: string;
  percentageBps: number;
  deadline: bigint;
  status: MilestoneStatusValue;
  proofCid: string;
  submissionRound: number;
  rejectionCount: number;
  votesFor: bigint;
  votesAgainst: bigint;
  votingDeadline: bigint;
}

export interface PublicCampaignMetadata {
  title: string;
  location: string;
  category: string;
  summary: string;
  issuerName: string;
  createdAt?: string;
}

export interface CampaignSummary {
  campaignId: bigint;
  address: string;
  issuer: string;
  designatedNotary: string;
  fundingGoal: bigint;
  hardCap: bigint;
  sharePrice: bigint;
  deadline: bigint;
  milestoneVotePeriod: bigint;
  totalRaised: bigint;
  principalEscrow: bigint;
  issuerDepositBalance: bigint;
  revenueEscrow: bigint;
  initialTotalShares: bigint;
  state: CampaignStateValue;
  publicMetadataCid: string;
  legalDocCid: string;
  milestoneCount: number;
  currentMilestoneIndex: number;
  metadata?: PublicCampaignMetadata | null;
}

export interface MarketListing {
  listingId: bigint;
  campaignId: bigint;
  campaignAddress: string;
  seller: string;
  shareAmount: bigint;
  totalPriceWei: bigint;
  active: boolean;
  legalDocCid?: string;
  campaignTitle?: string;
}

export interface EncryptedLegalFile {
  name: string;
  mimeType: string;
  ivBase64: string;
  ciphertextBase64: string;
  sha256Hex: string;
}

export interface EncryptedLegalEnvelope {
  version: "1.0";
  algorithm: "AES-256-GCM";
  keyWrapAlgorithm: "RSA-OAEP-2048-SHA256";
  issuerAddress: string;
  documentId: string;
  createdAt: string;
  wrappedKeys: Record<string, string>;
  files: EncryptedLegalFile[];
}

export interface CertificatePayload {
  campaignAddress: string;
  campaignId: string;
  campaignTitle: string;
  holderAddress: string;
  shares: string;
  legalDocCid: string;
  txHash: string;
  issuedAt: string;
}

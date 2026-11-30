import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  CampaignFactory,
  IdentityRegistry,
  InvestmentCampaign,
  InvestmentShares,
  SecondaryMarket,
} from "../../typechain-types";
import type { IInvestmentCampaign } from "../../typechain-types/contracts/core/InvestmentCampaign";

export const ROLE_MASK_INVESTOR = 1;
export const ROLE_MASK_ISSUER = 2;
export const ROLE_MASK_BOTH = 3;

export const DEFAULT_PUBLIC_KEY = ethers.hexlify(ethers.toUtf8Bytes("RSA-OAEP-2048-SPKI-DER-MOCK-KEY-".repeat(6)));
export const DEFAULT_WRAPPED_KEY = ethers.hexlify(ethers.toUtf8Bytes("WRAPPED_AES_256_KEY_PAYLOAD"));
export const DEFAULT_LEGAL_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
export const DEFAULT_METADATA_CID = "bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m";

export interface ProtocolFixture {
  notary: HardhatEthersSigner;
  issuer: HardhatEthersSigner;
  secondIssuer: HardhatEthersSigner;
  investor1: HardhatEthersSigner;
  investor2: HardhatEthersSigner;
  investor3: HardhatEthersSigner;
  buyer: HardhatEthersSigner;
  stranger: HardhatEthersSigner;
  identityRegistry: IdentityRegistry;
  investmentShares: InvestmentShares;
  secondaryMarket: SecondaryMarket;
  campaignFactory: CampaignFactory;
}

export async function deployProtocolFixture(): Promise<ProtocolFixture> {
  const [
    notary,
    issuer,
    secondIssuer,
    investor1,
    investor2,
    investor3,
    buyer,
    stranger,
  ] = await ethers.getSigners();

  const adminAddress = await notary.getAddress();

  const IdentityRegistryFactory = await ethers.getContractFactory("IdentityRegistry");
  const identityRegistry = await IdentityRegistryFactory.deploy(adminAddress);
  await identityRegistry.waitForDeployment();

  const InvestmentSharesFactory = await ethers.getContractFactory("InvestmentShares");
  const investmentShares = await InvestmentSharesFactory.deploy(
    "ipfs://{id}.json",
    await identityRegistry.getAddress(),
    adminAddress
  );
  await investmentShares.waitForDeployment();

  const SecondaryMarketFactory = await ethers.getContractFactory("SecondaryMarket");
  const secondaryMarket = await SecondaryMarketFactory.deploy(
    await identityRegistry.getAddress(),
    await investmentShares.getAddress(),
    adminAddress
  );
  await secondaryMarket.waitForDeployment();

  const CampaignFactoryFactory = await ethers.getContractFactory("CampaignFactory");
  const campaignFactory = await CampaignFactoryFactory.deploy(
    await identityRegistry.getAddress(),
    await investmentShares.getAddress(),
    await secondaryMarket.getAddress()
  );
  await campaignFactory.waitForDeployment();

  const factoryAddress = await campaignFactory.getAddress();
  await (await investmentShares.setFactory(factoryAddress)).wait();
  await (await secondaryMarket.setFactory(factoryAddress)).wait();

  return {
    notary,
    issuer,
    secondIssuer,
    investor1,
    investor2,
    investor3,
    buyer,
    stranger,
    identityRegistry,
    investmentShares,
    secondaryMarket,
    campaignFactory,
  };
}

export async function onboardUser(
  identityRegistry: IdentityRegistry,
  notary: HardhatEthersSigner,
  account: HardhatEthersSigner,
  roleMask: number,
  saltLabel?: string,
  pubKey: string = DEFAULT_PUBLIC_KEY
): Promise<string> {
  const accountAddress = await account.getAddress();
  const saltedHash = ethers.keccak256(
    ethers.toUtf8Bytes(saltLabel ?? `KYC_SALT_${accountAddress}`)
  );

  await (await identityRegistry.connect(account).submitIdentityRequest(pubKey)).wait();
  await (
    await identityRegistry
      .connect(notary)
      .verifyIdentity(accountAddress, saltedHash, roleMask, "0x")
  ).wait();

  return saltedHash;
}

export async function signInvestmentConsent(
  campaign: InvestmentCampaign,
  signer: HardhatEthersSigner,
  investorAddress: string,
  legalDocCid: string,
  amountWei: bigint,
  sigDeadline: bigint | number,
  nonceOverride?: bigint
): Promise<string> {
  const network = await ethers.provider.getNetwork();
  const campaignId = await campaign.campaignId();
  const nonce = nonceOverride ?? (await campaign.nonces(investorAddress));
  const verifyingContract = await campaign.getAddress();

  const domain = {
    name: "NotarizedCrowdfundingCampaign",
    version: "1",
    chainId: network.chainId,
    verifyingContract,
  };

  const types = {
    InvestmentConsent: [
      { name: "campaignId", type: "uint256" },
      { name: "investor", type: "address" },
      { name: "legalDocCid", type: "string" },
      { name: "amountWei", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };

  const value = {
    campaignId,
    investor: investorAddress,
    legalDocCid,
    amountWei,
    nonce,
    deadline: BigInt(sigDeadline),
  };

  return signer.signTypedData(domain, types, value);
}

export async function signShareTransferAgreement(
  market: SecondaryMarket,
  signer: HardhatEthersSigner,
  params: {
    listingId: bigint | number;
    campaignId: bigint | number;
    seller: string;
    buyer: string;
    shareAmount: bigint | number;
    totalPriceWei: bigint;
    legalDocCid: string;
    sigDeadline: bigint | number;
    nonceOverride?: bigint;
  }
): Promise<string> {
  const network = await ethers.provider.getNetwork();
  const nonce = nonceOverrideOrRead(market, params.buyer, params.nonceOverride);
  const verifyingContract = await market.getAddress();

  const domain = {
    name: "NotarizedCrowdfundingSecondaryMarket",
    version: "1",
    chainId: network.chainId,
    verifyingContract,
  };

  const types = {
    ShareTransferAgreement: [
      { name: "listingId", type: "uint256" },
      { name: "campaignId", type: "uint256" },
      { name: "seller", type: "address" },
      { name: "buyer", type: "address" },
      { name: "shareAmount", type: "uint256" },
      { name: "totalPriceWei", type: "uint256" },
      { name: "legalDocCid", type: "string" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };

  const value = {
    listingId: BigInt(params.listingId),
    campaignId: BigInt(params.campaignId),
    seller: params.seller,
    buyer: params.buyer,
    shareAmount: BigInt(params.shareAmount),
    totalPriceWei: params.totalPriceWei,
    legalDocCid: params.legalDocCid,
    nonce: await nonce,
    deadline: BigInt(params.sigDeadline),
  };

  return signer.signTypedData(domain, types, value);
}

async function nonceOverrideOrRead(
  market: SecondaryMarket,
  buyer: string,
  nonceOverride?: bigint
): Promise<bigint> {
  if (nonceOverride !== undefined) {
    return nonceOverride;
  }
  return market.nonces(buyer);
}

export async function buildDefaultCampaignParams(
  notaryAddress: string,
  overrides: Partial<IInvestmentCampaign.CampaignParamsStruct> = {}
): Promise<{
  params: IInvestmentCampaign.CampaignParamsStruct;
  milestones: IInvestmentCampaign.MilestoneInputStruct[];
}> {
  const now = await time.latest();
  const campaignDeadline = BigInt(now + 14 * 24 * 3600);

  const params: IInvestmentCampaign.CampaignParamsStruct = {
    fundingGoal: ethers.parseEther("10"),
    hardCap: ethers.parseEther("15"),
    sharePrice: ethers.parseEther("0.1"),
    deadline: campaignDeadline,
    milestoneVotePeriod: 3 * 24 * 3600,
    legalDocCid: DEFAULT_LEGAL_CID,
    publicMetadataCid: DEFAULT_METADATA_CID,
    issuerWrappedKey: DEFAULT_WRAPPED_KEY,
    notaryWrappedKey: DEFAULT_WRAPPED_KEY,
    designatedNotary: notaryAddress,
    ...overrides,
  };

  const baseDeadline = BigInt(params.deadline);
  const milestones: IInvestmentCampaign.MilestoneInputStruct[] = [
    {
      title: "Acquisition et acte initial",
      percentageBps: 4000,
      deadline: baseDeadline + BigInt(10 * 24 * 3600),
    },
    {
      title: "Travaux structurels",
      percentageBps: 3500,
      deadline: baseDeadline + BigInt(20 * 24 * 3600),
    },
    {
      title: "Livraison finale",
      percentageBps: 2500,
      deadline: baseDeadline + BigInt(30 * 24 * 3600),
    },
  ];

  return { params, milestones };
}

export async function createCampaignFromFactory(
  factory: CampaignFactory,
  issuer: HardhatEthersSigner,
  params: IInvestmentCampaign.CampaignParamsStruct,
  milestones: IInvestmentCampaign.MilestoneInputStruct[],
  depositWei: bigint
): Promise<InvestmentCampaign> {
  const tx = await factory.connect(issuer).createCampaign(params, milestones, { value: depositWei });
  const receipt = await tx.wait();
  if (!receipt) throw new Error("Missing transaction receipt");

  for (const log of receipt.logs) {
    try {
      const parsed = factory.interface.parseLog(log);
      if (parsed && parsed.name === "CampaignCreated") {
        const campaignAddress = parsed.args.campaignAddress as string;
        return ethers.getContractAt("InvestmentCampaign", campaignAddress);
      }
    } catch {
      // Ignore logs from other contracts
    }
  }

  throw new Error("CampaignCreated event not found");
}

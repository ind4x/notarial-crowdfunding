export interface InvestmentConsentParams {
  chainId: number;
  campaignAddress: string;
  campaignId: bigint;
  investor: string;
  legalDocCid: string;
  amountWei: bigint;
  nonce: bigint;
  sigDeadline: bigint;
}

export interface ShareTransferAgreementParams {
  chainId: number;
  marketAddress: string;
  listingId: bigint;
  campaignId: bigint;
  seller: string;
  buyer: string;
  shareAmount: bigint;
  totalPriceWei: bigint;
  legalDocCid: string;
  nonce: bigint;
  sigDeadline: bigint;
}

interface Eip1193RequestProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

const EIP712_DOMAIN_TYPES = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
] as const;

function getInjectedProvider(): Eip1193RequestProvider {
  const provider = (window as unknown as { ethereum?: Eip1193RequestProvider }).ethereum;
  if (!provider || typeof provider.request !== "function") {
    throw new Error(
      "Aucun portefeuille Ethereum (MetaMask) detecte pour la signature EIP-712."
    );
  }
  return provider;
}

async function requestTypedDataSignature(
  signerAddress: string,
  typedData: Record<string, unknown>
): Promise<string> {
  const provider = getInjectedProvider();
  const signature = await provider.request({
    method: "eth_signTypedData_v4",
    params: [signerAddress, JSON.stringify(typedData)],
  });

  if (typeof signature !== "string" || !signature.startsWith("0x")) {
    throw new Error("Reponse de signature EIP-712 invalide renvoyee par le portefeuille.");
  }

  return signature;
}

/**
 * Signs an InvestmentConsent typed message matching InvestmentCampaign.sol:
 * Domain: EIP712("NotarizedCrowdfundingCampaign", "1")
 * TypeHash: InvestmentConsent(uint256 campaignId,address investor,string legalDocCid,uint256 amountWei,uint256 nonce,uint256 deadline)
 */
export async function signInvestmentConsent(
  params: InvestmentConsentParams
): Promise<string> {
  const typedData = {
    types: {
      EIP712Domain: EIP712_DOMAIN_TYPES,
      InvestmentConsent: [
        { name: "campaignId", type: "uint256" },
        { name: "investor", type: "address" },
        { name: "legalDocCid", type: "string" },
        { name: "amountWei", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "InvestmentConsent",
    domain: {
      name: "NotarizedCrowdfundingCampaign",
      version: "1",
      chainId: params.chainId,
      verifyingContract: params.campaignAddress,
    },
    message: {
      campaignId: params.campaignId.toString(),
      investor: params.investor,
      legalDocCid: params.legalDocCid,
      amountWei: params.amountWei.toString(),
      nonce: params.nonce.toString(),
      deadline: params.sigDeadline.toString(),
    },
  };

  return requestTypedDataSignature(params.investor, typedData);
}

/**
 * Signs a ShareTransferAgreement typed message matching SecondaryMarket.sol:
 * Domain: EIP712("NotarizedCrowdfundingSecondaryMarket", "1")
 * TypeHash: ShareTransferAgreement(uint256 listingId,uint256 campaignId,address seller,address buyer,uint256 shareAmount,uint256 totalPriceWei,string legalDocCid,uint256 nonce,uint256 deadline)
 */
export async function signShareTransferAgreement(
  params: ShareTransferAgreementParams
): Promise<string> {
  const typedData = {
    types: {
      EIP712Domain: EIP712_DOMAIN_TYPES,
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
    },
    primaryType: "ShareTransferAgreement",
    domain: {
      name: "NotarizedCrowdfundingSecondaryMarket",
      version: "1",
      chainId: params.chainId,
      verifyingContract: params.marketAddress,
    },
    message: {
      listingId: params.listingId.toString(),
      campaignId: params.campaignId.toString(),
      seller: params.seller,
      buyer: params.buyer,
      shareAmount: params.shareAmount.toString(),
      totalPriceWei: params.totalPriceWei.toString(),
      legalDocCid: params.legalDocCid,
      nonce: params.nonce.toString(),
      deadline: params.sigDeadline.toString(),
    },
  };

  return requestTypedDataSignature(params.buyer, typedData);
}

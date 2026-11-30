import { ethers } from "hardhat";

export interface DeployedProtocol {
  deployer: string;
  identityRegistry: string;
  investmentShares: string;
  secondaryMarket: string;
  campaignFactory: string;
}

export async function deployProtocol(): Promise<DeployedProtocol> {
  const [deployer] = await ethers.getSigners();
  const adminAddress = await deployer.getAddress();

  const IdentityRegistry = await ethers.getContractFactory("IdentityRegistry");
  const identityRegistry = await IdentityRegistry.deploy(adminAddress);
  await identityRegistry.waitForDeployment();
  const identityRegistryAddress = await identityRegistry.getAddress();

  const InvestmentShares = await ethers.getContractFactory("InvestmentShares");
  const investmentShares = await InvestmentShares.deploy(
    "ipfs://{id}.json",
    identityRegistryAddress,
    adminAddress
  );
  await investmentShares.waitForDeployment();
  const investmentSharesAddress = await investmentShares.getAddress();

  const SecondaryMarket = await ethers.getContractFactory("SecondaryMarket");
  const secondaryMarket = await SecondaryMarket.deploy(
    identityRegistryAddress,
    investmentSharesAddress,
    adminAddress
  );
  await secondaryMarket.waitForDeployment();
  const secondaryMarketAddress = await secondaryMarket.getAddress();

  const CampaignFactory = await ethers.getContractFactory("CampaignFactory");
  const campaignFactory = await CampaignFactory.deploy(
    identityRegistryAddress,
    investmentSharesAddress,
    secondaryMarketAddress
  );
  await campaignFactory.waitForDeployment();
  const campaignFactoryAddress = await campaignFactory.getAddress();

  const txSharesFactory = await investmentShares.setFactory(campaignFactoryAddress);
  await txSharesFactory.wait();

  const txMarketFactory = await secondaryMarket.setFactory(campaignFactoryAddress);
  await txMarketFactory.wait();

  return {
    deployer: adminAddress,
    identityRegistry: identityRegistryAddress,
    investmentShares: investmentSharesAddress,
    secondaryMarket: secondaryMarketAddress,
    campaignFactory: campaignFactoryAddress,
  };
}

async function main(): Promise<void> {
  const deployed = await deployProtocol();

  console.log("Protocol deployed successfully on local network:");
  console.log(`  Admin / Notary   : ${deployed.deployer}`);
  console.log(`  IdentityRegistry : ${deployed.identityRegistry}`);
  console.log(`  InvestmentShares : ${deployed.investmentShares}`);
  console.log(`  SecondaryMarket  : ${deployed.secondaryMarket}`);
  console.log(`  CampaignFactory  : ${deployed.campaignFactory}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

import fs from "node:fs";
import path from "node:path";
import { ethers, network } from "hardhat";

export interface DeployedProtocol {
  deployer: string;
  identityRegistry: string;
  investmentShares: string;
  secondaryMarket: string;
  campaignFactory: string;
  deployBlock: number;
}

export async function deployProtocol(): Promise<DeployedProtocol> {
  const [deployer] = await ethers.getSigners();
  const adminAddress = await deployer.getAddress();
  const deployBlock = await ethers.provider.getBlockNumber();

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
    deployBlock,
  };
}

async function main(): Promise<void> {
  const deployed = await deployProtocol();
  const net = await ethers.provider.getNetwork();
  const chainId = Number(net.chainId);
  const isSepolia = network.name === "sepolia" || chainId === 11155111;

  const targetFilename = isSepolia
    ? "deployments.sepolia.json"
    : "deployments.local.json";
  const rpcUrl = isSepolia
    ? process.env.SEPOLIA_RPC_URL?.trim() || "https://ethereum-sepolia-rpc.publicnode.com"
    : "http://127.0.0.1:8545";

  const deploymentsPath = path.resolve(
    __dirname,
    "..",
    "frontend",
    "src",
    "config",
    targetFilename
  );
  if (fs.existsSync(path.dirname(deploymentsPath))) {
    fs.writeFileSync(
      deploymentsPath,
      JSON.stringify(
        {
          chainId,
          rpcUrl,
          deployBlock: deployed.deployBlock,
          identityRegistry: deployed.identityRegistry,
          investmentShares: deployed.investmentShares,
          secondaryMarket: deployed.secondaryMarket,
          campaignFactory: deployed.campaignFactory,
        },
        null,
        2
      ) + "\n"
    );
  }

  console.log(`Protocol deployed successfully on ${network.name} (chainId ${chainId}):`);
  console.log(`  Deploy Block     : ${deployed.deployBlock}`);
  console.log(`  Admin / Notary   : ${deployed.deployer}`);
  console.log(`  IdentityRegistry : ${deployed.identityRegistry}`);
  console.log(`  InvestmentShares : ${deployed.investmentShares}`);
  console.log(`  SecondaryMarket  : ${deployed.secondaryMarket}`);
  console.log(`  CampaignFactory  : ${deployed.campaignFactory}`);
  console.log(`  Frontend Config  : ${targetFilename}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

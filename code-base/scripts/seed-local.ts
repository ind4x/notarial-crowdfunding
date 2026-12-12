import fs from "node:fs";
import path from "node:path";
import { ethers, network } from "hardhat";
import { deployProtocol } from "./deploy-local";
import {
  computeSaltedIdentityHash,
  encryptMockLegalEnvelope,
  exportEncryptedRsaBackup,
  generateRsaOaepKeyPair,
  pinJsonIfPossible,
  writeSeedBackupFile,
} from "./seed-utils";

const ROLE_MASK_INVESTOR = 1;
const ROLE_MASK_ISSUER = 2;
const ROLE_MASK_BOTH = 3;

// Deterministic Hardhat local dev accounts (standard mnemonic: "test ... junk")
// LOCAL TESTING ONLY — NEVER USE ON MAINNET OR PUBLIC TESTNETS.
const HARDHAT_LOCAL_PRIVATE_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", // #0 project-admin-notaire
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", // #1 project-porteur
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", // #2 projet-investisseur-1
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", // #3 projet-investisseur-2
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", // #4 project-nouvelle-2nd
] as const;

interface SeedProfile {
  index: number;
  label: string;
  cin: string;
  roleMask: number | null;
  roleDesc: string;
}

const LOCAL_PROFILES: SeedProfile[] = [
  {
    index: 0,
    label: "project-admin-notaire",
    cin: "NOTAIRE-MA-0001",
    roleMask: ROLE_MASK_BOTH,
    roleDesc: "DEFAULT_ADMIN_ROLE + NOTARY_ROLE + VERIFIED (RSA)",
  },
  {
    index: 1,
    label: "project-porteur",
    cin: "CD100001",
    roleMask: ROLE_MASK_ISSUER,
    roleDesc: "VERIFIED + ISSUER_ROLE (Youssef)",
  },
  {
    index: 2,
    label: "projet-investisseur-1",
    cin: "CD200002",
    roleMask: ROLE_MASK_INVESTOR,
    roleDesc: "VERIFIED + INVESTOR_ROLE (Salma)",
  },
  {
    index: 3,
    label: "projet-investisseur-2",
    cin: "CD300003",
    roleMask: ROLE_MASK_INVESTOR,
    roleDesc: "VERIFIED + INVESTOR_ROLE (Omar)",
  },
  {
    index: 4,
    label: "project-nouvelle-2nd",
    cin: "CD400004",
    roleMask: null,
    roleDesc: "NONE (Nadia — volontairement non verifiee pour demo KYC live + marche secondaire)",
  },
];

interface ResolvedContracts {
  identityRegistry: string;
  investmentShares: string;
  secondaryMarket: string;
  campaignFactory: string;
}

async function resolveProtocolAddresses(): Promise<ResolvedContracts> {
  if (network.name === "hardhat") {
    const deployed = await deployProtocol();
    return {
      identityRegistry: deployed.identityRegistry,
      investmentShares: deployed.investmentShares,
      secondaryMarket: deployed.secondaryMarket,
      campaignFactory: deployed.campaignFactory,
    };
  }

  const deploymentsPath = path.resolve(
    __dirname,
    "..",
    "frontend",
    "src",
    "config",
    "deployments.local.json"
  );

  if (!fs.existsSync(deploymentsPath)) {
    throw new Error(
      `Missing ${deploymentsPath}. Run "npm run deploy:local" first while Hardhat node is running.`
    );
  }

  const parsed = JSON.parse(fs.readFileSync(deploymentsPath, "utf8")) as Partial<ResolvedContracts>;
  if (
    !parsed.identityRegistry ||
    !parsed.investmentShares ||
    !parsed.secondaryMarket ||
    !parsed.campaignFactory
  ) {
    throw new Error("Incomplete contract addresses in deployments.local.json");
  }

  const code = await ethers.provider.getCode(parsed.identityRegistry);
  if (code === "0x") {
    throw new Error(
      `No contract code at ${parsed.identityRegistry} on localhost. Run "npm run deploy:local" first.`
    );
  }

  return parsed as ResolvedContracts;
}

async function signInvestmentConsentEip712(
  signer: Awaited<ReturnType<typeof ethers.getSigners>>[number],
  chainId: bigint,
  campaignAddress: string,
  campaignId: bigint,
  legalDocCid: string,
  amountWei: bigint,
  nonce: bigint,
  sigDeadline: bigint
): Promise<string> {
  const investor = await signer.getAddress();
  return signer.signTypedData(
    {
      name: "NotarizedCrowdfundingCampaign",
      version: "1",
      chainId,
      verifyingContract: campaignAddress,
    },
    {
      InvestmentConsent: [
        { name: "campaignId", type: "uint256" },
        { name: "investor", type: "address" },
        { name: "legalDocCid", type: "string" },
        { name: "amountWei", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    {
      campaignId,
      investor,
      legalDocCid,
      amountWei,
      nonce,
      deadline: sigDeadline,
    }
  );
}

async function main(): Promise<void> {
  const passphrase = process.env.SEED_RSA_PASSPHRASE?.trim() || "actechain2026";
  const signers = await ethers.getSigners();
  const [notarySigner, issuerSigner, investor1Signer, investor2Signer] = signers;
  const notaryAddr = await notarySigner.getAddress();
  const issuerAddr = await issuerSigner.getAddress();
  const investor1Addr = await investor1Signer.getAddress();
  const investor2Addr = await investor2Signer.getAddress();

  const addrs = await resolveProtocolAddresses();
  const identityRegistry = await ethers.getContractAt(
    "IdentityRegistry",
    addrs.identityRegistry,
    notarySigner
  );
  const campaignFactory = await ethers.getContractAt(
    "CampaignFactory",
    addrs.campaignFactory,
    issuerSigner
  );
  const investmentShares = await ethers.getContractAt(
    "InvestmentShares",
    addrs.investmentShares,
    investor1Signer
  );
  const secondaryMarket = await ethers.getContractAt(
    "SecondaryMarket",
    addrs.secondaryMarket,
    investor1Signer
  );

  const pubKeyByAddr: Record<string, string> = {};

  const lines: string[] = [
    "========================================================================",
    " ActeChain — Comptes de Test Hardhat Local (chainId 31337)",
    " LOCAL ONLY — NE JAMAIS UTILISER CES CLES PRIVEES SUR MAINNET / SEPOLIA",
    "========================================================================",
    `RPC URL            : http://127.0.0.1:8545`,
    `Chain ID           : 31337`,
    `IdentityRegistry   : ${addrs.identityRegistry}`,
    `CampaignFactory    : ${addrs.campaignFactory}`,
    `InvestmentShares   : ${addrs.investmentShares}`,
    `SecondaryMarket    : ${addrs.secondaryMarket}`,
    `RSA Backup Password: ${passphrase}`,
    `RSA Backup Folder  : code-base/.seed-keys/local/`,
    "------------------------------------------------------------------------",
    "",
  ];

  // 1. Seed KYC accounts + RSA-OAEP-2048 keys
  for (const profile of LOCAL_PROFILES) {
    const wallet = signers[profile.index];
    const addr = await wallet.getAddress();
    const privateKey = HARDHAT_LOCAL_PRIVATE_KEYS[profile.index];
    let backupInfo = "Aucun (a generer en live sur /onboarding)";

    if (profile.roleMask !== null) {
      const existing = await identityRegistry.getIdentity(addr);
      if (Number(existing.status) === 2) {
        console.log(`[skip] ${profile.label} (${addr}) already VERIFIED.`);
        pubKeyByAddr[addr.toLowerCase()] = existing.encryptionPublicKey;
        backupInfo = `code-base/.seed-keys/local/${profile.label}.rsa-backup.json`;
      } else {
        const rsa = await generateRsaOaepKeyPair();
        const backupJson = await exportEncryptedRsaBackup(rsa.pkcs8Base64, passphrase);
        const backupPath = writeSeedBackupFile(
          "local",
          `${profile.label}.rsa-backup.json`,
          backupJson
        );
        const saltedHash = computeSaltedIdentityHash(
          "MA",
          profile.cin,
          `local-seed-salt-${profile.index}`
        );

        const tx = await identityRegistry.verifyIdentity(
          addr,
          saltedHash,
          profile.roleMask,
          rsa.publicKeyHex
        );
        await tx.wait();
        pubKeyByAddr[addr.toLowerCase()] = rsa.publicKeyHex;
        console.log(`[ok]   ${profile.label} (${addr}) -> ${profile.roleDesc}`);
        backupInfo = path.relative(path.resolve(__dirname, "..", ".."), backupPath);
      }
    } else {
      console.log(`[none] ${profile.label} (${addr}) kept NONE for live KYC demo.`);
    }

    lines.push(`[Account #${profile.index}] ${profile.label}`);
    lines.push(`  Role         : ${profile.roleDesc}`);
    lines.push(`  Address      : ${addr}`);
    lines.push(`  Private Key  : ${privateKey}`);
    lines.push(`  RSA Backup   : ${backupInfo}`);
    lines.push("");
  }

  // 2. Seed 3 realistic mock campaigns (skip if campaigns already exist)
  const existingCount = Number(await campaignFactory.getCampaignsCount());
  if (existingCount > 0) {
    console.log(`\n[skip] ${existingCount} campaign(s) already deployed on CampaignFactory.`);
  } else {
    const latestBlock = await ethers.provider.getBlock("latest");
    const now = BigInt(latestBlock?.timestamp ?? Math.floor(Date.now() / 1000));
    const chainId = (await ethers.provider.getNetwork()).chainId;
    const DAY = 86_400n;

    console.log("\n[seed] Creating 3 demo campaigns with encrypted IPFS bundles...");

    // --- Campaign #1: Riad Dar Al-Andalus (50 ETH, Active at 70% funded) ---
    const riadMeta = {
      title: "Riad Dar Al-Andalus — Restauration patrimoniale",
      location: "Medina de Fes, Maroc",
      category: "Immobilier patrimonial",
      summary:
        "Rehabilitation d'un riad historique en maison d'hotes de 8 suites. Acte notarie chiffre AES-256-GCM, 3 jalons de travaux et distribution des revenus en O(1).",
      issuerName: "Youssef & Meryem — Patrimoine Fes SARL",
      createdAt: new Date().toISOString(),
    };
    const riadBundle = await encryptMockLegalEnvelope(
      issuerAddr,
      "Acte_Notarie_Riad_Dar_Al_Andalus",
      "ACTE D'INVESTISSEMENT NOTARIE — RIAD DAR AL-ANDALUS (FES)\nObjectif: 50 ETH | Prix part: 0.05 ETH (1000 parts) | Caution: 5 ETH (10%)\nTitre foncier #TF-48291-FES verifie par Maitre Bennani.",
      {
        [issuerAddr]: pubKeyByAddr[issuerAddr.toLowerCase()],
        [notaryAddr]: pubKeyByAddr[notaryAddr.toLowerCase()],
        [investor1Addr]: pubKeyByAddr[investor1Addr.toLowerCase()],
        [investor2Addr]: pubKeyByAddr[investor2Addr.toLowerCase()],
      }
    );
    const [riadMetaCid, riadLegalCid] = await Promise.all([
      pinJsonIfPossible(riadMeta, "riad-meta"),
      pinJsonIfPossible(riadBundle.envelope, "riad-legal"),
    ]);

    const txC1 = await campaignFactory.createCampaign(
      {
        fundingGoal: ethers.parseEther("50"),
        hardCap: ethers.parseEther("50"),
        sharePrice: ethers.parseEther("0.05"),
        deadline: now + 30n * DAY,
        milestoneVotePeriod: 3n * DAY,
        legalDocCid: riadLegalCid,
        publicMetadataCid: riadMetaCid,
        issuerWrappedKey: riadBundle.wrappedKeys[issuerAddr.toLowerCase()],
        notaryWrappedKey: riadBundle.wrappedKeys[notaryAddr.toLowerCase()],
        designatedNotary: notaryAddr,
      },
      [
        { title: "Acquisition fonciere et titre notarie", percentageBps: 4000, deadline: now + 60n * DAY },
        { title: "Gros oeuvre, plomberie et zellige", percentageBps: 3500, deadline: now + 120n * DAY },
        { title: "Ameublement et ouverture maison d'hotes", percentageBps: 2500, deadline: now + 180n * DAY },
      ],
      { value: ethers.parseEther("5") }
    );
    await txC1.wait();
    const c1Addr = await campaignFactory.campaignById(1n);
    const c1AsIssuer = await ethers.getContractAt("InvestmentCampaign", c1Addr, issuerSigner);
    await (
      await c1AsIssuer.grantDocumentAccess(
        investor1Addr,
        riadBundle.wrappedKeys[investor1Addr.toLowerCase()]
      )
    ).wait();
    await (
      await c1AsIssuer.grantDocumentAccess(
        investor2Addr,
        riadBundle.wrappedKeys[investor2Addr.toLowerCase()]
      )
    ).wait();

    // Salma invests 15 ETH (300 parts) & Omar invests 20 ETH (400 parts) -> 35/50 ETH (70%)
    for (const [invSigner, ethAmt] of [
      [investor1Signer, "15"],
      [investor2Signer, "20"],
    ] as const) {
      const c1Inv = await ethers.getContractAt("InvestmentCampaign", c1Addr, invSigner);
      const amtWei = ethers.parseEther(ethAmt);
      const nonce = await c1Inv.nonces(await invSigner.getAddress());
      const sigDeadline = now + 7200n;
      const sig = await signInvestmentConsentEip712(
        invSigner,
        chainId,
        c1Addr,
        1n,
        riadLegalCid,
        amtWei,
        nonce,
        sigDeadline
      );
      await (await c1Inv.invest(riadLegalCid, sigDeadline, sig, { value: amtWei })).wait();
    }
    console.log(`[ok]   Campaign #1 (Riad de Fes, Active 35/50 ETH) -> ${c1Addr}`);

    // --- Campaign #2: Cooperative Solaire Ouarzazate (20 ETH, EnExecution + Dividends + P2P Listing) ---
    const solarMeta = {
      title: "Cooperative Solaire Ouarzazate — Micro-centrale 120 kWc",
      location: "Ouarzazate, Maroc",
      category: "Energie renouvelable",
      summary:
        "Installation photovoltaique communautaire avec contrat de rachat garanti. Campagne deja financee (EnExecution), jalon 1 en vote, 4 ETH de revenus distribues et parts disponibles sur /market.",
      issuerName: "Atlas Energie Verte SARL",
      createdAt: new Date().toISOString(),
    };
    const solarBundle = await encryptMockLegalEnvelope(
      issuerAddr,
      "Acte_Cooperative_Solaire_Ouarzazate",
      "ACTE D'INVESTISSEMENT — COOPERATIVE SOLAIRE OUARZAZATE\nObjectif: 20 ETH | Prix part: 0.05 ETH (400 parts) | Caution: 1 ETH (5%)\nContrat de rachat electrique signe pour 15 ans.",
      {
        [issuerAddr]: pubKeyByAddr[issuerAddr.toLowerCase()],
        [notaryAddr]: pubKeyByAddr[notaryAddr.toLowerCase()],
        [investor1Addr]: pubKeyByAddr[investor1Addr.toLowerCase()],
        [investor2Addr]: pubKeyByAddr[investor2Addr.toLowerCase()],
      }
    );
    const [solarMetaCid, solarLegalCid] = await Promise.all([
      pinJsonIfPossible(solarMeta, "solar-meta"),
      pinJsonIfPossible(solarBundle.envelope, "solar-legal"),
    ]);

    const txC2 = await campaignFactory.createCampaign(
      {
        fundingGoal: ethers.parseEther("20"),
        hardCap: ethers.parseEther("20"),
        sharePrice: ethers.parseEther("0.05"),
        deadline: now + 20n * DAY,
        milestoneVotePeriod: 3n * DAY,
        legalDocCid: solarLegalCid,
        publicMetadataCid: solarMetaCid,
        issuerWrappedKey: solarBundle.wrappedKeys[issuerAddr.toLowerCase()],
        notaryWrappedKey: solarBundle.wrappedKeys[notaryAddr.toLowerCase()],
        designatedNotary: notaryAddr,
      },
      [
        { title: "Acquisition panneaux et onduleurs", percentageBps: 5000, deadline: now + 45n * DAY },
        { title: "Raccordement reseau et mise en service", percentageBps: 5000, deadline: now + 90n * DAY },
      ],
      { value: ethers.parseEther("1") }
    );
    await txC2.wait();
    const c2Addr = await campaignFactory.campaignById(2n);
    const c2AsIssuer = await ethers.getContractAt("InvestmentCampaign", c2Addr, issuerSigner);
    await (
      await c2AsIssuer.grantDocumentAccess(
        investor1Addr,
        solarBundle.wrappedKeys[investor1Addr.toLowerCase()]
      )
    ).wait();
    await (
      await c2AsIssuer.grantDocumentAccess(
        investor2Addr,
        solarBundle.wrappedKeys[investor2Addr.toLowerCase()]
      )
    ).wait();

    // Fill hardCap 20 ETH (Salma 10 ETH = 200 parts, Omar 10 ETH = 200 parts) -> finalizeCampaign immediately
    for (const [invSigner, ethAmt] of [
      [investor1Signer, "10"],
      [investor2Signer, "10"],
    ] as const) {
      const c2Inv = await ethers.getContractAt("InvestmentCampaign", c2Addr, invSigner);
      const amtWei = ethers.parseEther(ethAmt);
      const nonce = await c2Inv.nonces(await invSigner.getAddress());
      const sigDeadline = now + 7200n;
      const sig = await signInvestmentConsentEip712(
        invSigner,
        chainId,
        c2Addr,
        2n,
        solarLegalCid,
        amtWei,
        nonce,
        sigDeadline
      );
      await (await c2Inv.invest(solarLegalCid, sigDeadline, sig, { value: amtWei })).wait();
    }
    await (await c2AsIssuer.finalizeCampaign()).wait();

    // Submit milestone 0 proof + distribute 4 ETH operating revenue + Salma lists 50 parts on SecondaryMarket
    const proofCid = await pinJsonIfPossible(
      { milestone: 0, note: "Facture acquittee panneaux solaires 120 kWc", date: new Date().toISOString() },
      "solar-m0-proof"
    );
    await (await c2AsIssuer.submitMilestoneProof(0, proofCid)).wait();
    await (await c2AsIssuer.distributeRevenue({ value: ethers.parseEther("4") })).wait();
    await (await investmentShares.setApprovalForAll(addrs.secondaryMarket, true)).wait();
    await (await secondaryMarket.createListing(2n, 50n, ethers.parseEther("3"))).wait();
    console.log(`[ok]   Campaign #2 (Ouarzazate Solaire, EnExecution + 4 ETH div + P2P listing) -> ${c2Addr}`);

    // --- Campaign #3: Projet Crypto d'Idriss (10 ETH, Active 0% — clean demo target) ---
    const cryptoMeta = {
      title: "Protocole Paiement Dirham — Phase MVP (10 ETH)",
      location: "Casablanca, Maroc",
      category: "Infrastructure locale",
      summary:
        "Campagne technologique de 10 ETH (caution 1 ETH) ouverte a la souscription pour demontrer une levee depuis 0 ETH, les votes jalons ou un scenario de litige/defaut.",
      issuerName: "Idriss & Associes Labs",
      createdAt: new Date().toISOString(),
    };
    const cryptoBundle = await encryptMockLegalEnvelope(
      issuerAddr,
      "Cahier_Charges_Protocole_MVP",
      "ACTE DE FINANCEMENT PARTICIPATIF — PROJET MVP 10 ETH\nObjectif: 10 ETH | Prix part: 0.1 ETH (100 parts) | Caution: 1 ETH (10%).",
      {
        [issuerAddr]: pubKeyByAddr[issuerAddr.toLowerCase()],
        [notaryAddr]: pubKeyByAddr[notaryAddr.toLowerCase()],
      }
    );
    const [cryptoMetaCid, cryptoLegalCid] = await Promise.all([
      pinJsonIfPossible(cryptoMeta, "crypto-meta"),
      pinJsonIfPossible(cryptoBundle.envelope, "crypto-legal"),
    ]);

    const txC3 = await campaignFactory.createCampaign(
      {
        fundingGoal: ethers.parseEther("10"),
        hardCap: ethers.parseEther("10"),
        sharePrice: ethers.parseEther("0.1"),
        deadline: now + 14n * DAY,
        milestoneVotePeriod: 2n * DAY,
        legalDocCid: cryptoLegalCid,
        publicMetadataCid: cryptoMetaCid,
        issuerWrappedKey: cryptoBundle.wrappedKeys[issuerAddr.toLowerCase()],
        notaryWrappedKey: cryptoBundle.wrappedKeys[notaryAddr.toLowerCase()],
        designatedNotary: notaryAddr,
      },
      [
        { title: "Audit smart contracts et testnet", percentageBps: 4000, deadline: now + 30n * DAY },
        { title: "Livraison application finale", percentageBps: 6000, deadline: now + 60n * DAY },
      ],
      { value: ethers.parseEther("1") }
    );
    await txC3.wait();
    const c3Addr = await campaignFactory.campaignById(3n);
    console.log(`[ok]   Campaign #3 (Projet MVP 10 ETH, Active 0/10 ETH) -> ${c3Addr}`);
  }

  const txtPath = path.resolve(__dirname, "..", "..", "local-accounts.txt");
  fs.writeFileSync(txtPath, lines.join("\n"), { mode: 0o600 });
  console.log(`\nLocal accounts sheet written to: ${txtPath} (gitignored)`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

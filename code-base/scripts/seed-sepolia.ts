import fs from "node:fs";
import path from "node:path";
import { ethers } from "hardhat";
import {
  computeSaltedIdentityHash,
  exportEncryptedRsaBackup,
  generateRsaOaepKeyPair,
  writeSeedBackupFile,
} from "./seed-utils";

const ROLE_MASK_INVESTOR = 1;
const ROLE_MASK_ISSUER = 2;
const ROLE_MASK_BOTH = 3;

interface SepoliaSeedAccount {
  label: string;
  address: string;
  cin: string;
  roleMask: number | null;
  roleDesc: string;
}

function requireValidAddress(envKey: string): string {
  const raw = process.env[envKey]?.trim() || "";
  if (!ethers.isAddress(raw)) {
    throw new Error(
      `Invalid or missing ${envKey} in code-base/.env (received: "${raw}"). Provide the full 42-char 0x... MetaMask address.`
    );
  }
  return ethers.getAddress(raw);
}

async function main(): Promise<void> {
  const deploymentsPath = path.resolve(
    __dirname,
    "..",
    "frontend",
    "src",
    "config",
    "deployments.sepolia.json"
  );

  if (!fs.existsSync(deploymentsPath)) {
    throw new Error(`Missing ${deploymentsPath}. Run "npm run deploy:sepolia" first.`);
  }

  const parsed = JSON.parse(fs.readFileSync(deploymentsPath, "utf8")) as {
    identityRegistry?: string;
  };
  if (!parsed.identityRegistry || !ethers.isAddress(parsed.identityRegistry)) {
    throw new Error(
      "identityRegistry is empty in deployments.sepolia.json. Run \"npm run deploy:sepolia\" first."
    );
  }

  const [notarySigner] = await ethers.getSigners();
  const notaryAddress = await notarySigner.getAddress();
  const passphrase = process.env.SEED_RSA_PASSPHRASE?.trim() || "actechain2026";

  const issuerAddress = requireValidAddress("SEED_ISSUER_ADDRESS");
  const investor1Address = requireValidAddress("SEED_INVESTOR_1_ADDRESS");
  const investor2Address = requireValidAddress("SEED_INVESTOR_2_ADDRESS");
  const newUserRaw = process.env.SEED_NEW_USER_ADDRESS?.trim() || "";
  const newUserAddress = ethers.isAddress(newUserRaw) ? ethers.getAddress(newUserRaw) : "";

  const profiles: SepoliaSeedAccount[] = [
    {
      label: "project-admin-notaire",
      address: notaryAddress,
      cin: "NOTAIRE-SEP-0001",
      roleMask: ROLE_MASK_BOTH,
      roleDesc: "DEFAULT_ADMIN_ROLE + NOTARY_ROLE + VERIFIED (RSA)",
    },
    {
      label: "project-porteur",
      address: issuerAddress,
      cin: "SEP-PORTEUR-001",
      roleMask: ROLE_MASK_ISSUER,
      roleDesc: "VERIFIED + ISSUER_ROLE",
    },
    {
      label: "projet-investisseur-1",
      address: investor1Address,
      cin: "SEP-INV-001",
      roleMask: ROLE_MASK_INVESTOR,
      roleDesc: "VERIFIED + INVESTOR_ROLE",
    },
    {
      label: "projet-investisseur-2",
      address: investor2Address,
      cin: "SEP-INV-002",
      roleMask: ROLE_MASK_INVESTOR,
      roleDesc: "VERIFIED + INVESTOR_ROLE",
    },
  ];

  if (newUserAddress) {
    profiles.push({
      label: "project-nouvelle-2nd",
      address: newUserAddress,
      cin: "SEP-NEW-001",
      roleMask: null,
      roleDesc: "NONE (volontairement non verifiee pour demo KYC live + marche secondaire)",
    });
  }

  const identityRegistry = await ethers.getContractAt(
    "IdentityRegistry",
    parsed.identityRegistry,
    notarySigner
  );

  console.log(`Seeding Sepolia IdentityRegistry at ${parsed.identityRegistry}`);
  console.log(`Notary / Deployer : ${notaryAddress}`);
  console.log(`RSA Backup Pass   : ${passphrase}\n`);

  for (const profile of profiles) {
    if (profile.roleMask === null) {
      console.log(`[none] ${profile.label} (${profile.address}) kept NONE for live KYC demo.`);
      continue;
    }

    const existing = await identityRegistry.getIdentity(profile.address);
    if (Number(existing.status) === 2) {
      console.log(`[skip] ${profile.label} (${profile.address}) already VERIFIED.`);
      continue;
    }

    const rsa = await generateRsaOaepKeyPair();
    const backupJson = await exportEncryptedRsaBackup(rsa.pkcs8Base64, passphrase);
    const backupPath = writeSeedBackupFile(
      "sepolia",
      `${profile.label}.rsa-backup.json`,
      backupJson
    );
    const saltedHash = computeSaltedIdentityHash(
      "MA",
      profile.cin,
      `sepolia-seed-${profile.label}`
    );

    const tx = await identityRegistry.verifyIdentity(
      profile.address,
      saltedHash,
      profile.roleMask,
      rsa.publicKeyHex
    );
    const receipt = await tx.wait();
    console.log(
      `[ok]   ${profile.label} (${profile.address}) -> ${profile.roleDesc} | tx: ${receipt?.hash ?? ""}`
    );
    console.log(`       RSA backup -> ${backupPath}`);
  }

  console.log("\nSepolia seeding complete. Import each *.rsa-backup.json on /onboarding when needed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

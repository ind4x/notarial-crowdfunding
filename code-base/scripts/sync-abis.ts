import fs from "node:fs";
import path from "node:path";

const CONTRACTS = [
  "IdentityRegistry",
  "CampaignFactory",
  "InvestmentCampaign",
  "InvestmentShares",
  "SecondaryMarket",
] as const;

function main(): void {
  const artifactsCoreDir = path.resolve(__dirname, "..", "artifacts", "contracts", "core");
  const frontendAbiDir = path.resolve(__dirname, "..", "frontend", "src", "abi");

  if (!fs.existsSync(frontendAbiDir)) {
    fs.mkdirSync(frontendAbiDir, { recursive: true });
  }

  for (const name of CONTRACTS) {
    const artifactPath = path.join(artifactsCoreDir, `${name}.sol`, `${name}.json`);
    if (!fs.existsSync(artifactPath)) {
      throw new Error(
        `Artifact not found for ${name} at ${artifactPath}. Run "npm run compile" first.`
      );
    }

    const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8")) as { abi?: unknown };
    if (!Array.isArray(artifact.abi)) {
      throw new Error(`Invalid ABI in ${artifactPath}`);
    }

    const outPath = path.join(frontendAbiDir, `${name}.json`);
    fs.writeFileSync(outPath, JSON.stringify(artifact.abi, null, 2) + "\n");
    console.log(`Synced ABI -> frontend/src/abi/${name}.json`);
  }
}

main();

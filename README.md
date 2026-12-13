# notarial-crowdfunding

Languages: **English** | [Français](README.fr.md)

`notarial-crowdfunding` is a hybrid Ethereum decentralized application (dApp) for multi-campaign crowdfunding with notarized legal-deed value, developed for the Blockchain module at Universite Mundiapolis.

Rather than treating crowdfunding security and notarial document compliance as separate problems, `notarial-crowdfunding` unifies isolated ETH escrow, milestone-based post-funding governance, and reentrancy defenses with salted-hash on-chain KYC, client-side encrypted IPFS document anchoring, EIP-712 typed legal consent, and KYC-gated ERC-1155 share tokenization.

---

## Core Features

The platform separates its full deliverable core (**v1**) from advanced notarial governance extensions (**v2**) whose interfaces are pre-wired through OpenZeppelin `AccessControl` role delegation.

### Core Platform (v1)

- **On-Chain Salted-Hash KYC Registry (`IdentityRegistry`):** Manages account lifecycle states (`NONE`, `PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), business roles (`NOTARY_ROLE`, `ISSUER_ROLE`, `INVESTOR_ROLE`), RSA-OAEP encryption public keys, and salted identity hashes without storing plaintext personal data on-chain.
- **Isolated Multi-Campaign Factory (`CampaignFactory`):** Deploys a dedicated `InvestmentCampaign` contract per project, enforces immutable financial parameters (funding goal, hard cap, share price, deadline, minimum 5% issuer deposit, and milestone basis points summing to 10,000), and registers each campaign token in `InvestmentShares`.
- **EIP-712 Legal Consent Subscriptions:** Requires verified investors to sign a structured `InvestmentConsent` typed message binding `campaignId`, `legalDocCid`, investment amount, nonce, and signature deadline before ETH is accepted into escrow.
- **Milestone Governance, Issuer Deposit, and Default Liquidation:** Releases raised capital in sequential tranches after IPFS proof submission and share-weighted voting (50% quorum and majority). Unproven or twice-rejected milestones trigger a dispute (`EnLitige`) that can escalate to default (`EnDefaut`), slashing the issuer's deposit and distributing remaining principal plus deposit pro rata via pull withdrawals.
- **KYC-Gated ERC-1155 Share Tokenization (`InvestmentShares`):** Represents investor ownership across all campaigns in a single `ERC1155Supply` contract (`tokenId = campaignId`) whose `_update` hook blocks transfers to or from non-verified accounts and enforces active-vote transfer locks.
- **Constant-Time `O(1)` Revenue Distribution:** Uses an ERC-2222 magnified dividend accumulator (`magnifiedDividendPerShare`) synchronized on every mint, burn, and transfer so operating revenues are distributed and claimed in `O(1)` gas regardless of investor count or transfer history.
- **Regulated P2P Secondary Market (`SecondaryMarket`):** Enables atomic delivery-versus-payment share trades between verified investors with a buyer EIP-712 `ShareTransferAgreement` referencing the campaign `legalDocCid` and pull-based seller proceeds withdrawal.
- **Dual IPFS Bundle and Client-Side Hybrid Encryption:** Publishes plaintext campaign summaries (`publicMetadataCid`) alongside client-side AES-256-GCM encrypted legal bundles (`legalDocCid`) pinned on a local IPFS Kubo node, with per-recipient RSA-OAEP-2048 key wrapping.
- **Verifiable Notarial PDF Certificate and Public `/verify` Route:** Generates an off-chain PDF certificate with a QR code pointing to a wallet-free `/verify` view that reads live on-chain state to confirm deed authenticity and current share balance.

### Governance Extensions (v2)

- **Notary College Multisig (`NotaryMultisig`):** Replaces single-notary authority on `NOTARY_ROLE` and `DEFAULT_ADMIN_ROLE` with an M-of-N approval threshold (for example, 2-of-3 notaries) requiring an IPFS justification CID for critical actions such as identity revocation, dispute arbitration, and amendment ratification.
- **Versioned IPFS Amendment Chain (`ActAmendment`):** Appends cryptographically linked legal amendments (`previousCid` chaining from the immutable initial `legalDocCid`) that take effect only after share-weighted investor majority approval and notary ratification.

---

## Architecture

The system follows a four-layer decentralized architecture where the browser connects directly to local IPFS Kubo storage and the Ethereum Virtual Machine without any centralized backend database:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│               Presentation & Wallet Layer (Browser)                     │
│  React + TypeScript (Vite) │ web3.js v4 + JSON ABIs   │ MetaMask        │
│  Role-based views          │ EIP-712 typed signing    │ PDF + /verify   │
└───────────────────┬─────────────────────────────┬───────────────────────┘
                    │                             │
                    ▼                             │
┌───────────────────────────────────────┐         │
│   Client-Side Crypto (Web Crypto API) │         │
│   AES-256-GCM (96-bit IV + 128-bit    │         │
│   tag) │ RSA-OAEP-2048 │ SHA-256 CID  │         │
└───────────────────┬───────────────────┘         │
                    │                             │
                    ▼                             │ JSON-RPC (:8545)
┌───────────────────────────────────────┐         │ & EIP-712 Signatures
│   Decentralized Storage (IPFS)        │         │
│   Pinata Cloud IPFS (primary) or      │         │
│   local Kubo (:5001 / :8080)          │         │
│   - Public manifest (plaintext JSON)  │         │
│   - Encrypted legal bundle (AES-GCM)  │         │
└───────────────────────────────────────┘         │
                                                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│        On-Chain Execution Layer (Hardhat Network / EVM shanghai)        │
│                                                                         │
│  ┌──────────────────────┐              ┌─────────────────────────────┐  │
│  │   IdentityRegistry   │◄─────────────┤       CampaignFactory       │  │
│  │  KYC + Roles + Keys  │  check role  │  Deploys isolated campaigns │  │
│  └──────────▲───────────┘              └──────────────┬──────────────┘  │
│             │                                         │ deploys 1:1     │
│             │ KYC check                               ▼                 │
│  ┌──────────┴───────────┐   mint/burn/hook   ┌───────────────────────┐  │
│  │   InvestmentShares   │◄──────────────────►│  InvestmentCampaign   │  │
│  │  ERC-1155 KYC-Gated  │  onSharesTransfer  │ Escrow, EIP-712, O(1) │  │
│  └──────────▲───────────┘                    │ Dividends, Milestones │  │
│             │                                └───────────▲───────────┘  │
│             │ safeTransferFrom                           │ reads CID    │
│  ┌──────────┴───────────┐                                │ & state      │
│  │   SecondaryMarket    ├────────────────────────────────┘              │
│  │ Atomic Swap + EIP712 │    [v2 Extensions: NotaryMultisig (M-of-N)    │
│  └──────────────────────┘     + ActAmendment (chained IPFS deeds)]      │
└─────────────────────────────────────────────────────────────────────────┘
```

1. **`IdentityRegistry` as Single Identity Source:** Every privileged action across the protocol queries `IdentityRegistry` to verify KYC status and role assignments (`ISSUER_ROLE`, `INVESTOR_ROLE`, `NOTARY_ROLE`) in constant time.
2. **`CampaignFactory` to `InvestmentCampaign` Isolation:** Each campaign runs as an independent contract instance with its own EVM balance, immutable financial configuration, and EIP-712 domain (`verifyingContract = address(this)`), then registers its `tokenId = campaignId` with `InvestmentShares`.
3. **`InvestmentShares` to `InvestmentCampaign` Synchronization:** Every mint, burn, or peer-to-peer transfer in `InvestmentShares._update` verifies KYC status for sender and recipient, enforces active voting transfer locks, and calls `campaign.onSharesTransfer(from, to, value)` to update ERC-2222 dividend corrections before balances mutate.
4. **`SecondaryMarket` Atomic Settlement:** Executes delivery-versus-payment transfers by validating both parties' KYC status, verifying the buyer's EIP-712 `ShareTransferAgreement` against the campaign's `legalDocCid`, calling `InvestmentShares.safeTransferFrom`, and crediting pull-withdrawable ETH proceeds to the seller.

---

## Smart Contracts Reference

Each Solidity file in `code-base/contracts/` has a single, bounded responsibility to enforce financial isolation, minimize attack surfaces, and keep audit boundaries explicit.

### Core Protocol Contracts (`v1`)

1. **[`IdentityRegistry.sol`](code-base/contracts/core/IdentityRegistry.sol)**
   - **Utility:** Acts as the protocol's single source of truth for identity verification, business roles, and asymmetric encryption public keys.
   - **Responsibilities:** Manages the five-state KYC lifecycle (`NONE`, `PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), enforces uniqueness of salted civil identity hashes (preventing Sybil accounts without exposing plaintext personal data on-chain), assigns OpenZeppelin `AccessControl` roles (`NOTARY_ROLE`, `ISSUER_ROLE`, `INVESTOR_ROLE`), and stores each user's RSA-OAEP public key so authorized parties can wrap IPFS document keys for them.

2. **[`CampaignFactory.sol`](code-base/contracts/core/CampaignFactory.sol)**
   - **Utility:** Serves as the entry point for creating new crowdfunding campaigns and indexing them for the dApp catalog.
   - **Responsibilities:** Verifies that the caller holds an active verified `ISSUER_ROLE` and designates a valid notary, checks immutable financial grid invariants (funding goal, hard cap, share price divisibility, minimum 5% issuer deposit, strictly monotonic milestone deadlines, and milestone percentages summing to 10,000 basis points), deploys a financially isolated `InvestmentCampaign` instance, and registers the new campaign automatically on both `InvestmentShares` and `SecondaryMarket`.

3. **[`InvestmentCampaign.sol`](code-base/contracts/core/InvestmentCampaign.sol)**
   - **Utility:** Implements the self-contained escrow, legal consent, milestone governance, default liquidation, and `O(1)` revenue distribution engine for a single notarized project.
   - **Responsibilities:** Enforces the six-state campaign automaton (`Active`, `Echouee`, `EnExecution`, `EnLitige`, `EnDefaut`, `Cloturee`), verifies EIP-712 `InvestmentConsent` signatures (with anti-replay nonces and CID binding), separates ETH into three internal ledgers (`principalEscrow`, `issuerDepositBalance`, `revenueEscrow`), runs share-weighted milestone voting and dispute arbitration with issuer deposit slashing on default, distributes operating revenue via ERC-2222 `O(1)` accounting, and stores per-investor wrapped AES keys (`grantDocumentAccess`) without mutating `legalDocCid`.

4. **[`InvestmentShares.sol`](code-base/contracts/core/InvestmentShares.sol)**
   - **Utility:** Tokenizes investor ownership across every campaign inside a single KYC-gated `ERC-1155` contract (`tokenId = campaignId`).
   - **Responsibilities:** Mints and burns shares strictly on behalf of the registered `InvestmentCampaign`, enables single-call multi-project portfolio queries (`balanceOfBatch`), overrides `_update` to block any transfer involving a non-verified address or an active voting transfer lock, and notifies the campaign via `onSharesTransfer` so ERC-2222 dividend corrections stay synchronized on every transfer.

5. **[`SecondaryMarket.sol`](code-base/contracts/core/SecondaryMarket.sol)**
   - **Utility:** Provides a regulated peer-to-peer secondary market so investors can exit illiquid projects before closure without breaking legal compliance.
   - **Responsibilities:** Allows verified shareholders to list ERC-1155 shares at a fixed ETH price, validates buyer KYC status and an EIP-712 `ShareTransferAgreement` signature referencing the campaign's `legalDocCid`, executes an atomic delivery-versus-payment swap via `InvestmentShares.safeTransferFrom`, and credits seller ETH proceeds to a pull-withdrawable balance (`withdrawProceeds`) protected against reentrancy.

### Shared Interfaces

6. **[`IIdentityRegistry.sol`](code-base/contracts/interfaces/IIdentityRegistry.sol)**
   - **Utility:** Defines the canonical KYC status enum, identity record struct, and read-only authorization interface (`isVerified`, `isAuthorizedIssuer`, `isNotary`, `getIdentity`) consumed by `CampaignFactory`, `InvestmentCampaign`, `InvestmentShares`, and `SecondaryMarket`.

7. **[`IInvestmentCampaign.sol`](code-base/contracts/interfaces/IInvestmentCampaign.sol)**
   - **Utility:** Declares the shared `CampaignState` and `MilestoneStatus` enums, campaign creation structs (`CampaignParams`, `MilestoneInput`), and inter-contract hooks (`onSharesTransfer`, `legalDocCid`, `state`, `isTransferLocked`) used by `CampaignFactory`, `InvestmentShares`, and `SecondaryMarket`.

8. **[`IInvestmentShares.sol`](code-base/contracts/interfaces/IInvestmentShares.sol)**
   - **Utility:** Exposes the campaign registration, minting, burning, and balance-query interface bridging `CampaignFactory` and `InvestmentCampaign` to the `InvestmentShares` ERC-1155 contract.

### Security Testing Harness

9. **[`ReentrancyAttacker.sol`](code-base/contracts/mocks/ReentrancyAttacker.sol)**
   - **Utility:** Offensive mock contract (implementing `IERC1155Receiver` and `IERC1271` so it can participate as a verified smart contract investor) used exclusively in `test/security/ReentrancyAttack.test.ts` to empirically prove that reentrancy attempts against `refund()`, `claimRevenue()`, `claimDefaultRefund()`, `SecondaryMarket.withdrawProceeds()`, and `onERC1155Received` callbacks are blocked.

---

## Implementation Overview

The smart contract suite enforces seven core financial, cryptographic, and security invariants directly in Solidity `0.8.24` with OpenZeppelin Contracts v5.

### Campaign State Machine

Each `InvestmentCampaign` operates as a deterministic six-state automaton that prevents invalid transitions such as premature withdrawals, double refunds, or tranche releases during a dispute:

- **`Active`:** Accepts EIP-712 signed investments until `deadline` or `hardCap`. Finalization transitions to `Echouee` if `totalRaised < fundingGoal` after `deadline`, or to `EnExecution` if the goal is met.
- **`Echouee`:** Enables individual pull refunds (`refund()`) for subscribers and deposit recovery (`withdrawIssuerDeposit()`) for the issuer.
- **`EnExecution`:** Mints ERC-1155 shares (`initialTotalShares = totalRaised / sharePrice`), runs sequential milestone proof submissions and share-weighted votes, allows revenue distribution (`distributeRevenue()`), and permits secondary market transfers.
- **`EnLitige`:** Entered via `initiateDispute()` if the active milestone misses its deadline or is rejected twice; freezes all issuer tranche withdrawals pending notary arbitration (`resolveDispute()`) or a 66.67% investor supermajority default vote (`voteConfirmDefault()`) after a grace period.
- **`EnDefaut`:** Slashes the issuer deposit into `defaultRefundPool = principalEscrow + issuerDepositBalance`, disables secondary transfers, and lets shareholders burn their shares via `claimDefaultRefund()` for a pro rata payout while preserving previously accrued operating dividends.
- **`Cloturee`:** Reached when the final milestone tranche is paid and `principalEscrow == 0`; unlocks `withdrawIssuerDeposit()` while keeping operating revenue distribution and secondary trading active indefinitely.

### EIP-712 Typed Consent

Subscriptions (`InvestmentCampaign.invest`) and secondary purchases (`SecondaryMarket.buyShares`) verify ECDSA signatures recovered via OpenZeppelin `EIP712` and `ECDSA`:

- Each campaign defines a unique domain separator binding `name` (`"NotarizedCrowdfundingCampaign"`), `version` (`"1"`), `chainId`, and `verifyingContract`.
- Signed payloads bind `campaignId`, investor address, `keccak256(bytes(signedLegalCid))`, ETH amount, a monotonically increasing per-user nonce (`Nonces`), and a `sigDeadline`, preventing cross-campaign replay, cross-chain replay, signature malleability, and CID substitution.

### Constant-Time `O(1)` Dividends (ERC-2222)

To distribute operating revenues without looping over holders, `InvestmentCampaign` tracks a fixed-point accumulator scaled by `MAGNITUDE = 2^128`:

- `distributeRevenue()` updates `magnifiedDividendPerShare += (msg.value * MAGNITUDE) / initialTotalShares` in `O(1)` gas.
- On every share movement of `value` units in `InvestmentShares._update`, `onSharesTransfer` adjusts signed corrections (`_magnifiedDividendCorrections[from] += int256(M * value)` and `_magnifiedDividendCorrections[to] -= int256(M * value)`).
- A seller retains 100% of unclaimed dividends earned prior to the sale without forced claiming, while the buyer accrues only dividends distributed after the transfer. `claimRevenue()` settles all accumulated distributions in a single `O(1)` transaction.

### Tri-Compartment Accounting and Anti-Reentrancy Defense-in-Depth

No financial calculation relies on `address(this).balance`. Each campaign isolates funds into three explicit internal ledgers (`principalEscrow`, `issuerDepositBalance`, and `revenueEscrow`) so forced ETH transfers (such as `selfdestruct` or coinbase rewards) cannot distort milestone tranches, refunds, or dividend ratios.

All outgoing ETH and token transfers apply four cumulative barriers:

1. Strict **Checks-Effects-Interactions (CEI)** ordering before any external `.call{value: ...}("")`.
2. OpenZeppelin **`ReentrancyGuard` (`nonReentrant`)** protecting against both direct and cross-function reentrancy.
3. Universal **Pull-over-Push** withdrawals (`refund`, `withdrawMilestone`, `withdrawIssuerDeposit`, `claimDefaultRefund`, `claimRevenue`, `SecondaryMarket.withdrawProceeds`).
4. Empirical offensive verification via `contracts/mocks/ReentrancyAttacker.sol` and `test/security/ReentrancyAttack.test.ts` targeting `refund()`, `claimRevenue()`, and `onERC1155Received` callbacks.

### Hybrid Client-Side IPFS Encryption

Because any IPFS file is retrievable by anyone holding its CID, confidential legal files (investment deed, property title, financing plan) are encrypted client-side using the browser's W3C Web Crypto API before upload to the local Kubo node:

- Each document is encrypted with an ephemeral 256-bit `AES-256-GCM` Data Encryption Key (DEK), a unique 96-bit random IV, a 128-bit authentication tag, and Additional Authenticated Data (AAD) binding the issuer address and document identifier.
- The DEK is wrapped individually via `RSA-OAEP-2048` (`SHA-256`) using each authorized party's public key from `IdentityRegistry`.
- To preserve CID immutability when new verified investors request document access after campaign creation, `legalDocCid` references only the immutable encrypted bundle (with initial issuer and notary wrapped keys), while investor-specific wrapped keys are stored on-chain via `grantDocumentAccess(investor, wrappedKey)`.

---

## Technical Choices and Trade-offs

Every architectural decision balances security, gas predictability, auditability, legal clarity, and 100% offline local reproducibility.

| Design Area | Chosen Approach | Alternatives Evaluated | Rationale and Trade-offs |
| :--- | :--- | :--- | :--- |
| **Campaign Instantiation** | `CampaignFactory` deploying dedicated `InvestmentCampaign` instances | Monolithic contract; EIP-1167 Minimal Proxies (Clones) | Dedicated instances isolate escrow balances per project, allow native `immutable` parameters (3 gas reads instead of `SLOAD`), and assign one contract address and EIP-712 domain per notarial deed. Higher one-time deployment gas is acceptable for high-value campaigns compared to the shared-treasury risk of a monolith or `Initializable` complexity of clones. |
| **Share Tokenization** | Singleton KYC-gated `ERC-1155` (`InvestmentShares`) | Per-campaign `ERC-20`; `ERC-721` NFTs; full `ERC-3643` | One contract serves all campaigns (`tokenId = campaignId`), supports native fractional transfers and `balanceOfBatch` portfolio reads, and centralizes KYC enforcement in `_update`. Avoids per-campaign token deployment overhead (`ERC-20`), indivisibility issues (`ERC-721`), and multi-contract ONCHAINID complexity (`ERC-3643`). |
| **Revenue Distribution** | `ERC-2222` `O(1)` magnified dividend pull model | On-chain push loops; checkpoint snapshots; off-chain Merkle distributor | Guarantees `O(1)` gas for both `distributeRevenue()` and `claimRevenue()` even after dozens of distributions, with zero off-chain trust. Push loops risk block-gas DoS and ETH-rejection griefing; snapshots scale linearly with unclaimed epochs; Merkle trees introduce an off-chain root calculation trust assumption. |
| **Document Confidentiality** | Browser Web Crypto API (`AES-256-GCM` + `RSA-OAEP`) + local IPFS Kubo | Lit Protocol / threshold MPC; centralized S3 / Pinata | Runs 100% offline with zero external API keys or unstable testnet dependencies while preserving deterministic `CIDv1` content-addressing integrity. Trades automated threshold decryption for an explicit `grantDocumentAccess` step by the issuer or notary. |
| **Identity Management** | On-chain salted-hash `IdentityRegistry` (`AccessControl`) | Zero-Knowledge KYC (ZK-KYC); plaintext on-chain KYC | Satisfies data minimization (compatible with Moroccan Law 09-08 and GDPR) with `O(1)` `SLOAD` checks during ERC-1155 transfers. Avoids the roughly 220k-300k gas verification cost and circuit complexity of Groth16 ZK-KYC while preventing rainbow-table reversal through a 256-bit notary salt. |
| **Legal Consent Proof** | `EIP-712` typed structured data (`eth_signTypedData_v4`) | `EIP-191` `personal_sign`; plain transaction calls | Displays human-readable fields (`campaignId`, `legalDocCid`, amount, nonce, deadline) in MetaMask and provides standardized domain-separated replay protection, matching the evidentiary rigor of a signed notarial instrument. |
| **Settlement Currency** | Native ETH (`msg.value`) | ERC-20 stablecoins (USDC / DAI) | Matches the project specification (10 ETH and 50 ETH campaigns), delivers single-transaction UX without `approve` friction, and directly exercises native ETH `.call{value}` reentrancy defenses. Trades fiat price stability for direct specification alignment. |
| **Contract Mutability** | Immutable `InvestmentCampaign` + v2 `ActAmendment` chain | Upgradeable proxies (UUPS / Transparent Proxy) | Prevents post-funding rug-pulls by administrators or issuers and aligns with notarial contract law where signed financial terms cannot be silently rewritten. Legal updates append versioned amendments instead of mutating bytecode. |
| **Tooling and EVM Target** | Hardhat + TypeScript + `evmVersion: "shanghai"` | Foundry; Truffle / Ganache | Unifies Solidity compilation, TypeChain `ethers-v6` typings, EIP-712 test fixtures, and time manipulation (`time.increaseTo`) in TypeScript. Pinning `evmVersion: "shanghai"` avoids Cancun opcodes (`MCOPY`, `TSTORE`) for backward compatibility with local evaluation nodes such as Ganache. |

---

## Technology Stack

The smart contract workspace (`code-base/`) and off-chain layers use the following verified technologies and versions:

| Category | Technology | Purpose |
| :--- | :--- | :--- |
| **Smart Contracts** | Solidity `0.8.24` (`evmVersion: "shanghai"`, `viaIR: true`, optimizer `200` runs) | On-chain escrow, KYC, ERC-1155 shares, milestones, dividends, and secondary market |
| **Security Primitives** | `@openzeppelin/contracts` `5.1.0` (pinned for Shanghai compatibility) | Audited `AccessControl`, `ERC1155Supply`, `ReentrancyGuard`, `EIP712`, `ECDSA`, `Nonces` |
| **Blockchain Framework** | Hardhat `^2.22.17` + `@nomicfoundation/hardhat-toolbox` `^5.0.0` | Compilation, local EVM (`31337`) and Sepolia (`11155111`) deployment, TypeChain (`ethers-v6`), and test runner |
| **Language & Runtime** | TypeScript `^5.6.3`, `ts-node` `^10.9.2`, Node.js (`@types/node` `^22.10.0`) | Strict typing for deployment scripts, fixtures, and automated tests |
| **Testing Suite** | Mocha (`@types/mocha` `^10.0.9`) + Chai (`@types/chai` `^4.3.20`) | Unit, security/reentrancy, and end-to-end integration test suites (53 tests) |
| **Decentralized Storage** | Pinata Cloud IPFS (`pinJSONToIPFS` + Gateway) with optional local IPFS Kubo fallback | Content-addressed pinning (`CIDv1`) for public manifests and AES-256-GCM encrypted legal bundles |
| **Client Cryptography** | W3C Web Crypto API (`window.crypto.subtle`) + `IndexedDB` | Browser-native `AES-256-GCM`, `RSA-OAEP-2048`, `PBKDF2`, and `SHA-256` verification |
| **Frontend Stack** | React 18, TypeScript, Vite 6, Tailwind CSS v4, `web3.js v4`, `jsPDF`, MetaMask | Multi-role ActeChain dApp (9 pages), local time simulation drawer, PDF/QR certificate generator, and `/verify` |

---

## Repository Structure

The repository separates engineering documentation from the Hardhat smart contract codebase:

```text
Final-Project/
├── code-base/                          # Hardhat TypeScript workspace for smart contracts
│   ├── contracts/
│   │   ├── core/                       # v1 core contracts (IdentityRegistry, CampaignFactory, InvestmentCampaign, InvestmentShares, SecondaryMarket)
│   │   ├── interfaces/                 # Shared Solidity interfaces (IIdentityRegistry, IInvestmentCampaign, IInvestmentShares)
│   │   ├── v2/                         # v2 governance extensions (NotaryMultisig, ActAmendment)
│   │   └── mocks/                      # Offensive test contracts (ReentrancyAttacker)
│   ├── frontend/                       # React 18 + Vite + TypeScript + web3.js v4 dApp (ActeChain)
│   │   ├── src/
│   │   │   ├── abi/                    # Synced contract JSON ABIs
│   │   │   ├── components/             # AppShell, RoleGuard, EncryptedDocumentViewer, MilestoneTimeline, LocalTimeDevTools
│   │   │   ├── config/                 # deployments.local.json, deployments.sepolia.json, error decoder
│   │   │   ├── contexts/               # Web3WalletContext, IdentityAndKeysContext
│   │   │   ├── pages/                  # 9 multi-role pages (Catalogue, Detail, Onboarding, Issuer, Portfolio, Market, Notary, Verify)
│   │   │   └── services/               # Web Crypto AES/RSA, Pinata/Kubo IPFS, EIP-712, PDF/QR certificate
│   │   └── .env.example                # Network (local/sepolia) and Pinata JWT/gateway template
│   ├── scripts/                        # Local/Sepolia deployment, ABI sync, and IPFS CORS scripts
│   ├── test/
│   │   ├── unit/                       # Per-contract unit tests and ERC-2222 math invariants
│   │   ├── security/                   # Reentrancy and forced-ETH resilience tests
│   │   └── integration/                # End-to-end lifecycle scenarios (Riad de Fes 50 ETH)
│   ├── .env.example                    # Optional Sepolia RPC, deployer key, and Etherscan key template
│   ├── hardhat.config.ts               # Solidity 0.8.24, EVM shanghai, localhost & sepolia networks, TypeChain
│   ├── package.json                    # Dependencies and npm workflow scripts
│   └── tsconfig.json                   # TypeScript compiler configuration
├── docs/
│   ├── analyse.md                      # Functional, business, and traceability analysis (French)
│   ├── analysis.en.md                  # Functional, business, and traceability analysis (English)
│   ├── conception.md                   # Detailed technical architecture, math proofs, and trade-offs (French)
│   └── design.en.md                    # Detailed technical architecture, math proofs, and trade-offs (English)
├── Projet_Financement_participatif.pdf # Original academic project specification
├── start.sh                            # One-command local Hardhat + deploy + Vite dev stack launcher
├── README.md                           # Project overview, architecture, and usage guide (English)
└── README.fr.md                        # Project overview, architecture, and usage guide (French)
```

---

## Installation

### Prerequisites

- Node.js 20 or higher and `npm`
- Git
- Optional for off-chain document storage demonstrations: local IPFS Kubo daemon (`ipfs`)

### Setup

Clone the repository and install the smart contract workspace dependencies:

```bash
git clone https://github.com/ind4x/notarial-crowdfunding.git
cd notarial-crowdfunding/code-base
npm install
```

---

## Quick Start

Run the following commands from `code-base/` to compile the contracts, start a local Hardhat node, and deploy the protocol locally.

### 1. Compile Smart Contracts and Generate TypeChain Types

Compile all Solidity contracts with `evmVersion: "shanghai"` and generate `ethers-v6` TypeChain bindings:

```bash
npm run compile
```

### 2. Run Static Type Checking

Verify TypeScript types across scripts and test suites without emitting build files:

```bash
npm run typecheck
```

### 3. Start the Local Hardhat Network

Launch a persistent local EVM JSON-RPC node on `http://127.0.0.1:8545` (`chainId: 31337`):

```bash
npm run node
```

### 4. Deploy the Protocol Locally

In a separate terminal inside `code-base/`, deploy the contract suite to the running local node (automatically updating `frontend/src/config/deployments.local.json`):

```bash
npm run deploy:local
```

### 5. Configure Pinata IPFS and Start the Frontend

Copy `code-base/frontend/.env.example` to `code-base/frontend/.env.local`, set `VITE_PINATA_JWT` (and optionally `VITE_PINATA_GATEWAY`), then start the React dApp:

```bash
cd frontend
npm install
npm run dev
```

Alternatively, launch the entire local stack (Hardhat node + local deployment + Vite frontend) in a single command from the repository root:

```bash
./start.sh
```

> For Sepolia testnet deployment, copy `code-base/.env.example` to `code-base/.env`, fill in `SEPOLIA_RPC_URL` and `DEPLOYER_PRIVATE_KEY`, run `npm run deploy:sepolia` in `code-base/`, and set `VITE_NETWORK=sepolia` in `code-base/frontend/.env.local`.

---

## Verification & Testing

Execute the automated Hardhat test suites from `code-base/` to verify contract behavior, ERC-2222 dividend invariants, reentrancy defenses, and full campaign lifecycles.

Run the complete test suite:

```bash
npm run test
```

Run targeted suites individually:

```bash
npm run test:unit
npm run test:security
npm run test:integration
```

---

## Documentation

Detailed engineering specifications are maintained in both English and French in the `docs/` directory:

- **Functional and Business Analysis:** [English](docs/analysis.en.md) | [Français](docs/analyse.md) — Project scope, hybrid justification combining Idea 1 and Idea 2, actors, state machine, v1/v2 prioritization, and requirement traceability matrix.
- **Technical Design Specification:** [English](docs/design.en.md) | [Français](docs/conception.md) — Complete Solidity contract specifications, ERC-2222 mathematical proofs, Mermaid sequence diagrams, AES-256-GCM / RSA-OAEP IPFS protocol, threat model, comparative architectural trade-offs, and defense demonstration script.

---

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

## Author

- **Author:** Youssef Fellah ([ind4x_](https://github.com/ind4x))
- **Author:** Meryem El Fellah ([meryem-el-fellah](https://github.com/meryem-el-fellah))
- **Institution:** Universite Mundiapolis, Engineering Cycle

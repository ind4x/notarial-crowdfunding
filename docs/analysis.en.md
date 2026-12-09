# Project Analysis: Hybrid Crowdfunding Platform with Notarized Deed Value

Languages: **English** | [Français](analyse.md)

This document presents the functional, business, technical, and security analysis of **Project 2 (Blockchain Module — Mundiapolis University, Computer Engineering Track)**, based on the project specification [Projet_Financement_participatif.pdf](../Projet_Financement_participatif.pdf). It explicitly distinguishes **facts from the specification** from the **architectural choices and advanced mechanisms** selected to build a complete hybrid platform.

## Context and Scope of the Specification

The specification proposes two topics centered on a decentralized crowdfunding application (dApp) on Ethereum. Both ideas rely on the same core financial mechanism (immutable target and deadline, ETH escrow, withdrawal on success, individual refund on failure), while addressing complementary use cases and risks.

### Factual Summary of the Two Ideas in the Specification

The table below summarizes the elements required or described in the PDF for each idea.

| Criterion | Idea 1: Classic Crowdfunding | Idea 2: Contract with Notarized Deed Value |
| :--- | :--- | :--- |
| **Illustrative use case** | Idriss raises 10 ETH to fund the development of a new cryptocurrency. | Youssef and Meryem raise 50 ETH to convert a riad in the medina of Fez into a guesthouse. |
| **Replaced intermediary** | Traditional crowdfunding platform (fees, escrow, payout). | Notary (deed drafting, signature verification, safekeeping). |
| **Off-chain documents** | Not mentioned. | Legal dossier (investment agreement, property title deed, financing plan) on IPFS, with CID anchored on-chain. |
| **Investor counterpart** | Unspecified. | Recognized share of the project (e.g., fractional share of the riad) recorded on the blockchain. |
| **Open issues to resolve** | 1. Security (reentrancy attack).<br>2. Trust (guarantee of project execution after fundraising). | 1. Identity (link between Ethereum address and civil identity).<br>2. Confidentiality (public access to IPFS files via their CID). |

### Justification for the Hybrid Approach

Rather than addressing a single idea in isolation, the chosen approach is a **hybrid architecture**: a multi-campaign crowdfunding platform with notarized deed value, natively integrating the security defenses and trust mechanisms of Idea 1 alongside the IPFS anchoring, identity management, and confidentiality of Idea 2.

This choice reflects a technical reality: a notarized contract handling 50 ETH (Idea 2) is exposed to the exact same reentrancy attacks and post-fundraising abandonment risk as Idea 1. Addressing all four open issues within a single coherent system covers both the Fez riad use case and a technology or crypto project, while demonstrating comprehensive mastery of Web3 business logic.

## Actors and System Lifecycle

The platform is not limited to an isolated contract: it manages multiple campaigns, multiple user profiles, and a complete lifecycle spanning identity verification through ongoing operation of the funded project.

### Actors and Roles

The system distinguishes four explicit roles managed on-chain via access control:

- **Visitor (unverified)**: can browse the public campaign catalog and verify deed certificates, but cannot access confidential legal dossiers, invest, or create a campaign.
- **Verified Project Issuer** (e.g., Youssef and Meryem, or Idriss): uploads the public dossier and encrypted legal dossier to IPFS, locks a personal security bond, creates the campaign, submits milestone proofs, withdraws approved tranches, and distributes operating revenues.
- **Verified Investor** (e.g., Salma, Omar, Karim, Nadia): decrypts and verifies the legal dossier via its CID, signs consent (EIP-712), invests in ETH, receives tokenized shares, votes on milestones and amendments, collects revenues, and can sell shares on the secondary market or reclaim their contribution in case of failure/default.
- **Notary / College of Notaries (Verifier)**: verifies off-chain identity and manages account KYC status (`PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), validates critical deeds, and arbitrates disputes.

### Campaign State Machine

The lifecycle of a campaign is strictly governed by a state machine across six states—`Active`, `Echouee` (Failed), `EnExecution` (In Execution), `EnLitige` (In Dispute), `EnDefaut` (In Default), and `Cloturee` (Closed)—to prevent any inconsistent transition (withdrawal before deadline, double refund, release of funds during a dispute).

```mermaid
stateDiagram-v2
    [*] --> Active : Creation + Issuer Bond + IPFS CID
    Active --> Active : invest() [KYC + EIP-712 + now < deadline]
    Active --> Echouee : now >= deadline AND raised < target
    Active --> EnExecution : now >= deadline AND raised >= target (ERC-1155 mint)
    EnExecution --> EnExecution : Milestone approval / Tranche withdrawals / Revenue distribution
    EnExecution --> EnLitige : Milestone expired or rejected twice (initiateDispute())
    EnLitige --> EnExecution : Arbitration in favor of issuer
    EnLitige --> EnDefaut : Arbitration or supermajority (remaining funds + bond refundable)
    EnExecution --> Cloturee : All milestones approved and paid
    Echouee --> Echouee : Individual refund() (Pull-over-Push)
    EnDefaut --> EnDefaut : claimDefaultRefund() pro rata to shares
```

## Hybrid Core: Principles and Business Value

The core of the project relies on four complementary smart contracts and an encrypted IPFS layer. Each component directly addresses the four open issues from the specification.

### 1. Account and Identity Management (`IdentityRegistry`)

**Principle:** An on-chain registry built on OpenZeppelin `AccessControl` manages each account's lifecycle (`NONE -> PENDING -> VERIFIED -> SUSPENDED / REVOKED`), business role (`ISSUER`, `INVESTOR`, `NOTARY`), public encryption key, and a **salted identity attestation hash**. No plaintext personal data (name, national ID, supporting documents) is ever written to the blockchain.

**Why it matters:**
- Solves the **identity** problem of Idea 2 while upholding the data minimization principle (conceptual compatibility with Morocco's Law 09-08 and GDPR: no immutable personal data on a public ledger).
- Introduces genuine multi-account management in the dApp: the interface dynamically adapts permissions and views based on the active MetaMask account.

### 2. Multi-Campaign Platform (`CampaignFactory`) and EIP-712 Consent

**Principle:** A contract factory (`CampaignFactory`) deploys an isolated `InvestmentCampaign` instance per project, guaranteeing financial isolation between campaigns (a vulnerability or dispute on one project never affects another project's funds). On every investment, the investor signs a typed **EIP-712** message containing `(campaignId, legalDocCid, amount, nonce)`, verified on-chain before accepting ETH.

**Why it matters:**
- Isolation via dedicated contracts is an industry best practice in decentralized finance.
- A human-readable EIP-712 signature in MetaMask creates explicit cryptographic proof that the investor consented to the exact terms of the document identified by `legalDocCid`, reproducing the legal significance of signing before a notary.

### 3. Regulated Share Tokenization (`InvestmentShares` as ERC-1155)

**Principle:** Upon campaign success, a global ERC-1155 contract mints shares (`tokenId = campaignId`) proportional to each investor's contribution. The internal `_update` function is overridden to forbid any share transfer to an address that is not `VERIFIED` in `IdentityRegistry`.

**Why it matters:**
- Using a single multi-project ERC-1155 rather than one ERC-20 per campaign significantly lowers deployment gas costs and simplifies investor portfolio aggregation.
- Transfer-level KYC enforcement mirrors the principle of regulated *Security Tokens* (ERC-3643 standard): a share of a notarized deed cannot circulate to an anonymous third party.

### 4. Dual IPFS Dossier and Cryptographic Confidentiality

**Principle:** Project documents are split into two distinct sets on IPFS (local Kubo node):
- **Public dossier** (plaintext JSON): title, description, funding target, milestone schedule. Enables open campaign discovery.
- **Confidential legal dossier** (investment agreement, property title deed, financing plan): **encrypted client-side with AES-256-GCM** (Web Crypto API) before uploading to IPFS. The dossier's AES key is then encrypted individually with the public key of each authorized account (issuer, notary, `VERIFIED` investors who requested access).

**Why it matters:**
- Directly solves the structural IPFS limitation raised in the PDF (any IPFS file is readable by anyone who knows its CID).
- Preserves CID-based integrity verification: even when encrypted, the file has a deterministic CID anchored in the smart contract, proving that no document was altered after publication.

### 5. Anti-Reentrancy Security and Financial Resilience

**Principle:** All outgoing ETH transfers (milestone withdrawal, refund, dividends) simultaneously apply:
- The **Checks-Effects-Interactions (CEI)** pattern (updating state before any external call).
- OpenZeppelin's **`ReentrancyGuard`** modifier (`nonReentrant`).
- The **Pull-over-Push** pattern (each user withdraws their own funds; no payout loops).
- Explicit internal accounting independent of `address(this).balance` (protection against forced ETH transfers).

**Why it matters:**
- Rigorously addresses the first open issue of Idea 1.
- Will be demonstrated empirically via a **dedicated attacker contract (`ReentrancyAttacker.sol`)** integrated into the automated Hardhat test suite, proving that the attack fails against the protected contract.

### 6. Post-Fundraising Governance via Milestones

**Principle:** Even when the funding target is reached, the issuer does not withdraw 100% of the funds immediately. The raised capital is divided into tranches defined at creation (e.g., 40% acquisition, 35% renovation, 25% furnishing). To unlock a tranche, the issuer submits supporting proof on IPFS (invoice, inspection report, progress update); investors vote in proportion to their ERC-1155 shares (quorum + majority) to release the payout.

**Why it matters:**
- Solves the **trust** problem of Idea 1: the smart contract governs not only fundraising, but also phased project execution.
- Aligns incentives between the issuer and investors by capping maximum exposure in the event of failure.

## Advanced Building Blocks and Integrated Innovations

To go beyond basic crowdfunding and model the full economic and legal lifecycle of an asset funded by notarized deed, six advanced mechanisms complement the hybrid core.

### 1. Constant-Time $O(1)$ On-Chain Revenue Distribution

**Principle:** Once the project is funded and operating (for example, nightly bookings of the riad converted into a guesthouse), the issuer can deposit ETH revenues into the contract (`distributeRevenue()`). The contract maintains a cumulative dividend-per-share accumulator (`magnifiedDividendPerShare`, inspired by ERC-2222) and a per-address correction updated on every ERC-1155 share transfer. Each holder claims their exact share via `claimRevenue()` in constant $O(1)$ time.

**Why it matters:**
- **Business value:** Closes the complete economic lifecycle. Holding a recognized share of a riad becomes economically tangible through proportional revenue payouts.
- **Technical value:** Avoids iterating over the investor list (which would exceed the *block gas limit* at scale) and cleanly handles mid-stream share transfers without double-claiming.

### 2. Regulated P2P Secondary Market (Notarized Share Transfer)

**Principle:** An integrated `SecondaryMarket` contract allows an investor to list all or part of their ERC-1155 shares for sale at a fixed ETH price (*atomic swap*: simultaneous, trustless exchange of shares and ETH). The smart contract accepts the purchase only if the buyer is `VERIFIED` in `IdentityRegistry` and signs an EIP-712 addendum referencing the CID of the original deed.

**Why it matters:**
- **Business value:** Real estate and crowdfunding are traditionally illiquid. This module enables an investor to exit before project completion while preserving the legal compliance of the transfer.
- **Technical value:** Concretely demonstrates the utility of ERC-1155 tokenization combined with on-chain KYC and synchronized dividend rights.

### 3. Issuer Security Bond (*Skin-in-the-Game*) and Default Procedure

**Principle:** At campaign creation, the issuer locks a personal ETH security bond (e.g., 5% to 10% of the target) in the contract. If a milestone expires without valid proof or is rejected twice by investors, any investor can open a dispute (`initiateDispute()`). If a supermajority of investors (or notary arbitration) confirms the default, the campaign transitions to `EnDefaut`: unreleased tranches **along with the issuer's bond** become refundable pro rata to investors via *Pull-over-Push*.

**Why it matters:**
- **Business value:** Addresses the critical edge case often ignored by crowdfunding dApps: what happens if the issuer disappears after collecting the first tranche? The bond creates a real economic penalty for abandonment (*skin-in-the-game*).
- **Technical value:** Introduces *slashing* logic (programmable financial penalty) and on-chain crisis management.

### 4. College of Notaries (M-of-N Multisig) for Critical Deeds

**Principle:** Rather than entrusting administrative privileges to a single Ethereum address (single point of failure), critical decisions—default dispute arbitration, KYC account revocation, amendment ratification—require approval from $M$ out of $N$ notaries (e.g., 2 of 3 signatures) via an on-chain proposal/approval contract.

**Why it matters:**
- **Business and legal value:** Reduces the risk of corruption or private key loss by a single notary, consistent with blockchain decentralization principles.
- **Technical value:** Implements a native multisig mechanism directly integrated with `AccessControl` roles.

### 5. Versioned Deeds on IPFS (Immutable Amendment Chain)

**Principle:** A real-world project may require adjustments (revised renovation quote, schedule update). The contract maintains a linked list of amendments (`ActAmendment { cid, previousCid, proposer, approvals, ratified }`). A new amendment uploaded to IPFS never overwrites the original deed: it links to it via its previous hash and takes effect only after majority investor vote and notary validation.

**Why it matters:**
- **Business value:** Reflects real notarial practice (an authentic deed is never erased; it is supplemented by a dated, signed addendum).
- **Technical value:** Creates an immutable document *audit trail* combining on-chain cryptographic chaining with content-addressed storage on IPFS.

### 6. Verifiable Notarized Deed Certificate (PDF + `/verify` Page)

**Principle:** From the web interface, an investor can generate a PDF certificate attesting their participation (campaign ID, address, ERC-1155 share count, deed CID, investment transaction hash). The PDF embeds a QR code pointing to a public `/verify` route in the dApp, which queries the blockchain directly to verify document authenticity and confirm whether the investor still holds their shares (or sold them on the secondary market).

**Why it matters:**
- **Business value:** Bridges the blockchain and the physical/administrative world with an offline-usable document that remains instantly verifiable on-chain.
- **Demo value:** Provides a concrete, readable, and immediately understandable deliverable during a defense presentation.

### Recommended Prioritization (v1 vs v2)

To keep complexity under control and guarantee tested, working code without scope creep, implementation is structured in two tiers:

| Tier | Included Components | Objective |
| :--- | :--- | :--- |
| **v1 (Complete Deliverable Baseline)** | Hybrid core (`IdentityRegistry`, `CampaignFactory`, `InvestmentCampaign`, `InvestmentShares` ERC-1155, encrypted dual IPFS dossier, EIP-712, milestones, anti-reentrancy + attack test) + **$O(1)$ Revenue Distribution** + **Security Bond & Default Procedure** + **P2P Secondary Market** + **PDF Certificate & `/verify`**. | Deliver a complete, secure, end-to-end demonstrable platform. |
| **v2 (Advanced Governance Extensions)** | **M-of-N Multisig College of Notaries** + **Versioned IPFS Amendment Chain**. | Strengthen notarial decentralization and legal traceability if schedule permits after full v1 validation. |

## Traceability Matrix with the Specification

The table below verifies that every factual requirement and open issue from the PDF is covered by the chosen architecture.

| Requirement / Open Issue from PDF | Source | Response in the Hybrid Platform |
| :--- | :--- | :--- |
| Immutable target and deadline | Ideas 1 and 2 | `immutable` / creation-time fixed variables in `InvestmentCampaign`. |
| ETH escrow + withdrawal or refund | Ideas 1 and 2 | Strict state machine + milestone-based withdrawal on success + individual `refund()` on failure. |
| Transparency of amounts and shares | Ideas 1 and 2 | Public on-chain reads + ERC-1155 balances + indexed event history. |
| Security / reentrancy attack | Idea 1 (open issue) | CEI + `ReentrancyGuard` + Pull-over-Push + `ReentrancyAttacker.sol` attack test. |
| Post-fundraising trust | Idea 1 (open issue) | Milestones with IPFS proofs and weighted voting + issuer bond + default procedure. |
| Dossier on IPFS + CID verification | Idea 2 | Dual IPFS dossier (local Kubo), CID anchored on-chain, client verification, and EIP-712 signature. |
| Recognized shares of the project | Idea 2 | KYC-gated ERC-1155 tokens + $O(1)$ on-chain dividends + secondary market + PDF certificate. |
| Identity of signatories | Idea 2 (open issue) | `IdentityRegistry` (on-chain KYC via salted hash + roles + EIP-712 signatures). |
| Confidentiality of the IPFS dossier | Idea 2 (open issue) | Client-side AES-256-GCM encryption + asymmetric key distribution to `VERIFIED` accounts. |

## Technology Stack, Constraints, and Risks

The technical choices below prioritize local reproducibility (fully offline operation during the defense) and automated testability.

### Selected Technology Stack

| Layer | Selected Technology | Rationale |
| :--- | :--- | :--- |
| **Local blockchain & testing** | **Hardhat** (TypeScript, Chai/Mocha) | Built-in local node, Solidity compilation, automated unit and attack tests, native clock manipulation (`time.increaseTo`, `evm_increaseTime`). |
| **Smart contracts** | **Solidity `^0.8.24` + OpenZeppelin Contracts v5** | Built-in overflow protection, audited implementations (`AccessControl`, `ERC1155`, `ReentrancyGuard`, `EIP712`, `ECDSA`). |
| **Decentralized storage** | **Pinata Cloud IPFS** (primary) / **Local IPFS Kubo** (optional fallback) | Content-addressed pinning (`CIDv1`) publicly resolvable across sessions (for `/verify` checks) while keeping an offline local fallback. |
| **Client-side encryption** | **Web Crypto API** (AES-256-GCM + RSA-OAEP / ECDH) | Native browser standard, avoiding heavy or unaudited cryptographic dependencies. |
| **Web interface** | **React 18 + TypeScript + Vite + web3.js v4** | Direct MetaMask (EIP-1193) integration, wallet-free RPC reads (`/verify`), and dynamic Solidity custom-error decoding (Hardhat tests/scripts use `ethers.js v6` + TypeChain). |
| **Wallet** | **MetaMask** | Realistic demonstration of distinct roles (Notary, Issuer, Investors) and EIP-712 signatures. |

### Practical Constraints from the Specification

1. **Time simulation**: campaign and milestone deadlines are tested via `time.increaseTo` in Hardhat, and a local admin panel in the dApp will allow advancing the local node clock during the defense.
2. **EVM version (`shanghai`)**: although Hardhat is the primary environment, the Solidity compiler configuration will pin `evmVersion: "shanghai"` to maintain compatibility even if executed on Ganache (preventing `invalid opcode` errors).
3. **CORS configuration for local Kubo**: an initialization script will explicitly configure `API.HTTPHeaders.Access-Control-Allow-Origin` on the local Kubo node to allow requests from the Vite frontend (`http://localhost:5173`).

### Key Risks and Mitigations

- **Complexity of client-side encryption key management**: if a user loses their local private encryption key (stored in the browser), they lose the ability to decrypt dossiers. *Mitigation:* provide key export/import or deterministic derivation signed in MetaMask for the demo, and clearly document this limitation.
- **ERC-1155 dividend synchronization across transfers**: the ERC-2222 algorithm requires thorough unit tests covering partial transfers before and after `distributeRevenue()`. *Mitigation:* systematically cover edge cases (full transfer, partial transfer, multiple distributions, rounding) in the Hardhat test suite.
- **Scope creep**: strictly adhere to the **v1 / v2** split to ensure a 100% tested baseline product before adding v2 extensions.

## Next Steps

Once this analysis is validated, the remainder of the project proceeds in three phases:

1. **Technical design (`docs/architecture.md`)**: detailed specification of each contract (data structures, functions, events, modifiers), sequence diagrams (KYC onboarding, creation + IPFS encryption, EIP-712 investment, milestone, dividend, secondary market), and repository layout.
2. **Smart contract development and testing**: Hardhat implementation, unit test suite, integration tests, and empirical proof that the reentrancy attack fails.
3. **dApp development and IPFS integration**: multi-role React/TypeScript interface, client-side encryption/decryption with Kubo, PDF certificate generation, and `/verify` route.

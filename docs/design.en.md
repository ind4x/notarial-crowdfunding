# Technical Design: Hybrid Crowdfunding Platform with Notarized Deed Value

Languages: **English** | [Français](conception.md)

This document constitutes the detailed technical design specification for **Project 2 (Blockchain Module — Mundiapolis University, Computer Engineering Program)**. It translates the functional, business, and security requirements established in the [functional and business analysis](./analysis.en.md) into directly executable engineering specifications: layered architecture, data model and smart contract interfaces (`Solidity ^0.8.24`, OpenZeppelin v5), hybrid cryptographic protocol on IPFS, threat model, decentralized application (dApp) breakdown, comparative justification of technical choices, and verification plan.

---

## 1. Introduction, Design Objectives, and Guiding Principles

The design objective is to unify within a single modular architecture the mechanisms of a secure crowdfunding platform (Idea 1 of the project brief, illustrated by Idriss's 10 ETH raise for a crypto project) and the evidentiary rigor of an investment contract with notarized deed value (Idea 2, illustrated by Youssef and Meryem's 50 ETH raise for acquiring and rehabilitating a riad in the medina of Fes).

### 1.1 Implementation Scope: Explicit Distinction Between v1 and v2

In accordance with the roadmap defined in the [project analysis](./analysis.en.md), the architecture separates from the design stage the complete deliverable core (**v1**) from the advanced notarial governance extensions (**v2**). The **v1** core interfaces are designed to accommodate **v2** components through simple role delegation (`AccessControl`), without rewriting or migrating existing contracts.

| Tier | Architectural Scope Covered | Integration Status |
| :--- | :--- | :--- |
| **v1 (Complete deliverable core)** | `IdentityRegistry` (salted KYC + public keys), `CampaignFactory`, `InvestmentCampaign` (EIP-712, weighted milestones, issuer deposit and default), `InvestmentShares` (KYC-gated `ERC-1155` + `ERC-2222`-style $O(1)$ dividends), `SecondaryMarket` (P2P atomic swap transfer + EIP-712 addendum), `ReentrancyAttacker` (security proof), dual encrypted IPFS dossier (AES-256-GCM + RSA-OAEP via Web Crypto API), PDF certificate, and public `/verify` route. | Fully implemented in the main deliverable. |
| **v2 (Advanced governance extensions)** | `NotaryMultisig` ($M$-of-$N$ notary college replacing the single notarial address on `NOTARY_ROLE` / `DEFAULT_ADMIN_ROLE`) and `ActAmendment` (cryptographically chained IPFS addendum registry ratified by dual investor + notary approval). | Fully specified in this document; extension interfaces pre-wired from v1. |

### 1.2 Non-Negotiable Business and Security Invariants

Every implementation of the smart contracts and the Web3 client must permanently preserve the following seven invariants:

1. **Cross-Campaign Financial Isolation (Compartmentalization)**: each funded project resides in its own standalone instance of the `InvestmentCampaign` contract, deployed by `CampaignFactory`. Escrow funds from project $A$ are never pooled in a global treasury contract with those of project $B$.
2. **Strict Internal Accounting Solvency**: no calculation of shares, milestone tranches, refunds, or dividends depends on `address(this).balance`. Each `InvestmentCampaign` instance maintains three isolated internal counters (`principalEscrow`, `issuerDepositBalance`, `revenueEscrow`) permanently satisfying:
   $$\text{address(this).balance} \ge \text{principalEscrow} + \text{issuerDepositBalance} + \text{revenueEscrow}$$
3. **Absolute Minimization of On-Chain Personal Data**: no plaintext personally identifiable information (first name, last name, national ID / CIN number, postal address, copy of ID document, or unencrypted property deed) is written to Ethereum state, event logs, or plaintext IPFS. Only a salted KYC attestation digest (`keccak256`) and an asymmetric encryption public key are published in `IdentityRegistry`.
4. **Immutability of Founding Financial and Legal Parameters**: the funding target (`fundingGoal`), optional ceiling (`hardCap`), unit share price (`sharePrice`), closing timestamp (`deadline`), issuer security deposit (`issuerDeposit`), issuer address (`issuer`), initial encrypted legal dossier CID (`legalDocCid`), and milestone basis-point split ($\sum \text{percentageBps} = 10\,000$) are sealed at contract instantiation and cannot be altered by any administrator.
5. **Continuous Regulatory Compliance of Shares (KYC-Gated Token)**: no `ERC-1155` share (`InvestmentShares`) can be minted or transferred to an address whose status in `IdentityRegistry` is not strictly `VERIFIED`. A `SUSPENDED` or `REVOKED` account can neither receive nor transfer shares.
6. **Systematic Individual Withdrawal (Pull-over-Push) and Bounded $O(1)$ Complexity**: no contract executes a loop iterating over the investor array to distribute ETH. Failure refunds (`refund`), default payouts (`claimDefaultRefund`), tranche withdrawals (`withdrawMilestone`), deposit returns (`withdrawIssuerDeposit`), and revenue claims (`claimRevenue`) all execute via individual calls in constant $O(1)$ time and gas.
7. **100% Local Offline Reproducibility**: the entire stack (Hardhat EVM node compiled with `evmVersion: "shanghai"`, local IPFS Kubo daemon, native browser cryptographic API, and React/Vite frontend) operates in a closed loop on `localhost`, with zero dependency on a cloud RPC provider, an external pinning service, or a proprietary backend server.

---

## 2. Global System Architecture

The global architecture adopts a decentralized four-layer model in which the user's browser acts as the sole convergence point between content-addressed storage (IPFS) and the Ethereum Virtual Machine (EVM). No intermediate off-chain database holds critical state: legal and accounting truth resides exclusively on the local chain, while bulky evidentiary files reside on IPFS in encrypted form.

### 2.1 Functional Breakdown into Four Layers

1. **Presentation and Client Orchestration Layer (`React 18 + TypeScript + Vite + ethers.js v6 + MetaMask`)**
   - Handles dynamic role-based routing according to the active MetaMask address and its profile read from `IdentityRegistry`.
   - Generates typed `EIP-712` signature requests (`eth_signTypedData_v4`) to materialize signatories' informed consent before any ETH is locked.
   - Locally produces notarized deed certificates in PDF format embedding a QR code verifiable through the public `/verify` route.
2. **Client Cryptographic Layer (`Web Crypto API` — `window.crypto.subtle`)**
   - Runs entirely inside the client-side browser sandbox, ensuring that no plaintext symmetric key and no unencrypted confidential document ever traverses the network.
   - Generates user asymmetric key pairs (`RSA-OAEP-2048` with `SHA-256`), encrypts legal dossier files in `AES-256-GCM` with a random 96-bit initialization vector (`IV`) per file, and wraps (`key wrapping`) the dossier symmetric key (`DEK`) for each authorized `VERIFIED` recipient.
3. **Decentralized Storage Layer (Local `IPFS Kubo`)**
   - Hosts two categories of objects addressed by their content identifier (`CIDv1`, `sha2-256` multihash):
     - **The public campaign manifest** (`publicMetadataCid`): a plaintext JSON object describing the commercial title, project summary, projected milestone schedule, and public visuals.
     - **The encrypted legal bundle** (`legalDocCid`) and **milestone completion proofs** (`proofCid`): structured archives containing AES-GCM ciphertexts and `SHA-256` integrity metadata.
4. **On-Chain Execution and Truth Layer (`Hardhat Network` / `shanghai` EVM, `Solidity ^0.8.24`)**
   - Deterministically executes KYC access control (`IdentityRegistry`), isolated campaign instantiation (`CampaignFactory`), financial escrow and milestone governance (`InvestmentCampaign`), share accounting and dividend correction (`InvestmentShares`), and atomic settlement of secondary transfers (`SecondaryMarket`).

### 2.2 Global Architecture Diagram and Cross-Layer Flows

The diagram below illustrates the protocol interactions across the four layers, distinguishing EVM JSON-RPC calls, off-chain signatures verified on-chain, and HTTP flows to the Kubo API.

```mermaid
flowchart TB
    subgraph ClientLayer["Presentation and Wallet Layer (Browser)"]
        UI["React + TypeScript Web Application (Vite :5173)"]
        Ethers["Web3 Client ethers.js v6 + TypeChain"]
        MM["MetaMask Wallet (EOA Accounts: Notary, Issuer, Investors)"]
        PDF["PDF Certificate Generator + Public /verify Route"]
    end

    subgraph CryptoLayer["Local Cryptographic Layer (Web Crypto API)"]
        AES["Symmetric Engine AES-256-GCM (96-bit IV + 128-bit Tag)"]
        RSA["Asymmetric Envelope RSA-OAEP-2048 (SHA-256)"]
        HASH["SHA-256 Integrity Computation and Local CID Verification"]
    end

    subgraph StorageLayer["Decentralized Storage Layer (Local IPFS Kubo)"]
        KuboAPI["Kubo RPC API (:5001 /api/v0/add, /api/v0/pin)"]
        KuboGW["Kubo HTTP Gateway (:8080 /ipfs/CID)"]
        PubDoc["Plaintext Public JSON Manifest (publicMetadataCid)"]
        EncDoc["AES-GCM Encrypted Legal Bundle (legalDocCid)"]
    end

    subgraph ChainLayer["Ethereum On-Chain Layer (Hardhat Network :8545 - shanghai EVM)"]
        IR["IdentityRegistry (KYC Statuses + Roles + Public Keys)"]
        CF["CampaignFactory (Isolated Deployment + Indexing)"]
        IC["InvestmentCampaign (ETH Escrow, EIP-712, Milestones, O(1) Dividends)"]
        IS["InvestmentShares (Global KYC-Gated ERC-1155)"]
        SM["SecondaryMarket (P2P Atomic Swap + EIP-712 Addendum)"]
        V2["v2 Extensions: NotaryMultisig (M-of-N) + ActAmendment"]
    end

    UI --> Ethers
    UI --> PDF
    UI --> AES
    UI --> RSA
    UI --> HASH

    Ethers <-->|"EIP-712 Signatures and Signed Transactions"| MM
    Ethers <-->|"JSON-RPC (eth_call, eth_sendRawTransaction, eth_getLogs)"| ChainLayer
    PDF -->|"Direct On-Chain Read Without Wallet"| IC
    PDF -->|"Current Share Balance Verification"| IS

    AES -->|"Upload Encrypted Files"| KuboAPI
    RSA -->|"Publish SPKI Public Key"| IR
    RSA <-->|"Exchange Wrapped DEK Keys"| IC
    UI -->|"Upload Public Metadata"| KuboAPI
    KuboGW -->|"Download by CID"| HASH

    KuboAPI --> PubDoc
    KuboAPI --> EncDoc
    PubDoc --> KuboGW
    EncDoc --> KuboGW

    CF -->|"instantiates 1 contract per project"| IC
    IC -->|"checks KYC and roles"| IR
    IC <-->|"mint / burn / ERC-2222 correction sync"| IS
    IS -->|"blocks transfer if recipient not VERIFIED"| IR
    SM -->|"checks buyer/seller KYC"| IR
    SM -->|"atomic safeTransferFrom"| IS
    V2 -.->|"governs critical roles in v2"| IR
    V2 -.->|"arbitrates disputes and ratifies addenda in v2"| IC
```

<!-- prettier-ignore -->
> [!IMPORTANT]
> **Decoupling `legalDocCid` immutability from dynamic decryption key distribution:** on IPFS, any modification to a file changes its CID. If the list of symmetric keys encrypted for each investor were stored inside the file pointed to by `legalDocCid`, it would be impossible to authorize a newly verified investor after campaign creation without invalidating the `legalDocCid` anchored in the smart contract. To solve this structural problem, `legalDocCid` points exclusively to the immutable encrypted bundle of legal documents (initially containing the wrapped keys of the issuer and the notary), while wrapped keys (`wrappedKeys`) for investors verified later are recorded separately via `InvestmentCampaign.grantDocumentAccess(investor, wrappedKey)`.

---

## 3. Smart Contract Architecture and Data Model

The on-chain architecture relies on `Solidity ^0.8.24` (providing native checked arithmetic against integer overflows and gas-efficient custom `error` types) and the audited `@openzeppelin/contracts` **v5.x** library (`AccessControl`, `ERC1155`, `ERC1155Supply`, `ReentrancyGuard`, `EIP712`, `ECDSA`, `Nonces`). The compiler is configured with `evmVersion: "shanghai"` and the optimizer enabled (`runs: 200`) to avoid emitting Cancun opcodes (`MCOPY`, `TSTORE`/`TLOAD`) that are unsupported by certain local evaluation environments such as Ganache.

### 3.1 UML Class Diagram of Smart Contracts

The class diagram below presents all contracts of the **v1** core and **v2** extensions, their OpenZeppelin v5 inheritance relationships, their state structures, and their inter-contract dependencies.

```mermaid
classDiagram
    class AccessControl {
        <<OpenZeppelin v5>>
        +bytes32 DEFAULT_ADMIN_ROLE
        +hasRole(bytes32 role, address account) bool
        +grantRole(bytes32 role, address account)
        +revokeRole(bytes32 role, address account)
    }

    class EIP712 {
        <<OpenZeppelin v5>>
        #_hashTypedDataV4(bytes32 structHash) bytes32
        +eip712Domain()
    }

    class ReentrancyGuard {
        <<OpenZeppelin v5>>
        #nonReentrant()
    }

    class ERC1155Supply {
        <<OpenZeppelin v5>>
        +balanceOf(address account, uint256 id) uint256
        +totalSupply(uint256 id) uint256
        +safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes data)
        #_update(address from, address to, uint256[] ids, uint256[] values)
    }

    class IdentityRegistry {
        +bytes32 NOTARY_ROLE
        +bytes32 ISSUER_ROLE
        +bytes32 INVESTOR_ROLE
        -mapping identities
        +submitIdentityRequest(bytes encryptionPubKey)
        +verifyIdentity(address account, bytes32 saltedIdHash, uint8 roleMask)
        +suspendIdentity(address account, string reason)
        +revokeIdentity(address account, string reason)
        +updateEncryptionPublicKey(bytes newPubKey)
        +isVerified(address account) bool
        +isAuthorizedInvestor(address account) bool
        +isAuthorizedIssuer(address account) bool
        +isNotary(address account) bool
        +getIdentity(address account) IdentityRecord
    }

    class CampaignFactory {
        +IdentityRegistry identityRegistry
        +InvestmentShares investmentShares
        -address[] allCampaigns
        -mapping campaignsByIssuer
        +uint256 MIN_DEPOSIT_BPS
        +createCampaign(CampaignParams params, MilestoneInput[] milestones) address
        +getCampaignsCount() uint256
        +getCampaignsPaginated(uint256 offset, uint256 limit) address[]
    }

    class InvestmentCampaign {
        +uint256 campaignId
        +address issuer
        +uint256 fundingGoal
        +uint256 hardCap
        +uint256 sharePrice
        +uint64 deadline
        +uint256 issuerDeposit
        +string legalDocCid
        +string publicMetadataCid
        +CampaignState state
        +uint256 principalEscrow
        +uint256 issuerDepositBalance
        +uint256 revenueEscrow
        +uint256 magnifiedDividendPerShare
        -mapping contributions
        -mapping magnifiedDividendCorrections
        -mapping withdrawnDividends
        -mapping wrappedDocumentKeys
        -Milestone[] milestones
        +grantDocumentAccess(address investor, bytes wrappedKey)
        +invest(string signedLegalCid, uint256 sigDeadline, bytes signature)
        +finalizeCampaign()
        +refund()
        +submitMilestoneProof(uint256 mIndex, string proofCid)
        +voteOnMilestone(uint256 mIndex, bool support)
        +finalizeMilestoneVote(uint256 mIndex)
        +withdrawMilestone(uint256 mIndex)
        +withdrawIssuerDeposit()
        +initiateDispute(uint256 mIndex, string reasonCid)
        +resolveDispute(bool confirmDefault, uint64 extensionSec, string resolutionCid)
        +voteConfirmDefault()
        +claimDefaultRefund()
        +distributeRevenue()
        +claimRevenue() uint256
        +withdrawableDividendOf(address account) uint256
        +onSharesTransfer(address from, address to, uint256 value)
    }

    class InvestmentShares {
        +IdentityRegistry identityRegistry
        +address factoryAddress
        -mapping campaignByTokenId
        +registerCampaignToken(uint256 campaignId, address campaignAddr)
        +mintBatchFromCampaign(address to, uint256 campaignId, uint256 amount)
        +burnFromCampaign(address from, uint256 campaignId, uint256 amount)
        #_update(address from, address to, uint256[] ids, uint256[] values)
    }

    class SecondaryMarket {
        +IdentityRegistry identityRegistry
        +InvestmentShares investmentShares
        -uint256 nextListingId
        -mapping listings
        +createListing(uint256 campaignId, uint256 shareAmount, uint256 totalPriceWei) uint256
        +cancelListing(uint256 listingId)
        +buyShares(uint256 listingId, uint256 sigDeadline, bytes buyerSignature)
    }

    class NotaryMultisig {
        <<v2 Extension>>
        +address[] notaries
        +uint256 threshold
        -uint256 proposalCount
        -mapping proposals
        +submitProposal(address target, bytes callData, string justificationCid) uint256
        +approveProposal(uint256 proposalId)
        +executeProposal(uint256 proposalId)
    }

    class ActAmendment {
        <<v2 Extension>>
        +InvestmentCampaign campaign
        +IdentityRegistry identityRegistry
        -AmendmentRecord[] amendmentChain
        +proposeAmendment(string newCid, string previousCid, string summary) uint256
        +voteOnAmendment(uint256 amendmentId, bool support)
        +ratifyAmendmentByNotary(uint256 amendmentId)
        +getLatestEffectiveCid() string
    }

    AccessControl <|-- IdentityRegistry
    EIP712 <|-- InvestmentCampaign
    ReentrancyGuard <|-- InvestmentCampaign
    ERC1155Supply <|-- InvestmentShares
    EIP712 <|-- SecondaryMarket
    ReentrancyGuard <|-- SecondaryMarket

    CampaignFactory --> IdentityRegistry : verifies ISSUER_ROLE
    CampaignFactory ..> InvestmentCampaign : deploys isolated instance
    CampaignFactory --> InvestmentShares : registers tokenId
    InvestmentCampaign --> IdentityRegistry : verifies KYC and NOTARY_ROLE
    InvestmentCampaign <--> InvestmentShares : mint / burn / onSharesTransfer hook
    InvestmentShares --> IdentityRegistry : enforces KYC in _update
    SecondaryMarket --> IdentityRegistry : verifies buyer/seller KYC
    SecondaryMarket --> InvestmentShares : atomic safeTransferFrom
    SecondaryMarket --> InvestmentCampaign : reads legalDocCid and state
    NotaryMultisig ..> IdentityRegistry : holds NOTARY_ROLE in v2
    NotaryMultisig ..> InvestmentCampaign : executes resolveDispute in v2
    ActAmendment --> InvestmentCampaign : chains IPFS addenda in v2
    NotaryMultisig ..> ActAmendment : ratifies addenda in v2
```

---

### 3.2 Detailed Smart Contract Specifications

#### 3.2.1 `IdentityRegistry.sol` Contract (v1 Core)

The `IdentityRegistry` contract serves as the single source of identity truth for the protocol. It inherits from `AccessControl` (OpenZeppelin v5) and maps each Ethereum address to a KYC status, a business role bitmask, a salted cryptographic civil attestation digest, and the asymmetric public key enabling end-to-end encryption of IPFS dossiers.

**Enumerations, role constants, and structs:**

```solidity
enum KycStatus {
    NONE,       // 0: Unknown account (Visitor)
    PENDING,    // 1: Request submitted with public key, awaiting notarial review
    VERIFIED,   // 2: Identity verified off-chain and active
    SUSPENDED,  // 3: Temporary precautionary freeze (transfers and investments blocked)
    REVOKED     // 4: Permanent revocation (fraud, expiration, or notarial decision)
}

bytes32 public constant NOTARY_ROLE   = keccak256("NOTARY_ROLE");
bytes32 public constant ISSUER_ROLE   = keccak256("ISSUER_ROLE");
bytes32 public constant INVESTOR_ROLE = keccak256("INVESTOR_ROLE");

uint8 public constant ROLE_MASK_INVESTOR = 1 << 0; // 0x01
uint8 public constant ROLE_MASK_ISSUER   = 1 << 1; // 0x02

struct IdentityRecord {
    KycStatus status;            // Current KYC lifecycle status
    uint8 roleMask;              // Bitwise combination ROLE_MASK_INVESTOR | ROLE_MASK_ISSUER
    uint64 verifiedAt;           // Timestamp of last notarial verification
    address verifiedBy;          // Address of the notary (or NotaryMultisig in v2) who certified
    bytes32 saltedIdentityHash;  // keccak256(abi.encodePacked(countryISO, nationalIdHash, notarySalt))
    bytes encryptionPublicKey;   // RSA-OAEP-2048 public key exported in SPKI DER format
}
```

**Primary state variables:**
- `mapping(address => IdentityRecord) private _identities`: primary table indexed by EOA address.
- `mapping(bytes32 => address) private _hashToWallet`: uniqueness table preventing the same salted identity attestation from being bound simultaneously to two distinct wallets (except through an explicit wallet recovery procedure via prior revocation).

**Critical function signatures, preconditions, effects, events, and errors:**

| Function | Modifiers / Access | Preconditions (Reverts) | State Effects & Emitted Events |
| :--- | :--- | :--- | :--- |
| `submitIdentityRequest(bytes calldata encryptionPubKey)` | Public | `encryptionPubKey.length >= 160` (`InvalidPublicKeyLength`), current status `NONE` or `PENDING` (`IdentityLocked`). | Sets `status` to `PENDING`, stores `encryptionPublicKey`. Emits `IdentityRequested(msg.sender, encryptionPubKey)`. |
| `verifyIdentity(address account, bytes32 saltedHash, uint8 roleMask, bytes calldata pubKeyIfEmpty)` | `onlyRole(NOTARY_ROLE)` | `account != address(0)` (`ZeroAddress`), `saltedHash != bytes32(0)` (`EmptyIdentityHash`), `roleMask != 0` (`InvalidRoleMask`), `_hashToWallet[saltedHash]` is zero or equals `account` (`DuplicateIdentityHash`), public key present (`MissingEncryptionKey`). | Sets `status` to `VERIFIED`, stores `saltedHash`, `verifiedAt = uint64(block.timestamp)`, `verifiedBy = msg.sender`, grants `INVESTOR_ROLE` and/or `ISSUER_ROLE` via `_grantRole`. Emits `IdentityVerified(account, saltedHash, roleMask, msg.sender)`. |
| `suspendIdentity(address account, string calldata reason)` | `onlyRole(NOTARY_ROLE)` | `_identities[account].status == KycStatus.VERIFIED` (`InvalidKycTransition`). | Sets `status` to `SUSPENDED`. Emits `IdentityStatusChanged(account, KycStatus.SUSPENDED, reason, msg.sender)`. |
| `reactivateIdentity(address account)` | `onlyRole(NOTARY_ROLE)` | `_identities[account].status == KycStatus.SUSPENDED` (`InvalidKycTransition`). | Restores `status` to `VERIFIED`. Emits `IdentityStatusChanged(account, KycStatus.VERIFIED, "", msg.sender)`. |
| `revokeIdentity(address account, string calldata reason)` | `onlyRole(NOTARY_ROLE)` | Status is neither `NONE` nor `REVOKED` (`InvalidKycTransition`). | Sets `status` to `REVOKED`, revokes `ISSUER_ROLE` and `INVESTOR_ROLE`, clears `_hashToWallet[saltedHash]`. Emits `IdentityRevoked(account, reason, msg.sender)`. |
| `updateEncryptionPublicKey(bytes calldata newPubKey)` | Public (holder) | `newPubKey.length >= 160` (`InvalidPublicKeyLength`), status `PENDING` or `VERIFIED`. | Updates `encryptionPublicKey` for future encryptions. Emits `EncryptionKeyUpdated(msg.sender, newPubKey)`. |
| `isVerified(address account)` | `external view` | None. | Returns `_identities[account].status == KycStatus.VERIFIED`. |
| `isAuthorizedInvestor(address account)` | `external view` | None. | Returns `isVerified(account) && hasRole(INVESTOR_ROLE, account)`. |
| `isAuthorizedIssuer(address account)` | `external view` | None. | Returns `isVerified(account) && hasRole(ISSUER_ROLE, account)`. |

---

#### 3.2.2 `CampaignFactory.sol` Contract (v1 Core)

`CampaignFactory` orchestrates standardized instantiation of `InvestmentCampaign` contracts, enforces financial parameterization invariants at creation time (consistency of target, share price, minimum security deposit, and milestone sum equal to 100%), and immediately links each new campaign to its token identifier `tokenId = campaignId` in `InvestmentShares`.

**Constants and input structs:**

```solidity
uint16 public constant MIN_ISSUER_DEPOSIT_BPS = 500;    // Minimum deposit: 5.00% of fundingGoal
uint16 public constant BPS_DENOMINATOR        = 10_000; // 100.00% basis
uint8  public constant MAX_MILESTONES         = 10;     // Anti-DoS upper bound on milestone array

struct CampaignParams {
    uint256 fundingGoal;        // Minimum goal in wei (e.g., 50 ether)
    uint256 hardCap;            // Maximum cap in wei (>= fundingGoal, e.g., 50 ether for fixed deed)
    uint256 sharePrice;         // Unit price of one share in wei (exact divisor of fundingGoal and hardCap)
    uint64  deadline;           // Unix timestamp for end of fundraising (> block.timestamp)
    uint64  milestoneVotePeriod;// Duration of each milestone voting window (e.g., 7 days)
    string  legalDocCid;        // Immutable IPFS CIDv1 of the AES-256-GCM encrypted legal bundle
    string  publicMetadataCid;  // IPFS CIDv1 of the plaintext public JSON manifest
    bytes   issuerWrappedKey;   // DEK encrypted for the issuer's public key
    bytes   notaryWrappedKey;   // DEK encrypted for the designated notary's public key
    address designatedNotary;   // Notarial address initially authorized to decrypt
}

struct MilestoneInput {
    string title;               // Short title (e.g., "Property Acquisition", "Structural Work", "Finishing")
    uint16 percentageBps;       // Allocation in basis points (e.g., 4000, 3500, 2500)
    uint64 deadline;            // Maximum deadline for proof submission
}
```

**Checks executed during `createCampaign(...) payable`:**
1. Caller satisfies `identityRegistry.isAuthorizedIssuer(msg.sender)` (`UnauthorizedIssuer`).
2. `params.fundingGoal > 0`, `params.hardCap >= params.fundingGoal`, `params.sharePrice > 0`, `params.fundingGoal % params.sharePrice == 0`, and `params.hardCap % params.sharePrice == 0` (`InvalidFinancialGrid`).
3. `msg.value >= (params.fundingGoal * MIN_ISSUER_DEPOSIT_BPS) / BPS_DENOMINATOR` (`InsufficientIssuerDeposit`).
4. `params.deadline > block.timestamp` and `bytes(params.legalDocCid).length > 0` (`InvalidCampaignMetadata`).
5. `milestones.length >= 1 && milestones.length <= MAX_MILESTONES` (`InvalidMilestoneCount`).
6. The sum of `milestones[i].percentageBps` equals exactly `10_000` (`InvalidMilestoneBpsSum`) and deadlines strictly satisfy `params.deadline < milestones[0].deadline < milestones[1].deadline < ...` (`NonMonotonicMilestoneDeadlines`).
7. Deploys `new InvestmentCampaign{value: msg.value}(...)`, atomically transferring the `msg.value` deposit to the created contract, then calls `investmentShares.registerCampaignToken(campaignId, address(campaign))` and emits `CampaignCreated(campaignId, address(campaign), msg.sender, params.fundingGoal, params.deadline, params.legalDocCid)`.

---

#### 3.2.3 `InvestmentCampaign.sol` Contract (v1 Core)

Each `InvestmentCampaign` instance inherits from `EIP712("NotarizedCrowdfundingCampaign", "1")`, `Nonces`, and `ReentrancyGuard` (OpenZeppelin v5). It encapsulates the state machine, tri-compartmentalized escrow, cryptographic verification of `EIP-712` consent, share-weighted milestone governance, dispute/default procedures with deposit slashing, and the constant-time $O(1)$ dividend engine.

**Internal enumerations and structs:**

```solidity
enum CampaignState {
    Active,       // 0: Fundraising open before deadline
    Echouee,      // 1: Deadline passed with totalRaised < fundingGoal -> individual refund
    EnExecution,  // 2: Goal reached, ERC-1155 shares minted, milestone execution and operations
    EnLitige,     // 3: Precautionary freeze of withdrawals following expiration or double rejection of a milestone
    EnDefaut,     // 4: Default confirmed -> liquidation (remaining funds + deposit) pro rata to shares
    Cloturee      // 5: All milestones approved and paid (operations and dividends remain active)
}

enum MilestoneStatus {
    Pending,      // 0: Awaiting IPFS proof submission
    Submitted,    // 1: Proof submitted, voting open until votingDeadline
    Approved,     // 2: Quorum and majority reached, tranche available for withdrawal by issuer
    Rejected,     // 3: Vote rejected (quorum not met or votesAgainst >= votesFor)
    Paid,         // 4: Tranche transferred to issuer
    Disputed      // 5: Milestone that triggered transition to EnLitige
}

struct Milestone {
    string          title;
    uint16          percentageBps;
    uint64          deadline;
    uint64          votingDeadline;
    uint8           rejectionCount;
    uint8           submissionRound;
    MilestoneStatus status;
    string          proofCid;
    uint256         votesFor;
    uint256         votesAgainst;
}
```

**`immutable` state variables and accounting counters:**
- Sealed (`immutable`) variables: `campaignId`, `issuer`, `fundingGoal`, `hardCap`, `sharePrice`, `deadline`, `issuerDeposit`, `milestoneVotePeriod`, `identityRegistry`, `investmentShares`.
- Initial IPFS references (set in constructor with no setter in v1): `legalDocCid`, `publicMetadataCid`.
- Isolated internal accounting:
  - `uint256 public totalRaised`: cumulative subscriptions received during `Active`.
  - `uint256 public initialTotalShares`: total number of `ERC-1155` shares minted upon entering `EnExecution` (`totalRaised / sharePrice`).
  - `uint256 public principalEscrow`: remaining principal capital held in escrow.
  - `uint256 public issuerDepositBalance`: issuer deposit balance held by the contract (`issuerDeposit` until returned or slashed).
  - `uint256 public revenueEscrow`: balance of unclaimed operating revenues.
  - `uint256 public defaultRefundPool` and `uint256 public defaultPoolRemaining`: liquidation pool frozen upon entering `EnDefaut` (`principalEscrow + issuerDepositBalance`).
  - `uint256 public currentMilestoneIndex`: index of the currently active sequential milestone.
- Mappings:
  - `mapping(address => uint256) public contributions`: wei committed during `Active` (used for initial minting and for `refund()` in case of `Echouee`).
  - `mapping(address => bool) public initialSharesClaimedOrMinted`: share issuance tracking.
  - `mapping(address => bytes) private _wrappedDocumentKeys`: wrapped AES key per authorized recipient.
  - `mapping(bytes32 => bool) public hasVotedInRound`: key `keccak256(abi.encodePacked(mIndex, round, voter))` preventing double voting by the same account.
  - `mapping(address => uint64) public voteTransferLockUntil`: anti-double-vote time lock during secondary transfers while a vote is open (`block.timestamp < voteTransferLockUntil[from]` blocks the transfer in `InvestmentShares._update`).
  - `mapping(address => bool) public hasVotedDefault` and `uint256 public defaultConfirmVotes`: tracking of the supermajority vote ($\ge 66.67\%$) during `EnLitige`.
  - `ERC-2222` dividend engine variables: `uint256 public constant MAGNITUDE = 1 << 128`, `uint256 public magnifiedDividendPerShare`, `mapping(address => int256) private _magnifiedDividendCorrections`, `mapping(address => uint256) public withdrawnDividends`.

<!-- prettier-ignore -->
> [!NOTE]
> **Share issuance during `finalizeCampaign()` vs `claimShares()`:** to guarantee that `finalizeCampaign()` always executes within bounded gas even if a campaign gathers several thousand investors, the architecture separates two regimes: if the number of distinct investors is less than or equal to the threshold `AUTO_MINT_BATCH_LIMIT` (`50` accounts, covering 100% of demonstration and notarized club-deal scenarios), `finalizeCampaign()` directly mints the shares for all registered subscribers; beyond `50` investors, `finalizeCampaign()` records `initialTotalShares = totalRaised / sharePrice` and each investor calls `claimInitialShares()` in $O(1)$ before their first vote or transfer (with any dividends deposited in the meantime reserved proportionally to `initialTotalShares`). This hybrid mechanism combines immediate UX convenience with complete immunity against exceeding the block gas limit.

**Catalog of critical functions in `InvestmentCampaign.sol`:**

| Function | Access / Required State | Checks and Business Logic | Events & Custom Errors |
| :--- | :--- | :--- | :--- |
| `grantDocumentAccess(address investor, bytes calldata wrappedKey)` | `issuer` or `NOTARY_ROLE`; any state | Verifies `identityRegistry.isVerified(investor)` and `wrappedKey.length > 0`. Stores `_wrappedDocumentKeys[investor] = wrappedKey`. | `DocumentAccessGranted(investor, msg.sender)`; `NotVerifiedAccount`, `UnauthorizedCaller`. |
| `invest(string calldata signedLegalCid, uint256 sigDeadline, bytes calldata signature)` | `payable`, `nonReentrant`; state `Active` | Verifies `block.timestamp < deadline`, `block.timestamp <= sigDeadline`, `isAuthorizedInvestor(msg.sender)`, `msg.value >= sharePrice`, `msg.value % sharePrice == 0`, `totalRaised + msg.value <= hardCap`, `keccak256(bytes(signedLegalCid)) == keccak256(bytes(legalDocCid))`. Consumes `_useNonce(msg.sender)`, computes the `EIP-712` `InvestmentConsent` hash, and verifies `ECDSA.recover(digest, signature) == msg.sender`. Increments `contributions[msg.sender]`, `totalRaised`, `principalEscrow`. | `Invested(msg.sender, msg.value, sharesEquivalent, currentNonce)`; `CampaignExpired`, `HardCapExceeded`, `InvalidShareMultiple`, `CidMismatch`, `InvalidEip712Signature`. |
| `finalizeCampaign()` | Public; state `Active` | Allowed if `block.timestamp >= deadline` OR `totalRaised == hardCap` (early close when hard cap is reached). If `totalRaised < fundingGoal`: sets `state = CampaignState.Echouee` (and enables issuer deposit withdrawal). Otherwise: sets `state = CampaignState.EnExecution`, sets `initialTotalShares = totalRaised / sharePrice`, and mints `ERC-1155` shares for `VERIFIED` investors. | `CampaignFinalized(state, totalRaised, initialTotalShares)`; `CampaignStillOpen`. |
| `refund()` | `nonReentrant`; state `Echouee` | Reads `uint256 amount = contributions[msg.sender]`, checks `amount > 0` (`NothingToRefund`). Sets `contributions[msg.sender] = 0`, decrements `principalEscrow -= amount` (CEI), then transfers `amount` via `.call{value: amount}("")`. | `Refunded(msg.sender, amount)`; `NothingToRefund`, `EthTransferFailed`. |
| `submitMilestoneProof(uint256 mIndex, string calldata proofCid)` | `onlyIssuer`; state `EnExecution` | Verifies `mIndex == currentMilestoneIndex`, milestone status `Pending` or `Rejected` (`rejectionCount < 2`), `block.timestamp <= milestone.deadline`, `bytes(proofCid).length > 0`. Increments `submissionRound`, resets `votesFor = 0`, `votesAgainst = 0`, sets `proofCid`, `votingDeadline = uint64(block.timestamp) + milestoneVotePeriod`, `status = Submitted`. | `MilestoneSubmitted(mIndex, submissionRound, proofCid, votingDeadline)`; `InvalidMilestoneState`, `MilestoneDeadlinePassed`. |
| `voteOnMilestone(uint256 mIndex, bool support)` | `VERIFIED` investor holding shares; state `EnExecution` | Verifies `milestone.status == Submitted`, `block.timestamp < milestone.votingDeadline`, `!hasVotedInRound[key]`, `weight = investmentShares.balanceOf(msg.sender, campaignId) > 0`. Marks `hasVotedInRound[key] = true`, sets `voteTransferLockUntil[msg.sender] = milestone.votingDeadline`, adds `weight` to `votesFor` or `votesAgainst`. | `MilestoneVoted(mIndex, submissionRound, msg.sender, support, weight)`; `AlreadyVoted`, `ZeroVotingPower`, `VotingClosed`. |
| `finalizeMilestoneVote(uint256 mIndex)` | Public; state `EnExecution` | Verifies `milestone.status == Submitted` and (`block.timestamp >= milestone.votingDeadline` OR irreversible absolute majority `(votesFor * 2 > initialTotalShares)` with quorum met). Required quorum: `(votesFor + votesAgainst) * 10_000 >= initialTotalShares * 5000`. If quorum is met and `votesFor > votesAgainst`: `status = Approved`. Otherwise: `status = Rejected`, `rejectionCount++`. | `MilestoneVoteFinalized(mIndex, status, votesFor, votesAgainst, rejectionCount)`; `VotingStillActive`. |
| `withdrawMilestone(uint256 mIndex)` | `onlyIssuer`, `nonReentrant`; state `EnExecution` | Verifies `mIndex == currentMilestoneIndex` and `milestone.status == Approved`. Computes tranche: for the last milestone, `tranche = principalEscrow` (absorbs any 1 wei rounding dust); otherwise `tranche = (totalRaised * milestone.percentageBps) / 10_000`. Sets `milestone.status = Paid`, increments `currentMilestoneIndex`, decrements `principalEscrow -= tranche`; if last milestone is paid, transitions `state = Cloturee`. Transfers `tranche` to `issuer`. | `MilestoneWithdrawn(mIndex, issuer, tranche)` and optionally `CampaignCompleted()`; `MilestoneNotApproved`. |
| `withdrawIssuerDeposit()` | `onlyIssuer`, `nonReentrant`; state `Cloturee` or `Echouee` | Verifies `issuerDepositBalance > 0`. Sets `uint256 amount = issuerDepositBalance`, `issuerDepositBalance = 0` (CEI), transfers `amount` to `issuer`. | `IssuerDepositReturned(issuer, amount)`; `DepositUnavailable`. |
| `initiateDispute(uint256 mIndex, string calldata reasonCid)` | Share holder or `NOTARY_ROLE`; state `EnExecution` | Verifies `mIndex == currentMilestoneIndex` and (`milestone.rejectionCount >= 2` OR (`block.timestamp > milestone.deadline` and `milestone.status != Approved` and `milestone.status != Paid`)). Sets `milestone.status = Disputed`, `state = EnLitige`, records `disputeOpenedAt = uint64(block.timestamp)`. | `DisputeInitiated(mIndex, msg.sender, reasonCid)`; `DisputeConditionsNotMet`. |
| `resolveDispute(bool confirmDefault, uint64 extensionSec, string calldata resolutionCid)` | `onlyRole(NOTARY_ROLE)` (v1: Notary; v2: `NotaryMultisig`); state `EnLitige` | If `!confirmDefault`: extends `milestone.deadline = uint64(block.timestamp) + extensionSec` (and shifts subsequent milestones accordingly if needed), resets `milestone.rejectionCount = 0`, `milestone.status = Pending`, `state = EnExecution`. If `confirmDefault`: executes `_enterDefaultState()` (freezes `defaultRefundPool = principalEscrow + issuerDepositBalance`, sets `principalEscrow = 0`, `issuerDepositBalance = 0`, `defaultPoolRemaining = defaultRefundPool`, `state = EnDefaut`). | `DisputeResolved(confirmDefault, resolutionCid, defaultRefundPool)`. |
| `voteConfirmDefault()` | Share holder; state `EnLitige` | Allowed after `block.timestamp >= disputeOpenedAt + DISPUTE_GRACE_PERIOD` (e.g., `3 days`) to guarantee liveness if the notary is inactive. Locks the voter's shares and accumulates weight into `defaultConfirmVotes`. If `defaultConfirmVotes * 10_000 >= initialTotalShares * 6667` ($2/3$ supermajority), calls `_enterDefaultState()`. | `DefaultVoteCast(msg.sender, weight, defaultConfirmVotes)`; `GracePeriodNotElapsed`. |
| `claimDefaultRefund()` | `nonReentrant`; state `EnDefaut` | Reads `uint256 userShares = investmentShares.balanceOf(msg.sender, campaignId)`, checks `userShares > 0`. Computes `payout = (userShares * defaultRefundPool) / initialTotalShares`. Burns shares via `investmentShares.burnFromCampaign(msg.sender, campaignId, userShares)`, decrements `defaultPoolRemaining -= payout`, transfers `payout` to `msg.sender`. | `DefaultRefundClaimed(msg.sender, userShares, payout)`; `NoSharesForDefaultRefund`. |
| `distributeRevenue()` | `payable`, `onlyIssuer` (or operations delegate); state `EnExecution` or `Cloturee` | Verifies `msg.value > 0` and `initialTotalShares > 0`. Increments `revenueEscrow += msg.value` and `magnifiedDividendPerShare += (msg.value * MAGNITUDE) / initialTotalShares`. | `RevenueDistributed(msg.sender, msg.value, magnifiedDividendPerShare)`; `ZeroRevenueAmount`. |
| `claimRevenue()` | `nonReentrant`; any post-fundraising state | Computes `uint256 withdrawable = withdrawableDividendOf(msg.sender)`, verifies `withdrawable > 0` and `identityRegistry.isVerified(msg.sender)`. Increments `withdrawnDividends[msg.sender] += withdrawable`, decrements `revenueEscrow -= withdrawable` (CEI), transfers `withdrawable` to `msg.sender`. | `RevenueClaimed(msg.sender, withdrawable)`; `NoDividendAvailable`. |

---

### 3.3 Rigorous Mathematical Specification of the Constant-Time $O(1)$ Dividend Module

The operating revenue distribution module implements the cumulative magnified counter algorithm (*Magnified Dividend Per Share*, formalized by the `ERC-2222` / *Funds Distribution Token* proposal). It simultaneously resolves two conflicting constraints: avoiding any iteration over holders during a revenue deposit, and preserving exact accrued entitlements across partial or full secondary-market share transfers.

#### 3.3.1 Formal Definition of Variables and State Equations

Let $S = \text{initialTotalShares} \in \mathbb{N}^*$ be the total number of shares issued for the campaign, and let the fixed-point magnification constant be:
$$\text{MAGNITUDE} = 2^{128} \approx 3.4028 \times 10^{38}$$

At any instant, the global and per-account $u$ state is characterized by:
- $M \in \mathbb{N}$ (`uint256 magnifiedDividendPerShare`), initialized to $0$;
- $b_u \in \mathbb{N}$ (`uint256`), the current `ERC-1155` share balance held by $u$;
- $C_u \in \mathbb{Z}$ (`int256 _magnifiedDividendCorrections[u]`), the signed correction term of $u$, initialized to $0$;
- $W_u \in \mathbb{N}$ (`uint256 withdrawnDividends[u]`), the cumulative wei already withdrawn by $u$, initialized to $0$.

The total cumulative dividend earned by account $u$ since campaign inception (`accumulatedDividendOf(u)`) and the immediately claimable portion (`withdrawableDividendOf(u)`) are defined by:

$$\text{accumulatedDividendOf}(u) = \left\lfloor \frac{\text{uint256}\Big(\text{int256}(M \cdot b_u) + C_u\Big)}{2^{128}} \right\rfloor$$

$$\text{withdrawableDividendOf}(u) = \text{accumulatedDividendOf}(u) - W_u$$

#### 3.3.2 Proof of Overflow Freedom (`uint256` / `int256`)

In `Solidity ^0.8.24`, `type(int256).max` equals $2^{255} - 1 \approx 5.7896 \times 10^{76}$. Even in an extreme scenario where a campaign distributes a historical cumulative total of $1\,000\,000\text{ ETH} = 10^{24}\text{ wei}$ with a minimum unit price `sharePrice = 1 wei` ($b_u \le S$), the maximum product is:
$$M \cdot b_u \le \left(\frac{10^{24} \cdot 2^{128}}{S}\right) \cdot S = 10^{24} \cdot 2^{128} \approx 3.4028 \times 10^{62} \ll 2^{255} - 1$$
The safety margin before `int256` overflow exceeds fourteen orders of magnitude ($> 10^{14}$), while bounding integer division truncation error per share to less than $2^{-128}\text{ wei}$ per elementary operation (at most $1\text{ wei}$ during the final projection to `uint256`).

#### 3.3.3 Transition Laws and Synchronization in `InvestmentShares._update`

1. **Upon a revenue deposit $R = \text{msg.value} > 0$ (`distributeRevenue()`)**:
   $$M' = M + \left\lfloor \frac{R \cdot 2^{128}}{S} \right\rfloor$$
   No per-holder write is performed: time and space complexity is strictly $O(1)$ ($\approx 1$ `SSTORE` on $M$ and $1$ `SSTORE` on `revenueEscrow`).

2. **Upon a share operation in `InvestmentShares._update(from, to, ids, values)`**:
   Before calling `super._update(from, to, ids, values)` which mutates balances $b_{\text{from}}$ and $b_{\text{to}}$, `InvestmentShares` invokes `campaign.onSharesTransfer(from, to, value)` (callable exclusively by `msg.sender == address(investmentShares)`). Let $\Delta = \text{int256}(M \cdot \text{value})$:
   - **Mint (`from == address(0)`, `to != address(0)`)**: the new holder moves from $b_{\text{to}}$ to $b_{\text{to}} + \text{value}$ and must not receive any revenue prior to minting:
     $$C'_{\text{to}} = C_{\text{to}} - \Delta$$
   - **Burn (`from != address(0)`, `to == address(0)`, for example during `claimDefaultRefund()`)**: the holder moves from $b_{\text{from}}$ to $b_{\text{from}} - \text{value}$ but retains in full all operating revenues accrued and not yet withdrawn prior to liquidation:
     $$C'_{\text{from}} = C_{\text{from}} + \Delta$$
   - **Secondary Transfer (`from != address(0)` and `to != address(0)`)**: the seller `from` freezes unclaimed past dividends while the buyer `to` is neutralized with respect to past dividends and will only capture future increments $M_{\text{future}} - M$:
     $$C'_{\text{from}} = C_{\text{from}} + \Delta \quad \text{and} \quad C'_{\text{to}} = C_{\text{to}} - \Delta$$

**Algebraic invariance verification at the exact instant $t$ of a secondary transfer:**
- For the seller (`from`), with new balance $b'_{\text{from}} = b_{\text{from}} - \text{value}$:
  $$M \cdot (b_{\text{from}} - \text{value}) + (C_{\text{from}} + M \cdot \text{value}) = M \cdot b_{\text{from}} + C_{\text{from}}$$
  Their accumulated dividends remain strictly identical down to the exact wei before and after the sale, without forcing a `claimRevenue` withdrawal during the purchase transaction.
- For the buyer (`to`), with new balance $b'_{\text{to}} = b_{\text{to}} + \text{value}$:
  $$M \cdot (b_{\text{to}} + \text{value}) + (C_{\text{to}} - M \cdot \text{value}) = M \cdot b_{\text{to}} + C_{\text{to}}$$
  Their withdrawable dividend balance at $t^+$ is unchanged; upon a subsequent distribution raising $M$ to $M + \delta M$, their additional gain will be exactly $\lfloor \delta M \cdot (b_{\text{to}} + \text{value}) / 2^{128} \rfloor$.

---

#### 3.3.4 `InvestmentShares.sol` Contract (v1 Core)

`InvestmentShares` is a singleton `ERC1155Supply` (OpenZeppelin v5) contract shared across all platform campaigns, where the token identifier is `tokenId = campaignId`.

**Rules implemented in the `_update(address from, address to, uint256[] memory ids, uint256[] memory values)` override:**

```solidity
function _update(
    address from,
    address to,
    uint256[] memory ids,
    uint256[] memory values
) internal override(ERC1155Supply) {
    // 1. Recipient KYC check for any mint or transfer (excluding burn to address(0))
    if (to != address(0)) {
        if (!identityRegistry.isVerified(to)) {
            revert RecipientNotKycVerified(to);
        }
    }
    // 2. Sender KYC check during peer-to-peer transfer (prevents evasion from a frozen account)
    if (from != address(0) && to != address(0)) {
        if (!identityRegistry.isVerified(from)) {
            revert SenderNotKycVerified(from);
        }
    }

    for (uint256 i = 0; i < ids.length; ++i) {
        uint256 campaignId = ids[i];
        address campaignAddr = campaignByTokenId[campaignId];
        if (campaignAddr == address(0)) revert UnknownCampaignToken(campaignId);

        IInvestmentCampaign campaign = IInvestmentCampaign(campaignAddr);

        // 3. Check absence of active vote lock and compatible campaign state for P2P transfer
        if (from != address(0) && to != address(0)) {
            if (block.timestamp < campaign.voteTransferLockUntil(from)) {
                revert SharesLockedDuringActiveVote(from, campaign.voteTransferLockUntil(from));
            }
            if (campaign.isDefaulted()) {
                revert TransfersDisabledInDefault(campaignId);
            }
        }

        // 4. ERC-2222 dividend correction synchronization BEFORE mutating balances
        campaign.onSharesTransfer(from, to, values[i]);
    }

    super._update(from, to, ids, values);
}
```

---

#### 3.3.5 `SecondaryMarket.sol` Contract (v1 Core)

The `SecondaryMarket` contract enables regulated over-the-counter transfer (*atomic delivery-versus-payment*) of `ERC-1155` shares for ETH, paired with an `EIP-712` legal consent from the buyer bound to the campaign's `legalDocCid`.

**Non-Custodial Approval Listing model:**
- To ensure that any listing shown in the order book is genuinely executable while letting the seller cancel at any time without third-party fees, the seller approves `SecondaryMarket` via `setApprovalForAll(address(secondaryMarket), true)`; `createListing` verifies that the seller actually holds `shareAmount` unlocked shares. During `buyShares`, `SecondaryMarket` verifies all invariants and executes in a single atomic transaction:
  1. Verifies that `listing.active == true`, that the campaign is in state `EnExecution` or `Cloturee`, and that `msg.value == listing.totalPriceWei` (exact amount, preventing unsolicited partial fills or in-flight price changes).
  2. Verifies `identityRegistry.isAuthorizedInvestor(msg.sender)` and `identityRegistry.isVerified(listing.seller)`.
  3. Verifies the buyer's `EIP-712` signature over the struct `ShareTransferAgreement(uint256 listingId, uint256 campaignId, address seller, address buyer, uint256 shareAmount, uint256 totalPriceWei, string legalDocCid, uint256 nonce, uint256 deadline)`, where `legalDocCid` is read dynamically from `InvestmentCampaign(campaignAddr).legalDocCid()`.
  4. Sets `listing.active = false` (CEI + `nonReentrant`).
  5. Calls `investmentShares.safeTransferFrom(listing.seller, msg.sender, listing.campaignId, listing.shareAmount, "")` (which automatically triggers KYC enforcement and `ERC-2222` recalculation in `_update`).
  6. Credits the sale proceeds to `pendingSellerProceeds[listing.seller] += msg.value`. **Chosen design: pure Pull-over-Push accounting (`withdrawProceeds()`)**, ensuring full consistency with Security Invariant #6 and eliminating any reentrancy or griefing vector from a malicious seller contract rejecting ETH.

---

#### 3.3.6 v2 Extension Contracts: `NotaryMultisig.sol` and `ActAmendment.sol`

Although scheduled for tier **v2**, their interfaces are fully specified to guarantee immediate upward compatibility with **v1** contracts:

1. **`NotaryMultisig.sol` ($M$-of-$N$ Notary College)**:
   - Deployed with an initial list of $N$ distinct notarial addresses (`N >= 3`) and a threshold `threshold = M` (`1 < M <= N`, typically 2-of-3).
   - In **v2**, the `NotaryMultisig` contract address receives `NOTARY_ROLE` and `DEFAULT_ADMIN_ROLE` in `IdentityRegistry` (revoking the unilateral power of a single notary for critical actions: `revokeIdentity`, `resolveDispute` on `InvestmentCampaign`, and `ratifyAmendmentByNotary` on `ActAmendment`).
   - Decision lifecycle: `submitProposal(target, callData, justificationCid)` by a college member $\rightarrow$ `approveProposal(proposalId)` by $M$ distinct notaries $\rightarrow$ `executeProposal(proposalId)` executing `target.call(callData)` with replay protection and proposal expiration.
2. **`ActAmendment.sol` (Immutable Chain of IPFS Addenda)**:
   - Without ever altering the initial `legalDocCid` variable of `InvestmentCampaign` (which remains the original authentic deed), `ActAmendment` maintains a per-campaign linked list of records:
     ```solidity
     struct AmendmentRecord {
         uint256 amendmentId;
         string  cid;              // IPFS CID of the new encrypted addendum
         string  previousCid;      // Must match exactly the last ratified CID (or initial legalDocCid)
         address proposer;         // Campaign issuer
         uint64  proposedAt;
         uint64  votingDeadline;
         uint256 approvalsWeight;  // Weight of ERC-1155 shares that approved
         bool    investorApproved; // True if approvalsWeight > 50% of initialTotalShares
         bool    notaryRatified;   // True after validation by NOTARY_ROLE / NotaryMultisig
         bool    ratified;         // Active only when investorApproved && notaryRatified
     }
     ```
   - `SecondaryMarket` and the `/verify` page then query `getLatestEffectiveCid(campaignId)` (returning the latest ratified `cid` while displaying the full history starting from `legalDocCid`).

---

### 3.4 Detailed State Machine and Matrix of Allowed Transitions

The state diagram below formalizes the deterministic automaton governing `InvestmentCampaign`, followed by the exhaustive matrix of access guards and temporal preconditions.

```mermaid
stateDiagram-v2
    [*] --> Active : CampaignFactory.createCampaign() [deposit >= 5% + milestone sum = 100%]

    Active --> Active : invest() [VERIFIED INVESTOR + valid EIP-712 + now < deadline + total <= hardCap]
    Active --> Echouee : finalizeCampaign() [now >= deadline AND totalRaised < fundingGoal]
    Active --> EnExecution : finalizeCampaign() [(now >= deadline AND totalRaised >= fundingGoal) OR totalRaised == hardCap]

    Echouee --> Echouee : refund() [contributions > 0] / withdrawIssuerDeposit() [deposit > 0]

    EnExecution --> EnExecution : submitMilestoneProof() / voteOnMilestone() / withdrawMilestone() [remaining milestones]
    EnExecution --> EnExecution : distributeRevenue() / claimRevenue() / SecondaryMarket.buyShares()
    EnExecution --> Cloturee : withdrawMilestone() [last milestone paid, principalEscrow == 0]
    EnExecution --> EnLitige : initiateDispute() [milestone expired OR rejectionCount >= 2]

    EnLitige --> EnExecution : resolveDispute(false) [NOTARY_ROLE grants additional time]
    EnLitige --> EnDefaut : resolveDispute(true) [NOTARY_ROLE] OR voteConfirmDefault() [supermajority >= 66.67%]

    EnDefaut --> EnDefaut : claimDefaultRefund() [burns ERC-1155 shares -> pro rata principal + deposit]
    EnDefaut --> EnDefaut : claimRevenue() [remaining revenues accrued before default]

    Cloturee --> Cloturee : withdrawIssuerDeposit() / distributeRevenue() / claimRevenue() / SecondaryMarket.buyShares()
```

**Formal matrix of state transitions and operations:**

| Source State | Triggering Action / Function | Authorized Actor | Temporal Guards and State Conditions | Target State | Accounting and Token Effects |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(Init)` | `createCampaign` | `VERIFIED` Issuer (`ISSUER_ROLE`) | `deadline > now`, `msg.value >= 5% fundingGoal`, $\sum \text{bps} = 10\,000$ | `Active` | `issuerDepositBalance = msg.value`, `tokenId` registered. |
| `Active` | `invest` | `VERIFIED` Investor (`INVESTOR_ROLE`) | `now < deadline`, `now <= sigDeadline`, `totalRaised + msg.value <= hardCap`, EIP-712 signature on `legalDocCid` | `Active` | `contributions[u] += v`, `totalRaised += v`, `principalEscrow += v`. |
| `Active` | `finalizeCampaign` | Any account | `now >= deadline` and `totalRaised < fundingGoal` | `Echouee` | Opens `refund()` and `withdrawIssuerDeposit()`. |
| `Active` | `finalizeCampaign` | Any account | (`now >= deadline` and `totalRaised >= fundingGoal`) or `totalRaised == hardCap` | `EnExecution` | Computes `initialTotalShares`, mints `ERC-1155` shares to investors. |
| `Echouee` | `refund` | Initial subscriber | `contributions[msg.sender] > 0` | `Echouee` | `contributions = 0`, `principalEscrow -= v`, ETH sent via Pull. |
| `EnExecution` | `withdrawMilestone` | `issuer` only | `mIndex == currentMilestoneIndex`, `milestone.status == Approved`, `mIndex < last` | `EnExecution` | `principalEscrow -= tranche`, `currentMilestoneIndex++`, ETH sent. |
| `EnExecution` | `withdrawMilestone` | `issuer` only | `mIndex == last`, `milestone.status == Approved` | `Cloturee` | `principalEscrow = 0`, unlocks `withdrawIssuerDeposit()`. |
| `EnExecution` | `initiateDispute` | Share holder or `NOTARY_ROLE` | `now > milestone.deadline` (not paid/approved) OR `rejectionCount >= 2` | `EnLitige` | Immediate freeze on all issuer tranche withdrawals. |
| `EnLitige` | `resolveDispute(false, ...)` | `NOTARY_ROLE` (v1) / `NotaryMultisig` (v2) | Favorable arbitration with IPFS justification | `EnExecution` | Extends `milestone.deadline`, resets `rejectionCount` to `0`. |
| `EnLitige` | `resolveDispute(true, ...)` or `voteConfirmDefault` | `NOTARY_ROLE` or Investors ($\ge 66.67\%$ after grace period) | Default confirmed | `EnDefaut` | Deposit slashing: `defaultRefundPool = principalEscrow + issuerDepositBalance`, secondary transfers frozen. |
| `EnDefaut` | `claimDefaultRefund` | `ERC-1155` share holder | `balanceOf(msg.sender, campaignId) > 0` | `EnDefaut` | Burns shares, pays pro rata share of remaining principal + slashed deposit. |
| `Cloturee` | `distributeRevenue` / `claimRevenue` | `issuer` / `VERIFIED` holders | Post-delivery operations with no time limit | `Cloturee` | $O(1)$ update of `magnifiedDividendPerShare` and individual withdrawals. |

---

## 4. Sequence Diagrams of Critical Business Flows

This section models end-to-end the six major protocol flows through numbered `Mermaid` sequence diagrams, accompanied by exact exchange formats between actors, the browser, the Kubo node, and EVM contracts.

### 4.1 Flow 1: KYC Onboarding and Encryption Public Key Registration

This flow illustrates how Salma (prospective investor) or Youssef (prospective issuer) locally generates an asymmetric cryptographic key pair, submits the public key on-chain, presents civil identity documents off-chain to the notary, and obtains accreditation without any plaintext personal data touching the blockchain.

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Salma or Youssef)
    participant DApp as React Frontend + Web Crypto API
    participant MM as MetaMask Wallet
    participant IR as IdentityRegistry Contract
    actor Notary as Verifying Notary

    User->>DApp: Requests regulated account opening
    DApp->>DApp: crypto.subtle.generateKey(RSA-OAEP 2048, SHA-256, extractable=true)
    DApp->>DApp: Exports public key as SPKI DER and encrypts local private key (PKCS8)
    DApp->>MM: Prepares tx submitIdentityRequest(encryptionPubKeyBytes)
    MM-->>User: Requests transaction signature confirmation
    User->>MM: Confirms transaction
    MM->>IR: submitIdentityRequest(encryptionPubKeyBytes)
    IR->>IR: Records status = PENDING and encryptionPublicKey
    IR-->>DApp: Emits IdentityRequested(userAddr, encryptionPubKeyBytes)

    User->>Notary: Submits off-chain KYC dossier (CIN / Passport + EOA address)
    Notary->>Notary: Verifies document authenticity and generates 256-bit secret notarySalt
    Notary->>Notary: Computes saltedHash = keccak256("MA", sha256(CIN), notarySalt)
    Notary->>MM: Signs tx verifyIdentity(userAddr, saltedHash, roleMask, "")
    MM->>IR: verifyIdentity(userAddr, saltedHash, roleMask, "")
    IR->>IR: Verifies caller has NOTARY_ROLE and saltedHash uniqueness
    IR->>IR: Sets status = VERIFIED and grants INVESTOR_ROLE and/or ISSUER_ROLE
    IR-->>DApp: Emits IdentityVerified(userAddr, saltedHash, roleMask, notaryAddr)
    DApp-->>User: Automatically unlocks role-specific business views
```

**Key technical points of Flow 1:**
- The `notarySalt` (32 random bytes stored in the notary office's sealed register alongside the physical deed or off-chain legal archive) prevents dictionary or brute-force attacks against Moroccan CIN numbers (whose raw entropy space would otherwise be too small against `keccak256` precomputation).
- In the event of subsequent litigation, the notary can prove before a state court the exact correspondence between the Ethereum address `0x...` and the civil identity by disclosing `(countryISO, CIN, notarySalt)` to the magistrate without exposing any other user in the registry.

---

### 4.2 Flow 2: Campaign Creation, Dual Encrypted IPFS Dossier, and Deposit Lock

This flow details the creation of the Riad de Fes campaign (goal `50 ETH`, share price `0.05 ETH` for `1,000` shares, issuer deposit of `5 ETH` or `10%`) by Youssef, including the dual upload to the local Kubo node.

```mermaid
sequenceDiagram
    autonumber
    actor Issuer as VERIFIED Issuer (Youssef)
    participant DApp as Frontend + Web Crypto API
    participant Kubo as Local IPFS Kubo Node (port 5001)
    participant IR as IdentityRegistry Contract
    participant CF as CampaignFactory Contract
    participant IC as New InvestmentCampaign Contract
    participant IS as InvestmentShares Contract

    Issuer->>DApp: Enters parameters (50 ETH, 3 milestones 40%/35%/25%) and uploads PDF files
    DApp->>IR: getIdentity(issuerAddr) and getIdentity(notaryAddr)
    IR-->>DApp: Returns encryptionPublicKey of Issuer and Notary

    DApp->>DApp: Generates symmetric key DEK (AES-256-GCM) + random 96-bit IV per document
    DApp->>DApp: Encrypts investment contract, property deed, and financial plan in AES-GCM
    DApp->>DApp: Wraps DEK via RSA-OAEP for Issuer (wrappedKeyIssuer) and Notary (wrappedKeyNotary)
    DApp->>Kubo: POST /api/v0/add (EncryptedLegalBundle JSON) + pin=true
    Kubo-->>DApp: Returns deterministic legalDocCid (CIDv1)

    DApp->>Kubo: POST /api/v0/add (Plaintext PublicCampaignMetadata JSON) + pin=true
    Kubo-->>DApp: Returns publicMetadataCid

    DApp->>CF: createCampaign(CampaignParams, MilestoneInput[3]) [msg.value = 5 ETH]
    CF->>IR: isAuthorizedIssuer(issuerAddr) and isNotary(designatedNotary)
    IR-->>CF: true
    CF->>CF: Validates deposit >= 5%, milestone sum == 10000 bps, monotonic deadlines
    CF->>IC: new InvestmentCampaign(campaignId, issuerAddr, params, milestones) [5 ETH]
    IC->>IC: Seals immutables, issuerDepositBalance = 5 ether, stores initial wrappedKeys
    CF->>IS: registerCampaignToken(campaignId, address(IC))
    CF-->>DApp: Emits CampaignCreated(campaignId, campaignAddr, issuerAddr, 50 ether, deadline, legalDocCid)
```

---

### 4.3 Flow 3: Encrypted Dossier Access, IPFS CID Verification, and EIP-712 Signed Investment

This flow shows how Salma obtains cryptographic access to the riad's legal dossier, verifies locally that the file downloaded from Kubo matches the `legalDocCid` anchored in `InvestmentCampaign`, signs her structured `EIP-712` consent in MetaMask, and invests `15 ETH` (`300 shares`).

```mermaid
sequenceDiagram
    autonumber
    actor Investor as VERIFIED Investor (Salma)
    actor Issuer as Issuer or Notary
    participant DApp as Frontend + Web Crypto API
    participant Kubo as Kubo Gateway (port 8080)
    participant MM as MetaMask Wallet
    participant IC as InvestmentCampaign Contract
    participant IR as IdentityRegistry Contract

    Investor->>DApp: Opens Riad de Fes campaign and requests legal dossier access
    Issuer->>DApp: Decrypts DEK locally, reads Salma pubKey from IdentityRegistry, wraps DEK
    Issuer->>IC: grantDocumentAccess(salmaAddr, wrappedKeyForSalma)
    IC-->>DApp: Emits DocumentAccessGranted(salmaAddr, issuerAddr)

    DApp->>IC: Reads legalDocCid and getWrappedDocumentKey(salmaAddr)
    DApp->>Kubo: GET /ipfs/legalDocCid
    Kubo-->>DApp: Returns EncryptedLegalBundle JSON
    DApp->>DApp: Recomputes CIDv1 (sha2-256) locally and verifies exact equality with legalDocCid
    DApp->>DApp: Unwraps DEK with Salma RSA private key and decrypts PDFs in AES-256-GCM
    DApp-->>Investor: Displays decrypted legal documents and verified CID integrity indicator

    Investor->>DApp: Enters 15 ETH investment (300 shares) and confirms deed acceptance
    DApp->>IC: nonces(salmaAddr)
    IC-->>DApp: Returns current nonce (e.g., 0)
    DApp->>MM: eth_signTypedData_v4 (InvestmentCampaign Domain + InvestmentConsent EIP-712)
    MM-->>Investor: Clearly displays campaignId, legalDocCid, amountWei=15 ETH, nonce=0, sigDeadline
    Investor->>MM: Signs EIP-712 consent off-chain
    MM-->>DApp: Returns ECDSA signature (65 bytes r, s, v)

    DApp->>MM: Sends tx invest(legalDocCid, sigDeadline, signature) with value = 15 ETH
    MM->>IC: invest(legalDocCid, sigDeadline, signature) [msg.value = 15 ETH]
    IC->>IR: isAuthorizedInvestor(salmaAddr)
    IR-->>IC: true
    IC->>IC: Checks now < deadline, sharePrice multiple, CID equality, _useNonce(salmaAddr)
    IC->>IC: Checks ECDSA.recover(_hashTypedDataV4(structHash), signature) == salmaAddr
    IC->>IC: Updates contributions[salma] += 15 ETH, totalRaised += 15 ETH, principalEscrow += 15 ETH
    IC-->>DApp: Emits Invested(salmaAddr, 15 ether, 300, 0)
```

**Exact specification of the `EIP-712` domain and typed message verified on-chain:**

```solidity
// EIP-712 Domain computed per InvestmentCampaign instance:
EIP712Domain(
    string name,              // "NotarizedCrowdfundingCampaign"
    string version,           // "1"
    uint256 chainId,          // 31337 on local Hardhat
    address verifyingContract // Unique address of the target InvestmentCampaign contract
)

// On-chain structHash computation:
bytes32 structHash = keccak256(
    abi.encode(
        INVESTMENT_CONSENT_TYPEHASH,
        campaignId,
        msg.sender,
        keccak256(bytes(signedLegalCid)), // Normative EIP-712 encoding for dynamic string types
        msg.value,
        currentNonce,
        sigDeadline
    )
);
bytes32 digest = _hashTypedDataV4(structHash);
address signer = ECDSA.recover(digest, signature);
if (signer != msg.sender) revert InvalidEip712Signature();
```

---

### 4.4 Flow 4: Milestone Cycle, ERC-1155 Weighted Voting, Dispute, and Default Procedure

This flow covers both post-fundraising branches once the `50 ETH` goal is reached (`finalizeCampaign()` having minted the `1,000 shares` in `InvestmentShares`): first, nominal milestone validation with tranche release; second, the alternative default case leading to slashing of the `5 ETH` deposit.

```mermaid
sequenceDiagram
    autonumber
    actor Issuer as Issuer (Youssef)
    actor Investors as Investors (Salma, Omar, Karim)
    actor Notary as Arbitrating Notary (or v2 Multisig)
    participant Kubo as Local IPFS Kubo
    participant IC as InvestmentCampaign Contract
    participant IS as InvestmentShares Contract

    Note over IC,IS: Campaign in EnExecution state (50 ETH in principalEscrow, 5 ETH in issuerDepositBalance, 1000 shares)

    Issuer->>Kubo: Uploads acquisition proof (encrypted deed/invoice) -> obtains proofCid
    Issuer->>IC: submitMilestoneProof(0, proofCid)
    IC->>IC: Sets milestone 0 to Submitted and sets votingDeadline = now + milestoneVotePeriod

    Investors->>IC: voteOnMilestone(0, support)
    IC->>IS: balanceOf(voter, campaignId)
    IS-->>IC: Returns voting weight (e.g., Salma 300, Omar 400)
    IC->>IC: Locks voter transfers until votingDeadline and accumulates votesFor / votesAgainst

    alt Case A - Quorum (>= 50%) and Majority (votesFor > votesAgainst) met
        Issuer->>IC: finalizeMilestoneVote(0)
        IC->>IC: Sets milestone 0 to Approved
        Issuer->>IC: withdrawMilestone(0)
        IC->>IC: Marks milestone 0 Paid, currentMilestoneIndex = 1, principalEscrow -= 20 ETH (CEI + nonReentrant)
        IC-->>Issuer: Transfers 20 ETH (40% tranche)
    else Case B - Expiration without proof OR 2 consecutive rejections on next milestone
        Investors->>IC: initiateDispute(1, disputeReasonCid)
        IC->>IC: Sets milestone 1 to Disputed and state = EnLitige (issuer withdrawals frozen)
        alt Arbitration favorable to issuer (justified delay)
            Notary->>IC: resolveDispute(false, 15 days, resolutionCid)
            IC->>IC: Extends milestone 1 deadline, resets status = Pending and state = EnExecution
        else Default confirmed (Notary arbitration OR investor supermajority >= 66.67%)
            Notary->>IC: resolveDispute(true, 0, resolutionCid)
            IC->>IC: Deposit slashing -> defaultRefundPool = 30 ETH remaining + 5 ETH deposit = 35 ETH
            IC->>IC: Sets state = EnDefaut
            Investors->>IC: claimDefaultRefund()
            IC->>IS: balanceOf(investor, campaignId) then burnFromCampaign(investor, campaignId, shares)
            IC-->>Investors: Pays pro rata share via Pull (e.g., 300/1000 * 35 ETH = 10.5 ETH for Salma)
        end
    end
```

---

### 4.5 Flow 5: $O(1)$ Revenue Distribution, P2P Secondary Transfer, and Dividend Synchronization

This flow illustrates the most subtle interaction in the system: Youssef deposits a first wave of riad rental revenues (`10 ETH`), Salma lists `100` of her `300` shares for sale to Nadia without having claimed her dividends yet, Nadia purchases those `100` shares on `SecondaryMarket` via atomic swap with an `EIP-712` addendum signature, then Youssef deposits a second wave of revenues (`10 ETH`) and each party withdraws her exact entitlement in constant $O(1)$ time.

```mermaid
sequenceDiagram
    autonumber
    actor Issuer as Issuer (Youssef)
    actor Seller as Seller (Salma - 300 shares)
    actor Buyer as VERIFIED Buyer (Nadia - 0 shares)
    participant MM as MetaMask
    participant SM as SecondaryMarket Contract
    participant IS as InvestmentShares Contract
    participant IC as InvestmentCampaign Contract
    participant IR as IdentityRegistry Contract

    Issuer->>IC: distributeRevenue() [msg.value = 10 ETH]
    IC->>IC: revenueEscrow += 10 ETH, M = (10 ETH * 2^128) / 1000 = 0.01 ETH * 2^128
    Note over Seller,IC: Salma has accrued 3 ETH in unclaimed dividends (M * 300 / 2^128)

    Seller->>IS: setApprovalForAll(address(SecondaryMarket), true)
    Seller->>SM: createListing(campaignId, shareAmount=100, totalPriceWei=6 ether)
    SM-->>Buyer: Emits ListingCreated(listingId=1, campaignId, salma, 100 shares, 6 ETH)

    Buyer->>MM: Signs EIP-712 ShareTransferAgreement(listingId=1, campaignId, salma, nadia, 100, 6 ETH, legalDocCid, nonce, deadline)
    Buyer->>SM: buyShares(1, sigDeadline, buyerSignature) [msg.value = 6 ETH]
    SM->>IR: Verifies isAuthorizedInvestor(nadia) and isVerified(salma)
    SM->>SM: Verifies Nadia EIP-712 signature, msg.value == 6 ETH, deactivates listingId=1 (CEI)
    SM->>IS: safeTransferFrom(salma, nadia, campaignId, 100, "")
    IS->>IR: Verifies in _update that salma and nadia are VERIFIED and not vote-locked
    IS->>IC: onSharesTransfer(salma, nadia, 100)
    IC->>IC: C[salma] += int256(M * 100) (+1 ETH * 2^128) and C[nadia] -= int256(M * 100) (-1 ETH * 2^128)
    IS->>IS: Updates ERC-1155 balances (Salma = 200 shares, Nadia = 100 shares)
    SM->>SM: Credits pendingSellerProceeds[salma] += 6 ETH

    Seller->>SM: withdrawProceeds()
    SM-->>Seller: Transfers 6 ETH (secondary sale proceeds)

    Issuer->>IC: distributeRevenue() [msg.value = 10 ETH]
    IC->>IC: revenueEscrow += 10 ETH, M increases to 0.02 ETH * 2^128

    Seller->>IC: claimRevenue()
    IC-->>Seller: Pays 5 ETH (3 ETH accrued before sale + 2 ETH accrued after)
    Buyer->>IC: claimRevenue()
    IC-->>Buyer: Pays 1 ETH (strictly from the post-purchase distribution)
```

---

### 4.6 Flow 6: Notarized PDF Certificate Generation and Public Verification on `/verify`

This flow demonstrates the bridge between the on-chain deed and offline documentary proof: client-side generation of a PDF certificate and its instant, wallet-free verification by any third party (public authority, bank, prospective buyer, defense jury) through the `/verify` route.

```mermaid
sequenceDiagram
    autonumber
    actor Holder as Investor (Salma or Nadia)
    participant DApp as Frontend PDF Generator
    actor Verifier as Third-Party Verifier (No MetaMask)
    participant VerifyUI as Public /verify Page
    participant IC as InvestmentCampaign Contract
    participant IS as InvestmentShares Contract
    participant IR as IdentityRegistry Contract

    Holder->>DApp: Clicks "Download my notarized deed certificate"
    DApp->>IC: Reads campaignId, legalDocCid, state, fundingGoal, initialTotalShares and Invested / TransferSingle events
    DApp->>IS: balanceOf(holderAddr, campaignId)
    IS-->>DApp: Returns current share balance (e.g., 200 shares)
    DApp->>DApp: Computes control fingerprint certFingerprint = keccak256(chainId, campaignAddr, holderAddr, legalDocCid, txHash)
    DApp->>DApp: Generates PDF (identifiers, share ratio, CID, txHash, block timestamp) + QR Code URL /verify?...
    DApp-->>Holder: Downloads Certificat_Acte_Campagne_id_addr.pdf

    Holder->>Verifier: Presents printed or digital PDF
    Verifier->>VerifyUI: Scans QR Code (opens /verify with campaign, holder, cid, and tx)
    VerifyUI->>IC: Read-only JSON-RPC call (local JsonRpcProvider) to read legalDocCid, state, initialTotalShares
    VerifyUI->>IC: eth_getTransactionReceipt(txHash) -> verifies anchor block and execution success
    VerifyUI->>IS: balanceOf(holderAddr, campaignId)
    IS-->>VerifyUI: Returns real-time on-chain balance
    VerifyUI->>IR: getIdentity(holderAddr) -> reads current KYC status (VERIFIED / REVOKED)
    alt Authentic deed and shares still held
        VerifyUI-->>Verifier: Displays "AUTHENTIC CERTIFICATE - ACTIVE HOLDING" (e.g., 200 / 1000 shares, 20.00%)
    else Authentic deed but shares partially or fully transferred on SecondaryMarket
        VerifyUI-->>Verifier: Displays "AUTHENTIC HISTORY - MODIFIED HOLDING" with exact current on-chain balance
    else Altered CID, non-existent transaction, or contract not recognized by CampaignFactory
        VerifyUI-->>Verifier: Displays "ALERT - INVALID OR FORGED DOCUMENT"
    end
```

---

## 5. Cryptographic Architecture and IPFS Storage

Decentralized storage on IPFS relies on content addressing: any node knowing the `CID` of a block can retrieve its raw binary content. To reconcile this structural transparency with the notarial confidentiality required by Idea 2 of the project brief (protecting the property deed, private shareholder agreement clauses, and detailed cost estimates), the platform implements a **Client-Side Envelope Encryption** scheme built exclusively on the W3C **Web Crypto API** (`window.crypto.subtle`).

### 5.1 Complete Hybrid Encryption Scheme (AES-256-GCM + RSA-OAEP-2048)

The protocol separates bulk symmetric encryption of evidentiary documents (*Data Encryption Key* — `DEK`) from individual asymmetric key wrapping (*Key Encryption Key* — `KEK`) for each authorized actor.

```mermaid
flowchart LR
    subgraph IssuerBrowser["Issuer Browser (Encryption Before Publication)"]
        PDFs["Plaintext PDF Files (Contract, Property Deed, Financial Plan)"]
        DEK["Ephemeral Symmetric Key DEK (AES-256, 256-bit CSPRNG)"]
        IV["Unique Initialization Vector per File (96-bit CSPRNG IV)"]
        GCM["Authenticated Encryption AES-256-GCM (128-bit MAC Tag)"]
        Wrap["RSA-OAEP-2048 (SHA-256) Key Wrapping per Recipient"]
    end

    subgraph StorageAndChain["Immutable Anchoring and Key Ring"]
        Bundle["EncryptedLegalBundle JSON on IPFS Kubo (legalDocCid)"]
        KeyRing["wrappedDocumentKeys Mapping in InvestmentCampaign"]
    end

    subgraph InvestorBrowser["VERIFIED Investor Browser (Authorized Reading)"]
        PrivKey["Investor Local RSA Private Key (IndexedDB / PKCS8)"]
        Unwrap["RSA-OAEP Unwrapping -> DEK Restored in RAM"]
        Decrypt["AES-256-GCM Decryption and Authenticity Verification"]
        ClearPDF["Local In-Memory PDF Rendering (Temporary Blob URL)"]
    end

    PDFs --> GCM
    DEK --> GCM
    IV --> GCM
    GCM -->|"Ciphertexts + IVs + SHA-256"| Bundle

    DEK --> Wrap
    Wrap -->|"Issuer + Notary wrappedKey"| Bundle
    Wrap -->|"grantDocumentAccess(investor, wrappedKey)"| KeyRing

    Bundle -->|"Local CIDv1 Verification"| Decrypt
    KeyRing -->|"Read wrappedKey"| Unwrap
    PrivKey --> Unwrap
    Unwrap -->|"Restored DEK"| Decrypt
    Decrypt --> ClearPDF
```

**Normative cryptographic parameters (v1):**

| Primitive | Web Crypto API Algorithm | Exact Parameters | Security Role |
| :--- | :--- | :--- | :--- |
| **Randomness generation** | `crypto.getRandomValues` | OS kernel CSPRNG (Fedora Linux `/dev/urandom`) | Draws `DEK`, 96-bit `IV` values, and `PBKDF2` / `notarySalt` salts. |
| **Document encryption** | `AES-GCM` | `256-bit` key, `iv: 12 bytes` (96 bits, unique per file), `tagLength: 128` | Authenticated confidentiality and integrity (AEAD): altering a single bit of ciphertext or AAD causes `crypto.subtle.decrypt` to fail. |
| **Additional Authenticated Data (AAD)** | `additionalData` in `AesGcmParams` | `UTF-8("NotarizedCampaign:v1:" + issuerAddress + ":" + docId)` | Cryptographically binds each encrypted file to its issuer and documentary role (prevents substituting one file for another within the same bundle). |
| **Key wrapping (`DEK`)** | `RSA-OAEP` | `modulusLength: 2048`, `publicExponent: 65537`, `hash: "SHA-256"` | `crypto.subtle.wrapKey("raw", dek, recipientPubKey, { name: "RSA-OAEP" })` produces a `256-byte` block decryptable only by the holder of the corresponding private key. |
| **Local private key protection** | `PBKDF2` + `AES-GCM` | `PBKDF2-HMAC-SHA256` (`600,000` iterations, 16-byte salt) deriving an `AES-256-GCM` key | Encrypts the `PKCS#8` export when saving to disk or persistent browser storage. |

*(Extension note: the public key format stored as `bytes` in `IdentityRegistry` is prefixed with an algorithm descriptor in the JSON manifest, enabling **v2** to transparently adopt `ECDH P-256 + HKDF-SHA256 + AES-KW-256` to shrink on-chain public keys from `294 bytes` in SPKI RSA-2048 to `91 bytes` in SPKI P-256.)*

---

### 5.2 Exact JSON Structure of IPFS Objects (Public Dossier and Encrypted Bundle)

Each campaign produces two distinct JSON artifacts pinned on the local Kubo daemon. To ensure deterministic `CIDv1` generation, JSON keys are serialized in canonical order (UTF-8 lexicographical sort without superfluous whitespace) and added to Kubo with `cid-version=1` and `hash=sha2-256`.

#### 5.2.1 Plaintext Public Manifest (`publicMetadataCid`)

Freely accessible to unconnected visitors to populate the project catalog without disclosing sensitive asset information:

```json
{
  "schemaVersion": "1.0.0",
  "projectType": "REAL_ESTATE_NOTARIZED_DEED",
  "title": "Rehabilitation du Riad Dar Al-Andalus en maison d'hotes - Medina de Fes",
  "shortSummary": "Acquisition et restauration complete d'un riad historique de 420 m2 avec exploitation hoteliere partagee.",
  "location": {
    "city": "Fes",
    "district": "Quartier Ziat, Medina",
    "countryCode": "MA"
  },
  "issuerDisplayCode": "Porteur verifie #0x7099...79C8",
  "financialSummary": {
    "fundingGoalEth": "50.0",
    "hardCapEth": "50.0",
    "sharePriceEth": "0.05",
    "totalShares": 1000,
    "issuerDepositEth": "5.0"
  },
  "milestonesPlan": [
    {
      "index": 0,
      "title": "Signature de l'acte d'acquisition definitif",
      "percentageBps": 4000,
      "deliverableDescription": "Attestation notariale de transfert foncier et quittance d'enregistrement"
    },
    {
      "index": 1,
      "title": "Gros oeuvre, consolidation structurelle et reseaux",
      "percentageBps": 3500,
      "deliverableDescription": "Rapport du bureau d'etudes techniques et factures acquittees"
    },
    {
      "index": 2,
      "title": "Finitions artisanales (zellige, cedre), ameublement et ouverture",
      "percentageBps": 2500,
      "deliverableDescription": "Autorisation d'exploitation maison d'hotes classement 1ere categorie"
    }
  ],
  "createdAtIso": "2026-11-29T10:00:00Z"
}
```

#### 5.2.2 Confidential Encrypted Legal Bundle (`legalDocCid`)

This immutable file constitutes the exact object covered by investors' `EIP-712` consent:

```json
{
  "schemaVersion": "1.0.0",
  "encryptionSuite": {
    "contentCipher": "AES-256-GCM",
    "ivLengthBytes": 12,
    "tagLengthBits": 128,
    "keyWrapCipher": "RSA-OAEP-2048-SHA256"
  },
  "issuerAddress": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "designatedNotary": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "documents": [
    {
      "docId": "investment-contract",
      "category": "PACTE_INVESTISSEMENT_NOTARIE",
      "mimeType": "application/pdf",
      "originalSizeBytes": 482910,
      "plaintextSha256": "0x8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
      "ciphertextSha256": "0x3c91a7b0e21f8452a9d1b648f77e0219c83a5146e9b0f223d8a14c7e9012f4ab",
      "ivBase64": "r4t9K2mP8xQ1vL0z",
      "aadUtf8": "NotarizedCampaign:v1:0x70997970C51812dc3A010C7d01b50e0d17dc79C8:investment-contract",
      "ciphertextCid": "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku"
    },
    {
      "docId": "property-deed",
      "category": "TITRE_FONCIER_CONSERVATION",
      "mimeType": "application/pdf",
      "originalSizeBytes": 1204512,
      "plaintextSha256": "0x1a79a4d60de6718e8e5b326e338ae5339a12b4c5d6e7f8091a2b3c4d5e6f7081",
      "ciphertextSha256": "0x9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d",
      "ivBase64": "p9L3nQ7wR5yT2kM8",
      "aadUtf8": "NotarizedCampaign:v1:0x70997970C51812dc3A010C7d01b50e0d17dc79C8:property-deed",
      "ciphertextCid": "bafkreig5x4z7m2n8q9w1e3r5t7y9u0i2o4p6a8s0d2f4g6h8j0k2l4z6x8"
    },
    {
      "docId": "financial-plan",
      "category": "PLAN_FINANCEMENT_PREVISIONNEL",
      "mimeType": "application/pdf",
      "originalSizeBytes": 315800,
      "plaintextSha256": "0x5f6e7d8c9b0a1f2e3d4c5b6a798897a6b5c4d3e2f109182736455463728190a1",
      "ciphertextSha256": "0x2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a",
      "ivBase64": "m1N5bV9cX3zL7kJ4",
      "aadUtf8": "NotarizedCampaign:v1:0x70997970C51812dc3A010C7d01b50e0d17dc79C8:financial-plan",
      "ciphertextCid": "bafkreic7v8b9n0m1q2w3e4r5t6y7u8i9o0p1a2s3d4f5g6h7j8k9l0z1x2"
    }
  ],
  "initialKeyRing": {
    "0x70997970C51812dc3A010C7d01b50e0d17dc79C8": "Base64(RSA_OAEP_Wrap(DEK, PubKey_Issuer))",
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266": "Base64(RSA_OAEP_Wrap(DEK, PubKey_Notary))"
  }
}
```

**Dual client-side integrity verification before `EIP-712` signing:**
1. The browser downloads the raw JSON from Kubo, locally recomputes its `CIDv1` (`sha2-256`) multihash, and verifies that it is bit-for-bit identical to `InvestmentCampaign.legalDocCid()` read from the blockchain (protecting against a compromised or lying IPFS gateway).
2. After `AES-256-GCM` decryption of each binary file at `ciphertextCid`, the browser also verifies `sha256(decryptedBytes) === document.plaintextSha256`, guaranteeing that the investor is viewing the exact original document certified at deed creation.

---

### 5.3 Client-Side Key Management and Accepted Limitations

- **Local browser storage**: the RSA key pairs for each Ethereum account are stored in a dedicated `IndexedDB` database (`notarized-crowdfunding-keystore`), indexed by the EIP-55 checksum-normalized Ethereum address (`0x...`).
- **Portability during multi-account demonstrations**: during a defense using multiple MetaMask accounts in the same browser (or two distinct profiles), the address-indexed `IndexedDB` store enables instant switching between the Notary, Youssef, Salma, Omar, and Nadia without overwriting keys. Additionally, an **Export / Import Encrypted Keystore (`.enc.json`)** module encrypts the `PKCS#8` private key with a user passphrase (`PBKDF2` + `AES-256-GCM`) to prevent accidental loss from browser cache clearing.
- **Explicitly accepted cryptographic limitations**:
  1. *No retroactive revocation on an already decrypted file*: as in any rights-management system without a remote hardware enclave, a `VERIFIED` investor who has already downloaded and decrypted a PDF can retain a local copy even if their KYC status later transitions to `REVOKED`. However, they immediately lose access to `DEK` keys for future campaigns, future milestone proofs, and future addenda.
  2. *Private key custody responsibility*: if an investor loses their local RSA private key without an exported backup, their funds and `ERC-1155` shares remain completely intact (being controlled by their MetaMask ECDSA key), and they can publish a new public key via `updateEncryptionPublicKey` and request a new `grantDocumentAccess` call from the issuer or notary to re-wrap the `DEK`.

---

### 5.4 Local IPFS Kubo Node Configuration (CORS and Pinning)

By default, the `ipfs daemon` (Kubo) listens on its RPC API at `http://127.0.0.1:5001` and rejects cross-origin `fetch` requests emitted from the Vite development server (`http://localhost:5173`). An automated initialization script (`scripts/setup-ipfs-cors.sh`) applies the following configuration before launching the local stack:

```bash
#!/usr/bin/env bash
set -euo pipefail

# Idempotent initialization of the local Kubo repository if absent
if [ ! -d "${IPFS_PATH:-$HOME/.ipfs}" ]; then
  ipfs init --profile=test
fi

# Strict CORS allowance restricted to the local Vite frontend
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Origin '["http://localhost:5173", "http://127.0.0.1:5173"]'
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Methods '["PUT", "POST", "GET"]'
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Headers '["Authorization", "Content-Type"]'

# Disable public DHT routing in offline defense mode (fast local profile)
ipfs config Routing.Type none
```

All uploads performed by `IpfsKuboService` explicitly pass the parameters `/api/v0/add?pin=true&cid-version=1` so that blocks belonging to the public dossier, `AES-GCM` ciphertexts, and milestone proofs are pinned locally and protected against automatic garbage collection (`ipfs repo gc`).

---

## 6. Security Architecture and Threat Model

Directly handling dozens of ETH in escrow as well as transferable equity titles, the protocol enforces a **Defense-in-Depth** model in which the hypothetical failure of any single barrier is never sufficient to compromise funds.

### 6.1 Anti-Reentrancy Defense-in-Depth and the `ReentrancyAttacker.sol` Contract

The first open question of Idea 1 in the project brief explicitly targets reentrancy attacks (historically responsible for the 2016 *The DAO* hack). When a contract sends ETH via `recipient.call{value: amount}("")`, it transfers execution flow and all available gas (`63/64` per EIP-150) to the recipient's `receive()` or `fallback()` function if the recipient is a smart contract. Likewise, `ERC1155.safeTransferFrom` invokes the external `onERC1155Received` callback on any contract recipient.

#### 6.1.1 The Four Cumulative Locks Implemented

1. **Strict Checks-Effects-Interactions (CEI) order**: in 100% of functions handling ETH or tokens (`refund`, `withdrawMilestone`, `withdrawIssuerDeposit`, `claimDefaultRefund`, `claimRevenue`, `SecondaryMarket.buyShares`, `SecondaryMarket.withdrawProceeds`), all preconditions (`Checks`) and all state variable mutations (`Effects`: zeroing `contributions[msg.sender]`, incrementing `withdrawnDividends`, setting `milestone.status = Paid`, decrementing `principalEscrow` or `revenueEscrow`) execute **before** the external `.call{value: ...}("")` instruction (`Interactions`).
2. **Mutual exclusion lock `ReentrancyGuard` (`nonReentrant`)**: every financial entry point of `InvestmentCampaign` and `SecondaryMarket` is decorated with `nonReentrant` (OpenZeppelin v5). A single state lock protects all functions of an instance, blocking both **direct reentrancy** (re-entering `refund()` from `refund()`) and **cross-function reentrancy** (for example, calling `claimRevenue()` or `transfer` during `claimDefaultRefund()`).
3. **Full Pull-over-Push architecture**: each beneficiary triggers the withdrawal of their own funds. A malicious contract that deliberately reverts in `receive()` (`revert()`) or burns all its gas (`invalid()` / infinite loop) blocks only its own withdrawal and never affects other investors or the issuer.
4. **Internal accounting isolated from `address(this).balance`**: prevents any manipulation of refund or dividend ratios via forced ETH injection.

#### 6.1.2 Design of the Automated Attack Contract `ReentrancyAttacker.sol`

To empirically prove the effectiveness of these defenses in the Hardhat test suite (rather than relying on theoretical claims), the repository includes a dedicated offensive contract `contracts/mocks/ReentrancyAttacker.sol` capable of receiving a KYC role in the test environment and attempting three distinct attack vectors:

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

interface ITargetCampaign {
    function invest(string calldata cid, uint256 deadline, bytes calldata sig) external payable;
    function refund() external;
    function claimRevenue() external returns (uint256);
    function claimDefaultRefund() external;
}

contract ReentrancyAttacker is IERC1155Receiver {
    enum AttackVector { NONE, REENTER_REFUND, REENTER_CLAIM_REVENUE, REENTER_DEFAULT_REFUND }

    ITargetCampaign public immutable target;
    AttackVector public activeVector;
    uint256 public reentryAttempts;

    constructor(address targetCampaign) {
        target = ITargetCampaign(targetCampaign);
    }

    function launchRefundAttack() external {
        activeVector = AttackVector.REENTER_REFUND;
        reentryAttempts = 0;
        target.refund();
    }

    function launchRevenueAttack() external {
        activeVector = AttackVector.REENTER_CLAIM_REVENUE;
        reentryAttempts = 0;
        target.claimRevenue();
    }

    receive() external payable {
        if (reentryAttempts < 3 && address(target).balance > 0) {
            reentryAttempts++;
            if (activeVector == AttackVector.REENTER_REFUND) {
                target.refund(); // Must revert with ReentrancyGuardReentrantCall()
            } else if (activeVector == AttackVector.REENTER_CLAIM_REVENUE) {
                target.claimRevenue(); // Must revert with ReentrancyGuardReentrantCall()
            } else if (activeVector == AttackVector.REENTER_DEFAULT_REFUND) {
                target.claimDefaultRefund();
            }
        }
    }

    function onERC1155Received(
        address, address, uint256, uint256, bytes calldata
    ) external override returns (bytes4) {
        // Cross-function reentrancy attempt during ERC-1155 mint or secondary purchase
        if (activeVector == AttackVector.REENTER_CLAIM_REVENUE) {
            target.claimRevenue();
        }
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address, address, uint256[] calldata, uint256[] calldata, bytes calldata
    ) external pure override returns (bytes4) {
        return this.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return interfaceId == type(IERC1155Receiver).interfaceId;
    }
}
```

When running `test/security/ReentrancyAttack.test.ts`, the first reentrant call inside `receive()` fails immediately with `ReentrancyGuardReentrantCall()`, causing the external `.call{value: amount}("")` in `InvestmentCampaign` to fail cleanly with the custom error `EthTransferFailed()` and atomically reverting the entire transaction: not a single excess wei leaves escrow.

---

### 6.2 Exhaustive Threat Matrix and Architectural Mitigations

The following table summarizes the risk analysis applied across all on-chain and off-chain components of the protocol.

| ID | Identified Threat | Attack Surface | Potential Impact | Implemented Architectural Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| **M-01** | **Direct, cross-function, and `ERC-1155` callback reentrancy** | `refund`, `withdrawMilestone`, `claimRevenue`, `claimDefaultRefund`, `buyShares` | Draining a campaign's ETH escrow or the secondary market. | Systematic combination of **CEI + `ReentrancyGuard` (`nonReentrant`) + Pull-over-Push** + automated test with `ReentrancyAttacker.sol`. |
| **M-02** | **`EIP-712` signature replay and ECDSA malleability** | `InvestmentCampaign.invest` and `SecondaryMarket.buyShares` | Reusing a valid signature on another campaign, another chain, or a second transaction. | `EIP712Domain` including `chainId` (`block.chainid`) and `verifyingContract` (`address(this)`), monotonic `nonces[signer]` counter consumed before effects, bounded `sigDeadline`, and OpenZeppelin v5 `ECDSA.recover` (rejecting high-$s$ signatures per EIP-2). |
| **M-03** | **Price or listing front-running on `SecondaryMarket`** | Mempool during `buyShares(listingId, ...)` | Seller raises the price right before the buyer's transaction is mined. | Price and share quantity are immutable per `listingId` (any change requires `cancelListing` + new `listingId`), strict check `msg.value == listing.totalPriceWei`, and inclusion of `(listingId, shareAmount, totalPriceWei)` in the buyer's `EIP-712` signature. |
| **M-04** | **Milestone double voting via rapid share transfer (Flash-Vote Transfer)** | `voteOnMilestone` followed by an `ERC-1155` transfer to an accomplice account | The same block of shares votes multiple times in a single round, skewing quorum and majority. | Time lock `voteTransferLockUntil[voter] = milestone.votingDeadline` checked in `InvestmentShares._update`: any account that has voted cannot transfer its shares until the current voting round closes. |
| **M-05** | **Denial of Service (DoS) via block gas limit exhaustion or ETH rejection** | Campaign finalization, revenue distribution, refunds | Permanent lockup of funds if a loop exceeds `30M gas` or if a contract account reverts in `receive()`. | Zero payout loops (universal Pull-over-Push), $O(1)$ dividends (`ERC-2222`), `MAX_MILESTONES = 10` cap, and `AUTO_MINT_BATCH_LIMIT = 50` threshold switching to $O(1)$ `claimInitialShares()` beyond 50 investors. |
| **M-06** | **Forced ETH injection (Force-Feeding)** | `selfdestruct(payable(campaign))` or coinbase fee recipient targeting | Breaking assertions based on `address(this).balance == totalRaised`. | Tri-compartmentalized internal accounting (`principalEscrow`, `issuerDepositBalance`, `revenueEscrow`) ignoring any unaccounted external balance surplus. |
| **M-07** | **`block.timestamp` manipulation by a validator** | Campaign `deadline`, milestone `votingDeadline`, `sigDeadline` | Opportunistic drift of a few seconds ($\approx 12\text{–}15\text{ s}$) around a closing boundary. | Business windows are expressed in days (`milestoneVotePeriod >= 1 days`, campaign duration in days/weeks), making a 15-second drift economically and functionally negligible. |
| **M-08** | **Notary failure, collusion, or key compromise** | `IdentityRegistry` (`verifyIdentity`, `revokeIdentity`) and `resolveDispute` arbitration | Deadlocking a dispute through notarial inaction or arbitrary decision by a single key. | **In v1:** liveness escape hatch `voteConfirmDefault()` allowing a $66.67\%$ share supermajority to enter `EnDefaut` after `DISPUTE_GRACE_PERIOD` without the notary, plus revocation via `DEFAULT_ADMIN_ROLE`. **In v2:** replacement of the single notary with `NotaryMultisig` ($M$-of-$N$, e.g., 2-of-3). |
| **M-09** | **IPFS confidentiality leak or dictionary attack on on-chain KYC** | Local/public IPFS network and public reads of `IdentityRegistry` | Exposure of the property deed or re-identification of wallets from CIN numbers. | Client-side `AES-256-GCM` encryption prior to any Kubo call + salted KYC digest `keccak256(country, sha256(CIN), notarySalt_256bits)` resistant to rainbow tables. |
| **M-10** | **Off-chain PDF certificate forgery** | Presenting a tampered PDF (inflated amount or already-sold shares) to a third party | Impersonating a shareholder after selling shares on `SecondaryMarket`. | The `/verify` page never trusts text printed in the PDF: it reads `legalDocCid`, the transaction receipt, and the live `InvestmentShares.balanceOf(holder, campaignId)` directly from the blockchain. |

---

## 7. Frontend Architecture, Multi-Role Journeys, and Repository Structure

The client application is a Single Page Application (SPA) built with **React 18**, **TypeScript 5 (`strict` mode)**, **Vite**, and **ethers.js v6**, communicating exclusively with the **MetaMask** wallet (`window.ethereum`), the local Hardhat JSON-RPC node (`http://127.0.0.1:8545`), and the local **IPFS Kubo** node (`:5001` / `:8080`).

### 7.1 Internal dApp Architecture (Contexts, Services, and TypeChain)

Hardhat compilation artifacts automatically generate typed factories via `@typechain/ethers-v6` (`IdentityRegistry__factory`, `CampaignFactory__factory`, `InvestmentCampaign__factory`, `InvestmentShares__factory`, `SecondaryMarket__factory`), eliminating ABI typing errors at compile time and enabling native decoding of Solidity custom errors (`contract.interface.parseError(err.data)`) into clear user-facing messages.

Application state is organized around four decoupled contexts and services:

1. **`Web3WalletContext`**: detects `window.ethereum`, maintains the `BrowserProvider` (read/write via MetaMask) as well as a fallback read-only `JsonRpcProvider` (essential for visitors without MetaMask and the `/verify` route). Listens to `accountsChanged` and `chainChanged` events to reload the active profile immediately without inconsistent state.
2. **`IdentityAndKeysContext`**: queries `IdentityRegistry.getIdentity(activeAddress)` on every MetaMask account switch, exposes derived booleans (`isVerified`, `isIssuer`, `isInvestor`, `isNotary`, `kycStatus`), and synchronizes the `IndexedDB` keystore containing the `RSA-OAEP` key pair associated with the active account.
3. **`CryptoEnvelopeService`**: encapsulates in a pure, testable manner all `window.crypto.subtle` operations (RSA key generation, `AES-256-GCM` encryption/decryption, `SHA-256` hashing, local `CIDv1` verification, and encrypted keystore serialization).
4. **`IpfsKuboService`**: abstracts multipart HTTP uploads to `/api/v0/add?pin=true&cid-version=1` and cached retrieval from `/ipfs/{cid}`, while surfacing a live Kubo daemon connection status indicator in the top navigation bar.

---

### 7.2 Route Mapping and Role-Based Views

The interface dynamically adapts its navigation and route guards (`RoleGuard`) to the on-chain profile of the account selected in MetaMask:

| Frontend Route | Required Access | Key Exposed Features |
| :--- | :--- | :--- |
| `/` | Public (Visitor and all roles) | Campaign catalog indexed from `CampaignFactory`, state filters (`Active`, `EnExecution`, `Cloturee`), public IPFS manifest (`publicMetadataCid`) display, funding progress bar, and milestone schedule. |
| `/campaigns/:address` | Public + Conditional KYC Sections | Detailed campaign view: immutable on-chain parameters, state machine status, `legalDocCid` verification badge; if `VERIFIED`: access request / local PDF decryption, `EIP-712` subscription module (`invest`), milestone governance (`voteOnMilestone`, `initiateDispute`, `voteConfirmDefault`), and claims (`refund`, `claimDefaultRefund`, `claimRevenue`). |
| `/onboarding` | Any connected wallet | Local `RSA-OAEP` key pair generation, `submitIdentityRequest` submission, KYC status tracking (`NONE`, `PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), key rotation, and encrypted local private key export/import. |
| `/issuer/new` | `VERIFIED` + `ISSUER_ROLE` | Multi-step campaign creation wizard: financial grid and milestone input (real-time $\sum \text{bps} = 10\,000$ check), client-side `AES-256-GCM` PDF upload and encryption, dual Kubo publication, and `CampaignFactory.createCampaign` call with security deposit lock. |
| `/issuer/campaigns/:address` | Campaign `issuer` | Issuer dashboard: list of `VERIFIED` investors requesting dossier access (`grantDocumentAccess` RSA key-wrapping button), IPFS proof upload (`submitMilestoneProof`), approved tranche withdrawal (`withdrawMilestone`), operating revenue deposit (`distributeRevenue`), and deposit withdrawal (`withdrawIssuerDeposit`). |
| `/portfolio` | `VERIFIED` + `INVESTOR_ROLE` | Multi-project aggregated view via `InvestmentShares.balanceOfBatch`, real-time accumulated and claimable dividends (`withdrawableDividendOf`), subscription history, and **Notarized Deed PDF Certificate** generation button. |
| `/market` | Public (read) / `VERIFIED` (action) | `SecondaryMarket` order book: listing creation (`setApprovalForAll` + `createListing`), cancellation (`cancelListing`), atomic purchase with legal dossier inspection and `EIP-712` addendum signature (`buyShares`), and proceeds withdrawal (`withdrawProceeds`). |
| `/notary` | `NOTARY_ROLE` | Notary console: `IdentityRequested` queue, local salted digest calculator `keccak256(country, sha256(CIN), notarySalt)`, KYC verification/suspension/revocation, arbitration of `EnLitige` campaigns (`resolveDispute`), and (in **v2**) `NotaryMultisig` console and `ActAmendment` ratification. |
| `/verify` | **100% Public (no MetaMask)** | Independent verifier fed by URL parameters (`?campaign=...&holder=...&cid=...&tx=...`) or QR scan / manual input: queries the EVM node directly in read-only mode and displays the authenticity verdict and exact live share holding. |
| `DevTools Drawer (Local)` | Local environment (`chainId == 31337`) | Defense helper drawer: live block number and EVM clock (`block.timestamp`), fast time-travel buttons (`+1h`, `+24h`, `+7d`, `Reach fundraising deadline`, `Reach milestone vote end`) via `evm_increaseTime` + `evm_mine`, and Hardhat / Kubo health indicators. |

---

### 7.3 Complete Target Repository Tree

The project layout cleanly separates smart contracts, unit and offensive security tests, local automation scripts, the web application, and engineering documentation:

```text
Final-Project/
├── contracts/
│   ├── interfaces/
│   │   ├── IIdentityRegistry.sol
│   │   ├── IInvestmentCampaign.sol
│   │   └── IInvestmentShares.sol
│   ├── core/
│   │   ├── IdentityRegistry.sol          # Salted KYC registry, AccessControl roles, and public keys
│   │   ├── CampaignFactory.sol           # Multi-campaign factory and financial grid validation
│   │   ├── InvestmentCampaign.sol        # ETH escrow, EIP-712, milestones, deposit/default, O(1) dividends
│   │   ├── InvestmentShares.sol          # Global KYC-gated ERC-1155 and ERC-2222 synchronization hook
│   │   └── SecondaryMarket.sol           # Regulated P2P transfer (atomic swap + EIP-712 addendum)
│   ├── v2/
│   │   ├── NotaryMultisig.sol            # [v2 Tier] M-of-N notary college
│   │   └── ActAmendment.sol              # [v2 Tier] Immutable chain of versioned IPFS addenda
│   └── mocks/
│       └── ReentrancyAttacker.sol        # Offensive contract dedicated to proving reentrancy failure
├── test/
│   ├── unit/
│   │   ├── IdentityRegistry.test.ts      # KYC lifecycle, salted hash uniqueness, role enforcement
│   │   ├── CampaignFactory.test.ts       # Creation guards, minimum deposit, milestones = 10000 bps
│   │   ├── InvestmentCampaign.test.ts    # EIP-712 investment, failure/refund, milestones, dispute/default
│   │   ├── DividendsERC2222.test.ts      # O(1) math invariants, partial transfers, rounding
│   │   └── SecondaryMarket.test.ts       # Atomic swap, non-KYC blocking, EIP-712 anti-replay
│   ├── security/
│   │   └── ReentrancyAttack.test.ts      # Attacks on refund, claimRevenue, ERC-1155 callbacks, force-feed
│   └── integration/
│       └── RiadDeFesFullLifecycle.test.ts# Full end-to-end scenario (50 ETH -> operations)
├── scripts/
│   ├── setup-ipfs-cors.sh                # CORS configuration and local profile for IPFS Kubo node
│   ├── deploy-local.ts                   # Deterministic protocol deployment on Hardhat Network
│   └── seed-demo-riad.ts                 # Optional pre-seeding of KYC accounts and demo data
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── abi/                          # Artifacts and types generated by TypeChain (ethers v6)
│   │   ├── contexts/
│   │   │   ├── Web3WalletContext.tsx
│   │   │   └── IdentityAndKeysContext.tsx
│   │   ├── services/
│   │   │   ├── cryptoEnvelope.service.ts # AES-256-GCM, RSA-OAEP, SHA-256, CIDv1, IndexedDB keystore
│   │   │   ├── ipfsKubo.service.ts       # HTTP client to Kubo (:5001 and :8080)
│   │   │   ├── eip712Signer.service.ts   # EIP-712 typed message builders
│   │   │   └── pdfCertificate.service.ts # Notarized PDF certificate + /verify QR code generator
│   │   ├── pages/
│   │   │   ├── CataloguePage.tsx
│   │   │   ├── CampaignDetailPage.tsx
│   │   │   ├── OnboardingKycPage.tsx
│   │   │   ├── CreateCampaignPage.tsx
│   │   │   ├── IssuerDashboardPage.tsx
│   │   │   ├── InvestorPortfolioPage.tsx
│   │   │   ├── SecondaryMarketPage.tsx
│   │   │   ├── NotaryConsolePage.tsx
│   │   │   └── PublicVerifyPage.tsx
│   │   ├── components/
│   │   │   ├── RoleGuard.tsx
│   │   │   ├── MilestoneTimeline.tsx
│   │   │   ├── EncryptedDocumentViewer.tsx
│   │   │   └── LocalTimeDevTools.tsx     # EVM clock simulation (evm_increaseTime / evm_mine)
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── docs/
│   ├── analyse.md                        # Functional, business, and project scope analysis (French)
│   ├── analysis.en.md                    # Functional, business, and project scope analysis (English)
│   ├── conception.md                     # Detailed technical design document (French)
│   └── design.en.md                      # This detailed technical design document (English)
├── hardhat.config.ts                     # Solidity 0.8.24, evmVersion: "shanghai", TypeChain
├── package.json
└── tsconfig.json
```

---

## 8. In-Depth Analysis of Selected Technical Choices and Rejected Alternatives

Every distributed architecture rests on explicit trade-offs across security, gas cost, audit complexity, user experience (UX), legal evidentiary value, and offline execution autonomy. This section rigorously justifies the ten structuring decisions of the project against the main alternatives in the Ethereum ecosystem.

---

### 8.1 Instantiation Architecture: Dedicated Multi-Instance Factory vs Monolith vs EIP-1167 Clones vs EIP-2535 Diamond

| Evaluation Criterion | **Selected Choice: `CampaignFactory` + Dedicated `InvestmentCampaign` Instances** | Single Monolithic Contract (`mapping(uint256 => Campaign)`) | `EIP-1167` Minimal Proxies (OpenZeppelin *Clones*) | Diamond Pattern (`EIP-2535` Multi-Facet) |
| :--- | :--- | :--- | :--- | :--- |
| **Financial isolation** | **Maximum**: each project has its own address and its own EVM balance. | **Weak**: shared pool (*honeypot*) commingling all projects. | **Maximum**: isolated state and EVM balance per clone. | **Weak to medium**: shared storage (`DiamondStorage`) hard to compartmentalize. |
| **Use of `immutable` variables** | **Native** (`fundingGoal`, `deadline`, `issuer` compiled into bytecode, `3 gas` read without `SLOAD`). | Impossible per campaign (requires `SLOAD` at `2100 gas` cold / `100 gas` warm). | **Impossible**: clones share implementation bytecode and must read storage (`initialize`). | Impossible per campaign. |
| **Gas cost (Deployment vs Call)** | Higher deployment ($\approx 1.8\text{M gas}$/campaign), cheap runtime calls without `DELEGATECALL`. | Low single deployment, slightly more expensive calls (indexed `SLOAD`). | Very low deployment ($\approx 45\text{k gas}$), but `DELEGATECALL` + `SLOAD` overhead on every call. | Heavy deployment and costly `fallback` routing on every transaction. |
| **Notarial readability and auditability** | **Excellent**: 1 notarized deed = 1 standalone contract address verifiable on `/verify`. | Poor: a single contract aggregates legally independent deeds. | Good, but requires an `Initializable` pattern sensitive to missed initialization. | Very complex: high risk of storage slot collisions. |

**Detailed rationale:**
- The **monolithic contract** was ruled out primarily for systemic risk containment: a logic flaw affecting one campaign's accounting would expose the entire treasury of every project on the platform. Moreover, legally, a contract with notarized deed value gains clear evidentiary standing when it owns its own dedicated Ethereum address and its own `EIP-712` domain (`verifyingContract = address(campaign)`).
- **`EIP-1167` Clones** are an excellent industrial optimization when tens of thousands of campaigns are deployed on Ethereum mainnet. However, they prohibit the `immutable` keyword (since constructors do not execute on clones) and require an `initializer` modifier, introducing an additional attack surface (uninitialized implementation) and turning every constant read into an `SLOAD`. For high-value real estate or entrepreneurial campaigns (10 to 50 ETH), the one-time deployment cost of a full instance is marginal compared to the clarity and direct `immutable` guarantees required by the traceability matrix.
- The **Diamond Pattern (`EIP-2535`)** addresses the `24,576-byte` bytecode limit (EIP-170 *Spurious Dragon*) for massive upgradeable protocols; it introduces disproportionate complexity that is counterproductive for deeds intended to remain immutable.

---

### 8.2 Share Modeling: Global KYC-Gated `ERC-1155` vs Per-Campaign `ERC-20` vs `ERC-721` vs Full `ERC-3643` vs `ERC-4626`

| Evaluation Criterion | **Selected Choice: Singleton KYC-Gated `ERC-1155` (`InvestmentShares`)** | Per-Campaign `ERC-20` | `ERC-721` (NFT per Subscription) | Full `ERC-3643` (*T-REX*) Standard | `ERC-4626` (*Tokenized Vault*) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Deployment cost** | **Optimal**: 1 single contract deployed once for the entire platform. | Heavy: +1 `ERC-20` contract for every new campaign. | Medium, but costly when subsequent fractionalization is required. | **Very heavy**: 6+ contracts per asset (`ONCHAINID`, `ClaimTopicsRegistry`, `ModularCompliance`, etc.). | 1 underlying `ERC-20` vault per asset (requires `WETH` instead of native ETH). |
| **Intra-project fungibility & fractionalization** | **Native**: shares of the same `campaignId` are fungible and divisible to the unit. | Native (standard 18 decimals, sometimes misleading for integer deed shares). | **Unsuitable**: splitting an NFT in two during a partial sale (100 of 300 shares) requires complex burn + double mint. | Native (permissioned `ERC-20` based). | Native, oriented toward auto-compounding yield rather than detachable dividends. |
| **Portfolio aggregation & batching** | **Excellent**: `balanceOfBatch` reads an investor's entire portfolio in 1 RPC call. | Poor: $N$ `balanceOf` calls to $N$ `ERC-20` contract addresses. | Medium (gas-heavy `ERC721Enumerable`). | Poor ($N$ distinct contracts). | Poor ($N$ distinct vaults + `WETH` friction). |
| **Uniform KYC enforcement** | **Centralized at a single chokepoint** (`InvestmentShares._update`). | Duplicated in every `ERC-20` instance. | Possible, but ill-suited for weighted voting. | Very granular per jurisdiction, but oversized for the academic scope. | Not natively provided by the standard. |

**Detailed rationale:**
- A **per-campaign `ERC-20`** would needlessly duplicate token bytecode and complicate secondary market integration as well as the aggregated portfolio view.
- **`ERC-721`** fits a single indivisible asset (one whole property title held by one owner), but breaks down as soon as Salma wants to sell 100 of her 300 shares to Nadia on `SecondaryMarket` while voting with her remaining 200 shares. *(A visual certificate is indeed provided by the platform, but in the far more pragmatic form of the verifiable `/verify` PDF rather than locking financial accounting inside a non-fungible NFT.)*
- The institutional **`ERC-3643` (T-REX)** standard directly inspired our architecture (separating identity registry from transfer compliance), but its full implementation relies on the `ONCHAINID` (`ERC-734`/`ERC-735`) ecosystem, requiring an individual identity contract per investor and a chain of claim issuer registries. Re-implementing its core invariant (`IdentityRegistry.isVerified` filtering in `_update`) inside a lightweight `ERC-1155` delivers **95% of the regulatory functional guarantee for under 15% of the gas and code complexity**.
- **`ERC-4626`** models a yield vault where share NAV rises continuously in an underlying `ERC-20` asset; it applies neither to native ETH without `WETH` wrapping nor to an escrow progressively disbursed to an issuer by milestones while revenues arrive separately.

---

### 8.3 Revenue Distribution: $O(1)$ Magnified Counter (`ERC-2222`) vs Push Loop vs Snapshots (Checkpoints) vs Off-Chain Merkle Tree

| Evaluation Criterion | **Selected Choice: $O(1)$ Magnified Counter Pull (`ERC-2222`)** | On-Chain Push Loop (`for` over Holders) | Per-Distribution Snapshots (`ERC20Votes` / Checkpoints) | Off-Chain Merkle Tree (`MerkleDistributor`) |
| :--- | :--- | :--- | :--- | :--- |
| **`distributeRevenue` gas complexity** | **Strict $O(1)$** ($\approx 50\text{k gas}$, independent of investor count). | **Unbounded $O(N)$**: vulnerable to block gas limit DoS and ETH rejection. | $O(1)$ at deposit, but burdens every token transfer with historical checkpoint writes. | $O(1)$ (publishing a `bytes32` root), but requires prior off-chain computation. |
| **`claimRevenue` gas complexity** | **Strict $O(1)$** in 1 single cumulative withdrawal, regardless of the number $D$ of past distributions. | No claim required, but dangerous model. | **$O(D \cdot \log C)$**: if an investor claims after 24 monthly rents, the contract must iterate over all 24 epochs. | $O(\log N)$ per Merkle proof, but requires supplying one proof per epoch or regenerating the tree. |
| **Decentralization and autonomy** | **100% autonomous on-chain**: zero external computation required. | 100% on-chain but fragile. | 100% on-chain but storage-heavy. | **Critical off-chain dependency**: who honestly computes and publishes the Merkle root? |

**Detailed rationale:**
- The **Push loop** directly violates fundamental Solidity security rules: a single investor contract reverting in `receive()` would block rent payouts for every co-owner of the riad.
- The **off-chain Merkle tree** is popular for one-off DeFi airdrops, but in a decentralized notarized deed, entrusting the issuer (or a third-party server) with off-chain calculation of the distribution root would introduce tampering risk or unavailability of the JSON proof needed for an investor to withdraw funds.
- **Per-epoch snapshots** penalize passive investors who claim dividends once a year while the riad distributes revenues monthly (`claim` cost grows linearly with the number of unclaimed distributions $D$). Conversely, the **`ERC-2222`** algorithm maintains **strictly $O(1)$ withdrawal cost even after 100 consecutive distributions**, at the cost of an algebraic invariant (`magnifiedDividendCorrections`) that is fully understood and covered by unit tests.

---

### 8.4 Document Confidentiality: Hybrid Web Crypto + Local Kubo vs Threshold Networks (Lit / TACo) vs On-Chain Encryption vs Cloud (S3 / Pinata)

| Evaluation Criterion | **Selected Choice: Web Crypto API (`AES-256-GCM` + `RSA-OAEP`) + Local Kubo** | Threshold Encryption Networks (*Lit Protocol* / *Threshold TACo*) | Direct On-Chain Storage or Encryption (EVM) | Centralized Cloud (AWS S3 + PostgreSQL) | Cloud IPFS Pinning Services (*Pinata* / *Infura*) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **100% offline operation (Defense)** | **Total**: browser + local Kubo daemon with zero Internet access required. | **Impossible**: depends on an external network of Internet-connected MPC validator nodes. | Total, but economically absurd. | Possible in local Docker, but betrays Web3 architecture. | **Impossible offline**: depends on SaaS APIs, API keys, and network during demo. |
| **Integrity and censorship resistance** | **Strong**: content-addressed `CIDv1` verified locally before signing. | Strong if paired with IPFS, but dependent on external MPC quorum. | Maximum, but prohibitive ($\approx 20\,000\text{ gas}$ per `32 bytes`, i.e., $> 300\text{M gas}$ for a 500 KB PDF). | **None**: S3/SQL admin can silently alter or delete a deed. | Good for CID, but commercial dependency for availability. |
| **Cryptographic auditability** | **Maximum**: native browser primitives (audited C++/Rust NSS/BoringSSL implementation), zero exotic npm dependencies. | Large JavaScript SDK, complex to debug locally. | Not applicable (the EVM has no private state: any `private` storage is readable via `eth_getStorageAt`). | Opaque server-side encryption (*trust-me*). | Still requires client-side encryption upstream. |

**Detailed rationale:**
- Storing or encrypting documents **on-chain** is doubly impossible: EVM storage is prohibitively expensive for megabyte PDFs, and all EVM storage (even marked `private` in Solidity) is publicly inspectable by any node.
- **Threshold conditional decryption protocols (*Lit Protocol*, *NuCypher/TACo*)** are attractive in mainnet production because they eliminate the step where the issuer or notary wraps the `DEK` for each new investor (`grantDocumentAccess`): Lit nodes themselves check `IdentityRegistry.isVerified(caller)` before releasing key shares. However, they require an active Internet connection to external testnet nodes that are often unstable and violate Invariant #7 of autonomous offline reproducibility for the defense. Our local hybrid architecture (pre-wrapping + on-chain `grantDocumentAccess`) provides 100% deterministic reliability with zero central server.

---

### 8.5 Identity Management: Salted-Hash KYC Registry (`IdentityRegistry`) vs ZK-KYC vs Soulbound Tokens (`ERC-5192`) vs On-Chain Plaintext vs Pure Off-Chain

| Evaluation Criterion | **Selected Choice: `IdentityRegistry` (`AccessControl` + Salted Hash + Public Key)** | Zero-Knowledge Proofs (*ZK-KYC*: Circom / Semaphore / Polygon ID) | Soulbound Tokens (`ERC-5192` / Non-Transferable `ERC-721`) | Plaintext Civil Identity in Smart Contract | Purely Off-Chain KYC Authorization Signature (ECDSA Coupon per Call) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GDPR / Moroccan Law 09-08 compliance** | **Compliant via minimization**: no plaintext personal data; functional revocability of the link without rewriting history. | Excellent cryptographic privacy. | Compliant if off-chain metadata is salted, but rigid. | **Illegal and dangerous**: perpetual public exposure of savers' CIN and full names. | Storage-compliant, but complex during secondary transfers. |
| **Automatic verification on P2P transfers** | **Immediate in $O(1)$** via `SLOAD` in `InvestmentShares._update`. | **Very gas-heavy** ($\approx 220\text{k–300k gas}$ for Groth16 `bn128` precompiles on every transfer) and hard to revoke dynamically. | Similar to a registry, but requires an extra NFT contract and handles `SUSPENDED` vs `REVOKED` + multi-roles + RSA key poorly. | Immediate but unacceptable. | **Impractical on standard `ERC-1155`**: `safeTransferFrom` would have to carry two fresh signed coupons on every movement. |
| **Engineering complexity** | **Controlled, readable, and auditable**. | Very high (arithmetic circuits, trusted setup, Sparse Merkle revocation trees). | Medium, redundant with `AccessControl`. | Trivial but non-compliant. | Medium, shifts state to a centralized signing server. |

**Detailed rationale:**
- Writing names or CIN numbers **in plaintext on-chain** would create an irreversible leak of every citizen's financial holdings linked to their wallet.
- A **purely off-chain KYC via signed coupon** works for initial minting, but fails to protect direct secondary transfers on `InvestmentShares.safeTransferFrom` without forcing every user to contact a central API server before any token movement.
- **ZK-Proofs (ZK-KYC)** hide even the link between two transactions from the same citizen if they rotate addresses, but in a **nominative notarized deed** where shareholders vote on construction milestones and collect rents tied to a share register enforceable against third parties, strong address pseudonymization combined with the notary-held salted hash directly meets the legal requirement without adding `250k gas` per transfer or out-of-scope ZK circuits.

---

### 8.6 Legal Consent: Typed `EIP-712` Signature vs `personal_sign` (`EIP-191`) vs Plain Transaction Without Signature

| Evaluation Criterion | **Selected Choice: On-Chain Verified `EIP-712` (`eth_signTypedData_v4`)** | `personal_sign` (`EIP-191`) on Raw Text or Hash | Plain `invest()` Transaction Without Additional Signature |
| :--- | :--- | :--- | :--- |
| **Human readability in MetaMask** | **Optimal**: structured field-by-field display (`campaignId`, `legalDocCid`, `amountWei`, `nonce`, `deadline`). | **Poor to opaque**: often displays an unreadable hex string (*blind signing*) or untyped text prone to encoding ambiguity. | **Weak evidentiary value**: MetaMask shows only the function selector and raw ABI bytes, without explicitly highlighting the accepted legal deed CID. |
| **Structured anti-replay protection** | **Native and standardized** via `EIP712Domain(name, version, chainId, verifyingContract)`. | Manual and prone to concatenation collisions (`abi.encodePacked`). | Covered by the Ethereum transaction nonce, but with no detachable explicit consent receipt on the document terms. |
| **Evidentiary force (signed deed equivalent)** | **Maximum**: the ECDSA signature preserved in calldata constitutes an enforceable cryptographic receipt proving exact consent to `legalDocCid`. | Medium. | Weak: a user could dispute having understood which exact IPFS file their call referred to. |

---

### 8.7 Financial Settlement Asset: Native ETH vs `ERC-20` Stablecoins (USDC / DAI)

| Evaluation Criterion | **Selected Choice: Native ETH (`msg.value`)** | `ERC-20` Stablecoins (Locally Mocked USDC / DAI) |
| :--- | :--- | :--- |
| **Strict compliance with the project brief** | **100% compliant**: the brief explicitly specifies ETH raises (`10 ETH` for Idriss, `50 ETH` for the Riad de Fes). | Does not literally match the ETH amounts in the prompt without conversion. |
| **Pedagogical relevance (Anti-reentrancy security)** | **Direct**: transferring native ETH via `.call{value: ...}("")` triggers `receive()` / `fallback()` and genuinely tests the anti-reentrancy defenses required by Idea 1. | Standard `ERC-20` invokes no hook on the recipient, artificially masking the central pedagogical ETH reentrancy problem. |
| **User experience (UX)** | **1 single transaction** (`invest{value: 15 ether}`). | **2 mandatory transactions** (`approve` then `transferFrom`), doubling MetaMask clicks during the defense (unless adding `EIP-2612 Permit`). |
| **Real-world macroeconomic stability** | ETH price volatility over a long raise in real-world production. | Stable relative to fiat currency in industrial production. |

**Detailed rationale:** Selecting **native ETH** is dictated by exact fidelity to the brief (10 ETH and 50 ETH raises), UX smoothness (a single payable transaction), and demonstrative rigor regarding reentrancy vulnerabilities. The architecture nonetheless cleanly isolates accounting logic in integer units, so an industrial deployment using tokenized dirhams or `ERC-20` stablecoins (`SafeERC20`) would require zero changes to any business equation.

---

### 8.8 Code Lifecycle: Immutable Campaign Contracts vs Upgradeable Proxies (UUPS / Transparent Proxy)

| Evaluation Criterion | **Selected Choice: 100% Immutable `InvestmentCampaign` Contracts + IPFS Addendum Chain (v2)** | Campaign Contracts Behind an Upgradeable Proxy (`UUPS` EIP-1822 or `TransparentUpgradeableProxy`) |
| :--- | :--- | :--- |
| **Contractual integrity guarantee** | **Absolute**: neither the issuer, nor the platform, nor a compromised admin can alter escrow rules after the 50 ETH is deposited. | **Fragile (technical rug-pull possible)**: the upgrade key holder can swap the implementation for a `drainAllEth()` function draining escrow. |
| **Alignment with contract / notarial law** | **Aligned**: in notarial law, financial clauses of a signed deed are never unilaterally rewritten; any evolution requires a mutually consented addendum (`ActAmendment`). | Contradicts the principle of intangibility of signed agreements. |
| **Technical attack surface** | Reduced: no `ERC-1967` slot, no V1/V2 storage layout collision, `immutable` variables permitted. | High: risks of uninitialized implementation, UUPS destruction, or storage alignment corruption. |

---

### 8.9 Notarial Governance: Native $M$-of-$N$ Multisig (`NotaryMultisig` in v2) vs Safe (Gnosis Safe) vs OpenZeppelin `Governor` + `Timelock`

| Evaluation Criterion | **Selected Choice: `AccessControl` (v1) Evolving to Dedicated Native $M$-of-$N$ `NotaryMultisig` (v2)** | Full *Safe* (Gnosis Safe) Infrastructure Deployment | `Governor` + `TimelockController` DAO (Governance Token Voting) |
| :--- | :--- | :--- | :--- |
| **Fit with a notary college business model** | **Exact**: a restricted college of identified ministerial officers ($N$ equal members, threshold $M$, e.g., 2-of-3) with mandatory IPFS justification per proposal. | Functionally close, but generic (no native requirement to attach a business `justificationCid` or direct integration in the dApp UI). | **Unsuitable**: a notary college does not vote according to purchasable speculative token wealth, but 1 vote per sworn notary. |
| **Local autonomy and code ownership** | **Total**: concise contract ($\approx 150$ lines of Solidity), 100% tested in the same Hardhat repo and operable from the `/notary` tab of our React UI. | Requires deploying Safe factories, Singleton, FallbackHandler, and an external Safe Transaction Service backend to aggregate off-chain signatures. | Massive over-engineering (voting delays + Timelock queue slowing urgent dispute arbitration). |

---

### 8.10 EVM Tooling and Indexing: Hardhat (`evmVersion: "shanghai"`) + `ethers.js v6` Events vs Foundry / Ganache / The Graph

| Sub-Axis | **Selected Choice** | Evaluated Alternatives | Decisive Technical Justification |
| :--- | :--- | :--- | :--- |
| **Smart Contract & EVM Framework** | **Hardhat + TypeScript + `evmVersion: "shanghai"`** | *Foundry* (Forge/Anvil) or *Truffle / Ganache* | *Truffle* has been officially deprecated since late 2023. *Foundry* is very fast for pure Solidity tests, but **Hardhat** unifies the entire stack in **TypeScript** (direct sharing of `EIP-712` schemas, Node/Browser Web Crypto encryption, and native TypeChain `ethers-v6` generation for the React frontend), while providing `time.increaseTo` and a stable local node. Pinning `evmVersion: "shanghai"` also preserves full binary compatibility if the compiled bytecode is executed on a Ganache evaluation instance lacking Cancun opcodes. |
| **dApp-Side Data Indexing** | **Direct multicall/batch reads + `queryFilter` on indexed events (`ethers.js v6`)** | *The Graph* (`graph-node` + IPFS + Postgres in Docker) or *Ponder* | Deploying a local *The Graph* node requires Docker Compose, PostgreSQL, and a heavy GraphQL indexing engine, multiplying failure points during a defense for a local volume of a few dozen campaigns and hundreds of events. With carefully chosen `indexed` parameters on every Solidity `event` and `CampaignFactory.getCampaignsPaginated`, `ethers.js v6` reconstructs the full history on the local network in under `20 milliseconds` with zero middleware. |

---

## 9. Testing Strategy, Verification, and Demonstration Script

The credibility of a platform managing locked funds and legal titles rests on deterministic automated verification covering nominal flows, arithmetic boundary cases, and adversarial scenarios.

### 9.1 Automated Test Plan (Hardhat + Mocha/Chai + Network Helpers)

All test suites use `loadFixture` (`@nomicfoundation/hardhat-toolbox`) to execute each test from a clean EVM snapshot in milliseconds, and `time.increaseTo` to simulate fundraising, voting, and dispute deadlines without real-time waiting. The target coverage on `contracts/core/` is **$\ge 95\%$ line coverage and $\ge 90\%$ branch coverage**.

| Test Suite | Verified Scope | Required Assertions and Critical Edge Cases |
| :--- | :--- | :--- |
| **`IdentityRegistry.test.ts`** | KYC lifecycle, roles, and public keys | Reject `submitIdentityRequest` with empty key; reject `verifyIdentity` by non-notary (`AccessControlUnauthorizedAccount`); reject duplicate `saltedIdentityHash` on a second address (`DuplicateIdentityHash`); immediate blocking of an account transitioned to `SUSPENDED` or `REVOKED`; public key rotation. |
| **`CampaignFactory.test.ts`** | Isolated creation and grid validation | Reject if issuer is not `VERIFIED` or lacks `ISSUER_ROLE`; reject if deposit `< 5%` of `fundingGoal`; reject if `fundingGoal % sharePrice != 0`; reject if $\sum \text{percentageBps} \neq 10\,000$ or milestone deadlines are not strictly increasing; verify `tokenId` registration in `InvestmentShares`. |
| **`InvestmentCampaign.test.ts`** | `EIP-712` fundraising, failure/success, milestones, disputes, and default | Reject `EIP-712` signature signed by a third party, expired (`sigDeadline`), wrong `legalDocCid`, wrong `chainId`, wrong campaign address, or replayed nonce; failure scenario (`totalRaised < fundingGoal` after `deadline`) $\rightarrow$ exact individual `refund()` and deposit return; success scenario $\rightarrow$ share minting, weighted vote, rejection if quorum `< 50%`, double milestone rejection $\rightarrow$ `initiateDispute()` $\rightarrow$ favorable arbitration vs transition to `EnDefaut` with deposit slashing and verification that $\sum \text{claimDefaultRefund} \le \text{defaultRefundPool}$; test `voteConfirmDefault()` escape hatch at $66.67\%$ after grace period expiration. |
| **`DividendsERC2222.test.ts`** | $O(1)$ mathematical exactness and complex transfers | 1) Simple distribution to 3 investors (30% / 40% / 30%); 2) Distribution 1 $\rightarrow$ partial transfer (100 of 300 shares) without prior claim $\rightarrow$ Distribution 2 $\rightarrow$ exact-to-the-wei verification of seller and buyer withdrawals; 3) Transfer to an account already holding shares that partially claimed earlier dividends; 4) Indivisible prime amount (e.g., `1 ether` split among `3` equal shares) verifying zero insolvency (`revenueEscrow` absorbs the `1 wei` dust without ever reverting the last claim); 5) Retention of accrued dividends when a holder burns shares via `claimDefaultRefund()`. |
| **`SecondaryMarket.test.ts`** | P2P atomic transfer and compliance | Reject purchase by non-`VERIFIED` account; reject if seller is `SUSPENDED` at settlement time; reject if seller voted in an open milestone round (`SharesLockedDuringActiveVote`); reject if `msg.value != totalPriceWei`; verify atomicity (share delivery + `pendingSellerProceeds` credit + `EIP-712` nonce consumption). |
| **`ReentrancyAttack.test.ts`** | Offensive security and accounting resilience | 1) Attack by `ReentrancyAttacker.sol` on `refund()` in `Echouee` state $\rightarrow$ proven failure; 2) Reentrant attack on `claimRevenue()` via `receive()` and via `onERC1155Received` $\rightarrow$ proven failure; 3) Forced injection of `3.7 ETH` into the campaign (`hardhat_setBalance` / `selfdestruct` contract) before finalization, milestone withdrawals, and default liquidation $\rightarrow$ proof that all internal calculations remain strictly invariant. |

---

### 9.2 End-to-End Defense Demonstration Script

The defense scenario is designed to run completely locally in roughly ten minutes in front of the jury, demonstrating both the complete happy path on the **Riad de Fes (50 ETH — Idea 2)** and crisis management on a second control campaign (**Idriss's 10 ETH Crypto Project — Idea 1**).

#### Distribution of Local Hardhat Accounts in MetaMask

| Hardhat Account | Business Actor Portrayed | Assigned Role in `IdentityRegistry` | Initial Local Balance |
| :--- | :--- | :--- | :--- |
| `Account #0` | **Maître Bennani (Notary)** | `DEFAULT_ADMIN_ROLE` + `NOTARY_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #1` | **Youssef (Riad de Fes Issuer)** | `ISSUER_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #2` | **Idriss (Crypto Project Issuer)** | `ISSUER_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #3` | **Salma (Investor 1)** | `INVESTOR_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #4` | **Omar (Investor 2)** | `INVESTOR_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #5` | **Karim (Investor 3)** | `INVESTOR_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #6` | **Nadia (Secondary Market Buyer)** | `INVESTOR_ROLE` (`VERIFIED`) | `10,000 ETH` |
| `Account #7` | **Anonymous Visitor** | None (`KycStatus.NONE`) | `10,000 ETH` |

#### Operational Chronology in Seven Acts

1. **Act 1 — KYC Onboarding and Initial Confidentiality**
   - Connect with **Nadia (`Account #6`)** (initially `NONE`): generate her `RSA-OAEP` key pair in the browser and submit `submitIdentityRequest`.
   - Switch to **Maître Bennani (`Account #0`)** on `/notary`: compute the salted hash of Nadia's CIN and execute `verifyIdentity`. Verify that `Account #7` (Visitor) can browse the public catalog but can neither decrypt a deed nor invest.
2. **Act 2 — Creation of the "Riad de Fes" Campaign (50 ETH) and Dual IPFS Anchoring**
   - Connect with **Youssef (`Account #1`)** on `/issuer/new`: upload the 3 PDFs (notarized contract, property deed, financial plan), perform client-side `AES-256-GCM` encryption, publish to the local Kubo node (`publicMetadataCid` + `legalDocCid`), configure `fundingGoal = 50 ETH`, `sharePrice = 0.05 ETH` (`1,000 shares`), 3 milestones (`40% / 35% / 25%`), and lock `5 ETH` as security deposit (`10%`).
3. **Act 3 — Decrypted Consultation, CID Verification, and 50 ETH Fundraising Under `EIP-712`**
   - Youssef grants document access (`grantDocumentAccess`) to Salma, Omar, and Karim.
   - **Salma (`Account #3`)** opens the campaign; the browser verifies exact concordance of `legalDocCid`, decrypts the PDFs in memory, displays the structured `EIP-712` signing prompt in MetaMask, and invests **`15 ETH` (`300 shares`)**.
   - **Omar (`Account #4`)** invests **`20 ETH` (`400 shares`)** and **Karim (`Account #5`)** invests **`15 ETH` (`300 shares`)**. The `50 ETH` goal is reached; call `finalizeCampaign()` $\rightarrow$ transitions to `EnExecution` and mints the `1,000` `ERC-1155` shares.
4. **Act 4 — Milestone Execution and Time Simulation**
   - Youssef uploads the property acquisition certificate to IPFS for Milestone 0 (`40%` = `20 ETH`). Salma (`300`) and Omar (`400`) vote `For` (`70%` turnout $> 50\%$ quorum, `100%` in favor). Youssef withdraws the first tranche of **`20 ETH`** (`principalEscrow` drops from `50 ETH` to `30 ETH`). Sequential validation of Milestones 1 (`17.5 ETH`) and 2 (`12.5 ETH`) using the DevTools time-travel drawer $\rightarrow$ the campaign transitions to `Cloturee` and Youssef recovers his **`5 ETH`** deposit via `withdrawIssuerDeposit()`.
5. **Act 5 — Riad Operations, $O(1)$ Dividends, and P2P Secondary Transfer**
   - The riad generates its first hospitality profits: Youssef deposits **`10 ETH`** via `distributeRevenue()`. Salma's portfolio immediately displays **`3.00 ETH`** in withdrawable revenue (`30%`).
   - Without claiming her `3 ETH`, Salma lists **`100 shares`** (out of her `300`) for **`6 ETH`** on `/market`.
   - **Nadia (`Account #6`)** inspects the deed, signs the `EIP-712` acquisition addendum, and atomically purchases the `100 shares` for `6 ETH`. Salma withdraws her `6 ETH` sale proceeds.
   - Youssef deposits a second revenue distribution of **`10 ETH`**.
   - **Salma** clicks `claimRevenue()` and receives exactly **`5.00 ETH`** (`3 ETH` from wave 1 on 300 shares + `2 ETH` from wave 2 on 200 shares). **Nadia** clicks `claimRevenue()` and receives exactly **`1.00 ETH`** (`0 ETH` from wave 1 + `1 ETH` from wave 2 on her 100 shares).
6. **Act 6 — Notarized PDF Certificate and Public `/verify` Verification**
   - Nadia generates and downloads her shareholder PDF certificate, just as Salma had downloaded her initial `300-share` certificate.
   - Open a private browsing tab (without MetaMask) on the `/verify` URL extracted from Salma's first certificate QR code: the page confirms the historical authenticity of the deed while flagging in real time **"MODIFIED HOLDING: 200 / 1,000 shares currently held (20.00%)"**, whereas Nadia's certificate displays **"AUTHENTIC CERTIFICATE — ACTIVE HOLDING: 100 / 1,000 shares (10.00%)"**.
7. **Act 7 — Resilience Demonstration on Idriss's Control Campaign (10 ETH: Default and Anti-Reentrancy)**
   - On the second campaign created by **Idriss (`10 ETH` + `1 ETH` deposit)**, after releasing a first milestone of `3 ETH`, Idriss lets the second milestone expire without proof. Use the DevTools drawer (`+15 days`) $\rightarrow$ Salma triggers `initiateDispute()` (`EnLitige`), Maître Bennani confirms default via `resolveDispute(true, ...)` (`EnDefaut`) $\rightarrow$ live demonstration that investors recover pro rata the remaining `7 ETH` **augmented by Idriss's slashed `1 ETH` deposit** (`8 ETH` redistributed via Pull-over-Push), concluding the defense by running `npx hardhat test test/security/ReentrancyAttack.test.ts` in the terminal to display the formal failure of `ReentrancyAttacker.sol`.

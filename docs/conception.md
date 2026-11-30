# Conception technique : plateforme hybride d'investissement participatif à valeur d'acte notarié

Langues : [English](design.en.md) | **Français**

Ce document constitue le dossier de conception technique détaillée du **Projet 2 (Module Blockchain — Université Mundiapolis, Filière Ingénierie Informatique)**. Il traduit les exigences fonctionnelles, métier et sécuritaires établies dans le document d'[analyse fonctionnelle et métier](./analyse.md) en spécifications d'ingénierie directement exécutables : architecture en couches, modèle de données et interfaces des contrats intelligents (`Solidity ^0.8.24`, OpenZeppelin v5), protocole cryptographique hybride sur IPFS, modèle de menaces, découpage de l'application décentralisée (dApp), justification comparative des choix techniques et plan de vérification.

---

## 1. Introduction, objectifs de conception et principes directeurs

L'objectif de conception consiste à unifier au sein d'une même architecture modulaire les mécanismes d'une plateforme de financement participatif sécurisée (Idée 1 du cahier des charges, illustrée par la levée de 10 ETH d'Idriss pour un projet crypto) et la rigueur probatoire d'un contrat d'investissement à valeur d'acte notarié (Idée 2, illustrée par la levée de 50 ETH de Youssef et Meryem pour l'acquisition et la réhabilitation d'un riad dans la médina de Fès).

### 1.1 Périmètre d'implémentation : distinction explicite entre v1 et v2

Conformément à la trajectoire définie dans l'[analyse du projet](./analyse.md), l'architecture sépare dès la conception le socle complet livrable (**v1**) des extensions de gouvernance notariale avancée (**v2**). Les interfaces du socle **v1** sont conçues pour accueillir les briques **v2** par simple délégation de rôle (`AccessControl`), sans réécriture ni migration des contrats existants.

| Palier | Périmètre architectural couvert | Statut d'intégration |
| :--- | :--- | :--- |
| **v1 (Socle livrable complet)** | `IdentityRegistry` (KYC salé + clés publiques), `CampaignFactory`, `InvestmentCampaign` (EIP-712, jalons pondérés, caution porteur et défaut), `InvestmentShares` (`ERC-1155` KYC-gated + dividendes $O(1)$ de type `ERC-2222`), `SecondaryMarket` (cession P2P par *atomic swap* + avenant EIP-712), `ReentrancyAttacker` (preuve de sécurité), double dossier IPFS chiffré (AES-256-GCM + RSA-OAEP via Web Crypto API), certificat PDF et route publique `/verify`. | Implémenté intégralement dans le livrable principal. |
| **v2 (Extensions gouvernance avancée)** | `NotaryMultisig` (collège de notaires $M$-sur-$N$ se substituant à l'adresse notariale unique sur le rôle `NOTARY_ROLE` / `DEFAULT_ADMIN_ROLE`) et `ActAmendment` (registre d'avenants IPFS chaînés cryptographiquement et ratifiés par double approbation investisseurs + notaires). | Spécifié intégralement dans ce document ; interfaces d'extension pré-câblées dès la v1. |

### 1.2 Invariants métier et sécuritaires non négociables

Toute implémentation des contrats intelligents et du client Web3 doit préserver en permanence les sept invariants suivants :

1. **Isolation financière inter-campagnes (*Compartmentalization*)** : chaque projet financé réside dans sa propre instance autonome du contrat `InvestmentCampaign`, déployée par `CampaignFactory`. Les fonds en séquestre d'un projet $A$ ne sont jamais mutualisés dans un contrat trésorier global avec ceux d'un projet $B$.
2. **Solvabilité comptable interne stricte** : aucun calcul de part, de tranche de jalon, de remboursement ou de dividende ne dépend de `address(this).balance`. Chaque instance `InvestmentCampaign` maintient trois compteurs internes étanches (`principalEscrow`, `issuerDepositBalance`, `revenueEscrow`) vérifiant en permanence :
   $$\text{address(this).balance} \ge \text{principalEscrow} + \text{issuerDepositBalance} + \text{revenueEscrow}$$
3. **Minimisation absolue des données personnelles on-chain** : aucune donnée nominative en clair (nom, prénom, numéro de CIN, adresse postale, copie de pièce d'identité ou titre foncier non chiffré) n'est inscrite dans l'état Ethereum, dans les journaux d'événements (`logs`) ni en clair sur IPFS. Seuls un condensat salé (`keccak256`) d'attestation KYC et une clé publique asymétrique de chiffrement sont publiés dans `IdentityRegistry`.
4. **Immutabilité des paramètres financiers et juridiques fondateurs** : l'objectif de collecte (`fundingGoal`), le plafond éventuel (`hardCap`), le prix unitaire d'une part (`sharePrice`), la date de clôture (`deadline`), le montant de la caution porteur (`issuerDeposit`), l'adresse du porteur (`issuer`), le CID du dossier juridique chiffré initial (`legalDocCid`) et la répartition en points de base des jalons ($\sum \text{percentageBps} = 10\,000$) sont scellés à l'instanciation du contrat et ne peuvent être altérés par aucun administrateur.
5. **Conformité réglementaire continue des parts (`KYC-Gated Token`)** : aucune part `ERC-1155` (`InvestmentShares`) ne peut être émise (*mint*) ni transférée vers une adresse dont le statut dans `IdentityRegistry` n'est pas strictement `VERIFIED`. Un compte `SUSPENDED` ou `REVOKED` ne peut ni recevoir ni céder de parts.
6. **Retrait individuel systématique (*Pull-over-Push*) et complexité bornée $O(1)$** : aucun contrat n'exécute de boucle itérant sur le tableau des investisseurs pour distribuer de l'ETH. Les remboursements d'échec (`refund`), les indemnisations de défaut (`claimDefaultRefund`), les retraits de tranches (`withdrawMilestone`), la restitution de caution (`withdrawIssuerDeposit`) et les réclamations de revenus (`claimRevenue`) s'exécutent tous par appel individuel en temps et en gaz constants $O(1)$.
7. **Reproductibilité locale hors-ligne à 100 %** : l'intégralité de la pile (nœud EVM Hardhat compilé en `evmVersion: "shanghai"`, démon IPFS Kubo local, API cryptographique native du navigateur et interface React/Vite) fonctionne en circuit fermé sur `localhost`, sans dépendance envers un fournisseur RPC cloud, un service d'épinglage externe ou un serveur backend propriétaire.

---

## 2. Architecture globale du système

L'architecture globale adopte un modèle décentralisé en quatre couches distinctes, où le navigateur de l'utilisateur agit comme seul point de convergence entre le stockage adressé par contenu (IPFS) et la machine virtuelle Ethereum (EVM). Aucune base de données intermédiaire hors-chaîne ne détient d'état critique : la vérité juridique et comptable réside exclusivement sur la chaîne locale, tandis que les pièces probatoires volumineuses résident sur IPFS sous forme chiffrée.

### 2.1 Découpage fonctionnel en quatre couches

1. **Couche Présentation et Orchestration Client (`React 18 + TypeScript + Vite + ethers.js v6 + MetaMask`)**
   - Assure le routage dynamique par rôle selon l'adresse active dans MetaMask et son profil lu depuis `IdentityRegistry`.
   - Génère les requêtes de signature typées `EIP-712` (`eth_signTypedData_v4`) pour matérialiser le consentement éclairé des signataires avant toute immobilisation d'ETH.
   - Produit localement les certificats d'actes notariés au format PDF embarquant un code QR vérifiable via la route publique `/verify`.
2. **Couche Cryptographique Client (`Web Crypto API` — `window.crypto.subtle`)**
   - S'exécute intégralement dans le bac à sable du navigateur côté client, garantissant qu'aucune clé symétrique en clair ni aucun document confidentiel non chiffré ne transite sur le réseau.
   - Génère les paires de clés asymétriques utilisateurs (`RSA-OAEP-2048` avec `SHA-256`), chiffre les pièces du dossier juridique en `AES-256-GCM` avec vecteur d'initialisation (`IV`) aléatoire de 96 bits par fichier, et encapsule (*key wrapping*) la clé symétrique du dossier (`DEK`) pour chaque destinataire `VERIFIED` autorisé.
3. **Couche Stockage Décentralisé (`IPFS Kubo` en local)**
   - Héberge deux catégories d'objets adressés par leur identifiant de contenu (`CIDv1`, multihash `sha2-256`) :
     - **Le manifeste public de campagne** (`publicMetadataCid`) : objet JSON en clair décrivant l'intitulé commercial, le résumé du projet, l'échéancier prévisionnel des jalons et les visuels publics.
     - **Le bundle juridique chiffré** (`legalDocCid`) et les **preuves de réalisation de jalons** (`proofCid`) : archives structurées contenant les textes chiffrés AES-GCM et les métadonnées d'intégrité `SHA-256`.
4. **Couche Exécution et Vérité On-Chain (`Hardhat Network` / EVM `shanghai`, `Solidity ^0.8.24`)**
   - Exécute de manière déterministe le contrôle d'accès KYC (`IdentityRegistry`), l'instanciation isolée des campagnes (`CampaignFactory`), le séquestre financier et la gouvernance par jalons (`InvestmentCampaign`), la comptabilité des parts et le correctif de dividendes (`InvestmentShares`), ainsi que le règlement atomique des cessions secondaires (`SecondaryMarket`).

### 2.2 Diagramme d'architecture globale et flux inter-couches

Le diagramme ci-dessous illustre les interactions protocolaires entre les quatre couches, en distinguant les appels JSON-RPC EVM, les signatures hors-chaîne vérifiées on-chain et les flux HTTP vers l'API Kubo.

```mermaid
flowchart TB
    subgraph ClientLayer["Couche Presentation et Portefeuille (Navigateur)"]
        UI["Application Web React + TypeScript (Vite :5173)"]
        Ethers["Client Web3 ethers.js v6 + TypeChain"]
        MM["Portefeuille MetaMask (Comptes EOA : Notaire, Porteur, Investisseurs)"]
        PDF["Generateur Certificat PDF + Route publique /verify"]
    end

    subgraph CryptoLayer["Couche Cryptographique Locale (Web Crypto API)"]
        AES["Moteur Symetrique AES-256-GCM (IV 96 bits + Tag 128 bits)"]
        RSA["Enveloppe Asymetrique RSA-OAEP-2048 (SHA-256)"]
        HASH["Calcul d'integrite SHA-256 et verification CID local"]
    end

    subgraph StorageLayer["Couche Stockage Decentralise (IPFS Kubo Local)"]
        KuboAPI["API RPC Kubo (:5001 /api/v0/add, /api/v0/pin)"]
        KuboGW["Passerelle HTTP Kubo (:8080 /ipfs/CID)"]
        PubDoc["Manifeste Public JSON en clair (publicMetadataCid)"]
        EncDoc["Bundle Juridique Chiffre AES-GCM (legalDocCid)"]
    end

    subgraph ChainLayer["Couche On-Chain Ethereum (Hardhat Network :8545 - EVM shanghai)"]
        IR["IdentityRegistry (Statuts KYC + Roles + Cles Publiques)"]
        CF["CampaignFactory (Deploiement isole + Indexation)"]
        IC["InvestmentCampaign (Sequestre ETH, EIP-712, Jalons, Dividendes O(1))"]
        IS["InvestmentShares (ERC-1155 Global KYC-Gated)"]
        SM["SecondaryMarket (Atomic Swap P2P + Avenant EIP-712)"]
        V2["Extensions v2 : NotaryMultisig (M-of-N) + ActAmendment"]
    end

    UI --> Ethers
    UI --> PDF
    UI --> AES
    UI --> RSA
    UI --> HASH

    Ethers <-->|"Signatures EIP-712 et Transactions signees"| MM
    Ethers <-->|"JSON-RPC (eth_call, eth_sendRawTransaction, eth_getLogs)"| ChainLayer
    PDF -->|"Lecture directe on-chain sans portefeuille"| IC
    PDF -->|"Verification solde parts courant"| IS

    AES -->|"Upload fichiers chiffres"| KuboAPI
    RSA -->|"Publication cle publique SPKI"| IR
    RSA <-->|"Echange cles DEK encapsulees"| IC
    UI -->|"Upload metadonnees publiques"| KuboAPI
    KuboGW -->|"Telechargement par CID"| HASH

    KuboAPI --> PubDoc
    KuboAPI --> EncDoc
    PubDoc --> KuboGW
    EncDoc --> KuboGW

    CF -->|"instancie 1 contrat par projet"| IC
    IC -->|"verifie KYC et roles"| IR
    IC <-->|"mint / burn / sync corrections ERC-2222"| IS
    IS -->|"bloque transfert si destinataire non VERIFIED"| IR
    SM -->|"verifie KYC acheteur/vendeur"| IR
    SM -->|"safeTransferFrom atomique"| IS
    V2 -.->|"gouverne roles critiques en v2"| IR
    V2 -.->|"arbitre litiges et ratifie avenants en v2"| IC
```

<!-- prettier-ignore -->
> [!IMPORTANT]
> **Découplage entre l'immutabilité du `legalDocCid` et la distribution dynamique des clés de déchiffrement :** sur IPFS, toute modification d'un fichier modifie son CID. Si la liste des clés symétriques chiffrées pour chaque investisseur était incluse à l'intérieur même du fichier pointé par `legalDocCid`, il serait impossible d'autoriser un nouvel investisseur vérifié après la création de la campagne sans invalider le `legalDocCid` inscrit dans le smart contract. Pour résoudre ce problème structurel, `legalDocCid` pointe exclusivement vers le bundle chiffré immuable des pièces juridiques (incluant dès l'origine les clés encapsulées du porteur et du notaire), tandis que les clés encapsulées (`wrappedKeys`) destinées aux investisseurs vérifiés ultérieurement sont enregistrées séparément via `InvestmentCampaign.grantDocumentAccess(investor, wrappedKey)`.

---

## 3. Architecture des Smart Contracts et modèle de données

L'architecture on-chain s'appuie sur `Solidity ^0.8.24` (bénéficiant de la vérification arithmétique native contre les dépassements d'entiers et des erreurs typées personnalisées `error` économes en gaz) et sur la bibliothèque auditée `@openzeppelin/contracts` **v5.x** (`AccessControl`, `ERC1155`, `ERC1155Supply`, `ReentrancyGuard`, `EIP712`, `ECDSA`, `Nonces`). Le compilateur est configuré avec `evmVersion: "shanghai"` et l'optimiseur activé (`runs: 200`) afin d'éviter l'émission de l'opcode `PUSH0` si une rétrocompatibilité plus stricte était requise ou des opcodes Cancun (`MCOPY`, `TSTORE`/`TLOAD`) non pris en charge par certains environnements d'évaluation locaux comme Ganache.

### 3.1 Diagramme de classes UML des Smart Contracts

Le diagramme de classes ci-dessous présente l'ensemble des contrats du socle **v1** et des extensions **v2**, leurs relations d'héritage OpenZeppelin v5, leurs structures d'état et leurs dépendances inter-contrats.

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
        <<Extension v2>>
        +address[] notaries
        +uint256 threshold
        -uint256 proposalCount
        -mapping proposals
        +submitProposal(address target, bytes callData, string justificationCid) uint256
        +approveProposal(uint256 proposalId)
        +executeProposal(uint256 proposalId)
    }

    class ActAmendment {
        <<Extension v2>>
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

    CampaignFactory --> IdentityRegistry : verifie ISSUER_ROLE
    CampaignFactory ..> InvestmentCampaign : deploie instance isolee
    CampaignFactory --> InvestmentShares : enregistre tokenId
    InvestmentCampaign --> IdentityRegistry : verifie KYC et NOTARY_ROLE
    InvestmentCampaign <--> InvestmentShares : mint / burn / hook onSharesTransfer
    InvestmentShares --> IdentityRegistry : filtre KYC dans _update
    SecondaryMarket --> IdentityRegistry : verifie KYC acheteur/vendeur
    SecondaryMarket --> InvestmentShares : safeTransferFrom atomique
    SecondaryMarket --> InvestmentCampaign : lit legalDocCid et etat
    NotaryMultisig ..> IdentityRegistry : detient NOTARY_ROLE en v2
    NotaryMultisig ..> InvestmentCampaign : execute resolveDispute en v2
    ActAmendment --> InvestmentCampaign : chaine avenants IPFS en v2
    NotaryMultisig ..> ActAmendment : ratifie avenants en v2
```

---

### 3.2 Spécification détaillée des contrats intelligents

#### 3.2.1 Contrat `IdentityRegistry.sol` (Socle v1)

Le contrat `IdentityRegistry` constitue l'unique source de vérité identitaire du protocole. Il hérite d'`AccessControl` (OpenZeppelin v5) et associe à chaque adresse Ethereum un statut KYC, un masque de rôles métier, un condensat cryptographique salé d'attestation civile et la clé publique asymétrique permettant le chiffrement de bout en bout des dossiers IPFS.

**Énumérations, constantes de rôles et structures :**

```solidity
enum KycStatus {
    NONE,       // 0 : Compte inconnu (Visiteur)
    PENDING,    // 1 : Demande soumise avec cle publique, en attente de controle notarial
    VERIFIED,   // 2 : Identite verifiee hors-chaine et active
    SUSPENDED,  // 3 : Gel temporaire conservatoire (transferts et investissements bloques)
    REVOKED     // 4 : Revocation definitive (fraude, expiration ou decision notariale)
}

bytes32 public constant NOTARY_ROLE   = keccak256("NOTARY_ROLE");
bytes32 public constant ISSUER_ROLE   = keccak256("ISSUER_ROLE");
bytes32 public constant INVESTOR_ROLE = keccak256("INVESTOR_ROLE");

uint8 public constant ROLE_MASK_INVESTOR = 1 << 0; // 0x01
uint8 public constant ROLE_MASK_ISSUER   = 1 << 1; // 0x02

struct IdentityRecord {
    KycStatus status;            // Statut courant du cycle de vie KYC
    uint8 roleMask;              // Combinaison binaire ROLE_MASK_INVESTOR | ROLE_MASK_ISSUER
    uint64 verifiedAt;           // Horodatage de derniere validation notariale
    address verifiedBy;          // Adresse du notaire (ou NotaryMultisig en v2) ayant certifie
    bytes32 saltedIdentityHash;  // keccak256(abi.encodePacked(countryISO, nationalIdHash, notarySalt))
    bytes encryptionPublicKey;   // Cle publique RSA-OAEP-2048 exportee au format SPKI DER
}
```

**Variables d'état principales :**
- `mapping(address => IdentityRecord) private _identities` : table principale indexée par adresse EOA.
- `mapping(bytes32 => address) private _hashToWallet` : table d'unicité empêchant qu'une même attestation d'identité salée soit liée simultanément à deux portefeuilles distincts (sauf procédure explicite de récupération de portefeuille par révocation préalable).

**Signatures des fonctions critiques, pré-conditions, effets, événements et erreurs :**

| Fonction | Modificateurs / Accès | Pré-conditions (Reverts) | Effets d'état & Événements émis |
| :--- | :--- | :--- | :--- |
| `submitIdentityRequest(bytes calldata encryptionPubKey)` | Public | `encryptionPubKey.length >= 160` (`InvalidPublicKeyLength`), statut courant `NONE` ou `PENDING` (`IdentityLocked`). | Passe `status` à `PENDING`, stocke `encryptionPublicKey`. Émet `IdentityRequested(msg.sender, encryptionPubKey)`. |
| `verifyIdentity(address account, bytes32 saltedHash, uint8 roleMask, bytes calldata pubKeyIfEmpty)` | `onlyRole(NOTARY_ROLE)` | `account != address(0)` (`ZeroAddress`), `saltedHash != bytes32(0)` (`EmptyIdentityHash`), `roleMask != 0` (`InvalidRoleMask`), `_hashToWallet[saltedHash]` nul ou égal à `account` (`DuplicateIdentityHash`), clé publique présente (`MissingEncryptionKey`). | Passe `status` à `VERIFIED`, enregistre `saltedHash`, `verifiedAt = uint64(block.timestamp)`, `verifiedBy = msg.sender`, octroie `INVESTOR_ROLE` et/ou `ISSUER_ROLE` via `_grantRole`. Émet `IdentityVerified(account, saltedHash, roleMask, msg.sender)`. |
| `suspendIdentity(address account, string calldata reason)` | `onlyRole(NOTARY_ROLE)` | `_identities[account].status == KycStatus.VERIFIED` (`InvalidKycTransition`). | Passe `status` à `SUSPENDED`. Émet `IdentityStatusChanged(account, KycStatus.SUSPENDED, reason, msg.sender)`. |
| `reactivateIdentity(address account)` | `onlyRole(NOTARY_ROLE)` | `_identities[account].status == KycStatus.SUSPENDED` (`InvalidKycTransition`). | Restaure `status` à `VERIFIED`. Émet `IdentityStatusChanged(account, KycStatus.VERIFIED, "", msg.sender)`. |
| `revokeIdentity(address account, string calldata reason)` | `onlyRole(NOTARY_ROLE)` | Statut différent de `NONE` et `REVOKED` (`InvalidKycTransition`). | Passe `status` à `REVOKED`, révoque `ISSUER_ROLE` et `INVESTOR_ROLE`, libère `_hashToWallet[saltedHash]`. Émet `IdentityRevoked(account, reason, msg.sender)`. |
| `updateEncryptionPublicKey(bytes calldata newPubKey)` | Public (titulaire) | `newPubKey.length >= 160` (`InvalidPublicKeyLength`), statut `PENDING` ou `VERIFIED`. | Met à jour `encryptionPublicKey` pour les prochains chiffrements. Émet `EncryptionKeyUpdated(msg.sender, newPubKey)`. |
| `isVerified(address account)` | `external view` | Aucune. | Retourne `_identities[account].status == KycStatus.VERIFIED`. |
| `isAuthorizedInvestor(address account)` | `external view` | Aucune. | Retourne `isVerified(account) && hasRole(INVESTOR_ROLE, account)`. |
| `isAuthorizedIssuer(address account)` | `external view` | Aucune. | Retourne `isVerified(account) && hasRole(ISSUER_ROLE, account)`. |

---

#### 3.2.2 Contrat `CampaignFactory.sol` (Socle v1)

`CampaignFactory` orchestre l'instanciation standardisée des contrats `InvestmentCampaign`, garantit le respect des invariants de paramétrage financier à la création (cohérence de l'objectif, du prix de part, de la caution minimale et de la somme des jalons à 100 %) et lie immédiatement chaque nouvelle campagne à son identifiant de jeton `tokenId = campaignId` dans `InvestmentShares`.

**Constantes et structures d'entrée :**

```solidity
uint16 public constant MIN_ISSUER_DEPOSIT_BPS = 500;   // Caution minimale : 5,00 % de fundingGoal
uint16 public constant BPS_DENOMINATOR        = 10_000; // Base 100,00 %
uint8  public constant MAX_MILESTONES         = 10;     // Borne anti-DoS sur le tableau des jalons

struct CampaignParams {
    uint256 fundingGoal;        // Objectif minimal en wei (ex. 50 ether)
    uint256 hardCap;            // Plafond maximal en wei (>= fundingGoal, ex. 50 ether pour acte fixe)
    uint256 sharePrice;         // Prix unitaire d'une part en wei (diviseur exact de fundingGoal et hardCap)
    uint64  deadline;           // Timestamp Unix de fin de collecte (> block.timestamp)
    uint64  milestoneVotePeriod;// Duree d'ouverture du scrutin de chaque jalon (ex. 7 days)
    string  legalDocCid;        // CIDv1 IPFS immuable du bundle juridique chiffre AES-256-GCM
    string  publicMetadataCid;  // CIDv1 IPFS du manifeste public JSON en clair
    bytes   issuerWrappedKey;   // Cle DEK chiffree pour la cle publique du porteur
    bytes   notaryWrappedKey;   // Cle DEK chiffree pour la cle publique du notaire referent
    address designatedNotary;   // Adresse notariale initialement habilitee au dechiffrement
}

struct MilestoneInput {
    string title;               // Intitule court (ex. "Acquisition fonciere", "Gros oeuvre", "Amenagement")
    uint16 percentageBps;       // Quote-part en points de base (ex. 4000, 3500, 2500)
    uint64 deadline;            // Echeance maximale de soumission de preuve
}
```

**Vérifications exécutées lors de `createCampaign(...) payable` :**
1. L'appelant vérifie `identityRegistry.isAuthorizedIssuer(msg.sender)` (`UnauthorizedIssuer`).
2. `params.fundingGoal > 0`, `params.hardCap >= params.fundingGoal`, `params.sharePrice > 0`, `params.fundingGoal % params.sharePrice == 0` et `params.hardCap % params.sharePrice == 0` (`InvalidFinancialGrid`).
3. `msg.value >= (params.fundingGoal * MIN_ISSUER_DEPOSIT_BPS) / BPS_DENOMINATOR` (`InsufficientIssuerDeposit`).
4. `params.deadline > block.timestamp` et `bytes(params.legalDocCid).length > 0` (`InvalidCampaignMetadata`).
5. `milestones.length >= 1 && milestones.length <= MAX_MILESTONES` (`InvalidMilestoneCount`).
6. La somme des `milestones[i].percentageBps` vaut exactement `10_000` (`InvalidMilestoneBpsSum`) et les échéances vérifient strictement `params.deadline < milestones[0].deadline < milestones[1].deadline < ...` (`NonMonotonicMilestoneDeadlines`).
7. Déploiement `new InvestmentCampaign{value: msg.value}(...)` transférant atomiquement la caution `msg.value` au contrat créé, puis appel `investmentShares.registerCampaignToken(campaignId, address(campaign))` et émission de `CampaignCreated(campaignId, address(campaign), msg.sender, params.fundingGoal, params.deadline, params.legalDocCid)`.

---

#### 3.2.3 Contrat `InvestmentCampaign.sol` (Socle v1)

Chaque instance de `InvestmentCampaign` hérite de `EIP712("NotarizedCrowdfundingCampaign", "1")`, `Nonces` et `ReentrancyGuard` (OpenZeppelin v5). Elle concentre la machine à états, le séquestre tri-compartimenté, la vérification cryptographique du consentement `EIP-712`, la gouvernance par jalons pondérée par les parts, la procédure de litige/défaut avec confiscation (*slashing*) de caution et le moteur de dividendes en temps constant $O(1)$.

**Énumérations et structures internes :**

```solidity
enum CampaignState {
    Active,       // 0 : Collecte ouverte avant deadline
    Echouee,      // 1 : Deadline depassee avec totalRaised < fundingGoal -> remboursement individuel
    EnExecution,  // 2 : Objectif atteint, parts ERC-1155 emises, execution des jalons et exploitation
    EnLitige,     // 3 : Gel conservatoire des retraits suite a expiration ou double rejet d'un jalon
    EnDefaut,     // 4 : Defaillance confirmee -> liquidation (fonds restants + caution) au prorata des parts
    Cloturee      // 5 : Tous les jalons valides et payes (exploitation et dividendes restent actifs)
}

enum MilestoneStatus {
    Pending,      // 0 : En attente de soumission de justificatif IPFS
    Submitted,    // 1 : Preuve soumise, scrutin ouvert jusqu'a votingDeadline
    Approved,     // 2 : Quorum et majorite atteints, tranche disponible au retrait par le porteur
    Rejected,     // 3 : Scrutin rejete (quorum non atteint ou votesAgainst >= votesFor)
    Paid,         // 4 : Tranche transferee au porteur
    Disputed      // 5 : Jalon ayant declenche le passage en EnLitige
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

**Variables d'état `immutable` et compteurs comptables :**
- Variables scellées (`immutable`) : `campaignId`, `issuer`, `fundingGoal`, `hardCap`, `sharePrice`, `deadline`, `issuerDeposit`, `milestoneVotePeriod`, `identityRegistry`, `investmentShares`.
- Références IPFS initiales (fixées au constructeur sans mutateur en v1) : `legalDocCid`, `publicMetadataCid`.
- Comptabilité interne étanche :
  - `uint256 public totalRaised` : cumul des souscriptions reçues pendant `Active`.
  - `uint256 public initialTotalShares` : nombre total de parts `ERC-1155` émises lors du passage en `EnExecution` (`totalRaised / sharePrice`).
  - `uint256 public principalEscrow` : capital principal restant sous séquestre.
  - `uint256 public issuerDepositBalance` : solde de caution détenu par le contrat (`issuerDeposit` tant que non restitué ni confisqué).
  - `uint256 public revenueEscrow` : solde des revenus d'exploitation non encore réclamés.
  - `uint256 public defaultRefundPool` et `uint256 public defaultPoolRemaining` : masse de liquidation figée lors de l'entrée en `EnDefaut` (`principalEscrow + issuerDepositBalance`).
  - `uint256 public currentMilestoneIndex` : indice du jalon actif séquentiel.
- Tables associatives (`mappings`) :
  - `mapping(address => uint256) public contributions` : mises en wei pendant `Active` (utilisé pour le mint initial et pour `refund()` en cas d'`Echouee`).
  - `mapping(address => bool) public initialSharesClaimedOrMinted` : suivi d'émission des parts.
  - `mapping(address => bytes) private _wrappedDocumentKeys` : clé AES encapsulée par destinataire autorisé.
  - `mapping(bytes32 => bool) public hasVotedInRound` : clé `keccak256(abi.encodePacked(mIndex, round, voter))` empêchant tout double vote par un même compte.
  - `mapping(address => uint64) public voteTransferLockUntil` : verrou temporel anti-double-vote lors d'un transfert secondaire pendant un scrutin ouvert (`block.timestamp < voteTransferLockUntil[from]` bloque le transfert dans `InvestmentShares._update`).
  - `mapping(address => bool) public hasVotedDefault` et `uint256 public defaultConfirmVotes` : suivi du vote de supermajorité ($\ge 66,67\%$) en phase `EnLitige`.
  - Variables du moteur de dividendes `ERC-2222` : `uint256 public constant MAGNITUDE = 1 << 128`, `uint256 public magnifiedDividendPerShare`, `mapping(address => int256) private _magnifiedDividendCorrections`, `mapping(address => uint256) public withdrawnDividends`.

<!-- prettier-ignore -->
> [!NOTE]
> **Émission des parts lors de `finalizeCampaign()` vs `claimShares()` :** pour garantir que `finalizeCampaign()` s'exécute toujours en gaz borné même si une campagne rassemble plusieurs milliers d'investisseurs, l'architecture sépare deux régimes : si le nombre d'investisseurs distincts est inférieur ou égal au seuil `AUTO_MINT_BATCH_LIMIT` (`50` comptes, couvrant 100 % des scénarios de démonstration et de club-deals notariés), `finalizeCampaign()` émet directement les parts de tous les souscripteurs enregistrés ; au-delà de `50` investisseurs, `finalizeCampaign()` inscrit `initialTotalShares = totalRaised / sharePrice` et chaque investisseur appelle `claimInitialShares()` en $O(1)$ avant son premier vote ou transfert (les dividendes déposés dans l'intervalle étant réservés proportionnellement à `initialTotalShares`). Ce mécanisme hybride combine confort UX immédiat et immunité totale contre le dépassement du *block gas limit*.

**Catalogue des fonctions critiques de `InvestmentCampaign.sol` :**

| Fonction | Accès / État requis | Vérifications et logique métier | Événements & Custom Errors |
| :--- | :--- | :--- | :--- |
| `grantDocumentAccess(address investor, bytes calldata wrappedKey)` | `issuer` ou `NOTARY_ROLE` ; tout état | Vérifie `identityRegistry.isVerified(investor)` et `wrappedKey.length > 0`. Enregistre `_wrappedDocumentKeys[investor] = wrappedKey`. | `DocumentAccessGranted(investor, msg.sender)` ; `NotVerifiedAccount`, `UnauthorizedCaller`. |
| `invest(string calldata signedLegalCid, uint256 sigDeadline, bytes calldata signature)` | `payable`, `nonReentrant` ; état `Active` | Vérifie `block.timestamp < deadline`, `block.timestamp <= sigDeadline`, `isAuthorizedInvestor(msg.sender)`, `msg.value >= sharePrice`, `msg.value % sharePrice == 0`, `totalRaised + msg.value <= hardCap`, `keccak256(bytes(signedLegalCid)) == keccak256(bytes(legalDocCid))`. Consomme `_useNonce(msg.sender)`, calcule le hash `EIP-712` `InvestmentConsent` et vérifie `ECDSA.recover(digest, signature) == msg.sender`. Incrémente `contributions[msg.sender]`, `totalRaised`, `principalEscrow`. | `Invested(msg.sender, msg.value, sharesEquivalent, currentNonce)` ; `CampaignExpired`, `HardCapExceeded`, `InvalidShareMultiple`, `CidMismatch`, `InvalidEip712Signature`. |
| `finalizeCampaign()` | Public ; état `Active` | Autorisé si `block.timestamp >= deadline` OU si `totalRaised == hardCap` (clôture anticipée sur plafond atteint). Si `totalRaised < fundingGoal` : passe `state = CampaignState.Echouee` (et restitue le droit au retrait de caution au porteur). Sinon : passe `state = CampaignState.EnExecution`, fixe `initialTotalShares = totalRaised / sharePrice` et émet les parts `ERC-1155` des investisseurs `VERIFIED`. | `CampaignFinalized(state, totalRaised, initialTotalShares)` ; `CampaignStillOpen`. |
| `refund()` | `nonReentrant` ; état `Echouee` | Lit `uint256 amount = contributions[msg.sender]`, vérifie `amount > 0` (`NothingToRefund`). Met `contributions[msg.sender] = 0`, décrémente `principalEscrow -= amount` (CEI), puis transfère `amount` par `.call{value: amount}("")`. | `Refunded(msg.sender, amount)` ; `NothingToRefund`, `EthTransferFailed`. |
| `submitMilestoneProof(uint256 mIndex, string calldata proofCid)` | `onlyIssuer` ; état `EnExecution` | Vérifie `mIndex == currentMilestoneIndex`, statut du jalon `Pending` ou `Rejected` (`rejectionCount < 2`), `block.timestamp <= milestone.deadline`, `bytes(proofCid).length > 0`. Incrémente `submissionRound`, réinitialise `votesFor = 0`, `votesAgainst = 0`, fixe `proofCid`, `votingDeadline = uint64(block.timestamp) + milestoneVotePeriod`, `status = Submitted`. | `MilestoneSubmitted(mIndex, submissionRound, proofCid, votingDeadline)` ; `InvalidMilestoneState`, `MilestoneDeadlinePassed`. |
| `voteOnMilestone(uint256 mIndex, bool support)` | Investisseur `VERIFIED` détenant des parts ; état `EnExecution` | Vérifie `milestone.status == Submitted`, `block.timestamp < milestone.votingDeadline`, `!hasVotedInRound[key]`, `weight = investmentShares.balanceOf(msg.sender, campaignId) > 0`. Marque `hasVotedInRound[key] = true`, fixe `voteTransferLockUntil[msg.sender] = milestone.votingDeadline`, ajoute `weight` à `votesFor` ou `votesAgainst`. | `MilestoneVoted(mIndex, submissionRound, msg.sender, support, weight)` ; `AlreadyVoted`, `ZeroVotingPower`, `VotingClosed`. |
| `finalizeMilestoneVote(uint256 mIndex)` | Public ; état `EnExecution` | Vérifie `milestone.status == Submitted` et (`block.timestamp >= milestone.votingDeadline` OU majorité absolue irréversible `(votesFor * 2 > initialTotalShares)` avec quorum atteint). Quorum requis : `(votesFor + votesAgainst) * 10_000 >= initialTotalShares * 5000`. Si quorum atteint et `votesFor > votesAgainst` : `status = Approved`. Sinon : `status = Rejected`, `rejectionCount++`. | `MilestoneVoteFinalized(mIndex, status, votesFor, votesAgainst, rejectionCount)` ; `VotingStillActive`. |
| `withdrawMilestone(uint256 mIndex)` | `onlyIssuer`, `nonReentrant` ; état `EnExecution` | Vérifie `mIndex == currentMilestoneIndex` et `milestone.status == Approved`. Calcule la tranche : pour le dernier jalon, `tranche = principalEscrow` (absorbe tout reliquat d'arrondi de 1 wei) ; sinon `tranche = (totalRaised * milestone.percentageBps) / 10_000`. Passe `milestone.status = Paid`, incrémente `currentMilestoneIndex`, décrémente `principalEscrow -= tranche` ; si dernier jalon payé, passe `state = Cloturee`. Transfère `tranche` à `issuer`. | `MilestoneWithdrawn(mIndex, issuer, tranche)` et éventuellement `CampaignCompleted()` ; `MilestoneNotApproved`. |
| `withdrawIssuerDeposit()` | `onlyIssuer`, `nonReentrant` ; état `Cloturee` ou `Echouee` | Vérifie `issuerDepositBalance > 0`. Met `uint256 amount = issuerDepositBalance`, `issuerDepositBalance = 0` (CEI), transfère `amount` à `issuer`. | `IssuerDepositReturned(issuer, amount)` ; `DepositUnavailable`. |
| `initiateDispute(uint256 mIndex, string calldata reasonCid)` | Détenteur de parts ou `NOTARY_ROLE` ; état `EnExecution` | Vérifie `mIndex == currentMilestoneIndex` et (`milestone.rejectionCount >= 2` OU (`block.timestamp > milestone.deadline` et `milestone.status != Approved` et `milestone.status != Paid`)). Passe `milestone.status = Disputed`, `state = EnLitige`, enregistre `disputeOpenedAt = uint64(block.timestamp)`. | `DisputeInitiated(mIndex, msg.sender, reasonCid)` ; `DisputeConditionsNotMet`. |
| `resolveDispute(bool confirmDefault, uint64 extensionSec, string calldata resolutionCid)` | `onlyRole(NOTARY_ROLE)` (v1 : Notaire ; v2 : `NotaryMultisig`) ; état `EnLitige` | Si `!confirmDefault` : prolonge `milestone.deadline = uint64(block.timestamp) + extensionSec` (et décale d'autant les jalons suivants si nécessaire), remet `milestone.rejectionCount = 0`, `milestone.status = Pending`, `state = EnExecution`. Si `confirmDefault` : exécute `_enterDefaultState()` (fige `defaultRefundPool = principalEscrow + issuerDepositBalance`, met `principalEscrow = 0`, `issuerDepositBalance = 0`, `defaultPoolRemaining = defaultRefundPool`, `state = EnDefaut`). | `DisputeResolved(confirmDefault, resolutionCid, defaultRefundPool)`. |
| `voteConfirmDefault()` | Détenteur de parts ; état `EnLitige` | Autorisé après `block.timestamp >= disputeOpenedAt + DISPUTE_GRACE_PERIOD` (ex. `3 days`) pour garantir la vivacité si le notaire est inactif. Verrouille les parts du votant et cumule son poids dans `defaultConfirmVotes`. Si `defaultConfirmVotes * 10_000 >= initialTotalShares * 6667` (supermajorité $2/3$), appelle `_enterDefaultState()`. | `DefaultVoteCast(msg.sender, weight, defaultConfirmVotes)` ; `GracePeriodNotElapsed`. |
| `claimDefaultRefund()` | `nonReentrant` ; état `EnDefaut` | Lit `uint256 userShares = investmentShares.balanceOf(msg.sender, campaignId)`, vérifie `userShares > 0`. Calcule `payout = (userShares * defaultRefundPool) / initialTotalShares`. Brûle les parts via `investmentShares.burnFromCampaign(msg.sender, campaignId, userShares)`, décrémente `defaultPoolRemaining -= payout`, transfère `payout` à `msg.sender`. | `DefaultRefundClaimed(msg.sender, userShares, payout)` ; `NoSharesForDefaultRefund`. |
| `distributeRevenue()` | `payable`, `onlyIssuer` (ou délégataire exploitation) ; état `EnExecution` ou `Cloturee` | Vérifie `msg.value > 0` et `initialTotalShares > 0`. Incrémente `revenueEscrow += msg.value` et `magnifiedDividendPerShare += (msg.value * MAGNITUDE) / initialTotalShares`. | `RevenueDistributed(msg.sender, msg.value, magnifiedDividendPerShare)` ; `ZeroRevenueAmount`. |
| `claimRevenue()` | `nonReentrant` ; tout état post-collecte | Calcule `uint256 withdrawable = withdrawableDividendOf(msg.sender)`, vérifie `withdrawable > 0` et `identityRegistry.isVerified(msg.sender)`. Incrémente `withdrawnDividends[msg.sender] += withdrawable`, décrémente `revenueEscrow -= withdrawable` (CEI), transfère `withdrawable` à `msg.sender`. | `RevenueClaimed(msg.sender, withdrawable)` ; `NoDividendAvailable`. |

---

### 3.3 Spécification mathématique rigoureuse du module de dividendes en temps constant $O(1)$

Le module de distribution des revenus d'exploitation implémente l'algorithme du compteur cumulatif amplifié (*Magnified Dividend Per Share*, formalisé par la proposition de standard `ERC-2222` / *Funds Distribution Token*). Il résout simultanément deux contraintes antagonistes : éviter toute itération sur les détenteurs lors d'un dépôt de revenus et préserver exactement les droits acquis lors d'un transfert partiel ou total de parts sur le marché secondaire.

#### 3.3.1 Définition formelle des variables et équations d'état

Soit $S = \text{initialTotalShares} \in \mathbb{N}^*$ le nombre total de parts émises pour la campagne, et soit la constante d'amplification en virgule fixe :
$$\text{MAGNITUDE} = 2^{128} \approx 3,4028 \times 10^{38}$$

À tout instant, l'état global et par compte $u$ est caractérisé par :
- $M \in \mathbb{N}$ (`uint256 magnifiedDividendPerShare`), initialisé à $0$ ;
- $b_u \in \mathbb{N}$ (`uint256`), le solde courant de parts `ERC-1155` détenu par $u$ ;
- $C_u \in \mathbb{Z}$ (`int256 _magnifiedDividendCorrections[u]`), le terme correctif signé de $u$, initialisé à $0$ ;
- $W_u \in \mathbb{N}$ (`uint256 withdrawnDividends[u]`), le cumul en wei déjà retiré par $u$, initialisé à $0$.

Le dividende cumulé total acquis par le compte $u$ depuis l'origine de la campagne (`accumulatedDividendOf(u)`) et la fraction immédiatement réclamable (`withdrawableDividendOf(u)`) sont définis par :

$$\text{accumulatedDividendOf}(u) = \left\lfloor \frac{\text{uint256}\Big(\text{int256}(M \cdot b_u) + C_u\Big)}{2^{128}} \right\rfloor$$

$$\text{withdrawableDividendOf}(u) = \text{accumulatedDividendOf}(u) - W_u$$

#### 3.3.2 Preuve d'absence d'overflow (`uint256` / `int256`)

En `Solidity ^0.8.24`, `type(int256).max` vaut $2^{255} - 1 \approx 5,7896 \times 10^{76}$. Même dans un scénario extrême où une campagne distribuerait un cumul historique de $1\,000\,000\text{ ETH} = 10^{24}\text{ wei}$ avec un prix unitaire minimal `sharePrice = 1 wei` ($b_u \le S$), le produit maximal vaut :
$$M \cdot b_u \le \left(\frac{10^{24} \cdot 2^{128}}{S}\right) \cdot S = 10^{24} \cdot 2^{128} \approx 3,4028 \times 10^{62} \ll 2^{255} - 1$$
La marge de sécurité avant dépassement de `int256` excède quatorze ordres de grandeur ($> 10^{14}$), tout en ramenant l'erreur de troncature d'une division entière par part à moins de $2^{-128}\text{ wei}$ par opération élémentaire (soit au plus $1\text{ wei}$ lors de la projection finale vers `uint256`).

#### 3.3.3 Lois de transition et synchronisation dans `InvestmentShares._update`

1. **Lors d'un dépôt de revenus $R = \text{msg.value} > 0$ (`distributeRevenue()`)** :
   $$M' = M + \left\lfloor \frac{R \cdot 2^{128}}{S} \right\rfloor$$
   Aucune écriture par détenteur n'est effectuée : complexité temporelle et spatiale strictement $O(1)$ ($\approx 1$ `SSTORE` sur $M$ et $1$ `SSTORE` sur `revenueEscrow`).

2. **Lors d'une opération sur les parts dans `InvestmentShares._update(from, to, ids, values)`** :
   Avant d'appeler `super._update(from, to, ids, values)` qui modifie les soldes $b_{\text{from}}$ et $b_{\text{to}}$, `InvestmentShares` invoque `campaign.onSharesTransfer(from, to, value)` (accessible exclusivement par `msg.sender == address(investmentShares)`). Soit $\Delta = \text{int256}(M \cdot \text{value})$ :
   - **Émission (*Mint*, `from == address(0)`, `to != address(0)`)** : le nouveau détenteur passe de $b_{\text{to}}$ à $b_{\text{to}} + \text{value}$ et ne doit percevoir aucun revenu antérieur à l'émission :
     $$C'_{\text{to}} = C_{\text{to}} - \Delta$$
   - **Destruction (*Burn*, `from != address(0)`, `to == address(0)`, ex. lors de `claimDefaultRefund()`)** : le détenteur passe de $b_{\text{from}}$ à $b_{\text{from}} - \text{value}$ mais conserve intégralement ses revenus d'exploitation acquis et non encore retirés avant la liquidation :
     $$C'_{\text{from}} = C_{\text{from}} + \Delta$$
   - **Transfert secondaire (`from != address(0)` et `to != address(0)`)** : le vendeur `from` fige ses dividendes passés non réclamés tandis que l'acheteur `to` est neutralisé vis-à-vis des dividendes passés et ne captera que les accroissements futurs $M_{\text{futur}} - M$ :
     $$C'_{\text{from}} = C_{\text{from}} + \Delta \quad \text{et} \quad C'_{\text{to}} = C_{\text{to}} - \Delta$$

**Vérification algébrique d'invariance à l'instant exact $t$ d'une cession secondaire :**
- Pour le vendeur (`from`), avec son nouveau solde $b'_{\text{from}} = b_{\text{from}} - \text{value}$ :
  $$M \cdot (b_{\text{from}} - \text{value}) + (C_{\text{from}} + M \cdot \text{value}) = M \cdot b_{\text{from}} + C_{\text{from}}$$
  Ses dividendes accumulés restent strictement identiques au wei près avant et après la vente, sans imposer de retrait forcé (`claimRevenue`) pendant la transaction d'achat.
- Pour l'acheteur (`to`), avec son nouveau solde $b'_{\text{to}} = b_{\text{to}} + \text{value}$ :
  $$M \cdot (b_{\text{to}} + \text{value}) + (C_{\text{to}} - M \cdot \text{value}) = M \cdot b_{\text{to}} + C_{\text{to}}$$
  Son solde de dividendes disponibles à $t^+$ est inchangé ; lors d'une distribution ultérieure faisant passer $M$ à $M + \delta M$, son gain additionnel sera exactement $\lfloor \delta M \cdot (b_{\text{to}} + \text{value}) / 2^{128} \rfloor$.

---

#### 3.3.4 Contrat `InvestmentShares.sol` (Socle v1)

`InvestmentShares` est un contrat singleton `ERC1155Supply` (OpenZeppelin v5) mutualisé entre toutes les campagnes de la plateforme, où l'identifiant de jeton est `tokenId = campaignId`.

**Règles implémentées dans la surcharge de `_update(address from, address to, uint256[] memory ids, uint256[] memory values)` :**

```solidity
function _update(
    address from,
    address to,
    uint256[] memory ids,
    uint256[] memory values
) internal override(ERC1155Supply) {
    // 1. Controle KYC du destinataire pour tout mint ou transfert (hors burn vers address(0))
    if (to != address(0)) {
        if (!identityRegistry.isVerified(to)) {
            revert RecipientNotKycVerified(to);
        }
    }
    // 2. Controle KYC de l'expediteur lors d'un transfert entre comptes (empeche l'evasion d'un compte gele)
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

        // 3. Verification d'absence de verrou de vote actif et d'etat compatible pour un transfert P2P
        if (from != address(0) && to != address(0)) {
            if (block.timestamp < campaign.voteTransferLockUntil(from)) {
                revert SharesLockedDuringActiveVote(from, campaign.voteTransferLockUntil(from));
            }
            if (campaign.isDefaulted()) {
                revert TransfersDisabledInDefault(campaignId);
            }
        }

        // 4. Synchronisation ERC-2222 des correctifs de dividendes AVANT mutation des soldes
        campaign.onSharesTransfer(from, to, values[i]);
    }

    super._update(from, to, ids, values);
}
```

---

#### 3.3.5 Contrat `SecondaryMarket.sol` (Socle v1)

Le contrat `SecondaryMarket` permet la cession de gré à gré réglementée (*atomic delivery-versus-payment*) de parts `ERC-1155` contre de l'ETH, assortie d'un consentement juridique `EIP-712` de l'acheteur rattaché au `legalDocCid` de la campagne.

**Modèle d'offre sans blocage abusif (*Non-Custodial Approval Listing* ou *Escrow Listing*) :**
- Pour garantir qu'une offre affichée dans le carnet est réellement exécutable tout en permettant au vendeur d'annuler à tout instant sans frais tiers, le vendeur approuve `SecondaryMarket` via `setApprovalForAll(address(secondaryMarket), true)` ; `createListing` vérifie que le vendeur détient effectivement `shareAmount` parts non verrouillées. Lors de `buyShares`, `SecondaryMarket` vérifie l'intégralité des invariants puis exécute en une seule transaction atomique :
  1. Vérification que `listing.active == true`, que la campagne est en état `EnExecution` ou `Cloturee`, et que `msg.value == listing.totalPriceWei` (montant exact, aucun achat partiel non sollicité ni modification de prix en vol).
  2. Vérification `identityRegistry.isAuthorizedInvestor(msg.sender)` et `identityRegistry.isVerified(listing.seller)`.
  3. Vérification de la signature `EIP-712` de l'acheteur sur la structure `ShareTransferAgreement(uint256 listingId, uint256 campaignId, address seller, address buyer, uint256 shareAmount, uint256 totalPriceWei, string legalDocCid, uint256 nonce, uint256 deadline)`, où `legalDocCid` est lu dynamiquement depuis `InvestmentCampaign(campaignAddr).legalDocCid()`.
  4. Mise à jour `listing.active = false` (CEI + `nonReentrant`).
  5. Appel `investmentShares.safeTransferFrom(listing.seller, msg.sender, listing.campaignId, listing.shareAmount, "")` (qui déclenche automatiquement la vérification KYC et le recalcul `ERC-2222` dans `_update`).
  6. Crédit du produit de cession à `pendingSellerProceeds[listing.seller] += msg.value` (ou retrait immédiat combiné à un repli *Pull* `withdrawProceeds()` afin qu'un contrat vendeur rejetant l'ETH ne puisse jamais bloquer le règlement, ou paiement *Pull-over-Push* pur via `withdrawProceeds()`). **Choix retenu : comptabilité *Pull-over-Push* pure (`withdrawProceeds()`)**, garantissant une cohérence absolue avec l'invariant de sécurité n°6 et éliminant tout vecteur de réentrance ou de *griefing* par un contrat vendeur malveillant.

---

#### 3.3.6 Contrats d'extension v2 : `NotaryMultisig.sol` et `ActAmendment.sol`

Bien que programmés au palier **v2**, leurs interfaces sont intégralement spécifiées afin d'assurer une compatibilité ascendante immédiate avec les contrats **v1** :

1. **`NotaryMultisig.sol` (Collège de notaires $M$-sur-$N$)** :
   - Déployé avec une liste initiale de $N$ adresses notariales distinctes (`N >= 3`) et un seuil `threshold = M` (`1 < M <= N`, typiquement 2-sur-3).
   - En **v2**, l'adresse du contrat `NotaryMultisig` reçoit `NOTARY_ROLE` et `DEFAULT_ADMIN_ROLE` dans `IdentityRegistry` (révoquant le pouvoir unilatéral d'un notaire isolé pour les actes critiques : `revokeIdentity`, `resolveDispute` sur `InvestmentCampaign`, et `ratifyAmendmentByNotary` sur `ActAmendment`).
   - Cycle d'une décision : `submitProposal(target, callData, justificationCid)` par un membre du collège $\rightarrow$ `approveProposal(proposalId)` par $M$ notaires distincts $\rightarrow$ `executeProposal(proposalId)` exécutant `target.call(callData)` avec protection anti-rejeu et délai d'expiration de proposition.
2. **`ActAmendment.sol` (Chaîne immuable d'avenants IPFS)** :
   - Sans jamais altérer la variable `legalDocCid` initiale de `InvestmentCampaign` (qui demeure l'acte authentique originaire), `ActAmendment` maintient par campagne une liste chaînée d'enregistrements :
     ```solidity
     struct AmendmentRecord {
         uint256 amendmentId;
         string  cid;              // CID IPFS du nouvel avenant chiffre
         string  previousCid;      // Doit correspondre exactement au dernier CID ratifie (ou legalDocCid initial)
         address proposer;         // Porteur de la campagne
         uint64  proposedAt;
         uint64  votingDeadline;
         uint256 approvalsWeight;  // Poids de parts ERC-1155 ayant approuve
         bool    investorApproved; // Vrai si approvalsWeight > 50 % de initialTotalShares
         bool    notaryRatified;   // Vrai apres validation par NOTARY_ROLE / NotaryMultisig
         bool    ratified;         // Actif uniquement lorsque investorApproved && notaryRatified
     }
     ```
   - `SecondaryMarket` et la page `/verify` interrogent alors `getLatestEffectiveCid(campaignId)` (retournant le dernier `cid` ratifié tout en affichant l'historique complet depuis `legalDocCid`).

---

### 3.4 Machine à états détaillée et matrice des transitions autorisées

Le diagramme d'états ci-dessous formalise l'automate déterministe gouvernant `InvestmentCampaign`, suivi de la matrice exhaustive des gardes d'accès et des pré-conditions temporelles.

```mermaid
stateDiagram-v2
    [*] --> Active : CampaignFactory.createCampaign() [caution >= 5% + somme jalons = 100%]

    Active --> Active : invest() [INVESTOR VERIFIED + EIP-712 valide + now < deadline + total <= hardCap]
    Active --> Echouee : finalizeCampaign() [now >= deadline ET totalRaised < fundingGoal]
    Active --> EnExecution : finalizeCampaign() [(now >= deadline ET totalRaised >= fundingGoal) OU totalRaised == hardCap]

    Echouee --> Echouee : refund() [contributions > 0] / withdrawIssuerDeposit() [caution > 0]

    EnExecution --> EnExecution : submitMilestoneProof() / voteOnMilestone() / withdrawMilestone() [jalons restants]
    EnExecution --> EnExecution : distributeRevenue() / claimRevenue() / SecondaryMarket.buyShares()
    EnExecution --> Cloturee : withdrawMilestone() [dernier jalon paye, principalEscrow == 0]
    EnExecution --> EnLitige : initiateDispute() [expiration jalon OU rejectionCount >= 2]

    EnLitige --> EnExecution : resolveDispute(false) [NOTARY_ROLE accorde delai supplementaire]
    EnLitige --> EnDefaut : resolveDispute(true) [NOTARY_ROLE] OU voteConfirmDefault() [supermajorite >= 66,67%]

    EnDefaut --> EnDefaut : claimDefaultRefund() [brule parts ERC-1155 -> prorata principal + caution]
    EnDefaut --> EnDefaut : claimRevenue() [reliquat revenus acquis avant defaut]

    Cloturee --> Cloturee : withdrawIssuerDeposit() / distributeRevenue() / claimRevenue() / SecondaryMarket.buyShares()
```

**Matrice formelle des transitions et opérations par état :**

| État source | Action / Fonction déclenchante | Acteur habilité | Gardes temporelles et conditions d'état | État cible | Effets comptables et sur les jetons |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(Init)` | `createCampaign` | Porteur `VERIFIED` (`ISSUER_ROLE`) | `deadline > now`, `msg.value >= 5% fundingGoal`, $\sum \text{bps} = 10\,000$ | `Active` | `issuerDepositBalance = msg.value`, enregistrement `tokenId`. |
| `Active` | `invest` | Investisseur `VERIFIED` (`INVESTOR_ROLE`) | `now < deadline`, `now <= sigDeadline`, `totalRaised + msg.value <= hardCap`, signature EIP-712 sur `legalDocCid` | `Active` | `contributions[u] += v`, `totalRaised += v`, `principalEscrow += v`. |
| `Active` | `finalizeCampaign` | Tout compte | `now >= deadline` et `totalRaised < fundingGoal` | `Echouee` | Ouverture de `refund()` et de `withdrawIssuerDeposit()`. |
| `Active` | `finalizeCampaign` | Tout compte | (`now >= deadline` et `totalRaised >= fundingGoal`) ou `totalRaised == hardCap` | `EnExecution` | Calcul `initialTotalShares`, émission `ERC-1155` aux investisseurs. |
| `Echouee` | `refund` | Souscripteur initial | `contributions[msg.sender] > 0` | `Echouee` | `contributions = 0`, `principalEscrow -= v`, envoi ETH en Pull. |
| `EnExecution` | `withdrawMilestone` | `issuer` uniquement | `mIndex == currentMilestoneIndex`, `milestone.status == Approved`, `mIndex < last` | `EnExecution` | `principalEscrow -= tranche`, `currentMilestoneIndex++`, envoi ETH. |
| `EnExecution` | `withdrawMilestone` | `issuer` uniquement | `mIndex == last`, `milestone.status == Approved` | `Cloturee` | `principalEscrow = 0`, déblocage du droit à `withdrawIssuerDeposit()`. |
| `EnExecution` | `initiateDispute` | Détenteur de parts ou `NOTARY_ROLE` | `now > milestone.deadline` (non payé/approuvé) OU `rejectionCount >= 2` | `EnLitige` | Gel immédiat de tous les retraits de tranches par le porteur. |
| `EnLitige` | `resolveDispute(false, ...)` | `NOTARY_ROLE` (v1) / `NotaryMultisig` (v2) | Arbitrage favorable avec justification IPFS | `EnExecution` | Prorogation `milestone.deadline`, remise de `rejectionCount` à `0`. |
| `EnLitige` | `resolveDispute(true, ...)` ou `voteConfirmDefault` | `NOTARY_ROLE` ou Investisseurs ($\ge 66,67\%$ après grâce) | Défaillance confirmée | `EnDefaut` | *Slashing* caution : `defaultRefundPool = principalEscrow + issuerDepositBalance`, gel des cessions secondaires. |
| `EnDefaut` | `claimDefaultRefund` | Détenteur de parts `ERC-1155` | `balanceOf(msg.sender, campaignId) > 0` | `EnDefaut` | *Burn* des parts, paiement prorata principal restant + caution confisquée. |
| `Cloturee` | `distributeRevenue` / `claimRevenue` | `issuer` / Détenteurs `VERIFIED` | Exploitation économique post-livraison sans limite de durée | `Cloturee` | Mise à jour $O(1)$ de `magnifiedDividendPerShare` et retraits individuels. |

---

## 4. Diagrammes de séquence des flux métier critiques

Cette section modélise de bout en bout les six flux protocolaires majeurs du système à travers des diagrammes de séquence `Mermaid` numérotés, accompagnés des formats d'échange exacts entre acteurs, navigateur, nœud Kubo et contrats EVM.

### 4.1 Flux 1 : Onboarding KYC et enregistrement de la clé publique de chiffrement

Ce flux illustre comment Salma (future investisseuse) ou Youssef (futur porteur) génère localement son couple de clés cryptographiques asymétriques, soumet sa clé publique on-chain, présente ses pièces d'état civil hors-chaîne au notaire, et obtient son accréditation sans qu'aucune donnée personnelle en clair ne touche la blockchain.

```mermaid
sequenceDiagram
    autonumber
    actor User as Utilisateur (Salma ou Youssef)
    participant DApp as Frontend React + Web Crypto API
    participant MM as Portefeuille MetaMask
    participant IR as Contrat IdentityRegistry
    actor Notary as Notaire Verificateur

    User->>DApp: Demande d'ouverture de compte reglemente
    DApp->>DApp: crypto.subtle.generateKey(RSA-OAEP 2048, SHA-256, extractable=true)
    DApp->>DApp: Exporte cle publique en SPKI DER et chiffre cle privee locale (PKCS8)
    DApp->>MM: Prepare tx submitIdentityRequest(encryptionPubKeyBytes)
    MM-->>User: Demande confirmation de signature de transaction
    User->>MM: Confirme la transaction
    MM->>IR: submitIdentityRequest(encryptionPubKeyBytes)
    IR->>IR: Enregistre status = PENDING et encryptionPublicKey
    IR-->>DApp: Emet evenement IdentityRequested(userAddr, encryptionPubKeyBytes)

    User->>Notary: Transmet dossier KYC hors-chaine (CIN / Passeport + adresse EOA)
    Notary->>Notary: Verifie authenticite des pieces et tire un sel secret notarySalt (256 bits)
    Notary->>Notary: Calcule saltedHash = keccak256("MA", sha256(CIN), notarySalt)
    Notary->>MM: Signe tx verifyIdentity(userAddr, saltedHash, roleMask, "")
    MM->>IR: verifyIdentity(userAddr, saltedHash, roleMask, "")
    IR->>IR: Verifie caller a NOTARY_ROLE et unicite de saltedHash
    IR->>IR: Passe status = VERIFIED et octroie INVESTOR_ROLE et/ou ISSUER_ROLE
    IR-->>DApp: Emet IdentityVerified(userAddr, saltedHash, roleMask, notaryAddr)
    DApp-->>User: Debloque automatiquement les vues metier correspondant au role
```

**Points techniques clés du Flux 1 :**
- Le sel `notarySalt` (32 octets aléatoires conservés dans le répertoire scellé de l'étude notariale avec la minute physique ou l'archive légale hors-chaîne) empêche toute attaque par dictionnaire ou par force brute sur les numéros de CIN marocains (dont l'espace d'entropie brut serait autrement trop faible face à un précalcul `keccak256`).
- En cas de litige judiciaire ultérieur, le notaire peut prouver devant une juridiction étatique la correspondance exacte entre l'adresse Ethereum `0x...` et l'identité civile en révélant `(countryISO, CIN, notarySalt)` au magistrat sans exposer aucun autre utilisateur du registre.

---

### 4.2 Flux 2 : Création de campagne, double dossier IPFS chiffré et immobilisation de caution

Ce flux détaille la création de la campagne du Riad de Fès (objectif `50 ETH`, prix de part `0,05 ETH` soit `1 000` parts, caution porteur de `5 ETH` soit `10 %`) par Youssef, incluant le double dépôt sur le nœud Kubo local.

```mermaid
sequenceDiagram
    autonumber
    actor Issuer as Porteur VERIFIED (Youssef)
    participant DApp as Frontend + Web Crypto API
    participant Kubo as Noeud IPFS Kubo Local (port 5001)
    participant IR as Contrat IdentityRegistry
    participant CF as Contrat CampaignFactory
    participant IC as Nouveau Contrat InvestmentCampaign
    participant IS as Contrat InvestmentShares

    Issuer->>DApp: Saisit parametres (50 ETH, 3 jalons 40%/35%/25%) et charge pieces PDF
    DApp->>IR: getIdentity(issuerAddr) et getIdentity(notaryAddr)
    IR-->>DApp: Retourne encryptionPublicKey du Porteur et du Notaire

    DApp->>DApp: Genere cle symetrique DEK (AES-256-GCM) + IV aleatoire (96 bits) par document
    DApp->>DApp: Chiffre contrat d'investissement, titre foncier et plan financier en AES-GCM
    DApp->>DApp: Encapsule DEK via RSA-OAEP pour Issuer (wrappedKeyIssuer) et Notaire (wrappedKeyNotary)
    DApp->>Kubo: POST /api/v0/add (EncryptedLegalBundle JSON) + pin=true
    Kubo-->>DApp: Retourne legalDocCid (CIDv1 deterministe)

    DApp->>Kubo: POST /api/v0/add (PublicCampaignMetadata JSON en clair) + pin=true
    Kubo-->>DApp: Retourne publicMetadataCid

    DApp->>CF: createCampaign(CampaignParams, MilestoneInput[3]) [msg.value = 5 ETH]
    CF->>IR: isAuthorizedIssuer(issuerAddr) et isNotary(designatedNotary)
    IR-->>CF: true
    CF->>CF: Valide caution >= 5%, somme jalons == 10000 bps, monotonie des deadlines
    CF->>IC: new InvestmentCampaign(campaignId, issuerAddr, params, milestones) [5 ETH]
    IC->>IC: Scelle immutables, issuerDepositBalance = 5 ether, enregistre wrappedKeys initiaux
    CF->>IS: registerCampaignToken(campaignId, address(IC))
    CF-->>DApp: Emet CampaignCreated(campaignId, campaignAddr, issuerAddr, 50 ether, deadline, legalDocCid)
```

---

### 4.3 Flux 3 : Accès au dossier chiffré, vérification du CID IPFS et souscription signée EIP-712

Ce flux montre comment Salma obtient l'accès cryptographique au dossier juridique du riad, vérifie localement que le fichier téléchargé depuis Kubo correspond au `legalDocCid` ancré dans `InvestmentCampaign`, signe son consentement structuré `EIP-712` dans MetaMask et investit `15 ETH` (`300 parts`).

```mermaid
sequenceDiagram
    autonumber
    actor Investor as Investisseuse VERIFIED (Salma)
    actor Issuer as Porteur ou Notaire
    participant DApp as Frontend + Web Crypto API
    participant Kubo as Passerelle Kubo (port 8080)
    participant MM as Portefeuille MetaMask
    participant IC as Contrat InvestmentCampaign
    participant IR as Contrat IdentityRegistry

    Investor->>DApp: Consulte la campagne Riad de Fes et demande l'acces au dossier juridique
    Issuer->>DApp: Dechiffre DEK localement, lit pubKey de Salma dans IdentityRegistry et encapsule DEK
    Issuer->>IC: grantDocumentAccess(salmaAddr, wrappedKeyForSalma)
    IC-->>DApp: Emet DocumentAccessGranted(salmaAddr, issuerAddr)

    DApp->>IC: Lit legalDocCid et getWrappedDocumentKey(salmaAddr)
    DApp->>Kubo: GET /ipfs/legalDocCid
    Kubo-->>DApp: Retourne EncryptedLegalBundle JSON
    DApp->>DApp: Recalcule localement le CIDv1 (sha2-256) et verifie egalite stricte avec legalDocCid
    DApp->>DApp: Desencapsule DEK avec cle privee RSA de Salma puis dechiffre les PDF en AES-256-GCM
    DApp-->>Investor: Affiche les pieces juridiques dechiffrees et le badge d'integrite CID valide

    Investor->>DApp: Saisit un investissement de 15 ETH (300 parts) et coche l'acceptation de l'acte
    DApp->>IC: nonces(salmaAddr)
    IC-->>DApp: Retourne nonce courant (ex. 0)
    DApp->>MM: eth_signTypedData_v4 (Domaine InvestmentCampaign + InvestmentConsent EIP-712)
    MM-->>Investor: Affiche en clair campaignId, legalDocCid, amountWei=15 ETH, nonce=0, sigDeadline
    Investor->>MM: Signe le consentement EIP-712 hors-chaine
    MM-->>DApp: Retourne signature ECDSA (65 octets r, s, v)

    DApp->>MM: Envoie tx invest(legalDocCid, sigDeadline, signature) avec value = 15 ETH
    MM->>IC: invest(legalDocCid, sigDeadline, signature) [msg.value = 15 ETH]
    IC->>IR: isAuthorizedInvestor(salmaAddr)
    IR-->>IC: true
    IC->>IC: Verifie now < deadline, multiple de sharePrice, egalite CID, _useNonce(salmaAddr)
    IC->>IC: Verifie ECDSA.recover(_hashTypedDataV4(structHash), signature) == salmaAddr
    IC->>IC: Met a jour contributions[salma] += 15 ETH, totalRaised += 15 ETH, principalEscrow += 15 ETH
    IC-->>DApp: Emet Invested(salmaAddr, 15 ether, 300, 0)
```

**Spécification exacte du domaine et du message typé `EIP-712` vérifiés on-chain :**

```solidity
// Domaine EIP-712 calcule par instance InvestmentCampaign :
EIP712Domain(
    string name,              // "NotarizedCrowdfundingCampaign"
    string version,           // "1"
    uint256 chainId,          // 31337 sur Hardhat local
    address verifyingContract // Adresse unique du contrat InvestmentCampaign vise
)

// Calcul du structHash on-chain :
bytes32 structHash = keccak256(
    abi.encode(
        INVESTMENT_CONSENT_TYPEHASH,
        campaignId,
        msg.sender,
        keccak256(bytes(signedLegalCid)), // Encodage EIP-712 normatif des types string dynamiques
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

### 4.4 Flux 4 : Cycle d'un jalon, vote pondéré ERC-1155, litige et procédure de défaut

Ce flux couvre les deux embranchements post-collecte une fois l'objectif de `50 ETH` atteint (`finalizeCampaign()` ayant émis les `1 000 parts` dans `InvestmentShares`) : d'abord la validation nominale d'un jalon avec déblocage de tranche, puis le cas alternatif de défaillance conduisant au *slashing* de la caution de `5 ETH`.

```mermaid
sequenceDiagram
    autonumber
    actor Issuer as Porteur (Youssef)
    actor Investors as Investisseurs (Salma, Omar, Karim)
    actor Notary as Notaire Arbitre (ou Multisig v2)
    participant Kubo as IPFS Kubo Local
    participant IC as Contrat InvestmentCampaign
    participant IS as Contrat InvestmentShares

    Note over IC,IS: Campagne en etat EnExecution (50 ETH en principalEscrow, 5 ETH en issuerDepositBalance, 1000 parts)

    Issuer->>Kubo: Depose justificatif d'acquisition (acte/facture chiffres) -> obtient proofCid
    Issuer->>IC: submitMilestoneProof(0, proofCid)
    IC->>IC: Passe jalon 0 a Submitted et fixe votingDeadline = now + milestoneVotePeriod

    Investors->>IC: voteOnMilestone(0, support)
    IC->>IS: balanceOf(voter, campaignId)
    IS-->>IC: Retourne poids de vote (ex. Salma 300, Omar 400)
    IC->>IC: Verrouille transfert du votant jusqu'a votingDeadline et cumule votesFor / votesAgainst

    alt Cas A - Quorum (>= 50%) et Majorite (votesFor > votesAgainst) atteints
        Issuer->>IC: finalizeMilestoneVote(0)
        IC->>IC: Passe jalon 0 a Approved
        Issuer->>IC: withdrawMilestone(0)
        IC->>IC: Marque jalon 0 Paid, currentMilestoneIndex = 1, principalEscrow -= 20 ETH (CEI + nonReentrant)
        IC-->>Issuer: Transfere 20 ETH (tranche de 40%)
    else Cas B - Expiration sans preuve OU 2 rejets consecutifs sur le jalon suivant
        Investors->>IC: initiateDispute(1, disputeReasonCid)
        IC->>IC: Passe jalon 1 a Disputed et state = EnLitige (retraits porteur geles)
        alt Arbitrage favorable au porteur (retard justifie)
            Notary->>IC: resolveDispute(false, 15 days, resolutionCid)
            IC->>IC: Proroge deadline du jalon 1, remet status = Pending et state = EnExecution
        else Defaillance confirmee (Arbitrage notarial OU supermajorite investisseurs >= 66,67%)
            Notary->>IC: resolveDispute(true, 0, resolutionCid)
            IC->>IC: Slashing caution -> defaultRefundPool = 30 ETH restants + 5 ETH caution = 35 ETH
            IC->>IC: Passe state = EnDefaut
            Investors->>IC: claimDefaultRefund()
            IC->>IS: balanceOf(investor, campaignId) puis burnFromCampaign(investor, campaignId, shares)
            IC-->>Investors: Verse quote-part en Pull (ex. 300/1000 * 35 ETH = 10,5 ETH pour Salma)
        end
    end
```

---

### 4.5 Flux 5 : Distribution de revenus $O(1)$, cession secondaire P2P et synchronisation des dividendes

Ce flux illustre l'interaction la plus subtile du système : Youssef dépose une première vague de revenus locatifs du riad (`10 ETH`), Salma met en vente `100` de ses `300` parts à Nadia sans avoir encore réclamé ses dividendes, Nadia achète ces `100` parts sur `SecondaryMarket` par *atomic swap* avec signature d'avenant `EIP-712`, puis Youssef dépose une seconde vague de revenus (`10 ETH`) et chacune retire exactement son dû en temps constant $O(1)$.

```mermaid
sequenceDiagram
    autonumber
    actor Issuer as Porteur (Youssef)
    actor Seller as Vendeuse (Salma - 300 parts)
    actor Buyer as Acheteuse VERIFIED (Nadia - 0 part)
    participant MM as MetaMask
    participant SM as Contrat SecondaryMarket
    participant IS as Contrat InvestmentShares
    participant IC as Contrat InvestmentCampaign
    participant IR as Contrat IdentityRegistry

    Issuer->>IC: distributeRevenue() [msg.value = 10 ETH]
    IC->>IC: revenueEscrow += 10 ETH, M = (10 ETH * 2^128) / 1000 = 0.01 ETH * 2^128
    Note over Seller,IC: Salma a acquis 3 ETH de dividendes non reclames (M * 300 / 2^128)

    Seller->>IS: setApprovalForAll(address(SecondaryMarket), true)
    Seller->>SM: createListing(campaignId, shareAmount=100, totalPriceWei=6 ether)
    SM-->>Buyer: Emet ListingCreated(listingId=1, campaignId, salma, 100 parts, 6 ETH)

    Buyer->>MM: Signe EIP-712 ShareTransferAgreement(listingId=1, campaignId, salma, nadia, 100, 6 ETH, legalDocCid, nonce, deadline)
    Buyer->>SM: buyShares(1, sigDeadline, buyerSignature) [msg.value = 6 ETH]
    SM->>IR: Verifie isAuthorizedInvestor(nadia) et isVerified(salma)
    SM->>SM: Verifie signature EIP-712 de Nadia, msg.value == 6 ETH, desactive listingId=1 (CEI)
    SM->>IS: safeTransferFrom(salma, nadia, campaignId, 100, "")
    IS->>IR: Verifie dans _update que salma et nadia sont VERIFIED et non verrouillees par un vote
    IS->>IC: onSharesTransfer(salma, nadia, 100)
    IC->>IC: C[salma] += int256(M * 100) (+1 ETH * 2^128) et C[nadia] -= int256(M * 100) (-1 ETH * 2^128)
    IS->>IS: Met a jour soldes ERC-1155 (Salma = 200 parts, Nadia = 100 parts)
    SM->>SM: Credite pendingSellerProceeds[salma] += 6 ETH

    Seller->>SM: withdrawProceeds()
    SM-->>Seller: Transfere 6 ETH (produit de la vente secondaire)

    Issuer->>IC: distributeRevenue() [msg.value = 10 ETH]
    IC->>IC: revenueEscrow += 10 ETH, M passe a 0.02 ETH * 2^128

    Seller->>IC: claimRevenue()
    IC-->>Seller: Verse 5 ETH (3 ETH acquis avant vente + 2 ETH acquis apres)
    Buyer->>IC: claimRevenue()
    IC-->>Buyer: Verse 1 ETH (uniquement sur la distribution post-achat)
```

---

### 4.6 Flux 6 : Génération du certificat PDF notarié et vérification publique sur `/verify`

Ce flux démontre la passerelle entre l'acte on-chain et une preuve documentaire hors-ligne : la génération côté client d'un certificat PDF et sa vérification instantanée sans portefeuille MetaMask par n'importe quel tiers (administration, banque, acheteur potentiel, jury) via la route `/verify`.

```mermaid
sequenceDiagram
    autonumber
    actor Holder as Investisseur (Salma ou Nadia)
    participant DApp as Frontend Generateur PDF
    actor Verifier as Tiers Verificateur (Sans MetaMask)
    participant VerifyUI as Page Publique /verify
    participant IC as Contrat InvestmentCampaign
    participant IS as Contrat InvestmentShares
    participant IR as Contrat IdentityRegistry

    Holder->>DApp: Clique sur "Telecharger mon certificat d'acte notarie"
    DApp->>IC: Lit campaignId, legalDocCid, state, fundingGoal, initialTotalShares et evenements Invested / TransferSingle
    DApp->>IS: balanceOf(holderAddr, campaignId)
    IS-->>DApp: Retourne solde actuel de parts (ex. 200 parts)
    DApp->>DApp: Calcule empreinte de controle certFingerprint = keccak256(chainId, campaignAddr, holderAddr, legalDocCid, txHash)
    DApp->>DApp: Genere PDF (identifiants, quote-part, CID, txHash, horodatage bloc) + QR Code URL /verify?...
    DApp-->>Holder: Telecharge Certificat_Acte_Campagne_id_addr.pdf

    Holder->>Verifier: Presente le PDF imprime ou numerique
    Verifier->>VerifyUI: Scanne le QR Code (ouvre /verify avec campaign, holder, cid et tx)
    VerifyUI->>IC: Appel JSON-RPC lecture seule (JsonRpcProvider local) pour lire legalDocCid, state, initialTotalShares
    VerifyUI->>IC: eth_getTransactionReceipt(txHash) -> verifie bloc d'ancrage et succes d'execution
    VerifyUI->>IS: balanceOf(holderAddr, campaignId)
    IS-->>VerifyUI: Retourne solde temps reel sur la blockchain
    VerifyUI->>IR: getIdentity(holderAddr) -> lit statut KYC actuel (VERIFIED / REVOKED)
    alt Acte authentique et parts toujours detenues
        VerifyUI-->>Verifier: Affiche "CERTIFICAT AUTHENTIQUE - DETENTION ACTIVE" (ex. 200 / 1000 parts, soit 20,00%)
    else Acte authentique mais parts cedees partiellement ou totalement sur SecondaryMarket
        VerifyUI-->>Verifier: Affiche "HISTORIQUE AUTHENTIQUE - DETENTION MODIFIEE" avec solde actuel exact on-chain
    else CID altere, transaction inexistante ou contrat non reconnu par CampaignFactory
        VerifyUI-->>Verifier: Affiche "ALERTE - DOCUMENT INVALIDE OU FALSIFIE"
    end
```

---

## 5. Architecture cryptographique et stockage IPFS

Le stockage décentralisé sur IPFS repose sur l'adressage par le contenu : tout nœud connaissant le `CID` d'un bloc peut en récupérer le contenu binaire brut. Pour concilier cette transparence structurelle avec la confidentialité notariale exigée par l'Idée 2 du cahier des charges (protection du titre foncier, des clauses privées du pacte d'associés et des devis détaillés), la plateforme met en œuvre un schéma de **chiffrement hybride authentifié côté client (*Client-Side Envelope Encryption*)** reposant exclusivement sur le standard W3C **Web Crypto API** (`window.crypto.subtle`).

### 5.1 Schéma complet du chiffrement hybride (AES-256-GCM + RSA-OAEP-2048)

Le protocole sépare le chiffrement symétrique massif des pièces probatoires (*Data Encryption Key* — `DEK`) de l'encapsulation asymétrique individuelle (*Key Encryption Key* — `KEK`) destinée à chaque acteur habilité.

```mermaid
flowchart LR
    subgraph IssuerBrowser["Navigateur du Porteur (Chiffrement avant publication)"]
        PDFs["Pieces PDF en clair (Contrat, Titre foncier, Plan financier)"]
        DEK["Cle symetrique ephemere DEK (AES-256, 256 bits CSPRNG)"]
        IV["Vecteur d'initialisation unique par fichier (IV 96 bits CSPRNG)"]
        GCM["Chiffrement authentifie AES-256-GCM (Tag MAC 128 bits)"]
        Wrap["Encapsulation RSA-OAEP-2048 (SHA-256) par destinataire"]
    end

    subgraph StorageAndChain["Ancrage Immuable et Anneau de Cles"]
        Bundle["EncryptedLegalBundle JSON sur IPFS Kubo (legalDocCid)"]
        KeyRing["Mapping wrappedDocumentKeys dans InvestmentCampaign"]
    end

    subgraph InvestorBrowser["Navigateur de l'Investisseur VERIFIED (Lecture autorisee)"]
        PrivKey["Cle privee RSA locale de l'investisseur (IndexedDB / PKCS8)"]
        Unwrap["Desencapsulation RSA-OAEP -> restauration DEK en RAM"]
        Decrypt["Dechiffrement et controle d'authenticite AES-256-GCM"]
        ClearPDF["Rendu local des PDF en memoire (Blob URL temporaire)"]
    end

    PDFs --> GCM
    DEK --> GCM
    IV --> GCM
    GCM -->|"Ciphertexts + IVs + SHA-256"| Bundle

    DEK --> Wrap
    Wrap -->|"wrappedKey Porteur + Notaire"| Bundle
    Wrap -->|"grantDocumentAccess(investor, wrappedKey)"| KeyRing

    Bundle -->|"Verification CIDv1 local"| Decrypt
    KeyRing -->|"Lecture wrappedKey"| Unwrap
    PrivKey --> Unwrap
    Unwrap -->|"DEK restauree"| Decrypt
    Decrypt --> ClearPDF
```

**Paramètres cryptographiques normatifs (v1) :**

| Primitive | Algorithme Web Crypto API | Paramètres exacts | Rôle sécuritaire |
| :--- | :--- | :--- | :--- |
| **Génération d'aléa** | `crypto.getRandomValues` | CSPRNG fourni par le noyau OS (Fedora Linux `/dev/urandom`) | Tirage de la clé `DEK`, des `IV` de 96 bits et des sels `PBKDF2` / `notarySalt`. |
| **Chiffrement documentaire** | `AES-GCM` | Clé `256 bits`, `iv: 12 octets` (96 bits, unique par fichier), `tagLength: 128` | Confidentialité et intégrité authentifiée (AEAD) : toute altération d'un seul bit du chiffré ou de l'AAD fait échouer `crypto.subtle.decrypt`. |
| **Données authentifiées additionnelles (AAD)** | `additionalData` dans `AesGcmParams` | `UTF-8("NotarizedCampaign:v1:" + issuerAddress + ":" + docId)` | Lie cryptographiquement chaque fichier chiffré à son émetteur et à son rôle documentaire (empêche la substitution d'une pièce par une autre au sein d'un même bundle). |
| **Encapsulation de clé (`DEK`)** | `RSA-OAEP` | `modulusLength: 2048`, `publicExponent: 65537`, `hash: "SHA-256"` | `crypto.subtle.wrapKey("raw", dek, recipientPubKey, { name: "RSA-OAEP" })` produit un bloc de `256 octets` déchiffrable uniquement par le détenteur de la clé privée correspondante. |
| **Protection locale de la clé privée** | `PBKDF2` + `AES-GCM` | `PBKDF2-HMAC-SHA256` (`600 000` itérations, sel 16 octets) dérivant une clé `AES-256-GCM` | Chiffre l'export `PKCS#8` lors de la sauvegarde sur disque ou dans le stockage persistant du navigateur. |

*(Note d'extension : le format de clé publique stocké en `bytes` dans `IdentityRegistry` est préfixé d'un descripteur d'algorithme dans le manifeste JSON, permettant en **v2** d'adopter de manière transparente `ECDH P-256 + HKDF-SHA256 + AES-KW-256` pour réduire la taille des clés publiques on-chain de `294 octets` en SPKI RSA-2048 à `91 octets` en SPKI P-256).*

---

### 5.2 Structure JSON exacte des objets IPFS (Dossier public et Bundle chiffré)

Chaque campagne produit deux artefacts JSON distincts épinglés sur le démon Kubo local. Afin d'assurer le déterminisme du `CIDv1`, les clés JSON sont sérialisées dans un ordre canonique (tri lexicographique UTF-8 sans espaces superflus) et ajoutées à Kubo avec les options `cid-version=1` et `hash=sha2-256`.

#### 5.2.1 Manifeste public en clair (`publicMetadataCid`)

Accessible librement aux visiteurs non connectés pour alimenter le catalogue des projets sans divulguer d'informations patrimoniales sensibles :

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
      "title": "Finitions artisanales (zellige, cèdre), ameublement et ouverture",
      "percentageBps": 2500,
      "deliverableDescription": "Autorisation d'exploitation maison d'hotes classement 1ere categorie"
    }
  ],
  "createdAtIso": "2026-11-29T10:00:00Z"
}
```

#### 5.2.2 Bundle juridique confidentiel chiffré (`legalDocCid`)

Ce fichier immuable constitue l'objet exact sur lequel porte le consentement `EIP-712` des investisseurs :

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

**Double vérification d'intégrité côté client avant signature `EIP-712` :**
1. Le navigateur télécharge le JSON brut depuis Kubo, recalcule localement son multihash `CIDv1` (`sha2-256`) et vérifie qu'il est bit-à-bit identique à `InvestmentCampaign.legalDocCid()` lu sur la blockchain (protection contre une passerelle IPFS compromise ou menteuse).
2. Après déchiffrement `AES-256-GCM` de chaque pièce binaire `ciphertextCid`, le navigateur vérifie également `sha256(decryptedBytes) === document.plaintextSha256`, garantissant que l'investisseur visualise exactement le document original certifié lors de la création de l'acte.

---

### 5.3 Gestion des clés côté client et limites assumées

- **Stockage local dans le navigateur** : les paires de clés RSA de chaque compte Ethereum sont stockées dans une base `IndexedDB` dédiée (`notarized-crowdfunding-keystore`), indexée par l'adresse Ethereum normalisée en checksum EIP-55 (`0x...`).
- **Portabilité en démonstration multi-comptes** : lors d'une soutenance utilisant plusieurs comptes MetaMask dans un même navigateur (ou deux profils distincts), la base `IndexedDB` indexée par adresse permet de basculer instantanément entre le compte du Notaire, celui de Youssef et ceux de Salma, Omar ou Nadia sans écrasement de clés. En complément, un module **Exporter / Importer mon trousseau chiffré (`.enc.json`)** chiffre la clé privée `PKCS#8` via un mot de passe utilisateur (`PBKDF2` + `AES-256-GCM`) afin de prévenir toute perte accidentelle liée au nettoyage du cache navigateur.
- **Limites cryptographiques explicitement assumées** :
  1. *Absence de révocation rétroactive sur un fichier déjà déchiffré* : comme dans tout système de gestion de droits numériques sans enclave matérielle distante, un investisseur `VERIFIED` ayant déjà téléchargé et déchiffré un PDF peut en conserver une copie locale même si son statut KYC passe ultérieurement à `REVOKED`. En revanche, il perd immédiatement l'accès aux clés `DEK` des futures campagnes, des futurs justificatifs de jalons et des futurs avenants.
  2. *Responsabilité de garde de la clé privée* : si un investisseur perd sa clé privée RSA locale sans sauvegarde exportée, ses fonds et ses parts `ERC-1155` restent parfaitement intacts (car contrôlés par sa clé ECDSA MetaMask), et il peut publier une nouvelle clé publique via `updateEncryptionPublicKey` puis solliciter du porteur ou du notaire un nouvel appel `grantDocumentAccess` pour ré-encapsuler la `DEK`.

---

### 5.4 Configuration locale du nœud IPFS Kubo (CORS et Pinning)

Par défaut, le démon `ipfs daemon` (Kubo) écoute son API RPC sur `http://127.0.0.1:5001` en rejetant toute requête `fetch` cross-origin émise depuis le serveur de développement Vite (`http://localhost:5173`). Un script d'initialisation automatisé (`scripts/setup-ipfs-cors.sh`) applique la configuration suivante avant le démarrage de la pile locale :

```bash
#!/usr/bin/env bash
set -euo pipefail

# Initialisation idempotente du depot local Kubo si absent
if [ ! -d "${IPFS_PATH:-$HOME/.ipfs}" ]; then
  ipfs init --profile=test
fi

# Autorisation CORS stricte limitee a l'interface locale Vite
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Origin '["http://localhost:5173", "http://127.0.0.1:5173"]'
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Methods '["PUT", "POST", "GET"]'
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Headers '["Authorization", "Content-Type"]'

# Desactivation du routage DHT public en mode soutenance hors-ligne (profil local rapide)
ipfs config Routing.Type none
```

Tous les envois effectués par le service `IpfsKuboService` passent explicitement les paramètres `/api/v0/add?pin=true&cid-version=1` afin que les blocs constitutifs du dossier public, des textes chiffrés `AES-GCM` et des preuves de jalons soient épinglés localement (*pinned*) et protégés contre toute collecte de mémoire automatique (`ipfs repo gc`).

---

## 6. Architecture de sécurité et modèle de menaces

Manipulant directement des dizaines d'ETH en séquestre ainsi que des titres de participation transmissibles, le protocole applique un modèle de **défense en profondeur (*Defense-in-Depth*)** où la défaillance hypothétique d'une barrière isolée ne suffit jamais à compromettre les fonds.

### 6.1 Défense en profondeur anti-réentrance et contrat `ReentrancyAttacker.sol`

Le premier point ouvert de l'Idée 1 du cahier des charges porte explicitement sur l'attaque par réentrance (historiquement responsable du piratage de *The DAO* en 2016). Lorsqu'un contrat expédie de l'ETH via `recipient.call{value: amount}("")`, il transfère le flot d'exécution et la totalité du gaz disponible (`63/64` selon EIP-150) à la fonction `receive()` ou `fallback()` du destinataire si celui-ci est un contrat intelligent. De même, `ERC1155.safeTransferFrom` invoque le callback externe `onERC1155Received` sur tout destinataire contrat.

#### 6.1.1 Les quatre verrous cumulatifs implémentés

1. **Ordre strict Checks-Effects-Interactions (CEI)** : dans 100 % des fonctions manipulant de l'ETH ou des jetons (`refund`, `withdrawMilestone`, `withdrawIssuerDeposit`, `claimDefaultRefund`, `claimRevenue`, `SecondaryMarket.buyShares`, `SecondaryMarket.withdrawProceeds`), toutes les pré-conditions (`Checks`) et toutes les mises à jour de variables d'état (`Effects` : remise à zéro de `contributions[msg.sender]`, incrément de `withdrawnDividends`, passage de `milestone.status = Paid`, décrément de `principalEscrow` ou `revenueEscrow`) sont exécutées **avant** l'instruction externe `.call{value: ...}("")` (`Interactions`).
2. **Mutex d'exclusion mutuelle `ReentrancyGuard` (`nonReentrant`)** : chaque point d'entrée financier d'`InvestmentCampaign` et de `SecondaryMarket` est décoré par `nonReentrant` (OpenZeppelin v5). Un même verrou d'état protège l'ensemble des fonctions d'une instance, interdisant aussi bien la **réentrance directe** (rappel de `refund()` depuis `refund()`) que la **réentrance inter-fonctions** (*cross-function reentrancy*, par exemple appel de `claimRevenue()` ou `transfer` pendant un `claimDefaultRefund()`).
3. **Architecture *Pull-over-Push* intégrale** : chaque bénéficiaire déclenche lui-même le retrait de ses propres fonds. Un contrat malveillant qui ferait volontairement échouer son `receive()` (`revert()`) ou consommerait tout son gaz (`invalid()` / boucle infinie) ne bloque que son propre retrait et n'affecte jamais les autres investisseurs ni le porteur.
4. **Comptabilité interne isolée de `address(this).balance`** : empêche toute manipulation des ratios de remboursement ou de dividendes par injection forcée d'ETH.

#### 6.1.2 Conception du contrat d'attaque automatisé `ReentrancyAttacker.sol`

Pour démontrer empiriquement l'efficacité de ces défenses dans la suite de tests Hardhat (et non par simple affirmation théorique), le dépôt intègre un contrat offensif dédié `contracts/mocks/ReentrancyAttacker.sol` capable de recevoir un rôle KYC en environnement de test et de tenter trois vecteurs d'attaque distincts :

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
                target.refund(); // Doit revert avec ReentrancyGuardReentrantCall()
            } else if (activeVector == AttackVector.REENTER_CLAIM_REVENUE) {
                target.claimRevenue(); // Doit revert avec ReentrancyGuardReentrantCall()
            } else if (activeVector == AttackVector.REENTER_DEFAULT_REFUND) {
                target.claimDefaultRefund();
            }
        }
    }

    function onERC1155Received(
        address, address, uint256, uint256, bytes calldata
    ) external override returns (bytes4) {
        // Tentative de reentrance croisee pendant le mint ou un achat secondaire ERC-1155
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

Lors de l'exécution du test `test/security/ReentrancyAttack.test.ts`, le premier appel réentrant dans `receive()` échoue immédiatement par `ReentrancyGuardReentrantCall()`, ce qui provoque l'échec du `.call{value: amount}("")` externe dans `InvestmentCampaign`, remonté proprement sous l'erreur personnalisée `EthTransferFailed()` et annulant atomiquement toute la transaction : pas un seul wei excédentaire ne quitte le séquestre.

---

### 6.2 Matrice exhaustive des menaces et parades architecturales

Le tableau suivant synthétise l'analyse des risques appliquée à l'ensemble des composants on-chain et off-chain du protocole.

| ID | Menace identifiée | Surface d'attaque | Impact potentiel | Parade architecturale implémentée |
| :--- | :--- | :--- | :--- | :--- |
| **M-01** | **Réentrance directe, inter-fonctions et callback `ERC-1155`** | `refund`, `withdrawMilestone`, `claimRevenue`, `claimDefaultRefund`, `buyShares` | Vidange du séquestre ETH d'une campagne ou du marché secondaire. | Combinaison systématique **CEI + `ReentrancyGuard` (`nonReentrant`) + *Pull-over-Push*** + test automatisé avec `ReentrancyAttacker.sol`. |
| **M-02** | **Rejeu de signature `EIP-712` (*Replay Attack*) et malléabilité ECDSA** | `InvestmentCampaign.invest` et `SecondaryMarket.buyShares` | Réutilisation d'une signature valide sur une autre campagne, une autre chaîne ou une seconde transaction. | `EIP712Domain` incluant `chainId` (`block.chainid`) et `verifyingContract` (`address(this)`), compteur monotone `nonces[signer]` consommé avant effet, `sigDeadline` borné et `ECDSA.recover` d'OpenZeppelin v5 (rejet des signatures à $s$ haut selon EIP-2). |
| **M-03** | ***Front-running* de prix ou d'offre sur `SecondaryMarket`** | Mempool lors de l'appel `buyShares(listingId, ...)` | Le vendeur modifie le prix à la hausse juste avant l'inclusion de la transaction de l'acheteur. | Prix et quantité immuables par `listingId` (toute modification exige `cancelListing` + nouveau `listingId`), vérification stricte `msg.value == listing.totalPriceWei` et inclusion de `(listingId, shareAmount, totalPriceWei)` dans la signature `EIP-712` de l'acheteur. |
| **M-04** | **Double vote sur jalon par transfert rapide de parts (*Flash-Vote Transfer*)** | `voteOnMilestone` suivi d'un transfert `ERC-1155` vers un compte complice | Un même bloc de parts vote plusieurs fois lors d'un même scrutin, faussant le quorum et la majorité. | Verrou temporel `voteTransferLockUntil[voter] = milestone.votingDeadline` vérifié dans `InvestmentShares._update` : tout compte ayant voté ne peut céder ses parts avant la clôture du tour de scrutin courant. |
| **M-05** | **Déni de service (*DoS*) par dépassement de *Block Gas Limit* ou rejet d'ETH** | Finalisation de campagne, distribution de revenus, remboursements | Blocage permanent des fonds si une boucle dépasse `30M gas` ou si un compte contrat fait `revert()` dans `receive()`. | Zéro boucle de paiement (*Pull-over-Push* universel), dividendes $O(1)$ (`ERC-2222`), plafond `MAX_MILESTONES = 10` et seuil `AUTO_MINT_BATCH_LIMIT = 50` basculant en `claimInitialShares()` $O(1)$ au-delà. |
| **M-06** | **Envoi forcé d'ETH (*Force-Feeding*)** | `selfdestruct(payable(campaign))` ou désignation comme adresse `coinbase` | Désalignement d'assertions basées sur `address(this).balance == totalRaised`. | Comptabilité interne tri-compartimentée (`principalEscrow`, `issuerDepositBalance`, `revenueEscrow`) ignorant tout surplus externe non comptabilisé. |
| **M-07** | **Manipulation de `block.timestamp` par un validateur** | Échéances `deadline` de campagne, `votingDeadline` de jalon, `sigDeadline` | Décalage opportuniste de quelques secondes ($\approx 12\text{–}15\text{ s}$) autour d'une clôture. | Les fenêtres métier s'expriment en jours (`milestoneVotePeriod >= 1 days`, durée de campagne en jours/semaines), rendant une dérive de 15 secondes économiquement et fonctionnellement négligeable. |
| **M-08** | **Défaillance, collusion ou compromission d'un notaire** | `IdentityRegistry` (`verifyIdentity`, `revokeIdentity`) et arbitrage `resolveDispute` | Blocage d'un litige par inaction notariale ou décision arbitraire d'une clé unique. | **En v1 :** soupape de vivacité `voteConfirmDefault()` permettant à une supermajorité de $66,67\%$ des parts de prononcer `EnDefaut` après `DISPUTE_GRACE_PERIOD` sans le notaire, et révocation possible par `DEFAULT_ADMIN_ROLE`. **En v2 :** remplacement du notaire unique par le contrat `NotaryMultisig` ($M$-sur-$N$, ex. 2-sur-3). |
| **M-09** | **Fuite de confidentialité IPFS ou dictionnaire sur le KYC on-chain** | Réseau IPFS local/public et lectures publiques d'`IdentityRegistry` | Exposition du titre de propriété ou ré-identification des portefeuilles à partir du numéro de CIN. | Chiffrement client `AES-256-GCM` avant tout appel Kubo + condensat KYC salé `keccak256(country, sha256(CIN), notarySalt_256bits)` résistant aux tables arc-en-ciel (*rainbow tables*). |
| **M-10** | **Falsification d'un certificat PDF hors-chaîne** | Présentation d'un PDF modifié (montant gonflé ou parts déjà vendues) à un tiers | Usurpation de qualité d'associé après cession des parts sur `SecondaryMarket`. | La page `/verify` ne fait aucune confiance aux textes écrits dans le PDF : elle relit en direct sur la blockchain le `legalDocCid`, le reçu de transaction et le solde courant `InvestmentShares.balanceOf(holder, campaignId)`. |

---

## 7. Architecture Frontend, parcours multi-rôles et structure du dépôt

L'application cliente est une Single Page Application (SPA) développée avec **React 18**, **TypeScript 5 (mode `strict`)**, **Vite** et **ethers.js v6**, communiquant exclusivement avec le portefeuille **MetaMask** (`window.ethereum`), le nœud JSON-RPC local Hardhat (`http://127.0.0.1:8545`) et le nœud local **IPFS Kubo** (`:5001` / `:8080`).

### 7.1 Architecture interne de la dApp (Contextes, Services et TypeChain)

Les artefacts de compilation Hardhat génèrent automatiquement via `@typechain/ethers-v6` les fabriques typées (`IdentityRegistry__factory`, `CampaignFactory__factory`, `InvestmentCampaign__factory`, `InvestmentShares__factory`, `SecondaryMarket__factory`), éliminant toute erreur de typage ABI à la compilation et permettant le décodage natif des *custom errors* Solidity (`contract.interface.parseError(err.data)`) en messages métier explicites en français.

L'état applicatif est structuré autour de quatre contextes et services découplés :

1. **`Web3WalletContext`** : détecte `window.ethereum`, maintient le `BrowserProvider` (lecture/écriture via MetaMask) ainsi qu'un `JsonRpcProvider` de secours en lecture seule (indispensable pour les visiteurs non équipés de MetaMask et la route `/verify`). Écoute les événements `accountsChanged` et `chainChanged` pour recharger instantanément le profil actif sans rafraîchissement brutal de l'état incohérent.
2. **`IdentityAndKeysContext`** : interroge `IdentityRegistry.getIdentity(activeAddress)` à chaque changement de compte dans MetaMask, expose les booléens dérivés (`isVerified`, `isIssuer`, `isInvestor`, `isNotary`, `kycStatus`) et synchronise le trousseau `IndexedDB` contenant la paire de clés `RSA-OAEP` associée au compte actif.
3. **`CryptoEnvelopeService`** : encapsule de manière pure et testable toutes les opérations `window.crypto.subtle` (génération de clés RSA, chiffrement/déchiffrement `AES-256-GCM`, calcul `SHA-256`, vérification locale du `CIDv1` et sérialisation du trousseau chiffré).
4. **`IpfsKuboService`** : abstrait les requêtes HTTP multipart vers `/api/v0/add?pin=true&cid-version=1` et la récupération avec cache mémoire depuis `/ipfs/{cid}`, tout en remontant un indicateur d'état de connexion du démon Kubo dans la barre supérieure de l'interface.

---

### 7.2 Cartographie des routes et vues par rôle métier

L'interface adapte dynamiquement sa navigation et ses gardes de routes (`RoleGuard`) au profil on-chain du compte sélectionné dans MetaMask :

| Route Frontend | Accès requis | Fonctionnalités clés exposées |
| :--- | :--- | :--- |
| `/` | Public (Visiteur et tous rôles) | Catalogue des campagnes indexées depuis `CampaignFactory`, filtres par état (`Active`, `EnExecution`, `Cloturee`), lecture du manifeste public IPFS (`publicMetadataCid`), jauge de progression et échéancier des jalons. |
| `/campaigns/:address` | Public + Sections conditionnelles KYC | Vue détaillée d'une campagne : paramètres immuables on-chain, état de la machine à états, statut de vérification du `legalDocCid` ; si `VERIFIED` : demande d'accès / déchiffrement local des pièces PDF, module de souscription `EIP-712` (`invest`), gouvernance des jalons (`voteOnMilestone`, `initiateDispute`, `voteConfirmDefault`) et réclamations (`refund`, `claimDefaultRefund`, `claimRevenue`). |
| `/onboarding` | Tout portefeuille connecté | Génération locale de la paire RSA-OAEP, soumission `submitIdentityRequest`, suivi du statut KYC (`NONE`, `PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), rotation et sauvegarde/import chiffré de la clé privée locale. |
| `/issuer/new` | `VERIFIED` + `ISSUER_ROLE` | Assistant multi-étapes de création de campagne : saisie de la grille financière et des jalons (contrôle temps réel $\sum \text{bps} = 10\,000$), téléversement et chiffrement client `AES-256-GCM` des PDF, publication double sur Kubo et appel `CampaignFactory.createCampaign` avec immobilisation de la caution. |
| `/issuer/campaigns/:address` | `issuer` de la campagne | Tableau de bord porteur : liste des investisseurs `VERIFIED` demandant l'accès au dossier (bouton d'encapsulation RSA `grantDocumentAccess`), dépôt de preuve IPFS (`submitMilestoneProof`), retrait de tranche approuvée (`withdrawMilestone`), dépôt de revenus d'exploitation (`distributeRevenue`) et retrait de caution (`withdrawIssuerDeposit`). |
| `/portfolio` | `VERIFIED` + `INVESTOR_ROLE` | Vue agrégée multi-projets via `InvestmentShares.balanceOfBatch`, dividendes accumulés et réclamables en temps réel (`withdrawableDividendOf`), historique des souscriptions et bouton de génération du **Certificat PDF d'acte notarié**. |
| `/market` | Public (lecture) / `VERIFIED` (action) | Carnet d'ordres du contrat `SecondaryMarket` : création d'offre (`setApprovalForAll` + `createListing`), annulation (`cancelListing`), achat atomique avec visualisation du dossier juridique et signature d'avenant `EIP-712` (`buyShares`), retrait du produit de vente (`withdrawProceeds`). |
| `/notary` | `NOTARY_ROLE` | Console notariale : file d'attente des demandes `IdentityRequested`, calculateur local de condensat salé `keccak256(country, sha256(CIN), notarySalt)`, validation/suspension/révocation KYC, arbitrage des campagnes en état `EnLitige` (`resolveDispute`), et (en **v2**) console `NotaryMultisig` et ratification `ActAmendment`. |
| `/verify` | **100 % Public (sans MetaMask)** | Vérificateur indépendant alimenté par paramètres d'URL (`?campaign=...&holder=...&cid=...&tx=...`) ou scan/saisie manuelle : interroge directement le nœud EVM en lecture seule et affiche le verdict d'authenticité et la détention courante exacte des parts. |
| `Tiroir DevTools (Local)` | Environnement local (`chainId == 31337`) | Panneau latéral d'aide à la soutenance : affichage en direct du numéro de bloc et de l'horloge EVM (`block.timestamp`), boutons d'avance temporelle rapide (`+1h`, `+24h`, `+7j`, `Atteindre deadline collecte`, `Atteindre fin de vote jalon`) via `evm_increaseTime` + `evm_mine`, et indicateurs de santé Hardhat / Kubo. |

---

### 7.3 Arborescence cible complète du dépôt

La structure du projet sépare rigoureusement les contrats intelligents, les tests unitaires et offensifs, les scripts d'automatisation locale, l'application web et la documentation d'ingénierie :

```text
Final-Project/
├── contracts/
│   ├── interfaces/
│   │   ├── IIdentityRegistry.sol
│   │   ├── IInvestmentCampaign.sol
│   │   └── IInvestmentShares.sol
│   ├── core/
│   │   ├── IdentityRegistry.sol          # Registre KYC sale, roles AccessControl et cles publiques
│   │   ├── CampaignFactory.sol           # Usine multi-campagnes et validation des grilles financieres
│   │   ├── InvestmentCampaign.sol        # Sequestre ETH, EIP-712, jalons, caution/defaut, dividendes O(1)
│   │   ├── InvestmentShares.sol          # ERC-1155 global KYC-gated et hook de synchronisation ERC-2222
│   │   └── SecondaryMarket.sol           # Cession P2P reglementee (atomic swap + avenant EIP-712)
│   ├── v2/
│   │   ├── NotaryMultisig.sol            # [Palier v2] College de notaires M-sur-N
│   │   └── ActAmendment.sol              # [Palier v2] Chaine immuable d'avenants IPFS versionnes
│   └── mocks/
│       └── ReentrancyAttacker.sol        # Contrat offensif dedie aux preuves d'echec de reentrance
├── test/
│   ├── unit/
│   │   ├── IdentityRegistry.test.ts      # Cycle KYC, unicite des hashs sales, controle des roles
│   │   ├── CampaignFactory.test.ts       # Gardes de creation, caution minimale, jalons = 10000 bps
│   │   ├── InvestmentCampaign.test.ts    # Souscription EIP-712, echec/refund, jalons, litige et defaut
│   │   ├── DividendsERC2222.test.ts      # Invariants mathematiques O(1), transferts partiels, arrondis
│   │   └── SecondaryMarket.test.ts       # Atomic swap, blocage non-KYC, anti-replay EIP-712
│   ├── security/
│   │   └── ReentrancyAttack.test.ts      # Attaques sur refund, claimRevenue, callbacks ERC-1155, force-feed
│   └── integration/
│       └── RiadDeFesFullLifecycle.test.ts# Scenario complet de bout en bout (50 ETH -> exploitation)
├── scripts/
│   ├── setup-ipfs-cors.sh                # Configuration CORS et profil local du noeud IPFS Kubo
│   ├── deploy-local.ts                   # Deploiement deterministe du protocole sur Hardhat Network
│   └── seed-demo-riad.ts                 # Pre-chargement optionnel des comptes KYC et donnees de demo
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── abi/                          # Artefacts et types generes par TypeChain (ethers v6)
│   │   ├── contexts/
│   │   │   ├── Web3WalletContext.tsx
│   │   │   └── IdentityAndKeysContext.tsx
│   │   ├── services/
│   │   │   ├── cryptoEnvelope.service.ts # AES-256-GCM, RSA-OAEP, SHA-256, CIDv1, IndexedDB keystore
│   │   │   ├── ipfsKubo.service.ts       # Client HTTP vers Kubo (:5001 et :8080)
│   │   │   ├── eip712Signer.service.ts   # Constructeurs de messages types EIP-712
│   │   │   └── pdfCertificate.service.ts # Generation du certificat PDF notarie + QR Code /verify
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
│   │   │   └── LocalTimeDevTools.tsx     # Simulation d'horloge EVM (evm_increaseTime / evm_mine)
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── docs/
│   ├── analyse.md                        # Analyse fonctionnelle, metier et perimetre du projet
│   └── conception.md                     # Present dossier de conception technique detaillee
├── hardhat.config.ts                     # Solidity 0.8.24, evmVersion: "shanghai", TypeChain
├── package.json
└── tsconfig.json
```

---

## 8. Analyse approfondie des choix techniques retenus et des alternatives écartées

Toute architecture distribuée repose sur des arbitrages explicites entre sécurité, coût en gaz, complexité d'audit, expérience utilisateur (UX), valeur probatoire juridique et autonomie d'exécution hors-ligne. Cette section justifie rigoureusement les dix décisions structurantes du projet face aux principales alternatives de l'écosystème Ethereum.

---

### 8.1 Architecture d'instanciation : Factory multi-instances dédiées vs Monolithe vs Clones EIP-1167 vs Diamond EIP-2535

| Critère d'évaluation | **Choix retenu : `CampaignFactory` + instances `InvestmentCampaign` dédiées** | Contrat monolithique unique (`mapping(uint256 => Campaign)`) | Minimal Proxies `EIP-1167` (*Clones* OpenZeppelin) | Diamond Pattern (`EIP-2535` multi-facettes) |
| :--- | :--- | :--- | :--- | :--- |
| **Isolation financière** | **Maximale** : chaque projet possède sa propre adresse et son propre solde EVM. | **Faible** : pot commun (*honeypot*) mutualisant tous les projets. | **Maximale** : état et solde EVM isolés par clone. | **Faible à moyenne** : stockage partagé (`DiamondStorage`) complexe à cloisonner. |
| **Usage de variables `immutable`** | **Natif** (`fundingGoal`, `deadline`, `issuer` compilés dans le bytecode, lecture `3 gas` sans `SLOAD`). | Impossible par campagne (nécessite des `SLOAD` à `2100 gas` froid / `100 gas` chaud). | **Impossible** : les clones partagent le bytecode de l'implémentation et doivent lire le storage (`initialize`). | Impossible par campagne. |
| **Coût en gaz (Déploiement vs Appel)** | Déploiement plus coûteux ($\approx 1,8\text{M gas}$/campagne), appels courants économiques sans `DELEGATECALL`. | Déploiement unique faible, appels légèrement plus chers (`SLOAD` indexés). | Déploiement très faible ($\approx 45\text{k gas}$), mais surcoût `DELEGATECALL` + `SLOAD` à chaque appel. | Déploiement lourd et routage `fallback` coûteux à chaque transaction. |
| **Lisibilité notariale et auditabilité** | **Excellente** : 1 acte notarié = 1 adresse de contrat autonome vérifiable sur `/verify`. | Médiocre : un seul contrat agrège des actes juridiquement indépendants. | Bonne, mais oblige à introduire un pattern `Initializable` sensible aux oublis d'initialisation. | Très complexe : risque élevé de collision de slots de stockage. |

**Analyse argumentée :**
- Le **contrat monolithique** a été écarté en priorité pour une raison de maîtrise du risque systémique : si une erreur logique affectait le calcul d'une campagne, l'intégralité de la trésorerie de tous les projets de la plateforme serait exposée. De plus, sur le plan juridique, un contrat à valeur d'acte notarié gagne en clarté probatoire lorsqu'il possède sa propre adresse Ethereum dédiée et son propre domaine `EIP-712` (`verifyingContract = address(campaign)`).
- Les **Clones `EIP-1167`** constituent une excellente optimisation industrielle lorsque des dizaines de milliers de campagnes sont créées sur le réseau principal Ethereum. Toutefois, ils interdisent l'usage du mot-clé `immutable` (puisque le constructeur ne s'exécute pas sur le clone) et imposent le modificateur `initializer`, créant une surface d'attaque supplémentaire (implémentation non initialisée) et renchérissant chaque lecture des paramètres constants par un `SLOAD`. Pour des campagnes immobilières ou entrepreneuriales à forte valeur unitaire (10 à 50 ETH), le coût unique de déploiement d'une instance complète est marginal devant le gain de lisibilité et l'usage direct de constantes `immutable` exigées par la matrice de traçabilité.
- Le **Diamond Pattern (`EIP-2535`)** vise à contourner la limite de taille de bytecode de `24,576 octets` (EIP-170 *Spurious Dragon*) sur des protocoles évolutifs géants ; il introduit une complexité disproportionnée et contre-productive pour des actes censés demeurer immuables.

---

### 8.2 Modélisation des parts : `ERC-1155` global KYC-gated vs `ERC-20` par campagne vs `ERC-721` vs `ERC-3643` complet vs `ERC-4626`

| Critère d'évaluation | **Choix retenu : `ERC-1155` singleton KYC-gated (`InvestmentShares`)** | `ERC-20` déployé par campagne | `ERC-721` (NFT par souscription) | Standard `ERC-3643` (*T-REX*) complet | `ERC-4626` (*Tokenized Vault*) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Coût de déploiement** | **Optimal** : 1 seul contrat déployé une unique fois pour toute la plateforme. | Lourd : +1 contrat `ERC-20` à chaque nouvelle campagne. | Moyen, mais coûteux si fractionnement ultérieur requis. | **Très lourd** : 6+ contrats par actif (`ONCHAINID`, `ClaimTopicsRegistry`, `ModularCompliance`, etc.). | 1 coffre `ERC-20` sous-jacent par actif (nécessite `WETH` au lieu d'ETH natif). |
| **Fongibilité intra-projet & Fractionnement** | **Native** : les parts d'un même `campaignId` sont fongibles et divisibles à l'unité. | Native (18 décimales standard, parfois trompeur pour des parts entières d'acte). | **Inadaptée** : couper un NFT en 2 lors d'une vente partielle (100 parts sur 300) exige un burn + double mint complexe. | Native (basé sur `ERC-20` permissionné). | Native, orientée rendement auto-composé et non dividendes détachables. |
| **Agrégation portefeuille & Batch** | **Excellente** : `balanceOfBatch` lit tout le portefeuille d'un investisseur en 1 seul appel RPC. | Médiocre : $N$ appels `balanceOf` vers $N$ adresses de contrats `ERC-20`. | Moyenne (`ERC721Enumerable` coûteux en gaz). | Médiocre ($N$ contrats distincts). | Médiocre ($N$ coffres distincts + friction `WETH`). |
| **Application uniforme du KYC** | **Centralisée en un point unique** (`InvestmentShares._update`). | Dupliquée dans chaque instance `ERC-20`. | Possible mais inadaptée au vote pondéré. | Très granulaire par juridiction, mais sur-dimensionnée pour le périmètre académique. | Non prévue nativement par le standard. |

**Analyse argumentée :**
- Un contrat **`ERC-20` par campagne** dupliquerait inutilement le bytecode de jeton et compliquerait l'intégration du marché secondaire ainsi que la vue portefeuille agrégée.
- Le standard **`ERC-721`** convient à un bien unique indivisible (un titre foncier entier détenu par un seul propriétaire), mais échoue dès qu'Salma souhaite vendre 100 de ses 300 parts à Nadia sur `SecondaryMarket` tout en votant au prorata des 200 parts restantes. *(Un certificat visuel est bien fourni par la plateforme, mais sous la forme beaucoup plus pragmatique du PDF vérifiable `/verify` plutôt que d'enfermer la comptabilité financière dans un NFT non fongible).*
- Le standard institutionnel **`ERC-3643` (T-REX)** a directement inspiré notre architecture (séparation registre d'identité / conformité au transfert), mais son implémentation complète repose sur l'écosystème `ONCHAINID` (`ERC-734`/`ERC-735`), exigeant le déploiement d'un contrat d'identité individuel par investisseur et d'une chaîne de registres d'émetteurs de *claims*. Réimplémenter son invariant fondamental (filtrage `IdentityRegistry.isVerified` dans `_update`) au sein d'un `ERC-1155` léger offre **95 % de la garantie fonctionnelle réglementaire pour moins de 15 % de la complexité en gaz et en code**.
- **`ERC-4626`** modélise un coffre de rendement où la valeur liquidative d'une part augmente continuellement en actif `ERC-20` sous-jacent ; il ne s'applique ni à l'ETH natif sans encapsulation `WETH`, ni à un séquestre décaissé progressivement au porteur par jalons tandis que les revenus arrivent séparément.

---

### 8.3 Distribution des revenus : Compteur amplifié $O(1)$ (`ERC-2222`) vs Boucle Push vs Snapshots (`Checkpoints`) vs Arbre de Merkle off-chain

| Critère d'évaluation | **Choix retenu : Pull $O(1)$ à compteur amplifié (`ERC-2222`)** | Boucle Push on-chain (`for` sur les détenteurs) | Snapshots par distribution (`ERC20Votes` / Checkpoints) | Arbre de Merkle calculé off-chain (`MerkleDistributor`) |
| :--- | :--- | :--- | :--- | :--- |
| **Complexité en gaz de `distributeRevenue`** | **$O(1)$ strict** ($\approx 50\text{k gas}$, indépendant du nombre d'investisseurs). | **$O(N)$ non bornée** : vulnérable au *DoS* par *Block Gas Limit* et au rejet d'ETH. | $O(1)$ au dépôt, mais surcharge chaque transfert de jeton par l'écriture de checkpoints historiques. | $O(1)$ (publication d'une racine `bytes32`), mais exige un calcul hors-chaîne préalable. |
| **Complexité en gaz de `claimRevenue`** | **$O(1)$ strict** en 1 seul retrait global cumulé, quel que soit le nombre $D$ de distributions passées ! | Aucun retrait requis, mais modèle dangereux. | **$O(D \cdot \log C)$** : si un investisseur réclame après 24 loyers mensuels, il faut itérer sur les 24 époques ! | $O(\log N)$ par preuve de Merkle, mais oblige à fournir une preuve par époque ou à régénérer l'arbre. |
| **Décentralisation et autonomie** | **100 % autonome on-chain** : zéro calcul externe requis. | 100 % on-chain mais fragile. | 100 % on-chain mais lourd en stockage. | **Dépendance critique off-chain** : qui calcule et publie honnêtement la racine de Merkle ? |

**Analyse argumentée :**
- La **boucle Push** viole frontalement les règles élémentaires de sécurité Solidity : un seul contrat investisseur exécutant `revert()` dans son `receive()` bloquerait le versement des loyers de tous les copropriétaires du riad.
- L'**arbre de Merkle off-chain** est populaire pour les *airdrops* ponctuels DeFi, mais dans un acte notarié décentralisé, confier au porteur (ou à un serveur tiers) le calcul hors-chaîne de la racine de répartition introduirait un risque de falsification ou d'indisponibilité de la preuve JSON permettant à un investisseur de retirer ses fonds.
- Les **Snapshots par époque** pénalisent les investisseurs passifs qui ne retirent leurs dividendes qu'une fois par an alors que le riad verse des revenus chaque mois (le coût de `claim` croît linéairement avec le nombre de distributions non réclamées $D$). À l'inverse, l'algorithme **`ERC-2222`** maintient un coût de retrait **strictement $O(1)$ même après 100 distributions consécutives**, au prix d'un invariant algébrique (`magnifiedDividendCorrections`) entièrement maîtrisé et couvert par tests unitaires.

---

### 8.4 Confidentialité documentaire : Chiffrement hybride Web Crypto + Kubo local vs Réseaux à seuil (Lit / TACo) vs Chiffrement on-chain vs Cloud (S3 / Pinata)

| Critère d'évaluation | **Choix retenu : Web Crypto API (`AES-256-GCM` + `RSA-OAEP`) + Kubo local** | Réseaux de chiffrement à seuil (*Lit Protocol* / *Threshold TACo*) | Stockage ou chiffrement direct on-chain (EVM) | Cloud centralisé (AWS S3 + PostgreSQL) | Services d'épinglage IPFS Cloud (*Pinata* / *Infura*) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Fonctionnement 100 % hors-ligne (Soutenance)** | **Total** : navigateur + démon Kubo local sans aucun accès Internet requis. | **Impossible** : dépend d'un réseau externe de nœuds validateurs MPC connectés à Internet. | Total, mais économiquement absurde. | Possible en Docker local mais trahit l'architecture Web3. | **Impossible hors-ligne** : dépend d'API SaaS, de clés API et du réseau pendant la démo. |
| **Garantie d'intégrité et anti-censure** | **Forte** : adressage par contenu `CIDv1` vérifié localement avant signature. | Forte si couplé à IPFS, mais dépendance au quorum MPC externe. | Maximale mais prohibitive ($\approx 20\,000\text{ gas}$ par `32 octets`, soit $> 300\text{M gas}$ pour un PDF de 500 Ko !). | **Nulle** : l'administrateur S3/SQL peut modifier ou supprimer un acte silencieusement. | Bonne pour le CID, mais dépendance commerciale pour la disponibilité. |
| **Auditabilité cryptographique** | **Maximale** : primitives natives du navigateur (implémentation C++/Rust NSS/BoringSSL auditée), zéro dépendance npm exotique. | SDK JavaScript volumineux et complexe à déboguer localement. | Sans objet (l'EVM n'a aucun état privé : tout `private` storage est lisible par `eth_getStorageAt`). | Chiffrement serveur opaque (*trust-me*). | Nécessite quand même le chiffrement client en amont. |

**Analyse argumentée :**
- Stocker ou chiffrer des documents **on-chain** est doublement impossible : d'une part le stockage EVM coûte une fortune pour des fichiers PDF méga-octets, d'autre part toute mémoire EVM (même marquée `private` en Solidity) est publiquement inspectable par n'importe quel nœud.
- Les protocoles de **déchiffrement conditionnel à seuil (*Lit Protocol*, *NuCypher/TACo*)** sont séduisants en production mainnet car ils évitent l'étape où le porteur ou le notaire encapsule la clé `DEK` pour chaque nouvel investisseur (`grantDocumentAccess`) : les nœuds Lit vérifient eux-mêmes `IdentityRegistry.isVerified(caller)` avant de livrer des parts de clé. Néanmoins, ils imposent une connexion Internet active vers leurs nœuds testnets externes souvent instables et violent l'invariant n°7 de reproductibilité locale autonome en soutenance. Notre architecture hybride locale (pré-encapsulation + `grantDocumentAccess` on-chain) offre une fiabilité déterministe à 100 % tout en restant sans serveur central.

---

### 8.5 Gestion d'identité : Registre KYC par hash salé (`IdentityRegistry`) vs ZK-KYC vs Soulbound Tokens (`ERC-5192`) vs Clair on-chain vs Off-chain pur

| Critère d'évaluation | **Choix retenu : `IdentityRegistry` (`AccessControl` + hash salé + clé publique)** | Preuves à divulgation nulle (*ZK-KYC* : Circom / Semaphore / Polygon ID) | Soulbound Tokens (`ERC-5192` / `ERC-721` non transférable) | Identité civile en clair dans le smart contract | Signature d'autorisation KYC purement off-chain (coupon ECDSA par appel) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Conformité RGPD / Loi marocaine 09-08** | **Conforme par minimisation** : aucune donnée personnelle en clair ; révocabilité fonctionnelle du lien sans réécrire l'historique. | Excellente confidentialité cryptographique. | Conforme si métadonnées hors-chaîne salées, mais rigide. | **Illégale et dangereuse** : exposition publique perpétuelle de la CIN et du nom des épargnants. | Conforme côté stockage, mais complexe lors des transferts secondaires. |
| **Vérification automatique aux transferts P2P** | **Immédiate en $O(1)$** via `SLOAD` dans `InvestmentShares._update`. | **Très coûteuse en gaz** ($\approx 220\text{k–300k gas}$ de précompilé `bn128` Groth16 à chaque transfert !) et complexe à révoquer dynamiquement. | Similaire à un registre mais nécessite un contrat NFT additionnel et gère mal la distinction `SUSPENDED` vs `REVOKED` + rôles multiples + clé RSA. | Immédiate mais inacceptable. | **Impraticable sur `ERC-1155` standard** : `safeTransferFrom` devrait transporter deux coupons signés frais à chaque mouvement. |
| **Complexité d'ingénierie** | **Maîtrisée, lisible et auditable**. | Très élevée (circuits arithmétiques, *trusted setup*, arbres de révocation Sparse Merkle). | Moyenne, redondante avec `AccessControl`. | Triviale mais fautive. | Moyenne, déplace l'état vers un serveur signataire centralisé. |

**Analyse argumentée :**
- Inscrire le nom ou le numéro de CIN **en clair on-chain** créerait une fuite irréversible du patrimoine financier de chaque citoyen associé à son portefeuille.
- Un **KYC purement off-chain par coupon signé** fonctionne pour un mint initial, mais échoue à protéger les transferts secondaires directs sur `InvestmentShares.safeTransferFrom` sans obliger chaque utilisateur à contacter un serveur API central avant le moindre mouvement de jeton.
- Les **ZK-Proofs (ZK-KYC)** masquent même le lien entre deux transactions d'un même citoyen si celui-ci change d'adresse, mais dans le cadre d'un **acte notarié nominatif** où les associés votent sur des travaux et perçoivent des loyers rattachés à un registre des parts opposable aux tiers, la pseudonymisation forte par adresse combinée au hash salé détenu par le notaire répond exactement au besoin légal sans alourdir chaque transfert de `250k gas` ni introduire de circuits ZK hors périmètre.

---

### 8.6 Consentement juridique : Signature typée `EIP-712` vs `personal_sign` (`EIP-191`) vs Transaction simple sans signature

| Critère d'évaluation | **Choix retenu : `EIP-712` (`eth_signTypedData_v4`) vérifié on-chain** | `personal_sign` (`EIP-191`) sur texte ou hash brut | Appel de transaction `invest()` simple sans signature additionnelle |
| :--- | :--- | :--- | :--- |
| **Lisibilité humaine dans MetaMask** | **Optimale** : affichage structuré champ par champ (`campaignId`, `legalDocCid`, `amountWei`, `nonce`, `deadline`). | **Médiocre à opaque** : affiche souvent une chaîne hexadécimale illisible (*blind signing*) ou un texte non typé sujet aux ambiguïtés d'encodage. | **Faible valeur probatoire** : MetaMask n'affiche que le sélecteur d'appel et des octets ABI bruts, sans mise en évidence explicite du CID de l'acte juridique accepté. |
| **Protection anti-rejeu structurée** | **Native et standardisée** via `EIP712Domain(name, version, chainId, verifyingContract)`. | Manuelle et sujette aux collisions de concaténation (`abi.encodePacked`). | Assurée par le nonce de transaction Ethereum, mais sans preuve d'engagement explicite détachable sur les termes du document. |
| **Portée probatoire (équivalent d'acte signé)** | **Maximale** : la signature ECDSA conservée dans les calldata constitue un récépissé cryptographique opposable prouvant le consentement exact au `legalDocCid`. | Moyenne. | Faible : un utilisateur pourrait contester avoir compris à quel fichier IPFS précis se rattachait son appel. |

---

### 8.7 Actif de règlement financier : ETH natif vs Stablecoins `ERC-20` (USDC / DAI)

| Critère d'évaluation | **Choix retenu : ETH natif (`msg.value`)** | Stablecoins `ERC-20` (USDC / DAI mockés localement) |
| :--- | :--- | :--- |
| **Conformité stricte au cahier des charges** | **100 % conforme** : l'énoncé spécifie explicitement des levées en ETH (`10 ETH` pour Idriss, `50 ETH` pour le riad de Fès). | Non conforme littéralement aux montants en ETH du sujet sans conversion. |
| **Pertinence pédagogique (Sécurité anti-réentrance)** | **Directe** : c'est le transfert d'ETH natif via `.call{value: ...}("")` qui déclenche `receive()` / `fallback()` et met véritablement à l'épreuve les défenses anti-réentrance demandées par l'Idée 1 ! | Un `ERC-20` standard n'appelle aucun hook sur le destinataire, ce qui masquerait artificiellement le problème pédagogique central de la réentrance ETH. |
| **Expérience utilisateur (UX)** | **1 seule transaction** (`invest{value: 15 ether}`). | **2 transactions obligatoires** (`approve` puis `transferFrom`), doublant les clics MetaMask lors de la soutenance (sauf ajout `EIP-2612 Permit`). |
| **Stabilité macroéconomique réelle** | Volatilité du cours de l'ETH sur une levée longue en production réelle. | Stable vis-à-vis d'une devise fiduciaire en production industrielle. |

**Analyse argumentée :** Le choix de l'**ETH natif** s'impose ici à la fois par fidélité exacte au cahier des charges (levées de 10 ETH et 50 ETH), par fluidité UX (une seule transaction payable) et par rigueur démonstrative sur la vulnérabilité de réentrance. L'architecture isole toutefois proprement la logique comptable en unités entières, de sorte qu'une déclinaison industrielle en dirhams tokenisés ou en stablecoins `ERC-20` (`SafeERC20`) en production ne modifierait aucune équation métier.

---

### 8.8 Cycle de vie du code : Immutabilité des contrats de campagne vs Proxies upgradables (UUPS / Transparent Proxy)

| Critère d'évaluation | **Choix retenu : Contrats `InvestmentCampaign` 100 % immuables + chaîne d'avenants IPFS (v2)** | Contrats de campagne derrière Proxy Upgradable (`UUPS` EIP-1822 ou `TransparentUpgradeableProxy`) |
| :--- | :--- | :--- |
| **Garantie d'intégrité contractuelle** | **Absolue** : ni le porteur, ni la plateforme, ni un administrateur compromis ne peuvent modifier les règles de séquestre après le dépôt des 50 ETH. | **Fragile (*Rug-pull* technique possible)** : le détenteur de la clé d'upgrade peut remplacer l'implémentation par une fonction `drainAllEth()` vidant le séquestre. |
| **Conformité au droit des contrats / notariat** | **Alignée** : en droit notarial, les clauses financières d'un acte signé ne se réécrivent jamais unilatéralement ; toute évolution passe par un avenant consenti (`ActAmendment`). | Contraire au principe d'intangibilité des conventions signées. |
| **Surface d'attaque technique** | Réduite : pas de slot `ERC-1967`, pas de collision de layout entre versions V1/V2, variables `immutable` autorisées. | Élevée : risques d'implémentation non initialisée, de destruction d'UUPS ou de corruption d'alignement mémoire. |

---

### 8.9 Gouvernance notariale : Multisig $M$-sur-$N$ natif (`NotaryMultisig` en v2) vs Safe (Gnosis Safe) vs OpenZeppelin `Governor` + `Timelock`

| Critère d'évaluation | **Choix retenu : `AccessControl` (v1) évoluant vers `NotaryMultisig` $M$-sur-$N$ natif dédié (v2)** | Déploiement complet de l'infrastructure *Safe* (Gnosis Safe) | DAO `Governor` + `TimelockController` (vote par jeton de gouvernance) |
| :--- | :--- | :--- | :--- |
| **Adéquation au modèle métier d'un collège de notaires** | **Exacte** : un collège restreint d'officiers ministériels identifiés ($N$ membres égaux, seuil $M$ ex. 2-sur-3) avec justification IPFS obligatoire par proposition. | Fonctionnellement proche, mais générique (pas d'obligation native d'attacher un `justificationCid` métier ni d'intégration directe dans l'UI de la dApp). | **Inadapté** : un collège notarial ne vote pas en fonction d'une richesse en jetons spéculatifs achetables, mais à 1 voix par notaire assermenté ! |
| **Autonomie locale et maîtrise du code** | **Totale** : contrat concis ($\approx 150$ lignes Solidity), 100 % testé dans le même dépôt Hardhat et pilotable depuis l'onglet `/notary` de notre interface React. | Exige le déploiement d'usines Safe, de *Singleton*, de *FallbackHandler* et d'un backend *Safe Transaction Service* externe pour agréger les signatures hors-chaîne. | Sur-ingénierie massive (délais de vote + file d'attente Timelock ralentissant l'arbitrage urgent d'un litige). |

---

### 8.10 Outillage EVM et indexation : Hardhat (`evmVersion: "shanghai"`) + événements `ethers.js v6` vs Foundry / Ganache / The Graph

| Sous-axe | **Choix retenu** | Alternatives évaluées | Justification technique décisive |
| :--- | :--- | :--- | :--- |
| **Framework Smart Contracts & EVM** | **Hardhat + TypeScript + `evmVersion: "shanghai"`** | *Foundry* (Forge/Anvil) ou *Truffle / Ganache* | *Truffle* est officiellement déprécié depuis fin 2023. *Foundry* est extrêmement rapide pour les tests en Solidity pur, mais **Hardhat** unifie toute la pile en **TypeScript** (partage direct des schémas `EIP-712`, du chiffrement Web Crypto Node/Browser et génération native TypeChain `ethers-v6` pour le frontend React), tout en offrant `time.increaseTo` et un nœud local stable. Fixer `evmVersion: "shanghai"` préserve en outre une compatibilité binaire totale si le bytecode compilé est exécuté sur une instance Ganache d'évaluation ne supportant pas les opcodes Cancun. |
| **Indexation des données côté dApp** | **Lectures multicall/batch directes + `queryFilter` sur événements indexés (`ethers.js v6`)** | *The Graph* (`graph-node` + IPFS + Postgres en Docker) ou *Ponder* | Déployer un nœud *The Graph* local requiert Docker Compose, PostgreSQL et un moteur d'indexation GraphQL lourd, multipliant les points de défaillance lors d'une soutenance pour un volume local de quelques dizaines de campagnes et centaines d'événements. Avec des paramètres `indexed` soigneusement choisis sur chaque `event` Solidity et `CampaignFactory.getCampaignsPaginated`, `ethers.js v6` reconstruit l'historique complet sur le réseau local en moins de `20 millisecondes` sans aucune infrastructure intermédiaire. |

---

## 9. Stratégie de tests, vérification et scénario de démonstration

La crédibilité d'une plateforme manipulant des fonds immobilisés et des titres juridiques repose sur une vérification déterministe automatisée couvrant les cas nominaux, les cas aux limites arithmétiques et les scénarios adversariaux.

### 9.1 Plan de tests automatisés (Hardhat + Mocha/Chai + Network Helpers)

L'ensemble des suites de tests utilise `loadFixture` (`@nomicfoundation/hardhat-toolbox`) afin d'exécuter chaque test à partir d'un instantané EVM propre en quelques millisecondes, et `time.increaseTo` pour simuler sans attente réelle les échéances de collecte, de scrutin et de litige. L'objectif de couverture fixé sur `contracts/core/` est **$\ge 95\%$ des lignes et $\ge 90\%$ des branches conditionnelles**.

| Suite de tests | Périmètre vérifié | Assertions et cas limites critiques exigés |
| :--- | :--- | :--- |
| **`IdentityRegistry.test.ts`** | Cycle de vie KYC, rôles et clés publiques | Rejet d'un `submitIdentityRequest` avec clé vide ; rejet de `verifyIdentity` par un non-notaire (`AccessControlUnauthorizedAccount`) ; rejet d'un `saltedIdentityHash` dupliqué sur une seconde adresse (`DuplicateIdentityHash`) ; blocage immédiat d'un compte passé à `SUSPENDED` ou `REVOKED` ; rotation de clé publique. |
| **`CampaignFactory.test.ts`** | Création isolée et validation des grilles | Rejet si porteur non `VERIFIED` ou sans `ISSUER_ROLE` ; rejet si caution `< 5%` de `fundingGoal` ; rejet si `fundingGoal % sharePrice != 0` ; rejet si $\sum \text{percentageBps} \neq 10\,000$ ou si les dates limites des jalons ne sont pas strictement croissantes ; vérification de l'enregistrement du `tokenId` dans `InvestmentShares`. |
| **`InvestmentCampaign.test.ts`** | Collecte `EIP-712`, échec/succès, jalons, litiges et défaut | Rejet d'une signature `EIP-712` signée par un tiers, expirée (`sigDeadline`), avec mauvais `legalDocCid`, mauvais `chainId`, mauvaise adresse de campagne ou nonce rejoué ; scénario d'échec (`totalRaised < fundingGoal` après `deadline`) $\rightarrow$ `refund()` individuel exact et restitution de la caution ; scénario de succès $\rightarrow$ mint des parts, vote pondéré, rejet si quorum `< 50%`, double rejet d'un jalon $\rightarrow$ `initiateDispute()` $\rightarrow$ arbitrage favorable vs entrée en `EnDefaut` avec *slashing* de la caution et vérification que $\sum \text{claimDefaultRefund} \le \text{defaultRefundPool}$ ; test de la soupape `voteConfirmDefault()` à $66,67\%$ après expiration du délai de grâce. |
| **`DividendsERC2222.test.ts`** | Exactitude mathématique $O(1)$ et transferts complexes | 1) Distribution simple à 3 investisseurs (30 % / 40 % / 30 %) ; 2) Distribution 1 $\rightarrow$ transfert partiel (100 parts sur 300) sans réclamation préalable $\rightarrow$ Distribution 2 $\rightarrow$ vérification au wei près des retraits du vendeur et de l'acheteur ; 3) Transfert vers un compte détenant déjà des parts ayant partiellement réclamé ses dividendes antérieurs ; 4) Montant premier indivisible (ex. `1 ether` divisé entre `3` parts égales) vérifiant l'absence d'insolvabilité (`revenueEscrow` absorbe le reliquat de `1 wei` sans jamais faire échouer le dernier retrait) ; 5) Conservation des dividendes acquis lorsqu'un détenteur brûle ses parts via `claimDefaultRefund()`. |
| **`SecondaryMarket.test.ts`** | Cession atomique P2P et conformité | Rejet d'achat par un compte non `VERIFIED` ; rejet si le vendeur est `SUSPENDED` au moment du règlement ; rejet si le vendeur a voté sur un scrutin de jalon encore ouvert (`SharesLockedDuringActiveVote`) ; rejet si `msg.value != totalPriceWei` ; vérification de l'atomicité (livraison des parts + crédit `pendingSellerProceeds` + consommation du nonce `EIP-712`). |
| **`ReentrancyAttack.test.ts`** | Sécurité offensive et résilience comptable | 1) Attaque par `ReentrancyAttacker.sol` sur `refund()` en état `Echouee` $\rightarrow$ échec prouvé ; 2) Attaque réentrante sur `claimRevenue()` via `receive()` et via `onERC1155Received` $\rightarrow$ échec prouvé ; 3) Envoi forcé de `3.7 ETH` supplémentaires vers la campagne (simulation `hardhat_setBalance` / contrat `selfdestruct`) avant finalisation, retraits de jalons et liquidation en défaut $\rightarrow$ preuve que tous les calculs internes demeurent strictement invariants. |

---

### 9.2 Scénario de démonstration bout-en-bout pour la soutenance

Le scénario de soutenance est conçu pour être exécuté intégralement en local en une dizaine de minutes devant le jury, en démontrant à la fois le parcours complet à succès sur le **Riad de Fès (50 ETH — Idée 2)** et la gestion de crise sur une seconde campagne témoin (**Projet Crypto d'Idriss à 10 ETH — Idée 1**).

#### Distribution des comptes locaux Hardhat dans MetaMask

| Compte Hardhat | Acteur métier incarné | Rôle attribué dans `IdentityRegistry` | Solde initial local |
| :--- | :--- | :--- | :--- |
| `Account #0` | **Maître Bennani (Notaire)** | `DEFAULT_ADMIN_ROLE` + `NOTARY_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #1` | **Youssef (Porteur Riad de Fès)** | `ISSUER_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #2` | **Idriss (Porteur Projet Crypto)** | `ISSUER_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #3` | **Salma (Investisseuse 1)** | `INVESTOR_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #4` | **Omar (Investisseur 2)** | `INVESTOR_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #5` | **Karim (Investisseur 3)** | `INVESTOR_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #6` | **Nadia (Acheteuse Marché Secondaire)** | `INVESTOR_ROLE` (`VERIFIED`) | `10 000 ETH` |
| `Account #7` | **Visiteur Anonyme** | Aucun (`KycStatus.NONE`) | `10 000 ETH` |

#### Chronologie opératoire en sept actes

1. **Acte 1 — Onboarding KYC et confidentialité initiale**
   - Connexion avec **Nadia (`Account #6`)** (initialement `NONE`) : génération de sa paire de clés `RSA-OAEP` dans le navigateur et envoi de `submitIdentityRequest`.
   - Bascule sur **Maître Bennani (`Account #0`)** dans `/notary` : calcul du hash salé de la CIN de Nadia et exécution de `verifyIdentity`. Vérification que `Account #7` (Visiteur) voit le catalogue public mais ne peut ni déchiffrer un acte ni investir.
2. **Acte 2 — Création de la campagne « Riad de Fès » (50 ETH) et double ancrage IPFS**
   - Connexion avec **Youssef (`Account #1`)** sur `/issuer/new` : chargement des 3 PDF (contrat notarié, titre foncier, plan financier), chiffrement client `AES-256-GCM`, publication sur le nœud Kubo local (`publicMetadataCid` + `legalDocCid`), paramétrage de `fundingGoal = 50 ETH`, `sharePrice = 0,05 ETH` (`1 000 parts`), 3 jalons (`40 % / 35 % / 25 %`) et immobilisation de `5 ETH` de caution (`10 %`).
3. **Acte 3 — Consultation déchiffrée, vérification du CID et collecte des 50 ETH sous `EIP-712`**
   - Youssef accorde l'accès documentaire (`grantDocumentAccess`) à Salma, Omar et Karim.
   - **Salma (`Account #3`)** ouvre la campagne, le navigateur vérifie la concordance exacte du `legalDocCid`, déchiffre les PDF en mémoire, affiche la boîte de signature structurée `EIP-712` dans MetaMask et souscrit **`15 ETH` (`300 parts`)**.
   - **Omar (`Account #4`)** souscrit **`20 ETH` (`400 parts`)** et **Karim (`Account #5`)** souscrit **`15 ETH` (`300 parts`)**. L'objectif de `50 ETH` est atteint ; appel de `finalizeCampaign()` $\rightarrow$ passage à `EnExecution` et émission des `1 000 parts` `ERC-1155`.
4. **Acte 4 — Exécution par jalons et simulation temporelle**
   - Youssef soumet sur IPFS l'attestation d'acquisition foncière pour le Jalon 0 (`40 %` = `20 ETH`). Salma (`300`) et Omar (`400`) votent `Pour` (`70 %` de participation $> 50\%$ quorum, `100 %` favorable). Youssef retire la première tranche de **`20 ETH`** (`principalEscrow` passe de `50 ETH` à `30 ETH`). Validation enchaînée des Jalons 1 (`17,5 ETH`) et 2 (`12,5 ETH`) à l'aide du tiroir DevTools d'avance temporelle $\rightarrow$ la campagne passe à `Cloturee` et Youssef récupère ses **`5 ETH`** de caution via `withdrawIssuerDeposit()`.
5. **Acte 5 — Exploitation du riad, dividendes $O(1)$ et cession secondaire P2P**
   - Le riad génère ses premiers bénéfices hôteliers : Youssef dépose **`10 ETH`** via `distributeRevenue()`. Le portefeuille de Salma affiche immédiatement **`3,00 ETH`** de revenus disponibles (`30 %`).
   - Sans réclamer ses `3 ETH`, Salma met en vente **`100 parts`** (sur ses `300`) au prix de **`6 ETH`** sur `/market`.
   - **Nadia (`Account #6`)** inspecte l'acte, signe l'avenant d'acquisition `EIP-712` et achète atomiquement les `100 parts` pour `6 ETH`. Salma retire ses `6 ETH` de vente.
   - Youssef dépose une seconde distribution de revenus de **`10 ETH`**.
   - **Salma** clique sur `claimRevenue()` et reçoit exactement **`5,00 ETH`** (`3 ETH` de la 1re vague sur 300 parts + `2 ETH` de la 2e vague sur 200 parts). **Nadia** clique sur `claimRevenue()` et reçoit exactement **`1,00 ETH`** (`0 ETH` de la 1re vague + `1 ETH` de la 2e vague sur ses 100 parts).
6. **Acte 6 — Certificat PDF notarié et vérification publique `/verify`**
   - Nadia génère et télécharge son certificat PDF d'associée, tout comme Salma avait téléchargé son certificat initial de `300 parts`.
   - Ouverture d'un onglet de navigation privée (sans MetaMask) sur l'URL `/verify` extraite du QR code du premier certificat de Salma : la page confirme l'authenticité historique de l'acte mais signale en temps réel **"DÉTENTION MODIFIÉE : 200 / 1 000 parts actuellement détenues (20,00 %)"**, tandis que le certificat de Nadia affiche **"CERTIFICAT AUTHENTIQUE — DÉTENTION ACTIVE : 100 / 1 000 parts (10,00 %)"**.
7. **Acte 7 — Démonstration de résilience sur la campagne témoin d'Idriss (10 ETH : Défaut et Anti-Réentrance)**
   - Sur la seconde campagne créée par **Idriss (`10 ETH` + `1 ETH` de caution)**, après déblocage d'un premier jalon de `3 ETH`, Idriss laisse expirer le second jalon sans justificatif. Utilisation du panneau DevTools (`+15 jours`) $\rightarrow$ Salma déclenche `initiateDispute()` (`EnLitige`), Maître Bennani confirme la défaillance via `resolveDispute(true, ...)` (`EnDefaut`) $\rightarrow$ démonstration en direct que les investisseurs récupèrent au prorata les `7 ETH` restants **augmentés du `1 ETH` de caution confisquée d'Idriss** (`8 ETH` redistribués en *Pull-over-Push*), clôturant la soutenance par l'exécution en console de `npx hardhat test test/security/ReentrancyAttack.test.ts` affichant l'échec formel de `ReentrancyAttacker.sol`.

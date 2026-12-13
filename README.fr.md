# notarial-crowdfunding

Langues : [English](README.md) | **Français**

`notarial-crowdfunding` est une application décentralisée (dApp) hybride sur Ethereum dédiée au financement participatif multi-campagnes à valeur d'acte notarié, développée dans le cadre du module Blockchain à l'Universite Mundiapolis.

Plutôt que de traiter la sécurité du financement participatif et la conformité documentaire notariale comme des problèmes distincts, `notarial-crowdfunding` unifie le séquestre ETH isolé, la gouvernance post-financement par jalons et les défenses contre la réentrance avec un registre KYC on-chain par empreinte salée, l'ancrage de documents chiffrés côté client sur IPFS, le consentement juridique typé EIP-712 et la tokenisation de parts ERC-1155 filtrée par KYC.

---

## Fonctionnalités principales

La plateforme sépare son cœur livrable complet (**v1**) des extensions avancées de gouvernance notariale (**v2**), dont les interfaces sont pré-câblées via la délégation de rôles OpenZeppelin `AccessControl`.

### Plateforme cœur (v1)

- **Registre KYC on-chain par empreinte salée (`IdentityRegistry`) :** Gère les états du cycle de vie des comptes (`NONE`, `PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), les rôles métier (`NOTARY_ROLE`, `ISSUER_ROLE`, `INVESTOR_ROLE`), les clés publiques de chiffrement RSA-OAEP et les empreintes d'identité salées sans jamais stocker de données personnelles en clair sur la chaîne.
- **Usine multi-campagnes isolées (`CampaignFactory`) :** Déploie un contrat `InvestmentCampaign` dédié par projet, impose des paramètres financiers immuables (objectif de financement, plafond maximal, prix de la part, date limite, caution émetteur minimale de 5 % et pondérations des jalons totalisant 10 000 points de base) et enregistre chaque jeton de campagne dans `InvestmentShares`.
- **Souscriptions avec consentement juridique EIP-712 :** Exige des investisseurs vérifiés la signature d'un message structuré `InvestmentConsent` liant `campaignId`, `legalDocCid`, le montant investi, le nonce et l'échéance de signature avant toute acceptation d'ETH en séquestre.
- **Gouvernance par jalons, caution émetteur et liquidation par défaut :** Libère les capitaux levés par tranches séquentielles après soumission d'une preuve IPFS et vote pondéré par parts (quorum et majorité de 50 %). Les jalons non prouvés ou rejetés deux fois déclenchent un litige (`EnLitige`) pouvant évoluer vers un défaut (`EnDefaut`), saisissant la caution de l'émetteur et redistribuant le principal restant majoré de la caution au prorata via des retraits en mode pull.
- **Tokenisation de parts ERC-1155 filtrée par KYC (`InvestmentShares`) :** Représente la propriété des investisseurs sur l'ensemble des campagnes au sein d'un unique contrat `ERC1155Supply` (`tokenId = campaignId`) dont le hook `_update` bloque les transferts depuis ou vers des comptes non vérifiés et applique les verrouillages de transfert durant les votes actifs.
- **Distribution de revenus en temps constant `O(1)` :** Utilise un accumulateur de dividendes magnifié conforme à ERC-2222 (`magnifiedDividendPerShare`) synchronisé à chaque émission, destruction et transfert afin que les revenus d'exploitation soient distribués et réclamés en gaz `O(1)`, indépendamment du nombre d'investisseurs ou de l'historique des transferts.
- **Marché secondaire pair-à-pair réglementé (`SecondaryMarket`) :** Permet des échanges atomiques livraison-contre-paiement de parts entre investisseurs vérifiés, assortis d'une signature acheteur EIP-712 `ShareTransferAgreement` référençant le `legalDocCid` de la campagne et d'un retrait des produits de vente en mode pull.
- **Double dossier IPFS et chiffrement hybride côté client :** Publie des résumés de campagne en clair (`publicMetadataCid`) parallèlement aux dossiers juridiques chiffrés côté client en AES-256-GCM (`legalDocCid`) épinglés sur un nœud local IPFS Kubo, avec encapsulage de clé par destinataire en RSA-OAEP-2048.
- **Certificat PDF notarié vérifiable et route publique `/verify` :** Génère un certificat PDF hors chaîne muni d'un QR code pointant vers une vue `/verify` sans portefeuille qui lit l'état on-chain en direct afin de confirmer l'authenticité de l'acte et le solde actuel de parts.

### Extensions de gouvernance (v2)

- **Collège notarial multisignature (`NotaryMultisig`) :** Remplace l'autorité d'un notaire unique sur `NOTARY_ROLE` et `DEFAULT_ADMIN_ROLE` par un seuil d'approbation M-sur-N (par exemple 2 notaires sur 3) exigeant un CID IPFS de justification pour les actions critiques telles que la révocation d'identité, l'arbitrage de litiges et la ratification d'avenants.
- **Chaîne d'avenants IPFS versionnés (`ActAmendment`) :** Ajoute des avenants juridiques liés cryptographiquement (chaînage `previousCid` depuis le `legalDocCid` initial immuable) qui ne prennent effet qu'après approbation majoritaire pondérée par parts des investisseurs et ratification notariale.

---

## Architecture

Le système suit une architecture décentralisée en quatre couches dans laquelle le navigateur se connecte directement au stockage local IPFS Kubo et à la machine virtuelle Ethereum sans aucune base de données backend centralisée :

```text
┌─────────────────────────────────────────────────────────────────────────┐
│             Couche Présentation & Portefeuille (Navigateur)             │
│  React + TypeScript (Vite) │ web3.js v4 + ABIs JSON   │ MetaMask        │
│  Vues par rôle             │ Signatures EIP-712       │ PDF + /verify   │
└───────────────────┬─────────────────────────────┬───────────────────────┘
                    │                             │
                    ▼                             │
┌───────────────────────────────────────┐         │
│  Crypto côté client (Web Crypto API)  │         │
│  AES-256-GCM (IV 96 bits + tag 128    │         │
│  bits) │ RSA-OAEP-2048 │ CID SHA-256  │         │
└───────────────────┬───────────────────┘         │
                    │                             │
                    ▼                             │ JSON-RPC (:8545)
┌───────────────────────────────────────┐         │ & Signatures EIP-712
│  Stockage décentralisé (IPFS)         │         │
│  Pinata Cloud IPFS (principal) ou     │         │
│  IPFS Kubo local (:5001 / :8080)      │         │
│  - Manifeste public (JSON en clair)   │         │
│  - Dossier légal chiffré (AES-GCM)    │         │
└───────────────────────────────────────┘         │
                                                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│      Couche d'exécution on-chain (Réseau Hardhat / EVM shanghai)        │
│                                                                         │
│  ┌──────────────────────┐              ┌─────────────────────────────┐  │
│  │   IdentityRegistry   │◄─────────────┤       CampaignFactory       │  │
│  │  KYC + Rôles + Clés  │  vérif. rôle │ Déploie des campagnes isol. │  │
│  └──────────▲───────────┘              └──────────────┬──────────────┘  │
│             │                                         │ déploie 1:1     │
│             │ vérif. KYC                              ▼                 │
│  ┌──────────┴───────────┐   mint/burn/hook   ┌───────────────────────┐  │
│  │   InvestmentShares   │◄──────────────────►│  InvestmentCampaign   │  │
│  │  ERC-1155 filtré KYC │  onSharesTransfer  │ Séquestre, EIP-712,   │  │
│  └──────────▲───────────┘                    │ Divid. O(1), Jalons   │  │
│             │                                └───────────▲───────────┘  │
│             │ safeTransferFrom                           │ lit le CID   │
│  ┌──────────┴───────────┐                                │ et l'état    │
│  │   SecondaryMarket    ├────────────────────────────────┘              │
│  │ Échange atom.+EIP712 │   [Extensions v2 : NotaryMultisig (M-sur-N)   │
│  └──────────────────────┘    + ActAmendment (actes IPFS chaînés)]       │
└─────────────────────────────────────────────────────────────────────────┘
```

1. **`IdentityRegistry` comme source unique d'identité :** Chaque action privilégiée du protocole interroge `IdentityRegistry` pour vérifier le statut KYC et l'attribution des rôles (`ISSUER_ROLE`, `INVESTOR_ROLE`, `NOTARY_ROLE`) en temps constant.
2. **Isolation de `CampaignFactory` vers `InvestmentCampaign` :** Chaque campagne s'exécute comme une instance de contrat indépendante dotée de son propre solde EVM, de sa configuration financière immuable et de son domaine EIP-712 (`verifyingContract = address(this)`), puis enregistre son `tokenId = campaignId` auprès de `InvestmentShares`.
3. **Synchronisation de `InvestmentShares` vers `InvestmentCampaign` :** Chaque émission, destruction ou transfert pair-à-pair dans `InvestmentShares._update` vérifie le statut KYC de l'expéditeur et du destinataire, applique les verrouillages de transfert liés aux votes actifs et appelle `campaign.onSharesTransfer(from, to, value)` pour mettre à jour les corrections de dividendes ERC-2222 avant toute mutation des soldes.
4. **Règlement atomique de `SecondaryMarket` :** Exécute les transferts livraison-contre-paiement en validant le statut KYC des deux parties, en vérifiant la signature acheteur EIP-712 `ShareTransferAgreement` par rapport au `legalDocCid` de la campagne, en appelant `InvestmentShares.safeTransferFrom` et en créditant les fonds ETH du vendeur sur un solde retirable en mode pull.

---

## Référence des contrats intelligents

Chaque fichier Solidity dans `code-base/contracts/` possède une responsabilité unique et délimitée afin de garantir l'isolation financière, réduire la surface d'attaque et maintenir des frontières d'audit explicites.

### Contrats cœur du protocole (`v1`)

1. **[`IdentityRegistry.sol`](code-base/contracts/core/IdentityRegistry.sol)**
   - **Utilité :** Constitue la source unique de vérité du protocole pour la vérification d'identité, les rôles métier et les clés publiques de chiffrement asymétrique.
   - **Responsabilités :** Gère le cycle de vie KYC en cinq états (`NONE`, `PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), impose l'unicité des empreintes d'identité civile salées (prévenant les comptes Sybil sans exposer de données personnelles en clair sur la chaîne), attribue les rôles OpenZeppelin `AccessControl` (`NOTARY_ROLE`, `ISSUER_ROLE`, `INVESTOR_ROLE`) et stocke la clé publique RSA-OAEP de chaque utilisateur afin que les parties autorisées puissent lui encapsuler les clés documentaires IPFS.

2. **[`CampaignFactory.sol`](code-base/contracts/core/CampaignFactory.sol)**
   - **Utilité :** Sert de point d'entrée pour la création de nouvelles campagnes de financement participatif et leur indexation dans le catalogue de la dApp.
   - **Responsabilités :** Vérifie que l'appelant détient un `ISSUER_ROLE` actif et vérifié et désigne un notaire valide, contrôle les invariants immuables de la grille financière (objectif de financement, plafond maximal, divisibilité du prix de la part, caution émetteur minimale de 5 %, échéances de jalons strictement croissantes et pourcentages des jalons totalisant 10 000 points de base), déploie une instance financièrement isolée de `InvestmentCampaign` et enregistre automatiquement la nouvelle campagne sur `InvestmentShares` et `SecondaryMarket`.

3. **[`InvestmentCampaign.sol`](code-base/contracts/core/InvestmentCampaign.sol)**
   - **Utilité :** Implémente le moteur autonome de séquestre, de consentement juridique, de gouvernance par jalons, de liquidation par défaut et de distribution de revenus en `O(1)` pour un projet notarié unique.
   - **Responsabilités :** Applique l'automate de campagne à six états (`Active`, `Echouee`, `EnExecution`, `EnLitige`, `EnDefaut`, `Cloturee`), vérifie les signatures EIP-712 `InvestmentConsent` (avec nonces anti-rejeu et liaison au CID), sépare l'ETH en trois registres internes (`principalEscrow`, `issuerDepositBalance`, `revenueEscrow`), orchestre les votes de jalons pondérés par parts et l'arbitrage de litiges avec saisie de la caution émetteur en cas de défaut, distribue les revenus d'exploitation via la comptabilité ERC-2222 en `O(1)` et stocke les clés AES encapsulées par investisseur (`grantDocumentAccess`) sans modifier `legalDocCid`.

4. **[`InvestmentShares.sol`](code-base/contracts/core/InvestmentShares.sol)**
   - **Utilité :** Tokenise la propriété des investisseurs sur l'ensemble des campagnes au sein d'un unique contrat `ERC-1155` filtré par KYC (`tokenId = campaignId`).
   - **Responsabilités :** Émet et détruit des parts exclusivement au nom de la campagne `InvestmentCampaign` enregistrée, permet les requêtes de portefeuille multi-projets en un seul appel (`balanceOfBatch`), surcharge `_update` pour bloquer tout transfert impliquant une adresse non vérifiée ou un verrouillage de transfert lié à un vote actif, et notifie la campagne via `onSharesTransfer` afin que les corrections de dividendes ERC-2222 restent synchronisées à chaque transfert.

5. **[`SecondaryMarket.sol`](code-base/contracts/core/SecondaryMarket.sol)**
   - **Utilité :** Fournit un marché secondaire pair-à-pair réglementé permettant aux investisseurs de sortir de projets illiquides avant clôture sans rompre la conformité juridique.
   - **Responsabilités :** Autorise les porteurs de parts vérifiés à mettre en vente des parts ERC-1155 à un prix fixe en ETH, valide le statut KYC de l'acheteur ainsi qu'une signature EIP-712 `ShareTransferAgreement` référençant le `legalDocCid` de la campagne, exécute un échange atomique livraison-contre-paiement via `InvestmentShares.safeTransferFrom` et crédite les produits en ETH du vendeur sur un solde retirable en mode pull (`withdrawProceeds`) protégé contre la réentrance.

### Interfaces partagées

6. **[`IIdentityRegistry.sol`](code-base/contracts/interfaces/IIdentityRegistry.sol)**
   - **Utilité :** Définit l'énumération canonique des statuts KYC, la structure d'enregistrement d'identité et l'interface d'autorisation en lecture seule (`isVerified`, `isAuthorizedIssuer`, `isNotary`, `getIdentity`) consommée par `CampaignFactory`, `InvestmentCampaign`, `InvestmentShares` et `SecondaryMarket`.

7. **[`IInvestmentCampaign.sol`](code-base/contracts/interfaces/IInvestmentCampaign.sol)**
   - **Utilité :** Déclare les énumérations partagées `CampaignState` et `MilestoneStatus`, les structures de création de campagne (`CampaignParams`, `MilestoneInput`) ainsi que les hooks inter-contrats (`onSharesTransfer`, `legalDocCid`, `state`, `isTransferLocked`) utilisés par `CampaignFactory`, `InvestmentShares` et `SecondaryMarket`.

8. **[`IInvestmentShares.sol`](code-base/contracts/interfaces/IInvestmentShares.sol)**
   - **Utilité :** Expose l'interface d'enregistrement de campagne, d'émission, de destruction et de lecture de soldes reliant `CampaignFactory` et `InvestmentCampaign` au contrat ERC-1155 `InvestmentShares`.

### Harnais de tests de sécurité

9. **[`ReentrancyAttacker.sol`](code-base/contracts/mocks/ReentrancyAttacker.sol)**
   - **Utilité :** Contrat offensif de test (implémentant `IERC1155Receiver` et `IERC1271` afin de participer en tant qu'investisseur contrat intelligent vérifié) utilisé exclusivement dans `test/security/ReentrancyAttack.test.ts` pour démontrer empiriquement que les tentatives de réentrance contre `refund()`, `claimRevenue()`, `claimDefaultRefund()`, `SecondaryMarket.withdrawProceeds()` et les callbacks `onERC1155Received` sont bloquées.

---

## Aperçu de l'implémentation

La suite de contrats intelligents impose sept invariants financiers, cryptographiques et de sécurité directement en Solidity `0.8.24` avec OpenZeppelin Contracts v5.

### Automate d'états de campagne

Chaque `InvestmentCampaign` fonctionne comme un automate déterministe à six états qui empêche les transitions invalides telles que les retraits prématurés, les doubles remboursements ou les libérations de tranches pendant un litige :

- **`Active` :** Accepte les investissements signés en EIP-712 jusqu'à `deadline` ou `hardCap`. La finalisation bascule vers `Echouee` si `totalRaised < fundingGoal` après `deadline`, ou vers `EnExecution` si l'objectif est atteint.
- **`Echouee` :** Active les remboursements individuels en mode pull (`refund()`) pour les souscripteurs et la récupération de la caution (`withdrawIssuerDeposit()`) pour l'émetteur.
- **`EnExecution` :** Émet les parts ERC-1155 (`initialTotalShares = totalRaised / sharePrice`), exécute les soumissions séquentielles de preuves de jalons et les votes pondérés par parts, autorise la distribution de revenus (`distributeRevenue()`) et permet les transferts sur le marché secondaire.
- **`EnLitige` :** Atteint via `initiateDispute()` si le jalon actif dépasse son échéance ou est rejeté deux fois ; gèle tous les retraits de tranches par l'émetteur dans l'attente d'un arbitrage notarial (`resolveDispute()`) ou d'un vote de défaut à la supermajorité de 66,67 % des investisseurs (`voteConfirmDefault()`) après une période de grâce.
- **`EnDefaut` :** Saisit la caution de l'émetteur dans `defaultRefundPool = principalEscrow + issuerDepositBalance`, désactive les transferts secondaires et permet aux porteurs de détruire leurs parts via `claimDefaultRefund()` contre un remboursement au prorata tout en préservant les dividendes d'exploitation déjà acquis.
- **`Cloturee` :** Atteint lorsque la dernière tranche de jalon est versée et que `principalEscrow == 0` ; débloque `withdrawIssuerDeposit()` tout en maintenant indéfiniment actives la distribution des revenus d'exploitation et les transactions sur le marché secondaire.

### Consentement typé EIP-712

Les souscriptions (`InvestmentCampaign.invest`) et les achats secondaires (`SecondaryMarket.buyShares`) vérifient des signatures ECDSA récupérées via OpenZeppelin `EIP712` et `ECDSA` :

- Chaque campagne définit un séparateur de domaine unique liant `name` (`"NotarizedCrowdfundingCampaign"`), `version` (`"1"`), `chainId` et `verifyingContract`.
- Les charges utiles signées lient `campaignId`, l'adresse de l'investisseur, `keccak256(bytes(signedLegalCid))`, le montant en ETH, un nonce strictement croissant par utilisateur (`Nonces`) et une `sigDeadline`, empêchant le rejeu inter-campagnes, le rejeu inter-chaînes, la malléabilité de signature et la substitution de CID.

### Dividendes en temps constant `O(1)` (ERC-2222)

Pour distribuer les revenus d'exploitation sans boucler sur les porteurs, `InvestmentCampaign` maintient un accumulateur en virgule fixe mis à l'échelle par `MAGNITUDE = 2^128` :

- `distributeRevenue()` met à jour `magnifiedDividendPerShare += (msg.value * MAGNITUDE) / initialTotalShares` en gaz `O(1)`.
- À chaque mouvement de `value` parts dans `InvestmentShares._update`, `onSharesTransfer` ajuste des corrections signées (`_magnifiedDividendCorrections[from] += int256(M * value)` et `_magnifiedDividendCorrections[to] -= int256(M * value)`).
- Un vendeur conserve 100 % des dividendes non réclamés acquis avant la vente sans réclamation forcée, tandis que l'acheteur ne cumule que les dividendes distribués après le transfert. `claimRevenue()` règle l'ensemble des distributions accumulées en une seule transaction `O(1)`.

### Comptabilité tri-compartimentée et défense en profondeur contre la réentrance

Aucun calcul financier ne s'appuie sur `address(this).balance`. Chaque campagne isole les fonds dans trois registres internes explicites (`principalEscrow`, `issuerDepositBalance` et `revenueEscrow`) afin que les transferts forcés d'ETH (tels que `selfdestruct` ou les récompenses coinbase) ne puissent pas fausser les tranches de jalons, les remboursements ou les ratios de dividendes.

Tous les transferts sortants d'ETH et de jetons appliquent quatre barrières cumulatives :

1. Ordonnancement strict **Checks-Effects-Interactions (CEI)** avant tout `.call{value: ...}("")` externe.
2. Garde **`ReentrancyGuard` (`nonReentrant`)** d'OpenZeppelin protégeant contre la réentrance directe et inter-fonctions.
3. Retraits universels en mode **Pull-over-Push** (`refund`, `withdrawMilestone`, `withdrawIssuerDeposit`, `claimDefaultRefund`, `claimRevenue`, `SecondaryMarket.withdrawProceeds`).
4. Vérification offensive empirique via `contracts/mocks/ReentrancyAttacker.sol` et `test/security/ReentrancyAttack.test.ts` ciblant `refund()`, `claimRevenue()` et les callbacks `onERC1155Received`.

### Chiffrement hybride côté client sur IPFS

Étant donné que tout fichier IPFS est récupérable par quiconque détient son CID, les fichiers juridiques confidentiels (acte d'investissement, titre foncier, plan de financement) sont chiffrés côté client à l'aide de l'API W3C Web Crypto du navigateur avant leur téléversement sur le nœud Kubo local :

- Chaque document est chiffré avec une clé éphémère de chiffrement de données (DEK) `AES-256-GCM` sur 256 bits, un vecteur d'initialisation (IV) aléatoire unique de 96 bits, un tag d'authentification de 128 bits et des données authentifiées additionnelles (AAD) liant l'adresse de l'émetteur et l'identifiant du document.
- La DEK est encapsulée individuellement via `RSA-OAEP-2048` (`SHA-256`) à l'aide de la clé publique de chaque partie autorisée issue de `IdentityRegistry`.
- Afin de préserver l'immuabilité du CID lorsque de nouveaux investisseurs vérifiés demandent l'accès au document après la création de la campagne, `legalDocCid` référence uniquement le dossier chiffré immuable (contenant les clés encapsulées initiales de l'émetteur et du notaire), tandis que les clés encapsulées propres aux investisseurs sont stockées on-chain via `grantDocumentAccess(investor, wrappedKey)`.

---

## Choix techniques et compromis

Chaque décision d'architecture équilibre sécurité, prévisibilité du gaz, auditabilité, clarté juridique et reproductibilité locale 100 % hors ligne.

| Domaine de conception | Approche retenue | Alternatives évaluées | Justification et compromis |
| :--- | :--- | :--- | :--- |
| **Instanciation des campagnes** | `CampaignFactory` déployant des instances dédiées `InvestmentCampaign` | Contrat monolithique ; Minimal Proxies EIP-1167 (Clones) | Les instances dédiées isolent les soldes en séquestre par projet, autorisent des paramètres `immutable` natifs (lectures à 3 gaz au lieu de `SLOAD`) et attribuent une adresse de contrat et un domaine EIP-712 par acte notarié. Le surcoût unique au déploiement est acceptable pour des campagnes à forte valeur comparé au risque de trésorerie partagée d'un monolithe ou à la complexité `Initializable` des clones. |
| **Tokenisation des parts** | Singleton `ERC-1155` filtré par KYC (`InvestmentShares`) | `ERC-20` par campagne ; NFT `ERC-721` ; `ERC-3643` complet | Un seul contrat dessert toutes les campagnes (`tokenId = campaignId`), prend en charge les transferts fractionnaires natifs et les lectures de portefeuille `balanceOfBatch`, et centralise le contrôle KYC dans `_update`. Évite le surcoût de déploiement d'un jeton par campagne (`ERC-20`), les problèmes d'indivisibilité (`ERC-721`) et la complexité multi-contrats ONCHAINID (`ERC-3643`). |
| **Distribution des revenus** | Modèle pull de dividendes magnifiés `ERC-2222` en `O(1)` | Boucles push on-chain ; instantanés à points de contrôle ; distributeur Merkle hors chaîne | Garantit un coût en gaz `O(1)` tant pour `distributeRevenue()` que pour `claimRevenue()` même après des dizaines de distributions, sans aucune confiance hors chaîne. Les boucles push exposent au déni de service par limite de gaz et au griefing par rejet d'ETH ; les instantanés croissent linéairement avec le nombre d'époques non réclamées ; les arbres de Merkle introduisent une hypothèse de confiance sur le calcul hors chaîne de la racine. |
| **Confidentialité documentaire** | Web Crypto API du navigateur (`AES-256-GCM` + `RSA-OAEP`) + IPFS Kubo local | Lit Protocol / MPC à seuil ; S3 centralisé / Pinata | Fonctionne 100 % hors ligne sans clés API externes ni dépendances instables à un réseau de test, tout en préservant l'intégrité déterministe de l'adressage par contenu `CIDv1`. Échange le déchiffrement automatique par seuil contre une étape explicite `grantDocumentAccess` exécutée par l'émetteur ou le notaire. |
| **Gestion d'identité** | `IdentityRegistry` on-chain par empreinte salée (`AccessControl`) | KYC à divulgation nulle de connaissance (ZK-KYC) ; KYC en clair on-chain | Satisfait à la minimisation des données (compatible avec la loi marocaine 09-08 et le RGPD) avec des vérifications `SLOAD` en `O(1)` lors des transferts ERC-1155. Évite le coût de vérification d'environ 220 000 à 300 000 gaz et la complexité des circuits Groth16 ZK-KYC tout en empêchant l'inversion par tables arc-en-ciel grâce à un sel notarial de 256 bits. |
| **Preuve de consentement juridique** | Données structurées typées `EIP-712` (`eth_signTypedData_v4`) | `EIP-191` `personal_sign` ; simples appels de transaction | Affiche des champs lisibles par un humain (`campaignId`, `legalDocCid`, montant, nonce, date limite) dans MetaMask et fournit une protection normalisée anti-rejeu séparée par domaine, à la hauteur de la rigueur probatoire d'un acte notarié signé. |
| **Devise de règlement** | ETH natif (`msg.value`) | Stablecoins ERC-20 (USDC / DAI) | Correspond au cahier des charges du projet (campagnes de 10 ETH et 50 ETH), offre une expérience utilisateur en une seule transaction sans friction d'`approve` et met directement en œuvre les défenses de réentrance sur `.call{value}` en ETH natif. Échange la stabilité fiat contre l'alignement direct avec la spécification. |
| **Mutabilité des contrats** | `InvestmentCampaign` immuable + chaîne d'avenants v2 `ActAmendment` | Proxies évolutifs (UUPS / Transparent Proxy) | Empêche les détournements post-financement par des administrateurs ou des émetteurs et s'aligne sur le droit notarial des contrats où les conditions financières signées ne peuvent pas être réécrites silencieusement. Les mises à jour juridiques ajoutent des avenants versionnés au lieu de modifier le bytecode. |
| **Outillage et cible EVM** | Hardhat + TypeScript + `evmVersion: "shanghai"` | Foundry ; Truffle / Ganache | Unifie la compilation Solidity, les typages TypeChain `ethers-v6`, les fixtures de tests EIP-712 et la manipulation du temps (`time.increaseTo`) en TypeScript. Le verrouillage sur `evmVersion: "shanghai"` évite les opcodes Cancun (`MCOPY`, `TSTORE`) afin de préserver la rétrocompatibilité avec les nœuds d'évaluation locaux tels que Ganache. |

---

## Pile technologique

L'espace de travail des contrats intelligents (`code-base/`) et les couches hors chaîne reposent sur les technologies et versions vérifiées suivantes :

| Catégorie | Technologie | Rôle |
| :--- | :--- | :--- |
| **Contrats intelligents** | Solidity `0.8.24` (`evmVersion: "shanghai"`, `viaIR: true`, optimiseur `200` runs) | Séquestre on-chain, KYC, parts ERC-1155, jalons, dividendes et marché secondaire |
| **Primitives de sécurité** | `@openzeppelin/contracts` `5.1.0` (verrouillé pour compatibilité Shanghai) | `AccessControl`, `ERC1155Supply`, `ReentrancyGuard`, `EIP712`, `ECDSA`, `Nonces` audités |
| **Framework blockchain** | Hardhat `^2.22.17` + `@nomicfoundation/hardhat-toolbox` `^5.0.0` | Compilation, déploiement EVM local (`31337`) et Sepolia (`11155111`), TypeChain (`ethers-v6`) et exécuteur de tests |
| **Langage et runtime** | TypeScript `^5.6.3`, `ts-node` `^10.9.2`, Node.js (`@types/node` `^22.10.0`) | Typage strict pour les scripts de déploiement, fixtures et tests automatisés |
| **Suite de tests** | Mocha (`@types/mocha` `^10.0.9`) + Chai (`@types/chai` `^4.3.20`) | Suites de tests unitaires, de sécurité/réentrance et d'intégration de bout en bout (53 tests) |
| **Stockage décentralisé** | Pinata Cloud IPFS (`pinJSONToIPFS` + Gateway) avec repli optionnel IPFS Kubo local | Épinglage adressé par contenu (`CIDv1`) pour manifestes publics et dossiers juridiques chiffrés AES-256-GCM |
| **Cryptographie client** | W3C Web Crypto API (`window.crypto.subtle`) + `IndexedDB` | `AES-256-GCM`, `RSA-OAEP-2048`, `PBKDF2` et vérification `SHA-256` natifs dans le navigateur |
| **Pile frontend** | React 18, TypeScript, Vite 6, Tailwind CSS v4, `web3.js v4`, `jsPDF`, MetaMask | Interface dApp multi-rôles ActeChain (9 pages), tiroir de simulation temporelle locale, certificat PDF/QR et `/verify` |

---

## Structure du dépôt

Le dépôt sépare la documentation d'ingénierie de la base de code Hardhat des contrats intelligents :

```text
Final-Project/
├── code-base/                          # Espace de travail Hardhat TypeScript pour les contrats intelligents
│   ├── contracts/
│   │   ├── core/                       # Contrats cœur v1 (IdentityRegistry, CampaignFactory, InvestmentCampaign, InvestmentShares, SecondaryMarket)
│   │   ├── interfaces/                 # Interfaces Solidity partagées (IIdentityRegistry, IInvestmentCampaign, IInvestmentShares)
│   │   ├── v2/                         # Extensions de gouvernance v2 (NotaryMultisig, ActAmendment)
│   │   └── mocks/                      # Contrats de test offensifs (ReentrancyAttacker)
│   ├── frontend/                       # Application React 18 + Vite + TypeScript + web3.js v4 (ActeChain)
│   │   ├── src/
│   │   │   ├── abi/                    # ABIs JSON synchronisés des contrats
│   │   │   ├── components/             # AppShell, RoleGuard, EncryptedDocumentViewer, MilestoneTimeline, LocalTimeDevTools
│   │   │   ├── config/                 # deployments.local.json, deployments.sepolia.json, décodeur d'erreurs FR
│   │   │   ├── contexts/               # Web3WalletContext, IdentityAndKeysContext
│   │   │   ├── pages/                  # 9 vues multi-rôles (Catalogue, Détail, Onboarding, Porteur, Portefeuille, Marché, Notaire, Verify)
│   │   │   └── services/               # Web Crypto AES/RSA, IPFS Pinata/Kubo, EIP-712, certificat PDF/QR
│   │   └── .env.example                # Modèle réseau (local/sepolia) et JWT/passerelle Pinata
│   ├── scripts/                        # Scripts de déploiement local/Sepolia, synchronisation ABI et CORS IPFS
│   ├── test/
│   │   ├── unit/                       # Tests unitaires par contrat et invariants mathématiques ERC-2222
│   │   ├── security/                   # Tests de résilience à la réentrance et aux envois forcés d'ETH
│   │   └── integration/                # Scénarios de cycle de vie complet (Riad de Fes 50 ETH)
│   ├── .env.example                    # Modèle optionnel RPC Sepolia, clé déployeur et clé Etherscan
│   ├── hardhat.config.ts               # Configuration Solidity 0.8.24, EVM shanghai, réseaux localhost & sepolia, TypeChain
│   ├── package.json                    # Dépendances et scripts npm
│   └── tsconfig.json                   # Configuration du compilateur TypeScript
├── docs/
│   ├── analyse.md                      # Analyse fonctionnelle, métier et matrice de traçabilité (français)
│   ├── analysis.en.md                  # Analyse fonctionnelle, métier et matrice de traçabilité (anglais)
│   ├── conception.md                   # Architecture technique détaillée, preuves mathématiques et compromis (français)
│   └── design.en.md                    # Architecture technique détaillée, preuves mathématiques et compromis (anglais)
├── Projet_Financement_participatif.pdf # Cahier des charges académique original
├── start.sh                            # Lanceur complet en une commande (Hardhat + déploiement local + Vite)
├── README.md                           # Présentation du projet, architecture et guide d'utilisation (anglais)
└── README.fr.md                        # Présentation du projet, architecture et guide d'utilisation (français)
```

---

## Installation

### Prérequis

- Node.js 20 ou supérieur et `npm`
- Git
- Optionnel pour les démonstrations de stockage documentaire hors chaîne : démon local IPFS Kubo (`ipfs`)

### Configuration

Clonez le dépôt et installez les dépendances de l'espace de travail des contrats intelligents :

```bash
git clone https://github.com/ind4x/notarial-crowdfunding.git
cd notarial-crowdfunding/code-base
npm install
```

---

## Démarrage rapide

Exécutez les commandes suivantes depuis `code-base/` pour compiler les contrats, démarrer un nœud local Hardhat et déployer le protocole en local.

### 1. Compiler les contrats intelligents et générer les types TypeChain

Compilez l'ensemble des contrats Solidity avec `evmVersion: "shanghai"` et générez les liaisons TypeChain `ethers-v6` :

```bash
npm run compile
```

### 2. Exécuter la vérification statique des types

Vérifiez les types TypeScript dans l'ensemble des scripts et suites de tests sans émettre de fichiers compilés :

```bash
npm run typecheck
```

### 3. Démarrer le réseau local Hardhat

Lancez un nœud EVM JSON-RPC local persistant sur `http://127.0.0.1:8545` (`chainId: 31337`) :

```bash
npm run node
```

### 4. Déployer le protocole en local

Dans un second terminal depuis `code-base/`, déployez la suite de contrats sur le nœud local en cours d'exécution (met automatiquement à jour `frontend/src/config/deployments.local.json`) :

```bash
npm run deploy:local
```

### 5. Configurer Pinata IPFS et démarrer le frontend

Copiez `code-base/frontend/.env.example` vers `code-base/frontend/.env.local`, renseignez `VITE_PINATA_JWT` (et optionnellement `VITE_PINATA_GATEWAY`), puis démarrez l'application React :

```bash
cd frontend
npm install
npm run dev
```

Vous pouvez aussi démarrer toute la pile locale (nœud Hardhat + déploiement local + frontend Vite) en une seule commande depuis la racine du dépôt :

```bash
./start.sh
```

> Pour un déploiement sur le réseau de test Sepolia, copiez `code-base/.env.example` vers `code-base/.env`, renseignez `SEPOLIA_RPC_URL` et `DEPLOYER_PRIVATE_KEY`, exécutez `npm run deploy:sepolia` dans `code-base/`, puis définissez `VITE_NETWORK=sepolia` dans `code-base/frontend/.env.local`.

---

## Vérification et tests

Exécutez les suites de tests automatisés Hardhat depuis `code-base/` pour vérifier le comportement des contrats, les invariants de dividendes ERC-2222, les défenses contre la réentrance et les cycles de vie complets de campagne.

Exécuter la suite complète de tests :

```bash
npm run test
```

Exécuter individuellement les suites ciblées :

```bash
npm run test:unit
npm run test:security
npm run test:integration
```

---

## Documentation

Les spécifications détaillées d'ingénierie sont maintenues en anglais et en français dans le répertoire `docs/` :

- **Analyse fonctionnelle et métier :** [Français](docs/analyse.md) | [English](docs/analysis.en.md) — Périmètre du projet, justification hybride combinant l'Idée 1 et l'Idée 2, acteurs, automate d'états, priorisation v1/v2 et matrice de traçabilité des exigences.
- **Spécification de conception technique :** [Français](docs/conception.md) | [English](docs/design.en.md) — Spécifications complètes des contrats Solidity, preuves mathématiques ERC-2222, diagrammes de séquence Mermaid, protocole IPFS AES-256-GCM / RSA-OAEP, modèle de menace, compromis architecturaux comparatifs et scénario de soutenance.

---

## Licence

Ce projet est distribué sous licence MIT - consultez le fichier [LICENSE](LICENSE) pour plus de détails.

---

## Auteur

- **Auteur :** Youssef Fellah ([ind4x_](https://github.com/ind4x))
- **Auteur :** Meryem El Fellah ([meryem-el-fellah](https://github.com/meryem-el-fellah))
- **Établissement :** Universite Mundiapolis, Cycle Ingénieur

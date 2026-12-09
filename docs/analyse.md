# Analyse du projet : plateforme hybride d'investissement participatif à valeur d'acte notarié

Langues : [English](analysis.en.md) | **Français**

Ce document présente l'analyse fonctionnelle, métier, technique et sécuritaire du **Projet 2 (Module Blockchain — Université Mundiapolis, Filière Ingénierie Informatique)**, basée sur le cahier des charges [Projet_Financement_participatif.pdf](../Projet_Financement_participatif.pdf). Il distingue explicitement les **faits issus de l'énoncé** des **choix d'architecture et mécanismes avancés** retenus pour construire une plateforme hybride complète.

## Contexte et périmètre de l'énoncé

L'énoncé propose deux sujets autour d'une application décentralisée (dApp) de financement participatif sur Ethereum. Les deux idées reposent sur le même mécanisme financier de base (objectif et date limite immuables, séquestre en ETH, retrait en cas de succès, remboursement individuel en cas d'échec), mais traitent des cas d'usage et des risques complémentaires.

### Synthèse factuelle des deux idées du cahier des charges

Le tableau ci-dessous résume les éléments imposés ou décrits dans le PDF pour chaque idée.

| Critère                       | Idée 1 : financement participatif classique                                                               | Idée 2 : contrat à valeur d'acte notarié                                                                                           |
| :---------------------------- | :-------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| **Cas d'usage illustratif**   | Idriss lève 10 ETH pour financer le développement d'une nouvelle cryptomonnaie.                           | Youssef et Meryem lèvent 50 ETH pour transformer un riad de la médina de Fès en maison d'hôtes.                                    |
| **Intermédiaire remplacé**    | Plateforme classique de crowdfunding (commission, séquestre, versement).                                  | Notaire (rédaction de l'acte, contrôle des signatures, conservation).                                                              |
| **Documents hors-chaîne**     | Non mentionné.                                                                                            | Dossier juridique (contrat d'investissement, titre de propriété, plan de financement) sur IPFS, avec CID ancré on-chain.           |
| **Contrepartie investisseur** | Libre.                                                                                                    | Part reconnue du projet (ex. quote-part du riad) inscrite sur la blockchain.                                                       |
| **Points ouverts à résoudre** | 1. Sécurité (attaque par réentrance).<br>2. Confiance (garantie de réalisation du projet après collecte). | 1. Identité (lien entre adresse Ethereum et identité civile).<br>2. Confidentialité (accès public aux fichiers IPFS via leur CID). |

### Justification du choix hybride

Plutôt que de traiter une seule idée isolément, le choix retenu est une **architecture hybride** : une plateforme multi-campagnes d'investissement participatif à valeur d'acte notarié, intégrant nativement les défenses sécuritaires et les mécanismes de confiance de l'Idée 1 ainsi que l'ancrage IPFS, la gestion d'identité et la confidentialité de l'Idée 2.

Ce choix s'explique par une réalité technique : un contrat notarié manipulant 50 ETH (Idée 2) est exposé exactement aux mêmes attaques par réentrance et au même risque d'abandon post-collecte que l'Idée 1. Traiter les quatre points ouverts dans un même système cohérent permet de couvrir le cas du riad de Fès comme celui d'un projet technologique ou crypto, tout en démontrant une maîtrise complète de la logique métier Web3.

## Acteurs et cycle de vie du système

La plateforme ne se limite pas à un contrat isolé : elle gère plusieurs campagnes, plusieurs profils utilisateurs et un cycle de vie complet allant de la vérification d'identité jusqu'à l'exploitation du projet financé.

### Acteurs et rôles

Le système distingue quatre rôles explicites gérés on-chain via contrôle d'accès :

- **Visiteur (non vérifié)** : peut consulter le catalogue public des campagnes et vérifier des certificats d'actes, mais ne peut ni accéder aux dossiers juridiques confidentiels, ni investir, ni créer de campagne.
- **Porteur de projet vérifié** (ex. Youssef et Meryem, ou Idriss) : dépose le dossier public et le dossier juridique chiffré sur IPFS, immobilise sa caution personnelle, crée la campagne, soumet les preuves de jalons, retire les tranches validées et distribue les revenus d'exploitation.
- **Investisseur vérifié** (ex. Salma, Omar, Karim, Nadia) : déchiffre et vérifie le dossier juridique via son CID, signe son consentement (EIP-712), investit en ETH, reçoit ses parts tokenisées, vote sur les jalons et les avenants, perçoit ses revenus, peut céder ses parts sur le marché secondaire ou récupérer sa mise en cas d'échec/défaut.
- **Notaire / Collège de notaires (Vérificateur)** : contrôle l'identité hors-chaîne et gère le statut KYC des comptes (`PENDING`, `VERIFIED`, `SUSPENDED`, `REVOKED`), valide les actes critiques et arbitre les litiges.

### Machine à états d'une campagne

Le cycle de vie d'une campagne est strictement encadré par une machine à états afin d'interdire toute transition incohérente (retrait avant échéance, double remboursement, libération de fonds en situation de litige).

```mermaid
stateDiagram-v2
    [*] --> Active : Création + Caution porteur + CID IPFS
    Active --> Active : invest() [KYC + EIP-712 + now < deadline]
    Active --> Echouee : now >= deadline ET collecte < objectif
    Active --> EnExecution : now >= deadline ET collecte >= objectif (mint ERC-1155)
    EnExecution --> EnExecution : Validation jalons / Retraits tranches / Distribution revenus
    EnExecution --> EnLitige : Jalon expiré ou rejeté 2 fois -> initiateDispute()
    EnLitige --> EnExecution : Arbitrage favorable au porteur
    EnLitige --> EnDefaut : Arbitrage / Supermajorité -> fonds restants + caution remboursables
    EnExecution --> Cloturee : Tous les jalons validés et payés
    Echouee --> Echouee : refund() individuel (Pull-over-Push)
    EnDefaut --> EnDefaut : claimDefaultRefund() au prorata des parts
```

## Noyau hybride : principes et valeur métier

Le noyau du projet repose sur quatre contrats intelligents complémentaires et une couche IPFS chiffrée. Chaque brique répond directement aux quatre points ouverts du cahier des charges.

### 1. Gestion des comptes et identités (`IdentityRegistry`)

**Principe :** Un registre on-chain basé sur `AccessControl` (OpenZeppelin) gère le cycle de vie de chaque compte (`NONE -> PENDING -> VERIFIED -> SUSPENDED / REVOKED`), son rôle métier (`ISSUER`, `INVESTOR`, `NOTARY`), sa clé publique de chiffrement et un **hash salé d'attestation d'identité**. Aucune donnée personnelle en clair (nom, CIN, justificatif) n'est jamais inscrite sur la blockchain.

**Pourquoi c'est intéressant :**
- Résout le problème d'**identité** de l'Idée 2 tout en respectant le principe de minimisation des données (compatibilité conceptuelle avec la loi 09-08 au Maroc et le RGPD : pas de données personnelles immuables sur un registre public).
- Introduit une vraie gestion multi-comptes dans la dApp : l'interface adapte dynamiquement les permissions et les vues selon le compte actif dans MetaMask.

### 2. Plateforme multi-campagnes (`CampaignFactory`) et consentement EIP-712

**Principe :** Une usine de contrats (`CampaignFactory`) déploie une instance isolée `InvestmentCampaign` par projet, garantissant l'étanchéité financière entre campagnes (une faille ou un litige sur un projet n'affecte jamais les fonds d'un autre). Lors de chaque investissement, l'investisseur signe un message typé **EIP-712** contenant `(campaignId, legalDocCid, montant, nonce)`, vérifié on-chain avant d'accepter l'ETH.

**Pourquoi c'est intéressant :**
- L'isolation par contrat dédié est une bonne pratique industrielle en finance décentralisée.
- La signature EIP-712 lisible dans MetaMask crée une preuve cryptographique explicite que l'investisseur a consenti aux termes exacts du document identifié par le `legalDocCid`, reproduisant la portée juridique d'une signature devant notaire.

### 3. Tokenisation des parts réglementée (`InvestmentShares` en ERC-1155)

**Principe :** À la réussite d'une campagne, un contrat ERC-1155 global émet des parts (`tokenId = campaignId`) proportionnelles à la mise de chaque investisseur. La fonction interne `_update` est surchargée pour interdire tout transfert de parts vers une adresse qui n'est pas `VERIFIED` dans `IdentityRegistry`.

**Pourquoi c'est intéressant :**
- Utiliser un seul ERC-1155 multi-projets plutôt qu'un ERC-20 par campagne réduit considérablement le coût de déploiement et simplifie l'agrégation du portefeuille d'un investisseur.
- La restriction KYC au niveau du transfert reprend le principe des *Security Tokens* réglementés (standard ERC-3643) : une part d'acte notarié ne peut pas circuler vers un inconnu anonyme.

### 4. Double dossier IPFS et confidentialité cryptographique

**Principe :** Les documents d'un projet sont séparés en deux ensembles distincts sur IPFS (nœud Kubo local) :
- **Dossier public** (JSON en clair) : titre, description, montant cible, calendrier des jalons. Permet la découverte libre des campagnes.
- **Dossier juridique confidentiel** (contrat d'investissement, titre de propriété, plan de financement) : **chiffré côté client en AES-256-GCM** (Web Crypto API) avant l'envoi sur IPFS. La clé AES du dossier est ensuite chiffrée individuellement avec la clé publique de chaque compte autorisé (porteur, notaire, investisseurs `VERIFIED` ayant demandé l'accès).

**Pourquoi c'est intéressant :**
- Résout directement la limite structurelle d'IPFS soulevée dans le PDF (tout fichier IPFS est lisible par quiconque possède son CID).
- Préserve la vérification d'intégrité par CID : même chiffré, le fichier possède un CID déterministe ancré dans le smart contract, prouvant qu'aucun document n'a été altéré après publication.

### 5. Sécurité anti-réentrance et résilience financière

**Principe :** Tous les mouvements sortants d'ETH (retrait de jalon, remboursement, dividendes) appliquent simultanément :
- Le pattern **Checks-Effects-Interactions (CEI)** (mise à jour de l'état avant tout appel externe).
- Le modificateur **`ReentrancyGuard`** d'OpenZeppelin (`nonReentrant`).
- Le pattern **Pull-over-Push** (chaque utilisateur retire lui-même ses fonds ; aucune boucle de paiement).
- Une comptabilité interne explicite indépendante de `address(this).balance` (protection contre les envois forcés).

**Pourquoi c'est intéressant :**
- Répond rigoureusement au premier point ouvert de l'Idée 1.
- Sera démontré empiriquement par un **contrat attaquant dédié (`ReentrancyAttacker.sol`)** intégré dans la suite de tests automatisés Hardhat, prouvant que l'attaque échoue sur le contrat protégé.

### 6. Gouvernance post-collecte par jalons (Milestones)

**Principe :** Même lorsque l'objectif est atteint, le porteur ne retire pas 100 % des fonds immédiatement. La collecte est découpée en tranches définies à la création (ex. 40 % acquisition, 35 % travaux, 25 % aménagement). Pour débloquer une tranche, le porteur soumet un justificatif sur IPFS (facture, constat, avancement) ; les investisseurs votent au prorata de leurs parts ERC-1155 (quorum + majorité) pour libérer le paiement.

**Pourquoi c'est intéressant :**
- Résout le problème de **confiance** de l'Idée 1 : le smart contract contrôle non seulement la levée de fonds, mais aussi l'exécution progressive du projet.
- Aligne les incitations entre le porteur et les investisseurs en limitant l'exposition maximale en cas de défaillance.

## Briques avancées et innovations intégrées

Pour aller au-delà d'un simple crowdfunding et modéliser l'ensemble du cycle de vie économique et juridique d'un actif financé par acte notarié, six mécanismes avancés complètent le noyau hybride.

### 1. Distribution de revenus on-chain en temps constant $O(1)$

**Principe :** Une fois le projet financé et en exploitation (par exemple les nuitées du riad transformé en maison d'hôtes), le porteur peut déposer des revenus en ETH dans le contrat (`distributeRevenue()`). Le contrat maintient un compteur cumulatif de dividendes par part (`magnifiedDividendPerShare`, inspiré d'ERC-2222) et un correctif par adresse mis à jour lors de chaque transfert de parts ERC-1155. Chaque détenteur réclame sa quote-part exacte via `claimRevenue()` en temps constant $O(1)$.

**Pourquoi c'est intéressant :**
- **Valeur métier :** Boucle le cycle de vie économique complet. Détenir une part reconnue d'un riad devient économiquement concret (perception de revenus proportionnels).
- **Valeur technique :** Évite toute boucle sur la liste des investisseurs (qui échouerait par dépassement de *block gas limit* dès qu'il y a beaucoup d'investisseurs) et gère proprement les transferts de parts en cours de route sans double réclamation.

### 2. Marché secondaire P2P réglementé (cession de parts notariée)

**Principe :** Un contrat `SecondaryMarket` intégré permet à un investisseur de proposer tout ou partie de ses parts ERC-1155 à la vente à un prix fixé en ETH (*atomic swap* : échange simultané et sans tiers de confiance entre les parts et l'ETH). L'achat n'est accepté par le smart contract que si l'acheteur est `VERIFIED` dans `IdentityRegistry` et signe un avenant EIP-712 référençant le CID de l'acte initial.

**Pourquoi c'est intéressant :**
- **Valeur métier :** L'immobilier et le financement participatif sont traditionnellement illiquides. Ce module permet à un investisseur de sortir avant la fin du projet tout en garantissant la conformité juridique de la cession.
- **Valeur technique :** Démontre concrètement l'utilité de la tokenisation ERC-1155 couplée au KYC on-chain et à la synchronisation des droits aux dividendes.

### 3. Caution du porteur (*Skin-in-the-game*) et procédure de défaut

**Principe :** À la création de la campagne, le porteur immobilise une caution personnelle en ETH (par exemple 5 à 10 % de l'objectif) dans le contrat. Si un jalon expire sans preuve valide ou est rejeté deux fois par les investisseurs, tout investisseur peut ouvrir un litige (`initiateDispute()`). Si une supermajorité d'investisseurs (ou l'arbitrage notarial) confirme la défaillance, la campagne passe en état `EnDefaut` : les tranches non débloquées **ainsi que la caution du porteur** sont reversées au prorata aux investisseurs via *Pull-over-Push*.

**Pourquoi c'est intéressant :**
- **Valeur métier :** Traite le cas critique souvent ignoré par les dApps de crowdfunding : que se passe-t-il si le porteur disparaît après avoir encaissé la première tranche ? La caution crée un coût économique réel à l'abandon (*skin-in-the-game*).
- **Valeur technique :** Introduit une logique de *slashing* (pénalité financière programmable) et de gestion de crise on-chain.

### 4. Collège de notaires (Multisig M-of-N) pour les actes critiques

**Principe :** Plutôt que de confier les privilèges d'administration à une seule adresse Ethereum (point de défaillance unique), les décisions critiques — arbitrage d'un litige en défaut, révocation d'un compte KYC, ratification d'un avenant — requièrent l'approbation de $M$ notaires sur $N$ (par exemple 2 signatures sur 3) via un contrat de proposition/approbation on-chain.

**Pourquoi c'est intéressant :**
- **Valeur métier et juridique :** Réduit le risque de corruption ou de perte de clé privée d'un notaire unique, en cohérence avec la philosophie de décentralisation de la blockchain.
- **Valeur technique :** Met en œuvre un mécanisme multisig natif directement intégré aux rôles `AccessControl`.

### 5. Actes versionnés sur IPFS (chaîne d'avenants immuable)

**Principe :** Un projet réel peut nécessiter des ajustements (nouveau devis travaux, modification du calendrier). Le contrat conserve une liste chaînée d'avenants (`ActAmendment { cid, previousCid, proposer, approvals, ratified }`). Un nouvel avenant déposé sur IPFS ne remplace jamais l'acte initial : il s'y rattache par son hash précédent et n'entre en vigueur qu'après vote majoritaire des investisseurs et validation notariale.

**Pourquoi c'est intéressant :**
- **Valeur métier :** Reflète la réalité notariale (un acte authentique ne s'efface pas, il se complète par avenant daté et signé).
- **Valeur technique :** Crée une piste d'audit documentaire immuable (*audit trail*) combinant chaînage cryptographique on-chain et stockage adressé par contenu sur IPFS.

### 6. Certificat d'acte notarié vérifiable (PDF + page `/verify`)

**Principe :** Depuis l'interface web, un investisseur peut générer un certificat PDF attestant sa participation (identifiant de campagne, adresse, nombre de parts ERC-1155, CID de l'acte, hash de la transaction d'investissement). Le PDF intègre un QR code pointant vers une route publique `/verify` de la dApp, qui interroge directement la blockchain pour vérifier l'authenticité du document et indiquer si l'investisseur détient toujours ses parts (ou s'il les a cédées sur le marché secondaire).

**Pourquoi c'est intéressant :**
- **Valeur métier :** Fait le pont entre la blockchain et le monde administratif/physique avec un document exploitable hors-ligne mais vérifiable instantanément on-chain.
- **Valeur démonstrative :** Offre un livrable concret, lisible et immédiatement compréhensible lors d'une soutenance.

### Priorisation recommandée (v1 vs v2)

Afin de maîtriser la complexité et garantir un code testé et fonctionnel sans dérive de périmètre, l'implémentation est structurée en deux paliers :

| Palier | Composants inclus | Objectif |
| :--- | :--- | :--- |
| **v1 (Socle complet livrable)** | Noyau hybride (`IdentityRegistry`, `CampaignFactory`, `InvestmentCampaign`, `InvestmentShares` ERC-1155, double dossier IPFS chiffré, EIP-712, jalons, anti-réentrance + test d'attaque) + **Distribution de revenus $O(1)$** + **Caution & procédure de défaut** + **Marché secondaire P2P** + **Certificat PDF & `/verify`**. | Livrer une plateforme complète, sécurisée et démontrable de bout en bout. |
| **v2 (Extensions gouvernance avancée)** | **Collège de notaires Multisig M-of-N** + **Chaîne d'avenants IPFS versionnés**. | Renforcer la décentralisation notariale et la traçabilité juridique si le calendrier le permet après validation complète de la v1. |

## Matrice de traçabilité avec le cahier des charges

Le tableau ci-dessous vérifie que chaque exigence factuelle et chaque point ouvert du PDF sont couverts par l'architecture retenue.

| Exigence / Point ouvert du PDF | Source | Réponse dans la plateforme hybride |
| :--- | :--- | :--- |
| Objectif et date limite immuables | Idées 1 et 2 | Variables `immutable` / fixées à la création dans `InvestmentCampaign`. |
| Séquestre ETH + retrait ou remboursement | Idées 1 et 2 | Machine à états stricte + retrait par jalons si succès + `refund()` individuel si échec. |
| Transparence des montants et parts | Idées 1 et 2 | Lectures publiques on-chain + soldes ERC-1155 + historique d'événements indexés. |
| Sécurité / attaque par réentrance | Idée 1 (point ouvert) | CEI + `ReentrancyGuard` + Pull-over-Push + test d'attaque `ReentrancyAttacker.sol`. |
| Confiance post-collecte | Idée 1 (point ouvert) | Jalons avec preuves IPFS et vote pondéré + caution porteur + procédure de défaut. |
| Dossier sur IPFS + vérification du CID | Idée 2 | Double dossier IPFS (Kubo local), CID ancré on-chain, vérification client et signature EIP-712. |
| Parts reconnues du projet | Idée 2 | Jetons ERC-1155 KYC-gated + dividendes on-chain $O(1)$ + marché secondaire + certificat PDF. |
| Identité des signataires | Idée 2 (point ouvert) | `IdentityRegistry` (KYC on-chain par hash salé + rôles + signatures EIP-712). |
| Confidentialité du dossier IPFS | Idée 2 (point ouvert) | Chiffrement client AES-256-GCM + distribution de clé par chiffrement asymétrique aux comptes `VERIFIED`. |

## Pile technique, contraintes et risques

Les choix techniques ci-dessous privilégient la reproductibilité locale (fonctionnement complet hors-ligne en soutenance) et la testabilité automatisée.

### Pile technique retenue

| Couche | Technologie retenue | Justification |
| :--- | :--- | :--- |
| **Blockchain locale & tests** | **Hardhat** (TypeScript, Chai/Mocha) | Nœud local intégré, compilation Solidity, tests unitaires et d'attaque automatisés, manipulation native de l'horloge (`time.increaseTo`, `evm_increaseTime`). |
| **Contrats intelligents** | **Solidity `^0.8.24` + OpenZeppelin Contracts v5** | Protection native contre les overflows, implémentations auditées (`AccessControl`, `ERC1155`, `ReentrancyGuard`, `EIP712`, `ECDSA`). |
| **Stockage décentralisé** | **Pinata Cloud IPFS** (principal) / **IPFS Kubo local** (repli optionnel) | Épinglage adressé par contenu (`CIDv1`) accessible publiquement (pour la vérification `/verify` hors session) tout en conservant un repli local hors-ligne. |
| **Chiffrement client** | **Web Crypto API** (AES-256-GCM + RSA-OAEP / ECDH) | Standard natif du navigateur, aucune dépendance cryptographique lourde ou non auditée. |
| **Interface web** | **React 18 + TypeScript + Vite + web3.js v4** | Intégration directe MetaMask (EIP-1193), lecture RPC sans portefeuille (`/verify`) et décodage dynamique des erreurs personnalisées Solidity (tests et scripts Hardhat sous `ethers.js v6` + TypeChain). |
| **Portefeuille** | **MetaMask** | Démonstration réaliste des rôles distincts (Notaire, Porteur, Investisseurs) et des signatures EIP-712. |

### Contraintes pratiques issues du cahier des charges

1. **Simulation du temps** : les dates limites de campagne et de jalons sont testées via `time.increaseTo` dans Hardhat, et un panneau d'administration local dans la dApp permettra d'avancer l'horloge du nœud local pendant la soutenance.
2. **Version EVM (`shanghai`)** : bien que Hardhat soit privilégié, la configuration du compilateur Solidity fixera `evmVersion: "shanghai"` afin de rester compatible même si le projet est exécuté sur Ganache (évite les erreurs `invalid opcode`).
3. **Configuration CORS pour Kubo local** : un script d'initialisation configurera explicitement `API.HTTPHeaders.Access-Control-Allow-Origin` sur le nœud Kubo local pour autoriser les requêtes depuis l'interface Vite (`http://localhost:5173`).

### Risques principaux et parades

- **Complexité de la gestion des clés de chiffrement côté client** : si un utilisateur perd sa clé privée de chiffrement locale (stockée dans le navigateur), il perd l'accès au déchiffrement des dossiers. *Parade :* proposer l'export/import de clé ou une dérivation déterministe signée dans MetaMask pour la démo, et documenter clairement cette limite.
- **Synchronisation des dividendes ERC-1155 lors des transferts** : l'algorithme ERC-2222 exige des tests unitaires poussés sur les transferts partiels avant et après `distributeRevenue()`. *Parade :* couvrir systématiquement les cas limites (transfert total, partiel, multi-distributions, arrondis) dans la suite Hardhat.
- **Surcharge de périmètre** : respecter strictement le découpage **v1 / v2** afin d'avoir un produit 100 % testé avant d'ajouter les extensions v2.

## Prochaines étapes

Une fois cette analyse validée, la suite du projet s'organise en trois phases :

1. **Conception technique (`docs/architecture.md`)** : spécification détaillée de chaque contrat (structures de données, fonctions, événements, modificateurs), diagrammes de séquence (onboarding KYC, création + chiffrement IPFS, investissement EIP-712, jalon, dividende, marché secondaire) et arborescence du dépôt.
2. **Développement et tests des smart contracts** : implémentation Hardhat, suite de tests unitaires, tests d'intégration et preuve d'échec de l'attaque par réentrance.
3. **Développement de la dApp et intégration IPFS** : interface multi-rôles React/TypeScript, chiffrement/déchiffrement client avec Kubo, génération du certificat PDF et route `/verify`.

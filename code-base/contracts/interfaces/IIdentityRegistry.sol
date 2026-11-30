// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IIdentityRegistry
 * @notice Interface for the protocol's KYC identity registry, role management, and encryption public keys.
 */
interface IIdentityRegistry {
    enum KycStatus {
        NONE,
        PENDING,
        VERIFIED,
        SUSPENDED,
        REVOKED
    }

    struct IdentityRecord {
        KycStatus status;
        uint8 roleMask;
        uint64 verifiedAt;
        address verifiedBy;
        bytes32 saltedIdentityHash;
        bytes encryptionPublicKey;
    }

    event IdentityRequested(address indexed account, bytes encryptionPubKey);
    event IdentityVerified(
        address indexed account,
        bytes32 indexed saltedHash,
        uint8 roleMask,
        address indexed verifiedBy
    );
    event IdentityStatusChanged(
        address indexed account,
        KycStatus newStatus,
        string reason,
        address indexed changedBy
    );
    event IdentityRevoked(address indexed account, string reason, address indexed revokedBy);
    event EncryptionKeyUpdated(address indexed account, bytes newPubKey);

    error ZeroAddress();
    error InvalidPublicKeyLength(uint256 length);
    error IdentityLocked(KycStatus currentStatus);
    error EmptyIdentityHash();
    error InvalidRoleMask(uint8 roleMask);
    error DuplicateIdentityHash(bytes32 saltedHash, address existingAccount);
    error MissingEncryptionKey();
    error InvalidKycTransition(KycStatus currentStatus, KycStatus targetStatus);

    function submitIdentityRequest(bytes calldata encryptionPubKey) external;

    function verifyIdentity(
        address account,
        bytes32 saltedHash,
        uint8 roleMask,
        bytes calldata pubKeyIfEmpty
    ) external;

    function suspendIdentity(address account, string calldata reason) external;

    function reactivateIdentity(address account) external;

    function revokeIdentity(address account, string calldata reason) external;

    function updateEncryptionPublicKey(bytes calldata newPubKey) external;

    function isVerified(address account) external view returns (bool);

    function isAuthorizedInvestor(address account) external view returns (bool);

    function isAuthorizedIssuer(address account) external view returns (bool);

    function isNotary(address account) external view returns (bool);

    function getIdentity(address account) external view returns (IdentityRecord memory);

    function getWalletBySaltedHash(bytes32 saltedHash) external view returns (address);
}

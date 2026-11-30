// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IIdentityRegistry} from "../interfaces/IIdentityRegistry.sol";

/**
 * @title IdentityRegistry
 * @notice Source of truth for KYC status, salted identity hash uniqueness, protocol roles,
 *         and asymmetric encryption public keys (RSA-OAEP-2048 SPKI DER).
 */
contract IdentityRegistry is AccessControl, IIdentityRegistry {
    bytes32 public constant NOTARY_ROLE = keccak256("NOTARY_ROLE");
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant INVESTOR_ROLE = keccak256("INVESTOR_ROLE");

    uint8 public constant ROLE_MASK_INVESTOR = 1 << 0; // 0x01
    uint8 public constant ROLE_MASK_ISSUER = 1 << 1;   // 0x02
    uint8 private constant VALID_ROLE_MASK = ROLE_MASK_INVESTOR | ROLE_MASK_ISSUER;

    uint256 public constant MIN_PUBLIC_KEY_LENGTH = 160;

    mapping(address => IdentityRecord) private _identities;
    mapping(bytes32 => address) private _hashToWallet;

    constructor(address initialAdmin) {
        if (initialAdmin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
        _grantRole(NOTARY_ROLE, initialAdmin);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function submitIdentityRequest(bytes calldata encryptionPubKey) external override {
        if (encryptionPubKey.length < MIN_PUBLIC_KEY_LENGTH) {
            revert InvalidPublicKeyLength(encryptionPubKey.length);
        }

        IdentityRecord storage record = _identities[msg.sender];
        if (record.status != KycStatus.NONE && record.status != KycStatus.PENDING) {
            revert IdentityLocked(record.status);
        }

        record.status = KycStatus.PENDING;
        record.encryptionPublicKey = encryptionPubKey;

        emit IdentityRequested(msg.sender, encryptionPubKey);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function verifyIdentity(
        address account,
        bytes32 saltedHash,
        uint8 roleMask,
        bytes calldata pubKeyIfEmpty
    ) external override onlyRole(NOTARY_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        if (saltedHash == bytes32(0)) revert EmptyIdentityHash();
        if (roleMask == 0 || (roleMask & ~VALID_ROLE_MASK) != 0) {
            revert InvalidRoleMask(roleMask);
        }

        IdentityRecord storage record = _identities[account];
        if (record.status == KycStatus.SUSPENDED || record.status == KycStatus.REVOKED) {
            revert InvalidKycTransition(record.status, KycStatus.VERIFIED);
        }

        address existingWallet = _hashToWallet[saltedHash];
        if (existingWallet != address(0) && existingWallet != account) {
            revert DuplicateIdentityHash(saltedHash, existingWallet);
        }

        if (pubKeyIfEmpty.length > 0) {
            if (pubKeyIfEmpty.length < MIN_PUBLIC_KEY_LENGTH) {
                revert InvalidPublicKeyLength(pubKeyIfEmpty.length);
            }
            record.encryptionPublicKey = pubKeyIfEmpty;
        } else if (record.encryptionPublicKey.length < MIN_PUBLIC_KEY_LENGTH) {
            revert MissingEncryptionKey();
        }

        if (record.saltedIdentityHash != bytes32(0) && record.saltedIdentityHash != saltedHash) {
            delete _hashToWallet[record.saltedIdentityHash];
        }

        record.status = KycStatus.VERIFIED;
        record.roleMask = roleMask;
        record.verifiedAt = uint64(block.timestamp);
        record.verifiedBy = msg.sender;
        record.saltedIdentityHash = saltedHash;
        _hashToWallet[saltedHash] = account;

        if ((roleMask & ROLE_MASK_INVESTOR) != 0) {
            _grantRole(INVESTOR_ROLE, account);
        } else {
            _revokeRole(INVESTOR_ROLE, account);
        }

        if ((roleMask & ROLE_MASK_ISSUER) != 0) {
            _grantRole(ISSUER_ROLE, account);
        } else {
            _revokeRole(ISSUER_ROLE, account);
        }

        emit IdentityVerified(account, saltedHash, roleMask, msg.sender);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function suspendIdentity(
        address account,
        string calldata reason
    ) external override onlyRole(NOTARY_ROLE) {
        IdentityRecord storage record = _identities[account];
        if (record.status != KycStatus.VERIFIED) {
            revert InvalidKycTransition(record.status, KycStatus.SUSPENDED);
        }

        record.status = KycStatus.SUSPENDED;
        emit IdentityStatusChanged(account, KycStatus.SUSPENDED, reason, msg.sender);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function reactivateIdentity(address account) external override onlyRole(NOTARY_ROLE) {
        IdentityRecord storage record = _identities[account];
        if (record.status != KycStatus.SUSPENDED) {
            revert InvalidKycTransition(record.status, KycStatus.VERIFIED);
        }

        record.status = KycStatus.VERIFIED;
        emit IdentityStatusChanged(account, KycStatus.VERIFIED, "", msg.sender);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function revokeIdentity(
        address account,
        string calldata reason
    ) external override onlyRole(NOTARY_ROLE) {
        IdentityRecord storage record = _identities[account];
        if (record.status == KycStatus.NONE || record.status == KycStatus.REVOKED) {
            revert InvalidKycTransition(record.status, KycStatus.REVOKED);
        }

        if (record.saltedIdentityHash != bytes32(0)) {
            delete _hashToWallet[record.saltedIdentityHash];
        }

        record.status = KycStatus.REVOKED;
        record.roleMask = 0;

        _revokeRole(ISSUER_ROLE, account);
        _revokeRole(INVESTOR_ROLE, account);

        emit IdentityRevoked(account, reason, msg.sender);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function updateEncryptionPublicKey(bytes calldata newPubKey) external override {
        if (newPubKey.length < MIN_PUBLIC_KEY_LENGTH) {
            revert InvalidPublicKeyLength(newPubKey.length);
        }

        IdentityRecord storage record = _identities[msg.sender];
        if (record.status != KycStatus.PENDING && record.status != KycStatus.VERIFIED) {
            revert IdentityLocked(record.status);
        }

        record.encryptionPublicKey = newPubKey;
        emit EncryptionKeyUpdated(msg.sender, newPubKey);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function isVerified(address account) public view override returns (bool) {
        return _identities[account].status == KycStatus.VERIFIED;
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function isAuthorizedInvestor(address account) external view override returns (bool) {
        return isVerified(account) && hasRole(INVESTOR_ROLE, account);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function isAuthorizedIssuer(address account) external view override returns (bool) {
        return isVerified(account) && hasRole(ISSUER_ROLE, account);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function isNotary(address account) external view override returns (bool) {
        return hasRole(NOTARY_ROLE, account);
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function getIdentity(address account) external view override returns (IdentityRecord memory) {
        return _identities[account];
    }

    /**
     * @inheritdoc IIdentityRegistry
     */
    function getWalletBySaltedHash(bytes32 saltedHash) external view override returns (address) {
        return _hashToWallet[saltedHash];
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {ERC1155Supply} from "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Supply.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IIdentityRegistry} from "../interfaces/IIdentityRegistry.sol";
import {IInvestmentCampaign} from "../interfaces/IInvestmentCampaign.sol";
import {IInvestmentShares} from "../interfaces/IInvestmentShares.sol";

/**
 * @title InvestmentShares
 * @notice Singleton KYC-gated ERC-1155 contract representing fungible shares per campaignId.
 *         Enforces KYC verification, active-vote transfer locks, default transfer freeze,
 *         and ERC-2222 dividend correction synchronization in `_update`.
 */
contract InvestmentShares is ERC1155Supply, AccessControl, IInvestmentShares {
    IIdentityRegistry public immutable identityRegistry;
    address public override factoryAddress;

    mapping(uint256 => address) public override campaignByTokenId;

    constructor(
        string memory uri_,
        address identityRegistry_,
        address initialAdmin
    ) ERC1155(uri_) {
        if (identityRegistry_ == address(0) || initialAdmin == address(0)) {
            revert ZeroAddress();
        }
        identityRegistry = IIdentityRegistry(identityRegistry_);
        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
    }

    /**
     * @inheritdoc IInvestmentShares
     */
    function setFactory(address newFactory) external override onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newFactory == address(0)) revert ZeroAddress();
        factoryAddress = newFactory;
        emit FactoryUpdated(newFactory);
    }

    /**
     * @inheritdoc IInvestmentShares
     */
    function registerCampaignToken(uint256 campaignId, address campaignAddr) external override {
        if (msg.sender != factoryAddress) revert OnlyFactory();
        if (campaignAddr == address(0)) revert ZeroAddress();
        if (campaignByTokenId[campaignId] != address(0)) {
            revert CampaignAlreadyRegistered(campaignId);
        }

        campaignByTokenId[campaignId] = campaignAddr;
        emit CampaignTokenRegistered(campaignId, campaignAddr);
    }

    /**
     * @inheritdoc IInvestmentShares
     */
    function mintBatchFromCampaign(
        address to,
        uint256 campaignId,
        uint256 amount
    ) external override {
        address campaignAddr = campaignByTokenId[campaignId];
        if (campaignAddr == address(0) || msg.sender != campaignAddr) {
            revert OnlyCampaignContract(campaignId);
        }
        _mint(to, campaignId, amount, "");
    }

    /**
     * @inheritdoc IInvestmentShares
     */
    function burnFromCampaign(
        address from,
        uint256 campaignId,
        uint256 amount
    ) external override {
        address campaignAddr = campaignByTokenId[campaignId];
        if (campaignAddr == address(0) || msg.sender != campaignAddr) {
            revert OnlyCampaignContract(campaignId);
        }
        _burn(from, campaignId, amount);
    }

    /**
     * @inheritdoc IInvestmentShares
     */
    function totalSupply(uint256 id) public view override(ERC1155Supply, IInvestmentShares) returns (uint256) {
        return super.totalSupply(id);
    }

    /**
     * @dev Enforces KYC gating, vote transfer locks, default transfer freeze,
     *      and ERC-2222 dividend correction synchronization prior to balance mutation.
     */
    function _update(
        address from,
        address to,
        uint256[] memory ids,
        uint256[] memory values
    ) internal override(ERC1155Supply) {
        if (to != address(0)) {
            if (!identityRegistry.isVerified(to)) {
                revert RecipientNotKycVerified(to);
            }
        }

        if (from != address(0) && to != address(0)) {
            if (!identityRegistry.isVerified(from)) {
                revert SenderNotKycVerified(from);
            }
        }

        for (uint256 i = 0; i < ids.length; ++i) {
            uint256 campaignId = ids[i];
            address campaignAddr = campaignByTokenId[campaignId];
            if (campaignAddr == address(0)) {
                revert UnknownCampaignToken(campaignId);
            }

            IInvestmentCampaign campaign = IInvestmentCampaign(campaignAddr);

            if (from != address(0) && to != address(0)) {
                uint64 lockUntil = campaign.voteTransferLockUntil(from);
                if (block.timestamp < lockUntil) {
                    revert SharesLockedDuringActiveVote(from, lockUntil);
                }
                if (campaign.isDefaulted()) {
                    revert TransfersDisabledInDefault(campaignId);
                }
            }

            campaign.onSharesTransfer(from, to, values[i]);
        }

        super._update(from, to, ids, values);
    }

    function supportsInterface(
        bytes4 interfaceId
    ) public view override(ERC1155, AccessControl, IERC165) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}

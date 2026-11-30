// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";

/**
 * @title IInvestmentShares
 * @notice Interface for the singleton KYC-gated ERC-1155 shares contract with ERC-2222 dividend hooks.
 */
interface IInvestmentShares is IERC1155 {
    event FactoryUpdated(address indexed newFactory);
    event CampaignTokenRegistered(uint256 indexed campaignId, address indexed campaignAddr);

    error ZeroAddress();
    error OnlyFactory();
    error OnlyCampaignContract(uint256 campaignId);
    error CampaignAlreadyRegistered(uint256 campaignId);
    error UnknownCampaignToken(uint256 campaignId);
    error RecipientNotKycVerified(address recipient);
    error SenderNotKycVerified(address sender);
    error SharesLockedDuringActiveVote(address account, uint64 lockUntil);
    error TransfersDisabledInDefault(uint256 campaignId);

    function factoryAddress() external view returns (address);

    function campaignByTokenId(uint256 campaignId) external view returns (address);

    function totalSupply(uint256 id) external view returns (uint256);

    function setFactory(address newFactory) external;

    function registerCampaignToken(uint256 campaignId, address campaignAddr) external;

    function mintBatchFromCampaign(address to, uint256 campaignId, uint256 amount) external;

    function burnFromCampaign(address from, uint256 campaignId, uint256 amount) external;
}

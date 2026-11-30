// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IIdentityRegistry} from "../interfaces/IIdentityRegistry.sol";
import {IInvestmentCampaign} from "../interfaces/IInvestmentCampaign.sol";
import {IInvestmentShares} from "../interfaces/IInvestmentShares.sol";
import {InvestmentCampaign} from "./InvestmentCampaign.sol";
import {SecondaryMarket} from "./SecondaryMarket.sol";

/**
 * @title CampaignFactory
 * @notice Factory deploying financially isolated InvestmentCampaign instances,
 *         enforcing financial grid invariants, minimum issuer deposit, and milestone BPS sums,
 *         and registering each campaign on InvestmentShares and SecondaryMarket.
 */
contract CampaignFactory {
    uint16 public constant MIN_ISSUER_DEPOSIT_BPS = 500;
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint8 public constant MAX_MILESTONES = 10;

    IIdentityRegistry public immutable identityRegistry;
    IInvestmentShares public immutable investmentShares;
    SecondaryMarket public immutable secondaryMarket;

    address[] private _allCampaigns;
    mapping(address => address[]) private _campaignsByIssuer;
    mapping(address => bool) public isRegisteredCampaign;
    mapping(uint256 => address) public campaignById;

    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed campaignAddress,
        address indexed issuer,
        uint256 fundingGoal,
        uint64 deadline,
        string legalDocCid
    );

    error ZeroAddress();
    error UnauthorizedIssuer();
    error InvalidDesignatedNotary();
    error InvalidFinancialGrid();
    error InsufficientIssuerDeposit();
    error InvalidCampaignMetadata();
    error InvalidMilestoneCount();
    error InvalidMilestoneBpsSum();
    error NonMonotonicMilestoneDeadlines();

    constructor(
        address identityRegistry_,
        address investmentShares_,
        address secondaryMarket_
    ) {
        if (
            identityRegistry_ == address(0) ||
            investmentShares_ == address(0) ||
            secondaryMarket_ == address(0)
        ) {
            revert ZeroAddress();
        }
        identityRegistry = IIdentityRegistry(identityRegistry_);
        investmentShares = IInvestmentShares(investmentShares_);
        secondaryMarket = SecondaryMarket(secondaryMarket_);
    }

    function createCampaign(
        IInvestmentCampaign.CampaignParams calldata params,
        IInvestmentCampaign.MilestoneInput[] calldata milestones
    ) external payable returns (address campaignAddress) {
        if (!identityRegistry.isAuthorizedIssuer(msg.sender)) revert UnauthorizedIssuer();
        if (
            params.designatedNotary == address(0) ||
            !identityRegistry.isNotary(params.designatedNotary)
        ) {
            revert InvalidDesignatedNotary();
        }
        if (
            params.fundingGoal == 0 ||
            params.hardCap < params.fundingGoal ||
            params.sharePrice == 0 ||
            params.fundingGoal % params.sharePrice != 0 ||
            params.hardCap % params.sharePrice != 0
        ) {
            revert InvalidFinancialGrid();
        }

        if (msg.value < (params.fundingGoal * MIN_ISSUER_DEPOSIT_BPS) / BPS_DENOMINATOR) {
            revert InsufficientIssuerDeposit();
        }
        if (
            params.deadline <= block.timestamp ||
            params.milestoneVotePeriod == 0 ||
            bytes(params.legalDocCid).length == 0
        ) {
            revert InvalidCampaignMetadata();
        }

        uint256 mCount = milestones.length;
        if (mCount == 0 || mCount > MAX_MILESTONES) revert InvalidMilestoneCount();

        uint256 bpsSum = 0;
        uint64 prevDeadline = params.deadline;
        for (uint256 i = 0; i < mCount; ++i) {
            if (milestones[i].percentageBps == 0) revert InvalidMilestoneBpsSum();
            if (milestones[i].deadline <= prevDeadline) revert NonMonotonicMilestoneDeadlines();
            bpsSum += milestones[i].percentageBps;
            prevDeadline = milestones[i].deadline;
        }
        if (bpsSum != BPS_DENOMINATOR) revert InvalidMilestoneBpsSum();

        uint256 campaignId = _allCampaigns.length + 1;
        InvestmentCampaign campaign = new InvestmentCampaign{value: msg.value}(
            campaignId,
            msg.sender,
            address(identityRegistry),
            address(investmentShares),
            params,
            milestones
        );

        campaignAddress = address(campaign);
        _allCampaigns.push(campaignAddress);
        _campaignsByIssuer[msg.sender].push(campaignAddress);
        isRegisteredCampaign[campaignAddress] = true;
        campaignById[campaignId] = campaignAddress;

        investmentShares.registerCampaignToken(campaignId, campaignAddress);
        secondaryMarket.registerCampaign(campaignId, campaignAddress);

        emit CampaignCreated(
            campaignId,
            campaignAddress,
            msg.sender,
            params.fundingGoal,
            params.deadline,
            params.legalDocCid
        );
    }

    function getCampaignsCount() external view returns (uint256) {
        return _allCampaigns.length;
    }

    function getCampaignsPaginated(
        uint256 offset,
        uint256 limit
    ) external view returns (address[] memory page) {
        uint256 total = _allCampaigns.length;
        if (offset >= total || limit == 0) return new address[](0);

        uint256 end = offset + limit;
        if (end > total) end = total;

        uint256 size = end - offset;
        page = new address[](size);
        for (uint256 i = 0; i < size; ++i) {
            page[i] = _allCampaigns[offset + i];
        }
    }

    function getCampaignsByIssuer(address issuerAddr) external view returns (address[] memory) {
        return _campaignsByIssuer[issuerAddr];
    }
}

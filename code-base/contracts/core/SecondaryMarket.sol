// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IIdentityRegistry} from "../interfaces/IIdentityRegistry.sol";
import {IInvestmentCampaign} from "../interfaces/IInvestmentCampaign.sol";
import {IInvestmentShares} from "../interfaces/IInvestmentShares.sol";

/**
 * @title SecondaryMarket
 * @notice Regulated P2P atomic swap for ERC-1155 investment shares with EIP-712 buyer
 *         transfer-agreement consent, KYC enforcement, and Pull-over-Push seller proceeds.
 */
contract SecondaryMarket is EIP712, Nonces, ReentrancyGuard, AccessControl {
    bytes32 public constant SHARE_TRANSFER_AGREEMENT_TYPEHASH = keccak256(
        "ShareTransferAgreement(uint256 listingId,uint256 campaignId,address seller,address buyer,uint256 shareAmount,uint256 totalPriceWei,string legalDocCid,uint256 nonce,uint256 deadline)"
    );

    struct Listing {
        uint256 listingId;
        uint256 campaignId;
        address seller;
        uint256 shareAmount;
        uint256 totalPriceWei;
        bool active;
    }

    IIdentityRegistry public immutable identityRegistry;
    IInvestmentShares public immutable investmentShares;

    address public factoryAddress;
    uint256 public nextListingId = 1;

    mapping(uint256 => Listing) public listings;
    mapping(uint256 => address) public campaignById;
    mapping(address => uint256) public pendingSellerProceeds;

    event FactoryUpdated(address indexed newFactory);
    event CampaignRegistered(uint256 indexed campaignId, address indexed campaignAddr);
    event ListingCreated(
        uint256 indexed listingId,
        uint256 indexed campaignId,
        address indexed seller,
        uint256 shareAmount,
        uint256 totalPriceWei
    );
    event ListingCancelled(uint256 indexed listingId, address indexed seller);
    event SharesPurchased(
        uint256 indexed listingId,
        uint256 indexed campaignId,
        address indexed seller,
        address buyer,
        uint256 shareAmount,
        uint256 totalPriceWei,
        uint256 nonce
    );
    event ProceedsWithdrawn(address indexed seller, uint256 amountWei);

    error ZeroAddress();
    error OnlyFactory();
    error CampaignAlreadyRegistered(uint256 campaignId);
    error UnknownCampaign(uint256 campaignId);
    error SellerNotVerified(address seller);
    error BuyerNotAuthorized(address buyer);
    error InvalidListingParams();
    error CampaignNotTradable(IInvestmentCampaign.CampaignState state);
    error InsufficientShares(uint256 available, uint256 required);
    error MarketNotApproved();
    error SharesLockedDuringActiveVote(address account, uint64 lockUntil);
    error ListingNotActive(uint256 listingId);
    error OnlySeller();
    error CannotBuyOwnListing();
    error SignatureExpired();
    error IncorrectPaymentAmount(uint256 sent, uint256 expected);
    error InvalidEip712Signature();
    error NothingToWithdraw();
    error EthTransferFailed();

    constructor(
        address identityRegistry_,
        address investmentShares_,
        address initialAdmin
    ) EIP712("NotarizedCrowdfundingSecondaryMarket", "1") {
        if (
            identityRegistry_ == address(0) ||
            investmentShares_ == address(0) ||
            initialAdmin == address(0)
        ) {
            revert ZeroAddress();
        }

        identityRegistry = IIdentityRegistry(identityRegistry_);
        investmentShares = IInvestmentShares(investmentShares_);
        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
    }

    function setFactory(address newFactory) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newFactory == address(0)) revert ZeroAddress();
        factoryAddress = newFactory;
        emit FactoryUpdated(newFactory);
    }

    function registerCampaign(uint256 campaignId, address campaignAddr) external {
        if (msg.sender != factoryAddress) revert OnlyFactory();
        if (campaignAddr == address(0)) revert ZeroAddress();
        if (campaignById[campaignId] != address(0)) {
            revert CampaignAlreadyRegistered(campaignId);
        }

        campaignById[campaignId] = campaignAddr;
        emit CampaignRegistered(campaignId, campaignAddr);
    }

    function createListing(
        uint256 campaignId,
        uint256 shareAmount,
        uint256 totalPriceWei
    ) external returns (uint256 listingId) {
        if (!identityRegistry.isVerified(msg.sender)) {
            revert SellerNotVerified(msg.sender);
        }
        if (shareAmount == 0 || totalPriceWei == 0) {
            revert InvalidListingParams();
        }

        address campaignAddr = _resolveCampaign(campaignId);
        IInvestmentCampaign campaign = IInvestmentCampaign(campaignAddr);
        _requireTradableState(campaign.state());

        uint256 sellerBalance = investmentShares.balanceOf(msg.sender, campaignId);
        if (sellerBalance < shareAmount) {
            revert InsufficientShares(sellerBalance, shareAmount);
        }
        if (!investmentShares.isApprovedForAll(msg.sender, address(this))) {
            revert MarketNotApproved();
        }

        uint64 lockUntil = campaign.voteTransferLockUntil(msg.sender);
        if (block.timestamp < lockUntil) {
            revert SharesLockedDuringActiveVote(msg.sender, lockUntil);
        }

        listingId = nextListingId++;
        listings[listingId] = Listing({
            listingId: listingId,
            campaignId: campaignId,
            seller: msg.sender,
            shareAmount: shareAmount,
            totalPriceWei: totalPriceWei,
            active: true
        });

        emit ListingCreated(listingId, campaignId, msg.sender, shareAmount, totalPriceWei);
    }

    function cancelListing(uint256 listingId) external {
        Listing storage listing = listings[listingId];
        if (!listing.active) revert ListingNotActive(listingId);
        if (listing.seller != msg.sender) revert OnlySeller();

        listing.active = false;
        emit ListingCancelled(listingId, msg.sender);
    }

    function buyShares(
        uint256 listingId,
        uint256 sigDeadline,
        bytes calldata buyerSignature
    ) external payable nonReentrant {
        Listing storage listing = listings[listingId];
        if (!listing.active) revert ListingNotActive(listingId);
        if (msg.sender == listing.seller) revert CannotBuyOwnListing();
        if (block.timestamp > sigDeadline) revert SignatureExpired();
        if (msg.value != listing.totalPriceWei) {
            revert IncorrectPaymentAmount(msg.value, listing.totalPriceWei);
        }
        if (!identityRegistry.isAuthorizedInvestor(msg.sender)) {
            revert BuyerNotAuthorized(msg.sender);
        }
        if (!identityRegistry.isVerified(listing.seller)) {
            revert SellerNotVerified(listing.seller);
        }
        if (!investmentShares.isApprovedForAll(listing.seller, address(this))) {
            revert MarketNotApproved();
        }

        address campaignAddr = _resolveCampaign(listing.campaignId);
        IInvestmentCampaign campaign = IInvestmentCampaign(campaignAddr);
        _requireTradableState(campaign.state());

        string memory legalDocCid = campaign.legalDocCid();
        uint256 currentNonce = _useNonce(msg.sender);

        _verifyBuyerConsent(
            listing,
            msg.sender,
            legalDocCid,
            currentNonce,
            sigDeadline,
            buyerSignature
        );

        // Effects before interactions (CEI)
        listing.active = false;
        pendingSellerProceeds[listing.seller] += msg.value;

        // Atomic share delivery (triggers KYC + vote lock + ERC-2222 sync in InvestmentShares._update)
        investmentShares.safeTransferFrom(
            listing.seller,
            msg.sender,
            listing.campaignId,
            listing.shareAmount,
            ""
        );

        emit SharesPurchased(
            listingId,
            listing.campaignId,
            listing.seller,
            msg.sender,
            listing.shareAmount,
            listing.totalPriceWei,
            currentNonce
        );
    }

    function withdrawProceeds() external nonReentrant {
        uint256 amount = pendingSellerProceeds[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        pendingSellerProceeds[msg.sender] = 0;
        emit ProceedsWithdrawn(msg.sender, amount);

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert EthTransferFailed();
    }

    function getListing(uint256 listingId) external view returns (Listing memory) {
        return listings[listingId];
    }

    function _resolveCampaign(uint256 campaignId) internal view returns (address campaignAddr) {
        campaignAddr = campaignById[campaignId];
        if (campaignAddr == address(0)) {
            campaignAddr = investmentShares.campaignByTokenId(campaignId);
        }
        if (campaignAddr == address(0)) {
            revert UnknownCampaign(campaignId);
        }
    }

    function _requireTradableState(IInvestmentCampaign.CampaignState currentState) internal pure {
        if (
            currentState != IInvestmentCampaign.CampaignState.EnExecution &&
            currentState != IInvestmentCampaign.CampaignState.Cloturee
        ) {
            revert CampaignNotTradable(currentState);
        }
    }

    function _verifyBuyerConsent(
        Listing storage listing,
        address buyer,
        string memory legalDocCid,
        uint256 currentNonce,
        uint256 sigDeadline,
        bytes calldata buyerSignature
    ) internal view {
        bytes32 structHash = keccak256(
            abi.encode(
                SHARE_TRANSFER_AGREEMENT_TYPEHASH,
                listing.listingId,
                listing.campaignId,
                listing.seller,
                buyer,
                listing.shareAmount,
                listing.totalPriceWei,
                keccak256(bytes(legalDocCid)),
                currentNonce,
                sigDeadline
            )
        );
        if (!_verifySignature(buyer, _hashTypedDataV4(structHash), buyerSignature)) {
            revert InvalidEip712Signature();
        }
    }

    function _verifySignature(
        address signer,
        bytes32 digest,
        bytes calldata signature
    ) internal view returns (bool) {
        if (signer.code.length == 0) {
            (address recovered, ECDSA.RecoverError err, ) = ECDSA.tryRecover(digest, signature);
            return err == ECDSA.RecoverError.NoError && recovered == signer;
        }
        try IERC1271(signer).isValidSignature(digest, signature) returns (bytes4 magicValue) {
            return magicValue == IERC1271.isValidSignature.selector;
        } catch {
            return false;
        }
    }
}

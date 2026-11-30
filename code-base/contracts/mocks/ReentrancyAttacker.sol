// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC1155Receiver} from "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

interface ITargetCampaign {
    function invest(string calldata cid, uint256 deadline, bytes calldata sig) external payable;
    function refund() external;
    function claimRevenue() external returns (uint256);
    function claimDefaultRefund() external;
}

interface ITargetSecondaryMarket {
    function createListing(
        uint256 campaignId,
        uint256 shareAmount,
        uint256 totalPriceWei
    ) external returns (uint256);
    function buyShares(uint256 listingId, uint256 sigDeadline, bytes calldata buyerSignature) external payable;
    function withdrawProceeds() external;
}

interface ITargetIdentityRegistry {
    function submitIdentityRequest(bytes calldata encryptionPubKey) external;
}

/**
 * @title ReentrancyAttacker
 * @notice Offensive test harness attempting reentrancy across refund, claimRevenue,
 *         claimDefaultRefund, SecondaryMarket.withdrawProceeds, and ERC-1155 receiver callbacks.
 *         Implements ERC-1271 so it can participate as a verified smart contract investor in tests.
 */
contract ReentrancyAttacker is IERC1155Receiver, IERC1271 {
    enum AttackVector {
        NONE,
        REENTER_REFUND,
        REENTER_CLAIM_REVENUE,
        REENTER_DEFAULT_REFUND,
        REENTER_WITHDRAW_PROCEEDS,
        REENTER_ON_ERC1155_CLAIM_REVENUE
    }

    address public immutable owner;
    ITargetCampaign public immutable campaignTarget;
    ITargetSecondaryMarket public market;

    AttackVector public activeVector;
    uint256 public reentryAttempts;

    error OnlyOwner();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    constructor(address targetCampaign) {
        owner = msg.sender;
        campaignTarget = ITargetCampaign(targetCampaign);
    }

    function setTargetMarket(address targetMarket) external onlyOwner {
        market = ITargetSecondaryMarket(targetMarket);
    }

    function setAttackVector(AttackVector vector) external onlyOwner {
        activeVector = vector;
        reentryAttempts = 0;
    }

    function submitKycRequest(address registry, bytes calldata pubKey) external onlyOwner {
        ITargetIdentityRegistry(registry).submitIdentityRequest(pubKey);
    }

    function investInCampaign(
        string calldata cid,
        uint256 sigDeadline,
        bytes calldata sig
    ) external payable onlyOwner {
        campaignTarget.invest{value: msg.value}(cid, sigDeadline, sig);
    }

    function setApprovalForShares(
        address shares,
        address operator,
        bool approved
    ) external onlyOwner {
        IERC1155(shares).setApprovalForAll(operator, approved);
    }

    function createMarketListing(
        uint256 campaignId,
        uint256 shareAmount,
        uint256 totalPriceWei
    ) external onlyOwner returns (uint256) {
        return market.createListing(campaignId, shareAmount, totalPriceWei);
    }

    function buyMarketShares(
        uint256 listingId,
        uint256 sigDeadline,
        bytes calldata buyerSignature
    ) external payable onlyOwner {
        market.buyShares{value: msg.value}(listingId, sigDeadline, buyerSignature);
    }

    function launchRefundAttack() external onlyOwner {
        activeVector = AttackVector.REENTER_REFUND;
        reentryAttempts = 0;
        campaignTarget.refund();
    }

    function launchRevenueAttack() external onlyOwner {
        activeVector = AttackVector.REENTER_CLAIM_REVENUE;
        reentryAttempts = 0;
        campaignTarget.claimRevenue();
    }

    function launchDefaultRefundAttack() external onlyOwner {
        activeVector = AttackVector.REENTER_DEFAULT_REFUND;
        reentryAttempts = 0;
        campaignTarget.claimDefaultRefund();
    }

    function launchWithdrawProceedsAttack() external onlyOwner {
        activeVector = AttackVector.REENTER_WITHDRAW_PROCEEDS;
        reentryAttempts = 0;
        market.withdrawProceeds();
    }

    receive() external payable {
        if (reentryAttempts < 3) {
            if (activeVector == AttackVector.REENTER_REFUND && address(campaignTarget).balance > 0) {
                reentryAttempts++;
                campaignTarget.refund();
            } else if (
                activeVector == AttackVector.REENTER_CLAIM_REVENUE && address(campaignTarget).balance > 0
            ) {
                reentryAttempts++;
                campaignTarget.claimRevenue();
            } else if (
                activeVector == AttackVector.REENTER_DEFAULT_REFUND && address(campaignTarget).balance > 0
            ) {
                reentryAttempts++;
                campaignTarget.claimDefaultRefund();
            } else if (
                activeVector == AttackVector.REENTER_WITHDRAW_PROCEEDS &&
                address(market).balance > 0
            ) {
                reentryAttempts++;
                market.withdrawProceeds();
            }
        }
    }

    function onERC1155Received(
        address,
        address,
        uint256,
        uint256,
        bytes calldata
    ) external override returns (bytes4) {
        if (
            activeVector == AttackVector.REENTER_CLAIM_REVENUE ||
            activeVector == AttackVector.REENTER_ON_ERC1155_CLAIM_REVENUE
        ) {
            reentryAttempts++;
            campaignTarget.claimRevenue();
        }
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external pure override returns (bytes4) {
        return this.onERC1155BatchReceived.selector;
    }

    function isValidSignature(
        bytes32 hash,
        bytes memory signature
    ) external view override returns (bytes4) {
        (address recovered, ECDSA.RecoverError err, ) = ECDSA.tryRecover(hash, signature);
        if (err == ECDSA.RecoverError.NoError && recovered == owner) {
            return IERC1271.isValidSignature.selector;
        }
        return 0xffffffff;
    }

    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return
            interfaceId == type(IERC1155Receiver).interfaceId ||
            interfaceId == type(IERC165).interfaceId;
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IInvestmentCampaign
 * @notice Interface for isolated notarized investment campaign escrow instances.
 */
interface IInvestmentCampaign {
    enum CampaignState {
        Active,
        Echouee,
        EnExecution,
        EnLitige,
        EnDefaut,
        Cloturee
    }

    enum MilestoneStatus {
        Pending,
        Submitted,
        Approved,
        Rejected,
        Paid,
        Disputed
    }

    struct CampaignParams {
        uint256 fundingGoal;
        uint256 hardCap;
        uint256 sharePrice;
        uint64 deadline;
        uint64 milestoneVotePeriod;
        string legalDocCid;
        string publicMetadataCid;
        bytes issuerWrappedKey;
        bytes notaryWrappedKey;
        address designatedNotary;
    }

    struct MilestoneInput {
        string title;
        uint16 percentageBps;
        uint64 deadline;
    }

    struct Milestone {
        string title;
        uint16 percentageBps;
        uint64 deadline;
        uint64 votingDeadline;
        uint8 rejectionCount;
        uint8 submissionRound;
        MilestoneStatus status;
        string proofCid;
        uint256 votesFor;
        uint256 votesAgainst;
    }

    event DocumentAccessGranted(address indexed investor, address indexed grantedBy);
    event Invested(address indexed investor, uint256 amountWei, uint256 sharesEquivalent, uint256 nonce);
    event CampaignFinalized(CampaignState newState, uint256 totalRaised, uint256 initialTotalShares);
    event InitialSharesClaimed(address indexed investor, uint256 sharesAmount);
    event Refunded(address indexed investor, uint256 amountWei);
    event MilestoneSubmitted(
        uint256 indexed mIndex,
        uint8 submissionRound,
        string proofCid,
        uint64 votingDeadline
    );
    event MilestoneVoted(
        uint256 indexed mIndex,
        uint8 submissionRound,
        address indexed voter,
        bool support,
        uint256 weight
    );
    event MilestoneVoteFinalized(
        uint256 indexed mIndex,
        MilestoneStatus status,
        uint256 votesFor,
        uint256 votesAgainst,
        uint8 rejectionCount
    );
    event MilestoneWithdrawn(uint256 indexed mIndex, address indexed issuer, uint256 amountWei);
    event CampaignCompleted();
    event IssuerDepositReturned(address indexed issuer, uint256 amountWei);
    event DisputeInitiated(uint256 indexed mIndex, address indexed initiatedBy, string reasonCid);
    event DisputeResolved(bool defaultConfirmed, string resolutionCid, uint256 defaultRefundPool);
    event DefaultVoteCast(address indexed voter, uint256 weight, uint256 totalConfirmVotes);
    event DefaultConfirmedByInvestors(uint256 totalConfirmVotes, uint256 defaultRefundPool);
    event DefaultRefundClaimed(address indexed investor, uint256 burnedShares, uint256 payoutWei);
    event RevenueDistributed(address indexed distributor, uint256 amountWei, uint256 newMagnifiedPerShare);
    event RevenueClaimed(address indexed investor, uint256 amountWei);

    error OnlyIssuer();
    error OnlyInvestmentShares();
    error UnauthorizedCaller();
    error UnauthorizedInvestor();
    error NotVerifiedAccount();
    error EmptyWrappedKey();
    error InvalidCampaignState();
    error CampaignExpired();
    error SignatureExpired();
    error InvalidShareMultiple();
    error HardCapExceeded();
    error CidMismatch();
    error InvalidEip712Signature();
    error CampaignStillOpen();
    error NoInitialSharesToClaim();
    error NothingToRefund();
    error EthTransferFailed();
    error InvalidMilestoneIndex();
    error InvalidMilestoneState();
    error MaxRejectionsReached();
    error MilestoneDeadlinePassed();
    error EmptyProofCid();
    error VotingClosed();
    error AlreadyVoted();
    error ZeroVotingPower();
    error VotingStillActive();
    error MilestoneNotApproved();
    error DepositUnavailable();
    error DisputeConditionsNotMet();
    error InvalidExtension();
    error GracePeriodNotElapsed();
    error NoSharesForDefaultRefund();
    error InvalidStateForRevenue();
    error ZeroRevenueAmount();
    error ZeroTotalShares();
    error NoDividendAvailable();

    function campaignId() external view returns (uint256);

    function issuer() external view returns (address);

    function fundingGoal() external view returns (uint256);

    function hardCap() external view returns (uint256);

    function sharePrice() external view returns (uint256);

    function deadline() external view returns (uint64);

    function issuerDeposit() external view returns (uint256);

    function legalDocCid() external view returns (string memory);

    function publicMetadataCid() external view returns (string memory);

    function state() external view returns (CampaignState);

    function isDefaulted() external view returns (bool);

    function voteTransferLockUntil(address account) external view returns (uint64);

    function grantDocumentAccess(address investor, bytes calldata wrappedKey) external;

    function getWrappedDocumentKey(address account) external view returns (bytes memory);

    function invest(string calldata signedLegalCid, uint256 sigDeadline, bytes calldata signature) external payable;

    function finalizeCampaign() external;

    function claimInitialShares() external;

    function refund() external;

    function submitMilestoneProof(uint256 mIndex, string calldata proofCid) external;

    function voteOnMilestone(uint256 mIndex, bool support) external;

    function finalizeMilestoneVote(uint256 mIndex) external;

    function withdrawMilestone(uint256 mIndex) external;

    function withdrawIssuerDeposit() external;

    function initiateDispute(uint256 mIndex, string calldata reasonCid) external;

    function resolveDispute(bool confirmDefault, uint64 extensionSec, string calldata resolutionCid) external;

    function voteConfirmDefault() external;

    function claimDefaultRefund() external;

    function distributeRevenue() external payable;

    function claimRevenue() external returns (uint256);

    function accumulatedDividendOf(address account) external view returns (uint256);

    function withdrawableDividendOf(address account) external view returns (uint256);

    function onSharesTransfer(address from, address to, uint256 value) external;

    function getMilestone(uint256 index) external view returns (Milestone memory);

    function getMilestonesCount() external view returns (uint256);
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IIdentityRegistry} from "../interfaces/IIdentityRegistry.sol";
import {IInvestmentCampaign} from "../interfaces/IInvestmentCampaign.sol";
import {IInvestmentShares} from "../interfaces/IInvestmentShares.sol";

/**
 * @title InvestmentCampaign
 * @notice Isolated notarized investment campaign escrow implementing:
 *         - Immutable financial and legal parameters
 *         - Strict deterministic state machine
 *         - EIP-712 typed investor consent with anti-replay nonces
 *         - Tri-compartment internal accounting independent of address(this).balance
 *         - Sequential milestone governance with ERC-1155 weighted voting and anti-double-vote locks
 *         - Dispute arbitration, investor supermajority liveness valve, and issuer deposit slashing
 *         - Constant-time O(1) ERC-2222 revenue distribution and Pull-over-Push withdrawals
 */
contract InvestmentCampaign is EIP712, Nonces, ReentrancyGuard, IInvestmentCampaign {
    uint256 public constant MAGNITUDE = 1 << 128;
    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant QUORUM_BPS = 5_000;
    uint16 public constant DEFAULT_SUPERMAJORITY_BPS = 6_667;
    uint8 private constant MAX_REJECTIONS_BEFORE_DISPUTE = 2;
    uint256 public constant AUTO_MINT_BATCH_LIMIT = 50;
    uint64 public constant DISPUTE_GRACE_PERIOD = 3 days;

    bytes32 public constant INVESTMENT_CONSENT_TYPEHASH = keccak256(
        "InvestmentConsent(uint256 campaignId,address investor,string legalDocCid,uint256 amountWei,uint256 nonce,uint256 deadline)"
    );

    uint256 public immutable override campaignId;
    address public immutable override issuer;
    uint256 public immutable override fundingGoal;
    uint256 public immutable override hardCap;
    uint256 public immutable override sharePrice;
    uint64 public immutable override deadline;
    uint256 public immutable override issuerDeposit;
    uint64 public immutable milestoneVotePeriod;
    IIdentityRegistry public immutable identityRegistry;
    IInvestmentShares public immutable investmentShares;
    address public immutable factory;

    string public override legalDocCid;
    string public override publicMetadataCid;
    CampaignState public override state;

    uint256 public totalRaised;
    uint256 public initialTotalShares;
    uint256 public principalEscrow;
    uint256 public issuerDepositBalance;
    uint256 public revenueEscrow;
    uint256 public defaultRefundPool;
    uint256 public defaultPoolRemaining;
    uint256 public currentMilestoneIndex;
    uint64 public disputeOpenedAt;
    uint256 public disputeRound;
    uint256 public defaultConfirmVotes;
    uint256 public magnifiedDividendPerShare;

    address[] private _investors;
    Milestone[] private _milestones;
    bool private _isInitialMint;

    mapping(address => uint256) public contributions;
    mapping(address => bool) public initialSharesClaimedOrMinted;
    mapping(address => bytes) private _wrappedDocumentKeys;
    mapping(bytes32 => bool) public hasVotedInRound;
    mapping(address => uint64) private _voteTransferLockUntil;
    mapping(uint256 => mapping(address => bool)) private _hasVotedDefaultInRound;
    mapping(address => int256) private _magnifiedDividendCorrections;
    mapping(address => uint256) public withdrawnDividends;

    modifier onlyIssuer() {
        _requireIssuer();
        _;
    }

    constructor(
        uint256 campaignId_,
        address issuer_,
        address identityRegistry_,
        address investmentShares_,
        CampaignParams memory params,
        MilestoneInput[] memory milestoneInputs
    ) payable EIP712("NotarizedCrowdfundingCampaign", "1") {
        campaignId = campaignId_;
        issuer = issuer_;
        fundingGoal = params.fundingGoal;
        hardCap = params.hardCap;
        sharePrice = params.sharePrice;
        deadline = params.deadline;
        issuerDeposit = msg.value;
        milestoneVotePeriod = params.milestoneVotePeriod;
        identityRegistry = IIdentityRegistry(identityRegistry_);
        investmentShares = IInvestmentShares(investmentShares_);
        factory = msg.sender;

        legalDocCid = params.legalDocCid;
        publicMetadataCid = params.publicMetadataCid;
        state = CampaignState.Active;
        issuerDepositBalance = msg.value;

        if (params.issuerWrappedKey.length > 0) {
            _wrappedDocumentKeys[issuer_] = params.issuerWrappedKey;
        }
        if (params.designatedNotary != address(0) && params.notaryWrappedKey.length > 0) {
            _wrappedDocumentKeys[params.designatedNotary] = params.notaryWrappedKey;
        }

        uint256 len = milestoneInputs.length;
        for (uint256 i = 0; i < len; ++i) {
            Milestone storage slot = _milestones.push();
            slot.title = milestoneInputs[i].title;
            slot.percentageBps = milestoneInputs[i].percentageBps;
            slot.deadline = milestoneInputs[i].deadline;
        }
    }

    // -------------------------------------------------------------------------
    // Document Encryption Access Control
    // -------------------------------------------------------------------------

    function grantDocumentAccess(address investor, bytes calldata wrappedKey) external override {
        if (msg.sender != issuer && !identityRegistry.isNotary(msg.sender)) {
            revert UnauthorizedCaller();
        }
        _requireVerified(investor);
        if (wrappedKey.length == 0) revert EmptyWrappedKey();

        _wrappedDocumentKeys[investor] = wrappedKey;
        emit DocumentAccessGranted(investor, msg.sender);
    }

    function getWrappedDocumentKey(address account) external view override returns (bytes memory) {
        return _wrappedDocumentKeys[account];
    }

    // -------------------------------------------------------------------------
    // Fundraising Phase (Active -> Echouee | EnExecution)
    // -------------------------------------------------------------------------

    function invest(
        string calldata signedLegalCid,
        uint256 sigDeadline,
        bytes calldata signature
    ) external payable override nonReentrant {
        _requireState(CampaignState.Active);
        if (block.timestamp >= deadline) revert CampaignExpired();
        if (block.timestamp > sigDeadline) revert SignatureExpired();
        if (!identityRegistry.isAuthorizedInvestor(msg.sender)) revert UnauthorizedInvestor();
        if (msg.value < sharePrice || msg.value % sharePrice != 0) revert InvalidShareMultiple();

        uint256 newTotal = totalRaised + msg.value;
        if (newTotal > hardCap) revert HardCapExceeded();
        bytes32 cidHash = keccak256(bytes(signedLegalCid));
        if (cidHash != keccak256(bytes(legalDocCid))) revert CidMismatch();

        uint256 currentNonce = _useNonce(msg.sender);
        bytes32 structHash = keccak256(
            abi.encode(
                INVESTMENT_CONSENT_TYPEHASH,
                campaignId,
                msg.sender,
                cidHash,
                msg.value,
                currentNonce,
                sigDeadline
            )
        );
        if (!_verifySignature(msg.sender, _hashTypedDataV4(structHash), signature)) {
            revert InvalidEip712Signature();
        }

        if (contributions[msg.sender] == 0) _investors.push(msg.sender);
        contributions[msg.sender] += msg.value;
        totalRaised = newTotal;
        principalEscrow += msg.value;

        emit Invested(msg.sender, msg.value, msg.value / sharePrice, currentNonce);
    }

    function finalizeCampaign() external override nonReentrant {
        _requireState(CampaignState.Active);
        if (block.timestamp < deadline && totalRaised < hardCap) revert CampaignStillOpen();

        if (totalRaised < fundingGoal) {
            state = CampaignState.Echouee;
            emit CampaignFinalized(state, totalRaised, 0);
            return;
        }

        state = CampaignState.EnExecution;
        initialTotalShares = totalRaised / sharePrice;
        emit CampaignFinalized(state, totalRaised, initialTotalShares);

        uint256 investorCount = _investors.length;
        if (investorCount <= AUTO_MINT_BATCH_LIMIT) {
            _isInitialMint = true;
            for (uint256 i = 0; i < investorCount; ++i) {
                address inv = _investors[i];
                uint256 contrib = contributions[inv];
                if (
                    contrib > 0 &&
                    !initialSharesClaimedOrMinted[inv] &&
                    identityRegistry.isVerified(inv)
                ) {
                    initialSharesClaimedOrMinted[inv] = true;
                    investmentShares.mintBatchFromCampaign(inv, campaignId, contrib / sharePrice);
                }
            }
            _isInitialMint = false;
        }
    }

    function claimInitialShares() external override nonReentrant {
        if (state == CampaignState.Active || state == CampaignState.Echouee) {
            revert InvalidCampaignState();
        }
        uint256 contrib = contributions[msg.sender];
        if (contrib == 0 || initialSharesClaimedOrMinted[msg.sender]) {
            revert NoInitialSharesToClaim();
        }
        _requireVerified(msg.sender);

        uint256 shares = contrib / sharePrice;
        initialSharesClaimedOrMinted[msg.sender] = true;

        _isInitialMint = true;
        investmentShares.mintBatchFromCampaign(msg.sender, campaignId, shares);
        _isInitialMint = false;

        emit InitialSharesClaimed(msg.sender, shares);
    }

    function refund() external override nonReentrant {
        _requireState(CampaignState.Echouee);

        uint256 amount = contributions[msg.sender];
        if (amount == 0) revert NothingToRefund();

        contributions[msg.sender] = 0;
        principalEscrow -= amount;

        emit Refunded(msg.sender, amount);
        _sendEth(payable(msg.sender), amount);
    }

    // -------------------------------------------------------------------------
    // Milestone Governance & Tranche Disbursement
    // -------------------------------------------------------------------------

    function submitMilestoneProof(uint256 mIndex, string calldata proofCid) external override onlyIssuer {
        if (bytes(proofCid).length == 0) revert EmptyProofCid();
        Milestone storage m = _requireCurrentExecutionMilestone(mIndex);

        if (m.status != MilestoneStatus.Pending && m.status != MilestoneStatus.Rejected) {
            revert InvalidMilestoneState();
        }
        if (m.rejectionCount >= MAX_REJECTIONS_BEFORE_DISPUTE) revert MaxRejectionsReached();
        if (block.timestamp > m.deadline) revert MilestoneDeadlinePassed();

        m.submissionRound += 1;
        m.proofCid = proofCid;
        m.votesFor = 0;
        m.votesAgainst = 0;
        m.votingDeadline = uint64(block.timestamp) + milestoneVotePeriod;
        m.status = MilestoneStatus.Submitted;

        emit MilestoneSubmitted(mIndex, m.submissionRound, proofCid, m.votingDeadline);
    }

    function voteOnMilestone(uint256 mIndex, bool support) external override {
        _requireVerified(msg.sender);
        Milestone storage m = _requireCurrentExecutionMilestone(mIndex);
        _requireMilestoneStatus(m, MilestoneStatus.Submitted);
        if (block.timestamp >= m.votingDeadline) revert VotingClosed();

        bytes32 voteKey = keccak256(abi.encodePacked(mIndex, m.submissionRound, msg.sender));
        if (hasVotedInRound[voteKey]) revert AlreadyVoted();

        uint256 weight = _requireShareBalance(msg.sender);

        hasVotedInRound[voteKey] = true;
        if (m.votingDeadline > _voteTransferLockUntil[msg.sender]) {
            _voteTransferLockUntil[msg.sender] = m.votingDeadline;
        }

        if (support) m.votesFor += weight;
        else m.votesAgainst += weight;

        emit MilestoneVoted(mIndex, m.submissionRound, msg.sender, support, weight);
    }

    function finalizeMilestoneVote(uint256 mIndex) external override {
        Milestone storage m = _requireCurrentExecutionMilestone(mIndex);
        _requireMilestoneStatus(m, MilestoneStatus.Submitted);

        uint256 totalVotes = m.votesFor + m.votesAgainst;
        bool quorumReached = (totalVotes * BPS_DENOMINATOR) >= (initialTotalShares * QUORUM_BPS);
        bool irreversibleApproval = quorumReached && (m.votesFor * 2 > initialTotalShares);

        if (block.timestamp < m.votingDeadline && !irreversibleApproval) revert VotingStillActive();

        if (quorumReached && m.votesFor > m.votesAgainst) {
            m.status = MilestoneStatus.Approved;
        } else {
            m.status = MilestoneStatus.Rejected;
            m.rejectionCount += 1;
        }

        emit MilestoneVoteFinalized(mIndex, m.status, m.votesFor, m.votesAgainst, m.rejectionCount);
    }

    function withdrawMilestone(uint256 mIndex) external override onlyIssuer nonReentrant {
        Milestone storage m = _requireCurrentExecutionMilestone(mIndex);
        if (m.status != MilestoneStatus.Approved) revert MilestoneNotApproved();

        bool isLast = (mIndex == _milestones.length - 1);
        uint256 tranche = isLast
            ? principalEscrow
            : (totalRaised * m.percentageBps) / BPS_DENOMINATOR;
        if (tranche > principalEscrow) tranche = principalEscrow;

        m.status = MilestoneStatus.Paid;
        currentMilestoneIndex = mIndex + 1;
        principalEscrow -= tranche;
        if (isLast) state = CampaignState.Cloturee;

        emit MilestoneWithdrawn(mIndex, issuer, tranche);
        if (isLast) emit CampaignCompleted();

        _sendEth(payable(issuer), tranche);
    }

    function withdrawIssuerDeposit() external override onlyIssuer nonReentrant {
        if (state != CampaignState.Cloturee && state != CampaignState.Echouee) {
            revert DepositUnavailable();
        }
        uint256 amount = issuerDepositBalance;
        if (amount == 0) revert DepositUnavailable();

        issuerDepositBalance = 0;
        emit IssuerDepositReturned(issuer, amount);
        _sendEth(payable(issuer), amount);
    }

    // -------------------------------------------------------------------------
    // Dispute Arbitration, Default & Deposit Slashing
    // -------------------------------------------------------------------------

    function initiateDispute(uint256 mIndex, string calldata reasonCid) external override {
        Milestone storage m = _requireCurrentExecutionMilestone(mIndex);

        if (
            investmentShares.balanceOf(msg.sender, campaignId) == 0 &&
            !identityRegistry.isNotary(msg.sender)
        ) {
            revert UnauthorizedCaller();
        }

        bool doubleRejected = m.rejectionCount >= MAX_REJECTIONS_BEFORE_DISPUTE;
        bool expiredUnapproved = (block.timestamp > m.deadline) &&
            (m.status != MilestoneStatus.Approved) &&
            (m.status != MilestoneStatus.Paid);

        if (!doubleRejected && !expiredUnapproved) revert DisputeConditionsNotMet();

        m.status = MilestoneStatus.Disputed;
        state = CampaignState.EnLitige;
        disputeOpenedAt = uint64(block.timestamp);
        defaultConfirmVotes = 0;

        emit DisputeInitiated(mIndex, msg.sender, reasonCid);
    }

    function resolveDispute(
        bool confirmDefault,
        uint64 extensionSec,
        string calldata resolutionCid
    ) external override {
        if (!identityRegistry.isNotary(msg.sender)) revert UnauthorizedCaller();
        _requireState(CampaignState.EnLitige);

        if (!confirmDefault) {
            if (extensionSec == 0) revert InvalidExtension();

            Milestone storage m = _milestones[currentMilestoneIndex];
            uint64 minNext = uint64(block.timestamp) + extensionSec;
            m.deadline = minNext;

            uint256 len = _milestones.length;
            for (uint256 i = currentMilestoneIndex + 1; i < len; ++i) {
                if (_milestones[i].deadline <= minNext) {
                    _milestones[i].deadline = minNext + extensionSec;
                }
                minNext = _milestones[i].deadline;
            }

            m.rejectionCount = 0;
            m.status = MilestoneStatus.Pending;
            state = CampaignState.EnExecution;
            disputeRound += 1;
            defaultConfirmVotes = 0;

            emit DisputeResolved(false, resolutionCid, 0);
        } else {
            _enterDefaultState();
            emit DisputeResolved(true, resolutionCid, defaultRefundPool);
        }
    }

    function voteConfirmDefault() external override {
        _requireState(CampaignState.EnLitige);
        _requireVerified(msg.sender);
        if (block.timestamp < disputeOpenedAt + DISPUTE_GRACE_PERIOD) {
            revert GracePeriodNotElapsed();
        }
        if (_hasVotedDefaultInRound[disputeRound][msg.sender]) revert AlreadyVoted();

        uint256 weight = _requireShareBalance(msg.sender);

        _hasVotedDefaultInRound[disputeRound][msg.sender] = true;
        defaultConfirmVotes += weight;

        emit DefaultVoteCast(msg.sender, weight, defaultConfirmVotes);

        if (
            (defaultConfirmVotes * BPS_DENOMINATOR) >=
            (initialTotalShares * DEFAULT_SUPERMAJORITY_BPS)
        ) {
            _enterDefaultState();
            emit DefaultConfirmedByInvestors(defaultConfirmVotes, defaultRefundPool);
        }
    }

    function claimDefaultRefund() external override nonReentrant {
        _requireState(CampaignState.EnDefaut);

        uint256 userShares = investmentShares.balanceOf(msg.sender, campaignId);
        if (userShares == 0) revert NoSharesForDefaultRefund();

        uint256 payout = (userShares * defaultRefundPool) / initialTotalShares;
        if (payout > defaultPoolRemaining) payout = defaultPoolRemaining;

        defaultPoolRemaining -= payout;
        investmentShares.burnFromCampaign(msg.sender, campaignId, userShares);

        emit DefaultRefundClaimed(msg.sender, userShares, payout);
        _sendEth(payable(msg.sender), payout);
    }

    // -------------------------------------------------------------------------
    // Constant-Time O(1) ERC-2222 Revenue Distribution Module
    // -------------------------------------------------------------------------

    function distributeRevenue() external payable override onlyIssuer {
        if (state != CampaignState.EnExecution && state != CampaignState.Cloturee) {
            revert InvalidStateForRevenue();
        }
        if (msg.value == 0) revert ZeroRevenueAmount();
        if (initialTotalShares == 0) revert ZeroTotalShares();

        revenueEscrow += msg.value;
        magnifiedDividendPerShare += (msg.value * MAGNITUDE) / initialTotalShares;

        emit RevenueDistributed(msg.sender, msg.value, magnifiedDividendPerShare);
    }

    function accumulatedDividendOf(address account) public view override returns (uint256) {
        uint256 balance = investmentShares.balanceOf(account, campaignId);
        int256 magnified = int256(magnifiedDividendPerShare * balance) +
            _magnifiedDividendCorrections[account];
        if (magnified <= 0) return 0;
        return uint256(magnified) / MAGNITUDE;
    }

    function withdrawableDividendOf(address account) public view override returns (uint256) {
        uint256 accumulated = accumulatedDividendOf(account);
        uint256 withdrawn = withdrawnDividends[account];
        if (accumulated <= withdrawn) return 0;
        return accumulated - withdrawn;
    }

    function claimRevenue() external override nonReentrant returns (uint256 withdrawable) {
        if (state == CampaignState.Active || state == CampaignState.Echouee) {
            revert InvalidStateForRevenue();
        }
        _requireVerified(msg.sender);

        withdrawable = withdrawableDividendOf(msg.sender);
        if (withdrawable == 0) revert NoDividendAvailable();
        if (withdrawable > revenueEscrow) withdrawable = revenueEscrow;

        withdrawnDividends[msg.sender] += withdrawable;
        revenueEscrow -= withdrawable;

        emit RevenueClaimed(msg.sender, withdrawable);
        _sendEth(payable(msg.sender), withdrawable);
    }

    function onSharesTransfer(address from, address to, uint256 value) external override {
        if (msg.sender != address(investmentShares)) revert OnlyInvestmentShares();
        if (value == 0 || magnifiedDividendPerShare == 0) return;
        if (_isInitialMint && from == address(0)) return;

        int256 magCorrection = int256(magnifiedDividendPerShare * value);
        if (from != address(0)) _magnifiedDividendCorrections[from] += magCorrection;
        if (to != address(0)) _magnifiedDividendCorrections[to] -= magCorrection;
    }

    // -------------------------------------------------------------------------
    // View Helpers
    // -------------------------------------------------------------------------

    function isDefaulted() external view override returns (bool) {
        return state == CampaignState.EnDefaut;
    }

    function voteTransferLockUntil(address account) external view override returns (uint64) {
        if (state == CampaignState.EnLitige && _hasVotedDefaultInRound[disputeRound][account]) {
            return type(uint64).max;
        }
        return _voteTransferLockUntil[account];
    }

    function getMilestone(uint256 index) external view override returns (Milestone memory) {
        if (index >= _milestones.length) revert InvalidMilestoneIndex();
        return _milestones[index];
    }

    function getMilestonesCount() external view override returns (uint256) {
        return _milestones.length;
    }

    function getInvestorsCount() external view returns (uint256) {
        return _investors.length;
    }

    function magnifiedDividendCorrectionOf(address account) external view returns (int256) {
        return _magnifiedDividendCorrections[account];
    }

    function hasVotedDefault(address account) external view returns (bool) {
        return _hasVotedDefaultInRound[disputeRound][account];
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _requireIssuer() internal view {
        if (msg.sender != issuer) revert OnlyIssuer();
    }

    function _requireState(CampaignState expected) internal view {
        if (state != expected) revert InvalidCampaignState();
    }

    function _requireMilestoneStatus(Milestone storage m, MilestoneStatus expected) internal view {
        if (m.status != expected) revert InvalidMilestoneState();
    }

    function _requireVerified(address account) internal view {
        if (!identityRegistry.isVerified(account)) revert NotVerifiedAccount();
    }

    function _requireShareBalance(address account) internal view returns (uint256 balance) {
        balance = investmentShares.balanceOf(account, campaignId);
        if (balance == 0) revert ZeroVotingPower();
    }

    function _requireCurrentExecutionMilestone(
        uint256 mIndex
    ) internal view returns (Milestone storage) {
        _requireState(CampaignState.EnExecution);
        if (mIndex != currentMilestoneIndex || mIndex >= _milestones.length) {
            revert InvalidMilestoneIndex();
        }
        return _milestones[mIndex];
    }

    function _enterDefaultState() internal {
        defaultRefundPool = principalEscrow + issuerDepositBalance;
        defaultPoolRemaining = defaultRefundPool;
        principalEscrow = 0;
        issuerDepositBalance = 0;
        state = CampaignState.EnDefaut;
    }

    function _sendEth(address payable recipient, uint256 amount) internal {
        (bool success, ) = recipient.call{value: amount}("");
        if (!success) revert EthTransferFailed();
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

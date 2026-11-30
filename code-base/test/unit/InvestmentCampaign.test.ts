import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import {
  DEFAULT_LEGAL_CID,
  DEFAULT_WRAPPED_KEY,
  ROLE_MASK_INVESTOR,
  ROLE_MASK_ISSUER,
  buildDefaultCampaignParams,
  createCampaignFromFactory,
  deployProtocolFixture,
  onboardUser,
  signInvestmentConsent,
} from "../helpers/protocolFixture";

describe("InvestmentCampaign", function () {
  const CampaignState = {
    Active: 0n,
    Echouee: 1n,
    EnExecution: 2n,
    EnLitige: 3n,
    EnDefaut: 4n,
    Cloturee: 5n,
  };

  const MilestoneStatus = {
    Pending: 0n,
    Submitted: 1n,
    Approved: 2n,
    Rejected: 3n,
    Paid: 4n,
    Disputed: 5n,
  };

  async function setupCampaignFixture() {
    const base = await loadFixture(deployProtocolFixture);
    await onboardUser(base.identityRegistry, base.notary, base.issuer, ROLE_MASK_ISSUER, "ISSUER");
    await onboardUser(
      base.identityRegistry,
      base.notary,
      base.investor1,
      ROLE_MASK_INVESTOR,
      "INV1"
    );
    await onboardUser(
      base.identityRegistry,
      base.notary,
      base.investor2,
      ROLE_MASK_INVESTOR,
      "INV2"
    );
    await onboardUser(
      base.identityRegistry,
      base.notary,
      base.investor3,
      ROLE_MASK_INVESTOR,
      "INV3"
    );

    const { params, milestones } = await buildDefaultCampaignParams(base.notary.address, {
      fundingGoal: ethers.parseEther("10"),
      hardCap: ethers.parseEther("12"),
      sharePrice: ethers.parseEther("0.1"),
    });
    const deposit = ethers.parseEther("1"); // 10% >= 5%
    const campaign = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      params,
      milestones,
      deposit
    );

    return { ...base, campaign, params, milestones, deposit };
  }

  it("manages dynamic wrappedDocumentKeys access for verified investors", async function () {
    const { notary, issuer, investor1, stranger, campaign } = await loadFixture(setupCampaignFixture);

    await expect(
      campaign.connect(stranger).grantDocumentAccess(investor1.address, DEFAULT_WRAPPED_KEY)
    ).to.be.revertedWithCustomError(campaign, "UnauthorizedCaller");

    await expect(
      campaign.connect(issuer).grantDocumentAccess(stranger.address, DEFAULT_WRAPPED_KEY)
    ).to.be.revertedWithCustomError(campaign, "NotVerifiedAccount");

    await expect(
      campaign.connect(issuer).grantDocumentAccess(investor1.address, "0x")
    ).to.be.revertedWithCustomError(campaign, "EmptyWrappedKey");

    const customKey = ethers.hexlify(ethers.toUtf8Bytes("INVESTOR1_WRAPPED_KEY"));
    await expect(campaign.connect(issuer).grantDocumentAccess(investor1.address, customKey))
      .to.emit(campaign, "DocumentAccessGranted")
      .withArgs(investor1.address, issuer.address);

    expect(await campaign.getWrappedDocumentKey(investor1.address)).to.equal(customKey);

    // Notary can also grant document access
    const notaryGrantedKey = ethers.hexlify(ethers.toUtf8Bytes("NOTARY_GRANTED_KEY"));
    await expect(campaign.connect(notary).grantDocumentAccess(investor1.address, notaryGrantedKey))
      .to.emit(campaign, "DocumentAccessGranted")
      .withArgs(investor1.address, notary.address);
  });

  it("enforces EIP-712 investment consent, anti-replay nonces, and investment guards", async function () {
    const { investor1, investor2, stranger, campaign, params } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const amount = ethers.parseEther("2");

    // Non-KYC investor cannot invest
    const strangerSig = await signInvestmentConsent(
      campaign,
      stranger,
      stranger.address,
      DEFAULT_LEGAL_CID,
      amount,
      sigDeadline
    );
    await expect(
      campaign.connect(stranger).invest(DEFAULT_LEGAL_CID, sigDeadline, strangerSig, { value: amount })
    ).to.be.revertedWithCustomError(campaign, "UnauthorizedInvestor");

    // Invalid share multiple
    const badMultipleSig = await signInvestmentConsent(
      campaign,
      investor1,
      investor1.address,
      DEFAULT_LEGAL_CID,
      ethers.parseEther("0.15"),
      sigDeadline
    );
    await expect(
      campaign
        .connect(investor1)
        .invest(DEFAULT_LEGAL_CID, sigDeadline, badMultipleSig, { value: ethers.parseEther("0.15") })
    ).to.be.revertedWithCustomError(campaign, "InvalidShareMultiple");

    // Wrong CID
    const validSig = await signInvestmentConsent(
      campaign,
      investor1,
      investor1.address,
      DEFAULT_LEGAL_CID,
      amount,
      sigDeadline
    );
    await expect(
      campaign.connect(investor1).invest("wrong-cid", sigDeadline, validSig, { value: amount })
    ).to.be.revertedWithCustomError(campaign, "CidMismatch");

    // Signature signed by wrong account
    const wrongSignerSig = await signInvestmentConsent(
      campaign,
      investor2,
      investor1.address,
      DEFAULT_LEGAL_CID,
      amount,
      sigDeadline
    );
    await expect(
      campaign.connect(investor1).invest(DEFAULT_LEGAL_CID, sigDeadline, wrongSignerSig, { value: amount })
    ).to.be.revertedWithCustomError(campaign, "InvalidEip712Signature");

    // Expired signature
    await expect(
      campaign.connect(investor1).invest(DEFAULT_LEGAL_CID, now - 1, validSig, { value: amount })
    ).to.be.revertedWithCustomError(campaign, "SignatureExpired");

    // Valid investment succeeds and increments nonce
    expect(await campaign.nonces(investor1.address)).to.equal(0n);
    await expect(
      campaign.connect(investor1).invest(DEFAULT_LEGAL_CID, sigDeadline, validSig, { value: amount })
    )
      .to.emit(campaign, "Invested")
      .withArgs(investor1.address, amount, 20n, 0n);

    expect(await campaign.nonces(investor1.address)).to.equal(1n);
    expect(await campaign.contributions(investor1.address)).to.equal(amount);
    expect(await campaign.totalRaised()).to.equal(amount);
    expect(await campaign.principalEscrow()).to.equal(amount);

    // Replaying the same signature with nonce 0 fails
    await expect(
      campaign.connect(investor1).invest(DEFAULT_LEGAL_CID, sigDeadline, validSig, { value: amount })
    ).to.be.revertedWithCustomError(campaign, "InvalidEip712Signature");

    // HardCap overflow reverts
    const overHardCap = ethers.parseEther("10.1");
    const overSig = await signInvestmentConsent(
      campaign,
      investor2,
      investor2.address,
      DEFAULT_LEGAL_CID,
      overHardCap,
      sigDeadline
    );
    await expect(
      campaign.connect(investor2).invest(DEFAULT_LEGAL_CID, sigDeadline, overSig, { value: overHardCap })
    ).to.be.revertedWithCustomError(campaign, "HardCapExceeded");

    // Campaign expired reverts
    await time.increaseTo(BigInt(params.deadline) + 1n);
    const lateSig = await signInvestmentConsent(
      campaign,
      investor2,
      investor2.address,
      DEFAULT_LEGAL_CID,
      amount,
      BigInt(params.deadline) + 3600n
    );
    await expect(
      campaign
        .connect(investor2)
        .invest(DEFAULT_LEGAL_CID, BigInt(params.deadline) + 3600n, lateSig, { value: amount })
    ).to.be.revertedWithCustomError(campaign, "CampaignExpired");
  });

  it("handles campaign failure path: Echouee, individual Pull-over-Push refund, and issuer deposit return", async function () {
    const { issuer, investor1, investor2, campaign, params, deposit } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const inv1Amount = ethers.parseEther("3");
    const sig1 = await signInvestmentConsent(
      campaign,
      investor1,
      investor1.address,
      DEFAULT_LEGAL_CID,
      inv1Amount,
      sigDeadline
    );
    await campaign.connect(investor1).invest(DEFAULT_LEGAL_CID, sigDeadline, sig1, { value: inv1Amount });

    // Cannot finalize before deadline when below hardCap
    await expect(campaign.finalizeCampaign()).to.be.revertedWithCustomError(
      campaign,
      "CampaignStillOpen"
    );

    await time.increaseTo(BigInt(params.deadline));
    await expect(campaign.finalizeCampaign())
      .to.emit(campaign, "CampaignFinalized")
      .withArgs(CampaignState.Echouee, inv1Amount, 0n);

    expect(await campaign.state()).to.equal(CampaignState.Echouee);

    // Non-investor has nothing to refund
    await expect(campaign.connect(investor2).refund()).to.be.revertedWithCustomError(
      campaign,
      "NothingToRefund"
    );

    // Investor1 gets exact refund, double refund reverts
    await expect(() => campaign.connect(investor1).refund()).to.changeEtherBalances(
      [campaign, investor1],
      [-inv1Amount, inv1Amount]
    );
    await expect(campaign.connect(investor1).refund()).to.be.revertedWithCustomError(
      campaign,
      "NothingToRefund"
    );

    // Issuer recovers deposit
    await expect(() => campaign.connect(issuer).withdrawIssuerDeposit()).to.changeEtherBalances(
      [campaign, issuer],
      [-deposit, deposit]
    );
    await expect(campaign.connect(issuer).withdrawIssuerDeposit()).to.be.revertedWithCustomError(
      campaign,
      "DepositUnavailable"
    );
  });

  it("runs full milestone governance: vote transfer lock, quorum check, tranche withdrawals, and Cloturee", async function () {
    const { issuer, investor1, investor2, investor3, investmentShares, campaign, params, deposit } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;

    // Raise 10 ETH (4 / 3 / 3) -> 40 / 30 / 30 shares
    const a1 = ethers.parseEther("4");
    const a2 = ethers.parseEther("3");
    const a3 = ethers.parseEther("3");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
        { value: a1 }
      );
    await campaign
      .connect(investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor2, investor2.address, DEFAULT_LEGAL_CID, a2, sigDeadline),
        { value: a2 }
      );
    await campaign
      .connect(investor3)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor3, investor3.address, DEFAULT_LEGAL_CID, a3, sigDeadline),
        { value: a3 }
      );

    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    expect(await campaign.state()).to.equal(CampaignState.EnExecution);
    const campaignId = await campaign.campaignId();
    expect(await investmentShares.balanceOf(investor1.address, campaignId)).to.equal(40n);
    expect(await investmentShares.balanceOf(investor2.address, campaignId)).to.equal(30n);
    expect(await investmentShares.balanceOf(investor3.address, campaignId)).to.equal(30n);

    // Milestone 0: test quorum < 50% causes rejection
    await campaign.connect(issuer).submitMilestoneProof(0, "bafyProofM0Round1");
    await campaign.connect(investor1).voteOnMilestone(0, true); // 40% < 50% quorum

    // Anti-double-vote transfer lock check
    await expect(
      investmentShares.connect(investor1).safeTransferFrom(investor1.address, investor2.address, campaignId, 5n, "0x")
    ).to.be.revertedWithCustomError(investmentShares, "SharesLockedDuringActiveVote");

    // Double vote in same round reverts
    await expect(campaign.connect(investor1).voteOnMilestone(0, true)).to.be.revertedWithCustomError(
      campaign,
      "AlreadyVoted"
    );

    const m0 = await campaign.getMilestone(0);
    await time.increaseTo(m0.votingDeadline);
    await expect(campaign.finalizeMilestoneVote(0))
      .to.emit(campaign, "MilestoneVoteFinalized")
      .withArgs(0n, MilestoneStatus.Rejected, 40n, 0n, 1n);

    // Resubmit milestone 0 and approve with irreversible supermajority (>50% for)
    await campaign.connect(issuer).submitMilestoneProof(0, "bafyProofM0Round2");
    await campaign.connect(investor1).voteOnMilestone(0, true); // 40
    await campaign.connect(investor2).voteOnMilestone(0, true); // +30 = 70 > 50%

    // Irreversible approval allows immediate finalization before votingDeadline
    await expect(campaign.finalizeMilestoneVote(0))
      .to.emit(campaign, "MilestoneVoteFinalized")
      .withArgs(0n, MilestoneStatus.Approved, 70n, 0n, 1n);

    // Wait for votingDeadline so vote lock expires, then test withdrawal
    const m0r2 = await campaign.getMilestone(0);
    await time.increaseTo(m0r2.votingDeadline);

    const tranche0 = ethers.parseEther("4"); // 40% of 10 ETH
    await expect(() => campaign.connect(issuer).withdrawMilestone(0)).to.changeEtherBalances(
      [campaign, issuer],
      [-tranche0, tranche0]
    );

    // Approve & withdraw Milestone 1 (35% = 3.5 ETH)
    await campaign.connect(issuer).submitMilestoneProof(1, "bafyProofM1");
    await campaign.connect(investor1).voteOnMilestone(1, true);
    await campaign.connect(investor2).voteOnMilestone(1, true);
    await campaign.finalizeMilestoneVote(1);
    const tranche1 = ethers.parseEther("3.5");
    await expect(() => campaign.connect(issuer).withdrawMilestone(1)).to.changeEtherBalances(
      [campaign, issuer],
      [-tranche1, tranche1]
    );

    // Approve & withdraw Milestone 2 (25% = 2.5 ETH) -> Cloturee
    await campaign.connect(issuer).submitMilestoneProof(2, "bafyProofM2");
    await campaign.connect(investor1).voteOnMilestone(2, true);
    await campaign.connect(investor2).voteOnMilestone(2, true);
    await campaign.finalizeMilestoneVote(2);
    const tranche2 = ethers.parseEther("2.5");
    await expect(() => campaign.connect(issuer).withdrawMilestone(2)).to.changeEtherBalances(
      [campaign, issuer],
      [-tranche2, tranche2]
    );

    expect(await campaign.state()).to.equal(CampaignState.Cloturee);
    expect(await campaign.principalEscrow()).to.equal(0n);

    // Issuer withdraws deposit after Cloturee
    await expect(() => campaign.connect(issuer).withdrawIssuerDeposit()).to.changeEtherBalances(
      [campaign, issuer],
      [-deposit, deposit]
    );
  });

  it("handles dispute arbitration (favorable extension and default) plus supermajority liveness valve", async function () {
    const { notary, issuer, investor1, investor2, investor3, campaign, params, deposit } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;

    // Raise 10 ETH (4 / 3 / 3)
    const a1 = ethers.parseEther("4");
    const a2 = ethers.parseEther("3");
    const a3 = ethers.parseEther("3");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
        { value: a1 }
      );
    await campaign
      .connect(investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor2, investor2.address, DEFAULT_LEGAL_CID, a2, sigDeadline),
        { value: a2 }
      );
    await campaign
      .connect(investor3)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor3, investor3.address, DEFAULT_LEGAL_CID, a3, sigDeadline),
        { value: a3 }
      );

    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    // Reject milestone 0 twice
    for (let r = 0; r < 2; r++) {
      await campaign.connect(issuer).submitMilestoneProof(0, `bafyBadProof_${r}`);
      await campaign.connect(investor1).voteOnMilestone(0, false);
      await campaign.connect(investor2).voteOnMilestone(0, false);
      const m = await campaign.getMilestone(0);
      await time.increaseTo(m.votingDeadline);
      await campaign.finalizeMilestoneVote(0);
    }

    // 3rd submission reverts with MaxRejectionsReached
    await expect(
      campaign.connect(issuer).submitMilestoneProof(0, "bafyTooLate")
    ).to.be.revertedWithCustomError(campaign, "MaxRejectionsReached");

    // Initiate dispute -> EnLitige
    await expect(campaign.connect(investor1).initiateDispute(0, "bafyDisputeReason"))
      .to.emit(campaign, "DisputeInitiated")
      .withArgs(0n, investor1.address, "bafyDisputeReason");
    expect(await campaign.state()).to.equal(CampaignState.EnLitige);

    // Notary resolves favorably with extension -> back to EnExecution
    await expect(campaign.connect(notary).resolveDispute(false, 7 * 24 * 3600, "bafyExtend"))
      .to.emit(campaign, "DisputeResolved")
      .withArgs(false, "bafyExtend", 0n);
    expect(await campaign.state()).to.equal(CampaignState.EnExecution);

    // Now let milestone 0 deadline expire without approval and initiate dispute again
    const updatedM0 = await campaign.getMilestone(0);
    await time.increaseTo(updatedM0.deadline + 1n);
    await campaign.connect(investor1).initiateDispute(0, "bafyExpiredReason");
    expect(await campaign.state()).to.equal(CampaignState.EnLitige);

    // Supermajority liveness valve: reverts before 3-day grace period
    await expect(campaign.connect(investor1).voteConfirmDefault()).to.be.revertedWithCustomError(
      campaign,
      "GracePeriodNotElapsed"
    );

    const gracePeriod = await campaign.DISPUTE_GRACE_PERIOD();
    await time.increase(gracePeriod);

    // Investor1 (40%) + Investor2 (30%) = 70% >= 66.67%
    await campaign.connect(investor1).voteConfirmDefault();
    await expect(campaign.connect(investor2).voteConfirmDefault())
      .to.emit(campaign, "DefaultConfirmedByInvestors")
      .withArgs(70n, ethers.parseEther("10") + deposit);

    expect(await campaign.state()).to.equal(CampaignState.EnDefaut);

    // Total pool = 10 ETH principal + 1 ETH slashed issuer deposit = 11 ETH
    const expectedPool = ethers.parseEther("11");
    expect(await campaign.defaultRefundPool()).to.equal(expectedPool);

    const payout1 = (expectedPool * 40n) / 100n;
    const payout2 = (expectedPool * 30n) / 100n;
    const payout3 = (expectedPool * 30n) / 100n;

    await expect(() => campaign.connect(investor1).claimDefaultRefund()).to.changeEtherBalances(
      [campaign, investor1],
      [-payout1, payout1]
    );
    await expect(() => campaign.connect(investor2).claimDefaultRefund()).to.changeEtherBalances(
      [campaign, investor2],
      [-payout2, payout2]
    );
    await expect(() => campaign.connect(investor3).claimDefaultRefund()).to.changeEtherBalances(
      [campaign, investor3],
      [-payout3, payout3]
    );

    expect(payout1 + payout2 + payout3).to.be.lte(expectedPool);
    expect(await campaign.defaultPoolRemaining()).to.equal(0n);
  });

  it("allows notary to directly confirm default via resolveDispute(true, ...)", async function () {
    const { notary, investor1, campaign, params, deposit } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const amount = ethers.parseEther("10");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, amount, sigDeadline),
        { value: amount }
      );

    // HardCap not reached, wait until deadline
    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    const m0 = await campaign.getMilestone(0);
    await time.increaseTo(m0.deadline + 1n);
    await campaign.connect(notary).initiateDispute(0, "bafyNotaryDispute");

    const expectedPool = amount + deposit;
    await expect(campaign.connect(notary).resolveDispute(true, 0, "bafyDefaultConfirmed"))
      .to.emit(campaign, "DisputeResolved")
      .withArgs(true, "bafyDefaultConfirmed", expectedPool);

    expect(await campaign.state()).to.equal(CampaignState.EnDefaut);
    await expect(() => campaign.connect(investor1).claimDefaultRefund()).to.changeEtherBalances(
      [campaign, investor1],
      [-expectedPool, expectedPool]
    );
  });

  it("finalizes immediately before deadline when hardCap is reached", async function () {
    const { investor1, investor2, campaign, params } = await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("10");
    const a2 = ethers.parseEther("2"); // hardCap = 12 ETH

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
        { value: a1 }
      );
    await campaign
      .connect(investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor2, investor2.address, DEFAULT_LEGAL_CID, a2, sigDeadline),
        { value: a2 }
      );

    expect(BigInt(await time.latest())).to.be.lt(BigInt(params.deadline));
    await campaign.finalizeCampaign();
    expect(await campaign.state()).to.equal(CampaignState.EnExecution);
  });

  it("finalizes campaign without DoS when an investor is suspended and allows claimInitialShares + retroactive dividends upon reactivation", async function () {
    const {
      identityRegistry,
      investmentShares,
      notary,
      issuer,
      investor1,
      investor2,
      campaign,
      params,
    } = await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("5"); // 50 shares
    const a2 = ethers.parseEther("5"); // 50 shares (fundingGoal = 10 ETH)

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
        { value: a1 }
      );
    await campaign
      .connect(investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor2, investor2.address, DEFAULT_LEGAL_CID, a2, sigDeadline),
        { value: a2 }
      );

    await identityRegistry.connect(notary).suspendIdentity(investor1.address, "Pending AML check");
    await time.increaseTo(BigInt(params.deadline));

    // Security invariant: suspending one investor must NOT DoS finalization for all other investors
    await campaign.finalizeCampaign();
    expect(await campaign.state()).to.equal(CampaignState.EnExecution);

    const campaignId = await campaign.campaignId();
    expect(await investmentShares.balanceOf(investor2.address, campaignId)).to.equal(50n);
    expect(await investmentShares.balanceOf(investor1.address, campaignId)).to.equal(0n);

    // While still suspended, investor1 cannot claim initial shares
    await expect(campaign.connect(investor1).claimInitialShares()).to.be.revertedWithCustomError(
      campaign,
      "NotVerifiedAccount"
    );

    // Distribute 4 ETH operating revenue while investor1 is still suspended (2 ETH owed per 50 shares)
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("4") });

    // Notary reactivates investor1 -> claimInitialShares mints exact 50 shares
    await identityRegistry.connect(notary).reactivateIdentity(investor1.address);
    await expect(campaign.connect(investor1).claimInitialShares())
      .to.emit(campaign, "InitialSharesClaimed")
      .withArgs(investor1.address, 50n);

    expect(await investmentShares.balanceOf(investor1.address, campaignId)).to.equal(50n);

    // Double claim reverts
    await expect(campaign.connect(investor1).claimInitialShares()).to.be.revertedWithCustomError(
      campaign,
      "NoInitialSharesToClaim"
    );

    // Retroactive O(1) dividend from distribution while suspended is preserved and claimable
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("2")
    );
    await expect(() => campaign.connect(investor1).claimRevenue()).to.changeEtherBalances(
      [campaign, investor1],
      [-ethers.parseEther("2"), ethers.parseEther("2")]
    );
  });

  it("rejects a milestone vote on a strict 50/50 tie even with 100% quorum", async function () {
    const { issuer, investor1, investor2, campaign, params } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const half = ethers.parseEther("5");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, half, sigDeadline),
        { value: half }
      );
    await campaign
      .connect(investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor2, investor2.address, DEFAULT_LEGAL_CID, half, sigDeadline),
        { value: half }
      );

    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    await campaign.connect(issuer).submitMilestoneProof(0, "bafyProofTie");
    await campaign.connect(investor1).voteOnMilestone(0, true);
    await campaign.connect(investor2).voteOnMilestone(0, false);

    const m0 = await campaign.getMilestone(0);
    await time.increaseTo(m0.votingDeadline);

    await expect(campaign.finalizeMilestoneVote(0))
      .to.emit(campaign, "MilestoneVoteFinalized")
      .withArgs(0n, MilestoneStatus.Rejected, 50n, 50n, 1n);

    const m0After = await campaign.getMilestone(0);
    expect(m0After.status).to.equal(MilestoneStatus.Rejected);
  });

  it("blocks out-of-order, premature, and double milestone withdrawals", async function () {
    const { issuer, investor1, investor2, campaign, params } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const half = ethers.parseEther("5");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, half, sigDeadline),
        { value: half }
      );
    await campaign
      .connect(investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor2, investor2.address, DEFAULT_LEGAL_CID, half, sigDeadline),
        { value: half }
      );

    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    // Premature withdrawal before approval
    await expect(campaign.connect(issuer).withdrawMilestone(0)).to.be.revertedWithCustomError(
      campaign,
      "MilestoneNotApproved"
    );

    // Out-of-order withdrawal of milestone 1 before milestone 0 is paid
    await expect(campaign.connect(issuer).withdrawMilestone(1)).to.be.revertedWithCustomError(
      campaign,
      "InvalidMilestoneIndex"
    );

    // Approve and withdraw milestone 0
    await campaign.connect(issuer).submitMilestoneProof(0, "bafyM0");
    await campaign.connect(investor1).voteOnMilestone(0, true);
    await campaign.connect(investor2).voteOnMilestone(0, true);
    await campaign.finalizeMilestoneVote(0);
    await campaign.connect(issuer).withdrawMilestone(0);

    // Double withdrawal of milestone 0 reverts
    await expect(campaign.connect(issuer).withdrawMilestone(0)).to.be.revertedWithCustomError(
      campaign,
      "InvalidMilestoneIndex"
    );
  });

  it("blocks zero-share and unauthorized governance calls", async function () {
    const { identityRegistry, notary, issuer, investor1, buyer, stranger, campaign, params } =
      await loadFixture(setupCampaignFixture);
    await onboardUser(identityRegistry, notary, buyer, ROLE_MASK_INVESTOR, "BUYER_ZERO");

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const amount = ethers.parseEther("10");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, amount, sigDeadline),
        { value: amount }
      );
    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    // resolveDispute outside EnLitige reverts
    await expect(
      campaign.connect(notary).resolveDispute(true, 0, "bafyEarly")
    ).to.be.revertedWithCustomError(campaign, "InvalidCampaignState");

    // Verified zero-share holder cannot vote on milestone
    await campaign.connect(issuer).submitMilestoneProof(0, "bafyM0");
    await expect(
      campaign.connect(buyer).voteOnMilestone(0, true)
    ).to.be.revertedWithCustomError(campaign, "ZeroVotingPower");

    // Non-holder cannot initiate dispute after milestone deadline
    const m0 = await campaign.getMilestone(0);
    await time.increaseTo(m0.deadline + 1n);
    await expect(
      campaign.connect(stranger).initiateDispute(0, "bafyStrangerDispute")
    ).to.be.revertedWithCustomError(campaign, "UnauthorizedCaller");

    // Notary opens dispute
    await campaign.connect(notary).initiateDispute(0, "bafyNotaryDispute");

    // Non-notary cannot resolve dispute
    await expect(
      campaign.connect(stranger).resolveDispute(true, 0, "bafyHack")
    ).to.be.revertedWithCustomError(campaign, "UnauthorizedCaller");

    // Verified zero-share holder cannot voteConfirmDefault after grace period
    const graceEnd = (await campaign.disputeOpenedAt()) + (await campaign.DISPUTE_GRACE_PERIOD());
    await time.increaseTo(graceEnd + 1n);
    await expect(
      campaign.connect(buyer).voteConfirmDefault()
    ).to.be.revertedWithCustomError(campaign, "ZeroVotingPower");
  });

  it("blocks double claimDefaultRefund and withdrawIssuerDeposit in EnDefaut", async function () {
    const { notary, issuer, investor1, campaign, params, milestones } =
      await loadFixture(setupCampaignFixture);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const amount = ethers.parseEther("10");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, amount, sigDeadline),
        { value: amount }
      );
    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    await time.increaseTo(BigInt(milestones[0].deadline) + 1n);
    await campaign.connect(notary).initiateDispute(0, "bafyExp");
    await campaign.connect(notary).resolveDispute(true, 0, "bafyDefault");
    expect(await campaign.state()).to.equal(CampaignState.EnDefaut);

    await campaign.connect(investor1).claimDefaultRefund();
    await expect(campaign.connect(investor1).claimDefaultRefund()).to.be.revertedWithCustomError(
      campaign,
      "NoSharesForDefaultRefund"
    );

    await expect(campaign.connect(issuer).withdrawIssuerDeposit()).to.be.revertedWithCustomError(
      campaign,
      "DepositUnavailable"
    );
  });

  it("reverts direct plain ETH transfers with empty calldata", async function () {
    const { investor1, campaign } = await loadFixture(setupCampaignFixture);

    await expect(
      investor1.sendTransaction({
        to: await campaign.getAddress(),
        value: ethers.parseEther("1"),
      })
    ).to.be.reverted;
  });
});

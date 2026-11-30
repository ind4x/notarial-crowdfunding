import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import {
  DEFAULT_LEGAL_CID,
  ROLE_MASK_INVESTOR,
  ROLE_MASK_ISSUER,
  buildDefaultCampaignParams,
  createCampaignFromFactory,
  deployProtocolFixture,
  onboardUser,
  signInvestmentConsent,
} from "../helpers/protocolFixture";

describe("DividendsERC2222", function () {
  async function setupFundedCampaign(
    allocations: Array<{ signerIdx: "investor1" | "investor2" | "investor3"; eth: string }>,
    fundingGoalEth: string,
    sharePriceEth: string
  ) {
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
    await onboardUser(base.identityRegistry, base.notary, base.buyer, ROLE_MASK_INVESTOR, "BUYER");

    const fundingGoal = ethers.parseEther(fundingGoalEth);
    const sharePrice = ethers.parseEther(sharePriceEth);
    const { params, milestones } = await buildDefaultCampaignParams(base.notary.address, {
      fundingGoal,
      hardCap: fundingGoal,
      sharePrice,
    });
    const deposit = (fundingGoal * 500n) / 10_000n;
    const campaign = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      params,
      milestones,
      deposit
    );

    const now = await time.latest();
    const sigDeadline = now + 3600;
    for (const item of allocations) {
      const signer = base[item.signerIdx];
      const amount = ethers.parseEther(item.eth);
      const sig = await signInvestmentConsent(
        campaign,
        signer,
        signer.address,
        DEFAULT_LEGAL_CID,
        amount,
        sigDeadline
      );
      await campaign.connect(signer).invest(DEFAULT_LEGAL_CID, sigDeadline, sig, { value: amount });
    }

    await campaign.finalizeCampaign();
    const campaignId = await campaign.campaignId();

    return { ...base, campaign, campaignId, params, milestones };
  }

  it("distributes revenues proportionally in O(1) across multiple distributions", async function () {
    const { issuer, investor1, investor2, investor3, campaign } = await setupFundedCampaign(
      [
        { signerIdx: "investor1", eth: "3" }, // 30%
        { signerIdx: "investor2", eth: "4" }, // 40%
        { signerIdx: "investor3", eth: "3" }, // 30%
      ],
      "10",
      "0.1"
    );

    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("10") });

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("3")
    );
    expect(await campaign.withdrawableDividendOf(investor2.address)).to.equal(
      ethers.parseEther("4")
    );
    expect(await campaign.withdrawableDividendOf(investor3.address)).to.equal(
      ethers.parseEther("3")
    );

    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("5") });

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("4.5")
    );
    expect(await campaign.withdrawableDividendOf(investor2.address)).to.equal(
      ethers.parseEther("6")
    );
    expect(await campaign.withdrawableDividendOf(investor3.address)).to.equal(
      ethers.parseEther("4.5")
    );

    await expect(() => campaign.connect(investor1).claimRevenue()).to.changeEtherBalances(
      [campaign, investor1],
      [-ethers.parseEther("4.5"), ethers.parseEther("4.5")]
    );
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(0n);

    await expect(campaign.connect(investor1).claimRevenue()).to.be.revertedWithCustomError(
      campaign,
      "NoDividendAvailable"
    );
  });

  it("preserves exact dividends across partial ERC-1155 transfers before and after distribution", async function () {
    const { issuer, investor1, buyer, investmentShares, campaign, campaignId } =
      await setupFundedCampaign(
        [
          { signerIdx: "investor1", eth: "15" }, // 300 shares (30%)
          { signerIdx: "investor2", eth: "20" }, // 400 shares (40%)
          { signerIdx: "investor3", eth: "15" }, // 300 shares (30%)
        ],
        "50",
        "0.05"
      );

    // Distribution 1: 10 ETH -> investor1 earns 3 ETH
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("10") });
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("3")
    );

    // Investor1 transfers 100 shares (out of 300) to buyer BEFORE claiming
    await investmentShares
      .connect(investor1)
      .safeTransferFrom(investor1.address, buyer.address, campaignId, 100n, "0x");

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("3")
    );
    expect(await campaign.withdrawableDividendOf(buyer.address)).to.equal(0n);

    // Distribution 2: 10 ETH -> investor1 (200 shares = 20%) earns +2 ETH, buyer (100 shares = 10%) earns +1 ETH
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("10") });

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("5")
    );
    expect(await campaign.withdrawableDividendOf(buyer.address)).to.equal(
      ethers.parseEther("1")
    );

    await expect(() => campaign.connect(investor1).claimRevenue()).to.changeEtherBalances(
      [campaign, investor1],
      [-ethers.parseEther("5"), ethers.parseEther("5")]
    );
    await expect(() => campaign.connect(buyer).claimRevenue()).to.changeEtherBalances(
      [campaign, buyer],
      [-ethers.parseEther("1"), ethers.parseEther("1")]
    );
  });

  it("preserves accuracy when transferring to an existing holder who already claimed prior dividends", async function () {
    const { issuer, investor1, investor2, investmentShares, campaign, campaignId } =
      await setupFundedCampaign(
        [
          { signerIdx: "investor1", eth: "5" }, // 50 shares
          { signerIdx: "investor2", eth: "5" }, // 50 shares
        ],
        "10",
        "0.1"
      );

    // Dist 1: 10 ETH -> 5 ETH each
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("10") });

    // Investor2 claims 5 ETH
    await campaign.connect(investor2).claimRevenue();
    expect(await campaign.withdrawableDividendOf(investor2.address)).to.equal(0n);

    // Investor1 transfers ALL 50 shares to investor2 without claiming
    await investmentShares
      .connect(investor1)
      .safeTransferFrom(investor1.address, investor2.address, campaignId, 50n, "0x");

    // Investor1 must still be able to claim their 5 ETH even with 0 shares!
    expect(await investmentShares.balanceOf(investor1.address, campaignId)).to.equal(0n);
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("5")
    );
    expect(await campaign.withdrawableDividendOf(investor2.address)).to.equal(0n);

    // Dist 2: 4 ETH -> Investor2 now holds 100% of shares and earns all 4 ETH
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("4") });

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("5")
    );
    expect(await campaign.withdrawableDividendOf(investor2.address)).to.equal(
      ethers.parseEther("4")
    );

    await expect(() => campaign.connect(investor1).claimRevenue()).to.changeEtherBalances(
      [campaign, investor1],
      [-ethers.parseEther("5"), ethers.parseEther("5")]
    );
    await expect(() => campaign.connect(investor2).claimRevenue()).to.changeEtherBalances(
      [campaign, investor2],
      [-ethers.parseEther("4"), ethers.parseEther("4")]
    );
  });

  it("handles prime/indivisible amounts safely without underflow or insolvency", async function () {
    const { issuer, investor1, investor2, investor3, campaign } = await setupFundedCampaign(
      [
        { signerIdx: "investor1", eth: "1" },
        { signerIdx: "investor2", eth: "1" },
        { signerIdx: "investor3", eth: "1" },
      ],
      "3",
      "1"
    );

    // 1 ether / 3 shares leaves 1 wei remainder
    const oneEth = ethers.parseEther("1");
    await campaign.connect(issuer).distributeRevenue({ value: oneEth });

    const d1 = await campaign.withdrawableDividendOf(investor1.address);
    const d2 = await campaign.withdrawableDividendOf(investor2.address);
    const d3 = await campaign.withdrawableDividendOf(investor3.address);

    expect(d1).to.equal(oneEth / 3n);
    expect(d2).to.equal(oneEth / 3n);
    expect(d3).to.equal(oneEth / 3n);

    await campaign.connect(investor1).claimRevenue();
    await campaign.connect(investor2).claimRevenue();
    await campaign.connect(investor3).claimRevenue();

    // 1 wei dust remains safely in revenueEscrow without blocking any claim
    expect(await campaign.revenueEscrow()).to.equal(1n);
  });

  it("preserves earned dividends when shares are burned during claimDefaultRefund", async function () {
    const { notary, issuer, investor1, investor2, campaign, milestones } =
      await setupFundedCampaign(
        [
          { signerIdx: "investor1", eth: "5" },
          { signerIdx: "investor2", eth: "5" },
        ],
        "10",
        "0.1"
      );

    // Distribute 2 ETH revenue while EnExecution (1 ETH each)
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("2") });

    // Milestone 0 expires -> dispute -> default
    await time.increaseTo(BigInt(milestones[0].deadline) + 1n);
    await campaign.connect(investor1).initiateDispute(0, "bafyExpired");
    await campaign.connect(notary).resolveDispute(true, 0, "bafyDefault");

    // Claim default refund (burns investor1's shares)
    await campaign.connect(investor1).claimDefaultRefund();

    // Earned 1 ETH dividend must remain intact and claimable in EnDefaut
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("1")
    );
    await expect(() => campaign.connect(investor1).claimRevenue()).to.changeEtherBalances(
      [campaign, investor1],
      [-ethers.parseEther("1"), ethers.parseEther("1")]
    );
  });

  it("enforces state and caller guards on distributeRevenue and claimRevenue", async function () {
    const { identityRegistry, investor1, stranger, campaignFactory, notary, issuer } =
      await loadFixture(deployProtocolFixture);
    await onboardUser(identityRegistry, notary, issuer, ROLE_MASK_ISSUER, "ISS");
    await onboardUser(identityRegistry, notary, investor1, ROLE_MASK_INVESTOR, "INV");

    const { params, milestones } = await buildDefaultCampaignParams(notary.address);
    const campaign = await createCampaignFromFactory(
      campaignFactory,
      issuer,
      params,
      milestones,
      ethers.parseEther("0.5")
    );

    // Active state rejects distributeRevenue and claimRevenue
    await expect(
      campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("1") })
    ).to.be.revertedWithCustomError(campaign, "InvalidStateForRevenue");

    await expect(campaign.connect(investor1).claimRevenue()).to.be.revertedWithCustomError(
      campaign,
      "InvalidStateForRevenue"
    );

    // Non-issuer cannot call distributeRevenue
    await expect(
      campaign.connect(stranger).distributeRevenue({ value: ethers.parseEther("1") })
    ).to.be.revertedWithCustomError(campaign, "OnlyIssuer");
  });

  it("keeps withdrawableDividendOf strictly unchanged across self-transfers", async function () {
    const { issuer, investor1, investmentShares, campaign, campaignId } =
      await setupFundedCampaign(
        [
          { signerIdx: "investor1", eth: "5" }, // 50 shares
          { signerIdx: "investor2", eth: "5" }, // 50 shares
        ],
        "10",
        "0.1"
      );

    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("4") });
    const beforeSelfTransfer = await campaign.withdrawableDividendOf(investor1.address);
    expect(beforeSelfTransfer).to.equal(ethers.parseEther("2"));

    // Self-transfer of 20 shares
    await investmentShares
      .connect(investor1)
      .safeTransferFrom(investor1.address, investor1.address, campaignId, 20n, "0x");

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(beforeSelfTransfer);

    // Subsequent distribution
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("6") });
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("5")
    );
  });

  it("maintains exact conservation across chained transfers (investor1 -> investor2 -> buyer) and 3 distributions", async function () {
    const {
      issuer,
      investor1,
      investor2,
      buyer,
      investmentShares,
      campaign,
      campaignId,
    } = await setupFundedCampaign(
      [
        { signerIdx: "investor1", eth: "6" }, // 60 shares
        { signerIdx: "investor2", eth: "4" }, // 40 shares
      ],
      "10",
      "0.1"
    );

    const d1 = ethers.parseEther("1.2345");
    const d2 = ethers.parseEther("2.3456");
    const d3 = ethers.parseEther("3.4567");
    const totalDistributed = d1 + d2 + d3;

    // Distribution 1 (60 / 40 / 0)
    await campaign.connect(issuer).distributeRevenue({ value: d1 });

    // Transfer 1: investor1 -> investor2 (30 shares) => balances (30 / 70 / 0)
    await investmentShares
      .connect(investor1)
      .safeTransferFrom(investor1.address, investor2.address, campaignId, 30n, "0x");

    // Distribution 2 (30 / 70 / 0)
    await campaign.connect(issuer).distributeRevenue({ value: d2 });

    // Transfer 2: investor2 -> buyer (50 shares) => balances (30 / 20 / 50)
    await investmentShares
      .connect(investor2)
      .safeTransferFrom(investor2.address, buyer.address, campaignId, 50n, "0x");

    // Distribution 3 (30 / 20 / 50)
    await campaign.connect(issuer).distributeRevenue({ value: d3 });

    const c1 = await campaign.withdrawableDividendOf(investor1.address);
    const c2 = await campaign.withdrawableDividendOf(investor2.address);
    const c3 = await campaign.withdrawableDividendOf(buyer.address);

    await campaign.connect(investor1).claimRevenue();
    await campaign.connect(investor2).claimRevenue();
    await campaign.connect(buyer).claimRevenue();

    const totalClaimed = c1 + c2 + c3;
    expect(totalClaimed).to.be.lte(totalDistributed);
    expect(totalDistributed - totalClaimed).to.be.lte(10n);
    expect(await campaign.revenueEscrow()).to.equal(totalDistributed - totalClaimed);
  });

  it("reverts distributeRevenue with zero value, in Echouee, and in EnDefaut, but succeeds in Cloturee", async function () {
    // 1. Echouee campaign
    const base = await loadFixture(deployProtocolFixture);
    await onboardUser(base.identityRegistry, base.notary, base.issuer, ROLE_MASK_ISSUER, "ISS_E");
    await onboardUser(base.identityRegistry, base.notary, base.investor1, ROLE_MASK_INVESTOR, "INV_E");

    const { params: pFail, milestones: mFail } = await buildDefaultCampaignParams(base.notary.address);
    const failedCampaign = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      pFail,
      mFail,
      ethers.parseEther("0.5")
    );
    await time.increaseTo(BigInt(pFail.deadline) + 1n);
    await failedCampaign.finalizeCampaign();

    await expect(
      failedCampaign.connect(base.issuer).distributeRevenue({ value: ethers.parseEther("1") })
    ).to.be.revertedWithCustomError(failedCampaign, "InvalidStateForRevenue");

    // 2. Funded campaign: ZeroRevenueAmount, Cloturee, and EnDefaut
    const { notary, issuer, investor1, investor2, campaign } = await setupFundedCampaign(
      [
        { signerIdx: "investor1", eth: "5" },
        { signerIdx: "investor2", eth: "5" },
      ],
      "10",
      "0.1"
    );

    await expect(
      campaign.connect(issuer).distributeRevenue({ value: 0n })
    ).to.be.revertedWithCustomError(campaign, "ZeroRevenueAmount");

    // Complete all 3 milestones -> Cloturee
    for (let i = 0; i < 3; i++) {
      await campaign.connect(issuer).submitMilestoneProof(i, `bafyProof${i}`);
      await campaign.connect(investor1).voteOnMilestone(i, true);
      await campaign.connect(investor2).voteOnMilestone(i, true);
      await campaign.finalizeMilestoneVote(i);
      await campaign.connect(issuer).withdrawMilestone(i);
    }

    // distributeRevenue succeeds in Cloturee
    await expect(
      campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("2") })
    ).to.emit(campaign, "RevenueDistributed");
    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("1")
    );

    // 3. EnDefaut campaign rejects distributeRevenue
    const { notary: n2, issuer: i2, campaign: defCampaign, milestones: m2 } = await setupFundedCampaign(
      [
        { signerIdx: "investor1", eth: "5" },
        { signerIdx: "investor2", eth: "5" },
      ],
      "10",
      "0.1"
    );
    await time.increaseTo(BigInt(m2[0].deadline) + 1n);
    await defCampaign.connect(n2).initiateDispute(0, "bafyExp");
    await defCampaign.connect(n2).resolveDispute(true, 0, "bafyDefault");
    await expect(
      defCampaign.connect(i2).distributeRevenue({ value: ethers.parseEther("1") })
    ).to.be.revertedWithCustomError(defCampaign, "InvalidStateForRevenue");
  });
});

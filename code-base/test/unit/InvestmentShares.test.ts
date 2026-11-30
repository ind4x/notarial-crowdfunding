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

describe("InvestmentShares", function () {
  async function setupTwoCampaignsFixture() {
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
    await onboardUser(base.identityRegistry, base.notary, base.buyer, ROLE_MASK_INVESTOR, "BUYER");

    const { params: p1, milestones: m1 } = await buildDefaultCampaignParams(base.notary.address, {
      fundingGoal: ethers.parseEther("10"),
      hardCap: ethers.parseEther("10"),
      sharePrice: ethers.parseEther("0.1"),
    });
    const campaign1 = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      p1,
      m1,
      ethers.parseEther("0.5")
    );
    const id1 = await campaign1.campaignId();

    const { params: p2, milestones: m2 } = await buildDefaultCampaignParams(base.notary.address, {
      fundingGoal: ethers.parseEther("10"),
      hardCap: ethers.parseEther("10"),
      sharePrice: ethers.parseEther("0.1"),
    });
    const campaign2 = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      p2,
      m2,
      ethers.parseEther("0.5")
    );
    const id2 = await campaign2.campaignId();

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("6");
    const a2 = ethers.parseEther("4");

    for (const c of [campaign1, campaign2]) {
      await c
        .connect(base.investor1)
        .invest(
          DEFAULT_LEGAL_CID,
          sigDeadline,
          await signInvestmentConsent(c, base.investor1, base.investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
          { value: a1 }
        );
      await c
        .connect(base.investor2)
        .invest(
          DEFAULT_LEGAL_CID,
          sigDeadline,
          await signInvestmentConsent(c, base.investor2, base.investor2.address, DEFAULT_LEGAL_CID, a2, sigDeadline),
          { value: a2 }
        );
      await c.finalizeCampaign();
    }

    return { ...base, campaign1, campaign2, id1, id2 };
  }

  it("reverts direct P2P safeTransferFrom to a non-KYC recipient", async function () {
    const { investmentShares, investor1, stranger, id1 } = await loadFixture(setupTwoCampaignsFixture);

    await expect(
      investmentShares
        .connect(investor1)
        .safeTransferFrom(investor1.address, stranger.address, id1, 10n, "0x")
    )
      .to.be.revertedWithCustomError(investmentShares, "RecipientNotKycVerified")
      .withArgs(stranger.address);
  });

  it("reverts direct P2P safeTransferFrom from a SUSPENDED or REVOKED sender", async function () {
    const { identityRegistry, investmentShares, notary, investor1, investor2, buyer, id1 } =
      await loadFixture(setupTwoCampaignsFixture);

    await identityRegistry.connect(notary).suspendIdentity(investor1.address, "AML review");
    await expect(
      investmentShares
        .connect(investor1)
        .safeTransferFrom(investor1.address, buyer.address, id1, 10n, "0x")
    )
      .to.be.revertedWithCustomError(investmentShares, "SenderNotKycVerified")
      .withArgs(investor1.address);

    await identityRegistry.connect(notary).revokeIdentity(investor2.address, "Fraud");
    await expect(
      investmentShares
        .connect(investor2)
        .safeTransferFrom(investor2.address, buyer.address, id1, 10n, "0x")
    )
      .to.be.revertedWithCustomError(investmentShares, "SenderNotKycVerified")
      .withArgs(investor2.address);
  });

  it("reverts direct P2P safeTransferFrom when campaign is in EnDefaut", async function () {
    const { investmentShares, notary, investor1, buyer, campaign1, id1 } =
      await loadFixture(setupTwoCampaignsFixture);

    const m0 = await campaign1.getMilestone(0);
    await time.increaseTo(m0.deadline + 1n);
    await campaign1.connect(notary).initiateDispute(0, "bafyDispute");
    await campaign1.connect(notary).resolveDispute(true, 0, "Issuer abandoned project");

    await expect(
      investmentShares
        .connect(investor1)
        .safeTransferFrom(investor1.address, buyer.address, id1, 10n, "0x")
    )
      .to.be.revertedWithCustomError(investmentShares, "TransfersDisabledInDefault")
      .withArgs(id1);
  });

  it("enforces admin, factory, and campaign access guards", async function () {
    const { investmentShares, notary, stranger, investor1, id1 } =
      await loadFixture(setupTwoCampaignsFixture);

    await expect(
      investmentShares.connect(stranger).setFactory(stranger.address)
    ).to.be.revertedWithCustomError(investmentShares, "AccessControlUnauthorizedAccount");

    await expect(
      investmentShares.connect(notary).setFactory(ethers.ZeroAddress)
    ).to.be.revertedWithCustomError(investmentShares, "ZeroAddress");

    await expect(
      investmentShares.connect(stranger).registerCampaignToken(999n, stranger.address)
    ).to.be.revertedWithCustomError(investmentShares, "OnlyFactory");

    // Temporarily point factory to notary to test duplicate registration guard
    const originalFactory = await investmentShares.factoryAddress();
    await investmentShares.connect(notary).setFactory(notary.address);
    await expect(
      investmentShares.connect(notary).registerCampaignToken(id1, stranger.address)
    )
      .to.be.revertedWithCustomError(investmentShares, "CampaignAlreadyRegistered")
      .withArgs(id1);
    await investmentShares.connect(notary).setFactory(originalFactory);

    await expect(
      investmentShares.connect(stranger).mintBatchFromCampaign(investor1.address, id1, 5n)
    )
      .to.be.revertedWithCustomError(investmentShares, "OnlyCampaignContract")
      .withArgs(id1);

    await expect(
      investmentShares.connect(stranger).burnFromCampaign(investor1.address, id1, 5n)
    )
      .to.be.revertedWithCustomError(investmentShares, "OnlyCampaignContract")
      .withArgs(id1);
  });

  it("executes safeBatchTransferFrom across two campaigns and synchronizes ERC-2222 dividends", async function () {
    const { investmentShares, issuer, investor1, buyer, campaign1, campaign2, id1, id2 } =
      await loadFixture(setupTwoCampaignsFixture);

    // Distribute 1 ETH on campaign1 and 2 ETH on campaign2 before transfer
    await campaign1.connect(issuer).distributeRevenue({ value: ethers.parseEther("1") });
    await campaign2.connect(issuer).distributeRevenue({ value: ethers.parseEther("2") });

    const inv1Div1Before = await campaign1.withdrawableDividendOf(investor1.address);
    const inv1Div2Before = await campaign2.withdrawableDividendOf(investor1.address);
    expect(inv1Div1Before).to.equal(ethers.parseEther("0.6"));
    expect(inv1Div2Before).to.equal(ethers.parseEther("1.2"));

    await investmentShares
      .connect(investor1)
      .safeBatchTransferFrom(investor1.address, buyer.address, [id1, id2], [20n, 30n], "0x");

    expect(await investmentShares.balanceOf(buyer.address, id1)).to.equal(20n);
    expect(await investmentShares.balanceOf(buyer.address, id2)).to.equal(30n);
    expect(await investmentShares.balanceOf(investor1.address, id1)).to.equal(40n);
    expect(await investmentShares.balanceOf(investor1.address, id2)).to.equal(30n);

    // Pre-transfer earned dividends remain with investor1, buyer gets 0 from past distributions
    expect(await campaign1.withdrawableDividendOf(investor1.address)).to.equal(inv1Div1Before);
    expect(await campaign2.withdrawableDividendOf(investor1.address)).to.equal(inv1Div2Before);
    expect(await campaign1.withdrawableDividendOf(buyer.address)).to.equal(0n);
    expect(await campaign2.withdrawableDividendOf(buyer.address)).to.equal(0n);

    // Subsequent distribution reflects new balances (buyer: 20% on c1, 30% on c2)
    await campaign1.connect(issuer).distributeRevenue({ value: ethers.parseEther("1") });
    await campaign2.connect(issuer).distributeRevenue({ value: ethers.parseEther("1") });

    expect(await campaign1.withdrawableDividendOf(buyer.address)).to.equal(ethers.parseEther("0.2"));
    expect(await campaign2.withdrawableDividendOf(buyer.address)).to.equal(ethers.parseEther("0.3"));
  });

  it("reverts safeBatchTransferFrom atomically if one of the two campaigns has an active vote lock", async function () {
    const { investmentShares, issuer, investor1, buyer, campaign1, id1, id2 } =
      await loadFixture(setupTwoCampaignsFixture);

    await campaign1.connect(issuer).submitMilestoneProof(0, "bafyproof0");
    await campaign1.connect(investor1).voteOnMilestone(0, true);

    await expect(
      investmentShares
        .connect(investor1)
        .safeBatchTransferFrom(investor1.address, buyer.address, [id1, id2], [10n, 10n], "0x")
    ).to.be.revertedWithCustomError(investmentShares, "SharesLockedDuringActiveVote");

    // Atomic rollback: neither campaign1 nor campaign2 balances changed
    expect(await investmentShares.balanceOf(buyer.address, id1)).to.equal(0n);
    expect(await investmentShares.balanceOf(buyer.address, id2)).to.equal(0n);
    expect(await investmentShares.balanceOf(investor1.address, id1)).to.equal(60n);
    expect(await investmentShares.balanceOf(investor1.address, id2)).to.equal(60n);
  });
});

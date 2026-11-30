import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import {
  ROLE_MASK_INVESTOR,
  ROLE_MASK_ISSUER,
  buildDefaultCampaignParams,
  createCampaignFromFactory,
  deployProtocolFixture,
  onboardUser,
} from "../helpers/protocolFixture";

describe("CampaignFactory", function () {
  async function setupFactoryFixture() {
    const base = await loadFixture(deployProtocolFixture);
    await onboardUser(base.identityRegistry, base.notary, base.issuer, ROLE_MASK_ISSUER, "ISSUER_1");
    await onboardUser(
      base.identityRegistry,
      base.notary,
      base.secondIssuer,
      ROLE_MASK_ISSUER,
      "ISSUER_2"
    );
    await onboardUser(
      base.identityRegistry,
      base.notary,
      base.investor1,
      ROLE_MASK_INVESTOR,
      "INV_1"
    );
    return base;
  }

  it("rejects unauthorized issuers and invalid designated notaries", async function () {
    const { notary, issuer, investor1, stranger, identityRegistry, campaignFactory } =
      await loadFixture(setupFactoryFixture);

    const { params, milestones } = await buildDefaultCampaignParams(notary.address);
    const deposit = ethers.parseEther("0.5");

    // Stranger (NONE) cannot create a campaign
    await expect(
      campaignFactory.connect(stranger).createCampaign(params, milestones, { value: deposit })
    ).to.be.revertedWithCustomError(campaignFactory, "UnauthorizedIssuer");

    // Investor without ISSUER_ROLE cannot create a campaign
    await expect(
      campaignFactory.connect(investor1).createCampaign(params, milestones, { value: deposit })
    ).to.be.revertedWithCustomError(campaignFactory, "UnauthorizedIssuer");

    // Suspended issuer cannot create a campaign
    await identityRegistry.connect(notary).suspendIdentity(issuer.address, "Audit");
    await expect(
      campaignFactory.connect(issuer).createCampaign(params, milestones, { value: deposit })
    ).to.be.revertedWithCustomError(campaignFactory, "UnauthorizedIssuer");
    await identityRegistry.connect(notary).reactivateIdentity(issuer.address);

    // Zero address notary
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, designatedNotary: ethers.ZeroAddress }, milestones, {
          value: deposit,
        })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidDesignatedNotary");

    // Non-notary address
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, designatedNotary: investor1.address }, milestones, {
          value: deposit,
        })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidDesignatedNotary");
  });

  it("validates financial grid, issuer deposit, and campaign metadata", async function () {
    const { notary, issuer, campaignFactory } = await loadFixture(setupFactoryFixture);
    const { params, milestones } = await buildDefaultCampaignParams(notary.address);
    const minDeposit = ethers.parseEther("0.5"); // 5% of 10 ETH

    // fundingGoal == 0
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, fundingGoal: 0 }, milestones, { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidFinancialGrid");

    // hardCap < fundingGoal
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, hardCap: ethers.parseEther("9") }, milestones, {
          value: minDeposit,
        })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidFinancialGrid");

    // sharePrice == 0
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, sharePrice: 0 }, milestones, { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidFinancialGrid");

    // fundingGoal % sharePrice != 0
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, sharePrice: ethers.parseEther("0.3") }, milestones, {
          value: minDeposit,
        })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidFinancialGrid");

    // hardCap % sharePrice != 0
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, hardCap: ethers.parseEther("10.05") }, milestones, {
          value: minDeposit,
        })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidFinancialGrid");

    // Insufficient issuer deposit (< 5%)
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign(params, milestones, { value: minDeposit - 1n })
    ).to.be.revertedWithCustomError(campaignFactory, "InsufficientIssuerDeposit");

    // Deadline in the past
    const now = await time.latest();
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, deadline: now }, milestones, { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidCampaignMetadata");

    // Zero milestoneVotePeriod
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, milestoneVotePeriod: 0 }, milestones, { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidCampaignMetadata");

    // Empty legalDocCid
    await expect(
      campaignFactory
        .connect(issuer)
        .createCampaign({ ...params, legalDocCid: "" }, milestones, { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidCampaignMetadata");
  });

  it("validates milestone count, BPS sum, and strictly monotonic deadlines", async function () {
    const { notary, issuer, campaignFactory } = await loadFixture(setupFactoryFixture);
    const { params, milestones } = await buildDefaultCampaignParams(notary.address);
    const minDeposit = ethers.parseEther("0.5");

    // 0 milestones
    await expect(
      campaignFactory.connect(issuer).createCampaign(params, [], { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidMilestoneCount");

    // > 10 milestones
    const tooMany = Array.from({ length: 11 }, (_, idx) => ({
      title: `M${idx}`,
      percentageBps: idx === 10 ? 1000 : 900,
      deadline: BigInt(params.deadline) + BigInt((idx + 1) * 86400),
    }));
    await expect(
      campaignFactory.connect(issuer).createCampaign(params, tooMany, { value: minDeposit })
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidMilestoneCount");

    // Zero BPS milestone
    await expect(
      campaignFactory.connect(issuer).createCampaign(
        params,
        [
          { ...milestones[0], percentageBps: 0 },
          { ...milestones[1], percentageBps: 6000 },
          { ...milestones[2], percentageBps: 4000 },
        ],
        { value: minDeposit }
      )
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidMilestoneBpsSum");

    // BPS sum != 10000
    await expect(
      campaignFactory.connect(issuer).createCampaign(
        params,
        [
          { ...milestones[0], percentageBps: 5000 },
          { ...milestones[1], percentageBps: 4000 },
        ],
        { value: minDeposit }
      )
    ).to.be.revertedWithCustomError(campaignFactory, "InvalidMilestoneBpsSum");

    // First milestone deadline <= campaign deadline
    await expect(
      campaignFactory.connect(issuer).createCampaign(
        params,
        [
          { ...milestones[0], deadline: params.deadline },
          milestones[1],
          milestones[2],
        ],
        { value: minDeposit }
      )
    ).to.be.revertedWithCustomError(campaignFactory, "NonMonotonicMilestoneDeadlines");

    // Non-monotonic milestone deadline (m2 <= m1)
    await expect(
      campaignFactory.connect(issuer).createCampaign(
        params,
        [
          milestones[0],
          { ...milestones[1], deadline: milestones[0].deadline },
          milestones[2],
        ],
        { value: minDeposit }
      )
    ).to.be.revertedWithCustomError(campaignFactory, "NonMonotonicMilestoneDeadlines");
  });

  it("deploys isolated campaigns, registers them on Shares and Market, and supports pagination", async function () {
    const {
      notary,
      issuer,
      secondIssuer,
      campaignFactory,
      investmentShares,
      secondaryMarket,
    } = await loadFixture(setupFactoryFixture);

    const deposit = ethers.parseEther("0.5");

    const cfg1 = await buildDefaultCampaignParams(notary.address, { legalDocCid: "cid-1" });
    const c1 = await createCampaignFromFactory(
      campaignFactory,
      issuer,
      cfg1.params,
      cfg1.milestones,
      deposit
    );
    const c1Addr = await c1.getAddress();

    const cfg2 = await buildDefaultCampaignParams(notary.address, { legalDocCid: "cid-2" });
    const c2 = await createCampaignFromFactory(
      campaignFactory,
      secondIssuer,
      cfg2.params,
      cfg2.milestones,
      deposit
    );
    const c2Addr = await c2.getAddress();

    const cfg3 = await buildDefaultCampaignParams(notary.address, { legalDocCid: "cid-3" });
    const c3 = await createCampaignFromFactory(
      campaignFactory,
      issuer,
      cfg3.params,
      cfg3.milestones,
      deposit
    );
    const c3Addr = await c3.getAddress();

    expect(await campaignFactory.getCampaignsCount()).to.equal(3n);
    expect(await campaignFactory.campaignById(1)).to.equal(c1Addr);
    expect(await campaignFactory.campaignById(2)).to.equal(c2Addr);
    expect(await campaignFactory.campaignById(3)).to.equal(c3Addr);
    expect(await campaignFactory.isRegisteredCampaign(c1Addr)).to.equal(true);

    expect(await investmentShares.campaignByTokenId(1)).to.equal(c1Addr);
    expect(await investmentShares.campaignByTokenId(2)).to.equal(c2Addr);
    expect(await secondaryMarket.campaignById(1)).to.equal(c1Addr);
    expect(await secondaryMarket.campaignById(2)).to.equal(c2Addr);

    expect(await campaignFactory.getCampaignsPaginated(0, 2)).to.deep.equal([c1Addr, c2Addr]);
    expect(await campaignFactory.getCampaignsPaginated(2, 5)).to.deep.equal([c3Addr]);
    expect(await campaignFactory.getCampaignsPaginated(3, 2)).to.deep.equal([]);
    expect(await campaignFactory.getCampaignsPaginated(0, 0)).to.deep.equal([]);

    expect(await campaignFactory.getCampaignsByIssuer(issuer.address)).to.deep.equal([
      c1Addr,
      c3Addr,
    ]);
    expect(await campaignFactory.getCampaignsByIssuer(secondIssuer.address)).to.deep.equal([
      c2Addr,
    ]);
  });
});

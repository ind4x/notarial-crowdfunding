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
  signShareTransferAgreement,
} from "../helpers/protocolFixture";

describe("Integration: Riad de Fes Full Lifecycle", function () {
  it("executes the complete Riad de Fes 50 ETH lifecycle, milestones, O(1) dividends, P2P market, and Cloturee", async function () {
    const {
      notary,
      issuer: youssef,
      investor1: salma,
      investor2: omar,
      investor3: karim,
      buyer: nadia,
      stranger: visitor,
      identityRegistry,
      investmentShares,
      secondaryMarket,
      campaignFactory,
    } = await loadFixture(deployProtocolFixture);

    // 1. KYC Onboarding
    await onboardUser(identityRegistry, notary, youssef, ROLE_MASK_ISSUER, "CIN_YOUSSEF");
    await onboardUser(identityRegistry, notary, salma, ROLE_MASK_INVESTOR, "CIN_SALMA");
    await onboardUser(identityRegistry, notary, omar, ROLE_MASK_INVESTOR, "CIN_OMAR");
    await onboardUser(identityRegistry, notary, karim, ROLE_MASK_INVESTOR, "CIN_KARIM");
    await onboardUser(identityRegistry, notary, nadia, ROLE_MASK_INVESTOR, "CIN_NADIA");

    expect(await identityRegistry.isVerified(visitor.address)).to.equal(false);

    // 2. Campaign Creation: 50 ETH goal, 0.05 ETH sharePrice (1000 shares), 5% deposit = 2.5 ETH
    const fundingGoal = ethers.parseEther("50");
    const sharePrice = ethers.parseEther("0.05");
    const issuerDeposit = ethers.parseEther("2.5");

    const { params, milestones } = await buildDefaultCampaignParams(notary.address, {
      fundingGoal,
      hardCap: fundingGoal,
      sharePrice,
    });

    const campaign = await createCampaignFromFactory(
      campaignFactory,
      youssef,
      params,
      milestones,
      issuerDeposit
    );
    const campaignId = await campaign.campaignId();
    const campaignAddr = await campaign.getAddress();

    // Grant encrypted document access to verified investors
    await campaign.connect(youssef).grantDocumentAccess(salma.address, DEFAULT_WRAPPED_KEY);
    await campaign.connect(youssef).grantDocumentAccess(omar.address, DEFAULT_WRAPPED_KEY);
    await campaign.connect(youssef).grantDocumentAccess(karim.address, DEFAULT_WRAPPED_KEY);

    // 3. EIP-712 Fundraising: Salma 15 ETH, Omar 20 ETH, Karim 15 ETH
    const now = await time.latest();
    const sigDeadline = now + 3600;

    const salmaEth = ethers.parseEther("15");
    const omarEth = ethers.parseEther("20");
    const karimEth = ethers.parseEther("15");

    await campaign
      .connect(salma)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, salma, salma.address, DEFAULT_LEGAL_CID, salmaEth, sigDeadline),
        { value: salmaEth }
      );
    await campaign
      .connect(omar)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, omar, omar.address, DEFAULT_LEGAL_CID, omarEth, sigDeadline),
        { value: omarEth }
      );
    await campaign
      .connect(karim)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, karim, karim.address, DEFAULT_LEGAL_CID, karimEth, sigDeadline),
        { value: karimEth }
      );

    // Advance time to campaign deadline and finalize -> EnExecution + mint 1000 shares
    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    expect(await campaign.state()).to.equal(2n); // EnExecution
    expect(await investmentShares["totalSupply(uint256)"](campaignId)).to.equal(1000n);
    expect(await investmentShares.balanceOf(salma.address, campaignId)).to.equal(300n);
    expect(await investmentShares.balanceOf(omar.address, campaignId)).to.equal(400n);
    expect(await investmentShares.balanceOf(karim.address, campaignId)).to.equal(300n);

    // 4. Sequential Milestone Governance (40% = 20 ETH, 35% = 17.5 ETH, 25% = 12.5 ETH)
    const expectedTranches = [
      ethers.parseEther("20"),
      ethers.parseEther("17.5"),
      ethers.parseEther("12.5"),
    ];

    for (let i = 0; i < 3; i++) {
      await campaign.connect(youssef).submitMilestoneProof(i, `bafyRiadProof_M${i}`);
      await campaign.connect(salma).voteOnMilestone(i, true); // 300
      await campaign.connect(omar).voteOnMilestone(i, true); // +400 = 700 (70% > 50% quorum)

      const m = await campaign.getMilestone(i);
      await time.increaseTo(m.votingDeadline);
      await campaign.finalizeMilestoneVote(i);

      await expect(() => campaign.connect(youssef).withdrawMilestone(i)).to.changeEtherBalances(
        [campaign, youssef],
        [-expectedTranches[i], expectedTranches[i]]
      );
    }

    expect(await campaign.state()).to.equal(5n); // Cloturee
    expect(await campaign.principalEscrow()).to.equal(0n);

    // Youssef withdraws his 2.5 ETH issuer deposit
    await expect(() => campaign.connect(youssef).withdrawIssuerDeposit()).to.changeEtherBalances(
      [campaign, youssef],
      [-issuerDeposit, issuerDeposit]
    );
    expect(await campaign.issuerDepositBalance()).to.equal(0n);

    // 5. Operating Revenue Distribution 1 (10 ETH) & Secondary Market P2P Trade
    await campaign.connect(youssef).distributeRevenue({ value: ethers.parseEther("10") });
    expect(await campaign.withdrawableDividendOf(salma.address)).to.equal(ethers.parseEther("3"));

    // Salma lists 100 shares for 6 ETH without claiming her 3 ETH dividend first
    const marketAddr = await secondaryMarket.getAddress();
    await investmentShares.connect(salma).setApprovalForAll(marketAddr, true);
    const salePrice = ethers.parseEther("6");
    await secondaryMarket.connect(salma).createListing(campaignId, 100n, salePrice);

    const marketNow = await time.latest();
    const marketSigDeadline = marketNow + 3600;
    const nadiaSig = await signShareTransferAgreement(secondaryMarket, nadia, {
      listingId: 1n,
      campaignId,
      seller: salma.address,
      buyer: nadia.address,
      shareAmount: 100n,
      totalPriceWei: salePrice,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline: marketSigDeadline,
    });

    await secondaryMarket
      .connect(nadia)
      .buyShares(1n, marketSigDeadline, nadiaSig, { value: salePrice });

    expect(await investmentShares.balanceOf(salma.address, campaignId)).to.equal(200n);
    expect(await investmentShares.balanceOf(nadia.address, campaignId)).to.equal(100n);

    await expect(() => secondaryMarket.connect(salma).withdrawProceeds()).to.changeEtherBalances(
      [secondaryMarket, salma],
      [-salePrice, salePrice]
    );

    // Operating Revenue Distribution 2 (10 ETH)
    await campaign.connect(youssef).distributeRevenue({ value: ethers.parseEther("10") });

    // Verify exact O(1) claims for all 4 holders
    const expectedClaims: Array<[typeof salma, bigint]> = [
      [salma, ethers.parseEther("5")], // 3 ETH (300/1000) + 2 ETH (200/1000)
      [nadia, ethers.parseEther("1")], // 0 ETH + 1 ETH (100/1000)
      [omar, ethers.parseEther("8")], // 4 ETH + 4 ETH
      [karim, ethers.parseEther("6")], // 3 ETH + 3 ETH
    ];

    for (const [holder, expected] of expectedClaims) {
      expect(await campaign.withdrawableDividendOf(holder.address)).to.equal(expected);
      await expect(() => campaign.connect(holder).claimRevenue()).to.changeEtherBalances(
        [campaign, holder],
        [-expected, expected]
      );
    }

    // 6. Final balance invariants
    expect(await campaign.principalEscrow()).to.equal(0n);
    expect(await campaign.issuerDepositBalance()).to.equal(0n);
    expect(await campaign.revenueEscrow()).to.equal(0n);
    expect(await ethers.provider.getBalance(campaignAddr)).to.equal(0n);
  });
});

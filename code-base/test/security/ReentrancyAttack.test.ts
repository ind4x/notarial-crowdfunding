import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, setBalance, time } from "@nomicfoundation/hardhat-network-helpers";
import {
  DEFAULT_LEGAL_CID,
  DEFAULT_PUBLIC_KEY,
  ROLE_MASK_INVESTOR,
  ROLE_MASK_ISSUER,
  buildDefaultCampaignParams,
  createCampaignFromFactory,
  deployProtocolFixture,
  onboardUser,
  signInvestmentConsent,
  signShareTransferAgreement,
} from "../helpers/protocolFixture";

describe("Security: ReentrancyAttack & Balance Manipulation", function () {
  async function deployAttackerSetup(fundingGoalEth = "10", hardCapEth = "10") {
    const base = await loadFixture(deployProtocolFixture);
    await onboardUser(base.identityRegistry, base.notary, base.issuer, ROLE_MASK_ISSUER, "ISSUER");
    await onboardUser(
      base.identityRegistry,
      base.notary,
      base.investor1,
      ROLE_MASK_INVESTOR,
      "INV1"
    );
    await onboardUser(base.identityRegistry, base.notary, base.buyer, ROLE_MASK_INVESTOR, "BUYER");

    const { params, milestones } = await buildDefaultCampaignParams(base.notary.address, {
      fundingGoal: ethers.parseEther(fundingGoalEth),
      hardCap: ethers.parseEther(hardCapEth),
      sharePrice: ethers.parseEther("0.1"),
    });
    const deposit = ethers.parseEther("1");
    const campaign = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      params,
      milestones,
      deposit
    );
    const campaignAddr = await campaign.getAddress();

    const AttackerFactory = await ethers.getContractFactory("ReentrancyAttacker");
    const attacker = await AttackerFactory.connect(base.stranger).deploy(campaignAddr);
    await attacker.waitForDeployment();
    const attackerAddr = await attacker.getAddress();

    await attacker
      .connect(base.stranger)
      .setTargetMarket(await base.secondaryMarket.getAddress());
    await attacker
      .connect(base.stranger)
      .submitKycRequest(await base.identityRegistry.getAddress(), DEFAULT_PUBLIC_KEY);
    await base.identityRegistry
      .connect(base.notary)
      .verifyIdentity(
        attackerAddr,
        ethers.keccak256(ethers.toUtf8Bytes("ATTACKER_KYC")),
        ROLE_MASK_INVESTOR,
        "0x"
      );

    return { ...base, campaign, attacker, attackerAddr, params, milestones, deposit };
  }

  it("blocks reentrancy on InvestmentCampaign.refund() in Echouee state", async function () {
    const { stranger, campaign, attacker, attackerAddr, params } = await deployAttackerSetup(
      "10",
      "10"
    );

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const investAmount = ethers.parseEther("2");
    const sig = await signInvestmentConsent(
      campaign,
      stranger,
      attackerAddr,
      DEFAULT_LEGAL_CID,
      investAmount,
      sigDeadline
    );

    await attacker
      .connect(stranger)
      .investInCampaign(DEFAULT_LEGAL_CID, sigDeadline, sig, { value: investAmount });

    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    const campaignBalanceBefore = await ethers.provider.getBalance(await campaign.getAddress());
    await expect(attacker.connect(stranger).launchRefundAttack()).to.be.revertedWithCustomError(
      campaign,
      "EthTransferFailed"
    );

    // Campaign balance and attacker contribution remain intact
    expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(
      campaignBalanceBefore
    );
    expect(await campaign.contributions(attackerAddr)).to.equal(investAmount);
  });

  it("blocks reentrancy on InvestmentCampaign.claimRevenue() via receive() and onERC1155Received()", async function () {
    const { issuer, investor1, stranger, campaign, attacker, attackerAddr, params } =
      await deployAttackerSetup("10", "10");

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("5");
    const aAttacker = ethers.parseEther("5");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
        { value: a1 }
      );

    const attackerSig = await signInvestmentConsent(
      campaign,
      stranger,
      attackerAddr,
      DEFAULT_LEGAL_CID,
      aAttacker,
      sigDeadline
    );
    await attacker
      .connect(stranger)
      .investInCampaign(DEFAULT_LEGAL_CID, sigDeadline, attackerSig, { value: aAttacker });

    // Attempt reentrancy during finalizeCampaign() minting via onERC1155Received -> blocked by nonReentrant
    await attacker.connect(stranger).setAttackVector(5); // REENTER_ON_ERC1155_CLAIM_REVENUE
    await expect(campaign.finalizeCampaign()).to.be.revertedWithCustomError(
      campaign,
      "ReentrancyGuardReentrantCall"
    );

    // Reset vector and finalize normally
    await attacker.connect(stranger).setAttackVector(0); // NONE
    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    // Distribute 4 ETH revenue (2 ETH for attacker)
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("4") });
    expect(await campaign.withdrawableDividendOf(attackerAddr)).to.equal(ethers.parseEther("2"));

    // Attempt reentrancy via receive() during claimRevenue()
    await expect(attacker.connect(stranger).launchRevenueAttack()).to.be.revertedWithCustomError(
      campaign,
      "EthTransferFailed"
    );
    expect(await campaign.revenueEscrow()).to.equal(ethers.parseEther("4"));
  });

  it("blocks reentrancy on InvestmentCampaign.claimDefaultRefund()", async function () {
    const { notary, investor1, stranger, campaign, attacker, attackerAddr, milestones } =
      await deployAttackerSetup("10", "10");

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("5");
    const aAttacker = ethers.parseEther("5");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(
          campaign,
          investor1,
          investor1.address,
          DEFAULT_LEGAL_CID,
          a1,
          sigDeadline
        ),
        { value: a1 }
      );

    const sig = await signInvestmentConsent(
      campaign,
      stranger,
      attackerAddr,
      DEFAULT_LEGAL_CID,
      aAttacker,
      sigDeadline
    );
    await attacker
      .connect(stranger)
      .investInCampaign(DEFAULT_LEGAL_CID, sigDeadline, sig, { value: aAttacker });
    await campaign.finalizeCampaign();

    await time.increaseTo(BigInt(milestones[0].deadline) + 1n);
    await campaign.connect(notary).initiateDispute(0, "bafyExpired");
    await campaign.connect(notary).resolveDispute(true, 0, "bafyDefault");

    await expect(
      attacker.connect(stranger).launchDefaultRefundAttack()
    ).to.be.revertedWithCustomError(campaign, "EthTransferFailed");
    expect(await campaign.defaultPoolRemaining()).to.equal(ethers.parseEther("11"));
  });

  it("blocks reentrancy on SecondaryMarket.withdrawProceeds()", async function () {
    const {
      investor1,
      stranger,
      buyer,
      investmentShares,
      secondaryMarket,
      campaign,
      attacker,
      attackerAddr,
    } = await deployAttackerSetup("10", "10");

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("5");
    const aAttacker = ethers.parseEther("5");

    await campaign
      .connect(investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(
          campaign,
          investor1,
          investor1.address,
          DEFAULT_LEGAL_CID,
          a1,
          sigDeadline
        ),
        { value: a1 }
      );

    const sig = await signInvestmentConsent(
      campaign,
      stranger,
      attackerAddr,
      DEFAULT_LEGAL_CID,
      aAttacker,
      sigDeadline
    );
    await attacker
      .connect(stranger)
      .investInCampaign(DEFAULT_LEGAL_CID, sigDeadline, sig, { value: aAttacker });
    await campaign.finalizeCampaign();

    const campaignId = await campaign.campaignId();
    const sharesAddr = await investmentShares.getAddress();
    const marketAddr = await secondaryMarket.getAddress();

    // Investor1 also sells shares on market so market retains ETH balance during attacker withdrawal
    const price = ethers.parseEther("3");
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
    await secondaryMarket.connect(investor1).createListing(campaignId, 20n, price);
    const buyerSig1 = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, buyerSig1, { value: price });

    // Attacker lists and sells shares
    await attacker.connect(stranger).setApprovalForShares(sharesAddr, marketAddr, true);
    await attacker.connect(stranger).createMarketListing(campaignId, 20n, price);

    const buyerSig2 = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 2n,
      campaignId,
      seller: attackerAddr,
      buyer: buyer.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await secondaryMarket.connect(buyer).buyShares(2n, sigDeadline, buyerSig2, { value: price });

    await expect(
      attacker.connect(stranger).launchWithdrawProceedsAttack()
    ).to.be.revertedWithCustomError(secondaryMarket, "EthTransferFailed");
    expect(await secondaryMarket.pendingSellerProceeds(attackerAddr)).to.equal(price);
  });

  it("remains strictly invariant under forced ETH injection (balance manipulation)", async function () {
    const { notary, issuer, investor1, campaign, params, milestones, deposit } =
      await deployAttackerSetup("10", "10");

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

    // Force-feed 3.7 ETH directly into the campaign contract (simulating selfdestruct / coinbase)
    const forcedEth = ethers.parseEther("3.7");
    const campaignAddr = await campaign.getAddress();
    const currentBal = await ethers.provider.getBalance(campaignAddr);
    await setBalance(campaignAddr, currentBal + forcedEth);

    // Internal compartments must ignore the forced 3.7 ETH
    expect(await campaign.principalEscrow()).to.equal(amount);
    expect(await campaign.issuerDepositBalance()).to.equal(deposit);
    expect(await campaign.revenueEscrow()).to.equal(0n);

    await time.increaseTo(BigInt(params.deadline));
    await campaign.finalizeCampaign();

    // Milestone 0 (40% = 4 ETH) withdraws exact 4 ETH, NOT affected by forcedEth
    await campaign.connect(issuer).submitMilestoneProof(0, "bafyM0");
    await campaign.connect(investor1).voteOnMilestone(0, true);
    await campaign.finalizeMilestoneVote(0);
    const tranche0 = ethers.parseEther("4");
    await expect(() => campaign.connect(issuer).withdrawMilestone(0)).to.changeEtherBalances(
      [campaign, issuer],
      [-tranche0, tranche0]
    );

    // Trigger default on milestone 1 -> defaultRefundPool = remaining 6 ETH + 1 ETH deposit = 7 ETH
    await time.increaseTo(BigInt(milestones[1].deadline) + 1n);
    await campaign.connect(notary).initiateDispute(1, "bafyDispute");
    await campaign.connect(notary).resolveDispute(true, 0, "bafyDefault");

    const expectedDefaultPool = ethers.parseEther("7");
    expect(await campaign.defaultRefundPool()).to.equal(expectedDefaultPool);

    await expect(() => campaign.connect(investor1).claimDefaultRefund()).to.changeEtherBalances(
      [campaign, investor1],
      [-expectedDefaultPool, expectedDefaultPool]
    );

    // Only the unallocated forced 3.7 ETH remains in the contract
    expect(await ethers.provider.getBalance(campaignAddr)).to.equal(forcedEth);
  });

  it("preserves state and allows sequential honest user claims after failed reentrancy attacks", async function () {
    // 1. Failed refund() reentrancy does not block honest investor1 refund
    {
      const { investor1, stranger, campaign, attacker, attackerAddr, params } =
        await deployAttackerSetup("10", "10");

      const now = await time.latest();
      const sigDeadline = now + 3600;
      const a1 = ethers.parseEther("3");
      const aAtt = ethers.parseEther("2");

      await campaign
        .connect(investor1)
        .invest(
          DEFAULT_LEGAL_CID,
          sigDeadline,
          await signInvestmentConsent(campaign, investor1, investor1.address, DEFAULT_LEGAL_CID, a1, sigDeadline),
          { value: a1 }
        );
      await attacker
        .connect(stranger)
        .investInCampaign(
          DEFAULT_LEGAL_CID,
          sigDeadline,
          await signInvestmentConsent(campaign, stranger, attackerAddr, DEFAULT_LEGAL_CID, aAtt, sigDeadline),
          { value: aAtt }
        );

      await time.increaseTo(BigInt(params.deadline));
      await campaign.finalizeCampaign();

      const balBefore = await ethers.provider.getBalance(await campaign.getAddress());
      await expect(attacker.connect(stranger).launchRefundAttack()).to.be.revertedWithCustomError(
        campaign,
        "EthTransferFailed"
      );
      expect(await ethers.provider.getBalance(await campaign.getAddress())).to.equal(balBefore);
      expect(await campaign.principalEscrow()).to.equal(a1 + aAtt);

      await expect(() => campaign.connect(investor1).refund()).to.changeEtherBalances(
        [campaign, investor1],
        [-a1, a1]
      );
    }

    // 2. Failed claimRevenue() and claimDefaultRefund() reentrancy do not block honest investor1
    {
      const { notary, issuer, investor1, stranger, campaign, attacker, attackerAddr, milestones } =
        await deployAttackerSetup("10", "10");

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
      await attacker
        .connect(stranger)
        .investInCampaign(
          DEFAULT_LEGAL_CID,
          sigDeadline,
          await signInvestmentConsent(campaign, stranger, attackerAddr, DEFAULT_LEGAL_CID, half, sigDeadline),
          { value: half }
        );
      await campaign.finalizeCampaign();

      await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("2") });
      await expect(attacker.connect(stranger).launchRevenueAttack()).to.be.revertedWithCustomError(
        campaign,
        "EthTransferFailed"
      );
      expect(await campaign.revenueEscrow()).to.equal(ethers.parseEther("2"));

      // Honest investor1 claims 1 ETH revenue
      await expect(() => campaign.connect(investor1).claimRevenue()).to.changeEtherBalances(
        [campaign, investor1],
        [-ethers.parseEther("1"), ethers.parseEther("1")]
      );

      // Default + failed claimDefaultRefund() reentrancy -> honest investor1 claims 5.5 ETH
      await time.increaseTo(BigInt(milestones[0].deadline) + 1n);
      await campaign.connect(notary).initiateDispute(0, "bafyExp");
      await campaign.connect(notary).resolveDispute(true, 0, "bafyDef");

      await expect(
        attacker.connect(stranger).launchDefaultRefundAttack()
      ).to.be.revertedWithCustomError(campaign, "EthTransferFailed");
      expect(await campaign.defaultPoolRemaining()).to.equal(ethers.parseEther("11"));

      const honestDefault = ethers.parseEther("5.5");
      await expect(() => campaign.connect(investor1).claimDefaultRefund()).to.changeEtherBalances(
        [campaign, investor1],
        [-honestDefault, honestDefault]
      );
    }

    // 3. Failed withdrawProceeds() reentrancy does not block honest seller proceeds
    {
      const {
        investor1,
        stranger,
        buyer,
        investmentShares,
        secondaryMarket,
        campaign,
        attacker,
        attackerAddr,
      } = await deployAttackerSetup("10", "10");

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
      await attacker
        .connect(stranger)
        .investInCampaign(
          DEFAULT_LEGAL_CID,
          sigDeadline,
          await signInvestmentConsent(campaign, stranger, attackerAddr, DEFAULT_LEGAL_CID, half, sigDeadline),
          { value: half }
        );
      await campaign.finalizeCampaign();

      const campaignId = await campaign.campaignId();
      const marketAddr = await secondaryMarket.getAddress();
      const sharesAddr = await investmentShares.getAddress();
      const price = ethers.parseEther("2");

      await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
      await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);
      await secondaryMarket.connect(buyer).buyShares(
        1n,
        sigDeadline,
        await signShareTransferAgreement(secondaryMarket, buyer, {
          listingId: 1n,
          campaignId,
          seller: investor1.address,
          buyer: buyer.address,
          shareAmount: 10n,
          totalPriceWei: price,
          legalDocCid: DEFAULT_LEGAL_CID,
          sigDeadline,
        }),
        { value: price }
      );

      await attacker.connect(stranger).setApprovalForShares(sharesAddr, marketAddr, true);
      await attacker.connect(stranger).createMarketListing(campaignId, 10n, price);
      await secondaryMarket.connect(buyer).buyShares(
        2n,
        sigDeadline,
        await signShareTransferAgreement(secondaryMarket, buyer, {
          listingId: 2n,
          campaignId,
          seller: attackerAddr,
          buyer: buyer.address,
          shareAmount: 10n,
          totalPriceWei: price,
          legalDocCid: DEFAULT_LEGAL_CID,
          sigDeadline,
        }),
        { value: price }
      );

      await expect(
        attacker.connect(stranger).launchWithdrawProceedsAttack()
      ).to.be.revertedWithCustomError(secondaryMarket, "EthTransferFailed");
      expect(await secondaryMarket.pendingSellerProceeds(attackerAddr)).to.equal(price);

      await expect(() => secondaryMarket.connect(investor1).withdrawProceeds()).to.changeEtherBalances(
        [secondaryMarket, investor1],
        [-price, price]
      );
    }
  });
});

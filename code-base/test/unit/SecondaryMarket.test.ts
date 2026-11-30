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
  signShareTransferAgreement,
} from "../helpers/protocolFixture";

describe("SecondaryMarket", function () {
  async function setupMarketFixture() {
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

    const { params, milestones } = await buildDefaultCampaignParams(base.notary.address, {
      fundingGoal: ethers.parseEther("10"),
      hardCap: ethers.parseEther("10"),
      sharePrice: ethers.parseEther("0.1"),
    });
    const campaign = await createCampaignFromFactory(
      base.campaignFactory,
      base.issuer,
      params,
      milestones,
      ethers.parseEther("0.5")
    );
    const campaignId = await campaign.campaignId();

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const a1 = ethers.parseEther("6"); // 60 shares
    const a2 = ethers.parseEther("4"); // 40 shares

    await campaign
      .connect(base.investor1)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(
          campaign,
          base.investor1,
          base.investor1.address,
          DEFAULT_LEGAL_CID,
          a1,
          sigDeadline
        ),
        { value: a1 }
      );
    await campaign
      .connect(base.investor2)
      .invest(
        DEFAULT_LEGAL_CID,
        sigDeadline,
        await signInvestmentConsent(
          campaign,
          base.investor2,
          base.investor2.address,
          DEFAULT_LEGAL_CID,
          a2,
          sigDeadline
        ),
        { value: a2 }
      );

    await campaign.finalizeCampaign();

    return { ...base, campaign, campaignId, params, milestones };
  }

  it("enforces approval, balance, and vote-lock checks on createListing and cancelListing", async function () {
    const {
      issuer,
      investor1,
      investor2,
      investmentShares,
      secondaryMarket,
      campaign,
      campaignId,
    } = await loadFixture(setupMarketFixture);

    const marketAddr = await secondaryMarket.getAddress();

    // Missing approval reverts
    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 20n, ethers.parseEther("2.5"))
    ).to.be.revertedWithCustomError(secondaryMarket, "MarketNotApproved");

    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);

    // Insufficient shares reverts
    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 61n, ethers.parseEther("7"))
    ).to.be.revertedWithCustomError(secondaryMarket, "InsufficientShares").withArgs(60n, 61n);

    // Vote lock prevents creating a listing
    await campaign.connect(issuer).submitMilestoneProof(0, "bafyProofM0");
    await campaign.connect(investor1).voteOnMilestone(0, true);
    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 20n, ethers.parseEther("2.5"))
    ).to.be.revertedWithCustomError(secondaryMarket, "SharesLockedDuringActiveVote");

    // Expire vote lock
    const m0 = await campaign.getMilestone(0);
    await time.increaseTo(m0.votingDeadline);

    // Create listing succeeds
    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 20n, ethers.parseEther("2.5"))
    )
      .to.emit(secondaryMarket, "ListingCreated")
      .withArgs(1n, campaignId, investor1.address, 20n, ethers.parseEther("2.5"));

    // Only seller can cancel
    await expect(secondaryMarket.connect(investor2).cancelListing(1n)).to.be.revertedWithCustomError(
      secondaryMarket,
      "OnlySeller"
    );

    await expect(secondaryMarket.connect(investor1).cancelListing(1n))
      .to.emit(secondaryMarket, "ListingCancelled")
      .withArgs(1n, investor1.address);

    const listing = await secondaryMarket.getListing(1n);
    expect(listing.active).to.equal(false);
  });

  it("blocks non-KYC buyers, suspended sellers, wrong payments, and replayed EIP-712 signatures", async function () {
    const {
      notary,
      issuer,
      investor1,
      buyer,
      stranger,
      identityRegistry,
      investmentShares,
      secondaryMarket,
      campaignId,
    } = await loadFixture(setupMarketFixture);

    const marketAddr = await secondaryMarket.getAddress();
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
    const price = ethers.parseEther("2.5");
    await secondaryMarket.connect(investor1).createListing(campaignId, 20n, price);

    const now = await time.latest();
    const sigDeadline = now + 3600;

    // Stranger (not KYC verified) cannot buy
    const strangerSig = await signShareTransferAgreement(secondaryMarket, stranger, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: stranger.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(stranger).buyShares(1n, sigDeadline, strangerSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "BuyerNotAuthorized").withArgs(stranger.address);

    // Verified issuer without INVESTOR_ROLE cannot buy
    const issuerSig = await signShareTransferAgreement(secondaryMarket, issuer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: issuer.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(issuer).buyShares(1n, sigDeadline, issuerSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "BuyerNotAuthorized").withArgs(issuer.address);

    // Wrong payment amount reverts
    const buyerSig = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, buyerSig, { value: price - 1n })
    ).to.be.revertedWithCustomError(secondaryMarket, "IncorrectPaymentAmount");

    // Expired signature reverts
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, now - 1, buyerSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "SignatureExpired");

    // Suspended seller blocks settlement
    await identityRegistry.connect(notary).suspendIdentity(investor1.address, "Pending review");
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, buyerSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "SellerNotVerified").withArgs(investor1.address);
    await identityRegistry.connect(notary).reactivateIdentity(investor1.address);

    // Wrong signer reverts
    const wrongSig = await signShareTransferAgreement(secondaryMarket, stranger, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, wrongSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "InvalidEip712Signature");
  });

  it("executes atomic P2P swap, Pull-over-Push proceeds withdrawal, anti-replay, and ERC-2222 sync", async function () {
    const {
      issuer,
      investor1,
      buyer,
      investmentShares,
      secondaryMarket,
      campaign,
      campaignId,
    } = await loadFixture(setupMarketFixture);

    // Distribute 10 ETH before trade -> investor1 (60/100 shares) earns 6 ETH
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("10") });

    const marketAddr = await secondaryMarket.getAddress();
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
    const price = ethers.parseEther("3");
    await secondaryMarket.connect(investor1).createListing(campaignId, 20n, price);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const buyerSig = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 20n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });

    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, buyerSig, { value: price })
    )
      .to.emit(secondaryMarket, "SharesPurchased")
      .withArgs(1n, campaignId, investor1.address, buyer.address, 20n, price, 0n);

    expect(await secondaryMarket.nonces(buyer.address)).to.equal(1n);
    expect(await investmentShares.balanceOf(investor1.address, campaignId)).to.equal(40n);
    expect(await investmentShares.balanceOf(buyer.address, campaignId)).to.equal(20n);
    expect(await secondaryMarket.pendingSellerProceeds(investor1.address)).to.equal(price);

    // Seller withdraws proceeds via Pull-over-Push
    await expect(() => secondaryMarket.connect(investor1).withdrawProceeds()).to.changeEtherBalances(
      [secondaryMarket, investor1],
      [-price, price]
    );
    await expect(
      secondaryMarket.connect(investor1).withdrawProceeds()
    ).to.be.revertedWithCustomError(secondaryMarket, "NothingToWithdraw");

    // Replaying buyer's signature on a new listing fails due to nonce consumption
    await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);
    await expect(
      secondaryMarket.connect(buyer).buyShares(2n, sigDeadline, buyerSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "InvalidEip712Signature");

    // Distribute 10 ETH AFTER trade -> investor1 (40%) earns +4 ETH (total 10), buyer (20%) earns +2 ETH
    await campaign.connect(issuer).distributeRevenue({ value: ethers.parseEther("10") });

    expect(await campaign.withdrawableDividendOf(investor1.address)).to.equal(
      ethers.parseEther("10")
    );
    expect(await campaign.withdrawableDividendOf(buyer.address)).to.equal(
      ethers.parseEther("2")
    );
  });

  it("blocks self-purchase, invalid listing params, and overpayment", async function () {
    const {
      secondaryMarket,
      investmentShares,
      investor1,
      buyer,
      campaignId,
    } = await loadFixture(setupMarketFixture);

    const marketAddr = await secondaryMarket.getAddress();
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
    const price = ethers.parseEther("2");

    // Invalid listing params
    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 0n, price)
    ).to.be.revertedWithCustomError(secondaryMarket, "InvalidListingParams");
    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 10n, 0n)
    ).to.be.revertedWithCustomError(secondaryMarket, "InvalidListingParams");
    await expect(
      secondaryMarket.connect(investor1).createListing(999n, 10n, price)
    ).to.be.revertedWithCustomError(secondaryMarket, "UnknownCampaign");

    await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);
    const now = await time.latest();
    const sigDeadline = now + 3600;

    // Self-purchase reverts
    const selfSig = await signShareTransferAgreement(secondaryMarket, investor1, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: investor1.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(investor1).buyShares(1n, sigDeadline, selfSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "CannotBuyOwnListing");

    // Overpayment reverts with IncorrectPaymentAmount
    const buyerSig = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, buyerSig, { value: price + 1n })
    )
      .to.be.revertedWithCustomError(secondaryMarket, "IncorrectPaymentAmount")
      .withArgs(price + 1n, price);
  });

  it("blocks buying cancelled, already filled, revoked-approval, or wrong-CID listings", async function () {
    const {
      secondaryMarket,
      investmentShares,
      investor1,
      buyer,
      campaignId,
    } = await loadFixture(setupMarketFixture);

    const marketAddr = await secondaryMarket.getAddress();
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
    const price = ethers.parseEther("2");

    // Listing 1: cancelled
    await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);
    await secondaryMarket.connect(investor1).cancelListing(1n);

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const sig1 = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, sig1, { value: price })
    )
      .to.be.revertedWithCustomError(secondaryMarket, "ListingNotActive")
      .withArgs(1n);

    // Listing 2: wrong legalDocCid, then filled, then second buy reverts
    await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);
    const wrongCidSig = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 2n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: "bafyWrongLegalDocCid",
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(2n, sigDeadline, wrongCidSig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "InvalidEip712Signature");

    const validSig2 = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 2n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await secondaryMarket.connect(buyer).buyShares(2n, sigDeadline, validSig2, { value: price });

    const validSig2Again = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 2n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(2n, sigDeadline, validSig2Again, { value: price })
    )
      .to.be.revertedWithCustomError(secondaryMarket, "ListingNotActive")
      .withArgs(2n);

    // Listing 3: seller revokes approval before buy -> fast-fail MarketNotApproved without consuming buyer nonce
    await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, false);
    const nonceBefore = await secondaryMarket.nonces(buyer.address);
    const sig3 = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 3n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(3n, sigDeadline, sig3, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "MarketNotApproved");
    expect(await secondaryMarket.nonces(buyer.address)).to.equal(nonceBefore);
  });

  it("blocks creating listings and buying shares when campaign is in EnDefaut", async function () {
    const {
      notary,
      secondaryMarket,
      investmentShares,
      investor1,
      buyer,
      campaign,
      campaignId,
    } = await loadFixture(setupMarketFixture);

    const marketAddr = await secondaryMarket.getAddress();
    await investmentShares.connect(investor1).setApprovalForAll(marketAddr, true);
    const price = ethers.parseEther("2");
    await secondaryMarket.connect(investor1).createListing(campaignId, 10n, price);

    // Notary triggers default
    const m0 = await campaign.getMilestone(0);
    await time.increaseTo(m0.deadline + 1n);
    await campaign.connect(notary).initiateDispute(0, "bafyExp");
    await campaign.connect(notary).resolveDispute(true, 0, "bafyDefault");

    await expect(
      secondaryMarket.connect(investor1).createListing(campaignId, 10n, price)
    ).to.be.revertedWithCustomError(secondaryMarket, "CampaignNotTradable");

    const now = await time.latest();
    const sigDeadline = now + 3600;
    const sig = await signShareTransferAgreement(secondaryMarket, buyer, {
      listingId: 1n,
      campaignId,
      seller: investor1.address,
      buyer: buyer.address,
      shareAmount: 10n,
      totalPriceWei: price,
      legalDocCid: DEFAULT_LEGAL_CID,
      sigDeadline,
    });
    await expect(
      secondaryMarket.connect(buyer).buyShares(1n, sigDeadline, sig, { value: price })
    ).to.be.revertedWithCustomError(secondaryMarket, "CampaignNotTradable");
  });
});

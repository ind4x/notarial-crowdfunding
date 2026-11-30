import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import {
  DEFAULT_PUBLIC_KEY,
  ROLE_MASK_BOTH,
  ROLE_MASK_INVESTOR,
  ROLE_MASK_ISSUER,
  deployProtocolFixture,
} from "../helpers/protocolFixture";

describe("IdentityRegistry", function () {
  const KycStatus = {
    NONE: 0n,
    PENDING: 1n,
    VERIFIED: 2n,
    SUSPENDED: 3n,
    REVOKED: 4n,
  };

  it("sets initial admin and notary roles on deployment", async function () {
    const { notary, stranger, identityRegistry } = await loadFixture(deployProtocolFixture);

    expect(await identityRegistry.isNotary(notary.address)).to.equal(true);
    expect(await identityRegistry.isNotary(stranger.address)).to.equal(false);
    expect(await identityRegistry.isVerified(stranger.address)).to.equal(false);

    const record = await identityRegistry.getIdentity(stranger.address);
    expect(record.status).to.equal(KycStatus.NONE);
  });

  it("handles submitIdentityRequest and validates public key length and state", async function () {
    const { notary, investor1, identityRegistry } = await loadFixture(deployProtocolFixture);

    await expect(
      identityRegistry.connect(investor1).submitIdentityRequest("0x")
    ).to.be.revertedWithCustomError(identityRegistry, "InvalidPublicKeyLength").withArgs(0);

    const shortKey = ethers.hexlify(ethers.randomBytes(159));
    await expect(
      identityRegistry.connect(investor1).submitIdentityRequest(shortKey)
    ).to.be.revertedWithCustomError(identityRegistry, "InvalidPublicKeyLength").withArgs(159);

    await expect(
      identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY)
    )
      .to.emit(identityRegistry, "IdentityRequested")
      .withArgs(investor1.address, DEFAULT_PUBLIC_KEY);

    const record = await identityRegistry.getIdentity(investor1.address);
    expect(record.status).to.equal(KycStatus.PENDING);
    expect(record.encryptionPublicKey).to.equal(DEFAULT_PUBLIC_KEY);

    const hash = ethers.keccak256(ethers.toUtf8Bytes("CIN_INVESTOR1"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor1.address, hash, ROLE_MASK_INVESTOR, "0x");

    await expect(
      identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY)
    ).to.be.revertedWithCustomError(identityRegistry, "IdentityLocked").withArgs(KycStatus.VERIFIED);
  });

  it("enforces notary-only verification, role masks, and salted identity hash uniqueness", async function () {
    const { notary, investor1, investor2, issuer, stranger, identityRegistry } = await loadFixture(
      deployProtocolFixture
    );

    await identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    const hash1 = ethers.keccak256(ethers.toUtf8Bytes("CIN_SALMA_001"));

    const notaryRole = await identityRegistry.NOTARY_ROLE();
    await expect(
      identityRegistry
        .connect(stranger)
        .verifyIdentity(investor1.address, hash1, ROLE_MASK_INVESTOR, "0x")
    )
      .to.be.revertedWithCustomError(identityRegistry, "AccessControlUnauthorizedAccount")
      .withArgs(stranger.address, notaryRole);

    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(ethers.ZeroAddress, hash1, ROLE_MASK_INVESTOR, DEFAULT_PUBLIC_KEY)
    ).to.be.revertedWithCustomError(identityRegistry, "ZeroAddress");

    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(investor1.address, ethers.ZeroHash, ROLE_MASK_INVESTOR, "0x")
    ).to.be.revertedWithCustomError(identityRegistry, "EmptyIdentityHash");

    await expect(
      identityRegistry.connect(notary).verifyIdentity(investor1.address, hash1, 0, "0x")
    ).to.be.revertedWithCustomError(identityRegistry, "InvalidRoleMask").withArgs(0);

    await expect(
      identityRegistry.connect(notary).verifyIdentity(investor1.address, hash1, 4, "0x")
    ).to.be.revertedWithCustomError(identityRegistry, "InvalidRoleMask").withArgs(4);

    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(investor2.address, hash1, ROLE_MASK_INVESTOR, "0x")
    ).to.be.revertedWithCustomError(identityRegistry, "MissingEncryptionKey");

    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(investor1.address, hash1, ROLE_MASK_INVESTOR, "0x")
    )
      .to.emit(identityRegistry, "IdentityVerified")
      .withArgs(investor1.address, hash1, ROLE_MASK_INVESTOR, notary.address);

    expect(await identityRegistry.isVerified(investor1.address)).to.equal(true);
    expect(await identityRegistry.isAuthorizedInvestor(investor1.address)).to.equal(true);
    expect(await identityRegistry.isAuthorizedIssuer(investor1.address)).to.equal(false);
    expect(await identityRegistry.getWalletBySaltedHash(hash1)).to.equal(investor1.address);

    // Duplicate salted hash on a second wallet must revert
    await identityRegistry.connect(investor2).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(investor2.address, hash1, ROLE_MASK_INVESTOR, "0x")
    )
      .to.be.revertedWithCustomError(identityRegistry, "DuplicateIdentityHash")
      .withArgs(hash1, investor1.address);

    // Notary can supply pubKeyIfEmpty directly for an issuer with dual role mask
    const issuerHash = ethers.keccak256(ethers.toUtf8Bytes("CIN_YOUSSEF_002"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(issuer.address, issuerHash, ROLE_MASK_BOTH, DEFAULT_PUBLIC_KEY);

    expect(await identityRegistry.isAuthorizedIssuer(issuer.address)).to.equal(true);
    expect(await identityRegistry.isAuthorizedInvestor(issuer.address)).to.equal(true);

    // Updating role mask to ISSUER_ROLE only revokes INVESTOR_ROLE
    await identityRegistry
      .connect(notary)
      .verifyIdentity(issuer.address, issuerHash, ROLE_MASK_ISSUER, "0x");
    expect(await identityRegistry.isAuthorizedIssuer(issuer.address)).to.equal(true);
    expect(await identityRegistry.isAuthorizedInvestor(issuer.address)).to.equal(false);
  });

  it("manages SUSPENDED, reactivation, and permanent REVOKED transitions", async function () {
    const { notary, investor1, investor2, stranger, identityRegistry } = await loadFixture(
      deployProtocolFixture
    );

    await identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    const hash = ethers.keccak256(ethers.toUtf8Bytes("CIN_SUSPEND_TEST"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor1.address, hash, ROLE_MASK_INVESTOR, "0x");

    const notaryRole = await identityRegistry.NOTARY_ROLE();
    await expect(
      identityRegistry.connect(stranger).suspendIdentity(investor1.address, "unauthorized")
    )
      .to.be.revertedWithCustomError(identityRegistry, "AccessControlUnauthorizedAccount")
      .withArgs(stranger.address, notaryRole);

    await expect(
      identityRegistry.connect(notary).suspendIdentity(investor1.address, "Document expiry")
    )
      .to.emit(identityRegistry, "IdentityStatusChanged")
      .withArgs(investor1.address, KycStatus.SUSPENDED, "Document expiry", notary.address);

    expect(await identityRegistry.isVerified(investor1.address)).to.equal(false);
    expect(await identityRegistry.isAuthorizedInvestor(investor1.address)).to.equal(false);

    // Cannot verify directly while suspended
    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(investor1.address, hash, ROLE_MASK_INVESTOR, "0x")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.SUSPENDED, KycStatus.VERIFIED);

    await expect(identityRegistry.connect(notary).reactivateIdentity(investor1.address))
      .to.emit(identityRegistry, "IdentityStatusChanged")
      .withArgs(investor1.address, KycStatus.VERIFIED, "", notary.address);

    expect(await identityRegistry.isVerified(investor1.address)).to.equal(true);
    expect(await identityRegistry.isAuthorizedInvestor(investor1.address)).to.equal(true);

    // Revocation permanently locks the account and frees the salted hash
    await expect(
      identityRegistry.connect(notary).revokeIdentity(investor1.address, "Fraud confirmed")
    )
      .to.emit(identityRegistry, "IdentityRevoked")
      .withArgs(investor1.address, "Fraud confirmed", notary.address);

    expect(await identityRegistry.isVerified(investor1.address)).to.equal(false);
    expect(await identityRegistry.isAuthorizedInvestor(investor1.address)).to.equal(false);
    expect(await identityRegistry.getWalletBySaltedHash(hash)).to.equal(ethers.ZeroAddress);

    await expect(
      identityRegistry.connect(notary).reactivateIdentity(investor1.address)
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.REVOKED, KycStatus.VERIFIED);

    await expect(
      identityRegistry.connect(notary).revokeIdentity(investor1.address, "Again")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.REVOKED, KycStatus.REVOKED);

    await expect(
      identityRegistry.connect(notary).revokeIdentity(investor2.address, "Never onboarded")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.NONE, KycStatus.REVOKED);
  });

  it("allows encryption public key rotation only in PENDING or VERIFIED state", async function () {
    const { notary, investor1, stranger, identityRegistry } = await loadFixture(
      deployProtocolFixture
    );

    const rotatedKey = ethers.hexlify(ethers.randomBytes(200));

    await expect(
      identityRegistry.connect(stranger).updateEncryptionPublicKey(rotatedKey)
    ).to.be.revertedWithCustomError(identityRegistry, "IdentityLocked").withArgs(KycStatus.NONE);

    await identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    await expect(
      identityRegistry.connect(investor1).updateEncryptionPublicKey(ethers.hexlify(ethers.randomBytes(32)))
    ).to.be.revertedWithCustomError(identityRegistry, "InvalidPublicKeyLength").withArgs(32);

    const hash = ethers.keccak256(ethers.toUtf8Bytes("CIN_KEY_ROTATE"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor1.address, hash, ROLE_MASK_INVESTOR, "0x");

    await expect(identityRegistry.connect(investor1).updateEncryptionPublicKey(rotatedKey))
      .to.emit(identityRegistry, "EncryptionKeyUpdated")
      .withArgs(investor1.address, rotatedKey);

    const record = await identityRegistry.getIdentity(investor1.address);
    expect(record.encryptionPublicKey).to.equal(rotatedKey);

    await identityRegistry.connect(notary).suspendIdentity(investor1.address, "Pause");
    await expect(
      identityRegistry.connect(investor1).updateEncryptionPublicKey(DEFAULT_PUBLIC_KEY)
    ).to.be.revertedWithCustomError(identityRegistry, "IdentityLocked").withArgs(KycStatus.SUSPENDED);
  });

  it("allows salted identity hash reuse after revocation (key-loss recovery)", async function () {
    const { notary, investor1, investor2, identityRegistry } = await loadFixture(
      deployProtocolFixture
    );

    const saltedHash = ethers.keccak256(ethers.toUtf8Bytes("CIN_RECOVERY_TEST"));
    await identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor1.address, saltedHash, ROLE_MASK_INVESTOR, "0x");

    await identityRegistry.connect(notary).revokeIdentity(investor1.address, "Wallet lost");

    await identityRegistry.connect(investor2).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    await expect(
      identityRegistry
        .connect(notary)
        .verifyIdentity(investor2.address, saltedHash, ROLE_MASK_INVESTOR, "0x")
    )
      .to.emit(identityRegistry, "IdentityVerified")
      .withArgs(investor2.address, saltedHash, ROLE_MASK_INVESTOR, notary.address);

    expect(await identityRegistry.isVerified(investor2.address)).to.equal(true);
    expect(await identityRegistry.isVerified(investor1.address)).to.equal(false);
  });

  it("allows updateEncryptionPublicKey in PENDING state and blocks it in REVOKED state", async function () {
    const { notary, investor1, identityRegistry } = await loadFixture(deployProtocolFixture);

    const rotatedKey = ethers.hexlify(ethers.randomBytes(190));
    await identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY);

    await expect(identityRegistry.connect(investor1).updateEncryptionPublicKey(rotatedKey))
      .to.emit(identityRegistry, "EncryptionKeyUpdated")
      .withArgs(investor1.address, rotatedKey);

    const saltedHash = ethers.keccak256(ethers.toUtf8Bytes("CIN_PENDING_REVOKE"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor1.address, saltedHash, ROLE_MASK_INVESTOR, "0x");
    await identityRegistry.connect(notary).revokeIdentity(investor1.address, "Compromised");

    await expect(
      identityRegistry.connect(investor1).updateEncryptionPublicKey(DEFAULT_PUBLIC_KEY)
    )
      .to.be.revertedWithCustomError(identityRegistry, "IdentityLocked")
      .withArgs(KycStatus.REVOKED);
  });

  it("reverts suspendIdentity from NONE, PENDING, SUSPENDED, and REVOKED states", async function () {
    const { notary, investor1, investor2, stranger, identityRegistry } = await loadFixture(
      deployProtocolFixture
    );

    // NONE -> SUSPENDED
    await expect(
      identityRegistry.connect(notary).suspendIdentity(stranger.address, "Not onboarded")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.NONE, KycStatus.SUSPENDED);

    // PENDING -> SUSPENDED
    await identityRegistry.connect(investor1).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    await expect(
      identityRegistry.connect(notary).suspendIdentity(investor1.address, "Still pending")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.PENDING, KycStatus.SUSPENDED);

    // VERIFIED -> SUSPENDED -> SUSPENDED (double suspend)
    const hash1 = ethers.keccak256(ethers.toUtf8Bytes("CIN_SUSP_1"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor1.address, hash1, ROLE_MASK_INVESTOR, "0x");
    await identityRegistry.connect(notary).suspendIdentity(investor1.address, "First suspend");
    await expect(
      identityRegistry.connect(notary).suspendIdentity(investor1.address, "Second suspend")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.SUSPENDED, KycStatus.SUSPENDED);

    // REVOKED -> SUSPENDED
    await identityRegistry.connect(investor2).submitIdentityRequest(DEFAULT_PUBLIC_KEY);
    const hash2 = ethers.keccak256(ethers.toUtf8Bytes("CIN_SUSP_2"));
    await identityRegistry
      .connect(notary)
      .verifyIdentity(investor2.address, hash2, ROLE_MASK_INVESTOR, "0x");
    await identityRegistry.connect(notary).revokeIdentity(investor2.address, "Revoked");
    await expect(
      identityRegistry.connect(notary).suspendIdentity(investor2.address, "After revoke")
    )
      .to.be.revertedWithCustomError(identityRegistry, "InvalidKycTransition")
      .withArgs(KycStatus.REVOKED, KycStatus.SUSPENDED);
  });
});

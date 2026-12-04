import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { hasPrivateKeyInIndexedDB } from "../services/cryptoEnvelope.service";
import {
  KycStatus,
  type IdentityRecord,
  type KycStatusValue,
} from "../types/protocol";
import { useWeb3Wallet } from "./Web3WalletContext";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const ZERO_BYTES32 =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

interface RawOnChainIdentityRecord {
  status?: bigint | number | string;
  roleMask?: bigint | number | string;
  verifiedAt?: bigint | number | string;
  verifiedBy?: string;
  saltedIdentityHash?: string;
  encryptionPublicKey?: string;
  0?: bigint | number | string;
  1?: bigint | number | string;
  2?: bigint | number | string;
  3?: string;
  4?: string;
  5?: string;
}

export interface IdentityAndKeysContextValue {
  identity: IdentityRecord | null;
  kycStatus: KycStatusValue;
  isVerified: boolean;
  isIssuer: boolean;
  isInvestor: boolean;
  isNotary: boolean;
  hasLocalPrivateKey: boolean;
  loadingIdentity: boolean;
  refreshIdentity: () => Promise<void>;
}

const IdentityAndKeysContext = createContext<IdentityAndKeysContextValue | null>(null);

function normalizeKycStatus(raw: bigint | number | string | undefined): KycStatusValue {
  const num = Number(raw ?? 0);
  if (
    num === KycStatus.NONE ||
    num === KycStatus.PENDING ||
    num === KycStatus.VERIFIED ||
    num === KycStatus.SUSPENDED ||
    num === KycStatus.REVOKED
  ) {
    return num;
  }
  return KycStatus.NONE;
}

function mapRawIdentity(raw: RawOnChainIdentityRecord): IdentityRecord {
  const status = normalizeKycStatus(raw.status ?? raw[0]);
  const updatedAtRaw = raw.verifiedAt ?? raw[2] ?? 0n;
  const verifiedBy = String(raw.verifiedBy ?? raw[3] ?? ZERO_ADDRESS);
  const identityHash = String(raw.saltedIdentityHash ?? raw[4] ?? ZERO_BYTES32);
  const encryptionPublicKey = String(raw.encryptionPublicKey ?? raw[5] ?? "0x");

  return {
    status,
    identityHash,
    encryptionPublicKey,
    updatedAt: BigInt(updatedAtRaw),
    verifiedBy,
  };
}

export function IdentityAndKeysProvider({ children }: { children: ReactNode }) {
  const { account, chainId, config, getIdentityRegistry } = useWeb3Wallet();

  const [identity, setIdentity] = useState<IdentityRecord | null>(null);
  const [kycStatus, setKycStatus] = useState<KycStatusValue>(KycStatus.NONE);
  const [isVerified, setIsVerified] = useState<boolean>(false);
  const [isIssuer, setIsIssuer] = useState<boolean>(false);
  const [isInvestor, setIsInvestor] = useState<boolean>(false);
  const [isNotary, setIsNotary] = useState<boolean>(false);
  const [hasLocalPrivateKey, setHasLocalPrivateKey] = useState<boolean>(false);
  const [loadingIdentity, setLoadingIdentity] = useState<boolean>(false);

  const requestCounterRef = useRef<number>(0);

  const resetState = useCallback(() => {
    setIdentity(null);
    setKycStatus(KycStatus.NONE);
    setIsVerified(false);
    setIsIssuer(false);
    setIsInvestor(false);
    setIsNotary(false);
    setHasLocalPrivateKey(false);
    setLoadingIdentity(false);
  }, []);

  const refreshIdentity = useCallback(async () => {
    const requestId = ++requestCounterRef.current;

    if (!account) {
      resetState();
      return;
    }

    setLoadingIdentity(true);

    try {
      const registry = getIdentityRegistry(false);
      const [
        rawRecord,
        verifiedFlag,
        issuerFlag,
        investorFlag,
        notaryFlag,
        hasKey,
      ] = await Promise.all([
        registry.methods.getIdentity(account).call() as Promise<RawOnChainIdentityRecord>,
        registry.methods.isVerified(account).call() as Promise<boolean>,
        registry.methods.isAuthorizedIssuer(account).call() as Promise<boolean>,
        registry.methods.isAuthorizedInvestor(account).call() as Promise<boolean>,
        registry.methods.isNotary(account).call() as Promise<boolean>,
        hasPrivateKeyInIndexedDB(account),
      ]);

      if (requestId !== requestCounterRef.current) return;

      const mapped = mapRawIdentity(rawRecord);
      setIdentity(mapped);
      setKycStatus(mapped.status);
      setIsVerified(Boolean(verifiedFlag));
      setIsIssuer(Boolean(issuerFlag));
      setIsInvestor(Boolean(investorFlag));
      setIsNotary(Boolean(notaryFlag));
      setHasLocalPrivateKey(hasKey);
    } catch {
      if (requestId !== requestCounterRef.current) return;
      const hasKey = await hasPrivateKeyInIndexedDB(account);
      if (requestId !== requestCounterRef.current) return;
      setIdentity(null);
      setKycStatus(KycStatus.NONE);
      setIsVerified(false);
      setIsIssuer(false);
      setIsInvestor(false);
      setIsNotary(false);
      setHasLocalPrivateKey(hasKey);
    } finally {
      if (requestId === requestCounterRef.current) {
        setLoadingIdentity(false);
      }
    }
  }, [account, getIdentityRegistry, resetState]);

  useEffect(() => {
    void refreshIdentity();
  }, [refreshIdentity, account, chainId, config.identityRegistry]);

  const value = useMemo<IdentityAndKeysContextValue>(
    () => ({
      identity,
      kycStatus,
      isVerified,
      isIssuer,
      isInvestor,
      isNotary,
      hasLocalPrivateKey,
      loadingIdentity,
      refreshIdentity,
    }),
    [
      identity,
      kycStatus,
      isVerified,
      isIssuer,
      isInvestor,
      isNotary,
      hasLocalPrivateKey,
      loadingIdentity,
      refreshIdentity,
    ]
  );

  return (
    <IdentityAndKeysContext.Provider value={value}>
      {children}
    </IdentityAndKeysContext.Provider>
  );
}

export function useIdentityAndKeys(): IdentityAndKeysContextValue {
  const ctx = useContext(IdentityAndKeysContext);
  if (!ctx) {
    throw new Error(
      "useIdentityAndKeys doit etre utilise a l'interieur de IdentityAndKeysProvider."
    );
  }
  return ctx;
}

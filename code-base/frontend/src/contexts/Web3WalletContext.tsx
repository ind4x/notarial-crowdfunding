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
import Web3, { Contract, type ContractAbi, type EIP1193Provider, type EthExecutionAPI } from "web3";
import {
  CAMPAIGN_FACTORY_ABI,
  IDENTITY_REGISTRY_ABI,
  INVESTMENT_CAMPAIGN_ABI,
  INVESTMENT_SHARES_ABI,
  SECONDARY_MARKET_ABI,
  decodeContractError,
  getDeploymentConfig,
  resetDeploymentOverride,
  saveDeploymentOverride,
} from "../config/contracts";
import { checkIpfsHealth, type IpfsProviderKind } from "../services/ipfsKubo.service";
import type { DeploymentConfig } from "../types/protocol";

const DISCONNECTED_SESSION_KEY = "actechain_wallet_disconnected_v1";

interface InjectedEthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface Web3WalletContextValue {
  readWeb3: Web3;
  walletWeb3: Web3 | null;
  account: string | null;
  ethBalanceWei: bigint | null;
  chainId: number | null;
  isConnected: boolean;
  isWrongNetwork: boolean;
  isConnecting: boolean;
  walletError: string | null;
  blockTimestamp: number;
  blockNumber: number;
  kuboOnline: boolean;
  ipfsProvider: IpfsProviderKind;
  config: DeploymentConfig;
  connectWallet: () => Promise<string | null>;
  disconnectWallet: () => void;
  switchToLocalNetwork: () => Promise<void>;
  refreshChainMeta: () => Promise<void>;
  advanceLocalTime: (seconds: number) => Promise<void>;
  updateConfig: (nextConfig: Partial<DeploymentConfig>) => void;
  resetConfig: () => void;
  getIdentityRegistry: (write?: boolean) => Contract<ContractAbi>;
  getCampaignFactory: (write?: boolean) => Contract<ContractAbi>;
  getInvestmentShares: (write?: boolean) => Contract<ContractAbi>;
  getSecondaryMarket: (write?: boolean) => Contract<ContractAbi>;
  getCampaignContract: (address: string, write?: boolean) => Contract<ContractAbi>;
}

const Web3WalletContext = createContext<Web3WalletContextValue | null>(null);

function getInjectedEthereum(): InjectedEthereumProvider | null {
  if (typeof window === "undefined") return null;
  const eth = (window as unknown as { ethereum?: InjectedEthereumProvider }).ethereum;
  return eth && typeof eth.request === "function" ? eth : null;
}

function normalizeAddress(addr: string | null | undefined): string | null {
  if (!addr) return null;
  try {
    return Web3.utils.toChecksumAddress(addr);
  } catch {
    return addr;
  }
}

function parseChainId(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "bigint") return Number(raw);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const parsed = trimmed.startsWith("0x")
      ? Number.parseInt(trimmed, 16)
      : Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function sendLocalJsonRpc(
  rpcUrl: string,
  method: string,
  params: unknown[] = []
): Promise<unknown> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
  });

  if (!response.ok) {
    throw new Error(`Echec de l'appel RPC ${method} (HTTP ${response.status}).`);
  }

  const payload = (await response.json()) as {
    result?: unknown;
    error?: { message?: string };
  };

  if (payload.error) {
    throw new Error(payload.error.message || `Erreur RPC lors de l'appel ${method}.`);
  }

  return payload.result;
}

export function Web3WalletProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<DeploymentConfig>(() => getDeploymentConfig());
  const [account, setAccount] = useState<string | null>(null);
  const [ethBalanceWei, setEthBalanceWei] = useState<bigint | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [blockTimestamp, setBlockTimestamp] = useState<number>(0);
  const [blockNumber, setBlockNumber] = useState<number>(0);
  const [kuboOnline, setKuboOnline] = useState<boolean>(false);
  const [ipfsProvider, setIpfsProvider] = useState<IpfsProviderKind>("cache");

  const accountRef = useRef<string | null>(null);
  accountRef.current = account;

  const readWeb3 = useMemo(() => new Web3(config.rpcUrl), [config.rpcUrl]);

  const walletWeb3 = useMemo(() => {
    const injected = getInjectedEthereum();
    if (!injected) return null;
    return new Web3(injected as unknown as EIP1193Provider<EthExecutionAPI>);
  }, []);

  const isConnected = Boolean(account);
  const isWrongNetwork = Boolean(account && chainId !== null && chainId !== config.chainId);

  const refreshChainMeta = useCallback(async () => {
    const activeAccount = accountRef.current;
    const [blockResult, ipfsResult, rpcChainResult, balanceResult] = await Promise.allSettled([
      readWeb3.eth.getBlock("latest"),
      checkIpfsHealth(),
      activeAccount ? Promise.resolve(null) : readWeb3.eth.getChainId(),
      activeAccount ? readWeb3.eth.getBalance(activeAccount) : Promise.resolve(null),
    ]);

    if (blockResult.status === "fulfilled" && blockResult.value) {
      setBlockNumber(Number(blockResult.value.number));
      setBlockTimestamp(Number(blockResult.value.timestamp));
    }

    if (ipfsResult.status === "fulfilled") {
      setKuboOnline(ipfsResult.value.online);
      setIpfsProvider(ipfsResult.value.provider);
    } else {
      setKuboOnline(false);
      setIpfsProvider("cache");
    }

    if (
      !activeAccount &&
      rpcChainResult.status === "fulfilled" &&
      rpcChainResult.value !== null
    ) {
      setChainId(Number(rpcChainResult.value));
    }

    if (activeAccount && balanceResult.status === "fulfilled" && balanceResult.value !== null) {
      setEthBalanceWei(BigInt(balanceResult.value));
    } else if (!activeAccount) {
      setEthBalanceWei(null);
    }
  }, [readWeb3]);

  const connectWallet = useCallback(async (): Promise<string | null> => {
    const injected = getInjectedEthereum();
    if (!injected) {
      const msg = "MetaMask n'est pas installe dans ce navigateur.";
      setWalletError(msg);
      throw new Error(msg);
    }

    setIsConnecting(true);
    setWalletError(null);

    try {
      const accounts = (await injected.request({
        method: "eth_requestAccounts",
      })) as string[];
      const hexChainId = await injected.request({ method: "eth_chainId" });
      const primary = normalizeAddress(accounts[0]);
      setAccount(primary);
      setChainId(parseChainId(hexChainId));

      if (typeof window !== "undefined") {
        window.sessionStorage.removeItem(DISCONNECTED_SESSION_KEY);
      }

      return primary;
    } catch (err) {
      const msg = decodeContractError(err);
      setWalletError(msg);
      throw new Error(msg);
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const disconnectWallet = useCallback(() => {
    setAccount(null);
    setWalletError(null);
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(DISCONNECTED_SESSION_KEY, "1");
    }
    void refreshChainMeta();
  }, [refreshChainMeta]);

  const switchToLocalNetwork = useCallback(async (): Promise<void> => {
    const injected = getInjectedEthereum();
    if (!injected) {
      throw new Error("MetaMask n'est pas detecte dans ce navigateur.");
    }

    const chainIdHex = `0x${config.chainId.toString(16)}`;
    try {
      await injected.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: chainIdHex }],
      });
      setChainId(config.chainId);
      setWalletError(null);
    } catch (err) {
      const errorCode =
        typeof err === "object" && err !== null && "code" in err
          ? Number((err as { code?: unknown }).code)
          : undefined;

      if (errorCode === 4902) {
        const chainName =
          config.chainId === 11155111
            ? "Ethereum Sepolia"
            : config.chainId === 31337
              ? "ActeChain Local (Hardhat 31337)"
              : `ActeChain (${config.chainId})`;
        await injected.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: chainIdHex,
              chainName,
              rpcUrls: [config.rpcUrl],
              nativeCurrency: {
                name: "Ether",
                symbol: "ETH",
                decimals: 18,
              },
            },
          ],
        });
        setChainId(config.chainId);
        setWalletError(null);
        return;
      }

      const msg = decodeContractError(err);
      setWalletError(msg);
      throw new Error(msg);
    }
  }, [config.chainId, config.rpcUrl]);

  const advanceLocalTime = useCallback(
    async (seconds: number): Promise<void> => {
      if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new Error("La duree d'avance temporelle doit etre strictement positive.");
      }

      const wholeSeconds = Math.floor(seconds);
      await sendLocalJsonRpc(config.rpcUrl, "evm_increaseTime", [wholeSeconds]);
      await sendLocalJsonRpc(config.rpcUrl, "evm_mine", []);
      await refreshChainMeta();
    },
    [config.rpcUrl, refreshChainMeta]
  );

  const updateConfig = useCallback((nextConfig: Partial<DeploymentConfig>) => {
    const updated = saveDeploymentOverride(nextConfig);
    setConfig(updated);
  }, []);

  const resetConfig = useCallback(() => {
    const restored = resetDeploymentOverride();
    setConfig(restored);
  }, []);

  // Silent wallet session restoration and EIP-1193 event listeners
  useEffect(() => {
    const injected = getInjectedEthereum();
    let cancelled = false;

    const restoreSession = async () => {
      if (!injected) return;
      const wasDisconnected =
        typeof window !== "undefined" &&
        window.sessionStorage.getItem(DISCONNECTED_SESSION_KEY) === "1";
      if (wasDisconnected) return;

      try {
        const [accounts, hexChainId] = await Promise.all([
          injected.request({ method: "eth_accounts" }) as Promise<string[]>,
          injected.request({ method: "eth_chainId" }),
        ]);

        if (cancelled) return;
        const primary = normalizeAddress(accounts[0]);
        if (primary) {
          setAccount(primary);
          setChainId(parseChainId(hexChainId));
        }
      } catch {
        // Ignore silent restore errors; readWeb3 remains usable.
      }
    };

    void restoreSession();

    if (!injected?.on || !injected.removeListener) {
      return () => {
        cancelled = true;
      };
    }

    const handleAccountsChanged = (rawAccounts: unknown) => {
      const list = Array.isArray(rawAccounts) ? (rawAccounts as string[]) : [];
      const next = normalizeAddress(list[0]);
      setAccount(next);
      if (!next) {
        void refreshChainMeta();
      }
    };

    const handleChainChanged = (rawChainId: unknown) => {
      setChainId(parseChainId(rawChainId));
      void refreshChainMeta();
    };

    injected.on("accountsChanged", handleAccountsChanged);
    injected.on("chainChanged", handleChainChanged);

    return () => {
      cancelled = true;
      injected.removeListener?.("accountsChanged", handleAccountsChanged);
      injected.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [refreshChainMeta]);

  // Refresh balance whenever active account changes
  useEffect(() => {
    if (!account) {
      setEthBalanceWei(null);
      return;
    }
    let cancelled = false;
    readWeb3.eth
      .getBalance(account)
      .then((bal) => {
        if (!cancelled) setEthBalanceWei(BigInt(bal));
      })
      .catch(() => {
        if (!cancelled) setEthBalanceWei(null);
      });
    return () => {
      cancelled = true;
    };
  }, [account, readWeb3]);

  // Periodic chain & Kubo metadata refresh
  useEffect(() => {
    void refreshChainMeta();
    const intervalId = window.setInterval(() => {
      void refreshChainMeta();
    }, 15_000);
    return () => window.clearInterval(intervalId);
  }, [refreshChainMeta]);

  const buildContract = useCallback(
    (abi: ContractAbi, address: string, write = false): Contract<ContractAbi> => {
      if (!address) {
        throw new Error("Adresse de contrat non configuree.");
      }

      if (write) {
        if (!walletWeb3 || !account) {
          throw new Error("Connectez votre portefeuille MetaMask pour signer cette transaction.");
        }
        const contract = new walletWeb3.eth.Contract(abi, address);
        contract.defaultAccount = account;
        return contract;
      }

      return new readWeb3.eth.Contract(abi, address);
    },
    [account, readWeb3, walletWeb3]
  );

  const getIdentityRegistry = useCallback(
    (write = false) => buildContract(IDENTITY_REGISTRY_ABI, config.identityRegistry, write),
    [buildContract, config.identityRegistry]
  );

  const getCampaignFactory = useCallback(
    (write = false) => buildContract(CAMPAIGN_FACTORY_ABI, config.campaignFactory, write),
    [buildContract, config.campaignFactory]
  );

  const getInvestmentShares = useCallback(
    (write = false) => buildContract(INVESTMENT_SHARES_ABI, config.investmentShares, write),
    [buildContract, config.investmentShares]
  );

  const getSecondaryMarket = useCallback(
    (write = false) => buildContract(SECONDARY_MARKET_ABI, config.secondaryMarket, write),
    [buildContract, config.secondaryMarket]
  );

  const getCampaignContract = useCallback(
    (address: string, write = false) => buildContract(INVESTMENT_CAMPAIGN_ABI, address, write),
    [buildContract]
  );

  const value = useMemo<Web3WalletContextValue>(
    () => ({
      readWeb3,
      walletWeb3,
      account,
      ethBalanceWei,
      chainId,
      isConnected,
      isWrongNetwork,
      isConnecting,
      walletError,
      blockTimestamp,
      blockNumber,
      kuboOnline,
      ipfsProvider,
      config,
      connectWallet,
      disconnectWallet,
      switchToLocalNetwork,
      refreshChainMeta,
      advanceLocalTime,
      updateConfig,
      resetConfig,
      getIdentityRegistry,
      getCampaignFactory,
      getInvestmentShares,
      getSecondaryMarket,
      getCampaignContract,
    }),
    [
      readWeb3,
      walletWeb3,
      account,
      ethBalanceWei,
      chainId,
      isConnected,
      isWrongNetwork,
      isConnecting,
      walletError,
      blockTimestamp,
      blockNumber,
      kuboOnline,
      ipfsProvider,
      config,
      connectWallet,
      disconnectWallet,
      switchToLocalNetwork,
      refreshChainMeta,
      advanceLocalTime,
      updateConfig,
      resetConfig,
      getIdentityRegistry,
      getCampaignFactory,
      getInvestmentShares,
      getSecondaryMarket,
      getCampaignContract,
    ]
  );

  return <Web3WalletContext.Provider value={value}>{children}</Web3WalletContext.Provider>;
}

export function useWeb3Wallet(): Web3WalletContextValue {
  const ctx = useContext(Web3WalletContext);
  if (!ctx) {
    throw new Error("useWeb3Wallet doit etre utilise a l'interieur de Web3WalletProvider.");
  }
  return ctx;
}

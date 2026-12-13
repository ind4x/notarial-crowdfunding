import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  Copy,
  HardDrive,
  HelpCircle,
  LogOut,
  Menu,
  Wallet,
  X,
} from "lucide-react";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { formatEth, shortenAddress } from "../config/contracts";
import { ActeChainLogo } from "./ActeChainLogo";
import { LocalTimeDevTools } from "./LocalTimeDevTools";

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    account,
    ethBalanceWei,
    chainId,
    config,
    isConnected,
    isWrongNetwork,
    kuboOnline,
    ipfsProvider,
    connectWallet,
    disconnectWallet,
    switchToLocalNetwork,
  } = useWeb3Wallet();

  const { isIssuer, isNotary, isInvestor, isVerified } = useIdentityAndKeys();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);

  function handleCopyAddress() {
    if (!account) return;
    navigator.clipboard?.writeText(account).catch(() => {});
    setCopiedAddr(true);
    window.setTimeout(() => setCopiedAddr(false), 1600);
  }

  const navItems: NavItem[] = [
    { to: "/", label: "Catalogue", end: true },
    { to: "/market", label: "Marche" },
    { to: "/verify", label: "Verification" },
  ];

  if (isConnected) {
    navItems.push({ to: "/portfolio", label: "Portefeuille" });
    if (isIssuer) {
      navItems.push({ to: "/issuer/new", label: "Nouvelle campagne" });
    }
    if (isNotary) {
      navItems.push({ to: "/notary", label: "Notaire" });
    }
    navItems.push({ to: "/onboarding", label: "KYC" });
  }

  const roleSummary = isNotary
    ? "Notaire"
    : isIssuer
      ? "Porteur"
      : isInvestor && isVerified
        ? "Investisseur"
        : isVerified
          ? "Verifie"
          : null;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="sticky top-0 z-40 border-b border-slate-ink/10 bg-surface/95 backdrop-blur-sm">
        <div className="flex h-[72px] w-full items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          {/* Left: Brand mark + Primary navigation */}
          <div className="flex min-w-0 items-center gap-4">
            <Link
              to="/"
              className="group shrink-0 focus-visible:rounded-[8px]"
              aria-label="ActeChain — Accueil"
            >
              <ActeChainLogo />
            </Link>

            <span
              className="hidden h-7 w-px shrink-0 bg-slate-ink/12 lg:block"
              aria-hidden="true"
            />

            <nav
              className="hidden items-center gap-0.5 lg:flex"
              aria-label="Navigation principale"
            >
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `relative inline-flex h-9 items-center whitespace-nowrap rounded-[8px] px-2.5 text-[13px] transition-colors duration-150 ${
                      isActive
                        ? "bg-slate-ink/8 font-semibold text-slate-ink"
                        : "font-medium text-ink-muted hover:bg-surface-muted/80 hover:text-ink"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span>{item.label}</span>
                      {isActive && (
                        <span
                          className="absolute right-2.5 bottom-1 left-2.5 h-[2px] rounded-full bg-ivory"
                          aria-hidden="true"
                        />
                      )}
                    </>
                  )}
                </NavLink>
              ))}
            </nav>
          </div>

          {/* Right: Node status + Wallet controls */}
          <div className="flex shrink-0 items-center gap-2">
            <div
              className="hidden h-9 items-center gap-1.5 rounded-[8px] bg-canvas px-2.5 text-xs font-medium text-ink-muted ring-1 ring-slate-ink/12 xl:inline-flex"
              title={`Reseau cible : Chain ID ${config.chainId}`}
            >
              <span
                className={`size-2 shrink-0 rounded-full ${
                  isWrongNetwork ? "bg-carmine" : "bg-slate-ink"
                }`}
                aria-hidden="true"
              />
              <span className="hidden whitespace-nowrap 2xl:inline">
                {config.chainId === 11155111
                  ? "Sepolia"
                  : config.chainId === 31337
                    ? "Local 31337"
                    : `Chain ${config.chainId}`}
              </span>
            </div>

            <div
              className="hidden h-9 items-center gap-1.5 rounded-[8px] bg-canvas px-2.5 text-xs font-medium text-ink-muted ring-1 ring-slate-ink/12 sm:inline-flex"
              title={
                ipfsProvider === "pinata"
                  ? "Stockage IPFS Pinata Cloud operationnel"
                  : ipfsProvider === "kubo"
                    ? "Noeud local IPFS Kubo operationnel"
                    : "IPFS hors ligne — mode cache local actif"
              }
            >
              <HardDrive className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span
                className={`size-2 shrink-0 rounded-full ${
                  kuboOnline ? "bg-olive" : "bg-sienna"
                }`}
                aria-hidden="true"
              />
              <span className="hidden whitespace-nowrap 2xl:inline">
                {ipfsProvider === "pinata"
                  ? "IPFS Pinata"
                  : ipfsProvider === "kubo"
                    ? "IPFS Kubo"
                    : "Cache local"}
              </span>
            </div>

            <Link
              to="/aide"
              className="btn-tactile hidden h-9 items-center gap-1.5 rounded-[8px] bg-canvas px-2.5 text-xs font-medium text-ink-muted ring-1 ring-slate-ink/12 hover:bg-surface-muted hover:text-ink sm:inline-flex"
              title="Guide d'utilisation et diagnostic du compte"
            >
              <HelpCircle className="size-3.5 shrink-0 text-slate-ink" strokeWidth={1.75} />
              <span className="hidden whitespace-nowrap 2xl:inline">Guide</span>
            </Link>

            {isConnected && isWrongNetwork && (
              <button
                type="button"
                onClick={() => void switchToLocalNetwork()}
                className="btn-tactile inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-[10px] bg-carmine/12 px-3.5 text-xs font-semibold text-carmine hover:bg-carmine/20"
              >
                <AlertTriangle className="size-4 shrink-0" strokeWidth={1.75} />
                <span className="hidden sm:inline">Reseau incorrect</span>
              </button>
            )}

            {isConnected && account ? (
              <div className="flex items-center gap-1 rounded-[12px] bg-canvas p-1 ring-1 ring-slate-ink/12">
                {ethBalanceWei !== null && (
                  <span className="tabular hidden px-2 text-xs font-semibold text-ink sm:inline">
                    {formatEth(ethBalanceWei, 3)} ETH
                  </span>
                )}
                <Link
                  to="/onboarding"
                  className="inline-flex h-8 items-center gap-2 rounded-[8px] px-2 text-xs transition-colors duration-150 hover:bg-surface"
                  title="Gerer mon identite et mes cles"
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${
                      isWrongNetwork ? "bg-carmine" : "bg-olive"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-mono font-medium text-ink">
                    {shortenAddress(account)}
                  </span>
                  {roleSummary && (
                    <span className="hidden rounded-[5px] bg-slate-ink/10 px-1.5 py-0.5 text-[11px] font-semibold text-slate-ink sm:inline">
                      {roleSummary}
                    </span>
                  )}
                </Link>
                <button
                  type="button"
                  onClick={handleCopyAddress}
                  className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface hover:text-ink"
                  aria-label="Copier l'adresse du portefeuille"
                  title={copiedAddr ? "Adresse copiee" : "Copier l'adresse"}
                >
                  {copiedAddr ? (
                    <Check className="size-3.5 text-olive" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={disconnectWallet}
                  className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface hover:text-ink"
                  aria-label="Deconnecter le portefeuille"
                  title="Deconnecter"
                >
                  <LogOut className="size-4" strokeWidth={1.75} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void connectWallet()}
                className="btn-tactile inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-[10px] bg-slate-ink px-4 text-sm font-medium text-canvas hover:bg-ink"
              >
                <Wallet className="size-4 shrink-0" strokeWidth={1.75} />
                <span>Connecter MetaMask</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="btn-tactile inline-flex size-10 items-center justify-center rounded-[10px] text-ink hover:bg-surface-muted lg:hidden"
              aria-expanded={mobileMenuOpen}
              aria-label="Ouvrir le menu de navigation"
            >
              {mobileMenuOpen ? (
                <X className="size-5" strokeWidth={1.75} />
              ) : (
                <Menu className="size-5" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            className="border-t border-slate-ink/10 bg-surface px-4 py-3 sm:px-6 lg:hidden"
            aria-label="Navigation mobile"
          >
            <div className="flex flex-col gap-1">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) =>
                    `rounded-[8px] px-3.5 py-2.5 text-sm transition-colors duration-150 ${
                      isActive
                        ? "bg-ivory/50 font-semibold text-ink"
                        : "font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
              <NavLink
                to="/aide"
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `inline-flex items-center gap-2 rounded-[8px] px-3.5 py-2.5 text-sm transition-colors duration-150 ${
                    isActive
                      ? "bg-ivory/50 font-semibold text-ink"
                      : "font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
                  }`
                }
              >
                <HelpCircle className="size-4 shrink-0 text-slate-ink" strokeWidth={1.75} />
                <span>Guide et aide</span>
              </NavLink>
            </div>
          </nav>
        )}
      </header>

      <main className="w-full flex-1 px-4 py-8 sm:px-6 lg:px-10 xl:px-12">
        {children}
      </main>

      <footer className="border-t border-slate-ink/10 bg-surface/60">
        <div className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-ink-muted sm:px-6 lg:px-10 xl:px-12">
          <p>ActeChain — Registre Notarial d&apos;Actes Participatifs</p>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/aide"
              className="inline-flex items-center gap-1.5 font-medium text-slate-ink hover:underline"
            >
              <HelpCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Guide et aide</span>
            </Link>
            <p className="tabular">
              Protocole ERC-1155 / EIP-712 / Chiffrement AES-256-GCM
            </p>
          </div>
        </div>
      </footer>

      {chainId === 31337 && <LocalTimeDevTools />}
    </div>
  );
}

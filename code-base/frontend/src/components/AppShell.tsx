import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  AlertTriangle,
  HardDrive,
  LogOut,
  Menu,
  Scale,
  Wallet,
  X,
} from "lucide-react";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { shortenAddress } from "../config/contracts";
import { LocalTimeDevTools } from "./LocalTimeDevTools";

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    account,
    chainId,
    isConnected,
    isWrongNetwork,
    kuboOnline,
    connectWallet,
    disconnectWallet,
    switchToLocalNetwork,
  } = useWeb3Wallet();

  const { isIssuer, isNotary, isInvestor, isVerified } = useIdentityAndKeys();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: NavItem[] = [
    { to: "/", label: "Catalogue", end: true },
    { to: "/market", label: "Marche Secondaire" },
    { to: "/verify", label: "Verifier un Acte" },
  ];

  if (isConnected) {
    navItems.push({ to: "/portfolio", label: "Mon Portefeuille" });
    if (isIssuer) {
      navItems.push({ to: "/create", label: "Creer une Campagne" });
    }
    if (isNotary) {
      navItems.push({ to: "/notary", label: "Console Notariale" });
    }
    navItems.push({ to: "/onboarding", label: "Identite KYC" });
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
      <header className="sticky top-0 z-40 border-b border-slate-ink/10 bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="group flex items-center gap-2.5 focus-visible:rounded-[8px]"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-slate-ink text-canvas transition-colors duration-150 group-hover:bg-ink">
                <Scale className="size-4" strokeWidth={1.75} />
              </span>
              <span className="flex flex-col leading-tight">
                <span className="font-display text-xl tracking-tight text-ink">
                  ActeChain
                </span>
                <span className="text-[11px] font-medium text-ink-muted">
                  Registre Notarial
                </span>
              </span>
            </Link>

            <nav
              className="hidden items-center gap-1 lg:flex"
              aria-label="Navigation principale"
            >
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `relative rounded-[8px] px-3 py-2 text-sm transition-colors duration-150 ${
                      isActive
                        ? "font-semibold text-ink"
                        : "font-medium text-ink-muted hover:bg-surface-muted/70 hover:text-ink"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span>{item.label}</span>
                      {isActive && (
                        <span
                          className="absolute right-3 bottom-0 left-3 h-0.5 rounded-full bg-sienna"
                          aria-hidden="true"
                        />
                      )}
                    </>
                  )}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className="hidden items-center gap-1.5 rounded-[10px] bg-surface-muted/80 px-2.5 py-1.5 text-xs text-ink-muted sm:inline-flex"
              title={
                kuboOnline
                  ? "Noeud local IPFS Kubo operationnel"
                  : "IPFS Kubo hors ligne — mode cache local actif"
              }
            >
              <HardDrive className="size-3.5" strokeWidth={1.75} />
              <span
                className={`size-2 rounded-full ${
                  kuboOnline ? "bg-olive" : "bg-sienna"
                }`}
                aria-hidden="true"
              />
              <span className="hidden xl:inline">
                {kuboOnline ? "Kubo" : "Local"}
              </span>
            </div>

            {isConnected && isWrongNetwork && (
              <button
                type="button"
                onClick={() => void switchToLocalNetwork()}
                className="btn-tactile inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-carmine/12 px-3 py-2 text-xs font-semibold text-carmine hover:bg-carmine/20"
              >
                <AlertTriangle className="size-4" strokeWidth={1.75} />
                <span className="hidden sm:inline">Reseau incorrect</span>
              </button>
            )}

            {isConnected && account ? (
              <div className="flex items-center gap-1 rounded-[12px] bg-surface p-1 shadow-deed">
                <Link
                  to="/onboarding"
                  className="inline-flex min-h-[34px] items-center gap-2 rounded-[8px] px-2.5 py-1 text-xs hover:bg-surface-muted/70"
                  title="Gerer mon identite et mes cles"
                >
                  <span
                    className={`size-2 rounded-full ${
                      isWrongNetwork ? "bg-carmine" : "bg-olive"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-mono font-medium text-ink">
                    {shortenAddress(account)}
                  </span>
                  {roleSummary && (
                    <span className="hidden rounded-[6px] bg-ivory/60 px-1.5 py-0.5 text-[11px] font-medium text-slate-ink sm:inline">
                      {roleSummary}
                    </span>
                  )}
                </Link>
                <button
                  type="button"
                  onClick={disconnectWallet}
                  className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface-muted hover:text-ink"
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
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-canvas hover:bg-ink"
              >
                <Wallet className="size-4" strokeWidth={1.75} />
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
            className="border-t border-slate-ink/10 bg-surface px-4 py-3 lg:hidden"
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
                    `rounded-[8px] px-3 py-2.5 text-sm ${
                      isActive
                        ? "bg-ivory/50 font-semibold text-ink"
                        : "font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>

      <footer className="border-t border-slate-ink/10 bg-canvas">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-ink-muted sm:px-6 lg:px-8">
          <p>ActeChain — Registre Notarial d&apos;Actes Participatifs</p>
          <p className="tabular">
            Protocole ERC-1155 / EIP-712 / Chiffrement AES-256-GCM
          </p>
        </div>
      </footer>

      {chainId === 31337 && <LocalTimeDevTools />}
    </div>
  );
}

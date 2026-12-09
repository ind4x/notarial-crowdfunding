import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Lock, RefreshCw, ShieldAlert, Wallet } from "lucide-react";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import { useIdentityAndKeys } from "../contexts/IdentityAndKeysContext";
import { shortenAddress } from "../config/contracts";
import { KycStatusPill } from "./StatusPill";
import { DetailPanelSkeleton } from "./Skeleton";

export type RequiredRole = "verified" | "issuer" | "investor" | "notary" | "connected";

export interface RoleGuardProps {
  required: RequiredRole;
  children: ReactNode;
}

const ROLE_COPY: Record<
  Exclude<RequiredRole, "connected">,
  { title: string; description: string; ctaLabel: string; ctaTo: string }
> = {
  verified: {
    title: "Identite KYC verifiee requise",
    description:
      "Cet espace requiert une identite validee par un notaire dans le registre on-chain IdentityRegistry.",
    ctaLabel: "Completer mon dossier KYC",
    ctaTo: "/onboarding",
  },
  issuer: {
    title: "Accreditation Porteur de Projet requise",
    description:
      "Seuls les porteurs de projet accredites et verifies par un notaire peuvent deployer une nouvelle campagne notariale.",
    ctaLabel: "Verifier mon statut KYC",
    ctaTo: "/onboarding",
  },
  investor: {
    title: "Accreditation Investisseur requise",
    description:
      "La souscription aux parts et les operations de portefeuille necessitent un statut investisseur verifie on-chain.",
    ctaLabel: "Soumettre mon identite KYC",
    ctaTo: "/onboarding",
  },
  notary: {
    title: "Acces reserve aux Notaires accredites",
    description:
      "Cette console est reservee aux adresses disposant du role NOTARY_ROLE sur le registre IdentityRegistry.",
    ctaLabel: "Retour au catalogue",
    ctaTo: "/",
  },
};

export function RoleGuard({ required, children }: RoleGuardProps) {
  const {
    account,
    config,
    isConnected,
    isWrongNetwork,
    connectWallet,
    switchToLocalNetwork,
  } = useWeb3Wallet();

  const {
    kycStatus,
    isVerified,
    isIssuer,
    isInvestor,
    isNotary,
    loadingIdentity,
  } = useIdentityAndKeys();

  if (!isConnected || !account) {
    return (
      <section className="max-w-2xl rounded-[16px] bg-surface p-6 shadow-deed">
        <div className="flex items-start gap-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-surface-muted text-slate-ink">
            <Wallet className="size-5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-2xl text-ink">
              Connexion MetaMask requise
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Connectez votre portefeuille Ethereum pour verifier votre identite notariale
              et acceder a cet espace securise.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void connectWallet()}
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-canvas hover:bg-ink"
              >
                <Wallet className="size-4" strokeWidth={1.75} />
                <span>Connecter MetaMask</span>
              </button>
              <Link
                to="/"
                className="btn-tactile inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
              >
                <span>Consulter le catalogue</span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (isWrongNetwork) {
    return (
      <section className="max-w-2xl rounded-[16px] bg-surface p-6 shadow-deed">
        <div className="flex items-start gap-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-carmine/10 text-carmine">
            <ShieldAlert className="size-5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-2xl text-ink">
              Reseau Ethereum non concordant
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Votre portefeuille est connecte a un autre reseau. Basculez vers{" "}
              {config.chainId === 11155111
                ? "Ethereum Sepolia (11155111)"
                : `le reseau cible (Chain ID ${config.chainId})`}{" "}
              pour interagir avec les contrats du registre.
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => void switchToLocalNetwork()}
                className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-canvas hover:bg-ink"
              >
                <RefreshCw className="size-4" strokeWidth={1.75} />
                <span>
                  {config.chainId === 11155111
                    ? "Basculer sur Sepolia"
                    : "Basculer sur le reseau configure"}
                </span>
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (required === "connected") {
    return <>{children}</>;
  }

  if (loadingIdentity) {
    return <DetailPanelSkeleton />;
  }

  const hasAccess =
    (required === "verified" && isVerified) ||
    (required === "issuer" && isVerified && isIssuer) ||
    (required === "investor" && isVerified && isInvestor) ||
    (required === "notary" && isNotary);

  if (hasAccess) {
    return <>{children}</>;
  }

  const copy = ROLE_COPY[required];

  return (
    <section className="max-w-2xl rounded-[16px] bg-surface p-6 shadow-deed">
      <div className="flex items-start gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-ivory/50 text-sienna">
          <Lock className="size-5" strokeWidth={1.75} />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl text-ink">{copy.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {copy.description}
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-canvas p-3.5">
            <div className="text-xs text-ink-muted">
              <span>Compte actif : </span>
              <span className="font-mono text-ink">{shortenAddress(account)}</span>
            </div>
            <KycStatusPill status={kycStatus} />
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              to={copy.ctaTo}
              className="btn-tactile inline-flex min-h-[40px] items-center gap-2 rounded-[10px] bg-slate-ink px-4 py-2 text-sm font-medium text-canvas hover:bg-ink"
            >
              <span>{copy.ctaLabel}</span>
              <ArrowRight className="size-4" strokeWidth={1.75} />
            </Link>
            {copy.ctaTo !== "/" && (
              <Link
                to="/"
                className="btn-tactile inline-flex min-h-[40px] items-center rounded-[10px] bg-surface-muted px-4 py-2 text-sm font-medium text-ink hover:bg-ivory/50"
              >
                Retour au catalogue
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

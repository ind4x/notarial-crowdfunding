import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  FastForward,
  HardDrive,
  RefreshCw,
  Save,
  Sliders,
} from "lucide-react";
import { useWeb3Wallet } from "../contexts/Web3WalletContext";
import type { DeploymentConfig } from "../types/protocol";

const TIME_JUMPS = [
  { label: "+1h", seconds: 3600 },
  { label: "+24h", seconds: 86400 },
  { label: "+7j", seconds: 604800 },
  { label: "+30j", seconds: 2592000 },
] as const;

function formatTimestamp(ts: number): string {
  if (!ts) return "—";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(ts * 1000));
}

export function LocalTimeDevTools() {
  const {
    chainId,
    blockTimestamp,
    blockNumber,
    kuboOnline,
    config,
    advanceLocalTime,
    updateConfig,
    refreshChainMeta,
  } = useWeb3Wallet();

  const [expanded, setExpanded] = useState(false);
  const [showContracts, setShowContracts] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DeploymentConfig>(config);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  if (chainId !== 31337) {
    return null;
  }

  async function handleJump(seconds: number, label: string) {
    setAdvancing(true);
    setError(null);
    setFeedback(null);
    try {
      await advanceLocalTime(seconds);
      setFeedback(`Horloge EVM avancee de ${label}`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'avancer l'horloge locale Hardhat."
      );
    } finally {
      setAdvancing(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    setError(null);
    try {
      await refreshChainMeta();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Echec de synchronisation RPC."
      );
    } finally {
      setRefreshing(false);
    }
  }

  function handleSaveConfig(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    updateConfig(draft);
    setFeedback("Adresses locales enregistrees.");
  }

  if (!expanded) {
    return (
      <div className="fixed right-4 bottom-4 z-50">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="btn-tactile inline-flex min-h-[40px] items-center gap-2.5 rounded-[12px] bg-slate-ink px-3.5 py-2 text-xs font-medium text-canvas shadow-deed hover:bg-ink"
          aria-expanded={false}
          aria-label="Ouvrir les outils locaux Hardhat"
        >
          <Clock className="size-4 text-ivory" strokeWidth={1.75} />
          <span className="tabular">Hardhat #{blockNumber}</span>
          <span
            className={`size-2 rounded-full ${kuboOnline ? "bg-olive" : "bg-sienna"}`}
            title={kuboOnline ? "Kubo IPFS en ligne" : "Kubo IPFS hors ligne"}
          />
          <ChevronUp className="size-4 text-canvas/75" strokeWidth={1.75} />
        </button>
      </div>
    );
  }

  return (
    <aside
      className="fixed right-4 bottom-4 z-50 w-[372px] max-w-[calc(100vw-2rem)] rounded-[16px] bg-surface p-4 shadow-deed"
      aria-label="Outils locaux de simulation Hardhat"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-[8px] bg-slate-ink text-canvas">
            <Clock className="size-4" strokeWidth={1.75} />
          </div>
          <div>
            <p className="text-xs font-semibold text-ink">
              Console Locale Hardhat
            </p>
            <p className="tabular text-[11px] text-ink-muted">
              Chain ID 31337
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface-muted hover:text-ink disabled:opacity-50"
            aria-label="Actualiser les metadonnees EVM"
            title="Actualiser"
          >
            <RefreshCw
              className={`size-4 ${refreshing ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
          </button>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="btn-tactile inline-flex size-8 items-center justify-center rounded-[8px] text-ink-muted hover:bg-surface-muted hover:text-ink"
            aria-label="Reduire la console locale"
            title="Reduire"
          >
            <ChevronDown className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="mt-3 space-y-2 rounded-[10px] bg-canvas p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">Bloc EVM</span>
          <span className="tabular font-semibold text-ink">#{blockNumber}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">Horodatage</span>
          <span className="tabular font-medium text-ink">
            {formatTimestamp(blockTimestamp)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">Timestamp Unix</span>
          <span className="tabular text-ink-muted">{blockTimestamp}</span>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-slate-ink/8 pt-2">
          <span className="inline-flex items-center gap-1.5 text-ink-muted">
            <HardDrive className="size-3.5" strokeWidth={1.75} />
            <span>IPFS Kubo</span>
          </span>
          <span
            className={`font-medium ${kuboOnline ? "text-olive" : "text-sienna"}`}
          >
            {kuboOnline ? "En ligne" : "Hors ligne (cache local)"}
          </span>
        </div>
      </div>

      <div className="mt-3">
        <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
          <FastForward className="size-3.5 text-sienna" strokeWidth={1.75} />
          <span>Simulation temporelle EVM</span>
        </p>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {TIME_JUMPS.map((jump) => (
            <button
              key={jump.label}
              type="button"
              disabled={advancing}
              onClick={() => void handleJump(jump.seconds, jump.label)}
              className="btn-tactile tabular min-h-[36px] rounded-[8px] bg-surface-muted px-2 py-1.5 text-xs font-semibold text-ink hover:bg-ivory/60 disabled:opacity-50"
            >
              {jump.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <p className="mt-2.5 rounded-[8px] bg-olive/10 px-2.5 py-1.5 text-xs text-olive">
          {feedback}
        </p>
      )}
      {error && (
        <p className="mt-2.5 rounded-[8px] bg-carmine/10 px-2.5 py-1.5 text-xs text-carmine">
          {error}
        </p>
      )}

      <div className="mt-3 border-t border-slate-ink/10 pt-3">
        <button
          type="button"
          onClick={() => setShowContracts((prev) => !prev)}
          className="flex w-full items-center justify-between text-xs font-medium text-ink-muted hover:text-ink"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sliders className="size-3.5" strokeWidth={1.75} />
            <span>Adresses des contrats locaux</span>
          </span>
          {showContracts ? (
            <ChevronUp className="size-3.5" strokeWidth={1.75} />
          ) : (
            <ChevronDown className="size-3.5" strokeWidth={1.75} />
          )}
        </button>

        {showContracts && (
          <form
            onSubmit={handleSaveConfig}
            className="mt-2.5 space-y-2 rounded-[10px] bg-canvas p-3"
          >
            {(
              [
                { key: "rpcUrl", label: "RPC URL" },
                { key: "identityRegistry", label: "IdentityRegistry" },
                { key: "campaignFactory", label: "CampaignFactory" },
                { key: "investmentShares", label: "InvestmentShares" },
                { key: "secondaryMarket", label: "SecondaryMarket" },
              ] as const
            ).map((field) => (
              <label key={field.key} className="block">
                <span className="block text-[11px] font-medium text-ink-muted">
                  {field.label}
                </span>
                <input
                  type="text"
                  value={draft[field.key]}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      [field.key]: event.target.value.trim(),
                    }))
                  }
                  className="mt-1 w-full rounded-[8px] border border-slate-ink/15 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-ink focus:border-sienna focus:outline-none"
                />
              </label>
            ))}

            <button
              type="submit"
              className="btn-tactile mt-1 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-[8px] bg-slate-ink px-3 py-1.5 text-xs font-medium text-canvas hover:bg-ink"
            >
              <Save className="size-3.5" strokeWidth={1.75} />
              <span>Appliquer la configuration</span>
            </button>
          </form>
        )}
      </div>
    </aside>
  );
}

import { Check, CircleAlert, ExternalLink, Loader2 } from "lucide-react";
import { getExplorerTxUrl, shortenAddress } from "../config/contracts";

export type StepState = "pending" | "active" | "done" | "error";

export interface TransactionStepItem {
  label: string;
  detail?: string;
  state: StepState;
}

interface TransactionStepperProps {
  title?: string;
  steps: TransactionStepItem[];
  txHash?: string;
  chainId?: number;
}

export function TransactionStepper({
  title,
  steps,
  txHash,
  chainId = 31337,
}: TransactionStepperProps) {
  const explorerUrl = txHash ? getExplorerTxUrl(chainId, txHash) : null;

  return (
    <div
      className="rounded-[12px] border border-slate-ink/12 bg-canvas p-3.5"
      role="status"
      aria-live="polite"
    >
      {title && (
        <p className="mb-2.5 text-[11px] font-semibold tracking-[0.06em] text-ink-muted uppercase">
          {title}
        </p>
      )}
      <ol className="space-y-2">
        {steps.map((step, idx) => (
          <li key={step.label} className="flex items-start gap-2.5 text-xs">
            <span
              className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                step.state === "done"
                  ? "bg-olive text-white"
                  : step.state === "active"
                    ? "bg-slate-ink text-white"
                    : step.state === "error"
                      ? "bg-carmine text-white"
                      : "bg-surface-muted text-ink-muted ring-1 ring-slate-ink/12"
              }`}
              aria-hidden="true"
            >
              {step.state === "done" ? (
                <Check className="size-3" strokeWidth={2.5} />
              ) : step.state === "active" ? (
                <Loader2 className="size-3 animate-spin" strokeWidth={2.5} />
              ) : step.state === "error" ? (
                <CircleAlert className="size-3" strokeWidth={2.5} />
              ) : (
                idx + 1
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p
                className={`font-medium ${
                  step.state === "active"
                    ? "text-slate-ink"
                    : step.state === "done"
                      ? "text-ink"
                      : step.state === "error"
                        ? "text-carmine"
                        : "text-ink-muted"
                }`}
              >
                {step.label}
              </p>
              {step.detail && (
                <p className="mt-0.5 text-[11px] text-ink-muted">{step.detail}</p>
              )}
            </div>
          </li>
        ))}
      </ol>

      {txHash && (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-ink/10 pt-2.5 text-[11px]">
          <span className="font-mono text-ink-muted">
            Tx : {shortenAddress(txHash, 10, 8)}
          </span>
          {explorerUrl && (
            <a
              href={explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-slate-ink hover:underline"
            >
              <span>Etherscan</span>
              <ExternalLink className="size-3" strokeWidth={1.75} />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

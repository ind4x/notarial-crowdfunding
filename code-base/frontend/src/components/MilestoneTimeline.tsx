import { useState, type ReactNode } from "react";
import {
  Calendar,
  Check,
  Copy,
  FileCheck2,
  Percent,
  Vote,
} from "lucide-react";
import {
  MilestoneStatus,
  type MilestoneRecord,
} from "../types/protocol";
import { MilestoneStatusPill } from "./StatusPill";

export interface MilestoneTimelineProps {
  milestones: MilestoneRecord[];
  currentMilestoneIndex?: number;
  totalShares?: bigint;
  quorumBps?: number;
  renderActions?: (milestone: MilestoneRecord) => ReactNode;
}

function formatUnixDate(timestamp: bigint): string {
  if (timestamp <= 0n) return "Non definie";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(Number(timestamp) * 1000));
}

function computePercent(part: bigint, total: bigint): number {
  if (total <= 0n) return 0;
  const scaled = Number((part * 10000n) / total) / 100;
  return Math.min(100, Math.max(0, scaled));
}

export function MilestoneTimeline({
  milestones,
  currentMilestoneIndex,
  totalShares,
  quorumBps = 5000,
  renderActions,
}: MilestoneTimelineProps) {
  const [copiedCid, setCopiedCid] = useState<string | null>(null);

  async function handleCopyCid(cid: string) {
    try {
      await navigator.clipboard.writeText(cid);
      setCopiedCid(cid);
      window.setTimeout(() => {
        setCopiedCid((current) => (current === cid ? null : current));
      }, 1800);
    } catch {
      // Clipboard unavailable in insecure context
    }
  }

  if (milestones.length === 0) {
    return (
      <div className="rounded-[16px] bg-surface p-6 text-sm text-ink-muted shadow-deed">
        Aucun jalon n&apos;est enregistre pour cette campagne.
      </div>
    );
  }

  return (
    <ol className="relative space-y-5">
      {milestones.map((milestone, idx) => {
        const isCurrent = currentMilestoneIndex === milestone.index;
        const isLast = idx === milestones.length - 1;
        const totalVotes = milestone.votesFor + milestone.votesAgainst;
        const showVoteStats =
          milestone.status === MilestoneStatus.Submitted ||
          milestone.status === MilestoneStatus.Disputed ||
          totalVotes > 0n;

        const forPctOfVotes = computePercent(milestone.votesFor, totalVotes);
        const againstPctOfVotes = computePercent(milestone.votesAgainst, totalVotes);

        const hasTotalShares = totalShares !== undefined && totalShares > 0n;
        const participationPct = hasTotalShares
          ? computePercent(totalVotes, totalShares)
          : null;
        const quorumThresholdPct = quorumBps / 100;
        const quorumReached =
          participationPct !== null && participationPct >= quorumThresholdPct;

        const nodeClass =
          milestone.status === MilestoneStatus.Paid ||
          milestone.status === MilestoneStatus.Approved
            ? "bg-olive text-canvas"
            : milestone.status === MilestoneStatus.Disputed ||
                milestone.status === MilestoneStatus.Rejected
              ? "bg-carmine text-canvas"
              : isCurrent || milestone.status === MilestoneStatus.Submitted
                ? "bg-sienna text-canvas"
                : "bg-surface-muted text-ink-muted";

        const actionSlot = renderActions ? renderActions(milestone) : null;

        return (
          <li key={milestone.index} className="relative pl-11">
            {!isLast && (
              <span
                className="absolute top-9 bottom-[-20px] left-[15px] w-px bg-slate-ink/15"
                aria-hidden="true"
              />
            )}

            <span
              className={`tabular absolute top-1 left-0 flex size-8 items-center justify-center rounded-full text-xs font-semibold ${nodeClass}`}
            >
              {milestone.index + 1}
            </span>

            <article
              className={`rounded-[16px] bg-surface p-5 shadow-deed ${
                isCurrent ? "ring-1 ring-sienna/35" : ""
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold text-ink">
                    {milestone.title || `Jalon #${milestone.index + 1}`}
                  </h3>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
                    <span className="tabular inline-flex items-center gap-1.5 font-medium text-ink">
                      <Percent
                        className="size-3.5 text-sienna"
                        strokeWidth={1.75}
                      />
                      <span>
                        {(milestone.percentageBps / 100).toFixed(2)} % du principal
                      </span>
                    </span>

                    <span className="tabular inline-flex items-center gap-1.5">
                      <Calendar className="size-3.5" strokeWidth={1.75} />
                      <span>Echeance : {formatUnixDate(milestone.deadline)}</span>
                    </span>

                    {milestone.submissionRound > 0 && (
                      <span className="tabular">
                        Soumission #{milestone.submissionRound}
                      </span>
                    )}

                    {milestone.rejectionCount > 0 && (
                      <span className="tabular font-medium text-carmine">
                        Rejets : {milestone.rejectionCount}
                      </span>
                    )}
                  </div>
                </div>

                <MilestoneStatusPill status={milestone.status} />
              </div>

              {milestone.proofCid && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-canvas px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    <FileCheck2
                      className="size-4 shrink-0 text-olive"
                      strokeWidth={1.75}
                    />
                    <span className="shrink-0 font-medium text-ink">
                      Preuve IPFS :
                    </span>
                    <span className="truncate font-mono text-ink-muted">
                      {milestone.proofCid}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyCid(milestone.proofCid)}
                    className="btn-tactile inline-flex items-center gap-1 rounded-[8px] bg-surface px-2.5 py-1 text-xs font-medium text-ink shadow-deed hover:bg-surface-muted"
                  >
                    {copiedCid === milestone.proofCid ? (
                      <>
                        <Check
                          className="size-3.5 text-olive"
                          strokeWidth={1.75}
                        />
                        <span>Copie</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5" strokeWidth={1.75} />
                        <span>Copier CID</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {showVoteStats && (
                <div className="mt-4 rounded-[10px] bg-canvas p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                      <Vote
                        className="size-4 text-slate-ink"
                        strokeWidth={1.75}
                      />
                      <span>Vote pondere par parts ERC-1155</span>
                    </span>
                    {milestone.votingDeadline > 0n && (
                      <span className="tabular text-ink-muted">
                        Cloture du vote : {formatUnixDate(milestone.votingDeadline)}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 space-y-2.5">
                    <div>
                      <div className="tabular flex items-center justify-between text-xs">
                        <span className="font-medium text-olive">
                          Pour ({milestone.votesFor.toString()} parts)
                        </span>
                        <span className="font-medium text-ink">
                          {forPctOfVotes.toFixed(1)} %
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          className="h-full rounded-full bg-olive transition-all duration-200"
                          style={{ width: `${forPctOfVotes}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="tabular flex items-center justify-between text-xs">
                        <span className="font-medium text-carmine">
                          Contre ({milestone.votesAgainst.toString()} parts)
                        </span>
                        <span className="font-medium text-ink">
                          {againstPctOfVotes.toFixed(1)} %
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          className="h-full rounded-full bg-carmine transition-all duration-200"
                          style={{ width: `${againstPctOfVotes}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {participationPct !== null && (
                    <div className="tabular mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-ink/8 pt-2.5 text-xs">
                      <span className="text-ink-muted">
                        Participation : {totalVotes.toString()} /{" "}
                        {totalShares?.toString()} parts ({participationPct.toFixed(1)}{" "}
                        %)
                      </span>
                      <span
                        className={`font-medium ${
                          quorumReached ? "text-olive" : "text-sienna"
                        }`}
                      >
                        {quorumReached
                          ? `Quorum atteint (${quorumThresholdPct.toFixed(0)} %)`
                          : `Quorum requis : ${quorumThresholdPct.toFixed(0)} %`}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {actionSlot && (
                <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-slate-ink/10 pt-4">
                  {actionSlot}
                </div>
              )}
            </article>
          </li>
        );
      })}
    </ol>
  );
}

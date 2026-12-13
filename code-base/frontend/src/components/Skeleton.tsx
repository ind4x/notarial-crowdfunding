export function CampaignCardSkeleton() {
  return (
    <div
      className="rounded-[16px] bg-surface p-5 shadow-deed animate-pulse"
      aria-hidden="true"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="h-5 w-24 rounded-full bg-surface-muted" />
        <div className="h-4 w-20 rounded-[6px] bg-surface-muted" />
      </div>

      <div className="mt-4 space-y-2">
        <div className="h-6 w-4/5 rounded-[8px] bg-surface-muted" />
        <div className="h-4 w-2/5 rounded-[6px] bg-surface-muted" />
      </div>

      <div className="mt-4 space-y-1.5">
        <div className="h-3.5 w-full rounded-[6px] bg-surface-muted" />
        <div className="h-3.5 w-5/6 rounded-[6px] bg-surface-muted" />
      </div>

      <div className="mt-5 rounded-[10px] bg-canvas p-3.5">
        <div className="flex items-center justify-between">
          <div className="h-4 w-24 rounded-[6px] bg-surface-muted" />
          <div className="h-4 w-12 rounded-[6px] bg-surface-muted" />
        </div>
        <div className="mt-2.5 h-2 w-full rounded-full bg-surface-muted" />
        <div className="mt-3 flex items-center justify-between">
          <div className="h-3.5 w-28 rounded-[6px] bg-surface-muted" />
          <div className="h-3.5 w-20 rounded-[6px] bg-surface-muted" />
        </div>
      </div>
    </div>
  );
}

export function DetailPanelSkeleton() {
  return (
    <div
      className="rounded-[16px] bg-surface p-6 shadow-deed animate-pulse"
      aria-hidden="true"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2.5">
          <div className="h-7 w-72 max-w-full rounded-[8px] bg-surface-muted" />
          <div className="h-4 w-48 rounded-[6px] bg-surface-muted" />
        </div>
        <div className="h-6 w-28 rounded-full bg-surface-muted" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="h-20 rounded-[10px] bg-canvas p-3.5">
          <div className="h-3.5 w-20 rounded-[6px] bg-surface-muted" />
          <div className="mt-3 h-6 w-28 rounded-[6px] bg-surface-muted" />
        </div>
        <div className="h-20 rounded-[10px] bg-canvas p-3.5">
          <div className="h-3.5 w-24 rounded-[6px] bg-surface-muted" />
          <div className="mt-3 h-6 w-24 rounded-[6px] bg-surface-muted" />
        </div>
        <div className="h-20 rounded-[10px] bg-canvas p-3.5">
          <div className="h-3.5 w-20 rounded-[6px] bg-surface-muted" />
          <div className="mt-3 h-6 w-32 rounded-[6px] bg-surface-muted" />
        </div>
      </div>

      <div className="mt-6 space-y-2.5">
        <div className="h-4 w-full rounded-[6px] bg-surface-muted" />
        <div className="h-4 w-11/12 rounded-[6px] bg-surface-muted" />
        <div className="h-4 w-3/4 rounded-[6px] bg-surface-muted" />
      </div>
    </div>
  );
}

export function TableRowSkeleton({ columns = 5 }: { columns?: number }) {
  const widths = ["w-28", "w-36", "w-20", "w-24", "w-16", "w-32"];
  return (
    <tr className="animate-pulse border-b border-slate-ink/8" aria-hidden="true">
      {Array.from({ length: columns }).map((_, index) => (
        <td key={index} className="px-4 py-3.5">
          <div
            className={`h-4 rounded-[6px] bg-surface-muted ${widths[index % widths.length]}`}
          />
        </td>
      ))}
    </tr>
  );
}

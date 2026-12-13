interface ActeChainLogoProps {
  compact?: boolean;
}

/**
 * Architectural notarial seal + chained monogram mark for ActeChain.
 * Uses Sanzo Wada Combination ID 179 (Deep Lyons Blue #1c4286, Golden Yellow #f3a257).
 */
export function ActeChainLogo({ compact = false }: ActeChainLogoProps) {
  return (
    <span className="inline-flex items-center gap-3 select-none">
      <svg
        width="38"
        height="38"
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 transition-transform duration-150 group-hover:scale-[1.03]"
        aria-hidden="true"
      >
        {/* Octagonal notarial seal frame in Deep Lyons Blue */}
        <path
          d="M12.5 2.5H27.5L37.5 12.5V27.5L27.5 37.5H12.5L2.5 27.5V12.5L12.5 2.5Z"
          fill="#1c4286"
        />
        {/* Inner engraved hairline in Golden Yellow */}
        <path
          d="M13.6 5.2H26.4L34.8 13.6V26.4L26.4 34.8H13.6L5.2 26.4V13.6L13.6 5.2Z"
          stroke="#f3a257"
          strokeOpacity="0.55"
          strokeWidth="1"
        />
        {/* Architectural 'A' arch monogram */}
        <path
          d="M13.2 28.5L20 11.5L26.8 28.5"
          stroke="#f8fafc"
          strokeWidth="2.3"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
        {/* Interlocking chain bar in Golden Yellow */}
        <path
          d="M15.6 22.8H24.4"
          stroke="#f3a257"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        {/* Notarial keystone diamond */}
        <path
          d="M20 7.8L21.9 9.7L20 11.6L18.1 9.7L20 7.8Z"
          fill="#f3a257"
        />
        {/* Subtle base plinth */}
        <path
          d="M11.5 28.5H15.2M24.8 28.5H28.5"
          stroke="#f8fafc"
          strokeOpacity="0.65"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>

      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="font-display text-[20px] font-bold tracking-[-0.03em] text-ink">
            ActeChain
          </span>
          <span className="mt-1 text-[10px] font-semibold tracking-[0.14em] text-slate-ink uppercase">
            Registre Notarial
          </span>
        </span>
      )}
    </span>
  );
}

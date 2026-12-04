import {
  CampaignState,
  KycStatus,
  MilestoneStatus,
  type CampaignStateValue,
  type KycStatusValue,
  type MilestoneStatusValue,
} from "../types/protocol";

interface PillConfig {
  label: string;
  containerClass: string;
  dotClass: string;
}

const CAMPAIGN_STATE_MAP: Record<CampaignStateValue, PillConfig> = {
  [CampaignState.Active]: {
    label: "Collecte active",
    containerClass: "bg-olive/12 text-olive",
    dotClass: "bg-olive",
  },
  [CampaignState.Echouee]: {
    label: "Echouee",
    containerClass: "bg-carmine/10 text-carmine",
    dotClass: "bg-carmine",
  },
  [CampaignState.EnExecution]: {
    label: "En execution",
    containerClass: "bg-sienna/12 text-sienna",
    dotClass: "bg-sienna",
  },
  [CampaignState.EnLitige]: {
    label: "En litige",
    containerClass: "bg-carmine/12 text-carmine",
    dotClass: "bg-carmine",
  },
  [CampaignState.EnDefaut]: {
    label: "En defaut",
    containerClass: "bg-carmine/15 text-carmine",
    dotClass: "bg-carmine",
  },
  [CampaignState.Cloturee]: {
    label: "Cloturee",
    containerClass: "bg-slate-ink/10 text-slate-ink",
    dotClass: "bg-slate-ink",
  },
};

const KYC_STATUS_MAP: Record<KycStatusValue, PillConfig> = {
  [KycStatus.NONE]: {
    label: "Non soumis",
    containerClass: "bg-surface-muted text-ink-muted",
    dotClass: "bg-ink-muted/60",
  },
  [KycStatus.PENDING]: {
    label: "En attente KYC",
    containerClass: "bg-ivory/60 text-sienna",
    dotClass: "bg-sienna",
  },
  [KycStatus.VERIFIED]: {
    label: "Verifie",
    containerClass: "bg-olive/12 text-olive",
    dotClass: "bg-olive",
  },
  [KycStatus.SUSPENDED]: {
    label: "Suspendu",
    containerClass: "bg-sienna/15 text-sienna",
    dotClass: "bg-sienna",
  },
  [KycStatus.REVOKED]: {
    label: "Revoque",
    containerClass: "bg-carmine/12 text-carmine",
    dotClass: "bg-carmine",
  },
};

const MILESTONE_STATUS_MAP: Record<MilestoneStatusValue, PillConfig> = {
  [MilestoneStatus.Pending]: {
    label: "A venir",
    containerClass: "bg-surface-muted text-ink-muted",
    dotClass: "bg-ink-muted/60",
  },
  [MilestoneStatus.Submitted]: {
    label: "En vote",
    containerClass: "bg-ivory/60 text-sienna",
    dotClass: "bg-sienna",
  },
  [MilestoneStatus.Approved]: {
    label: "Approuve",
    containerClass: "bg-olive/12 text-olive",
    dotClass: "bg-olive",
  },
  [MilestoneStatus.Rejected]: {
    label: "Rejete",
    containerClass: "bg-carmine/10 text-carmine",
    dotClass: "bg-carmine",
  },
  [MilestoneStatus.Paid]: {
    label: "Decaisse",
    containerClass: "bg-olive/15 text-olive",
    dotClass: "bg-olive",
  },
  [MilestoneStatus.Disputed]: {
    label: "En litige",
    containerClass: "bg-carmine/14 text-carmine",
    dotClass: "bg-carmine",
  },
};

function BasePill({ config }: { config: PillConfig }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium leading-none whitespace-nowrap ${config.containerClass}`}
    >
      <span className={`size-1.5 shrink-0 rounded-full ${config.dotClass}`} aria-hidden="true" />
      <span>{config.label}</span>
    </span>
  );
}

export function CampaignStatusPill({ state }: { state: CampaignStateValue }) {
  const config = CAMPAIGN_STATE_MAP[state] ?? CAMPAIGN_STATE_MAP[CampaignState.Active];
  return <BasePill config={config} />;
}

export function KycStatusPill({ status }: { status: KycStatusValue }) {
  const config = KYC_STATUS_MAP[status] ?? KYC_STATUS_MAP[KycStatus.NONE];
  return <BasePill config={config} />;
}

export function MilestoneStatusPill({ status }: { status: MilestoneStatusValue }) {
  const config = MILESTONE_STATUS_MAP[status] ?? MILESTONE_STATUS_MAP[MilestoneStatus.Pending];
  return <BasePill config={config} />;
}

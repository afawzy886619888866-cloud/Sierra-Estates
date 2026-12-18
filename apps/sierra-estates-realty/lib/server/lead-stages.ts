/**
 * The one lead-stage vocabulary the admin console reads.
 *
 * `public.leads` carries three stage-ish columns: `stage`, `pipeline_stage` and
 * `status`. The dashboard funnel read `stage`, the overview pipeline read
 * `stage` through the DEAL vocabulary, and the leads API mapped `pipeline_stage`
 * onto `stage` on the way out — so two dashboards showed two different funnels
 * for the same book (935 leads at "inbound" on one, 1 at "proposal" on the
 * other).
 *
 * `stage` is the single canonical column. Migration 20261218_071 makes
 * `pipeline_stage` a mirror of it and drives the won/lost `status` from the
 * closed stage. Everything here reads `stage` only, folding the legacy writer
 * spellings so no row silently drops out of a bar.
 */
import { countRecords } from '@sierra-estates/db';

export const LEAD_STAGES = [
    'inbound',
    'qualify',
    'engage',
    'proposal',
    'viewing',
    'negotiate',
    'reserve',
    'contract',
    'handover',
    'closed-won',
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];

/** Legacy writer spellings folded into the canonical stage. */
export const LEAD_STAGE_ALIASES: Record<LeadStage, string[]> = {
    inbound: ['inbound', 'new'],
    qualify: ['qualify', 'qualification'],
    engage: ['engage', 'engaged'],
    proposal: ['proposal'],
    viewing: ['viewing', 'viewing_scheduled'],
    negotiate: ['negotiate', 'negotiation'],
    reserve: ['reserve', 'reserved'],
    contract: ['contract', 'under_contract'],
    handover: ['handover'],
    'closed-won': ['closed-won', 'closed_won'],
};

/** Stages that end the pipeline. */
export const CLOSED_LEAD_STAGES: LeadStage[] = ['closed-won'];

/** Exact per-stage counts over the whole leads table, in funnel order. */
export async function leadStageCounts(): Promise<Array<{ stage: LeadStage; count: number }>> {
    const counts = await Promise.all(
        LEAD_STAGES.map((stage) =>
            countRecords('leads', [
                { column: 'stage', op: 'in', value: LEAD_STAGE_ALIASES[stage] },
            ]).catch(() => 0)
        )
    );
    return LEAD_STAGES.map((stage, index) => ({ stage, count: counts[index] ?? 0 }));
}

/** Every alias of a closed stage, for the "closed" subtraction the KPI cards need. */
export const CLOSED_LEAD_STAGE_ALIASES: string[] = CLOSED_LEAD_STAGES.flatMap(
    (stage) => LEAD_STAGE_ALIASES[stage]
);

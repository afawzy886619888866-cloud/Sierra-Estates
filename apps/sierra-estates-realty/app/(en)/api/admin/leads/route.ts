import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdminRequest, verifyPortalRequest } from '@/lib/server/auth-guard';
import { listRecords, insertRecord, type RecordData } from '@sierra-estates/db';
import { mapLeadToSpa, mapSpaToLeadPatch } from '@/lib/server/admin-spa-mappers';
import { leadInScope } from '@/lib/server/partner-scope';
import { isTestLead } from '@/lib/server/test-leads';
import { logger } from '@/lib/logger';

// Validates the SPA lead shape; passthrough keeps any extra fields the mapper reads.
const leadCreateSchema = z
  .object({
    name: z.string().min(1).max(200),
    phone: z.string().min(1).max(50),
    interest: z.string().max(1000).optional(),
    stage: z.string().max(100).optional(),
    hot: z.boolean().optional(),
    color: z.string().max(32).optional(),
    budget: z.number().optional(),
    ownerId: z.string().max(128).optional(),
  })
  .passthrough();

/**
 * A `public.leads` row → the document shape the SPA mappers were written
 * against (they still speak the Firestore field names). Three columns were
 * renamed in the Supabase schema and one had to be renamed to avoid a clash:
 *
 *   full_name       → name
 *   summary_notes   → notes
 *   assigned_agent_id → assignedTo
 *   pipeline_stage  → stage   (leads.stage is the public intake routes'
 *                              numeric funnel position, a different field)
 */
function rowToLeadDoc(row: RecordData): Record<string, unknown> {
  const { fullName, summaryNotes, assignedAgentId, pipelineStage, ...rest } = row as Record<string, unknown>;
  return { ...rest, name: fullName, notes: summaryNotes, assignedTo: assignedAgentId, stage: pipelineStage };
}

/** Inverse of rowToLeadDoc, for the patches mapSpaToLeadPatch produces. */
function leadPatchToColumns(patch: Record<string, unknown>): RecordData {
  const { name, notes, assignedTo, stage, ...rest } = patch;
  const out: RecordData = { ...rest };
  if (name !== undefined) out.fullName = name;
  if (notes !== undefined) out.summaryNotes = notes;
  if (assignedTo !== undefined) out.assignedAgentId = assignedTo;
  if (stage !== undefined) out.pipelineStage = stage;
  return out;
}

export async function GET(req: NextRequest) {
  const auth = await verifyPortalRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const params = new URL(req.url).searchParams;
    const limit = Math.min(Math.max(parseInt(params.get('limit') || '500', 10) || 500, 1), 500);
    // ?order=recent — newest-first window. The CRM board loads 500 rows in
    // natural order, but pickers (e.g. the Deals kanban "New Deal" modal)
    // need the FRESHEST leads: with 556+ rows the unsorted window truncates
    // the newest intake exactly when a deal is being opened for them.
    const orderRecent = params.get('order') === 'recent';

    // ?probe=1 — the cheapest question that can prove the lead book changed:
    // the newest row, one column of it. The console used to answer that question
    // by re-reading 500 full rows every 20 seconds, which is most of the
    // console's egress. One row is a few hundred bytes.
    if (params.get('probe') === '1') {
      const [newest] = await listRecords('leads', {
        // COLUMNS, NOT * (2026-01-02): the probe reports two fields.
        select: 'id,createdAt',
        limit: 1,
        orderBy: { column: 'createdAt', ascending: false },
      });
      return NextResponse.json({
        success: true,
        probe: true,
        newestId: newest ? String(newest.id ?? '') : null,
        newestAt: newest ? String((newest as Record<string, unknown>).createdAt ?? '') : null,
      });
    }

    // COLLECTIONS.stakeholders resolved to the Firestore collection 'leads',
    // which is now public.leads. This used to fetch the same collection twice
    // (once as 'stakeholders', once as 'leads') and merge the results: every
    // intake path (website, Property Finder, WhatsApp, ...) already writes
    // into the one table, distinguished by `source`.
    //
    // COLUMNS, NOT * (2026-12-28). This read is the board's 500-row window and
    // it ran 148 times in the day the logs covered, which made it one of the two
    // biggest lines in the month's egress. `select('*')` also shipped every
    // column nobody reads: `metadata` and `automation` (jsonb), the concierge
    // portfolio fields, `last_curated_at` and `external_message_id`. The list
    // below is exactly what rowToLeadDoc + mapLeadToSpa + leadInScope + the test
    // flag read, so the JSON this endpoint returns is byte-identical; only the
    // columns left on the server are gone.
    //
    // NOT `compound` (2026-12-28, hotfix): the first version of this list named
    // it because mapLeadToSpa falls back to data.compound, but public.leads has
    // no such column. PostgREST rejects the whole select with
    // "column leads.compound does not exist", so the board answered 500 for
    // every admin until this was removed. select('*') never returned it either,
    // so dropping it changes nothing the mapper can see.
    let rows = await listRecords('leads', {
      select:
        'id,source,pfLeadId,fullName,phone,email,summaryNotes,preferredPropertyType,' +
        'interestedProjectIds,pipelineStage,stage,leadScore,aiProfiling,budgetMax,' +
        'targetCompound,channel,color,hot,archived,assignedAgentId,' +
        'createdAt,updatedAt',
      limit,
      ...(orderRecent ? { orderBy: { column: 'createdAt', ascending: false } } : {}),
    });

    // Partner accounts see only leads targeting their own compounds —
    // a merged-in property account's CRM board is its own demand.
    if (auth.access === 'partner') {
      rows = rows.filter((row) => leadInScope(row, auth.scope));
    }

    // ?includeArchived=1 — archived rows are opt-in.
    // Every figure above this list already excludes them (overview.ts computes
    // activeLeads = total − won − lost − archived; demand filters them out), but
    // the list itself rendered them anyway, so an advisor scrolled past a row the
    // dashboard had stopped counting. Archived is a state you ask to see, not one
    // you discover. The count comes back either way so the toggle can label it.
    const includeArchived = params.get('includeArchived') === '1';
    const archivedCount = rows.filter((row) => row.archived === true).length;
    if (!includeArchived) rows = rows.filter((row) => row.archived !== true);

    // Test rows stay in the list — they are evidence that intake works — but
    // they are flagged and never counted as customers.
    const leads = rows.map((row) => ({
      ...mapLeadToSpa(String(row.id), rowToLeadDoc(row)),
      isTest: isTestLead(row),
    }));

    return NextResponse.json({
      success: true,
      leads,
      count: leads.filter((lead) => !lead.isTest).length,
      testCount: leads.filter((lead) => lead.isTest).length,
      includeArchived,
      archivedCount,
    });
  } catch (err) {
    logger.error('Error fetching leads:', err);
    return NextResponse.json(
      { error: 'Failed to fetch leads', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const authResult = await verifyAdminRequest(req);
  if (!authResult.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const parsed = leadCreateSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid lead payload', details: parsed.error.flatten() }, { status: 400 });
    }

    const values = leadPatchToColumns(mapSpaToLeadPatch(parsed.data));
    const now = new Date().toISOString();

    const created = await insertRecord('leads', {
      ...values,
      pipelineStage: values.pipelineStage || 'inbound',
      source: 'website',
      createdAt: now,
      updatedAt: now,
    });

    return NextResponse.json({ success: true, lead: mapLeadToSpa(String(created.id), rowToLeadDoc(created)) });
  } catch (err) {
    logger.error('Error creating lead:', err);
    return NextResponse.json(
      { error: 'Failed to create lead', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

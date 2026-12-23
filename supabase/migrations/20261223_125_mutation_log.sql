-- ═══════════════════════════════════════════════════════════════════════════
-- 125 — every delete and every archive leaves a row behind (R44).
--
-- WHY (2026-12-23, 04:56 EET). Comparing the daily inventory snapshots of 22 Dec
-- and 23 Dec showed 1,958 listings gone. 121 were a cleanup I ran and can name.
-- 76 carry another lane's shape. 1,761 were legacy rows created 2026-09-27,
-- already archived on the 22nd, and physically deleted inside the window.
-- Nothing in this database can say who deleted them:
--   status_history holds zero archived transitions, ever;
--   audit_logs holds no delete events;
--   there is no trigger, no tombstone and no ledger for a delete.
-- The snapshot pair is the only evidence, and it can say a row is gone but never
-- who took it, when, or with what.
--
-- So the log comes first and the evidence follows from it. This adds an
-- append-only table that no role may update, delete or truncate, and row-level
-- triggers on every table a lead delete can reach (every FK child of leads) plus
-- listings, so a cascade cannot remove a row without writing what it removed.
--
-- What it does NOT do: it does not stop a delete and it does not make one
-- reversible. It makes a delete attributable. Reversal is the archive rule's job.
--
-- Additive only; no existing row is touched.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.mutation_log (
    id            BIGSERIAL PRIMARY KEY,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    table_name    TEXT NOT NULL,
    op            TEXT NOT NULL CHECK (op IN ('delete', 'archive', 'unarchive', 'truncate')),
    row_id        TEXT,
    row_snapshot  JSONB,
    actor         TEXT,
    session_role  TEXT,
    note          TEXT
);

COMMENT ON TABLE public.mutation_log IS
  'Append-only record of every delete, archive and unarchive. Written by trigger, '
  'never by application code, so a path that forgets to log cannot exist. Update, '
  'delete and truncate are refused by trigger (R44).';

CREATE INDEX IF NOT EXISTS idx_mutation_log_time
    ON public.mutation_log (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_mutation_log_table_time
    ON public.mutation_log (table_name, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_mutation_log_row
    ON public.mutation_log (table_name, row_id);

-- ─── append-only, enforced in the database and not by convention ────────────
CREATE OR REPLACE FUNCTION public.mutation_log_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'mutation_log is append-only: % refused (R44)', TG_OP;
END $$;

DROP TRIGGER IF EXISTS mutation_log_refuse_update ON public.mutation_log;
CREATE TRIGGER mutation_log_refuse_update
    BEFORE UPDATE OR DELETE ON public.mutation_log
    FOR EACH ROW EXECUTE FUNCTION public.mutation_log_append_only();

DROP TRIGGER IF EXISTS mutation_log_refuse_truncate ON public.mutation_log;
CREATE TRIGGER mutation_log_refuse_truncate
    BEFORE TRUNCATE ON public.mutation_log
    FOR EACH STATEMENT EXECUTE FUNCTION public.mutation_log_append_only();

REVOKE UPDATE, DELETE, TRUNCATE, INSERT ON public.mutation_log FROM anon, authenticated;

-- ─── the writer ────────────────────────────────────────────────────────────
-- SECURITY DEFINER so the caller needs no INSERT right on the log: the trigger
-- writes it, the application never does. search_path pinned for safety.
CREATE OR REPLACE FUNCTION public.log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_op     TEXT;
    v_old    JSONB;
    v_new    JSONB;
    v_id     TEXT;
    v_actor  TEXT;
BEGIN
    v_actor := COALESCE(NULLIF(current_setting('request.jwt.claim.sub', TRUE), ''), current_user);

    IF TG_OP = 'TRUNCATE' THEN
        INSERT INTO public.mutation_log (table_name, op, actor, session_role, note)
        VALUES (TG_TABLE_NAME, 'truncate', v_actor, session_user, 'statement-level truncate');
        RETURN NULL;
    END IF;

    IF TG_OP = 'DELETE' THEN
        v_old := TO_JSONB(OLD);
        INSERT INTO public.mutation_log (table_name, op, row_id, row_snapshot, actor, session_role)
        VALUES (TG_TABLE_NAME, 'delete', v_old ->> 'id', v_old, v_actor, session_user);
        RETURN OLD;
    END IF;

    -- UPDATE: log only a change to the archive flag or to a status that says
    -- archived, so ordinary edits do not bury the signal.
    v_old := TO_JSONB(OLD);
    v_new := TO_JSONB(NEW);
    v_id  := COALESCE(v_new ->> 'id', v_old ->> 'id');

    IF v_old ? 'archived' AND (v_old ->> 'archived') IS DISTINCT FROM (v_new ->> 'archived') THEN
        v_op := CASE WHEN (v_new ->> 'archived') = 'true' THEN 'archive' ELSE 'unarchive' END;
    ELSIF v_old ? 'status' AND (v_old ->> 'status') IS DISTINCT FROM (v_new ->> 'status') THEN
        IF (v_new ->> 'status') = 'archived' THEN
            v_op := 'archive';
        ELSIF (v_old ->> 'status') = 'archived' THEN
            v_op := 'unarchive';
        END IF;
    END IF;

    IF v_op IS NULL THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.mutation_log (table_name, op, row_id, row_snapshot, actor, session_role, note)
    VALUES (TG_TABLE_NAME, v_op, v_id, v_new, v_actor, session_user,
            format('%s -> %s', COALESCE(v_old ->> 'archived', v_old ->> 'status'),
                             COALESCE(v_new ->> 'archived', v_new ->> 'status')));
    RETURN NEW;
END $$;


-- ─── the read-back, so the check can run without a database console ─────────
CREATE OR REPLACE FUNCTION public.mutation_log_coverage()
RETURNS TABLE (
    table_name      TEXT,
    has_delete      BOOLEAN,
    has_archive     BOOLEAN,
    has_truncate    BOOLEAN,
    all_enabled     BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        c.relname::TEXT,
        EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'zz_mutation_log_delete_'   || c.relname AND g.tgenabled <> 'D'),
        EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'zz_mutation_log_archive_'  || c.relname AND g.tgenabled <> 'D'),
        EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'zz_mutation_log_truncate_' || c.relname AND g.tgenabled <> 'D'),
        NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname LIKE 'zz_mutation_log_%' AND g.tgenabled = 'D')
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname = ANY (ARRAY['leads','listings','deals','proposals','viewing_appointments',
                                 'whatsapp_queue','viewings','viewing_feedback','concierge_selections',
                                 'followups','contracts','vouchers','lead_messages','sales'])
    ORDER BY 1;
$$;

COMMENT ON FUNCTION public.mutation_log_coverage() IS
  'One row per protected table: whether its delete, archive and truncate triggers '
  'exist and are enabled. Read by scripts/mutation-log-probe.mjs (R44).';

-- ─── coverage: every table a lead delete can reach, plus the parents ────────
-- This list is the contract R44's guard checks against supabase/schema.sql: a
-- new table with `references public.leads(id)` fails the guard until it is added
-- here (and a migration attaches the trigger to it).
DO $$
DECLARE
    t TEXT;
    covered TEXT[] := ARRAY[
        -- parents
        'leads', 'listings',
        -- every FK child of leads at 2026-12-23 (schema.sql)
        'deals', 'proposals', 'viewing_appointments', 'whatsapp_queue', 'viewings',
        'viewing_feedback', 'concierge_selections', 'followups', 'contracts',
        'vouchers', 'lead_messages', 'sales'
    ];
BEGIN
    FOREACH t IN ARRAY covered LOOP
        IF to_regclass('public.' || t) IS NULL THEN
            CONTINUE;
        END IF;

        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'zz_mutation_log_delete_' || t, t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.log_mutation()',
            'zz_mutation_log_delete_' || t, t);

        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'zz_mutation_log_archive_' || t, t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER UPDATE ON public.%I FOR EACH ROW WHEN (OLD IS DISTINCT FROM NEW) EXECUTE FUNCTION public.log_mutation()',
            'zz_mutation_log_archive_' || t, t);

        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'zz_mutation_log_truncate_' || t, t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.log_mutation()',
            'zz_mutation_log_truncate_' || t, t);
    END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 20261228_157_push_notifications.sql
-- ═══════════════════════════════════════════════════════════════════════════
-- Why this exists (owner, 2026-12-27/28):
--   «ما فيش حاجة بتفكرني، ما فيش حاجة بتقول لي» — the admin's task page never
--   told him anything, and he asked for an app that stays on his screen and
--   rings. The install and the screen are the easy half; the half that makes it
--   a reminder is a notification that arrives when the app is closed, which
--   needs somewhere to keep the devices that agreed to be notified.
--
-- THREE TABLES, ALL SERVICE-ROLE ONLY
--   push_subscriptions  one row per device that granted permission.
--   push_vapid          one row: this deployment's push identity. Generated on
--                       first use, then never changed — the public half is baked
--                       into every subscription, so rotating it silently orphans
--                       every device.
--   push_deliveries     one row per attempt, and one per receipt the service
--                       worker posts back. This is what makes "it was sent" and
--                       "it was received" two different, checkable facts.
--
-- RLS IS ON WITH NO POLICIES on purpose: nothing but the service role (the
-- Worker's own server code) may read or write these rows. A subscription
-- endpoint is a device that can be made to show a notification; the VAPID
-- private key is the ability to notify every device that ever subscribed.
--
-- ADDITIVE & IDEMPOTENT — safe to re-run. No existing table or row is touched.
-- followup_id is TEXT with no foreign key: followups.id is a uuid today and a
-- reminder log must not be able to fail a task write or block a delete.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- The staff profile that owns the device. NULL only for a row written by an
    -- agent token, which never subscribes.
    agent_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    -- The push service endpoint: this IS the device's identity. Unique, so a
    -- reinstall updates its row instead of doubling every reminder.
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    failure_count INTEGER NOT NULL DEFAULT 0,
    -- Set when the push service answers 404/410 (the browser dropped it) or the
    -- person turned notifications off in the app.
    disabled_at TIMESTAMPTZ,
    last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_agent
    ON public.push_subscriptions (agent_id)
    WHERE disabled_at IS NULL;

CREATE TABLE IF NOT EXISTS public.push_vapid (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL,
    private_jwk JSONB NOT NULL,
    subject TEXT NOT NULL DEFAULT 'mailto:admin@sierra-estates.net',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.push_deliveries (
    id BIGSERIAL PRIMARY KEY,
    -- followups.id as text: no foreign key, so a reminder log can never block a
    -- task write or a delete.
    followup_id TEXT,
    subscription_id UUID REFERENCES public.push_subscriptions(id) ON DELETE SET NULL,
    agent_id UUID,
    -- reminder = the sweep, test = the "send me a test" button,
    -- receipt = the service worker confirming it displayed something.
    kind TEXT NOT NULL DEFAULT 'reminder',
    -- accepted | failed | gone | subscribed | received
    status TEXT NOT NULL,
    http_status INTEGER,
    error TEXT,
    title TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_deliveries_task_device
    ON public.push_deliveries (followup_id, subscription_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_push_deliveries_recent
    ON public.push_deliveries (created_at DESC);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_vapid ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_deliveries ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.push_subscriptions IS
    'Devices that granted notification permission for the admin app. Service-role only: an endpoint can make a device show a notification.';
COMMENT ON TABLE public.push_vapid IS
    'The single Web Push identity of this deployment (RFC 8292 VAPID). Generated on first use; replacing it orphans every existing subscription.';
COMMENT ON TABLE public.push_deliveries IS
    'Every push attempt, and every receipt the service worker posts back. "Accepted by the push service" and "received by a device" are different rows on purpose.';

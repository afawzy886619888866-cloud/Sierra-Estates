-- Atomically reserve one active WhatsApp sender quota slot.
--
-- A read followed by an update let overlapping drain invocations both claim the
-- final slot. This function locks candidate rows, rechecks quotas after lock
-- acquisition, resets elapsed windows, and increments the winning row in one
-- transaction. A failure after claiming intentionally consumes the reservation;
-- the existing sender accounting records claims, not confirmed deliveries.
CREATE OR REPLACE FUNCTION public.claim_whatsapp_sender(
  p_window_limit INTEGER,
  p_window_minutes INTEGER,
  p_daily_limit INTEGER
)
RETURNS TABLE (id TEXT, e164_phone TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_row public.whatsapp_numbers%ROWTYPE;
  v_window_count INTEGER;
  v_daily_count INTEGER;
  v_window_reset TIMESTAMPTZ;
  v_daily_reset TIMESTAMPTZ;
BEGIN
  IF p_window_limit <= 0 OR p_window_minutes <= 0 OR p_daily_limit <= 0 THEN
    RAISE EXCEPTION 'sender claim limits must be positive';
  END IF;

  FOR v_row IN
    SELECT n.*
      FROM public.whatsapp_numbers AS n
     WHERE n.status = 'active'
     ORDER BY COALESCE(n.window_sent_count, 0),
              COALESCE(n.daily_sent_count, 0),
              n.id
     FOR UPDATE OF n SKIP LOCKED
  LOOP
    v_window_count := COALESCE(v_row.window_sent_count, 0);
    v_daily_count := COALESCE(v_row.daily_sent_count, 0);
    v_window_reset := v_row.window_reset_at;
    v_daily_reset := v_row.daily_reset_at;

    IF v_window_reset IS NULL OR v_window_reset <= v_now THEN
      v_window_count := 0;
      v_window_reset := v_now + make_interval(mins => p_window_minutes);
    END IF;
    IF v_daily_reset IS NULL OR v_daily_reset <= v_now THEN
      v_daily_count := 0;
      v_daily_reset := v_now + INTERVAL '24 hours';
    END IF;

    IF v_window_count >= p_window_limit OR v_daily_count >= p_daily_limit THEN
      UPDATE public.whatsapp_numbers AS n
         SET window_sent_count = v_window_count,
             window_reset_at = v_window_reset,
             daily_sent_count = v_daily_count,
             daily_reset_at = v_daily_reset
       WHERE n.id = v_row.id;
      CONTINUE;
    END IF;

    UPDATE public.whatsapp_numbers AS n
       SET window_sent_count = v_window_count + 1,
           window_reset_at = v_window_reset,
           daily_sent_count = v_daily_count + 1,
           daily_reset_at = v_daily_reset,
           last_sent_at = v_now,
           updated_at = v_now
     WHERE n.id = v_row.id;

    RETURN QUERY SELECT v_row.id, v_row.e164_phone;
    RETURN;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_sender(INTEGER, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_sender(INTEGER, INTEGER, INTEGER) TO service_role;

-- Bind trusted-contact "I will help now" acknowledgements to the exact
-- delivered, latest, unexpired Family Shield notification claim.
--
-- Safety model:
-- - Only the trusted contact of the currently active link can acknowledge.
-- - Only a delivered, unexpired claim can be acknowledged, and at most once.
-- - Only the latest delivered claim for the family link can be acknowledged
--   (tapping an older card from an earlier incident cannot acknowledge a newer
--   alert or notify the guardian again).
-- - Legacy cards carrying family_id instead of claim_id do not match any claim
--   row and return stale_alert without notifying the guardian.
-- - Lock order matches claim_telegram_family_notification (telegram_family_shield
--   first, then telegram_family_notification_claims) to prevent deadlocks.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE private.telegram_family_notification_claims
  ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ,
  ADD CONSTRAINT telegram_family_notification_claims_ack_requires_delivered
    CHECK (acknowledged_at IS NULL OR status = 'delivered');

CREATE INDEX IF NOT EXISTS idx_telegram_family_notification_claims_family_claimed
  ON private.telegram_family_notification_claims (family_id, claimed_at DESC);

COMMENT ON COLUMN private.telegram_family_notification_claims.acknowledged_at IS
  'Timestamp when the trusted contact acknowledged this specific delivered alert; null until acknowledged once.';

CREATE OR REPLACE FUNCTION public.acknowledge_telegram_family_notification(
  p_claim_id UUID,
  p_trusted_telegram_user_id BIGINT
)
RETURNS TABLE(
  decision TEXT,
  guardian_telegram_user_id BIGINT
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
  v_family_id UUID;
  v_family public.telegram_family_shield%ROWTYPE;
  v_claim private.telegram_family_notification_claims%ROWTYPE;
  v_updated INTEGER := 0;
BEGIN
  IF p_claim_id IS NULL
     OR p_trusted_telegram_user_id IS NULL
     OR p_trusted_telegram_user_id <= 0 THEN
    RETURN QUERY
    SELECT 'unavailable'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  SELECT claims.family_id
  INTO v_family_id
  FROM private.telegram_family_notification_claims AS claims
  WHERE claims.id = p_claim_id;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT 'stale_alert'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  -- Acquire the family row lock first to keep lock order identical to
  -- claim_telegram_family_notification.
  SELECT fs.*
  INTO v_family
  FROM public.telegram_family_shield AS fs
  WHERE fs.id = v_family_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_family.status <> 'active'
     OR v_family.trusted_telegram_user_id IS DISTINCT FROM p_trusted_telegram_user_id THEN
    RETURN QUERY
    SELECT 'not_linked'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  SELECT claims.*
  INTO v_claim
  FROM private.telegram_family_notification_claims AS claims
  WHERE claims.id = p_claim_id
    AND claims.family_id = v_family.id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT 'stale_alert'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  IF v_claim.acknowledged_at IS NOT NULL THEN
    RETURN QUERY
    SELECT 'already_acknowledged'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  IF v_claim.status <> 'delivered'
     OR v_claim.expires_at <= v_now THEN
    RETURN QUERY
    SELECT 'stale_alert'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.telegram_family_notification_claims AS newer
    WHERE newer.family_id = v_family.id
      AND newer.status = 'delivered'
      AND newer.expires_at > v_now
      AND newer.id <> v_claim.id
      AND (
        newer.claimed_at > v_claim.claimed_at
        OR (
          newer.claimed_at = v_claim.claimed_at
          AND newer.completed_at > v_claim.completed_at
        )
        OR (
          newer.claimed_at = v_claim.claimed_at
          AND newer.completed_at = v_claim.completed_at
          AND newer.id > v_claim.id
        )
      )
  ) THEN
    RETURN QUERY
    SELECT 'stale_alert'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  UPDATE private.telegram_family_notification_claims AS claims
  SET acknowledged_at = v_now
  WHERE claims.id = v_claim.id
    AND claims.acknowledged_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RETURN QUERY
    SELECT 'already_acknowledged'::TEXT, NULL::BIGINT;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT 'acknowledged'::TEXT, v_family.guardian_telegram_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_telegram_family_notification(UUID, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_telegram_family_notification(UUID, BIGINT)
  TO service_role;

COMMENT ON FUNCTION public.acknowledge_telegram_family_notification(UUID, BIGINT) IS
  'Atomically records a one-time trusted-contact acknowledgement for the latest delivered unexpired Family Shield alert claim; service-role only.';

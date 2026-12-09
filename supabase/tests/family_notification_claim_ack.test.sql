BEGIN;

SELECT plan(18);

DELETE FROM private.telegram_family_notification_claims;
DELETE FROM public.telegram_family_shield
WHERE id IN (
    '00000000-0000-4000-8000-00000000f801'::uuid,
    '00000000-0000-4000-8000-00000000f802'::uuid
  )
   OR guardian_telegram_user_id IN (9100000801, 9100000803)
   OR invite_code_hash IN (repeat('a', 64), repeat('b', 64));

INSERT INTO public.telegram_family_shield (
  id,
  guardian_telegram_user_id,
  trusted_telegram_user_id,
  trusted_chat_id,
  invite_code_hash,
  status,
  accepted_at,
  revoked_at
)
VALUES
  (
    '00000000-0000-4000-8000-00000000f801'::uuid,
    9100000801,
    9100000802,
    9100000802,
    repeat('a', 64),
    'active',
    now() - interval '2 days',
    NULL
  ),
  (
    '00000000-0000-4000-8000-00000000f802'::uuid,
    9100000803,
    9100000804,
    9100000804,
    repeat('b', 64),
    'revoked',
    now() - interval '2 days',
    now() - interval '1 hour'
  );

INSERT INTO private.telegram_family_notification_claims (
  id,
  family_id,
  idempotency_key,
  mode,
  status,
  claimed_at,
  completed_at,
  expires_at
)
VALUES
  (
    '00000000-0000-4000-8000-00000000f811'::uuid,
    '00000000-0000-4000-8000-00000000f801'::uuid,
    'family-ack-older-delivered-000000000000001',
    'manual',
    'delivered',
    now() - interval '2 hours',
    now() - interval '2 hours' + interval '1 second',
    now() + interval '6 days'
  ),
  (
    '00000000-0000-4000-8000-00000000f812'::uuid,
    '00000000-0000-4000-8000-00000000f801'::uuid,
    'family-ack-latest-delivered-00000000000002',
    'manual',
    'delivered',
    now() - interval '5 minutes',
    now() - interval '5 minutes' + interval '1 second',
    now() + interval '6 days'
  ),
  (
    '00000000-0000-4000-8000-00000000f813'::uuid,
    '00000000-0000-4000-8000-00000000f801'::uuid,
    'family-ack-failed-claim-000000000000000003',
    'manual',
    'failed',
    now() - interval '1 minute',
    now() - interval '59 seconds',
    now() + interval '6 days'
  ),
  (
    '00000000-0000-4000-8000-00000000f814'::uuid,
    '00000000-0000-4000-8000-00000000f801'::uuid,
    'family-ack-expired-delivered-0000000000004',
    'manual',
    'delivered',
    now() - interval '8 days',
    now() - interval '8 days' + interval '1 second',
    now() - interval '1 minute'
  ),
  (
    '00000000-0000-4000-8000-00000000f815'::uuid,
    '00000000-0000-4000-8000-00000000f802'::uuid,
    'family-ack-revoked-link-000000000000000005',
    'manual',
    'delivered',
    now() - interval '10 minutes',
    now() - interval '10 minutes' + interval '1 second',
    now() + interval '6 days'
  );

-- 1. Hardening metadata and role permissions.
SELECT ok(
  (
    SELECT prosecdef
    FROM pg_catalog.pg_proc
    WHERE oid = 'public.acknowledge_telegram_family_notification(uuid, bigint)'::regprocedure
  ),
  'acknowledge_telegram_family_notification is SECURITY DEFINER'
);
SELECT ok(
  (
    SELECT 'search_path=""' = ANY(proconfig)
    FROM pg_catalog.pg_proc
    WHERE oid = 'public.acknowledge_telegram_family_notification(uuid, bigint)'::regprocedure
  ),
  'acknowledge_telegram_family_notification sets empty search_path'
);
SELECT ok(
  (
    SELECT 'lock_timeout=5s' = ANY(proconfig)
    FROM pg_catalog.pg_proc
    WHERE oid = 'public.acknowledge_telegram_family_notification(uuid, bigint)'::regprocedure
  ),
  'acknowledge_telegram_family_notification bounds lock_timeout'
);
SELECT ok(
  NOT has_function_privilege(
    'anon',
    'public.acknowledge_telegram_family_notification(uuid, bigint)',
    'EXECUTE'
  ),
  'anon cannot execute acknowledge_telegram_family_notification'
);
SELECT ok(
  NOT has_function_privilege(
    'authenticated',
    'public.acknowledge_telegram_family_notification(uuid, bigint)',
    'EXECUTE'
  ),
  'authenticated cannot execute acknowledge_telegram_family_notification'
);
SELECT ok(
  has_function_privilege(
    'service_role',
    'public.acknowledge_telegram_family_notification(uuid, bigint)',
    'EXECUTE'
  ),
  'service_role can execute acknowledge_telegram_family_notification'
);

-- 2. Legacy card carrying family_id (not a claim id) fails closed as stale_alert.
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(
      '00000000-0000-4000-8000-00000000f801'::uuid,
      9100000802
    )
  ),
  'stale_alert',
  'legacy family_id callback does not match any notification claim'
);

-- 3. Spoofed caller cannot acknowledge even the latest delivered claim.
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(
      '00000000-0000-4000-8000-00000000f812'::uuid,
      9999999999
    )
  ),
  'not_linked',
  'wrong telegram user is rejected as not_linked'
);

-- 4. Older card from an earlier incident cannot acknowledge once a newer delivered alert exists.
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(
      '00000000-0000-4000-8000-00000000f811'::uuid,
      9100000802
    )
  ),
  'stale_alert',
  'older delivered alert is rejected as stale_alert when a newer delivered alert exists'
);

-- 5. Failed and expired claims cannot be acknowledged.
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(
      '00000000-0000-4000-8000-00000000f813'::uuid,
      9100000802
    )
  ),
  'stale_alert',
  'failed notification claim cannot be acknowledged'
);
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(
      '00000000-0000-4000-8000-00000000f814'::uuid,
      9100000802
    )
  ),
  'stale_alert',
  'expired notification claim cannot be acknowledged'
);

-- 6. Revoked link cannot acknowledge its old alert.
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(
      '00000000-0000-4000-8000-00000000f815'::uuid,
      9100000804
    )
  ),
  'not_linked',
  'revoked family link cannot acknowledge'
);

-- 7. Latest delivered claim succeeds once and returns guardian_telegram_user_id.
CREATE TEMP TABLE ack_first AS
SELECT *
FROM public.acknowledge_telegram_family_notification(
  '00000000-0000-4000-8000-00000000f812'::uuid,
  9100000802
);

SELECT is(
  (SELECT decision FROM ack_first),
  'acknowledged',
  'latest delivered claim is acknowledged once by its trusted contact'
);
SELECT is(
  (SELECT guardian_telegram_user_id FROM ack_first),
  9100000801::bigint,
  'successful acknowledgement returns the guardian telegram user id'
);
SELECT ok(
  (
    SELECT acknowledged_at IS NOT NULL
    FROM private.telegram_family_notification_claims
    WHERE id = '00000000-0000-4000-8000-00000000f812'::uuid
  ),
  'acknowledged_at is recorded on the claim row'
);

-- 8. Second tap on the same claim returns already_acknowledged with null guardian id.
CREATE TEMP TABLE ack_repeat AS
SELECT *
FROM public.acknowledge_telegram_family_notification(
  '00000000-0000-4000-8000-00000000f812'::uuid,
  9100000802
);

SELECT is(
  (SELECT decision FROM ack_repeat),
  'already_acknowledged',
  'repeat tap on the same claim returns already_acknowledged'
);
SELECT is(
  (SELECT guardian_telegram_user_id FROM ack_repeat),
  NULL::bigint,
  'repeat tap does not return a guardian target'
);

-- 9. Invalid arguments fail closed cleanly.
SELECT is(
  (
    SELECT decision
    FROM public.acknowledge_telegram_family_notification(NULL, 9100000802)
  ),
  'unavailable',
  'null claim id fails closed as unavailable'
);

SELECT * FROM finish();
ROLLBACK;

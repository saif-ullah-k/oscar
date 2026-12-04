-- ====================================================================
-- Bina Net — schema
--
-- Deployment context: PPHI Sindh (People's Primary Healthcare Initiative),
-- which runs primary healthcare across the 26 districts of Sindh through
-- 300+ BHUs, RHCs with C-EmONC, dispensaries and MCH centres. A Lady Health
-- Worker records visits offline on an Android phone; this database is where
-- her outbox eventually lands.
--
-- Three rules govern every table here:
--
--   1. IDEMPOTENCE. visits.id is the uuid the DEVICE generated, and it is the
--      primary key. A phone that loses signal mid-upload retries the same
--      payload, so every insert is ON CONFLICT (id) DO NOTHING. Uploading the
--      same batch ten times must leave the same rows as uploading it once.
--
--   2. NOTHING IS LOST. Alongside the extracted columns every row keeps the
--      full JSON it arrived as (visits.payload). The contract in lib/types.ts
--      will evolve during the hackathon and after it; the extracted columns
--      are a query convenience, the JSON is the record of truth.
--
--   3. SERVER CLOCKS ARE SEPARATE FROM DEVICE CLOCKS. Cheap Android handsets
--      drift, sometimes by days, and a drifted completed_at would corrupt any
--      audit of "was this child referred the same day". received_at is set by
--      Postgres. clock_skew_seconds records the disagreement so it can be
--      measured instead of guessed.
--
-- This file is idempotent: every statement is IF NOT EXISTS or equivalent,
-- so it is safe to run on every deploy. lib/db/migrate.ts applies it under a
-- Postgres advisory lock; you can also apply it by hand with
--   psql "$DATABASE_URL" -f lib/db/schema.sql
-- ====================================================================

-- gen_random_uuid() for server-side child-row ids.
--
-- It is core in PostgreSQL 13+, so normally nothing is needed. Only reach for
-- the pgcrypto extension if the function is genuinely absent: CREATE EXTENSION
-- needs elevated privileges that some managed providers withhold, and failing
-- the whole migration over a function we already have would be absurd.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'gen_random_uuid') THEN
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
  END IF;
END
$$;

-- --------------------------------------------------------------------
-- lhw — the Lady Health Workers whose phones sync here.
--
-- Rows are created on first sight, so a new device never 400s waiting for
-- someone to register it in a console. Enrolment detail can be backfilled.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lhw (
  id               text PRIMARY KEY,              -- device-configured worker id
  name             text,
  -- PPHI Sindh geography. Free text, not an enum: district names are spelled
  -- several ways and a sync must never fail on spelling.
  district         text,
  union_council    text,
  facility         text,                           -- attached BHU / RHC / MCH centre
  lang             text NOT NULL DEFAULT 'sd'      -- Sindhi primary, Urdu secondary
                   CHECK (lang IN ('sd', 'ur')),
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_sync_at     timestamptz NOT NULL DEFAULT now(),
  visit_count      integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------
-- visits — append-only visit events. The device uuid is the primary key.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visits (
  -- Device-generated uuid. PRIMARY KEY is what makes re-upload idempotent.
  -- Typed text, not uuid, so a malformed id from an old build lands as data
  -- rather than exploding the whole batch.
  id                  text PRIMARY KEY,

  lhw_id              text NOT NULL REFERENCES lhw (id) ON DELETE RESTRICT,
  kind                text NOT NULL CHECK (kind IN (
                        'malnutrition', 'pneumonia', 'pregnancy',
                        'newborn', 'immunisation')),
  household           text NOT NULL,
  patient_name        text NOT NULL,
  age_months          integer,
  gestation_weeks     integer,

  -- Raw speech, verbatim. Sindhi or Urdu, often code-mixed. Kept for audit:
  -- a reviewer must be able to hear what the model was given.
  transcript          text NOT NULL DEFAULT '',
  -- Fields a model pulled out of that transcript. Model output, never a
  -- clinical decision.
  intake              jsonb NOT NULL DEFAULT '{}'::jsonb,

  status              text NOT NULL CHECK (status IN ('draft', 'complete')),

  -- Denormalised from guidance for dashboards. The decision itself was made
  -- by lib/protocol on the device, deterministically; this is a copy.
  severity            text CHECK (severity IN ('emergency', 'refer', 'treat', 'routine')),
  guidance            jsonb,

  -- Set when the on-device reader was not confident and deferred to cloud.
  deferred_reason     text,
  deferred_photo_id   text,
  deferred_resolved   boolean NOT NULL DEFAULT false,

  -- Device clocks.
  started_at          timestamptz,
  completed_at        timestamptz,

  -- Server clocks. received_at is authoritative for audit.
  received_at         timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- received_at - completed_at, in seconds, as computed at insert time.
  -- Large values mean the handset clock is wrong, not that care was late.
  clock_skew_seconds  integer,

  -- The whole Visit object exactly as it arrived. Source of truth.
  payload             jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS visits_lhw_id_idx     ON visits (lhw_id);
CREATE INDEX IF NOT EXISTS visits_created_at_idx ON visits (created_at DESC);
CREATE INDEX IF NOT EXISTS visits_kind_idx       ON visits (kind);
-- Operational views the demo dashboard needs.
CREATE INDEX IF NOT EXISTS visits_severity_idx   ON visits (severity)
  WHERE severity IS NOT NULL;
CREATE INDEX IF NOT EXISTS visits_deferred_idx   ON visits (deferred_resolved)
  WHERE deferred_reason IS NOT NULL;
CREATE INDEX IF NOT EXISTS visits_lhw_recent_idx ON visits (lhw_id, created_at DESC);

-- --------------------------------------------------------------------
-- readings — every measured value, however it was captured.
--
-- One row per Reading. source distinguishes a camera read from an app-timed
-- breath count from a spoken number, because they do not deserve equal trust.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS readings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id     text NOT NULL REFERENCES visits (id) ON DELETE CASCADE,
  key          text NOT NULL,                     -- 'muac_cm' | 'weight_kg' | ...
  value        double precision NOT NULL,
  unit         text NOT NULL,                     -- 'cm' | 'kg' | 'per_min' | ...
  source       text NOT NULL CHECK (source IN ('ocr', 'count', 'voice', 'manual')),
  confidence   double precision,                  -- 0..1, OCR only
  photo_id     text,                              -- device blob id of the evidence

  -- Set only when the cloud re-read a deferred photo. 'gemini' here means a
  -- model read the NUMBER off the tape or card. It did not classify anything.
  resolved_by  text,
  model        text,
  note         text,                              -- short Sindhi/Urdu note for the worker

  at           timestamptz,                       -- device clock
  received_at  timestamptz NOT NULL DEFAULT now() -- server clock
);

CREATE INDEX IF NOT EXISTS readings_visit_id_idx ON readings (visit_id);
CREATE INDEX IF NOT EXISTS readings_key_idx      ON readings (key);
-- Re-running a resolution must not duplicate the resolved reading.
CREATE UNIQUE INDEX IF NOT EXISTS readings_resolved_unique_idx
  ON readings (visit_id, key, resolved_by)
  WHERE resolved_by IS NOT NULL;

-- --------------------------------------------------------------------
-- answers — protocol question responses, including whether voice was used.
--
-- via_voice is not trivia: it is the evidence that the voice-first interface
-- is actually being used in the field rather than tapped around.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS answers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id     text NOT NULL REFERENCES visits (id) ON DELETE CASCADE,
  question_id  text NOT NULL,
  option_id    text NOT NULL,
  -- Answer.value is boolean | string | number. Split into typed columns for
  -- querying, with the original kept in value_json so nothing is coerced away.
  value_bool   boolean,
  value_num    double precision,
  value_text   text,
  value_json   jsonb NOT NULL,
  via_voice    boolean NOT NULL DEFAULT false,
  at           timestamptz,
  received_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS answers_visit_id_idx    ON answers (visit_id);
CREATE INDEX IF NOT EXISTS answers_question_id_idx ON answers (question_id);
-- The same question answered twice in one visit is one answer, last write kept
-- on the device; here the first upload wins and retries are no-ops.
CREATE UNIQUE INDEX IF NOT EXISTS answers_visit_question_unique_idx
  ON answers (visit_id, question_id);

-- --------------------------------------------------------------------
-- guidance_log — the decision, flattened, one row per visit.
--
-- This table is the audit trail of what the worker was TOLD to do. The
-- decision was computed on the device by lib/protocol: pure TypeScript,
-- fixed thresholds, no model involved. rule_* records which named guideline
-- it came from so a supervisor can check the arithmetic by hand.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS guidance_log (
  visit_id        text PRIMARY KEY REFERENCES visits (id) ON DELETE CASCADE,
  lhw_id          text NOT NULL REFERENCES lhw (id) ON DELETE RESTRICT,
  kind            text NOT NULL,
  severity        text NOT NULL CHECK (severity IN ('emergency', 'refer', 'treat', 'routine')),

  -- Sindhi primary, Urdu secondary. There is no English column because there
  -- is no English UI; English lives in code and in rule names only.
  title_sd        text,
  title_ur        text,
  headline_sd     text,
  headline_ur     text,
  rule_sd         text,
  rule_ur         text,
  refer_to_sd     text,
  refer_to_ur     text,

  follow_up_days  integer,
  -- The visible arithmetic: measurement, threshold, gap, and which line the
  -- decision actually turned on.
  evidence        jsonb NOT NULL DEFAULT '[]'::jsonb,
  actions         jsonb NOT NULL DEFAULT '[]'::jsonb,
  payload         jsonb NOT NULL,                  -- the whole Guidance object

  decided_at      timestamptz,                     -- device clock (completedAt)
  received_at     timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS guidance_log_severity_idx   ON guidance_log (severity);
CREATE INDEX IF NOT EXISTS guidance_log_lhw_id_idx     ON guidance_log (lhw_id);
CREATE INDEX IF NOT EXISTS guidance_log_created_at_idx ON guidance_log (created_at DESC);
CREATE INDEX IF NOT EXISTS guidance_log_kind_idx       ON guidance_log (kind);
-- The referral queue a BHU supervisor actually opens in the morning.
CREATE INDEX IF NOT EXISTS guidance_log_urgent_idx
  ON guidance_log (created_at DESC)
  WHERE severity IN ('emergency', 'refer');

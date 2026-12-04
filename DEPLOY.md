# Deploying Bina Net

**Audience:** someone who has never deployed this app and is in a hurry.
Every block below is copy-pasteable. Set the variables in step 0 and the rest
follows. Total time: **~20 minutes** with Cloud SQL, **~8 minutes** with Neon.

---

## What you are deploying, and why it is shaped this way

Bina Net is built for **PPHI Sindh** — the People's Primary Healthcare
Initiative, which runs primary healthcare across the **26 districts of Sindh**
through **300+ Basic Health Units (BHUs)**, Rural Health Centres with C-EmONC,
dispensaries and MCH centres. The user is a **Lady Health Worker** walking
between households with a cheap Android phone and no reliable signal.

That produces two non-negotiable constraints which explain most of what looks
unusual below:

1. **The phone is the product; this backend is the ledger.** The app records
   visits offline into IndexedDB and classifies them on-device with
   `lib/protocol` — deterministic TypeScript, fixed thresholds, no network.
   The backend receives visits *eventually*. So the server is built to
   **degrade, never block**: with no database attached it still boots, still
   serves the PWA, and answers `503 db_unavailable` with a Sindhi message
   while the phone holds its outbox. Nothing is lost.

2. **Gemini reads values. It never decides a clinical outcome.** It does two
   things: reads a number off a MUAC tape or EPI card photo that on-device OCR
   could not call confidently, and pulls intake fields out of raw Sindhi/Urdu
   speech. Classification — MUAC < 11.5 cm, respiratory rate ≥ 50/min under 12
   months, birth weight < 2.5 kg — is `lib/protocol`, offline and auditable.
   See the header comment in `lib/gemini.ts`; it is enforced structurally, not
   just documented.

**One codebase, two build targets** (handled by `next.config.ts`, already
configured — you do not need to touch it):

| `BUILD_TARGET` | `output` | Result |
| --- | --- | --- |
| *unset* | `standalone` | Server build for Cloud Run. API routes live. **This is what the Dockerfile builds.** |
| `android` | `export` | Static export into `out/`, wrapped by Capacitor into the APK. No API routes — the APK posts to the Cloud Run URL via `NEXT_PUBLIC_SYNC_BASE_URL`. |

> The Dockerfile deliberately leaves `BUILD_TARGET` unset. Do not set it in
> Cloud Build, or you will ship a static site with no backend.

---

## Step 0 — Set your variables

Run this once per shell. Everything below reuses it.

```bash
export PROJECT_ID="binanet-devfest"          # your GCP project id
export REGION="asia-south1"                  # Mumbai — closest to Sindh
export SERVICE="binanet"
export DB_INSTANCE="binanet-db"
export DB_NAME="binanet"
export DB_USER="binanet"

gcloud config set project "$PROJECT_ID"
gcloud config set run/region "$REGION"
```

Check you are pointed at the right project and that billing is on:

```bash
gcloud config list
gcloud beta billing projects describe "$PROJECT_ID" --format="value(billingEnabled)"
```

If that prints `False`, see **Manual console steps** at the bottom — billing
cannot be enabled from the CLI.

---

## Step 1 — Enable the APIs

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  sqladmin.googleapis.com \
  generativelanguage.googleapis.com
```

Takes 1–2 minutes. `generativelanguage.googleapis.com` is the Gemini API —
enabling it in **this** project is what makes the Gemini usage show up against
your Google Cloud credits, which is the point.

---

## Step 2 — Get a database

Pick **one** of 2a or 2b.

### 2a. Cloud SQL for PostgreSQL — the Google-native option

**Choose this if** the submission is judged on using Google Cloud, which here
it is. Everything stays inside one project, one bill, one IAM boundary, and
Cloud Run talks to it over a **Unix socket** with no public IP and no password
crossing the internet.

**Cost of choosing it:** instance creation takes **5–10 minutes** of waiting,
and `db-f1-micro` has a hard ceiling of about **25 connections** — which is
why `lib/db/index.ts` defaults the pool to 5 per instance and why you should
cap Cloud Run concurrency (step 6).

```bash
# Generate and keep a password. Do not type one you use elsewhere.
export DB_PASSWORD="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)"
echo "DB_PASSWORD=$DB_PASSWORD"   # save this somewhere for the next 10 minutes

gcloud sql instances create "$DB_INSTANCE" \
  --database-version=POSTGRES_16 \
  --tier=db-f1-micro \
  --region="$REGION" \
  --storage-size=10GB \
  --storage-type=HDD \
  --no-backup \
  --database-flags=max_connections=50

gcloud sql databases create "$DB_NAME" --instance="$DB_INSTANCE"

gcloud sql users create "$DB_USER" \
  --instance="$DB_INSTANCE" \
  --password="$DB_PASSWORD"
```

> `--no-backup` and `HDD` are hackathon economics. For anything real, drop
> both flags and add `--availability-type=REGIONAL`.

Build the connection string. Note the **double slash** before `/cloudsql`,
that there is no `host:port`, and that the socket path goes in `?host=`:

```bash
export INSTANCE_CONNECTION_NAME="$(gcloud sql instances describe "$DB_INSTANCE" \
  --format='value(connectionName)')"
echo "$INSTANCE_CONNECTION_NAME"   # PROJECT_ID:REGION:INSTANCE

export DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@/${DB_NAME}?host=/cloudsql/${INSTANCE_CONNECTION_NAME}"
```

### 2b. Neon — the fast option

**Choose this if** you are short on time or Cloud SQL quota. A Neon Postgres
is ready in **under a minute**, has a generous free tier, scales to zero, and
needs no socket plumbing.

**Cost of choosing it:** it is **not** Google Cloud, so it earns you nothing
on a "used Google Cloud credits" criterion, it adds a second vendor and bill,
and traffic leaves Google's network — add ~20–40 ms per query from
`asia-south1` depending on the Neon region. Pick the Neon region nearest your
Cloud Run region (`ap-southeast-1` for `asia-south1`).

1. Sign up at <https://neon.tech>, create a project.
2. Copy the connection string from the dashboard.
3. Keep `?sslmode=require` on it — `lib/db/index.ts` reads that to switch TLS
   on with a relaxed chain check, because Node does not ship Neon's CA root.

```bash
export DATABASE_URL="postgresql://USER:PASSWORD@ep-xxx.ap-southeast-1.aws.neon.tech/binanet?sslmode=require"
```

**Recommendation:** use **Cloud SQL (2a)** for the submitted deploy. Keep a
Neon URL in your pocket as a live fallback — swapping is one
`gcloud run services update --update-secrets` away, which is a genuinely good
answer if a judge asks what happens when the database dies.

---

## Step 3 — Get a Gemini API key

Go to <https://aistudio.google.com/apikey>, click **Create API key**, and
**select the project `$PROJECT_ID`** in the dialog. Selecting the project is
the part people miss; a key created under a different project bills elsewhere
and will not appear in this project's usage.

```bash
export GEMINI_API_KEY="AIza..."
```

Verify it works and that vision is reachable before you deploy:

```bash
curl -s "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent" \
  -H "x-goog-api-key: $GEMINI_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"contents":[{"parts":[{"text":"Reply with the single word OK"}]}]}' \
  | head -c 400
```

---

## Step 4 — Put the secrets in Secret Manager

Never pass these as plain `--set-env-vars`: they end up in the service
revision description, in `gcloud run services describe` output, and in
anyone's terminal scrollback.

```bash
printf '%s' "$DATABASE_URL"   | gcloud secrets create binanet-database-url \
  --data-file=- --replication-policy=automatic

printf '%s' "$GEMINI_API_KEY" | gcloud secrets create binanet-gemini-key \
  --data-file=- --replication-policy=automatic
```

Already exist? Add a new version instead:

```bash
printf '%s' "$DATABASE_URL"   | gcloud secrets versions add binanet-database-url --data-file=-
printf '%s' "$GEMINI_API_KEY" | gcloud secrets versions add binanet-gemini-key  --data-file=-
```

Grant the Cloud Run runtime service account read access. Cloud Run uses the
**Compute Engine default service account** unless told otherwise:

```bash
export PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
export RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"

for SECRET in binanet-database-url binanet-gemini-key; do
  gcloud secrets add-iam-policy-binding "$SECRET" \
    --member="serviceAccount:${RUNTIME_SA}" \
    --role="roles/secretmanager.secretAccessor"
done
```

If you chose Cloud SQL, also give that service account the Cloud SQL client
role, or the socket mount in step 6 will be mounted but unusable:

```bash
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${RUNTIME_SA}" \
  --role="roles/cloudsql.client"
```

---

## Step 5 — Build the image with Cloud Build

```bash
gcloud artifacts repositories create binanet \
  --repository-format=docker \
  --location="$REGION" \
  --description="Bina Net container images" || true

export IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/binanet/${SERVICE}:$(date +%Y%m%d-%H%M%S)"

gcloud builds submit --tag "$IMAGE" .
```

Expect **3–6 minutes**. `.dockerignore` keeps `node_modules`, `.next` and
`android/` out of the uploaded context, so the upload itself is a few hundred
KB rather than a gigabyte.

Build it locally instead, if you prefer:

```bash
docker build -t "$IMAGE" .
docker push "$IMAGE"
```

---

## Step 6 — Deploy to Cloud Run

### With Cloud SQL (2a)

```bash
gcloud run deploy "$SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --platform=managed \
  --allow-unauthenticated \
  --add-cloudsql-instances="$INSTANCE_CONNECTION_NAME" \
  --set-secrets="DATABASE_URL=binanet-database-url:latest,GEMINI_API_KEY=binanet-gemini-key:latest" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GEMINI_MODEL=gemini-2.5-flash,PGPOOL_MAX=5" \
  --memory=1Gi \
  --cpu=1 \
  --timeout=60 \
  --concurrency=40 \
  --min-instances=0 \
  --max-instances=4
```

### With Neon (2b)

Identical, minus the `--add-cloudsql-instances` line.

```bash
gcloud run deploy "$SERVICE" \
  --image="$IMAGE" \
  --region="$REGION" \
  --platform=managed \
  --allow-unauthenticated \
  --set-secrets="DATABASE_URL=binanet-database-url:latest,GEMINI_API_KEY=binanet-gemini-key:latest" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=${PROJECT_ID},GEMINI_MODEL=gemini-2.5-flash,PGPOOL_MAX=5" \
  --memory=1Gi --cpu=1 --timeout=60 --concurrency=40 \
  --min-instances=0 --max-instances=4
```

Why these numbers:

- `--timeout=60` — a Gemini re-read has a hard internal budget of 26 s; 60 s
  leaves room for a cold start without letting a wedged request hang.
- `--concurrency=40` and `--max-instances=4` — at most 4 × 5 = 20 Postgres
  connections, inside `db-f1-micro`'s ~25 ceiling.
- `--min-instances=0` — costs nothing idle. Set `1` before judging if a 2–4 s
  cold start would hurt the demo.
- **Do not set `PORT`.** Cloud Run injects it and rejects a deploy that sets
  it. The Dockerfile defaults to 8080 for local runs only.

Grab the URL:

```bash
export SERVICE_URL="$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')"
echo "$SERVICE_URL"
```

---

## Step 7 — Run the migration

`lib/db/schema.sql` is **fully idempotent** — every statement is
`IF NOT EXISTS` — so it is safe to apply repeatedly. There is no version
table and no down-migration, which is the right trade for a schema this small.

### Easiest: ask the running service to do it

```bash
curl -fsS "${SERVICE_URL}/api/health?migrate=1" | python3 -m json.tool
```

`lib/db/migrate.ts` applies the schema inside a transaction holding a Postgres
**advisory lock**, so several Cloud Run instances cold-starting at once cannot
deadlock on concurrent `CREATE INDEX`. The second one waits and finds
everything already there. It is also memoised per process, so hammering this
URL costs nothing.

Expect:

```json
{
  "status": "ok",
  "checks": {
    "database": { "configured": true, "reachable": true, "latencyMs": 12 },
    "schema":   { "applied": true, "error": null },
    "gemini":   { "configured": true, "model": "gemini-2.5-flash" }
  }
}
```

`/api/sync` also calls `ensureSchema()` before its first write, so a forgotten
migration is self-healing. The explicit call just lets you see it succeed.

### Alternative: psql, with no TypeScript runtime involved

```bash
# Cloud SQL — opens a local proxy on 127.0.0.1:5432
gcloud sql connect "$DB_INSTANCE" --user="$DB_USER" --database="$DB_NAME" \
  < lib/db/schema.sql

# Neon, or any URL you can reach directly
psql "$DATABASE_URL" -f lib/db/schema.sql
```

### Alternative: the script directly (Node 22.6+ strips types natively)

```bash
DATABASE_URL="$DATABASE_URL" node --experimental-strip-types lib/db/migrate.ts
```

Confirm the tables landed:

```bash
psql "$DATABASE_URL" -c "\dt"
# visits | readings | answers | guidance_log | lhw
```

---

## Step 8 — Smoke-test the deploy

```bash
# 1. Liveness — 200 whenever the process is alive, even with no database.
curl -fsS "${SERVICE_URL}/api/health" | python3 -m json.tool

# 2. Readiness — 503 unless a database is attached AND reachable. Use this one
#    in a deploy gate or uptime check; never as a liveness probe.
curl -sS -o /dev/null -w '%{http_code}\n' "${SERVICE_URL}/api/health?strict=1"

# 3. Sync one visit.
curl -fsS -X POST "${SERVICE_URL}/api/sync" \
  -H 'Content-Type: application/json' \
  -d '{
    "lhwId": "LHW-TH-0142",
    "district": "Tharparkar",
    "facility": "BHU Mithi",
    "lang": "sd",
    "visits": [{
      "id": "11111111-2222-3333-4444-555555555555",
      "kind": "malnutrition",
      "household": "HH 0431",
      "patientName": "Test",
      "ageMonths": 14,
      "transcript": "ٻار جي ڀاڪر ناپي",
      "intake": {},
      "readings": [{"key":"muac_cm","value":10.8,"unit":"cm","source":"ocr","confidence":0.91,"at":"2026-12-03T09:00:00.000Z"}],
      "answers": [],
      "guidance": {
        "severity": "refer",
        "title":    {"sd":"سخت غذائي کوٽ","ur":"شدید غذائی کمی"},
        "headline": {"sd":"اڄ ئي BHU موڪليو","ur":"آج ہی BHU بھیجیں"},
        "actions":  [],
        "evidence": [{"label":{"sd":"ڀاڪر","ur":"بازو"},"value":"10.8 cm","decisive":true}],
        "rule":     {"sd":"قومي IMAM هدايت","ur":"قومی IMAM ہدایت"},
        "followUpDays": 7
      },
      "status": "complete",
      "lhwId": "LHW-TH-0142",
      "startedAt": "2026-12-03T08:55:00.000Z",
      "completedAt": "2026-12-03T09:00:00.000Z"
    }]
  }' | python3 -m json.tool
```

Expect `{"accepted":["11111111-..."], "resolved":[], "rejected":[], "code":"ok", ...}`.

**Now run the exact same command again.** You must get the identical
`accepted` array and still exactly one row — that is the idempotence
guarantee, and it is worth demonstrating to a judge:

```bash
psql "$DATABASE_URL" -c "select count(*) from visits;"          # 1
psql "$DATABASE_URL" -c "select severity, count(*) from guidance_log group by 1;"
```

Bad input must never 500. Check that too:

```bash
curl -sS -o /dev/null -w 'malformed json      -> %{http_code}\n' \
  -X POST "${SERVICE_URL}/api/sync" -H 'Content-Type: application/json' -d 'not json'
curl -sS -o /dev/null -w 'missing lhwId       -> %{http_code}\n' \
  -X POST "${SERVICE_URL}/api/sync" -H 'Content-Type: application/json' -d '{"visits":[]}'
curl -sS -w '\none bad visit of two -> %{http_code}\n' \
  -X POST "${SERVICE_URL}/api/sync" -H 'Content-Type: application/json' \
  -d '{"lhwId":"LHW-TH-0142","visits":[{"id":"a","kind":"not-a-real-kind"},{"id":"b","kind":"newborn","status":"complete","lhwId":"x","startedAt":"2026-12-03T09:00:00.000Z"}]}'
```

Expect `400`, `400`, and `207` — partial success, with visit `b` accepted and
visit `a` in `rejected`. Never `500`.

### Prove Gemini works end to end

```bash
BASE64="$(base64 -w0 ./some-muac-tape-photo.jpg)"   # macOS: base64 -i file
curl -fsS -X POST "${SERVICE_URL}/api/resolve" \
  -H 'Content-Type: application/json' \
  -d "{\"kind\":\"malnutrition\",\"hint\":\"ocr confidence 0.31, glare on tape\",\"photoBase64\":\"${BASE64}\"}" \
  | python3 -m json.tool
```

```json
{
  "readings": [{"key":"muac_cm","value":11.2,"unit":"cm","source":"ocr","confidence":0.82,"at":"..."}],
  "note": "تصوير مان ڪلائوڊ پڙهيو. ورتل قدر جي تصديق ڪريو.",
  "resolved": true,
  "code": "ok"
}
```

Note what is **not** in that response: no severity, no referral, no advice.
Just the number and a Sindhi note. The phone feeds that reading into
`lib/protocol` and gets the decision deterministically, offline.

---

## The endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/sync` | Receive a batch of visits. Idempotent. `200` all good / `207` partial / `400` bad input / `503` no database. |
| `POST` | `/api/resolve` | Re-read one deferred photo with Gemini. Returns readings + a Sindhi note. |
| `GET`  | `/api/health` | Liveness (200 whenever the process is alive). `?strict=1` → readiness, 503 unless the database is attached, reachable and migrated. `?migrate=1` → apply the schema. |
| `HEAD` | `/api/health` | Cheapest probe; does not touch the database. |

### `POST /api/sync`

```ts
// Request — SyncRequest from lib/types.ts, plus optional additive fields.
{
  lhwId: string;
  visits: Visit[];
  // Optional. NOT part of SyncRequest. The contract carries only a local
  // blob id, and the server cannot reach into a phone's IndexedDB, so a
  // device that wants its deferred photo read DURING sync attaches bytes here.
  // On a 2G link, prefer POST /api/resolve one photo at a time.
  photos?: Array<{ visitId: string; photoId?: string; base64: string; mimeType?: string }>;
  // Optional worker metadata; backfills the `lhw` row.
  lhwName?: string; district?: string; unionCouncil?: string;
  facility?: string; lang?: "ur" | "sd";
}

// Response — SyncResponse, plus additive diagnostics.
{
  accepted: string[];                                             // SyncResponse
  resolved: Array<{ visitId: string; readings: Reading[]; note: string }>;
  at: string;
  rejected: Array<{ id: string | null; code: string; detail: string;
                    message: { ur: string; sd: string } }>;        // additive
  code: string;                                                   // additive
  message: { ur: string; sd: string };                            // additive
}
```

A client coded against `SyncResponse` keeps working: the extra fields are
purely additive. Re-queue only the ids **missing** from `accepted`.

### `POST /api/resolve`

```ts
// Request
{
  kind: "malnutrition" | "pneumonia" | "pregnancy" | "newborn" | "immunisation";
  photoBase64: string;    // a `data:image/...;base64,` prefix is tolerated
  hint?: string;          // the on-device reader's reason for deferring
  mimeType?: string;      // default image/jpeg
  visitId?: string;       // when present and already synced, the reading is stored
  photoId?: string;
  lang?: "ur" | "sd";     // language of `note`; default "sd"
}

// Response
{
  visitId: string | null;
  readings: Reading[];    // allowlisted keys, range-checked values
  note: string;           // Sindhi/Urdu. OUR text, never model-generated prose.
  resolved: boolean;      // at least one reading recovered
  stored: boolean;        // also written server-side
  at: string;
  code: string;           // ok | unresolved | gemini_unavailable | invalid_request | ...
  message: { ur: string; sd: string };
}
```

`stored: false` with `resolved: true` is normal, not an error: the phone
usually resolves a photo *before* it syncs the visit, so there is no row to
attach to yet. The reading travels to the server inside the visit on the next
sync.

### Guarantees worth knowing

- **Idempotent.** `visits.id` is the device uuid and the primary key; every
  insert is `ON CONFLICT (id) DO NOTHING`. Ten identical calls == one call.
  `accepted` reports the same ids each time, so the phone may clear its outbox
  on any successful attempt.
- **Partial success.** Each visit is validated and persisted in **its own
  transaction**. One malformed visit in a batch of forty costs nothing.
- **Never 500 on bad input.** Malformed JSON, missing fields, bad enums → 400
  or 207 with an English `code` for your logs and a Sindhi/Urdu `message` for
  the worker.
- **Allowlisted readings.** Gemini may only emit reading keys on a per-case
  allowlist, each range-checked (`muac_cm` 5–30 cm, `weight_kg` 0.5–20 kg). A
  hallucinated `muac_cm: 115` is dropped by code, not trusted.
- **All user-facing text is Sindhi or Urdu.** There is no English UI anywhere
  in this app. English exists only in `code` fields and server logs.

---

## Environment variables, complete

### Required for a useful backend

| Variable | Source | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Secret Manager | Postgres URL. **Missing → the app still boots**; `/api/sync` and `/api/resolve` answer `503 db_unavailable` with a Sindhi message and the phone keeps its outbox. |
| `GEMINI_API_KEY` | Secret Manager | From AI Studio, created under `$PROJECT_ID`. Missing → deferred photos come back with a Sindhi "enter it by hand" note; on-device OCR and `lib/protocol` are unaffected. `GOOGLE_API_KEY` is accepted as an alias. |

### Recommended

| Variable | Default | Notes |
| --- | --- | --- |
| `GOOGLE_CLOUD_PROJECT` | — | Logged for correlation with Cloud Logging. Not used for auth: the client uses an API key, not Vertex AI, so the container needs no ADC. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | `gemini-2.5-pro` reads bad handwriting better and is noticeably slower. |
| `PGPOOL_MAX` | `5` | Per Cloud Run **instance**. Multiply by `--max-instances` and keep it under your database's connection ceiling. |

### Optional tuning

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_SSL` | inferred | `require` forces TLS on, `disable` forces it off. Inferred: `?host=/cloudsql/...` → off, `sslmode=require` → on with a relaxed chain check. |
| `DATABASE_SSL_STRICT` | `false` | `true` demands a verifiable chain. Leave off for Cloud SQL and Neon. |
| `PGPOOL_IDLE_MS` | `10000` | |
| `PGPOOL_CONNECT_TIMEOUT_MS` | `8000` | |
| `GEMINI_TIMEOUT_MS` | `12000` | Per attempt. One retry. |
| `GEMINI_TOTAL_BUDGET_MS` | `26000` | **Hard cap** across all attempts. Keep below `--timeout`. |
| `GEMINI_MAX_PHOTO_CHARS` | `8000000` | base64 chars ≈ a 6 MB JPEG. |
| `GEMINI_MAX_TRANSCRIPT_CHARS` | `8000` | |
| `BINANET_SCHEMA_PATH` | — | Override where `migrate.ts` looks for `schema.sql`. The Dockerfile already puts it at `/app/lib/db/schema.sql`. |

### Set by the platform — do not configure these

| Variable | Notes |
| --- | --- |
| `PORT` | **Injected by Cloud Run; a deploy that sets it is rejected.** The Dockerfile defaults to 8080 for local runs. |
| `K_REVISION`, `K_SERVICE` | Cloud Run metadata, surfaced in `/api/health` so you can tell which build answered. |

### Android build only

| Variable | Notes |
| --- | --- |
| `BUILD_TARGET=android` | Switches `next.config.ts` to static export for the APK. **Never set this in Cloud Build.** |
| `NEXT_PUBLIC_SYNC_BASE_URL` | The deployed Cloud Run URL the APK posts to. Empty = same origin (correct for the web build). |

---

## Database schema

Five tables (`lib/db/schema.sql`):

| Table | Holds |
| --- | --- |
| `lhw` | One row per Lady Health Worker, created on first sight. District, union council, attached BHU/RHC. A new phone is never rejected for not being pre-registered. |
| `visits` | One row per visit. PK is the **device-generated uuid**. Extracted columns for querying **plus `payload jsonb`**, the whole object exactly as it arrived, so nothing is lost when `lib/types.ts` evolves. |
| `readings` | Every measured value, with `source` (`ocr`/`count`/`voice`/`manual`) so a camera read is not trusted equally with a typed one. Cloud re-reads carry `resolved_by='gemini'`. |
| `answers` | Protocol question responses, including `via_voice` — the evidence the voice interface is actually used in the field. |
| `guidance_log` | The audit trail of what the worker was **told to do**, flattened, Sindhi and Urdu columns. The decision itself was computed on-device by `lib/protocol`. |

Indexes on `lhw_id`, `created_at`, `kind`, `severity`, plus a partial index on
`severity IN ('emergency','refer')` — the referral queue a BHU supervisor
actually opens in the morning.

**On clocks.** Cheap Android handsets drift, sometimes by days, and a drifted
`completedAt` would silently corrupt any audit of "was this child referred the
same day". So `visits` records device time (`started_at`, `completed_at`) and
server time (`received_at`, `created_at`) **separately**, plus
`clock_skew_seconds` — the disagreement, measured rather than guessed. A large
value means the handset clock is wrong, not that care was late.

---

## Manual console steps

Everything else is automated. These genuinely cannot be done from the CLI:

1. **Create the project and link a billing account** —
   <https://console.cloud.google.com/billing>. `gcloud` cannot link billing to
   a project without an existing billing account id, and a project without
   billing cannot use Cloud Run, Cloud SQL or Cloud Build. Do this first.

2. **Create the Gemini API key** —
   <https://aistudio.google.com/apikey> → **Create API key** → **select
   `$PROJECT_ID`** in the dialog. There is no `gcloud` command for this. Pick
   the right project or your usage bills elsewhere and does not count toward
   this project's credits.

3. **Accept the Artifact Registry / Cloud Build terms**, if prompted the first
   time you run `gcloud builds submit` in a fresh project. One click.

4. **`--allow-unauthenticated` may be blocked** by the
   `constraints/iam.allowedPolicyMemberDomains` org policy if your account is
   under a Google Workspace organisation. Symptom: the deploy succeeds but
   every request returns `403`. Fix in
   <https://console.cloud.google.com/iam-admin/orgpolicies> by exempting the
   project, or deploy under a personal (non-org) project. A hackathon demo URL
   must be publicly reachable.

5. **Check the free-tier quota for Cloud SQL** if instance creation fails with
   a quota error — <https://console.cloud.google.com/iam-admin/quotas>. New
   projects are occasionally capped at zero Cloud SQL instances. Use Neon
   (step 2b) rather than waiting on a quota request.

Nothing else needs a console. `next.config.ts` already sets
`output: "standalone"`, so there is no config edit to remember.

---

## Troubleshooting

**`503` with `"code":"db_unavailable"` from `/api/sync`**
`DATABASE_URL` is missing or unreachable. This is the designed degradation,
not a crash — the phone keeps its outbox.
```bash
curl -s "${SERVICE_URL}/api/health" | python3 -m json.tool   # read checks.database.error
gcloud run services describe "$SERVICE" --region="$REGION" \
  --format="value(spec.template.spec.containers[0].env)"
```
With Cloud SQL, the usual causes are a forgotten
`--add-cloudsql-instances`, or the runtime service account missing
`roles/cloudsql.client`.

**Container fails to start / "failed to listen on PORT"**
Something is setting `PORT`, or `HOSTNAME` is not `0.0.0.0`. Both are correct
in the Dockerfile — check you have not overridden them on the service.

**`"code":"gemini_unavailable"` from `/api/resolve`**
`GEMINI_API_KEY` is not reaching the container. Confirm the secret binding and
that the runtime service account has `roles/secretmanager.secretAccessor`.
Then re-run the `curl` from step 3 to test the key itself.

**Pages render without CSS**
`.next/static` was not copied to the exact path the standalone server expects.
The Dockerfile handles this; suspect a hand-edited build.

**`/_next/image` returns 500**
`sharp` is not installed, and Next needs it to optimise images in production.
Either add `sharp` to `package.json` (a package.json change — ask whoever owns
it) or set `images: { unoptimized: true }` in `next.config.ts`. Only matters
if the UI uses `next/image`.

**Too many Postgres connections**
Lower `PGPOOL_MAX` or `--max-instances`. Budget: `PGPOOL_MAX × max-instances`
must stay under the instance's `max_connections` (~25 on `db-f1-micro`).

**Logs**
```bash
gcloud run services logs tail "$SERVICE" --region="$REGION"
gcloud run services logs read "$SERVICE" --region="$REGION" --limit=100 \
  | grep -E 'binanet/(sync|resolve|gemini|db|migrate)'
```
All log lines are prefixed `[binanet/<module>]` and are English by design;
only the response `message` fields are Sindhi/Urdu.

---

## Redeploying

```bash
export IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/binanet/${SERVICE}:$(date +%Y%m%d-%H%M%S)"
gcloud builds submit --tag "$IMAGE" . \
  && gcloud run deploy "$SERVICE" --image="$IMAGE" --region="$REGION" \
  && curl -fsS "$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')/api/health?migrate=1"
```

Secrets, Cloud SQL attachments and env vars persist across revisions — you do
not need to repeat steps 4 or 6's flags unless they changed.

Roll back:

```bash
gcloud run revisions list --service="$SERVICE" --region="$REGION"
gcloud run services update-traffic "$SERVICE" --region="$REGION" --to-revisions=REVISION_NAME=100
```

---

## Running locally

```bash
cp .env.example .env.local     # then fill in DATABASE_URL and GEMINI_API_KEY

docker run --rm -d --name pg \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=binanet -p 5432:5432 postgres:16-alpine

npm run dev
curl -fsS 'http://localhost:3000/api/health?migrate=1' | python3 -m json.tool
```

Test the container itself, exactly as Cloud Run will run it:

```bash
docker build -t binanet:local .
docker run --rm -p 8080:8080 \
  -e PORT=8080 \
  -e DATABASE_URL='postgresql://postgres:postgres@host.docker.internal:5432/binanet' \
  -e GEMINI_API_KEY="$GEMINI_API_KEY" \
  binanet:local
curl -fsS 'http://localhost:8080/api/health?migrate=1' | python3 -m json.tool
```

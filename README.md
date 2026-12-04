# OSCAR

**Offline Screening & Case Assessment Register**

**An offline-first, voice-driven AI health agent for Lady Health Workers in Sindh.**

Built for the DevFest Pakistan 2026 Buildathon · Theme: Agents of Change

---

## For reviewers — verify it in 90 seconds

**Live app:** https://oscar-940600647520.asia-south1.run.app

Use **Chrome or Edge**. Firefox and Safari have no Web Speech API, so the
voice path will not exist there.

**1. Complete a visit without reading anything (20s)**
Tap `نئون دورو` → pick `نمونيا` (pneumonia). Tap through. The phone times
sixty seconds while you tap each breath — that component replaces equipment
an LHW has never had. Every screen can be completed by tapping; voice is the
primary path, not the only one.

**2. Check the arithmetic (10s)**
Finish a `غذائي کوٽ` (malnutrition) visit. The guidance screen shows the
measurement, the threshold and the gap, with the decisive line marked. This
is the project's central claim: **no language model decides a clinical
outcome**, so every conclusion can be checked by hand. Verify it yourself —
below 11.5 cm is severe, and the app shows the subtraction.

**3. Pull the plug — this is the one that matters (30s)**
DevTools → Network → **Offline**. Or just switch off your wifi.
Reload the page. **It still opens.** Complete another visit end to end. The
outbox counter goes up and nothing fails.
Now go back online. The outbox drains by itself, with no button pressed.

That is the whole product: every other AI tool is dead at this point,
because the people who need it most live where the network is not.

**4. Look at the audit record (10s)**
Scroll to the block at the bottom of any guidance screen. That is written
for the **Lady Health Supervisor**, who checks these workers' paper
registers today — every number, the threshold it was compared against, each
answer, and the named rule it came from.

**5. The backend is real (10s)**
```
curl https://oscar-940600647520.asia-south1.run.app/api/health?strict=1
```
Cloud Run + Cloud SQL Postgres, reached over a unix socket with no database
port exposed. Post the same visit twice to `/api/sync` and you get one row —
visits are append-only events, which is why sync cannot conflict.

**6. The protocol engine is tested (10s)**
```
npm install && node --test lib/protocol/__tests__/protocol.test.ts
```
47 tests, covering every threshold boundary — 11.4 / 11.5 / 12.4 / 12.5 cm,
49 / 50 breaths at 8 months, 39 / 40 at 18 months — plus two invariants
worth reading: *an obstetric or newborn emergency is never sent to a plain
BHU*, and *every spoken string is real Sindhi and real Urdu, with no
English*.

### What the browser cannot show you

Two things genuinely need the APK on an Android phone:

- **Offline speech.** The browser's recogniser is Google's *cloud* service.
  Only Android's native engine works with the radio off, and only once the
  Urdu language pack is installed. The web build speaks and listens, but it
  needs a network to do it.
- **The camera reading a MUAC tape** in real light, against a real arm.

On a desktop with no Urdu or Sindhi voice installed, the app speaks the
Sindhi text through whatever default voice exists. The pronunciation is
wrong on purpose: a worker who cannot read gets nothing from silence.

## The problem

Sindh's **LHW Program** — a named programme of the Health Department, Government of Sindh — fields Lady Health Workers who conduct home visits across rural union councils. They screen children for malnutrition and pneumonia, check pregnancies for danger signs, visit newborns, and chase immunisation defaulters.

They do all of it on **paper registers**, in villages with **no mobile signal**, carrying a kit that contains a MUAC tape, a weighing scale, ORS, zinc and amoxicillin — and almost no diagnostic equipment.

Two consequences follow, and this project exists because of them:

1. **Every AI tool needs a server round-trip.** Which means the people who would benefit most are in exactly the places where AI does not work. An app that needs signal is an app that does not exist, here.
2. **Many LHWs cannot read fluently and are not confident with phone interfaces.** A screen full of form fields is not a tool for someone holding a sick baby in one arm.

## What OSCAR does

The agent runs **inside the phone**. The health worker **talks to it**; it **talks back**. No signal, no typing, no reading required.

A visit goes like this:

1. She speaks freely in **Sindhi or Urdu** — *"ٻه سالن جي ڇوڪري آهي، ٻه هفتا کان دست..."*
2. The app files what she said into fields, then **asks the protocol questions she didn't volunteer** — because it is her ninth house of the day and the IMNCI danger-sign branch requires four specific checks.
3. It takes the measurement. **The camera reads the MUAC tape.** For pneumonia, **the phone itself becomes the instrument** — it times sixty seconds while she taps each breath, replacing equipment she has never had.
4. It compares the number against the **published national threshold** and states what to do today — which facility tier, which medicine at which dose, what to say to the mother, when to return.
5. It writes the **evidence record for her Lady Health Supervisor**: every number, the threshold it was checked against, each answer, the named rule, and the saved photo.

All of that completes with the radio off. When signal appears, visits upload on their own.

## The design rule that governs everything

> **A language model never decides a clinical outcome.**

Gemini turns speech into fields and re-reads a photo the phone could not call confidently. That is all it does. Every threshold decision is **deterministic TypeScript in `lib/protocol`**, running offline, with no model in the path.

This is why the app can **show its arithmetic on screen** — measurement, threshold, gap — and why anyone can verify a conclusion by hand in four seconds. When the phone is not confident, it **defers rather than guesses**: the reading is queued, re-read in the cloud later, and pushed back down as a correction.

## Real thresholds, real protocols

Nothing here is invented. Each case cites the programme that owns it.

| Case | Capture | Threshold | Rule |
|---|---|---|---|
| Malnutrition | camera reads MUAC tape | < 11.5 cm severe, 11.5–12.4 moderate | National IMAM guideline → OTP at BHU, reported to NMIS |
| Pneumonia | **phone times 60s, she taps breaths** | ≥ 50/min under 12mo; ≥ 40/min 12–59mo | IMNCI, MNCH Program Sindh |
| Pregnancy | voice questions only, **no device** | any of bleeding / fits / blurred vision = emergency | MNCH Program ANC danger signs |
| Newborn | weight spoken aloud + "cold to touch" | < 2.5 kg low birth weight | PSBI / Essential Newborn Care |
| Immunisation | camera reads handwritten EPI card | national schedule, computed from date of birth | EPI Sindh |

**Referral names the correct tier**, using the Health Department's own three-tier structure — Primary (BHU, dispensary, MCH centre) → Secondary (RHC with **C-EmONC**, DHQ) → Tertiary. An obstetric emergency is never sent to a plain BHU. That specific error is what this app exists to prevent.

> Note on scope: LHWs do **not** carry blood pressure machines — that is Lady Health Visitor and facility-level work. No case in this app assumes equipment outside the real LHW kit.

## Agents

| Agent | Where | Job |
|---|---|---|
| **Listener** | on device | Sindhi/Urdu speech → structured intake fields |
| **Protocol** | on device | decides which questions remain, given what is known |
| **Reader** | on device | reads the MUAC tape, the EPI card; defers when unsure |
| **Decider** | on device | deterministic classification + the visible arithmetic |
| **Narrator** | on device | speaks guidance in order, urgent actions first |
| **Resolver** | cloud | re-reads deferred photos with Gemini, returns a correction |

## Architecture

```
Android APK (Capacitor)          Web (Cloud Run)
        │                              │
        └──────── same Next.js codebase ────────┘
                         │
   ┌─────────────────────┴──────────────────────┐
   │  on device, works with the radio off        │
   │  • native Android STT / TTS (offline pack)  │
   │  • lib/protocol — deterministic, no model   │
   │  • IndexedDB, append-only visits + outbox   │
   │  • service worker app shell                 │
   └─────────────────────┬──────────────────────┘
                         │  when signal appears
   ┌─────────────────────┴──────────────────────┐
   │  Cloud Run + Postgres                       │
   │  • POST /api/sync  (idempotent)             │
   │  • POST /api/resolve (Gemini re-read)       │
   └─────────────────────────────────────────────┘
```

**Sync cannot conflict.** Visits are append-only events, not mutable rows — enforced in code, not by convention. Writing to a completed visit throws. Corrections arrive as new linked records with deterministic ids, so re-applying a cloud resolution is free. The outbox is *derived* state (complete AND unsynced), so there is no dequeue step that could drop a record between "sent" and "confirmed".

## Language

**Sindhi primary, Urdu secondary. There is no English UI anywhere in this app** — not in labels, buttons, headings, empty states or errors. The users are Sindhi- and Urdu-speaking health workers.

One honest constraint: Android ships a reliable `ur-PK` text-to-speech voice, but `sd-PK` is absent on most devices. When no Sindhi voice exists the app **speaks with the Urdu voice while keeping the Sindhi text on screen**. It never falls silent — silence is useless to a worker who cannot read. Recognition listens via `ur-PK` and folds Sindhi letter forms onto their Urdu neighbours before matching.

## Running it

```bash
npm install
npm run dev            # web, http://localhost:3000
```

Android APK:

```bash
npm run android:build  # static export → copy → cap sync
npm run android:open   # then Build → Build APK in Android Studio
```

See **[ANDROID.md](ANDROID.md)** for the APK walkthrough, including how the health worker installs the **Urdu offline speech pack** — the offline voice claim depends on it.

See **[DEPLOY.md](DEPLOY.md)** for Cloud Run + Postgres.

### Environment

```
DATABASE_URL=postgres://...
GEMINI_API_KEY=...
GOOGLE_CLOUD_PROJECT=...
NEXT_PUBLIC_SYNC_BASE_URL=   # the Cloud Run URL, for the Android build
```

The app runs without any of these — it simply stays offline, which is its normal state.

## Layout

```
lib/types.ts        shared contract, every module codes against it
lib/protocol/       deterministic clinical core — no model, ever
lib/voice/          native + web STT/TTS, the conversation driver
lib/store/          IndexedDB, append-only visits, sync client
lib/db/, lib/gemini.ts
app/api/            sync, resolve, health
app/, components/   voice-first UI, 64px targets, sunlight contrast
android/            Capacitor native project
```

## Honest limitations

- On-device speech depends on the Android language pack being installed. The app detects this and tells the worker how to install it.
- Sindhi speech recognition is not available on Android; Sindhi input is recognised through the Urdu recogniser with letter folding. Accept lists will need a pass against real on-device transcripts.
- The camera reader is tuned for the printed MUAC tape and the EPI card. Low light produces a deferred reading rather than a guess.
- This is decision support for a **trained health worker** applying her own programme's protocol. It does not diagnose.

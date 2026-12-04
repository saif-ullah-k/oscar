# Submission pack — DevFest Pakistan 2026 Buildathon

Everything the form asks for, ready to paste. Fill the four `TODO` items once the
credits land.

Deadline: **Friday 4 December 2026, 11:59 PM PKT** · Live judging: Sunday 6 December

---

## 1. Project name

**OSCAR** (Offline Screening & Case Assessment Register)

## 2. Short description (one line)

An offline-first, voice-driven AI health agent that lets a Lady Health Worker in
rural Sindh complete a full child screening with no mobile signal — and proves
every decision against the official threshold.

## 3. Description (paste into the form)

Sindh's Lady Health Worker Program sends health workers door to door to screen
children for malnutrition and pneumonia, check pregnancies for danger signs,
visit newborns and chase immunisation defaulters. They do all of it on paper, in
villages with no mobile signal, carrying a kit of a MUAC tape, a weighing scale
and basic medicines — almost no diagnostic equipment. Many cannot read fluently
and are not confident with phone interfaces.

That makes every existing AI tool useless to them twice over: it needs a server
round-trip they do not have, and a screen-and-keyboard interface they cannot use
while holding a sick baby.

OSCAR puts the agent inside the phone. The worker speaks in Sindhi or Urdu and
the app speaks back — no typing and no reading required. It files what she said,
then asks the protocol questions she did not volunteer, because it is her ninth
house of the day and the IMNCI danger-sign branch requires four specific checks.
It takes the measurement: the camera reads the MUAC tape, and for pneumonia the
phone itself becomes the instrument, timing sixty seconds while she taps each
breath — replacing equipment she has never had. Then it states what to do today:
which facility tier, which medicine at which dose, what to say to the mother,
when to return. Finally it writes the evidence record for her Lady Health
Supervisor: every number, the threshold it was checked against, each answer, the
named rule, and the saved photo.

All of that completes with the radio off. When signal appears, visits upload by
themselves.

The design rule that governs the whole system: **a language model never decides a
clinical outcome.** Gemini turns speech into fields and re-reads a photo the
phone could not call confidently. Every threshold decision is deterministic
TypeScript running offline, with no model in the path — which is why the app can
show its arithmetic on screen and anyone can verify a conclusion by hand. When
the phone is not confident it defers rather than guesses: the reading is queued,
re-read in the cloud, and pushed back down as a correction.

Thresholds are the real published ones (MUAC 11.5 cm; respiratory rate 50/min
under 12 months and 40/min for 12–59 months; newborn 2.5 kg), each citing the
programme that owns it — national IMAM, IMNCI and PSBI under the MNCH Program
Sindh, and EPI Sindh. Referral names the correct tier in the Health Department's
own three-tier structure, so an obstetric emergency is never sent to a plain BHU.
That specific error is what the app exists to prevent, and it is enforced by a
test.

Ships as an installable Android APK and as a web app from one codebase.

## 4. Links

| | |
|---|---|
| GitHub repository | https://github.com/saif-ullah-k/oscar |
| Deployed web app | https://oscar-940600647520.asia-south1.run.app |
| Android APK | `android/app/build/outputs/apk/debug/app-debug.apk` |
| Demo video | `TODO` |

## 5. Google Cloud credits — how they were used

> Attach the redemption screenshot, then paste this.

Credits were used on three services:

1. **Vertex AI (Gemini)** — chosen deliberately over an AI Studio API key.
   Vertex has **no free tier**, so every call bills this project's credits;
   an AI Studio key silently stays on free quota even when billing is linked,
   and would have consumed nothing. It also needs no secret in the container,
   because Cloud Run's service account authenticates itself.
   Model `gemini-3.5-flash-lite`, location `global`. Two jobs only, both
   narrow by design: `structureTranscript` turns a raw Sindhi/Urdu speech
   transcript into structured intake fields, and `resolveReading` re-reads a
   photo of a MUAC tape or EPI card that the on-device reader could not call
   confidently. Gemini is given no field in which to express a clinical
   opinion, its readings are range-checked against a per-case allowlist in
   code, and no user-facing sentence is model-generated.
2. **Cloud Run** — hosts the Next.js server build (`output: "standalone"`,
   containerised, non-root) serving the web app and the sync and resolve
   endpoints.
3. **Cloud SQL for PostgreSQL 16** (`oscar-db`, db-f1-micro, asia-south1) —
   stores synced visits, readings, answers and the guidance log. Cloud Run
   reaches it over the Cloud SQL unix socket, so no database port is exposed.

APIs enabled on the project: `aiplatform`, `generativelanguage`, `run`,
`cloudbuild`, `artifactregistry`, `sqladmin`.

Project ID: `gdp-event-arm4e3`

## 6. Demo video — shot list

Four minutes. Shoot on the phone, screen-recorded, with the APK installed.
**Start in airplane mode** and say so in the first five seconds.

| Time | Shot | What to say |
|---|---|---|
| 0:00–0:20 | Phone in hand, airplane mode visible in the status bar | "A Lady Health Worker in Thatta. No signal, all day. Every AI app is dead here. This one isn't." |
| 0:20–0:50 | Open app. Today's visits, the offline banner | "Everything on screen came from the last time she had signal. Two visits from yesterday still haven't sent. That's normal, not an error." |
| 0:50–1:40 | Tap نئون دورو → malnutrition. **Speak Sindhi into it.** App files the fields, then asks the danger-sign questions aloud | "She's holding a baby — one hand. She talks, it talks back. She never mentioned the danger signs, so the app asks the four the protocol requires." |
| 1:40–2:20 | **MUAC tape on your own arm**, camera reads it | "The most important number in the visit. Read off a printed tape by the phone — not guessed by a model." |
| 2:20–3:00 | Guidance screen. Point at the arithmetic | "11.2 against a threshold of 11.5. The app shows its working, so you can check it yourself in four seconds. And it names *which* facility — an emergency never goes to a plain BHU." |
| 3:00–3:20 | Scroll to the evidence block | "This is the record for her supervisor, who checks her paper register today. Every number, every threshold, the named rule." |
| 3:20–3:50 | **Pneumonia case — the breath counter.** Tap along for a few seconds | "LHWs have no equipment for this. Here the phone *is* the instrument: it holds the clock while she counts." |
| 3:50–4:00 | **Turn airplane mode off.** Outbox drains | "Signal. It uploads itself. She never pressed anything." |

Shoot 3:20–3:50 even if you have to trim elsewhere — the phone-as-instrument
moment is the strongest thing in the project.

## 7. Judging crib sheet

**"How do you know the AI isn't making it up?"**
It can't. Classification is deterministic TypeScript with no model in the path,
running offline. The arithmetic is on screen. Gemini has no field for a clinical
opinion, its readings are range-checked in code, and no user-facing sentence is
model-generated. 47 tests cover every threshold boundary.

**"Do LHWs actually have this equipment?"**
Only what's in the real kit — a MUAC tape and a scale. There is deliberately no
blood-pressure case, because BP is Lady Health Visitor and facility work. The
pneumonia case needs no equipment at all; the phone replaces it.

**"What happens when sync conflicts?"**
It can't. Visits are append-only events, enforced in code — writing to a
completed visit throws. Corrections arrive as new linked records with
deterministic ids. The outbox is derived state, not a queue, so nothing can be
dropped between "sent" and "confirmed". Tested against 500s, garbage responses
and ids that were never sent.

**"Does the voice really work offline?"**
Yes, through Android's native recogniser and TTS, which work offline once the
language pack is installed. The app detects whether it is installed and tells the
worker how to. Honest caveat: Android has no Sindhi voice on most devices, so
Sindhi text is spoken with the Urdu voice rather than falling silent.

**"Is it really an Android app?"**
Yes — Capacitor, 5.2 MB APK, sideloadable. Same codebase deploys as the web app.

**"What's actually left?"**
The amoxicillin weight-band table needs checking against the printed Sindh IMNCI
chart, three Sindhi clinical terms need a native speaker, and Sindhi speech
recognition accept-lists need a pass against real on-device transcripts.

## 8. Pre-submission checklist

- [ ] Credits redeemed; screenshot saved
- [ ] Gemini API key created **with the project selected** (otherwise usage does not count)
- [x] Database provisioned; schema applied (5 tables)
- [x] Deployed to Cloud Run; `/api/health?strict=1` returns 200, database reachable
- [x] `NEXT_PUBLIC_SYNC_BASE_URL` set to the Cloud Run URL; APK rebuilt and verified
- [ ] APK installed on a phone with the **Urdu offline speech pack**
- [ ] Airplane-mode field test passed
- [ ] Demo video recorded
- [x] Repository pushed and public — https://github.com/saif-ullah-k/oscar
- [ ] Form submitted

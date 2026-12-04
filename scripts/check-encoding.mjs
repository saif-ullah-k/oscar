/**
 * Does Sindhi text survive the whole round trip?
 *
 * Posts a visit containing Sindhi to the deployed /api/sync, then reads the
 * row straight out of Postgres and compares byte-for-byte.
 *
 * The payload is built HERE, in a UTF-8 source file, rather than passed on a
 * shell command line — a Windows shell mangles non-ASCII arguments, which
 * produces a false failure that looks exactly like a database bug.
 *
 *   URL=https://... DATABASE_URL=postgres://... node scripts/check-encoding.mjs
 */
import pg from "pg";

const URL_BASE = process.env.URL?.replace(/\/$/, "");
const DB = process.env.DATABASE_URL;
if (!URL_BASE || !DB) {
  console.error("Set URL and DATABASE_URL.");
  process.exit(1);
}

const NAME = "زينب";                 // Sindhi
const TRANSCRIPT = "ٻه سالن جي ڇوڪري آهي، ٻه هفتا کان دست";
const RULE_SD = "قومي IMAM هدايت";
const ID = "11112222-3333-4444-5555-666677778888";

const visit = {
  id: ID,
  kind: "malnutrition",
  household: "HH 0431",
  patientName: NAME,
  ageMonths: 24,
  transcript: TRANSCRIPT,
  intake: {},
  readings: [
    { key: "muac_cm", value: 11.2, unit: "cm", source: "ocr", confidence: 0.97,
      at: "2026-12-04T10:00:00.000Z" },
  ],
  answers: [],
  guidance: {
    severity: "refer",
    title: { sd: "سخت غذائي کوٽ", ur: "شدید غذائی کمی" },
    headline: { sd: "اڄ ئي BHU موڪليو", ur: "آج ہی BHU بھیجیں" },
    actions: [],
    evidence: [{ label: { sd: "ڀاڪر", ur: "بازو" }, value: "11.2 cm", decisive: true }],
    rule: { sd: RULE_SD, ur: "قومی IMAM ہدایت" },
    followUpDays: 7,
  },
  status: "complete",
  lhwId: "LHW/THA/JS/0142",
  startedAt: "2026-12-04T09:55:00.000Z",
  completedAt: "2026-12-04T10:00:00.000Z",
};

const res = await fetch(`${URL_BASE}/api/sync`, {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ lhwId: visit.lhwId, visits: [visit] }),
});
const body = await res.json();
console.log(`POST /api/sync -> ${res.status}, accepted=${JSON.stringify(body.accepted)}`);

const c = new pg.Client({ connectionString: DB, ssl: { rejectUnauthorized: false } });
await c.connect();
const { rows } = await c.query(
  `select patient_name, transcript,
          char_length(patient_name) chars, octet_length(patient_name) bytes
     from visits where id = $1`,
  [ID],
);
await c.end();

if (!rows.length) {
  console.log("no row found — sync did not store it");
  process.exit(1);
}
const r = rows[0];
const ok = r.patient_name === NAME;
console.log(`  stored name : ${JSON.stringify(r.patient_name)}`);
console.log(`  expected    : ${JSON.stringify(NAME)}`);
console.log(`  chars/bytes : ${r.chars}/${r.bytes}  (multibyte: ${r.bytes > r.chars})`);
console.log(`  transcript  : ${r.transcript === TRANSCRIPT ? "matches" : "DIFFERS"}`);
console.log(ok ? "\nPASS — Sindhi survives the round trip." : "\nFAIL — text is being mangled.");
process.exit(ok ? 0 : 1);

/**
 * Apply lib/db/schema.sql to whatever DATABASE_URL points at.
 *
 * Exists because the deploy machine may have no psql and no Docker. The
 * schema is idempotent (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT
 * EXISTS), so running this twice is safe.
 *
 *   DATABASE_URL="postgres://..." node scripts/apply-schema.mjs
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const sqlPath = join(here, "..", "lib", "db", "schema.sql");

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const sql = readFileSync(sqlPath, "utf8");

// Public-IP Cloud SQL presents a cert Node has no root for. The connection is
// still encrypted; we just cannot verify the chain from here. The deployed app
// talks over the Cloud SQL unix socket instead and needs no TLS at all.
const needsTls = !/[?&]host=%2F|[?&]host=\//.test(url);

const client = new pg.Client({
  connectionString: url,
  ssl: needsTls ? { rejectUnauthorized: false } : false,
  connectionTimeoutMillis: 20_000,
});

try {
  await client.connect();
  const { rows: [who] } = await client.query(
    "select current_database() as db, version() as v",
  );
  console.log(`connected: ${who.db} — ${who.v.split(",")[0]}`);

  await client.query(sql);
  console.log("schema applied");

  const { rows: tables } = await client.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' order by table_name`,
  );
  console.log(`tables (${tables.length}): ${tables.map((t) => t.table_name).join(", ")}`);
} catch (err) {
  console.error("FAILED:", err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}

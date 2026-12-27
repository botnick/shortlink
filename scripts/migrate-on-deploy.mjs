// D1 migrations around `wrangler deploy` (see the `deploy` script).
//
//   --before   the database already exists: add new columns and tables BEFORE the
//              new code goes live, so no visitor meets code that expects them first.
//              Migrations only ever add things, so the old code keeps working.
//   (no flag)  after the deploy: a first deploy has just created the database, so
//              this is where it gets its tables. Otherwise there's nothing left to do.
//
// The migrate itself (incl. resolving the auto-provisioned database_id) lives in
// scripts/d1-migrate.mjs, shared with `npm run db:migrate:d1`.
//
// Postgres (DB_DRIVER="postgres") is skipped: a DB firewall locked to Cloudflare IP
// ranges often blocks CI runners, so run `npm run db:migrate` yourself from an
// allowed machine BEFORE deploying (see docs/DEPLOYMENT.md).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

let driver = "d1";
try {
  // The built config is plain JSON (no comments) — read the active driver.
  const cfg = JSON.parse(readFileSync("dist/shortlink/wrangler.json", "utf8"));
  driver = cfg.vars?.DB_DRIVER ?? driver;
} catch {
  // No built config available — assume the D1 default.
}

if (driver !== "d1") {
  console.log(`[migrate] DB_DRIVER=${driver}: skipping D1 migrations.`);
  process.exit(0);
}

const args = process.argv.includes("--before") ? ["--if-exists"] : [];
execFileSync("node", ["scripts/d1-migrate.mjs", ...args], { stdio: "inherit" });

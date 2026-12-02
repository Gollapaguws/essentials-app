#!/usr/bin/env node
/**
 * Refuse to start the API (or finish a deploy) while the database and
 * prisma/schema.prisma disagree.
 *
 * Two checks, both required:
 *
 * 1. `migrate status` — catches pending, failed or rolled-back migrations. An
 *    API built from the new client against the old database 500s every query
 *    that touches a missing column (the Gig Calendar did exactly this on
 *    2026-12-02: `ArtistBooking.orgId` did not exist).
 * 2. `migrate diff` — catches a schema edit that was never written as a
 *    migration, and a migration applied to some databases but not this one.
 *    The database was reconciled on 2026-12-02, so any non-empty diff now is a
 *    real, uncommitted schema change rather than the old `db push` drift.
 *
 * Used by scripts/deploy-vps.sh and by the systemd unit's ExecStartPre, so a
 * manual `systemctl restart essentials-api` is gated the same way.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dbDir = join(root, "packages/db");
const schema = "prisma/schema.prisma";
const prismaBin = join(root, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");

if (!existsSync(prismaBin)) {
  console.error(`\n[check-migrations] FAIL — Prisma CLI not found at ${prismaBin}`);
  console.error("Run `npm install` in the checkout first. The API was NOT started.\n");
  process.exit(1);
}

/**
 * `--from-url` needs the connection string on the command line; Prisma does not
 * read it out of an --env-file for diff. systemd supplies DATABASE_URL through
 * EnvironmentFile, while a manual run falls back to the checkout's .env.
 */
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const file of [join(dbDir, ".env"), join(root, ".env")]) {
    if (!existsSync(file)) continue;
    const line = readFileSync(file, "utf8")
      .split(/\r?\n/)
      .find((entry) => entry.startsWith("DATABASE_URL="));
    if (!line) continue;
    let value = line.slice("DATABASE_URL=".length).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) return value;
  }
  return "";
}

const url = databaseUrl();
if (!url) {
  console.error("\n[check-migrations] FAIL — DATABASE_URL is not set in the environment or .env");
  console.error("The API was NOT started.\n");
  process.exit(1);
}

const env = { ...process.env, DATABASE_URL: url };
const prisma = (args) =>
  spawnSync(prismaBin, args, { cwd: dbDir, encoding: "utf8", env });
const outputOf = (result) => `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();

const status = prisma(["migrate", "status", "--schema", schema]);
if (status.status !== 0) {
  console.error("\n[check-migrations] FAIL — the database is not fully migrated");
  const output = outputOf(status);
  if (output) console.error(output);
  console.error("\nRun `npm run migrate:deploy -w @essentials/db` and fix any failure, then deploy again.");
  console.error("The API was NOT started.\n");
  process.exit(1);
}

const diff = prisma([
  "migrate",
  "diff",
  "--from-url",
  url,
  "--to-schema-datamodel",
  schema,
  "--exit-code",
  "--script",
]);
if (diff.status !== 0) {
  console.error("\n[check-migrations] FAIL — the database and prisma/schema.prisma disagree");
  const output = outputOf(diff);
  if (output) console.error(output);
  console.error("\nThe schema changed without a matching migration. Run `npx prisma migrate dev`");
  console.error("in packages/db, commit the migration, then deploy again.");
  console.error("The API was NOT started.\n");
  process.exit(1);
}

console.log("[check-migrations] all migrations applied; database matches prisma/schema.prisma");

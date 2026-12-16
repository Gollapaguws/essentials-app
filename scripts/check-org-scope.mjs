#!/usr/bin/env node
/**
 * Refuse a customer-owned Prisma model that has no workspace scope helper.
 *
 * `apps/api/src/common/org-scope.ts` is the single place workspace isolation is
 * decided (see docs/decisions/ADR-001-org-scoping.md). A model carrying `orgId`
 * that nothing in that module filters is the bug the module exists to prevent:
 * the next list query against it returns every tenant's rows.
 *
 * A model passes when either:
 *   1. org-scope.ts references it as `Prisma.<Model>WhereInput` or exports a
 *      `<Model>Scope` helper; or
 *   2. it is listed in ALLOWED below with the reason it does not need one.
 *
 * Both directions fail: an uncovered model breaks the build, and an allowlist
 * entry whose model no longer carries `orgId` (renamed, removed, or scoped for
 * real) also breaks it, so the exemption list cannot rot.
 *
 * Usage: node scripts/check-org-scope.mjs [schemaPath]
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = process.argv[2] ?? join(root, "packages/db/prisma/schema.prisma");
const scopePath = join(root, "apps/api/src/common/org-scope.ts");

/**
 * Models with `orgId` that deliberately have no filter in org-scope.ts.
 * Each entry must say why, and is checked every run for staleness.
 */
const ALLOWED = new Map([
  [
    "Membership",
    "workspace membership; read by exact (orgId, userId) in platform.service, never listed across workspaces",
  ],
  ["Subscription", "billing per workspace; read by unique orgId in billing/entitlements"],
  ["UsageCounter", "billing counters; read by unique (orgId, metric) in billing/entitlements"],
  [
    "QuotaOverride",
    "billing per workspace; read by unique (orgId, metric) in billing/entitlements, admin-only writes",
  ],
  [
    "Promotion",
    "reached through its event: promotions.service scopes the event with eventScope() and assertCanManageEvent() before every query",
  ],
  [
    "WorkspaceInvite",
    "invites to a workspace; owner routes read by exact orgId after assertManager, and pendingFor(email) reads only rows addressed to the caller's own verified email",
  ],
  [
    "StreamTarget",
    "platform simulcast infrastructure, not customer data: admin-only routes and the worker, keyed by id",
  ],
]);

const schema = readFileSync(schemaPath, "utf8");
const scope = readFileSync(scopePath, "utf8");

/** Top-level `orgId` only — a nested relation field is not a column. */
function modelsWithOrgId(source) {
  const found = new Set();
  for (const [, name, body] of source.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    if (/^ {2}orgId\s+\S/m.test(body)) found.add(name);
  }
  return found;
}

function isCovered(model) {
  const whereInput = new RegExp(`Prisma\\.${model}WhereInput\\b`);
  const scopeHelper = new RegExp(`\\b${model}Scope\\b`);
  return whereInput.test(scope) || scopeHelper.test(scope);
}

const scoped = modelsWithOrgId(schema);
const problems = [];
const covered = [];
const exempt = [];

for (const model of [...scoped].sort()) {
  if (isCovered(model)) covered.push(model);
  else if (ALLOWED.has(model)) exempt.push(model);
  else problems.push(`${model} has an orgId but org-scope.ts has no Prisma.${model}WhereInput or ${model}Scope helper.`);
}

for (const model of [...ALLOWED.keys()].sort()) {
  if (!scoped.has(model)) {
    problems.push(`${model} is exempted in ALLOWED but no longer has an orgId in schema.prisma. Remove or update the exemption.`);
  }
}

if (problems.length) {
  console.error("\n[check-org-scope] FAIL — workspace scoping is incomplete\n");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error(
    "\nAdd a filtered helper to apps/api/src/common/org-scope.ts and use it at every call site,\n" +
      "or add the model to ALLOWED in scripts/check-org-scope.mjs with the reason it is not customer data.\n" +
      "See docs/decisions/ADR-001-org-scoping.md.\n",
  );
  process.exit(1);
}

console.log(`[check-org-scope] ${scoped.size} models carry orgId`);
console.log(`  scoped:  ${covered.join(", ")}`);
console.log(`  exempt:  ${exempt.join(", ")}`);

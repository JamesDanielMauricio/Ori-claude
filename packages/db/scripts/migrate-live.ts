// Run by the two migrate jobs (.github/workflows/), with DATABASE_URL = the
// job's secret:
//
//   migrate-live.yml, on every push to main (LIVE_DATABASE_URL):
//     pnpm --filter @ori/db db:migrate-live       (this file, no argument: live)
//   migrate-staging.yml, on every push to staging (STAGING_DATABASE_URL):
//     pnpm --filter @ori/db db:migrate-staging    (this file --target=staging)
//
// It checks the target's migration log, runs the new migration files on it,
// and checks they were recorded — see scripts/lib/migrate-live.ts. Exit 0: the
// target has every file. Exit 1: refused or failed, and the target is unchanged.
//
// This file runs its work unconditionally, on purpose: an entry point that
// first checks "was I started directly?" can wrongly answer no, then do
// nothing and exit 0 — letting the job pass without any check (fail open).
// Here, if it starts at all, it checks; if it cannot start, the step fails.
// Nothing imports this file; the tests import scripts/lib/migrate-live.ts.

import { fileURLToPath } from "node:url";

import {
  connectToLive,
  describeDatabaseError,
  migrateTarget,
  readFileHashes,
  readJournal,
  targetFromArguments,
} from "./lib/migrate-live";

// On GitHub, a refusal or failure is also shown at the top of the run's page.
const log = (line: string) =>
  console.log(process.env.GITHUB_ACTIONS === "true" && /^(Refusing|Failed):/.test(line) ? `::error::${line}` : line);

const target = targetFromArguments(process.argv.slice(2));

if ("refused" in target) {
  log(`Refusing: ${target.refused}`);
  process.exitCode = 1;
} else {
  const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
  const journal = readJournal(migrationsFolder);

  migrateTarget({
    target,
    databaseUrl: process.env.DATABASE_URL,
    journal,
    fileHashes: readFileHashes(migrationsFolder, journal),
    connect: (url) => connectToLive(url, migrationsFolder, { label: target.label }),
    log,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.log(`Failed: ${describeDatabaseError(error)}`);
      process.exitCode = 1;
    },
  );
}

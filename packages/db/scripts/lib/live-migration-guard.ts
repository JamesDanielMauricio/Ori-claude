// Decides whether a migrate job may run Drizzle's migrator against a hosted
// Supabase project, and which migration files that run will apply. There are
// two targets, each with its own job (.github/workflows/):
// - live: migrate-live.yml, on every push to main;
// - staging: migrate-staging.yml, on every push to staging.
// Pure: no database, no files — migrate-live.ts (next to this file) feeds it
// the journal, this checkout's file hashes and the target's log.
//
// How Drizzle picks what to run (drizzle-orm's migrator): it reads only the
// LAST row of drizzle.__drizzle_migrations, by created_at, and runs every
// journal entry whose `when` is later. It tells files apart by `when` alone.
// The consequences this guards against:
// - a log that is behind the database (live's stopped at 0033 because 0034+
//   were pasted by hand) makes it re-run files on real data;
// - a file whose `when` is earlier than the last logged one is skipped
//   forever, without a word (two branches merged out of order);
// - two files with the same `when`: only one ever runs;
// - the target having run a file this checkout does not have at that `when`
//   (a reverted pull request, or a renumbered or edited file): a new file
//   that reuses the `when` would be taken as already run.

export const LIVE_PROJECT_REF = "zvzqfjrxknxigddkwlir";

// The staging project ("ori-staging"). Older notes and scripts call it dev:
// target-project.ts exports this same ref as DEV_PROJECT_REF.
export const STAGING_PROJECT_REF = "owjgzyxuldmgvwxnhrom";

// 0106's `when`. Every file up to and including 0106 was applied to live by
// hand, so live's log must record them (scripts/backfill-live-migration-log.sql)
// before Drizzle may decide anything there.
export const BACKFILL_FLOOR_WHEN = 1793307600000;

// 0113's `when`. Until migrate-staging.yml took over (2026-12-20), staging was
// migrated by hand. Its log records 0000–0113, written by `drizzle-kit migrate`
// from two checkouts: a Windows one, whose line endings give the files other
// hashes, and a Mac one. 0114 onwards were pasted into its SQL Editor, which
// records nothing, so the job's first run applies them again (each of them is
// written to be safe to run twice) and records them.
export const STAGING_FLOOR_WHEN = 1796032325627;

export type JournalEntry = { idx: number; when: number; tag: string };

// One row of a target's drizzle.__drizzle_migrations: the file's sha256 as
// Drizzle computed it, and its journal `when` (the created_at column).
export type LoggedRow = { hash: string; when: number };

export type GuardResult = { ok: true; pending: JournalEntry[] } | { ok: false; reason: string };

export type MigrationTargetName = "live" | "staging";

export type MigrationTarget = {
  name: MigrationTargetName;
  // How the job's messages name it.
  label: string;
  // The Supabase project: an address must name exactly this ref.
  ref: string;
  // The GitHub secret that holds the address, and the GitHub environment
  // that holds the secret.
  secretName: string;
  environmentName: string;
  // Rows at or below this `when` were written before the job took over: the
  // log must reach it, and those rows are compared by `when` alone, because
  // their hashes may come from another checkout. Every row above it was
  // written by the job, so it must be this checkout's file, byte for byte.
  floorWhen: number;
  // The refusal when the log does not reach floorWhen.
  belowFloor: string;
};

export const MIGRATION_TARGETS: Readonly<Record<MigrationTargetName, Readonly<MigrationTarget>>> = Object.freeze({
  live: Object.freeze({
    name: "live",
    label: "live",
    ref: LIVE_PROJECT_REF,
    secretName: "LIVE_DATABASE_URL",
    environmentName: "live-database",
    floorWhen: BACKFILL_FLOOR_WHEN,
    belowFloor:
      "Live's migration log does not reach 0106 yet. Run packages/db/scripts/backfill-live-migration-log.sql on live once (SQL Editor), then re-run this job. Without it, every file from 0034 on would run again on real data.",
  }),
  staging: Object.freeze({
    name: "staging",
    label: "staging",
    ref: STAGING_PROJECT_REF,
    secretName: "STAGING_DATABASE_URL",
    environmentName: "staging",
    floorWhen: STAGING_FLOOR_WHEN,
    belowFloor:
      "Staging's migration log does not reach 0113, the last file it recorded before this job took over, so this is not the database the job was set up on (was staging reset or replaced?). Nothing was run. Ask Claude, and never mark a file as applied without running it.",
  }),
});

// SECURITY: only an address that names the target's project in its user name
// (session pooler: postgres.<ref>) or its host (direct: db.<ref>.supabase.co)
// counts as that target. It ALLOWS a job to run against its own project and
// nowhere else. It PROTECTS AGAINST migrating the wrong database because the
// secret holds another project's address (staging's in live's secret, or the
// reverse) — including one that merely mentions the ref somewhere else, such
// as inside the password.
export function isTargetDatabaseUrl(target: MigrationTarget, url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.username === `postgres.${target.ref}` || parsed.hostname === `db.${target.ref}.supabase.co`;
}

export function isLiveDatabaseUrl(url: string): boolean {
  return isTargetDatabaseUrl(MIGRATION_TARGETS.live, url);
}

// The address part of the decision, on its own so the script can refuse
// before it connects anywhere. Null = it is the target's address.
export function targetUrlProblem(target: MigrationTarget, databaseUrl: string | undefined): string | null {
  if (!databaseUrl) {
    return `DATABASE_URL is empty: the ${target.secretName} secret is missing from the ${target.environmentName} environment (GitHub → Settings → Environments → ${target.environmentName}).`;
  }
  if (!isTargetDatabaseUrl(target, databaseUrl)) {
    return `The ${target.secretName} secret is not the ${target.label} project (${target.ref}). Nothing was run. Put ${target.label}'s session pooler address in the secret.`;
  }
  return null;
}

export function liveUrlProblem(databaseUrl: string | undefined): string | null {
  return targetUrlProblem(MIGRATION_TARGETS.live, databaseUrl);
}

// What is wrong with the journal itself, one line per problem: entries must be
// numbered one after another, with distinct tags, and each `when` later than
// the one before. Also run on the real journal by journal-integrity.test.ts,
// so a pull request that breaks this fails its checks before it can merge.
export function journalProblems(journal: JournalEntry[]): string[] {
  const problems: string[] = [];
  const seenTags = new Set<string>();
  journal.forEach((entry, i) => {
    if (seenTags.has(entry.tag)) problems.push(`${entry.tag} appears more than once.`);
    seenTags.add(entry.tag);
    const before = journal[i - 1];
    if (before === undefined) return;
    if (entry.idx !== before.idx + 1) problems.push(`${entry.tag} has idx ${entry.idx}; the entry before it has idx ${before.idx}.`);
    if (!(entry.when > before.when)) {
      problems.push(`${entry.tag}'s "when" (${entry.when}) is not later than ${before.tag}'s (${before.when}).`);
    }
  });
  return problems;
}

export type MigrationLogInput = {
  databaseUrl: string | undefined;
  journal: JournalEntry[];
  // tag → sha256 of that migration file, computed the way Drizzle does.
  fileHashes: Record<string, string>;
  logged: LoggedRow[];
};

export function checkMigrationLog(input: MigrationLogInput & { target: MigrationTarget }): GuardResult {
  const { target } = input;
  const urlProblem = targetUrlProblem(target, input.databaseUrl);
  if (urlProblem) return { ok: false, reason: urlProblem };

  const broken = journalProblems(input.journal);
  if (broken.length > 0) {
    return {
      ok: false,
      reason: `The migration journal (meta/_journal.json) is out of order, so Drizzle would skip a file without a word: ${broken.join(" ")} Nothing was run. Fix it in a new pull request: each new file's "when" is the time it was written.`,
    };
  }

  const loggedWhens = input.logged.map((row) => row.when);
  const lastLogged = loggedWhens.length > 0 ? Math.max(...loggedWhens) : Number.NEGATIVE_INFINITY;
  if (lastLogged < target.floorWhen) {
    return { ok: false, reason: target.belowFloor };
  }

  // Every row the job wrote (all of them above the floor) must be a file of
  // this checkout, byte for byte: same `when`, same hash. Rows at or below the
  // floor were written before the job, from other checkouts (live's came from
  // the one-time backfill and carry dev's hashes; staging's came from a
  // Windows and a Mac checkout), so only their `when` is compared.
  const byWhen = new Map(input.journal.map((entry) => [entry.when, entry]));
  const foreign = input.logged
    .filter((row) => row.when > target.floorWhen)
    .flatMap((row) => {
      const entry = byWhen.get(row.when);
      if (entry === undefined) return [`${target.label} ran a file at "when" ${row.when}, which this checkout's journal does not have`];
      if (input.fileHashes[entry.tag] !== row.hash) {
        return [`${target.label} ran a different file at "when" ${row.when} than this checkout's ${entry.tag}`];
      }
      return [];
    });
  if (foreign.length > 0) {
    return {
      ok: false,
      reason: `${foreign.join("; ")}. Nothing was run. This happens after a migration's pull request is reverted (reverting does not undo a database change), or when a file that already ran on ${target.label} is renumbered or edited. Ask Claude for a new migration file that puts it right.`,
    };
  }

  const logged = new Set(loggedWhens);
  const skipped = input.journal.filter((entry) => entry.when <= lastLogged && !logged.has(entry.when));
  if (skipped.length > 0) {
    return {
      ok: false,
      reason: `These files are older than the last one ${target.label} ran, but ${target.label} never ran them, so Drizzle would skip them for good: ${skipped
        .map((entry) => entry.tag)
        .join(", ")}. Nothing was run. Give each one a "when" in meta/_journal.json later than ${lastLogged} (renumbering it after the newest file is clearest), then merge again.`,
    };
  }

  const pending = input.journal.filter((entry) => entry.when > lastLogged).sort((a, b) => a.when - b.when);
  return { ok: true, pending };
}

export function checkLiveMigrationLog(input: MigrationLogInput): GuardResult {
  return checkMigrationLog({ ...input, target: MIGRATION_TARGETS.live });
}

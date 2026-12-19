import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  BACKFILL_FLOOR_WHEN,
  checkLiveMigrationLog,
  checkMigrationLog,
  isLiveDatabaseUrl,
  isTargetDatabaseUrl,
  LIVE_PROJECT_REF,
  MIGRATION_TARGETS,
  STAGING_FLOOR_WHEN,
  STAGING_PROJECT_REF,
  type JournalEntry,
  type LoggedRow,
} from "./live-migration-guard";
import { DEV_PROJECT_REF } from "./target-project";

// The staging target of the shared guard (the migrate-staging job). The live
// target's own tests are in live-migration-guard.test.ts, unchanged.
const staging = MIGRATION_TARGETS.staging;
const live = MIGRATION_TARGETS.live;

// The real journal, so the entries and cut-offs below are the real ones.
const realJournal = (
  JSON.parse(readFileSync(new URL("../../migrations/meta/_journal.json", import.meta.url), "utf8")) as { entries: JournalEntry[] }
).entries.map(({ idx, when, tag }) => ({ idx, when, tag }));
const entry = (idx: number): JournalEntry => {
  const found = realJournal.find((e) => e.idx === idx);
  if (!found) throw new Error(`no journal entry ${idx}`);
  return found;
};
const between = (first: number, last: number) => realJournal.filter((e) => e.idx >= first && e.idx <= last);

const [m0112, m0113, m0114, m0115] = [entry(112), entry(113), entry(114), entry(115)];

// What this checkout's files hash to (stand-ins for sha256 values).
const fileHashes: Record<string, string> = Object.fromEntries(realJournal.map((e) => [e.tag, `sha-of-${e.tag}`]));
// A row the job writes after running a file of this checkout.
const ran = (e: JournalEntry): LoggedRow => ({ hash: `sha-of-${e.tag}`, when: e.when });
// A row `drizzle-kit migrate` wrote by hand before the job, from a Windows
// checkout: same file, other line endings, so another hash.
const handWritten = (e: JournalEntry): LoggedRow => ({ hash: `windows-sha-of-${e.tag}`, when: e.when });

const STAGING_POOLER_URL = `postgresql://postgres.${STAGING_PROJECT_REF}:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`;
const STAGING_DIRECT_URL = `postgresql://postgres:pw@db.${STAGING_PROJECT_REF}.supabase.co:5432/postgres`;
const LIVE_POOLER_URL = `postgresql://postgres.${LIVE_PROJECT_REF}:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`;
const LIVE_DIRECT_URL = `postgresql://postgres:pw@db.${LIVE_PROJECT_REF}.supabase.co:5432/postgres`;

describe("the staging target", () => {
  it("is the staging project (the one the data scripts call dev), with its own secret and environment", () => {
    expect(staging.ref).toBe("owjgzyxuldmgvwxnhrom");
    expect(staging.ref).toBe(DEV_PROJECT_REF);
    expect(staging.secretName).toBe("STAGING_DATABASE_URL");
    expect(staging.environmentName).toBe("staging");
    expect(Object.isFrozen(MIGRATION_TARGETS) && Object.isFrozen(staging) && Object.isFrozen(live)).toBe(true);
  });

  it("leaves the live target as it was: live's ref, LIVE_DATABASE_URL, live-database, cut-off 0106", () => {
    expect(live.ref).toBe("zvzqfjrxknxigddkwlir");
    expect(live.secretName).toBe("LIVE_DATABASE_URL");
    expect(live.environmentName).toBe("live-database");
    expect(live.floorWhen).toBe(BACKFILL_FLOOR_WHEN);
    expect(BACKFILL_FLOOR_WHEN).toBe(entry(106).when);
  });

  it("has its cut-off at 0113: the last file staging recorded before its job took over", () => {
    expect(STAGING_FLOOR_WHEN).toBe(entry(113).when);
    expect(entry(113).tag).toBe("0113_stock-messages-name-the-family");
    expect(staging.floorWhen).toBe(STAGING_FLOOR_WHEN);
  });
});

describe("isTargetDatabaseUrl, staging", () => {
  it("accepts staging's session pooler address and its direct address", () => {
    expect(isTargetDatabaseUrl(staging, STAGING_POOLER_URL)).toBe(true);
    expect(isTargetDatabaseUrl(staging, STAGING_DIRECT_URL)).toBe(true);
  });

  it("refuses live's addresses — and live still refuses staging's", () => {
    expect(isTargetDatabaseUrl(staging, LIVE_POOLER_URL)).toBe(false);
    expect(isTargetDatabaseUrl(staging, LIVE_DIRECT_URL)).toBe(false);
    expect(isLiveDatabaseUrl(STAGING_POOLER_URL)).toBe(false);
    expect(isLiveDatabaseUrl(STAGING_DIRECT_URL)).toBe(false);
  });

  it("refuses an address whose only mention of the staging ref is the password, a look-alike, or no address at all", () => {
    for (const url of [
      `postgresql://postgres.${LIVE_PROJECT_REF}:${STAGING_PROJECT_REF}@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`,
      `postgresql://postgres.${STAGING_PROJECT_REF}x:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`,
      `postgresql://postgres:pw@db.${STAGING_PROJECT_REF}.supabase.co.example.com:5432/postgres`,
      `postgresql://postgres:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres?user=postgres.${STAGING_PROJECT_REF}`,
      "not a url",
      "",
    ]) {
      expect(isTargetDatabaseUrl(staging, url), url).toBe(false);
    }
  });
});

describe("checkMigrationLog, staging", () => {
  const journal = [m0112, m0113, m0114, m0115];
  // Staging's log as it is when the job takes over: rows up to 0113, written by hand.
  const today = [m0112, m0113].map(handWritten);

  function check(overrides: { databaseUrl?: string | undefined; journal?: JournalEntry[]; logged?: LoggedRow[] }) {
    return checkMigrationLog({
      target: staging,
      databaseUrl: "databaseUrl" in overrides ? overrides.databaseUrl : STAGING_POOLER_URL,
      journal: overrides.journal ?? journal,
      fileHashes,
      logged: overrides.logged ?? today,
    });
  }

  it("refuses when no address was given, naming STAGING_DATABASE_URL and the staging environment", () => {
    for (const databaseUrl of [undefined, ""]) {
      const result = check({ databaseUrl });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toContain("STAGING_DATABASE_URL");
        expect(result.reason).toContain("the staging environment");
        expect(result.reason).not.toContain("LIVE_DATABASE_URL");
      }
    }
  });

  it("refuses live's address: the staging job never migrates live", () => {
    for (const databaseUrl of [LIVE_POOLER_URL, LIVE_DIRECT_URL]) {
      const result = check({ databaseUrl });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("not the staging project");
    }
  });

  it("allows staging's log as it is today (hand-written rows up to 0113) and lists 0114 onwards to run", () => {
    expect(check({})).toEqual({ ok: true, pending: [m0114, m0115] });
  });

  it("refuses a log that does not reach 0113 — a reset or replaced database — and an empty log", () => {
    for (const logged of [[handWritten(m0112)], []]) {
      const result = check({ logged });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("does not reach 0113");
    }
  });

  it("allows a file the job ran before (same when, same hash) and lists the next one", () => {
    expect(check({ logged: [...today, ran(m0114)] })).toEqual({ ok: true, pending: [m0115] });
  });

  it("checks every row above 0113 byte for byte: a different file at a when the job ran is refused", () => {
    const result = check({ logged: [...today, { hash: "an-edited-file", when: m0114.when }] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("staging ran a different file");
      expect(result.reason).toContain(m0114.tag);
    }
  });

  it("refuses a row above 0113 that this checkout does not have (a migration reverted after it ran on staging)", () => {
    const reverted = m0115.when + 1;
    const result = check({ logged: [...today, ran(m0114), { hash: "sha-of-a-reverted-file", when: reverted }] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain(`staging ran a file at "when" ${reverted}`);
      expect(result.reason).toContain("on staging is renumbered or edited");
    }
  });

  it("refuses when a file older than staging's last logged one never ran, and names it", () => {
    const result = check({ logged: [...today, ran(m0115)] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain(m0114.tag);
      expect(result.reason).toContain("older than the last one staging ran");
    }
  });

  it("refuses a journal where two files share a when", () => {
    const twin: JournalEntry = { idx: 116, when: m0115.when, tag: "0116_twin-of-0115" };
    const result = check({ journal: [...journal, twin] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("0116_twin-of-0115");
  });
});

describe("each target keeps its own cut-off", () => {
  // 0105–0113 as staging's log holds them: every row written by hand from the
  // Windows checkout, so no hash matches this checkout's files.
  const journal = between(105, 113);
  const handLog = journal.map(handWritten);

  it("staging compares rows up to 0113 by when alone: nothing to run", () => {
    expect(checkMigrationLog({ target: staging, databaseUrl: STAGING_POOLER_URL, journal, fileHashes, logged: handLog })).toEqual({
      ok: true,
      pending: [],
    });
  });

  it("live compares rows above 0106 byte for byte, as before: the same log is refused there", () => {
    const result = checkLiveMigrationLog({ databaseUrl: LIVE_POOLER_URL, journal, fileHashes, logged: handLog });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(`live ran a different file at "when" ${entry(107).when}`);
  });

  it("checkLiveMigrationLog is the live target, whatever else it is handed", () => {
    const input = { databaseUrl: STAGING_POOLER_URL, journal, fileHashes, logged: handLog, target: staging };
    const result = checkLiveMigrationLog(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("not the live project");
  });
});

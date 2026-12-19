import postgres from "postgres";
import { describe, expect, it } from "vitest";

import {
  isLiveDatabaseUrl,
  isTargetDatabaseUrl,
  LIVE_PROJECT_REF,
  liveUrlProblem,
  MIGRATION_TARGETS,
  STAGING_PROJECT_REF,
  strictAddressProblem,
  targetUrlProblem,
} from "./live-migration-guard";

// Staging's address check (strictAddressProblem): the address must be one that
// Supabase's Connect panel gives for staging, and nothing in it may send the
// connection elsewhere. Live keeps the check it had (user name or host).

const staging = MIGRATION_TARGETS.staging;
const S = STAGING_PROJECT_REF;
const L = LIVE_PROJECT_REF;
const POOLER = "aws-0-ap-northeast-1.pooler.supabase.com";

describe("staging's address check: what it accepts", () => {
  it.each([
    ["the session pooler, as Supabase shows it", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres`],
    ["a pooler in another region", `postgresql://postgres.${S}:pw@aws-1-eu-central-1.pooler.supabase.com:5432/postgres`],
    ["the direct address", `postgresql://postgres:pw@db.${S}.supabase.co:5432/postgres`],
    ["the postgres:// spelling", `postgres://postgres.${S}:pw@${POOLER}:5432/postgres`],
    ["sslmode=require", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?sslmode=require`],
    ["the direct host in capitals", `postgresql://postgres:pw@DB.${S.toUpperCase()}.SUPABASE.CO:5432/postgres`],
    ["a percent-encoded password", `postgresql://postgres.${S}:p%40s%23s%2Fw%3F@${POOLER}:5432/postgres`],
    ["an @ left unencoded in the password", `postgresql://postgres.${S}:p@ss@${POOLER}:5432/postgres`],
  ])("%s", (_name, url) => {
    expect(strictAddressProblem(staging, url)).toBeNull();
    expect(isTargetDatabaseUrl(staging, url)).toBe(true);
    expect(targetUrlProblem(staging, url)).toBeNull();
  });
});

describe("staging's address check: what it refuses, and why", () => {
  it.each([
    // Another project, named in the user name or the host.
    ["live's session pooler", `postgresql://postgres.${L}:pw@${POOLER}:5432/postgres`, "not the staging project's address"],
    ["live's direct address", `postgresql://postgres:pw@db.${L}.supabase.co:5432/postgres`, "not the staging project's address"],
    ["staging's user at live's host", `postgresql://postgres.${S}:pw@db.${L}.supabase.co:5432/postgres`, "not the staging project's address"],
    ["live's user at staging's host", `postgresql://postgres.${L}:pw@db.${S}.supabase.co:5432/postgres`, "not the staging project's address"],
    ["staging's ref only in the password", `postgresql://postgres.${L}:${S}@${POOLER}:5432/postgres`, "not the staging project's address"],
    ["a look-alike pooler host", `postgresql://postgres.${S}:pw@${POOLER}.example.com:5432/postgres`, "not the staging project's address"],
    ["a look-alike direct host", `postgresql://postgres:pw@db.${S}.supabase.co.example.com:5432/postgres`, "not the staging project's address"],
    ["a look-alike user name", `postgresql://postgres.${S}x:pw@${POOLER}:5432/postgres`, "not the staging project's address"],
    ["the ref in capitals in the user name", `postgresql://postgres.${S.toUpperCase()}:pw@${POOLER}:5432/postgres`, "not the staging project's address"],
    ["a host outside Supabase", `postgresql://postgres.${S}:pw@127.0.0.1:5432/postgres`, "not the staging project's address"],
    // Settings after "?" become login settings in postgres.js.
    ["?user= naming live", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?user=postgres.${L}`, "settings after a ?"],
    ["?options=reference= naming live", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?options=reference%3D${L}`, "settings after a ?"],
    ["sslmode plus another setting", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?sslmode=require&user=x`, "settings after a ?"],
    ["sslmode twice", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?sslmode=require&sslmode=require`, "settings after a ?"],
    ["sslmode=disable", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?sslmode=disable`, "settings after a ?"],
    ["sslmode=verify-full, which the job would not honour", `postgresql://postgres.${S}:pw@${POOLER}:5432/postgres?sslmode=verify-full`, "settings after a ?"],
    // More than one host, or a part hidden from the check.
    ["a second host after a comma", `postgresql://postgres.${S}:pw@${POOLER},db.${L}.supabase.co:5432/postgres`, "more than one host"],
    ["a second host after %2C", `postgresql://postgres.${S}:pw@${POOLER}%2Cdb.${L}.supabase.co:5432/postgres`, "more than one host"],
    ["an @ and a comma in the password", `postgresql://postgres.${S}:p@x,db.${L}.supabase.co@${POOLER}:5432/postgres`, "more than one host"],
    ["a # hiding a second host", `postgresql://postgres.${S}:pw@${POOLER}#,db.${L}.supabase.co:5432/postgres`, "has a # in it"],
    // Staging's own project, but not as Supabase shows it.
    ["another database", `postgresql://postgres.${S}:pw@${POOLER}:5432/other`, "database is not postgres"],
    ["no database", `postgresql://postgres.${S}:pw@${POOLER}:5432`, "database is not postgres"],
    ["the transaction pooler's port", `postgresql://postgres.${S}:pw@${POOLER}:6543/postgres`, "port is not 5432"],
    ["no port (postgres.js would take PGPORT)", `postgresql://postgres.${S}:pw@${POOLER}/postgres`, "port is not 5432"],
    ["a % that encodes nothing", `postgresql://postgres.${S}:p%zz@${POOLER}:5432/postgres`, "a % that is not followed"],
    ["an unencoded / in the password", `postgresql://postgres.${S}:p/w@${POOLER}:5432/postgres`, "not a database address"],
    ["another scheme", `https://postgres.${S}:pw@${POOLER}:5432/postgres`, "not a database address"],
    ["a space before it", ` postgresql://postgres.${S}:pw@${POOLER}:5432/postgres`, "not a database address"],
    ["not an address", "not a url", "not a database address"],
  ])("%s", (_name, url, reason) => {
    expect(strictAddressProblem(staging, url)).toContain(reason);
    expect(isTargetDatabaseUrl(staging, url)).toBe(false);
    const message = targetUrlProblem(staging, url) ?? "";
    expect(message.startsWith("The STAGING_DATABASE_URL secret is refused: ")).toBe(true);
    expect(message).toContain(reason);
  });

  it("names the reason, never the address: the job's log is public", () => {
    const secret = "Sekr3t-Pass";
    for (const url of [
      `postgresql://postgres.${L}:${secret}@${POOLER}:5432/postgres`,
      `postgresql://postgres.${S}:${secret}@${POOLER}:5432/postgres?user=postgres.${L}`,
      `postgresql://postgres.${S}:${secret}@${POOLER},db.${L}.supabase.co:5432/postgres`,
      `postgresql://postgres.${S}:${secret}@${POOLER}:6543/postgres`,
      `postgresql://postgres.${S}:${secret}%zz@${POOLER}:5432/postgres`,
    ]) {
      const message = targetUrlProblem(staging, url) ?? "";
      expect(message).toContain("Nothing was run.");
      for (const part of [secret, POOLER, `postgres.${L}`, "6543"]) expect(message).not.toContain(part);
    }
  });
});

// The check is only as good as its agreement with the library that connects:
// every address it accepts must be one postgres.js would take to staging.
describe("what staging's check accepts is what postgres.js connects to", () => {
  const product = (...lists: string[][]): string[][] =>
    lists.reduce<string[][]>((rows, list) => rows.flatMap((row) => list.map((item) => [...row, item])), [[]]);
  const urls = product(
    ["postgresql://", "postgres://", "POSTGRESQL://", "https://"],
    [`postgres.${S}`, `postgres.${L}`, "postgres", `postgres%2E${S}`, `postgres.${S}x`, ""],
    ["pw", "p@ss", "p%40ss", "p,w", `p@x,db.${L}.supabase.co`, "p%zz", "p#w", "p?w", S],
    [POOLER, `db.${S}.supabase.co`, `db.${L}.supabase.co`, `DB.${S.toUpperCase()}.SUPABASE.CO`, `${POOLER},db.${L}.supabase.co`, `${POOLER}%2Cdb.${L}.supabase.co`, "127.0.0.1", `${POOLER}#,db.${L}.supabase.co`],
    [":5432", "", ":6543"],
    ["/postgres", "/other", ""],
    ["", "?sslmode=require", "?sslmode=verify-full", `?user=postgres.${L}`, `?options=reference%3D${L}`, `?database=other`],
  ).map(([scheme, user, password, host, port, path, query]) => `${scheme}${user}:${password}@${host}${port}${path}${query}`);

  it(`holds for all ${urls.length} combinations of user, password, host, port, database and settings`, async () => {
    const accepted = urls.filter((url) => isTargetDatabaseUrl(staging, url));
    // Not vacuous: plenty are accepted, and most are not.
    expect(accepted.length).toBeGreaterThan(50);
    expect(accepted.length).toBeLessThan(urls.length / 10);

    const clients = accepted.map((url) => ({ url, sql: postgres(url, { ssl: "require", max: 1 }) }));
    try {
      for (const { url, sql } of clients) {
        const o = (sql as unknown as { options: Record<string, unknown> }).options;
        const hosts = o.host as string[];
        // What the login says: postgres.js sends its `connection` settings after
        // user and database, so they would win.
        const connection = o.connection as Record<string, unknown>;
        expect(Object.keys(connection), url).toEqual(["application_name"]);
        expect(hosts, url).toHaveLength(1);
        expect(o.port, url).toEqual([5432]);
        expect(o.database, url).toBe("postgres");
        expect(o.path, url).toBe(false);
        const host = (hosts[0] ?? "").toLowerCase();
        const direct = host === `db.${S}.supabase.co` && o.user === "postgres";
        const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) && o.user === `postgres.${S}`;
        expect(direct || pooler, url).toBe(true);
      }
    } finally {
      await Promise.all(clients.map(({ sql }) => sql.end({ timeout: 0 })));
    }
  });
});

describe("live keeps the check it had", () => {
  it("staging is strict and live is not", () => {
    expect(staging.strictAddress).toBe(true);
    expect(MIGRATION_TARGETS.live.strictAddress).toBe(false);
  });

  it("live still accepts any address with live's ref in its user name or host, and words its refusal as before", () => {
    expect(isLiveDatabaseUrl(`postgresql://postgres.${L}:pw@${POOLER}:6543/postgres?sslmode=disable`)).toBe(true);
    expect(isLiveDatabaseUrl(`postgresql://postgres:pw@db.${L}.supabase.co/other`)).toBe(true);
    expect(liveUrlProblem(`postgresql://postgres.${S}:pw@${POOLER}:5432/postgres`)).toBe(
      `The LIVE_DATABASE_URL secret is not the live project (${L}). Nothing was run. Put live's session pooler address in the secret.`,
    );
  });
});

import net from "node:net";

import { describe, expect, it } from "vitest";

import { LIVE_PROJECT_REF, MIGRATION_TARGETS, STAGING_PROJECT_REF, type JournalEntry, type LoggedRow } from "./live-migration-guard";
import { connectToLive, migrateLive, migrateTarget, targetFromArguments, type LiveConnection, type MigrateDeps } from "./migrate-live";

// The migrate-staging job's run: the shared migrateTarget with the staging
// target. Live's runs are tested in migrate-live.test.ts, unchanged.
const staging = MIGRATION_TARGETS.staging;

// Real entries from migrations/meta/_journal.json.
const m0112: JournalEntry = { idx: 112, when: 1795584708616, tag: "0112_phone-country-code-without-plus" };
const m0113: JournalEntry = { idx: 113, when: 1796032325627, tag: "0113_stock-messages-name-the-family" };
const m0114: JournalEntry = { idx: 114, when: 1796062056506, tag: "0114_zero-order-limit-hides-product" };
const m0115: JournalEntry = { idx: 115, when: 1796121182192, tag: "0115_zero-limit-keeps-existing-orders" };
const journal = [m0112, m0113, m0114, m0115];
const fileHashes: Record<string, string> = Object.fromEntries(journal.map((e) => [e.tag, `sha-of-${e.tag}`]));
const ran = (e: JournalEntry): LoggedRow => ({ hash: `sha-of-${e.tag}`, when: e.when });
// Staging's log when the job takes over: rows up to 0113, written by hand from another checkout.
const today: LoggedRow[] = [m0112, m0113].map((e) => ({ hash: `windows-sha-of-${e.tag}`, when: e.when }));

const STAGING_URL = `postgresql://postgres.${STAGING_PROJECT_REF}:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`;
const LIVE_URL = `postgresql://postgres.${LIVE_PROJECT_REF}:pw@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres`;

// A stand-in for a database: a log, and what Drizzle's run appends to it.
function fakeDatabase(options: { log: LoggedRow[]; migrateFails?: unknown; migrateAppends?: LoggedRow[] }) {
  const calls = { connect: 0, migrate: 0, end: 0 };
  let log = [...options.log];
  const connection: LiveConnection = {
    readLog: async () => [...log],
    migrate: async () => {
      calls.migrate++;
      if (options.migrateFails !== undefined) throw options.migrateFails;
      log = [...log, ...(options.migrateAppends ?? [])];
    },
    end: async () => {
      calls.end++;
    },
  };
  const lines: string[] = [];
  const deps = (databaseUrl: string | undefined): MigrateDeps => ({
    databaseUrl,
    journal,
    fileHashes,
    connect: () => {
      calls.connect++;
      return connection;
    },
    log: (line) => lines.push(line),
  });
  return { calls, lines, deps };
}

describe("migrateTarget, staging", () => {
  it("refuses live's address without ever connecting to it", async () => {
    const db = fakeDatabase({ log: today });
    expect(await migrateTarget({ ...db.deps(LIVE_URL), target: staging })).toBe(1);
    expect(db.calls.connect).toBe(0);
    expect(db.lines.join("\n")).toContain("not the staging project");
  });

  it("refuses with no address, naming the staging secret", async () => {
    const db = fakeDatabase({ log: today });
    expect(await migrateTarget({ ...db.deps(undefined), target: staging })).toBe(1);
    expect(db.calls.connect).toBe(0);
    expect(db.lines.join("\n")).toContain("STAGING_DATABASE_URL");
  });

  it("runs the files staging is missing, names staging throughout, and checks they were recorded", async () => {
    const db = fakeDatabase({ log: today, migrateAppends: [ran(m0114), ran(m0115)] });
    expect(await migrateTarget({ ...db.deps(STAGING_URL), target: staging })).toBe(0);
    expect(db.calls.migrate).toBe(1);
    expect(db.lines).toEqual([
      "Staging will now run 2 new migration file(s), in this order:",
      `  ${m0114.tag}`,
      `  ${m0115.tag}`,
      "Done: staging has every migration file.",
    ]);
    expect(db.calls.end).toBe(1);
  });

  it("with nothing new, does not run Drizzle", async () => {
    const db = fakeDatabase({ log: [...today, ran(m0114), ran(m0115)] });
    expect(await migrateTarget({ ...db.deps(STAGING_URL), target: staging })).toBe(0);
    expect(db.calls.migrate).toBe(0);
    expect(db.lines).toEqual(["Staging already has every migration file: nothing new to run."]);
  });

  it("reports a failed run as staging unchanged", async () => {
    const db = fakeDatabase({ log: today, migrateFails: Object.assign(new Error("relation exists"), { code: "42P07" }) });
    expect(await migrateTarget({ ...db.deps(STAGING_URL), target: staging })).toBe(1);
    expect(db.lines.join("\n")).toContain("Staging is unchanged");
    expect(db.calls.end).toBe(1);
  });

  it("fails when Drizzle returned but staging did not record every file", async () => {
    const db = fakeDatabase({ log: today, migrateAppends: [ran(m0114)] });
    expect(await migrateTarget({ ...db.deps(STAGING_URL), target: staging })).toBe(1);
    expect(db.lines.join("\n")).toContain(`staging has not recorded ${m0115.tag}`);
  });

  it("migrateLive always means live, even when it is handed staging's target and address", async () => {
    const db = fakeDatabase({ log: today });
    const handed = { ...db.deps(STAGING_URL), target: staging };
    expect(await migrateLive(handed)).toBe(1);
    expect(db.calls.connect).toBe(0);
    expect(db.lines.join("\n")).toContain("not the live project");
  });
});

describe("targetFromArguments", () => {
  it("is live with no argument, so the live job's command means what it always has", () => {
    expect(targetFromArguments([])).toBe(MIGRATION_TARGETS.live);
  });

  it("is the named target with exactly --target=live or --target=staging", () => {
    expect(targetFromArguments(["--target=live"])).toBe(MIGRATION_TARGETS.live);
    expect(targetFromArguments(["--target=staging"])).toBe(MIGRATION_TARGETS.staging);
  });

  it("refuses anything else rather than guessing", () => {
    for (const args of [
      ["--target=prod"],
      ["--target=STAGING"],
      ["--target=staging "],
      ["--target", "staging"],
      ["--target="],
      ["staging"],
      ["--target=staging", "--target=live"],
      ["--target=live", "--extra"],
    ]) {
      const target = targetFromArguments(args);
      expect("refused" in target, args.join(" ")).toBe(true);
    }
  });
});

describe("connectToLive names the database that did not answer", () => {
  // A server that takes the connection and never says a word.
  async function silentServer() {
    const sockets = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    const close = async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    };
    return { url: `postgresql://postgres.${STAGING_PROJECT_REF}:pw@127.0.0.1:${port}/postgres`, close };
  }

  it.each([
    ["staging's job (label staging)", { label: "staging" }, "staging did not answer within 0.3 seconds"],
    ["live's job (no label)", {}, "live did not answer within 0.3 seconds"],
  ])("%s", async (_name, options, message) => {
    const server = await silentServer();
    const connection = connectToLive(server.url, "unused", { readDeadlineMs: 300, ...options });
    try {
      await expect(connection.readLog()).rejects.toThrow(message);
    } finally {
      await connection.end();
      await server.close();
    }
  });
});

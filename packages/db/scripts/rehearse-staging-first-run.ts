// TEMPORARY: PR #60 only, removed before it merges. Rehearses the
// migrate-staging job's first run on CI's local Supabase stack:
//   1. fingerprints the database as CI's fresh run of every file left it;
//   2. puts it in staging's state of 2026-12-20: the log ends at 0113,
//      0114–0124 are applied (they were pasted on staging), 0125 is not;
//   3. runs the job's own code (migrateTarget with the staging target) on it;
//   4. checks the run applied and recorded 0114–0125, that a second run has
//      nothing to do, and that the database is exactly as the fresh run left it.
// SECURITY: it deletes log rows and drops functions, so it refuses any database
// but CI's local one (127.0.0.1:54322, with CI=true).

import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { MIGRATION_TARGETS, STAGING_FLOOR_WHEN, STAGING_PROJECT_REF } from "./lib/live-migration-guard";
import { migrateTarget, readFileHashes, readJournal, type LiveConnection } from "./lib/migrate-live";

// What must come out of the run exactly as CI's fresh run left it.
export const SCHEMA: Record<string, string> = {
  functions: `select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as key,
      concat_ws(' | ', pg_get_userbyid(p.proowner), coalesce(p.proacl::text, '-'), md5(pg_get_functiondef(p.oid)), md5(coalesce(obj_description(p.oid, 'pg_proc'), ''))) as value
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'audit') and p.prokind in ('f', 'p')`,
  triggers: `select tgrelid::regclass::text || ' ' || tgname as key, concat_ws(' | ', pg_get_triggerdef(oid), tgenabled::text) as value
    from pg_trigger where not tgisinternal`,
  policies: `select schemaname || '.' || tablename || ' ' || policyname as key,
      concat_ws(' | ', permissive, roles::text, cmd, qual, with_check) as value from pg_policies`,
  columns: `select table_schema || '.' || table_name || '.' || column_name as key,
      concat_ws(' | ', data_type, column_default, is_nullable) as value
    from information_schema.columns where table_schema in ('public', 'audit')`,
  indexes: `select schemaname || '.' || indexname as key, indexdef as value from pg_indexes where schemaname in ('public', 'audit')`,
  constraints: `select conrelid::regclass::text || ' ' || conname as key, pg_get_constraintdef(oid) as value
    from pg_constraint where connamespace in ('public'::regnamespace, 'audit'::regnamespace)`,
  tables: `select c.oid::regclass::text as key,
      concat_ws(' | ', pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity, coalesce(c.relacl::text, '-')) as value
    from pg_class c where c.relnamespace in ('public'::regnamespace, 'audit'::regnamespace) and c.relkind in ('r', 'v', 'm', 'p')`,
  schemas: `select nspname as key, pg_get_userbyid(nspowner) || ' | ' || coalesce(nspacl::text, '-') as value
    from pg_namespace where nspname in ('public', 'audit')`,
  roles: `select rolname as key, concat_ws(' | ', rolsuper, rolinherit, rolcreaterole, rolcanlogin, rolbypassrls) as value
    from pg_roles where left(rolname, 4) = 'ori_'`,
  memberships: `select m.roleid::regrole::text || ' > ' || m.member::regrole::text || ' by ' || m.grantor::regrole::text as key,
      concat_ws(' | ', m.admin_option, m.inherit_option, m.set_option) as value
    from pg_auth_members m where left(m.roleid::regrole::text, 4) = 'ori_' or left(m.member::regrole::text, 4) = 'ori_'`,
  log: `select created_at::text as key, hash as value from drizzle.__drizzle_migrations`,
};
export const CRON = `select jobname as key, concat_ws(' | ', schedule, md5(command), active) as value from cron.job`;
// Rows per table, and a digest of their contents, through a function that
// lives only as long as this connection (pg_temp), so it is in no snapshot.
export const DIGEST_FUNCTION = `create or replace function pg_temp.rehearsal_table_digest(t regclass) returns text
language plpgsql as $$
declare result text;
begin
  execute format('select count(*) || '' '' || coalesce(md5(string_agg(x::text, '','' order by x::text)), ''-'') from %s x', t) into result;
  return result;
end;
$$`;
export const DATA = `select c.oid::regclass::text as key, pg_temp.rehearsal_table_digest(c.oid::regclass) as value
  from pg_class c
  where c.relnamespace in ('public'::regnamespace, 'audit'::regnamespace) and c.relkind in ('r', 'p')
    and has_table_privilege(c.oid, 'SELECT')`;

type Snapshot = Record<string, Map<string, string>>;

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL ?? "";
  let local = false;
  try {
    const parsed = new URL(url);
    local = parsed.hostname === "127.0.0.1" && parsed.port === "54322" && process.env.CI === "true";
  } catch {
    local = false;
  }
  if (!local) {
    console.log("::error::Refusing: the rehearsal runs only on CI's local Supabase stack (127.0.0.1:54322).");
    return 1;
  }

  const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
  const journal = readJournal(migrationsFolder);
  const fileHashes = readFileHashes(migrationsFolder, journal);
  const expected = journal.filter((entry) => entry.when > STAGING_FLOOR_WHEN);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  const problems: string[] = [];

  try {
    const hasCron = (await sql`select to_regclass('cron.job') is not null as present`)[0]?.present === true;
    await sql.unsafe(DIGEST_FUNCTION);
    const snapshot = async (): Promise<Snapshot> => {
      const queries: Record<string, string> = { ...SCHEMA, ...(hasCron ? { cron: CRON } : {}), data: DATA };
      const result: Snapshot = {};
      for (const [name, query] of Object.entries(queries)) {
        const rows = await sql.unsafe<{ key: string; value: string | null }[]>(query);
        result[name] = new Map(rows.map((row) => [row.key, row.value ?? ""]));
      }
      return result;
    };
    const probe0125 = async () =>
      (
        await sql`select to_regprocedure('public.outbox_has_recipient(public.notification_outbox)') is not null
          and exists (select 1 from pg_trigger where tgname = 'notification_outbox_skip_without_recipient') as present`
      )[0]?.present === true;

    // 1. The database as CI's fresh run of every file left it.
    const before = await snapshot();
    console.log(`Fresh run: ${before.log?.size} files logged, ${before.functions?.size} functions, ${before.triggers?.size} triggers, ${before.policies?.size} policies.`);

    // 2. Staging's state: log up to 0113; 0114–0124 applied; 0125 not.
    const removed = await sql.begin(async (tx) => {
      const rows = await tx.unsafe(`delete from drizzle.__drizzle_migrations where created_at > ${STAGING_FLOOR_WHEN} returning created_at`);
      await tx.unsafe("drop trigger if exists notification_outbox_skip_without_recipient on public.notification_outbox");
      await tx.unsafe("drop function if exists public.skip_messages_without_recipient()");
      await tx.unsafe("drop function if exists public.outbox_has_recipient(public.notification_outbox)");
      return rows.length;
    });
    if (removed !== expected.length) problems.push(`removed ${removed} log rows, expected ${expected.length}`);
    if (await probe0125()) problems.push("0125's function and trigger are still there after dropping them");
    console.log(`Staging's state: log ends at 0113 (${removed} rows taken out), 0125's function and trigger dropped.`);

    // 3. The job's own run, staging target. The address is staging-shaped so the
    // job's address check passes; connect() ignores it and uses the local stack.
    const connection: LiveConnection = {
      readLog: () =>
        sql<{ hash: string; created_at: string }[]>`select hash, created_at from drizzle.__drizzle_migrations`.then((rows) =>
          rows.map((row) => ({ hash: row.hash, when: Number(row.created_at) })),
        ),
      migrate: () => migrate(drizzle(sql), { migrationsFolder }),
      end: async () => {},
    };
    const run = async () => {
      const lines: string[] = [];
      const code = await migrateTarget({
        target: MIGRATION_TARGETS.staging,
        databaseUrl: `postgresql://postgres.${STAGING_PROJECT_REF}:rehearsal@aws-0-rehearsal.pooler.supabase.com:5432/postgres`,
        journal,
        fileHashes,
        connect: () => connection,
        log: (line) => {
          lines.push(line);
          console.log(`  | ${line}`);
        },
      });
      return { code, lines };
    };

    console.log("First run of the job:");
    const first = await run();
    const wanted = [
      `Staging will now run ${expected.length} new migration file(s), in this order:`,
      ...expected.map((entry) => `  ${entry.tag}`),
      "Done: staging has every migration file.",
    ];
    if (first.code !== 0) problems.push(`the first run exited ${first.code}`);
    if (JSON.stringify(first.lines) !== JSON.stringify(wanted)) problems.push("the first run's lines are not the expected ones");
    if (!(await probe0125())) problems.push("0125's function and trigger are missing after the run");

    console.log("Second run of the job:");
    const second = await run();
    if (second.code !== 0 || second.lines.join("\n") !== "Staging already has every migration file: nothing new to run.") {
      problems.push("the second run did not say there was nothing new to run");
    }

    // 4. Exactly as the fresh run left it.
    const after = await snapshot();
    let schemaDiffers = false;
    for (const [name, map] of Object.entries(before)) {
      const other = after[name] ?? new Map<string, string>();
      const keys = new Set([...map.keys(), ...other.keys()]);
      const differing = [...keys].filter((key) => map.get(key) !== other.get(key));
      if (name === "data") {
        const counts = differing.filter((key) => map.get(key)?.split(" ")[0] !== other.get(key)?.split(" ")[0]);
        if (counts.length > 0) problems.push(`row counts differ in: ${counts.join(", ")}`);
        const contents = differing.filter((key) => !counts.includes(key));
        console.log(contents.length > 0 ? `Note: same rows, different contents in: ${contents.join(", ")}` : "Data: every table has the same rows as before.");
      } else if (differing.length > 0) {
        schemaDiffers = true;
        problems.push(`${name} differ (${differing.length}): ${differing.slice(0, 10).join("; ")}`);
      }
    }
    if (!schemaDiffers) console.log(`Schema: identical to the fresh run (${Object.keys(before).length - 1} kinds of object compared).`);
  } finally {
    await sql.end({ timeout: 5 });
  }

  for (const problem of problems) console.log(`::error::Rehearsal: ${problem}`);
  console.log(problems.length === 0 ? "Rehearsal passed: staging's first run applies 0114–0125 cleanly." : `Rehearsal FAILED (${problems.length}).`);
  return problems.length === 0 ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.log(`::error::Rehearsal crashed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);

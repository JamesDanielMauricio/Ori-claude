# Shipping database changes

How a change reaches **staging** and then **live**. There are two Supabase
projects: staging (`owjgzyxuldmgvwxnhrom`, "ori-staging", made-up data; older
notes and scripts call it dev) and live (`zvzqfjrxknxigddkwlir`, the real
business).

## Branches (since 2026-12-20)

- **`staging`** is the repository's default branch. Every piece of work is a
  branch cut from `staging`, and goes back into it by pull request.
- **`main`** is live. Going live is a pull request from `staging` into `main`.
- Both are protected (Settings → Rules → Rulesets, "protect staging" and
  "protect main"): changes only by pull request, with a green `ci` check; no
  force-push, no deletion. Into `main`, only merge commits: a squash or rebase
  would give `main` commits that `staging` doesn't have, and the next release
  would conflict.
- A release takes everything on `staging`, so `staging` must always be fit to
  go live. Work that isn't ready waits in its branch, or ships hidden
  (docs/HIDDEN_FEATURES.md).

## The routine

1. **A new numbered file.** Every structure change is a new file in
   `packages/db/migrations`, plus its entry in `meta/_journal.json`.
   - The entry's `when` is the time the file was written, in milliseconds
     (what `Date.now()` gives). Two pull requests then never pick the same one.
   - A file that has already run anywhere is never edited: a fix is another
     new file.
2. **Staging, automatically.** Merge the pull request into `staging`. The
   `migrate-staging` job (`.github/workflows/migrate-staging.yml`) runs the
   same script as live's job, with `--target=staging`:
   - it checks staging's migration log against the merged files;
   - runs the new ones on staging, over an encrypted connection;
   - checks that staging recorded each of them.

   Vercel builds the staging site from the same merge:
   https://ori-claude-web-git-staging-jamesdanielmauricio-2111s-projects.vercel.app.
   It does not wait for the job, so the site can be up a minute before its
   migration has finished. Try the change there.
3. **Live, automatically.** Open a pull request from `staging` into `main` and
   merge it (a merge commit). The `migrate-live` job
   (`.github/workflows/migrate-live.yml`) runs
   `packages/db/scripts/migrate-live.ts`, which:
   - checks live's migration log against the merged files;
   - runs the new ones on live, over an encrypted connection;
   - checks that live recorded each of them.

   Vercel serves the new website only after that job has passed.

Merging into `main` is going live, so merge when it's a good moment for live —
not while customers are ordering.

**Never paste a migration file into either project's SQL Editor.** Pasting
writes nothing to Drizzle's log, so the job would run that file again. If it
ever happens, tell Claude before the next merge. (Until 2026-12-20 staging was
migrated by hand and 0114–0125 had been pasted there: the first
`migrate-staging` run applied them again, which each of them allows, and
recorded them.)

**Never revert a merged migration.** Reverting a pull request does not undo a
database change, and the job then refuses: the database has run a file the
branch no longer has. Fix it with a new file instead. This holds for `staging`
too: once a migration's pull request is merged there, it has run on staging.

**Still by hand:**
- fixes to real records: one-off SQL that is not a migration, which Claude
  labels "live only";
- deploying the edge functions (`whatsapp-dispatch`, `whatsapp-groups`), on
  each project;
- only if the trading-day audit (migration 0121) ever stops a save: turn it
  off with `packages/db/scripts/trading-day-audit-off.sql` (history is kept)
  and back on with `trading-day-audit-on.sql`, then tell Claude. Its read-only
  checks are in `trading-day-audit-checks.sql`.

## How each job decides

Both jobs run one script (`packages/db/scripts/migrate-live.ts`; staging's
with `--target=staging`). Each target has its project, its secret and its
GitHub environment (`MIGRATION_TARGETS` in
`packages/db/scripts/lib/live-migration-guard.ts`):

| | live | staging |
|---|---|---|
| Runs on | every push to `main` | every push to `staging` |
| Secret | `LIVE_DATABASE_URL` | `STAGING_DATABASE_URL` |
| GitHub environment | `live-database` | `staging` (only the `staging` branch may use it) |
| Rows written before the job | up to 0106 (the one-time backfill) | up to 0113 (`drizzle-kit migrate` by hand) |

- The address must name the target's project, in its user name
  (`postgres.<ref>`, the session pooler) or its host (`db.<ref>.supabase.co`).
  Any other address is refused before anything connects to it.
- Rows written before the job took over must be in the log, and are compared
  by `when` alone: they came from other checkouts, whose line endings give the
  same files other hashes. Every later row was written by the job, so it must
  be this checkout's file, byte for byte.

## One-time setup

### Live (done 2026-11-18), in this order

1. **Fix live's migration log.** In the Supabase dashboard, open the live
   project → SQL Editor → New query, paste the whole of
   `packages/db/scripts/backfill-live-migration-log.sql`, and Run. Tell Claude,
   who checks it read-only.
2. **Give GitHub the live address.** On GitHub: the repository → Settings →
   Environments → New environment, named `live-database`.
   - Leave *Deployment branches and tags* as it is: no branch limit (James's
     choice, 2026-11-18; only collaborators can push branches).
   - Add no required reviewers: no Approve click.
   - Under *Environment secrets*, add `LIVE_DATABASE_URL`. Its value is live's
     session pooler address, the same as the `DATABASE_URL` line in
     `.env.prod.local`. Paste it exactly as it is there: inside an address, the
     password's `%` codes are correct.
3. **Merge the setup pull request.** This is the first run. With nothing new to
   run, the job should go green and print "Live already has every migration
   file: nothing new to run."
4. **Make Vercel wait for it.** In Vercel: the project → Settings → Build and
   Deployment → Deployment Checks → Add Checks → GitHub → *Select checks to
   add* → choose `migrate-live`. (Not *Send workflow updates to Vercel*: that
   one needs a change to the job.)
   - Vercel also needs *Auto-assign Custom Production Domains* to be on. That
     is its default: Settings → Environments → click *Production* → *Branch
     Tracking*.
   - If there is no *Deployment Checks* section on your plan, tell Claude:
     there is a fallback.
5. **Make merging wait for the checks.** On GitHub: the repository → Settings →
   Rules → Rulesets → the `main` ruleset → turn on *Require status checks to
   pass* → add `ci`. With no Approve click, these checks stop a broken file
   before it reaches live. They also stop a journal that would make Drizzle
   skip a file.
6. **Check once that Vercel really waits.** Vercel's documentation speaks of
   holding *custom* domains, and the live site is on `ori-claude-web.vercel.app`.
   On the next merge, open the new deployment in Vercel: its page should list
   `migrate-live` under its checks and say it was promoted only after the check
   passed. Then tell Claude, who confirms which version the live site is
   serving. If the new site went live without waiting for the check, tell
   Claude: the fallback makes GitHub start the deployment itself, after the
   database is done. (Seen working: main's deployments show "Waiting for
   checks to complete" until `migrate-live` passes.)

### Staging (2026-12-20)

1. **The branch.** `preview` was renamed `staging` with GitHub's rename (so it
   kept the work that wasn't on `main` yet) and made the default branch.
2. **The environment.** Settings → Environments → `staging`:
   - *Deployment branches and tags*: only the `staging` branch.
   - Under *Environment secrets*, `STAGING_DATABASE_URL`: staging's session
     pooler address (Supabase → ori-staging → Connect → Session pooler), with
     its password, exactly like `LIVE_DATABASE_URL`.
3. **The rulesets.** "protect staging" (pull request + `ci`, no force-push or
   deletion) and "protect main" (the same, and merge commits only).
4. **Vercel: nothing to do.** It builds every branch with its Preview
   settings, which point at staging; `staging` is one more branch.
5. **The first run.** Merging the setup pull request into `staging` runs the
   job for the first time. Staging's log ends at 0113 (checked read-only on
   2026-12-20), so that run applies 0114–0125, all of them pasted there by hand
   before except 0125, and records them.

## When a migrate job is red

- **Nothing changed.** The checks refuse before anything runs, and Drizzle runs
  all new files in one transaction, so a failing file undoes the whole run.
  For live, Vercel keeps serving the previous site. For staging, Vercel doesn't
  wait, so the staging site may already be running the new code against the
  old database until it's fixed.
- **Why:** GitHub emails you. Open the run (Actions → Migrate live, or Migrate
  staging) and the red step.
  - A refusal starts with `Refusing:` and says what to do.
  - A file that failed starts with `Failed:`. It shows only the error code, its
    message, and the table, column and constraint involved. The log is public,
    so the database's own detail lines are never printed, because they can
    quote customers' data.
- **Fix it in a new pull request**, never by hand on the database. Merging it
  runs the job again. To retry unchanged (e.g. after fixing the secret), use
  *Re-run jobs* on the run's page.
- **Never use Vercel's "Force Promote"** on a held live deployment: it would
  serve the new site against the old database.

## How a file could be skipped without a word

Drizzle tells migration files apart only by their `when`, and runs a file only
if its `when` is later than the last file the database ran. So a file would be
skipped for good, without a word, if:

- its `when` is **earlier** than one the database already ran (two pull
  requests, merged in the other order);
- its `when` is **the same** as another file's;
- the database already ran **a different file at that `when`** — a merged
  migration whose pull request was then reverted (reverting does not undo a
  database change), or a file that was renumbered or edited after it ran.

The `ci` check stops the first two before a merge: a test reads the real journal.
Both migrate jobs stop all three before running anything, and name the file.
The fix is always a new pull request that gives the file a new, current `when`,
or a new migration that puts the database right.

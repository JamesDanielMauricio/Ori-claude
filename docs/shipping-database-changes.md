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
  force-push, no deletion.
- Into `main`, also a green `migrate-staging` check: only a commit that has
  been on `staging`, with its migrations run there, can go live. So a red
  staging job holds every release until it's fixed.
- Into `main`, only merge commits: a squash or rebase would give `main`
  commits that `staging` doesn't have, and the next release would conflict.
- A release takes everything on `staging`, so `staging` must always be fit to
  go live. Work that isn't ready waits in its branch, or ships hidden
  (docs/HIDDEN_FEATURES.md).
- There is no shortcut to live: an urgent fix goes through `staging` like
  everything else (two `ci` runs, about half an hour).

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

**Only the two jobs migrate staging and live.** Never paste a migration file
into either project's SQL Editor, and never point `pnpm db:migrate` or
`drizzle-kit` (`migrate`, `push`) at either of them.
- Pasting writes nothing to Drizzle's log, so the job would run that file
  again.
- Running Drizzle by hand writes the log from your own checkout. A file that
  differs from the merged one (an unmerged branch, or other line endings) is
  recorded under another fingerprint, and the job then refuses that database
  until its log is repaired.
- Some older migration files say to run them on dev (staging) by hand first.
  That predates the jobs: don't. Don't edit those files either: a file that
  has run is never edited.

If either ever happens, tell Claude before the next merge. (Until 2026-12-20
staging was migrated by hand. Its log stopped at 0113: 0114–0124 had been
pasted into its SQL Editor, and 0125 had never run there. So the first
`migrate-staging` run applies 0114–0125: the pasted files again, which each of
them allows, and 0125 for the first time.)

**Never revert a merged migration.** Reverting a pull request does not undo a
database change, and the job then refuses: the database has run a file the
branch no longer has. A new file does not clear that refusal. Put the exact
file back first (same name, same `when`, same bytes: revert the revert), then
fix forward with a new file. This holds for `staging` too: once a migration's
pull request is merged there, it has run on staging.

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

- The address must name the target's project. Any other address is refused
  before anything connects to it.
  - Live's job checks the user name (`postgres.<ref>`, the session pooler) or
    the host (`db.<ref>.supabase.co`), as it has since 2026-11-18.
  - Staging's job is stricter. The address must be one Supabase shows for
    staging (session pooler or direct, `:5432` written out, database
    `postgres`), with nothing after a `?` but `sslmode=require`, a single
    host, and no part that names another project. Without that, a setting
    such as `?user=` or a second host could send the connection somewhere
    else.
- Rows written before the job took over must be in the log, and are compared
  by `when` alone: they came from other checkouts, whose line endings give the
  same files other hashes. Every later row was written by the job, so it must
  be this checkout's file, byte for byte. (Since 2026-12-20, `.gitattributes`
  keeps migration files' line endings the same in every checkout. A clone made
  before that keeps its old line endings until the files are checked out
  again: delete `packages/db/migrations/*.sql`, then
  `git checkout -- packages/db/migrations`.)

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
   deletion) and "protect main" (the same, plus `migrate-staging`, and merge
   commits only).
4. **Vercel: nothing to do.** It builds every branch with its Preview
   settings, which point at staging; `staging` is one more branch.
5. **The first run.** Merging the setup pull request into `staging` runs the
   job for the first time. Staging's log ended at 0113 (checked read-only on
   2026-12-20), so that run applies 0114–0125 in one go and records them:
   0114–0124 for the second time (they had been pasted), 0125 for the first.
   Before the merge, it was rehearsed in `ci` on the setup pull request: on a
   local Supabase stack whose migration log was cut back to 0113, with 0125's
   function and trigger removed. That shows the files run cleanly a second
   time; it can't show staging's own data, owners or Vault, so those were
   checked read-only on staging itself.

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
  runs the job again. One exception: a Vault secret that a migration asks for
  by name (0124 refuses to run without `project_url` where the WhatsApp
  schedule's key is stored) is set by hand in that project's SQL Editor,
  because no migration file ever holds a secret. To retry unchanged (e.g. after fixing the secret), use
  *Re-run jobs* on the page of that job's **latest** run. An older run checks
  out older files: once a newer run has applied newer ones, it refuses, naming
  files it doesn't know.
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
The fix for the first two is a new pull request that gives the file a new,
current `when`. For the third, put the exact file back first (see "Never
revert a merged migration"), then fix forward.

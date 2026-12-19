import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// The entry point as the migrate-staging job starts it (db:migrate-staging =
// scripts/migrate-live.ts --target=staging). Like the live job's (see
// migrate-live.test.ts), it must never fail open: every refusal is exit 1.
const packageDir = fileURLToPath(new URL("..", import.meta.url));
const entryPath = fileURLToPath(new URL("./migrate-live.ts", import.meta.url));

function startEntry(args: string[], databaseUrl?: string) {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.GITHUB_ACTIONS;
  if (databaseUrl !== undefined) env.DATABASE_URL = databaseUrl;
  return spawnSync(process.execPath, ["--import", "tsx", entryPath, ...args], { cwd: packageDir, env, encoding: "utf8", timeout: 60_000 });
}

describe("scripts/migrate-live.ts --target=staging", () => {
  it("refuses with exit 1 when there is no address, naming STAGING_DATABASE_URL", () => {
    const result = startEntry(["--target=staging"]);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain("STAGING_DATABASE_URL");
  }, 120_000);

  it("refuses live's address with exit 1, before connecting", () => {
    // A live-shaped address pointing at a closed local port: refused on its
    // name alone, so nothing is ever sent anywhere.
    const result = startEntry(["--target=staging"], "postgresql://postgres.zvzqfjrxknxigddkwlir:not-a-password@127.0.0.1:9/postgres");
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain("not the staging project");
  }, 120_000);

  it("refuses an unknown target with exit 1", () => {
    const result = startEntry(["--target=prod"]);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain("unknown arguments");
  }, 120_000);
});

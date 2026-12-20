import { strict as assert } from "node:assert";
import { unlink, mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";

test("store recovers runs, steps, and issues without duplicates", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nightwatch-recovery-"));
  const databasePath = join(directory, "recovery.db");
  process.env.DB_PATH = databasePath;

  try {
    const store = await import("../dist/store.js");
    const runId = "recovery-run";

    store.initRun(runId);
    const database = new DatabaseSync(databasePath);
    try {
      const run = database.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId) as Record<string, unknown> | undefined;
      assert.equal(run?.run_id, runId);
      assert.equal(run?.status, "running");
    } finally {
      database.close();
    }

    store.markStepInFlight(runId, "fetch_issues");
    store.markStepInFlight(runId, "fetch_issues");
    const inFlight = store.getStep(runId, "fetch_issues");
    assert.equal(inFlight?.status, "in_flight");
    assert.equal(inFlight?.attempts, 2);

    store.markStepCompleted(runId, "fetch_issues", { issues: ["ISSUE-1"] });
    const completed = store.getStep(runId, "fetch_issues");
    assert.equal(completed?.status, "completed");
    assert.equal(completed?.output_json, JSON.stringify({ issues: ["ISSUE-1"] }));
    assert.deepEqual(JSON.parse(completed?.output_json as string), { issues: ["ISSUE-1"] });

    store.upsertIssue("ISSUE-1", "nightwatch/fix-ISSUE-1", "https://example.test/pr/1", "PR_OPENED");
    store.upsertIssue("ISSUE-1", "nightwatch/fix-ISSUE-1", "https://example.test/pr/2", "FIXED");
    const issue = store.getIssue("ISSUE-1");
    assert.equal(issue?.issue_key, "ISSUE-1");
    assert.equal(issue?.status, "FIXED");
    assert.equal(issue?.pr_url, "https://example.test/pr/2");

    const verificationDatabase = new DatabaseSync(databasePath);
    try {
      const count = verificationDatabase.prepare("SELECT COUNT(*) AS count FROM issues WHERE issue_key = ?").get("ISSUE-1") as { count: number };
      assert.equal(count.count, 1);
    } finally {
      verificationDatabase.close();
    }
  } finally {
    await unlink(databasePath).catch(() => undefined);
    await unlink(`${databasePath}-wal`).catch(() => undefined);
    await unlink(`${databasePath}-shm`).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});

import { DatabaseSync } from "node:sqlite";

import { config } from "./config.js";

let database: DatabaseSync | undefined;

const db = (): DatabaseSync => {
  database ??= new DatabaseSync(config.DB_PATH);
  database.exec("PRAGMA journal_mode = WAL;");
  return database;
};

export function initRun(
  runId: string,
  startedAt: string = new Date().toISOString(),
): void {
  db()
    .prepare(
      `INSERT INTO runs (run_id, started_at, status, llm_calls, tirion_calls)
       VALUES (?, ?, 'running', 0, 0)`,
    )
    .run(runId, startedAt);
}

export function getStep(
  runId: string,
  stepId: string,
): Record<string, unknown> | undefined {
  return db()
    .prepare("SELECT * FROM steps WHERE run_id = ? AND step_id = ?")
    .get(runId, stepId) as Record<string, unknown> | undefined;
}

export function markStepInFlight(runId: string, stepId: string): void {
  const now = new Date().toISOString();
  db()
    .prepare(
      `INSERT INTO steps (run_id, step_id, status, output_json, attempts, updated_at)
       VALUES (?, ?, 'in_flight', NULL, 1, ?)
       ON CONFLICT(run_id, step_id) DO UPDATE SET
         status = 'in_flight', attempts = attempts + 1, updated_at = excluded.updated_at`,
    )
    .run(runId, stepId, now);
}

export function markStepCompleted(
  runId: string,
  stepId: string,
  output: unknown,
): void {
  db()
    .prepare(
      `UPDATE steps
       SET status = 'completed', output_json = ?, updated_at = ?
       WHERE run_id = ? AND step_id = ?`,
    )
    .run(JSON.stringify(output), new Date().toISOString(), runId, stepId);
}

export function markStepFailed(
  runId: string,
  stepId: string,
  output: unknown,
): void {
  db()
    .prepare(
      `UPDATE steps
       SET status = 'failed', output_json = ?, updated_at = ?
       WHERE run_id = ? AND step_id = ?`,
    )
    .run(JSON.stringify(output), new Date().toISOString(), runId, stepId);
}

export function incrementCounter(
  runId: string,
  counter: "llm_calls" | "tirion_calls",
): void {
  if (counter !== "llm_calls" && counter !== "tirion_calls") {
    throw new Error(`Unsupported counter: ${counter}`);
  }

  db()
    .prepare(`UPDATE runs SET ${counter} = ${counter} + 1 WHERE run_id = ?`)
    .run(runId);
}

export function getIssue(
  issueKey: string,
): Record<string, unknown> | undefined {
  return db()
    .prepare("SELECT * FROM issues WHERE issue_key = ?")
    .get(issueKey) as Record<string, unknown> | undefined;
}

export function upsertIssue(
  issueKey: string,
  branchName: string,
  prUrl: string | null,
  status: string,
): void {
  db()
    .prepare(
      `INSERT INTO issues (issue_key, branch_name, pr_url, status, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(issue_key) DO UPDATE SET
         branch_name = excluded.branch_name,
         pr_url = excluded.pr_url,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    )
    .run(issueKey, branchName, prUrl, status, new Date().toISOString());
}

export function checkpointAndClose(): void {
  if (!database) {
    return;
  }

  database.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  database.close();
  database = undefined;
}

const initializeSchema = (): void => {
  db().exec(`
    CREATE TABLE IF NOT EXISTS runs (
      run_id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      status TEXT NOT NULL,
      llm_calls INTEGER NOT NULL DEFAULT 0,
      tirion_calls INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS steps (
      run_id TEXT NOT NULL,
      step_id TEXT NOT NULL,
      status TEXT NOT NULL,
      output_json TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (run_id, step_id)
    );
    CREATE TABLE IF NOT EXISTS issues (
      issue_key TEXT PRIMARY KEY,
      branch_name TEXT NOT NULL,
      pr_url TEXT,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
};

initializeSchema();

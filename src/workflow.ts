import { execFileSync } from "node:child_process";
import { appendFile, readFile, writeFile } from "node:fs/promises";

import { runAgent } from "@future-agi/omega-core";

import { config } from "./config.js";
import { appendLog } from "./logger.js";
import {
  getIssue,
  getStep,
  incrementCounter,
  markStepCompleted,
  markStepFailed,
  markStepInFlight,
  upsertIssue,
} from "./store.js";
import { fetchOpenIssues, type SonarIssue } from "./sonar.js";
import { runTirionFix, type TirionResult } from "./tirion.js";

const STEP_IDS = [
  "fetch_issues",
  "select_issue",
  "prepare_branch",
  "apply_fix",
  "verify_fix",
  "open_pr",
  "write_report",
] as const;

type StepId = (typeof STEP_IDS)[number];

type StepRecord = Record<string, unknown>;

type WorkflowContext = {
  issues: SonarIssue[];
  selectedIssue: SonarIssue | null;
  brief: string | null;
  branchName: string | null;
  fix: TirionResult | null;
  verify: { ok: boolean; changedFiles: string[]; protectedFiles: string[] } | null;
  llmCalls: number;
  tirionCalls: number;
};

const emptyContext = (): WorkflowContext => ({
  issues: [],
  selectedIssue: null,
  brief: null,
  branchName: null,
  fix: null,
  verify: null,
  llmCalls: 0,
  tirionCalls: 0,
});

const storedOutput = (step: StepRecord): unknown => {
  const output = step.output_json;
  if (typeof output !== "string" || output.length === 0) {
    return null;
  }

  try {
    return JSON.parse(output) as unknown;
  } catch {
    return output;
  }
};

const logTransition = async (
  runId: string,
  stepId: string,
  status: string,
  data: Record<string, unknown> = {},
): Promise<void> => {
  await appendLog("workflow_step", { runId, stepId, status, ...data });
};

const issueFromUnknown = (value: unknown): SonarIssue | null => {
  if (!value || typeof value !== "object") {
    return null;
  }

  const issue = value as Partial<SonarIssue>;
  return typeof issue.key === "string" &&
    typeof issue.rule === "string" &&
    typeof issue.message === "string" &&
    typeof issue.component === "string" &&
    typeof issue.effortMin === "number"
    ? {
        key: issue.key,
        rule: issue.rule,
        message: issue.message,
        component: issue.component,
        line: typeof issue.line === "number" ? issue.line : null,
        effortMin: issue.effortMin,
      }
    : null;
};

const issueListFromUnknown = (value: unknown): SonarIssue[] => {
  if (!value || typeof value !== "object") {
    return [];
  }

  const issues = (value as { issues?: unknown }).issues;
  return Array.isArray(issues)
    ? issues.map(issueFromUnknown).filter((issue): issue is SonarIssue => issue !== null)
    : [];
};

const issueFromStep = (value: unknown): SonarIssue | null => {
  if (!value || typeof value !== "object") {
    return null;
  }

  return issueFromUnknown((value as { issue?: unknown }).issue);
};

const branchNameFor = (key: string): string =>
  `nightwatch/fix-${key.replace(/[^A-Za-z0-9._/-]+/g, "-").replace(/^[-/]+|[-/]+$/g, "")}`;

const guardrailInstruction = `Only modify files under ${config.TARGET_DIR}/. Never modify protected paths, including src/, src/workflow.ts, secrets or auth files, and .github/workflows/. Do not modify credentials or core runtime code.`;

const deterministicBrief = (issue: SonarIssue): string =>
  `Fix Sonar issue ${issue.key} (${issue.rule}) in ${issue.component}${issue.line === null ? "" : `:${issue.line}`}. ${issue.message} Make the smallest safe change under ${config.TARGET_DIR}/ and preserve existing behavior. ${guardrailInstruction}`;

const selectIssue = async (
  issues: SonarIssue[],
  runId: string,
): Promise<{ issue: SonarIssue | null; brief: string | null; usedLlm: boolean }> => {
  if (issues.length === 0) {
    return { issue: null, brief: null, usedLlm: false };
  }

  const issue = issues[0];
  if (!process.env.GEMINI_API_KEY) {
    return { issue, brief: deterministicBrief(issue), usedLlm: false };
  }

  const currentStep = getStep(runId, "select_issue");
  const attempts = Number(currentStep?.attempts ?? 0);
  if (attempts >= config.MAX_OMEGA_CALLS) {
    return { issue, brief: deterministicBrief(issue), usedLlm: false };
  }

  incrementCounter(runId, "llm_calls");
  const result = await runAgent(
    {
      name: "NightwatchIssueSelector",
      model: "google:gemini-3.5-flash-lite",
      instructions:
        `Return one short, focused coding fix brief. Do not change the selected issue or propose work outside the target path. ${guardrailInstruction}`,
    },
    `Selected Sonar issue JSON:\n${JSON.stringify(issue)}\nWrite a concise fix brief for this issue.`,
  );

  const generatedBrief = typeof result.content === "string"
    ? result.content
    : JSON.stringify(result.content);

  return {
    issue,
    brief: generatedBrief.trim() || deterministicBrief(issue),
    usedLlm: true,
  };
};

const prepareBranch = (branchName: string): void => {
  try {
    execFileSync("git", ["show-ref", "--verify", `refs/heads/${branchName}`], { stdio: "ignore" });
    execFileSync("git", ["switch", branchName], { stdio: "ignore" });
    execFileSync("git", ["reset", "--hard", "HEAD"], { stdio: "ignore" });
  } catch {
    execFileSync("git", ["switch", "--create", branchName], { stdio: "ignore" });
  }
};

const isProtectedPath = (file: string): boolean =>
  config.PROTECTED_PATHS.some((protectedPath) => file.startsWith(protectedPath));

const verifyFix = (): { ok: boolean; changedFiles: string[]; protectedFiles: string[] } => {
  const diff = execFileSync("git", ["diff", "--name-only"], { encoding: "utf8" });
  const changedFiles = diff.split("\n").map((file) => file.trim()).filter(Boolean);
  const targetPrefix = `${config.TARGET_DIR.replace(/\/$/, "")}/`;
  const protectedFiles = changedFiles.filter(isProtectedPath);
  const onlyTargetFiles = changedFiles.every(
    (file) => file.startsWith(targetPrefix) && !isProtectedPath(file),
  );

  let testsPassed = false;
  try {
    execFileSync("npm", ["test"], { encoding: "utf8", stdio: "pipe" });
    testsPassed = true;
  } catch {
    testsPassed = false;
  }

  return { ok: onlyTargetFiles && protectedFiles.length === 0 && testsPassed, changedFiles, protectedFiles };
};

const existingPullRequest = (branchName: string): string | null => {
  try {
    const url = execFileSync(
      "gh",
      ["pr", "list", "--head", branchName, "--state", "all", "--json", "url", "--jq", ".[0].url"],
      { encoding: "utf8", stdio: "pipe" },
    ).trim();
    return url || null;
  } catch {
    return null;
  }
};

const openPullRequest = (issue: SonarIssue, branchName: string): string | null => {
  const existing = existingPullRequest(branchName);
  if (existing) {
    return existing;
  }

  try {
    return execFileSync(
      "gh",
      [
        "pr",
        "create",
        "--head",
        branchName,
        "--title",
        `fix: ${issue.key}`,
        "--body",
        `${issue.message}\n\nGenerated by Nightwatch.`,
      ],
      { encoding: "utf8", stdio: "pipe" },
    ).trim() || null;
  } catch {
    return null;
  }
};

const writeReport = async (
  runId: string,
  context: WorkflowContext,
  statuses: Record<StepId, string>,
): Promise<{ path: string; completed: number; skipped: number; failed: number }> => {
  const completed = Object.values(statuses).filter((status) => status === "COMPLETED").length;
  const skipped = Object.values(statuses).filter((status) => status === "SKIPPED").length;
  const failed = Object.values(statuses).filter((status) => status === "FAILED").length;
  const report = [
    `# Nightwatch Morning Report`,
    ``,
    `- Run: ${runId}`,
    `- Generated: ${new Date().toISOString()}`,
    `- Completed steps: ${completed}`,
    `- Skipped steps: ${skipped}`,
    `- Failed steps: ${failed}`,
    `- Omega calls this cycle: ${context.llmCalls}/${config.MAX_OMEGA_CALLS}`,
    `- Tirion calls this cycle: ${context.tirionCalls}/${config.MAX_TIRION_CALLS}`,
    `- Selected issue: ${context.selectedIssue?.key ?? "none"}`,
    `- Verification: ${context.verify?.ok ? "passed" : "not passed"}`,
    ``,
  ].join("\n");

  try {
    const current = await readFile("MORNING_REPORT.md", "utf8");
    await writeFile("MORNING_REPORT.md", `${current.trimEnd()}\n\n${report}`, "utf8");
  } catch {
    await appendFile("MORNING_REPORT.md", report, "utf8");
  }

  return { path: "MORNING_REPORT.md", completed, skipped, failed };
};

export async function runCycle(runId: string): Promise<void> {
  const context = emptyContext();
  const statuses = Object.fromEntries(STEP_IDS.map((stepId) => [stepId, "PENDING"])) as Record<StepId, string>;

  for (const stepId of STEP_IDS) {
    const prior = getStep(runId, stepId);
    if (prior?.status?.toString().toUpperCase() === "COMPLETED") {
      const output = storedOutput(prior);
      statuses[stepId] = "SKIPPED";
      await logTransition(runId, stepId, "SKIPPED", { output });
      if (stepId === "fetch_issues") {
        context.issues = issueListFromUnknown(output);
      } else if (stepId === "select_issue") {
        context.selectedIssue = issueFromStep(output);
        context.brief = output && typeof output === "object" && typeof (output as { brief?: unknown }).brief === "string"
          ? (output as { brief: string }).brief
          : null;
      } else if (stepId === "prepare_branch") {
        context.branchName = output && typeof output === "object" && typeof (output as { branchName?: unknown }).branchName === "string"
          ? (output as { branchName: string }).branchName
          : null;
      } else if (stepId === "verify_fix") {
        context.verify = output as { ok: boolean; changedFiles: string[]; protectedFiles: string[] };
      }
      continue;
    }

    markStepInFlight(runId, stepId);
    await logTransition(runId, stepId, "IN_FLIGHT");

    try {
      let output: unknown;
      switch (stepId) {
        case "fetch_issues": {
          const fetched = await fetchOpenIssues();
          context.issues = fetched.filter((issue) => {
            const existing = getIssue(issue.key);
            return existing?.status !== "PR_OPENED" && existing?.status !== "FIXED";
          });
          output = { issues: context.issues };
          break;
        }
        case "select_issue": {
          const selected = await selectIssue(context.issues, runId);
          context.selectedIssue = selected.issue;
          context.brief = selected.brief;
          if (selected.usedLlm) {
            context.llmCalls += 1;
          }
          output = { issue: selected.issue, brief: selected.brief };
          break;
        }
        case "prepare_branch": {
          if (!context.selectedIssue) {
            output = { branchName: null };
            break;
          }
          context.branchName = branchNameFor(context.selectedIssue.key);
          prepareBranch(context.branchName);
          output = { branchName: context.branchName };
          break;
        }
        case "apply_fix": {
          if (!context.selectedIssue || !context.branchName) {
            output = { skipped: true, reason: "no issue selected" };
            break;
          }
          if (context.tirionCalls >= config.MAX_TIRION_CALLS) {
            output = { skipped: true, reason: "Tirion call budget exhausted" };
            break;
          }
          incrementCounter(runId, "tirion_calls");
          context.tirionCalls += 1;
          context.fix = await runTirionFix(process.cwd(), context.brief ?? deterministicBrief(context.selectedIssue), config.TIRION_TIMEOUT_SEC);
          output = context.fix;
          break;
        }
        case "verify_fix": {
          if (!context.selectedIssue || !context.branchName) {
            context.verify = { ok: false, changedFiles: [], protectedFiles: [] };
            output = context.verify;
            break;
          }
          context.verify = verifyFix();
          output = context.verify;
          break;
        }
        case "open_pr": {
          if (!context.selectedIssue || !context.branchName || !context.verify?.ok) {
            output = { skipped: true, reason: "verification did not pass" };
            break;
          }
          const prUrl = openPullRequest(context.selectedIssue, context.branchName);
          upsertIssue(context.selectedIssue.key, context.branchName, prUrl, prUrl ? "PR_OPENED" : "PR_NOT_OPENED");
          output = { prUrl, branchName: context.branchName };
          break;
        }
        case "write_report":
          output = await writeReport(runId, context, statuses);
          break;
      }

      markStepCompleted(runId, stepId, output);
      statuses[stepId] = "COMPLETED";
      await logTransition(runId, stepId, "COMPLETED", { output });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      markStepFailed(runId, stepId, { error: message });
      statuses[stepId] = "FAILED";
      await logTransition(runId, stepId, "FAILED", { error: message });
    }
  }
}

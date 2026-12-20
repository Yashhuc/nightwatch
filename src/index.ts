import { randomUUID } from "node:crypto";

import { config } from "./config.js";
import { appendLog } from "./logger.js";
import { initRun } from "./store.js";
import { runCycle } from "./workflow.js";

let shutdownRequested = false;
let shutdownLogged = false;

const requestShutdown = (): void => {
  shutdownRequested = true;
  if (!shutdownLogged) {
    shutdownLogged = true;
    void appendLog("shutdown", { signal: "SIGINT/SIGTERM", statePreserved: true });
  }
};

process.on("SIGINT", requestShutdown);
process.on("SIGTERM", requestShutdown);

const sleep = async (milliseconds: number): Promise<void> => {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    if (shutdownRequested) {
      clearTimeout(timer);
      resolve();
    }
  });
};

const run = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const once = args.includes("--once");
  const resumeIndex = args.indexOf("--resume");
  const resumedRunId = resumeIndex >= 0 ? args[resumeIndex + 1] : undefined;
  const runId = resumedRunId || randomUUID();

  if (resumeIndex >= 0 && !resumedRunId) {
    throw new Error("--resume requires a runId");
  }

  if (!resumedRunId) {
    initRun(runId);
  }

  const cycles = once || resumedRunId ? 1 : config.MAX_CYCLES;
  for (let cycle = 0; cycle < cycles && !shutdownRequested; cycle += 1) {
    await appendLog("cycle_started", { runId, cycle: cycle + 1 });
    await runCycle(runId);
    await appendLog("cycle_completed", { runId, cycle: cycle + 1 });

    if (cycle + 1 < cycles && !shutdownRequested) {
      await sleep(config.CYCLE_INTERVAL_MS);
    }
  }

  if (shutdownRequested && !shutdownLogged) {
    requestShutdown();
  }
};

run().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  await appendLog("fatal", { error: message });
  process.exitCode = 1;
});

import { randomUUID } from "node:crypto";

import { config } from "./config.js";
import { appendLog } from "./logger.js";
import { checkpointAndClose, initRun } from "./store.js";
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

const maxCyclesFromArgs = (args: string[]): number | undefined => {
  const value = args.find((arg) => arg.startsWith("--max-cycles="));
  if (value === undefined) {
    return undefined;
  }

  const cycles = Number(value.slice("--max-cycles=".length));
  if (!Number.isSafeInteger(cycles) || cycles < 0) {
    throw new Error("--max-cycles must be a non-negative integer");
  }

  return cycles;
};

const run = async (): Promise<void> => {
  const args = process.argv.slice(2);
  const once = args.includes("--once");
  const maxCycles = maxCyclesFromArgs(args) ?? config.MAX_CYCLES;
  const resumeIndex = args.indexOf("--resume");
  const resumedRunId = resumeIndex >= 0 ? args[resumeIndex + 1] : undefined;
  const runId = resumedRunId || randomUUID();

  if (resumeIndex >= 0 && !resumedRunId) {
    throw new Error("--resume requires a runId");
  }

  if (!resumedRunId) {
    initRun(runId);
  }

  const cycles = once || resumedRunId ? 1 : maxCycles;
  try {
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
  } finally {
    checkpointAndClose();
  }
};

run().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  await appendLog("fatal", { error: message });
  process.exitCode = 1;
});

import { spawn } from "node:child_process";

export type TirionResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

export function runTirionFix(
  cwd: string,
  brief: string,
  timeoutSec: number,
): Promise<TirionResult> {
  return new Promise((resolve) => {
    const child = spawn(
      "tirion",
      [
        "--cd",
        cwd,
        "--prompt",
        brief,
        "--prompt-permission-mode",
        "fail-on-ask",
        "--timeout",
        String(timeoutSec),
      ],
      { cwd, stdio: ["ignore", "pipe", "pipe"] },
    );

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, (timeoutSec + 15) * 1_000);

    const finish = (exitCode: number | null): void => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, stdout, stderr, timedOut });
    };

    child.once("error", (error: Error) => {
      stderr += error.message;
      finish(null);
    });
    child.once("close", (exitCode: number | null) => {
      finish(exitCode);
    });
  });
}

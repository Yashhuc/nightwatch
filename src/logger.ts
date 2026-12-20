import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { config } from "./config.js";

export async function appendLog(
  event: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ...data,
  });

  await mkdir(dirname(config.LOG_PATH), { recursive: true });
  await appendFile(config.LOG_PATH, `${line}\n`, "utf8");
  console.log(`[${event}] ${JSON.stringify(data)}`);
}

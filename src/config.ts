const numberFromEnv = (name: string, fallback: number): number => {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const stringFromEnv = (name: string, fallback: string): string => {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
};

export const config = {
  MAX_CYCLES: numberFromEnv("MAX_CYCLES", 18),
  CYCLE_INTERVAL_MS: numberFromEnv("CYCLE_INTERVAL_MS", 1_500_000),
  MAX_OMEGA_CALLS: numberFromEnv("MAX_OMEGA_CALLS", 24),
  MAX_TIRION_CALLS: numberFromEnv("MAX_TIRION_CALLS", 6),
  TIRION_TIMEOUT_SEC: numberFromEnv("TIRION_TIMEOUT_SEC", 180),
  TARGET_DIR: stringFromEnv("TARGET_DIR", "target"),
  ALLOWED_ISSUE_TYPE: stringFromEnv("ALLOWED_ISSUE_TYPE", "CODE_SMELL"),
  MAX_EFFORT_MIN: numberFromEnv("MAX_EFFORT_MIN", 15),
  DB_PATH: stringFromEnv("DB_PATH", "state.db"),
  LOG_PATH: stringFromEnv("LOG_PATH", "logs/execution.jsonl"),
  PROTECTED_PATHS: [
    "src/",
    "src/workflow.ts",
    ".github/workflows/",
    ".github/tirion-settings.toml",
    ".env",
    "secrets/",
    "auth/",
    "credentials/",
  ],
} as const;

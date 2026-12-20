import { config } from "./config.js";

export type SonarIssue = {
  key: string;
  rule: string;
  message: string;
  component: string;
  line: number | null;
  effortMin: number;
};

export type QualityGate = {
  status: string;
  ok: boolean;
};

type SonarIssueResponse = {
  issues?: Array<{
    key?: string;
    rule?: string;
    message?: string;
    component?: string;
    line?: number | null;
    effort?: string;
  }>;
};

type QualityGateResponse = {
  projectStatus?: {
    status?: string;
  };
};

const sonarHost = process.env.SONAR_HOST_URL ?? "https://sonarcloud.io";
const projectKey = process.env.SONAR_PROJECT_KEY;
const sonarToken = process.env.SONAR_TOKEN;

const authHeaders = (): HeadersInit => {
  if (!sonarToken) {
    return {};
  }

  return { Authorization: `Basic ${btoa(`${sonarToken}:`)}` };
};

const requireProjectKey = (): string => {
  if (!projectKey) {
    throw new Error("SONAR_PROJECT_KEY is required");
  }

  return projectKey;
};

const parseEffortMinutes = (effort: string | undefined): number | null => {
  if (!effort) {
    return null;
  }

  const match = /^([0-9]+(?:\.[0-9]+)?)(min|h|d|w)$/.exec(effort.trim());
  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  const multiplier = { min: 1, h: 60, d: 480, w: 2_400 }[match[2] as "min" | "h" | "d" | "w"];
  return amount * multiplier;
};

const fetchJson = async <T>(url: URL): Promise<T> => {
  const response = await fetch(url, { headers: authHeaders() });
  if (!response.ok) {
    throw new Error(`Sonar request failed (${response.status} ${response.statusText})`);
  }

  return (await response.json()) as T;
};

export async function fetchOpenIssues(): Promise<SonarIssue[]> {
  const url = new URL("/api/issues/search", sonarHost);
  url.search = new URLSearchParams({
    componentKeys: requireProjectKey(),
    statuses: "OPEN",
    types: "CODE_SMELL",
  }).toString();

  const payload = await fetchJson<SonarIssueResponse>(url);
  const targetPrefix = `${config.TARGET_DIR.replace(/\/$/, "")}/`;

  return (payload.issues ?? []).flatMap((issue) => {
    if (!issue.key || !issue.rule || !issue.message || !issue.component) {
      return [];
    }

    const effortMin = parseEffortMinutes(issue.effort);
    if (
      effortMin === null ||
      !issue.component.startsWith(targetPrefix) ||
      effortMin > config.MAX_EFFORT_MIN
    ) {
      return [];
    }

    return [{
      key: issue.key,
      rule: issue.rule,
      message: issue.message,
      component: issue.component,
      line: issue.line ?? null,
      effortMin,
    }];
  });
}

export async function fetchQualityGate(): Promise<QualityGate> {
  const url = new URL("/api/qualitygates/project_status", sonarHost);
  url.search = new URLSearchParams({ projectKey: requireProjectKey() }).toString();

  const payload = await fetchJson<QualityGateResponse>(url);
  const status = payload.projectStatus?.status ?? "UNKNOWN";
  return { status, ok: status === "OK" };
}

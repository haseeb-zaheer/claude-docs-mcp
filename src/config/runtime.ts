import {
  DEFAULT_FETCH_CONCURRENCY,
  DEFAULT_REFRESH_INTERVAL_HOURS,
  DEFAULT_SOURCE_INDEX_URLS
} from "./defaults.js";

export type LogLevel = "silent" | "error" | "warn" | "info" | "debug";

export interface RuntimeConfigInput {
  cacheDir?: string;
  concurrency?: number;
  refreshIntervalHours?: number;
  logLevel?: string;
  sourceIndexUrl?: string;
  sourceIndexUrls?: string[];
  backgroundRefresh?: boolean;
}

export interface RuntimeConfig {
  cacheDir?: string;
  concurrency: number;
  refreshIntervalHours: number;
  logLevel: LogLevel;
  sourceIndexUrl: string;
  sourceIndexUrls: string[];
  backgroundRefresh: boolean;
}

export function resolveRuntimeConfig(input: RuntimeConfigInput = {}, env = process.env): RuntimeConfig {
  const sourceIndexUrls = resolveSourceIndexUrls(input, env);
  return {
    cacheDir: input.cacheDir ?? env.CLAUDE_DOCS_MCP_CACHE_DIR,
    concurrency: positiveInteger(input.concurrency, env.CLAUDE_DOCS_MCP_CONCURRENCY, DEFAULT_FETCH_CONCURRENCY),
    refreshIntervalHours: positiveInteger(
      input.refreshIntervalHours,
      env.CLAUDE_DOCS_MCP_REFRESH_INTERVAL_HOURS,
      DEFAULT_REFRESH_INTERVAL_HOURS
    ),
    logLevel: normalizeLogLevel(input.logLevel ?? env.CLAUDE_DOCS_MCP_LOG_LEVEL),
    sourceIndexUrl: sourceIndexUrls[0],
    sourceIndexUrls,
    backgroundRefresh: input.backgroundRefresh ?? env.CLAUDE_DOCS_MCP_BACKGROUND_REFRESH === "1"
  };
}

function resolveSourceIndexUrls(input: RuntimeConfigInput, env: NodeJS.ProcessEnv): string[] {
  return (
    normalizedUrlList(input.sourceIndexUrls) ??
    normalizedUrlList(input.sourceIndexUrl ? [input.sourceIndexUrl] : undefined) ??
    normalizedUrlList(splitEnvList(env.CLAUDE_DOCS_MCP_SOURCE_INDEX_URLS)) ??
    normalizedUrlList(env.CLAUDE_DOCS_MCP_SOURCE_INDEX_URL ? [env.CLAUDE_DOCS_MCP_SOURCE_INDEX_URL] : undefined) ??
    DEFAULT_SOURCE_INDEX_URLS
  );
}

function splitEnvList(value: string | undefined): string[] | undefined {
  return value?.split(",");
}

function normalizedUrlList(values: string[] | undefined): string[] | undefined {
  const urls = [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))];
  return urls.length > 0 ? urls : undefined;
}

function positiveInteger(value: number | undefined, envValue: string | undefined, fallback: number): number {
  const candidate = value ?? (envValue ? Number.parseInt(envValue, 10) : undefined);
  return Number.isFinite(candidate) && candidate !== undefined && candidate > 0 ? candidate : fallback;
}

function normalizeLogLevel(value: string | undefined): LogLevel {
  if (value === "silent" || value === "error" || value === "warn" || value === "info" || value === "debug") {
    return value;
  }
  return "warn";
}

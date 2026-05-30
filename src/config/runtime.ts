import {
  DEFAULT_FETCH_CONCURRENCY,
  DEFAULT_REFRESH_INTERVAL_HOURS,
  DEFAULT_SOURCE_INDEX_URL
} from "./defaults.js";

export type LogLevel = "silent" | "error" | "warn" | "info" | "debug";

export interface RuntimeConfigInput {
  cacheDir?: string;
  concurrency?: number;
  refreshIntervalHours?: number;
  logLevel?: string;
  sourceIndexUrl?: string;
  backgroundRefresh?: boolean;
}

export interface RuntimeConfig {
  cacheDir?: string;
  concurrency: number;
  refreshIntervalHours: number;
  logLevel: LogLevel;
  sourceIndexUrl: string;
  backgroundRefresh: boolean;
}

export function resolveRuntimeConfig(input: RuntimeConfigInput = {}, env = process.env): RuntimeConfig {
  return {
    cacheDir: input.cacheDir ?? env.CLAUDE_DOCS_MCP_CACHE_DIR,
    concurrency: positiveInteger(input.concurrency, env.CLAUDE_DOCS_MCP_CONCURRENCY, DEFAULT_FETCH_CONCURRENCY),
    refreshIntervalHours: positiveInteger(
      input.refreshIntervalHours,
      env.CLAUDE_DOCS_MCP_REFRESH_INTERVAL_HOURS,
      DEFAULT_REFRESH_INTERVAL_HOURS
    ),
    logLevel: normalizeLogLevel(input.logLevel ?? env.CLAUDE_DOCS_MCP_LOG_LEVEL),
    sourceIndexUrl: input.sourceIndexUrl ?? env.CLAUDE_DOCS_MCP_SOURCE_INDEX_URL ?? DEFAULT_SOURCE_INDEX_URL,
    backgroundRefresh: input.backgroundRefresh ?? env.CLAUDE_DOCS_MCP_BACKGROUND_REFRESH === "1"
  };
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

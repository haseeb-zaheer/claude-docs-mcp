#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createClaudeDocsServer } from "../server/tools.js";
import type { LogLevel } from "../config/runtime.js";

interface CliOptions {
  command: "serve";
  cacheDir?: string;
  concurrency?: number;
  sourceIndexUrls?: string[];
  logLevel?: LogLevel;
  backgroundRefresh?: boolean;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const runtime = createClaudeDocsServer({
    cacheDir: options.cacheDir,
    concurrency: options.concurrency,
    sourceIndexUrls: options.sourceIndexUrls,
    logLevel: options.logLevel,
    backgroundRefresh: options.backgroundRefresh
  });

  try {
    const transport = new StdioServerTransport();
    await runtime.server.connect(transport);
  } catch (error) {
    await runtime.close();
    throw error;
  }
}

function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = { command: "serve" };
  const remaining = [...args];

  if (remaining[0] && !remaining[0].startsWith("-")) {
    const command = remaining.shift();
    if (command !== "serve") {
      throw new Error(`Unknown command: ${command}`);
    }
  }

  while (remaining.length > 0) {
    const arg = remaining.shift();
    switch (arg) {
      case "--cache-dir":
        options.cacheDir = requireValue(arg, remaining.shift());
        break;
      case "--concurrency":
        options.concurrency = Number.parseInt(requireValue(arg, remaining.shift()), 10);
        break;
      case "--source-index-url":
        options.sourceIndexUrls = [...(options.sourceIndexUrls ?? []), requireValue(arg, remaining.shift())];
        break;
      case "--log-level":
        options.logLevel = requireValue(arg, remaining.shift()) as LogLevel;
        break;
      case "--no-background-refresh":
        options.backgroundRefresh = false;
        break;
      case "--help":
      case "-h":
        process.stderr.write(helpText());
        process.exit(0);
      case "--version":
      case "-v":
        process.stderr.write("0.0.0\n");
        process.exit(0);
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

function requireValue(flag: string, value: string | undefined): string {
  if (!value || value.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function helpText(): string {
  return `claude-docs-mcp [serve] [options]

Starts the Claude Docs MCP server over stdio.

Options:
  --cache-dir <path>
  --concurrency <n>
  --source-index-url <url>  May be repeated to override the default source list.
  --log-level <silent|error|warn|info|debug>
  --no-background-refresh
`;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

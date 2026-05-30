import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface JsonRpcMessage {
  jsonrpc?: "2.0";
  id?: number;
  result?: unknown;
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

export interface McpToolResponse {
  content: Array<{
    type: "text";
    text: string;
  }>;
  isError?: boolean;
}

export class JsonRpcProcess {
  readonly stdoutLines: string[] = [];
  readonly stderrChunks: string[] = [];
  private nextId = 1;
  private buffer = "";
  private pending = new Map<number, PendingRequest>();

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      let newline = this.buffer.indexOf("\n");
      while (newline !== -1) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (line) {
          this.stdoutLines.push(line);
          const message = JSON.parse(line) as JsonRpcMessage;
          if (typeof message.id === "number") {
            this.pending.get(message.id)?.resolve(message);
            this.pending.delete(message.id);
          }
        }
        newline = this.buffer.indexOf("\n");
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      this.stderrChunks.push(chunk.toString("utf8"));
    });

    child.on("exit", (code, signal) => {
      const error = new Error(`MCP process exited before response: code=${code ?? "null"} signal=${signal ?? "null"}`);
      for (const [id, pending] of this.pending) {
        clearTimeout(pending.timeout);
        pending.reject(error);
        this.pending.delete(id);
      }
    });
  }

  request(method: string, params?: unknown, timeoutMs = 10_000): Promise<JsonRpcMessage> {
    const id = this.nextId;
    this.nextId += 1;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}. stderr: ${this.stderrChunks.join("")}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timeout });
    });
  }

  notify(method: string, params?: unknown): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }
}

export interface SpawnMcpServerOptions {
  sourceIndexUrl?: string;
  sourceIndexUrls?: string[];
  cacheDir?: string;
  extraArgs?: string[];
}

export interface SpawnedMcpServer {
  child: ChildProcessWithoutNullStreams;
  client: JsonRpcProcess;
  cacheDir: string;
  cleanup: () => void;
}

export function makeTempDir(prefix = "claude-docs-mcp-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cleanupDirs(dirs: string[]): void {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
}

export function spawnMcpServer(options: SpawnMcpServerOptions = {}): SpawnedMcpServer {
  const cacheDir = options.cacheDir ?? makeTempDir();
  const entrypoint = join(process.cwd(), "dist", "cli", "index.js");
  const args = [entrypoint, "--cache-dir", cacheDir, "--no-background-refresh", ...(options.extraArgs ?? [])];
  for (const sourceIndexUrl of options.sourceIndexUrls ?? (options.sourceIndexUrl ? [options.sourceIndexUrl] : [])) {
    args.push("--source-index-url", sourceIndexUrl);
  }

  const child = spawn(process.execPath, args, {
    stdio: ["pipe", "pipe", "pipe"]
  });
  const client = new JsonRpcProcess(child);

  return {
    child,
    client,
    cacheDir,
    cleanup: () => {
      child.kill();
      rmSync(cacheDir, { recursive: true, force: true });
    }
  };
}

export async function initializeMcp(client: JsonRpcProcess): Promise<JsonRpcMessage> {
  const initialize = await client.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "claude-docs-mcp-test", version: "0.0.0" }
  });
  client.notify("notifications/initialized");
  return initialize;
}

export async function callTool<T>(
  client: JsonRpcProcess,
  name: string,
  args: Record<string, unknown> = {},
  timeoutMs = 10_000
): Promise<T> {
  const response = await client.request("tools/call", { name, arguments: args }, timeoutMs);
  if (response.error) {
    throw new Error(response.error.message ?? JSON.stringify(response.error));
  }

  const result = response.result as McpToolResponse;
  const text = result.content[0]?.text;
  if (!text) {
    throw new Error(`Tool ${name} did not return text content`);
  }
  return JSON.parse(text) as T;
}

export function expectProtocolStdoutOnly(lines: string[]): void {
  for (const line of lines) {
    JSON.parse(line);
  }
}

interface PendingRequest {
  resolve: (message: JsonRpcMessage) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

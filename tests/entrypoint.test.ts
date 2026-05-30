import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const tempDirs: string[] = [];
const entrypoint = join(process.cwd(), "dist", "cli", "index.js");

beforeAll(() => {
  execFileSync("npm", ["run", "build"], { stdio: "pipe" });
});

afterAll(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("stdio entrypoint", () => {
  it("starts the MCP server and lists the five tools without non-protocol stdout", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "claude-docs-mcp-smoke-"));
    tempDirs.push(cacheDir);
    const child = spawn(process.execPath, [entrypoint, "--cache-dir", cacheDir], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    const client = new JsonRpcProcess(child);

    try {
      const initialize = await client.request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "entrypoint-test", version: "0.0.0" }
      });
      expect(initialize.result.serverInfo.name).toBe("claude-docs-mcp");

      client.notify("notifications/initialized");
      const tools = await client.request("tools/list", {});
      expect(tools.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual([
        "get_claude_docs_status",
        "list_claude_docs",
        "read_claude_doc",
        "refresh_claude_docs",
        "search_claude_docs"
      ]);
      expect(client.stdoutLines.every((line) => JSON.parse(line))).toBe(true);
    } finally {
      child.kill();
    }
  });

  it("rejects unknown commands on stderr", () => {
    const result = spawn(process.execPath, [entrypoint, "status"], {
      stdio: ["ignore", "pipe", "pipe"]
    });

    return new Promise<void>((resolve) => {
      let stdout = "";
      let stderr = "";
      result.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      result.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      result.on("close", (code) => {
        expect(code).not.toBe(0);
        expect(stdout).toBe("");
        expect(stderr).toContain("Unknown command: status");
        resolve();
      });
    });
  });
});

class JsonRpcProcess {
  readonly stdoutLines: string[] = [];
  private nextId = 1;
  private buffer = "";
  private pending = new Map<number, (message: JsonRpcMessage) => void>();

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
            this.pending.get(message.id)?.(message);
            this.pending.delete(message.id);
          }
        }
        newline = this.buffer.indexOf("\n");
      }
    });
  }

  request(method: string, params: unknown): Promise<JsonRpcMessage> {
    const id = this.nextId;
    this.nextId += 1;
    const request = { jsonrpc: "2.0", id, method, params };
    this.child.stdin.write(`${JSON.stringify(request)}\n`);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}`));
      }, 5_000);
      this.pending.set(id, (message) => {
        clearTimeout(timeout);
        resolve(message);
      });
    });
  }

  notify(method: string): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
  }
}

interface JsonRpcMessage {
  id?: number;
  result?: {
    serverInfo?: {
      name?: string;
    };
    tools?: Array<{ name: string }>;
  };
  error?: unknown;
}

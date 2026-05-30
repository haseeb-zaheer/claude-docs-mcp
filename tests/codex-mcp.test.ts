import { execFileSync, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";

import { makeTempDir } from "./helpers/mcp-harness.js";

const runCodex = process.env.RUN_CODEX_MCP_TESTS === "1";
const describeCodex = runCodex ? describe : describe.skip;

describeCodex("Codex client MCP integration", () => {
  beforeAll(() => {
    execFileSync("npm", ["run", "build"], { stdio: "pipe" });
  });

  it("uses the local MCP server from temporary config overrides and cites official Claude docs", async () => {
    const cacheDir = makeTempDir("claude-docs-mcp-codex-");
    try {
      const stdout = await runCodexExec(cacheDir);

      const events = parseJsonl(stdout);
      const toolEvents = events.filter(
        (event): event is CodexMcpToolEvent =>
          (event.type === "item.started" || event.type === "item.completed") && event.item?.type === "mcp_tool_call"
      );
      expect(toolEvents.length).toBeGreaterThan(0);
      expect(toolEvents.every((event) => event.item.server === "claude_docs")).toBe(true);
      expect(toolEvents.map((event) => event.item.tool)).toEqual(expect.arrayContaining(["read_claude_doc"]));

      const final = events.findLast(
        (event): event is CodexAgentMessageEvent =>
          event.type === "item.completed" && event.item?.type === "agent_message"
      );
      expect(final).toBeDefined();
      const text = final!.item.text.toLowerCase();
      expect(text).toContain("https://platform.claude.com/docs/");
      expect(text).toContain("https://platform.claude.com/docs/en/build-with-claude/working-with-messages");
      expect(text).toContain("https://platform.claude.com/docs/en/build-with-claude/prompt-caching");
      expect(text).toContain("messages");
      expect(text).toMatch(/direct model prompting|fine-grained|conversation|request/);
      expect(text).toContain("prompt caching");
      expect(text).toMatch(/cache|reuse|prefix|latency|cost/);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  }, 150_000);
});

function runCodexExec(cacheDir: string): Promise<string> {
  const args = [
    "exec",
    "--json",
    "--ephemeral",
    "--ignore-rules",
    "-C",
    process.cwd(),
    "-c",
    'mcp_servers.claude_docs.command="node"',
    "-c",
    `mcp_servers.claude_docs.args=["${process.cwd()}/dist/cli/index.js","--cache-dir","${cacheDir}","--no-background-refresh"]`,
    [
      "Use the claude_docs MCP server, not web search.",
      "call read_claude_doc for https://platform.claude.com/docs/en/build-with-claude/working-with-messages;",
      "call read_claude_doc for https://platform.claude.com/docs/en/build-with-claude/prompt-caching.",
      "Answer in two short bullets:",
      "1. What is the Messages API interaction style?",
      "2. What does prompt caching help cache or reuse?",
      "Include the official platform.claude.com docs URL for each bullet."
    ].join(" ")
  ];

  return new Promise((resolve, reject) => {
    const child = spawn("codex", args, { cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`codex exec timed out. stdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 120_000);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve(stdout);
        return;
      }
      reject(new Error(`codex exec failed with code ${code}. stdout:\n${stdout}\nstderr:\n${stderr}`));
    });
    child.stdin.end();
  });
}

function parseJsonl(stdout: string): CodexEvent[] {
  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CodexEvent);
}

type CodexEvent = Partial<CodexMcpToolEvent | CodexAgentMessageEvent> & {
  type?: string;
  item?: {
    type?: string;
    server?: string;
    tool?: string;
    text?: string;
  };
};

interface CodexMcpToolEvent {
  type: "item.started" | "item.completed";
  item: {
    type: "mcp_tool_call";
    server: string;
    tool: string;
  };
}

interface CodexAgentMessageEvent {
  type: "item.completed";
  item: {
    type: "agent_message";
    text: string;
  };
}

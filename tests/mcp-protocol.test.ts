import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFixtureDocsServer, type FixtureDocsServer, type FixturePage } from "./helpers/fixture-server.js";
import {
  callTool,
  expectProtocolStdoutOnly,
  initializeMcp,
  spawnMcpServer,
  type SpawnedMcpServer
} from "./helpers/mcp-harness.js";

const platformPages: FixturePage[] = [
  {
    path: "/docs/en/build-with-claude/messages.md",
    title: "Messages API",
    section: "Build with Claude",
    description: "Create stateless Messages API requests.",
    markdown: `# Messages API

Create stateless messages with Claude.

## Tool use

Claude can call tools by returning structured tool use blocks.

### JSON schema

Define tool inputs with JSON schema so Claude can call tools safely.
`
  },
  {
    path: "/docs/en/build-with-claude/prompt-caching.md",
    title: "Prompt caching",
    section: "Build with Claude",
    description: "Cache repeated prompt prefixes.",
    markdown: `# Prompt caching

Prompt caching reduces latency and cost for repeated prefixes.

## Cache breakpoints

Use cache control breakpoints around stable prompt content.
`
  },
  {
    path: "/docs/en/build-with-claude/structured-output.md",
    title: "Structured output",
    section: "Build with Claude",
    description: "Request predictable JSON responses.",
    markdown: `# Structured output

Structured output helps applications parse Claude responses.

## JSON mode

Ask for valid JSON and validate it in your application.
`
  },
  {
    path: "/docs/en/claude-code/sdk/tool-runner.md",
    title: "Tool Runner (SDK)",
    section: "Claude Code SDK",
    description: "Run tools through the Claude Agent SDK.",
    markdown: `# Tool Runner (SDK)

Execute SDK tool calls in agent workflows.
`
  },
  {
    path: "/docs/en/build-with-claude/tool-use-agent.md",
    title: "Tutorial: Build a tool-using agent",
    section: "Build with Claude",
    description: "Create a Claude agent with SDK tool use patterns.",
    markdown: `# Tutorial: Build a tool-using agent

Build an agent that calls tools with Claude.
`
  },
  {
    path: "/docs/en/claude-code/agent-skills.md",
    title: "Agent Skills",
    section: "Claude Code",
    description: "Package agent skills for Claude Code.",
    markdown: `# Agent Skills

Define reusable agent capabilities.
`
  },
  {
    path: "/docs/en/build-with-claude/broken.md",
    title: "Broken fixture",
    section: "Build with Claude",
    description: "A fixture page that always fails.",
    status: 503,
    markdown: "temporary upstream failure"
  }
];

const codePages: FixturePage[] = [
  {
    path: "/docs/en/agent-sdk/overview.md",
    title: "Agent SDK overview",
    section: "Agent SDK",
    description: "Build agents with the Claude Code Agent SDK.",
    markdown: `# Agent SDK overview

Build custom agents with the Claude Code Agent SDK.
`
  },
  {
    path: "/docs/en/agent-sdk/quickstart.md",
    title: "Agent SDK quickstart",
    section: "Agent SDK",
    description: "Start building with the Agent SDK.",
    markdown: `# Agent SDK quickstart

Create your first Agent SDK application.
`
  }
];

let platformFixture: FixtureDocsServer;
let codeFixture: FixtureDocsServer;

beforeAll(async () => {
  execFileSync("npm", ["run", "build"], { stdio: "pipe" });
  platformFixture = await startFixtureDocsServer(platformPages);
  codeFixture = await startFixtureDocsServer(codePages);
});

afterAll(async () => {
  await platformFixture.close();
  await codeFixture.close();
});

describe("MCP stdio protocol", () => {
  it("initializes, lists tools, and keeps stdout as JSON-RPC only", async () => {
    const runtime = spawnMcpServer({ sourceIndexUrls: [platformFixture.sourceIndexUrl, codeFixture.sourceIndexUrl] });
    try {
      const initialize = await initializeMcp(runtime.client);
      expect((initialize.result as InitializeResult).serverInfo.name).toBe("claude-docs-mcp");

      const tools = await runtime.client.request("tools/list", {});
      expect((tools.result as ToolsListResult).tools.map((tool) => tool.name).sort()).toEqual([
        "get_claude_docs_status",
        "list_claude_docs",
        "read_claude_doc",
        "refresh_claude_docs",
        "search_claude_docs"
      ]);
      expectProtocolStdoutOnly(runtime.client.stdoutLines);
    } finally {
      runtime.cleanup();
    }
  });

  it("covers first-run, refresh, list, search, read, filtering, truncation, and upstream failures", async () => {
    const runtime = await startedRuntime();
    try {
      const firstSearch = await callTool<SearchPayload>(runtime.client, "search_claude_docs", {
        query: "messages api"
      });
      expect(firstSearch.needsRefresh).toBe(true);
      expect(firstSearch.message).toContain("Run refresh_claude_docs first");

      const firstStatus = await callTool<StatusPayload>(runtime.client, "get_claude_docs_status");
      expect(firstStatus.needsRefresh).toBe(true);
      expect(firstStatus.sourceIndexUrl).toBe(platformFixture.sourceIndexUrl);
      expect(firstStatus.sourceIndexUrls).toEqual([platformFixture.sourceIndexUrl, codeFixture.sourceIndexUrl]);

      const refresh = await callTool<RefreshPayload>(
        runtime.client,
        "refresh_claude_docs",
        { mode: "changed", concurrency: 2 },
        20_000
      );
      expect(refresh.summary).toMatchObject({
        mode: "changed",
        discovered: 9,
        fetched: 8,
        failed: 1,
        indexed: 8
      });
      expect(refresh.summary.errors[0]).toContain("broken");
      expect(refresh.summary.errors[0]).toContain("HTTP 503");
      expect(refresh.status.needsRefresh).toBe(false);

      const docs = await callTool<ListPayload>(runtime.client, "list_claude_docs", { section: "Build", limit: 10 });
      expect(docs.count).toBe(5);
      expect(docs.pages.filter((page) => page.hasContent)).toHaveLength(4);
      expect(docs.pages.map((page) => page.slug)).toContain("build-with-claude/messages");

      const filtered = await callTool<ListPayload>(runtime.client, "list_claude_docs", {
        query: "prompt",
        limit: 10
      });
      expect(filtered.pages).toHaveLength(1);
      expect(filtered.pages[0].slug).toBe("build-with-claude/prompt-caching");

      const search = await callTool<SearchPayload>(runtime.client, "search_claude_docs", {
        query: "tool use json schema",
        section: "Messages",
        limit: 5
      });
      expect(search.needsRefresh).toBe(false);
      expect(search.results[0]).toMatchObject({
        title: "Messages API",
        markdownUrl: `${platformFixture.baseUrl}/docs/en/build-with-claude/messages.md`
      });
      expect(search.results[0].snippet.toLowerCase()).toContain("tool");

      const discoverySearch = await callTool<SearchPayload>(runtime.client, "search_claude_docs", {
        query: "claude agent sdk",
        limit: 5
      });
      expect(discoverySearch.pageSuggestions[0]).toMatchObject({
        title: "Agent SDK overview",
        slug: "agent-sdk/overview",
        canonicalUrl: `${codeFixture.baseUrl}/docs/en/agent-sdk/overview`,
        markdownUrl: `${codeFixture.baseUrl}/docs/en/agent-sdk/overview.md`,
        hasContent: true,
        hasIndex: true,
        matchedTerms: expect.arrayContaining(["agent", "sdk"])
      });
      expect(discoverySearch.pageSuggestions.map((page) => page.title)).toEqual(
        expect.arrayContaining(["Agent SDK overview", "Tool Runner (SDK)", "Tutorial: Build a tool-using agent"])
      );

      await expectRead(runtime, "build-with-claude/messages");
      await expectRead(runtime, `${platformFixture.baseUrl}/docs/en/build-with-claude/messages.md`);
      await expectRead(runtime, search.results[0].chunkId);

      const agentSdk = await callTool<ReadPayload>(runtime.client, "read_claude_doc", {
        url_or_slug: "agent-sdk/overview",
        max_chars: 1_000
      });
      expect(agentSdk.found).toBe(true);
      expect(agentSdk.page.slug).toBe("agent-sdk/overview");
      expect(agentSdk.markdown).toContain("Agent SDK overview");

      const section = await callTool<ReadPayload>(runtime.client, "read_claude_doc", {
        url_or_slug: "build-with-claude/messages",
        section: "JSON schema",
        max_chars: 60
      });
      expect(section.found).toBe(true);
      expect(section.section).toBe("JSON schema");
      expect(section.markdown).toContain("### JSON schema");
      expect(section.markdown.length).toBe(60);
      expect(section.truncated).toBe(true);

      const missing = await callTool<ReadPayload>(runtime.client, "read_claude_doc", {
        url_or_slug: "not-a-real-page"
      });
      expect(missing.found).toBe(false);
      expect(missing.needsRefresh).toBe(true);

      expectProtocolStdoutOnly(runtime.client.stdoutLines);
    } finally {
      runtime.cleanup();
    }
  });

  it("returns MCP validation errors for invalid tool input before work starts", async () => {
    const runtime = await startedRuntime();
    try {
      const response = await runtime.client.request("tools/call", {
        name: "search_claude_docs",
        arguments: { query: "", limit: 0 }
      });
      expect(response.error ?? (response.result as { isError?: boolean }).isError).toBeTruthy();
    } finally {
      runtime.cleanup();
    }
  });
});

async function startedRuntime(): Promise<SpawnedMcpServer> {
  const runtime = spawnMcpServer({ sourceIndexUrls: [platformFixture.sourceIndexUrl, codeFixture.sourceIndexUrl] });
  await initializeMcp(runtime.client);
  return runtime;
}

async function expectRead(runtime: SpawnedMcpServer, identifier: string): Promise<void> {
  const read = await callTool<ReadPayload>(runtime.client, "read_claude_doc", {
    url_or_slug: identifier,
    max_chars: 1_000
  });
  expect(read.found).toBe(true);
  expect(read.page.slug).toBe("build-with-claude/messages");
  expect(read.markdown).toContain("Messages API");
  expect(read.truncated).toBe(false);
}

interface InitializeResult {
  serverInfo: {
    name: string;
  };
}

interface ToolsListResult {
  tools: Array<{
    name: string;
  }>;
}

interface StatusPayload {
  sourceIndexUrl: string;
  sourceIndexUrls: string[];
  needsRefresh: boolean;
}

interface RefreshPayload {
  summary: {
    mode: string;
    discovered: number;
    fetched: number;
    failed: number;
    indexed: number;
    errors: string[];
  };
  status: StatusPayload;
}

interface ListPayload {
  count: number;
  pages: Array<{
    slug: string;
    hasContent: boolean;
    hasIndex: boolean;
  }>;
}

interface SearchPayload {
  needsRefresh: boolean;
  message?: string;
  results: Array<{
    chunkId: string;
    title: string;
    snippet: string;
    markdownUrl: string;
  }>;
  pageSuggestions: Array<{
    title: string;
    slug: string;
    canonicalUrl: string;
    markdownUrl: string;
    hasContent: boolean;
    hasIndex: boolean;
    matchedTerms: string[];
  }>;
}

interface ReadPayload {
  found: boolean;
  needsRefresh?: boolean;
  section?: string | null;
  markdown: string;
  truncated: boolean;
  page: {
    slug: string;
  };
}

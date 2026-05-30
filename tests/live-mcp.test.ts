import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

import {
  callTool,
  expectProtocolStdoutOnly,
  initializeMcp,
  spawnMcpServer,
  type JsonRpcProcess
} from "./helpers/mcp-harness.js";

const runLive = process.env.RUN_LIVE_MCP_TESTS === "1";
const describeLive = runLive ? describe : describe.skip;

describeLive("live Claude docs MCP validation", () => {
  beforeAll(() => {
    execFileSync("npm", ["run", "build"], { stdio: "pipe" });
  });

  it("refreshes the official source index and reads/searches stable Claude docs topics", async () => {
    const runtime = spawnMcpServer();
    try {
      await initializeMcp(runtime.client);

      const refresh = await callTool<RefreshPayload>(
        runtime.client,
        "refresh_claude_docs",
        { mode: "index-only" },
        30_000
      );
      expect(refresh.summary.discovered).toBeGreaterThan(20);
      expect(refresh.status.sourceIndexUrl).toBe("https://platform.claude.com/llms.txt");
      expect(refresh.status.sourceIndexUrls).toEqual([
        "https://platform.claude.com/llms.txt",
        "https://code.claude.com/docs/llms.txt"
      ]);

      const status = await callTool<StatusPayload>(runtime.client, "get_claude_docs_status");
      expect(status.pageCount).toBeGreaterThan(20);
      expect(status.sourceIndexUrl).toBe("https://platform.claude.com/llms.txt");
      expect(status.sourceIndexUrls).toEqual(refresh.status.sourceIndexUrls);

      for (const topic of ["messages", "tool use", "prompt caching", "structured output"]) {
        const page = await findOfficialPage(runtime.client, topic);
        const read = await callTool<ReadPayload>(
          runtime.client,
          "read_claude_doc",
          { url_or_slug: page.canonicalUrl, max_chars: 12_000 },
          30_000
        );

        expect(read.found).toBe(true);
        expect(read.page.canonicalUrl).toMatch(/^https:\/\/platform\.claude\.com\/docs\//);
        expect(read.page.markdownUrl).toMatch(/^https:\/\/platform\.claude\.com\/docs\/.*\.md$/);
        expect(read.markdown.length).toBeGreaterThan(500);
        expect(read.markdown).toContain("#");
        expect(textContainsAny(read.markdown, topic.split(/\s+/))).toBe(true);

        const search = await callTool<SearchPayload>(
          runtime.client,
          "search_claude_docs",
          { query: topic, limit: 5 },
          15_000
        );
        expect(search.needsRefresh).toBe(false);
        expect(search.results.length).toBeGreaterThan(0);
        expect(search.results.some((result) => result.canonicalUrl.startsWith("https://platform.claude.com/docs/"))).toBe(
          true
        );
        expect(search.results.some((result) => textContainsAny(result.snippet, topic.split(/\s+/)))).toBe(true);
      }

      const agentSdkPage = await findClaudeCodePage(runtime.client, "agent sdk");
      const agentSdk = await callTool<ReadPayload>(
        runtime.client,
        "read_claude_doc",
        { url_or_slug: agentSdkPage.canonicalUrl, max_chars: 12_000 },
        30_000
      );
      expect(agentSdk.found).toBe(true);
      expect(agentSdk.page.canonicalUrl).toMatch(/^https:\/\/code\.claude\.com\/docs\//);
      expect(agentSdk.markdown.toLowerCase()).toContain("agent sdk");

      expectProtocolStdoutOnly(runtime.client.stdoutLines);
    } finally {
      runtime.cleanup();
    }
  }, 120_000);
});

async function findOfficialPage(client: JsonRpcProcess, query: string): Promise<ListedPage> {
  const listed = await callTool<ListPayload>(client, "list_claude_docs", { query }, 15_000);
  expect(listed.pages.length).toBeGreaterThan(0);
  const official = listed.pages.find(
    (page) =>
      page.canonicalUrl.startsWith("https://platform.claude.com/docs/") &&
      page.markdownUrl.startsWith("https://platform.claude.com/docs/") &&
      textContainsAny(`${page.slug} ${page.title} ${page.description ?? ""}`, query.split(/\s+/))
  );
  expect(official).toBeDefined();
  return official!;
}

async function findClaudeCodePage(client: JsonRpcProcess, query: string): Promise<ListedPage> {
  const search = await callTool<SearchPayload>(client, "search_claude_docs", { query, limit: 5 }, 15_000);
  const suggestion = search.pageSuggestions.find(
    (page) =>
      page.canonicalUrl.startsWith("https://code.claude.com/docs/") &&
      textContainsAny(`${page.slug} ${page.title} ${page.description ?? ""}`, query.split(/\s+/))
  );
  expect(suggestion).toBeDefined();
  return suggestion!;
}

function textContainsAny(text: string, terms: string[]): boolean {
  const normalized = text.toLowerCase();
  return terms.some((term) => term.length > 2 && normalized.includes(term.toLowerCase()));
}

interface RefreshPayload {
  summary: {
    discovered: number;
  };
  status: StatusPayload;
}

interface StatusPayload {
  pageCount: number;
  sourceIndexUrl: string;
  sourceIndexUrls: string[];
}

interface ListPayload {
  pages: ListedPage[];
}

interface ListedPage {
  slug: string;
  title: string;
  description?: string;
  canonicalUrl: string;
  markdownUrl: string;
}

interface ReadPayload {
  found: boolean;
  page: {
    canonicalUrl: string;
    markdownUrl: string;
  };
  markdown: string;
}

interface SearchPayload {
  needsRefresh: boolean;
  results: Array<{
    canonicalUrl: string;
    snippet: string;
  }>;
  pageSuggestions: ListedPage[];
}

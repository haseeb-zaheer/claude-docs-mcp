import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { refreshClaudeDocs } from "../src/refresh/refresh.js";
import { DocsStore } from "../src/store/database.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("refreshClaudeDocs", () => {
  it("supports index-only refresh without fetching page content", async () => {
    const store = openTempStore();
    const summary = await refreshClaudeDocs({
      store,
      mode: "index-only",
      sourceIndexUrl: "https://platform.claude.com/llms.txt",
      fetchImpl: fixtureFetch(),
      now: fixedNow
    });

    expect(summary).toMatchObject({
      discovered: 2,
      fetched: 0,
      skipped: 2
    });
    expect(store.getStatus().pageCount).toBe(2);
    store.close();
  });

  it("fetches changed pages and stores content metadata", async () => {
    const store = openTempStore();
    const summary = await refreshClaudeDocs({
      store,
      mode: "changed",
      sourceIndexUrl: "https://platform.claude.com/llms.txt",
      fetchImpl: fixtureFetch(),
      retryDelayMs: 0,
      now: fixedNow
    });

    expect(summary).toMatchObject({
      discovered: 2,
      fetched: 2,
      unchanged: 0,
      failed: 0
    });
    expect(store.getPageContentMetadata("build-with-claude/overview")?.etag).toBe('"overview"');
    store.close();
  });

  it("discovers multiple source indexes and keeps partial source failures visible", async () => {
    const store = openTempStore();
    const summary = await refreshClaudeDocs({
      store,
      mode: "index-only",
      sourceIndexUrls: ["https://platform.example/llms.txt", "https://code.example/llms.txt", "https://bad.example/llms.txt"],
      fetchImpl: multiSourceFixtureFetch(),
      now: fixedNow
    });

    expect(summary).toMatchObject({
      discovered: 3,
      fetched: 0,
      skipped: 3,
      failed: 1
    });
    expect(summary.errors[0]).toContain("https://bad.example/llms.txt");
    expect(store.findPage("build-with-claude/overview")?.canonicalUrl).toBe(
      "https://platform.example/docs/en/build-with-claude/overview"
    );
    expect(store.findPage("agent-sdk/overview")?.canonicalUrl).toBe(
      "https://code.example/docs/en/agent-sdk/overview"
    );
    store.close();
  });

  it("uses conditional headers and records unchanged pages", async () => {
    const store = openTempStore();
    await refreshClaudeDocs({
      store,
      mode: "changed",
      sourceIndexUrl: "https://platform.claude.com/llms.txt",
      fetchImpl: fixtureFetch(),
      retryDelayMs: 0
    });

    const seenHeaders: string[] = [];
    const summary = await refreshClaudeDocs({
      store,
      mode: "changed",
      sourceIndexUrl: "https://platform.claude.com/llms.txt",
      retryDelayMs: 0,
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/llms.txt")) {
          return new Response(sourceIndexFixture());
        }
        seenHeaders.push(new Headers(init?.headers).get("If-None-Match") ?? "");
        return new Response(null, { status: 304 });
      }
    });

    expect(summary.unchanged).toBe(2);
    expect(seenHeaders).toEqual(['"overview"', '"quickstart"']);
    store.close();
  });

  it("retries transient failures and records permanent failures", async () => {
    const store = openTempStore();
    let attempts = 0;
    const summary = await refreshClaudeDocs({
      store,
      mode: "changed",
      maxPages: 1,
      sourceIndexUrl: "https://platform.claude.com/llms.txt",
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/llms.txt")) {
          return new Response(sourceIndexFixture());
        }
        attempts += 1;
        return new Response("busy", { status: 503 });
      }
    });

    expect(attempts).toBe(3);
    expect(summary.failed).toBe(1);
    expect(summary.errors[0]).toContain("HTTP 503");
    store.close();
  });

  it("honors the concurrency limit", async () => {
    const store = openTempStore();
    let active = 0;
    let maxActive = 0;
    const summary = await refreshClaudeDocs({
      store,
      mode: "changed",
      concurrency: 1,
      sourceIndexUrl: "https://platform.claude.com/llms.txt",
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/llms.txt")) {
          return new Response(sourceIndexFixture());
        }
        active += 1;
        maxActive = Math.max(maxActive, active);
        await Promise.resolve();
        active -= 1;
        return new Response(`# ${url}`, { status: 200 });
      }
    });

    expect(summary.fetched).toBe(2);
    expect(maxActive).toBe(1);
    store.close();
  });
});

function openTempStore(): DocsStore {
  const cacheDir = mkdtempSync(join(tmpdir(), "claude-docs-mcp-"));
  tempDirs.push(cacheDir);
  return DocsStore.open({ cacheDir });
}

function sourceIndexFixture(): string {
  return `# Anthropic Developer Documentation

## English

### Messages

- [Features overview](https://platform.claude.com/docs/en/build-with-claude/overview.md)
- [Quickstart](https://platform.claude.com/docs/en/managed-agents/quickstart.md)
`;
}

function fixtureFetch(): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.endsWith("/llms.txt")) {
      return new Response(sourceIndexFixture());
    }
    if (url.endsWith("/overview.md")) {
      return new Response("# Features overview\n\nClaude features.", {
        status: 200,
        headers: { etag: '"overview"', "last-modified": "Sat, 30 May 2026 00:00:00 GMT" }
      });
    }
    if (url.endsWith("/quickstart.md")) {
      return new Response("# Quickstart\n\nStart here.", {
        status: 200,
        headers: { etag: '"quickstart"', "last-modified": "Sat, 30 May 2026 00:00:00 GMT" }
      });
    }
    return new Response("not found", { status: 404 });
  };
}

function multiSourceFixtureFetch(): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url === "https://platform.example/llms.txt") {
      return new Response(`# Platform Docs

## English

### Messages

- [Features overview](https://platform.example/docs/en/build-with-claude/overview.md)
`);
    }
    if (url === "https://code.example/llms.txt") {
      return new Response(`# Claude Code Docs

## English

### Agent SDK

- [Agent SDK overview](https://code.example/docs/en/agent-sdk/overview.md)
- [Quickstart](https://code.example/docs/en/agent-sdk/quickstart.md)
`);
    }
    if (url === "https://bad.example/llms.txt") {
      return new Response("unavailable", { status: 503 });
    }
    return new Response("not found", { status: 404 });
  };
}

function fixedNow(): Date {
  return new Date("2026-05-30T00:00:00.000Z");
}

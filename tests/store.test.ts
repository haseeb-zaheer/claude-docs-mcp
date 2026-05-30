import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { resolveCacheDir } from "../src/store/cache-dir.js";
import { DocsStore } from "../src/store/database.js";
import type { DocumentationPageSource } from "../src/docs/source.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("cache directory resolution", () => {
  it("uses explicit cache env before other conventions", () => {
    expect(
      resolveCacheDir({
        env: {
          CLAUDE_DOCS_MCP_CACHE_DIR: "/tmp/custom",
          XDG_CACHE_HOME: "/tmp/xdg"
        },
        homeDir: "/home/test",
        platform: "linux"
      })
    ).toBe("/tmp/custom");
  });

  it("uses platform cache conventions", () => {
    expect(resolveCacheDir({ env: {}, homeDir: "/home/test", platform: "linux" })).toBe(
      "/home/test/.cache/claude-docs-mcp"
    );
    expect(resolveCacheDir({ env: {}, homeDir: "/Users/test", platform: "darwin" })).toBe(
      "/Users/test/Library/Caches/claude-docs-mcp"
    );
  });
});

describe("DocsStore", () => {
  it("creates schema idempotently", () => {
    const store = openTempStore();
    const databasePath = store.databasePath;
    expect(store.db.pragma("user_version", { simple: true })).toBe(1);
    store.close();

    const reopened = DocsStore.open({ cacheDir: store.cacheDir, databasePath });
    expect(reopened.db.pragma("user_version", { simple: true })).toBe(1);
    reopened.close();
  });

  it("upserts discovered pages and finds them by supported identifiers", () => {
    const store = openTempStore();
    const page = makePage("build-with-claude/overview");

    store.upsertDiscoveredPages([page], "https://platform.claude.com/llms.txt", new Date("2026-05-30T00:00:00Z"));

    expect(store.findPage(page.slug)?.title).toBe("Overview");
    expect(store.findPage(page.markdownUrl)?.slug).toBe(page.slug);
    expect(store.findPage(page.canonicalUrl)?.slug).toBe(page.slug);
    expect(store.getStatus()).toMatchObject({
      cacheDir: store.cacheDir,
      pageCount: 1,
      indexedChunkCount: 0
    });

    store.close();
  });

  it("records refresh runs in status", () => {
    const store = openTempStore();
    const runId = store.startRefreshRun({
      mode: "changed",
      sourceUrl: "https://platform.claude.com/llms.txt"
    });
    store.completeRefreshRun(
      runId,
      {
        discovered: 1,
        fetched: 1,
        unchanged: 0,
        failed: 0,
        skipped: 0,
        indexed: 0
      },
      new Date("2026-05-30T01:00:00Z")
    );

    expect(store.getStatus().lastContentRefresh?.toISOString()).toBe("2026-05-30T01:00:00.000Z");
    store.close();
  });
});

function openTempStore(): DocsStore {
  const cacheDir = mkdtempSync(join(tmpdir(), "claude-docs-mcp-"));
  tempDirs.push(cacheDir);
  return DocsStore.open({ cacheDir });
}

function makePage(slug: string): DocumentationPageSource {
  return {
    slug,
    title: "Overview",
    markdownUrl: `https://platform.claude.com/docs/en/${slug}.md`,
    canonicalUrl: `https://platform.claude.com/docs/en/${slug}`,
    sectionPath: ["English", "Messages"]
  };
}


import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { chunkMarkdownPage, extractPageTitle } from "../src/index/chunk.js";
import { indexPageContent } from "../src/index/indexer.js";
import { searchDocumentation } from "../src/index/search.js";
import { refreshClaudeDocs } from "../src/refresh/refresh.js";
import { DocsStore } from "../src/store/database.js";
import type { DocumentationPageSource } from "../src/docs/source.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Markdown chunking", () => {
  it("extracts the first H1 as page title", () => {
    expect(extractPageTitle("# Features overview\n\nBody")).toBe("Features overview");
  });

  it("preserves nested heading paths", () => {
    const chunks = chunkMarkdownPage({
      slug: "build-with-claude/overview",
      sourceTitle: "Fallback",
      content: "# Features overview\n\nIntro\n\n## Tools\n\nTool use\n\n### Web search\n\nSearch docs"
    });

    expect(chunks.map((chunk) => chunk.headingPath)).toEqual([
      ["Features overview"],
      ["Features overview", "Tools"],
      ["Features overview", "Tools", "Web search"]
    ]);
  });

  it("splits oversized chunks by paragraph", () => {
    const chunks = chunkMarkdownPage({
      slug: "large",
      sourceTitle: "Large",
      maxChunkChars: 50,
      content: "# Large\n\n" + ["alpha ".repeat(10), "beta ".repeat(10), "gamma ".repeat(10)].join("\n\n")
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.id.startsWith("large:"))).toBe(true);
  });

  it("generates deterministic chunk ids", () => {
    const input = {
      slug: "same",
      sourceTitle: "Same",
      content: "# Same\n\nContent"
    };
    expect(chunkMarkdownPage(input).map((chunk) => chunk.id)).toEqual(
      chunkMarkdownPage(input).map((chunk) => chunk.id)
    );
  });
});

describe("indexing and search", () => {
  it("indexes page content and searches with source metadata", () => {
    const store = openTempStore();
    const page = makePage("build-with-claude/overview", "Features overview");
    store.upsertDiscoveredPages([page], "https://platform.claude.com/llms.txt", new Date("2026-05-30T00:00:00Z"));
    store.savePageContent({
      slug: page.slug,
      content: "# Features overview\n\n## Tool use\n\nClaude supports web search tools.",
      contentHash: "hash",
      httpStatus: 200,
      fetchedAt: new Date("2026-05-30T00:00:00Z"),
      checkedAt: new Date("2026-05-30T00:00:00Z")
    });

    expect(indexPageContent(store, page.slug)?.chunkCount).toBe(2);
    const results = searchDocumentation(store, { query: "web search", limit: 5 });

    expect(results[0]).toMatchObject({
      title: "Features overview",
      canonicalUrl: page.canonicalUrl,
      markdownUrl: page.markdownUrl
    });
    expect(results[0].snippet).toContain("web search");
    store.close();
  });

  it("ranks title and heading matches before body-only matches", () => {
    const store = openTempStore();
    const titlePage = makePage("tool-use/title", "Tool search");
    const bodyPage = makePage("tool-use/body", "Other");
    store.upsertDiscoveredPages(
      [titlePage, bodyPage],
      "https://platform.claude.com/llms.txt",
      new Date("2026-05-30T00:00:00Z")
    );
    store.savePageContent({
      slug: titlePage.slug,
      content: "# Tool search\n\nReference.",
      contentHash: "title",
      httpStatus: 200,
      fetchedAt: new Date(),
      checkedAt: new Date()
    });
    store.savePageContent({
      slug: bodyPage.slug,
      content: "# Other\n\nThis body mentions tool search once.",
      contentHash: "body",
      httpStatus: 200,
      fetchedAt: new Date(),
      checkedAt: new Date()
    });
    indexPageContent(store, titlePage.slug);
    indexPageContent(store, bodyPage.slug);

    expect(searchDocumentation(store, { query: "tool search", limit: 2 })[0].markdownUrl).toBe(
      titlePage.markdownUrl
    );
    store.close();
  });

  it("indexes fetched pages during refresh and skips indexed unchanged pages", async () => {
    const store = openTempStore();
    await refreshClaudeDocs({ store, mode: "changed", fetchImpl: fixtureFetch(), retryDelayMs: 0 });
    const firstStatus = store.getStatus();

    const summary = await refreshClaudeDocs({
      store,
      mode: "changed",
      retryDelayMs: 0,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/llms.txt")) {
          return new Response(sourceIndexFixture());
        }
        return new Response(null, { status: 304 });
      }
    });

    expect(firstStatus.indexedChunkCount).toBeGreaterThan(0);
    expect(summary.unchanged).toBe(1);
    expect(summary.indexed).toBe(0);
    store.close();
  });
});

function openTempStore(): DocsStore {
  const cacheDir = mkdtempSync(join(tmpdir(), "claude-docs-mcp-"));
  tempDirs.push(cacheDir);
  return DocsStore.open({ cacheDir });
}

function makePage(slug: string, title: string): DocumentationPageSource {
  return {
    slug,
    title,
    markdownUrl: `https://platform.claude.com/docs/en/${slug}.md`,
    canonicalUrl: `https://platform.claude.com/docs/en/${slug}`,
    sectionPath: ["English", "Messages"]
  };
}

function sourceIndexFixture(): string {
  return `# Anthropic Developer Documentation

## English

### Messages

- [Features overview](https://platform.claude.com/docs/en/build-with-claude/overview.md)
`;
}

function fixtureFetch(): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.endsWith("/llms.txt")) {
      return new Response(sourceIndexFixture());
    }
    return new Response("# Features overview\n\n## Web search\n\nClaude can search the web.", {
      status: 200,
      headers: { etag: '"overview"' }
    });
  };
}


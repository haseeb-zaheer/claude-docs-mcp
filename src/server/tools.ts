import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { fetchMarkdownPage } from "../fetch/markdown.js";
import { indexPageContent } from "../index/indexer.js";
import { searchDocumentation } from "../index/search.js";
import { refreshClaudeDocs, type RefreshMode } from "../refresh/refresh.js";
import { DocsStore, type StoredPage } from "../store/database.js";
import { canonicalUrlFromMarkdownUrl, isAllowedMarkdownDocsUrl, slugFromMarkdownUrl } from "../docs/source.js";
import type { RuntimeConfig, RuntimeConfigInput } from "../config/runtime.js";
import { resolveRuntimeConfig } from "../config/runtime.js";

export const PLANNED_TOOL_NAMES = [
  "search_claude_docs",
  "read_claude_doc",
  "list_claude_docs",
  "refresh_claude_docs",
  "get_claude_docs_status"
] as const;

export type PlannedToolName = (typeof PLANNED_TOOL_NAMES)[number];

export interface ClaudeDocsServer {
  server: McpServer;
  store: DocsStore;
  config: RuntimeConfig;
  close: () => Promise<void>;
}

export interface CreateClaudeDocsServerOptions extends RuntimeConfigInput {
  store?: DocsStore;
  fetchImpl?: typeof fetch;
}

const MAX_READ_CHARS = 200_000;

export function createClaudeDocsServer(options: CreateClaudeDocsServerOptions = {}): ClaudeDocsServer {
  const config = resolveRuntimeConfig(options);
  const store = options.store ?? DocsStore.open({ cacheDir: config.cacheDir });
  const server = new McpServer({
    name: "claude-docs-mcp",
    version: "0.0.0"
  });
  const fetchImpl = options.fetchImpl;

  server.registerTool(
    "search_claude_docs",
    {
      title: "Search Claude Docs",
      description:
        "Search local Platform and Claude Code docs. Returns chunk results plus pageSuggestions; read a suggested page with read_claude_doc.",
      inputSchema: {
        query: z.string().min(1).describe("Natural-language query, for example 'agent sdk' or 'prompt caching'."),
        limit: z.number().int().min(1).max(20).optional().describe("Maximum chunk results to return."),
        section: z.string().min(1).optional().describe("Optional section/path filter, for example 'Agent SDK'."),
        freshness: z
          .enum(["cache-first", "refresh-if-stale"])
          .optional()
          .describe("Cache mode. If needsRefresh is true, run refresh_claude_docs.")
      }
    },
    async ({ query, limit = 8, section, freshness = "cache-first" }) => {
      const status = store.getStatus();
      if (status.pageCount === 0) {
        return jsonText({
          needsRefresh: true,
          message:
            "No local Claude documentation source index exists yet. Run refresh_claude_docs first; search does not perform a hidden full crawl.",
          query,
          freshness
        });
      }

      const { results, pageSuggestions } = searchDocumentation(store, { query, limit, section });
      return jsonText({ needsRefresh: false, query, results, pageSuggestions });
    }
  );

  server.registerTool(
    "read_claude_doc",
    {
      title: "Read Claude Doc",
      description:
        "Read a Claude docs page by slug, URL, or chunk ID. Known pages are fetched and indexed on demand if needed.",
      inputSchema: {
        url_or_slug: z
          .string()
          .min(1)
          .describe("Page slug, canonical URL, Markdown URL, or search chunk ID, such as 'agent-sdk/overview'."),
        section: z.string().min(1).optional().describe("Optional heading text to return a focused section."),
        max_chars: z.number().int().min(1).max(MAX_READ_CHARS).optional().describe("Maximum Markdown characters.")
      }
    },
    async ({ url_or_slug: identifier, section, max_chars: maxChars }) => {
      const page = await resolvePage(store, identifier, config.sourceIndexUrls, fetchImpl);
      if (!page) {
        return jsonText({
          found: false,
          needsRefresh: true,
          message: "Page is not known in the local source index. Run refresh_claude_docs and try again.",
          identifier
        });
      }

      const content = await ensurePageContent(store, page, fetchImpl);
      if (!content) {
        return jsonText({
          found: true,
          needsRefresh: true,
          message: "Page is known but content is not cached and could not be fetched.",
          page: pageSummary(page)
        });
      }

      const selectedContent = section ? extractSection(content.content, section) : content.content;
      const truncated = maxChars !== undefined && selectedContent.length > maxChars;
      const markdown = truncated ? selectedContent.slice(0, maxChars) : selectedContent;

      return jsonText({
        found: true,
        page: pageSummary(page),
        cache: {
          contentHash: content.contentHash,
          fetchedAt: content.fetchedAt.toISOString(),
          checkedAt: content.checkedAt.toISOString()
        },
        section: section ?? null,
        markdown,
        truncated,
        returnedChars: markdown.length,
        totalChars: selectedContent.length
      });
    }
  );

  server.registerTool(
    "list_claude_docs",
    {
      title: "List Claude Docs",
      description:
        "List known docs pages and cache/index availability. Use search_claude_docs for ranked content search.",
      inputSchema: {
        section: z.string().min(1).optional().describe("Optional filter over source section paths."),
        query: z.string().min(1).optional().describe("Optional filter over slug, title, and description."),
        limit: z.number().int().min(1).max(200).optional().describe("Maximum pages to return.")
      }
    },
    async ({ section, query, limit }) => {
      const normalizedSection = section?.toLowerCase();
      const normalizedQuery = query?.toLowerCase();
      const pages = store
        .listPagesWithCacheStatus(limit)
        .filter((page) =>
          normalizedSection ? page.sectionPath.join(" / ").toLowerCase().includes(normalizedSection) : true
        )
        .filter((page) =>
          normalizedQuery
            ? `${page.slug} ${page.title} ${page.description ?? ""}`.toLowerCase().includes(normalizedQuery)
            : true
        )
        .map((page) => ({
          ...pageSummary(page),
          hasContent: page.hasContent,
          hasIndex: page.hasIndex,
          fetchedAt: page.fetchedAt?.toISOString(),
          checkedAt: page.checkedAt?.toISOString()
        }));

      return jsonText({ count: pages.length, needsRefresh: pages.length === 0, pages });
    }
  );

  server.registerTool(
    "refresh_claude_docs",
    {
      title: "Refresh Claude Docs",
      description:
        "Refresh official docs sources and local cache. Use index-only for fast discovery, changed for normal updates.",
      inputSchema: {
        mode: z
          .enum(["index-only", "changed", "full"])
          .optional()
          .describe("index-only discovers pages; changed fetches updated content; full attempts all active pages."),
        max_pages: z.number().int().min(1).max(10_000).optional().describe("Optional cap on pages processed."),
        concurrency: z.number().int().min(1).max(20).optional().describe("Concurrent Markdown fetches.")
      }
    },
    async ({ mode = "changed", max_pages: maxPages, concurrency }) => {
      const summary = await refreshClaudeDocs({
        store,
        mode: mode as RefreshMode,
        maxPages,
        concurrency: concurrency ?? config.concurrency,
        sourceIndexUrls: config.sourceIndexUrls,
        fetchImpl
      });
      return jsonText({ summary, status: statusPayload(store, config) });
    }
  );

  server.registerTool(
    "get_claude_docs_status",
    {
      title: "Get Claude Docs Status",
      description: "Report cache path, source indexes, page/content/chunk counts, freshness, and refresh need."
    },
    async () => jsonText(statusPayload(store, config))
  );

  return {
    server,
    store,
    config,
    close: async () => {
      await server.close();
      store.close();
    }
  };
}

function jsonText(value: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(value, null, 2)
      }
    ]
  };
}

async function resolvePage(
  store: DocsStore,
  identifier: string,
  sourceIndexUrls: string[],
  fetchImpl?: typeof fetch
): Promise<StoredPage | undefined> {
  const direct = store.findPage(identifier) ?? store.findPageByChunkId(identifier);
  if (direct) {
    return direct;
  }

  const normalized = normalizeIdentifier(identifier);
  if (normalized && normalized !== identifier) {
    const normalizedPage = store.findPage(normalized) ?? store.findPageByChunkId(normalized);
    if (normalizedPage) {
      return normalizedPage;
    }
  }

  await refreshClaudeDocs({
    store,
    mode: "index-only",
    sourceIndexUrls,
    maxPages: undefined,
    fetchImpl
  });

  return store.findPage(identifier) ?? (normalized ? store.findPage(normalized) : undefined);
}

async function ensurePageContent(
  store: DocsStore,
  page: StoredPage,
  fetchImpl?: typeof fetch
): Promise<ReturnType<DocsStore["getPageContent"]>> {
  const existing = store.getPageContent(page.slug);
  if (existing) {
    return existing;
  }

  const result = await fetchMarkdownPage({
    page,
    previous: store.getPageContentMetadata(page.slug),
    fetchImpl
  });

  if (result.status === "unchanged") {
    store.markPageContentUnchanged(result.page.slug, result.checkedAt);
  } else {
    store.savePageContent({
      slug: result.page.slug,
      content: result.content,
      contentHash: result.contentHash,
      etag: result.etag,
      lastModified: result.lastModified,
      httpStatus: result.httpStatus,
      fetchedAt: result.fetchedAt,
      checkedAt: result.checkedAt
    });
  }

  indexPageContent(store, page.slug);
  return store.getPageContent(page.slug);
}

function normalizeIdentifier(identifier: string): string | undefined {
  try {
    const url = new URL(identifier);
    if (isAllowedMarkdownDocsUrl(url.toString())) {
      return slugFromMarkdownUrl(url.toString());
    }
    const markdownUrl = `${url.origin}${url.pathname}.md`;
    if (isAllowedMarkdownDocsUrl(markdownUrl)) {
      return canonicalUrlFromMarkdownUrl(markdownUrl);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function extractSection(content: string, requestedSection: string): string {
  const lines = content.split(/\r?\n/);
  const requested = requestedSection.toLowerCase();
  let start = -1;
  let level = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(lines[index]);
    if (heading && heading[2].replace(/`/g, "").trim().toLowerCase().includes(requested)) {
      start = index;
      level = heading[1].length;
      break;
    }
  }

  if (start === -1) {
    return content;
  }

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const heading = /^(#{1,6})\s+/.exec(lines[index]);
    if (heading && heading[1].length <= level) {
      end = index;
      break;
    }
  }

  return lines.slice(start, end).join("\n").trim();
}

function statusPayload(store: DocsStore, config: RuntimeConfig) {
  const status = store.getStatus();
  const contentPageCount = store.countContentPages();
  const lastRefresh = status.lastContentRefresh ?? status.lastIndexSync;
  const ageMs = lastRefresh ? Date.now() - lastRefresh.getTime() : undefined;
  const stale = ageMs === undefined || ageMs > config.refreshIntervalHours * 60 * 60 * 1000;

  return {
    cacheDir: status.cacheDir,
    pageCount: status.pageCount,
    contentPageCount,
    indexedChunkCount: status.indexedChunkCount,
    lastIndexSync: status.lastIndexSync?.toISOString(),
    lastContentRefresh: status.lastContentRefresh?.toISOString(),
    stale,
    needsRefresh: status.pageCount === 0 || status.indexedChunkCount === 0,
    sourceIndexUrl: config.sourceIndexUrl,
    sourceIndexUrls: config.sourceIndexUrls,
    refreshIntervalHours: config.refreshIntervalHours,
    backgroundRefresh: config.backgroundRefresh,
    platformSupport: "Linux-first. macOS and Windows may work but are not primary supported platforms yet."
  };
}

function pageSummary(page: StoredPage) {
  return {
    slug: page.slug,
    title: page.title,
    description: page.description,
    sectionPath: page.sectionPath,
    markdownUrl: page.markdownUrl,
    canonicalUrl: page.canonicalUrl
  };
}

import { DEFAULT_FETCH_CONCURRENCY, DEFAULT_SOURCE_INDEX_URL } from "../config/defaults.js";
import { fetchDocumentationSourceIndex } from "../docs/source.js";
import type { DocsStore, StoredPage } from "../store/database.js";
import { fetchMarkdownPage } from "../fetch/markdown.js";
import { indexPageContent } from "../index/indexer.js";

export type RefreshMode = "index-only" | "changed" | "full";

export interface RefreshOptions {
  store: DocsStore;
  mode: RefreshMode;
  sourceIndexUrl?: string;
  maxPages?: number;
  concurrency?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  retryDelayMs?: number;
}

export interface RefreshSummary {
  mode: RefreshMode;
  discovered: number;
  fetched: number;
  unchanged: number;
  failed: number;
  skipped: number;
  indexed: number;
  errors: string[];
}

export async function refreshClaudeDocs(options: RefreshOptions): Promise<RefreshSummary> {
  const sourceUrl = options.sourceIndexUrl ?? DEFAULT_SOURCE_INDEX_URL;
  const now = options.now ?? (() => new Date());
  const runId = options.store.startRefreshRun({ mode: options.mode, sourceUrl }, now());
  const summary: RefreshSummary = {
    mode: options.mode,
    discovered: 0,
    fetched: 0,
    unchanged: 0,
    failed: 0,
    skipped: 0,
    indexed: 0,
    errors: []
  };

  try {
    const sourceIndex = await fetchDocumentationSourceIndex({
      sourceUrl,
      fetchImpl: options.fetchImpl
    });
    const discoveredPages = options.maxPages
      ? sourceIndex.pages.slice(0, options.maxPages)
      : sourceIndex.pages;

    summary.discovered = discoveredPages.length;
    options.store.upsertDiscoveredPages(discoveredPages, sourceUrl, now());

    if (options.mode === "index-only") {
      summary.skipped = discoveredPages.length;
      return summary;
    }

    const pages = options.store.listActivePages(options.maxPages);
    await mapWithConcurrency(
      pages,
      Math.max(1, options.concurrency ?? DEFAULT_FETCH_CONCURRENCY),
      async (page) => {
        try {
          const result = await retryTransient(
            () =>
              fetchMarkdownPage({
                page,
                previous: options.store.getPageContentMetadata(page.slug),
                fetchImpl: options.fetchImpl,
                now
              }),
            options.retryDelayMs ?? 100
          );

          if (result.status === "unchanged") {
            options.store.markPageContentUnchanged(result.page.slug, result.checkedAt);
            summary.unchanged += 1;
            if (!options.store.hasChunks(result.page.slug) && indexPageContent(options.store, result.page.slug)) {
              summary.indexed += 1;
            }
            return;
          }

          options.store.savePageContent({
            slug: result.page.slug,
            content: result.content,
            contentHash: result.contentHash,
            etag: result.etag,
            lastModified: result.lastModified,
            httpStatus: result.httpStatus,
            fetchedAt: result.fetchedAt,
            checkedAt: result.checkedAt
          });
          summary.fetched += 1;
          if (indexPageContent(options.store, result.page.slug)) {
            summary.indexed += 1;
          }
        } catch (error) {
          summary.failed += 1;
          summary.errors.push(`${page.slug}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    );

    return summary;
  } finally {
    options.store.completeRefreshRun(
      runId,
      {
        discovered: summary.discovered,
        fetched: summary.fetched,
        unchanged: summary.unchanged,
        failed: summary.failed,
        skipped: summary.skipped,
        indexed: summary.indexed,
        errorSummary: summary.errors.slice(0, 20).join("\n") || undefined
      },
      now()
    );
  }
}

async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const item = items[nextIndex];
      nextIndex += 1;
      await worker(item);
    }
  });
  await Promise.all(workers);
}

async function retryTransient<T>(operation: () => Promise<T>, retryDelayMs: number): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientError(error) || attempt === 2) {
        break;
      }
      await sleep(retryDelayMs * 2 ** attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function isTransientError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    /HTTP (429|500|502|503|504)\b/.test(error.message) ||
    error.name === "TypeError" ||
    error.message.includes("fetch failed")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type { StoredPage };

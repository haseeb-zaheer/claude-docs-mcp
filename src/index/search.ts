import type { DocsStore, SearchChunkResult } from "../store/database.js";

export interface DocumentationSearchResult {
  chunkId: string;
  title: string;
  headingPath: string[];
  snippet: string;
  canonicalUrl: string;
  markdownUrl: string;
  lastFetchedAt?: Date;
}

export interface SearchDocumentationOptions {
  query: string;
  limit?: number;
}

export function searchDocumentation(
  store: DocsStore,
  options: SearchDocumentationOptions
): DocumentationSearchResult[] {
  return store.searchChunks(options).map((result) => ({
    chunkId: result.chunkId,
    title: result.title,
    headingPath: result.headingPath,
    snippet: makeSnippet(result, options.query),
    canonicalUrl: result.canonicalUrl,
    markdownUrl: result.markdownUrl,
    ...(result.fetchedAt ? { lastFetchedAt: result.fetchedAt } : {})
  }));
}

function makeSnippet(result: SearchChunkResult, query: string, maxLength = 280): string {
  const normalizedContent = result.content.replace(/\s+/g, " ").trim();
  const firstToken = query.toLowerCase().split(/\s+/).find(Boolean);
  const matchIndex = firstToken ? normalizedContent.toLowerCase().indexOf(firstToken) : -1;
  const start = matchIndex > 40 ? matchIndex - 40 : 0;
  const snippet = normalizedContent.slice(start, start + maxLength);
  return `${start > 0 ? "... " : ""}${snippet}${start + maxLength < normalizedContent.length ? " ..." : ""}`;
}


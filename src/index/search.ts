import type { DocsStore, ListedPage, SearchChunkResult } from "../store/database.js";

export interface DocumentationSearchResult {
  chunkId: string;
  title: string;
  headingPath: string[];
  snippet: string;
  canonicalUrl: string;
  markdownUrl: string;
  lastFetchedAt?: Date;
}

export interface PageSearchSuggestion {
  title: string;
  slug: string;
  description?: string;
  sectionPath: string[];
  canonicalUrl: string;
  markdownUrl: string;
  hasContent: boolean;
  hasIndex: boolean;
  matchedTerms: string[];
  reason: string;
}

export interface SearchDocumentationOptions {
  query: string;
  limit?: number;
  section?: string;
}

export interface SearchDocumentationPayload {
  results: DocumentationSearchResult[];
  pageSuggestions: PageSearchSuggestion[];
}

const PAGE_SUGGESTION_LIMIT = 10;
const MIN_PAGE_QUERY_TOKEN_LENGTH = 2;

export function searchDocumentation(store: DocsStore, options: SearchDocumentationOptions): SearchDocumentationPayload {
  const normalizedSection = options.section?.toLowerCase();
  const results = store
    .searchChunks(options)
    .map((result) => ({
      chunkId: result.chunkId,
      title: result.title,
      headingPath: result.headingPath,
      snippet: makeSnippet(result, options.query),
      canonicalUrl: result.canonicalUrl,
      markdownUrl: result.markdownUrl,
      ...(result.fetchedAt ? { lastFetchedAt: result.fetchedAt } : {})
    }))
    .filter((result) =>
      normalizedSection ? result.headingPath.join(" / ").toLowerCase().includes(normalizedSection) : true
    );

  return {
    results,
    pageSuggestions: searchPageMetadata(store, options)
  };
}

export function searchPageMetadata(store: DocsStore, options: SearchDocumentationOptions): PageSearchSuggestion[] {
  const queryTokens = tokenize(options.query).filter((token) => token.length >= MIN_PAGE_QUERY_TOKEN_LENGTH);
  if (queryTokens.length === 0) {
    return [];
  }

  const queryPhrase = queryTokens.join(" ");
  const normalizedSection = options.section?.toLowerCase();

  return store
    .listPagesWithCacheStatus()
    .filter((page) =>
      normalizedSection ? page.sectionPath.join(" / ").toLowerCase().includes(normalizedSection) : true
    )
    .map((page) => scorePage(page, queryTokens, queryPhrase))
    .filter((scored): scored is ScoredPageSuggestion => scored !== undefined)
    .sort((left, right) => right.score - left.score || left.suggestion.slug.localeCompare(right.suggestion.slug))
    .slice(0, PAGE_SUGGESTION_LIMIT)
    .map((scored) => scored.suggestion);
}

function makeSnippet(result: SearchChunkResult, query: string, maxLength = 280): string {
  const normalizedContent = result.content.replace(/\s+/g, " ").trim();
  const firstToken = query.toLowerCase().split(/\s+/).find(Boolean);
  const matchIndex = firstToken ? normalizedContent.toLowerCase().indexOf(firstToken) : -1;
  const start = matchIndex > 40 ? matchIndex - 40 : 0;
  const snippet = normalizedContent.slice(start, start + maxLength);
  return `${start > 0 ? "... " : ""}${snippet}${start + maxLength < normalizedContent.length ? " ..." : ""}`;
}

interface ScoredPageSuggestion {
  score: number;
  suggestion: PageSearchSuggestion;
}

function scorePage(page: ListedPage, queryTokens: string[], queryPhrase: string): ScoredPageSuggestion | undefined {
  const titleTokens = tokenize(page.title);
  const slugTokens = tokenize(page.slug);
  const descriptionTokens = tokenize(page.description ?? "");
  const sectionTokens = tokenize(page.sectionPath.join(" "));

  const titleMatches = matchedTerms(queryTokens, titleTokens);
  const slugMatches = matchedTerms(queryTokens, slugTokens);
  const descriptionMatches = matchedTerms(queryTokens, descriptionTokens);
  const sectionMatches = matchedTerms(queryTokens, sectionTokens);
  const allMatches = uniqueTerms([...titleMatches, ...slugMatches, ...descriptionMatches, ...sectionMatches]);

  if (allMatches.length === 0) {
    return undefined;
  }

  const normalizedTitle = normalizePhrase(page.title);
  const exactTitlePhrase = queryPhrase.length > 0 && normalizedTitle.includes(queryPhrase);
  const score =
    (exactTitlePhrase ? 100 : 0) +
    allMatches.length * 40 +
    titleMatches.length * 25 +
    slugMatches.length * 12 +
    descriptionMatches.length * 6 +
    sectionMatches.length * 4;

  return {
    score,
    suggestion: {
      title: page.title,
      slug: page.slug,
      ...(page.description ? { description: page.description } : {}),
      sectionPath: page.sectionPath,
      canonicalUrl: page.canonicalUrl,
      markdownUrl: page.markdownUrl,
      hasContent: page.hasContent,
      hasIndex: page.hasIndex,
      matchedTerms: allMatches,
      reason: reasonForMatch(exactTitlePhrase, titleMatches, slugMatches, descriptionMatches, sectionMatches)
    }
  };
}

function reasonForMatch(
  exactTitlePhrase: boolean,
  titleMatches: string[],
  slugMatches: string[],
  descriptionMatches: string[],
  sectionMatches: string[]
): string {
  if (exactTitlePhrase) {
    return "Exact title phrase match";
  }
  if (titleMatches.length > 0) {
    return `Title matched ${formatTerms(titleMatches)}`;
  }
  if (slugMatches.length > 0) {
    return `Slug/path matched ${formatTerms(slugMatches)}`;
  }
  if (descriptionMatches.length > 0) {
    return `Description matched ${formatTerms(descriptionMatches)}`;
  }
  return `Section path matched ${formatTerms(sectionMatches)}`;
}

function formatTerms(terms: string[]): string {
  return terms.join(", ");
}

function matchedTerms(queryTokens: string[], targetTokens: string[]): string[] {
  const targetTokenSet = new Set(targetTokens.flatMap(tokenVariants));
  return queryTokens.filter((token) => targetTokenSet.has(token));
}

function uniqueTerms(terms: string[]): string[] {
  return [...new Set(terms)];
}

function normalizePhrase(value: string): string {
  return tokenize(value).join(" ");
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function tokenVariants(token: string): string[] {
  if (token.endsWith("s") && token.length > 3) {
    return [token, token.slice(0, -1)];
  }
  return [token];
}

export interface DocumentationPageSource {
  slug: string;
  title: string;
  markdownUrl: string;
  canonicalUrl: string;
  sectionPath: string[];
  description?: string;
}

export interface DocumentationSourceIndex {
  fetchedAt: Date;
  sourceUrl: string;
  pages: DocumentationPageSource[];
}

export interface FetchSourceIndexOptions {
  sourceUrl: string;
  fetchImpl?: typeof fetch;
  allowedMarkdownOrigins?: string[];
}

const DEFAULT_ALLOWED_MARKDOWN_ORIGINS = ["https://platform.claude.com", "https://code.claude.com"];
const MARKDOWN_LINK_PATTERN =
  /[-*]\s+\[([^\]]+)\]\((https?:\/\/[^)\s]+\.md(?:[?#][^)\s]+)?)\)(?:\s+-\s+(.+))?/g;

export async function fetchDocumentationSourceIndex(
  options: FetchSourceIndexOptions
): Promise<DocumentationSourceIndex> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(options.sourceUrl);

  if (!response.ok) {
    throw new Error(`Failed to fetch documentation source index: HTTP ${response.status}`);
  }

  const content = await response.text();
  return parseDocumentationSourceIndex(
    content,
    {
      fetchedAt: new Date(),
      sourceUrl: options.sourceUrl
    },
    { allowedMarkdownOrigins: options.allowedMarkdownOrigins ?? defaultAllowedOrigins(options.sourceUrl) }
  );
}

export function parseDocumentationSourceIndex(
  content: string,
  metadata: Pick<DocumentationSourceIndex, "fetchedAt" | "sourceUrl">,
  options: { allowedMarkdownOrigins?: string[] } = {}
): DocumentationSourceIndex {
  const pages: DocumentationPageSource[] = [];
  const seenUrls = new Set<string>();
  const headingStack: Array<{ level: number; title: string }> = [];

  for (const line of content.split(/\r?\n/)) {
    const headingMatch = /^(#{2,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = cleanInlineText(headingMatch[2]);
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, title });
      continue;
    }

    for (const match of line.matchAll(MARKDOWN_LINK_PATTERN)) {
      const title = cleanInlineText(match[1]);
      const markdownUrl = normalizeUrl(match[2]);
      const description = match[3]?.trim();

      if (!isAllowedMarkdownDocsUrl(markdownUrl, options.allowedMarkdownOrigins) || seenUrls.has(markdownUrl)) {
        continue;
      }

      seenUrls.add(markdownUrl);
      pages.push({
        slug: slugFromMarkdownUrl(markdownUrl),
        title,
        markdownUrl,
        canonicalUrl: canonicalUrlFromMarkdownUrl(markdownUrl),
        sectionPath: headingStack.map((heading) => heading.title),
        ...(description ? { description } : {})
      });
    }
  }

  return {
    ...metadata,
    pages
  };
}

export function isAllowedMarkdownDocsUrl(
  url: string,
  allowedOrigins: string[] = DEFAULT_ALLOWED_MARKDOWN_ORIGINS
): boolean {
  try {
    const parsed = new URL(url);
    const allowedOrigin = parsed.origin === "https://platform.claude.com" || allowedOrigins.includes(parsed.origin);
    return (
      (parsed.protocol === "https:" || parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      allowedOrigin &&
      parsed.pathname.startsWith("/docs/") &&
      !parsed.pathname.includes("/api/") &&
      parsed.pathname.endsWith(".md")
    );
  } catch {
    return false;
  }
}

export function canonicalUrlFromMarkdownUrl(markdownUrl: string): string {
  const parsed = new URL(markdownUrl);
  parsed.pathname = parsed.pathname.replace(/\.md$/, "");
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

export function slugFromMarkdownUrl(markdownUrl: string): string {
  const parsed = new URL(markdownUrl);
  return parsed.pathname.replace(/^\/docs\/en\//, "").replace(/^\/docs\//, "").replace(/\.md$/, "");
}

function normalizeUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function cleanInlineText(text: string): string {
  return text.replace(/`/g, "").trim();
}

function defaultAllowedOrigins(rawUrl: string): string[] {
  return [...new Set([...DEFAULT_ALLOWED_MARKDOWN_ORIGINS, ...sourceOrigin(rawUrl)])];
}

function sourceOrigin(rawUrl: string): string[] {
  try {
    return [new URL(rawUrl).origin];
  } catch {
    return [];
  }
}

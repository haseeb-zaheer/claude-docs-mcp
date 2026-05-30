import { createHash } from "node:crypto";

import type { StoredPage, PageContentMetadata } from "../store/database.js";

export type FetchMarkdownResult =
  | {
      status: "fetched";
      page: StoredPage;
      content: string;
      contentHash: string;
      etag?: string;
      lastModified?: string;
      httpStatus: number;
      fetchedAt: Date;
      checkedAt: Date;
    }
  | {
      status: "unchanged";
      page: StoredPage;
      httpStatus: 304;
      checkedAt: Date;
    };

export interface FetchMarkdownPageOptions {
  page: StoredPage;
  previous?: PageContentMetadata;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export async function fetchMarkdownPage(options: FetchMarkdownPageOptions): Promise<FetchMarkdownResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = new Headers();

  if (options.previous?.etag) {
    headers.set("If-None-Match", options.previous.etag);
  }
  if (options.previous?.lastModified) {
    headers.set("If-Modified-Since", options.previous.lastModified);
  }

  const response = await fetchImpl(options.page.markdownUrl, { headers });
  const checkedAt = options.now?.() ?? new Date();

  if (response.status === 304) {
    return {
      status: "unchanged",
      page: options.page,
      httpStatus: 304,
      checkedAt
    };
  }

  if (!response.ok) {
    throw new Error(`Failed to fetch ${options.page.markdownUrl}: HTTP ${response.status}`);
  }

  const content = await response.text();
  return {
    status: "fetched",
    page: options.page,
    content,
    contentHash: hashContent(content),
    etag: response.headers.get("etag") ?? undefined,
    lastModified: response.headers.get("last-modified") ?? undefined,
    httpStatus: response.status,
    fetchedAt: checkedAt,
    checkedAt
  };
}

export function hashContent(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}


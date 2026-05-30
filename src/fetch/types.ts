export interface FetchMetadata {
  etag?: string;
  lastModified?: string;
  fetchedAt: Date;
  status: number;
}

export interface FetchedMarkdownPage {
  markdownUrl: string;
  content: string;
  metadata: FetchMetadata;
}


import { chunkMarkdownPage } from "./chunk.js";
import type { DocsStore } from "../store/database.js";

export interface IndexPageResult {
  slug: string;
  chunkCount: number;
}

export function indexPageContent(store: DocsStore, slug: string): IndexPageResult | undefined {
  const pageContent = store.getPageContent(slug);
  if (!pageContent) {
    return undefined;
  }

  const chunks = chunkMarkdownPage({
    slug,
    sourceTitle: pageContent.page.title,
    content: pageContent.content
  });
  store.replacePageChunks(slug, chunks);

  return {
    slug,
    chunkCount: chunks.length
  };
}


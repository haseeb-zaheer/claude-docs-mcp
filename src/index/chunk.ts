export interface MarkdownChunk {
  id: string;
  slug: string;
  title: string;
  headingPath: string[];
  content: string;
  ordinal: number;
  contentHash: string;
}

export interface ChunkMarkdownPageInput {
  slug: string;
  sourceTitle: string;
  content: string;
  maxChunkChars?: number;
  minChunkChars?: number;
}

const DEFAULT_MAX_CHUNK_CHARS = 4000;
const DEFAULT_MIN_CHUNK_CHARS = 200;

export function chunkMarkdownPage(input: ChunkMarkdownPageInput): MarkdownChunk[] {
  const maxChunkChars = input.maxChunkChars ?? DEFAULT_MAX_CHUNK_CHARS;
  const minChunkChars = input.minChunkChars ?? DEFAULT_MIN_CHUNK_CHARS;
  const title = extractPageTitle(input.content) ?? input.sourceTitle;
  const rawChunks = splitByHeadings(input.slug, title, input.content);
  const mergedChunks = mergeTinyChunks(rawChunks, maxChunkChars, minChunkChars);
  const finalChunks = mergedChunks.flatMap((chunk) => splitOversizedChunk(chunk, maxChunkChars));

  return finalChunks.map((chunk, ordinal) => {
    const contentHash = hashString(chunk.content);
    return {
      ...chunk,
      ordinal,
      contentHash,
      id: `${input.slug}:${ordinal}:${contentHash.slice(0, 12)}`
    };
  });
}

function splitByHeadings(slug: string, title: string, content: string): MarkdownChunk[] {
  const chunks: Array<Omit<MarkdownChunk, "id" | "ordinal" | "contentHash">> = [];
  const headingStack: Array<{ level: number; title: string }> = [];
  let currentLines: string[] = [];
  let currentHeadingPath: string[] = [];

  const flush = (): void => {
    const chunkContent = currentLines.join("\n").trim();
    if (!chunkContent) {
      currentLines = [];
      return;
    }
    chunks.push({
      slug,
      title,
      headingPath: currentHeadingPath,
      content: chunkContent
    });
    currentLines = [];
  };

  for (const line of content.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      const headingTitle = cleanHeading(heading[2]);
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, title: headingTitle });
      currentHeadingPath = headingStack.map((item) => item.title);
    }
    currentLines.push(line);
  }

  flush();

  if (chunks.length === 0 && content.trim()) {
    chunks.push({
      slug,
      title,
      headingPath: [],
      content: content.trim()
    });
  }

  return chunks.map((chunk, ordinal) => ({
    ...chunk,
    id: "",
    ordinal,
    contentHash: ""
  }));
}

function mergeTinyChunks(chunks: MarkdownChunk[], maxChunkChars: number, minChunkChars: number): MarkdownChunk[] {
  const merged: MarkdownChunk[] = [];
  for (const chunk of chunks) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      sameHeadingPath(previous.headingPath, chunk.headingPath) &&
      chunk.content.length < minChunkChars &&
      previous.content.length + chunk.content.length + 2 <= maxChunkChars
    ) {
      previous.content = `${previous.content}\n\n${chunk.content}`;
      continue;
    }
    merged.push({ ...chunk });
  }
  return merged;
}

function sameHeadingPath(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function splitOversizedChunk(chunk: MarkdownChunk, maxChunkChars: number): MarkdownChunk[] {
  if (chunk.content.length <= maxChunkChars) {
    return [chunk];
  }

  const chunks: MarkdownChunk[] = [];
  let current = "";
  for (const paragraph of chunk.content.split(/\n\s*\n/)) {
    if (!current) {
      current = paragraph;
      continue;
    }
    if (current.length + paragraph.length + 2 <= maxChunkChars) {
      current = `${current}\n\n${paragraph}`;
      continue;
    }
    chunks.push({ ...chunk, content: current.trim() });
    current = paragraph;
  }
  if (current.trim()) {
    chunks.push({ ...chunk, content: current.trim() });
  }

  return chunks;
}

export function extractPageTitle(content: string): string | undefined {
  const match = /^#\s+(.+?)\s*$/m.exec(content);
  return match ? cleanHeading(match[1]) : undefined;
}

function cleanHeading(heading: string): string {
  return heading.replace(/`/g, "").trim();
}

function hashString(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

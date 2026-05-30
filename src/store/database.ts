import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { DocumentationPageSource } from "../docs/source.js";
import type { MarkdownChunk } from "../index/chunk.js";
import type { CacheStatus } from "./types.js";
import { resolveCacheDir } from "./cache-dir.js";

export interface OpenDocsStoreOptions {
  cacheDir?: string;
  databasePath?: string;
}

export interface RefreshRunInput {
  mode: string;
  sourceUrl: string;
}

export interface CompleteRefreshRunInput {
  discovered: number;
  fetched: number;
  unchanged: number;
  failed: number;
  skipped: number;
  indexed: number;
  errorSummary?: string;
}

export interface StoredPage {
  slug: string;
  title: string;
  description?: string;
  sectionPath: string[];
  markdownUrl: string;
  canonicalUrl: string;
  active: boolean;
}

export interface PageContentMetadata {
  slug: string;
  contentHash: string;
  etag?: string;
  lastModified?: string;
  fetchedAt: Date;
  checkedAt: Date;
}

export interface SavePageContentInput {
  slug: string;
  content: string;
  contentHash: string;
  etag?: string;
  lastModified?: string;
  httpStatus: number;
  fetchedAt: Date;
  checkedAt: Date;
}

export interface StoredPageContent {
  page: StoredPage;
  content: string;
  contentHash: string;
  etag?: string;
  lastModified?: string;
  fetchedAt: Date;
  checkedAt: Date;
}

export interface ListedPage extends StoredPage {
  hasContent: boolean;
  hasIndex: boolean;
  fetchedAt?: Date;
  checkedAt?: Date;
}

export interface SearchChunksOptions {
  query: string;
  limit?: number;
}

export interface SearchChunkResult {
  chunkId: string;
  slug: string;
  title: string;
  headingPath: string[];
  content: string;
  markdownUrl: string;
  canonicalUrl: string;
  fetchedAt?: Date;
  score: number;
}

const SCHEMA_VERSION = 1;

export class DocsStore {
  readonly cacheDir: string;
  readonly databasePath: string;
  readonly db: Database.Database;

  private constructor(cacheDir: string, databasePath: string, db: Database.Database) {
    this.cacheDir = cacheDir;
    this.databasePath = databasePath;
    this.db = db;
  }

  static open(options: OpenDocsStoreOptions = {}): DocsStore {
    const cacheDir = options.cacheDir ?? resolveCacheDir();
    mkdirSync(cacheDir, { recursive: true });
    const databasePath = options.databasePath ?? join(cacheDir, "claude-docs.sqlite");
    const db = new Database(databasePath);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    migrate(db);
    return new DocsStore(cacheDir, databasePath, db);
  }

  close(): void {
    this.db.close();
  }

  upsertDiscoveredPages(pages: DocumentationPageSource[], sourceUrl: string, discoveredAt: Date): void {
    const upsert = this.db.prepare(`
      INSERT INTO pages (
        slug, title, description, section_path_json, markdown_url, canonical_url,
        source_url, active, first_seen_at, last_seen_at, updated_at
      )
      VALUES (
        @slug, @title, @description, @sectionPathJson, @markdownUrl, @canonicalUrl,
        @sourceUrl, 1, @seenAt, @seenAt, @seenAt
      )
      ON CONFLICT(slug) DO UPDATE SET
        title = excluded.title,
        description = excluded.description,
        section_path_json = excluded.section_path_json,
        markdown_url = excluded.markdown_url,
        canonical_url = excluded.canonical_url,
        source_url = excluded.source_url,
        active = 1,
        last_seen_at = excluded.last_seen_at,
        updated_at = excluded.updated_at
    `);

    const markInactive = this.db.prepare(`
      UPDATE pages
      SET active = 0, updated_at = @seenAt
      WHERE source_url = @sourceUrl
    `);

    const transaction = this.db.transaction(() => {
      markInactive.run({ sourceUrl, seenAt: discoveredAt.toISOString() });

      for (const page of pages) {
        upsert.run({
          slug: page.slug,
          title: page.title,
          description: page.description ?? null,
          sectionPathJson: JSON.stringify(page.sectionPath),
          markdownUrl: page.markdownUrl,
          canonicalUrl: page.canonicalUrl,
          sourceUrl,
          seenAt: discoveredAt.toISOString()
        });
      }
    });

    transaction();
  }

  findPage(identifier: string): StoredPage | undefined {
    const row = this.db
      .prepare(
        `
        SELECT slug, title, description, section_path_json, markdown_url, canonical_url, active
        FROM pages
        WHERE slug = ? OR markdown_url = ? OR canonical_url = ?
        LIMIT 1
      `
      )
      .get(identifier, identifier, identifier) as PageRow | undefined;

    return row ? pageFromRow(row) : undefined;
  }

  findPageByChunkId(chunkId: string): StoredPage | undefined {
    const row = this.db
      .prepare(
        `
        SELECT p.slug, p.title, p.description, p.section_path_json, p.markdown_url, p.canonical_url, p.active
        FROM chunks c
        JOIN pages p ON p.slug = c.slug
        WHERE c.id = ?
        LIMIT 1
      `
      )
      .get(chunkId) as PageRow | undefined;

    return row ? pageFromRow(row) : undefined;
  }

  listActivePages(limit?: number): StoredPage[] {
    const rows = this.db
      .prepare(
        `
        SELECT slug, title, description, section_path_json, markdown_url, canonical_url, active
        FROM pages
        WHERE active = 1
        ORDER BY slug
        ${limit ? "LIMIT @limit" : ""}
      `
      )
      .all(limit ? { limit } : {}) as PageRow[];

    return rows.map(pageFromRow);
  }

  listPagesWithCacheStatus(limit?: number): ListedPage[] {
    const rows = this.db
      .prepare(
        `
        SELECT
          p.slug, p.title, p.description, p.section_path_json, p.markdown_url, p.canonical_url, p.active,
          pc.fetched_at, pc.checked_at,
          CASE WHEN pc.slug IS NULL THEN 0 ELSE 1 END AS has_content,
          CASE WHEN EXISTS (SELECT 1 FROM chunks c WHERE c.slug = p.slug LIMIT 1) THEN 1 ELSE 0 END AS has_index
        FROM pages p
        LEFT JOIN page_content pc ON pc.slug = p.slug
        WHERE p.active = 1
        ORDER BY p.slug
        ${limit ? "LIMIT @limit" : ""}
      `
      )
      .all(limit ? { limit } : {}) as ListedPageRow[];

    return rows.map((row) => ({
      ...pageFromRow(row),
      hasContent: row.has_content === 1,
      hasIndex: row.has_index === 1,
      ...(row.fetched_at ? { fetchedAt: new Date(row.fetched_at) } : {}),
      ...(row.checked_at ? { checkedAt: new Date(row.checked_at) } : {})
    }));
  }

  countContentPages(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS count FROM page_content").get() as CountRow;
    return row.count;
  }

  getPageContentMetadata(slug: string): PageContentMetadata | undefined {
    const row = this.db
      .prepare(
        `
        SELECT slug, content_hash, etag, last_modified, fetched_at, checked_at
        FROM page_content
        WHERE slug = ?
      `
      )
      .get(slug) as PageContentMetadataRow | undefined;

    return row
      ? {
          slug: row.slug,
          contentHash: row.content_hash,
          ...(row.etag ? { etag: row.etag } : {}),
          ...(row.last_modified ? { lastModified: row.last_modified } : {}),
          fetchedAt: new Date(row.fetched_at),
          checkedAt: new Date(row.checked_at)
        }
      : undefined;
  }

  getPageContent(slug: string): StoredPageContent | undefined {
    const row = this.db
      .prepare(
        `
        SELECT
          p.slug, p.title, p.description, p.section_path_json, p.markdown_url, p.canonical_url, p.active,
          pc.content, pc.content_hash, pc.etag, pc.last_modified, pc.fetched_at, pc.checked_at
        FROM pages p
        JOIN page_content pc ON pc.slug = p.slug
        WHERE p.slug = ?
      `
      )
      .get(slug) as PageContentRow | undefined;

    return row
      ? {
          page: pageFromRow(row),
          content: row.content,
          contentHash: row.content_hash,
          ...(row.etag ? { etag: row.etag } : {}),
          ...(row.last_modified ? { lastModified: row.last_modified } : {}),
          fetchedAt: new Date(row.fetched_at),
          checkedAt: new Date(row.checked_at)
        }
      : undefined;
  }

  savePageContent(input: SavePageContentInput): void {
    this.db
      .prepare(
        `
        INSERT INTO page_content (
          slug, content, content_hash, etag, last_modified, http_status,
          fetched_at, checked_at, failure_count, last_error
        )
        VALUES (
          @slug, @content, @contentHash, @etag, @lastModified, @httpStatus,
          @fetchedAt, @checkedAt, 0, NULL
        )
        ON CONFLICT(slug) DO UPDATE SET
          content = excluded.content,
          content_hash = excluded.content_hash,
          etag = excluded.etag,
          last_modified = excluded.last_modified,
          http_status = excluded.http_status,
          fetched_at = excluded.fetched_at,
          checked_at = excluded.checked_at,
          failure_count = 0,
          last_error = NULL
      `
      )
      .run({
        slug: input.slug,
        content: input.content,
        contentHash: input.contentHash,
        etag: input.etag ?? null,
        lastModified: input.lastModified ?? null,
        httpStatus: input.httpStatus,
        fetchedAt: input.fetchedAt.toISOString(),
        checkedAt: input.checkedAt.toISOString()
      });
  }

  markPageContentUnchanged(slug: string, checkedAt: Date, httpStatus = 304): void {
    this.db
      .prepare(
        `
        UPDATE page_content
        SET checked_at = @checkedAt,
            http_status = @httpStatus,
            last_error = NULL
        WHERE slug = @slug
      `
      )
      .run({
        slug,
        checkedAt: checkedAt.toISOString(),
        httpStatus
      });
  }

  hasChunks(slug: string): boolean {
    const row = this.db.prepare("SELECT COUNT(*) AS count FROM chunks WHERE slug = ?").get(slug) as CountRow;
    return row.count > 0;
  }

  replacePageChunks(slug: string, chunks: MarkdownChunk[], createdAt = new Date()): void {
    const deleteChunks = this.db.prepare("DELETE FROM chunks WHERE slug = ?");
    const deleteFts = this.db.prepare("DELETE FROM chunks_fts WHERE slug = ?");
    const insertChunk = this.db.prepare(`
      INSERT INTO chunks (
        id, slug, ordinal, title, heading_path_json, content, content_hash, created_at
      )
      VALUES (
        @id, @slug, @ordinal, @title, @headingPathJson, @content, @contentHash, @createdAt
      )
    `);
    const insertFts = this.db.prepare(`
      INSERT INTO chunks_fts (chunk_id, slug, title, heading_path, content)
      VALUES (@id, @slug, @title, @headingPath, @content)
    `);

    const transaction = this.db.transaction(() => {
      deleteFts.run(slug);
      deleteChunks.run(slug);
      for (const chunk of chunks) {
        insertChunk.run({
          id: chunk.id,
          slug,
          ordinal: chunk.ordinal,
          title: chunk.title,
          headingPathJson: JSON.stringify(chunk.headingPath),
          content: chunk.content,
          contentHash: chunk.contentHash,
          createdAt: createdAt.toISOString()
        });
        insertFts.run({
          id: chunk.id,
          slug,
          title: chunk.title,
          headingPath: chunk.headingPath.join(" > "),
          content: chunk.content
        });
      }
    });

    transaction();
  }

  searchChunks(options: SearchChunksOptions): SearchChunkResult[] {
    const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
    const query = normalizeFtsQuery(options.query);
    if (!query) {
      return [];
    }

    const rows = this.db
      .prepare(
        `
        SELECT
          c.id AS chunk_id,
          c.slug,
          c.title,
          c.heading_path_json,
          c.content,
          p.markdown_url,
          p.canonical_url,
          pc.fetched_at,
          bm25(chunks_fts, 5.0, 3.0, 1.0) AS score
        FROM chunks_fts
        JOIN chunks c ON c.id = chunks_fts.chunk_id
        JOIN pages p ON p.slug = c.slug
        LEFT JOIN page_content pc ON pc.slug = c.slug
        WHERE chunks_fts MATCH @query
        ORDER BY score ASC
        LIMIT @limit
      `
      )
      .all({ query, limit }) as SearchChunkRow[];

    return rows.map((row) => ({
      chunkId: row.chunk_id,
      slug: row.slug,
      title: row.title,
      headingPath: JSON.parse(row.heading_path_json) as string[],
      content: row.content,
      markdownUrl: row.markdown_url,
      canonicalUrl: row.canonical_url,
      ...(row.fetched_at ? { fetchedAt: new Date(row.fetched_at) } : {}),
      score: row.score
    }));
  }

  startRefreshRun(input: RefreshRunInput, startedAt = new Date()): number {
    const result = this.db
      .prepare(
        `
        INSERT INTO refresh_runs (mode, source_url, started_at)
        VALUES (?, ?, ?)
      `
      )
      .run(input.mode, input.sourceUrl, startedAt.toISOString());

    return Number(result.lastInsertRowid);
  }

  completeRefreshRun(id: number, input: CompleteRefreshRunInput, completedAt = new Date()): void {
    this.db
      .prepare(
        `
        UPDATE refresh_runs
        SET completed_at = @completedAt,
            discovered = @discovered,
            fetched = @fetched,
            unchanged = @unchanged,
            failed = @failed,
            skipped = @skipped,
            indexed = @indexed,
            error_summary = @errorSummary
        WHERE id = @id
      `
      )
      .run({
        id,
        completedAt: completedAt.toISOString(),
        ...input,
        errorSummary: input.errorSummary ?? null
      });
  }

  getStatus(): CacheStatus {
    const pageCount = this.db.prepare("SELECT COUNT(*) AS count FROM pages WHERE active = 1").get() as CountRow;
    const chunkCount = this.db.prepare("SELECT COUNT(*) AS count FROM chunks").get() as CountRow;
    const lastIndexSync = this.db
      .prepare("SELECT MAX(completed_at) AS value FROM refresh_runs WHERE mode = 'index-only'")
      .get() as ValueRow;
    const lastContentRefresh = this.db
      .prepare("SELECT MAX(completed_at) AS value FROM refresh_runs WHERE mode IN ('changed', 'full')")
      .get() as ValueRow;

    return {
      cacheDir: this.cacheDir,
      pageCount: pageCount.count,
      indexedChunkCount: chunkCount.count,
      ...(lastIndexSync.value ? { lastIndexSync: new Date(lastIndexSync.value) } : {}),
      ...(lastContentRefresh.value ? { lastContentRefresh: new Date(lastContentRefresh.value) } : {})
    };
  }
}

interface CountRow {
  count: number;
}

interface ValueRow {
  value: string | null;
}

interface PageRow {
  slug: string;
  title: string;
  description: string | null;
  section_path_json: string;
  markdown_url: string;
  canonical_url: string;
  active: 0 | 1;
}

interface PageContentMetadataRow {
  slug: string;
  content_hash: string;
  etag: string | null;
  last_modified: string | null;
  fetched_at: string;
  checked_at: string;
}

interface PageContentRow extends PageRow {
  content: string;
  content_hash: string;
  etag: string | null;
  last_modified: string | null;
  fetched_at: string;
  checked_at: string;
}

interface ListedPageRow extends PageRow {
  fetched_at: string | null;
  checked_at: string | null;
  has_content: 0 | 1;
  has_index: 0 | 1;
}

interface SearchChunkRow {
  chunk_id: string;
  slug: string;
  title: string;
  heading_path_json: string;
  content: string;
  markdown_url: string;
  canonical_url: string;
  fetched_at: string | null;
  score: number;
}

function pageFromRow(row: PageRow): StoredPage {
  return {
    slug: row.slug,
    title: row.title,
    ...(row.description ? { description: row.description } : {}),
    sectionPath: JSON.parse(row.section_path_json) as string[],
    markdownUrl: row.markdown_url,
    canonicalUrl: row.canonical_url,
    active: row.active === 1
  };
}

function normalizeFtsQuery(query: string): string {
  return query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .map((token) => token.trim().replace(/[^a-z0-9_]/g, ""))
    .filter(Boolean)
    .map((token) => `${token}*`)
    .join(" ");
}

function migrate(db: Database.Database): void {
  const currentVersion = Number((db.pragma("user_version", { simple: true }) as number) ?? 0);
  if (currentVersion > SCHEMA_VERSION) {
    throw new Error(`Unsupported database schema version ${currentVersion}`);
  }

  if (currentVersion < 1) {
    db.exec(`
      CREATE TABLE pages (
        slug TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        section_path_json TEXT NOT NULL,
        markdown_url TEXT NOT NULL UNIQUE,
        canonical_url TEXT NOT NULL UNIQUE,
        source_url TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE page_content (
        slug TEXT PRIMARY KEY REFERENCES pages(slug) ON DELETE CASCADE,
        content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        etag TEXT,
        last_modified TEXT,
        http_status INTEGER NOT NULL,
        fetched_at TEXT NOT NULL,
        checked_at TEXT NOT NULL,
        failure_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE TABLE chunks (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL REFERENCES pages(slug) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL,
        title TEXT NOT NULL,
        heading_path_json TEXT NOT NULL,
        content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE chunks_fts USING fts5(
        chunk_id UNINDEXED,
        slug UNINDEXED,
        title,
        heading_path,
        content
      );

      CREATE TABLE refresh_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mode TEXT NOT NULL,
        source_url TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        discovered INTEGER NOT NULL DEFAULT 0,
        fetched INTEGER NOT NULL DEFAULT 0,
        unchanged INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        skipped INTEGER NOT NULL DEFAULT 0,
        indexed INTEGER NOT NULL DEFAULT 0,
        error_summary TEXT
      );

      CREATE INDEX idx_pages_active ON pages(active);
      CREATE INDEX idx_page_content_checked_at ON page_content(checked_at);
      CREATE INDEX idx_chunks_slug ON chunks(slug);
      PRAGMA user_version = 1;
    `);
  }
}

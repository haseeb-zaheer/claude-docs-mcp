# Architecture

This document is the living technical design for the Claude Docs MCP server. Update it as implementation decisions are made. If code behavior differs from this document, either update the code or update this document in the same change.

## Current Status

The project is a usable stdio MCP server from a clone/build workflow. It discovers public Claude documentation sources, fetches Markdown pages into a local SQLite cache, indexes heading-aware chunks in SQLite FTS, and exposes MCP tools for search, read, list, refresh, and status.

GitHub release is the current target. npm publishing is deferred.

Stack:

- TypeScript
- Node.js
- MCP SDK over stdio
- Local SQLite metadata and FTS index through `better-sqlite3`
- Runtime fetching from official Claude documentation Markdown sources

## System Overview

```text
MCP client
  |
  | stdio MCP
  v
claude-docs-mcp
  |
  +-- Source discovery: llms.txt
  +-- Fetcher: Markdown pages with conditional HTTP
  +-- Store: local SQLite metadata and content cache
  +-- Indexer: Markdown heading chunks and FTS
  +-- Tools: search, read, list, refresh, status
```

## Design Principles

- Fetch from official public documentation sources at runtime.
- Do not commit or bundle fetched documentation in the repo.
- Make results source-attributed.
- Keep baseline functionality local and API-key free.
- Prefer simple deterministic retrieval before semantic retrieval.
- Avoid hidden background network behavior that users cannot inspect.
- Keep refresh behavior polite and cache-aware.

## Main Components

### MCP Server

Owns MCP tool registration, input validation, output shaping, and transport. Tools are registered with `McpServer.registerTool` and zod input schemas.

Transport:

- stdio through `StdioServerTransport`

Tools:

- `search_claude_docs`
- `read_claude_doc`
- `list_claude_docs`
- `refresh_claude_docs`
- `get_claude_docs_status`

Tool responses return JSON-formatted text content for broad MCP client compatibility:

```json
{
  "content": [
    {
      "type": "text",
      "text": "{ ...pretty printed JSON... }"
    }
  ]
}
```

`search_claude_docs` is cache-first. If no local source index exists, it returns `needsRefresh: true` with a message telling the user to call `refresh_claude_docs`; it does not perform a hidden full crawl.

Search responses include:

- `results`: backward-compatible chunk search results.
- `pageSuggestions`: page metadata matches from known documentation titles, slugs, descriptions, and section paths.

`read_claude_doc` accepts a slug, canonical URL, Markdown URL, or search chunk ID. If the page is known but content is missing, it fetches and indexes that page only.

`refresh_claude_docs` defaults to `changed`, uses conservative concurrency, and returns refresh counts plus cache status.

`get_claude_docs_status` reports cache directory, page and chunk counts, freshness, configured source indexes, background refresh setting, and the Linux-first support note.

### Executable Entrypoint

Provides the local process that MCP clients launch over stdio.

Required behavior:

- Running `claude-docs-mcp` starts the stdio MCP server.
- Running `claude-docs-mcp serve` is an explicit alias.
- Running `node /absolute/path/to/dist/cli/index.js` works after clone/build.
- stdout is reserved for MCP JSON-RPC traffic; logs must use stderr or a file.

Implemented server flags:

- `--cache-dir <path>`
- `--concurrency <n>`
- `--source-index-url <url>`; may be repeated to override the default source list
- `--log-level <silent|error|warn|info|debug>`
- `--no-background-refresh`

Source index environment overrides:

- `CLAUDE_DOCS_MCP_SOURCE_INDEX_URLS`: comma-separated source index URLs.
- `CLAUDE_DOCS_MCP_SOURCE_INDEX_URL`: legacy single-source override.

Deferred convenience commands:

- `refresh`
- `status`
- `clear-cache`

These are not required for the first usable MCP release because refresh and status are exposed through MCP tools.

### Source Discovery

Default sources:

- `https://platform.claude.com/llms.txt`
- `https://code.claude.com/docs/llms.txt`

Secondary sources:

- `https://platform.claude.com/llms-full.txt`
- `https://platform.claude.com/sitemap.xml`

Responsibilities:

- Fetch configured source indexes.
- Parse Markdown links to documentation `.md` files.
- Normalize URLs and slugs.
- Detect newly added, changed, or removed pages.

Concrete source records contain:

- `slug`: stable path derived from `/docs/en/...` without `.md`.
- `title`: Markdown link text from `llms.txt`.
- `description`: optional text after ` - ` in the list item.
- `sectionPath`: nearest Markdown heading stack from `llms.txt`.
- `markdownUrl`: normalized `.md` URL without query/hash.
- `canonicalUrl`: `markdownUrl` without the `.md` suffix.

Accepted page URLs must be HTTPS, hosted by `platform.claude.com` or `code.claude.com`, under `/docs/`, outside `/api/`, and end in `.md`. Localhost and fixture origins are allowed only when the source index is served from that origin.

### Fetcher

Responsibilities:

- Fetch Markdown pages.
- Send conditional request headers where metadata exists.
- Persist response metadata.
- Retry transient failures with backoff.
- Enforce conservative concurrency.

Important metadata:

- Canonical URL
- Markdown URL
- `ETag`
- `Last-Modified`
- content hash
- HTTP status
- fetched timestamp
- failure details

HTTP behavior:

- `ETag` is sent as `If-None-Match`.
- `Last-Modified` is sent as `If-Modified-Since`.
- `200` responses replace stored Markdown content and metadata.
- `304` responses update the checked timestamp without replacing content.
- Transient network errors and HTTP `429`, `500`, `502`, `503`, and `504` are retried up to three attempts with bounded exponential backoff.
- Default fetch concurrency is `3`.

### Store

Store:

- SQLite database under the local cache directory.
- `better-sqlite3` is the v1 SQLite dependency.

Tables:

- `pages`: discovered docs pages and metadata, keyed by slug.
- `page_content`: latest fetched Markdown, HTTP metadata, content hash, and timestamps.
- `chunks`: heading-aware searchable chunks.
- `refresh_runs`: refresh history and summary counts.
- `chunks_fts`: FTS5 virtual table for chunk search.

Migrations are managed with SQLite `PRAGMA user_version`; the current schema version is `1`.

### Indexer

Responsibilities:

- Convert Markdown pages into chunks.
- Preserve heading hierarchy.
- Keep chunks small enough for MCP results.
- Populate FTS index.
- Generate snippets for search results.

Initial chunking strategy:

- Split by Markdown headings.
- Carry parent heading path.
- Merge very small adjacent chunks where useful.
- Split very large chunks by paragraph while preserving heading context.
- Derive the page title from the first H1 when present; otherwise use the discovered source title.
- Use deterministic chunk IDs derived from slug, ordinal, and content hash.
- Re-index fetched pages during refresh; unchanged pages are indexed only when chunks are missing.

### Search

Current strategy:

- SQLite FTS5 over chunk title, heading path, and content.
- Boost title and heading matches for chunk results.
- Return focused snippets and official URLs in the backward-compatible `results` array.
- Query terms are normalized into safe FTS prefix tokens.
- Chunk results are limited to `8` by default and capped at `20`.
- Page metadata search ranks active pages by deterministic token overlap against title, slug, description, and section path.
- Page metadata ranking boosts multi-term coverage so focused matches like Agent SDK pages beat broad one-token matches.
- Page suggestions prefer exact title phrase matches, then title token matches, then slug/path matches, then description and section path matches.
- Simple plural token variants are matched so paths such as `agents-and-tools` can satisfy `agent`.
- Page suggestions include official URLs, cache/index flags, matched terms, and a short match reason.
- Page suggestions are capped separately at `10` and can appear even when chunk results are empty or sparse.
- The optional `section` filter applies to both chunk results and page suggestions.

Agent workflow:

1. Call `search_claude_docs`, for example with `query: "agent sdk"`.
2. Inspect `results` for specific content snippets and `pageSuggestions` for page-level discovery.
3. Call `read_claude_doc` with the selected page suggestion slug, canonical URL, Markdown URL, or a chunk ID.

Potential later strategy:

- Optional embedding index.
- Hybrid FTS plus semantic reranking.

## Cache and Freshness

Default cache location should be outside the repository:

- Use `CLAUDE_DOCS_MCP_CACHE_DIR` when set.
- Else use `XDG_CACHE_HOME/claude-docs-mcp` when set.
- Else use platform-appropriate user cache directory:
  - Linux: `~/.cache/claude-docs-mcp`
  - macOS: `~/Library/Caches/claude-docs-mcp`
  - Windows: `%LOCALAPPDATA%/claude-docs-mcp`

Refresh model:

- Index refresh discovers the current page list from all configured `llms.txt` source indexes.
- Content refresh fetches pages using conditional HTTP.
- Search should use local cache first.
- Users can manually refresh via MCP tool.

Refresh modes:

- `index-only`: fetches and stores the `llms.txt` page list, then skips page content.
- `changed`: discovers pages and conditionally fetches active pages using stored metadata.
- `full`: discovers pages and attempts all selected active pages, still sending conditional headers when available.

Refresh runs persist discovered, fetched, unchanged, failed, skipped, and indexed counts.
If one configured source index fails, refresh continues with the sources that succeeded and records the failed source URL in the summary errors.

## Error Handling

Expected behavior:

- Network failures should not crash search if cached content exists.
- Refresh summaries should include failed URLs and error counts.
- MCP tools should return actionable errors with source context.
- Invalid user inputs should fail validation before touching the store or network.

## Security Model

- Fetched Markdown is untrusted text.
- Do not execute code blocks from documentation.
- Do not fetch authenticated pages.
- Do not bypass `robots.txt`, Cloudflare, auth, or rate limits.
- No telemetry in the initial implementation.
- No secrets required for baseline usage.

## Testing Strategy

Default validation remains deterministic and suitable for CI-style local runs:

- `llms.txt` parser fixtures.
- URL normalization.
- Cache directory resolution.
- Conditional request behavior with mocked HTTP.
- Markdown chunking.
- SQLite schema and migrations.
- FTS ranking shape.
- MCP tool input/output contracts.
- Entrypoint smoke behavior.

The MCP protocol suite runs with:

```bash
npm run test:mcp
```

It builds the server, starts `node dist/cli/index.js` over stdio with a temp cache, serves local fixture source indexes plus Markdown docs, and validates JSON-RPC `initialize`, `tools/list`, and `tools/call` behavior for the five tools. It covers first-run `needsRefresh`, refresh summaries, multi-source discovery, list filtering, search relevance, read by slug/URL/chunk ID, section extraction, truncation, validation errors, upstream failures, and stdout protocol cleanliness.

Live upstream validation is explicitly gated:

```bash
RUN_LIVE_MCP_TESTS=1 npm run test:live
```

This uses a temp cache and the real Platform plus Claude Code source indexes. It validates refresh, status, list, read, and search flows with broad stable topics such as Messages, tool use, prompt caching, structured outputs, and Agent SDK. Assertions check official Claude docs URLs, non-empty readable Markdown, and broad relevance terms instead of brittle exact ranking.

Codex-client validation is also explicitly gated:

```bash
RUN_CODEX_MCP_TESTS=1 npm run test:codex
```

This launches `codex exec --json --ephemeral` with temporary `-c mcp_servers.claude_docs...` overrides pointing at the built stdio server and a temp cache. It parses JSONL events, asserts MCP tool-call events against the local server, and checks the final answer cites official Claude docs URLs with expected factual anchors.

The live and Codex suites are intentionally excluded from default `npm test` and default CI because they depend on network access, upstream documentation availability, local Codex auth, and model behavior.

## Open Technical Decisions

- Whether to package built `dist` in git or only in npm.
- Whether background refresh should do any automatic stale refresh in a later version.
- Whether deferred admin CLI commands are worth adding after the MCP server is usable.
- Whether semantic search belongs in v1 or a later optional layer.

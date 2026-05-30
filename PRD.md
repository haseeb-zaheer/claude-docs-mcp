# PRD: Claude Docs MCP Server

## Product Summary

Build a public, unofficial MCP server that lets AI coding tools search and read up-to-date Claude documentation efficiently. Users should be able to clone the repository, install dependencies, run the MCP server locally, and connect it to MCP-compatible clients such as Claude Code, Claude Desktop, Cursor, or other developer agents.

The server should fetch documentation from official public Claude documentation sources at runtime, cache it locally, and expose focused MCP tools for search, reading, refresh, and status.

## Current Source Feasibility

As of May 30, 2026, Claude documentation is split across official public documentation sites that expose machine-readable sources:

- `https://platform.claude.com/llms.txt` lists documentation pages and Markdown URLs.
- `https://code.claude.com/docs/llms.txt` lists Claude Code, Agent SDK, slash command, hook, subagent, and related Markdown URLs.
- `https://platform.claude.com/llms-full.txt` provides combined rendered documentation content.
- Individual Markdown pages are available, for example `https://platform.claude.com/docs/en/build-with-claude/overview.md`.
- Claude Code Markdown pages are available, for example `https://code.claude.com/docs/en/agent-sdk/overview.md`.
- `https://platform.claude.com/robots.txt` disallows `/api/` and advertises `https://platform.claude.com/sitemap.xml`.
- Markdown responses include useful cache metadata such as `ETag` and `Last-Modified`.

The project should avoid scraping rendered HTML unless a documented Markdown source is unavailable.

## Target Users

- Developers using Claude Code who want current Claude API and platform docs inside their coding workflow.
- Developers using Cursor, Cline, Continue, Windsurf, or other MCP-compatible tools.
- Teams building with Claude who want repeatable local documentation lookup without pasting pages into prompts.
- Maintainers who want a small, inspectable, public MCP server rather than a hosted third-party docs service.

## Goals

- Provide fast local search over official Claude documentation.
- Keep documentation fresh without aggressive crawling.
- Avoid bundling or redistributing large copies of official documentation in the repository.
- Work with standard MCP clients through stdio transport first.
- Be easy to clone, inspect, run, and package.
- Keep the runtime local by default.
- Make freshness and cache state visible to the user.
- Provide source URLs with every result.

## Non-Goals

- Do not become a general documentation crawler in the first version.
- Do not scrape authenticated Claude Console pages.
- Do not access disallowed `/api/` documentation internals.
- Do not require a hosted database, hosted vector store, or API key for baseline functionality.
- Do not bundle fetched Claude docs in git.
- Do not claim affiliation with Anthropic.
- Do not implement write actions against Anthropic or Claude services.

## Recommended Product Shape

The first public version should be a local TypeScript MCP server that is simple to run from a cloned repository and later publishable as an npm package.

Expected clone usage:

```bash
git clone <repo-url>
cd claude-docs-mcp
npm install
npm run build
```

Users then configure their MCP client to run the built server entrypoint:

```json
{
  "mcpServers": {
    "claude-docs": {
      "command": "node",
      "args": ["/absolute/path/to/claude-docs-mcp/dist/cli/index.js"]
    }
  }
}
```

When published later, `npx -y claude-docs-mcp` should also work.

The first transport should be stdio because it is the most common local MCP server integration path. HTTP/SSE can be considered later if there is a clear use case.

## Core User Stories

- As a developer, I can search Claude docs from my MCP client and get focused results with titles, snippets, and official source URLs.
- As a Claude Code user, I can search and read Agent SDK documentation from `code.claude.com` without changing MCP configuration.
- As a developer, I can read a specific Claude documentation page by URL, slug, or result ID.
- As a developer, I can check whether my local cache is fresh.
- As a developer, I can manually refresh the documentation cache.
- As a maintainer, I can test parsers and indexers without making network calls.
- As a cautious user, I can inspect exactly where docs are fetched from and where they are cached locally.

## MCP Tool Requirements

### `search_claude_docs`

Search indexed Claude documentation chunks.

Inputs:

- `query` string, required.
- `limit` number, optional, default `8`, max `20`.
- `section` string, optional.
- `freshness` enum, optional: `cache-first`, `refresh-if-stale`.

Outputs:

- Ranked results with title, section path, snippet, canonical URL, Markdown URL, last fetched timestamp, and chunk ID.

### `read_claude_doc`

Read a full documentation page or a focused section.

Inputs:

- `url_or_slug` string, required.
- `section` string, optional.
- `max_chars` number, optional.

Outputs:

- Markdown content, title, canonical URL, Markdown URL, cache metadata, and truncation status.

### `list_claude_docs`

List known documentation pages from the local index.

Inputs:

- `section` string, optional.
- `query` string, optional for title filtering.
- `limit` number, optional.

Outputs:

- Page titles, sections, URLs, and cache availability.

### `refresh_claude_docs`

Refresh documentation metadata and optionally page content.

Inputs:

- `mode` enum: `index-only`, `changed`, `full`.
- `max_pages` number, optional.
- `concurrency` number, optional, default from config.

Outputs:

- Counts for discovered, fetched, unchanged, failed, indexed, and skipped pages.

### `get_claude_docs_status`

Report cache and index state.

Outputs:

- Cache directory, page count, indexed chunk count, last index sync, last content refresh, stale status, and source URLs.

## Entrypoint Requirements

The core requirement is a minimal executable entrypoint that starts the stdio MCP server. A broad admin CLI is not required for v1.

- `claude-docs-mcp`: start the MCP server over stdio.
- `claude-docs-mcp serve`: optional explicit alias for the same behavior.
- `node /absolute/path/to/dist/cli/index.js`: start the MCP server over stdio after clone/build.
- All normal logs must go to stderr or a file, never stdout, because stdout is the stdio MCP JSON-RPC transport.

Useful flags:

- `--cache-dir <path>`
- `--concurrency <n>`
- `--log-level <level>`
- `--source-index-url <url>`
- `--no-background-refresh`

`--source-index-url` may be repeated to override the default source list with multiple custom source indexes.

Deferred convenience commands:

- `refresh`
- `status`
- `clear-cache`

These are useful later, but MCP tools already provide refresh and status capabilities and the public clone/build/path workflow should not depend on them.

Environment variables:

- `CLAUDE_DOCS_MCP_CACHE_DIR`
- `CLAUDE_DOCS_MCP_CONCURRENCY`
- `CLAUDE_DOCS_MCP_REFRESH_INTERVAL_HOURS`
- `CLAUDE_DOCS_MCP_LOG_LEVEL`
- `CLAUDE_DOCS_MCP_SOURCE_INDEX_URL`
- `CLAUDE_DOCS_MCP_SOURCE_INDEX_URLS`

## Data and Cache Requirements

- Store runtime data outside the repo by default.
- Prefer XDG cache conventions:
  - `XDG_CACHE_HOME/claude-docs-mcp` when set.
  - `~/.cache/claude-docs-mcp` on Linux.
  - Reasonable platform-specific equivalents on macOS and Windows.
- Store fetched pages, metadata, and search index locally.
- Use conditional HTTP requests with `ETag` and `Last-Modified` when available.
- Keep enough metadata to explain freshness and source provenance.
- Never require users to commit local cache files.

## Search Requirements

Baseline search should use local full-text search, not hosted embeddings.

Recommended first implementation:

- SQLite database for metadata.
- SQLite FTS5 for chunks.
- Markdown chunking by heading hierarchy.
- Ranking based on FTS score plus title/heading boosts.
- Snippets generated from matching chunk content.

Optional later:

- Embedding-based semantic search.
- Hybrid search with FTS first and embeddings as reranker.
- User-provided embedding provider.

## Fetching Requirements

- Use official `llms.txt` indexes as the primary source of page discovery.
- Index both the Claude Developer Platform and Claude Code documentation by default.
- Parse Markdown links ending in `.md`.
- Fetch individual Markdown pages for indexing.
- Use `llms-full.txt` only as a fallback or optional bootstrap path.
- Respect `robots.txt`.
- Default concurrency should be conservative, around `3`.
- Retries should use bounded exponential backoff.
- Failures should be visible in status and refresh output.

## Public Repository Requirements

- Include README setup instructions for common MCP clients.
- Include an unofficial-project disclaimer.
- Include license before publication.
- Include `.gitignore` for dependencies, builds, caches, logs, and env files.
- Do not include fetched documentation content.
- Include tests and CI before tagging a first release.
- Keep package metadata accurate and modest.

## Security and Compliance Requirements

- No secrets are needed for baseline functionality.
- Do not collect telemetry in the first version.
- Do not execute code from fetched documentation.
- Treat fetched Markdown as untrusted text.
- Sanitize or escape content only where rendering requires it.
- Clearly report official source URLs.
- Do not bypass Cloudflare, auth, robots, or rate limits.

## Implementation Checklist

Use this checklist as the source of truth for project progress.

### Phase 0: Repository Scaffold

- [x] Create standalone project folder.
- [x] Add `PRD.md`.
- [x] Add `ARCHITECTURE.md`.
- [x] Add local maintainer guidance.
- [x] Add package scaffold.
- [x] Add README scaffold.
- [x] Add source/test directory layout.

### Phase 1: Documentation Source Discovery

- [x] Implement `llms.txt` fetcher.
- [x] Implement parser for Markdown links and page metadata.
- [x] Add fixtures for `llms.txt`.
- [x] Add parser tests.
- [x] Add source URL configuration.

### Phase 2: Local Store

- [x] Select and finalize SQLite library.
- [x] Define schema for pages, fetch metadata, chunks, and refresh runs.
- [x] Implement migrations.
- [x] Implement cache directory resolution.
- [x] Add store tests.

### Phase 3: Fetching and Refresh

- [x] Implement conditional Markdown page fetches.
- [x] Persist `ETag`, `Last-Modified`, content hash, and timestamps.
- [x] Implement bounded concurrency.
- [x] Implement retry/backoff behavior.
- [x] Implement refresh modes: `index-only`, `changed`, `full`.
- [x] Add fetcher tests with mocked HTTP.

### Phase 4: Markdown Chunking and Indexing

- [x] Parse Markdown into heading-aware chunks.
- [x] Preserve title and section hierarchy.
- [x] Populate SQLite FTS index.
- [x] Generate snippets.
- [x] Add chunking and search tests.

### Phase 5: MCP Server

- [x] Register `search_claude_docs`.
- [x] Register `read_claude_doc`.
- [x] Register `list_claude_docs`.
- [x] Register `refresh_claude_docs`.
- [x] Register `get_claude_docs_status`.
- [x] Add MCP tool contract tests.

### Phase 6: Minimal Entrypoint

- [x] Make `claude-docs-mcp` start the stdio MCP server by default.
- [x] Keep `claude-docs-mcp serve` as an explicit alias if it stays simple.
- [x] Ensure `node /absolute/path/to/dist/cli/index.js` works after clone/build.
- [x] Ensure stdout is reserved for MCP JSON-RPC messages only.
- [x] Add entrypoint smoke tests.

### Phase 7: Public Release Readiness

- [x] Add complete README usage examples.
- [x] Add installation examples for Claude Code.
- [x] Add installation examples for Claude Desktop.
- [x] Add installation examples for Cursor.
- [x] Add GitHub Actions CI.
- [x] Add license.
- [x] Add contribution guidelines if accepting external contributions.
- [x] Verify npm package files.
- [ ] Tag first release.

### Phase 8: Multi-Source Official Docs Coverage

- [x] Add `https://code.claude.com/docs/llms.txt` to the default source indexes.
- [x] Support plural source index configuration while preserving single-source compatibility.
- [x] Allow official Markdown pages from both `platform.claude.com` and `code.claude.com`.
- [x] Refresh all configured source indexes with partial-success error reporting.
- [x] Expose canonical `sourceIndexUrls` in status responses.
- [x] Ensure `search_claude_docs("agent sdk")` surfaces Claude Code Agent SDK pages.
- [x] Ensure `read_claude_doc("agent-sdk/overview")` works after refresh.
- [x] Update README, architecture, and contributing documentation for multi-source behavior.
- [x] Add deterministic tests for Platform plus Claude Code source coverage.

## Open Decisions

- Final npm package name.
- Minimum supported Node version.
- Whether first-run should lazily fetch pages or offer a guided full refresh.
- Whether to publish only source or include prebuilt `dist`.
- Whether semantic search belongs in v1 or a later optional plugin.
- Whether to add deferred admin CLI commands after the MCP entrypoint is stable.

## Recommended Defaults

- Package name: `claude-docs-mcp`, unless unavailable on npm.
- Runtime: Node.js 22 LTS or newer.
- Language: TypeScript.
- Transport: MCP stdio.
- Search: SQLite FTS5.
- SQLite dependency: `better-sqlite3`.
- Fetch concurrency: `3`.
- Refresh interval: 24 hours.
- Cache strategy: stale-while-revalidate where safe, manual refresh always available.

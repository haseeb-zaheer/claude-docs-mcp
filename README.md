# Claude Docs MCP

Unofficial local MCP server for searching and reading current Claude documentation from official public documentation sources.

Status: usable from a clone/build workflow. GitHub release is first; npm publishing is deferred.

Linux is the primary developed and tested platform. macOS and Windows may work, but are not primary supported platforms yet.

## What It Does

- Discovers public Claude docs from `https://platform.claude.com/llms.txt` and `https://code.claude.com/docs/llms.txt`.
- Fetches linked Markdown pages with conditional HTTP caching.
- Stores metadata, content, and a full-text search index in local SQLite.
- Searches both fetched content chunks and discovered page metadata.
- Exposes five MCP tools over stdio:
  - `search_claude_docs`
  - `read_claude_doc`
  - `list_claude_docs`
  - `refresh_claude_docs`
  - `get_claude_docs_status`

Search is cache-first. On a fresh install, call `refresh_claude_docs` first. The server does not run a hidden full crawl before the first search.

`search_claude_docs` returns a hybrid response:

- `results`: focused content chunk matches from fetched and indexed Markdown pages.
- `pageSuggestions`: page-level matches from discovered titles, slugs, descriptions, and section paths.

Use `pageSuggestions` for discovery when a user-language query points at a page but chunk search is sparse. For example, search `agent sdk`, inspect suggestions such as `Agent SDK overview`, then call `read_claude_doc` with the suggestion slug or Markdown URL.

## Install From Source

```bash
git clone https://github.com/haseeb-zaheer/claude-docs-mcp.git
cd claude-docs-mcp
npm ci
npm run build
```

Start the stdio MCP server:

```bash
node dist/cli/index.js
```

The package bin also starts the same server after build:

```bash
./dist/cli/index.js
```

Optional server flags:

```bash
node dist/cli/index.js \
  --cache-dir ~/.cache/claude-docs-mcp \
  --concurrency 3 \
  --source-index-url https://platform.claude.com/llms.txt \
  --source-index-url https://code.claude.com/docs/llms.txt \
  --log-level warn \
  --no-background-refresh
```

By default the server indexes both official Claude docs areas. Repeating `--source-index-url` overrides the default source list, which is mainly useful for tests or custom mirrors. The equivalent env override is `CLAUDE_DOCS_MCP_SOURCE_INDEX_URLS` with comma-separated URLs; the legacy `CLAUDE_DOCS_MCP_SOURCE_INDEX_URL` still works for a single custom source.

## MCP Client Config

Use an absolute path to `dist/cli/index.js`.

### Claude Desktop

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

### Claude Code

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

### Cursor-Compatible Example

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

## First Use

1. Build the project.
2. Add the MCP config to your client.
3. Restart or reload the client.
4. Run `get_claude_docs_status`.
5. Run `refresh_claude_docs` with the default `changed` mode.
6. Use `search_claude_docs` and inspect both `results` and `pageSuggestions`.
7. Call `read_claude_doc` with the best chunk ID, page slug, canonical URL, or Markdown URL.

Example discovery flow:

1. Call `search_claude_docs` with `query: "agent sdk"`.
2. Check `pageSuggestions` for a page such as `Agent SDK overview`.
3. Call `read_claude_doc` with `url_or_slug: "agent-sdk/overview"`.

## Cache Location

The default cache is outside the repository:

- `CLAUDE_DOCS_MCP_CACHE_DIR` when set.
- `XDG_CACHE_HOME/claude-docs-mcp` when set.
- Linux default: `~/.cache/claude-docs-mcp`.

The cache contains fetched public documentation and SQLite files. No API keys are required, and no secrets should be placed in the cache or committed to git.

## Development

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Additional validation layers are available when changing MCP protocol behavior or release wiring:

```bash
npm run test:mcp
RUN_LIVE_MCP_TESTS=1 npm run test:live
RUN_CODEX_MCP_TESTS=1 npm run test:codex
```

- `test:mcp` is deterministic. It starts the built stdio server against a local fixture docs mirror and validates MCP initialization, tool listing, tool calls, validation errors, refresh/read/search/list behavior, and stdout protocol cleanliness.
- `test:live` is opt-in. It uses a temp cache and the real Platform plus Claude Code source indexes to validate refresh, status, list, read, and search flows against official Claude docs.
- `test:codex` is opt-in. It launches `codex exec --json --ephemeral` with temporary MCP config overrides and checks that Codex uses the local MCP server and cites official Claude docs URLs.

The live and Codex tests are intentionally excluded from default CI-style `npm test` because they depend on network access, upstream documentation, local Codex auth, and model behavior.

## Disclaimer

This is an unofficial project and is not affiliated with Anthropic. Claude documentation content belongs to its respective owners and is fetched from official public documentation URLs at runtime.

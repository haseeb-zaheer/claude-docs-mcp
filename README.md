# Claude Docs MCP

Unofficial local MCP server for searching and reading current Claude documentation from official public documentation sources.

Status: usable from a clone/build workflow. GitHub release is first; npm publishing is deferred.

Linux is the primary developed and tested platform. macOS and Windows may work, but are not primary supported platforms yet.

## What It Does

- Discovers public Claude docs from `https://platform.claude.com/llms.txt`.
- Fetches linked Markdown pages with conditional HTTP caching.
- Stores metadata, content, and a full-text search index in local SQLite.
- Exposes five MCP tools over stdio:
  - `search_claude_docs`
  - `read_claude_doc`
  - `list_claude_docs`
  - `refresh_claude_docs`
  - `get_claude_docs_status`

Search is cache-first. On a fresh install, call `refresh_claude_docs` first. The server does not run a hidden full crawl before the first search.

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
  --log-level warn \
  --no-background-refresh
```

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
6. Use `search_claude_docs` and `read_claude_doc`.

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

## Disclaimer

This is an unofficial project and is not affiliated with Anthropic. Claude documentation content belongs to its respective owners and is fetched from official public documentation URLs at runtime.

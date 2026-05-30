# Contributing

This project is an unofficial local MCP server for public Claude documentation.

## Development

Use Node.js 22 or newer on Linux.

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

Run the deterministic MCP protocol suite when changing tools, stdio behavior, source parsing, refresh, indexing, search, or read behavior:

```bash
npm run test:mcp
```

Search behavior changes should include focused unit tests plus MCP protocol coverage when the public tool response shape changes. Keep `search_claude_docs.results` backward compatible, and add assertions for `pageSuggestions` when changing page metadata discovery or ranking.

Source discovery changes should cover both official docs origins, `platform.claude.com` and `code.claude.com`, unless the change is intentionally scoped to one source.

Run the live Claude docs suite before release-oriented changes or when validating against the current official docs index:

```bash
RUN_LIVE_MCP_TESTS=1 npm run test:live
```

Run the Codex-client suite when changing client configuration examples, stdio compatibility, or MCP tool response contracts:

```bash
RUN_CODEX_MCP_TESTS=1 npm run test:codex
```

`test:live` and `test:codex` are opt-in by design. They require network access and temporary caches under the system temp directory. `test:codex` also requires a working local Codex CLI login and uses `codex exec --json --ephemeral` with `-c mcp_servers...` overrides; it does not permanently edit `~/.codex/config.toml`.

The server stores fetched documentation in the local user cache directory by default. Do not commit fetched documentation, SQLite cache files, logs, `.env` files, or other local runtime data.

## Pull Requests

- Keep changes focused and covered by tests.
- Update `README.md`, `PRD.md`, or `ARCHITECTURE.md` when behavior changes.
- Keep stdout reserved for MCP JSON-RPC protocol messages.
- Do not add API keys, private URLs, local paths, or generated cache data.

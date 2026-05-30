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

The server stores fetched documentation in the local user cache directory by default. Do not commit fetched documentation, SQLite cache files, logs, `.env` files, or other local runtime data.

## Pull Requests

- Keep changes focused and covered by tests.
- Update `README.md`, `PRD.md`, or `ARCHITECTURE.md` when behavior changes.
- Keep stdout reserved for MCP JSON-RPC protocol messages.
- Do not add API keys, private URLs, local paths, or generated cache data.

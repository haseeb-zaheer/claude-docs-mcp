import { homedir } from "node:os";
import { join } from "node:path";

export interface ResolveCacheDirOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export function resolveCacheDir(options: ResolveCacheDirOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();

  if (env.CLAUDE_DOCS_MCP_CACHE_DIR) {
    return env.CLAUDE_DOCS_MCP_CACHE_DIR;
  }

  if (env.XDG_CACHE_HOME) {
    return join(env.XDG_CACHE_HOME, "claude-docs-mcp");
  }

  if (platform === "darwin") {
    return join(home, "Library", "Caches", "claude-docs-mcp");
  }

  if (platform === "win32") {
    return join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "claude-docs-mcp");
  }

  return join(home, ".cache", "claude-docs-mcp");
}


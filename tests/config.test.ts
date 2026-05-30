import { describe, expect, it } from "vitest";

import { DEFAULT_SOURCE_INDEX_URLS } from "../src/config/defaults.js";
import { resolveRuntimeConfig } from "../src/config/runtime.js";

describe("runtime config", () => {
  it("defaults to both official Claude documentation source indexes", () => {
    const config = resolveRuntimeConfig({}, {});

    expect(config.sourceIndexUrls).toEqual(DEFAULT_SOURCE_INDEX_URLS);
    expect(config.sourceIndexUrl).toBe(DEFAULT_SOURCE_INDEX_URLS[0]);
  });

  it("supports plural env source index overrides", () => {
    const config = resolveRuntimeConfig(
      {},
      {
        CLAUDE_DOCS_MCP_SOURCE_INDEX_URLS: "https://example.test/a.txt, https://example.test/b.txt"
      }
    );

    expect(config.sourceIndexUrls).toEqual(["https://example.test/a.txt", "https://example.test/b.txt"]);
    expect(config.sourceIndexUrl).toBe("https://example.test/a.txt");
  });

  it("keeps legacy single-source overrides", () => {
    const config = resolveRuntimeConfig(
      {},
      {
        CLAUDE_DOCS_MCP_SOURCE_INDEX_URL: "https://example.test/legacy.txt"
      }
    );

    expect(config.sourceIndexUrls).toEqual(["https://example.test/legacy.txt"]);
    expect(config.sourceIndexUrl).toBe("https://example.test/legacy.txt");
  });
});

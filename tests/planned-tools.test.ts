import { describe, expect, it } from "vitest";

import { PLANNED_TOOL_NAMES } from "../src/server/tools.js";

describe("planned MCP tool surface", () => {
  it("starts with the documented core tools", () => {
    expect(PLANNED_TOOL_NAMES).toEqual([
      "search_claude_docs",
      "read_claude_doc",
      "list_claude_docs",
      "refresh_claude_docs",
      "get_claude_docs_status"
    ]);
  });
});


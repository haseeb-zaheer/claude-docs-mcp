import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  canonicalUrlFromMarkdownUrl,
  fetchDocumentationSourceIndex,
  isAllowedMarkdownDocsUrl,
  parseDocumentationSourceIndex,
  slugFromMarkdownUrl
} from "../src/docs/source.js";

const fixture = readFileSync(join(import.meta.dirname, "fixtures", "llms-sample.txt"), "utf8");

describe("documentation source discovery", () => {
  it("parses valid markdown documentation links with section metadata", () => {
    const index = parseDocumentationSourceIndex(fixture, {
      fetchedAt: new Date("2026-05-30T00:00:00.000Z"),
      sourceUrl: "https://platform.claude.com/llms.txt"
    });

    expect(index.pages).toHaveLength(4);
    expect(index.pages[0]).toEqual({
      slug: "agents-and-tools/agent-skills/overview",
      title: "Overview",
      markdownUrl: "https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview.md",
      canonicalUrl: "https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview",
      sectionPath: ["English", "Messages"],
      description: "Agent Skills"
    });
    expect(index.pages[1].description).toBeUndefined();
    expect(index.pages[2].sectionPath).toEqual(["English", "Managed Agents"]);
    expect(index.pages[3].markdownUrl).toBe(
      "https://platform.claude.com/docs/en/managed-agents/files.md"
    );
  });

  it("normalizes canonical URLs and slugs", () => {
    const url = "https://platform.claude.com/docs/en/build-with-claude/overview.md?x=1#top";
    const codeUrl = "https://code.claude.com/docs/en/agent-sdk/overview.md?x=1#top";

    expect(canonicalUrlFromMarkdownUrl(url)).toBe(
      "https://platform.claude.com/docs/en/build-with-claude/overview"
    );
    expect(slugFromMarkdownUrl(url)).toBe("build-with-claude/overview");
    expect(canonicalUrlFromMarkdownUrl(codeUrl)).toBe("https://code.claude.com/docs/en/agent-sdk/overview");
    expect(slugFromMarkdownUrl(codeUrl)).toBe("agent-sdk/overview");
  });

  it("rejects unsupported documentation URLs", () => {
    expect(isAllowedMarkdownDocsUrl("http://platform.claude.com/docs/en/a.md")).toBe(false);
    expect(isAllowedMarkdownDocsUrl("https://example.com/docs/en/a.md")).toBe(false);
    expect(isAllowedMarkdownDocsUrl("https://platform.claude.com/docs/en/api/a.md")).toBe(false);
    expect(isAllowedMarkdownDocsUrl("https://platform.claude.com/docs/en/a")).toBe(false);
    expect(isAllowedMarkdownDocsUrl("https://platform.claude.com/docs/en/a.md")).toBe(true);
    expect(isAllowedMarkdownDocsUrl("https://code.claude.com/docs/en/agent-sdk/overview.md")).toBe(true);
    expect(isAllowedMarkdownDocsUrl("https://code.claude.com/docs/en/api/private.md")).toBe(false);
  });

  it("fetches and parses the source index", async () => {
    const fetchImpl = async () =>
      new Response(fixture, {
        status: 200,
        headers: { "content-type": "text/plain" }
      });

    const index = await fetchDocumentationSourceIndex({
      sourceUrl: "https://platform.claude.com/llms.txt",
      fetchImpl
    });

    expect(index.pages.map((page) => page.slug)).toContain("managed-agents/quickstart");
  });
});

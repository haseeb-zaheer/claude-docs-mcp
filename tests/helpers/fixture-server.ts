import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface FixturePage {
  path: string;
  title: string;
  section: string;
  markdown: string;
  description?: string;
  status?: number;
}

export interface FixtureDocsServer {
  baseUrl: string;
  sourceIndexUrl: string;
  requestedPaths: string[];
  close: () => Promise<void>;
}

export async function startFixtureDocsServer(pages: FixturePage[]): Promise<FixtureDocsServer> {
  const requestedPaths: string[] = [];
  let baseUrl = "";
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    requestedPaths.push(path);

    if (path === "/llms.txt") {
      sendText(response, 200, sourceIndex(baseUrl, pages));
      return;
    }

    const page = pages.find((candidate) => path === candidate.path);
    if (!page) {
      sendText(response, 404, "not found");
      return;
    }

    sendText(response, page.status ?? 200, page.markdown, {
      etag: `"${page.path}"`,
      "last-modified": "Sat, 30 May 2026 00:00:00 GMT"
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Fixture server did not bind a TCP port");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    sourceIndexUrl: `${baseUrl}/llms.txt`,
    requestedPaths,
    close: () => closeServer(server)
  };
}

function sourceIndex(baseUrl: string, pages: FixturePage[]): string {
  const sections = new Map<string, FixturePage[]>();
  for (const page of pages) {
    sections.set(page.section, [...(sections.get(page.section) ?? []), page]);
  }

  const lines = ["# Anthropic Developer Documentation", "", "## English", ""];
  for (const [section, sectionPages] of sections) {
    lines.push(`### ${section}`);
    for (const page of sectionPages) {
      const description = page.description ? ` - ${page.description}` : "";
      lines.push(`- [${page.title}](${baseUrl}${page.path})${description}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function sendText(response: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    ...headers
  });
  response.end(body);
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

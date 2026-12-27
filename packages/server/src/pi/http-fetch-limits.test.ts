import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createBuiltinAgentTools } from "./builtin-tools.js";

async function listen(
  handler: Parameters<typeof createServer>[0],
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("expected tcp address");
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe("http_fetch resource limits", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()?.();
    }
  });

  it("rejects IPv4-mapped IPv6 loopback targets by default", async () => {
    const local = await listen((_req, res) => {
      res.end("secret");
    });
    closers.push(local.close);
    const mapped = local.url.replace("127.0.0.1", "[::ffff:127.0.0.1]");
    const [fetchTool] = createBuiltinAgentTools("/tmp", ["http_fetch"]);
    await expect(fetchTool.execute("t0", { url: mapped })).rejects.toThrow(
      /private|loopback|not allowed/i,
    );
  });

  it("rejects loopback targets by default", async () => {
    const local = await listen((_req, res) => {
      res.end("secret");
    });
    closers.push(local.close);
    const [fetchTool] = createBuiltinAgentTools("/tmp", ["http_fetch"]);
    await expect(fetchTool.execute("t1", { url: local.url })).rejects.toThrow(
      /private|loopback|not allowed/i,
    );
  });

  it("allows an explicitly configured local host and truncates the body", async () => {
    const local = await listen((_req, res) => {
      res.end("abcdefghijklmnop");
    });
    closers.push(local.close);
    const [fetchTool] = createBuiltinAgentTools("/tmp", ["http_fetch"], {
      maxFileBytes: 1_048_576,
      http: {
        timeoutMs: 5_000,
        maxTimeoutMs: 5_000,
        maxResponseBytes: 8,
        maxRedirects: 3,
        allowHosts: ["127.0.0.1"],
      },
    });
    const result = await fetchTool.execute("t2", { url: local.url, maxChars: 8 });
    const text = String((result.content[0] as { text: string }).text);
    expect(text).toContain("abcdefgh");
    expect(text).not.toContain("ijklmnop");
    expect(text).toContain("[body truncated]");
  });

  it("times out a slow allowed local response", async () => {
    const local = await listen((_req, res) => {
      setTimeout(() => res.end("late"), 500);
    });
    closers.push(local.close);
    const [fetchTool] = createBuiltinAgentTools("/tmp", ["http_fetch"], {
      maxFileBytes: 1_048_576,
      http: {
        timeoutMs: 50,
        maxTimeoutMs: 50,
        maxResponseBytes: 1024,
        maxRedirects: 3,
        allowHosts: ["127.0.0.1"],
      },
    });
    await expect(
      fetchTool.execute("t4", { url: local.url, timeoutMs: 50 }),
    ).rejects.toThrow(/timed out/i);
  });

  it("rejects redirects to a private target", async () => {
    const local = await listen((req, res) => {
      if (req.url === "/go") {
        res.statusCode = 302;
        res.setHeader("location", "http://169.254.169.254/latest");
        res.end();
        return;
      }
      res.end("ok");
    });
    closers.push(local.close);
    const [fetchTool] = createBuiltinAgentTools("/tmp", ["http_fetch"], {
      maxFileBytes: 1_048_576,
      http: {
        timeoutMs: 5_000,
        maxTimeoutMs: 5_000,
        maxResponseBytes: 1024,
        maxRedirects: 3,
        allowHosts: ["127.0.0.1"],
      },
    });
    await expect(
      fetchTool.execute("t3", { url: `${local.url}/go` }),
    ).rejects.toThrow(/private|not allowed|redirect/i);
  });
});

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { afterEach, describe, expect, it } from "vitest";
import type { PiStoredMessageRow } from "./jsonl-session-store.js";
import {
  COMPACT_NOTICE,
  buildModelMessages,
  compactIfNeeded,
  compactPath,
  deleteCompactState,
  estimateContextTokens,
  readCompactState,
  shouldCompact,
  writeCompactState,
} from "./session-compact.js";

const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function userRow(id: string, content: string): PiStoredMessageRow {
  return {
    id,
    createdAt: "2026-12-27T00:00:00.000Z",
    message: { role: "user", content, timestamp: 1 },
  };
}

function assistantRow(
  id: string,
  content: string,
  extras?: {
    totalTokens?: number;
    stopReason?: "stop" | "error";
    errorMessage?: string;
  },
): PiStoredMessageRow {
  return {
    id,
    createdAt: "2026-12-27T00:00:00.000Z",
    message: {
      role: "assistant",
      content: [{ type: "text", text: content }],
      api: "faux",
      provider: "openai",
      model: "gpt-4.1",
      usage: {
        ...usage,
        totalTokens: extras?.totalTokens ?? 0,
      },
      stopReason: extras?.stopReason ?? "stop",
      ...(extras?.errorMessage ? { errorMessage: extras.errorMessage } : {}),
      timestamp: 1,
    },
  };
}

function turns(
  count: number,
  text = "ok",
  totalTokens?: number,
): PiStoredMessageRow[] {
  const rows: PiStoredMessageRow[] = [];
  for (let i = 1; i <= count; i += 1) {
    rows.push(userRow(`u${i}`, `user-${i}-${text}`));
    rows.push(
      assistantRow(`a${i}`, `assistant-${i}-${text}`, {
        totalTokens: totalTokens ?? 0,
      }),
    );
  }
  return rows;
}

function messageText(message: AgentMessage): string {
  if (message.role === "user" || message.role === "system") {
    return typeof message.content === "string"
      ? message.content
      : JSON.stringify(message.content);
  }
  if (message.role === "assistant") {
    return message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
  }
  return "";
}

describe("session compact sidecar", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("round-trips compact state and deletes a missing file without throwing", async () => {
    dir = await mkdtemp(join(tmpdir(), "compact-"));
    const state = {
      summary: "旧结论",
      compactedThroughMessageId: "a1",
      keptFromMessageId: "u2",
      updatedAt: "2026-12-27T00:00:00.000Z",
    };
    await writeCompactState(dir, "sess-1", state);
    expect(compactPath(dir, "sess-1")).toBe(join(dir, "sess-1.compact.json"));
    expect(await readCompactState(dir, "sess-1")).toEqual(state);
    await deleteCompactState(dir, "sess-1");
    expect(await readCompactState(dir, "sess-1")).toBeUndefined();
    await expect(deleteCompactState(dir, "sess-1")).resolves.toBeUndefined();
  });

  it("throws when the compact sidecar is corrupt", async () => {
    dir = await mkdtemp(join(tmpdir(), "compact-bad-"));
    await writeFile(join(dir, "sess-1.compact.json"), "{not-json", "utf8");
    await expect(readCompactState(dir, "sess-1")).rejects.toThrow(/compact/i);
  });
});

describe("context estimate and keep-4 split", () => {
  it("uses the last assistant usage plus later character estimates", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "aaaa", timestamp: 1 },
      assistantRow("a1", "bbbb", { totalTokens: 40 }).message,
      { role: "user", content: "cccccccc", timestamp: 1 },
    ];
    expect(estimateContextTokens(messages)).toBe(40 + Math.ceil(8 / 4));
  });

  it("falls back to character count when no assistant usage exists", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "12345678", timestamp: 1 },
    ];
    expect(estimateContextTokens(messages)).toBe(2);
  });

  it("compacts only at 80% of the window when more than 4 turns exist", () => {
    expect(
      shouldCompact({
        estimatedTokens: 80,
        contextWindow: 100,
        turnCount: 5,
      }),
    ).toBe(true);
    expect(
      shouldCompact({
        estimatedTokens: 79,
        contextWindow: 100,
        turnCount: 5,
      }),
    ).toBe(false);
    expect(
      shouldCompact({
        estimatedTokens: 80,
        contextWindow: 100,
        turnCount: 4,
      }),
    ).toBe(false);
  });

  it("keeps the latest 4 turns and prepends the summary", () => {
    const rows = turns(5);
    const messages = buildModelMessages(rows, {
      summary: "前情提要",
      compactedThroughMessageId: "a1",
      keptFromMessageId: "u2",
      updatedAt: "2026-12-27T00:00:00.000Z",
    });
    expect(messages).toHaveLength(1 + 8);
    expect(messageText(messages[0]!)).toContain("前情提要");
    expect(messageText(messages[1]!)).toBe("user-2-ok");
    expect(messageText(messages.at(-1)!)).toBe("assistant-5-ok");
  });

  it("drops a trailing failed assistant from model context only", () => {
    const rows = [
      ...turns(1),
      userRow("u2", "retry"),
      assistantRow("a-fail", "partial", {
        stopReason: "error",
        errorMessage: "boom",
      }),
    ];
    const messages = buildModelMessages(rows, undefined, {
      dropTrailingFailedAssistant: true,
    });
    expect(messages.map(messageText)).toEqual(["user-1-ok", "assistant-1-ok", "retry"]);
    expect(rows.at(-1)?.id).toBe("a-fail");
  });
});

describe("compactIfNeeded", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("summarizes older turns, writes the sidecar, and leaves JSONL rows intact", async () => {
    dir = await mkdtemp(join(tmpdir(), "compact-run-"));
    const rows = turns(5, "x".repeat(80), 100);
    const snapshot = structuredClone(rows);
    const result = await compactIfNeeded({
      rootDir: dir,
      sessionId: "sess-1",
      rows,
      contextWindow: 40,
      summarize: async (text) => {
        expect(text).toContain("user-1-");
        expect(text).not.toContain("user-2-");
        return "摘要完成";
      },
    });
    expect(result.compacted).toBe(true);
    expect(rows).toEqual(snapshot);
    const state = await readCompactState(dir, "sess-1");
    expect(state).toMatchObject({
      summary: "摘要完成",
      compactedThroughMessageId: "a1",
      keptFromMessageId: "u2",
    });
    expect(messageText(result.messages[0]!)).toContain("摘要完成");
    expect(messageText(result.messages[1]!)).toContain("user-2-");
  });

  it("includes the previous summary when later turns slide out of the keep window", async () => {
    dir = await mkdtemp(join(tmpdir(), "compact-again-"));
    await writeCompactState(dir, "sess-1", {
      summary: "第一次摘要",
      compactedThroughMessageId: "a1",
      keptFromMessageId: "u2",
      updatedAt: "2026-12-27T00:00:00.000Z",
    });
    const rows = turns(6, "y".repeat(80), 100);
    await compactIfNeeded({
      rootDir: dir,
      sessionId: "sess-1",
      rows,
      contextWindow: 40,
      summarize: async (text) => {
        expect(text).toContain("第一次摘要");
        expect(text).toContain("user-2-");
        expect(text).not.toContain("user-3-");
        return "第二次摘要";
      },
    });
    expect(await readCompactState(dir, "sess-1")).toMatchObject({
      summary: "第二次摘要",
      keptFromMessageId: "u3",
      compactedThroughMessageId: "a2",
    });
  });

  it("does not write the sidecar when summarize fails", async () => {
    dir = await mkdtemp(join(tmpdir(), "compact-fail-"));
    const rows = turns(5, "z".repeat(80), 100);
    await expect(
      compactIfNeeded({
        rootDir: dir,
        sessionId: "sess-1",
        rows,
        contextWindow: 40,
        summarize: async () => {
          throw new Error("摘要失败");
        },
      }),
    ).rejects.toThrow("摘要失败");
    expect(await readCompactState(dir, "sess-1")).toBeUndefined();
    await expect(readFile(join(dir, "sess-1.jsonl"), "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("exports the live compact notice text", () => {
    expect(COMPACT_NOTICE).toBe("已压缩较早上下文，完整记录仍可回看");
  });
});

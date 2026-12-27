import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { RunEvent } from "@agent2026/shared";
import { describe, expect, it } from "vitest";
import { PermissionBroker } from "../permissions/permission-broker.js";
import { createBuiltinAgentTools } from "../pi/builtin-tools.js";
import { runPiSession } from "../pi/run-session.js";

type EvalCase = {
  id: string;
  scenario: "chat" | "tool-then-answer" | "tool-only" | "missing-file" | "deny-tool";
  userText: string;
  maxTurns: number;
  expect: {
    reason: "completed" | "stopped" | "error";
    detail: string;
    taskOutcome: string;
  };
};

const echoTool: AgentTool = {
  name: "echo",
  label: "Echo",
  description: "Echo text back.",
  parameters: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  execute: async (_toolCallId, params) => ({
    content: [{ type: "text", text: String((params as { text?: string }).text ?? "") }],
    details: undefined,
  }),
};

const casesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../docs/eval/cases",
);

const BASELINE_IDS = new Set([
  "budget-exhausted",
  "chat-complete",
  "last-turn-achieved",
  "missing-material",
  "tool-denied",
]);

async function loadCases(): Promise<EvalCase[]> {
  const names = (await readdir(casesDir)).filter((name) => name.endsWith(".json"));
  const cases: EvalCase[] = [];
  for (const name of names.sort()) {
    const parsed = JSON.parse(await readFile(join(casesDir, name), "utf8")) as EvalCase & {
      kind?: string;
    };
    if (parsed.kind === "compare-fixture" || !BASELINE_IDS.has(parsed.id)) {
      continue;
    }
    cases.push(parsed);
  }
  return cases;
}

describe("A02 regression fixtures", () => {
  it("replays saved budget, missing-material, deny, and chat baselines", async () => {
    const cases = await loadCases();
    expect(cases.map((item) => item.id).sort()).toEqual([
      "budget-exhausted",
      "chat-complete",
      "last-turn-achieved",
      "missing-material",
      "tool-denied",
    ]);

    for (const evalCase of cases) {
      const faux = fauxProvider();
      const models = createModels();
      models.setProvider(faux.provider);
      const events: RunEvent[] = [];
      const workspaceRoot = await mkdtemp(join(tmpdir(), "a02-eval-"));

      if (evalCase.scenario === "chat") {
        faux.setResponses([fauxAssistantMessage("ok")]);
      } else if (evalCase.scenario === "tool-only") {
        faux.setResponses([
          fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
            stopReason: "toolUse",
          }),
          fauxAssistantMessage("should-not-run"),
        ]);
      } else if (evalCase.scenario === "tool-then-answer") {
        faux.setResponses([
          fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
            stopReason: "toolUse",
          }),
          fauxAssistantMessage("done"),
        ]);
      } else if (evalCase.scenario === "missing-file") {
        faux.setResponses([
          fauxAssistantMessage(
            [fauxToolCall("read_file", { path: "missing.txt" })],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage("file was missing"),
        ]);
      } else {
        faux.setResponses([
          fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
            stopReason: "toolUse",
          }),
          fauxAssistantMessage("sorry"),
        ]);
      }

      const tools =
        evalCase.scenario === "missing-file"
          ? createBuiltinAgentTools(workspaceRoot, ["read_file"])
          : evalCase.scenario === "chat"
            ? []
            : [echoTool];
      const permissions =
        evalCase.scenario === "deny-tool"
          ? { mode: "allowlist" as const, allowlist: [] as string[] }
          : { mode: "default" as const, allowlist: [] as string[] };
      const broker = new PermissionBroker();

      await runPiSession({
        models,
        model: faux.getModel(),
        systemPrompt: "You are helpful.",
        userText: evalCase.userText,
        tools,
        permissions,
        broker,
        sessionId: `session-${evalCase.id}`,
        runId: `run-${evalCase.id}`,
        maxTurns: evalCase.maxTurns,
        onEvent: (event) => {
          events.push(event);
          if (event.type === "permission_request") {
            queueMicrotask(() => {
              broker.respond({ requestId: event.requestId, allow: true });
            });
          }
        },
      });

      expect(events.at(-1), evalCase.id).toMatchObject({
        type: "run_end",
        ...evalCase.expect,
      });
    }
  });
});

# Pi Loop Capabilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 Pi 已支持的思考流、思考强度、运行中插话、结束后再发、图片输入接到现有桌面工作台，同时保持 HTTP/WS 架构和权限确认流程。

**Architecture:** 桌面继续只连 Server。共享契约扩展 `RunEvent`、WS 消息和 `MessageDto`。Server 在进行中的 run 上持有活的 Pi `Agent`，把 `thinking_delta` 映射给桌面，并把思考与图片写入 JSONL。自定义模型默认按支持图片和思考注册。

**Tech Stack:** TypeScript、Vitest、Fastify WebSocket、`@earendil-works/pi-agent-core@1.11.0`、`@earendil-works/pi-ai@1.11.0`、React 19、Playwright Electron。

## Global Constraints

- 桌面 Renderer 不得 import Pi；只走现有 HTTP/WS。
- 不启用 `bash` / `edit` / `write`；内置工具仍只有 `read_file` 与 `http_fetch`。
- 权限模式仍是 `default` | `ask_all` | `allowlist`；`tool_start` 只在允许后发出；拒绝只发 `tool_end`。
- 工具执行继续 `sequential`。
- 思考强度取值只能是 `off` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`；缺省 `off`。
- 图片仅 `image/jpeg` | `image/png` | `image/webp` | `image/gif`；每次最多 4 张；单张解码后不超过 4MB。
- 现有 `data-composer`、`data-composer-input`、`data-composer-send`、`data-stop-run`、`data-message`、`data-message-kind`、`data-chat-pane` 不得改名或删除。
- 新增选择器固定为 `data-composer-attach`、`data-composer-follow-up`、`data-thinking-block`、`data-thinking-level`、`data-message-image`。
- 测试使用 faux provider，不打真实网，不依赖真实 API Key。Server 单测继续注入 faux；Electron 冒烟沿用现有真实模型启动方式，思考块展开冒烟用写入 JSONL 的历史消息，不依赖当前模型是否产出思考。
- 用户未要求时不要 `git commit`。
- 不改窗口材质、玻璃视觉、MCP 工具命名、记忆写入白名单。
- Trace 面板不记录思考正文；`applyTraceEvent` 对 `thinking_delta` 走现有 `default` 分支即可。
- 工作台临时思考强度只随下一次 `run` 上传；进行中的 run 以及该 run 上的 `steer` / `follow_up` 不改 `agent.state.thinkingLevel`。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `packages/shared/src/events.ts` | 增加 `thinking_delta` |
| `packages/shared/src/api.ts` | `ImageAttachment`、`ThinkingLevel`、扩展 `run` / `MessageDto`、新增 `steer` / `follow_up` |
| `packages/shared/src/config.ts` | `agents.default.thinkingLevel`，缺省视为 `off` |
| `packages/shared/src/index.ts` | 导出新类型 |
| `packages/shared/src/config.test.ts` | 配置接受合法思考强度、拒绝非法值 |
| `packages/server/src/pi/image-attachment.ts` | 校验图片、空消息，并构造 Pi user message |
| `packages/server/src/pi/image-attachment.test.ts` | 图片校验单测 |
| `packages/server/src/pi/create-models.ts` | 自定义/补登记模型默认 `reasoning: true`、`input: ["text","image"]` |
| `packages/server/src/pi/create-models.test.ts` | 断言自定义模型能力 |
| `packages/server/src/pi/project-message.ts` | 投影 `thinking` / `images`；蒸馏仍只用可见文本 |
| `packages/server/src/pi/project-message.test.ts` | 历史投影单测 |
| `packages/server/src/pi/map-agent-event.ts` | 映射 `thinking_delta` |
| `packages/server/src/pi/map-agent-event.test.ts` | 映射单测 |
| `packages/server/src/pi/run-session.ts` | 设置思考强度、带图 prompt、暴露活 Agent、等队列沉降 |
| `packages/server/src/pi/run-session.test.ts` | 思考、图片、能力拒绝、follow-up 沉降 |
| `packages/server/src/pi/test-runtime.ts` | faux 模型可声明 `reasoning` |
| `packages/server/src/assemble/runtime.ts` | 把配置中的默认思考强度交给 run |
| `packages/server/src/ws/run-hub.ts` | 保存 `{ sessionId, agent }`，停止时清队列 |
| `packages/server/src/ws/run-hub.test.ts` | abort 时清队列 |
| `packages/server/src/routes/runs.ts` | 处理 `steer` / `follow_up`、运行中拒绝第二个 `run`、持久化插话用户消息 |
| `packages/server/src/routes/runs.test.ts` | WS 插话、排队、图片、旧 `run` 消息 |
| `packages/server/src/app.ts` | WebSocket `maxPayload` 提到 24MB |
| `apps/desktop/src/lib/ws-client.ts` | 发送扩展后的 run / steer / follow_up；解析 `thinking_delta` |
| `apps/desktop/src/lib/ws-client.test.ts` | 客户端消息与事件解析 |
| `apps/desktop/src/lib/apply-run-event.ts` | 思考块、用户图片、历史投影 |
| `apps/desktop/src/lib/apply-run-event.test.ts` | 投影单测 |
| `apps/desktop/src/lib/composer-images.ts` | 浏览器侧图片校验与 File→附件 |
| `apps/desktop/src/lib/composer-images.test.ts` | 前端校验单测 |
| `apps/desktop/src/lib/thinking-level.ts` | 思考强度选项与默认值 |
| `apps/desktop/src/stores/session-store.ts` | 运行中插话、结束后发送、临时思考强度 |
| `apps/desktop/src/stores/settings-store.ts` | 保存默认思考强度 |
| `apps/desktop/src/components/chat/composer.tsx` | 运行中可输入、附图、结束后发送 |
| `apps/desktop/src/components/chat/message-bubble.tsx` | 缩略图与可折叠思考块 |
| `apps/desktop/src/components/chat/message-bubble.test.ts` | 断言思考块默认收起的 markup |
| `apps/desktop/src/components/chat/workbench.tsx` | 顶栏思考强度 |
| `apps/desktop/src/components/settings/settings-page.tsx` | Agent 分区默认思考强度 |
| `apps/desktop/src/styles.css` | 思考块与缩略图样式，沿用现有玻璃 token |
| `apps/desktop/e2e/workbench.smoke.spec.ts` | 思考块可展开；运行中插话不新开无关 run |
| `apps/desktop/e2e/helpers.ts` | 历史思考消息写入与会话重选 |

---

### Task 1: Shared contract and config default

**Files:**
- Modify: `packages/shared/src/events.ts`
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/config.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/config.test.ts`

**Interfaces:**
- Consumes: existing `RunEvent`, `MessageDto`, `AppConfig`
- Produces:
  - `ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"`
  - `ImageAttachment = { mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string }`
  - `RunEvent` 增加 `{ type: "thinking_delta"; runId: string; delta: string }`
  - `RunWsRequest` 增加可选 `images?: ImageAttachment[]`、`thinkingLevel?: ThinkingLevel`
  - `SteerWsRequest = { type: "steer"; sessionId: string; runId: string; content: string; images?: ImageAttachment[] }`
  - `FollowUpWsRequest = { type: "follow_up"; sessionId: string; runId: string; content: string; images?: ImageAttachment[] }`
  - `WsClientMessage = RunWsRequest | SteerWsRequest | FollowUpWsRequest | PermissionWsResponse`
  - `MessageDto` 增加可选 `thinking?: string`、`images?: ImageAttachment[]`
  - `agents.default.thinkingLevel?: ThinkingLevel`

- [ ] **Step 1: Write the failing config test**

在 `packages/shared/src/config.test.ts` 的 `describe("parseAppConfig")` 中增加：

```ts
it("accepts a saved thinkingLevel", () => {
  const base = defaultAppConfig();
  const config = parseAppConfig({
    ...base,
    agents: {
      default: {
        ...base.agents.default,
        thinkingLevel: "low",
      },
    },
  });
  expect(config.agents.default.thinkingLevel).toBe("low");
});

it("treats a missing thinkingLevel as off at read time", () => {
  const config = parseAppConfig(defaultAppConfig());
  expect(config.agents.default.thinkingLevel ?? "off").toBe("off");
});

it("rejects an unknown thinkingLevel", () => {
  const base = defaultAppConfig();
  expect(() =>
    parseAppConfig({
      ...base,
      agents: {
        default: {
          ...base.agents.default,
          thinkingLevel: "turbo",
        },
      },
    }),
  ).toThrow();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/shared test`

Expected: FAIL。`thinkingLevel: "low"` 会被当前 schema 剥掉，断言失败；`"turbo"` 也不会抛错。

- [ ] **Step 3: Write the shared types and schema**

`packages/shared/src/events.ts` 在 `message_delta` 后加入：

```ts
| { type: "thinking_delta"; runId: string; delta: string }
```

`packages/shared/src/api.ts` 增加并替换现有 `MessageDto` / `RunWsRequest` / `WsClientMessage`：

```ts
export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type ImageAttachment = {
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string;
};

export type MessageDto = {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  thinking?: string;
  images?: ImageAttachment[];
};

export type RunWsRequest = {
  type: "run";
  sessionId: string;
  content: string;
  images?: ImageAttachment[];
  thinkingLevel?: ThinkingLevel;
};

export type SteerWsRequest = {
  type: "steer";
  sessionId: string;
  runId: string;
  content: string;
  images?: ImageAttachment[];
};

export type FollowUpWsRequest = {
  type: "follow_up";
  sessionId: string;
  runId: string;
  content: string;
  images?: ImageAttachment[];
};

export type WsClientMessage =
  | RunWsRequest
  | SteerWsRequest
  | FollowUpWsRequest
  | PermissionWsResponse;
```

`packages/shared/src/config.ts` 的 `agentConfigSchema` 增加：

```ts
thinkingLevel: z
  .enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
  .optional(),
```

`packages/shared/src/index.ts` 的 api 导出列表增加：

```ts
type FollowUpWsRequest,
type ImageAttachment,
type SteerWsRequest,
type ThinkingLevel,
```

- [ ] **Step 4: Run shared tests**

Run: `pnpm --filter @agent2026/shared test`

Expected: PASS

---

### Task 2: Image validation and user message builder

**Files:**
- Create: `packages/server/src/pi/image-attachment.ts`
- Test: `packages/server/src/pi/image-attachment.test.ts`

**Interfaces:**
- Consumes: `ImageAttachment` from `@agent2026/shared`
- Produces:
  - `assertImageAttachments(images: ImageAttachment[] | undefined): ImageAttachment[]`
  - `assertRunnablePayload(content: string, images?: ImageAttachment[]): ImageAttachment[]`
  - `toPiUserMessage(content: string, images?: ImageAttachment[]): { role: "user"; content: string | Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>; timestamp: number }`
  - 失败时抛出带中文原因的 `Error`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import {
  assertImageAttachments,
  assertRunnablePayload,
  toPiUserMessage,
} from "./image-attachment.js";

const png = {
  mimeType: "image/png" as const,
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
};

describe("image attachments", () => {
  it("accepts a small png and builds a multimodal user message", () => {
    expect(assertImageAttachments([png])).toEqual([png]);
    expect(toPiUserMessage("看图", [png]).content).toEqual([
      { type: "text", text: "看图" },
      { type: "image", data: png.data, mimeType: "image/png" },
    ]);
  });

  it("allows image-only payloads and rejects empty payloads", () => {
    expect(assertRunnablePayload("", [png])).toEqual([png]);
    expect(() => assertRunnablePayload("   ", [])).toThrow(/空/);
  });

  it("rejects more than 4 images", () => {
    expect(() => assertImageAttachments([png, png, png, png, png])).toThrow(/4/);
  });

  it("rejects unsupported mime types", () => {
    expect(() =>
      assertImageAttachments([
        { mimeType: "image/svg+xml" as "image/png", data: png.data },
      ]),
    ).toThrow(/jpeg|png|webp|gif/);
  });

  it("rejects images larger than 4MB after decode", () => {
    const data = Buffer.alloc(4 * 1024 * 1024 + 1, 1).toString("base64");
    expect(() =>
      assertImageAttachments([{ mimeType: "image/png", data }]),
    ).toThrow(/4MB/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server test src/pi/image-attachment.test.ts`

Expected: FAIL，module not found

- [ ] **Step 3: Implement validation**

```ts
import type { ImageAttachment } from "@agent2026/shared";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGES = 4;
const MAX_BYTES = 4 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function assertImageAttachments(
  images: ImageAttachment[] | undefined,
): ImageAttachment[] {
  if (!images || images.length === 0) {
    return [];
  }
  if (images.length > MAX_IMAGES) {
    throw new Error("每次最多附带 4 张图片");
  }
  for (const image of images) {
    if (!ALLOWED.has(image.mimeType)) {
      throw new Error("图片仅支持 jpeg、png、webp、gif");
    }
    const normalized = image.data.replace(/\s/g, "");
    if (!normalized || !BASE64.test(normalized)) {
      throw new Error("图片内容不是合法 base64");
    }
    const bytes = Buffer.from(normalized, "base64");
    if (bytes.length === 0) {
      throw new Error("图片内容不是合法 base64");
    }
    if (bytes.length > MAX_BYTES) {
      throw new Error("单张图片不能超过 4MB");
    }
  }
  return images;
}

export function assertRunnablePayload(
  content: string,
  images?: ImageAttachment[],
): ImageAttachment[] {
  const checked = assertImageAttachments(images);
  if (!content.trim() && checked.length === 0) {
    throw new Error("消息不能为空");
  }
  return checked;
}

export function toPiUserMessage(content: string, images?: ImageAttachment[]) {
  const checked = assertRunnablePayload(content, images);
  if (checked.length === 0) {
    return { role: "user" as const, content, timestamp: Date.now() };
  }
  return {
    role: "user" as const,
    content: [
      ...(content ? [{ type: "text" as const, text: content }] : []),
      ...checked.map((image) => ({
        type: "image" as const,
        data: image.data,
        mimeType: image.mimeType,
      })),
    ],
    timestamp: Date.now(),
  };
}
```

- [ ] **Step 4: Run the new test**

Run: `pnpm --filter @agent2026/server test src/pi/image-attachment.test.ts`

Expected: PASS

---

### Task 3: Custom model image and reasoning capabilities

**Files:**
- Modify: `packages/server/src/pi/create-models.ts`
- Modify: `packages/server/src/pi/create-models.test.ts`
- Modify: `packages/server/src/pi/test-runtime.ts`

**Interfaces:**
- Consumes: existing `createAppModels`
- Produces: 自定义模型与官方目录外补登记模型默认 `reasoning: true`、`input: ["text", "image"]`；官方目录模型继续使用目录能力
- Produces: `createFauxAppModels({ tokensPerSecond?: number; reasoning?: boolean })`。faux 默认仍是 `reasoning: false`；faux 默认 `input` 已是 `["text","image"]`，不要改这个默认值

- [ ] **Step 1: Write the failing capability test**

在 `create-models.test.ts` 的 custom model 用例后增加：

```ts
it("registers custom models as reasoning and image capable by default", () => {
  const models = createAppModels({
    credentials: memoryCredentials({ custom: "sk-local-test" }),
    modelsFile: {
      providers: {
        custom: {
          type: "openai_compatible",
          baseUrl: "http://127.0.0.1:11434/v1",
          models: ["local-model"],
        },
      },
    },
  });
  const model = models.getModel("custom", "local-model");
  expect(model?.reasoning).toBe(true);
  expect(model?.input).toEqual(["text", "image"]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server test src/pi/create-models.test.ts`

Expected: FAIL，当前 `reasoning` 为 `false`，`input` 为 `["text"]`

- [ ] **Step 3: Update model registration and faux helper**

把 `openAiCompatibleModels`、`anthropicCustomModels`、`extraOfficialOpenAiModels`、`extraOfficialAnthropicModels` 中的：

```ts
reasoning: false,
input: ["text"],
```

改成：

```ts
reasoning: true,
input: ["text", "image"],
```

`packages/server/src/pi/test-runtime.ts` 改为：

```ts
export function createFauxAppModels(options?: {
  tokensPerSecond?: number;
  reasoning?: boolean;
}): {
  faux: ReturnType<typeof fauxProvider>;
  models: MutableModels;
  modelRef: string;
} {
  const faux = fauxProvider({
    provider: "openai",
    models: [
      {
        id: "gpt-4.1",
        reasoning: options?.reasoning ?? false,
      },
    ],
    ...(options?.tokensPerSecond !== undefined
      ? { tokensPerSecond: options.tokensPerSecond }
      : {}),
  });
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return {
    faux,
    models,
    modelRef: `${model.provider}/${model.id}`,
  };
}
```

- [ ] **Step 4: Run create-models tests**

Run: `pnpm --filter @agent2026/server test src/pi/create-models.test.ts`

Expected: PASS

---

### Task 4: Project thinking and images from JSONL

**Files:**
- Modify: `packages/server/src/pi/project-message.ts`
- Create: `packages/server/src/pi/project-message.test.ts`

**Interfaces:**
- Consumes: Pi `AgentMessage`、`MessageDto`
- Produces: `projectPiMessageRow` 为用户消息填 `images`，为助手消息填 `thinking`；`redacted: true` 的思考投影为 `"思考内容已隐藏"`；`projectPiMessageForDistill` 仍只返回可见文本

- [ ] **Step 1: Write the failing projection test**

```ts
import { describe, expect, it } from "vitest";
import {
  projectPiMessageForDistill,
  projectPiMessageRow,
} from "./project-message.js";

const assistantUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

describe("projectPiMessageRow", () => {
  it("keeps user images and assistant thinking", () => {
    expect(
      projectPiMessageRow({
        id: "u1",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "user",
          content: [
            { type: "text", text: "看图" },
            { type: "image", data: "abc", mimeType: "image/png" },
          ],
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      role: "user",
      content: "看图",
      images: [{ mimeType: "image/png", data: "abc" }],
    });

    expect(
      projectPiMessageRow({
        id: "a1",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "先看路径" },
            { type: "text", text: "好了" },
          ],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: assistantUsage,
          stopReason: "stop",
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      role: "assistant",
      content: "好了",
      thinking: "先看路径",
    });
  });

  it("hides redacted thinking text", () => {
    expect(
      projectPiMessageRow({
        id: "a2",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "assistant",
          content: [
            {
              type: "thinking",
              thinking: "",
              thinkingSignature: "secret",
              redacted: true,
            },
            { type: "text", text: "可见" },
          ],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: assistantUsage,
          stopReason: "stop",
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      thinking: "思考内容已隐藏",
      content: "可见",
    });
  });

  it("does not put thinking into distill text", () => {
    expect(
      projectPiMessageForDistill({
        role: "assistant",
        content: [
          { type: "thinking", thinking: "秘密" },
          { type: "text", text: "可见" },
        ],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage: assistantUsage,
        stopReason: "stop",
        timestamp: 1,
      }),
    ).toEqual({ role: "assistant", content: "可见" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server test src/pi/project-message.test.ts`

Expected: FAIL，结果里没有 `images` / `thinking`

- [ ] **Step 3: Implement projection helpers**

在 `project-message.ts` 增加：

```ts
function userImages(
  content: Extract<AgentMessage, { role: "user" }>["content"],
): MessageDto["images"] {
  if (!Array.isArray(content)) {
    return undefined;
  }
  const images = content
    .filter((block) => block.type === "image")
    .flatMap((block) => {
      if (
        block.mimeType === "image/jpeg" ||
        block.mimeType === "image/png" ||
        block.mimeType === "image/webp" ||
        block.mimeType === "image/gif"
      ) {
        return [{ mimeType: block.mimeType, data: block.data }];
      }
      return [];
    });
  return images.length > 0 ? images : undefined;
}

function assistantThinking(
  message: Extract<AgentMessage, { role: "assistant" }>,
): string | undefined {
  const parts = message.content.flatMap((block) => {
    if (block.type !== "thinking") {
      return [];
    }
    if (block.redacted) {
      return ["思考内容已隐藏"];
    }
    return block.thinking ? [block.thinking] : [];
  });
  return parts.length > 0 ? parts.join("\n") : undefined;
}
```

`projectPiMessageRow` 改为：

```ts
export function projectPiMessageRow(row: PiStoredMessageRow): MessageDto | undefined {
  const role = piMessageRole(row.message);
  if (!role) {
    return undefined;
  }
  const images =
    row.message.role === "user" ? userImages(row.message.content) : undefined;
  const thinking =
    row.message.role === "assistant"
      ? assistantThinking(row.message)
      : undefined;
  return {
    id: row.id,
    role,
    content: piMessageContent(row.message),
    createdAt: row.createdAt,
    ...(images ? { images } : {}),
    ...(thinking ? { thinking } : {}),
  };
}
```

`projectPiMessageForDistill` 保持只用 `piMessageContent`。JSONL 损坏时 `getMessageRows` 已抛 `Corrupt session JSONL`，`GET /sessions/:id` 会失败，不要在投影层吞掉图片或思考。

- [ ] **Step 4: Run projection tests**

Run: `pnpm --filter @agent2026/server test src/pi/project-message.test.ts`

Expected: PASS

---

### Task 5: Map thinking deltas and run with thinking, images, live agent

**Files:**
- Modify: `packages/server/src/pi/map-agent-event.ts`
- Modify: `packages/server/src/pi/map-agent-event.test.ts`
- Modify: `packages/server/src/pi/run-session.ts`
- Modify: `packages/server/src/pi/run-session.test.ts`
- Modify: `packages/server/src/assemble/runtime.ts`

**Interfaces:**
- Consumes: Task 1 `ThinkingLevel` / `ImageAttachment`
- Produces:
  - `mapAgentEvent` 把 `thinking_delta` 映射为 `{ type: "thinking_delta", runId, delta }`
  - `RunPiSessionInput` 增加 `images?: ImageAttachment[]`、`thinkingLevel?: ThinkingLevel`、`onAgent?: (agent: Agent) => void`
  - `assembleRuntime` 的返回值增加 `thinkingLevel: ThinkingLevel`，来自 `config.agents.default.thinkingLevel ?? "off"`
  - `runPiSession` 在能力检查通过后才发 `run_start`；`prompt` 返回后若仍有队列则 `continue()`，直到 `hasQueuedMessages()` 为 false

- [ ] **Step 1: Write the failing mapping and session tests**

`map-agent-event.test.ts`：

```ts
it("maps thinking_delta to thinking_delta", () => {
  const message = fauxAssistantMessage("ok");
  const event: AgentEvent = {
    type: "message_update",
    message,
    assistantMessageEvent: {
      type: "thinking_delta",
      contentIndex: 0,
      delta: "先想",
      partial: message,
    },
  };
  expect(mapAgentEvent(event, ids)).toEqual({
    type: "thinking_delta",
    runId: "run-1",
    delta: "先想",
  });
});
```

`run-session.test.ts` 增加导入：

```ts
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
```

并增加用例：

```ts
it("emits thinking_delta when the faux model reasons", async () => {
  const faux = fauxProvider({
    models: [{ id: "faux-1", reasoning: true }],
  });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses([
    fauxAssistantMessage([fauxThinking("先看问题"), fauxText("ok")]),
  ]);
  const events: RunEvent[] = [];
  await runPiSession({
    models,
    model: faux.getModel(),
    systemPrompt: "You are helpful.",
    userText: "hi",
    thinkingLevel: "low",
    permissions: { mode: "default", allowlist: [] },
    broker: new PermissionBroker(),
    sessionId: "session-1",
    runId: "run-1",
    onEvent: (event) => events.push(event),
  });
  expect(events.some((event) => event.type === "thinking_delta")).toBe(true);
});

it("fails a non-off thinking level before run_start when the model cannot reason", async () => {
  const { models, model } = createFauxRuntime();
  const events: RunEvent[] = [];
  const result = await runPiSession({
    models,
    model,
    systemPrompt: "You are helpful.",
    userText: "hi",
    thinkingLevel: "low",
    permissions: { mode: "default", allowlist: [] },
    broker: new PermissionBroker(),
    sessionId: "session-1",
    runId: "run-1",
    onEvent: (event) => events.push(event),
  });
  expect(result.reason).toBe("error");
  expect(events.some((event) => event.type === "run_start")).toBe(false);
  expect(
    events.some(
      (event) => event.type === "error" && /不支持该思考强度/.test(event.message),
    ),
  ).toBe(true);
});

it("fails image input before run_start when the model cannot see images", async () => {
  const faux = fauxProvider({
    models: [{ id: "faux-1", input: ["text"] }],
  });
  const models = createModels();
  models.setProvider(faux.provider);
  const events: RunEvent[] = [];
  const result = await runPiSession({
    models,
    model: faux.getModel(),
    systemPrompt: "You are helpful.",
    userText: "看图",
    images: [
      {
        mimeType: "image/png",
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      },
    ],
    permissions: { mode: "default", allowlist: [] },
    broker: new PermissionBroker(),
    sessionId: "session-1",
    runId: "run-1",
    onEvent: (event) => events.push(event),
  });
  expect(result.reason).toBe("error");
  expect(events.some((event) => event.type === "run_start")).toBe(false);
  expect(
    events.some(
      (event) => event.type === "error" && /不支持图片输入/.test(event.message),
    ),
  ).toBe(true);
});

it("keeps the agent alive until a follow-up queued during prompt settles", async () => {
  const { faux, models, model } = createFauxRuntime();
  faux.setResponses([
    fauxAssistantMessage("first"),
    fauxAssistantMessage("later"),
  ]);
  const events: RunEvent[] = [];
  const result = await runPiSession({
    models,
    model,
    systemPrompt: "You are helpful.",
    userText: "hi",
    permissions: { mode: "default", allowlist: [] },
    broker: new PermissionBroker(),
    sessionId: "session-1",
    runId: "run-1",
    onAgent: (agent) => {
      agent.followUp({
        role: "user",
        content: "continue",
        timestamp: Date.now(),
      });
    },
    onEvent: (event) => events.push(event),
  });
  expect(result.reason).toBe("completed");
  expect(
    events
      .filter((event) => event.type === "message_delta")
      .map((event) => (event.type === "message_delta" ? event.delta : ""))
      .join(""),
  ).toContain("later");
});
```

`createFauxRuntime` 继续用默认 `reasoning: false` 模型。`runPiSession` 现有 catch 会吞掉错误并返回 `reason: "error"`，所以能力拒绝用例不要写成 `rejects.toThrow`。

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/server test src/pi/map-agent-event.test.ts src/pi/run-session.test.ts`

Expected: FAIL

- [ ] **Step 3: Implement mapping and session options**

`map-agent-event.ts` 的 `message_update` 分支：

```ts
if (event.assistantMessageEvent.type === "text_delta") {
  return {
    type: "message_delta",
    runId: ids.runId,
    delta: event.assistantMessageEvent.delta,
  };
}
if (event.assistantMessageEvent.type === "thinking_delta") {
  return {
    type: "thinking_delta",
    runId: ids.runId,
    delta: event.assistantMessageEvent.delta,
  };
}
return undefined;
```

`run-session.ts` 的输入类型增加：

```ts
images?: import("@agent2026/shared").ImageAttachment[];
thinkingLevel?: import("@agent2026/shared").ThinkingLevel;
onAgent?: (agent: Agent) => void;
```

把当前函数开头的 `emit({ type: "run_start" ...})` 移到能力检查之后。`runPiSession` 主体改为：

```ts
export async function runPiSession(
  input: RunPiSessionInput,
): Promise<RunPiSessionResult> {
  const { runId, sessionId } = input;
  const traceId = input.traceId ?? crypto.randomUUID();
  const emit = (event: RunEvent): void => {
    input.onEvent(event);
  };

  let reason: RunEndReason = "completed";
  let agent: Agent | undefined;

  const finish = (messages: AgentMessage[]): RunPiSessionResult => {
    emit({ type: "run_end", runId, reason });
    return { reason, messages };
  };

  try {
    const model = resolveModel(input);
    const thinkingLevel = input.thinkingLevel ?? "off";
    if (thinkingLevel !== "off" && model.reasoning !== true) {
      throw new Error("当前模型不支持该思考强度");
    }
    if ((input.images?.length ?? 0) > 0 && !model.input.includes("image")) {
      throw new Error("当前模型不支持图片输入");
    }

    emit({ type: "run_start", runId, sessionId, traceId });

    const maxTurns = input.maxTurns ?? DEFAULT_MAX_TURNS;
    let turns = 0;

    agent = new Agent({
      streamFn: (streamModel, context, options) =>
        input.models.streamSimple(streamModel, context, options),
      initialState: {
        systemPrompt: input.systemPrompt,
        model,
        thinkingLevel,
        messages: input.messages ?? [],
        tools: input.tools ?? [],
      },
      sessionId,
      toolExecution: "sequential",
      beforeToolCall: createBeforeToolCall({
        policy: input.permissions,
        broker: input.broker,
        sessionId,
        runId,
        maxToolCalls: input.maxToolCalls,
        onEvent: emit,
      }),
      finishTurn: () => {
        turns += 1;
        if (turns >= maxTurns) {
          return { action: "end" };
        }
      },
    });

    input.onAgent?.(agent);

    agent.subscribe((event) => {
      emitMapped(mapAgentEvent(event, { runId }), emit);
    });

    const onAbort = (): void => {
      agent?.clearAllQueues();
      agent?.abort();
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      if (input.signal?.aborted) {
        reason = "stopped";
        return finish(agent.state.messages);
      }

      const images = input.images?.map((image) => ({
        type: "image" as const,
        data: image.data,
        mimeType: image.mimeType,
      }));
      await agent.prompt(input.userText, images);
      while (agent.hasQueuedMessages() && !input.signal?.aborted) {
        await agent.continue();
      }

      if (input.signal?.aborted) {
        reason = "stopped";
      } else if (agent.state.errorMessage) {
        reason = "error";
        emit({
          type: "error",
          runId,
          message: agent.state.errorMessage,
        });
      } else {
        reason = "completed";
      }
    } finally {
      input.signal?.removeEventListener("abort", onAbort);
    }

    return finish(agent.state.messages);
  } catch (err) {
    if (input.signal?.aborted) {
      reason = "stopped";
      if (!agent) {
        emit({ type: "run_start", runId, sessionId, traceId });
      }
      return finish(agent?.state.messages ?? input.messages ?? []);
    }
    const message = err instanceof Error ? err.message : String(err);
    reason = "error";
    emit({ type: "error", runId, message });
    return finish(agent?.state.messages ?? input.messages ?? []);
  }
}
```

能力检查失败走 `catch`：此时还没有 `run_start`，只发 `error`，然后 `finish` 仍会发 `run_end`。这与现有 `runPiSession` 失败总会发 `run_end` 一致。`startRun` 在 Task 6 里要在 append 用户消息之前做同样的能力检查，避免失败请求留下用户消息。

`assembleRuntime` 的返回类型和返回值增加：

```ts
thinkingLevel: agent.thinkingLevel ?? "off",
```

`AssembledRuntime` 增加 `thinkingLevel: ThinkingLevel`，并从 `@agent2026/shared` 引入该类型。

- [ ] **Step 4: Run session and mapping tests**

Run: `pnpm --filter @agent2026/server test src/pi/map-agent-event.test.ts src/pi/run-session.test.ts src/assemble/runtime.test.ts`

Expected: PASS。原有“第一条事件是 run_start”的成功用例仍然成立。

---

### Task 6: Live run registry, steer, follow-up, and persistence

**Files:**
- Modify: `packages/server/src/ws/run-hub.ts`
- Modify: `packages/server/src/ws/run-hub.test.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/runs.test.ts`
- Modify: `packages/server/src/app.ts`

**Interfaces:**
- Consumes: Task 2 `toPiUserMessage` / `assertRunnablePayload`，Task 5 `onAgent` / `thinkingLevel` / `images`
- Produces:
  - `RunHub.create(runId: string, sessionId?: string): AbortController`
  - `RunHub.attachAgent(runId: string, agent: Agent): void`
  - `RunHub.getLiveRun(runId: string): { sessionId: string; agent?: Agent } | undefined`
  - `RunHub.findLiveRunBySession(sessionId: string): { runId: string; agent?: Agent } | undefined`
  - `RunHub.abort(runId)` 在 abort 前 `agent.clearAllQueues()` 与 `agent.abort()`
  - WS 接受 `steer` / `follow_up`；同一 `sessionId` 已有进行中 run 时拒绝新的 `run`

- [ ] **Step 1: Write the failing hub and WS tests**

`run-hub.test.ts` 增加：

```ts
it("clears queued messages when aborting a live agent", () => {
  const hub = new RunHub();
  const runId = "run-3";
  hub.create(runId, "session-3");
  const cleared: string[] = [];
  hub.attachAgent(runId, {
    clearAllQueues: () => {
      cleared.push("queues");
    },
    abort: () => {
      cleared.push("abort");
    },
  } as never);
  expect(hub.abort(runId)).toBe(true);
  expect(cleared).toEqual(["queues", "abort"]);
});
```

`runs.test.ts` 把 `appWithFaux` 改成可传入 faux 选项：

```ts
async function appWithFaux(
  setup: (runtime: ReturnType<typeof createFauxAppModels>) => void,
  options?: { reasoning?: boolean },
) {
  dir = await mkdtemp(join(tmpdir(), "agent2026-runs-"));
  const runtime = createFauxAppModels(options);
  setup(runtime);
  app = await createApp({
    configPath: join(dir, "config.yaml"),
    credentialsPath: join(dir, "credentials.yaml"),
    dbPath: join(dir, "data.sqlite"),
    workspaceRoot: dir,
    piModels: runtime.models,
    ...piTestPaths(dir),
    skipMcpReconcile: true,
    skipOpenVikingReconcile: true,
  });
  await app.ready();
  return app;
}
```

然后增加：

```ts
const ONE_PX_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

it("steers the active run without emitting a second run_start", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([
      async () => {
        await abortableDelay(400);
        return fauxAssistantMessage("first");
      },
      fauxAssistantMessage("steered"),
    ]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "steer" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const events: RunEvent[] = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as RunEvent);
  });
  ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
  await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
  const runStart = events.find((event) => event.type === "run_start");
  const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
  ws.send(
    JSON.stringify({
      type: "steer",
      sessionId,
      runId,
      content: "change direction",
    }),
  );
  await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
  expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
  const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
  expect(
    session.json<GetSessionResponse>().messages.some(
      (message) => message.role === "user" && message.content === "change direction",
    ),
  ).toBe(true);
  ws.terminate();
});

it("runs a follow-up on the same run after the first answer", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([
      async () => {
        await abortableDelay(400);
        return fauxAssistantMessage("first");
      },
      fauxAssistantMessage("later"),
    ]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "follow" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const events: RunEvent[] = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as RunEvent);
  });
  ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
  await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
  const runStart = events.find((event) => event.type === "run_start");
  const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
  ws.send(
    JSON.stringify({
      type: "follow_up",
      sessionId,
      runId,
      content: "after this",
    }),
  );
  await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
  expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
  expect(
    events
      .filter((event) => event.type === "message_delta")
      .map((event) => (event.type === "message_delta" ? event.delta : ""))
      .join(""),
  ).toContain("later");
  ws.terminate();
});

it("rejects steer for an unknown run without ending another session", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([fauxAssistantMessage("ok")]);
  });
  const ws = await app.injectWS("/ws");
  const events: RunEvent[] = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as RunEvent);
  });
  ws.send(
    JSON.stringify({
      type: "steer",
      sessionId: "missing",
      runId: "missing-run",
      content: "nope",
    }),
  );
  await expect.poll(() => events.some((event) => event.type === "error")).toBe(true);
  expect(events.some((event) => event.type === "run_end")).toBe(false);
  ws.terminate();
});

it("rejects a second run while the same session is active", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([
      async () => {
        await abortableDelay(400);
        return fauxAssistantMessage("first");
      },
    ]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "busy" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const events: RunEvent[] = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as RunEvent);
  });
  ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
  await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
  ws.send(JSON.stringify({ type: "run", sessionId, content: "again" }));
  await expect
    .poll(() =>
      events.some(
        (event) =>
          event.type === "error" && /已有进行中的运行/.test(event.message),
      ),
    )
    .toBe(true);
  await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
  ws.terminate();
});

it("persists image attachments on the user message", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([fauxAssistantMessage("seen")]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "image" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const pending = collectUntilEnd(ws);
  ws.send(
    JSON.stringify({
      type: "run",
      sessionId,
      content: "看图",
      images: [{ mimeType: "image/png", data: ONE_PX_PNG }],
    }),
  );
  await pending;
  const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
  expect(session.json<GetSessionResponse>().messages[0]).toMatchObject({
    role: "user",
    content: "看图",
    images: [{ mimeType: "image/png", data: ONE_PX_PNG }],
  });
  ws.terminate();
});

it("rejects an illegal image before run_start", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([fauxAssistantMessage("nope")]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "bad-image" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const pending = collectUntilEnd(ws);
  ws.send(
    JSON.stringify({
      type: "run",
      sessionId,
      content: "看图",
      images: [{ mimeType: "image/svg+xml", data: ONE_PX_PNG }],
    }),
  );
  const events = await pending;
  expect(events.some((event) => event.type === "run_start")).toBe(false);
  expect(events.some((event) => event.type === "error")).toBe(true);
  ws.terminate();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server test src/ws/run-hub.test.ts src/routes/runs.test.ts`

Expected: FAIL，`steer` 被当成 invalid message，hub 也还没有 `attachAgent`

- [ ] **Step 3: Implement hub, route, and payload limit**

`RunHub` 完整替换为：

```ts
import type { Agent } from "@earendil-works/pi-agent-core";

type LiveRun = {
  sessionId: string;
  agent?: Agent;
};

export class RunHub {
  private readonly controllers = new Map<string, AbortController>();
  private readonly liveRuns = new Map<string, LiveRun>();

  create(runId: string, sessionId = ""): AbortController {
    const existing = this.controllers.get(runId);
    existing?.abort();
    const controller = new AbortController();
    this.controllers.set(runId, controller);
    this.liveRuns.set(runId, { sessionId });
    return controller;
  }

  attachAgent(runId: string, agent: Agent): void {
    const live = this.liveRuns.get(runId);
    if (live) {
      live.agent = agent;
    }
  }

  getLiveRun(runId: string): LiveRun | undefined {
    return this.liveRuns.get(runId);
  }

  findLiveRunBySession(sessionId: string): ({ runId: string } & LiveRun) | undefined {
    for (const [runId, live] of this.liveRuns) {
      if (live.sessionId === sessionId) {
        return { runId, ...live };
      }
    }
    return undefined;
  }

  abort(runId: string): boolean {
    const live = this.liveRuns.get(runId);
    live?.agent?.clearAllQueues();
    live?.agent?.abort();
    const controller = this.controllers.get(runId);
    if (!controller) {
      return false;
    }
    controller.abort();
    return true;
  }

  forget(runId: string): void {
    this.controllers.delete(runId);
    this.liveRuns.delete(runId);
  }
}
```

`runs.ts` 关键改动：

1. `handleClientMessage`：

```ts
if (parsed.type === "steer" || parsed.type === "follow_up") {
  await handleQueuedMessage(socket, parsed, deps);
  return;
}

await startRun(socket, parsed, deps, socketRuns);
```

2. `isWsClientMessage` 增加：

```ts
if (message.type === "steer" || message.type === "follow_up") {
  return (
    typeof message.sessionId === "string" &&
    typeof message.runId === "string" &&
    typeof message.content === "string"
  );
}
```

`run` 分支仍只要求 `sessionId` 与 `content` 为 string，这样旧客户端继续可用。

3. `startRun` 按这个顺序执行：校验 session → 若该 session 已有 live run 则拒绝 → `assembleRuntime` 并做图片/思考能力检查 → `hub.create` → 读取 prior 并 append 用户消息 → 记忆召回 → `runPiSession`。能力检查失败时走现有 catch，发 `error` + `run_end`，此时还没有 `run_start`。

   在 `hub.create` 之前先做 live-run 检查：

```ts
if (deps.hub.findLiveRunBySession(request.sessionId)) {
  send(socket, {
    type: "error",
    runId,
    message: "当前会话已有进行中的运行",
  });
  send(socket, { type: "run_end", runId, reason: "error" });
  return;
}
```

4. 在 append 用户消息之前：

```ts
const images = assertRunnablePayload(request.content, request.images);
const runtime = assembleRuntime({
  config: deps.getConfig(),
  workspaceRoot: deps.workspaceRoot,
  models: deps.models,
  generalMcp: deps.generalMcp,
});
const { provider, id } = parseModelRef(runtime.modelRef);
const model = runtime.models.getModel(provider, id);
if (!model) {
  throw new Error(`Unknown model: ${runtime.modelRef}`);
}
const thinkingLevel = request.thinkingLevel ?? runtime.thinkingLevel;
if (thinkingLevel !== "off" && model.reasoning !== true) {
  throw new Error("当前模型不支持该思考强度");
}
if (images.length > 0 && !model.input.includes("image")) {
  throw new Error("当前模型不支持图片输入");
}
```

把这段放进现有 `try`。失败时尚未 `hub.create`、尚未 append、尚未 `run_start`。外层 catch 仍发 `error` + `run_end`。`parseModelRef` 从 `../pi/complete-text.js` 引入。`assertRunnablePayload` 从 `../pi/image-attachment.js` 引入。

5. 用户消息改为：

```ts
const controller = deps.hub.create(runId, request.sessionId);
socketRuns.add(runId);
const prior = await deps.sessionStore.getMessages(request.sessionId);
await deps.sessionStore.appendMessages(request.sessionId, [
  toPiUserMessage(request.content, images),
]);
```

`assembleRuntime` 不要调用两次；把上面的 runtime 复用到 `runPiSession`。

6. `runPiSession` 增加：

```ts
images,
thinkingLevel,
onAgent: (agent) => {
  deps.hub.attachAgent(runId, agent);
},
```

7. `newlyProducedMessages` 保持只追加 assistant / toolResult。插话 user 消息在 `handleQueuedMessage` 里立刻落盘，所以这里继续丢掉 user，避免重复。

8. 新增：

```ts
async function handleQueuedMessage(
  socket: WsSocket,
  request: Extract<WsClientMessage, { type: "steer" | "follow_up" }>,
  deps: RunRouteDeps,
): Promise<void> {
  const live = deps.hub.getLiveRun(request.runId);
  if (!live || live.sessionId !== request.sessionId || !live.agent) {
    send(socket, {
      type: "error",
      runId: request.runId,
      message: "当前没有可插话的运行",
    });
    return;
  }
  try {
    const images = assertRunnablePayload(request.content, request.images);
    if (images.length > 0 && !live.agent.state.model.input.includes("image")) {
      throw new Error("当前模型不支持图片输入");
    }
    const message = toPiUserMessage(request.content, images);
    await deps.sessionStore.appendMessages(request.sessionId, [message]);
    if (request.type === "steer") {
      live.agent.steer(message);
    } else {
      live.agent.followUp(message);
    }
  } catch (err) {
    send(socket, {
      type: "error",
      runId: request.runId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
```

未匹配的 `steer` / `follow_up` 只发 `error`，不发 `run_end`，避免把别的会话或当前 run 标成结束。`shouldApplyRunEvent` 会把匹配当前 `runId` 的 error 显示到对话里。

9. `app.ts`：

```ts
await app.register(websocket, {
  options: { maxPayload: 24 * 1024 * 1024 },
});
```

记忆召回继续只用 `request.content` 文本。蒸馏继续只用首轮用户文本加可见 assistant/tool 文本。

- [ ] **Step 4: Run server run tests**

Run: `pnpm --filter @agent2026/server test src/ws/run-hub.test.ts src/routes/runs.test.ts`

Expected: PASS，原有 stop / permission 用例仍通过。旧的 `{ type: "run", sessionId, content }` 用例不用改 payload。

---

### Task 7: Desktop projection for thinking and images

**Files:**
- Modify: `apps/desktop/src/lib/ws-client.ts`
- Modify: `apps/desktop/src/lib/ws-client.test.ts`
- Modify: `apps/desktop/src/lib/apply-run-event.ts`
- Modify: `apps/desktop/src/lib/apply-run-event.test.ts`

**Interfaces:**
- Consumes: Task 1 契约
- Produces:
  - `ChatItem` 用户项增加 `images?: ImageAttachment[]`
  - `ChatItem` 助手项增加 `thinking?: string`
  - `applyRunEvent` 处理 `thinking_delta`
  - `messagesToChatItems` 保留 `thinking` / `images`
  - `createRunMessage(sessionId, content, extras?)`
  - `createSteerMessage(...)` / `createFollowUpMessage(...)`
  - `RunSocket.sendRun(sessionId, content, extras?)`、`sendSteer(...)`、`sendFollowUp(...)`

- [ ] **Step 1: Write the failing desktop projection tests**

`apply-run-event.test.ts`：

```ts
it("collects thinking_delta onto a collapsed assistant item", () => {
  let state = emptyProjection();
  state = applyRunEvent(state, {
    type: "run_start",
    runId: "r1",
    sessionId: "s1",
    traceId: "t1",
  });
  state = applyRunEvent(state, {
    type: "thinking_delta",
    runId: "r1",
    delta: "先想",
  });
  state = applyRunEvent(state, {
    type: "message_delta",
    runId: "r1",
    delta: "答案",
  });
  expect(state.items).toEqual([
    {
      kind: "assistant",
      id: "delta-r1-0",
      content: "答案",
      thinking: "先想",
      streaming: true,
    },
  ]);
});

it("restores thinking and images from session history", () => {
  expect(
    messagesToChatItems([
      {
        id: "u1",
        role: "user",
        content: "看图",
        createdAt: "t",
        images: [{ mimeType: "image/png", data: "abc" }],
      },
      {
        id: "a1",
        role: "assistant",
        content: "好了",
        createdAt: "t",
        thinking: "先看路径",
      },
    ]),
  ).toEqual([
    {
      kind: "user",
      id: "u1",
      content: "看图",
      images: [{ mimeType: "image/png", data: "abc" }],
    },
    {
      kind: "assistant",
      id: "a1",
      content: "好了",
      thinking: "先看路径",
      streaming: false,
    },
  ]);
});
```

`ws-client.test.ts`：

```ts
it("parses thinking_delta", () => {
  expect(
    parseRunEvent(
      JSON.stringify({
        type: "thinking_delta",
        runId: "r",
        delta: "想",
      }),
    ),
  ).toEqual({ type: "thinking_delta", runId: "r", delta: "想" });
});

it("builds run extras plus steer and follow-up messages", () => {
  expect(
    createRunMessage("s1", "hello", {
      thinkingLevel: "low",
      images: [{ mimeType: "image/png", data: "abc" }],
    }),
  ).toEqual({
    type: "run",
    sessionId: "s1",
    content: "hello",
    thinkingLevel: "low",
    images: [{ mimeType: "image/png", data: "abc" }],
  });
  expect(createSteerMessage("s1", "r1", "wait", undefined)).toEqual({
    type: "steer",
    sessionId: "s1",
    runId: "r1",
    content: "wait",
  });
  expect(createFollowUpMessage("s1", "r1", "later")).toEqual({
    type: "follow_up",
    sessionId: "s1",
    runId: "r1",
    content: "later",
  });
});
```

`apply-run-event.test.ts` 再补一条，保证 `run_start` 之前的失败能结束本地 running 状态：

```ts
it("accepts error and run_end while waiting for run_start after send", () => {
  const projection = {
    ...appendUserMessage(emptyProjection(), "hi", "u1"),
    sessionId: "s1",
    status: "running" as const,
    runId: null,
    traceId: null,
  };
  expect(
    shouldApplyRunEvent(
      projection,
      { type: "error", runId: "r-new", message: "当前模型不支持图片输入" },
      "s1",
    ),
  ).toBe(true);
  expect(
    shouldApplyRunEvent(
      projection,
      { type: "run_end", runId: "r-new", reason: "error" },
      "s1",
    ),
  ).toBe(true);
  expect(
    shouldApplyRunEvent(
      projection,
      { type: "message_delta", runId: "r-old", delta: "x" },
      "s1",
    ),
  ).toBe(false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/desktop test`

Expected: FAIL

- [ ] **Step 3: Implement projection and socket helpers**

`RUN_EVENT_TYPES` 加入 `"thinking_delta"`。

`createRunMessage` 改为：

```ts
export function createRunMessage(
  sessionId: string,
  content: string,
  extras?: {
    images?: ImageAttachment[];
    thinkingLevel?: ThinkingLevel;
  },
): RunWsRequest {
  return {
    type: "run",
    sessionId,
    content,
    ...(extras?.images && extras.images.length > 0
      ? { images: extras.images }
      : {}),
    ...(extras?.thinkingLevel ? { thinkingLevel: extras.thinkingLevel } : {}),
  };
}

export function createSteerMessage(
  sessionId: string,
  runId: string,
  content: string,
  images?: ImageAttachment[],
): SteerWsRequest {
  return {
    type: "steer",
    sessionId,
    runId,
    content,
    ...(images && images.length > 0 ? { images } : {}),
  };
}

export function createFollowUpMessage(
  sessionId: string,
  runId: string,
  content: string,
  images?: ImageAttachment[],
): FollowUpWsRequest {
  return {
    type: "follow_up",
    sessionId,
    runId,
    content,
    ...(images && images.length > 0 ? { images } : {}),
  };
}
```

`RunSocket`：

```ts
sendRun(
  sessionId: string,
  content: string,
  extras?: { images?: ImageAttachment[]; thinkingLevel?: ThinkingLevel },
): void {
  this.sendJson(createRunMessage(sessionId, content, extras));
}

sendSteer(
  sessionId: string,
  runId: string,
  content: string,
  images?: ImageAttachment[],
): void {
  this.sendJson(createSteerMessage(sessionId, runId, content, images));
}

sendFollowUp(
  sessionId: string,
  runId: string,
  content: string,
  images?: ImageAttachment[],
): void {
  this.sendJson(createFollowUpMessage(sessionId, runId, content, images));
}
```

`ChatItem`：

```ts
| { kind: "user"; id: string; content: string; images?: ImageAttachment[] }
| {
    kind: "assistant";
    id: string;
    content: string;
    thinking?: string;
    streaming: boolean;
  }
```

`applyRunEvent` 增加：

```ts
case "thinking_delta": {
  const last = next.items[next.items.length - 1];
  if (last?.kind === "assistant" && last.streaming) {
    next.items[next.items.length - 1] = {
      ...last,
      thinking: `${last.thinking ?? ""}${event.delta}`,
    };
  } else {
    next.items.push({
      kind: "assistant",
      id: `delta-${event.runId}-${next.items.length}`,
      content: "",
      thinking: event.delta,
      streaming: true,
    });
  }
  return next;
}
```

`message_delta` 继续复用最后一条 streaming assistant，因此思考先到时不会再新建一条助手气泡。

`appendUserMessage`：

```ts
export function appendUserMessage(
  state: RunProjection,
  content: string,
  id = crypto.randomUUID(),
  images?: ImageAttachment[],
): RunProjection {
  return {
    ...state,
    items: [
      ...state.items,
      {
        kind: "user",
        id,
        content,
        ...(images && images.length > 0 ? { images } : {}),
      },
    ],
  };
}
```

`messagesToChatItems`：

```ts
if (message.role === "user") {
  items.push({
    kind: "user",
    id: message.id,
    content: message.content,
    ...(message.images ? { images: message.images } : {}),
  });
  continue;
}
```

助手历史项：

```ts
items.push({
  kind: "assistant",
  id: message.id,
  content: message.content,
  streaming: false,
  ...(message.thinking ? { thinking: message.thinking } : {}),
});
```

`shouldApplyRunEvent` 在 `run_start` 判断之后改为：

```ts
if (projection.status !== "running") {
  return false;
}
if (projection.sessionId !== selectedSessionId) {
  return false;
}
if (
  projection.runId === null &&
  (event.type === "error" || event.type === "run_end")
) {
  return true;
}
return projection.runId !== null && event.runId === projection.runId;
```

这样图片或思考强度在 `run_start` 前失败时，桌面能显示错误并离开 running。等待 `run_start` 期间仍忽略 `message_delta`。

`applyTraceEvent` 不用改；`thinking_delta` 会落到现有 `default`。

- [ ] **Step 4: Run desktop unit tests**

Run: `pnpm --filter @agent2026/desktop test`

Expected: PASS。现有 `createRunMessage("s1", "hello")` 断言仍然成立。

---

### Task 8: Workbench composer, thinking UI, and settings default

**Files:**
- Create: `apps/desktop/src/lib/composer-images.ts`
- Create: `apps/desktop/src/lib/composer-images.test.ts`
- Create: `apps/desktop/src/lib/thinking-level.ts`
- Create: `apps/desktop/src/components/chat/message-bubble.test.ts`
- Modify: `apps/desktop/src/stores/session-store.ts`
- Modify: `apps/desktop/src/stores/settings-store.ts`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/components/chat/message-bubble.tsx`
- Modify: `apps/desktop/src/components/chat/workbench.tsx`
- Modify: `apps/desktop/src/components/settings/settings-page.tsx`
- Modify: `apps/desktop/src/styles.css`

**Interfaces:**
- Consumes: Task 7 projection and socket methods
- Produces: 工作台可附图、运行中插话、结束后发送、显示思考块和缩略图；设置可保存默认思考强度
- Produces: `THINKING_LEVEL_OPTIONS`、`resolveThinkingLevel(value: string | undefined): ThinkingLevel`

- [ ] **Step 1: Write the failing composer and markup tests**

`composer-images.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { validateComposerImages } from "./composer-images.js";

describe("validateComposerImages", () => {
  it("rejects a fifth image", () => {
    const image = {
      mimeType: "image/png" as const,
      data: "abc",
      name: "a.png",
      size: 12,
    };
    expect(
      validateComposerImages([image, image, image, image, image]),
    ).toMatch(/4/);
  });
});
```

`message-bubble.test.ts`：

```ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "message-bubble.tsx"),
  "utf8",
);

describe("message bubble thinking markup", () => {
  it("renders a collapsed thinking block", () => {
    expect(source).toContain("data-thinking-block");
    expect(source).toContain("<details");
    expect(source).not.toMatch(/<details[^>]*\sopen/);
    expect(source).toContain("data-message-image");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/desktop test`

Expected: FAIL，module / markup 尚不存在

- [ ] **Step 3: Implement helpers, stores, and UI**

`apps/desktop/src/lib/thinking-level.ts`：

```ts
import type { ThinkingLevel } from "@agent2026/shared";

export const THINKING_LEVEL_OPTIONS: Array<{
  value: ThinkingLevel;
  label: string;
}> = [
  { value: "off", label: "关闭" },
  { value: "minimal", label: "最小" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "xhigh", label: "极高" },
  { value: "max", label: "最大" },
];

export function resolveThinkingLevel(
  value: string | undefined,
): ThinkingLevel {
  return THINKING_LEVEL_OPTIONS.some((option) => option.value === value)
    ? (value as ThinkingLevel)
    : "off";
}
```

`apps/desktop/src/lib/composer-images.ts`：

```ts
import type { ImageAttachment } from "@agent2026/shared";

export type ComposerImage = ImageAttachment & {
  name: string;
  size: number;
};

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGES = 4;
const MAX_BYTES = 4 * 1024 * 1024;

export function validateComposerImages(
  images: Array<{ mimeType: string; size: number }>,
): string | null {
  if (images.length > MAX_IMAGES) {
    return "每次最多附带 4 张图片";
  }
  for (const image of images) {
    if (!ALLOWED.has(image.mimeType)) {
      return "图片仅支持 jpeg、png、webp、gif";
    }
    if (image.size > MAX_BYTES) {
      return "单张图片不能超过 4MB";
    }
  }
  return null;
}

export async function fileToAttachment(file: File): Promise<ComposerImage> {
  const mimeType = file.type as ImageAttachment["mimeType"];
  const error = validateComposerImages([{ mimeType, size: file.size }]);
  if (error) {
    throw new Error(error);
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return {
    mimeType,
    data: btoa(binary),
    name: file.name,
    size: file.size,
  };
}
```

`session-store.ts`：
- 增加 `thinkingLevel: ThinkingLevel`，初始 `"off"`。
- 增加 `setThinkingLevel: (level: ThinkingLevel) => void`，只改这个临时值。
- `loadConfig` 成功后：`set({ config, thinkingLevel: resolveThinkingLevel(config.agents.default.thinkingLevel), error: null })`。之后设置页保存不得改写 `thinkingLevel`。
- `sendMessage(content: string, images?: ImageAttachment[])`：
  - 文本 trim 后为空且没有图片则 return。
  - 若 `run.status === "running"`：必须已有 `selectedSessionId`、`run.runId`、`socket`；`appendUserMessage` 后调用 `socket.sendSteer(...)`；不要把 `runId` 清成 `null`。
  - 否则走现有开跑路径，并 `socket.sendRun(selectedSessionId, trimmed, { images, thinkingLevel: get().thinkingLevel })`。
- 新增 `sendFollowUp(content: string, images?: ImageAttachment[])`：仅在 `running` 且有 `runId` 时 `appendUserMessage` 并 `socket.sendFollowUp(...)`。
- 发送抛错时恢复之前的 projection。

`sendMessage` 替换为：

```ts
sendMessage: (content, images) => {
  const trimmed = content.trim();
  const { selectedSessionId, run: previousRun, thinkingLevel } = get();
  if ((!trimmed && (!images || images.length === 0)) || !selectedSessionId || !socket) {
    return;
  }
  if (previousRun.status === "running") {
    if (!previousRun.runId) {
      return;
    }
    set((state) => ({
      run: appendUserMessage(state.run, trimmed, crypto.randomUUID(), images),
      error: null,
    }));
    try {
      socket.sendSteer(selectedSessionId, previousRun.runId, trimmed, images);
    } catch (err) {
      set({
        run: previousRun,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  set((state) => ({
    run: {
      ...appendUserMessage(state.run, trimmed, crypto.randomUUID(), images),
      status: "running",
      runId: null,
      traceId: null,
    },
    error: null,
  }));
  try {
    socket.sendRun(selectedSessionId, trimmed, { images, thinkingLevel });
  } catch (err) {
    set({
      run: previousRun,
      error: err instanceof Error ? err.message : String(err),
    });
  }
},
```

`sendFollowUp`：

```ts
sendFollowUp: (content, images) => {
  const trimmed = content.trim();
  const { selectedSessionId, run: previousRun } = get();
  if (
    (!trimmed && (!images || images.length === 0)) ||
    !selectedSessionId ||
    !socket ||
    previousRun.status !== "running" ||
    !previousRun.runId
  ) {
    return;
  }
  set((state) => ({
    run: appendUserMessage(state.run, trimmed, crypto.randomUUID(), images),
    error: null,
  }));
  try {
    socket.sendFollowUp(selectedSessionId, previousRun.runId, trimmed, images);
  } catch (err) {
    set({
      run: previousRun,
      error: err instanceof Error ? err.message : String(err),
    });
  }
},
```

`composer.tsx` 完整替换为：

```tsx
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  fileToAttachment,
  validateComposerImages,
  type ComposerImage,
} from "@/lib/composer-images";
import { useSessionStore } from "@/stores/session-store";

export function Composer() {
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const status = useSessionStore((s) => s.run.status);
  const runId = useSessionStore((s) => s.run.runId);
  const sendMessage = useSessionStore((s) => s.sendMessage);
  const sendFollowUp = useSessionStore((s) => s.sendFollowUp);
  const stopCurrentRun = useSessionStore((s) => s.stopCurrentRun);
  const [value, setValue] = useState("");
  const [images, setImages] = useState<ComposerImage[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const running = status === "running";

  function payloadImages() {
    return images.map(({ mimeType, data }) => ({ mimeType, data }));
  }

  function canSend() {
    return Boolean(selectedSessionId) && (value.trim().length > 0 || images.length > 0);
  }

  async function onPickFiles(fileList: FileList | null) {
    if (!fileList) {
      return;
    }
    try {
      const next = [...images];
      for (const file of Array.from(fileList)) {
        next.push(await fileToAttachment(file));
      }
      const error = validateComposerImages(next);
      if (error) {
        useSessionStore.setState({ error });
        return;
      }
      setImages(next);
      useSessionStore.setState({ error: null });
    } catch (err) {
      useSessionStore.setState({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function clearComposer() {
    setValue("");
    setImages([]);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSend()) {
      return;
    }
    sendMessage(value, payloadImages());
    clearComposer();
  }

  function onFollowUp() {
    if (!canSend() || !running) {
      return;
    }
    sendFollowUp(value, payloadImages());
    clearComposer();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <form
      data-composer
      onSubmit={onSubmit}
      className="flex min-w-0 flex-col gap-2 p-3"
    >
      {images.length > 0 ? (
        <div className="composer-previews">
          {images.map((image, index) => (
            <button
              key={`${image.name}-${index}`}
              type="button"
              className="composer-preview"
              onClick={() =>
                setImages((current) => current.filter((_, i) => i !== index))
              }
            >
              <img
                alt={image.name}
                src={`data:${image.mimeType};base64,${image.data}`}
              />
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          hidden
          onChange={(event) => {
            void onPickFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="secondary"
          data-composer-attach
          disabled={!selectedSessionId}
          onClick={() => fileRef.current?.click()}
        >
          附图
        </Button>
        <Input
          data-composer-input
          className="min-w-0 flex-1"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={!selectedSessionId}
          placeholder={selectedSessionId ? "发给 Agent…" : "先新建或选择会话"}
        />
        <Button
          type="submit"
          data-composer-send
          disabled={!canSend()}
        >
          {running ? "插话" : "发送"}
        </Button>
        {running ? (
          <Button
            type="button"
            data-composer-follow-up
            disabled={!canSend()}
            onClick={onFollowUp}
          >
            结束后发送
          </Button>
        ) : null}
        <Button
          type="button"
          variant="destructive"
          data-stop-run
          data-run-id={runId ?? ""}
          disabled={!running || !runId}
          onClick={() => void stopCurrentRun()}
        >
          停止
        </Button>
      </div>
    </form>
  );
}
```

本地校验失败时不要调用 `clearComposer`，这样文本和预览会保留。

`message-bubble.tsx` 在用户/助手气泡内改为：

```tsx
{item.kind === "assistant" && item.thinking ? (
  <details data-thinking-block className="thinking-block">
    <summary>思考</summary>
    <div>{item.thinking}</div>
  </details>
) : null}
{item.kind === "user" && item.images
  ? item.images.map((image, index) => (
      <img
        key={`${item.id}-${index}`}
        data-message-image
        className="message-image"
        alt=""
        src={`data:${image.mimeType};base64,${image.data}`}
      />
    ))
  : null}
{item.kind === "assistant" && item.streaming && !item.content
  ? "…"
  : item.content}
```

助手气泡外层改成纵向排列，思考块在文本上方。没有 `thinking` 时不渲染 `details`。

`workbench.tsx` 在模型选择旁增加：

```tsx
<div data-thinking-level>
  <GlassSelect
    className="thinking-level-trigger text-xs"
    value={thinkingLevel}
    aria-label="思考强度"
    options={THINKING_LEVEL_OPTIONS}
    onValueChange={(next) => setThinkingLevel(resolveThinkingLevel(next))}
  />
</div>
```

从 session store 读取 `thinkingLevel` / `setThinkingLevel`。

`settings-store.ts`：

```ts
export type AgentSaveInput = {
  systemPrompt: string;
  builtin: Array<"http_fetch" | "read_file">;
  maxTurns?: number;
  maxToolCalls?: number | null;
  thinkingLevel?: ThinkingLevel;
};
```

`saveAgent` 写入：

```ts
thinkingLevel: input.thinkingLevel ?? current.agents.default.thinkingLevel ?? "off",
```

`settings-page.tsx` 增加 `thinkingLevel` state，hydrate 时读取 `config.agents.default.thinkingLevel ?? "off"`，在最大工具调用次数下方加入：

```tsx
<div className="field-group input-medium">
  <label className="field-label" htmlFor="thinking-level">
    默认思考强度
  </label>
  <GlassSelect
    className="select"
    id="thinking-level"
    value={thinkingLevel}
    options={THINKING_LEVEL_OPTIONS}
    onValueChange={(next) => {
      setThinkingLevel(resolveThinkingLevel(next));
      clearHints();
    }}
  />
</div>
```

保存时把 `thinkingLevel` 传给 `saveAgent`。

`styles.css` 增加：

```css
.thinking-block {
  margin-bottom: 8px;
  color: var(--muted-foreground);
  font-size: 12px;
}

.thinking-block summary {
  cursor: pointer;
}

.message-image,
.composer-preview img {
  display: block;
  max-width: 160px;
  max-height: 120px;
  border-radius: 8px;
  background: var(--content-bg);
}

.composer-previews {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.thinking-level-trigger {
  min-width: 88px;
}
```

- [ ] **Step 4: Run desktop unit tests**

Run: `pnpm --filter @agent2026/desktop test`

Expected: PASS

---

### Task 9: Smoke coverage and full verification

**Files:**
- Modify: `apps/desktop/e2e/workbench.smoke.spec.ts`
- Modify: `apps/desktop/e2e/helpers.ts`
- Test: existing desktop / server / shared suites

**Interfaces:**
- Consumes: Task 8 的 `data-thinking-block`、`data-thinking-level`、运行中 `data-composer-send`
- Produces: 冒烟覆盖思考块展开和运行中插话不产生第二个可见的无关 run；全量测试通过

- [ ] **Step 1: Add helpers and smoke tests**

`helpers.ts` 顶部把 `node:fs` 导入改成：

```ts
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
```

并增加 `import { homedir } from "node:os";`。然后加入：

```ts
export async function reselectSession(
  window: Page,
  sessionId: string,
): Promise<void> {
  await openWorkbench(window);
  await window.locator(`[data-session-item][data-session-id="${sessionId}"]`).click();
  await expect(window.locator("[data-chat-pane]")).toContainText(sessionId);
}

export function appendThinkingHistory(
  sessionId: string,
  thinking: string,
  text: string,
): void {
  const path = join(homedir(), ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
  const lines = readFileSync(path, "utf8").trimEnd().split(/\r?\n/);
  const now = new Date().toISOString();
  lines.push(
    JSON.stringify({
      type: "message",
      id: `e2e-thinking-${Date.now()}`,
      createdAt: now,
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking },
          { type: "text", text },
        ],
        api: "e2e",
        provider: "e2e",
        model: "e2e",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.now(),
      },
    }),
  );
  writeFileSync(path, `${lines.join("\n")}\n`);
}
```

会话文件路径与 Server 的 `defaultPiSessionsDir()` 一致。

`workbench.smoke.spec.ts` 导入 `reselectSession`、`appendThinkingHistory`，并在文件末尾、记忆页用例之前增加：

```ts
test("history thinking block stays collapsed until expanded", async () => {
  const sessionId = await createSession(window, `e2e-thinking-${Date.now()}`);
  appendThinkingHistory(sessionId, "E2E_THINKING_BODY", "E2E_THINKING_TEXT");
  await reselectSession(window, sessionId);
  const block = window.locator("[data-thinking-block]");
  await expect(block).toBeVisible();
  await expect(block).not.toHaveAttribute("open", "");
  await expect(window.locator("[data-chat-list]")).not.toContainText("E2E_THINKING_BODY");
  await block.locator("summary").click();
  await expect(block).toHaveAttribute("open", "");
  await expect(block).toContainText("E2E_THINKING_BODY");
});

test("workbench exposes thinking level and accepts a steer while running", async () => {
  await expect(window.locator("[data-thinking-level]")).toBeVisible();
  await setPermissionMode(window, "ask_all");
  const sessionId = await createSession(window, `e2e-steer-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read package.json. Then reply DONE.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await expect(window.locator("[data-composer-send]")).toHaveText("插话");
  await expect(window.locator("[data-composer-follow-up]")).toBeVisible();
  await window.locator("[data-composer-input]").fill("Instead reply with exactly: E2E_STEER_DONE");
  await window.locator("[data-composer-send]").click();
  await permission.locator('[data-permission-action="allow"]').click();
  await waitForRunStatus(window, "completed");
  await expect(window.locator("[data-chat-pane]")).toContainText(sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText(
    "Instead reply with exactly: E2E_STEER_DONE",
  );
  await setPermissionMode(window, "default");
});
```

`<details>` 收起时 `open` 属性不存在，所以用 `not.toHaveAttribute("open", "")`。Playwright 的 `toHaveAttribute("open", "")` 在展开后成立。

- [ ] **Step 2: Run smoke and full suites**

Run:

```powershell
pnpm --filter @agent2026/shared test
pnpm --filter @agent2026/server test
pnpm --filter @agent2026/desktop test
pnpm --filter @agent2026/desktop test:e2e
```

Expected: 全部 PASS。原有冒烟仍通过，新增两条冒烟通过。

- [ ] **Step 3: Check the running desktop UI**

实现完成后，用现有桌面开发环境打开工作台并核对：

- 设置 Agent 分区能改默认思考强度并保存。
- 工作台顶栏能临时切换强度。
- 历史思考块默认收起，点击后展开。
- 运行中输入框可用，主按钮为「插话」，并出现「结束后发送」。
- 附图预览可移除；若当前模型支持图片，重开会话仍能看到缩略图。
- `ask_all` 下允许与拒绝各一次，允许前仍不出现工具卡。

若当前模型不支持图片或思考，以单测和历史思考块冒烟为准，并在完成说明里写明未做真实模型的对应手工项。

---

## Spec coverage

| 规格项 | 任务 |
|--------|------|
| 思考流与可折叠思考块 | 5、7、8、9 |
| 设置默认强度 + 工作台临时强度 | 1、5、8 |
| 运行中插话与结束后再发 | 5、6、8、9 |
| 图片输入与历史缩略图 | 2、4、6、8 |
| 扩展契约、不透传 Pi 事件 | 1、5、7 |
| 自定义模型默认支持图片和思考 | 3 |
| 错误处理表 | 2、5、6、8 |
| 权限与 `tool_start` 时机不变 | 6、9 |
| 现有冒烟选择器保留 | 8、9 |
| JSONL 损坏不丢投影 | 4 |
| Trace 不写思考正文 | 7 |
| WS 载荷足以发送 4 张图 | 6 |

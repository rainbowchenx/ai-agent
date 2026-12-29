# Pi 模型能力与工具耗时 — 设计规格

**日期：** 2026-12-29  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-27-pi-loop-capabilities-design.md`（已暴露思考、插话、图片；当时未按模型能力约束界面）  
- `2026-12-29-pi-queue-visibility-design.md`（桌面继续只走 HTTP/WS）  
- `2026-09-20-ask-all-permission-design.md`（权限确认卡与 `tool_start` 时机保持）

**范围说明：** Pi 已在模型目录中声明思考、图片输入、可用思考档位和上下文窗口，并在 `tool_execution_end` 与会话工具结果中给出 `durationMs`。工作台目前始终开放思考强度和附图，工具卡也不显示内核耗时。本轮把这两项接到客户端。桌面继续只通过现有 HTTP/WS 连接 Server。  
**不做：** 工具并行；`bash` / `edit` / `write`；把 Pi 原始事件透传给桌面；会话分支；扩展 Pi 厂商目录；改自定义模型「未声明则按支持图片和思考注册」；A2A / Hooks；改权限模式语义；改布局、系统标题栏和玻璃视觉；在 Trace 面板展示工具耗时。

---

## 1. 目标与非目标

### 1.1 目标

1. 工作台按当前默认模型的能力约束思考强度和附图。
2. 切换到不支持当前思考档位的模型时，把工作台临时强度收到该模型支持的档。
3. 当前模型不支持图片且输入框里已有附图时，保留预览，阻止发送并提示。
4. 工作台显示当前模型的上下文窗口。
5. 工具卡在运行中和重开会话后都显示内核给出的耗时；没有 `durationMs` 时不显示。
6. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 把能力写进 `/config` | 配置是用户保存的偏好，能力来自运行时模型目录 |
| 桌面按模型名猜测能力或本地计时 | 权限等待会算进耗时，自定义模型也容易猜错 |
| Trace 展示工具耗时 | 本轮只改工具卡 |
| 改自定义模型注册默认值 | 沿用现有「未声明则支持图片和思考」 |
| 服务端静默改写请求里的思考强度 | 界面先收到支持档；越权请求仍失败 |

### 1.3 成功判据

在现有桌面工作台中：不支持思考的模型不能调高强度；不支持的档位会被收到支持档；不支持图片时附图按钮不可用，已附图不能发出；能看到上下文窗口；工具结束后工具卡显示耗时，重开会话后仍在；权限允许前仍不出现 `tool_start`；现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 模型能力约束 + 工具耗时，一起做 |
| 事实来源 | 服务端按当前运行时模型目录给出能力；耗时取内核 `durationMs` |
| 切换模型 | 禁用对应控件；思考强度收到支持档；已附图阻止发送并提示 |
| 耗时范围 | 运行中工具卡 + 重开会话后的历史工具卡 |
| 接入方式 | 新增 `GET /models`，扩展 `tool_end` 与会话 `MessageDto`；桌面不直接调用 Pi |
| 自定义模型 | 继续使用当前注册结果，不另猜能力 |
| 工具执行 | 继续 `sequential` |

---

## 3. 架构

```text
Desktop Workbench / Composer / Tool card / Settings
    │  HTTP: GET /models、GET /sessions/:id、GET/PUT /config
    │  WS: run | steer | follow_up | continue | queue_withdraw | permission_response
    ▼
packages/server routes
    │  GET /models 读取 runtimeModels + 当前 config 列出的模型
    │  run 仍校验思考档位和图片
    ▼
Pi Model.reasoning / input / thinkingLevelMap / contextWindow
Pi tool_execution_end.durationMs、toolResult.durationMs
```

- Renderer 不 import Pi。
- `GET /models` 只返回当前配置里列出、且运行时目录能解析到的模型。
- 能力读取失败时，界面保持现有可操作状态；发送仍由服务端校验。
- 服务端继续拒绝当前模型不支持的思考强度和图片输入。本轮把思考校验从「是否 reasoning」收紧为「是否落在该模型的可用档位」。

---

## 4. 契约

### 4.1 模型能力

```ts
type ModelCapability = {
  ref: string; // provider/id
  reasoning: boolean;
  input: Array<"text" | "image">;
  thinkingLevels: ThinkingLevel[];
  contextWindow: number;
};

type ListModelsResponse = {
  models: ModelCapability[];
};
```

`GET /models` 返回上述结构。`thinkingLevels` 与 Pi `getSupportedThinkingLevels` 一致：不支持思考时只有 `off`；`xhigh` / `max` 仅在模型声明支持时出现。

### 4.2 工具耗时

在现有 `tool_end` 上增加可选字段：

```ts
{ type: "tool_end"; runId: string; toolCallId: string; name: string; result: string; isError?: boolean; durationMs?: number }
```

`durationMs` 来自 Pi `tool_execution_end.durationMs`。工具未实际执行时该字段缺省，事件不带耗时。

### 4.3 会话读取

`MessageDto` 在 `role: "tool"` 时增加可选字段：

```ts
toolCallId?: string;
toolName?: string;
durationMs?: number;
```

历史投影从 Pi `toolResult` 带出这些字段。蒸馏投影仍只用可见文本。

---

## 5. 界面

### 5.1 工作台

- 顶栏模型选择旁显示当前模型上下文窗口，选择器：`data-context-window`。
- 思考强度滑条只接受当前模型 `thinkingLevels` 中的档；不支持思考时禁用，值为关闭。
- 切换模型后重新读取 `/models`，并把工作台临时思考强度收到新模型支持的档。设置里保存的默认强度不因这次切换被改写。
- 当前模型 `input` 不含 `image` 时，附图按钮禁用。
- 已附图且当前模型不支持图片：预览保留，发送、插话、结束后发送都不发出，对话区提示「当前模型不支持图片输入」。
- 现有选择器保留。新增：`data-context-window`、`data-tool-duration`。

### 5.2 设置

Agent 分区的默认思考强度同样按当前默认模型的可用档位约束。保存前若当前值不受支持，收到支持档再写入。

### 5.3 工具卡

- 完成且带 `durationMs` 时，在工具名和状态旁显示耗时。
- 不足 1 秒显示毫秒，否则显示秒。
- 运行中、权限拒绝、或历史记录没有耗时：不显示该字段。

---

## 6. 运行时行为

1. 桌面启动、加载配置、切换默认模型、保存供应商设置后，请求 `GET /models`。
2. 工作台用当前 `agents.default.model` 匹配能力；匹配不到时不额外禁用控件。
3. `run` / `steer` / `follow_up` / `continue` 的服务端校验保持；思考档位必须属于该模型 `thinkingLevels`。
4. `mapAgentEvent` 把 `tool_execution_end.durationMs` 写入 `tool_end`。
5. 会话 JSONL 继续保存完整 Pi 消息；读取时投影工具耗时。
6. 权限：`beforeToolCall` 不变；`tool_start` 仍只在允许后发出。

---

## 7. 错误处理

| 情况 | 行为 |
|------|------|
| `GET /models` 失败 | 不额外禁用思考或附图；发送仍走服务端校验 |
| 当前模型不在能力列表中 | 不额外禁用控件 |
| 模型不支持图片却带图 | 客户端阻止发送并提示；若请求仍到达服务端，按现有错误失败 |
| 模型不支持该思考档位 | 界面先收到支持档；若请求仍带不受支持的档位，按现有失败语义返回 |
| 工具未执行 | `tool_end` 与历史都不带 `durationMs` |
| 旧会话工具结果没有 `durationMs` | 工具卡不显示耗时 |

---

## 8. 测试与验收

### 8.1 自动化

- Server：`GET /models` 返回 faux 模型能力；不支持的思考档位在 `run_start` 前失败；`tool_end` 带 `durationMs`；历史投影含工具 `durationMs`。
- Desktop：`tool_end.durationMs` 写到工具卡；历史工具消息恢复耗时；不支持图片时发送被拦住；思考强度收到支持档。
- 现有权限、停止、Trace、MCP、排队冒烟继续通过。
- 新增冒烟：工作台能看到上下文窗口。
- 测试继续使用假模型，不打真实网，不依赖真实 API Key。

### 8.2 手工

- 切到不支持思考的模型后，强度停在关闭且滑条不可用。
- 切到不支持图片的模型后，附图按钮不可用；若已选图片，发送被阻止且预览还在。
- 工具跑完后工具卡显示耗时；重开会话后仍能看到。
- `ask_all` 下允许与拒绝行为与现在一致。

---

## 9. 实施边界

- 主要改动面：`packages/shared` 契约、`packages/server` 的模型列表 / 事件映射 / 会话投影 / 思考校验、`apps/desktop` 工作台、设置、输入框与工具卡。
- 不改记忆写入白名单，不改 MCP 工具命名，不改窗口材质与玻璃视觉体系。
- 用户未要求时不提交 git。本轮用户已要求完成后提交并开 PR，审核通过后合入。

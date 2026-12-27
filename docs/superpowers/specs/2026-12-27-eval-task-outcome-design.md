# 评测基线与任务判定 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：**  
- `docs/IMPORTANT-agent-client-roadmap.md`（第一批：A02 + C01 的预算耗尽与缺件回归）  
- `2026-12-27-stop-continue-manual-compact-design.md`（`run_end.reason` 仍为 completed / stopped / error）  
- `2026-09-27-memory-distill-design.md`（蒸馏仍只在可确认达成后入队）

**范围说明：** 桌面继续只通过现有 HTTP/WS 连接 Server。本轮建立 A02 首批评测夹具，并把运行结束与任务判定分开。普通聊天路径保持可回归。  
**不做：** 用户访谈 A01；B01–B03 权限收紧；D01–D03 双文档报告；改布局、系统标题栏和玻璃视觉；改 `run_end.reason` 旧三值。

---

## 1. 目标与非目标

### 1.1 目标

1. `run_end` 继续带 `reason`，并新增可选 `detail` 与 `taskOutcome`。
2. 轮次耗尽且还需要下一轮模型请求时，不得把任务标成已达成。
3. 最后一轮恰好给出最终回答时，任务可以标成已达成。
4. 必要工具被拒绝、工具失败或缺件时，任务不得标成已达成。
5. 未核实结论不得自动进入记忆蒸馏。
6. 保存当前版本的预算耗尽、缺件、拒绝工具和普通完成基线。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 改 `reason` 为新枚举 | 旧客户端和 Trace 仍按 completed / stopped / error 工作 |
| 一次做完全部 A02 六类各 5 例 | 第一批只覆盖预算耗尽与缺件回归 |
| 工作区绑定与分级授权 | 下一批 B01–B03 |

### 1.3 成功判据

预算耗尽不再显示为任务达成；缺件和拒绝工具会留下部分完成或待补充；最后一轮正常结束仍算达成。现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | A02 首批夹具 + C01 任务判定 |
| 兼容 | 保留 `run_end.reason`；新增字段可选，旧事件仍可解析 |
| 任务结果 | `achieved` / `partial` / `needs_input` / `unverifiable` |
| 蒸馏 | 仅 `reason=completed` 且 `taskOutcome=achieved` 时入队 |
| 界面 | Trace 增加 `data-task-outcome`；对话头在非达成时追加结果词 |

---

## 3. 契约

```ts
type RunEndDetail =
  | "achieved"
  | "budget_exhausted"
  | "tool_limit"
  | "tool_denied"
  | "tool_failed"
  | "missing_material"
  | "stopped"
  | "error";

type TaskOutcome = "achieved" | "partial" | "needs_input" | "unverifiable";

{ type: "run_end"; runId: string; reason: "completed" | "stopped" | "error"; detail?: RunEndDetail; taskOutcome?: TaskOutcome }
```

判定：

- `stopped` → `detail=stopped`，`taskOutcome=unverifiable`
- `error` → `detail=error`，`taskOutcome=unverifiable`
- 达到 `maxTurns` 且本轮最后一条助手仍带工具调用 → `budget_exhausted` + `partial`
- 达到 `maxTurns` 且最后一条助手已给出最终回答、没有待执行工具 → `achieved`
- 出现权限拒绝 → `tool_denied` + `needs_input`
- 出现工具调用上限拦截 → `tool_limit` + `partial`
- 出现缺件（读文件不存在等） → `missing_material` + `partial`
- 其他工具失败 → `tool_failed` + `partial`
- 其余正常完成 → `achieved`

多项同时出现时，优先级：`budget_exhausted` > `tool_denied` > `tool_limit` > `missing_material` > `tool_failed` > `achieved`。

`GET /runs/:runId/trace` 与会话 runs 列表仍返回旧 `status`。任务结果走实时 `run_end`；重新打开会话不强制回放历史 `taskOutcome`。

---

## 4. 运行时

1. `runPiSession` 记录是否因 `maxTurns` 结束，以及拒绝、上限、失败、缺件。
2. `run_end` 带上 `detail` 与 `taskOutcome`。
3. 记忆蒸馏改为同时检查 `taskOutcome === "achieved"`。
4. 停止、继续、压缩、权限 `tool_start` 时机保持现语义。

---

## 5. 评测夹具

`docs/eval/` 保存 A02 首批用例：普通完成、最后一轮达成、预算耗尽、缺件、拒绝工具。每例记录期望 `reason` / `detail` / `taskOutcome`，以及当前版本是否已具备判定能力。自动化用假模型回放这些期望。

---

## 6. 界面

- 保留 `data-run-status`。
- 新增 `data-task-outcome`。
- 对话头仍显示旧 `status`，便于现有冒烟；若任务结果不是 `achieved`，追加该结果词。

---

## 7. 测试

- Server：普通完成达成；`maxTurns=1` 且工具后无法再答为预算耗尽；`maxTurns=2` 工具后最终回答为达成；缺文件为缺件；拒绝工具为待补充；非达成完成不蒸馏。
- Desktop：`run_end` 写入任务结果；Trace 显示 `data-task-outcome`。
- 现有权限、停止、继续、压缩冒烟继续通过。
- 测试使用假模型，不打真实网。

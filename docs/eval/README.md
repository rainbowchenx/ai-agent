# A02 评测基线

本目录保存当前版本的首批评测夹具。范围对应 `docs/IMPORTANT-agent-client-roadmap.md` 第一批：预算耗尽与缺件回归。

用例文件在 `cases/`。自动化回放见 `packages/server/src/eval/a02-regression.test.ts`，使用假模型，不打真实网。

每例记录：

- 场景与输入
- 期望 `reason` / `detail` / `taskOutcome`
- 当前版本是否已具备判定能力

正常聊天、最后一轮达成、预算耗尽、缺件、拒绝工具都已纳入假模型基线。

`cases/` 另含正常、矛盾、缺件、超长、改版、中断各 5 例资料夹具，标准差异写在 `fixtures/*/gold.json`。自动化核对见 `packages/server/src/eval/a02-compare-fixtures.test.ts`。真实模型比对尚未跑通，基线记为 `incomplete`，结果写入 `docs/eval/baseline.json`。

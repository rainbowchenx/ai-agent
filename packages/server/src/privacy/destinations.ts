import type { AppConfig } from "@agent2026/shared";
import { parseModelRef } from "../pi/complete-text.js";

export function describeDestinations(config: AppConfig): string[] {
  const { provider } = parseModelRef(config.agents.default.model);
  const entry = config.providers.entries[provider];
  const endpoint = entry?.baseUrl ?? "当前模型服务";
  const mcp = config.agents.default.tools.mcpServers;
  const embedding = config.openviking?.embedding;
  return [
    `对话和资料摘录会发送到模型 ${config.agents.default.model}（${endpoint}）。`,
    embedding
      ? `记忆嵌入会发送到 ${embedding.baseUrl}（${embedding.model}）。`
      : "当前没有单独的嵌入服务地址。",
    "本地只读工具只读取已信任工作区中的文本文件。",
    mcp.length > 0
      ? `已启用的 MCP 服务可能收到工具参数：${mcp.join("、")}。`
      : "当前没有向 MCP 发送资料。",
    config.openviking?.autoRecall || config.openviking?.autoDistill
      ? "记忆服务可能保存任务摘要，可在设置中关闭。"
      : "当前不会把本次任务写入记忆服务。",
    "导出报告只写入你选择的本地路径。",
  ];
}

import type { FailureHint } from "@agent2026/shared";

export function classifyFailure(message: string): FailureHint {
  const text = message.toLowerCase();
  if (/401|403|unauthorized|invalid api key|鉴权|密钥/.test(text)) {
    return {
      code: "auth",
      nextStep: "到设置中检查并重新保存模型密钥，然后继续。",
    };
  }
  if (/unknown model|model.*not|模型不可用|no such model/.test(text)) {
    return {
      code: "model_unavailable",
      nextStep: "改选可用模型，或检查供应商地址后再继续。",
    };
  }
  if (/context|token|maximum context|上下文/.test(text)) {
    return {
      code: "context_overflow",
      nextStep: "先压缩上下文，再从当前会话继续。",
    };
  }
  if (/timed out|timeout|超时/.test(text)) {
    return {
      code: "timeout",
      nextStep: "缩小资料范围或稍后重试只读步骤。",
    };
  }
  if (/fetch failed|econnreset|network|enotfound/.test(text)) {
    return {
      code: "network",
      nextStep: "检查网络后重试；已完成的只读结果仍保留。",
    };
  }
  return {
    code: "unknown",
    nextStep: "查看错误和 Trace，确认后从最近可靠位置继续。",
  };
}

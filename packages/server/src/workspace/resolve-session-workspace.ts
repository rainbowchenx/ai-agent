import { existsSync } from "node:fs";
import type { PiSessionRecord } from "../pi/jsonl-session-store.js";
import type { WorkspaceTrustStore } from "./workspace-trust.js";

export async function resolveSessionWorkspace(input: {
  session: PiSessionRecord;
  fallbackRoot: string;
  requireTrust: boolean;
  trust: WorkspaceTrustStore;
}): Promise<string> {
  const candidate = input.session.workspaceRoot ?? (
    input.requireTrust ? undefined : input.fallbackRoot
  );
  if (!candidate) {
    throw new Error("请先选择并确认工作区");
  }
  if (!existsSync(candidate)) {
    throw new Error("工作区目录已移动或不存在，请重新选择");
  }
  if (input.requireTrust && !(await input.trust.isTrusted(candidate))) {
    throw new Error("当前工作区尚未确认信任");
  }
  return candidate;
}

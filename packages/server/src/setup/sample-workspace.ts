import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const SAMPLE_FILES = ["old.md", "new.md"] as const;

const OLD_DOC = `# 权限需求

默认自动允许读取工作区文件。
联网请求需要确认。
`;

const NEW_DOC = `# 权限需求

默认逐次确认读取工作区文件。
联网请求需要确认。
`;

export async function writeSampleWorkspace(root: string): Promise<string[]> {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "old.md"), OLD_DOC, "utf8");
  await writeFile(join(root, "new.md"), NEW_DOC, "utf8");
  return [...SAMPLE_FILES];
}

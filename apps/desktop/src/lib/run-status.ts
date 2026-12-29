export function runStatusLabel(status: string): string {
  if (status === "running") {
    return "运行中";
  }
  if (status === "completed") {
    return "已完成";
  }
  if (status === "stopped") {
    return "已停止";
  }
  if (status === "error") {
    return "出错";
  }
  return "空闲";
}

function parse(version: string): [number, number, number] {
  const [maj, min, pat] = version.split(".").map((part) => Number(part));
  return [maj ?? 0, min ?? 0, pat ?? 0];
}

export function assertNodeVersion(version = process.versions.node): void {
  const [maj, min] = parse(version);
  if (maj > 22 || (maj === 22 && min >= 19)) return;
  throw new Error(
    `agent2026 requires Node.js >=22.19.0 (Pi). Current: ${version}`,
  );
}
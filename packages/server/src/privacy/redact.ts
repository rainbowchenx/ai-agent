const SECRET =
  /(?:sk-[A-Za-z0-9_\-]+)|(?:bearer\s+[A-Za-z0-9._\-]+)|(?:(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+)/gi;

export function redactSecrets(text: string): string {
  return text.replace(SECRET, "[redacted]");
}

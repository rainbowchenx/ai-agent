export const SESSION_MIGRATION_FAILED_ERROR = "session_migration_failed" as const;

export const SESSION_MIGRATION_FAILED_MESSAGE =
  "Session migration failed; refusing session I/O." as const;

export async function rejectIfSessionMigrationFailed(
  migrationFailed: boolean | undefined,
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
): Promise<boolean> {
  if (!migrationFailed) {
    return false;
  }
  await reply.code(503).send({ error: SESSION_MIGRATION_FAILED_ERROR });
  return true;
}
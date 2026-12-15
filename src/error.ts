/** Something the person running hive can put right. Its message says all they need, so it is shown as it is. */
export class HiveError extends Error {}

/** What a command that failed said, or how it failed when it said nothing. */
export function saidBy(error: unknown): string {
  const { stderr, message } = error as Error & { stderr?: string };
  return stderr?.trim() || message;
}

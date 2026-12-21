// Helpers that the notifier's tests share.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { until } from "../dispatching.ts";

/**
 * Waits until the notifier has kept the message whose Telegram id is `message`.
 * The fake Telegram logs a message before it answers, and the notifier keeps it
 * only once the answer comes, so a press or a reply that comes before then finds
 * no message and is passed over. A test waits for this before it taps or replies.
 */
export async function kept(message: number): Promise<void> {
  const file = path.join(homedir(), ".hive/notifier/sent");
  await until(`the notifier keeps message ${message}`, () => {
    try {
      const { sent } = JSON.parse(readFileSync(file, "utf8")) as { sent: { message: number }[] };
      return sent.some((one) => one.message === message);
    } catch {
      return false; // Not kept yet, or being written.
    }
  });
}

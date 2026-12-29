// How a card is stopped from somewhere else than this computer's terminal or its
// panel: whether it is to be, as it stands now, and the run of the panel's command in
// its worktree. The notifier does so for a button, and hive remote for an AI app.
// Each has its own way to tell whether the card is still where it was, and its own
// words for why it isn't stopped.

import { execFile } from "node:child_process";
import { NOTIFIERS } from "../notify/index.ts";
import type { Card } from "./overview.ts";

/** The command that stops the card, or why it isn't to be run: the human has its step, or it isn't working, or not where it was. */
export function stopWay(card: Card, isWhereItWas: boolean): { command: string[] } | "theirs" | "moved" {
  // It has no way to stop while the human has its step, and still works, so what is said of any other card wouldn't be true.
  if (card.yours) return "theirs";
  return card.stop !== null && isWhereItWas ? { command: card.stop.command } : "moved";
}

/** How long a command may take, in milliseconds. hive stop waits for the card's agent to end. */
const PATIENCE = 120_000;

/**
 * Runs `command` in `folder`, as the Dashboard does, and gives back what it
 * printed and whether it ended well. It is run as from a chat, so that a card
 * that it goes on with runs on by itself, and the command ends once that is
 * under way. It is given no notifier's token, which it has no need of.
 */
export async function runIn(folder: string, command: string[]): Promise<{ ok: boolean; said: string }> {
  const [program, ...args] = command;
  const env: NodeJS.ProcessEnv = { ...process.env, HIVE_CHAT: "1" };
  for (const key of NOTIFIERS.flatMap(({ keys }) => keys)) delete env[key];
  return new Promise((resolve) => {
    execFile(program === "node" ? process.execPath : program!, args, { cwd: folder, env, encoding: "utf8", timeout: PATIENCE }, (error, stdout, stderr) => {
      const said = `${stderr.trim()}\n${stdout.trim()}`.trim();
      resolve({ ok: error === null, said: error !== null && said === "" ? error.message : said });
    });
  });
}

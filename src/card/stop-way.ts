// How a card is stopped from somewhere else than this computer's terminal or its
// panel: whether it is to be, as it stands now, and the run of the panel's command in
// its worktree. The notifier does so for a button, and hive remote for an AI app.
// Each has its own way to tell whether the card is still where it was, and its own
// words for why it isn't stopped. Both also run the panel's commands that answer and
// resume a card by runIn here, and a command can tell by askedBy which one asked.

import { spawn } from "node:child_process";
import { FROM_LAUNCHD } from "../launchd.ts";
import { NOTIFIERS } from "../notify/index.ts";
import type { Card } from "./overview.ts";

/** The command that stops the card, or why it isn't to be run: the human has its step, or it isn't working, or not where it was. */
export function stopWay(card: Card, isWhereItWas: boolean): { command: string[] } | "theirs" | "moved" {
  // It has no way to stop while the human has its step, and still works, so what is said of any other card wouldn't be true.
  if (card.yours) return "theirs";
  return card.stop !== null && isWhereItWas ? { command: card.stop.command } : "moved";
}

/** The variable that tells a command that runIn runs who asked for it. */
const ASKED_BY = "HIVE_ASKED_BY";

/** Who asked for the command that this process is: an AI app when hive remote runs it for one, and otherwise the human. */
export function askedBy(): "you" | "app" {
  return process.env[ASKED_BY] === "app" ? "app" : "you";
}

/** Has nothing that this process starts from here on know who asked for it, such as the agents of a card that goes on, and the tests that they run. */
export function dropAskedBy(): void {
  delete process.env[ASKED_BY];
}

/** How long a command may take, in milliseconds. hive stop waits for the card's agent to end, and hive answer and hive resume until the card is under way. */
const PATIENCE = 120_000;

/**
 * Runs `command` in `folder`, as the Dashboard does, and gives back what it
 * printed and whether it ended well. It is run as from a chat, so that a card
 * that it goes on with runs on by itself, and the command ends once that is
 * under way. It is given no notifier's token, which it has no need of, nor that
 * launchd started this hive, since the card's agents would have that too, and the
 * tests that they run, of which those of hive itself start a hive remote. It has a
 * session of its own, so that a Ctrl-C in the terminal of the hive that runs it
 * doesn't cut it off partway, such as once the card is held and before its agent
 * is interrupted. `by` is who asks for it, which hive stop notes with the hold,
 * and for an app, hive answer approves at no gate. A command that takes longer
 * than `patience` is ended, and `isLate` then says so. What it started apart may
 * go on.
 */
export async function runIn(folder: string, command: string[], by: "you" | "app" = "you", patience = PATIENCE): Promise<{ ok: boolean; said: string; isLate?: true }> {
  const [program, ...args] = command;
  const env: NodeJS.ProcessEnv = { ...process.env, HIVE_CHAT: "1", [ASKED_BY]: by };
  for (const key of [...NOTIFIERS.flatMap(({ keys }) => keys), FROM_LAUNCHD]) delete env[key];
  return new Promise((resolve) => {
    const running = spawn(program === "node" ? process.execPath : program!, args, { cwd: folder, env, detached: true }); // execFile takes no detached.
    let [stdout, stderr] = ["", ""];
    let isLate = false;
    running.stdout.setEncoding("utf8").on("data", (text: string) => (stdout += text));
    running.stderr.setEncoding("utf8").on("data", (text: string) => (stderr += text));
    const ends = (why: string | null) => {
      clearTimeout(timer);
      const said = `${stderr.trim()}\n${stdout.trim()}`.trim();
      resolve({ ok: why === null, said: why !== null && said === "" ? why : said, ...(why !== null && isLate && { isLate }) });
    };
    const timer = setTimeout(() => {
      isLate = true;
      running.kill();
      for (const stream of [running.stdout, running.stderr]) stream.destroy(); // Something that it started may keep them open.
    }, patience);
    running.on("error", (error) => ends(error.message)); // Such as when the folder has gone.
    running.on("close", (code, signal) => ends(code === 0 ? null : `Command failed: ${command.join(" ")} (${signal ?? `exit code ${code}`})`));
  });
}

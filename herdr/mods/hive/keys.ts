// Prints, as JSON, whether the macOS keychain has the key for Linear and the one
// for Anthropic, each as `{ set }`, or as `{ problem }` when it can't tell, and
// as `environment` whether LINEAR_API_KEY is set. The settings dialog runs this.
//
// Given `remove` and the name of one of the two items, it takes that item out of
// the keychain instead, under every account name, and prints nothing. When it
// can't, it says why in a line.
//
// It never reads a key from the keychain: it asks only for the item that would
// hold one. Nor does it print any of a key, or pass on what the keychain printed
// of the item.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ANTHROPIC_ITEM } from "../../../src/billing.ts";
import { LINEAR_ITEM, hasKeyInEnvironment } from "../../../src/trackers/linear.ts";

/** How long the keychain gets to answer, in milliseconds. settings.js waits for longer than this. */
const PATIENCE = 30_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;

type Standing = { set: boolean } | { problem: string };

/** Has `security` do `command` with an item, in `timeout` milliseconds. It says whether there was such an item, or what went wrong. */
async function ask(command: string, item: string, timeout: number): Promise<Standing> {
  try {
    await promisify(execFile)("security", [command, "-s", item], { timeout });
    return { set: true };
  } catch (error) {
    const { code, killed, stderr } = error as { code?: string | number | null; killed?: boolean; stderr?: string };
    if (code === NO_ITEM) return { set: false };
    if (code === "ENOENT") return { problem: "there is no security command, which only macOS has" };
    if (killed) return { problem: `it gave no answer in ${PATIENCE / 1000} seconds` };
    const said = stderr?.split("\n").map((line) => line.trim()).find(Boolean);
    return { problem: said ?? `security ended with ${code}` };
  }
}

const standingOf = (item: string) => ask("find-generic-password", item, PATIENCE);

/** Deletes every entry of `item`, of which `security` deletes one at a time. Gives back what went wrong, or null once there is none left. */
async function remove(item: string): Promise<string | null> {
  const end = Date.now() + PATIENCE; // For all of them together, since settings.js waits only so long.
  while (true) {
    const deleted = await ask("delete-generic-password", item, Math.max(1, end - Date.now())); // 0 would be no limit.
    if ("problem" in deleted) return deleted.problem;
    if (!deleted.set) return null;
  }
}

const [what, item] = process.argv.slice(2);
if (what === undefined) {
  const [linear, anthropic] = await Promise.all([standingOf(LINEAR_ITEM), standingOf(ANTHROPIC_ITEM)]);
  console.log(JSON.stringify({ linear, anthropic, environment: hasKeyInEnvironment() }));
} else {
  // What it was given isn't passed on, since it may be a key.
  const problem = what === "remove" && (item === LINEAR_ITEM || item === ANTHROPIC_ITEM)
    ? await remove(item)
    : `keys.ts can only be given remove and then ${LINEAR_ITEM} or ${ANTHROPIC_ITEM}.`;
  if (problem !== null) {
    console.error(problem);
    process.exitCode = 1;
  }
}

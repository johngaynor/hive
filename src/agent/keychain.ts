// What hive puts in the macOS keychain, looks for there and takes out, through
// macOS's `security` command. An item is known by its service, such as
// hive-linear. One service can have items under several accounts, and hive reads
// the first of any.
//
// No value is ever an argument of `security`, since every process list shows
// those, and what it prints as it adds one is never passed on, since it can quote
// the value.

import { execFile } from "node:child_process";
import { userInfo } from "node:os";
import { promisify } from "node:util";

/** How long the keychain gets to answer, in milliseconds, for a look at it, and for all of a save. settings.js waits for longer than this. */
export const PATIENCE = 30_000;
const SAVE_PATIENCE = 60_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;
/** How much `security -i` reads of a line, in bytes with the line break, as its source has it. It takes the rest for another command. */
const LINE = 4095;

/** The problem on a computer that has no keychain, since it isn't a Mac. */
export const NO_SECURITY = "there is no security command, which only macOS has";

/** Whether the keychain has an item, or why it can't tell. */
export type Standing = { set: boolean } | { problem: string };

/** Has `security` do `command` with an item, in `timeout` milliseconds. It says whether there was such an item, or what went wrong. */
async function ask(command: string, item: string, timeout: number): Promise<Standing> {
  try {
    await promisify(execFile)("security", [command, "-s", item], { timeout });
    return { set: true };
  } catch (error) {
    if ((error as { code?: unknown }).code === NO_ITEM) return { set: false };
    return { problem: problemOf(error) };
  }
}

/** What went wrong with a run of `security` that adds nothing, as `error` says it. */
export function problemOf(error: unknown): string {
  const { code, killed, stderr } = error as { code?: string | number | null; killed?: boolean; stderr?: string };
  if (code === "ENOENT") return NO_SECURITY;
  if (killed) return `it gave no answer in ${PATIENCE / 1000} seconds`;
  const said = stderr?.split("\n").map((line) => line.trim()).find(Boolean);
  return said ?? `security ended with ${code}`;
}

/** Whether there is an item `item`, under any account. It asks for no value. */
export const standingOf = (item: string): Promise<Standing> => ask("find-generic-password", item, PATIENCE);

/** The value of the item `item`, or null when there is no such item. `stop` ends the wait for it, which is a problem then. */
export async function readValue(item: string, stop?: AbortSignal): Promise<{ value: string | null } | { problem: string }> {
  try {
    const { stdout } = await promisify(execFile)("security", ["find-generic-password", "-s", item, "-w"], { timeout: PATIENCE, signal: stop });
    return { value: stdout.trim() };
  } catch (error) {
    if ((error as { code?: unknown }).code === NO_ITEM) return { value: null };
    return { problem: problemOf(error) };
  }
}

/** Deletes every entry of `item`, of which `security` deletes one at a time. Gives back whether there was one, or what went wrong. */
export async function remove(item: string): Promise<Standing> {
  const end = Date.now() + PATIENCE; // For all of them together, since settings.js waits only so long.
  for (let had = false; ; had = true) {
    const deleted = await ask("delete-generic-password", item, Math.max(1, end - Date.now())); // 0 would be no limit.
    if ("problem" in deleted) return deleted;
    if (!deleted.set) return { set: had };
  }
}

/** The text as one word of a line that `security -i` reads. */
const asWord = (text: string) => `"${text.replace(/["\\]/g, "\\$&")}"`;

/** The line that has `security -i` add the item `item` for the user, with the value whose bytes are `hex`, in place of one of theirs that is there. It is hex since nothing in that needs quoting. */
const adding = (item: string, hex: string) => `add-generic-password -U -s ${asWord(item)} -a ${asWord(userInfo().username)} -X ${hex}\n`;

/** How many bytes a value of the item `item` can have, so that `security` reads all of the line that adds it. It is 0 when no value fits, since the item's name is that long. */
export function longestOf(item: string): number {
  return Math.max(0, Math.floor((LINE - Buffer.byteLength(adding(item, ""))) / 2));
}

/** Puts `value` in the keychain as the item `item`, in place of the user's own from before. When one under another account comes first and has another value, it deletes every item `item` once the new one is there, and adds that again. Otherwise the others stay. Gives back why the keychain hasn't got it, to go after `the macOS keychain`, or null when it has. */
export async function keep(item: string, value: string): Promise<string | null> {
  const stop = AbortSignal.timeout(SAVE_PATIENCE);
  /** What `security` printed, or null when it failed. What it says of that isn't passed on, since it can quote the value. */
  const security = async (args: string[], stdin = ""): Promise<string | null> => {
    const asked = promisify(execFile)("security", args, { signal: stop });
    asked.child.stdin?.on("error", () => {}); // It can end before it has read all.
    asked.child.stdin?.end(stdin);
    return asked.then(({ stdout }) => stdout.trim(), () => null);
  };
  const add = () => security(["-i"], adding(item, Buffer.from(value).toString("hex")));
  const find = (...of: string[]) => security(["find-generic-password", "-s", item, ...of, "-w"]);

  await add(); // How this ends says nothing sure, so the value is read back.
  const isThere = (await find("-a", userInfo().username)) === value;
  if (isThere && (await find()) !== value) {
    // -U replaces only an item of the same account, and hive reads the first of any. Each turn deletes one, until there is none.
    while ((await security(["delete-generic-password", "-s", item])) !== null);
    await add();
  }
  if (isThere && (await find()) === value) return null;
  return stop.aborted ? `gave no answer in ${SAVE_PATIENCE / 1000} seconds` : "didn't take it";
}

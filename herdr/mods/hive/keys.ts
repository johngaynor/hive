// What the settings run for the keys in the macOS keychain.
//
// With nothing given, it prints, as JSON, whether the keychain has the key for
// Linear, the Anthropic Admin key and the token of hive's Telegram bot, each as
// `{ set }`, or as `{ problem }` when it can't tell, and as `environment` whether
// LINEAR_API_KEY is set. For that it reads no key: it asks only for the item that
// would hold one. It also prints as `paired` the chat that hive notifier has
// paired, or null, and as `hive` the command of the hive that the panel is linked
// from, which the settings run `notifier pair`, `unpair` and `test` with. Given
// `--paired`, it prints only `paired`, and asks the keychain nothing.
// As `apiKeys`, it prints the name of each Anthropic API key in the keychain,
// default for the item hive-anthropic and <name> for hive-anthropic/<name>, or
// `{ problem }`. It finds them in what `security dump-keychain` prints without
// -d, which is the items' names and no secret.
//
// Given `remove` and the item of one of these keys, it takes that item out of the
// keychain instead, under every account name, and prints nothing. When it can't,
// it says why in a line.
//
// `--save linear` keeps a new key, once Linear has taken it, and `--save telegram`
// a bot's token, once Telegram has said whose it is. `--save admin`, and
// `--save anthropic <name>` for the API key of that name, keep one that has only
// characters that a key can have, which is all that is checked of it. Herdr can
// give a program nothing but arguments, which every process list shows, so the key
// comes through a file. `--ready`, with the same after it, makes a folder that only
// the user can open, and prints the file in it that the settings are to write the key
// to, which doesn't have the name of an API key in its path. Each of these runs,
// and each with nothing given, deletes that folder first, or as soon as it has read
// the key, so that one that a crash left there goes too. So only one key can be on
// its way at a time.
//
// It never prints any of a key, or what the keychain printed of one. When a save
// fails, its one line of stderr starts with `Error: `, and it exits with 1.

import { execFile } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ANTHROPIC_ITEM, DEFAULT_KEY, isKey, isKeyName, keyItem } from "../../../src/agent/billing.ts";
import { HiveError } from "../../../src/error.ts";
import { hiveFolder } from "../../../src/files.ts";
import { telegram } from "../../../src/notify/telegram.ts";
import { notifierFile } from "../../../src/runner/reach.ts";
import { LINEAR_ITEM, checkKey, hasKeyInEnvironment } from "../../../src/trackers/linear.ts";
import { reasonOf } from "./issues.ts";
import { ADMIN_ITEM } from "./spend.ts";

/** How long the keychain gets to answer, in milliseconds, for a look at it, and for all of a save. settings.js waits for longer than this. */
const PATIENCE = 30_000;
const SAVE_PATIENCE = 60_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;
/** The folder that a key goes through, which is there only while one does. */
const HANDOVER = path.join(homedir(), ".hive", "keys");
/** The hive that the panel is linked from, as src/card/overview.ts has it, for the settings to run `hive notifier` with. */
const HIVE = ["node", path.join(import.meta.dirname, "../../../src/cli.ts")];
/** What a bot's token is like, as BotFather gives one: the bot's number, a colon, and letters, digits, _ and -. */
const TOKEN = /^\d+:[A-Za-z0-9_-]+$/;

/** A key that can be saved: its item, what throws a HiveError when the key is no good, and what is said when the keychain then doesn't take it, which is `why`. */
interface Saved {
  item: string;
  check: (key: string) => void | Promise<void>;
  untaken: (why: string) => string;
}
/** The key that `--ready` and `--save` are given as `kind`, and `name` when it is an API key, or null when there is none that fits. */
function savedAs(kind: string | undefined, name: string | undefined): Saved | null {
  const untaken = (why: string) => `The key isn't kept, since the macOS keychain ${why}.`;
  if (kind === "anthropic") {
    if (name === undefined || !isKeyName(name)) return null;
    return { item: keyItem(name), check: (key) => checkAnthropic(key, "the Claude Console"), untaken };
  }
  if (name !== undefined) return null;
  if (kind === "linear") return { item: LINEAR_ITEM, check: (key) => checkKey(key, "the box"), untaken: (why) => `The key is good, but the macOS keychain ${why}, so it isn't kept.` };
  if (kind === "admin") return { item: ADMIN_ITEM, check: (key) => checkAnthropic(key, "the Claude Console, under Admin keys"), untaken };
  if (kind === "telegram") return { item: telegram.item, check: checkToken, untaken: (why) => `The token is good, but the macOS keychain ${why}, so it isn't kept.` };
  return null;
}

/** Throws a HiveError that says why when `token` is no bot's token, or Telegram doesn't take it. getMe only says whose it is. */
async function checkToken(token: string): Promise<void> {
  if (token === "") throw new HiveError("There is no token in the box. Make a bot with @BotFather in Telegram, and put the token that it gives in the box.");
  if (!TOKEN.test(token)) throw new HiveError("What is in the box isn't a bot's token, which is a number, a colon, and then letters, digits, _ and -. Copy the token that @BotFather gave, and put it in the box.");
  await telegram.check(token); // What it throws has the token taken out.
}

/** The name of the API key whose item is `item`, or null when it isn't that of one. */
function nameOf(item: string): string | null {
  if (item === ANTHROPIC_ITEM) return DEFAULT_KEY;
  if (!item.startsWith(`${ANTHROPIC_ITEM}/`)) return null;
  const name = item.slice(ANTHROPIC_ITEM.length + 1);
  // hive-anthropic/default is no key's item, since default's is hive-anthropic.
  return name !== DEFAULT_KEY && isKeyName(name) ? name : null;
}

/** Throws a HiveError that says why when `key` can't be one for Anthropic, which isn't asked. `where` is where to create one. */
function checkAnthropic(key: string, where: string): void {
  if (key === "") throw new HiveError(`There is no key in the box. Create one in ${where}, and put it in the box.`);
  if (!isKey(key)) throw new HiveError(`What is in the box isn't a key: it has spaces or other characters that no key has. Create a new one in ${where}, and put it in the box.`);
}

type Standing = { set: boolean } | { problem: string };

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

/** What went wrong with a run of `security`, as `error` says it. */
function problemOf(error: unknown): string {
  const { code, killed, stderr } = error as { code?: string | number | null; killed?: boolean; stderr?: string };
  if (code === "ENOENT") return "there is no security command, which only macOS has";
  if (killed) return `it gave no answer in ${PATIENCE / 1000} seconds`;
  const said = stderr?.split("\n").map((line) => line.trim()).find(Boolean);
  return said ?? `security ended with ${code}`;
}

/** The names of the Anthropic API keys in the keychain, default first and then the others in order, each once. It never asks for a key: without -d, `security dump-keychain` prints only what each item is called. */
async function apiKeys(): Promise<string[] | { problem: string }> {
  let listed: string;
  try {
    ({ stdout: listed } = await promisify(execFile)("security", ["dump-keychain"], { timeout: PATIENCE, maxBuffer: 256 * 1024 * 1024 }));
  } catch (error) {
    return { problem: problemOf(error) };
  }
  const names = new Set<string>();
  for (const [, item] of listed.matchAll(/^\s*"svce"<blob>="([^"]*)"\s*$/gm)) {
    const name = nameOf(item!);
    if (name !== null) names.add(name);
  }
  const others = [...names].filter((name) => name !== DEFAULT_KEY).sort();
  return names.has(DEFAULT_KEY) ? [DEFAULT_KEY, ...others] : others;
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

async function standings(): Promise<object> {
  try {
    clear();
  } catch {
    // How the keys stand can be told all the same. The next save says what is wrong with the folder.
  }
  const [linear, admin, names, token] = await Promise.all([standingOf(LINEAR_ITEM), standingOf(ADMIN_ITEM), apiKeys(), standingOf(telegram.item)]);
  return { linear, admin, environment: hasKeyInEnvironment(), apiKeys: names, telegram: token, paired: paired(), hive: HIVE };
}

/** The chat that hive notifier has paired, or null when none is, or that can't be read. */
function paired(): string | null {
  try {
    return readFileSync(notifierFile("chat"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

function clear(): void {
  rmSync(HANDOVER, { recursive: true, force: true });
}

/** The key that the settings wrote to `file`, which is in no file after this. */
function take(file: string): string {
  try {
    return readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HiveError("The key didn't arrive. Save it again.");
    throw error;
  } finally {
    clear();
  }
}

/** Puts `key` in the keychain as the item `item`, in place of any before it. The keys from before stay until the new one is there. When the keychain doesn't take it, it throws a HiveError that starts with what `untaken` says. */
async function keep({ item, untaken }: Saved, key: string): Promise<void> {
  const stop = AbortSignal.timeout(SAVE_PATIENCE);
  const account = userInfo().username;
  /** What `security` printed, or null when it failed. What it says of that isn't passed on, since it can quote the key. */
  const security = async (args: string[], stdin = ""): Promise<string | null> => {
    const asked = promisify(execFile)("security", args, { signal: stop });
    asked.child.stdin?.on("error", () => {}); // It can end before it has read all.
    asked.child.stdin?.end(stdin);
    return asked.then(({ stdout }) => stdout.trim(), () => null);
  };
  // As hex, since nothing in that needs quoting, and on stdin, since arguments show in every process list.
  const command = `add-generic-password -U -s ${item} -a "${account.replace(/["\\]/g, "\\$&")}" -X ${Buffer.from(key).toString("hex")}\n`;
  const add = () => security(["-i"], command);
  const find = (...of: string[]) => security(["find-generic-password", "-s", item, ...of, "-w"]);

  await add(); // How this ends says nothing sure, so the key is read back.
  const isThere = (await find("-a", account)) === key;
  if (isThere && (await find()) !== key) {
    // -U replaces only an item of the same account, and hive reads the first of any. Each turn deletes one, until there is none.
    while ((await security(["delete-generic-password", "-s", item])) !== null);
    await add();
  }
  if (isThere && (await find()) === key) return;
  const why = stop.aborted ? `gave no answer in ${SAVE_PATIENCE / 1000} seconds` : "didn't take it";
  throw new HiveError(`${untaken(why)} Check that the keychain is unlocked, and save the key again.`);
}

const [what, which, name] = process.argv.slice(2);
if (what === undefined) {
  console.log(JSON.stringify(await standings()));
} else if (what === "--paired" && which === undefined) {
  console.log(JSON.stringify({ paired: paired() }));
} else if (what === "--ready" || what === "--save") {
  try {
    const saved = savedAs(which, name);
    if (saved === null) {
      clear();
      // What it was given isn't passed on, since it may be a key.
      throw new HiveError(`After ${what}, it is given linear, admin, telegram, or anthropic and the name of the key, which has only letters, digits, ., _ and -, up to 64 of them.`);
    }
    const file = path.join(HANDOVER, which!); // Not the name, which could be `..`.
    if (what === "--ready") {
      clear();
      hiveFolder("keys");
      console.log(file);
    } else {
      const key = take(file);
      await saved.check(key);
      await keep(saved, key);
    }
  } catch (error) {
    console.error(`Error: ${reasonOf(error)}`);
    process.exit(1);
  }
} else {
  // What it was given isn't passed on, since it may be a key.
  const problem = what === "remove" && which !== undefined && (which === LINEAR_ITEM || which === ADMIN_ITEM || which === telegram.item || nameOf(which) !== null)
    ? await remove(which)
    : `keys.ts can only be given remove and then ${LINEAR_ITEM}, ${ADMIN_ITEM}, ${telegram.item}, ${ANTHROPIC_ITEM} or ${ANTHROPIC_ITEM}/<name>.`;
  if (problem !== null) {
    console.error(problem);
    process.exitCode = 1;
  }
}

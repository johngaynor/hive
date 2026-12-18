// Has launchd, which starts what runs by itself on a Mac, start a process of hive
// for whoever is signed in there, and takes that away again. Each such process has
// an agent, which is a file that launchd reads at login. There is one worker at
// most, which launchd keeps running, one dispatcher and one hive web, which it
// starts again after an error, and a watch for each repo, which it starts at login
// and then leaves alone.
//
// launchctl is always called by its name alone, so that the tests can put a
// stand-in for it on the PATH.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { HiveError } from "./error.ts";
import { quoted } from "./tests.ts";

/** Which process of hive an agent runs, of which there is one at most: the worker, the dispatcher or hive web. */
export type Kind = "worker" | "dispatcher" | "web";

/** Which process of hive an agent runs: one of those, or the watch of one repo. */
type Name = Kind | `${typeof WATCH}${string}`;

/** What the name of each watch starts with. */
const WATCH = "watch.";

interface Agent {
  name: Name;
  /** What hive is given, as on its command line. */
  args: string[];
  /** Where it runs. */
  folder: string;
  /** When launchd starts it again, beside at login: each time that it ends, only when it crashes or ends with a code that isn't 0, or never. With the second, FROM_LAUNCHD is in its environment, so that it can end with 0 when it is to stay off. */
  again: "always" | "after an error" | "never";
}

/** The variable that tells a process that launchd started it and goes by its exit code. */
export const FROM_LAUNCHD = "HIVE_FROM_LAUNCHD";

/** How long a process has to end once launchd stops it, in seconds, before it is killed. A worker gives its tests 10 to stop, also the dispatcher's own. */
const ENDS = 30;

/** How long hive waits until an agent that is stopped is gone, in milliseconds. */
const GONE = (ENDS + 10) * 1000;

/** How long a login shell has to say whether it finds node, in milliseconds. */
const CHECK_LIMIT = 30_000;

/** The PATH that launchd gives what it starts. */
const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

const domain = () => `gui/${process.getuid!()}`;
/** What an agent is called in a message. */
const called = (name: Name) => (name === "web" ? "hive web" : name);
const label = (name: Name) => `hive.${name}`;
const service = (name: Name) => `${domain()}/${label(name)}`;
/** Where launchd looks for agents at login. */
const agents = () => path.join(homedir(), "Library/LaunchAgents");
const plistOf = (name: Name) => path.join(agents(), `${label(name)}.plist`);

/** The name of the watch of the repo whose main folder is `repo`. Another repo can have a folder of the same name. */
const watchNameOf = (repo: string): Name => `${WATCH}${path.basename(repo)}-${createHash("sha256").update(repo).digest("hex").slice(0, 8)}`;

/** Installs the agent of this kind in place of the one before, if any, and starts it, with `args` after its command, which is its name. Gives back whether it runs now or only from the next login, and the file that gets its output. When it throws, nothing is installed, unless it is the one before that can't be stopped. */
export async function installKind(name: Kind, args: string[], again: "always" | "after an error"): Promise<{ starts: "now" | "at login"; log: string }> {
  const shell = loginShell();
  await stop(name, GONE); // First, since it also says when there is no launchctl.
  const { plist, log } = write({ name, args: [name, ...args], folder: homedir(), again }, shell);
  const failed = launchctl("bootstrap", domain(), plist);
  if (failed === null) return { starts: "now", log };
  if (launchctl("print", domain()) !== null) return { starts: "at login", log }; // The domain is there only while the user is signed in on the screen.
  rmSync(plist);
  throw new HiveError(`launchd couldn't start the ${called(name)}, so it isn't installed: ${failed}`);
}

/** Stops the agent of this kind that is installed, and removes it. `limit` is how long that can take to stop, in milliseconds. */
export async function uninstallKind(name: Kind, limit = GONE): Promise<void> {
  const plist = plistOf(name);
  const wasLoaded = await stop(name, limit);
  if (!wasLoaded && !existsSync(plist)) throw new HiveError(`No ${called(name)} is installed on this computer, so there is none to remove.`);
  rmSync(plist, { force: true });
}

/**
 * Installs a watch for each of the repos, given by their main folders, and gives
 * back the file that gets the output of each, in the same order. launchd isn't
 * told, since it would start them at once. It finds them at the next login.
 */
export function installWatches(repos: string[]): string[] {
  const shell = loginShell();
  launchctl("print", domain()); // Only to say when there is no launchctl.
  return repos.map((repo) => write({ name: watchNameOf(repo), args: ["watch"], folder: repo, again: "never" }, shell).log);
}

/** Removes the watches of these repos, given by their main folders, or all of them when there is none. launchd isn't told, since it would stop those that run. */
export function uninstallWatches(repos: string[]): void {
  const missing = repos.find((repo) => !existsSync(plistOf(watchNameOf(repo))));
  if (missing !== undefined) throw new HiveError(`No watch is installed for ${missing}, so nothing is removed.`);
  const plists = repos.length > 0 ? repos.map((repo) => plistOf(watchNameOf(repo))) : everyWatch();
  if (plists.length === 0) throw new HiveError("No watch is installed on this computer, so there is none to remove.");
  for (const plist of plists) rmSync(plist);
}

/** The files of all the watches that are installed. */
function everyWatch(): string[] {
  if (!existsSync(agents())) return [];
  return readdirSync(agents()).filter((file) => file.startsWith(`hive.${WATCH}`) && file.endsWith(".plist")).map((file) => path.join(agents(), file));
}

/** Writes the agent's file for launchd, in place of the one before, and makes the file that gets its output. */
function write(agent: Agent, shell: string): { plist: string; log: string } {
  const plist = plistOf(agent.name);
  const log = path.join(homedir(), ".hive", `${agent.name}.log`);
  mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  writeFileSync(log, "", { flag: "a", mode: 0o600 }); // launchd would make one that all can read.
  chmodSync(log, 0o600);
  mkdirSync(path.dirname(plist), { recursive: true });
  writeFileSync(`${plist}.new`, asPlist(agent, shell, log), { mode: 0o644 });
  renameSync(`${plist}.new`, plist);
  return { plist, log };
}

/** Has launchd stop the agent of this name and waits until it is gone. Gives back whether launchd had it. */
async function stop(name: Name, limit: number): Promise<boolean> {
  const isLoaded = () => launchctl("print", service(name)) === null;
  if (!isLoaded()) return false;
  const failed = launchctl("bootout", service(name)); // It can also fail since the process hasn't ended yet, so whether the agent goes is what counts.
  for (const end = Date.now() + limit; isLoaded(); await wait(100)) {
    if (Date.now() > end) throw new HiveError(`launchd couldn't stop the ${called(name)} that is installed, so that one is still there: ${failed ?? `it still runs after ${limit / 1000} seconds`}`);
  }
  return true;
}

/** Runs launchctl, and gives back why it failed, or null when it didn't. */
function launchctl(...args: string[]): string | null {
  const { error, status, stderr } = spawnSync("launchctl", args, { encoding: "utf8" });
  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") throw new HiveError("hive has launchd start it, which only a Mac has, and there is no launchctl here.");
  if (error !== undefined) throw error;
  return status === 0 ? null : stderr.trim() || `launchctl ${args[0]} ended with ${status}`;
}

/** The user's login shell. Throws a HiveError when that wouldn't find node once launchd starts it. It has none of this terminal's environment then, whose PATH may have more. */
function loginShell(): string {
  const shell = process.env.SHELL || userInfo().shell || "/bin/sh";
  const { status, error } = inLoginShell(shell, "command -v node");
  if (status === 0) return shell;
  const why =
    error === undefined ? "node isn't installed, or isn't on the PATH of a login shell, which on a Mac is set in ~/.zprofile"
    : (error as NodeJS.ErrnoException).code === "ETIMEDOUT" ? `the login shell ${shell} didn't say in ${CHECK_LIMIT / 1000} seconds whether it finds node`
    : `the login shell ${shell} can't be run: ${error.message}`;
  throw new HiveError(`Nothing is installed, since ${why}.`);
}

/** Has the login shell do `command` with the environment that launchd gives it. What it prints is only read with `pipe`, since what a profile leaves running can hold that open. */
function inLoginShell(shell: string, command: string, prints: "ignore" | "pipe" = "ignore") {
  const { username } = userInfo();
  const env = { HOME: homedir(), USER: username, LOGNAME: username, SHELL: shell, PATH: BARE_PATH };
  return spawnSync(shell, ["-lc", command], { env, encoding: "utf8", stdio: ["ignore", prints, "ignore"], timeout: CHECK_LIMIT, killSignal: "SIGKILL" });
}

/** What the variable `name` is for what launchd starts, which has it from the login shell and not from this terminal, or undefined when it isn't set. Throws a HiveError when that shell wouldn't find node, as an install does. */
export function setAtLogin(name: string): string | undefined {
  const { stdout } = inLoginShell(loginShell(), `exec node -p 'JSON.stringify(process.env.${name} ?? null)'`, "pipe"); // By node, since not every shell can tell one that isn't set in the same way.
  try {
    return (JSON.parse(stdout.trim().split("\n").at(-1)!) as string | null) ?? undefined; // What the profile prints comes before it.
  } catch {
    throw new HiveError(`Nothing is installed, since the login shell didn't say what ${name} is.`);
  }
}

type Value = string | number | boolean | string[] | { [key: string]: Value };

/**
 * What launchd reads. The process is a login shell that becomes node, so that it
 * has the PATH that the user set, and launchd's signals reach hive itself. node
 * goes by its name, since the file that it is now can go with an update of it.
 */
function asPlist({ name, args, folder, again }: Agent, shell: string, log: string): string {
  const goesByCode = again === "after an error";
  const [command, ...own] = args; // The command is hive's own word, which needs no quotes.
  const agent: Value = {
    Label: label(name),
    ProgramArguments: [shell, "-lc", ["exec node", quoted(path.join(import.meta.dirname, "cli.ts")), command, ...own.map(quoted)].join(" ")],
    EnvironmentVariables: { SHELL: shell, ...(goesByCode ? { [FROM_LAUNCHD]: "1" } : {}) }, // worker.sh looks for just with SHELL.
    WorkingDirectory: folder,
    StandardOutPath: log,
    StandardErrorPath: log,
    RunAtLoad: true,
    ...(again === "never" ? {} : { KeepAlive: goesByCode ? { SuccessfulExit: false } : true }),
    ProcessType: "Interactive", // Or launchd holds back its processor and disk, and so the tests.
    ExitTimeOut: ENDS,
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${asXml(agent)}
</plist>
`;
}

function asXml(value: Value): string {
  if (typeof value === "string") return `<string>${escaped(value)}</string>`;
  if (typeof value === "number") return `<integer>${value}</integer>`;
  if (typeof value === "boolean") return `<${value}/>`;
  if (Array.isArray(value)) return ["<array>", ...value.map(asXml), "</array>"].join("\n");
  return ["<dict>", ...Object.entries(value).map(([key, its]) => `<key>${escaped(key)}</key>\n${asXml(its)}`), "</dict>"].join("\n");
}

function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

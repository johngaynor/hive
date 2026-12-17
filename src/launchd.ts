// Has launchd, which starts what runs by itself on a Mac, keep a process of hive
// running for whoever is signed in there, and takes that away again. Each kind of
// process has one agent at most, which is a file that launchd reads at login.
//
// launchctl is always called by its name alone, so that the tests can put a
// stand-in for it on the PATH.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { HiveError } from "./error.ts";
import { quoted } from "./tests.ts";

/** Which process of hive an agent runs. */
export type Kind = "worker" | "dispatcher";

export interface Agent {
  kind: Kind;
  /** What hive is given, as on its command line. */
  args: string[];
  /** Where it runs. */
  folder: string;
  /** When launchd starts it again, beside at login: each time that it ends, or only when it crashes or ends with a code that isn't 0. Then FROM_LAUNCHD is in its environment, so that it can end with 0 when it is to stay off. */
  again: "always" | "after an error";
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
const label = (kind: Kind) => `hive.${kind}`;
const service = (kind: Kind) => `${domain()}/${label(kind)}`;
const plistOf = (kind: Kind) => path.join(homedir(), "Library/LaunchAgents", `${label(kind)}.plist`);

/** Installs the agent in place of the one of its kind, if any, and starts it. Gives back whether it runs now or only from the next login, and the file that gets its output. When it throws, nothing is installed, unless it is the agent before that can't be stopped. */
export async function install(agent: Agent): Promise<{ starts: "now" | "at login"; log: string }> {
  const { kind } = agent;
  const shell = process.env.SHELL || userInfo().shell || "/bin/sh";
  checkNode(shell);
  const plist = plistOf(kind);
  const log = path.join(homedir(), ".hive", `${kind}.log`);
  await stop(kind, GONE); // First, since it also says when there is no launchctl.

  mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  writeFileSync(log, "", { flag: "a", mode: 0o600 }); // launchd would make one that all can read.
  chmodSync(log, 0o600);
  mkdirSync(path.dirname(plist), { recursive: true });
  writeFileSync(`${plist}.new`, asPlist(agent, shell, log), { mode: 0o644 });
  renameSync(`${plist}.new`, plist);

  const failed = launchctl("bootstrap", domain(), plist);
  if (failed === null) return { starts: "now", log };
  if (launchctl("print", domain()) !== null) return { starts: "at login", log }; // The domain is there only while the user is signed in on the screen.
  rmSync(plist);
  throw new HiveError(`launchd couldn't start the ${kind}, so it isn't installed: ${failed}`);
}

/** Stops what the agent of this kind runs, and removes the agent. `limit` is how long that can take to stop, in milliseconds. */
export async function uninstall(kind: Kind, limit = GONE): Promise<void> {
  const plist = plistOf(kind);
  const wasLoaded = await stop(kind, limit);
  if (!wasLoaded && !existsSync(plist)) throw new HiveError(`No ${kind} is installed on this computer, so there is none to remove.`);
  rmSync(plist, { force: true });
}

/** Has launchd stop the agent of this kind and waits until it is gone. Gives back whether launchd had it. */
async function stop(kind: Kind, limit: number): Promise<boolean> {
  const isLoaded = () => launchctl("print", service(kind)) === null;
  if (!isLoaded()) return false;
  const failed = launchctl("bootout", service(kind)); // It can also fail since the process hasn't ended yet, so whether the agent goes is what counts.
  for (const end = Date.now() + limit; isLoaded(); await wait(100)) {
    if (Date.now() > end) throw new HiveError(`launchd couldn't stop the ${kind} that is installed, so that one is still there: ${failed ?? `it still runs after ${limit / 1000} seconds`}`);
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

/** Throws a HiveError when a login shell that launchd starts wouldn't find node. It has none of this terminal's environment, whose PATH may have more. */
function checkNode(shell: string): void {
  const { username } = userInfo();
  const env = { HOME: homedir(), USER: username, LOGNAME: username, SHELL: shell, PATH: BARE_PATH };
  const { status, error } = spawnSync(shell, ["-lc", "command -v node"], { env, stdio: "ignore", timeout: CHECK_LIMIT, killSignal: "SIGKILL" });
  if (status === 0) return;
  const why =
    error === undefined ? "node isn't installed, or isn't on the PATH of a login shell, which on a Mac is set in ~/.zprofile"
    : (error as NodeJS.ErrnoException).code === "ETIMEDOUT" ? `the login shell ${shell} didn't say in ${CHECK_LIMIT / 1000} seconds whether it finds node`
    : `the login shell ${shell} can't be run: ${error.message}`;
  throw new HiveError(`Nothing is installed, since ${why}.`);
}

type Value = string | number | boolean | string[] | { [key: string]: Value };

/**
 * What launchd reads. The process is a login shell that becomes node, so that it
 * has the PATH that the user set, and launchd's signals reach hive itself. node
 * goes by its name, since the file that it is now can go with an update of it.
 */
function asPlist({ kind, args, folder, again }: Agent, shell: string, log: string): string {
  const goesByCode = again === "after an error";
  const [command, ...own] = args; // The command is hive's own word, which needs no quotes.
  const agent: Value = {
    Label: label(kind),
    ProgramArguments: [shell, "-lc", ["exec node", quoted(path.join(import.meta.dirname, "cli.ts")), command, ...own.map(quoted)].join(" ")],
    EnvironmentVariables: { SHELL: shell, ...(goesByCode ? { [FROM_LAUNCHD]: "1" } : {}) }, // worker.sh looks for just with SHELL.
    WorkingDirectory: folder,
    StandardOutPath: log,
    StandardErrorPath: log,
    RunAtLoad: true,
    KeepAlive: goesByCode ? { SuccessfulExit: false } : true,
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

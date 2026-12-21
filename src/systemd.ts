// Has systemd, which starts what runs by itself on most Linux systems, run the
// worker for the user who is signed in, and takes that away again. It is a unit of
// the user's own, for which no root is needed, so it runs only while that user's
// systemd does. launchd.ts does the same on a Mac.
//
// systemctl is always called by its name alone, so that the tests can put a
// stand-in for it on the PATH.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "./error.ts";
import { hiveFolder, writeOwn } from "./files.ts";
import { ENDS, loginShell, shellLine } from "./launchd.ts";

const UNIT = "hive.worker.service";

/** Where systemd looks for the user's own units. */
const unitFile = () => path.join(homedir(), ".config/systemd/user", UNIT);

/** The PATH that a login shell starts with here, as systemd has it. A Mac's has no /usr/local/bin, where node may be. */
const BARE_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

/** Installs the worker, with `args` after its command, in place of the one before, if any, and starts it. Gives back the file that gets its output. When it throws, this one isn't installed. The one before then stays only when there is no node or no systemd to start this one with, or when it can't be stopped. */
export function installWorker(args: string[]): string {
  const shell = loginShell("for bash is set in ~/.profile", BARE_PATH);
  const unreachable = systemctl("show", "--property=Version"); // It changes nothing, and also says when there is no systemctl.
  if (unreachable !== null) throw new HiveError(`Nothing is installed, since hive can't reach your systemd: ${unreachable}`);
  const unit = unitFile();
  if (existsSync(unit)) stop(); // Starting a unit whose worker runs would leave that one as it is.

  const log = path.join(hiveFolder(), "worker.log");
  const hadLog = existsSync(log);
  try {
    writeOwn(log, "", "a"); // systemd would make one that all can read.
    mkdirSync(path.dirname(unit), { recursive: true });
    writeFileSync(`${unit}.new`, asUnit(shell, args, log), { mode: 0o644 });
    renameSync(`${unit}.new`, unit);
    const failed = systemctl("daemon-reload") ?? systemctl("enable", "--now", UNIT);
    if (failed !== null) throw new HiveError(`systemd couldn't start the worker, so it isn't installed: ${failed}`);
  } catch (error) {
    systemctl("disable", "--now", UNIT); // What failed first is what is told, so what this and the next give back doesn't count.
    for (const file of [unit, `${unit}.new`, ...(hadLog ? [] : [log])]) rmSync(file, { force: true });
    systemctl("daemon-reload");
    throw error;
  }
  return log;
}

/** Stops the worker that is installed, and removes it. */
export function uninstallWorker(): void {
  const unit = unitFile();
  if (!existsSync(unit)) throw new HiveError("No worker is installed on this computer, so there is none to remove.");
  stop();
  rmSync(unit, { force: true });
  systemctl("daemon-reload"); // The worker is gone already, so it doesn't count when this fails.
}

/** Has systemd stop the worker and start it no more, and waits until it has ended. */
function stop(): void {
  const failed = systemctl("disable", "--now", UNIT);
  if (failed !== null) throw new HiveError(`systemd couldn't stop the worker that is installed, so that one is still there: ${failed}`);
}

/** Runs systemctl for the user's own systemd, and gives back why it failed, or null when it didn't. */
function systemctl(...args: string[]): string | null {
  const { error, status, stderr } = spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });
  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") throw new HiveError("On Linux, hive has systemd start the worker, and there is no systemctl here.");
  if (error !== undefined) throw error;
  return status === 0 ? null : stderr.trim() || `systemctl --user ${args[0]} ended with ${status}`;
}

/**
 * What systemd reads. The process is a login shell that becomes node, as on a Mac.
 * The `:` before the shell has systemd leave each `$` as it is. Only hive gets the
 * SIGINT, as with a Ctrl-C, and stops its tests itself. What is left of them once
 * it has ended is killed. It ends with 130 then, which is no failure.
 */
function asUnit(shell: string, args: string[], log: string): string {
  const output = `append:${log.replaceAll("%", "%%")}`; // systemd takes this one without quotes.
  return `[Unit]
Description=hive worker

[Service]
ExecStart=${[`:${shell}`, "-lc", shellLine("worker", args)].map(word).join(" ")}
Environment=${word(`SHELL=${shell}`)}
Restart=always
RestartSec=10
KillMode=mixed
KillSignal=SIGINT
TimeoutStopSec=${ENDS}
SuccessExitStatus=130
StandardOutput=${output}
StandardError=${output}

[Install]
WantedBy=default.target
`;
}

/** Makes text one word of a unit's line. systemd puts something else in place of a % and what follows it, but for %%. */
function word(text: string): string {
  return `"${text.replace(/["\\]/g, "\\$&").replaceAll("%", "%%")}"`;
}

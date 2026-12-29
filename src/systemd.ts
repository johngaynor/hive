// Has systemd, which starts what runs by itself on most Linux systems, run the
// worker for the user, and takes that away again. It is a unit of the user's own, for
// which no root is needed, so it runs only while that user's systemd does. That is
// from boot on with lingering, which the install turns on, and otherwise only while
// the user is signed in. launchd.ts does the same on a Mac.
//
// systemctl and loginctl are always called by their names alone, so that the tests
// can put stand-ins for them on the PATH.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import { HiveError } from "./error.ts";
import { hiveFolder, writeOwn } from "./files.ts";
import { ENDS, loginShell, shellLine } from "./launchd.ts";

const UNIT = "hive.worker.service";

/** The unit that runs rent/boot.sh at each boot. Only rent/image.sh writes it, so it tells a rented machine that was made from an image. */
const RENTED = "hive.rent-boot.service";

/** Where systemd looks for the user's own units. */
const unitFile = (unit = UNIT) => path.join(homedir(), ".config/systemd/user", unit);

/** The PATH that a login shell starts with here, as systemd has it. A Mac's has no /usr/local/bin, where node may be. */
const BARE_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

/** Where a login shell's PATH is set, for the error that says that node isn't on it. A login bash reads only the first that is there of ~/.bash_profile, ~/.bash_login and ~/.profile. */
const PATH_IS_SET = "for bash is set in ~/.profile, or in ~/.bash_profile or ~/.bash_login when one of those is there";

/**
 * Installs the worker, with `args` after its command, in place of the one before, if
 * any, and starts it. Gives back the file that gets its output, and whether it also
 * starts at boot, with nobody signed in. When it throws, this one isn't installed. The one before is stopped only once the log and `.new` are
 * written, so it stays as it was when something fails before that. When systemd can't
 * stop it, it is still there, but may not start at login or at boot any more. When the
 * unit can't be put in place after that, or systemd can't start this one, the one
 * before has been stopped, and starts no more. Its unit's file is gone then too, but
 * for one that hive can't replace or remove, which stays and which the error names.
 */
export function installWorker(args: string[]): { log: string; atBoot: boolean } {
  const shell = loginShell(["node"], PATH_IS_SET, BARE_PATH);
  const before = installed("Nothing is installed");
  const unit = unitFile();
  const log = path.join(homedir(), ".hive/worker.log");
  const hadLog = isThere(log, "Nothing is installed, since hive can't tell whether the worker has a log");
  const own = [`${unit}.new`, ...(hadLog ? [] : [log])];
  try {
    withFiles("Nothing is installed, since hive can't write what the worker needs", () => {
      hiveFolder();
      writeOwn(log, "", "a"); // systemd would make one that all can read.
      mkdirSync(path.dirname(unit), { recursive: true });
      writeFileSync(`${unit}.new`, asUnit(shell, args, log), { mode: 0o644 });
    });
    stop(before); // Starting a unit whose worker runs would leave that one as it is.
  } catch (error) {
    throw withLeft(error, remove(own));
  }
  try {
    withFiles("The worker isn't installed, since hive can't write its unit", () => renameSync(`${unit}.new`, unit));
    const failed = systemctl("daemon-reload").failed ?? systemctl("enable", "--now", UNIT).failed;
    if (failed !== null) throw new HiveError(`systemd couldn't start the worker, so it isn't installed: ${failed}`);
  } catch (error) {
    systemctl("disable", "--now", UNIT); // What failed first is what is told, so what this and the last give back doesn't count.
    const left = remove([unit, ...own]);
    systemctl("daemon-reload");
    throw withLeft(error, left, before.hasUnit || before.runs ? "\nThe one that was installed before was stopped, and doesn't start by itself any more." : "");
  }
  return { log, atBoot: linger() };
}

/**
 * Has a timer shut this computer down in the end, when it is a rented machine that
 * was made from an image, with rent/end.sh of the checkout of hive in `hive`. On any
 * other computer it does nothing. rent/boot.sh does the same, but at the first boot
 * of a machine it is as old as the image, which may be older than rent/end.sh. When
 * this fails, it throws a HiveError, so that no machine takes runs and never ends.
 */
export function endWhenRented(hive: string): void {
  if (!existsSync(unitFile(RENTED))) return; // Also when the folder can't be entered. installWorker refuses then, and says why.
  const { error, status, stderr } = spawnSync(path.join(hive, "rent/end.sh"), ["install"], { encoding: "utf8" });
  if (status === 0) return;
  const why = error?.message ?? (stderr.trim() || `rent/end.sh ended with ${status}`);
  throw new HiveError(`Nothing is installed, since this rented machine can't be set up to end itself: ${why}`);
}

/** Has the user's systemd run from boot on, also with nobody signed in, and gives back whether that worked. It asks for no password, so it fails where one is needed, as it does where there is no loginctl. */
function linger(): boolean {
  return spawnSync("loginctl", ["--no-ask-password", "enable-linger", userInfo().username]).status === 0;
}

/** Stops the worker that is installed, and removes it. */
export function uninstallWorker(): void {
  const before = installed("Nothing is removed");
  if (!before.hasUnit && !before.runs) throw new HiveError("No worker is installed on this computer, so there is none to remove.");
  stop(before);
  withFiles("The worker has stopped, and doesn't start by itself any more, but hive can't remove its unit", () => rmSync(unitFile(), { force: true }));
  systemctl("daemon-reload"); // The worker is gone already, so it doesn't count when this fails.
}

/** What there is of a worker: its unit's file, and whether systemd runs it or is about to, which it also can with that file gone. */
interface Installed {
  hasUnit: boolean;
  runs: boolean;
}

/** Looks what there is of a worker, and changes nothing. When it can't tell, it throws a HiveError that says so after `so`, which is what comes of that. */
function installed(so: string): Installed {
  const { failed, said } = systemctl("show", "--property=ActiveState", UNIT); // It also answers for a unit that it doesn't have.
  if (failed !== null) throw new HiveError(`${so}, since hive can't reach your systemd: ${failed}`);
  const hasUnit = isThere(unitFile(), `${so}, since hive can't tell whether a worker is installed`);
  return { hasUnit, runs: !["ActiveState=inactive", "ActiveState=failed"].includes(said) };
}

/** Has systemd stop the worker, if there is one, and start it no more, and waits until it has ended. */
function stop({ hasUnit, runs }: Installed): void {
  if (!hasUnit && !runs) return;
  const { failed } = hasUnit ? systemctl("disable", "--now", UNIT) : systemctl("stop", UNIT); // It disables no unit whose file is gone.
  // disable takes the start at login away before it stops the worker, and a unit whose file is gone has none.
  if (failed !== null) throw new HiveError(`systemd couldn't stop the worker that is installed, so that one is still there, though it may not start at login or at boot any more: ${failed}`);
}

/** Whether the file is there. When that can't be told, such as in a folder that the user can't enter, it throws a HiveError that says why after `so`. */
function isThere(file: string, so: string): boolean {
  return withFiles(so, () => statSync(file, { throwIfNoEntry: false }) !== undefined);
}

/** Does `work` on files. When one of them can't be read or written, it throws a HiveError that says why after `so`. */
function withFiles<T>(so: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === undefined) throw error;
    throw new HiveError(`${so}: ${(error as Error).message}`);
  }
}

/** Removes each of the files that is there, and gives back why for each that it can't remove. */
function remove(files: string[]): string[] {
  return files.flatMap((file) => {
    try {
      rmSync(file, { force: true });
      return [];
    } catch (error) {
      return [(error as Error).message];
    }
  });
}

/** The error that ended an install, which also says `more`, and why for each file in `left`, which couldn't be removed. */
function withLeft(error: unknown, left: string[], more = ""): unknown {
  if (!(error instanceof HiveError)) return error;
  return new HiveError(`${error.message}${more}${left.map((why) => `\nhive can't remove one of its files: ${why}`).join("")}`);
}

/** Runs systemctl for the user's own systemd, and gives back what it said, and why it failed, or null when it didn't. */
function systemctl(...args: string[]): { failed: string | null; said: string } {
  const { error, status, stdout, stderr } = spawnSync("systemctl", ["--user", ...args], { encoding: "utf8" });
  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") throw new HiveError("On Linux, hive has systemd start the worker, and there is no systemctl here.");
  if (error !== undefined) throw error;
  return { failed: status === 0 ? null : stderr.trim() || `systemctl --user ${args[0]} ended with ${status}`, said: stdout.trim() };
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

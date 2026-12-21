// Starts hive: none
// Runs Herdr's own check of hive's mod, `herdr-app check`, once for each group of
// samples in herdr/mods/hive/samples.js, where herdr-app is on the PATH. It hangs
// in the agents' sandbox, and runs here since hive test runs outside that one.
// herdr/CLAUDE.md says so to the agents.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { accessSync, constants, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fakeHerdr, newWorld } from "../fake-herdr.ts";

/** The checkout, whose herdr/mods/hive the check reads. */
const ROOT = path.join(import.meta.dirname, "../..");

/** How long each real check has, well under each test's 2 minutes in run.sh. */
const LIMIT = 60_000;

/** Whether `name` is a program in one of the folders of `PATH`. */
function onPath(name: string): boolean {
  return (process.env.PATH ?? "").split(path.delimiter).some((folder) => {
    if (folder === "") return false;
    try {
      accessSync(path.join(folder, name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Runs `command` with `args` in the checkout, in a process group of its own, and
 * gives what it printed, both streams together. Throws with that when it fails,
 * or when it hasn't ended within `ms`, once all of its group is killed.
 */
async function check(command: string, args: string[], ms: number): Promise<{ pid: number; said: string }> {
  const child = spawn(command, args, { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const output of [child.stdout, child.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // It has ended already.
    }
  }, ms);
  const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => resolve([code, signal]));
  }).finally(() => clearTimeout(timer));
  const shown = `${command} ${args.join(" ")}`;
  if (late) throw new Error(`${shown} didn't end within ${ms / 1000} seconds, so it was stopped. It printed:\n${said}`);
  if (code !== 0) throw new Error(`${shown} failed, with ${code ?? signal}. It printed:\n${said}`);
  return { pid: child.pid!, said };
}

/** The processes of the group `pgid` that run, with their states. A zombie, which only waits to be reaped, isn't one. */
function alive(pgid: number): string[] {
  return execFileSync("ps", ["-A", "-o", "pgid=,stat=,pid="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([group, state]) => Number(group) === pgid && !state?.startsWith("Z"))
    .map((fields) => fields.join(" "));
}

/** What `look` gives once `done` says so of it, or the last of it after 5 seconds. */
async function until<T>(look: () => T, done: (found: T) => boolean): Promise<T> {
  const end = Date.now() + 5_000;
  let found = look();
  while (!done(found) && Date.now() < end) {
    await sleep(50);
    found = look();
  }
  return found;
}

/** The names of the groups of samples.js, each of which is drawn by a check of its own. */
async function groups(): Promise<string[]> {
  newWorld();
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
  return Object.keys((await import("../../herdr/mods/hive/samples.js")).GROUPS);
}

// Herdr stops the one drawing that the check makes after about 50 ms, and all the samples together don't fit in that.
// So each group is checked in a copy of the mod of its own, whose checked.js names it, one at a time, so that no check slows another.
test("the Herdr mod check passes for each group of samples", { skip: !onPath("herdr-app") && "herdr-app isn't on the PATH, so the Herdr mod check was skipped" }, async (t) => {
  const copies = mkdtempSync(path.join(tmpdir(), "hive-mod-check-"));
  try {
    for (const group of await groups()) {
      // As mods/hive, so that what it names by that path, such as mods/hive/hive.svg, keeps its shape.
      const mod = path.join(copies, group, "mods", "hive");
      cpSync(path.join(ROOT, "herdr/mods/hive"), mod, { recursive: true });
      writeFileSync(path.join(mod, "checked.js"), `export const CHECKED = ${JSON.stringify(group)};\n`);
      const said = await check("herdr-app", ["check", mod], LIMIT).then(
        (done) => done.said,
        (error: Error) => {
          throw new Error(`The Herdr mod check of the samples' group ${group} failed. ${error.message}`);
        },
      );
      t.diagnostic(`herdr-app check of the samples' group ${group} passed:\n${said.trim()}`);
    }
  } finally {
    rmSync(copies, { recursive: true, force: true });
  }
});

test("a mod check that fails or never ends fails the test", async (t) => {
  const cases: [string, string, number, RegExp][] = [
    ["one that fails", "echo broken >&2; exit 1", 10_000, /failed, with 1\. It printed:\n\d+\nbroken/],
    ["one that never ends", "sleep 600", 500, /didn't end within 0\.5 seconds/],
  ];
  for (const [name, script, ms, said] of cases) {
    await t.test(name, async () => {
      let pid = 0;
      await assert.rejects(
        check("/bin/sh", ["-c", `echo $$ >&2; ${script}`], ms).then(() => {}),
        (error: Error) => {
          pid = Number(/printed:\n(\d+)/.exec(error.message)?.[1]);
          assert.match(error.message, said);
          return true;
        },
      );
      // The sleep too, which sh started. It may be a zombie for a moment, until whatever it was given to reaps it, and that is gone.
      const left = await until(() => alive(pid), (found) => found.length === 0);
      assert.deepEqual(left, [], "its process group is gone");
    });
  }
});

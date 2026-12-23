// Starts hive: none
// The panel's script for Stop, herdr/mods/hive/stop.ts, given several processes at
// once, as the sidebar's Services gives it the watches of a space. test/card and
// test/routine have what it does to one.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { STOP } from "../fake-cli.ts";

/** A process that says `<pid> ready`, and then `<pid> SIGINT` for each interrupt that it hears, and goes on. */
const HEARS = `process.on("SIGINT", () => console.log(process.pid, "SIGINT")); setInterval(() => {}, 1000); console.log(process.pid, "ready");`;
/** Starts that many of them in its own process group, as a script does that starts several watches. */
const SCRIPT = `const { spawn } = require("node:child_process"); process.on("SIGINT", () => {}); for (let i = 0; i < Number(process.argv[1]); i++) spawn(process.execPath, ["-e", ${JSON.stringify(HEARS)}], { stdio: ["ignore", "inherit", "inherit"] });`;

/** Starts `count` processes that share a process group. `pids` has them, and `heard` how many interrupts each has heard so far. */
async function group(t: TestContext, count: number) {
  const script = spawn(process.execPath, ["-e", SCRIPT, String(count)], { detached: true, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    try {
      process.kill(-script.pid!, "SIGKILL");
    } catch {} // The group has ended already.
  });
  const heard = new Map<number, number>();
  const lines = createInterface({ input: script.stdout });
  lines.on("line", (line) => {
    const [pid, what] = line.split(" ");
    heard.set(Number(pid), (heard.get(Number(pid)) ?? 0) + (what === "SIGINT" ? 1 : 0));
  });
  while (heard.size < count) await once(lines, "line");
  return { pids: [...heard.keys()], heard: () => [...heard.values()] };
}

test("Stop for several processes interrupts each process group once, also one that several of them share, and says which of them it couldn't interrupt", async (t) => {
  const [shared, alone] = await Promise.all([group(t, 4), group(t, 1)]);
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const { status, stderr } = spawnSync(process.execPath, [STOP, ...[...shared.pids, gone, ...alone.pids].map(String)], { encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, new RegExp(`^${gone}: Couldn't stop it: .+\\n$`), "only the one that is gone, on one line");
  await sleep(500); // A second interrupt would come right after the first.
  assert.deepEqual([shared.heard(), alone.heard()], [[1, 1, 1, 1], [1]]);
});

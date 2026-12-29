// What runIn tells a command that it runs for a button or an AI app, and what it says
// of how that ended.

import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { runIn } from "../../src/card/stop-way.ts";
import { FROM_LAUNCHD } from "../../src/launchd.ts";
import "../leftovers.ts";

/** Each row is what the command does, its code, how long it may take in milliseconds, or undefined for as long as any may, and what is said of it. */
const ENDS: [what: string, code: string, patience: number | undefined, says: Awaited<ReturnType<typeof runIn>>][] = [
  ["ends well", 'console.log("Done.")', undefined, { ok: true, said: "Done." }],
  ["ends with an error", 'console.error("No."); process.exitCode = 3', undefined, { ok: false, said: "No." }],
  ["is ended by something else", 'process.kill(process.pid, "SIGTERM"); setInterval(() => {}, 1000)', undefined, { ok: false, said: "Command failed: node -e <code> (SIGTERM)" }],
  ["goes on for longer than it may", "setInterval(() => {}, 1000)", 500, { ok: false, said: "Command failed: node -e <code> (SIGTERM)", isLate: true }],
];
for (const [what, code, patience, says] of ENDS) {
  test(`runIn says how a command ended that ${what}`, async () => {
    const { said, ...how } = await runIn(homedir(), ["node", "-e", code], "app", patience);
    assert.deepEqual({ ...how, said: said.replace(code, "<code>") }, says);
  });
}

test("runIn tells a command who asked for it, and not that launchd started the hive that runs it, or the agents of a card that goes on would have that too", async (t) => {
  process.env[FROM_LAUNCHD] = "1";
  t.after(() => void delete process.env[FROM_LAUNCHD]);
  const names = ["HIVE_ASKED_BY", "HIVE_CHAT", FROM_LAUNCHD];
  const { said } = await runIn(homedir(), ["node", "-e", `console.log(JSON.stringify(${JSON.stringify(names)}.map((name) => process.env[name] ?? null)))`], "app");
  assert.deepEqual(JSON.parse(said), ["app", "1", null]);
});

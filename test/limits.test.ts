import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { emailIn, limitsIn } from "../herdr/mods/hive/limits.ts";
import type { Account } from "../herdr/mods/hive/limits.ts";
import { fakeClaude, setEnv } from "./fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const NOW = new Date(2026, 11, 14, 9, 30); // A Monday.

/** What Claude Code prints, cut to what hive reads, with a line of another kind before it. */
const answer = (response: object, request_id = "limits") => `{"type":"system"}\n${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } })}\n`;
const who = (account: object) => answer({ account }, "who");
const limits = (rate_limits: object) => answer({ rate_limits_available: true, rate_limits });
const window = (utilization: number, resets: Date) => ({ utilization, resets_at: resets.toISOString() });

test("each limit has how much is used, and when it starts again", () => {
  const asOf = new Date(2026, 11, 14, 9, 28);
  const at = [new Date(2026, 11, 14, 14, 0), new Date(2026, 11, 20, 9, 0)] as const;
  const output = limits({ five_hour: window(7.5, at[0]), seven_day: window(56, at[1]), seven_day_breakdown: { as_of: asOf.toISOString() } });
  assert.deepEqual(limitsIn(output, NOW), {
    asOf: asOf.getTime(),
    fiveHour: { used: 7.5, resetsAt: at[0].getTime(), resets: "2pm" },
    weekly: { used: 56, resetsAt: at[1].getTime(), resets: "Sun 9am" },
  });
});

test("a limit that Claude Code gives no figure for is null, and so are both with no time of their own", () => {
  assert.deepEqual(limitsIn(limits({ five_hour: null, seven_day: { utilization: null, resets_at: null } }), NOW), { asOf: NOW.getTime(), fiveHour: null, weekly: null });
});

const RESETS: [at: Date, said: string][] = [
  [new Date(2026, 11, 14, 15, 40), "3:40pm"],
  [new Date(2026, 11, 14, 13, 59, 59, 700), "2pm"],
  [new Date(2026, 11, 15, 0, 5), "Tue 12:05am"],
  [new Date(2026, 11, 15, 12, 0), "Tue 12pm"],
  [new Date(2026, 11, 21, 6, 0), "Dec 21 6am"], // Mon 6am would be taken for today's.
];
for (const [at, said] of RESETS) {
  test(`on a Monday morning, a limit that resets at ${at.toLocaleString("en-US")} says ${said}`, () => {
    assert.equal(limitsIn(limits({ seven_day: window(1, at) }), NOW)!.weekly!.resets, said);
  });
}

test("there are no limits when Claude Code is signed out, or works on an API key", () => {
  assert.equal(limitsIn(answer({ rate_limits_available: false, rate_limits: null })), null);
});

test("an answer without the figures is an error that says why", () => {
  assert.throws(() => limitsIn(""), /Claude Code didn't say how much is used/);
  assert.throws(() => limitsIn(answer({ rate_limits_available: true, rate_limits: null })), /couldn't get how much is used/);
  assert.throws(() => limitsIn('{"type":"control_response","response":{"subtype":"error","request_id":"limits","error":"Unsupported request"}}'), /can't say how much is used: Unsupported request/);
});

test("the email is that of the account, and null when there is none", () => {
  assert.equal(emailIn(who({ email: "me@acme.test" }) + limits({})), "me@acme.test");
  assert.equal(emailIn(who({ tokenSource: "none" })), null);
  assert.equal(emailIn(limits({})), null);
});

/** Runs the script as the panel does. */
function read(): Account[] {
  const { stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/limits.ts")], { encoding: "utf8" });
  assert.equal(stderr, "");
  return JSON.parse(stdout) as Account[];
}

/** A home of its own, so that no test reads the accounts of whoever runs it. */
function home(t: TestContext): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  setEnv(t, "HOME", folder);
  setEnv(t, "CLAUDE_CONFIG_DIR", undefined);
  return folder;
}

/** Accounts that a claude answers for: the usual one, and one for each folder in ~/.hive/accounts. One without an answer makes it fail. */
function signedIn(t: TestContext, usual: string, others: Record<string, string | null>): void {
  const folder = home(t);
  writeFileSync(path.join(folder, "answer"), usual);
  for (const [name, output] of Object.entries(others)) {
    const account = path.join(folder, ".hive/accounts", name);
    mkdirSync(account, { recursive: true });
    if (output !== null) writeFileSync(path.join(account, "answer"), output);
  }
  writeFileSync(path.join(folder, "claude"), '#!/bin/sh\ncat > /dev/null\ncd "${CLAUDE_CONFIG_DIR:-$HOME}"\n[ -e answer ] || { echo "no answer" >&2; exit 1; }\ncat answer\n');
  chmodSync(path.join(folder, "claude"), 0o755);
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
}

const used = (email: string, weekly: number) => who({ email }) + limits({ seven_day: window(weekly, new Date(2100, 0, 1)) });

test("the panel gets the email and the limits as JSON, and asks no model for them", (t) => {
  home(t);
  const { calls } = fakeClaude(t, [used("me@acme.test", 20)]);
  const [account, ...others] = read();
  assert.deepEqual([account!.name, account!.limits!.fiveHour, account!.limits!.weekly!.used, account!.problem, others], ["me@acme.test", null, 20, null, []]);
  const [{ args, message }] = calls() as [ReturnType<typeof calls>[number]];
  assert.ok(args.includes("--setting-sources=") && args.includes("--no-session-persistence"));
  assert.deepEqual(message.trim().split("\n").map((line) => (JSON.parse(line) as { type: string }).type), ["control_request", "control_request"]);
});

test("each folder in ~/.hive/accounts is one more account, after the usual one", (t) => {
  signedIn(t, used("me@acme.test", 20), { b: used("b@acme.test", 40), a: used("a@acme.test", 30) });
  writeFileSync(path.join(process.env.HOME!, ".hive/accounts/.DS_Store"), "");
  assert.deepEqual(read().map(({ name, limits }) => [name, limits!.weekly!.used]), [["me@acme.test", 20], ["a@acme.test", 30], ["b@acme.test", 40]]);
});

test("an account that several folders are signed in to is there once", (t) => {
  signedIn(t, used("me@acme.test", 20), { again: used("me@acme.test", 20), other: used("b@acme.test", 40) });
  assert.deepEqual(read().map(({ name }) => name), ["me@acme.test", "b@acme.test"]);
});

test("an account that can't be read, or is signed out, goes by its folder's name, and the others still show", (t) => {
  signedIn(t, used("me@acme.test", 20), { broken: null, out: who({ tokenSource: "none" }) + answer({ rate_limits_available: false, rate_limits: null }) });
  assert.deepEqual(read().map(({ name, limits, problem }) => [name, limits?.weekly?.used ?? null, problem]), [
    ["me@acme.test", 20, null],
    ["broken", null, "Claude Code can't say how much is used: no answer"],
    ["out", null, null],
  ]);
});

test("the panel is told when there is no claude", (t) => {
  home(t);
  setEnv(t, "PATH", "/usr/bin:/bin");
  assert.deepEqual(read(), [{ name: null, limits: null, problem: "claude isn't installed, or isn't on your PATH" }]);
});

/** Each row is how much of a limit is used, or null for one with no figure, and the colour of its bar. */
const BARS: [used: number | null, color: string][] = [
  [null, "accent"],
  [0, "accent"],
  [74, "accent"],
  [75, "blocked"], // Herdr's orange.
  [89, "blocked"],
  [90, "ansi1"],
  [100, "ansi1"],
];
for (const [used, color] of BARS) {
  test(`the bar of a limit ${used === null ? "with no figure" : `that is ${used}% used`} is in the theme's ${color}`, async () => {
    fakeHerdr();
    newWorld();
    const { LimitsSection }: any = await import("../herdr/mods/hive/limits.js"); // TypeScript takes it for limits.ts, which is beside it.
    const start = context();
    const section = new LimitsSection(start);
    const limit = used === null ? null : { used, resets: "3pm", resetsAt: new Date(2100, 0, 1).getTime() };
    world.reads.shift()({ code: 0, stdout: JSON.stringify([{ name: "me@acme.test", limits: { asOf: Date.now(), fiveHour: limit, weekly: limit }, problem: null }]), stderr: "" });
    await Promise.all(start.spawned);
    const { texts, fills } = drawn(section.draw(THEME, false));
    assert.equal(texts.filter(({ text }) => text === (used === null ? "–" : `${used}%`)).length, 2, "both limits are drawn");
    assert.deepEqual(fills.filter((fill) => fill !== "chrome" && fill !== "surface"), [color, color]); // Without the section's own, and the bars' tracks.
  });
}

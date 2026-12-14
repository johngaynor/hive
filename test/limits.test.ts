import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { limitsIn } from "../herdr/mods/hive/limits.ts";
import type { Limits } from "../herdr/mods/hive/limits.ts";
import { fakeClaude, setEnv } from "./fake-claude.ts";

const NOW = new Date(2026, 11, 14, 9, 30); // A Monday.

/** What Claude Code prints, cut to what hive reads, with a line of another kind before it. */
const answer = (response: object) => `{"type":"system"}\n${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "limits", response } })}\n`;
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
  assert.throws(() => limitsIn('{"type":"control_response","response":{"subtype":"error","error":"Unsupported request"}}'), /can't say how much is used: Unsupported request/);
});

/** Runs the script as the panel does. */
function read(t: TestContext, outputs: string[], code = 0) {
  const { calls } = fakeClaude(t, outputs, code);
  return { ...spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/limits.ts")], { encoding: "utf8" }), calls };
}

test("the panel gets the limits as JSON, and asks no model for them", (t) => {
  const { stdout, calls } = read(t, [limits({ five_hour: null, seven_day: window(20, new Date(2100, 0, 1)) })]);
  const { fiveHour, weekly } = JSON.parse(stdout) as Limits;
  assert.deepEqual([fiveHour, weekly!.used], [null, 20]);
  const [{ args, message }] = calls() as [ReturnType<typeof calls>[number]];
  assert.ok(args.includes("--setting-sources=") && args.includes("--no-session-persistence"));
  assert.deepEqual(message.trim().split("\n").map((line) => (JSON.parse(line) as { type: string }).type), ["control_request"]);
});

test("the panel is told why there are no figures", (t) => {
  const { status, stderr } = read(t, [""], 1);
  assert.notEqual(status, 0);
  assert.match(stderr, /^Error: Claude Code can't say how much is used: it gave no reason$/m);
  setEnv(t, "PATH", "/usr/bin:/bin");
  const { stderr: missing } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/limits.ts")], { encoding: "utf8" });
  assert.match(missing, /^Error: claude isn't installed, or isn't on your PATH$/m);
});

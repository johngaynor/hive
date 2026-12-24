// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { emailIn, limitsIn } from "../../herdr/mods/hive/limits.ts";
import type { Reading } from "../../herdr/mods/hive/limits.ts";
import { API_KEY, fakeClaude, fakeKeychain, setEnv } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const NOW = new Date(2026, 11, 14, 9, 30); // A Monday.

/** What Claude Code prints, cut to what hive reads, with a line of another kind before it. */
const answer = (response: object, request_id = "limits") => `{"type":"system"}\n${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id, response } })}\n`;
const who = (account: object) => answer({ account }, "who");
const limits = (rate_limits: object) => answer({ rate_limits_available: true, rate_limits });
const window = (utilization: number, resets: Date) => ({ utilization, resets_at: resets.toISOString() });

test("the weekly limit has how much is used, and when it starts again, and is the only limit read", () => {
  const asOf = new Date(2026, 11, 14, 9, 28);
  const at = new Date(2026, 11, 20, 9, 0);
  const output = limits({ seven_day: window(56, at), seven_day_breakdown: { as_of: asOf.toISOString() } });
  assert.deepEqual(limitsIn(output, NOW), {
    asOf: asOf.getTime(),
    weekly: { used: 56, resetsAt: at.getTime(), resets: "Sun 9am" },
  });
});

test("the weekly limit is null when Claude Code gives no figure for it, or no time of its own", () => {
  assert.deepEqual(limitsIn(limits({ seven_day: { utilization: null, resets_at: null } }), NOW), { asOf: NOW.getTime(), weekly: null });
  assert.deepEqual(limitsIn(limits({ seven_day: null }), NOW), { asOf: NOW.getTime(), weekly: null });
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
function read(): Reading {
  const { stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/limits.ts")], { encoding: "utf8" });
  assert.equal(stderr, "");
  return JSON.parse(stdout) as Reading;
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
  const { billing, accounts: [account, ...others] } = read();
  assert.deepEqual([account!.name, Object.keys(account!.limits!), account!.limits!.weekly!.used, account!.problem, others], ["me@acme.test", ["asOf", "weekly"], 20, null, []]);
  assert.equal(billing, "subscription", "with no file that says who pays for hive's agents");
  const [{ args, message }] = calls() as [ReturnType<typeof calls>[number]];
  assert.ok(args.includes("--setting-sources=") && args.includes("--no-session-persistence"));
  assert.deepEqual(message.trim().split("\n").map((line) => (JSON.parse(line) as { type: string }).type), ["control_request", "control_request"]);
});

test("each folder in ~/.hive/accounts is one more account, after the usual one", (t) => {
  signedIn(t, used("me@acme.test", 20), { b: used("b@acme.test", 40), a: used("a@acme.test", 30) });
  writeFileSync(path.join(process.env.HOME!, ".hive/accounts/.DS_Store"), "");
  assert.deepEqual(read().accounts.map(({ name, limits }) => [name, limits!.weekly!.used]), [["me@acme.test", 20], ["a@acme.test", 30], ["b@acme.test", 40]]);
});

/** Each row is the user's own CLAUDE_CONFIG_DIR that a chat on the account b handed on beside b's folder, if any, as a folder in the home folder, and the account that claude itself is signed in to then. */
const FROM_CHAT: [handed: string | undefined, usual: string][] = [
  [undefined, "me@acme.test"],
  ["own", "own@acme.test"],
];
for (const [handed, usual] of FROM_CHAT) {
  test(`run from a chat on an account's folder, claude's own account is still the first, ${handed === undefined ? "in its usual folder" : "in the folder that CLAUDE_CONFIG_DIR named before the chat"}`, (t) => {
    signedIn(t, used("me@acme.test", 20), { b: used("b@acme.test", 40) });
    const home = process.env.HOME!;
    mkdirSync(path.join(home, "own"));
    writeFileSync(path.join(home, "own/answer"), used("own@acme.test", 30));
    setEnv(t, "CLAUDE_CONFIG_DIR", path.join(home, ".hive/accounts/b"));
    setEnv(t, "HIVE_OWN_CLAUDE_CONFIG_DIR", handed && path.join(home, handed));
    assert.deepEqual(read().accounts.map(({ name, folders }) => [name, folders]), [[usual, [null]], ["b@acme.test", ["b"]]]);
  });
}

test("an account that several folders are signed in to is there once", (t) => {
  signedIn(t, used("me@acme.test", 20), { again: used("me@acme.test", 20), other: used("b@acme.test", 40) });
  assert.deepEqual(read().accounts.map(({ name, folders }) => [name, folders]), [["me@acme.test", [null, "again"]], ["b@acme.test", ["other"]]]);
});

test("an account that can't be read, or is signed out, goes by its folder's name, and the others still show", (t) => {
  signedIn(t, used("me@acme.test", 20), { broken: null, out: who({ tokenSource: "none" }) + answer({ rate_limits_available: false, rate_limits: null }) });
  assert.deepEqual(read().accounts.map(({ name, limits, problem }) => [name, limits?.weekly?.used ?? null, problem]), [
    ["me@acme.test", 20, null],
    ["broken", null, "Claude Code can't say how much is used: no answer"],
    ["out", null, null],
  ]);
});

test("an account's name and problem are on one line each, with a sign for each control character, and its folder stays as it is", (t) => {
  const folder = "b\u001b[31m\nred";
  const refused = JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: "limits", error: "first\r\nsecond\u001b[2K" } });
  signedIn(t, used("me@acme.test", 20), { [folder]: `${refused}\n` });
  assert.deepEqual(read().accounts.slice(1), [{ name: "b␛[31m red", folders: [folder], limits: null, problem: "Claude Code can't say how much is used: first second␛[2K" }]);
});

test("the panel is told when there is no claude", (t) => {
  home(t);
  setEnv(t, "PATH", "/usr/bin:/bin");
  assert.deepEqual(read().accounts, [{ name: null, folders: [null], limits: null, problem: "claude isn't installed, or isn't on your PATH" }]);
});

/** Each row is what ~/.hive/billing is, what puts it so, and what the panel gets. */
const FILES: [what: string, put: (file: string) => void, billing: string | null][] = [
  ["says api", (file) => writeFileSync(file, "api\n"), "api"],
  ["says something else", (file) => writeFileSync(file, "both\n"), null],
  ["can't be read", (file) => mkdirSync(file), null],
];
for (const [what, put, billing] of FILES) {
  test(`when ~/.hive/billing ${what}, the panel gets ${billing} for the billing, and the limits`, (t) => {
    signedIn(t, used("me@acme.test", 20), {});
    mkdirSync(path.join(process.env.HOME!, ".hive"));
    put(path.join(process.env.HOME!, ".hive/billing"));
    const got = read();
    assert.deepEqual([got.billing, got.accounts.map(({ name, limits }) => [name, limits!.weekly!.used])], [billing, [["me@acme.test", 20]]]);
  });
}

/** Each row is what ~/.hive/account is, what puts it so, and what the panel gets of the agents' account. */
const ACCOUNT_FILES: [what: string, put: (file: string) => void, account: Reading["account"]][] = [
  ["isn't there", () => {}, { folder: null, signIn: null }],
  ["names a folder", (file) => writeFileSync(file, "b\n"), { folder: "b", signIn: null }],
  ["names a folder that is missing", (file) => writeFileSync(file, "my work\n"), { folder: "my work", signIn: "CLAUDE_CONFIG_DIR=~/.hive/accounts/'my work' claude auth login" }],
  ["has a path", (file) => writeFileSync(file, "/tmp\n"), null],
  ["can't be read", (file) => mkdirSync(file), null],
];
for (const [what, put, account] of ACCOUNT_FILES) {
  test(`when ~/.hive/account ${what}, the panel gets ${JSON.stringify(account)} for the agents' account, and the limits`, (t) => {
    signedIn(t, used("me@acme.test", 20), { b: used("b@acme.test", 40) });
    put(path.join(process.env.HOME!, ".hive/account"));
    const got = read();
    assert.deepEqual([got.account, got.billing, got.accounts.map(({ name }) => name)], [account, "subscription", ["me@acme.test", "b@acme.test"]]);
  });
}

/** Each row is what ~/.hive/api-key is, what puts it so, how hive's agents are billed, what the panel gets of the API key that they are billed to, and the items that the keychain is asked for. The keychain has the items hive-anthropic and hive-anthropic/work. */
const API_KEY_FILES: [what: string, put: (file: string) => void, billing: string, apiKey: Reading["apiKey"], asked: string[]][] = [
  ["isn't there", () => {}, "api", { name: "default", missing: false }, ["hive-anthropic"]],
  ["is empty", (file) => writeFileSync(file, "\n"), "api", { name: "default", missing: false }, ["hive-anthropic"]],
  ["names a key", (file) => writeFileSync(file, "work\n"), "api", { name: "work", missing: false }, ["hive-anthropic/work"]],
  ["names a key that the keychain hasn't", (file) => writeFileSync(file, "gone\n"), "api", { name: "gone", missing: true }, ["hive-anthropic/gone"]],
  ["names a key that the keychain hasn't, in Subscription mode", (file) => writeFileSync(file, "gone\n"), "subscription", { name: "gone", missing: false }, []],
  ["has a path", (file) => writeFileSync(file, "/tmp\n"), "api", null, []],
  ["can't be read", (file) => mkdirSync(file), "api", null, []],
];
for (const [what, put, billing, apiKey, items] of API_KEY_FILES) {
  test(`when ~/.hive/api-key ${what}, the panel gets ${JSON.stringify(apiKey)} for the API key, and the limits, and none of any key`, (t) => {
    signedIn(t, used("me@acme.test", 20), {});
    const asked = fakeKeychain(t, { "hive-anthropic": API_KEY, "hive-anthropic/work": API_KEY });
    mkdirSync(path.join(process.env.HOME!, ".hive"), { recursive: true });
    writeFileSync(path.join(process.env.HOME!, ".hive/billing"), `${billing}\n`);
    put(path.join(process.env.HOME!, ".hive/api-key"));
    const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/limits.ts")], { encoding: "utf8" });
    const got = read();
    assert.deepEqual([got.apiKey, got.billing, got.accounts.map(({ name }) => name)], [apiKey, billing, ["me@acme.test"]]);
    assert.ok(!stdout.includes(API_KEY));
    assert.deepEqual(asked(), [...items, ...items].map((item) => `find-generic-password -s ${item}`), "for each of the two reads, the item and never its key");
  });
}

/** A weekly limit that has this much used. */
const weekly = (used: number) => ({ used, resets: "3pm", resetsAt: Date.UTC(2100) });
const PICK = "hive-usage-pick";

/** The account that the head row shows, and the settings' Usage part once `accounts` were read, each with this much of its week used. `rows` has, of each account there, whether it can be clicked and whether it is marked. */
async function picking(kept: object, accounts: Record<string, number>) {
  fakeHerdr();
  newWorld({ kept });
  const { shown, tellUsage, usage }: any = await import("../../herdr/mods/hive/usage.js");
  const { Settings }: any = await import("../../herdr/mods/hive/settings.js");
  tellUsage(Object.entries(accounts).map(([name, used]) => ({ name, limits: { asOf: Date.now(), weekly: weekly(used) }, problem: null })));
  const settings = new Settings(context());
  const row = (i: number) => drawn(settings.draw(THEME)).ids.get(`settings-usage-${i}`);
  return {
    name: () => shown(usage()).name,
    row,
    rows: () => Object.keys(accounts).map((_, i) => ["click" in row(i), row(i).fill === "selected"]), // Any name that isn't there reads as a method of the kit's.
  };
}

/** Each row is the pick that Herdr kept from its last run, the accounts read, which one shows, and of each row in the settings whether it can be clicked and is marked. */
const KEPT: [pick: string | undefined, accounts: Record<string, number>, name: string, rows: [boolean, boolean][]][] = [
  [undefined, { "me@acme.test": 20, "b@acme.test": 40 }, "me@acme.test", [[true, true], [true, false]]],
  ["b@acme.test", { "me@acme.test": 20, "b@acme.test": 40 }, "b@acme.test", [[true, false], [true, true]]],
  ["gone@acme.test", { "me@acme.test": 20, "b@acme.test": 40 }, "me@acme.test", [[true, true], [true, false]]],
  ["b@acme.test", { "me@acme.test": 20 }, "me@acme.test", [[false, false]]], // With one account, there is nothing to pick.
];
for (const [pick, accounts, name, marked] of KEPT) {
  test(`with ${pick ?? "no"} pick kept and ${Object.keys(accounts).length} accounts, ${name} is the account that shows as Herdr starts`, async () => {
    const at = await picking(pick === undefined ? {} : { [PICK]: pick }, accounts);
    assert.deepEqual([at.name(), at.rows()], [name, marked]);
  });
}

test("a click on the second account in the settings has it show at once, and keeps the pick", async () => {
  const at = await picking({}, { "me@acme.test": 20, "b@acme.test": 40 });
  at.row(1).click({}, context());
  assert.deepEqual([at.name(), at.rows(), world.kept[PICK]], ["b@acme.test", [[true, false], [true, true]], "b@acme.test"]);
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
    const { row }: any = await import("../../herdr/mods/hive/usage.js");
    const { figure, color: drawnIn } = row(THEME, "Weekly", used === null ? null : weekly(used));
    assert.deepEqual([figure, drawnIn], [used === null ? "–" : `${used}%`, color]);
  });
}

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

/** What spend.ts prints when there is no Admin key. */
const NO_ADMIN_KEY = { code: 0, stdout: `${JSON.stringify({ spend: null })}\n`, stderr: "" };

/** The section, which waits for its first read of the limits, with the `cx` that it was made with. Its first read of the API spend, which it starts after that, gets `spent`. */
async function open(kept: object = {}, spent: object = NO_ADMIN_KEY) {
  fakeHerdr();
  newWorld({ kept });
  const { LimitsSection }: any = await import("../../herdr/mods/hive/limits.js"); // TypeScript takes it for limits.ts, which is beside it.
  const start = context();
  const section = new LimitsSection(start);
  assert.deepEqual(world.asked.map((asked: unknown[]) => (asked[1] as string[])[0]!.split("/").pop()), ["limits.ts", "spend.ts"]);
  world.reads.pop()(spent);
  return { section, start };
}

type Chosen = NonNullable<Reading["account"]> | null;
/** The agents' account when it is the one that claude is signed in to, and when it is that of a folder. */
const OWN: Chosen = { folder: null, signIn: null };
const IN = (folder: string): Chosen => ({ folder, signIn: null });
const SIGN_IN = "CLAUDE_CONFIG_DIR=~/.hive/accounts/gone claude auth login";
/** The API key that limits.ts gives when it is the one called `name`, and whether the keychain has no item for it. */
const PAYS = (name: string, missing = false): Reading["apiKey"] => ({ name, missing });
const DEFAULT = PAYS("default");

/** What limits.ts prints of accounts that have used this much of the weekly limit, of the agents' account, and of the API key that they are billed to in API mode. The first is signed in to by claude itself and the folder `again`, the second by the folders `b` and `b2`, and the next by `folder-2` and so on. */
function printed(billing: string | null, accounts: Record<string, number | null>, account = OWN, apiKey: Reading["apiKey"] = DEFAULT) {
  const limit = (used: number | null) => (used === null ? null : { used, resets: "3pm", resetsAt: new Date(2100, 0, 1).getTime() });
  const folders = (i: number) => [[null, "again"], ["b", "b2"]][i] ?? [`folder-${i}`];
  const all = Object.entries(accounts).map(([name, used], i) => ({ name: name || null, folders: folders(i), limits: { asOf: Date.now(), weekly: limit(used) }, problem: null }));
  return { code: 0, stdout: JSON.stringify({ billing, account, apiKey, accounts: all }), stderr: "" };
}

/** What a section says of the billing, with its colour, wherever it says it. */
const billed = (section: any) => drawn(section.draw(THEME, false)).texts.filter(({ text }) => /^Agents: |^Billing |^Account |^Key /.test(text));
/** The names and figures that the section draws wide, without what it says of the billing. */
const figures = (section: any) => drawn(section.draw(THEME, false)).texts.map(({ text }) => text).filter((text) => /%$|@/.test(text) && !text.startsWith("Agents: "));

const TO = (name: string) => `hive's agents are billed to the Claude subscription of ${name}.`;
/** What the tooltip says of the API key called `name`, in the keychain item `item`. */
const KEY_TIP = (name: string, item: string) => `hive's agents are billed to the Anthropic API key ${name}, in the keychain item ${item}, not to your Claude subscription.`;
const LONG_NAME = "a-key-with-a-name-that-is-far-too-long-to-fit-beside-the-figures";
/** Each row is how hive's agents are billed, their account, what the section says of it and in which colour, what its tooltip has, and the API key that ~/.hive/api-key picks, "default" when that isn't given. */
const BILLINGS: [billing: string | null, account: Chosen, says: string, color: string, tip: string, apiKey?: Reading["apiKey"]][] = [
  ["subscription", OWN, "Agents: me@acme.test", "muted", TO("me@acme.test")],
  ["subscription", IN("b"), "Agents: b@acme.test", "muted", TO("b@acme.test")],
  ["subscription", IN("b2"), "Agents: b@acme.test", "muted", TO("b@acme.test")],
  ["subscription", IN("again"), "Agents: me@acme.test", "muted", TO("me@acme.test")],
  ["subscription", IN("new"), "Agents: new", "muted", TO("new")], // Made since the accounts were read.
  ["subscription", { folder: "gone", signIn: SIGN_IN }, "Agents: gone missing", "ansi1", SIGN_IN],
  ["subscription", null, "Account not known", "ansi1", "It isn't known which account hive's agents work on."],
  ["api", OWN, "Agents: API default", "muted", KEY_TIP("default", "hive-anthropic")],
  ["api", IN("b"), "Agents: API default", "muted", KEY_TIP("default", "hive-anthropic")],
  ["api", OWN, "Agents: API work", "muted", KEY_TIP("work", "hive-anthropic/work"), PAYS("work")],
  ["api", OWN, `Agents: API ${LONG_NAME}`, "muted", KEY_TIP(LONG_NAME, `hive-anthropic/${LONG_NAME}`), PAYS(LONG_NAME)],
  ["api", OWN, "Agents: API work missing", "ansi1", `The API key that hive's agents are billed to, work, isn't in the macOS keychain, so no agent of hive's starts in API mode. Pick another key in the settings, under Claude, or add it with: security add-generic-password -U -s hive-anthropic/work -a "$USER" -w`, PAYS("work", true)],
  ["subscription", OWN, "Agents: me@acme.test", "muted", TO("me@acme.test"), PAYS("work", true)],
  ["api", OWN, "Key not known", "ansi1", "It isn't known which Anthropic API key hive's agents are billed to, since ~/.hive/api-key can't be read, or holds something other than the name of a key.", null],
  ["subscription", OWN, "Agents: me@acme.test", "muted", TO("me@acme.test"), null],
  [null, OWN, "Billing not known", "ansi1", "It isn't known how hive's agents are billed."],
];
for (const [billing, account, says, color, tip, apiKey = DEFAULT] of BILLINGS) {
  test(`with the billing ${billing}, the agents' account ${account === null ? "not known" : account.folder ?? "claude's own"}, the API key ${apiKey === null ? "not known" : `${apiKey.name}${apiKey.missing ? " missing" : ""}`} and two accounts, the one section is the first account's, says ${says}, and stays one section high`, async () => {
    const { section, start } = await open();
    assert.deepEqual(billed(section), [], "nothing is said before the first read ends");
    world.reads.shift()(printed(billing, { "me@acme.test": 20, "b@acme.test": 40 }, account, apiKey));
    await Promise.all(start.spawned);

    const wide = drawn(section.draw(THEME, false));
    assert.deepEqual(billed(section), [{ text: says, color }]);
    assert.ok(wide.ids.get("limits-billing-0").tip.includes(tip), wide.ids.get("limits-billing-0").tip);
    assert.equal(wide.ids.has("limits-1"), false);
    assert.deepEqual(figures(section), ["me@acme.test", "20%"]);

    const { ids } = drawn(section.draw(THEME, true));
    const usage = ids.get("limits-0").tip.replace(wide.ids.get("limits-billing-0").tip, "");
    assert.notEqual(usage, ids.get("limits-0").tip, "the narrow tooltip has the same");
    assert.match(usage, /me@acme\.test.*Weekly: 20%/);
    assert.doesNotMatch(usage, /5-hour/);
    assert.doesNotMatch(usage, /b@acme\.test|40%/);
    assert.equal(ids.has("limits-1"), false);

    // A read that finds the same, and one with more accounts, change nothing of its height.
    const reads: Record<string, number>[] = [{ "me@acme.test": 20, "b@acme.test": 40 }, { "me@acme.test": 20, "b@acme.test": 40, "c@acme.test": 60 }];
    for (const accounts of reads) {
      const later = context();
      start.timers[0]!.tick(later);
      world.reads.shift()(printed(billing, accounts, account, apiKey));
      await Promise.all(later.spawned);
    }
    assert.deepEqual(world.runs, [["layout.resize", { id: "hive-limits", px: 48 }]]);
  });
}

test("in API mode, the line stays Agents: API until the key is first read, whatever Herdr kept of it", async () => {
  const { section, start } = await open({ "hive-billing": "api", "hive-api-key": PAYS("old", true) });
  assert.deepEqual(billed(section), [{ text: "Agents: API", color: "muted" }]);
  world.reads.shift()(printed("api", { "me@acme.test": 20 }, OWN, PAYS("work")));
  await Promise.all(start.spawned);
  assert.deepEqual(billed(section), [{ text: "Agents: API work", color: "muted" }]);
});

test("the line stays Agents: subscription until the accounts are read, whatever Herdr kept of the agents' account, and when claude's own account has no email", async () => {
  const { section, start } = await open({ "hive-billing": "subscription", "hive-account": { folder: "gone", signIn: SIGN_IN } });
  assert.deepEqual(billed(section), [{ text: "Agents: subscription", color: "muted" }]);
  world.reads.shift()(printed("subscription", { "": null, "b@acme.test": 40 }));
  await Promise.all(start.spawned);
  assert.deepEqual(billed(section), [{ text: "Agents: subscription", color: "muted" }]);
});

/** What spend.ts prints when the API key called `key` has spent `cents` this month, by figures from `refreshedAt`, or the organization when that is null. */
const SPENT = (cents: number, refreshedAt: string | null, key: string | null = "default") => ({ code: 0, stdout: `${JSON.stringify({ spend: { cents, refreshedAt }, ...(key === null ? {} : { key }) })}\n`, stderr: "" });
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000 - 60_000).toISOString();

/** What the section shows of the API spend: beside what in the wide one, with which tooltip, and what the narrow one's tooltip says of it. */
function spending(section: any) {
  const wide = drawn(section.draw(THEME, false));
  const at = wide.texts.findIndex(({ text }) => /^\$/.test(text));
  const figure = wide.ids.get("limits-spend-0");
  const tip: string = drawn(section.draw(THEME, true)).ids.get("limits-0").tip;
  return {
    beside: at === -1 ? null : [wide.texts[at - 1]!.text, wide.texts[at]!.text],
    tip: figure?.tip ?? null,
    narrow: tip,
    said: /API spend/.test(tip),
  };
}

/** Each row is how hive's agents are billed, what spend.ts answers, and the figure that the section shows beside the billing with its tooltip, or null for none. */
const SPENDS: [what: string, billing: string | null, answer: object, figure: [short: string, line: string] | null][] = [
  ["the total of the key that pays, from 2 hours ago", "api", SPENT(1234, hoursAgo(2)), ["$12.34", "API spend of default this month: about $12.34, as of 2h ago"]],
  ["the total of the key that pays, with no age", "api", SPENT(123456, null), ["$1,234.56", "API spend of default this month: about $1,234.56"]],
  ["the organization's total, read before the billing was API", "api", SPENT(1234, hoursAgo(2), null), null],
  ["the total of another key, read before the key that pays was picked", "api", SPENT(1234, hoursAgo(2), "work"), null],
  ["the organization's total, with Billing Subscription", "subscription", SPENT(1234, hoursAgo(2), null), null],
  ["a total, with the billing not known", null, SPENT(1234, hoursAgo(2)), null],
  ["no Admin key", "api", NO_ADMIN_KEY, null],
  ["a problem", "api", { code: 0, stdout: `${JSON.stringify({ problem: "Anthropic refused the Admin key." })}\n`, stderr: "" }, null],
  ["an answer that can't be read", "api", { code: 0, stdout: "{}\n", stderr: "" }, null],
  ["that it couldn't run", "api", { code: 1, stdout: "", stderr: "Error: no\n" }, null],
];
for (const [what, billing, answer, figure] of SPENDS) {
  test(`with the billing ${billing} and spend.ts saying ${what}, the section shows ${figure?.[0] ?? "no spend"}`, async () => {
    const { section, start } = await open({}, answer);
    world.reads.shift()(printed(billing, { "me@acme.test": 20 }));
    await Promise.all(start.spawned);
    const shown = spending(section);
    if (figure === null) {
      assert.deepEqual([shown.beside, shown.tip, shown.said], [null, null, false], "it draws as it did before");
      return;
    }
    const [short, line] = figure;
    assert.deepEqual(shown.beside, ["Agents: API default", short]);
    assert.equal(shown.tip, line);
    assert.ok(shown.narrow.endsWith(` ${line}.`), `the narrow tooltip ends with it: ${shown.narrow}`);
  });
}

test("the section reads the API spend every 15 minutes, and shows at once what the settings share after a save", async () => {
  const { section, start } = await open({}, SPENT(1234, null));
  world.reads.shift()(printed("api", { "me@acme.test": 20 }));
  await Promise.all(start.spawned);
  assert.deepEqual(spending(section).beside, ["Agents: API default", "$12.34"]);

  const { ms, tick } = start.timers[1]!;
  assert.equal(ms, 15 * 60_000);
  const later = context();
  tick(later);
  assert.equal(world.asked.at(-1)[1][0].split("/").pop(), "spend.ts");
  world.reads.shift()(SPENT(5000, null));
  await Promise.all(later.spawned);
  assert.deepEqual(spending(section).beside, ["Agents: API default", "$50.00"]);

  const asked = world.asked.length;
  world.visible = false;
  tick(context());
  assert.equal(world.asked.length, asked, "nothing is read while the window can't be seen");
  world.visible = true;
  const { tellSpend } = await import("../../herdr/mods/hive/usage.js");
  tellSpend({ spend: { cents: 99, refreshedAt: null }, key: "default" }); // As the settings do once spend.ts has read the spend of a new Admin key.
  assert.deepEqual(spending(section).beside, ["Agents: API default", "$0.99"]);
  tellSpend(null); // As they do once the Admin key is removed.
  assert.equal(spending(section).beside, null);
  assert.equal(world.asked.length, asked, "the section hasn't read again");
});

/** Each row is what the section reads the billing and the key as, after the first read, and whether it then reads the spend again. */
const PAYERS: [what: string, billing: string | null, apiKey: Reading["apiKey"], again: boolean][] = [
  ["another key is picked in ~/.hive/api-key", "api", PAYS("work"), true],
  ["~/.hive/billing is set to subscription", "subscription", DEFAULT, true],
  ["nothing changes", "api", DEFAULT, false],
  ["the billing can't be read", null, DEFAULT, false],
];
for (const [what, billing, apiKey, again] of PAYERS) {
  test(`when ${what}, the section's next read ${again ? "has the spend read again, with no figure until then" : "doesn't have the spend read again"}`, async () => {
    const { section, start } = await open({}, SPENT(1234, null));
    world.reads.shift()(printed("api", { "me@acme.test": 20 }));
    await Promise.all(start.spawned);
    assert.deepEqual(spending(section).beside, ["Agents: API default", "$12.34"]);

    const asked = world.asked.length;
    const later = context();
    start.timers[0]!.tick(later);
    world.reads.shift()(printed(billing, { "me@acme.test": 20 }, OWN, apiKey));
    await Promise.all(later.spawned);
    if (again || billing === null) assert.equal(spending(section).beside, null, "the figure of the one before isn't shown as this one's");
    else assert.deepEqual(spending(section).beside, ["Agents: API default", "$12.34"]);
    const scripts = world.asked.slice(asked).map((one: [string, string[]]) => one[1][0]!.split("/").pop());
    assert.deepEqual(scripts, again ? ["limits.ts", "spend.ts"] : ["limits.ts"]);
    if (!again || billing !== "api") return;
    world.reads.shift()(SPENT(500, null, apiKey!.name));
    await Promise.all(later.spawned);
    assert.deepEqual(spending(section).beside, [`Agents: API ${apiKey!.name}`, "$5.00"]);
  });
}

test("a click in the settings changes what the section says at once, and so does its next read, also one that fails", async () => {
  const { section, start } = await open();
  world.reads.shift()(printed("subscription", { "me@acme.test": 20 }));
  await Promise.all(start.spawned);
  const settings = await dialog();
  const click = context();
  drawn(settings.draw(THEME)).ids.get("settings-billing-api").click({}, click);
  world.reads.shift()({ code: 0, stdout: "api\n", stderr: "" });
  await Promise.all(click.spawned);
  assert.deepEqual(billed(section).map(({ text }) => text), ["Agents: API default"]);
  assert.equal(world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith("/limits.ts")).length, 1, "the section hasn't read again");

  const [{ ms, tick }] = start.timers as [(typeof start.timers)[number]];
  assert.equal(ms, 2 * 60_000);
  for (const [answer, says] of [
    [printed("subscription", { "me@acme.test": 20 }), "Agents: me@acme.test"],
    [{ code: 1, stdout: "", stderr: "Error: no\n" }, "Billing not known"], // An old mode would pass for the one now.
  ] as const) {
    const later = context();
    tick(later);
    world.reads.shift()(answer);
    await Promise.all(later.spawned);
    assert.deepEqual(billed(section).map(({ text }) => text), [says]);
    for (const spent of world.reads.splice(0)) spent(NO_ADMIN_KEY); // The spend is read again after a change of billing.
    await Promise.all(later.spawned);
  }
});

/** The settings, showing in V3, once they have read the billing, the keys, of which the API keys are those called `names`, the agents' account, the API key, which is `apiKey`, which events the notifier sends, and how long a rented machine has no run before it is given back. */
async function dialog(billing = "subscription", names = ["default"], apiKey = DEFAULT) {
  const { Settings } = await import("../../herdr/mods/hive/settings.js");
  const { pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  world.layout = { id: "root", children: [{ id: "v3-views", active: "v3-settings", children: [] }] };
  pickV3View("settings");
  const cx = context();
  const settings = new Settings(cx);
  world.reads.shift()({ code: 0, stdout: `${billing}\n`, stderr: "" });
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ linear: { set: false }, environment: false, apiKeys: names }), stderr: "" });
  world.reads.shift()({ code: 0, stdout: JSON.stringify(OWN), stderr: "" });
  world.reads.shift()({ code: 0, stdout: JSON.stringify(apiKey), stderr: "" });
  world.reads.shift()({ code: 0, stdout: JSON.stringify({ on: ["needs-human", "failed", "waiting-on-you"], problem: null }), stderr: "" });
  world.reads.shift()({ code: 0, stdout: "1\n", stderr: "" });
  await Promise.all(cx.spawned);
  return settings;
}

/** Each row is what the dialog reads of the API key as it opens, the key that is then clicked, or null for none, what api-key.ts answers to that, and what the section then says, in which colour. */
const KEY_CLICKS: [what: string, read: Reading["apiKey"], click: number | null, answer: Reading["apiKey"], says: string, color: string][] = [
  ["a click on work", DEFAULT, 1, PAYS("work"), "Agents: API work", "muted"],
  ["a click on default once work is missing", PAYS("work", true), 0, DEFAULT, "Agents: API default", "muted"],
  ["a dialog that finds the key missing", PAYS("work", true), null, null, "Agents: API work missing", "ansi1"],
];
for (const [what, read, click, answer, says, color] of KEY_CLICKS) {
  test(`after ${what} in the settings, the section says ${says} at once`, async () => {
    const { section, start } = await open();
    world.reads.shift()(printed("api", { "me@acme.test": 20 }));
    await Promise.all(start.spawned);
    assert.deepEqual(billed(section), [{ text: "Agents: API default", color: "muted" }]);
    const settings = await dialog("api", ["default", "work"], read);
    if (click !== null) {
      const cx = context();
      drawn(settings.draw(THEME)).ids.get(`settings-api-key-${click}`).click({}, cx);
      assert.equal(ran("api-key.ts"), 2);
      world.reads.shift()({ code: 0, stdout: JSON.stringify(answer), stderr: "" });
      await Promise.all(cx.spawned);
    }
    assert.deepEqual(billed(section), [{ text: says, color }]);
    assert.equal(ran("limits.ts"), 1, "the section hasn't read again");
  });
}

/** The names and figures that the section draws wide, and what its narrow tooltip says of them. */
function shows(section: any) {
  return { wide: figures(section), tip: (drawn(section.draw(THEME, true)).ids.get("limits-0").tip as string).split(" hive's agents")[0]! };
}

/** How often the panel has run the script `name`. */
const ran = (name: string) => world.asked.filter(([, [script]]: [string, string[]]) => script!.endsWith(`/${name}`)).length;

/** Of each account's row in the dialog's Usage part, whether it can be clicked and whether it is marked. */
function rows(settings: any) {
  const { ids } = drawn(settings.draw(THEME));
  const found: [clickable: boolean, marked: boolean][] = [];
  for (let i = 0; ids.has(`settings-usage-${i}`); i++) {
    const row = ids.get(`settings-usage-${i}`);
    found.push(["click" in row, row.fill === "selected"]); // Any name that isn't there reads as a method of the kit's.
  }
  return found;
}

const PICK = "hive-usage-pick";

test("a click on the second account in the settings has the section show it at once, and keeps the pick", async () => {
  const { section, start } = await open();
  world.reads.shift()(printed("subscription", { "me@acme.test": 20, "b@acme.test": 40 }));
  await Promise.all(start.spawned);
  const settings = await dialog();
  assert.deepEqual(rows(settings), [[true, true], [true, false]]);

  const click = context();
  drawn(settings.draw(THEME)).ids.get("settings-usage-1").click({}, click);
  const { wide, tip } = shows(section);
  assert.deepEqual(wide, ["b@acme.test", "40%"]);
  assert.match(tip, /b@acme\.test.*Weekly: 40%/);
  assert.doesNotMatch(tip, /5-hour/);
  assert.doesNotMatch(tip, /me@acme\.test|20%/);
  assert.deepEqual(billed(section).map(({ text }) => text), ["Agents: me@acme.test"], "the billing line stays");
  assert.deepEqual([world.kept["hive-account"], ran("account.ts")], [OWN, 1], "the agents' account stays, and was only read");
  assert.equal(world.kept[PICK], "b@acme.test");
  assert.deepEqual(rows(settings), [[true, false], [true, true]]);
  assert.equal(ran("limits.ts"), 1, "the section hasn't read again");
});

test("a click on the second account as the agents' has the section name it at once, and the bars stay", async () => {
  const { section, start } = await open();
  world.reads.shift()(printed("subscription", { "me@acme.test": 20, "b@acme.test": 40 }));
  await Promise.all(start.spawned);
  const settings = await dialog();
  const click = context();
  drawn(settings.draw(THEME)).ids.get("settings-account-1").click({}, click);
  assert.deepEqual(billed(section).map(({ text }) => text), ["Agents: me@acme.test"], "not before it is saved");
  world.reads.shift()({ code: 0, stdout: JSON.stringify(IN("b")), stderr: "" });
  await Promise.all(click.spawned);
  assert.deepEqual(billed(section).map(({ text }) => text), ["Agents: b@acme.test"]);
  assert.deepEqual(shows(section).wide, ["me@acme.test", "20%"]);
  assert.deepEqual([world.kept[PICK], rows(settings)], [undefined, [[true, true], [true, false]]]);
  assert.equal(ran("limits.ts"), 1, "the section hasn't read again");
});

/** Each row is the pick that Herdr kept from its last run, the accounts read, which one the section shows and with what figure, and of each dialog row whether it can be clicked and is marked. */
const KEPT: [pick: string | undefined, accounts: Record<string, number>, shown: string[], rows: [boolean, boolean][]][] = [
  [undefined, { "me@acme.test": 20, "b@acme.test": 40 }, ["me@acme.test", "20%"], [[true, true], [true, false]]],
  ["b@acme.test", { "me@acme.test": 20, "b@acme.test": 40 }, ["b@acme.test", "40%"], [[true, false], [true, true]]],
  ["gone@acme.test", { "me@acme.test": 20, "b@acme.test": 40 }, ["me@acme.test", "20%"], [[true, true], [true, false]]],
  ["b@acme.test", { "me@acme.test": 20 }, ["me@acme.test", "20%"], [[false, false]]], // With one account, there is nothing to pick.
];
for (const [pick, accounts, shown, marked] of KEPT) {
  test(`with ${pick ?? "no"} pick kept and ${Object.keys(accounts).length} accounts, the section shows ${shown[0]} as Herdr starts`, async () => {
    const { section, start } = await open(pick === undefined ? {} : { [PICK]: pick });
    world.reads.shift()(printed("subscription", accounts));
    await Promise.all(start.spawned);
    assert.deepEqual(shows(section).wide, shown);
    assert.deepEqual(rows(await dialog()), marked);
  });
}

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
    const { section, start } = await open();
    world.reads.shift()(printed("subscription", { "me@acme.test": used }));
    await Promise.all(start.spawned);
    const { texts, fills } = drawn(section.draw(THEME, false));
    assert.equal(texts.filter(({ text }) => text === (used === null ? "–" : `${used}%`)).length, 1, "only the weekly limit is drawn");
    assert.deepEqual(fills.filter((fill) => fill !== "chrome" && fill !== "surface"), [color]); // Without the section's own, and the bar's track.
  });
}

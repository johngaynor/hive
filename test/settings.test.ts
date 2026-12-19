import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { whoPays } from "../src/billing.ts";
import { API_KEY, KEY, fakeKeychain, setAccount, setBilling, setEnv } from "./fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

const ACCOUNT_SCRIPT = "/home/herdr/mods/hive/account.ts";
/** What keys.ts answers. With nothing said, there is no key anywhere. */
const KEYS = (more: object = {}) => ({ code: 0, stdout: `${JSON.stringify({ linear: { set: false }, anthropic: { set: false }, admin: { set: false }, environment: false, ...more })}\n`, stderr: "" });

/** What account.ts answers when hive's agents work on the account of `folder`, or on claude's own when that is null. */
const ON = (folder: string | null, signIn: string | null = null) => ({ code: 0, stdout: `${JSON.stringify({ folder, signIn })}\n`, stderr: "" });

/** Opens the dialog, which then waits for the billing to be read. `opened` is the `cx` it was made with. What keys.ts and account.ts are asked is kept out of `world`. They have answered `keys` and `account`, or wait for `answerKeys` and `answerAccount` when that is null. */
async function open(more: object = {}, keys: object | null = KEYS(), account: object | null = ON(null)) {
  newWorld(more);
  fakeHerdr();
  const { Settings } = await import("../herdr/mods/hive/settings.js");
  const opened = context();
  const settings = new Settings(opened);
  opened.open = false;
  const asked = world.asked.splice(1, 2);
  assert.deepEqual(asked.map((one: unknown[]) => one.slice(0, 2)), [["node", ["/home/herdr/mods/hive/keys.ts"]], ["node", [ACCOUNT_SCRIPT]]]);
  const [answerKeys, answerAccount] = world.reads.splice(1, 2);
  if (keys !== null) answerKeys(keys);
  if (account !== null) answerAccount(account);
  return { settings, opened, answerKeys, answerAccount };
}

const OK = (key: string, name: string) => ({ code: 0, stdout: JSON.stringify({ team: { key, name } }), stderr: "" });
/** What billing.ts answers when hive's agents are billed so, and when it fails. */
const BILLED = (mode: string) => ({ code: 0, stdout: `${mode}\n`, stderr: "" });
const FAILED = (why: string) => ({ code: 1, stdout: "", stderr: `${why}\n` });

/** Each row is what Linear answers to the first key, what is drawn then, the colour it is in, and whether the team is kept. */
const ANSWERS: [what: string, answer: object, said: string, color: string, kept: object | null][] = [
  ["a team", OK("LAB", "Lab"), "This space's team is Lab (LAB).", "muted", { s1: "LAB" }],
  ["no team", { code: 0, stdout: JSON.stringify({ team: null }), stderr: "" }, "Linear has no team with the key LAB.", "ansi1", null],
  ["no key for Linear", { code: 1, stdout: "", stderr: "Error: LINEAR_API_KEY isn't set\n" }, "LINEAR_API_KEY isn't set", "ansi1", null],
];
for (const [what, answer, said, color, kept] of ANSWERS) {
  test(`Set answers when Linear gives ${what}, is no longer dimmed, and sets a second key`, async () => {
    const { settings, opened } = await open();
    world.reads.shift()(BILLED("subscription"));
    await Promise.all(opened.spawned);
    world.sets = []; // From here on, only what is kept of the team.
    const shows = () => {
      const { texts, ids } = read(settings.draw(THEME));
      return { texts, opacity: ids.get("settings-set").alpha };
    };

    settings.box.set_value("lab");
    const click = context();
    settings.save(click);
    click.open = false; // The call has returned, as it does before Linear answers.
    assert.equal(shows().opacity, 0.5, "Set is dimmed while Linear is asked");
    assert.ok(shows().texts.some(({ text }) => text === "Asking Linear for the team LAB…"));

    world.reads.shift()(answer);
    await Promise.all(click.spawned);
    const after = shows();
    assert.deepEqual(after.texts.filter(({ text }) => text === said), [{ text: said, color }]);
    assert.ok(!after.texts.some(({ text }) => text.includes("no longer valid")));
    assert.equal(after.opacity, 1, "Set is no longer dimmed");
    assert.ok(click.later.notified > 0, "the dialog is drawn again once the answer is in");
    assert.deepEqual(world.sets, kept === null ? [] : [["hive-teams", kept]]);

    settings.box.set_value("ops");
    const again = context();
    settings.save(again);
    again.open = false;
    world.reads.shift()(OK("OPS", "Ops"));
    await Promise.all(again.spawned);
    const second = shows();
    assert.ok(second.texts.some(({ text, color }) => text === "This space's team is Ops (OPS)." && color === "muted"));
    assert.equal(second.opacity, 1);
    assert.deepEqual(world.kept["hive-teams"], { ...(kept ?? {}), s1: "OPS" });
  });
}

const SCRIPT = "/home/herdr/mods/hive/billing.ts";

/** The dialog's Billing part: the choices that are marked as on, whether they are dimmed, and what is said in red. */
function billing(settings: any) {
  const { texts, ids } = read(settings.draw(THEME));
  const choices = ["subscription", "api"].map((mode) => ({ mode, at: ids.get(`settings-billing-${mode}`) }));
  return {
    on: choices.filter(({ at }) => "fill" in at).map(({ mode }) => mode),
    dimmed: choices.map(({ at }) => at.alpha === 0.5),
    red: texts.filter(({ color }) => color === "ansi1").map(({ text }) => text),
    texts: texts.map(({ text }) => text),
    /** Clicks on a choice as it is drawn now. */
    click: (mode: string) => {
      const cx = context();
      ids.get(`settings-billing-${mode}`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

/** Each row is how hive's agents are billed, the other choice, and the spaces there are, or null for one that is open. */
const CHOICES: [was: string, other: string, spaces: object[] | null][] = [
  ["subscription", "api", null],
  ["api", "subscription", null],
  ["subscription", "api", []],
];
for (const [was, other, spaces] of CHOICES) {
  test(`with ${spaces === null ? "a" : "no"} space open, Billing marks ${was} once that is read, and a click sets ${other}, which is marked once it is saved`, async () => {
    // What another part of the panel was last told may be old, so it isn't marked.
    const { settings, opened } = await open({ spaces, kept: { "hive-billing": other } });
    assert.deepEqual(world.asked, [["node", [SCRIPT]]]);
    assert.deepEqual([billing(settings).on, billing(settings).dimmed], [[], [true, true]], "nothing is marked before the read ends");
    billing(settings).click(other);
    assert.equal(world.asked.length, 1, "a click does nothing before the read ends");

    world.reads.shift()(BILLED(was));
    await Promise.all(opened.spawned);
    assert.equal(opened.later.notified, 3, "the dialog is drawn again after each of its three reads");
    const before = billing(settings);
    assert.deepEqual([before.on, before.dimmed, before.red], [[was], [false, false], []]);
    assert.ok(before.texts.some((text) => /cards and routines on this computer, from their next step on, and not chats/.test(text)));
    assert.equal(world.kept["hive-billing"], was);
    before.click(was);
    assert.equal(world.asked.length, 1, "a click on the one that is on does nothing");

    const { spawned, notified } = before.click(other);
    before.click(other); // It can come before the choices are drawn as dimmed.
    assert.deepEqual(world.asked.slice(1), [["node", [SCRIPT, other]]]);
    assert.equal(notified, 1);
    assert.deepEqual([billing(settings).on, billing(settings).dimmed], [[was], [true, true]], "the old one is on until the new one is saved");
    world.reads.shift()(BILLED(other));
    await Promise.all(spawned);
    const after = billing(settings);
    assert.deepEqual([after.on, after.dimmed, after.red], [[other], [false, false], []]);
    assert.equal(world.kept["hive-billing"], other);
  });
}

/** Each row is what billing.ts answers, in turn, to the read as the dialog opens, to a click on API, and to the read after that, and then what is marked. */
const TROUBLE: [what: string, answers: object[], on: string[]][] = [
  ["the read fails", [FAILED("no")], []],
  ["the save fails", [BILLED("subscription"), FAILED("no"), BILLED("subscription")], ["subscription"]],
  ["the save fails, and so does the read after it", [BILLED("subscription"), FAILED("no"), FAILED("nor this")], []],
];
for (const [what, [first, ...rest], on] of TROUBLE) {
  test(`when ${what}, Billing says why and marks ${on[0] ?? "nothing"}, and API can be clicked`, async () => {
    const { settings, opened } = await open({ kept: { "hive-billing": "api" } }); // From an earlier time that it was open.
    world.reads.shift()(first);
    await Promise.all(opened.spawned);
    if (rest.length > 0) {
      const { spawned } = billing(settings).click("api");
      for (const answer of rest) {
        world.reads.shift()(answer);
        await setImmediate(); // The next read starts once this one has failed.
      }
      await Promise.all(spawned);
    }
    const now = billing(settings);
    assert.deepEqual([now.on, now.dimmed, now.red], [on, [false, false], ["no"]]);
    assert.equal(world.kept["hive-billing"], on[0] ?? null);
    now.click("api");
    assert.deepEqual(world.asked.at(-1), ["node", [SCRIPT, "api"]]);
  });
}

/** An account that the Usage section shares, with the folders that are signed in to it. */
const SIGNED_IN = (name: string | null, ...folders: (string | null)[]) => ({ name, folders, limits: null, problem: null });
const OWN = SIGNED_IN("me@acme.test", null, "again");
const SECOND = SIGNED_IN("b@acme.test", "b", "b2");
const UNNAMED = "The account claude is signed in to";
const SIGN_IN = "CLAUDE_CONFIG_DIR=~/.hive/accounts/gone claude auth login";

/** The dialog's part for the agents' account: each choice by its name, with those that are on, whether all are dimmed, and what is said in red. */
function accounts(settings: any) {
  const { texts, ids } = read(settings.draw(THEME));
  const choices: any[] = [];
  while (ids.has(`settings-account-${choices.length}`)) choices.push(ids.get(`settings-account-${choices.length}`));
  return {
    names: choices.map(({ tip }) => tip),
    on: choices.filter((choice) => "fill" in choice).map(({ tip }) => tip),
    dimmed: choices.map(({ alpha }) => alpha === 0.5),
    red: texts.filter(({ color }) => color === "ansi1").map(({ text }) => text),
    texts: texts.map(({ text }) => text),
    /** Clicks on the choice called `name` as it is drawn now. */
    click: (name: string) => {
      const cx = context();
      choices.find(({ tip }) => tip === name).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

/** Each row is the folder of the agents' account, the accounts that the Usage section shared, the names of the choices, the one that is marked, the one to click, and what account.ts is then given, or null when it isn't run. */
const PICKS: [folder: string | null, usage: object[], names: string[], on: string, click: string, given: string[] | null][] = [
  [null, [OWN, SECOND], ["me@acme.test", "b@acme.test"], "me@acme.test", "b@acme.test", ["--folder", "b"]],
  [null, [OWN, SECOND], ["me@acme.test", "b@acme.test"], "me@acme.test", "me@acme.test", null],
  ["b", [OWN, SECOND], ["me@acme.test", "b@acme.test"], "b@acme.test", "me@acme.test", ["--default"]],
  ["b2", [OWN, SECOND], ["me@acme.test", "b@acme.test"], "b@acme.test", "b@acme.test", null],
  ["again", [OWN, SECOND], ["me@acme.test", "b@acme.test"], "me@acme.test", "me@acme.test", ["--default"]],
  [null, [SIGNED_IN(null, null), SECOND], [UNNAMED, "b@acme.test"], UNNAMED, "b@acme.test", ["--folder", "b"]],
  ["new", [OWN], ["me@acme.test", "new"], "new", "new", null], // Made since the accounts were read.
];
for (const [folder, usage, names, on, click, given] of PICKS) {
  test(`with the agents on ${folder ?? "claude's own account"} of ${names.join(" and ")}, ${on} is marked, and a click on ${click} ${given === null ? "does nothing" : `gives account.ts ${given.join(" ")}`}`, async () => {
    // What another part of the panel was last told may be old, so it isn't marked.
    const { settings, opened, answerAccount } = await open({ kept: { "hive-usage": usage, "hive-account": { folder: "old", signIn: null } } }, KEYS(), null);
    world.reads.shift()(BILLED("subscription"));
    await setImmediate();
    const waiting = accounts(settings);
    assert.deepEqual([waiting.on, waiting.dimmed.every(Boolean)], [[], true], "nothing is marked before the read ends");
    waiting.click(waiting.names[0]);
    assert.equal(world.asked.length, 1, "a click does nothing before the read ends");

    answerAccount(ON(folder));
    await Promise.all(opened.spawned);
    const before = accounts(settings);
    assert.deepEqual([before.names, before.on, before.dimmed.some(Boolean), before.red], [names, [on], false, []]);
    assert.deepEqual(world.kept["hive-account"], { folder, signIn: null });

    const { spawned } = before.click(click);
    assert.deepEqual(world.asked.slice(1), given === null ? [] : [["node", [ACCOUNT_SCRIPT, ...given]]]);
    if (given === null) return;
    before.click(click); // It can come before the choices are drawn as dimmed.
    assert.equal(world.asked.length, 2);
    assert.deepEqual([accounts(settings).on, accounts(settings).dimmed.every(Boolean)], [[on], true], "the old one is on until the new one is saved");
    const saved = given[1] ?? null;
    world.reads.shift()(ON(saved));
    await Promise.all(spawned);
    const after = accounts(settings);
    assert.deepEqual([after.on, after.dimmed.some(Boolean), after.red], [[click], false, []]);
    assert.deepEqual(world.kept["hive-account"], { folder: saved, signIn: null });
  });
}

test("until the Usage section has read the accounts, the dialog says that they are being read, with no choice", async () => {
  const { settings, opened } = await open();
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  assert.deepEqual(accounts(settings).names, []);
  assert.ok(accounts(settings).texts.includes("Reading your Claude accounts…"));
});

/** Each row is what account.ts answers, in turn, to the read as the dialog opens, to a click on the second account, and to the read after that, and then what is marked, what is said in red, and what the sidebar is told. */
const ACCOUNT_TROUBLE: [what: string, answers: object[], on: string[], red: RegExp[], shared: object | null][] = [
  ["the read fails", [FAILED("no")], [], [/^no$/], null],
  ["the save fails", [ON(null), FAILED("no"), ON(null)], ["me@acme.test"], [/^no$/], { folder: null, signIn: null }],
  ["the save fails, and so does the read after it", [ON(null), FAILED("no"), FAILED("nor this")], [], [/^no$/], null],
  ["the folder is missing", [ON("gone", SIGN_IN)], [], [/\bgone\b.* missing.*CLAUDE_CONFIG_DIR=~\/\.hive\/accounts\/gone claude auth login$/], { folder: "gone", signIn: SIGN_IN }],
];
for (const [what, [first, ...rest], on, red, shared] of ACCOUNT_TROUBLE) {
  test(`when ${what}, the dialog says so of the agents' account in red, marks ${on[0] ?? "nothing"}, and another can be picked`, async () => {
    // The folder that is missing may still be in what was read last, and what was shared of the agents' account is old.
    const { settings, opened } = await open({ kept: { "hive-usage": [OWN, SIGNED_IN("b@acme.test", "gone", "b")], "hive-account": { folder: "b", signIn: null } } }, KEYS(), first);
    world.reads.shift()(BILLED("subscription"));
    await Promise.all(opened.spawned);
    if (rest.length > 0) {
      const { spawned } = accounts(settings).click("b@acme.test");
      for (const answer of rest) {
        world.reads.shift()(answer);
        await setImmediate(); // The next read starts once this one has failed.
      }
      await Promise.all(spawned);
    }
    const now = accounts(settings);
    assert.deepEqual([now.on, now.dimmed, now.red.length], [on, [false, false], red.length]);
    red.forEach((says, i) => assert.match(now.red[i]!, says));
    assert.deepEqual(world.kept["hive-account"], shared);

    const { spawned } = now.click("b@acme.test");
    const folder = what === "the folder is missing" ? "b" : "gone";
    assert.deepEqual(world.asked.at(-1), ["node", [ACCOUNT_SCRIPT, "--folder", folder]]);
    world.reads.shift()(ON(folder));
    await Promise.all(spawned);
    assert.deepEqual([accounts(settings).on, accounts(settings).red], [["b@acme.test"], []]);
  });
}

const SET = (name: string) => [`The ${name} key is set in the macOS keychain.`, "muted"];
const UNSET = (name: string) => [`No ${name} key is set in the macOS keychain.`, "muted"];
const UNKNOWN = (name: string, why: string) => [`hive can't tell whether the ${name} key is in the macOS keychain: ${why}`, "ansi1"];
const FIRST = ["LINEAR_API_KEY is set in the environment that Herdr runs programs with, and goes before the keychain's key.", "muted"];

/** What is said of a key, each with its colour, and the button, from the top. */
type Lines = (string | string[])[];

/** Each row is whether a space is open, what keys.ts answers, and what is then shown of Linear's key, of Anthropic's and of the Admin key. */
const KEY_LINES: [what: string, space: boolean, answer: object, linear: Lines, anthropic: Lines, admin: Lines][] = [
  ["only Linear's is set", true, KEYS({ linear: { set: true } }), [SET("Linear"), "Remove"], [UNSET("Anthropic")], [UNSET("Admin")]],
  ["only Anthropic's is set, with no space open", false, KEYS({ anthropic: { set: true } }), [UNSET("Linear")], [SET("Anthropic"), "Remove"], [UNSET("Admin")]],
  ["only the Admin key is set", true, KEYS({ admin: { set: true } }), [UNSET("Linear")], [UNSET("Anthropic")], [SET("Admin"), "Remove", "Set", "Set"]], // Those of the monthly credit and its day.
  ["LINEAR_API_KEY is set too, with no space open", false, KEYS({ linear: { set: true }, environment: true }), [SET("Linear"), "Remove", FIRST], [UNSET("Anthropic")], [UNSET("Admin")]],
  ["only Linear's can't be read, and LINEAR_API_KEY is set", true, KEYS({ linear: { problem: "It is locked." }, environment: true }), [UNKNOWN("Linear", "It is locked."), FIRST], [UNSET("Anthropic")], [UNSET("Admin")]],
  ["keys.ts fails", true, FAILED("no"), [UNKNOWN("Linear", "no")], [UNKNOWN("Anthropic", "no")], [UNKNOWN("Admin", "no")]],
];
for (const [what, space, answer, linear, anthropic, admin] of KEY_LINES) {
  test(`the Linear and the Claude section each say how their key stands when ${what}`, async () => {
    const { settings, opened, answerKeys } = await open(space ? {} : { spaces: [] }, null, null);
    /** The headings, the controls, and what is said of the keys, from the top. */
    const shown = () =>
      read(settings.draw(THEME)).texts
        .filter(({ text }) => ["Linear", "Linear team", "Set", "Claude", "Billing", "Subscription", "API", "Remove"].includes(text) || /the macOS keychain|LINEAR_API_KEY/.test(text))
        .map(({ text, color }) => (/ /.test(text) && text !== "Linear team" ? [text, color] : text));
    const laidOut = (linear: Lines, anthropic: Lines, admin: Lines) => ["Linear", "Linear team", ...(space ? ["Set"] : []), ...linear, "Claude", "Billing", "Subscription", "API", ...anthropic, ...admin];
    const reading = (name: string) => [[`Looking for the ${name} key in the macOS keychain…`, "muted"]];
    assert.deepEqual(shown(), laidOut(reading("Linear"), reading("Anthropic"), reading("Admin")));

    answerKeys(answer);
    await setImmediate(); // The billing isn't read yet, which the keys don't wait for.
    assert.deepEqual(shown(), laidOut(linear, anthropic, admin));
    assert.equal(opened.later.notified, 1);
  });
}

/** An account as the Usage section shares it, with how much of each limit is used, or null for one with no figure. */
const ACCOUNT = (name: string | null, fiveHour: number | null, weekly: number | null) => {
  const limit = (used: number | null, resets: string) => (used === null ? null : { used, resets, resetsAt: new Date(2100, 0, 1).getTime() });
  return { name, limits: { asOf: Date.now(), fiveHour: limit(fiveHour, "3pm"), weekly: limit(weekly, "Mon 6am") }, problem: null };
};
const FIGURES = (fiveHour: string[], weekly: string[]) => [["5-hour", "muted"], fiveHour, ...(fiveHour[0] === "–" ? [] : [["3pm", "muted"]]), ["Weekly", "muted"], weekly, ...(weekly[0] === "–" ? [] : [["Mon 6am", "muted"]])];
const NAMED = (name: string) => [name, "foreground"];
const PROBLEM = "Claude Code can't say how much is used: no answer";

/** Each row is what the Usage section last shared of the accounts, or undefined before its first read in this run of Herdr, and what the dialog's Usage part then shows, each text with its colour. */
const USAGES: [what: string, shared: object[] | undefined, shown: string[][]][] = [
  ["nothing is read yet", undefined, [["Reading the usage of your Claude accounts…", "muted"]]],
  ["two accounts have figures", [ACCOUNT("me@acme.test", 20, 56), ACCOUNT("b@acme.test", null, 40)], [
    NAMED("me@acme.test"), ...FIGURES(["20%", "foreground"], ["56%", "foreground"]),
    NAMED("b@acme.test"), ...FIGURES(["–", "dim"], ["40%", "foreground"]),
  ]],
  ["one has no limits", [ACCOUNT("me@acme.test", 76, 100), { name: "out", limits: null, problem: null }], [
    NAMED("me@acme.test"), ...FIGURES(["76%", "foreground"], ["100%", "foreground"]),
    NAMED("out"), ["None: signed out, or on an API key.", "dim"],
  ]],
  ["one has a problem, and the read of another failed", [ACCOUNT("me@acme.test", 20, 56), { name: "broken", limits: null, problem: PROBLEM }, { name: null, limits: null, problem: "node ended with 1" }], [
    NAMED("me@acme.test"), ...FIGURES(["20%", "foreground"], ["56%", "foreground"]),
    NAMED("broken"), [PROBLEM, "ansi1"],
    ["node ended with 1", "ansi1"],
  ]],
];
for (const [what, shared, shown] of USAGES) {
  test(`under Claude, Usage shows each account's figures when ${what}`, async () => {
    const { settings } = await open(shared === undefined ? {} : { kept: { "hive-usage": shared } });
    const { texts } = read(settings.draw(THEME));
    const usage = texts.findIndex(({ text }) => text === "Usage");
    const key = texts.findIndex(({ text }) => text === "Anthropic key");
    assert.ok(usage > texts.findIndex(({ text }) => text === "API"), "it comes after Billing's choices");
    assert.equal(texts[usage]!.color, "foreground");
    assert.match(texts[usage + 1]!.text, /^How much of each Claude account's limits is used/);
    assert.deepEqual(texts.slice(usage + 2, key).filter(({ text }) => text !== "").map(({ text, color }) => [text, color]), shown);
  });
}

/** Each key that the dialog can save: what it calls it, its item in the keychain, the key as it is pasted into the box, the file that it goes through, the button that saves it, and what is said meanwhile. */
const SAVED = {
  linear: { name: "Linear", item: "hive-linear", pasted: "lin_api_pasted", file: "/home/.hive/keys/linear", button: "settings-key-save", saving: "Checking the key with Linear…" },
  anthropic: { name: "Anthropic", item: "hive-anthropic", pasted: "sk-ant-pasted", file: "/home/.hive/keys/anthropic", button: "settings-anthropic-key-save", saving: "Saving the key…" },
  admin: { name: "Admin", item: "hive-anthropic-admin", pasted: "sk-ant-admin-pasted", file: "/home/.hive/keys/admin", button: "settings-admin-key-save", saving: "Saving the key…" },
};
type Key = keyof typeof SAVED;
const ALL: Key[] = ["linear", "anthropic", "admin"];
const otherThan = (key: Key): Key => (key === "linear" ? "anthropic" : "linear");
const KEYS_SCRIPT = "/home/herdr/mods/hive/keys.ts";
const SPEND_SCRIPT = "/home/herdr/mods/hive/spend.ts";
const READY = (key: Key) => ({ code: 0, stdout: `${SAVED[key].file}\n`, stderr: "" });
/** The button beside a key that is set. */
const REMOVE = ["Remove", "foreground"];
/** What is said while spend.ts reads the spend, which it does once the Admin key is set. */
const READING_SPEND = ["Reading the API spend this month…", "muted"];
const readingIf = (key: Key) => (key === "admin" ? [READING_SPEND] : []);

/** Opens the dialog with a key pasted in the box of `key`, and no key in the keychain so far. */
async function openWithKey(key: Key) {
  const { settings, opened } = await open();
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  world.asked = [];
  settings.keyBoxes[key].set_value(SAVED[key].pasted);
  /** What is shown below the box of a key, in its section, and whether its Save is dimmed. */
  const shows = (of = key) => {
    const { texts, ids } = read(settings.draw(THEME));
    const at = (heading: string) => texts.findIndex(({ text }) => text === heading);
    // Each key's part ends where the next begins. The Admin key's ends at the monthly credit, when that is there, and else at Layout, the section after Claude's.
    const section = texts.slice(...({ linear: [0, at("Claude")], anthropic: [at("Anthropic key"), at("Admin key")], admin: [at("Admin key"), at("Monthly credit") === -1 ? at("Layout") : at("Monthly credit")] } as const)[of]);
    const said = section.slice(section.findIndex(({ text }) => text === "Save") + 1);
    return { said: said.map(({ text, color }) => [text, color]), dimmed: ids.get(SAVED[of].button).alpha === 0.5 };
  };
  return { settings, shows };
}

/** Each row is a way to save a key. */
const SAVES: [how: string, save: (settings: any, key: Key, cx: object) => void][] = [
  ["Enter", (settings, key, cx) => settings.keyBoxes[key].handlers.submit({}, cx)],
  ["a click on Save", (settings, key, cx) => read(settings.draw(THEME)).ids.get(SAVED[key].button).click({}, cx)],
];
for (const key of ALL) for (const [how, save] of SAVES) {
  const { name, pasted, file, saving } = SAVED[key];
  const other = otherThan(key);
  test(`${how} saves the pasted ${name} key through a file, and the box is then empty and the dialog says that a key is set`, async () => {
    const { settings, shows } = await openWithKey(key);
    settings.keyBoxes[other].set_value(SAVED[other].pasted);
    assert.equal(settings.keyBoxes[key].masked, true, "the box hides what is typed");
    const cx = context();
    save(settings, key, cx);
    cx.open = false;
    for (const again of ALL) save(settings, again, context()); // It can come before the buttons are drawn as dimmed.
    assert.deepEqual(world.asked, [["node", [KEYS_SCRIPT, "--ready", key]]], "only one key is saved at a time");
    assert.deepEqual(shows(), { said: [[saving, "muted"], UNSET(name)], dimmed: true });
    const untouched = [UNSET(SAVED[other].name)];
    assert.deepEqual(shows(other), { said: untouched, dimmed: true });

    world.reads.shift()(READY(key));
    await setImmediate();
    assert.deepEqual(world.written, [[file, pasted, null]]);
    assert.deepEqual(world.asked[1].slice(0, 2), ["node", [KEYS_SCRIPT, "--save", key]]);

    world.reads.shift()({ code: 0, stdout: "", stderr: "" });
    await setImmediate();
    assert.deepEqual(world.asked[2].slice(0, 2), ["node", [KEYS_SCRIPT]], "the keychain is looked at again");
    assert.deepEqual(shows(), { said: [[`Looking for the ${name} key in the macOS keychain…`, "muted"]], dimmed: true });
    assert.deepEqual(shows(other), { said: untouched, dimmed: true });
    world.reads.shift()(KEYS({ [key]: { set: true } }));
    await Promise.all(cx.spawned);
    assert.deepEqual([settings.keyBoxes[key].value(), settings.keyBoxes[other].value()], ["", SAVED[other].pasted]);
    assert.deepEqual(shows(), { said: [SET(name), REMOVE, ...readingIf(key)], dimmed: false });
    assert.deepEqual(shows(other), { said: untouched, dimmed: false });
    assert.deepEqual(world.asked.slice(3).map((asked: unknown[]) => asked.slice(0, 2)), key === "admin" ? [["node", [SPEND_SCRIPT]]] : [], "the spend is read once an Admin key is saved");
    assert.ok(!JSON.stringify(world.asked).includes(pasted), "the key is in no command's arguments");
  });
}

/** Each row is why a key isn't kept, which key, what Herdr fails to write the file with, what its calls end with in turn before the keychain is looked at again, what is said, and whether the file is to be deleted. */
const UNSAVED: [what: string, key: Key, unwritable: string | null, ends: object[], said: string, deleted: boolean][] = [
  ["Linear refuses it", "linear", null, [READY("linear"), { code: 1, stdout: "", stderr: "(node:1) Warning: x\nError: Linear refused the key in the box.\n" }, {}], "Linear refused the key in the box.", true],
  ["the script that saves it can't start", "linear", null, [READY("linear"), Promise.reject(new Error("No such program: node")), {}], "No such program: node", true],
  ["the file can't be written, and Herdr quotes it", "linear", `can't write ${SAVED.linear.pasted}`, [READY("linear"), {}], "hive couldn't write the key to the file /home/.hive/keys/linear, which its script reads it from.", true],
  ["the folder for the file can't be made", "linear", null, [{ code: 1, stdout: "", stderr: "Error: EACCES: permission denied\n" }], "EACCES: permission denied", false],
  ["what is in Anthropic's box isn't a key", "anthropic", null, [READY("anthropic"), { code: 1, stdout: "", stderr: "Error: What is in the box isn't a key.\n" }, {}], "What is in the box isn't a key.", true],
  ["what is in the Admin key's box isn't a key", "admin", null, [READY("admin"), { code: 1, stdout: "", stderr: "Error: What is in the box isn't a key.\n" }, {}], "What is in the box isn't a key.", true],
];
for (const [what, key, unwritable, ends, said, deleted] of UNSAVED) {
  const { name, pasted, file } = SAVED[key];
  for (const end of ends) if (end instanceof Promise) end.catch(() => {}); // It is only awaited once its test runs.
  test(`when ${what}, the dialog says why in red, keeps the box as it was, and shows none of the key`, async () => {
    const { settings, shows } = await openWithKey(key);
    world.unwritable = unwritable;
    const cx = context();
    settings.saveKey(key, cx);
    cx.open = false;
    for (const end of ends) {
      world.reads.shift()(end);
      await setImmediate();
    }
    assert.deepEqual(world.asked.filter(([command]: [string]) => command === "rm"), deleted ? [["rm", ["-f", file]]] : []);
    world.reads.shift()(KEYS({ [key]: { set: true } }));
    await Promise.all(cx.spawned);
    assert.deepEqual(shows(), { said: [[said, "ansi1"], SET(name), REMOVE, ...readingIf(key)], dimmed: false });
    assert.equal(settings.keyBoxes[key].value(), pasted);
    assert.ok(!JSON.stringify([world.asked, read(settings.draw(THEME)).texts]).includes(pasted));
  });
}

for (const key of ALL) {
  test(`saving an empty box for the ${SAVED[key].name} key says so, and runs nothing`, async () => {
    const { settings, shows } = await openWithKey(key);
    settings.keyBoxes[key].set_value(" ");
    settings.saveKey(key, context());
    assert.deepEqual(shows(), { said: [["The box is empty. Paste a key to save it.", "ansi1"], UNSET(SAVED[key].name)], dimmed: false });
    assert.deepEqual([world.asked, world.written], [[], []]);
  });
}

/** The dialog's keys: what is said of them, each with its colour, how opaque each Remove button is, and a click on one as it is drawn now. */
function removal(settings: any) {
  const { texts, ids } = read(settings.draw(THEME));
  return {
    said: texts.filter(({ text }) => /the macOS keychain|^Removing/.test(text)).map(({ text, color }) => [text, color]),
    spend: texts.filter(({ text }) => /API spend/.test(text)).map(({ text, color }) => [text, color]),
    opacity: Object.fromEntries(ALL.flatMap((key) => (ids.has(`settings-remove-${key}`) ? [[key, ids.get(`settings-remove-${key}`).alpha]] : []))),
    click: (key: string) => {
      const cx = context();
      ids.get(`settings-remove-${key}`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

const BOTH_SET = KEYS({ linear: { set: true }, anthropic: { set: true } });
const ALL_SET = KEYS({ linear: { set: true }, anthropic: { set: true }, admin: { set: true } });
const DONE = { code: 0, stdout: "", stderr: "" };
/** What spend.ts answers when the organization has spent `cents` this month, by figures from `refreshedAt`. */
const SPENT = (cents: number, refreshedAt: string | null) => ({ code: 0, stdout: `${JSON.stringify({ spend: { cents, refreshedAt } })}\n`, stderr: "" });
const LINE = ["API spend this month: about $0.00", "muted"];

/** Each row is the key to remove, its item, what is said while it is removed, and after. */
const REMOVES: [key: Key, item: string, removing: string[][], left: string[][]][] = [
  ["linear", "hive-linear", [SET("Linear"), ["Removing the Linear key…", "muted"], SET("Anthropic"), SET("Admin")], [UNSET("Linear"), SET("Anthropic"), SET("Admin")]],
  ["anthropic", "hive-anthropic", [SET("Linear"), SET("Anthropic"), ["Removing the Anthropic key…", "muted"], SET("Admin")], [SET("Linear"), UNSET("Anthropic"), SET("Admin")]],
  ["admin", "hive-anthropic-admin", [SET("Linear"), SET("Anthropic"), SET("Admin"), ["Removing the Admin key…", "muted"]], [SET("Linear"), SET("Anthropic"), UNSET("Admin")]],
];
for (const [key, item, removing, left] of REMOVES) {
  test(`Remove beside the ${key} key has ${item} removed, and the dialog then says that it isn't set, and that the others still are`, async () => {
    const { settings, opened } = await open({}, ALL_SET);
    world.reads.shift()(BILLED("subscription"));
    await Promise.all(opened.spawned);
    world.reads.shift()(SPENT(0, null)); // The Admin key is set, so the spend is read.
    await Promise.all(opened.spawned);
    world.asked = [];
    const others = ALL.filter((one) => one !== key);

    const before = removal(settings);
    assert.deepEqual([before.opacity, before.spend], [{ linear: 1, anthropic: 1, admin: 1 }, [LINE]]);
    const { spawned, notified, later } = before.click(key);
    before.click(key); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.asked.map((asked: unknown[]) => asked.slice(0, 2)), [["node", [KEYS_SCRIPT, "remove", item]]]);
    assert.equal(notified, 1);
    assert.deepEqual(removal(settings).said, removing, "it is set until it is removed");
    assert.deepEqual(removal(settings).opacity, { ...Object.fromEntries(others.map((one) => [one, 1])), [key]: 0.5 });

    world.reads.shift()(DONE);
    await Promise.all(spawned);
    const after = removal(settings);
    assert.deepEqual(after.said, left);
    assert.deepEqual(after.opacity, Object.fromEntries(others.map((one) => [one, 1])));
    assert.deepEqual(after.spend, key === "admin" ? [] : [LINE], "the spend goes with the Admin key");
    assert.equal(world.asked.length, 1, "nothing more is run");
    assert.equal(later.notified, 1);
  });
}

/** The time `hours` ago, as Anthropic gives it. */
const AGO = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const ADMIN_REFUSED = "Anthropic refused the Admin key. Create one in the Claude Console, under Admin keys, and save it here.";
const CANT = (why: string) => [`hive can't show the API spend this month: ${why}`, "ansi1"];

const [FOUR_HOURS, MINUTES] = [AGO(4.5), AGO(0.34)];
const UNREAD_SPEND = "spend.ts gave an answer that can't be read.";
/** What spend.ts answers when the organization has spent `cents` since the credit day, 4 hours ago, of which `used` is of the credit, which is `dollars` on `day`. */
const CREDITED = (cents: number, used: number, dollars: number | null, day: number | null) => ({ code: 0, stdout: `${JSON.stringify({ spend: { cents, refreshedAt: FOUR_HOURS, used }, credit: { dollars, day } })}\n`, stderr: "" });

/** Each row is what spend.ts answers, what is then said of the spend under the Admin key, and what the dialog shares of it. */
const SPENDS: [what: string, answer: object, said: string[][], shared: object | null][] = [
  ["a total from 4 hours ago", SPENT(123456, FOUR_HOURS), [["API spend this month: about $1,234.56, as of 4h ago", "muted"]], { spend: { cents: 123456, refreshedAt: FOUR_HOURS } }],
  ["a total from 20 minutes ago", SPENT(1250, MINUTES), [["API spend this month: about $12.50, as of under 1h ago", "muted"]], { spend: { cents: 1250, refreshedAt: MINUTES } }],
  ["a total under the monthly credit", CREDITED(1234, 1234, 200, 15), [["API credit: about $12.34 of $200 used, as of 4h ago", "muted"]], { spend: { cents: 1234, refreshedAt: FOUR_HOURS, used: 1234 }, credit: { dollars: 200, day: 15 } }],
  ["a total over the monthly credit", CREDITED(41280, 20000, 200, 15), [["API credit: $200 of $200 used, as of 4h ago. The rest is from purchased credits.", "muted"]], { spend: { cents: 41280, refreshedAt: FOUR_HOURS, used: 20000 }, credit: { dollars: 200, day: 15 } }],
  ["a total over a credit of dollars and cents, with no figures' age", { code: 0, stdout: JSON.stringify({ spend: { cents: 41280, refreshedAt: null, used: 19950 }, credit: { dollars: 199.5, day: 31 } }), stderr: "" }, [["API credit: $199.50 of $199.50 used. The rest is from purchased credits.", "muted"]], { spend: { cents: 41280, refreshedAt: null, used: 19950 }, credit: { dollars: 199.5, day: 31 } }],
  ["only a monthly credit, and no day", { code: 0, stdout: JSON.stringify({ spend: { cents: 1234, refreshedAt: FOUR_HOURS }, credit: { dollars: 200, day: null } }), stderr: "" }, [["API spend this month: about $12.34, as of 4h ago", "muted"]], { spend: { cents: 1234, refreshedAt: FOUR_HOURS }, credit: { dollars: 200, day: null } }],
  ["no figures for the month yet", SPENT(0, null), [LINE], { spend: { cents: 0, refreshedAt: null } }],
  ["the total of the key that pays", { code: 0, stdout: JSON.stringify({ spend: { cents: 1234, refreshedAt: FOUR_HOURS }, key: "work" }), stderr: "" }, [["API spend of work this month: about $12.34, as of 4h ago", "muted"]], { spend: { cents: 1234, refreshedAt: FOUR_HOURS }, key: "work" }],
  ["the total of the key that pays, from the credit day, with nothing of the organization's credit", { code: 0, stdout: JSON.stringify({ spend: { cents: 41280, refreshedAt: FOUR_HOURS }, key: "work", credit: { dollars: 200, day: 15 } }), stderr: "" }, [["API spend of work since the credit day: about $412.80, as of 4h ago", "muted"]], { spend: { cents: 41280, refreshedAt: FOUR_HOURS }, key: "work", credit: { dollars: 200, day: 15 } }],
  ["spend.ts names a key with what isn't a name", { code: 0, stdout: JSON.stringify({ spend: { cents: 1234, refreshedAt: FOUR_HOURS }, key: 7 }), stderr: "" }, [CANT(UNREAD_SPEND)], { problem: UNREAD_SPEND }],
  ["Anthropic refuses the key", { code: 0, stdout: `${JSON.stringify({ problem: ADMIN_REFUSED })}\n`, stderr: "" }, [CANT(ADMIN_REFUSED)], { problem: ADMIN_REFUSED }],
  ["spend.ts fails", FAILED("Error: boom"), [CANT("boom")], { problem: "boom" }],
  ["spend.ts prints what isn't JSON", { code: 0, stdout: "{", stderr: "" }, [CANT(UNREAD_SPEND)], { problem: UNREAD_SPEND }],
  ["spend.ts prints a total that isn't a number", { code: 0, stdout: JSON.stringify({ spend: { cents: "lots", refreshedAt: null } }), stderr: "" }, [CANT(UNREAD_SPEND)], { problem: UNREAD_SPEND }],
  ["the key has gone meanwhile", { code: 0, stdout: `${JSON.stringify({ spend: null })}\n`, stderr: "" }, [], null],
];
for (const [what, answer, said, shared] of SPENDS) {
  test(`with an Admin key, the Claude section shows the API spend this month under it once spend.ts has read it, when ${what}`, async () => {
    const { settings, opened } = await open({}, KEYS({ admin: { set: true } }));
    world.reads.shift()(BILLED("api"));
    await Promise.all(opened.spawned);
    /** What is said of the spend, between the Admin key's part and the monthly credit. */
    const spent = () => {
      const { texts } = read(settings.draw(THEME));
      const part = texts.slice(texts.findIndex(({ text }) => text === "Admin key"), texts.findIndex(({ text }) => text === "Monthly credit"));
      return part.slice(part.findIndex(({ text }) => text === "Remove") + 1).map(({ text, color }) => [text, color]);
    };
    assert.deepEqual(world.asked.at(-1), ["node", [SPEND_SCRIPT], { timeout: 70_000 }]);
    assert.deepEqual(spent(), [READING_SPEND]);

    const notified = opened.later.notified;
    world.reads.shift()(answer);
    await Promise.all(opened.spawned);
    assert.deepEqual(spent(), said);
    assert.deepEqual(world.kept["hive-spend"] ?? null, shared, "what slice 3's Usage section is to show");
    assert.equal(opened.later.notified, notified + 1, "the dialog is drawn again once spend.ts has answered");
  });
}

test("with an Admin key, a change of billing has spend.ts read the spend again, so that the organization's never passes for the key's, nor the other way round", async () => {
  const { settings, opened } = await open({}, KEYS({ admin: { set: true } }));
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  world.reads.shift()(SPENT(1234, FOUR_HOURS));
  await Promise.all(opened.spawned);
  const line = () => read(settings.draw(THEME)).texts.filter(({ text }) => /API spend/.test(text)).map(({ text }) => text);
  assert.deepEqual(line(), ["API spend this month: about $12.34, as of 4h ago"]);

  const KEY_SPENT = { code: 0, stdout: JSON.stringify({ spend: { cents: 500, refreshedAt: FOUR_HOURS }, key: "work" }), stderr: "" };
  /** Has billing.ts set `mode`, and spend.ts answer `answer` to the read after it. */
  const billTo = async (mode: string, answer: object) => {
    world.asked = [];
    const { spawned } = billing(settings).click(mode);
    world.reads.shift()(BILLED(mode));
    await Promise.all(spawned);
    assert.deepEqual(world.asked, [["node", [SCRIPT, mode]], ["node", [SPEND_SCRIPT], { timeout: 70_000 }]]);
    assert.deepEqual(line(), ["Reading the API spend this month…"], "the spend of the mode before is gone");
    world.reads.shift()(answer);
    await Promise.all(spawned);
  };
  await billTo("api", KEY_SPENT);
  assert.deepEqual(line(), ["API spend of work this month: about $5.00, as of 4h ago"]);
  assert.deepEqual(world.kept["hive-spend"], { spend: { cents: 500, refreshedAt: FOUR_HOURS }, key: "work" });
  await billTo("subscription", SPENT(1234, FOUR_HOURS));
  assert.deepEqual(line(), ["API spend this month: about $12.34, as of 4h ago"]);
  assert.deepEqual(world.kept["hive-spend"], { spend: { cents: 1234, refreshedAt: FOUR_HOURS } });

  // The read of one mode ends after that of the next.
  for (const mode of ["api", "subscription", "api"]) {
    billing(settings).click(mode);
    world.reads.pop()(BILLED(mode));
    await setImmediate();
  }
  const [, organizations, keys] = world.reads.splice(0);
  keys(KEY_SPENT);
  await setImmediate();
  organizations(SPENT(1234, FOUR_HOURS));
  await setImmediate();
  assert.deepEqual(line(), ["API spend of work this month: about $5.00, as of 4h ago"], "the late answer is left out");
  assert.deepEqual(world.kept["hive-spend"], { spend: { cents: 500, refreshedAt: FOUR_HOURS }, key: "work" });
});

test("with no Admin key, the dialog runs no spend.ts and shows no spend, and shares none", async () => {
  const { settings, opened } = await open();
  world.reads.shift()(BILLED("api"));
  await Promise.all(opened.spawned);
  assert.deepEqual(world.asked.map((asked: unknown[]) => asked[1]), [[SCRIPT]], "only billing.ts, after keys.ts");
  assert.deepEqual(world.reads, []);
  assert.ok(!read(settings.draw(THEME)).texts.some(({ text }) => /API spend|Monthly credit|Credit day/.test(text)), "nor the boxes of the monthly credit");
  assert.equal(world.kept["hive-spend"] ?? null, null);
});

/** Each row is a way to set the monthly credit or its day: with Enter in its box, or a click on its Set. */
const SETS: [how: string, set: (settings: any, name: string, cx: object) => void][] = [
  ["Enter", (settings, name, cx) => settings.creditBoxes[name].handlers.submit({}, cx)],
  ["a click on Set", (settings, name, cx) => read(settings.draw(THEME)).ids.get(name === "credit" ? "settings-credit-set" : "settings-credit-day-set").click({}, cx)],
];
for (const [how, set] of SETS) {
  test(`${how} has spend.ts keep the monthly credit and its day, which then change the spend line, and one that it refuses is said in red`, async () => {
    const { settings, opened } = await open({}, KEYS({ admin: { set: true } }));
    world.reads.shift()(BILLED("api"));
    await Promise.all(opened.spawned);
    world.reads.shift()({ code: 0, stdout: JSON.stringify({ spend: { cents: 1234, refreshedAt: FOUR_HOURS }, credit: { dollars: 150, day: null } }), stderr: "" });
    await Promise.all(opened.spawned);
    /** The spend line, what the boxes hold, whether their Set is dimmed, and what is said of each, in the Admin key's part. */
    const shows = () => {
      const { texts, ids } = read(settings.draw(THEME));
      const at = (text: string) => texts.findIndex((one) => one.text === text);
      const saidOf = (from: number, to: number) => texts.slice(from, to).filter(({ color }) => color === "ansi1").map(({ text }) => text);
      return {
        line: texts.filter(({ text }) => /^API (spend|credit)/.test(text)).map(({ text }) => text),
        boxes: [settings.creditBoxes.credit.value(), settings.creditBoxes.day.value()],
        dimmed: [ids.get("settings-credit-set").alpha, ids.get("settings-credit-day-set").alpha].map((alpha) => alpha === 0.5),
        red: [saidOf(at("Monthly credit"), at("Credit day")), saidOf(at("Credit day"), at("Layout"))],
      };
    };
    const SLICE_1 = "API spend this month: about $12.34, as of 4h ago";
    assert.deepEqual(shows(), { line: [SLICE_1], boxes: ["150", ""], dimmed: [false, false], red: [[], []] }, "each box has what is kept");

    /** Sets `typed` in the box of `name`, and has spend.ts answer `answer`. */
    const setTo = async (name: string, typed: string, flag: string, answer: object) => {
      settings.creditBoxes[name].set_value(typed);
      world.asked = [];
      const cx = context();
      set(settings, name, cx);
      cx.open = false;
      set(settings, "day", context()); // It can come before the buttons are drawn as dimmed.
      assert.deepEqual(world.asked, [["node", [SPEND_SCRIPT, flag, typed.trim()], { timeout: 70_000 }]], "only one is set at a time");
      assert.deepEqual(shows().dimmed, [true, true]);
      world.reads.shift()(answer);
      await Promise.all(cx.spawned);
    };

    await setTo("credit", "200 ", "--credit", { code: 0, stdout: JSON.stringify({ spend: { cents: 1234, refreshedAt: FOUR_HOURS }, credit: { dollars: 200, day: null } }), stderr: "" });
    assert.deepEqual(shows(), { line: [SLICE_1], boxes: ["200", ""], dimmed: [false, false], red: [[], []] }, "with no day, the line is as before");

    await setTo("day", "15", "--day", CREDITED(1234, 1234, 200, 15));
    assert.deepEqual(shows(), { line: ["API credit: about $12.34 of $200 used, as of 4h ago"], boxes: ["200", "15"], dimmed: [false, false], red: [[], []] });
    assert.deepEqual(world.kept["hive-spend"], { spend: { cents: 1234, refreshedAt: FOUR_HOURS, used: 1234 }, credit: { dollars: 200, day: 15 } });

    const REFUSED_CREDIT = "The monthly credit has to be a positive number of dollars, such as 200.";
    await setTo("credit", "0", "--credit", FAILED(`Error: ${REFUSED_CREDIT}`));
    assert.deepEqual(shows(), { line: ["API credit: about $12.34 of $200 used, as of 4h ago"], boxes: ["0", "15"], dimmed: [false, false], red: [[REFUSED_CREDIT], []] }, "the line and the day stay as they were");
    settings.creditBoxes.credit.set_value("20");
    assert.deepEqual(shows().red, [[], []], "what was said goes once the box has another text");
  });
}

const REFUSAL = ["hive can't remove the Linear key from the macOS keychain: It is locked.", "ansi1"];

/** Each row is what keys.ts answers to the read after a removal that failed, what is then said, and the buttons there are. */
const AFTER_REFUSAL: [what: string, answer: object, said: string[][], opacity: object][] = [
  ["the key is still set", BOTH_SET, [SET("Linear"), REFUSAL, SET("Anthropic"), UNSET("Admin")], { linear: 1, anthropic: 1 }],
  ["the read after it fails too", FAILED("no"), [UNKNOWN("Linear", "no"), REFUSAL, SET("Anthropic"), UNSET("Admin")], { anthropic: 1 }],
];
for (const [what, answer, said, opacity] of AFTER_REFUSAL) {
  test(`when a key can't be removed and ${what}, the dialog says why, and how the key now stands`, async () => {
    const { settings } = await open({}, BOTH_SET);
    await setImmediate();
    world.reads.shift(); // The billing, which a removal doesn't wait for.
    const { spawned } = removal(settings).click("linear");
    world.reads.shift()(FAILED("It is locked."));
    await setImmediate(); // The read starts once the removal has failed.
    assert.deepEqual(world.asked.at(-1).slice(0, 2), ["node", [KEYS_SCRIPT]]);
    assert.equal(removal(settings).opacity.linear, 0.5, "it is dimmed until the read ends");
    world.reads.shift()(answer);
    await Promise.all(spawned);
    const now = removal(settings);
    assert.deepEqual([now.said, now.opacity], [said, opacity]);
    if (!("linear" in opacity)) return;
    now.click("linear");
    assert.deepEqual(world.asked.at(-1).slice(0, 2), ["node", [KEYS_SCRIPT, "remove", "hive-linear"]]);
  });
}

const HIVE = path.join(process.env.HOME!, ".hive");
const FILE = path.join(HIVE, "billing");

/** Runs one of the panel's real scripts, in the home folder that fake-claude.ts made for the tests. */
function runScript(name: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive", name), ...args], { encoding: "utf8" });
  return { code: status, stdout, stderr };
}

const run = (...args: string[]) => runScript("billing.ts", ...args);

/** What a stand-in for `security` does for an item that is there, one that isn't, and one that can't be read. It prints a key where the real one doesn't, to show that none is passed on. */
const THERE = `echo '${API_KEY}'`;
const MISSING = "echo 'security: The specified item could not be found in the keychain.' >&2; exit 44";
const LOCKED = `echo '${API_KEY}'; echo 'security: User interaction is not allowed.' >&2; exit 36`;
const NO_SECURITY = { problem: "there is no security command, which only macOS has" };

/** Each row is what `security` does for Linear's item, for Anthropic's and for the Admin key's, or null when there is none, what LINEAR_API_KEY is, and what keys.ts prints. */
const KEYCHAINS: [what: string, security: [linear: string, anthropic: string, admin: string] | null, set: string | undefined, prints: object][] = [
  ["only Linear's key is there", [THERE, MISSING, MISSING], undefined, { linear: { set: true }, anthropic: { set: false }, admin: { set: false }, environment: false }],
  ["only Anthropic's key is there, and LINEAR_API_KEY is blank", [MISSING, THERE, MISSING], " ", { linear: { set: false }, anthropic: { set: true }, admin: { set: false }, environment: false }],
  ["only the Admin key is there", [MISSING, MISSING, THERE], undefined, { linear: { set: false }, anthropic: { set: false }, admin: { set: true }, environment: false }],
  ["no key is there, and LINEAR_API_KEY is set", [MISSING, MISSING, MISSING], KEY, { linear: { set: false }, anthropic: { set: false }, admin: { set: false }, environment: true }],
  ["only Linear's item can't be read", [LOCKED, THERE, THERE], undefined, { linear: { problem: "security: User interaction is not allowed." }, anthropic: { set: true }, admin: { set: true }, environment: false }],
  ["security fails and says nothing", ["exit 1", MISSING, MISSING], undefined, { linear: { problem: "security ended with 1" }, anthropic: { set: false }, admin: { set: false }, environment: false }],
  ["there is no security, and LINEAR_API_KEY is set", null, KEY, { linear: NO_SECURITY, anthropic: NO_SECURITY, admin: NO_SECURITY, environment: true }],
];
for (const [what, security, set, prints] of KEYCHAINS) {
  test(`keys.ts says which keys there are, and none of any key, when ${what}`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    setEnv(t, "PATH", folder); // Nothing else is on it, so that the real one can't be asked.
    setEnv(t, "LINEAR_API_KEY", set);
    if (security !== null) {
      const items = ["hive-linear", "hive-anthropic", "hive-anthropic-admin"].map((item, i) => `"find-generic-password -s ${item}") ${security[i]};;`);
      writeFileSync(path.join(folder, "security"), `#!/bin/sh\ncase "$*" in\n${items.join("\n")}\n*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
    }
    const { code, stdout, stderr } = runScript("keys.ts");
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    for (const key of [API_KEY, KEY]) assert.ok(!stdout.includes(key));
  });
}

/** An item of the keychain: the service it is of, the account it is under, and its key. */
type Item = [service: string, account: string, key: string];
const ME = userInfo().username;
const HANDOVER = path.join(HIVE, "keys");

/** Puts a keychain first on the PATH that holds `items`, finds and deletes the first that fits, and adds at the end. `spoil` is JavaScript that runs before it does what it is asked, which is in `args` and `stdin`. `asked` is each call to it, with what it was given on stdin. */
function holding(t: TestContext, items: Item[], spoil = ""): { items: () => Item[]; asked: () => { args: string[]; stdin: string }[] } {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [kept, log] = [path.join(folder, "items.json"), path.join(folder, "asked.jsonl")];
  writeFileSync(kept, JSON.stringify(items));
  writeFileSync(log, "");
  writeFileSync(
    path.join(folder, "security"),
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const stdin = args[0] === "-i" ? fs.readFileSync(0, "utf8") : "";
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin }) + "\\n");
${spoil}
let items = JSON.parse(fs.readFileSync(${JSON.stringify(kept)}, "utf8"));
const end = (code, text = "") => {
  fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(items));
  process.stdout.write(text);
  process.exit(code);
};
if (args[0] === "-i") {
  const [, service, account, hex] = /^add-generic-password -U -s (\\S+) -a "(.+)" -X ([0-9a-f]+)\\n$/.exec(stdin) ?? end(2);
  const key = Buffer.from(hex, "hex").toString();
  const same = items.find((item) => item[0] === service && item[1] === account);
  if (same === undefined) items.push([service, account, key]);
  else same[2] = key;
  end(0);
}
const [command, , service, ...more] = args;
const account = more[0] === "-a" ? more[1] : undefined;
const at = items.findIndex((item) => item[0] === service && (account === undefined || item[1] === account));
if (at === -1) end(44);
if (command === "delete-generic-password") items.splice(at, 1);
end(0, command === "find-generic-password" && more.includes("-w") ? items[at][2] + "\\n" : "");
`,
    { mode: 0o755 },
  );
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
  return {
    items: () => JSON.parse(readFileSync(kept, "utf8")),
    asked: () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
  };
}

/** Stands in for Linear in the scripts that the test runs, where it answers with `status` and `body`, or can't be reached when the status is 0. LINEAR_API_KEY is set. Gives back the keys that it got. */
function linearSays(t: TestContext, status: number, body: object): () => string[] {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [module, log] = [path.join(folder, "linear.mjs"), path.join(folder, "keys")];
  writeFileSync(log, "");
  writeFileSync(
    module,
    `import { appendFileSync } from "node:fs";
globalThis.fetch = async (_, { headers }) => {
  appendFileSync(${JSON.stringify(log)}, headers.Authorization + "\\n");
  if (${status} === 0) throw new TypeError("fetch failed " + headers.Authorization);
  return new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status} });
};
`,
  );
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  setEnv(t, "LINEAR_API_KEY", KEY);
  return () => readFileSync(log, "utf8").split("\n").filter(Boolean);
}

const OWNER = { data: { viewer: { id: "u1" } } };

/** Saves `text` as the dialog does, as `key`, or with no file written when that is null, and checks that the key is left nowhere. */
function saveKey(key: Key, text: string | null, asked: () => { args: string[] }[]) {
  const ready = runScript("keys.ts", "--ready", key);
  assert.deepEqual(ready, { code: 0, stdout: `${path.join(HANDOVER, key)}\n`, stderr: "" });
  if (text !== null) writeFileSync(ready.stdout.trim(), text);
  const saved = runScript("keys.ts", "--save", key);
  assert.ok(!existsSync(HANDOVER), "no file has the key any more");
  const shown = JSON.stringify([saved, asked().map(({ args }) => args)]);
  const { pasted } = SAVED[key];
  for (const form of [pasted, Buffer.from(pasted).toString("hex")]) assert.ok(!shown.includes(form), "the key is in no argument, and isn't printed");
  return saved;
}

/** Each row is which key is saved, and the accounts that the keychain has a key under in its item before. */
const BEFORE: [what: string, key: Key, accounts: string[]][] = [
  ["no key", "linear", []],
  ["a key", "linear", [ME]],
  ["a key under another account name", "linear", ["someone"]],
  ["keys under two other account names and this one", "linear", ["someone", "another", ME]],
  ["no key", "anthropic", []],
  ["keys under two other account names and this one", "anthropic", ["someone", "another", ME]],
  ["no key", "admin", []],
  ["keys under two other account names and this one", "admin", ["someone", "another", ME]],
];
for (const [what, key, accounts] of BEFORE) {
  const { name, item, pasted } = SAVED[key];
  test(`keys.ts keeps a good key for ${name} when its item in the keychain has ${what}, in its place, and leaves the other items, though LINEAR_API_KEY is set`, async (t) => {
    const others = ALL.filter((one) => one !== key).map((one): Item => [SAVED[one].item, "someone", `the-${one}-key`]);
    const keychain = holding(t, [...others, ...accounts.map((account): Item => [item, account, `old-of-${account}`])]);
    const got = linearSays(t, 200, OWNER);
    assert.deepEqual(saveKey(key, `${pasted}\n`, keychain.asked), { code: 0, stdout: "", stderr: "" });
    assert.deepEqual(keychain.items(), [...others, [item, ME, pasted]]);
    assert.deepEqual(got(), key === "linear" ? [pasted] : [], "only Linear's key is checked with Linear");
    setBilling(t, "api");
    assert.equal((await whoPays()).key, key === "anthropic" ? pasted : "the-anthropic-key", "what the next step is billed to, which is never the Admin key");
  });
}

/** What `security` does when it can't add, and quotes the command that it was given, with the key in it. */
const QUOTES = `if (args[0] === "-i") { console.log(stdin, Buffer.from(stdin.trim().split(" ").at(-1), "hex").toString()); console.error(stdin); process.exit(1); }`;
const REFUSES = { errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] };
const [PASTED, FOR_ANTHROPIC, FOR_ADMIN] = [SAVED.linear.pasted, SAVED.anthropic.pasted, SAVED.admin.pasted];
/** Each row is why a key isn't kept, which key, the text in the file, or null for no file, how Linear answers, what is said, and what is wrong with the keychain, which is else not even asked. */
const NOT_KEPT: [what: string, key: Key, text: string | null, status: number, body: object, says: RegExp, spoil?: string][] = [
  ["Linear refuses it", "linear", PASTED, 400, REFUSES, /^Error: Linear refused the key in the box\. Create a new one in Linear's settings, under Security & access, and put it in the box\.$/],
  ["Linear can't be reached", "linear", PASTED, 0, {}, /^Error: Couldn't reach Linear\./],
  ["Linear is down and quotes it", "linear", PASTED, 503, { errors: [{ message: `No ${PASTED}` }] }, /^Error: Linear couldn't say whose key this is: No <the key> /],
  ["it is empty", "linear", " \n", 200, OWNER, /^Error: There is no key in the box\./],
  ["it has a space", "linear", `${PASTED} ${PASTED}`, 200, OWNER, /^Error: What is in the box isn't a key/],
  ["it has a character that no key has", "linear", `${PASTED}é`, 200, OWNER, /^Error: What is in the box isn't a key/],
  ["its file isn't there", "linear", null, 200, OWNER, /^Error: The key didn't arrive\. Save it again\.$/],
  ["the keychain doesn't take it", "linear", PASTED, 200, OWNER, /^Error: The key is good, but the macOS keychain didn't take it/, QUOTES],
  ["the keychain says that it took it and didn't", "linear", PASTED, 200, OWNER, /^Error: The key is good, but the macOS keychain didn't take it/, `if (args[0] === "-i") process.exit(0);`],
  ["it is empty", "anthropic", " \n", 200, OWNER, /^Error: There is no key in the box\. Create one in the Claude Console/],
  ["it has a space", "anthropic", `${FOR_ANTHROPIC} ${FOR_ANTHROPIC}`, 200, OWNER, /^Error: What is in the box isn't a key.* in the Claude Console/],
  ["it has a character that no key has", "anthropic", `${FOR_ANTHROPIC}é`, 200, OWNER, /^Error: What is in the box isn't a key.* in the Claude Console/],
  ["the keychain doesn't take it", "anthropic", FOR_ANTHROPIC, 200, OWNER, /^Error: The key isn't kept, since the macOS keychain didn't take it\./, QUOTES],
  ["it is empty", "admin", " \n", 200, OWNER, /^Error: There is no key in the box\. Create one in the Claude Console, under Admin keys, and put it in the box\.$/],
  ["it has a space", "admin", `${FOR_ADMIN} ${FOR_ADMIN}`, 200, OWNER, /^Error: What is in the box isn't a key.* in the Claude Console, under Admin keys/],
  ["the keychain doesn't take it", "admin", FOR_ADMIN, 200, OWNER, /^Error: The key isn't kept, since the macOS keychain didn't take it\./, QUOTES],
];
for (const [what, key, text, status, body, says, spoil] of NOT_KEPT) {
  const { name, item } = SAVED[key];
  test(`when ${what}, keys.ts says so of the ${name} key in a line, and the keys from before stay`, (t) => {
    const items: Item[] = [[item, "someone", "old"], [item, ME, "older"]];
    const keychain = holding(t, items, spoil);
    linearSays(t, status, body);
    const { code, stdout, stderr } = saveKey(key, text, keychain.asked);
    assert.deepEqual([code, stdout], [1, ""]);
    assert.match(stderr.trim(), says);
    assert.equal(stderr.trim().split("\n").length, 1, "no stack trace");
    assert.deepEqual(keychain.items(), items);
    if (spoil === undefined) assert.deepEqual(keychain.asked(), []);
  });
}

/** Each row is what the dialog runs, and whether it is to have a folder after it. */
const CLEARS: [when: string, args: string[], folder: boolean][] = [
  ["the dialog opens", [], false],
  ["a key is about to be written", ["--ready", "linear"], true],
];
for (const [when, args, folder] of CLEARS) {
  test(`a key that a crash left in its file is deleted when ${when}${folder ? ", and only you can open the folder" : ""}`, () => {
    mkdirSync(HANDOVER, { recursive: true });
    chmodSync(HANDOVER, 0o755);
    writeFileSync(path.join(HANDOVER, "linear"), PASTED);
    assert.equal(runScript("keys.ts", ...args).code, 0);
    assert.equal(existsSync(HANDOVER), folder);
    if (!folder) return;
    assert.deepEqual([readdirSync(HANDOVER), statSync(HANDOVER).mode & 0o777], [[], 0o700]);
    rmSync(HANDOVER, { recursive: true });
  });
}

/** Puts a macOS keychain on the PATH, and nothing else, that holds `entries`, each as its item and its account. As the real one does, it deletes one entry of an item at a time, and prints what it deleted. It doesn't let go of an account called locked. Gives back the entries that are left, and what it was asked. */
function keychainOf(t: TestContext, entries: string[]) {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const kept = path.join(folder, "kept");
  const log = path.join(folder, "asked");
  mkdirSync(kept);
  writeFileSync(log, "");
  for (const entry of entries) writeFileSync(path.join(kept, entry), "");
  writeFileSync(path.join(folder, "security"), `#!/bin/sh
echo "$*" >> "${log}"
for entry in "${kept}/$3 "*; do
  [ -e "$entry" ] || { ${MISSING}; }
  case "$1 $2 $entry" in
  "find-generic-password -s "*) ${THERE};;
  "delete-generic-password -s "*locked) ${LOCKED};;
  "delete-generic-password -s "*) /bin/rm "$entry"; echo 'password has been deleted.' >&2; ${THERE};;
  *) echo "It was asked $*" >&2; exit 2;;
  esac
  exit 0
done
`, { mode: 0o755 });
  setEnv(t, "PATH", folder);
  setEnv(t, "LINEAR_API_KEY", undefined);
  return { left: () => readdirSync(kept).sort(), asked: () => readFileSync(log, "utf8") };
}

/** Each row is the item to remove, the entries there are, those that are left, what is said, and which keys there are then. */
const REMOVALS: [what: string, item: string, entries: string[], left: string[], stderr: string, linear: boolean, anthropic: boolean, admin: boolean][] = [
  ["Linear's key, under two accounts", "hive-linear", ["hive-linear a", "hive-linear b", "hive-anthropic a"], ["hive-anthropic a"], "", false, true, false],
  ["Anthropic's key, under two accounts", "hive-anthropic", ["hive-anthropic a", "hive-anthropic b", "hive-linear a", "hive-anthropic-admin a"], ["hive-anthropic-admin a", "hive-linear a"], "", true, false, true],
  ["the Admin key, under two accounts", "hive-anthropic-admin", ["hive-anthropic-admin a", "hive-anthropic-admin b", "hive-anthropic a", "hive-linear a"], ["hive-anthropic a", "hive-linear a"], "", true, true, false],
  ["a key that has gone meanwhile", "hive-linear", ["hive-anthropic a"], ["hive-anthropic a"], "", false, true, false],
  ["a key whose second entry can't be deleted", "hive-linear", ["hive-linear a", "hive-linear locked"], ["hive-linear locked"], "security: User interaction is not allowed.\n", true, false, false],
];
for (const [what, item, entries, left, stderr, linear, anthropic, admin] of REMOVALS) {
  test(`keys.ts removes ${what}, or says why not, and passes on nothing of what was deleted`, (t) => {
    const keychain = keychainOf(t, entries);
    assert.deepEqual(runScript("keys.ts", "remove", item), { code: stderr === "" ? 0 : 1, stdout: "", stderr });
    assert.deepEqual(keychain.left(), left);
    assert.deepEqual(JSON.parse(runScript("keys.ts").stdout), { linear: { set: linear }, anthropic: { set: anthropic }, admin: { set: admin }, environment: false });
  });
}

for (const args of [["remove", API_KEY], ["remove"], [API_KEY]]) {
  test(`keys.ts asks the keychain nothing, and doesn't repeat what it was given, when that is ${args.join(" ")}`, (t) => {
    const keychain = keychainOf(t, ["hive-linear a"]);
    const { code, stdout, stderr } = runScript("keys.ts", ...args);
    assert.deepEqual([code, stdout, keychain.asked()], [1, "", ""]);
    assert.match(stderr, /^keys\.ts can only .*hive-linear, hive-anthropic or hive-anthropic-admin\.\n$/);
    assert.ok(!stderr.includes(API_KEY));
  });
}

for (const [file, mode] of [[null, "subscription"], ["subscription\n", "subscription"], ["api\n", "api"]] as const) {
  test(`the panel's script gives ${mode} when ~/.hive/billing ${file === null ? "isn't there" : `has ${file.trim()}`}`, (t) => {
    setBilling(t, file);
    assert.deepEqual(run(), BILLED(mode));
  });
}

test("what the panel's script sets is what hive's next agent is billed to, also with no ~/.hive before", async (t) => {
  fakeKeychain(t, API_KEY);
  rmSync(HIVE, { recursive: true, force: true });
  t.after(() => rmSync(FILE, { force: true }));
  for (const [mode, key] of [["api", API_KEY], ["subscription", null]] as const) {
    assert.deepEqual(run(mode), BILLED(mode));
    assert.equal(readFileSync(FILE, "utf8"), `${mode}\n`);
    assert.equal((await whoPays()).key, key);
  }
});

/** Each row is what is wrong, what puts it so, what the script is given, and what it says. */
const REFUSED: [what: string, put: (t: TestContext) => void, args: string[], says: RegExp][] = [
  ["the file has something else, such as a key", (t) => setBilling(t, API_KEY), [], /^\/.*\.hive\/billing has neither api nor subscription in it/],
  ["the file can't be read", folder, [], /can't be read from \/.*\.hive\/billing: EISDIR/],
  ["the file can't be saved", folder, ["api"], /can't be saved in \/.*\.hive\/billing: /],
  ["it is given something else, such as a key", (t) => setBilling(t, null), [API_KEY], /api or subscription/],
];
for (const [what, put, args, says] of REFUSED) {
  test(`when ${what}, the panel's script says so in a line`, (t) => {
    put(t);
    const { code, stdout, stderr } = run(...args);
    assert.deepEqual([code, stdout], [1, ""]);
    assert.match(stderr, says);
    assert.equal(stderr.trim().split("\n").length, 1, "no stack trace");
    assert.ok(!stderr.includes(API_KEY));
  });
}

const runAccount = (...args: string[]) => runScript("account.ts", ...args);
const ACCOUNT_FILE = path.join(HIVE, "account");

test("the account that the panel's script sets is the one that hive's next agent works on, and the default needs no ~/.hive", async (t) => {
  rmSync(HIVE, { recursive: true, force: true });
  assert.deepEqual(runAccount("--default"), ON(null));
  const folders = setAccount(t, null, "second", "--default");
  for (const [args, name] of [[["--folder", "second"], "second"], [["--folder", "--default"], "--default"], [["--default"], null]] as const) {
    assert.deepEqual(runAccount(...args), ON(name));
    assert.deepEqual(runAccount(), ON(name), "it says the same when it only reads");
    assert.equal(existsSync(ACCOUNT_FILE) ? readFileSync(ACCOUNT_FILE, "utf8") : null, name && `${name}\n`);
    assert.equal((await whoPays()).folder, name && path.join(folders, name));
  }
});

/** Each row is what is wrong, what ~/.hive/account has, or null when it is a folder, what the script is given, and what it says. */
const ACCOUNT_REFUSED: [what: string, has: string | null, args: string[], says: RegExp][] = [
  ["the folder to set isn't there", "second", ["--folder", "nope"], /~\/\.hive\/accounts\/nope\b[^]*CLAUDE_CONFIG_DIR=~\/\.hive\/accounts\/nope claude auth login/],
  ["the name to set is a path", "second", ["--folder", "second/projects"], /can't be the agents' account/],
  ["the name to set is empty", "second", ["--folder", ""], /can't be the agents' account/],
  ["the name to set wouldn't be read back", "second", ["--folder", " spaced"], /can't be the agents' account/],
  ["no name is given", "second", ["--folder"], /--folder <name> or --default/],
  ["it is given something else", "second", ["second"], /--folder <name> or --default/],
  ["the file has a path", "/tmp", [], /\.hive\/account has something other than the name of a folder/],
  ["the file can't be read", null, [], /can't be read from \/.*\.hive\/account: EISDIR/],
  ["the file can't be saved", null, ["--folder", "second"], /can't be saved in \/.*\.hive\/account: /],
  ["the file can't be removed", null, ["--default"], /can't be saved in \/.*\.hive\/account: /],
];
for (const [what, has, args, says] of ACCOUNT_REFUSED) {
  test(`when ${what}, the panel's script for the account says so, and the file stays as it was`, (t) => {
    setAccount(t, has, "second/projects", " spaced");
    if (has === null) mkdirSync(ACCOUNT_FILE);
    const { code, stdout, stderr } = runAccount(...args);
    assert.deepEqual([code, stdout], [1, ""]);
    assert.match(stderr, says);
    assert.doesNotMatch(stderr, /^ +at /m, "no stack trace");
    if (has === null) assert.ok(statSync(ACCOUNT_FILE).isDirectory());
    else assert.equal(readFileSync(ACCOUNT_FILE, "utf8"), has);
  });
}

/** Puts a folder where the file is to be. */
function folder(t: TestContext): void {
  setBilling(t, null);
  mkdirSync(FILE);
}

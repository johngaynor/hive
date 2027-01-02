// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { whoPays } from "../../src/agent/billing.ts";
import { API_KEY, KEY, fakeKeychain, setAccount, setApiKey, setBilling, setEnv } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";
import { ME, QUOTES, holding } from "../fake-keychain.ts";
import type { Item } from "../fake-keychain.ts";
import { TOKEN } from "../fake-telegram.ts";
import type { Asked, Fails } from "../fake-telegram.ts";

const ACCOUNT_SCRIPT = "/home/herdr/mods/hive/account.ts";
/** What keys.ts answers. With nothing said, there is no key anywhere. */
const KEYS = (more: object = {}) => ({ code: 0, stdout: `${JSON.stringify({ linear: { set: false }, admin: { set: false }, environment: false, ...more })}\n`, stderr: "" });

/** What account.ts answers when hive's agents work on the account of `folder`, or on claude's own when that is null. */
const ON = (folder: string | null, signIn: string | null = null) => ({ code: 0, stdout: `${JSON.stringify({ folder, signIn })}\n`, stderr: "" });

const API_KEY_SCRIPT = "/home/herdr/mods/hive/api-key.ts";
/** What api-key.ts answers when hive's agents are billed to the API key called `name`, and whether the keychain has no item for it. */
const PAYS = (name: string, missing = false) => ({ code: 0, stdout: `${JSON.stringify({ name, missing })}\n`, stderr: "" });

const NOTIFY_SCRIPT = "/home/herdr/mods/hive/notify.ts";
/** What notify.ts answers when the events `on` are switched on, and why the file can't be followed, if it can't. */
const SWITCHED = (on: string[], problem: string | null = null) => ({ code: 0, stdout: `${JSON.stringify({ on, problem })}\n`, stderr: "" });
/** The events that are on when ~/.hive/notify isn't there. */
const DEFAULT_ON = ["needs-human", "failed", "waiting-on-you", "limit-wait", "cant-rent", "cant-start"];

const layoutOf = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));
/** The node `id` in `node`, or undefined. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));
/** The stack of V3's views in the layout that is on. */
const views = () => find(world.layout, "v3-views");
/** Has V3 show `view`, as a click on it in the switch does, after which its head row is drawn again. */
async function goTo(view: string): Promise<void> {
  const { applyV3View, pickV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  pickV3View(view);
  applyV3View();
}

/** Has Herdr load the layout again, which has Overview active, and then show the view that was chosen, as its head row has it do. */
async function loadAgain(): Promise<void> {
  world.layout = layoutOf();
  const { applyV3View }: any = await import("../../herdr/mods/hive/v3-view.js");
  applyV3View();
}

/** A fresh world with V3 on and `view` showing, in which Herdr shows a view as it is asked to. `more` is what differs. */
async function v3World(view: string, more: object): Promise<void> {
  newWorld({ layout: layoutOf(), ...more });
  fakeHerdr();
  world.answer = (what: string, asked: { child: string }) => {
    if (what === "layout.select") views().active = asked.child;
  };
  await goTo(view);
  world.runs = [];
}

const FIGURES_SCRIPT = "/home/herdr/mods/hive/rent-figures.ts";
/** hive's default of each figure of the rent levels that can be set, in the order and the form in which rent-figures.ts gives them. */
const LEVEL_DEFAULTS = {
  low: { wait: "10", idle: "1", burst: "never", most: "5", spares: "0" },
  moderate: { wait: "5", idle: "1", burst: "5", most: "8", spares: "0" },
  aggressive: { wait: "0", idle: "1", burst: "never", most: "32", spares: "1" },
  max: { most: "32" },
};
/** Figures that were set, by level and figure. */
type SetFigures = Record<string, Record<string, string>>;
/** What rent-figures.ts answers when those figures were set, and the others are hive's defaults, with why the one that it was given wasn't saved or put back, if it wasn't. */
const LEVELS_AT = (set: SetFigures = {}, problem: string | null = null) => ({
  code: 0,
  stdout: `${JSON.stringify({
    figures: Object.entries(LEVEL_DEFAULTS).flatMap(([level, its]) => Object.entries(its).map(([figure, byDefault]) => {
      const value = set[level]?.[figure];
      return { level, figure, value: value ?? byDefault, byDefault, isSet: value !== undefined };
    })),
    problem,
  })}\n`,
  stderr: "",
});

/** Opens the settings, as the view that V3 shows, which then wait for the billing to be read. `opened` is the `cx` they were made with. What keys.ts, account.ts, api-key.ts, notify.ts and rent-figures.ts are asked is kept out of `world`. They have answered `keys`, `account`, `apiKey`, `switches` and `figures`, or wait for `answerKeys`, `answerAccount`, `answerApiKey`, `answerSwitches` and `answerFigures` when that is null. */
async function open(more: object = {}, keys: object | null = KEYS(), account: object | null = ON(null), apiKey: object | null = PAYS("default"), switches: object | null = SWITCHED(DEFAULT_ON), figures: object | null = LEVELS_AT()) {
  await v3World("settings", more);
  const { Settings } = await import("../../herdr/mods/hive/settings.js");
  const opened = context();
  const settings = new Settings(opened);
  opened.open = false;
  const asked = world.asked.splice(1, 5);
  assert.deepEqual(asked.map((one: unknown[]) => one.slice(0, 2)), [["node", ["/home/herdr/mods/hive/keys.ts"]], ["node", [ACCOUNT_SCRIPT]], ["node", [API_KEY_SCRIPT]], ["node", [NOTIFY_SCRIPT]], ["node", [FIGURES_SCRIPT]]]);
  const [answerKeys, answerAccount, answerApiKey, answerSwitches, answerFigures] = world.reads.splice(1, 5);
  if (keys !== null) answerKeys(keys);
  if (account !== null) answerAccount(account);
  if (apiKey !== null) answerApiKey(apiKey);
  if (switches !== null) answerSwitches(switches);
  if (figures !== null) answerFigures(figures);
  return { settings, opened, answerKeys, answerAccount, answerApiKey, answerSwitches, answerFigures };
}

/** What is drawn in the tile of a section, linear, claude, notifications, bar or rented, with its title first. */
const tile = (settings: any, name: string) => read(read(settings.draw(THEME, name)).ids.get(`settings-${name}-tile`));
/** What is drawn in the five sections together, though the view shows one at a time. */
const drawAll = (settings: any) => read({ kids: ["linear", "claude", "notifications", "bar", "rented"].map((name) => settings.draw(THEME, name)) });

const OK = (key: string, name: string) => ({ code: 0, stdout: JSON.stringify({ team: { key, name } }), stderr: "" });
/** What billing.ts answers when hive's agents are billed so, and when it fails. */
const BILLED = (mode: string) => ({ code: 0, stdout: `${mode}\n`, stderr: "" });
const FAILED = (why: string) => ({ code: 1, stdout: "", stderr: `${why}\n` });
/** How a script ends that says nothing, as when it is killed, and what is then said of it. */
const WORDLESS = { code: 137, stdout: "", stderr: "" };
const NO_WORD = "node ended with 137";
const DONE = { code: 0, stdout: "", stderr: "" };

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
      const { texts, ids } = drawAll(settings);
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
  const { texts, ids } = drawAll(settings);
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
    assert.equal(opened.later.notified, 6, "the dialog is drawn again after each of its six reads");
    const before = billing(settings);
    assert.deepEqual([before.on, before.dimmed, before.red], [[was], [false, false], []]);
    assert.ok(before.texts.some((text) => /cards and routines on this computer, from their next step on\. A chat never gets the key: one that starts in API mode runs on the account that claude is signed in to\.$/.test(text)));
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

/** An account that main.js shares, with the folders that are signed in to it. */
const SIGNED_IN = (name: string | null, ...folders: (string | null)[]) => ({ name, folders, limits: null, problem: null });
const OWN = SIGNED_IN("me@acme.test", null, "again");
const SECOND = SIGNED_IN("b@acme.test", "b", "b2");
const UNNAMED = "The account claude is signed in to";
const SIGN_IN = "CLAUDE_CONFIG_DIR=~/.hive/accounts/gone claude auth login";

/** The dialog's part for the agents' account: each choice by its name, with those that are on, whether all are dimmed, and what is said in red. */
function accounts(settings: any) {
  const { texts, ids } = drawAll(settings);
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

/** Each row is the folder of the agents' account, the accounts that main.js shared, the names of the choices, the one that is marked, the one to click, and what account.ts is then given, or null when it isn't run. */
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

test("until main.js has read the accounts, the dialog says that they are being read, with no choice", async () => {
  const { settings, opened } = await open();
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  assert.deepEqual(accounts(settings).names, []);
  assert.ok(accounts(settings).texts.includes("Reading your Claude accounts…"));
});

/** Each row is what account.ts answers, in turn, to the read as the dialog opens, to a click on the second account, and to the read after that, and then what is marked, what is said in red, and what is shared. */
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

/** How what is said above the boxes for an API key starts. */
const ABOUT_API_KEY = /^An API key from the Claude Console/;
/** The dialog's part for the API keys: each choice by its name, with those that are on, whether all are dimmed, what is said in red, and what is said between its heading and the boxes to add a key. */
function apiKeys(settings: any) {
  const { texts, ids } = drawAll(settings);
  const choices: any[] = [];
  while (ids.has(`settings-api-key-${choices.length}`)) choices.push(ids.get(`settings-api-key-${choices.length}`));
  const name = ({ tip }: { tip: string }) => tip.split(", in the keychain item ")[0]!;
  const at = (text: string) => texts.findIndex((one) => one.text === text);
  return {
    names: choices.map(name),
    tips: choices.map(({ tip }) => tip),
    on: choices.filter((choice) => "fill" in choice).map(name),
    dimmed: choices.map(({ alpha }) => alpha === 0.5),
    red: texts.filter(({ color }) => color === "ansi1").map(({ text }) => text),
    /** What the part says below its own line, other than the names and their Remove buttons. */
    said: texts.slice(at("API keys") + 2, texts.findIndex(({ text }) => ABOUT_API_KEY.test(text))).filter(({ text }) => ![...choices.map(name), "Remove"].includes(text)).map(({ text, color }) => [text, color]),
    /** Clicks on the choice called `key` as it is drawn now. */
    click: (key: string) => {
      const cx = context();
      choices.find((choice) => name(choice) === key).click({}, cx);
      cx.open = false;
      return cx;
    },
    /** How opaque each key's Remove button is. */
    removes: choices.map((_choice, i) => ids.get(`settings-remove-api-key-${i}`).alpha),
    /** Clicks on Remove beside the key called `key` as it is drawn now. */
    remove: (key: string) => {
      const cx = context();
      ids.get(`settings-remove-api-key-${choices.findIndex((choice) => name(choice) === key)}`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

/** Each row is the names that keys.ts finds, what api-key.ts says is picked, the names of the choices, the one that is marked, the one to click, and what api-key.ts is then given, or null when it isn't run. */
const KEY_PICKS: [names: string[], pick: string, choices: string[], on: string, click: string, given: string[] | null][] = [
  [["default"], "default", ["default"], "default", "default", null],
  [["default", "work"], "default", ["default", "work"], "default", "work", ["--name", "work"]],
  [["default", "work"], "work", ["default", "work"], "work", "default", ["--name", "default"]],
  [["work"], "work", ["work"], "work", "work", null],
  [["default"], "new", ["default", "new"], "new", "new", null], // Added since the keys were read.
];
for (const [names, pick, choices, on, click, given] of KEY_PICKS) {
  test(`with the API keys ${names.join(" and ")} and ${pick} picked, ${on} is marked, and a click on ${click} ${given === null ? "does nothing" : `gives api-key.ts ${given.join(" ")}`}`, async () => {
    // What another part of the panel was last told may be old, so it isn't marked.
    const { settings, opened, answerApiKey } = await open({ kept: { "hive-api-key": { name: "old", missing: false } } }, KEYS({ apiKeys: names }), ON(null), null);
    world.reads.shift()(BILLED("api"));
    await setImmediate();
    const waiting = apiKeys(settings);
    assert.deepEqual([waiting.on, waiting.dimmed.every(Boolean)], [[], true], "nothing is marked before the read ends");
    waiting.click(waiting.names[0]!);
    assert.equal(world.asked.length, 1, "a click does nothing before the read ends");

    answerApiKey(PAYS(pick));
    await Promise.all(opened.spawned);
    const before = apiKeys(settings);
    assert.deepEqual([before.names, before.on, before.dimmed.some(Boolean), before.red], [choices, [on], false, []]);
    assert.deepEqual(before.tips, choices.map((name) => `${name}, in the keychain item ${name === "default" ? "hive-anthropic" : `hive-anthropic/${name}`}`));
    assert.deepEqual(world.kept["hive-api-key"], { name: pick, missing: false });

    const { spawned } = before.click(click);
    assert.deepEqual(world.asked.slice(1), given === null ? [] : [["node", [API_KEY_SCRIPT, ...given], { timeout: 40_000 }]]);
    if (given === null) return;
    before.click(click); // It can come before the choices are drawn as dimmed.
    assert.equal(world.asked.length, 2);
    const saving = apiKeys(settings);
    assert.deepEqual([saving.on, saving.dimmed.every(Boolean), saving.said], [[on], true, [[`Setting it to ${click}…`, "muted"]]], "the old one is on until the new one is saved");
    world.reads.shift()(PAYS(given[1]!));
    await Promise.all(spawned);
    const after = apiKeys(settings);
    assert.deepEqual([after.on, after.dimmed.some(Boolean), after.red, after.said], [[click], false, [], []]);
    assert.deepEqual(world.kept["hive-api-key"], { name: click, missing: false });
  });
}

/** What the dialog says when the key called default is picked and missing. */
const DEFAULT_MISSING = [`The API key that hive's agents are billed to, default, isn't in the macOS keychain, so no agent of hive's starts in API mode. Pick another key in the settings, under Claude, or add it with: security add-generic-password -U -s hive-anthropic -a "$USER" -w`, "ansi1"];
/** Each row is what keys.ts answers, or null while it hasn't, and what the API keys part then says in place of the names. The key called default is picked, and missing. */
const KEY_LISTS: [what: string, answer: object | null, said: string[][]][] = [
  ["keys.ts hasn't answered", null, [["Looking for your API keys…", "muted"], DEFAULT_MISSING]],
  ["there is no key", KEYS({ apiKeys: [] }), [["There is no API key yet. Add one below.", "muted"], DEFAULT_MISSING]],
  ["the keys can't be listed", KEYS({ apiKeys: { problem: "It is locked." } }), [["hive can't list your API keys: It is locked.", "ansi1"], DEFAULT_MISSING]],
  ["keys.ts fails", FAILED("no"), [["hive can't list your API keys: no", "ansi1"], DEFAULT_MISSING]],
];
for (const [what, answer, said] of KEY_LISTS) {
  test(`when ${what}, the API keys part says so, with no choice`, async () => {
    const { settings, opened } = await open({}, answer, ON(null), PAYS("default", true));
    world.reads.shift()(BILLED("api"));
    if (answer === null) await setImmediate(); // keys.ts goes on.
    else await Promise.all(opened.spawned);
    const shown = apiKeys(settings);
    assert.deepEqual([shown.names, shown.said], [[], said]);
  });
}

/** Each row is what api-key.ts answers, in turn, to the read as the dialog opens, to a click on work, and to the read after that, and then what is marked, what is said in red, and what is shared. */
const KEY_TROUBLE: [what: string, answers: object[], on: string[], red: RegExp[], shared: object | null][] = [
  ["the read fails", [FAILED("no")], [], [/^no$/], null],
  ["the save fails", [PAYS("default"), FAILED("no"), PAYS("default")], ["default"], [/^no$/], { name: "default", missing: false }],
  ["the save fails, and so does the read after it", [PAYS("default"), FAILED("no"), FAILED("nor this")], [], [/^no$/], null],
  ["the picked key is missing", [PAYS("gone", true)], [], [/^The API key that hive's agents are billed to, gone, isn't in the macOS keychain, so no agent of hive's starts in API mode\..* security add-generic-password -U -s hive-anthropic\/gone -a "\$USER" -w$/], { name: "gone", missing: true }],
];
for (const [what, [first, ...rest], on, red, shared] of KEY_TROUBLE) {
  test(`when ${what}, the dialog says so of the API key in red, marks ${on[0] ?? "nothing"}, and another can be picked`, async () => {
    // What was shared of the API key is old.
    const { settings, opened } = await open({ kept: { "hive-api-key": { name: "work", missing: false } } }, KEYS({ apiKeys: ["default", "work"] }), ON(null), first);
    world.reads.shift()(BILLED("api"));
    await Promise.all(opened.spawned);
    if (rest.length > 0) {
      const { spawned } = apiKeys(settings).click("work");
      for (const answer of rest) {
        world.reads.shift()(answer);
        await setImmediate(); // The next read starts once this one has failed.
      }
      await Promise.all(spawned);
    }
    const now = apiKeys(settings);
    assert.deepEqual([now.names, now.on, now.dimmed, now.red.length], [["default", "work"], on, [false, false], red.length]);
    red.forEach((says, i) => assert.match(now.red[i]!, says));
    assert.deepEqual(world.kept["hive-api-key"], shared);

    const { spawned } = now.click("work");
    assert.deepEqual(world.asked.at(-1).slice(0, 2), ["node", [API_KEY_SCRIPT, "--name", "work"]]);
    world.reads.shift()(PAYS("work"));
    await Promise.all(spawned);
    assert.deepEqual([apiKeys(settings).on, apiKeys(settings).red], [["work"], []]);
    assert.deepEqual(world.kept["hive-api-key"], { name: "work", missing: false });
  });
}

const SET = (name: string) => [`The ${name} key is set in the macOS keychain.`, "muted"];
const UNSET = (name: string) => [`No ${name} key is set in the macOS keychain.`, "muted"];
const UNKNOWN = (name: string, why: string) => [`hive can't tell whether the ${name} key is in the macOS keychain: ${why}`, "ansi1"];
const FIRST = ["LINEAR_API_KEY is set in the environment that Herdr runs programs with, and goes before the keychain's key.", "muted"];

/** What is said of a key, each with its colour, and the button, from the top. */
type Lines = (string | string[])[];

/** Each row is whether a space is open, what keys.ts answers, and what is then shown of Linear's key and of the Admin key. */
const KEY_LINES: [what: string, space: boolean, answer: object, linear: Lines, admin: Lines][] = [
  ["only Linear's is set", true, KEYS({ linear: { set: true } }), [SET("Linear"), "Remove"], [UNSET("Admin")]],
  ["only the Admin key is set", true, KEYS({ admin: { set: true } }), [UNSET("Linear")], [SET("Admin"), "Remove", "Set", "Set"]], // Those of the monthly credit and its day.
  ["LINEAR_API_KEY is set too, with no space open", false, KEYS({ linear: { set: true }, environment: true }), [SET("Linear"), "Remove", FIRST], [UNSET("Admin")]],
  ["only Linear's can't be read, and LINEAR_API_KEY is set", true, KEYS({ linear: { problem: "It is locked." }, environment: true }), [UNKNOWN("Linear", "It is locked."), FIRST], [UNSET("Admin")]],
  ["keys.ts fails", true, FAILED("no"), [UNKNOWN("Linear", "no")], [UNKNOWN("Admin", "no")]],
];
for (const [what, space, answer, linear, admin] of KEY_LINES) {
  test(`the Linear and the Claude section each say how their key stands when ${what}`, async () => {
    const { settings, opened, answerKeys } = await open(space ? {} : { spaces: [] }, null, null, null, null, null);
    /** The headings, the controls, and what is said of the keys, from the top. */
    const shown = () =>
      drawAll(settings).texts
        .filter(({ text }) => ["Linear", "Linear team", "Set", "Claude", "Billing", "Subscription", "API", "Remove"].includes(text) || /the macOS keychain|LINEAR_API_KEY/.test(text))
        .map(({ text, color }) => (/ /.test(text) && text !== "Linear team" ? [text, color] : text));
    const laidOut = (linear: Lines, admin: Lines) => ["Linear", "Linear team", ...(space ? ["Set"] : []), ...linear, "Claude", "Billing", "Subscription", "API", ...admin];
    const reading = (name: string) => [[`Looking for the ${name} key in the macOS keychain…`, "muted"]];
    assert.deepEqual(shown(), laidOut(reading("Linear"), reading("Admin")));

    answerKeys(answer);
    await setImmediate(); // The billing isn't read yet, which the keys don't wait for.
    assert.deepEqual(shown(), laidOut(linear, admin));
    assert.equal(opened.later.notified, 1);
  });
}

/** An account as main.js shares it, with how much of the weekly limit is used, or null for no figure. */
const ACCOUNT = (name: string | null, weekly: number | null) => {
  const limit = (used: number | null, resets: string) => (used === null ? null : { used, resets, resetsAt: new Date(2100, 0, 1).getTime() });
  return { name, limits: { asOf: Date.now(), weekly: limit(weekly, "Mon 6am") }, problem: null };
};
const FIGURES = (weekly: string[]) => [["Weekly", "muted"], weekly, ...(weekly[0] === "–" ? [] : [["Mon 6am", "muted"]])];
const NAMED = (name: string) => [name, "foreground"];
const PROBLEM = "Claude Code can't say how much is used: no answer";

/** Each row is what main.js last shared of the accounts, or undefined before its first read in this run of Herdr, and what the dialog's Usage part then shows, each text with its colour. */
const USAGES: [what: string, shared: object[] | undefined, shown: string[][]][] = [
  ["nothing is read yet", undefined, [["Reading the usage of your Claude accounts…", "muted"]]],
  ["two accounts have figures, and one of them none for the week", [ACCOUNT("me@acme.test", 56), ACCOUNT("b@acme.test", null)], [
    NAMED("me@acme.test"), ...FIGURES(["56%", "foreground"]),
    NAMED("b@acme.test"), ...FIGURES(["–", "dim"]),
  ]],
  ["one has no limits", [ACCOUNT("me@acme.test", 100), { name: "out", limits: null, problem: null }], [
    NAMED("me@acme.test"), ...FIGURES(["100%", "foreground"]),
    NAMED("out"), ["None: signed out, or on an API key.", "dim"],
  ]],
  ["one has a problem, and the read of another failed", [ACCOUNT("me@acme.test", 56), { name: "broken", limits: null, problem: PROBLEM }, { name: null, limits: null, problem: "node ended with 1" }], [
    NAMED("me@acme.test"), ...FIGURES(["56%", "foreground"]),
    NAMED("broken"), [PROBLEM, "ansi1"],
    ["node ended with 1", "ansi1"],
  ]],
];
for (const [what, shared, shown] of USAGES) {
  test(`under Claude, Usage shows each account's figures when ${what}`, async () => {
    const { settings } = await open(shared === undefined ? {} : { kept: { "hive-usage": shared } });
    const { texts } = tile(settings, "claude");
    const usage = texts.findIndex(({ text }) => text === "Usage");
    const key = texts.findIndex(({ text }) => text === "Admin key");
    assert.ok(usage > texts.findIndex(({ text }) => text === "API"), "it comes after Billing's choices");
    assert.equal(texts[usage]!.color, "foreground");
    assert.match(texts[usage + 1]!.text, /^How much of each Claude account's limits is used/);
    assert.deepEqual(texts.slice(usage + 2, key).filter(({ text }) => text !== "").map(({ text, color }) => [text, color]), shown);
  });
}

/** Each key that the dialog can save, of which default and work are API keys by those names: what it calls it, its item in the keychain, its box, what keys.ts is given for it, the key as it is pasted into the box, the file that it goes through, the button that saves it, and what is said meanwhile. */
const SAVED = {
  linear: { name: "Linear", item: "hive-linear", box: "linear", given: ["linear"], pasted: "lin_api_pasted", file: "/home/.hive/keys/linear", button: "settings-key-save", saving: "Checking the key with Linear…" },
  default: { name: "default", item: "hive-anthropic", box: "anthropic", given: ["anthropic", "default"], pasted: "sk-ant-pasted", file: "/home/.hive/keys/anthropic", button: "settings-anthropic-key-save", saving: "Saving the key…" },
  work: { name: "work", item: "hive-anthropic/work", box: "anthropic", given: ["anthropic", "work"], pasted: "sk-ant-pasted", file: "/home/.hive/keys/anthropic", button: "settings-anthropic-key-save", saving: "Saving the key…" },
  admin: { name: "Admin", item: "hive-anthropic-admin", box: "admin", given: ["admin"], pasted: "sk-ant-admin-pasted", file: "/home/.hive/keys/admin", button: "settings-admin-key-save", saving: "Saving the key…" },
  telegram: { name: "Telegram", item: "hive-telegram", box: "telegram", given: ["telegram"], pasted: TOKEN, file: "/home/.hive/keys/telegram", button: "settings-telegram-token-save", saving: "Checking the token with Telegram…" },
} as const;
type Key = keyof typeof SAVED;
const ALL: Key[] = ["linear", "default", "work", "admin"];
/** Whether `key` is one of the API keys, which have a name box, and a place in the list instead of a line of their own. */
const isApiKey = (key: Key) => SAVED[key].box === "anthropic";
const otherThan = (key: Key): Key => (key === "linear" ? "work" : "linear");
const KEYS_SCRIPT = "/home/herdr/mods/hive/keys.ts";
const SPEND_SCRIPT = "/home/herdr/mods/hive/spend.ts";
const READY = (key: Key) => ({ code: 0, stdout: `${SAVED[key].file}\n`, stderr: "" });
/** The button beside a key that is set. */
const REMOVE = ["Remove", "foreground"];
/** What is said while spend.ts reads the spend, which it does once the Admin key is set. */
const READING_SPEND = ["Reading the API spend this month…", "muted"];
const readingIf = (key: Key) => (key === "admin" ? [READING_SPEND] : []);

/** What is said of how `key` stands, which the list says of an API key. */
const standsOf = (key: Key, set: boolean) => (isApiKey(key) ? [] : set ? [SET(SAVED[key].name), REMOVE] : [UNSET(SAVED[key].name)]);

/** Pastes a key in the box of `key`, with its name typed when it has one. */
function paste(settings: any, key: Key) {
  settings.keyBoxes[SAVED[key].box].set_value(SAVED[key].pasted);
  if (isApiKey(key)) settings.keyName.set_value(` ${SAVED[key].name} `);
}

/** Opens the dialog with a key pasted in the box of `key`, and no key in the keychain so far but the API key called other, which is picked. */
async function openWithKey(key: Key) {
  const { settings, opened } = await open({}, KEYS({ apiKeys: ["other"] }), ON(null), PAYS("other"));
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  world.asked = [];
  paste(settings, key);
  /** What is shown below the box of a key, in its section, and whether its Save is dimmed. */
  const shows = (of = key) => {
    const { ids } = drawAll(settings);
    const { texts } = tile(settings, of === "linear" ? "linear" : of === "telegram" ? "notifications" : "claude");
    const at = (heading: string) => texts.findIndex(({ text }) => text === heading);
    // Each key's part ends where the next begins. The Admin key's ends at the monthly credit, when that is there, and else with the tile, as Linear's does.
    const apiKeys = [texts.findIndex(({ text }) => ABOUT_API_KEY.test(text)), at("Usage")] as const;
    const section = texts.slice(...({ linear: [0, texts.length], default: apiKeys, work: apiKeys, admin: [at("Admin key"), at("Monthly credit") === -1 ? texts.length : at("Monthly credit")], telegram: [0, at("Notifier")] } as const)[of]);
    const said = section.slice(section.findIndex(({ text }) => text === "Save") + 1);
    return { said: said.map(({ text, color }) => [text, color]), dimmed: ids.get(SAVED[of].button).alpha === 0.5 };
  };
  return { settings, shows };
}

/** Each row is a way to save a key. */
const SAVES: [how: string, save: (settings: any, key: Key, cx: object) => void][] = [
  ["Enter", (settings, key, cx) => settings.keyBoxes[SAVED[key].box].handlers.submit({}, cx)],
  ["a click on Save", (settings, key, cx) => drawAll(settings).ids.get(SAVED[key].button).click({}, cx)],
  ["Enter in the name box", (settings, _key, cx) => settings.keyName.handlers.submit({}, cx)],
];
for (const key of ALL) for (const [how, save] of SAVES.slice(0, isApiKey(key) ? 3 : 2)) {
  const { name, box, given, pasted, file, saving } = SAVED[key];
  const other = otherThan(key);
  test(`${how} saves the pasted ${name} key through a file, and the box is then empty and the dialog says that ${isApiKey(key) ? "there is one of that name" : "a key is set"}`, async () => {
    const { settings, shows } = await openWithKey(key);
    paste(settings, other);
    assert.equal(settings.keyBoxes[box].masked, true, "the box hides what is typed");
    const cx = context();
    save(settings, key, cx);
    cx.open = false;
    for (const again of ALL) save(settings, again, context()); // It can come before the buttons are drawn as dimmed.
    assert.deepEqual(world.asked, [["node", [KEYS_SCRIPT, "--ready", ...given]]], "only one key is saved at a time");
    assert.deepEqual(shows(), { said: [[saving, "muted"], ...standsOf(key, false)], dimmed: true });
    const untouched = standsOf(other, false);
    assert.deepEqual(shows(other), { said: untouched, dimmed: true });

    world.reads.shift()(READY(key));
    await setImmediate();
    assert.deepEqual(world.written, [[file, pasted, null]]);
    assert.deepEqual(world.asked[1].slice(0, 2), ["node", [KEYS_SCRIPT, "--save", ...given]]);

    world.reads.shift()({ code: 0, stdout: "", stderr: "" });
    await setImmediate();
    assert.deepEqual(world.asked[2].slice(0, 2), ["node", [KEYS_SCRIPT]], "the keychain is looked at again");
    assert.deepEqual(shows(), { said: isApiKey(key) ? [] : [[`Looking for the ${name} key in the macOS keychain…`, "muted"]], dimmed: true });
    assert.deepEqual(shows(other), { said: untouched, dimmed: true });
    assert.deepEqual(apiKeys(settings).names, ["other"], "the list stays until it is read again");
    world.reads.shift()(KEYS(isApiKey(key) ? { apiKeys: [name, "other"] } : { [key]: { set: true }, apiKeys: ["other"] }));
    await Promise.all(cx.spawned);
    assert.deepEqual([settings.keyBoxes[box].value(), settings.keyBoxes[SAVED[other].box].value()], ["", SAVED[other].pasted]);
    assert.equal(settings.keyName.value(), isApiKey(other) ? ` ${SAVED[other].name} ` : "");
    assert.deepEqual(shows(), { said: [...standsOf(key, true), ...readingIf(key)], dimmed: false });
    assert.deepEqual(shows(other), { said: untouched, dimmed: false });
    const { names, on } = apiKeys(settings);
    assert.deepEqual([names, on], [isApiKey(key) ? [name, "other"] : ["other"], ["other"]], "the pick stays");
    const then = isApiKey(key) ? [["node", [API_KEY_SCRIPT]]] : key === "admin" ? [["node", [SPEND_SCRIPT]]] : [];
    assert.deepEqual(world.asked.slice(3).map((asked: unknown[]) => asked.slice(0, 2)), then, "the spend is read once an Admin key is saved, and whether the picked API key is missing once an API key is");
    assert.ok(!JSON.stringify(world.asked).includes(pasted), "the key is in no command's arguments");
  });
}

/** Each row is why a key isn't kept, which key, what Herdr fails to write the file with, what its calls end with in turn before the keychain is looked at again, what is said, and whether the file is to be deleted. */
const UNSAVED: [what: string, key: Key, unwritable: string | null, ends: object[], said: string, deleted: boolean][] = [
  ["Linear refuses it", "linear", null, [READY("linear"), { code: 1, stdout: "", stderr: "(node:1) Warning: x\nError: Linear refused the key in the box.\n" }, {}], "Linear refused the key in the box.", true],
  ["the script that saves it can't start", "linear", null, [READY("linear"), Promise.reject(new Error("No such program: node")), {}], "No such program: node", true],
  ["the file can't be written, and Herdr quotes it", "linear", `can't write ${SAVED.linear.pasted}`, [READY("linear"), {}], "hive couldn't write the key to the file /home/.hive/keys/linear, which its script reads it from.", true],
  ["the folder for the file can't be made", "linear", null, [{ code: 1, stdout: "", stderr: "Error: EACCES: permission denied\n" }], "EACCES: permission denied", false],
  ["what is in the API key's box isn't a key", "work", null, [READY("work"), { code: 1, stdout: "", stderr: "Error: What is in the box isn't a key.\n" }, {}], "What is in the box isn't a key.", true],
  ["what is in the Admin key's box isn't a key", "admin", null, [READY("admin"), { code: 1, stdout: "", stderr: "Error: What is in the box isn't a key.\n" }, {}], "What is in the box isn't a key.", true],
];
for (const [what, key, unwritable, ends, said, deleted] of UNSAVED) {
  const { box, pasted, file } = SAVED[key];
  for (const end of ends) if (end instanceof Promise) end.catch(() => {}); // It is only awaited once its test runs.
  test(`when ${what}, the dialog says why in red, keeps the box as it was, and shows none of the key`, async () => {
    const { settings, shows } = await openWithKey(key);
    world.unwritable = unwritable;
    const cx = context();
    settings.saveKey(box, cx);
    cx.open = false;
    for (const end of ends) {
      world.reads.shift()(end);
      await setImmediate();
    }
    assert.deepEqual(world.asked.filter(([command]: [string]) => command === "rm"), deleted ? [["rm", ["-f", file]]] : []);
    world.reads.shift()(KEYS({ [key]: { set: true } }));
    await Promise.all(cx.spawned);
    assert.deepEqual(shows(), { said: [[said, "ansi1"], ...standsOf(key, true), ...readingIf(key)], dimmed: false });
    assert.equal(settings.keyBoxes[box].value(), pasted);
    if (isApiKey(key)) assert.equal(settings.keyName.value(), ` ${key} `);
    assert.ok(!JSON.stringify([world.asked, drawAll(settings).texts]).includes(pasted));
  });
}

for (const key of ["linear", "work", "admin"] as const) {
  test(`saving an empty box for the ${SAVED[key].name} key says so, and runs nothing`, async () => {
    const { settings, shows } = await openWithKey(key);
    settings.keyBoxes[SAVED[key].box].set_value(" ");
    settings.saveKey(SAVED[key].box, context());
    assert.deepEqual(shows(), { said: [["The box is empty. Paste a key to save it.", "ansi1"], ...standsOf(key, false)], dimmed: false });
    assert.deepEqual([world.asked, world.written], [[], []]);
  });
}

const BAD_NAME = "What is in the name box can't be the name of a key: a name has only letters, digits, ., _ and -, up to 64 of them.";
/** Each row is a name that no key can have, and what is said of it. */
const BAD_NAMES: [what: string, name: string, said: string][] = [
  ["is empty", " ", "The key needs a name of your own, such as work."],
  ["has a space", "my work", BAD_NAME],
  ["is a path", "a/b", BAD_NAME],
  ["is too long", "a".repeat(65), BAD_NAME],
  ["is a key", `sk-ant-api03-${"aB3_".repeat(24)}`, BAD_NAME],
];
for (const [what, name, said] of BAD_NAMES) {
  test(`when the name of an API key ${what}, the dialog refuses it in red without repeating it, runs nothing, and says no more of it once the name is another`, async () => {
    const { settings, shows } = await openWithKey("work");
    settings.keyName.set_value(name);
    settings.saveKey("anthropic", context());
    assert.deepEqual(shows(), { said: [[said, "ansi1"]], dimmed: false });
    assert.deepEqual([world.asked, world.written], [[], []]);
    assert.deepEqual([settings.keyName.value(), settings.keyBoxes.anthropic.value()], [name, SAVED.work.pasted]);
    settings.keyName.set_value("work");
    assert.deepEqual(shows().said, []);
  });
}

/** What is said when the API key called `name` is picked and missing, up to the command that adds it. */
const GONE = (name: string) => `The API key that hive's agents are billed to, ${name}, isn't in the macOS keychain, so no agent of hive's starts in API mode.`;
const THREE = KEYS({ apiKeys: ["default", "spare", "work"] });
/** Each row is the key that is picked, the one to remove, its item, what keys.ts answers to that, and to the read after it when that failed, the keys that are then left, the one that is marked, and what is said in red. */
const KEY_REMOVALS: [what: string, pick: string, name: string, item: string, answers: object[], left: string[], on: string[], red: string[]][] = [
  ["a key that isn't picked", "default", "work", "hive-anthropic/work", [DONE], ["default", "spare"], ["default"], []],
  ["the picked key", "work", "work", "hive-anthropic/work", [DONE], ["default", "spare"], [], [GONE("work")]],
  ["default, which is picked", "default", "default", "hive-anthropic", [DONE], ["spare", "work"], [], [GONE("default")]],
  ["a key that the keychain doesn't let go", "work", "work", "hive-anthropic/work", [FAILED("It is locked."), THREE], ["default", "spare", "work"], ["work"], ["hive can't remove the API key work from the macOS keychain: It is locked."]],
  ["a key that the keychain doesn't let go, and can't be read after that", "default", "work", "hive-anthropic/work", [FAILED("It is locked."), FAILED("no")], ["default", "spare", "work"], ["default"], ["hive can't remove the API key work from the macOS keychain: It is locked."]],
  ["a key that is gone though its removal failed", "default", "work", "hive-anthropic/work", [FAILED("It is slow."), KEYS({ apiKeys: ["default", "spare"] })], ["default", "spare"], ["default"], []],
];
for (const [what, pick, name, item, answers, left, on, red] of KEY_REMOVALS) {
  test(`Remove beside ${what} has ${item} removed, after which the list has ${left.join(" and ")}, and no other key is picked`, async () => {
    const { settings, opened } = await open({}, THREE, ON(null), PAYS(pick));
    world.reads.shift()(BILLED("api"));
    await Promise.all(opened.spawned);
    world.asked = [];
    const before = apiKeys(settings);
    assert.deepEqual([before.names, before.removes], [["default", "spare", "work"], [1, 1, 1]]);
    const { spawned, notified } = before.remove(name);
    before.remove(name); // It can come before the button is drawn as dimmed.
    assert.equal(notified, 1);
    assert.deepEqual(world.asked.map((asked: unknown[]) => asked.slice(0, 2)), [["node", [KEYS_SCRIPT, "remove", item]]]);
    const going = apiKeys(settings);
    assert.deepEqual([going.names, going.removes, going.said], [before.names, before.names.map((one) => (one === name ? 0.5 : 1)), [[`Removing the API key ${name}…`, "muted"]]], "it is there until it is removed");

    for (const answer of answers) {
      world.reads.shift()(answer);
      await setImmediate(); // The read starts once the removal has failed.
    }
    assert.deepEqual(apiKeys(settings).names, left, "also before the pick is read again");
    world.reads.shift()(PAYS(pick, !left.includes(pick)));
    await Promise.all(spawned);
    await setImmediate();
    const after = apiKeys(settings);
    assert.deepEqual([after.names, after.on, after.removes], [left, on, left.map(() => 1)]);
    assert.equal(after.red.length, red.length);
    red.forEach((says, i) => assert.ok(after.red[i]!.startsWith(says), after.red[i]));
    assert.deepEqual(world.asked.slice(1).map((asked: unknown[]) => asked[1]), [...answers.slice(1).map(() => [KEYS_SCRIPT]), [API_KEY_SCRIPT]]);
    assert.deepEqual(world.kept["hive-api-key"], { name: pick, missing: !left.includes(pick) });
  });
}

test("an API key that is removed while its pick is being saved is said to be missing once that has ended", async () => {
  const { settings, opened } = await open({}, THREE, ON(null), PAYS("default"));
  world.reads.shift()(BILLED("api"));
  await Promise.all(opened.spawned);
  apiKeys(settings).click("work");
  apiKeys(settings).remove("work");
  const [picked, removed] = world.reads.splice(0, 2);
  removed(DONE);
  await setImmediate();
  assert.deepEqual(world.reads, [], "it isn't read while the pick is being saved");
  picked(PAYS("work")); // From before the key was gone.
  await setImmediate();
  world.reads.shift()(PAYS("work", true));
  await setImmediate();
  const { names, on, red } = apiKeys(settings);
  assert.deepEqual([names, on, red.length], [["default", "spare"], [], 1]);
  assert.ok(red[0]!.startsWith(GONE("work")));
});

/** The keys that have a line of their own. */
const LINED = ["linear", "admin"] as const;
/** Those keys in the dialog: what is said of them, each with its colour, how opaque each Remove button is, and a click on one as it is drawn now. */
function removal(settings: any) {
  const { texts, ids } = drawAll(settings);
  return {
    said: texts.filter(({ text }) => /the macOS keychain|^Removing/.test(text)).map(({ text, color }) => [text, color]),
    spend: texts.filter(({ text }) => /API spend/.test(text)).map(({ text, color }) => [text, color]),
    opacity: Object.fromEntries(LINED.flatMap((key) => (ids.has(`settings-remove-${key}`) ? [[key, ids.get(`settings-remove-${key}`).alpha]] : []))),
    click: (key: string) => {
      const cx = context();
      ids.get(`settings-remove-${key}`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

const LINEAR_SET = KEYS({ linear: { set: true } });
const BOTH_SET = KEYS({ linear: { set: true }, admin: { set: true } });
/** What spend.ts answers when the organization has spent `cents` this month, by figures from `refreshedAt`. */
const SPENT = (cents: number, refreshedAt: string | null) => ({ code: 0, stdout: `${JSON.stringify({ spend: { cents, refreshedAt } })}\n`, stderr: "" });
const LINE = ["API spend this month: about $0.00", "muted"];

/** Each row is the key to remove, its item, what is said while it is removed, and after. */
const REMOVES: [key: (typeof LINED)[number], item: string, removing: string[][], left: string[][]][] = [
  ["linear", "hive-linear", [SET("Linear"), ["Removing the Linear key…", "muted"], SET("Admin")], [UNSET("Linear"), SET("Admin")]],
  ["admin", "hive-anthropic-admin", [SET("Linear"), SET("Admin"), ["Removing the Admin key…", "muted"]], [SET("Linear"), UNSET("Admin")]],
];
for (const [key, item, removing, left] of REMOVES) {
  test(`Remove beside the ${key} key has ${item} removed, and the dialog then says that it isn't set, and that the other still is`, async () => {
    const { settings, opened } = await open({}, BOTH_SET);
    world.reads.shift()(BILLED("subscription"));
    await Promise.all(opened.spawned);
    world.reads.shift()(SPENT(0, null)); // The Admin key is set, so the spend is read.
    await Promise.all(opened.spawned);
    world.asked = [];
    const others = LINED.filter((one) => one !== key);

    const before = removal(settings);
    assert.deepEqual([before.opacity, before.spend], [{ linear: 1, admin: 1 }, [LINE]]);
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

/** The hive that keys.ts names in the dialog's tests, and what keys.ts answers with the bot's token as `telegram` and the chat `paired`. */
const BOT = ["node", "/hive/src/cli.ts"];
const BOT_KEYS = (telegram: object, paired: string | null) => KEYS({ telegram, paired, hive: BOT });
const PAIR_BUTTONS = [["Pair", "foreground"], ["Unpair", "foreground"], ["Test message", "foreground"]];
const TOKEN_SET = ["The bot's token is set, in the keychain item hive-telegram.", "muted"];
const NO_TOKEN = ["No bot's token is set yet.", "muted"];
const NO_CHAT = ["No chat is paired with the bot.", "muted"];
const CHAT_PAIRED = (chat: string) => [`The chat ${chat} is paired with the bot.`, "muted"];
const REMOVE_TOKEN = ["Remove token", "foreground"];

/** The Telegram part of the Notifications section, which comes last, between the switches and the notifier's line: what is said in it after its Save, each with its colour, and how opaque Pair is. */
function telegramPart(settings: any) {
  const { texts, ids } = drawAll(settings);
  const part = texts.slice(texts.findIndex(({ text }) => text === "Notifications"), texts.findIndex(({ text }) => text === "Notifier"));
  return { said: part.slice(part.findIndex(({ text }) => text === "Save") + 1).map(({ text, color }) => [text, color]), pair: ids.get("settings-notifier-pair").alpha };
}

/** The events, in the order of their switches in the Notifications section. */
const EVENTS = ["needs-human", "failed", "waiting-on-you", "limit-wait", "cant-rent", "cant-start", "started", "pr-opened", "merged", "routine-ended"];

/** The switches of the Notifications section: those that are lit, whether each is dimmed, and what is said in red there before the bot's part. */
function switches(settings: any) {
  const { texts, ids } = drawAll(settings);
  const at = EVENTS.map((event) => ({ event, at: ids.get(`settings-notify-${event}`) }));
  const from = texts.findIndex(({ text }) => text === "Notifications");
  const part = texts.slice(from, texts.findIndex(({ text }, i) => i > from && text === "Save"));
  return {
    lit: at.filter(({ at }) => "fill" in at).map(({ event }) => event),
    dimmed: at.map(({ at }) => at.alpha === 0.5),
    red: part.filter(({ color }) => color === "ansi1").map(({ text }) => text),
    /** Clicks on the switch of `event` as it is drawn now. */
    click: (event: string) => {
      const cx = context();
      ids.get(`settings-notify-${event}`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

const BROKEN = "/home/.hive/notify has a line that names no event: \"sarted\", so the notifier sends the defaults: needs-human, failed, waiting-on-you, limit-wait, cant-rent, cant-start. Put there the events to send, one on each line, from: started, needs-human, failed, pr-opened, waiting-on-you, limit-wait, cant-rent, cant-start, merged, routine-ended.";
const NOT_SWITCHED = "Which events the notifier sends can't be saved in /home/.hive/notify: EACCES: permission denied, open '/home/.hive/notify.new'";
/** Each row is what notify.ts answers as the dialog opens, and what is then said in red, the switch that is clicked, what notify.ts is then given, what it answers, and the switches then lit, and what is then said in red. */
const SWITCHES: [what: string, first: object, red: string[], click: string, given: string[], answer: object, lit: string[], after: string[]][] = [
  ["the defaults are read, and Started is switched on", SWITCHED(DEFAULT_ON), [], "started", ["on", "started"], SWITCHED(["started", ...DEFAULT_ON]), [...DEFAULT_ON, "started"], []],
  ["the save fails", SWITCHED(DEFAULT_ON), [], "failed", ["off", "failed"], FAILED(NOT_SWITCHED), DEFAULT_ON, [NOT_SWITCHED]],
  ["the file is broken, and Started is switched on", SWITCHED(DEFAULT_ON, BROKEN), [BROKEN], "started", ["on", "started"], SWITCHED(["started", ...DEFAULT_ON]), [...DEFAULT_ON, "started"], []],
];
for (const [what, first, red, click, given, answer, lit, after] of SWITCHES) {
  test(`when ${what}, the Notifications section lights what notify.ts says, and is dimmed while it runs`, async () => {
    const { settings, opened, answerSwitches } = await open({}, KEYS(), ON(null), PAYS("default"), null);
    world.reads.shift()(BILLED("subscription"));
    await setImmediate();
    const before = switches(settings);
    assert.deepEqual([before.lit, before.dimmed], [[], EVENTS.map(() => true)], "nothing is lit before the read ends");
    before.click("started");
    assert.equal(world.asked.length, 1, "a click does nothing before the read ends");

    answerSwitches(first);
    await Promise.all(opened.spawned);
    const read = switches(settings);
    assert.deepEqual([read.lit, read.dimmed, read.red], [DEFAULT_ON, EVENTS.map(() => false), red]);

    const { spawned, notified } = read.click(click);
    read.click(click); // It can come before the switches are drawn as dimmed.
    assert.deepEqual(world.asked.slice(1), [["node", [NOTIFY_SCRIPT, ...given]]]);
    assert.equal(notified, 1);
    const meanwhile = switches(settings);
    assert.deepEqual([meanwhile.lit, meanwhile.dimmed], [DEFAULT_ON, EVENTS.map(() => true)], "what was read stays lit until notify.ts says what is on");
    meanwhile.click("merged");
    assert.equal(world.asked.length, 2, "a click does nothing while notify.ts runs");

    world.reads.shift()(answer);
    await Promise.all(spawned);
    const now = switches(settings);
    assert.deepEqual([now.lit, now.dimmed, now.red], [lit, EVENTS.map(() => false), after]);
    assert.equal(world.asked.length, 2, "nothing is read again");
  });
}

/** A figure of the table of the levels' figures, from its cell: its id without what all of them start with, its text, the colour of that, its tooltip, the box that it is typed in, as it is drawn and with the InputState that has its text, or null for one that is plain text, and the Reset beside it, or null for none. */
function figureOf(cell: any) {
  const [kid, reset = null, ...more] = cell.kids;
  const input = typeof kid === "string" ? null : kid.kids[0];
  assert.deepEqual(more, [], "nothing else is in the cell");
  if (reset !== null) assert.deepEqual([reset.elementId, read(reset).texts], [`${cell.elementId}-reset`, [{ text: "Reset", color: "muted" }]]);
  return {
    reset,
    id: cell.elementId.replace("settings-rent-", ""),
    text: (input === null ? kid : input.box.value()) as string,
    color: input === null ? cell.color : input.color,
    tip: "tip" in cell ? cell.tip : null,
    drawn: input === null ? null : kid,
    box: input === null ? null : input.box,
  };
}

/** All that is under the title of the Rented machines section: the rows of the table of the levels' figures, with its heads first, the colour of each head, the figures that are plain text and in no box, those that aren't just in the usual colour, each with its colour and its tooltip, whether each box is dimmed, those that have a Reset, each with whether that is dimmed, and what is said under the table, with its colour. With no table, `rows` is null, and `said` has what is there in its place. */
function levelTable(settings: any) {
  const { ids } = tile(settings, "rented");
  const [title, ...bodies] = ids.get("settings-rented-tile").kids;
  assert.deepEqual([read(title).texts, bodies], [[{ text: "Rented machines", color: "foreground" }], [ids.get("settings-rented-body")]]);
  const [first, ...more] = bodies[0].kids;
  assert.deepEqual(more, [], "nothing else is under the title");
  if (!ids.has("settings-rent-figures")) return { rows: null, figures: [], said: read(first).texts.map(({ text, color }) => [text, color]) };
  const [table, ...under] = first.kids;
  const [names, scrolls] = table.kids;
  const figures = scrolls.kids.flatMap((column: any) => column.kids.slice(1).map(figureOf)) as ReturnType<typeof figureOf>[];
  const textOf = (kid: any) => read(kid).texts.map(({ text }) => text).join();
  return {
    rows: names.kids.map((name: any, i: number) => [textOf(name), ...scrolls.kids.map((column: any) => (i === 0 ? textOf(column.kids[0]) : figureOf(column.kids[i]).text))]) as string[][],
    heads: [names, ...scrolls.kids].map((column) => read(column.kids[0]).texts[0]!.color),
    figures,
    plain: figures.filter(({ box }) => box === null).map(({ id }) => id).sort(),
    marked: Object.fromEntries(figures.filter(({ color, tip }) => color !== "foreground" || tip !== null).map(({ id, color, tip }) => [id, [color, tip]])),
    dimmed: figures.flatMap(({ drawn }) => (drawn === null ? [] : [drawn.alpha === 0.5])),
    resets: Object.fromEntries(figures.flatMap(({ id, reset }) => (reset === null ? [] : [[id, reset.alpha === 0.5]]))),
    said: under.flatMap((line: any) => read(line).texts.map(({ text, color }) => [text, color])),
  };
}

/** What each cell of the table has, by its id, such as low-wait. */
const cellTexts = (settings: any) => Object.fromEntries(levelTable(settings).figures.map(({ id, text }) => [id, text]));
/** The box of a figure of a level, such as low-wait, as it is drawn now. */
const boxOf = (settings: any, id: string) => levelTable(settings).figures.find((figure) => figure.id === id)!.box;
/** Has the box of that figure have `text`, as typing does. */
function typeIn(settings: any, id: string, text: string): void {
  const box = boxOf(settings, id);
  box.set_value(text);
  const cx = context();
  box.handlers.change({}, cx);
  assert.equal(cx.notified, 1, "the view is drawn again, since what is said of the box can be of another text");
}
/** Presses Enter in the box of that figure. */
function enterIn(settings: any, id: string) {
  const cx = context();
  boxOf(settings, id).handlers.submit({}, cx);
  cx.open = false; // The call has returned, as it does before the script answers.
  return cx;
}
/** Clicks the Reset beside that figure. */
function clickReset(settings: any, id: string) {
  const cx = context();
  levelTable(settings).figures.find((figure) => figure.id === id)!.reset.click({}, cx);
  cx.open = false; // As above.
  return cx;
}

const HEADS = ["Level", "Most machines", "Idle for (min)", "Wait (min)", "Rent at once from (runs)", "Spares"];
/** Figures that are set at every level, in the form of rent-figures.ts. That of aggressive's wait is its default. */
const SOME_SET: SetFigures = { low: { wait: "3", idle: "5", burst: "4" }, moderate: { most: "10", burst: "never" }, aggressive: { wait: "0", spares: "2" }, max: { most: "20" } };
/** Each row is the figures that are set, the rows of the table under its heads, and the cells in the accent colour, each with its tooltip, which are also those with a Reset. */
const TABLES: [what: string, set: SetFigures, rows: string[][], marked: Record<string, string>][] = [
  ["no figure is set", {}, [
    ["Low", "5", "1", "10", "never", "0"],
    ["Moderate", "8", "1", "5", "5", "0"],
    ["Aggressive", "32", "1", "0", "never", "1"],
    ["Max", "32", "never", "–", "–", "–"],
  ], {}],
  ["figures are set at every level, one of them to its default", SOME_SET, [
    ["Low", "5", "5", "3", "4", "0"],
    ["Moderate", "10", "1", "5", "never", "0"],
    ["Aggressive", "32", "1", "0", "never", "2"],
    ["Max", "20", "never", "–", "–", "–"],
  ], {
    "low-idle": "The default is 1 min", "low-wait": "The default is 10 min", "low-burst": "The default is never",
    "moderate-most": "The default is 8", "moderate-burst": "The default is 5",
    "aggressive-wait": "The default is 0 min", "aggressive-spares": "The default is 1",
    "max-most": "The default is 32",
  }],
];
/** The figures that can't be set, which are plain text. */
const PLAIN = ["max-burst", "max-idle", "max-spares", "max-wait"];
for (const [what, set, rows, marked] of TABLES) {
  test(`when ${what}, the section Rented machines has only the table of every figure of each level, each that can be set in a box, with those that are set, and no others, in the accent colour with hive's default in a tooltip and a Reset beside them`, async () => {
    const { settings } = await open({}, KEYS(), ON(null), PAYS("default"), SWITCHED(DEFAULT_ON), LEVELS_AT(set));
    await setImmediate();
    const { figures, ...table } = levelTable(settings);
    assert.deepEqual(table, {
      rows: [HEADS, ...rows],
      heads: HEADS.map(() => "muted"),
      plain: PLAIN,
      marked: Object.fromEntries(Object.entries(marked).map(([cell, tip]) => [cell, ["accent", tip]])),
      dimmed: Array(16).fill(false),
      resets: Object.fromEntries(Object.keys(marked).map((cell) => [cell, false])),
      said: [],
    });
  });
}

const FIGURES_READING = [["Reading the figures of each level…", "muted"]];
const FIGURES_UNREAD = "The figures of the rent levels can't be read from /home/.hive/dispatcher/rent-figures.json: EACCES: permission denied";
/** Answers the one run of that script that waits for an answer. */
function answerRun(script: string, answer: object): void {
  const waits = world.asked.flatMap(([, [ran]]: [string, string[]], i: number) => (ran === script ? [i] : []));
  assert.equal(waits.length, 1, `${script} runs once`);
  world.asked.splice(waits[0], 1);
  world.reads.splice(waits[0], 1)[0](answer);
}
/** Leaves the view, and has it show again. */
async function showsAgain(settings: any): Promise<void> {
  await goTo("overview");
  settings.draw(THEME, "linear", context());
  await goTo("settings");
  settings.draw(THEME, "linear", context());
  await setImmediate();
}
/** The idle times in the table, from low to max, or what is said in its place. */
const idleTimes = (settings: any) => {
  const { rows, said } = levelTable(settings);
  return rows === null ? said : rows.slice(1).map((row) => row[2]);
};
const AT_IDLE = (minutes: string) => LEVELS_AT(Object.fromEntries(["low", "moderate", "aggressive"].map((level) => [level, { idle: minutes }])));
const TIMES = (minutes: string) => [minutes, minutes, minutes, "never"];
const RED = [[FIGURES_UNREAD, "ansi1"]];
/** Each row is what rent-figures.ts answers as the settings open, and what then shows, and what it answers once they show again, with what that shows. */
const FIGURE_READS: [what: string, first: object, shown: unknown[], second: object, after: unknown[]][] = [
  ["others by the second time", LEVELS_AT(), TIMES("1"), AT_IDLE("5"), TIMES("5")],
  ["not to be read the first time", FAILED(FIGURES_UNREAD), RED, AT_IDLE("3"), TIMES("3")],
  ["not to be read the second time", LEVELS_AT(), TIMES("1"), FAILED(FIGURES_UNREAD), RED],
  ["not to be told the second time, as their read ends without a word", LEVELS_AT(), TIMES("1"), WORDLESS, [[NO_WORD, "ansi1"]]],
];
for (const [what, first, shown, second, after] of FIGURE_READS) {
  test(`the levels' figures are read as the settings open, and again once they show again, and the table, or why there is none, goes by the last read, when they are ${what}`, async () => {
    const { settings, opened, answerFigures } = await open({}, KEYS(), ON(null), PAYS("default"), SWITCHED(DEFAULT_ON), null);
    world.reads.shift()(BILLED("subscription"));
    world.asked = [];
    await setImmediate();
    assert.deepEqual(idleTimes(settings), FIGURES_READING);
    const { notified } = opened.later;
    answerFigures(first);
    await setImmediate();
    assert.deepEqual([idleTimes(settings), opened.later.notified], [shown, notified + 1]);

    await showsAgain(settings);
    assert.deepEqual(idleTimes(settings), FIGURES_READING);
    answerRun(FIGURES_SCRIPT, second);
    await setImmediate();
    assert.deepEqual(idleTimes(settings), after);
  });
}

test("when the settings show again while the levels' figures are still being read, they aren't read a second time beside that, and what the read gives shows", async () => {
  const { settings, answerFigures } = await open({}, KEYS(), ON(null), PAYS("default"), SWITCHED(DEFAULT_ON), null);
  world.reads.shift()(BILLED("subscription"));
  world.asked = [];
  await setImmediate();
  await showsAgain(settings);
  assert.ok(world.asked.length > 0, "the others are read again");
  assert.ok(!world.asked.some(([, [script]]: [string, string[]]) => script === FIGURES_SCRIPT));
  assert.deepEqual(idleTimes(settings), FIGURES_READING);
  answerFigures(AT_IDLE("5"));
  await setImmediate();
  assert.deepEqual(idleTimes(settings), TIMES("5"));
});

/** Opens the settings with those figures set, with nothing left that runs. */
async function withFigures(set: SetFigures = {}) {
  const { settings } = await open({}, KEYS(), ON(null), PAYS("default"), SWITCHED(DEFAULT_ON), LEVELS_AT(set));
  world.reads.shift()(BILLED("subscription"));
  await setImmediate();
  world.asked = [];
  return settings;
}

/** Each row is the figure whose box is typed in, what is typed, what the script is given of that, what it answers, what the box then has, and the figures that are then in the accent colour, each with its tooltip, or what is said in place of the table. By the time of each answer, 9 is set in a terminal as moderate's most too. `meanwhile` is typed in the box while the script runs. */
const TYPED: [what: string, id: string, typed: string, given: string, answer: object, then: { text: string; marked: Record<string, string> } | { said: string[][] }, meanwhile?: string][] = [
  ["3 in low's wait", "low-wait", "3", "3", LEVELS_AT({ low: { wait: "3" }, moderate: { most: "9" } }), { text: "3", marked: { "low-wait": "The default is 10 min" } }],
  ["never in moderate's burst", "moderate-burst", "never", "never", LEVELS_AT({ moderate: { burst: "never", most: "9" } }), { text: "never", marked: { "moderate-burst": "The default is 5" } }],
  ["20 between spaces in max's most", "max-most", " 20 ", "20", LEVELS_AT({ max: { most: "20" }, moderate: { most: "9" } }), { text: "20", marked: { "max-most": "The default is 32" } }],
  ["5m in low's idle", "low-idle", "5m", "5m", LEVELS_AT({ low: { idle: "5" }, moderate: { most: "9" } }), { text: "5", marked: { "low-idle": "The default is 1 min" } }],
  ["3 in low's wait, and 4 while that is saved", "low-wait", "3", "3", LEVELS_AT({ low: { wait: "3" }, moderate: { most: "9" } }), { text: "4", marked: { "low-wait": "The default is 10 min" } }, "4"],
  ["3 in low's wait, and 10 again while that is saved", "low-wait", "3", "3", LEVELS_AT({ low: { wait: "3" }, moderate: { most: "9" } }), { text: "10", marked: { "low-wait": "The default is 10 min" } }, "10"],
  ["3 in low's wait, and the figures can't be read by then", "low-wait", "3", "3", FAILED(FIGURES_UNREAD), { said: RED as string[][] }],
  ["3 in low's wait, and the script ends without a word", "low-wait", "3", "3", WORDLESS, { said: [[NO_WORD, "ansi1"]] }],
];
for (const [what, id, typed, given, answer, then, meanwhile] of TYPED) {
  test(`when you type ${what}, Enter has rent-figures.ts save it for that figure alone, one at a time, and the section shows what that answers, but for what is typed in another box`, async () => {
    const settings = await withFigures();
    const before = cellTexts(settings);
    typeIn(settings, "aggressive-idle", "7");
    typeIn(settings, id, typed);
    assert.deepEqual(world.asked, [], "typing alone saves nothing");
    const cx = enterIn(settings, id);
    assert.equal(cx.notified, 1);
    enterIn(settings, id);
    enterIn(settings, "aggressive-idle");
    const run = ["node", [FIGURES_SCRIPT, ...id.split("-"), given]];
    assert.deepEqual(world.asked, [run], "only one is saved at a time");
    assert.deepEqual(levelTable(settings).dimmed, Array(16).fill(true));
    if (meanwhile !== undefined) typeIn(settings, id, meanwhile);

    world.reads.shift()(answer);
    await Promise.all(cx.spawned);
    assert.deepEqual([world.asked, cx.later.notified], [[run], 1], "nothing is read again");
    const now = levelTable(settings);
    if ("said" in then) return assert.deepEqual([now.rows, now.said], [null, then.said]);
    assert.deepEqual(cellTexts(settings), { ...before, "moderate-most": "9", "aggressive-idle": "7", [id]: then.text });
    const marked = { ...then.marked, "moderate-most": "The default is 8" };
    assert.deepEqual([now.marked, now.dimmed, now.said], [Object.fromEntries(Object.entries(marked).map(([one, tip]) => [one, ["accent", tip]])), Array(16).fill(false), []]);
    enterIn(settings, "aggressive-idle");
    assert.deepEqual(world.asked.slice(1), [["node", [FIGURES_SCRIPT, "aggressive", "idle", "7"]]], "what was typed in the other box can be saved after that");
  });
}

/** Each row is the figure whose box it is, the figures that are set, and what the box has as Enter is pressed there. */
const UNTOUCHED: [what: string, id: string, set: SetFigures, text: string][] = [
  ["still has hive's default", "low-wait", {}, "10"],
  ["still has the figure that you set", "low-wait", { low: { wait: "3" } }, "3"],
  ["has the figure of the table again, after a space", "low-wait", {}, " 10"],
  ["has hive's default as hive rent set takes it, with an m", "low-wait", {}, "10m"],
  ["has the time that you set, with an m and between spaces", "aggressive-idle", { aggressive: { idle: "7" } }, " 7m "],
];
for (const [what, id, set, text] of UNTOUCHED) {
  test(`Enter in a box that ${what} saves nothing`, async () => {
    const settings = await withFigures(set);
    if (text !== cellTexts(settings)[id]) typeIn(settings, id, text);
    assert.equal(boxOf(settings, id).value(), text);
    const { spawned } = enterIn(settings, id);
    assert.deepEqual([world.asked, spawned, levelTable(settings).dimmed], [[], [], Array(16).fill(false)]);
  });
}

const WAIT_REFUSED = "hive rent set low wait takes a whole number of minutes from 0 to 60 with m, as in 3m.";
const SPARES_REFUSED = "hive rent set low spares takes a whole number from 0 to 4 while its most is 5, as in 2.";
const IDLE_STAYS = "The figures were saved to /Users/you/.hive/dispatcher/rent-figures.json, but /Users/you/.hive/dispatcher/rent-idle can't be removed, and a level with no idle time of its own still goes by it: EPERM: operation not permitted, unlink '/Users/you/.hive/dispatcher/rent-idle'";

test("a figure that hive refuses stays in its box, and why is said in red under the table, in one line for the last refusal, until that box has another text or Enter saves another figure", async () => {
  const settings = await withFigures();
  /** Types `text` in the box of the figure `id`, if it doesn't have it yet, presses Enter there, checks that nothing is said while the script runs, and has it answer. */
  const save = async (id: string, text: string, answer: object) => {
    if (boxOf(settings, id).value() !== text) typeIn(settings, id, text);
    const { spawned } = enterIn(settings, id);
    assert.equal(world.reads.length, 1, "the script runs");
    assert.deepEqual(said(), [], "what was said before is gone");
    world.reads.shift()(answer);
    await Promise.all(spawned);
  };
  const said = () => levelTable(settings).said;
  const refused = (why: string) => [[why, "ansi1"]];
  const before = cellTexts(settings);

  await save("low-wait", "61", LEVELS_AT({}, WAIT_REFUSED));
  assert.deepEqual([said(), cellTexts(settings), levelTable(settings).marked], [refused(WAIT_REFUSED), { ...before, "low-wait": "61" }, {}]);
  typeIn(settings, "low-spares", "0m"); // The table has 0 there, but only a time is the same with an m, so hive is to say why not.
  enterIn(settings, "moderate-wait"); // It has the figure of the table, so nothing is saved.
  assert.deepEqual([said(), world.reads], [refused(WAIT_REFUSED), []], "another box changes nothing of it");

  await save("low-spares", "0m", LEVELS_AT({}, SPARES_REFUSED));
  assert.deepEqual([said(), cellTexts(settings)], [refused(SPARES_REFUSED), { ...before, "low-wait": "61", "low-spares": "0m" }], "only the last refusal is said");
  typeIn(settings, "low-spares", "4");
  assert.deepEqual(said(), [], "the box has another text");

  await save("low-wait", "61", LEVELS_AT({}, WAIT_REFUSED));
  assert.deepEqual(said(), refused(WAIT_REFUSED));
  await save("moderate-wait", "3", LEVELS_AT({ moderate: { wait: "3" } }));
  assert.deepEqual([said(), cellTexts(settings)], [[], { ...before, "low-wait": "61", "low-spares": "4", "moderate-wait": "3" }], "another figure was saved");
});

test("when a figure is saved but the older rent-idle can't be removed, that is said in red under the table, which marks the figure as set", async () => {
  const settings = await withFigures();
  typeIn(settings, "low-idle", "5m");
  const { spawned } = enterIn(settings, "low-idle");
  world.reads.shift()(LEVELS_AT({ low: { idle: "5" } }, IDLE_STAYS));
  await Promise.all(spawned);
  const { said, marked } = levelTable(settings);
  assert.deepEqual([said, marked], [[[IDLE_STAYS, "ansi1"]], { "low-idle": ["accent", "The default is 1 min"] }]);
  assert.equal(boxOf(settings, "low-idle").value(), "5m", "the box still has the text that it is said of");
});

/** The figures that are set as a Reset is clicked. That of aggressive's wait is its default. */
const CHANGED: SetFigures = { low: { wait: "3", idle: "5" }, aggressive: { wait: "0", spares: "2" } };
/** Each row is the figure whose Reset is clicked, what rent-figures.ts answers, and the figures that are then set, with what the box has, when that isn't the figure that holds, and what is said in red under the table, or what is said in place of the table. By the time of each answer, 9 is set in a terminal as moderate's most too. `typed` is typed in the box before the click, and `meanwhile` while the script runs. */
const RESETS: [what: string, id: string, answer: object, then: { set: SetFigures; text?: string; why?: string } | { said: string[][] }, typing?: { typed?: string; meanwhile?: string }][] = (() => {
  const others = { moderate: { most: "9" } };
  const noWait = { ...CHANGED, low: { idle: "5" }, ...others };
  const noDefault = { ...CHANGED, aggressive: { spares: "2" }, ...others };
  const oldIdle = { low: { wait: "3", idle: "7" }, moderate: { most: "9", idle: "7" }, aggressive: { wait: "0", spares: "2", idle: "7" } };
  return [
    ["low's wait", "low-wait", LEVELS_AT(noWait), { set: noWait }],
    ["low's wait, with 7 typed over it", "low-wait", LEVELS_AT(noWait), { set: noWait }, { typed: "7" }],
    ["aggressive's wait, which is set to its default", "aggressive-wait", LEVELS_AT(noDefault), { set: noDefault }],
    ["low's wait, and 8 is typed there while that runs", "low-wait", LEVELS_AT(noWait), { set: noWait, text: "8" }, { meanwhile: "8" }],
    ["low's wait, and the older rent-idle can't be removed", "low-wait", LEVELS_AT(noWait, IDLE_STAYS), { set: noWait, why: IDLE_STAYS }, { typed: "7" }],
    ["low's idle, and the older rent-idle can't be removed, whose time then holds there", "low-idle", LEVELS_AT(oldIdle, IDLE_STAYS), { set: oldIdle, why: IDLE_STAYS }],
    ["low's wait, and the figures can't be read by then", "low-wait", FAILED(FIGURES_UNREAD), { said: RED as string[][] }],
  ];
})();
for (const [what, id, answer, then, { typed, meanwhile } = {}] of RESETS) {
  test(`a click on the Reset beside ${what} has rent-figures.ts put that figure back alone, with nothing else saved meanwhile, and the section shows what that answers, but for what is typed in another box`, async () => {
    const settings = await withFigures(CHANGED);
    typeIn(settings, "aggressive-idle", "6");
    if (typed !== undefined) typeIn(settings, id, typed);
    const cx = clickReset(settings, id);
    assert.equal(cx.notified, 1);
    enterIn(settings, "aggressive-idle");
    clickReset(settings, id);
    clickReset(settings, "aggressive-spares");
    const run = ["node", [FIGURES_SCRIPT, "--reset", ...id.split("-")]];
    assert.deepEqual(world.asked, [run], "nothing else runs beside it");
    const during = levelTable(settings);
    assert.deepEqual([during.dimmed, during.resets], [Array(16).fill(true), { "low-wait": true, "low-idle": true, "aggressive-wait": true, "aggressive-spares": true }]);
    if (meanwhile !== undefined) typeIn(settings, id, meanwhile);

    world.reads.shift()(answer);
    await Promise.all(cx.spawned);
    assert.deepEqual([world.asked, cx.later.notified], [[run], 1], "nothing is read again");
    const now = levelTable(settings);
    if ("said" in then) return assert.deepEqual([now.rows, now.said], [null, then.said]);
    const holds: SetFigures = Object.fromEntries(Object.entries(LEVEL_DEFAULTS).map(([level, its]) => [level, { ...its, ...then.set[level] }]));
    const [level, figure] = id.split("-") as [string, string];
    assert.deepEqual(cellTexts(settings), {
      ...Object.fromEntries(Object.entries(holds).flatMap(([level, its]) => Object.entries(its).map(([figure, value]) => [`${level}-${figure}`, value]))),
      "max-idle": "never", "max-wait": "–", "max-burst": "–", "max-spares": "–",
      "aggressive-idle": "6",
      [id]: then.text ?? holds[level]![figure]!,
    });
    const set = Object.entries(then.set).flatMap(([level, its]) => Object.keys(its).map((figure) => `${level}-${figure}`)).sort();
    assert.deepEqual([Object.keys(now.marked!).sort(), now.resets, now.dimmed], [set, Object.fromEntries(set.map((one) => [one, false])), Array(16).fill(false)]);
    assert.deepEqual(now.said, then.why === undefined ? [] : [[then.why, "ansi1"]]);
  });
}

test("while a figure that you typed is saved, a click on the Reset beside another does nothing", async () => {
  const settings = await withFigures({ low: { wait: "3" } });
  typeIn(settings, "moderate-wait", "7");
  const { spawned } = enterIn(settings, "moderate-wait");
  const click = clickReset(settings, "low-wait");
  assert.deepEqual([world.asked, click.notified, click.spawned, levelTable(settings).resets], [[["node", [FIGURES_SCRIPT, "moderate", "wait", "7"]]], 0, [], { "low-wait": true }]);
  world.reads.shift()(LEVELS_AT({ low: { wait: "3" }, moderate: { wait: "7" } }));
  await Promise.all(spawned);
  assert.deepEqual([levelTable(settings).resets, world.reads], [{ "low-wait": false, "moderate-wait": false }, []]);
});

test("a Reset that hive refuses leaves every figure, its mark and its Reset as they were, and why is said in red under the table, until that box has another text or a Reset is clicked", async () => {
  const set = { low: { wait: "3", most: "10", spares: "8" } };
  const why = "/Users/you/.hive/dispatcher/rent-figures.json can't be saved so, since it has 8 as spares at low, which takes a whole number from 0 to 4 while its most is 5. Nothing was changed.";
  const settings = await withFigures(set);
  const shows = () => {
    const { rows, marked, resets, dimmed, said } = levelTable(settings);
    return { rows, marked, resets, dimmed, said };
  };
  /** Clicks the Reset beside the figure `id`, checks that nothing is said while the script runs, types `meanwhile` in low's most, if that is given, and has the script answer. */
  const reset = async (id: string, answer: object, meanwhile?: string) => {
    const { spawned } = clickReset(settings, id);
    assert.equal(world.reads.length, 1, "the script runs");
    assert.deepEqual(shows().said, [], "what was said before is gone");
    if (meanwhile !== undefined) typeIn(settings, "low-most", meanwhile);
    world.reads.shift()(answer);
    await Promise.all(spawned);
  };
  const before = shows();
  assert.deepEqual([before.rows![1], before.resets], [["Low", "10", "1", "3", "never", "8"], { "low-most": false, "low-wait": false, "low-spares": false }]);
  /** What shows with that text in the box of low's most, once that was refused. */
  const refused = (text: string) => ({ ...before, rows: [HEADS, ["Low", text, "1", "3", "never", "8"], ...before.rows!.slice(2)], said: [[why, "ansi1"]] });

  await reset("low-most", LEVELS_AT(set, why));
  assert.deepEqual(shows(), refused("10"));
  typeIn(settings, "low-most", "12");
  assert.deepEqual(shows().said, [], "the box has another text");
  await reset("low-most", LEVELS_AT(set, why));
  assert.deepEqual(shows(), refused("12"), "what was typed there stays");
  await reset("low-most", LEVELS_AT(set, why), "11");
  assert.deepEqual(shows(), refused("11"), "it is said of what the box has by then");
  await reset("low-wait", LEVELS_AT({ low: { most: "10", spares: "8" } }));
  assert.deepEqual([shows().said, cellTexts(settings)["low-wait"], cellTexts(settings)["low-most"]], [[], "10", "11"]);
});

const SINCE = Date.now() - 1000;
/** Each row is what the panel shares of the notifier, the colour of the dot of its line, and what the line says, each with its colour. */
const NOTIFIERS: [what: string, seen: object, dot: string, said: string[][]][] = [
  ["runs", { notifier: { running: { pid: 7, since: SINCE } } }, "ansi2", [[`running since ${new Date(SINCE).toTimeString().slice(0, 5)}`, "dim"]]],
  ["is off", { notifier: { running: null } }, "dim", [["off, so nothing reads what is sent to the bot", "dim"], ["Start it with hive notifier in a terminal", "muted"]]],
  ["hasn't been read yet", {}, "dim", [["Looking…", "dim"]]],
];
for (const [what, seen, dot, said] of NOTIFIERS) {
  test(`when the notifier ${what}, the Notifications section ends with a line that says so`, async () => {
    const { settings } = await open({ kept: { "hive-seen": seen } });
    const { texts, ids } = tile(settings, "notifications");
    assert.deepEqual(texts.slice(texts.findIndex(({ text }) => text === "Notifier") + 1).map(({ text, color }) => [text, color]), said);
    assert.equal(ids.get("settings-notifier-status").fill, dot);
  });
}

const EVENING = new Date(2026, 0, 5, 18, 0).getTime();
const NOTIFYING = { pid: 9, since: new Date(2026, 0, 5, 14, 2).getTime() };
const NOT_STOPPED = "Couldn't stop it: no";
/** Each row is the notifier that runs as the button of Services is pressed, if any, how the script that interrupts it ends, how many milliseconds later the dialog is drawn, the colour of the dot of the notifier's line, and what the line then says. */
const NOTIFIER_PRESSES: [what: string, running: object | null, ends: object | null, later: number, dot: string, said: string[][]][] = [
  ["Start is pressed", null, null, 9_000, "ansi3", [["starting…", "dim"]]],
  ["Stop is pressed", NOTIFYING, DONE, 19_000, "ansi2", [["stopping…", "dim"]]],
  ["Stop is pressed, and the notifier still runs 20 seconds later", NOTIFYING, DONE, 20_000, "ansi2", [["running since 14:02", "dim"], ["It hasn't stopped yet.", "muted"]]],
  ["Stop is pressed, and fails", NOTIFYING, { code: 1, stdout: "", stderr: NOT_STOPPED }, 1_000, "ansi2", [["running since 14:02", "dim"], [NOT_STOPPED, "ansi1"]]],
];
for (const [what, running, ends, later, dot, said] of NOTIFIER_PRESSES) {
  test(`the settings' line on the notifier goes by the button of Services, when ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: EVENING });
    const { settings } = await open({ kept: { "hive-seen": { notifier: { running, start: ["node", "cli.ts", "notifier"], folder: "/home" } } } });
    const { ServicesSwitch }: any = await import("../../herdr/mods/hive/services.js");
    const cx = context();
    new ServicesSwitch().button().click(cx);
    if (ends !== null) world.reads.pop()(ends);
    await Promise.all(cx.spawned);
    t.mock.timers.setTime(EVENING + later);
    const { texts, ids } = tile(settings, "notifications");
    assert.deepEqual(texts.slice(texts.findIndex(({ text }) => text === "Notifier") + 1).map(({ text, color }) => [text, color]), said);
    assert.equal(ids.get("settings-notifier-status").fill, dot);
  });
}

/** The Bottom bar section, from its title on: what it says, each with its colour, and its switches. */
function bottomBar(settings: any) {
  const { texts, ids } = tile(settings, "bar");
  return { said: texts.map(({ text, color }) => [text, color]), bar: ids.get("settings-bar"), services: ids.get("settings-bar-services"), machines: ids.get("settings-bar-machines"), wifi: ids.get("settings-bar-wifi"), usage: ids.get("settings-bar-usage") };
}

/** What the dialog has kept of the bar, and what Herdr was asked to do with it. */
const barSets = () => world.sets.filter(([key]: [string]) => key === "hive-bar" || key === "hive-bar-off");
const barRuns = () => world.runs.filter(([, asked]: [string, { id?: string }]) => asked?.id === "hive-bar");
/** How a switch's track is filled, on or off. */
const TRACK = (on: boolean) => (on ? "accent" : "#3a3226");

/** Each row is what is kept of the bar as the dialog opens, whether a click on its switch then has it on, and what Herdr is then asked. */
const BAR_CLICKS: [what: string, kept: object, on: boolean, run: string][] = [
  ["off, as it is by default", {}, true, "layout.show"],
  ["on", { "hive-bar": true }, false, "layout.hide"],
];
for (const [what, kept, on, run] of BAR_CLICKS) {
  test(`a click on the Bottom bar's switch while the bar is ${what} keeps the other choice for this computer, applies it at once, and marks it`, async () => {
    const { settings } = await open({ kept });
    const before = bottomBar(settings);
    assert.equal(before.bar.fill, TRACK(!on));
    const cx = context();
    before.bar.click({}, cx);
    assert.deepEqual(barSets(), [["hive-bar", on]]);
    assert.deepEqual(barRuns(), [[run, { id: "hive-bar" }]]);
    assert.ok(cx.notified > 0, "the dialog is drawn again");
    assert.equal(bottomBar(settings).bar.fill, TRACK(on));
  });
}

const BAR_LINE = "A bar along the bottom of the window, on this computer, in every space. It changes at once.";
const SERVICES_SAYS = "The watch, the dispatcher and the notifier. Regular adds when each last looked, and the Start or Stop button.";
const WIFI_SAYS = "Wi-Fi, or \"Ethernet\" while the Mac is on Ethernet, and the latency to the internet, from pings to the internet and the router that send a few hundred bytes every 5 seconds. Nothing else it reads sends any. Its tooltip has both latencies, and the Wi-Fi's noise beside its signal. Regular adds the link's rate and the signal, the download and upload in use, and a click runs a measured test.";
const SIZE_LINE = "Thin has room for one line. Regular has room for two, and for charts.";
/** All that the section says, with how many widgets show, at Thin: Services, Machines, Wi-Fi, then Usage. */
const MACHINES_SAYS = "Each machine's CPU / memory. Regular adds the chart of its last readings and how far its test run has got, and how many runs wait.";
const USAGE_SAYS = "Each Claude account's email and weekly limit, with a meter and when the week starts again. Regular puts each on two lines.";
const BAR_SAID = (count: string) => [["Bottom bar", "foreground"], [BAR_LINE, "muted"], ["Size", "foreground"], [SIZE_LINE, "muted"], ["Thin", "accent_foreground"], ["Regular", "muted"], ["Show the bar", "foreground"], ["Services", "foreground"], [SERVICES_SAYS, "muted"], ["Machines", "foreground"], [MACHINES_SAYS, "muted"], ["Wi-Fi", "foreground"], [WIFI_SAYS, "muted"], ["Usage", "foreground"], [USAGE_SAYS, "muted"], [count, "dim"]];
/** Each row is what is kept of the bar as the dialog opens, the widget whose switch is clicked, whether that switch is dimmed, what a click on it then keeps, how many widgets show before and after, and whether the widget is then on. */
const WIDGET_CLICKS: [what: string, kept: object, widget: "services" | "machines" | "wifi" | "usage", dimmed: boolean, sets: unknown[][], before: string, after: string, on: boolean][] = [
  ["the bar is on and Services shows", { "hive-bar": true }, "services", false, [["hive-bar-off", ["services"]]], "4 of 4 widgets show", "3 of 4 widgets show", false],
  ["the bar is on and Services is off", { "hive-bar": true, "hive-bar-off": ["services"] }, "services", false, [["hive-bar-off", []]], "3 of 4 widgets show", "4 of 4 widgets show", true],
  ["the bar is on and Machines shows", { "hive-bar": true }, "machines", false, [["hive-bar-off", ["machines"]]], "4 of 4 widgets show", "3 of 4 widgets show", false],
  ["the bar is on and Wi-Fi shows, as it does by default", { "hive-bar": true }, "wifi", false, [["hive-bar-off", ["wifi"]]], "4 of 4 widgets show", "3 of 4 widgets show", false],
  ["the bar is on and Wi-Fi is off", { "hive-bar": true, "hive-bar-off": ["wifi"] }, "wifi", false, [["hive-bar-off", []]], "3 of 4 widgets show", "4 of 4 widgets show", true],
  ["the bar is on and Usage shows, as it does by default", { "hive-bar": true }, "usage", false, [["hive-bar-off", ["usage"]]], "4 of 4 widgets show", "3 of 4 widgets show", false],
  ["the bar is on and every widget is off", { "hive-bar": true, "hive-bar-off": ["services", "machines", "wifi", "usage"] }, "usage", false, [["hive-bar-off", ["services", "machines", "wifi"]]], "0 of 4 widgets show", "1 of 4 widgets show", true],
  ["the bar is on and every widget is off, for Wi-Fi", { "hive-bar": true, "hive-bar-off": ["services", "machines", "wifi", "usage"] }, "wifi", false, [["hive-bar-off", ["services", "machines", "usage"]]], "0 of 4 widgets show", "1 of 4 widgets show", true],
  ["the bar is off", {}, "services", true, [], "4 of 4 widgets show", "4 of 4 widgets show", true],
  ["the bar is off, and Machines is clicked", {}, "machines", true, [], "4 of 4 widgets show", "4 of 4 widgets show", true],
  ["the bar is off, and Wi-Fi is clicked", {}, "wifi", true, [], "4 of 4 widgets show", "4 of 4 widgets show", true],
  ["the bar is off, and Usage is clicked", {}, "usage", true, [], "4 of 4 widgets show", "4 of 4 widgets show", true],
];
for (const [what, kept, widget, dimmed, sets, before, after, on] of WIDGET_CLICKS) {
  test(`while ${what}, the Bottom bar section lists Services, Machines, Wi-Fi and then Usage, each with its switch, and how many widgets show, and a click on the switch of ${widget} ${dimmed ? "changes nothing" : "switches it alone, leaving the bar as it is"}`, async () => {
    const { settings } = await open({ kept });
    const was = bottomBar(settings);
    assert.deepEqual(was.said, BAR_SAID(before));
    assert.equal(was[widget].alpha, dimmed ? 0.5 : 1);
    const cx = context();
    was[widget].click({}, cx);
    assert.deepEqual(barSets(), sets);
    assert.deepEqual(barRuns(), [], "the bar shows also with no widget");
    const now = bottomBar(settings);
    assert.deepEqual(now.said, BAR_SAID(after));
    assert.equal(now[widget].fill, TRACK(on));
  });
}

test("in a narrow column, a new API key's name has its own line, the Billing and Telegram buttons wrap, and the bar's two sizes shrink or go under their words, which keep room to be read", async () => {
  const { settings } = await open();
  const { ids } = drawAll(settings);
  /** The element that has the one with this id right in it. */
  const rowOf = (id: string) => {
    const within = (el: any): any => (Array.isArray(el?.kids) ? (el.kids.some((kid: any) => kid?.elementId === id) ? el : el.kids.map(within).find(Boolean)) : undefined);
    return ["linear", "claude", "notifications", "bar", "rented"].map((name) => within(ids.get(`settings-${name}-tile`))).find(Boolean);
  };
  const name = ids.get("settings-anthropic-key-name");
  assert.deepEqual([name.spans, "wide" in name], [true, false], "a new API key's name has a line of its own");
  const key = rowOf("settings-anthropic-key-save");
  assert.deepEqual(key.kids.map((one: any) => [one.elementId, "grows" in one && one.leastWide === 0]), [["settings-anthropic-key", true], ["settings-anthropic-key-save", false]]);
  assert.ok(!("fixed" in ids.get("settings-bar-size")), "the two sizes of the bar share the room that there is");
  for (const size of ["thin", "regular"]) {
    const { wide, leastWide, ...box } = ids.get(`settings-bar-${size}`);
    assert.deepEqual([wide, leastWide, "fixed" in box], [96, 0, false], size);
  }
  // The row wraps once its words at their least width, the gap and both sizes don't fit, as in a narrow window.
  const sizes = rowOf("settings-bar-size");
  const [words] = sizes.kids;
  assert.deepEqual([sizes.wraps, words.grows, words.leastWide], [true, true, 120], "the words of Size aren't squeezed to a sliver beside the sizes");
  for (const id of ["settings-billing-api", "settings-notifier-test"]) assert.equal(rowOf(id).wraps, true, `the buttons beside ${id} wrap`);
});

/** The most that a character of a figure is wide, at the size of its text: a little more than one of a monospaced font. */
const CHARACTER = 0.625;

/** Each row is the figures that are set, and how wide the columns of the figures then are: one with a Reset in it is wider. */
const COLUMNS: [what: string, set: SetFigures, wide: number[]][] = [
  ["no figure is set", {}, [60, 60, 60, 60, 60]],
  ["only low's wait is set", { low: { wait: "3" } }, [60, 60, 100, 60, 60]],
];
for (const [what, set, wide] of COLUMNS) {
  test(`in a narrow column, when ${what}, the table of the levels' figures squeezes none of its columns or boxes, each of which has room for its figure, nor a Reset, whose column is wider for it, and the figures scroll sideways beside the levels' names, which stay`, async () => {
    const { settings } = await open({}, KEYS(), ON(null), PAYS("default"), SWITCHED(DEFAULT_ON), LEVELS_AT(set));
    await setImmediate();
    const [whole] = tile(settings, "rented").ids.get("settings-rented-body").kids;
    assert.deepEqual([whole.stacked, whole.spans, whole.fixed], ["down", true, true]);
    const [table] = whole.kids;
    const [names, box, ...more] = table.kids;
    assert.deepEqual([table.stacked, table.spans, table.apart, more], ["across", true, 8, []]);
    assert.deepEqual([names.stacked, names.wide, names.fixed], ["down", 70, true]);
    assert.deepEqual([box.elementId, box.stacked, box.scrollsX, box.grows, box.leastWide, box.apart], ["settings-rent-figures", "across", true, true, 0, 8]);
    // The columns are what is right in the box, since it scrolls as far as those reach. A row there would only be as wide as the box.
    assert.deepEqual(box.kids.map((column: any) => [column.stacked, column.wide, column.fixed]), wide.map((one) => ["down", one, true]));
    for (const column of [names, ...box.kids]) assert.deepEqual(column.kids.map(({ high, fixed }: any) => [high, fixed]), [40, 28, 28, 28, 28].map((high) => [high, true]), "each row is as high in every column, so that the figures are beside their level's name");
    const drawn = levelTable(settings).figures.flatMap(({ drawn }) => (drawn === null ? [] : [drawn]));
    assert.equal(drawn.length, 16);
    for (const field of drawn) {
      const [input] = field.kids;
      assert.deepEqual([field.wide, field.high, field.fixed, input.grows], [60, 24, true, true]);
      const room = field.wide - 2 * field.edgeWide - 2 * input.padAcross;
      assert.ok(room >= "never".length * CHARACTER * input.textSize, `${room} pixels have room for never, the longest figure`);
    }
    for (const column of box.kids) {
      for (const cell of column.kids.slice(1)) {
        const { drawn: field, reset } = figureOf(cell);
        if (reset === null) continue;
        assert.deepEqual([reset.fixed, field!.wide + cell.apart + reset.wide], [true, column.wide], "the box and its Reset fill the column");
        assert.ok(reset.wide >= "Reset".length * CHARACTER * reset.textSize, `${reset.wide} pixels have room for Reset`);
      }
    }
  });
}

/** What the dialog has kept of the bar's size. */
const sizeSets = () => world.sets.filter(([key]: [string]) => key === "hive-bar-size");
const RESIZE = (px: number) => ["layout.resize", { id: "hive-bar", px }];
/** Each row is what is kept of the bar as the dialog opens, the size that is clicked, what that keeps, what Herdr is then asked, the size marked before and after, and whether the choice is dimmed. */
const SIZE_CLICKS: [what: string, kept: object, click: "thin" | "regular", sets: unknown[][], runs: unknown[][], before: string, after: string, dimmed: boolean][] = [
  ["the bar is on at Thin, as it is by default, and Regular is clicked", { "hive-bar": true }, "regular", [["hive-bar-size", "regular"]], [RESIZE(52)], "thin", "regular", false],
  ["the bar is on at Regular, and Thin is clicked", { "hive-bar": true, "hive-bar-size": "regular" }, "thin", [["hive-bar-size", "thin"]], [RESIZE(30)], "regular", "thin", false],
  ["the bar is on at Thin, and Thin is clicked", { "hive-bar": true }, "thin", [], [], "thin", "thin", false],
  ["the bar is off, and Regular is clicked", {}, "regular", [], [], "thin", "thin", true],
];
for (const [what, kept, click, sets, runs, before, after, dimmed] of SIZE_CLICKS) {
  test(`while ${what}, the Bottom bar section's Size choice ${sets.length > 0 ? `keeps ${click} for this computer and has the bar resized at once` : "changes nothing"}`, async () => {
    const { settings } = await open({ kept });
    const lit = () => {
      const { ids } = drawAll(settings);
      assert.equal(ids.get("settings-bar-size").alpha, dimmed ? 0.5 : 1);
      return { lit: ["thin", "regular"].filter((size) => ids.get(`settings-bar-${size}`).fill === "accent"), ids };
    };
    const was = lit();
    assert.deepEqual(was.lit, [before]);
    const cx = context();
    was.ids.get(`settings-bar-${click}`).click({}, cx);
    assert.deepEqual(sizeSets(), sets);
    assert.deepEqual(barRuns(), runs);
    assert.deepEqual(lit().lit, [after]);
  });
}

/** Each row is what keys.ts answers, or null while it hasn't, all that the Telegram section then says after its Save, and whether its buttons can be pressed. */
const BOT_LINES: [what: string, answer: object | null, said: unknown[], can: boolean][] = [
  ["the keychain hasn't been looked at", null, [["Looking for the bot's token in the keychain…", "muted"], ...PAIR_BUTTONS], false],
  ["there is no token and no chat", BOT_KEYS({ set: false }, null), [NO_TOKEN, NO_CHAT, ...PAIR_BUTTONS], true],
  ["there is a token and a chat", BOT_KEYS({ set: true }, "123456789"), [TOKEN_SET, REMOVE_TOKEN, CHAT_PAIRED("123456789"), ...PAIR_BUTTONS], true],
  ["the keychain can't be read", BOT_KEYS({ problem: "It is locked." }, null), [["hive can't tell whether the keychain has the bot's token: It is locked.", "ansi1"], NO_CHAT, ...PAIR_BUTTONS], true],
  ["keys.ts fails", FAILED("no"), [["hive can't tell whether the keychain has the bot's token: no", "ansi1"], ...PAIR_BUTTONS], false],
];
for (const [what, answer, said, can] of BOT_LINES) {
  test(`the Telegram section says how the bot's token and its chat stand when ${what}, and its buttons can${can ? "" : "'t"} be pressed`, async () => {
    const { settings, answerKeys } = await open({}, null);
    if (answer !== null) answerKeys(answer);
    await setImmediate();
    assert.deepEqual(telegramPart(settings), { said, pair: can ? 1 : 0.5 });
    assert.equal(settings.keyBoxes.telegram.masked, true, "the box hides what is typed");
  });
}

const PAIR_CODE = "Send this code to the bot in Telegram, from the chat that is to be paired:\n  K7QX3M9P\nThe first chat that sends it is paired, and it works only once.";
const NO_BOT_TOKEN = "HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, in an item called hive-telegram.";
const SAID = (stdout: string) => ({ code: 0, stdout: `${stdout}\n`, stderr: "" });
const notifierRun = (command: string) => ["node", [...BOT.slice(1), "notifier", command], { timeout: 70_000 }];
/** Each row is a press of a button of the Telegram section: the token and the chat before it, the button, what it runs, what is said meanwhile, how that ends, the chat that keys.ts then says is paired, or undefined when it isn't asked, and what the section then says after its Save. */
const BOT_PRESSES: [what: string, token: boolean, chat: string | null, button: string, runs: unknown[], meanwhile: string, end: object, after: string | null | undefined, said: unknown[]][] = [
  ["Pair shows the code", true, null, "settings-notifier-pair", notifierRun("pair"), "Making a code…", SAID(PAIR_CODE), null, [TOKEN_SET, REMOVE_TOKEN, NO_CHAT, ...PAIR_BUTTONS, [PAIR_CODE, "muted"]]],
  ["Pair with no token says so in red", false, null, "settings-notifier-pair", notifierRun("pair"), "Making a code…", FAILED(NO_BOT_TOKEN), null, [NO_TOKEN, NO_CHAT, ...PAIR_BUTTONS, [NO_BOT_TOKEN, "ansi1"]]],
  ["Pair while a chat is paired says so in red", true, "5", "settings-notifier-pair", notifierRun("pair"), "Making a code…", FAILED("The chat 5 is paired already, and only one can be."), "5", [TOKEN_SET, REMOVE_TOKEN, CHAT_PAIRED("5"), ...PAIR_BUTTONS, ["The chat 5 is paired already, and only one can be.", "ansi1"]]],
  ["Unpair forgets the chat", true, "5", "settings-notifier-unpair", notifierRun("unpair"), "Unpairing the chat…", SAID("The chat 5 is no longer paired."), null, [TOKEN_SET, REMOVE_TOKEN, NO_CHAT, ...PAIR_BUTTONS, ["The chat 5 is no longer paired.", "muted"]]],
  ["Unpair with no chat paired says so", true, null, "settings-notifier-unpair", notifierRun("unpair"), "Unpairing the chat…", SAID("No chat is paired, so none was forgotten."), null, [TOKEN_SET, REMOVE_TOKEN, NO_CHAT, ...PAIR_BUTTONS, ["No chat is paired, so none was forgotten.", "muted"]]],
  ["Test message sends it", true, "5", "settings-notifier-test", notifierRun("test"), "Sending the test message…", SAID("The test message was sent to the chat 5."), "5", [TOKEN_SET, REMOVE_TOKEN, CHAT_PAIRED("5"), ...PAIR_BUTTONS, ["The test message was sent to the chat 5.", "muted"]]],
  ["Test message with no chat paired says so in red", true, null, "settings-notifier-test", notifierRun("test"), "Sending the test message…", FAILED("No chat is paired, so there is none to send a test message to."), null, [TOKEN_SET, REMOVE_TOKEN, NO_CHAT, ...PAIR_BUTTONS, ["No chat is paired, so there is none to send a test message to.", "ansi1"]]],
  ["Test message that can't start says why in red", true, "5", "settings-notifier-test", notifierRun("test"), "Sending the test message…", Promise.reject(new Error("No such program: node")), "5", [TOKEN_SET, REMOVE_TOKEN, CHAT_PAIRED("5"), ...PAIR_BUTTONS, ["hive notifier test couldn't run: No such program: node", "ansi1"]]],
  ["Remove token takes it out of the keychain", true, "5", "settings-remove-telegram", ["node", [KEYS_SCRIPT, "remove", "hive-telegram"], { timeout: 40_000 }], "Removing the Telegram bot's token…", DONE, undefined, [NO_TOKEN, CHAT_PAIRED("5"), ...PAIR_BUTTONS]],
];
for (const [what, token, chat, button, runs, meanwhile, end, after, said] of BOT_PRESSES) {
  if (end instanceof Promise) end.catch(() => {}); // It is only awaited once its test runs.
  test(`in the Telegram section, ${what}, once however often it is clicked, and runs nothing with the token`, async () => {
    const { settings, opened } = await open({}, BOT_KEYS({ set: token }, chat));
    world.reads.shift()(BILLED("subscription"));
    await Promise.all(opened.spawned);
    world.asked = [];
    const { ids } = drawAll(settings);
    const cx = context();
    ids.get(button).click({}, cx);
    cx.open = false;
    ids.get(button).click({}, context()); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.asked, [runs]);
    assert.ok(telegramPart(settings).said.some(([text, color]) => text === meanwhile && color === "muted"), meanwhile);

    world.reads.shift()(end);
    await setImmediate();
    if (after !== undefined) {
      assert.deepEqual(world.asked[1], ["node", [KEYS_SCRIPT, "--paired"], { timeout: 40_000 }], "which chat is paired is read again");
      world.reads.shift()(SAID(JSON.stringify({ paired: after })));
    }
    await Promise.all(cx.spawned);
    assert.deepEqual(telegramPart(settings), { said, pair: 1 });
    assert.equal(world.asked.length, after === undefined ? 1 : 2, "nothing more is run");
  });
}

test("after Pair, the dialog looks every 3 seconds whether a chat has paired, asking the keychain nothing, and once one has, shows it in place of the code, and looks no more", async () => {
  const { settings, opened } = await open({}, BOT_KEYS({ set: true }, null));
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  world.asked = [];
  const [timer] = opened.timers;
  assert.equal(timer.ms, 3000);
  /** Has the timer go off, and keys.ts answer that `paired` is paired, when it is asked. Gives back what was asked. */
  const tick = async (paired: string | null) => {
    const cx = context();
    timer.tick(cx);
    const asked = world.asked.splice(0);
    if (asked.length > 0) world.reads.shift()(SAID(JSON.stringify({ paired })));
    await Promise.all(cx.spawned);
    return asked;
  };
  assert.deepEqual(await tick(null), [], "nothing waits before Pair");

  /** Clicks Pair, which shows a code. */
  const pair = async () => {
    const cx = context();
    drawAll(settings).ids.get("settings-notifier-pair").click({}, cx);
    cx.open = false;
    world.reads.shift()(SAID(PAIR_CODE));
    await setImmediate();
    world.reads.shift()(SAID(JSON.stringify({ paired: null })));
    await Promise.all(cx.spawned);
    world.asked = [];
  };
  await pair();

  const looks = [["node", [KEYS_SCRIPT, "--paired"], { timeout: 40_000 }]];
  assert.deepEqual(await tick(null), looks);
  assert.deepEqual(telegramPart(settings).said, [TOKEN_SET, REMOVE_TOKEN, NO_CHAT, ...PAIR_BUTTONS, [PAIR_CODE, "muted"]]);
  assert.deepEqual(await tick("-1001234"), looks);
  assert.deepEqual(telegramPart(settings).said, [TOKEN_SET, REMOVE_TOKEN, CHAT_PAIRED("-1001234"), ...PAIR_BUTTONS]);
  assert.deepEqual(await tick(null), [], "it looks no more");

  await pair();
  await goTo("overview");
  assert.deepEqual(await tick(null), [], "nor while another view shows, though a code waits");
});

/** The scripts that the settings read with, by name, in order, with those that the answer of keys.ts has it run. */
const READS = ["billing.ts", "keys.ts", "account.ts", "api-key.ts", "notify.ts", "rent-figures.ts", "spend.ts"];
/** What each of them answers. The Admin key is set, so spend.ts runs too. */
const ANSWERED: Record<string, object> = {
  "billing.ts": BILLED("subscription"),
  "keys.ts": KEYS({ admin: { set: true }, telegram: { set: true }, paired: null, hive: BOT }),
  "account.ts": ON(null),
  "api-key.ts": PAYS("default"),
  "notify.ts": SWITCHED(DEFAULT_ON),
  "rent-figures.ts": LEVELS_AT(),
  "spend.ts": { code: 0, stdout: JSON.stringify({ spend: { cents: 1234, refreshedAt: null }, credit: { dollars: 200, day: null } }), stderr: "" },
};

/** Answers all that the settings read, until they read no more, and gives back the scripts that ran, by name, in order. */
async function answerAll(): Promise<string[]> {
  const ran: string[] = [];
  await setImmediate();
  while (world.reads.length > 0) {
    const asked = world.asked.splice(0).map(([, [script]]: [string, string[]]) => path.basename(script!));
    ran.push(...asked);
    world.reads.splice(0).forEach((answer: (with_: object) => void, i: number) => answer(ANSWERED[asked[i]!]!));
    await setImmediate();
  }
  return ran;
}

/** Has the settings drawn, as Herdr does whenever something has changed, and gives back the scripts that then ran. */
async function redrawn(settings: any): Promise<string[]> {
  settings.draw(THEME, "linear", context());
  return answerAll();
}

/** Each row is the view that shows as the settings are made, what happens then, and what they read when they are next drawn. */
const SHOWINGS: [what: string, from: string, then: () => Promise<void>, reads: string[]][] = [
  ["another view shows", "overview", async () => {}, []],
  ["Settings is picked", "overview", () => goTo("settings"), READS],
  ["Settings goes on showing", "settings", async () => {}, []],
  ["Compute is picked", "settings", () => goTo("compute"), []],
  ["Compute is picked, and Settings again before they are drawn", "settings", async () => (await goTo("compute"), goTo("settings")), READS],
  ["Herdr loads the layout again with Settings picked", "settings", loadAgain, READS],
];
for (const [what, from, then, reads] of SHOWINGS) {
  test(`when ${what}, with ${from} showing first, the settings ${reads.length === 0 ? "read nothing" : "read all that they show, and once"}`, async () => {
    await v3World(from, {});
    const { Settings } = await import("../../herdr/mods/hive/settings.js");
    const opened = context();
    const settings: any = new Settings(opened);
    opened.open = false;
    assert.deepEqual(await answerAll(), from === "settings" ? READS : [], "only while they show");
    await then();
    assert.deepEqual(await redrawn(settings), reads);
    assert.deepEqual(await redrawn(settings), []);
    const tick = context();
    opened.timers[0].tick(tick);
    assert.deepEqual(await answerAll(), [], "nor by the timer");
  });
}

test("each time the settings come to show, what was typed and said before is gone, and the credit that is kept and the levels' figures are in their boxes", async () => {
  await v3World("settings", { kept: { "hive-teams": { s1: "LAB" } } });
  const { Settings } = await import("../../herdr/mods/hive/settings.js");
  const settings: any = new Settings(context());
  await answerAll();
  const said = () => drawAll(settings).texts.map(({ text }) => text);
  // Each is said of what its box holds again later, so that it would show again if it were kept.
  const SAID = ["This space's team is Lab (LAB).", "The box is empty. Paste a key to save it.", "no credit file", WAIT_REFUSED];
  typeIn(settings, "low-wait", "61");
  enterIn(settings, "low-wait");
  world.reads.shift()(LEVELS_AT({}, WAIT_REFUSED));
  typeIn(settings, "moderate-wait", "7");
  settings.save(context());
  world.reads.shift()(OK("LAB", "Lab"));
  settings.saveKey("linear", context());
  settings.setCredit("credit", context());
  world.reads.shift()(FAILED("Error: no credit file"));
  await setImmediate();
  world.asked = [];
  assert.deepEqual(SAID.filter((text) => said().includes(text)), SAID);
  settings.box.set_value("1 2");
  settings.keyBoxes.admin.set_value("sk-ant-admin-typed");
  settings.keyName.set_value("work");
  settings.creditBoxes.credit.set_value("5");
  await goTo("overview");
  await redrawn(settings);
  await goTo("settings");
  await redrawn(settings);
  assert.deepEqual([settings.box, settings.keyBoxes.admin, settings.keyName, settings.creditBoxes.credit].map((box) => box.value()), ["LAB", "", "", "200"]);
  assert.deepEqual(["low-wait", "moderate-wait"].map((id) => cellTexts(settings)[id]), ["10", "5"]);
  typeIn(settings, "low-wait", "61");
  assert.deepEqual(SAID.filter((text) => said().includes(text)), []);
  assert.ok(!drawAll(settings).texts.some(({ color }) => color === "ansi1"));
});

test("a key that is being saved while the settings go and come back stays in its box, keys.ts isn't run beside the save, and why it failed is said", async () => {
  await v3World("settings", {});
  const { Settings } = await import("../../herdr/mods/hive/settings.js");
  const settings: any = new Settings(context());
  await answerAll();
  settings.keyBoxes.linear.set_value("lin_api_pasted");
  const save = context();
  settings.saveKey("linear", save);
  const [ready] = world.reads.splice(0);
  world.asked = [];
  await goTo("overview");
  assert.deepEqual(await redrawn(settings), []);
  await goTo("settings");
  assert.deepEqual(await redrawn(settings), READS.filter((script) => !["keys.ts", "spend.ts"].includes(script)));
  ready(FAILED("Error: no folder"));
  assert.deepEqual(await answerAll(), ["keys.ts", "spend.ts"], "which the save ends with");
  await Promise.all(save.spawned);
  assert.equal(settings.keyBoxes.linear.value(), "lin_api_pasted");
  assert.ok(drawAll(settings).texts.some(({ text, color }) => text === "no folder" && color === "ansi1"));
});

/** Each row is how the save of a figure that goes on while the settings go and come back ends: what is typed in low's wait, what rent-figures.ts answers, and what is then in the accent colour and said under the table. */
const SAVED_AWAY: [what: string, typed: string, answer: object, marked: string[], said: string[][]][] = [
  ["it is saved", "3", LEVELS_AT({ low: { wait: "3" } }), ["low-wait"], []],
  ["hive refuses it", "61", LEVELS_AT({}, WAIT_REFUSED), [], [[WAIT_REFUSED, "ansi1"]]],
];
for (const [what, typed, answer, marked, said] of SAVED_AWAY) {
  test(`a level's figure that is being saved while the settings go and come back stays in its box, the figures aren't read beside the save, and once ${what}, that shows`, async () => {
    await v3World("settings", {});
    const { Settings } = await import("../../herdr/mods/hive/settings.js");
    const settings: any = new Settings(context());
    await answerAll();
    typeIn(settings, "moderate-wait", "7");
    typeIn(settings, "low-wait", typed);
    const save = enterIn(settings, "low-wait");
    const [end] = world.reads.splice(0);
    world.asked = [];
    await goTo("overview");
    assert.deepEqual(await redrawn(settings), []);
    await goTo("settings");
    assert.deepEqual(await redrawn(settings), READS.filter((script) => script !== "rent-figures.ts"));
    const texts = () => ["low-wait", "moderate-wait"].map((id) => cellTexts(settings)[id]);
    assert.deepEqual([texts(), levelTable(settings).dimmed], [[typed, "5"], Array(16).fill(true)], "what was typed in another box is gone");
    end(answer);
    await Promise.all(save.spawned);
    const now = levelTable(settings);
    assert.deepEqual([texts(), Object.keys(now.marked!), now.said, now.dimmed], [[typed, "5"], marked, said, Array(16).fill(false)]);
  });
}

/** Each row is what still runs as you leave the view, what starts it before the view is left and shown once more, what starts it after that, whether the view's own reads are in by the time you leave for good, and the scripts that then still start. */
const LEFT: [what: string, before: (settings: any) => void, after: (settings: any) => void, answered: boolean, reads: string[]][] = [
  ["the keys are read", () => {}, () => {}, false, []],
  ["the keys are read, and one was removed since that began", () => {}, (settings) => settings.remove("linear", context()), false, []],
  ["the credit is set, after which the view would read the spend", (settings) => (settings.creditBoxes.credit.set_value("5"), settings.setCredit("credit", context())), () => {}, true, []],
  // keys.ts keeps the key, and says which keys there are, with which every save ends.
  ["a key is saved, after which the view would read the spend", (settings) => (settings.keyBoxes.linear.set_value("lin_api_pasted"), settings.saveKey("linear", context())), () => {}, true, ["keys.ts", "keys.ts"]],
];
for (const [what, before, after, answered, reads] of LEFT) {
  test(`when you leave the settings while ${what}, ${reads.length === 0 ? "nothing more is read" : "only what the save needs is run"}`, async () => {
    await v3World("settings", {});
    const { Settings } = await import("../../herdr/mods/hive/settings.js");
    const settings: any = new Settings(context());
    await answerAll();
    /** The scripts that run, by name, each with what answers it, which are then left out of `world`. */
    const running = () => {
      const names = world.asked.splice(0).map(([, [script]]: [string, string[]]) => path.basename(script!));
      return world.reads.splice(0).map((answer: (with_: object) => void, i: number) => [names[i], answer] as [string, (with_: object) => void]);
    };
    before(settings);
    const held = running();
    await goTo("overview");
    assert.deepEqual(await redrawn(settings), []);
    await goTo("settings");
    settings.draw(THEME, "linear", context());
    await setImmediate();
    after(settings);
    if (answered) await answerAll();
    held.push(...running());
    assert.ok(held.length > 0, "something still runs");
    await goTo("overview");
    // The last one first, so that the removal ends before the read of the keys.
    for (const [name, answer] of held.reverse()) {
      answer(ANSWERED[name]!);
      await setImmediate();
    }
    assert.deepEqual(await answerAll(), reads);
  });
}

const TWO_SPACES = (active: string) => ["s1", "s2"].map((id) => ({ id, name: `space ${id}`, active: id === active, tabs: [] }));
/** What chooses ALL in the space selector, and ends it. */
const allSpaces = (): Promise<{ chooseAll: () => void; endAll: () => void }> => import("../../herdr/mods/hive/all-spaces.js");

/** Each row is how you leave the Linear team of the space s1, and how you come back to it. */
const RETURNS: [what: string, leave: () => Promise<void>, back: () => Promise<void>][] = [
  ["the view", () => goTo("overview"), () => goTo("settings")],
  ["the space", async () => void (world.spaces = TWO_SPACES("s2")), async () => void (world.spaces = TWO_SPACES("s1"))],
  ["the space for ALL", async () => (await allSpaces()).chooseAll(), async () => (await allSpaces()).endAll()],
];
for (const [left, leave, back] of RETURNS) {
  for (const [what, answer, said, color, kept] of ANSWERS) {
    test(`when you leave ${left} while Linear is asked about a team, and come back, the box still has the team, and once Linear gives ${what}, that is said`, async () => {
      await v3World("settings", { spaces: TWO_SPACES("s1") });
      const { Settings } = await import("../../herdr/mods/hive/settings.js");
      const settings: any = new Settings(context());
      await answerAll();
      settings.box.set_value("lab");
      const save = context();
      settings.save(save);
      const [end] = world.reads.splice(0);
      world.asked = [];
      await leave();
      await redrawn(settings);
      await back();
      await redrawn(settings);
      const linear = () => tile(settings, "linear");
      assert.equal(settings.box.value(), "lab");
      assert.ok(linear().texts.some(({ text }) => text === "Asking Linear for the team LAB…"));
      assert.equal(linear().ids.get("settings-set").alpha, 0.5, "Set is dimmed");
      end(answer);
      await Promise.all(save.spawned);
      assert.deepEqual(linear().texts.filter(({ text }) => text === said), [{ text: said, color }]);
      assert.equal(linear().ids.get("settings-set").alpha, 1);
      assert.equal(settings.box.value(), kept === null ? "lab" : "LAB");
      assert.deepEqual(world.kept["hive-teams"], kept ?? undefined);
    });
  }
}

test("when another space with the same Linear team is picked, what was said of the team of the space before goes", async () => {
  await v3World("settings", { spaces: TWO_SPACES("s1"), kept: { "hive-teams": { s1: "LAB", s2: "LAB" } } });
  const { Settings } = await import("../../herdr/mods/hive/settings.js");
  const settings: any = new Settings(context());
  await answerAll();
  const said = () => tile(settings, "linear").texts.some(({ text }) => text === "This space's team is Lab (LAB).");
  const save = context();
  settings.save(save);
  world.reads.shift()(OK("LAB", "Lab"));
  await Promise.all(save.spawned);
  assert.ok(said());
  world.spaces = TWO_SPACES("s2");
  world.asked = [];
  await redrawn(settings);
  assert.deepEqual([settings.box.value(), said()], ["LAB", false]);
});

test("when another space is picked while the settings show, the Linear team's box gets that space's team, and what was typed goes, and an answer for the space before is kept for it alone", async () => {
  await v3World("settings", { spaces: TWO_SPACES("s1"), kept: { "hive-teams": { s1: "LAB", s2: "WEB" } } });
  const { Settings } = await import("../../herdr/mods/hive/settings.js");
  const settings: any = new Settings(context());
  await answerAll();
  /** Goes to the space `id`, and gives back what the settings read then. */
  const goToSpace = async (id: string) => {
    world.spaces = TWO_SPACES(id);
    return redrawn(settings);
  };
  /** What the Linear tile says of the team, below its title, up to the part of the key. */
  const team = () => {
    const { texts } = tile(settings, "linear");
    return texts.slice(2, texts.findIndex(({ text }) => text === "Linear key")).map(({ text }) => text);
  };
  const ABOUT = (id: string) => `The key of the team whose open issues the Issues tab lists for the space space ${id}. Leave it empty for none.`;

  settings.box.set_value("1 2");
  settings.save(context());
  assert.equal(team().length, 3, "what was typed can't be a key");
  assert.deepEqual(await goToSpace("s2"), [], "nothing is read again");
  assert.deepEqual([settings.box.value(), team()], ["WEB", [ABOUT("s2"), "Set"]]);

  settings.box.set_value("ops");
  const save = context();
  settings.save(save);
  const [answer] = world.reads.splice(0);
  world.asked = [];
  await goToSpace("s1");
  assert.deepEqual([settings.box.value(), team()], ["LAB", [ABOUT("s1"), "Set"]]);
  assert.equal(tile(settings, "linear").ids.get("settings-set").alpha, 1, "a team can be set there meanwhile");
  answer(OK("OPS", "Ops"));
  await Promise.all(save.spawned);
  assert.deepEqual(world.kept["hive-teams"], { s1: "LAB", s2: "OPS" });
  assert.deepEqual([settings.box.value(), team()], ["LAB", [ABOUT("s1"), "Set"]]);
  await goToSpace("s2");
  assert.equal(settings.box.value(), "OPS");
});

test("with ALL chosen, the Linear tile says to choose a space in place of the team and sets none, its key can still be saved and removed, the other tiles are the same, and the team is back once a space is chosen", async () => {
  const { settings, opened }: any = await open({ spaces: TWO_SPACES("s1"), kept: { "hive-teams": { s1: "LAB", s2: "WEB" } } }, KEYS({ linear: { set: true } }));
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  world.asked = [];
  const { chooseAll, endAll } = await allSpaces();
  /** The Linear tile up to the part of the key, as it is drawn right now. */
  const team = () => {
    const { texts, ids } = read(read(settings.draw(THEME, "linear", context())).ids.get("settings-linear-tile"));
    return { says: texts.slice(0, texts.findIndex(({ text }) => text === "Linear key")).map(({ text }) => text), has: ["settings-team", "settings-set"].filter((id) => ids.has(id)) };
  };
  const others = () => ["bar", "claude", "notifications", "rented"].map((name) => {
    const { texts, ids } = tile(settings, name);
    return [texts, [...ids.keys()].filter((id) => typeof id === "string")];
  });
  const IN_ALL = { says: ["Linear", "Linear team", "Choose a space in the selector to see its settings."], has: [] };
  const of = (id: string) => ({ says: ["Linear", "Linear team", `The key of the team whose open issues the Issues tab lists for the space space ${id}. Leave it empty for none.`, "Set"], has: ["settings-team", "settings-set"] });
  assert.deepEqual(team(), of("s1"));
  const before = others();
  /** Enter in the box of the team, with `typed` in it, as also a click on a Set that was drawn before. */
  const enter = (typed: string) => {
    settings.box.set_value(typed);
    settings.box.handlers.submit({}, context());
  };

  chooseAll();
  for (const typed of ["ops", ""]) enter(typed);
  assert.deepEqual(team(), IN_ALL, "at once");
  assert.deepEqual(await redrawn(settings), [], "nothing is read again");
  for (const typed of ["ops", ""]) enter(typed);
  assert.deepEqual([world.asked, world.kept["hive-teams"]], [[], { s1: "LAB", s2: "WEB" }]);
  assert.deepEqual([team(), others()], [IN_ALL, before]);

  settings.keyBoxes.linear.set_value(SAVED.linear.pasted);
  tile(settings, "linear").ids.get("settings-key-save").click({}, context());
  assert.deepEqual(world.asked, [["node", [KEYS_SCRIPT, "--ready", "linear"]]]);
  for (const answer of [READY("linear"), DONE, KEYS({ linear: { set: true } })]) {
    world.reads.shift()(answer);
    await setImmediate();
  }
  assert.deepEqual(world.written, [[SAVED.linear.file, SAVED.linear.pasted, null]]);
  world.asked = [];
  tile(settings, "linear").ids.get("settings-remove-linear").click({}, context());
  assert.deepEqual(world.asked.map(([, args]: [string, string[]]) => args), [[KEYS_SCRIPT, "remove", "hive-linear"]]);
  world.reads.shift()(DONE);
  await setImmediate();
  assert.ok(tile(settings, "linear").texts.some(({ text }) => text === UNSET("Linear")[0]));

  endAll();
  assert.deepEqual(team(), IN_ALL, "until the box has the space's team");
  await redrawn(settings);
  assert.deepEqual([settings.box.value(), team()], ["LAB", of("s1")]);

  enter("ops");
  const [answer] = world.reads.splice(0);
  chooseAll();
  await redrawn(settings);
  assert.deepEqual(team(), IN_ALL);
  answer(OK("OPS", "Ops"));
  await setImmediate();
  assert.deepEqual([world.kept["hive-teams"], team()], [{ s1: "OPS", s2: "WEB" }, IN_ALL], "the space that was asked about gets its team");
  endAll();
  await redrawn(settings);
  assert.deepEqual([settings.box.value(), team()], ["OPS", of("s1")]);

  chooseAll();
  await redrawn(settings);
  world.spaces = TWO_SPACES("s2");
  await redrawn(settings);
  assert.deepEqual([settings.box.value(), team()], ["WEB", of("s2")]);

  world.spaces = TWO_SPACES("none");
  endAll(); // The ALL of s1 is still kept, and would hold with no space active.
  await redrawn(settings);
  const closed = team();
  assert.deepEqual(closed.says, ["Linear", "Linear team", "Open a space to set its Linear team."]);
  chooseAll();
  await redrawn(settings);
  assert.deepEqual(team(), IN_ALL, "also with no space active");
  endAll();
  await redrawn(settings);
  assert.deepEqual(team(), closed);
});

/** Each row is how keys.ts ends the save of the bot's token, what its calls end with after that, before the keychain is looked at again, and what is said of it, if anything. */
const TOKEN_SAVES: [what: string, end: object, more: object[], said: string | null][] = [
  ["Telegram takes it", DONE, [], null],
  ["Telegram refuses it", FAILED("Error: Telegram refused the bot's token: Unauthorized. Make a new one with @BotFather, and save it in place of the old one."), [{}], "Telegram refused the bot's token: Unauthorized. Make a new one with @BotFather, and save it in place of the old one."],
];
for (const [what, end, more, said] of TOKEN_SAVES) {
  test(`Save in the Telegram section has keys.ts keep the pasted token through a file, and when ${what}, says ${said === null ? "that a token is set, and empties the box" : "why in red, and keeps the box as it was"}, with none of the token shown`, async () => {
    const { settings, shows } = await openWithKey("telegram");
    const cx = context();
    drawAll(settings).ids.get("settings-telegram-token-save").click({}, cx);
    cx.open = false;
    assert.deepEqual(world.asked, [["node", [KEYS_SCRIPT, "--ready", "telegram"]]]);
    assert.deepEqual(shows().said[0], ["Checking the token with Telegram…", "muted"]);
    world.reads.shift()(READY("telegram"));
    await setImmediate();
    assert.deepEqual(world.written, [[SAVED.telegram.file, TOKEN, null]]);
    assert.deepEqual(world.asked[1].slice(0, 2), ["node", [KEYS_SCRIPT, "--save", "telegram"]]);
    for (const answer of [end, ...more]) {
      world.reads.shift()(answer);
      await setImmediate();
    }
    world.reads.shift()(BOT_KEYS({ set: said === null }, null));
    await Promise.all(cx.spawned);
    const stands = said === null ? [TOKEN_SET, REMOVE_TOKEN] : [[said, "ansi1"], NO_TOKEN];
    assert.deepEqual(shows(), { said: [...stands, NO_CHAT, ...PAIR_BUTTONS], dimmed: false });
    assert.equal(settings.keyBoxes.telegram.value(), said === null ? "" : TOKEN);
    assert.ok(!JSON.stringify([world.asked, drawAll(settings).texts]).includes(TOKEN));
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
      const { texts } = drawAll(settings);
      const part = texts.slice(texts.findIndex(({ text }) => text === "Admin key"), texts.findIndex(({ text }) => text === "Monthly credit"));
      return part.slice(part.findIndex(({ text }) => text === "Remove") + 1).map(({ text, color }) => [text, color]);
    };
    assert.deepEqual(world.asked.at(-1), ["node", [SPEND_SCRIPT], { timeout: 70_000 }]);
    assert.deepEqual(spent(), [READING_SPEND]);

    const notified = opened.later.notified;
    world.reads.shift()(answer);
    await Promise.all(opened.spawned);
    assert.deepEqual(spent(), said);
    assert.deepEqual(world.kept["hive-spend"] ?? null, shared, "what is shared of the spend");
    assert.equal(opened.later.notified, notified + 1, "the dialog is drawn again once spend.ts has answered");
  });
}

test("with an Admin key, a change of billing has spend.ts read the spend again, so that the organization's never passes for the key's, nor the other way round", async () => {
  const { settings, opened } = await open({}, KEYS({ admin: { set: true } }));
  world.reads.shift()(BILLED("subscription"));
  await Promise.all(opened.spawned);
  world.reads.shift()(SPENT(1234, FOUR_HOURS));
  await Promise.all(opened.spawned);
  const line = () => drawAll(settings).texts.filter(({ text }) => /API spend/.test(text)).map(({ text }) => text);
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

/** What spend.ts answers when the API key called `key` has spent `cents` this month. */
const SPENT_BY = (key: string, cents: number) => ({ code: 0, stdout: JSON.stringify({ spend: { cents, refreshedAt: FOUR_HOURS }, key }), stderr: "" });
const spendLines = (settings: any) => drawAll(settings).texts.filter(({ text }) => /API spend/.test(text)).map(({ text }) => text);
const DEFAULT_SPENT = "API spend of default this month: about $12.34, as of 4h ago";
const NOT_A_NAME = "~/.hive/api-key has something other than the name of a key in it";

/** Each row is what api-key.ts and spend.ts answer as the dialog opens, and what the line of the spend then says. */
const PICKED_BEFORE: [what: string, apiKey: object, spent: object, line: string][] = [
  ["another API key was picked", PAYS("default"), SPENT_BY("default", 1234), DEFAULT_SPENT],
  ["the API key wasn't known", FAILED(NOT_A_NAME), { code: 0, stdout: JSON.stringify({ problem: NOT_A_NAME }), stderr: "" }, CANT(NOT_A_NAME)[0]!],
];
for (const [what, apiKey, spent, before] of PICKED_BEFORE) {
  test(`with an Admin key, a pick of an API key when ${what} has spend.ts read the spend again, so that what was said before never passes for the new key's`, async () => {
    const { settings, opened } = await open({}, KEYS({ admin: { set: true }, apiKeys: ["default", "work"] }), ON(null), apiKey);
    world.reads.shift()(BILLED("api"));
    await Promise.all(opened.spawned);
    assert.equal(world.asked.filter(([, [script]]: [string, string[]]) => script === SPEND_SCRIPT).length, 1, "the dialog's first read of the key adds no read of the spend");
    world.reads.shift()(spent);
    await Promise.all(opened.spawned);
    assert.deepEqual(spendLines(settings), [before]);

    world.asked = [];
    const { spawned } = apiKeys(settings).click("work");
    world.reads.shift()(PAYS("work"));
    await Promise.all(spawned);
    assert.deepEqual(world.asked.map((asked: unknown[]) => asked.slice(0, 2)), [["node", [API_KEY_SCRIPT, "--name", "work"]], ["node", [SPEND_SCRIPT]]]);
    assert.deepEqual(spendLines(settings), ["Reading the API spend this month…"], "what was said before is gone");
    world.reads.shift()(SPENT_BY("work", 500));
    await Promise.all(spawned);
    assert.deepEqual(spendLines(settings), ["API spend of work this month: about $5.00, as of 4h ago"]);
  });
}

/** Each row is the name that a key is saved under, the billing, what api-key.ts answers as the dialog opens, or null when it does so only after the save, what it answers to the read after the save, what spend.ts answers as the dialog opens, and whether it is run again after the save. */
const REPLACED: [what: string, saved: "default" | "work", mode: string, before: object | null, after: { stdout: string }, spent: { stdout: string }, again: boolean][] = [
  ["the default key is picked", "default", "api", PAYS("default"), PAYS("default"), SPENT_BY("default", 1234), true],
  ["the default key is picked and was missing", "default", "api", PAYS("default", true), PAYS("default"), SPENT_BY("default", 1234), true],
  ["a named key is picked", "work", "api", PAYS("work"), PAYS("work"), SPENT_BY("work", 1234), true],
  ["the picked key is still being read", "default", "api", null, PAYS("default"), SPENT_BY("default", 1234), true],
  ["the picked key wasn't known, and now is", "default", "api", FAILED("no"), PAYS("work"), SPENT_BY("work", 1234), true],
  ["another key is picked", "default", "api", PAYS("work"), PAYS("work"), SPENT_BY("work", 1234), false],
  ["the billing is Subscription", "default", "subscription", PAYS("default"), PAYS("default"), SPENT(1234, FOUR_HOURS), false],
];
for (const [what, saved, mode, before, after, spent, again] of REPLACED) {
  test(`with an Admin key, a save of the ${saved} API key when ${what} ${again ? "has spend.ts read the spend again, once" : "leaves the spend as it is"}`, async () => {
    const { settings, opened, answerApiKey } = await open({}, KEYS({ admin: { set: true } }), ON(null), before);
    world.reads.shift()(BILLED(mode));
    await setImmediate();
    world.reads.shift()(spent);
    await setImmediate();
    const [line, kept] = [spendLines(settings), world.kept["hive-spend"]];
    assert.match(line[0]!, /\$12\.34/);

    world.asked = [];
    paste(settings, saved);
    const cx = context();
    settings.saveKey("anthropic", cx);
    for (const answer of [READY(saved), DONE, KEYS({ admin: { set: true }, apiKeys: [saved] })]) {
      world.reads.shift()(answer);
      await setImmediate();
    }
    if (JSON.parse(spent.stdout).key === saved) assert.equal(world.kept["hive-spend"] ?? null, null, "no figure of the key before is shared, also if the dialog closes now");
    else assert.deepEqual(world.kept["hive-spend"], kept);
    if (before === null) {
      answerApiKey(PAYS(saved, true)); // From before the save, so the pick is read once more.
      await setImmediate();
    }
    world.reads.shift()(after);
    await setImmediate();
    const scripts = world.asked.filter(([, [script]]: [string, string[]]) => script === SPEND_SCRIPT);
    assert.equal(scripts.length, again ? 1 : 0);
    if (!again) return assert.deepEqual([spendLines(settings), world.kept["hive-spend"]], [line, kept]);
    assert.deepEqual(spendLines(settings), ["Reading the API spend this month…"]);
    const { name } = JSON.parse(after.stdout);
    world.reads.shift()(SPENT_BY(name, 500));
    await setImmediate();
    assert.deepEqual(spendLines(settings), [`API spend of ${name} this month: about $5.00, as of 4h ago`]);
    assert.equal(world.kept["hive-spend"].key, name);
  });
}

test("with no Admin key, the dialog runs no spend.ts and shows no spend, and shares none", async () => {
  const { settings, opened } = await open();
  world.reads.shift()(BILLED("api"));
  await Promise.all(opened.spawned);
  assert.deepEqual(world.asked.map((asked: unknown[]) => asked[1]), [[SCRIPT]], "only billing.ts, after keys.ts");
  assert.deepEqual(world.reads, []);
  assert.ok(!drawAll(settings).texts.some(({ text }) => /API spend|Monthly credit|Credit day/.test(text)), "nor the boxes of the monthly credit");
  assert.equal(world.kept["hive-spend"] ?? null, null);
});

/** Each row is a way to set the monthly credit or its day: with Enter in its box, or a click on its Set. */
const SETS: [how: string, set: (settings: any, name: string, cx: object) => void][] = [
  ["Enter", (settings, name, cx) => settings.creditBoxes[name].handlers.submit({}, cx)],
  ["a click on Set", (settings, name, cx) => drawAll(settings).ids.get(name === "credit" ? "settings-credit-set" : "settings-credit-day-set").click({}, cx)],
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
      const { texts, ids } = tile(settings, "claude");
      const at = (text: string) => texts.findIndex((one) => one.text === text);
      const saidOf = (from: number, to: number) => texts.slice(from, to).filter(({ color }) => color === "ansi1").map(({ text }) => text);
      return {
        line: texts.filter(({ text }) => /^API (spend|credit)/.test(text)).map(({ text }) => text),
        boxes: [settings.creditBoxes.credit.value(), settings.creditBoxes.day.value()],
        dimmed: [ids.get("settings-credit-set").alpha, ids.get("settings-credit-day-set").alpha].map((alpha) => alpha === 0.5),
        red: [saidOf(at("Monthly credit"), at("Credit day")), saidOf(at("Credit day"), texts.length)],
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
  ["the key is still set", LINEAR_SET, [SET("Linear"), REFUSAL, UNSET("Admin")], { linear: 1 }],
  ["the read after it fails too", FAILED("no"), [UNKNOWN("Linear", "no"), REFUSAL, UNSET("Admin")], {}],
];
for (const [what, answer, said, opacity] of AFTER_REFUSAL) {
  test(`when a key can't be removed and ${what}, the dialog says why, and how the key now stands`, async () => {
    const { settings } = await open({}, LINEAR_SET);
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
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive", name), ...args], { encoding: "utf8" });
  return { code: status, stdout, stderr };
}

const run = (...args: string[]) => runScript("billing.ts", ...args);

/** What a stand-in for `security` does for an item that is there, one that isn't, and one that can't be read. It prints a key where the real one doesn't, to show that none is passed on. */
const THERE = `echo '${API_KEY}'`;
const MISSING = "echo 'security: The specified item could not be found in the keychain.' >&2; exit 44";
const LOCKED = `echo '${API_KEY}'; echo 'security: User interaction is not allowed.' >&2; exit 36`;
const NO_SECURITY = { problem: "there is no security command, which only macOS has" };

/** The hive that keys.ts names, which the dialog runs `hive notifier` with. */
const CLI = ["node", path.join(import.meta.dirname, "../../src/cli.ts")];
/** Where hive notifier keeps the chat that is paired. */
const CHAT = path.join(HIVE, "notifier", "chat");
/** What keys.ts prints of the bot's token and the chat when the token isn't there and no chat is paired, beside the other keys. */
const NO_BOT = { telegram: { set: false }, paired: null, hive: CLI };

/** Each row is what `security` does for Linear's item, the Admin key's and the Telegram bot's, or null when there is none, what LINEAR_API_KEY is, what ~/.hive/notifier/chat has, or null when it isn't there, and what keys.ts prints. The keychain lists no item. */
const KEYCHAINS: [what: string, security: [linear: string, admin: string, telegram: string] | null, set: string | undefined, chat: string | null, prints: object][] = [
  ["only Linear's key is there", [THERE, MISSING, MISSING], undefined, null, { linear: { set: true }, admin: { set: false }, environment: false, apiKeys: [], ...NO_BOT }],
  ["only the Admin key is there, and LINEAR_API_KEY is blank", [MISSING, THERE, MISSING], " ", null, { linear: { set: false }, admin: { set: true }, environment: false, apiKeys: [], ...NO_BOT }],
  ["no key is there, and LINEAR_API_KEY is set", [MISSING, MISSING, MISSING], KEY, null, { linear: { set: false }, admin: { set: false }, environment: true, apiKeys: [], ...NO_BOT }],
  ["only Linear's item can't be read", [LOCKED, THERE, MISSING], undefined, null, { linear: { problem: "security: User interaction is not allowed." }, admin: { set: true }, environment: false, apiKeys: [], ...NO_BOT }],
  ["security fails and says nothing", ["exit 1", MISSING, MISSING], undefined, null, { linear: { problem: "security ended with 1" }, admin: { set: false }, environment: false, apiKeys: [], ...NO_BOT }],
  ["there is no security, and LINEAR_API_KEY is set", null, KEY, null, { linear: NO_SECURITY, admin: NO_SECURITY, environment: true, apiKeys: NO_SECURITY, telegram: NO_SECURITY, paired: null, hive: CLI }],
  ["the bot's token is there, and a chat is paired", [MISSING, MISSING, THERE], undefined, "123456789\n", { linear: { set: false }, admin: { set: false }, environment: false, apiKeys: [], telegram: { set: true }, paired: "123456789", hive: CLI }],
  ["the bot's item can't be read, and the chat's file is empty", [MISSING, MISSING, LOCKED], undefined, "\n", { linear: { set: false }, admin: { set: false }, environment: false, apiKeys: [], telegram: { problem: "security: User interaction is not allowed." }, paired: null, hive: CLI }],
];
for (const [what, security, set, chat, prints] of KEYCHAINS) {
  test(`keys.ts says which keys there are, and none of any key, when ${what}`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    setEnv(t, "PATH", folder); // Nothing else is on it, so that the real one can't be asked.
    setEnv(t, "LINEAR_API_KEY", set);
    if (security !== null) {
      const items = ["hive-linear", "hive-anthropic-admin", "hive-telegram"].map((item, i) => `"find-generic-password -s ${item}") ${security[i]};;`);
      writeFileSync(path.join(folder, "security"), `#!/bin/sh\ncase "$*" in\n${items.join("\n")}\n"dump-keychain") ;;\n*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
    }
    if (chat !== null) {
      mkdirSync(path.dirname(CHAT), { recursive: true });
      writeFileSync(CHAT, chat);
      t.after(() => rmSync(path.dirname(CHAT), { recursive: true }));
    }
    const { code, stdout, stderr } = runScript("keys.ts");
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    for (const key of [API_KEY, KEY]) assert.ok(!stdout.includes(key));
  });
}

/** Each row is what ~/.hive/notifier/chat has, or null when it isn't there, and the chat that keys.ts --paired then says is paired. */
const PAIRS: [chat: string | null, paired: string | null][] = [
  [null, null],
  ["", null],
  ["-1001234\n", "-1001234"],
];
for (const [chat, paired] of PAIRS) {
  test(`keys.ts --paired says that ${paired ?? "no chat"} is paired when the chat's file ${chat === null ? "isn't there" : `has ${JSON.stringify(chat)}`}, and asks the keychain nothing`, (t) => {
    const keychain = keychainOf(t, ["hive-telegram a"]);
    if (chat !== null) {
      mkdirSync(path.dirname(CHAT), { recursive: true });
      writeFileSync(CHAT, chat);
      t.after(() => rmSync(path.dirname(CHAT), { recursive: true }));
    }
    assert.deepEqual(runScript("keys.ts", "--paired"), { code: 0, stdout: `${JSON.stringify({ paired })}\n`, stderr: "" });
    assert.equal(keychain.asked(), "");
  });
}

/** What `security dump-keychain` prints of an item whose service is `item`, with what it prints of a key only with -d, which keys.ts isn't to pass on. */
const LISTED = (item: string) => `keychain: "/Users/me/Library/Keychains/login.keychain-db"\nversion: 512\nclass: "genp"\nattributes:\n    0x00000007 <blob>="${item}"\n    "acct"<blob>="me"\n    "svce"<blob>="${item}"\n    "type"<uint32>=<NULL>\n`;
/** Each row is what the keychain lists, how `security dump-keychain` ends, and the API keys that keys.ts then prints. */
const API_KEY_LISTS: [what: string, items: string[], end: string, apiKeys: object][] = [
  ["the default key, named ones under two accounts, and other items", ["hive-linear", "hive-anthropic/work", "hive-anthropic-admin", "hive-anthropic", "hive-anthropic/alpha", "hive-anthropic/work", "other-anthropic/x"], "exit 0", ["default", "alpha", "work"]],
  ["items whose names can't be those of keys", ["hive-anthropic/has space", "hive-anthropic/", "hive-anthropic/a/b", "hive-anthropic/default", "hive-anthropic/ok"], "exit 0", ["ok"]],
  ["no API key", ["hive-linear", "hive-anthropic-admin"], "exit 0", []],
  ["an item, and a keychain that can't be read", ["hive-anthropic"], "echo 'security: SecKeychainCopyAccess: User interaction is not allowed.' >&2; exit 36", { problem: "security: SecKeychainCopyAccess: User interaction is not allowed." }],
];
for (const [what, items, end, apiKeys] of API_KEY_LISTS) {
  test(`keys.ts lists the API keys by name, and none of any key, when the keychain has ${what}`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    setEnv(t, "PATH", folder); // Nothing else is on it, so that the real one can't be asked.
    setEnv(t, "LINEAR_API_KEY", undefined);
    const listing = path.join(folder, "listing");
    const log = path.join(folder, "asked");
    writeFileSync(listing, `${items.map(LISTED).join("")}data:\n"${API_KEY}"\n`);
    // It prints a key for each item that is asked for, and the key with the listing, though the real one does only with -w or -d.
    writeFileSync(path.join(folder, "security"), `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in\n"find-generic-password -s "*) echo '${API_KEY}';;\n"dump-keychain") /bin/cat "${listing}"; ${end};;\n*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
    const { code, stdout, stderr } = runScript("keys.ts");
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout).apiKeys, apiKeys);
    assert.ok(!stdout.includes(API_KEY));
    assert.doesNotMatch(readFileSync(log, "utf8"), / -[dw]\b/, "it never asks for a key");
  });
}

const HANDOVER = path.join(HIVE, "keys");

/** Stands in for Linear in the scripts that the test runs, where it answers with `status` and `body`, or can't be reached when the status is 0. LINEAR_API_KEY is set. Gives back the key that it got each time, and whether the folder that hands a key over was there then. */
function linearSays(t: TestContext, status: number, body: object): () => { key: string; handedOver: boolean }[] {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [module, log] = [path.join(folder, "linear.mjs"), path.join(folder, "keys")];
  writeFileSync(log, "");
  writeFileSync(
    module,
    `import { appendFileSync, existsSync } from "node:fs";
globalThis.fetch = async (_, { headers }) => {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ key: headers.Authorization, handedOver: existsSync(${JSON.stringify(HANDOVER)}) }) + "\\n");
  if (${status} === 0) throw new TypeError("fetch failed " + headers.Authorization);
  return new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status} });
};
`,
  );
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  setEnv(t, "LINEAR_API_KEY", KEY);
  return () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

const OWNER = { data: { viewer: { id: "u1" } } };

/** Stands in for Telegram in the scripts that the test runs, after any stand-in for Linear, which still answers what isn't asked of Telegram. Telegram takes any token, refuses it with a description that quotes the URL, or can't be reached, as `fails` says. Gives back what it was asked. */
function telegramSays(t: TestContext, fails: Fails): () => Asked[] {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [module, log] = [path.join(folder, "telegram.mjs"), path.join(folder, "asked")];
  writeFileSync(log, "");
  writeFileSync(
    module,
    `import { appendFileSync } from "node:fs";
const before = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const asked = /^https:\\/\\/api\\.telegram\\.org\\/bot([^/]+)\\/(\\w+)$/.exec(String(url));
  if (asked === null) return before(url, init);
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ token: asked[1], method: asked[2], body: JSON.parse(init.body) }) + "\\n");
  if (${JSON.stringify(fails)} === "throws") throw new TypeError("fetch failed for " + url);
  if (${JSON.stringify(fails)} === "refuses") return new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized: " + url }), { status: 401 });
  return Response.json({ ok: true, result: { id: 1, is_bot: true, username: "hive_test_bot" } });
};
`,
  );
  setEnv(t, "NODE_OPTIONS", `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(module)}`.trim());
  return () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Asked);
}

/** Saves `text` as the dialog does, as `key`, or with no file written when that is null, and checks that the key is left nowhere. */
function saveKey(key: Key, text: string | null, asked: () => { args: string[] }[]) {
  const { file, given, pasted } = SAVED[key];
  const ready = runScript("keys.ts", "--ready", ...given);
  assert.deepEqual(ready, { code: 0, stdout: `${path.join(HANDOVER, path.basename(file))}\n`, stderr: "" });
  if (text !== null) writeFileSync(ready.stdout.trim(), text);
  const saved = runScript("keys.ts", "--save", ...given);
  assert.ok(!existsSync(HANDOVER), "no file has the key any more");
  const shown = JSON.stringify([saved, asked().map(({ args }) => args)]);
  for (const form of [pasted, Buffer.from(pasted).toString("hex")]) assert.ok(!shown.includes(form), "the key is in no argument, and isn't printed");
  return saved;
}

/** Each row is which key is saved, and the accounts that the keychain has a key under in its item before. */
const BEFORE: [what: string, key: Key, accounts: string[]][] = [
  ["no key", "linear", []],
  ["a key", "linear", [ME]],
  ["a key under another account name", "linear", ["someone"]],
  ["keys under two other account names and this one", "linear", ["someone", "another", ME]],
  ["no key", "default", []],
  ["keys under two other account names and this one", "default", ["someone", "another", ME]],
  ["no key", "work", []],
  ["keys under two other account names and this one", "work", ["someone", "another", ME]],
  ["no key", "admin", []],
  ["keys under two other account names and this one", "admin", ["someone", "another", ME]],
  ["no token", "telegram", []],
  ["tokens under two other account names and this one", "telegram", ["someone", "another", ME]],
];
for (const [what, key, accounts] of BEFORE) {
  const { name, item, pasted } = SAVED[key];
  test(`keys.ts keeps a good key for ${name} when its item in the keychain has ${what}, in its place, and leaves the other items, though LINEAR_API_KEY is set`, async (t) => {
    const others = ALL.filter((one) => one !== key).map((one): Item => [SAVED[one].item, "someone", `the-${one}-key`]);
    const keychain = holding(t, [...others, ...accounts.map((account): Item => [item, account, `old-of-${account}`])]);
    const got = linearSays(t, 200, OWNER);
    const bot = telegramSays(t, null);
    assert.deepEqual(saveKey(key, `${pasted}\n`, keychain.asked), { code: 0, stdout: "", stderr: "" });
    assert.deepEqual(keychain.items(), [...others, [item, ME, pasted]]);
    assert.deepEqual(got(), key === "linear" ? [{ key: pasted, handedOver: false }] : [], "only Linear's key is checked with Linear, once the folder that handed it over is gone");
    assert.deepEqual(bot(), key === "telegram" ? [{ token: pasted, method: "getMe", body: {} }] : []);
    setBilling(t, "api");
    assert.equal((await whoPays()).key, key === "default" ? pasted : "the-default-key", "what the next step is billed to, which is never the Admin key");
  });
}

const REFUSES = { errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] };
const [PASTED, FOR_ANTHROPIC, FOR_ADMIN] = [SAVED.linear.pasted, SAVED.work.pasted, SAVED.admin.pasted];
const FOR_TELEGRAM = SAVED.telegram.pasted;
/** Each row is why a key isn't kept, which key, the text in the file, or null for no file, how Linear answers, what is said, what is wrong with the keychain, which is else not even asked, and how Telegram fails, if it does. */
const NOT_KEPT: [what: string, key: Key, text: string | null, status: number, body: object, says: RegExp, spoil?: string, fails?: Fails][] = [
  ["Telegram refuses it, and quotes it", "telegram", FOR_TELEGRAM, 200, OWNER, /^Error: Telegram refused the bot's token: Unauthorized: https:\/\/api\.telegram\.org\/bot<the token>\/getMe\. Make a new one with @BotFather/, undefined, "refuses"],
  ["Telegram can't be reached", "telegram", FOR_TELEGRAM, 200, OWNER, /^Error: Telegram couldn't be reached for getMe\. Check that this computer is online\.$/, undefined, "throws"],
  ["it is empty", "telegram", " \n", 200, OWNER, /^Error: There is no token in the box\. Make a bot with @BotFather in Telegram/],
  ["it isn't a bot's token", "telegram", `${FOR_TELEGRAM}/x`, 200, OWNER, /^Error: What is in the box isn't a bot's token/],
  ["the keychain doesn't take it", "telegram", FOR_TELEGRAM, 200, OWNER, /^Error: The token is good, but the macOS keychain didn't take it, so it isn't kept\./, QUOTES],
  ["Linear refuses it", "linear", PASTED, 400, REFUSES, /^Error: Linear refused the key in the box\. Create a new one in Linear's settings, under Security & access, and put it in the box\.$/],
  ["Linear can't be reached", "linear", PASTED, 0, {}, /^Error: Couldn't reach Linear\./],
  ["Linear is down and quotes it", "linear", PASTED, 503, { errors: [{ message: `No ${PASTED}` }] }, /^Error: Linear couldn't say whose key this is: No <the key> /],
  ["it is empty", "linear", " \n", 200, OWNER, /^Error: There is no key in the box\./],
  ["it has a space", "linear", `${PASTED} ${PASTED}`, 200, OWNER, /^Error: What is in the box isn't a key/],
  ["it has a character that no key has", "linear", `${PASTED}é`, 200, OWNER, /^Error: What is in the box isn't a key/],
  ["its file isn't there", "linear", null, 200, OWNER, /^Error: The key didn't arrive\. Save it again\.$/],
  ["the keychain doesn't take it", "linear", PASTED, 200, OWNER, /^Error: The key is good, but the macOS keychain didn't take it/, QUOTES],
  ["the keychain says that it took it and didn't", "linear", PASTED, 200, OWNER, /^Error: The key is good, but the macOS keychain didn't take it/, `if (args[0] === "-i") process.exit(0);`],
  ["it is empty", "work", " \n", 200, OWNER, /^Error: There is no key in the box\. Create one in the Claude Console/],
  ["it has a space", "work", `${FOR_ANTHROPIC} ${FOR_ANTHROPIC}`, 200, OWNER, /^Error: What is in the box isn't a key.* in the Claude Console/],
  ["it has a character that no key has", "work", `${FOR_ANTHROPIC}é`, 200, OWNER, /^Error: What is in the box isn't a key.* in the Claude Console/],
  ["the keychain doesn't take it", "work", FOR_ANTHROPIC, 200, OWNER, /^Error: The key isn't kept, since the macOS keychain didn't take it\./, QUOTES],
  ["it is empty", "admin", " \n", 200, OWNER, /^Error: There is no key in the box\. Create one in the Claude Console, under Admin keys, and put it in the box\.$/],
  ["it has a space", "admin", `${FOR_ADMIN} ${FOR_ADMIN}`, 200, OWNER, /^Error: What is in the box isn't a key.* in the Claude Console, under Admin keys/],
  ["the keychain doesn't take it", "admin", FOR_ADMIN, 200, OWNER, /^Error: The key isn't kept, since the macOS keychain didn't take it\./, QUOTES],
];
for (const [what, key, text, status, body, says, spoil, fails = null] of NOT_KEPT) {
  const { name, item } = SAVED[key];
  test(`when ${what}, keys.ts says so of the ${name} key in a line, and the keys from before stay`, (t) => {
    const items: Item[] = [[item, "someone", "old"], [item, ME, "older"]];
    const keychain = holding(t, items, spoil);
    linearSays(t, status, body);
    telegramSays(t, fails);
    const { code, stdout, stderr } = saveKey(key, text, keychain.asked);
    assert.deepEqual([code, stdout], [1, ""]);
    assert.match(stderr.trim(), says);
    assert.equal(stderr.trim().split("\n").length, 1, "no stack trace");
    assert.deepEqual(keychain.items(), items);
    if (spoil === undefined) assert.deepEqual(keychain.asked(), []);
  });
}

/** Each row is what keys.ts is given after --ready and --save, which is no key that it can save. */
const UNNAMEABLE: [what: string, given: string[]][] = [
  ["an API key with no name", ["anthropic"]],
  ["one with an empty name", ["anthropic", ""]],
  ["one whose name has a space", ["anthropic", `${API_KEY} x`]],
  ["one whose name is a path", ["anthropic", `../${API_KEY}`]],
  ["one whose name is too long", ["anthropic", API_KEY.repeat(6)]],
  ["a name for Linear's key", ["linear", API_KEY]],
  ["a name for the bot's token", ["telegram", API_KEY]],
  ["something else", [API_KEY]],
];
// Both go through the same check, so one row is enough for --ready.
for (const [at, [what, given]] of UNNAMEABLE.entries()) for (const step of at === 0 ? ["--ready", "--save"] : ["--save"]) {
  test(`keys.ts refuses ${step} with ${what} in a line, without repeating it, asks the keychain nothing, and leaves no key in a file`, (t) => {
    const keychain = holding(t, [["hive-anthropic", ME, "old"]]);
    mkdirSync(HANDOVER, { recursive: true });
    t.after(() => rmSync(HANDOVER, { recursive: true, force: true }));
    writeFileSync(path.join(HANDOVER, "anthropic"), FOR_ANTHROPIC);
    const { code, stdout, stderr } = runScript("keys.ts", step, ...given);
    assert.deepEqual([code, stdout, keychain.asked()], [1, "", []]);
    assert.match(stderr, /^Error: After --(ready|save), it is given linear, admin, telegram, or anthropic and the name of the key[^\n]*\n$/);
    assert.ok(!stderr.includes(API_KEY));
    assert.ok(!existsSync(HANDOVER));
  });
}

/** Each row is what the dialog runs, and whether it is to have a folder after it. */
const CLEARS: [when: string, args: string[], folder: boolean][] = [
  ["the dialog opens", [], false],
  ["a key is about to be written", ["--ready", "linear"], true],
];
for (const [when, args, folder] of CLEARS) {
  test(`a key that a crash left in its file is deleted when ${when}${folder ? ", and only you can open the folder" : ""}`, (t) => {
    keychainOf(t, []); // So that the real one isn't asked.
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
  for (const entry of entries) {
    mkdirSync(path.dirname(path.join(kept, entry)), { recursive: true }); // The item of a named key has a slash.
    writeFileSync(path.join(kept, entry), "");
  }
  writeFileSync(path.join(folder, "security"), `#!/bin/sh
echo "$*" >> "${log}"
if [ "$*" = dump-keychain ]; then
  cd "${kept}" && /usr/bin/find . -type f | /usr/bin/sed -E 's|^\\./([^ ]*) .*$|    "svce"<blob>="\\1"|'
  exit 0
fi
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
  return { left: () => readdirSync(kept, { recursive: true }).map(String).filter((entry) => entry.includes(" ")).sort(), asked: () => readFileSync(log, "utf8") };
}

/** Each row is the item to remove, the entries there are, those that are left, what is said, and which keys there are then. */
const REMOVALS: [what: string, item: string, entries: string[], left: string[], stderr: string, linear: boolean, admin: boolean, apiKeys: string[]][] = [
  ["Linear's key, under two accounts", "hive-linear", ["hive-linear a", "hive-linear b", "hive-anthropic a"], ["hive-anthropic a"], "", false, false, ["default"]],
  ["the default API key, under two accounts", "hive-anthropic", ["hive-anthropic a", "hive-anthropic b", "hive-anthropic/work a", "hive-linear a", "hive-anthropic-admin a"], ["hive-anthropic-admin a", "hive-anthropic/work a", "hive-linear a"], "", true, true, ["work"]],
  ["a named API key, under two accounts", "hive-anthropic/work", ["hive-anthropic/work a", "hive-anthropic/work b", "hive-anthropic a", "hive-anthropic/spare a"], ["hive-anthropic a", "hive-anthropic/spare a"], "", false, false, ["default", "spare"]],
  ["the Admin key, under two accounts", "hive-anthropic-admin", ["hive-anthropic-admin a", "hive-anthropic-admin b", "hive-anthropic a", "hive-linear a"], ["hive-anthropic a", "hive-linear a"], "", true, false, ["default"]],
  ["a key that has gone meanwhile", "hive-linear", ["hive-anthropic a"], ["hive-anthropic a"], "", false, false, ["default"]],
  ["a key whose second entry can't be deleted", "hive-linear", ["hive-linear a", "hive-linear locked"], ["hive-linear locked"], "security: User interaction is not allowed.\n", true, false, []],
  ["a named API key whose second entry can't be deleted", "hive-anthropic/work", ["hive-anthropic/work a", "hive-anthropic/work locked"], ["hive-anthropic/work locked"], "security: User interaction is not allowed.\n", false, false, ["work"]],
  ["the Telegram bot's token, under two accounts", "hive-telegram", ["hive-telegram a", "hive-telegram b", "hive-linear a"], ["hive-linear a"], "", true, false, []],
];
for (const [what, item, entries, left, stderr, linear, admin, apiKeys] of REMOVALS) {
  test(`keys.ts removes ${what}, or says why not, and passes on nothing of what was deleted`, (t) => {
    const keychain = keychainOf(t, entries);
    assert.deepEqual(runScript("keys.ts", "remove", item), { code: stderr === "" ? 0 : 1, stdout: "", stderr });
    assert.deepEqual(keychain.left(), left);
    const telegram = { set: left.some((entry) => entry.startsWith("hive-telegram ")) };
    assert.deepEqual(JSON.parse(runScript("keys.ts").stdout), { linear: { set: linear }, admin: { set: admin }, environment: false, apiKeys, telegram, paired: null, hive: CLI });
  });
}

for (const args of [["remove", API_KEY], ["remove"], [API_KEY], ["remove", "hive-anthropic/"], ["remove", "hive-anthropic/a/b"], ["remove", "hive-anthropic/default"], ["remove", `hive-anthropic/${API_KEY} x`]]) {
  test(`keys.ts asks the keychain nothing, and doesn't repeat what it was given, when that is ${args.join(" ")}`, (t) => {
    const keychain = keychainOf(t, ["hive-linear a"]);
    const { code, stdout, stderr } = runScript("keys.ts", ...args);
    assert.deepEqual([code, stdout, keychain.asked()], [1, "", ""]);
    assert.match(stderr, /^keys\.ts can only .*hive-linear, hive-anthropic-admin, hive-telegram, hive-anthropic or hive-anthropic\/<name>\.\n$/);
    assert.ok(!stderr.includes(API_KEY));
  });
}

for (const [file, mode] of [[null, "subscription"], ["subscription\n", "subscription"], ["api\n", "api"]] as const) {
  test(`the panel's script gives ${mode} when ~/.hive/billing ${file === null ? "isn't there" : `has ${file.trim()}`}`, (t) => {
    setBilling(t, file);
    assert.deepEqual(run(), BILLED(mode));
  });
}

/** Puts stand-ins in the tests' home folder for the files that Claude Code keeps its own sign-in in, until the test ends. Gives back what checks that they are still the same, with nothing else in ~/.claude, and nothing else in the home folder whose name starts with .claude. */
function ownSignIn(t: TestContext): () => void {
  const home = process.env.HOME!;
  const folder = path.join(home, ".claude");
  const files = [[path.join(folder, ".credentials.json"), '{"claudeAiOauth":"my own"}'], [path.join(home, ".claude.json"), '{"oauthAccount":"my own"}']] as const;
  t.after(() => [folder, files[1][0]].forEach((made) => rmSync(made, { recursive: true, force: true })));
  mkdirSync(folder);
  for (const [file, text] of files) writeFileSync(file, text);
  return () => {
    for (const [file, text] of files) assert.equal(readFileSync(file, "utf8"), text, `${file} is claude's own, and stays as it was`);
    assert.deepEqual(readdirSync(folder), [".credentials.json"]);
    assert.deepEqual(readdirSync(home).filter((name) => name.startsWith(".claude")).sort(), [".claude", ".claude.json"]);
  };
}

test("what the panel's script sets is what hive's next agent is billed to, also with no ~/.hive before", async (t) => {
  const sameSignIn = ownSignIn(t);
  fakeKeychain(t, API_KEY);
  rmSync(HIVE, { recursive: true, force: true });
  t.after(() => rmSync(FILE, { force: true }));
  for (const [mode, key] of [["api", API_KEY], ["subscription", null]] as const) {
    assert.deepEqual(run(mode), BILLED(mode));
    assert.equal(readFileSync(FILE, "utf8"), `${mode}\n`);
    assert.equal((await whoPays()).key, key);
    sameSignIn();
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

const IDLE_FILE = path.join(HIVE, "dispatcher", "rent-idle");
const IDLE_UNKNOWN = FAILED(`${IDLE_FILE} has no idle time that hive knows. Set one with hive rent idle <time>, as in hive rent idle 1m.`);
const FIGURES_FILE = path.join(HIVE, "dispatcher", "rent-figures.json");
const SHARDS_FILE = path.join(HIVE, "dispatcher", "rent-shards");
/** What rent-figures.json, rent-idle and, where it matters, rent-shards in ~/.hive/dispatcher have, or null for one that isn't there, or "a folder" in its place. */
type RentFiles = [figures: string | null, idle: string | null, shards?: string | null];
/** Each row is what those files have, what the panel's script for the levels' figures answers, and when it is given a figure to save or to put back, that and what the files then have. */
const FIGURE_RUNS: [what: string, files: RentFiles, answer: object, args?: string[], after?: RentFiles][] = [
  ["gives hive's defaults when none was set", [null, null], LEVELS_AT()],
  ["marks each figure that was set, also one that was to its default", ['{"low":{"wait":3,"idle":5,"burst":4},"moderate":{"most":10,"burst":"never"},"aggressive":{"wait":0,"spares":2},"max":{"most":20}}', null], LEVELS_AT(SOME_SET)],
  ["marks the time of rent-idle at each level that has none of its own", ['{"low":{"idle":5}}', "7\n"], LEVELS_AT({ low: { idle: "5" }, moderate: { idle: "7" }, aggressive: { idle: "7" } })],
  ["says why rent-figures.json can't be used, with a sign for each control character", ['{"\\u001b[2Jlow":{"idle":5}}', null], FAILED(`${FIGURES_FILE} can't be used, since it has ␛[2Jlow, and only low, moderate, aggressive, max and off have figures that can be set. Put it right, or remove it for hive's own figures.`)],
  ["says why rent-figures.json can't be read", ["a folder", null], FAILED(`The figures of the rent levels can't be read from ${FIGURES_FILE}: EISDIR: illegal operation on a directory, read`)],
  ["says why rent-idle can't be understood", [null, "soon\n"], IDLE_UNKNOWN],
  ["says why rent-idle can't be read", [null, "a folder"], FAILED(`The idle time can't be read from ${IDLE_FILE}: EISDIR: illegal operation on a directory, read`)],
  ["saves 3 as low's wait", [null, null], LEVELS_AT({ low: { wait: "3" } }), ["low", "wait", "3"], ['{"low":{"wait":3}}\n', null]],
  ["saves 3m as low's wait, beside the figures that were set", ['{"low":{"idle":5},"max":{"most":20}}', null], LEVELS_AT({ low: { idle: "5", wait: "3" }, max: { most: "20" } }), ["low", "wait", "3m"], ['{"low":{"idle":5,"wait":3},"max":{"most":20}}\n', null]],
  ["saves never as moderate's burst", [null, null], LEVELS_AT({ moderate: { burst: "never" } }), ["moderate", "burst", "never"], ['{"moderate":{"burst":"never"}}\n', null]],
  ["saves 20 as max's most", [null, null], LEVELS_AT({ max: { most: "20" } }), ["max", "most", "20"], ['{"max":{"most":20}}\n', null]],
  ...([
    ["61 as low's wait", ["low", "wait", "61"], WAIT_REFUSED],
    ["nothing as low's wait", ["low", "wait", ""], WAIT_REFUSED],
    ["5 as low's spares", ["low", "spares", "5"], SPARES_REFUSED],
  ] as const).map(([what, args, why]): (typeof FIGURE_RUNS)[number] => [`refuses ${what}, and says why beside the figures that hold`, ['{"moderate":{"most":10}}', "7\n"], LEVELS_AT({ low: { idle: "7" }, moderate: { idle: "7", most: "10" }, aggressive: { idle: "7" } }, why), [...args]]),
  ["saves no figure while rent-figures.json isn't JSON, and says so", ["{", null], FAILED(`${FIGURES_FILE} can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.`), ["low", "wait", "3"]],
  ["saves no figure while rent-idle can't be understood, and says so", [null, "soon\n"], IDLE_UNKNOWN, ["low", "idle", "5"]],
  ["puts no figure back while rent-figures.json isn't JSON, and says so", ["{", null], FAILED(`${FIGURES_FILE} can't be used, since it isn't JSON. Put it right, or remove it for hive's own figures.`), ["--reset", "low", "wait"]],
  ["puts no figure back while rent-idle can't be understood, and says so", ['{"low":{"wait":3}}', "soon\n"], IDLE_UNKNOWN, ["--reset", "low", "wait"]],
  ["puts low's wait back alone", ['{"low":{"wait":3,"idle":5},"moderate":{"wait":7}}', null], LEVELS_AT({ low: { idle: "5" }, moderate: { wait: "7" } }), ["--reset", "low", "wait"], ['{"low":{"idle":5},"moderate":{"wait":7}}\n', null]],
  ["puts low's idle back, and leaves moderate and aggressive the time of rent-idle", [null, "7\n"], LEVELS_AT({ moderate: { idle: "7" }, aggressive: { idle: "7" } }), ["--reset", "low", "idle"], ['{"moderate":{"idle":7},"aggressive":{"idle":7}}\n', null]],
  ["refuses to put back a most that has no room for the spares that are set, and says why beside the figures that hold", ['{"low":{"most":10,"spares":8}}', null], LEVELS_AT({ low: { most: "10", spares: "8" } }, `${FIGURES_FILE} can't be saved so, since it has 8 as spares at low, which takes a whole number from 0 to 4 while its most is 5. Nothing was changed.`), ["--reset", "low", "most"]],
  ["leaves out the shards that are set, for which the table has no column, also at off", ['{"low":{"wait":3,"shards":4},"off":{"shards":"off"}}', null], LEVELS_AT({ low: { wait: "3" } })],
  ["leaves out the shards of the older rent-shards, and takes them over for each level when it saves 20 as max's most", ['{"low":{"shards":4}}', null, "8\n"], LEVELS_AT({ max: { most: "20" } }), ["max", "most", "20"], ['{"low":{"shards":4},"moderate":{"shards":8},"aggressive":{"shards":8},"max":{"shards":8,"most":20},"off":{"shards":8}}\n', null, null]],
  ["says why the older rent-shards can't be understood", [null, null, "soon\n"], FAILED(`${SHARDS_FILE} has no shards that hive knows. Put a whole number from 2 to 32, auto or off on its last line, or remove it for auto at each level where none is set.`)],
];
/** Has those files be so until the test has ended, and gives back what says how they are. */
function putFigures(t: TestContext, files: RentFiles): () => (string | null)[] {
  t.after(() => rmSync(path.dirname(IDLE_FILE), { recursive: true, force: true }));
  mkdirSync(path.dirname(IDLE_FILE), { recursive: true });
  const at = [FIGURES_FILE, IDLE_FILE, SHARDS_FILE].slice(0, files.length);
  for (const [i, file] of files.entries()) {
    if (file === "a folder") mkdirSync(at[i]!);
    else if (typeof file === "string") writeFileSync(at[i]!, file);
  }
  return () => at.map((file) => (!existsSync(file) ? null : statSync(file).isDirectory() ? "a folder" : readFileSync(file, "utf8")));
}
for (const [what, files, answer, args = [], after = files] of FIGURE_RUNS) {
  test(`the panel's script for the levels' figures ${what}`, (t) => {
    const now = putFigures(t, files);
    assert.deepEqual(runScript("rent-figures.ts", ...args), answer);
    assert.deepEqual(now(), after);
  });
}

test("the panel's script for the levels' figures says why a figure can't be saved, beside those that hold, when rent-figures.json can't be written", (t) => {
  const files: RentFiles = ['{"low":{"idle":5}}', null];
  const now = putFigures(t, files);
  mkdirSync(`${FIGURES_FILE}.new`); // Where it is written before it takes the file's place.
  assert.deepEqual(runScript("rent-figures.ts", "low", "wait", "3"), LEVELS_AT({ low: { idle: "5" } }, `The figures of the rent levels can't be saved to ${FIGURES_FILE}: EISDIR: illegal operation on a directory, open '${FIGURES_FILE}.new'`));
  assert.deepEqual(now(), files);
});

const NOTIFY_FILE = path.join(HIVE, "notify");
/** Each row is what ~/.hive/notify has before, or null when it isn't there, what the panel's script is given, what it answers, and what the file then has. */
const NOTIFY_RUNS: [what: string, file: string | null, args: string[], answer: object, after: string | null][] = [
  ["reads the defaults when there is no file", null, [], SWITCHED(DEFAULT_ON), null],
  ["switches Started on from the defaults", null, ["on", "started"], SWITCHED(["started", ...DEFAULT_ON]), "started\nneeds-human\nfailed\nwaiting-on-you\nlimit-wait\ncant-rent\ncant-start\n"],
  ["switches Can't rent off from the defaults", null, ["off", "cant-rent"], SWITCHED(["needs-human", "failed", "waiting-on-you", "limit-wait", "cant-start"]), "needs-human\nfailed\nwaiting-on-you\nlimit-wait\ncant-start\n"],
  ["switches Failed off", "failed\nstarted\n",["off", "failed"], SWITCHED(["started"]), "started\n"],
  ["says why a broken file can't be followed", "sarted\n", [], SWITCHED(DEFAULT_ON, `${NOTIFY_FILE} has a line that names no event: "sarted", so the notifier sends the defaults: needs-human, failed, waiting-on-you, limit-wait, cant-rent, cant-start. Put there the events to send, one on each line, from: started, needs-human, failed, pr-opened, waiting-on-you, limit-wait, cant-rent, cant-start, merged, routine-ended.`), "sarted\n"],
  ["saves a broken file as the defaults with the switch", "sarted\n", ["on", "started"], SWITCHED(["started", ...DEFAULT_ON]), "started\nneeds-human\nfailed\nwaiting-on-you\nlimit-wait\ncant-rent\ncant-start\n"],
  ["refuses what is no event, without repeating it", "failed\n", ["on", API_KEY], { code: 1, stdout: "", stderr: "Only an event can be switched: started, needs-human, failed, pr-opened, waiting-on-you, limit-wait, cant-rent, cant-start, merged, routine-ended.\n" }, "failed\n"],
  ["refuses what is neither on nor off", "failed\n", [API_KEY, "started"], { code: 1, stdout: "", stderr: "An event can only be switched on or off.\n" }, "failed\n"],
];
for (const [what, file, args, answer, after] of NOTIFY_RUNS) {
  test(`the panel's script for the notifier's events ${what}`, (t) => {
    rmSync(NOTIFY_FILE, { force: true });
    t.after(() => rmSync(NOTIFY_FILE, { force: true }));
    if (file !== null) {
      mkdirSync(HIVE, { recursive: true });
      writeFileSync(NOTIFY_FILE, file);
    }
    assert.deepEqual(runScript("notify.ts", ...args), answer);
    assert.equal(existsSync(NOTIFY_FILE) ? readFileSync(NOTIFY_FILE, "utf8") : null, after);
  });
}

const runAccount = (...args: string[]) => runScript("account.ts", ...args);
const ACCOUNT_FILE = path.join(HIVE, "account");

test("the account that the panel's script sets is the one that hive's next agent works on, and the default needs no ~/.hive", async (t) => {
  const sameSignIn = ownSignIn(t);
  rmSync(HIVE, { recursive: true, force: true });
  assert.deepEqual(runAccount("--default"), ON(null));
  sameSignIn();
  const folders = setAccount(t, null, "second", "--default");
  // So that a copy of that account's sign-in over your own would show.
  for (const file of [".credentials.json", ".claude.json"]) writeFileSync(path.join(folders, "second", file), '{"signedInTo":"second"}');
  for (const [args, name] of [[["--folder", "second"], "second"], [["--folder", "--default"], "--default"], [["--default"], null]] as const) {
    assert.deepEqual(runAccount(...args), ON(name));
    assert.deepEqual(runAccount(), ON(name), "it says the same when it only reads");
    assert.equal(existsSync(ACCOUNT_FILE) ? readFileSync(ACCOUNT_FILE, "utf8") : null, name && `${name}\n`);
    assert.equal((await whoPays()).folder, name && path.join(folders, name));
    sameSignIn();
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

const runApiKey = (...args: string[]) => runScript("api-key.ts", ...args);
const API_KEY_FILE = path.join(HIVE, "api-key");
const DEFAULT_KEY = "sk-ant-default";

test("the API key that the panel's script picks is the one that hive's next agent is billed to, and it asks the keychain for no key", async (t) => {
  const asked = fakeKeychain(t, { "hive-anthropic": DEFAULT_KEY, "hive-anthropic/work": API_KEY });
  setBilling(t, "api");
  setApiKey(t, null);
  rmSync(API_KEY_FILE, { force: true });
  assert.deepEqual(runApiKey(), PAYS("default"), "with no file");
  for (const [name, key] of [["work", API_KEY], ["default", DEFAULT_KEY]] as const) {
    assert.deepEqual(runApiKey("--name", name), PAYS(name));
    assert.deepEqual(runApiKey(), PAYS(name), "it says the same when it only reads");
    assert.equal(readFileSync(API_KEY_FILE, "utf8"), `${name}\n`);
    const before = asked().length;
    assert.equal((await whoPays()).key, key);
    assert.ok(asked().slice(before).every((line) => line.endsWith(" -w")), "only the agent's start asks for the key");
  }
  assert.ok(asked().filter((line) => !line.endsWith(" -w")).length > 0);
});

/** Each row is what is wrong, what ~/.hive/api-key has, or null when it is a folder, what the script is given, and what it says. */
const API_KEY_REFUSED: [what: string, has: string | null, args: string[], says: RegExp][] = [
  ["the name to pick is a path", "work\n", ["--name", "../x"], /^The API key isn't changed, since what was given can't be the name of one/],
  ["the name to pick has a space, as a key could", "work\n", ["--name", `${API_KEY} x`], /^The API key isn't changed/],
  ["the name to pick is empty", "work\n", ["--name", ""], /^The API key isn't changed/],
  ["no name is given", "work\n", ["--name"], /--name <name>/],
  ["it is given something else", "work\n", [API_KEY], /--name <name>/],
  ["the file has a key", `${API_KEY} x\n`, [], /\.hive\/api-key has something other than the name of a key/],
  ["the file can't be read", null, [], /can't be read from \/.*\.hive\/api-key: EISDIR/],
  ["the file can't be saved", null, ["--name", "work"], /can't be saved in \/.*\.hive\/api-key: /],
];
for (const [what, has, args, says] of API_KEY_REFUSED) {
  test(`when ${what}, the panel's script for the API key says so, and the file stays as it was`, (t) => {
    const asked = fakeKeychain(t, { "hive-anthropic/work": API_KEY });
    setApiKey(t, has);
    if (has === null) mkdirSync(API_KEY_FILE);
    const { code, stdout, stderr } = runApiKey(...args);
    assert.deepEqual([code, stdout], [1, ""]);
    assert.match(stderr, says);
    assert.doesNotMatch(stderr, /^ +at /m, "no stack trace");
    assert.ok(!stderr.includes(API_KEY), "what it was given isn't passed on");
    assert.deepEqual(asked(), []);
    if (has === null) assert.ok(statSync(API_KEY_FILE).isDirectory());
    else assert.equal(readFileSync(API_KEY_FILE, "utf8"), has);
  });
}

/** Each row is how `security` ends when it is asked for the item of the key that is picked, and whether the panel's script then says that the key is missing. */
const KEY_ITEMS: [what: string, end: string, missing: boolean][] = [
  ["there", `echo '${API_KEY}'`, false],
  ["missing", MISSING, true],
  ["locked", LOCKED, false], // It can't tell, and the agent that starts says why.
];
for (const [what, end, missing] of KEY_ITEMS) {
  test(`when the item of the API key that is picked is ${what}, the panel's script says ${missing ? "" : "not "}that it is missing, and none of the key`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    setEnv(t, "PATH", folder); // Nothing else is on it, so that the real one can't be asked.
    writeFileSync(path.join(folder, "security"), `#!/bin/sh\ncase "$*" in\n"find-generic-password -s hive-anthropic/work") ${end};;\n*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
    setApiKey(t, "work\n");
    assert.deepEqual(runApiKey(), PAYS("work", missing));
  });
}

/** Puts a folder where the file is to be. */
function folder(t: TestContext): void {
  setBilling(t, null);
  mkdirSync(FILE);
}

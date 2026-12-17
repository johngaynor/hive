import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { keyToBill } from "../src/billing.ts";
import { API_KEY, KEY, fakeKeychain, setBilling, setEnv } from "./fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

/** What keys.ts answers. With nothing said, there is no key anywhere. */
const KEYS = (more: object = {}) => ({ code: 0, stdout: `${JSON.stringify({ linear: { set: false }, anthropic: { set: false }, environment: false, ...more })}\n`, stderr: "" });

/** Opens the dialog, which then waits for the billing to be read. `opened` is the `cx` it was made with. What keys.ts is asked is kept out of `world`, and it has answered `keys`, or waits for `answerKeys` when that is null. */
async function open(more: object = {}, keys: object | null = KEYS()) {
  newWorld(more);
  fakeHerdr();
  const { Settings } = await import("../herdr/mods/hive/settings.js");
  const opened = context();
  const settings = new Settings(opened);
  opened.open = false;
  const [asked] = world.asked.splice(1, 1);
  assert.deepEqual(asked?.slice(0, 2), ["node", ["/home/herdr/mods/hive/keys.ts"]]);
  const [answerKeys] = world.reads.splice(1, 1);
  if (keys !== null) answerKeys(keys);
  return { settings, opened, answerKeys };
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
    assert.equal(opened.later.notified, 2, "the dialog is drawn again after each of its two reads");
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

const SET = (name: string) => [`The ${name} key is set in the macOS keychain.`, "muted"];
const UNSET = (name: string) => [`No ${name} key is set in the macOS keychain.`, "muted"];
const UNKNOWN = (name: string, why: string) => [`hive can't tell whether the ${name} key is in the macOS keychain: ${why}`, "ansi1"];
const FIRST = ["LINEAR_API_KEY is set in the environment that Herdr runs programs with, and goes before the keychain's key.", "muted"];

/** What is said of a key, each with its colour, and the button, from the top. */
type Lines = (string | string[])[];

/** Each row is whether a space is open, what keys.ts answers, and what is then shown of Linear's key and of Anthropic's. */
const KEY_LINES: [what: string, space: boolean, answer: object, linear: Lines, anthropic: Lines][] = [
  ["only Linear's is set", true, KEYS({ linear: { set: true } }), [SET("Linear"), "Remove"], [UNSET("Anthropic")]],
  ["only Anthropic's is set, with no space open", false, KEYS({ anthropic: { set: true } }), [UNSET("Linear")], [SET("Anthropic"), "Remove"]],
  ["LINEAR_API_KEY is set too, with no space open", false, KEYS({ linear: { set: true }, environment: true }), [SET("Linear"), "Remove", FIRST], [UNSET("Anthropic")]],
  ["only Linear's can't be read, and LINEAR_API_KEY is set", true, KEYS({ linear: { problem: "It is locked." }, environment: true }), [UNKNOWN("Linear", "It is locked."), FIRST], [UNSET("Anthropic")]],
  ["keys.ts fails", true, FAILED("no"), [UNKNOWN("Linear", "no")], [UNKNOWN("Anthropic", "no")]],
];
for (const [what, space, answer, linear, anthropic] of KEY_LINES) {
  test(`the Linear and the Claude section each say how their key stands when ${what}`, async () => {
    const { settings, opened, answerKeys } = await open(space ? {} : { spaces: [] }, null);
    /** The headings, the controls, and what is said of the keys, from the top. */
    const shown = () =>
      read(settings.draw(THEME)).texts
        .filter(({ text }) => ["Linear", "Linear team", "Set", "Claude", "Billing", "Subscription", "API", "Remove"].includes(text) || /the macOS keychain|LINEAR_API_KEY/.test(text))
        .map(({ text, color }) => (/ /.test(text) && text !== "Linear team" ? [text, color] : text));
    const laidOut = (linear: Lines, anthropic: Lines) => ["Linear", "Linear team", ...(space ? ["Set"] : []), ...linear, "Claude", "Billing", "Subscription", "API", ...anthropic];
    const reading = (name: string) => [[`Looking for the ${name} key in the macOS keychain…`, "muted"]];
    assert.deepEqual(shown(), laidOut(reading("Linear"), reading("Anthropic")));

    answerKeys(answer);
    await setImmediate(); // The billing isn't read yet, which the keys don't wait for.
    assert.deepEqual(shown(), laidOut(linear, anthropic));
    assert.equal(opened.later.notified, 1);
  });
}

/** The dialog's keys: what is said of them, each with its colour, how opaque each Remove button is, and a click on one as it is drawn now. */
function removal(settings: any) {
  const { texts, ids } = read(settings.draw(THEME));
  return {
    said: texts.filter(({ text }) => /the macOS keychain|^Removing/.test(text)).map(({ text, color }) => [text, color]),
    opacity: Object.fromEntries(["linear", "anthropic"].flatMap((key) => (ids.has(`settings-remove-${key}`) ? [[key, ids.get(`settings-remove-${key}`).alpha]] : []))),
    click: (key: string) => {
      const cx = context();
      ids.get(`settings-remove-${key}`).click({}, cx);
      cx.open = false;
      return cx;
    },
  };
}

const KEYS_SCRIPT = "/home/herdr/mods/hive/keys.ts";
const BOTH_SET = KEYS({ linear: { set: true }, anthropic: { set: true } });
const DONE = { code: 0, stdout: "", stderr: "" };

for (const [key, item, removing, left] of [
  ["linear", "hive-linear", [SET("Linear"), ["Removing the Linear key…", "muted"], SET("Anthropic")], [UNSET("Linear"), SET("Anthropic")]],
  ["anthropic", "hive-anthropic", [SET("Linear"), SET("Anthropic"), ["Removing the Anthropic key…", "muted"]], [SET("Linear"), UNSET("Anthropic")]],
] as const) {
  test(`Remove beside the ${key} key has ${item} removed, and the dialog then says that it isn't set, and that the other still is`, async () => {
    const { settings, opened } = await open({}, BOTH_SET);
    world.reads.shift()(BILLED("subscription"));
    await Promise.all(opened.spawned);
    world.asked = [];
    const other = key === "linear" ? "anthropic" : "linear";

    const before = removal(settings);
    assert.deepEqual(before.opacity, { linear: 1, anthropic: 1 });
    const { spawned, notified, later } = before.click(key);
    before.click(key); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.asked.map((asked: unknown[]) => asked.slice(0, 2)), [["node", [KEYS_SCRIPT, "remove", item]]]);
    assert.equal(notified, 1);
    assert.deepEqual(removal(settings).said, removing, "it is set until it is removed");
    assert.deepEqual(removal(settings).opacity, { [key]: 0.5, [other]: 1 });

    world.reads.shift()(DONE);
    await Promise.all(spawned);
    assert.deepEqual(removal(settings).said, left);
    assert.deepEqual(removal(settings).opacity, { [other]: 1 });
    assert.equal(later.notified, 1);
  });
}

const REFUSAL = ["hive can't remove the Linear key from the macOS keychain: It is locked.", "ansi1"];

/** Each row is what keys.ts answers to the read after a removal that failed, what is then said, and the buttons there are. */
const AFTER_REFUSAL: [what: string, answer: object, said: string[][], opacity: object][] = [
  ["the key is still set", BOTH_SET, [SET("Linear"), REFUSAL, SET("Anthropic")], { linear: 1, anthropic: 1 }],
  ["the read after it fails too", FAILED("no"), [UNKNOWN("Linear", "no"), REFUSAL, SET("Anthropic")], { anthropic: 1 }],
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

/** Each row is what `security` does for Linear's item and for Anthropic's, or null when there is none, what LINEAR_API_KEY is, and what keys.ts prints. */
const KEYCHAINS: [what: string, security: [linear: string, anthropic: string] | null, set: string | undefined, prints: object][] = [
  ["only Linear's key is there", [THERE, MISSING], undefined, { linear: { set: true }, anthropic: { set: false }, environment: false }],
  ["only Anthropic's key is there, and LINEAR_API_KEY is blank", [MISSING, THERE], " ", { linear: { set: false }, anthropic: { set: true }, environment: false }],
  ["neither key is there, and LINEAR_API_KEY is set", [MISSING, MISSING], KEY, { linear: { set: false }, anthropic: { set: false }, environment: true }],
  ["only Linear's item can't be read", [LOCKED, THERE], undefined, { linear: { problem: "security: User interaction is not allowed." }, anthropic: { set: true }, environment: false }],
  ["security fails and says nothing", ["exit 1", MISSING], undefined, { linear: { problem: "security ended with 1" }, anthropic: { set: false }, environment: false }],
  ["there is no security, and LINEAR_API_KEY is set", null, KEY, { linear: NO_SECURITY, anthropic: NO_SECURITY, environment: true }],
];
for (const [what, security, set, prints] of KEYCHAINS) {
  test(`keys.ts says which keys there are, and none of any key, when ${what}`, (t) => {
    const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(folder, { recursive: true }));
    setEnv(t, "PATH", folder); // Nothing else is on it, so that the real one can't be asked.
    setEnv(t, "LINEAR_API_KEY", set);
    if (security !== null) {
      const items = ["hive-linear", "hive-anthropic"].map((item, i) => `"find-generic-password -s ${item}") ${security[i]};;`);
      writeFileSync(path.join(folder, "security"), `#!/bin/sh\ncase "$*" in\n${items.join("\n")}\n*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
    }
    const { code, stdout, stderr } = runScript("keys.ts");
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    for (const key of [API_KEY, KEY]) assert.ok(!stdout.includes(key));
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
const REMOVALS: [what: string, item: string, entries: string[], left: string[], stderr: string, linear: boolean, anthropic: boolean][] = [
  ["Linear's key, under two accounts", "hive-linear", ["hive-linear a", "hive-linear b", "hive-anthropic a"], ["hive-anthropic a"], "", false, true],
  ["Anthropic's key, under two accounts", "hive-anthropic", ["hive-anthropic a", "hive-anthropic b", "hive-linear a"], ["hive-linear a"], "", true, false],
  ["a key that has gone meanwhile", "hive-linear", ["hive-anthropic a"], ["hive-anthropic a"], "", false, true],
  ["a key whose second entry can't be deleted", "hive-linear", ["hive-linear a", "hive-linear locked"], ["hive-linear locked"], "security: User interaction is not allowed.\n", true, false],
];
for (const [what, item, entries, left, stderr, linear, anthropic] of REMOVALS) {
  test(`keys.ts removes ${what}, or says why not, and passes on nothing of what was deleted`, (t) => {
    const keychain = keychainOf(t, entries);
    assert.deepEqual(runScript("keys.ts", "remove", item), { code: stderr === "" ? 0 : 1, stdout: "", stderr });
    assert.deepEqual(keychain.left(), left);
    assert.deepEqual(JSON.parse(runScript("keys.ts").stdout), { linear: { set: linear }, anthropic: { set: anthropic }, environment: false });
  });
}

for (const args of [["remove", API_KEY], ["remove"], [API_KEY]]) {
  test(`keys.ts asks the keychain nothing, and doesn't repeat what it was given, when that is ${args.join(" ")}`, (t) => {
    const keychain = keychainOf(t, ["hive-linear a"]);
    const { code, stdout, stderr } = runScript("keys.ts", ...args);
    assert.deepEqual([code, stdout, keychain.asked()], [1, "", ""]);
    assert.match(stderr, /^keys\.ts can only .*hive-linear or hive-anthropic.*\n$/);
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
    assert.equal(await keyToBill(), key);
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

/** Puts a folder where the file is to be. */
function folder(t: TestContext): void {
  setBilling(t, null);
  mkdirSync(FILE);
}

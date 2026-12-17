import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { keyToBill } from "../src/billing.ts";
import { API_KEY, fakeKeychain, setBilling } from "./fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read, world } from "./fake-herdr.ts";

/** Opens the dialog, which then waits for the billing to be read. `opened` is the `cx` it was made with. */
async function open(more: object = {}) {
  newWorld(more);
  fakeHerdr();
  const { Settings } = await import("../herdr/mods/hive/settings.js");
  const opened = context();
  const settings = new Settings(opened);
  opened.open = false;
  return { settings, opened };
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
    assert.ok(opened.later.notified > 0);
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

const HIVE = path.join(process.env.HOME!, ".hive");
const FILE = path.join(HIVE, "billing");

/** Runs the real billing.ts, in the home folder that fake-claude.ts made for the tests. */
function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/billing.ts"), ...args], { encoding: "utf8" });
  return { code: status, stdout, stderr };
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

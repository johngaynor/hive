// Starts hive: none
// The Dev tile of the layout hive-v3, drawn as main.js draws it for the layout, from what
// the block at the left of the head row shares, and what its buttons have Herdr do.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const API = "/code/api";
/** The dev instances of a repo, by their names, as the panel reads them. */
const repoOf = (names: (string | null)[], more: object = {}) => ({ repo: null, folder: API, instances: names.map((name) => ({ name, url: null })), problem: null, ...more });
const READ = "hive-seen";

/** Of the processes that idle.ts was asked about, those that are idle shells, those that are shells, idle or not, and those that have ended. */
interface Says { idle?: number[]; shells?: number[]; ended?: number[] }
/** What idle.ts then gives. */
const told = ({ idle = [], shells = idle, ended = [] }: Says) => ({ code: 0, stdout: JSON.stringify({ idle, bare: [], shells, gone: [], ended }), stderr: "" });

/** The tile, with `seen` as what the panel last read in the space that is active, and what else Herdr keeps. */
async function tile(seen: object, kept: object = {}) {
  fakeHerdr();
  newWorld({ props: { part: "dev" }, kept: { ...kept, [READ]: { space: "s1", ...seen } } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const view: any = new Hive();
  const cx = context();
  view.init({}, cx);
  const draw = () => read(view.render(context()));
  const press = (i: number, drawn = draw()) => {
    const cx = context();
    drawn.ids.get(`dev-tile-press-${i}`).click({}, cx);
    cx.open = false;
    return cx;
  };
  return {
    made: cx,
    draw,
    press,
    /** Each row: its texts, with the button last, in brackets when it takes no click. */
    rows: ({ ids } = draw()) => {
      const rows: string[][] = [];
      for (let i = 0; ids.has(`dev-tile-row-${i}`); i++) {
        const texts = read(ids.get(`dev-tile-row-${i}`)).texts.map(({ text }) => text);
        const button = texts.pop()!;
        rows.push([...texts, "click" in ids.get(`dev-tile-press-${i}`) ? button : `(${button})`]);
      }
      return rows;
    },
    /** Has the tile look at what it started, as it does every 5 seconds, with what idle.ts then says: which pids are idle shells and which have ended, or null when it fails. Gives the pids that it was asked about, or null when it wasn't asked. */
    look: async (says: Says | null = {}) => {
      const before = world.asked.length;
      const later = context();
      cx.timers[0].tick(later);
      let pids: number[] | null = null;
      if (world.asked.length > before) {
        const [, [file, given]] = world.asked.at(-1);
        assert.equal(file, "/home/herdr/mods/hive/idle.ts");
        pids = JSON.parse(given).pids;
        world.reads.pop()(says === null ? { code: 1, stdout: "", stderr: "no" } : told(says));
      }
      await Promise.all(later.spawned);
      return pids;
    },
  };
}

/** Has Herdr have these tabs in the space s1, each with one terminal and the process in front there, or null when Herdr doesn't know it. */
function tabs(...all: { id: string; name: string; cwd?: string; pid: number | null }[]) {
  world.tabs = all.map(({ id, name }) => ({ id, name, active: false }));
  world.panes = all.map(({ id, cwd = API }) => ({ tab: id, terminal: `a-${id}`, cwd }));
  world.terminals = all.map(({ id, pid }) => ({ address: `a-${id}`, ...(pid === null ? {} : { foreground: { pid } }) }));
}

const NONE = "No dev instances. Name them under dev in the repo's hive.yaml.";
const WRONG = "two entries have the name web";
const CANT = (why: string) => `Couldn't read dev in hive.yaml: ${why}`;
type Text = [text: string, color: string];
/** Each row is what the panel read, the rows that the tile then has, and its other texts under the head. */
const STATES: [what: string, seen: object, rows: string[][], says: Text[], kept?: object][] = [
  ["a repo that names three", { dev: [repoOf([null, "web", "api-2"])] }, [["dev", "Start"], ["web", "Start"], ["api-2", "Start"]], []],
  ["a repo that names none", { dev: [repoOf([])] }, [], [[NONE, "dim"]]],
  ["a key that can't be used", { dev: [repoOf([], { problem: WRONG })] }, [], [[CANT(WRONG), "ansi1"]]],
  ["no repo", { dev: null }, [], [["No repo.", "dim"]]],
  ["a space with no repo", { dev: null, noRepo: "The space /s has no repo." }, [], [["No repo.", "dim"]]],
  ["nothing read yet", {}, [], [["Looking…", "dim"]]],
  ["several repos", { dev: [repoOf(["site"], { repo: "api" }), repoOf([], { repo: "docs", folder: "/code/docs" }), repoOf([null], { repo: "w\u001bb", folder: "/code/web" })] }, [["api", "site", "Start"], ["w␛b", "dev", "Start"]], []],
  ["several repos that name none", { dev: [repoOf([], { repo: "api" }), repoOf([], { repo: "web", folder: "/code/web" })] }, [], [[NONE, "dim"]]],
  ["several repos of which two can't be read", { dev: [repoOf(["site"], { repo: "api" }), repoOf([], { repo: "web", problem: WRONG }), repoOf([], { repo: "docs", folder: null, problem: "fatal: no" })] }, [["api", "site", "Start"]], [[CANT(`web: ${WRONG}`), "ansi1"], [CANT("docs: fatal: no"), "ansi1"]]],
  ["a read that failed after one that worked", { dev: [repoOf(["web"])], problem: "node ended with 1" }, [["web", "Start"]], [["Couldn't read the dev instances: node ended with 1", "ansi1"]]],
  ["a first read that failed", { problem: "node ended with 1" }, [], [["Couldn't read the dev instances: node ended with 1", "ansi1"]]],
  ["a space on another computer", { problem: "this space is on another computer", away: true }, [], [["Couldn't read the dev instances: this space is on another computer", "dim"]]],
  ["ALL chosen", { dev: [repoOf(["web"])] }, [["web", "Start"]], [], { "hive-all-spaces": { space: "s1" }, "hive-seen-all": null }],
];
for (const [what, seen, rows, says, kept] of STATES) {
  test(`with ${what}, the Dev tile has ${rows.length} rows${says.length > 0 ? ` and says ${says.map(([text]) => JSON.stringify(text)).join(" and ")}` : ""}`, async () => {
    const it = await tile(seen, kept);
    const drawn = it.draw();
    assert.deepEqual(it.rows(drawn), rows);
    const [head, ...texts] = drawn.texts;
    assert.deepEqual(head, { text: "Dev", color: "foreground" });
    assert.deepEqual(texts.slice(0, texts.length - rows.flat().length).map(({ text, color }) => [text, color]), says);
  });
}

test("a dev instance's row is 21 high, more than four scroll, and a long name or reason is cut, with all of it in its tooltip", async () => {
  const { ids } = (await tile({ dev: [repoOf(["a", "b", "c", "d", "e"], { repo: "api" }), repoOf([], { repo: "web", problem: WRONG })] })).draw();
  assert.deepEqual([ids.get("dev-tile-row-4").high, ids.get("dev-tile-row-4").fixed, ids.get("dev-tile-scroll").scrollsY, ids.get("dev-tile-scroll").leastHigh], [21, true, true, 0]);
  for (const [id, tip] of [["dev-tile-name-4", "e"], ["dev-tile-repo-4", "api"]] as const) assert.deepEqual([ids.get(id).cut, ids.get(id).tip], [true, tip]);
  assert.deepEqual([ids.get("dev-tile-why-0").clips, ids.get("dev-tile-why-0").tip], [true, CANT(`web: ${WRONG}`)]);
  assert.equal((await tile({ dev: null, noRepo: "The space /s has no repo." })).draw().ids.get("dev-tile-none").tip, "The space /s has no repo.");
});

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const mocked = (t: TestContext) => t.mock.timers.enable({ apis: ["Date"], now: NOW });

/** Each row is the instance's place, the tab that a Start opens for it, its command and its folder. */
const STARTED: [i: number, tab: string, argv: string[], folder: string][] = [[0, "dev", ["just", "dev"], API], [1, "dev dev", ["just", "dev", "dev"], API], [2, "dev web", ["just", "dev", "web"], "/code/web"]];
for (const [i, name, argv, folder] of STARTED) {
  test(`a double click on Start opens one tab in the background that runs ${argv.join(" ")} in ${folder}, and dims that button alone, for at most 10 seconds`, async (t) => {
    mocked(t);
    const it = await tile({ dev: [repoOf([null, "dev"], { repo: "api" }), repoOf(["web"], { repo: "web", folder: "/code/web" })] });
    const before = it.draw();
    assert.equal(before.ids.get(`dev-tile-press-${i}`).tip, `Run ${argv.join(" ")} in a tab of its own`);
    const { timers } = it.press(i, before);
    it.press(i, before); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.runs, [["tab.new", { name, space: "s1", folder, argv, focus: false }]]);
    const buttons = () => it.rows().map((row) => row.at(-1));
    assert.deepEqual(buttons(), [0, 1, 2].map((at) => (at === i ? "(Start)" : "Start")));
    t.mock.timers.setTime(NOW + 9_999);
    assert.equal(buttons()[i], "(Start)");
    t.mock.timers.setTime(NOW + 10_000);
    assert.deepEqual(buttons(), ["Start", "Start", "Start"]);
    assert.deepEqual(timers.map(({ ms }: { ms: number }) => ms), [10_000], "the tile is drawn again then");
  });
}

/** The tile of a repo with the instance web, which was started at NOW and runs as process 50 in the tab t2, beside an older tab of the same name. */
async function running(t: TestContext) {
  mocked(t);
  const it = await tile({ dev: [repoOf(["web"])] });
  tabs({ id: "t1", name: "dev web", pid: 40 });
  it.press(0);
  tabs({ id: "t1", name: "dev web", pid: 40 }, { id: "t2", name: "dev web", pid: 50 });
  assert.deepEqual(await it.look(), [50], "and not the tab from before the start");
  assert.deepEqual(it.rows(), [["web", "Stop"]]);
  return it;
}

test("a double click on Stop interrupts the instance's process once and no other, and the button is dimmed until it has ended, or for 20 seconds", async (t) => {
  const it = await running(t);
  t.mock.timers.setTime(NOW + 60_000);
  const before = it.draw();
  assert.equal(before.ids.get("dev-tile-press-0").tip, "Interrupt just dev web, as Ctrl-C does");
  const asked = world.asked.length;
  const { timers, spawned } = it.press(0, before);
  it.press(0, before);
  assert.deepEqual(world.asked.slice(asked), [["node", ["/home/herdr/mods/hive/stop.ts", "50"]]]);
  world.reads.shift()({ code: 0, stdout: "", stderr: "" });
  await Promise.all(spawned);
  await it.look();
  t.mock.timers.setTime(NOW + 79_999);
  assert.deepEqual(it.rows(), [["web", "(Stop)"]]);
  t.mock.timers.setTime(NOW + 80_000);
  assert.deepEqual(it.rows(), [["web", "Stop"]], "it still runs");
  assert.deepEqual(timers.map(({ ms }: { ms: number }) => ms), [20_000], "the tile is drawn again then");
  await it.look({ ended: [50] });
  assert.deepEqual(it.rows(), [["web", "Start"]]);
  assert.equal(await it.look(), null, "nothing is left to look at");
});

test("a Stop right after the Start has the row say Start as soon as the instance has ended", async (t) => {
  const it = await running(t);
  const { spawned } = it.press(0);
  world.reads.shift()({ code: 0, stdout: "", stderr: "" });
  await Promise.all(spawned);
  tabs({ id: "t2", name: "dev web", pid: 51 });
  await it.look({ idle: [51], ended: [50] });
  assert.deepEqual(it.rows(), [["web", "Start"]]);
});

/** Each row is what has become of an instance since the last look, the process that is now in front in its tab, what idle.ts says, the pids that a double click on Stop then interrupts, and the button after it. */
const SINCE: [what: string, front: number | null | undefined, says: Says, stopped: string[], button: string][] = [
  ["has ended and left a shell", 51, { idle: [51], ended: [50] }, [], "Start"],
  ["has ended, and its pid is another process's", 51, { idle: [51] }, [], "Start"],
  ["had its tab closed", undefined, {}, [], "Start"],
  ["still runs behind another process", 52, {}, ["50"], "(Stop)"],
  ["still runs, while Herdr doesn't know the process in front", null, {}, ["50"], "(Stop)"],
];
for (const [what, front, says, stopped, button] of SINCE) {
  test(`a Stop on an instance that ${what} since the last look looks again first, and interrupts ${stopped.length === 0 ? "nothing" : "it once"}`, async (t) => {
    const it = await running(t);
    t.mock.timers.setTime(NOW + 60_000);
    tabs(...(front === undefined ? [] : [{ id: "t2", name: "dev web", pid: front }]));
    const asked = world.asked.length;
    const before = it.draw();
    const { spawned } = it.press(0, before);
    it.press(0, before);
    const now = () => world.asked.slice(asked).map(([, args]: [string, string[]]) => args);
    assert.deepEqual(now().map(([file]: string[]) => file), ["/home/herdr/mods/hive/idle.ts"]);
    assert.deepEqual(it.rows(), [["web", "(Stop)"]]);
    world.reads.pop()(told(says));
    if (stopped.length > 0) {
      for (let i = 0; i < 20 && now().length < 2; i++) await Promise.resolve();
      assert.deepEqual(now().slice(1), [["/home/herdr/mods/hive/stop.ts", ...stopped]]);
      world.reads.pop()({ code: 0, stdout: "", stderr: "" });
    }
    await Promise.all(spawned);
    assert.equal(now().length, 1 + stopped.length);
    assert.deepEqual(it.rows(), [["web", button]]);
  });
}

test("a Stop that couldn't interrupt the instance says why in red in its row, and can be pressed again", async (t) => {
  const it = await running(t);
  const { spawned } = it.press(0);
  world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no\n" });
  await Promise.all(spawned);
  const drawn = it.draw();
  assert.deepEqual(it.rows(drawn), [["web", "Couldn't stop it: no", "Stop"]]);
  assert.equal(drawn.ids.get("dev-tile-failed-0").color, "ansi1");
});

test("a Start that Herdr refuses says why in red in its row, and can be pressed again", async () => {
  const it = await tile({ dev: [repoOf(["web"])] });
  world.answer = () => Promise.reject(new Error("no room"));
  await Promise.all(it.press(0).spawned);
  const drawn = it.draw();
  assert.deepEqual(it.rows(drawn), [["web", "Couldn't open a tab: no room", "Start"]]);
  assert.equal(drawn.ids.get("dev-tile-failed-0").color, "ansi1");
  world.answer = null;
  await Promise.all(it.press(0).spawned);
  assert.deepEqual([world.runs.length, it.rows()], [2, [["web", "(Start)"]]]);
});

/** Each row is what has become of an instance that ran a minute ago: the process in front in its tab, null when Herdr doesn't know it, or undefined when the tab is gone, what idle.ts says, and what its button then says. */
const BECAME: [what: string, front: number | null | undefined, says: Says | null, button: string][] = [
  ["still runs", 50, {}, "Stop"],
  ["runs while Herdr doesn't know the process in front", null, {}, "Stop"],
  ["can't be looked at", 50, null, "Stop"],
  ["has ended and left a shell", 51, { idle: [51], ended: [50] }, "Start"],
  ["has ended, and something else runs in its tab", 52, { ended: [50] }, "Start"],
  ["has ended while Herdr doesn't know the process in front", null, { ended: [50] }, "Start"],
  ["had its pid given to another process, behind a shell, as after a restart", 51, { idle: [51] }, "Start"],
  ["had its tab closed", undefined, {}, "Start"],
];
for (const [what, front, says, button] of BECAME) {
  test(`the row of an instance that ${what} says ${button}`, async (t) => {
    const it = await running(t);
    t.mock.timers.setTime(NOW + 60_000);
    tabs(...(front === undefined ? [] : [{ id: "t2", name: "dev web", pid: front }]));
    await it.look(says);
    assert.deepEqual(it.rows(), [["web", button]]);
  });
}

test("while its shell still comes up, a started instance isn't taken to run, nor to have ended, and a process that the shell ran first doesn't pass for it", async (t) => {
  mocked(t);
  const it = await tile({ dev: [repoOf(["web"])] });
  it.press(0);
  assert.equal(await it.look(), null, "there is no tab yet");
  tabs({ id: "t2", name: "dev web", pid: null });
  assert.equal(await it.look(), null);
  tabs({ id: "t2", name: "dev web", pid: 48 });
  await it.look({ idle: [48] });
  assert.deepEqual(it.rows(), [["web", "(Start)"]]);
  await it.look({ shells: [48] }); // It runs something of its startup files, so it isn't idle.
  assert.deepEqual(it.rows(), [["web", "(Start)"]]);
  tabs({ id: "t2", name: "dev web", pid: 49 });
  await it.look();
  tabs({ id: "t2", name: "dev web", pid: 50 });
  await it.look({ ended: [49] });
  assert.deepEqual(it.rows(), [["web", "Stop"]]);
  t.mock.timers.setTime(NOW + 60_000);
  await it.look();
  assert.deepEqual(it.rows(), [["web", "Stop"]]);
});

test("a started instance that ends at once has Start again after 10 seconds", async (t) => {
  mocked(t);
  const it = await tile({ dev: [repoOf(["web"])] });
  it.press(0);
  tabs({ id: "t2", name: "dev web", pid: 48 });
  t.mock.timers.setTime(NOW + 10_000);
  await it.look({ idle: [48] });
  assert.deepEqual([it.rows(), await it.look()], [[["web", "Start"]], null]);
});

test("the instances with no name of two repos that are started together are told apart by their folders, and only a folder that Herdr gives another name is told by the tab's name alone", async (t) => {
  mocked(t);
  const it = await tile({ dev: [repoOf([null], { repo: "api" }), repoOf([null], { repo: "web", folder: "/code/web" })] });
  it.press(0);
  it.press(1);
  tabs({ id: "t1", name: "dev", cwd: "/code/web", pid: 60 });
  await it.look();
  assert.deepEqual(it.rows().map((row) => row.at(-1)), ["(Start)", "Stop"]);
  tabs({ id: "t1", name: "dev", cwd: "/code/web", pid: 60 }, { id: "t2", name: "dev", cwd: "/private/code/api", pid: 61 });
  await it.look();
  it.press(0);
  assert.deepEqual(world.asked.at(-1), ["node", ["/home/herdr/mods/hive/stop.ts", "61"]]);
});

test("a look that began before a new Start leaves that alone", async (t) => {
  const it = await running(t);
  t.mock.timers.setTime(NOW + 60_000);
  const late = context();
  it.made.timers[0].tick(late); // It waits for idle.ts.
  const begun = world.reads.pop();
  world.kept["hive-dev"] = {};
  it.press(0);
  begun(told({ ended: [50] }));
  await Promise.all(late.spawned);
  assert.deepEqual(it.rows(), [["web", "(Start)"]]);
});

test("just after you go to another space, no button of the Dev tile takes a click, also one that was drawn before", async () => {
  const it = await tile({ dev: [repoOf(["web"])] });
  const before = it.draw();
  world.space = "s2";
  assert.deepEqual(it.rows(), [["web", "(Start)"]]);
  it.press(0, before);
  assert.deepEqual(world.runs, []);
});

test("the tile starts no look when nothing was started, and looks every 5 seconds, also at what was started before it was made", async (t) => {
  const { made } = await tile({ dev: [repoOf(["web"])] });
  assert.deepEqual([made.timers.map(({ ms }: { ms: number }) => ms), world.asked], [[5000], []]);
  await running(t);
  const kept = world.kept["hive-dev"];
  const again = await tile({ dev: [repoOf(["web"])] }, { "hive-dev": kept });
  assert.deepEqual([again.made.spawned.length, again.rows()], [1, [["web", "Stop"]]]);
});

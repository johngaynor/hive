import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { dispatcherLine, dispatcherTip, heightOf, notifierLine, notifierTip, spaceWatch, tipOf, watchLine, whenOf } from "../../herdr/mods/hive/watching.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const API = "/code/api";
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = { since: SINCE };

test("the Services row is 36px high, and 84px in the folded sidebar, where its three icons are one above the other", () => {
  assert.deepEqual([heightOf(false), heightOf(true)], [36, 84]);
});

/** How a dispatcher can stand, and what hovering its icon says in each. */
const UNTIL = "hive test runs the tests at once on this Mac until it runs.";
const UNTIL_NAMED = "hive test runs the tests at once on john-ms-m5m until it runs.";
const DISPATCHER: [what: string, at: object | null, tip: string, name?: string][] = [
  ["is not known yet", null, ""],
  ["is unknown", { problem: "node ended with 1" }, "node ended with 1"],
  ["is off", { running: null }, UNTIL],
  ["is starting", { running: null, starting: true }, UNTIL],
  ["can't be started from here", { running: null, cant: "Open a space." }, `${UNTIL} Open a space.`],
  ["runs in a tab", { running, tab: "t1" }, "Since 14:02"],
  ["runs outside Herdr", { running, tab: null }, "Since 14:02, outside Herdr"],
  ["is off, on a computer with a name", { running: null }, UNTIL_NAMED, "john-ms-m5m"],
  ["is starting, on a computer with a name", { running: null, starting: true }, UNTIL_NAMED, "john-ms-m5m"],
];
for (const [what, at, tip, name] of DISPATCHER) {
  test(`hovering the icon says "${tip}" while the dispatcher ${what}`, () => assert.equal(dispatcherTip(at, name), tip));
}

/** How a notifier can stand, and what hovering its icon says in each. */
const UNREAD = "The bot's chats are read by nothing until it runs.";
const NOTIFIER: [what: string, at: object | null, tip: string][] = [
  ["is not known yet", null, ""],
  ["is unknown", { problem: "EISDIR: illegal operation on a directory, read" }, "EISDIR: illegal operation on a directory, read"],
  ["is off", { running: null }, UNREAD],
  ["is starting", { running: null, starting: true }, UNREAD],
  ["can't be started from here", { running: null, cant: "Open a space." }, `${UNREAD} Open a space.`],
  ["runs in a tab", { running, tab: "t1" }, "Since 14:02"],
  ["runs outside Herdr", { running, tab: null }, "Since 14:02, outside Herdr"],
];
for (const [what, at, tip] of NOTIFIER) {
  test(`hovering the icon says "${tip}" while the notifier ${what}`, () => assert.equal(notifierTip(at), tip));
}

/** What cards.ts says of the folder of a space that can't be used. */
const NO_REPO = `The space /s has no repo.\nTo add one, link to the repo's main folder:\n  ln -s "<repo's main folder>" "/s/repos/"`;

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const PID = { pid: 7, since: SINCE };
const KEY = `7 ${SINCE}`;
const runs = (looked: number | null) => ({ repo: API, watch: { running: PID, looked, needs: [] } });
const off = (looked: number | null) => ({ repo: API, watch: { running: null, looked, needs: [] } });
const ago = (seconds: number) => NOW - seconds * 1000;
const RUNNING = "running since 14:02 · looked 20s ago";
const OFF = "off, so pull requests aren't looked at";

/** Each row is the repo as the panel read it, what was pressed, and then the words of the Watch tab's status, its button, whether that can be pressed, and what is below. */
const LINES: [what: string, at: object, presses: object, words: string, button?: string | null, can?: boolean, below?: RegExp][] = [
  ["runs and has looked", runs(ago(20)), {}, RUNNING, "Stop", true],
  ["looked minutes ago", runs(ago(190)), {}, "running since 14:02 · looked 3m ago", "Stop", true],
  ["has yet to look", runs(null), {}, "running since 14:02 · hasn't looked yet", "Stop", true],
  ["was read by an older panel", { repo: API, watch: { running: PID } }, {}, "running since 14:02 · hasn't looked yet", "Stop", true],
  ["was told to stop", runs(ago(20)), { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop a while ago", runs(ago(20)), { stops: { [KEY]: { at: ago(20) } } }, RUNNING, "Stop", true, /^It hasn't stopped yet.*without waiting for its sessions/],
  ["couldn't be stopped", runs(ago(20)), { stops: { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } } }, RUNNING, "Stop", true, /^Couldn't stop it: no$/],
  ["runs, after another was stopped", runs(ago(20)), { stops: { "6 1": { at: ago(1) } } }, RUNNING, "Stop", true],
  ["is off", off(null), {}, OFF, "Start", true],
  ["is off, and the last one looked", off(ago(3 * 3600 + 300)), {}, `${OFF} · looked 3h 5m ago`, "Start", true],
  ["is off, after it was told to stop", off(null), { stops: { [KEY]: { at: ago(1), why: "no" } } }, OFF, "Start", true],
  ["was told to start", off(null), { starts: { [API]: ago(9) } }, "starting…", "Start", false],
  ["was told to start a while ago", off(null), { starts: { [API]: ago(10) } }, OFF, "Start", true],
  ["of another repo was told to start", off(null), { starts: { "/code/web": ago(1) } }, OFF, "Start", true],
  ["runs, just after it was told to start", runs(ago(20)), { starts: { [API]: ago(9) } }, RUNNING, "Stop", true],
  ["couldn't be read", { repo: API, watch: null, problem: "node ended with 1" }, {}, "unknown", null, false, /^Couldn't read the watch: node ended with 1$/],
  ["couldn't be read at the first look", { repo: null, watch: null, problem: "node ended with 1" }, {}, "unknown", null, false, /^Couldn't read the watch: node ended with 1$/],
  ["has no repo", { repo: null, watch: null }, {}, "no repo", null, false, /^Open a terminal in a repo to watch it\.$/],
  ["is of a space that can't be used", { repo: null, watch: null, noRepo: NO_REPO }, {}, "no repo", null, false, /^The space \/s has no repo\.\nTo add one/],
  ["is not known yet", {}, {}, "Looking…"],
];
for (const [what, at, presses, words, button = null, can = false, below] of LINES) {
  test(`the Watch tab says "${words}" of a watch that ${what}`, () => {
    const line: any = watchLine(at, { starts: {}, stops: {}, ...presses }, NOW);
    assert.deepEqual([line.words, line.button, line.can], [words, button, can]);
    if (below === undefined) assert.equal(line.below, null);
    else assert.match(line.below, below);
  });
}

const DISPATCHES = { running: PID };
const IDLE = { running: null };
const AT_ONCE = "off, so hive test runs the tests at once on this Mac";
const ELSEWHERE = "Open a space on this computer to start it in.";

/** Each row is the dispatcher as the panel read it, what was pressed, and then the words of the Dispatcher tab's status, its button, whether that can be pressed, what is below, whether that is a fault, and what is so of this computer. */
const DISPATCHER_LINES: [what: string, at: object | undefined, presses: object, words: string, button?: string | null, can?: boolean, below?: string | null, fault?: boolean, here?: object][] = [
  ["is not known yet", undefined, {}, "Looking…"],
  ["couldn't be read", { problem: "node ended with 1" }, {}, "unknown", null, false, "Couldn't read the dispatcher: node ended with 1", true],
  ["is off", IDLE, {}, AT_ONCE, "Start", true],
  ["is off, on a computer with a name", IDLE, {}, "off, so hive test runs the tests at once on john-ms-m5m", "Start", true, null, false, { name: "john-ms-m5m" }],
  ["can't be started from here", IDLE, {}, AT_ONCE, "Start", false, ELSEWHERE, false, { cant: ELSEWHERE }],
  ["was told to start", IDLE, { starts: { dispatcher: ago(9) } }, "starting…", "Start", false],
  ["was told to start a while ago", IDLE, { starts: { dispatcher: ago(10) } }, AT_ONCE, "Start", true],
  ["is off, just after a watch was told to start", IDLE, { starts: { [API]: ago(1) } }, AT_ONCE, "Start", true],
  ["runs since today", DISPATCHES, {}, "running since 14:02", "Stop", true],
  ["runs since an earlier day", { running: { pid: 7, since: new Date(2026, 0, 4, 18, 0).getTime() } }, {}, "running since Jan 4 18:00", "Stop", true],
  ["was told to stop", DISPATCHES, { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop a while ago", DISPATCHES, { stops: { [KEY]: { at: ago(20) } } }, "running since 14:02", "Stop", true, "It hasn't stopped yet. Stop again ends it at once, without waiting for its tests to stop."],
  ["couldn't be stopped", DISPATCHES, { stops: { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } } }, "running since 14:02", "Stop", true, "Couldn't stop it: no", true],
];
for (const [what, at, presses, words, button = null, can = false, below = null, fault = false, here] of DISPATCHER_LINES) {
  test(`the Dispatcher tab says "${words}" of a dispatcher that ${what}`, () => {
    const line: any = dispatcherLine(at, { starts: {}, stops: {}, ...presses }, NOW, here);
    assert.deepEqual([line.words, line.button, line.can, line.below, line.fault], [words, button, can, below, fault]);
  });
}

const UNHEARD = "off, so nothing reads what is sent to the bot";

/** Each row is the notifier as the panel read it, what was pressed, and then the words of the Notifier row's status, its button, whether that can be pressed, what is below, whether that is a fault, and what is so of this computer. */
const NOTIFIER_LINES: [what: string, at: object | undefined, presses: object, words: string, button?: string | null, can?: boolean, below?: string | null, fault?: boolean, here?: object][] = [
  ["is not known yet", undefined, {}, "Looking…"],
  ["couldn't be read", { problem: "EISDIR" }, {}, "unknown", null, false, "Couldn't read the notifier: EISDIR", true],
  ["is off", IDLE, {}, UNHEARD, "Start", true],
  ["can't be started from here", IDLE, {}, UNHEARD, "Start", false, ELSEWHERE, false, { cant: ELSEWHERE }],
  ["was told to start", IDLE, { starts: { notifier: ago(9) } }, "starting…", "Start", false],
  ["was told to start a while ago", IDLE, { starts: { notifier: ago(10) } }, UNHEARD, "Start", true],
  ["is off, just after the dispatcher was told to start", IDLE, { starts: { dispatcher: ago(1) } }, UNHEARD, "Start", true],
  ["runs since today", DISPATCHES, {}, "running since 14:02", "Stop", true],
  ["runs since an earlier day", { running: { pid: 7, since: new Date(2026, 0, 4, 18, 0).getTime() } }, {}, "running since Jan 4 18:00", "Stop", true],
  ["was told to stop", DISPATCHES, { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop a while ago", DISPATCHES, { stops: { [KEY]: { at: ago(20) } } }, "running since 14:02", "Stop", true, "It hasn't stopped yet. Stop again ends it at once, without waiting for its read of the bot to end."],
  ["couldn't be stopped", DISPATCHES, { stops: { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } } }, "running since 14:02", "Stop", true, "Couldn't stop it: no", true],
];
for (const [what, at, presses, words, button = null, can = false, below = null, fault = false, here] of NOTIFIER_LINES) {
  test(`the Notifier row says "${words}" of a notifier that ${what}`, () => {
    const line: any = notifierLine(at, { starts: {}, stops: {}, ...presses }, NOW, here);
    assert.deepEqual([line.words, line.button, line.can, line.below, line.fault], [words, button, can, below, fault]);
  });
}

/** Each row is when a watch did something, here in this computer's time, and how the Watch tab says that at 18:00 on January 5. */
const WHENS: [at: Date, when: string][] = [
  [new Date(2026, 0, 5, 14, 2), "14:02"],
  [new Date(2026, 0, 5, 0, 0), "00:00"],
  [new Date(2026, 0, 4, 18, 0), "Jan 4 18:00"],
  [new Date(2025, 11, 14, 9, 5), "Dec 14 09:05"],
];
for (const [at, when] of WHENS) {
  test(`what a watch did has the time "${when}"`, () => assert.equal(whenOf(at.toISOString(), NOW), when));
}

// What hovering the watch's icon says, for each state.
const TIPS: [what: string, at: object | null, tip: string][] = [
  ["is not known yet", null, ""],
  ["has no repo", { repo: null }, "Open a terminal in a repo to watch it."],
  ["is of a space that can't be used", { repo: null, noRepo: NO_REPO }, NO_REPO],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, "this space is on another computer"],
  ["is off", { repo: API, running: null }, "The pull requests of api wait until it runs."],
  ["is starting", { repo: API, running: null, starting: true }, "The pull requests of api wait until it runs."],
  ["runs in a tab", { repo: API, running, tab: "t1" }, "api, since 14:02"],
  ["runs outside Herdr", { repo: API, running, tab: null }, "api, since 14:02, outside Herdr"],
];
for (const [what, at, tip] of TIPS) {
  test(`hovering the icon says "${tip}" while the watch ${what}`, () => assert.equal(tipOf(at), tip));
}

/** The repos of a space with several, each with whether a watch runs for it, or why that can't be read. */
const watchesOf = (repos: Record<string, boolean | string>) => Object.entries(repos).map(([name, at]) => (typeof at === "string" ? { name, running: null, why: at } : { name, running: at, why: null }));
/** Each row is the watches of a space's repos, and then the words for them, their colour, and what is said below. */
const SPACE_WATCHES: [repos: Record<string, boolean | string>, words: string, color: string, below?: string][] = [
  [{ api: true, docs: true, web: true }, "watch on", "ansi2"],
  [{ api: false, docs: false, web: false }, "watch off", "dim"],
  [{ api: true, docs: false, web: false }, "no watch for docs and web", "blocked"],
  [{ api: false, docs: false, jobs: true, web: false }, "no watch for api, docs and web", "blocked"],
  [{ api: true, web: "EISDIR" }, "unknown for web", "ansi1", "Couldn't read the watch of web: EISDIR"],
  [{ api: "EISDIR", docs: false, jobs: true, web: "fatal: no" }, "no watch for docs, unknown for api and web", "ansi1", "Couldn't read the watch of api: EISDIR\nCouldn't read the watch of web: fatal: no"],
];
for (const [repos, words, color, below = null] of SPACE_WATCHES) {
  test(`the watch of a space with several repos reads "${words}" with ${JSON.stringify(repos)}`, () => {
    assert.deepEqual(spaceWatch(watchesOf(repos)), { words, color, below });
  });
}

/** The Services tab as it shows at 18:00 on January 5, with `seen` as what the panel last read. `draw` gives what is on it, `words` all that the row of `part` says, `press` clicks the button of that row as it was `drawn`, and `timer` is the one that draws it again. */
async function tab(t: TestContext, seen: object) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ layout: { id: "right-body", active: "services-tab", children: [] }, tabs: [{ id: "t1", active: true }], kept: { "hive-seen": seen } });
  const start = context();
  const view = new (await import("../../herdr/mods/hive/services-tab.js")).ServicesView(start);
  const draw = () => read((view as any).draw(THEME));
  return {
    draw,
    words: (part: "watches" | "dispatchers" = "watches") => read(draw().ids.get(`${part}-status`)).texts.map(({ text }) => text),
    press: (drawn = draw(), part: "watches" | "dispatchers" = "watches") => {
      const cx = context();
      drawn.ids.get(`${part}-button`).click({}, cx);
      cx.open = false;
      return cx;
    },
    timer: start.timers[0]!,
  };
}

/** What the watch did and what the dispatcher did, which go in turns by time. */
const DID = [
  { time: new Date(2026, 0, 5, 14, 31).toISOString(), name: "LAB-2", text: "Merged, #29. Its worktree and branch are gone.", pull: "#29" },
  { time: new Date(2026, 0, 5, 14, 2).toISOString(), name: "api", text: "The watch started" },
];
const DISPATCHED = [
  { time: new Date(2026, 0, 5, 14, 20).toISOString(), name: "LAB-2", text: "Started on mini-1" },
  { time: new Date(2026, 0, 5, 13, 50).toISOString(), name: "mini-3", text: "Vanished: the connection to its worker broke" },
];
/** Each line of the list, the newest first across both, with the icon of the service that did it. */
const LISTED: [words: string[], icon: string][] = [
  [["14:31", "LAB-2", "Merged, ", "#29", ". Its worktree and branch are gone."], "mods/hive/eye.svg"],
  [["14:20", "LAB-2", "Started on mini-1"], "mods/hive/queue.svg"],
  [["14:02", "api", "The watch started"], "mods/hive/eye.svg"],
  [["13:50", "mini-3", "Vanished: the connection to its worker broke"], "mods/hive/queue.svg"],
];

/** The file of the first icon in `node`. */
function fileOf(node: any): string | undefined {
  if (node === null || typeof node !== "object") return undefined;
  if ("file" in node) return node.file;
  for (const kid of node.kids) {
    const file = fileOf(kid);
    if (file !== undefined) return file;
  }
  return undefined;
}

/** Each row is whether the watch runs and whether the dispatcher does, and then what their rows say. */
const DREW: [watch: boolean, dispatcher: boolean, words: string[], dispatcherWords: string[]][] = [
  [true, true, ["Watch", RUNNING, "Stop"], ["Dispatcher", "running since 14:02", "Stop"]],
  [true, false, ["Watch", RUNNING, "Stop"], ["Dispatcher", AT_ONCE, "Start"]],
  [false, true, ["Watch", OFF, "Start"], ["Dispatcher", "running since 14:02", "Stop"]],
  [false, false, ["Watch", OFF, "Start"], ["Dispatcher", AT_ONCE, "Start"]],
];
for (const [watching, dispatching, words, dispatcherWords] of DREW) {
  test(`the tab lists what both did below their rows, the newest first, with the watch ${watching ? "running" : "off"} and the dispatcher ${dispatching ? "running" : "off"}, each line with its service's icon and dimmed while that is off, and has no list with nothing done`, async (t) => {
    const seen = (did: object[], dispatched: object[]) => {
      const at = watching ? runs(ago(20)) : off(null);
      return { ...at, watch: { ...at.watch, did }, dispatcher: { ...(dispatching ? DISPATCHES : IDLE), did: dispatched } };
    };
    const { draw, words: says } = await tab(t, seen(DID, DISPATCHED));
    assert.deepEqual([says("watches"), says("dispatchers")], [words, dispatcherWords]);
    const { ids } = draw();
    assert.ok(ids.has("services-did"));
    const lines = LISTED.map((_, i) => ids.get(`services-did-line-${i}`));
    assert.deepEqual(lines.map((line) => read(line).texts.map(({ text }) => text)), LISTED.map(([words]) => words));
    assert.deepEqual(lines.map(fileOf), LISTED.map(([, icon]) => icon));
    const runsOf = { "mods/hive/eye.svg": watching, "mods/hive/queue.svg": dispatching } as Record<string, boolean>;
    assert.deepEqual(lines.map((line) => ("alpha" in line ? line.alpha : undefined)), LISTED.map(([, icon]) => (runsOf[icon] ? undefined : 0.45)));
    assert.equal("alpha" in ids.get("services-did"), false, "the list itself isn't dimmed");

    world.kept["hive-seen"] = seen([], []);
    assert.deepEqual([says("watches"), says("dispatchers"), draw().ids.has("services-did"), draw().ids.has("services-show")], [words, dispatcherWords, false, false]);
  });
}

/** Each row is what the watch and the dispatcher did, the choices clicked in turn, and then the lines of `LISTED` that show, or the one line that says there are none. */
const CHOSEN: [what: string, did: object[], dispatched: object[], clicks: string[], listed: number[], none?: string][] = [
  ["Both, after Watch", DID, DISPATCHED, ["watch", "both"], [0, 1, 2, 3]],
  ["Watch", DID, DISPATCHED, ["watch"], [0, 2]],
  ["Dispatcher", DID, DISPATCHED, ["dispatcher"], [1, 3]],
  ["Dispatcher, which has done nothing", DID, [], ["dispatcher"], [], "Nothing from the dispatcher yet."],
  ["Watch, which has done nothing", [], DISPATCHED, ["watch"], [], "Nothing from the watch yet."],
];
for (const [what, did, dispatched, clicks, listed, none] of CHOSEN) {
  test(`the toggle over the Services tab's list starts at Both, and with ${what} chosen it lists only that, lit, also after going to another tab or space`, async (t) => {
    const { draw } = await tab(t, { ...runs(ago(20)), watch: { ...runs(ago(20)).watch, did }, dispatcher: { ...IDLE, did: dispatched } });
    const lit = () => {
      const { ids } = draw();
      return ["both", "watch", "dispatcher"].filter((choice) => ids.get(`services-show-${choice}`).fill === "selected");
    };
    assert.deepEqual(lit(), ["both"]);
    for (const choice of clicks) {
      const cx = context();
      draw().ids.get(`services-show-${choice}`).click({}, cx);
      assert.equal(cx.notified, 1);
    }
    const shows = () => {
      const { ids } = draw();
      if (none !== undefined) {
        assert.equal(ids.has("services-did"), false);
        return read(ids.get("services-did-none")).texts.map(({ text, color }) => [text, color]);
      }
      const lines = listed.map((_, i) => ids.get(`services-did-line-${i}`));
      assert.equal(ids.has(`services-did-line-${listed.length}`), false);
      return lines.map((line) => [read(line).texts.map(({ text }) => text), fileOf(line), "alpha" in line ? line.alpha : undefined]);
    };
    const expected = none !== undefined ? [[none, "dim"]] : listed.map((i) => [LISTED[i]![0], LISTED[i]![1], LISTED[i]![1] === "mods/hive/eye.svg" ? undefined : 0.45]);
    const chosen = clicks.at(-1)!;
    assert.deepEqual([lit(), shows()], [[chosen], expected]);

    world.tabs = [{ id: "t2", active: true }];
    assert.deepEqual([lit(), shows()], [[chosen], expected]);
    world.spaces = [{ id: "s1", name: "api", active: false, tabs: world.tabs }, { id: "s2", name: "web", active: true, tabs: [{ id: "t3", active: true }] }];
    assert.deepEqual([lit(), shows()], [[chosen], expected]);
  });
}

/** What the watches of a space's two repos did, as cards.ts gives it: by repo, and then the newest first. */
const LONG = "orders-and-everything-that-goes-with-them";
const SPACE_DID = [
  { ...DID[0], repo: "api" },
  { ...DID[1], repo: "api" },
  { time: new Date(2026, 0, 5, 14, 25).toISOString(), name: "LAB-7", text: "pr is done", repo: LONG },
  { time: new Date(2026, 0, 5, 13, 40).toISOString(), name: LONG, text: "The watch started", repo: LONG },
];
/** Each line of the list then, the newest first across both and the dispatcher, with the repo whose watch did it. */
const SPACE_LISTED: [words: string[], repo: string | null][] = [
  [["14:31", "LAB-2", "api", "Merged, ", "#29", ". Its worktree and branch are gone."], "api"],
  [["14:25", "LAB-7", LONG, "pr is done"], LONG],
  [["14:20", "LAB-2", "Started on mini-1"], null],
  [["14:02", "api", "api", "The watch started"], "api"],
  [["13:50", "mini-3", "Vanished: the connection to its worker broke"], null],
  [["13:40", LONG, LONG, "The watch started"], LONG],
];
/** Each row is whether each repo has a watch, or why that can't be read, and whether the dispatcher runs. */
const SPACE_RUNS: [api: boolean | string, long: boolean | string, dispatching: boolean][] = [
  [true, true, false],
  [true, false, true],
  [false, true, false],
  [false, false, true],
  ["EISDIR", true, false],
];
for (const [api, long, dispatching] of SPACE_RUNS) {
  test(`in the folder of a space with two repos, the tab lists what the watch of each did, with its repo's name as a tag, and dims a line while its own service is off: ${JSON.stringify({ api, long, dispatching })}`, async (t) => {
    const watches = watchesOf({ api, [LONG]: long });
    const { draw } = await tab(t, { repo: null, watch: null, noRepo: NO_REPO, watches, did: SPACE_DID, dispatcher: { ...(dispatching ? DISPATCHES : IDLE), did: DISPATCHED } });
    const shows = (listed: typeof SPACE_LISTED) => {
      const { ids } = draw();
      assert.equal(ids.has(`services-did-line-${listed.length}`), false);
      for (const [i, [words, repo]] of listed.entries()) {
        const line = ids.get(`services-did-line-${i}`);
        assert.deepEqual([read(line).texts.map(({ text }) => text), fileOf(line)], [words, `mods/hive/${repo === null ? "queue" : "eye"}.svg`]);
        const runs = repo === null ? dispatching : (repo === "api" ? api : long) === true;
        assert.equal("alpha" in line ? line.alpha : undefined, runs ? undefined : 0.45, words.join(" "));
        assert.equal(ids.get(`services-did-repo-${i}`)?.tip, repo ?? undefined, "hovering the tag says the repo's whole name");
      }
    };
    shows(SPACE_LISTED);
    assert.equal(draw().ids.has("services-did-unread"), false);
    for (const [choice, listed] of [["watch", SPACE_LISTED.filter(([, repo]) => repo !== null)], ["dispatcher", SPACE_LISTED.filter(([, repo]) => repo === null)], ["both", SPACE_LISTED]] as const) {
      draw().ids.get(`services-show-${choice}`).click({}, context());
      shows(listed);
    }
  });
}

/** Each row is what the watches of the space's repos did when that of web can't be read, what the dispatcher did, the choice clicked, if any, and then how many lines the list has, whether there is a toggle, and the line that says there are none, if any. */
const DID_UNREAD: [what: string, did: object[], dispatched: object[], choice: string | null, lines: number, toggle: boolean, none?: string][] = [
  ["the other's watch and the dispatcher did something", SPACE_DID, DISPATCHED, null, 6, true],
  ["only the dispatcher did something, and Watch is chosen", [], DISPATCHED, "watch", 0, true],
  ["only the other's watch did something, and Dispatcher is chosen", SPACE_DID, [], "dispatcher", 0, true, "Nothing from the dispatcher yet."],
  ["nothing else did anything", [], [], null, 0, false],
];
for (const [what, did, dispatched, choice, lines, toggle, none] of DID_UNREAD) {
  test(`the Services tab names the repo of a space whose watch's lines can't be read, and says why in red, when ${what}`, async (t) => {
    const { draw } = await tab(t, { repo: null, watch: null, noRepo: NO_REPO, watches: watchesOf({ api: true, web: true }), did, didUnread: [{ name: "web", why: "EISDIR" }], dispatcher: { ...IDLE, did: dispatched } });
    if (choice !== null) draw().ids.get(`services-show-${choice}`).click({}, context());
    const { ids } = draw();
    assert.deepEqual(read(ids.get("services-did-unread")).texts, [{ text: "Couldn't read what the watch of web did: EISDIR", color: "ansi1" }]);
    assert.deepEqual([[...ids.keys()].filter((id) => /^services-did-line-\d+$/.test(id)).length, ids.has("services-show")], [lines, toggle]);
    assert.deepEqual(ids.has("services-did-none") ? read(ids.get("services-did-none")).texts.map(({ text }) => text) : [], none === undefined ? [] : [none]);
  });
}

/** Each row is what the panel read when there is nothing to start or stop, all that the tab says then, and the colours of the row's dot and of what is below it, if anything. */
const NOTHING: [what: string, at: object, words: string[], dot: string, below?: string][] = [
  ["there is no repo", { repo: null, cards: [], watch: null }, ["no repo", "Open a terminal in a repo to watch it."], "dim", "muted"],
  ["the space is on another computer", { repo: null, cards: [], watch: null, problem: "this space is on another computer" }, ["unknown", "Couldn't read the watch: this space is on another computer"], "ansi1", "ansi1"],
  ["the panel has yet to look", {}, ["Looking…"], "dim"],
  ["the space has several repos, all with a watch", { repo: null, watch: null, noRepo: NO_REPO, watches: watchesOf({ api: true, web: true }) }, ["watch on"], "ansi2"],
  ["the space has several repos, none with a watch", { repo: null, watch: null, noRepo: NO_REPO, watches: watchesOf({ api: false, web: false }) }, ["watch off"], "dim"],
  ["the space has several repos, one without a watch", { repo: null, watch: null, noRepo: NO_REPO, watches: watchesOf({ api: true, web: false }) }, ["no watch for web"], "blocked"],
  ["the space has several repos, one whose watch can't be read", { repo: null, watch: null, noRepo: NO_REPO, watches: watchesOf({ api: true, web: "EISDIR" }) }, ["unknown for web", "Couldn't read the watch of web: EISDIR"], "ansi1", "ansi1"],
];
for (const [what, at, words, dot, below] of NOTHING) {
  test(`the Watch row of the Services tab says so and has no button when ${what}`, async (t) => {
    const { draw, words: says } = await tab(t, at);
    assert.deepEqual(says(), ["Watch", ...words]);
    const { ids } = draw();
    assert.equal(ids.has("watches-button"), false);
    const { fills, texts } = read(ids.get("watches-status"));
    assert.deepEqual([fills[0], texts[2]?.color], [dot, below]);
  });
}

/** A dispatcher that is off, and could be started. */
const DISPATCHER_OFF = { running: null, start: ["node", "cli.ts", "dispatcher"], folder: "/home" };

test("Start in the Watch row of the Services tab runs the watch, and not the dispatcher, in one new tab, however often it is clicked, and can be pressed again if none came to run", async (t) => {
  const { draw, words, press } = await tab(t, { repo: API, watch: { running: null, looked: null, start: ["node", "cli.ts", "watch"] }, dispatcher: DISPATCHER_OFF });
  const before = draw();
  const { timers } = press(before);
  press(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(world.runs, [["tab.new", { name: "hive watch", folder: API, argv: ["node", "cli.ts", "watch"], focus: false }]]);
  assert.deepEqual(words(), ["Watch", "starting…", "Start"]);
  assert.deepEqual(words("dispatchers"), ["Dispatcher", AT_ONCE, "Start"]);
  assert.equal("click" in draw().ids.get("watches-button"), false);

  t.mock.timers.setTime(NOW + timers[0].ms);
  const later = context();
  timers[0].tick(later);
  assert.equal(later.notified, 1);
  assert.equal("click" in draw().ids.get("watches-button"), true);
});

test("Stop in the Watch row of the Services tab interrupts the watch, and not the dispatcher, once, however often it is clicked, and says why when it couldn't", async (t) => {
  const { draw, words, press } = await tab(t, { ...runs(ago(20)), dispatcher: { running: { pid: 9, since: SINCE } } });
  const before = draw();
  const { spawned } = press(before);
  press(before); // A second Ctrl-C would end the watch without waiting for its sessions.
  assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/stop.ts", "7"]]]);
  assert.deepEqual(words(), ["Watch", "stopping…", "Stop"]);
  assert.deepEqual(words("dispatchers"), ["Dispatcher", "running since 14:02", "Stop"]);
  assert.equal("click" in draw().ids.get("watches-button"), false);

  world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no" });
  await Promise.all(spawned);
  assert.deepEqual(words(), ["Watch", RUNNING, "Stop", "Couldn't stop it: no"]);
  assert.equal("click" in draw().ids.get("watches-button"), true);
});

test("the Services tab is drawn again every 10 seconds only while it shows, and gives way to the terminals when you go to another of Herdr's tabs", async (t) => {
  const { draw, timer } = await tab(t, { ...runs(ago(20)), dispatcher: DISPATCHES });
  const ticks = () => {
    const cx = context();
    timer.tick(cx);
    return cx.notified;
  };
  assert.equal(timer.ms, 10_000);
  assert.equal(ticks(), 1);
  world.visible = false;
  assert.equal(ticks(), 0);
  world.visible = true;
  draw();
  assert.deepEqual(world.runs, []);
  world.tabs = [{ id: "t2", active: true }];
  draw();
  assert.deepEqual(world.runs, [["layout.select", { stack: "right-body", child: "work" }]]);
  world.layout.active = "work";
  assert.equal(ticks(), 0);
});

test("the Dashboard has what the watch says needs you, and counts it, and nothing else of the watch", async (t) => {
  const needs = [{ kind: "repo", name: "api", text: "main is on mine" }, { kind: "machine", name: "mini-3", text: "timed out" }];
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  fakeHerdr();
  newWorld({ kept: { "hive-seen": { repo: API, cards: [], watch: { running: PID, looked: ago(20), needs, did: DID } } } });
  const { Dashboard } = await import("../../herdr/mods/hive/dashboard.js");
  const { texts } = read((new Dashboard(context()) as any).draw(THEME));
  assert.deepEqual(texts.map(({ text }) => text), ["Also needs you", "api", "Can't be brought up to date", "Stuck", "main is on mine", "mini-3", "Can't run the tests", "Unreachable", "timed out"]);

  const { ViewsHead } = await import("../../herdr/mods/hive/views.js");
  assert.deepEqual(read(read((new ViewsHead() as any).draw(THEME)).ids.get("view-dashboard")).texts.map(({ text }) => text), ["Dashboard", "2"]);
});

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

/** The repos of a space with several, each with whether a watch runs for it, or why that can't be read. The watch of the first has the pid 11, that of the second 12, and so on. */
const watchesOf = (repos: Record<string, boolean | string>) => Object.entries(repos).map(([name, at], i) => (typeof at === "string" ? { name, running: null, process: null, why: at } : { name, running: at, process: at ? { pid: 11 + i, since: SINCE } : null, why: null }));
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

/** What the panel reads in the folder of a space with several repos, as watchesOf has them. */
const SPACE = "/s/shop";
const inSpace = (repos: Record<string, boolean | string>) => ({ repo: null, watch: null, noRepo: NO_REPO, across: { folder: SPACE, watch: ["node", "cli.ts", "watch"] }, watches: watchesOf(repos) });
const [BOTH, NEITHER, ONE] = [{ api: true, web: true }, { api: false, web: false }, { api: true, web: false }];
/** Stop as it was pressed for the watch of api, web or both, so many seconds ago each, with why it failed, if it did. */
const told = (api: [seconds: number, why?: string] | null, web: [seconds: number, why?: string] | null = null) => ({
  stops: Object.fromEntries([api, web].flatMap((stop, i) => (stop === null ? [] : [[`${11 + i} ${SINCE}`, { at: ago(stop[0]), ...(stop[1] === undefined ? {} : { why: stop[1] }) }]]))),
});
const REFUSED = "Couldn't stop it: no";
const LATE = "The watch of api hasn't stopped yet. Stop again ends it at once, without waiting for its sessions.";

/** Each row is which of a space's repos have a watch, what was pressed, and then the words of the Watch row, their colour, its button, whether that can be pressed, what is below, and whether that is a fault. */
const SPACE_LINES: [what: string, at: object, presses: object, words: string, color: string, button: string | null, can: boolean, below?: string | null, fault?: boolean][] = [
  ["all run", inSpace(BOTH), {}, "watch on", "ansi2", "Stop", true],
  ["none runs", inSpace(NEITHER), {}, "watch off", "dim", "Start", true],
  ["only one runs", inSpace(ONE), {}, "no watch for web", "blocked", "Start", true],
  ["were told to start", inSpace(NEITHER), { starts: { [SPACE]: ago(9) } }, "starting…", "ansi3", "Start", false],
  ["were told to start, and one runs", inSpace(ONE), { starts: { [SPACE]: ago(9) } }, "starting…", "ansi3", "Start", false],
  ["were told to start a while ago", inSpace(ONE), { starts: { [SPACE]: ago(10) } }, "no watch for web", "blocked", "Start", true],
  ["all run, just after they were told to start", inSpace(BOTH), { starts: { [SPACE]: ago(9) } }, "watch on", "ansi2", "Stop", true],
  ["are off, just after that of one repo was told to start", inSpace(NEITHER), { starts: { "/code/api": ago(1) } }, "watch off", "dim", "Start", true],
  ["were told to stop", inSpace(BOTH), told([19], [19]), "stopping…", "ansi3", "Stop", false],
  ["were told to stop, and one has ended", inSpace(ONE), told([19], [19]), "stopping…", "ansi3", "Stop", false],
  ["were told to stop, and have ended", inSpace(NEITHER), told([1], [1]), "watch off", "dim", "Start", true],
  ["were told to stop a while ago, and one has ended", inSpace(ONE), told([20], [20]), "no watch for web", "blocked", "Stop", true, LATE],
  ["were told to stop a while ago", inSpace(BOTH), told([20], [20]), "watch on", "ansi2", "Stop", true, "The watches of api and web haven't stopped yet. Stop again ends them at once, without waiting for their sessions."],
  ["were told to stop, and one couldn't be", inSpace(BOTH), told([1], [1, REFUSED]), "stopping…", "ansi3", "Stop", false, `web: ${REFUSED}`, true],
  ["couldn't be stopped", inSpace(BOTH), told([1, REFUSED], [1, REFUSED]), "watch on", "ansi2", "Stop", true, `api: ${REFUSED}\nweb: ${REFUSED}`, true],
  ["were told to stop a while ago, and one couldn't be", inSpace(BOTH), told([20], [20, REFUSED]), "watch on", "ansi2", "Stop", true, `web: ${REFUSED}\n${LATE}`, true],
  ["can't all be read, just after they were told to stop", inSpace({ api: true, web: "EISDIR" }), told([1]), "unknown for web", "ansi1", null, false, "Couldn't read the watch of web: EISDIR", true],
  // Until the panel's next look after an update.
  ["run, as an older panel read them", { ...inSpace(BOTH), watches: watchesOf(BOTH).map(({ process: _, ...rest }) => rest) }, {}, "watch on", "ansi2", null, false],
  ["are off, as an older panel read them", { ...inSpace(NEITHER), across: { folder: SPACE } }, {}, "watch off", "dim", null, false],
];
for (const [what, at, presses, words, color, button, can, below = null, fault = false] of SPACE_LINES) {
  test(`the Watch row says "${words}" and has ${button === null ? "no button" : `${can ? "" : "a dimmed "}${button}`} in the folder of a space whose watches ${what}`, () => {
    assert.deepEqual(watchLine(at, { starts: {}, stops: {}, ...presses }, NOW), { words, color, button, can, below, fault });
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
  ["the space has several repos, one whose watch can't be read", inSpace({ api: true, web: "EISDIR" }),["unknown for web", "Couldn't read the watch of web: EISDIR"], "ansi1", "ansi1"],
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

test("Start in the Watch row runs hive watch in the folder of a space with several repos, in one new tab, however often it is clicked, and reads as starting until each has a watch", async (t) => {
  const { draw, words, press } = await tab(t, { ...inSpace(NEITHER), dispatcher: DISPATCHER_OFF });
  const before = draw();
  const { timers } = press(before);
  press(before); // It can come before the button is drawn as dimmed.
  assert.deepEqual(world.runs, [["tab.new", { name: "hive watch", folder: SPACE, argv: ["node", "cli.ts", "watch"], focus: false }]]);
  assert.deepEqual([words(), timers[0].ms], [["Watch", "starting…", "Start"], 10_000]);
  world.kept["hive-seen"] = inSpace(ONE);
  assert.deepEqual(words(), ["Watch", "starting…", "Start"]);
  world.kept["hive-seen"] = inSpace(BOTH);
  assert.deepEqual(words(), ["Watch", "watch on", "Stop"]);
});

/** What Herdr is asked for to interrupt these processes. */
const stopOf = (...pids: number[]) => ["node", ["/home/herdr/mods/hive/stop.ts", ...pids.map(String)]];

test("Stop in the Watch row interrupts the watch of each repo of a space with several once, however often it is clicked, says why one couldn't be, and can be pressed again for the one that is left", async (t) => {
  const { draw, words, press } = await tab(t, { ...inSpace(BOTH), dispatcher: { running: { pid: 9, since: SINCE } } });
  const before = draw();
  const { spawned, timers, later } = press(before);
  press(before); // A second Ctrl-C would end the watches without waiting for their sessions.
  assert.deepEqual(world.asked, [stopOf(11, 12)], "all at once, since they can share a process group");
  assert.deepEqual([words(), timers[0].ms], [["Watch", "stopping…", "Stop"], 20_000]);

  world.reads.pop()({ code: 1, stdout: "", stderr: `12: ${REFUSED}\n` });
  await Promise.all(spawned);
  assert.equal(later.notified, 1);
  assert.deepEqual(words(), ["Watch", "stopping…", "Stop", `web: ${REFUSED}`]);
  assert.equal(read(draw().ids.get("watches-status")).texts.at(-1)!.color, "ansi1");
  assert.equal("click" in draw().ids.get("watches-button"), false);

  world.kept["hive-seen"] = inSpace({ api: false, web: true });
  assert.deepEqual(words(), ["Watch", "no watch for api", "Stop", `web: ${REFUSED}`]);
  t.mock.timers.setTime(NOW + timers[0].ms);
  world.asked = [];
  press();
  assert.deepEqual(world.asked, [stopOf(12)]);
  assert.deepEqual(words(), ["Watch", "stopping…", "Stop"]);
});

/** Each row is how a Stop for the watches of api and web fails for both, their pids, how stop.ts ends, and what the row then says of each. */
const BOTH_REFUSED: [what: string, pids: [number, number], ended: object, why: string][] = [
  ["they are one, as when web is a worktree of api", [11, 11], { code: 1, stdout: "", stderr: `${REFUSED}\n` }, REFUSED],
  ["the script itself fails", [11, 12], { code: 3, stdout: "", stderr: "" }, "Couldn't stop it: node ended with 3"],
];
for (const [what, pids, ended, why] of BOTH_REFUSED) {
  test(`Stop in the Watch row asks once for each process of a space's watches, and says why for each repo, when ${what}`, async (t) => {
    const at = inSpace(BOTH);
    const { words, press } = await tab(t, { ...at, watches: at.watches.map((watch, i) => ({ ...watch, process: { pid: pids[i], since: SINCE } })) });
    const { spawned } = press();
    assert.deepEqual(world.asked, [stopOf(...new Set(pids))]);
    world.reads.pop()(ended);
    await Promise.all(spawned);
    assert.deepEqual(words(), ["Watch", "watch on", "Stop", `api: ${why}\nweb: ${why}`]);
  });
}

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

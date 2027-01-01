// Starts hive: none
// The Services tile of the layout hive-v3, drawn as main.js draws it for the
// layout, from what the block at the left of the head row shares.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const RUNS = { pid: 7, since: SINCE };
/** A time of January 5, on this computer's clock, as hive notes it. */
const at = (hour: number, minute: number, second: number) => new Date(2026, 0, 5, hour, minute, second).toISOString();

const LONG = `Couldn't be started: ${"There is a branch of that name already. ".repeat(10)}`;
const WATCHED = [
  { time: at(14, 20, 51), name: "LAB-141", text: LONG },
  { time: at(14, 20, 2), name: "", text: "The watch started" },
];
/** The first is marked as on a test run. */
const DISPATCHED = [
  { time: at(14, 21, 8), name: "rent-14", text: "Started LAB-137, shard 3 of 3", tests: true },
  { time: at(14, 20, 31), name: "rent-13", text: "Ready after 38s" },
];
/** What the panel read in the repo api, in which all four services run. `watch` and `dispatcher` are what differs of those two. */
const seenIn = (watch: object, dispatcher: object) => ({ repo: "/code/api", watch: { running: RUNS, did: [], didProblem: null, ...watch }, dispatcher: { running: RUNS, did: [], didProblem: null, ...dispatcher }, notifier: { running: RUNS }, remote: { running: RUNS } });

type Row = [time: string, icon: string, ...words: string[]];
const [EYE, QUEUE] = ["mods/hive/eye.svg", "mods/hive/queue.svg"];
const W1: Row = ["14:20:51", EYE, "LAB-141", LONG];
const W2: Row = ["14:20:02", EYE, "The watch started"];
const D1: Row = ["14:21:08", QUEUE, "rent-14", "Started LAB-137, shard 3 of 3"];
const D2: Row = ["14:20:31", QUEUE, "rent-13", "Ready after 38s"];

/** The file of the first icon in `node`. */
function fileOf(node: any): string | undefined {
  if (node === null || typeof node !== "object") return undefined;
  if ("file" in node) return node.file;
  return node.kids.map(fileOf).find((file: string | undefined) => file !== undefined);
}

const PILLS = ["All", "Watch", "Dispatcher", "Tests"];

/** The tile as it is just after Herdr started, with `seen` as what the panel last read, and what else Herdr keeps. */
async function tile(seen: object, kept: object = {}) {
  fakeHerdr();
  newWorld({ props: { part: "services-tile" }, kept: { ...kept, "hive-seen": { space: "s1", ...seen } } }); // Read in the space that is active.
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  /** A view of the tile of its own, as Herdr makes one each time that it loads the layout. */
  const made = () => {
    const view: any = new Hive();
    const cx = context();
    view.init({}, cx);
    assert.deepEqual([cx.timers, world.asked, world.runs], [[], [], []], "it reads nothing itself");
    return () => read(view.render(context()));
  };
  const draw = made();
  const click = (id: string) => {
    const cx = context();
    draw().ids.get(id).click({}, cx);
    assert.equal(cx.notified, 1);
  };
  // An earlier test in this process may have left either.
  if (read(draw().ids.get("services-tile-pause")).texts[0]!.text === "Resume") click("services-tile-pause");
  click("tab-All");
  return {
    made,
    draw,
    pick: (pill: string) => click(`tab-${pill}`),
    pause: () => click("services-tile-pause"),
    see: (seen: object) => void (world.kept["hive-seen"] = seen),
    /** Each row of the list, in order. */
    rows: ({ ids } = draw()): Row[] => {
      const rows: Row[] = [];
      for (let i = 0; ids.has(`services-tile-row-${i}`); i++) {
        const row = ids.get(`services-tile-row-${i}`);
        const [time, ...words] = read(row).texts.map(({ text }) => text);
        rows.push([time!, fileOf(row)!, ...words]);
      }
      return rows;
    },
    /** Each reason above the list, with its colour. */
    whys: ({ ids } = draw()) => (ids.has("services-tile-unread") ? read(ids.get("services-tile-unread")).texts.map(({ text, color }) => [text, color]) : []),
    pressed: (drawn = draw()) => PILLS.filter((pill) => drawn.ids.get(`tab-${pill}`).fill === "foreground"),
    /** What the light says, with its fill, if any, and what the button at the right reads. */
    state: () => {
      const { ids } = draw();
      const light = ids.get("services-tile-light");
      return [...read(ids.get("services-tile-state")).texts.map(({ text }) => text), "fill" in light ? light.fill : `hollow ${light.edge}`, ...read(ids.get("services-tile-pause")).texts.map(({ text }) => text)];
    },
  };
}

test("the Services tile has its title, a green light with Live, the pills All, Watch, Dispatcher and Tests with All pressed, and Pause, in the frame of the other tiles", async () => {
  const { draw, pressed, state } = await tile(seenIn({}, {}));
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text), ["Services", "Live", ...PILLS, "Pause", "Nothing yet."]);
  assert.deepEqual([pressed(), state()], [["All"], ["Live", "ansi2", "Pause"]]);
  const { edge, corner } = ids.get("services-tile");
  assert.deepEqual([edge, corner, ids.get("services-tile-pause").textSize], ["border", 8, 11]);
});

const OFF = { running: null };
const WATCHES = [{ name: "api", running: true, process: RUNS, why: null }, { name: "web", running: false, process: null, why: null }];
type Icon = [color: string, tip: string];
/** The icons of the watch, the dispatcher and the notifier in the repo api, in which each runs. */
const THREE_RUN: Icon[] = [["ansi2", "Watch: Running. api, since 14:02, outside Herdr. Click to stop"], ["ansi2", "Dispatcher: Running. Since 14:02, outside Herdr. Click to stop"], ["ansi2", "Notifier: Running. Since 14:02, outside Herdr. Click to stop"]];
/** Each row is what the panel read, and then the colour and the tooltip of the icons of the watch, the dispatcher, the notifier and hive remote. */
const ICONS: [what: string, seen: object, icons: Icon[]][] = [
  ["run", seenIn({}, {}), [...THREE_RUN, ["ansi2", "Remote: Running. Since 14:02, outside Herdr"]]],
  ["are off", { repo: "/code/api", watch: OFF, dispatcher: OFF, notifier: OFF, remote: OFF }, [["dim", "Watch: Off. The pull requests of api wait until it runs. Click to start"], ["dim", "Dispatcher: Off. hive test can run the tests only on this Mac until it runs. Click to start"], ["dim", "Notifier: Off. The bot's chats are read by nothing until it runs. Click to start"], ["dim", "Remote: Off. AI apps can't reach your cards until it runs."]]],
  ["can't be read", { repo: null, watch: null, problem: "node ended with 1", dispatcher: { problem: "EACCES" }, notifier: { problem: "EISDIR" }, remote: { problem: "EPERM" } }, [["ansi1", "Watch: Unknown. node ended with 1"], ["ansi1", "Dispatcher: Unknown. EACCES"], ["ansi1", "Notifier: Unknown. EISDIR"], ["ansi1", "Remote: Unknown. EPERM"]]],
  ["run but for hive remote, which can't be read", { ...seenIn({}, {}), remote: { problem: "EISDIR" } }, [...THREE_RUN, ["ansi1", "Remote: Unknown. EISDIR"]]],
  ["are those of a space with several repos, one of which has no watch", { repo: null, watch: null, watches: WATCHES, did: [], didUnread: [], dispatcher: { running: RUNS }, notifier: OFF, remote: { running: RUNS } }, [["blocked", "Watch: no watch for web"], ["ansi2", "Dispatcher: Running. Since 14:02, outside Herdr. Click to stop"], ["dim", "Notifier: Off. The bot's chats are read by nothing until it runs. Click to start"],["ansi2", "Remote: Running. Since 14:02, outside Herdr"]]],
];
for (const [what, seen, icons] of ICONS) {
  test(`the Services tile has the four icons, in order, each with its colour and tooltip, while the services ${what}`, async () => {
    const { ids } = (await tile(seen)).draw();
    const drawn = [...ids.entries()].filter(([id]) => String(id).endsWith("-icon")).map(([, icon]) => icon);
    assert.deepEqual(drawn.map(({ color, tip }) => [color, tip]), icons);
    assert.deepEqual(drawn.map(fileOf), [EYE, QUEUE, "mods/hive/bell.svg", "mods/hive/plug.svg"]);
  });
}

test("the plug has the size and the line style of the bell", () => {
  const styleOf = (name: string) => /^<svg [^>]*>/.exec(readFileSync(new URL(`../../herdr/mods/hive/${name}.svg`, import.meta.url), "utf8"))?.[0];
  assert.ok(styleOf("bell"));
  assert.equal(styleOf("plug"), styleOf("bell"));
});

test("the Services tile lists what the watch and the dispatcher did, the newest first, each cut to fit with all of it in its tooltip, and only the pressed pill's, which a later view of the tile keeps", async () => {
  const marked = WATCHED.map((line) => ({ ...line, tests: true })); // As no watch does, so that Tests is seen to go by the service too.
  const { made, draw, pick, rows, pressed } = await tile(seenIn({ did: marked }, { did: DISPATCHED }));
  assert.deepEqual(rows(), [D1, W1, D2, W2]);
  const { ids } = draw();
  const cutOf = (id: string) => [ids.get(id).cut, ids.get(id).tip];
  assert.deepEqual([cutOf("services-tile-text-1"), cutOf("services-tile-name-1")], [[true, LONG], [true, "LAB-141"]]);
  for (const [pill, listed] of [["Watch", [W1, W2]], ["Dispatcher", [D1, D2]], ["Tests", [D1]], ["All", [D1, W1, D2, W2]], ["Watch", [W1, W2]]] as const) {
    pick(pill);
    assert.deepEqual([pressed(), rows()], [[pill], listed]);
  }
  assert.deepEqual(pressed(made()()), ["Watch"]);
});

test("the newest row of the Services tile has the theme's accent as a line at its left and faintly behind it, and the columns of every row line up, also of one with no name", async () => {
  const { ids } = (await tile(seenIn({ did: WATCHED }, { did: DISPATCHED }))).draw();
  const rows = [0, 1, 2, 3].map((i) => ids.get(`services-tile-row-${i}`));
  const marks = rows.map(({ kids }) => kids.slice(0, -4).map((mark: any) => [mark.fill, "alpha" in mark ? mark.alpha : 1, mark.atLeft, mark.atTop]));
  assert.deepEqual(marks, [[["accent", 0.08, 0, 0], ["accent", 1, 0, 0]], [], [], []]);
  const columns = rows.map(({ kids, ...row }) => ["padLeft" in row, ...kids.slice(-4).map((column: any) => ("wide" in column ? column.wide : null))]);
  assert.deepEqual(columns, Array(4).fill([false, 58, null, 56, null]), "of the time, the icon, the name and the text");
  assert.equal(rows[0].kids.at(-4).padLeft, 6, "within the 58, clear of the line");
});

test("the Services tile lists the newest 200 of what the pressed pill has, in a list that scrolls in the height that is left", async () => {
  const many = (count: number, hour: number) => Array.from({ length: count }, (_, i) => ({ time: new Date(new Date(2026, 0, 5, hour).getTime() - i * 1000).toISOString(), name: "LAB-1", text: `${hour}: ${i}` }));
  const { draw, pick, rows, see } = await tile(seenIn({ did: many(230, 14) }, { did: many(100, 9) }));
  const texts = () => rows().map((row) => row.at(-1));
  const newest = Array.from({ length: 200 }, (_, i) => `14: ${i}`);
  assert.deepEqual(texts(), newest);
  const { scrollsY, leastHigh } = draw().ids.get("services-tile-scroll");
  assert.deepEqual([scrollsY, leastHigh], [true, 0]);
  pick("Dispatcher");
  assert.equal(texts().length, 100, "a busy watch doesn't push them out");
  see(seenIn({}, { did: [...many(100, 16), ...many(230, 14).map((line) => ({ ...line, tests: true }))] }));
  pick("Tests");
  assert.deepEqual(texts(), newest, "nor do the dispatcher's newer lines on something else");
});

test("in the folder of a space with several repos, the Services tile lists what the watches of all of them did and what the dispatcher did as one list by time", async () => {
  const did = [...WATCHED.map((line) => ({ ...line, repo: "api" })), { time: at(14, 20, 40), name: "LAB-7", text: "pr is done", repo: "web" }];
  const { pick, rows } = await tile({ repo: null, watch: null, watches: WATCHES, did, didUnread: [], dispatcher: { running: RUNS, did: DISPATCHED }, notifier: OFF });
  const web: Row = ["14:20:40", EYE, "LAB-7", "pr is done"];
  assert.deepEqual(rows(), [D1, W1, web, D2, W2]);
  pick("Watch");
  assert.deepEqual(rows(), [W1, web, W2]);
});

test("the Services tile says Looking… before the first look, and Nothing yet. when the pressed pill's service did nothing, or No lines on test runs. under Tests", async () => {
  const { draw, pick, see } = await tile({});
  const says = () => {
    const { ids } = draw();
    return ids.has("services-tile-none") ? read(ids.get("services-tile-none")).texts : null;
  };
  const NONE = [{ text: "Nothing yet.", color: "dim" }];
  assert.deepEqual(says(), [{ text: "Looking…", color: "dim" }]);
  see(seenIn({ did: WATCHED }, {}));
  assert.equal(says(), null);
  pick("Dispatcher");
  assert.deepEqual(says(), NONE);
  see(seenIn({}, { did: [{ time: at(14, 21, 8), name: "LAB-137", text: "Passed on mini" }] })); // From before hive marked them.
  assert.equal(says(), null);
  pick("Tests");
  assert.deepEqual(says(), [{ text: "No lines on test runs.", color: "dim" }]);
});

const FOLDER = "EISDIR: illegal operation on a directory, read";
/** What cards.ts says of the folder of a space that has no repo, and of one that it can't use. */
const [NO_REPO, SHUT] = ["The space /s has no repo.\nTo add one, link to the repo's main folder:\n  hive space repo \"s\" \"<repo's main folder>\"", "hive can't read your spaces, so it can't tell which factory this repo's cards go through: EACCES: permission denied"];
const SEVERAL = "The space /s has more than one repo.";
/** What is said and listed of one service: each reason with its colour, and the rows. */
type Side = [whys: [text: string, color: string][], rows: Row[]];
const WATCHES_DID: Side = [[], [W1, W2]];
const DISPATCHER_DID: Side = [[], [D1, D2]];
const DOES = { running: RUNS, did: DISPATCHED };
/** Each row is what can't be read, what the panel read, and what the tile then says and lists of the watch and of the dispatcher. */
const UNREAD: [what: string, seen: object, watch: Side, dispatcher: Side][] = [
  ["the repo", { repo: "/code/api", watch: null, problem: "node ended with 1", dispatcher: DOES }, [[["Couldn't read the watch: node ended with 1", "ansi1"]], []], DISPATCHER_DID],
  ["a space on another computer", { repo: null, watch: null, problem: "this space is on another computer", away: true, dispatcher: DOES }, [[["Couldn't read the watch: this space is on another computer", "dim"]], []], DISPATCHER_DID],
  ["the repo of a space that has none", { repo: null, watch: null, noRepo: NO_REPO, watches: null, did: null, didUnread: null, dispatcher: DOES }, [[[`Couldn't read what the watch did: ${NO_REPO}`, "dim"]], []], DISPATCHER_DID],
  ["the folder of a space", { repo: null, watch: null, noRepo: SHUT, watches: null, did: null, didUnread: null, dispatcher: { ...DOES, did: [] } }, [[[`Couldn't read what the watch did: ${SHUT}`, "dim"]], []], [[], []]],
  ["what the watch did", seenIn({ didProblem: FOLDER }, { did: DISPATCHED }), [[[`Couldn't read what the watch did: ${FOLDER}`, "ansi1"]], []], DISPATCHER_DID],
  ["what the watch of one of several repos did", { repo: null, watch: null, noRepo: SEVERAL, watches: WATCHES, did: WATCHED.map((line) => ({ ...line, repo: "api" })), didUnread: [{ name: "web", why: FOLDER }], dispatcher: DOES }, [[[`Couldn't read what the watch of web did: ${FOLDER}`, "ansi1"]], [W1, W2]], DISPATCHER_DID],
  ["what the watches of two repos did", { repo: null, watch: null, noRepo: SEVERAL, watches: WATCHES, did: [], didUnread: [{ name: "api", why: "EACCES" }, { name: "web", why: FOLDER }], dispatcher: DOES }, [[["Couldn't read what the watch of api did: EACCES", "ansi1"], [`Couldn't read what the watch of web did: ${FOLDER}`, "ansi1"]], []], DISPATCHER_DID],
  ["the dispatcher", { ...seenIn({ did: WATCHED }, {}), dispatcher: { problem: "EACCES" } }, WATCHES_DID, [[["Couldn't read the dispatcher: EACCES", "ansi1"]], []]],
  ["what the dispatcher did", seenIn({ did: WATCHED }, { didProblem: FOLDER }), WATCHES_DID, [[[`Couldn't read what the dispatcher did: ${FOLDER}`, "ansi1"]], []]],
  ["what either did", seenIn({ didProblem: "EACCES" }, { didProblem: FOLDER }), [[["Couldn't read what the watch did: EACCES", "ansi1"]], []], [[[`Couldn't read what the dispatcher did: ${FOLDER}`, "ansi1"]], []]],
];
for (const [what, seen, watch, dispatcher] of UNREAD) {
  test(`when ${what} can't be read, the Services tile says why above the list, cut to two lines with all of it in its tooltip, and still lists what can be`, async () => {
    const { draw, pick, rows, whys } = await tile(seen);
    const both: Side = [[...watch[0], ...dispatcher[0]], [...watch[1], ...dispatcher[1]].sort(([a], [b]) => (a < b ? 1 : -1))];
    const tests: Side = [dispatcher[0], dispatcher[1].filter((row) => row === D1)];
    for (const [pill, [said, listed]] of [["All", both], ["Watch", watch], ["Dispatcher", dispatcher], ["Tests", tests]] as const) {
      pick(pill);
      assert.deepEqual([whys(), rows()], [said, listed], pill);
      const { ids } = draw();
      assert.equal(ids.has("services-tile-none"), said.length + listed.length === 0, "with a reason, there may be something");
      said.forEach(([text], i) => {
        const why = ids.get(`services-tile-why-${i}`);
        assert.deepEqual([why.mostHigh, why.clips, why.tip], [30, true, text]);
      });
      if (said.length === 0 || listed.length === 0) continue;
      const order = [...ids.keys()];
      assert.ok(order.indexOf("services-tile-unread") < order.indexOf("services-tile-row-0"));
    }
  });
}

test("Pause keeps the Services tile's list and what couldn't be read through later reads, also in a later view, while the icons go on, and Resume shows the list as it stands now", async () => {
  const { made, draw, pick, pause, see, rows, whys, state } = await tile(seenIn({ did: WATCHED }, { did: [], didProblem: FOLDER }));
  const why = [[`Couldn't read what the dispatcher did: ${FOLDER}`, "ansi1"]];
  pause();
  see(seenIn({ running: null, did: [], didProblem: "EACCES" }, { did: DISPATCHED }));
  assert.deepEqual(state(), ["Paused", "hollow muted", "Resume"]);
  for (const view of [draw, made()]) assert.deepEqual([whys(view()), rows(view()), view().ids.get("watch-icon").color], [why, [W1, W2], "dim"]);
  pick("Dispatcher");
  assert.deepEqual([whys(), rows()], [why, []], "a pill goes by the kept list");
  pick("All");
  pause();
  assert.deepEqual([state(), whys(), rows()], [["Live", "ansi2", "Pause"], [["Couldn't read what the watch did: EACCES", "ansi1"]], [D1, D2]]);
});

const START = ["node", "cli.ts", "watch"];
/** What the read for ALL has of a Herdr space: its id, the name of its hive space, or null, the folder that its watches start in, or null, and how the watch of each of its repos stands: its pid, null when none runs, or why it can't be read. */
type Space = [id: string, spaceName: string | null, folder: string | null, repos?: Record<string, number | null | string>, empty?: boolean];
/** That read, as main.js shares it. Herdr calls the spaces one, two and so on. */
const readOf = (spaces: Space[], more: object = {}) => ({
  names: { s1: "one", s2: "two", s3: "three", s4: "four", s5: "five" }, away: [], unread: [], did: [], didUnread: [],
  groups: spaces.map(([herdrSpace, spaceName, folder, , empty = false]) => ({ herdrSpace, spaceName, watch: folder === null ? null : { folder, start: START }, empty })),
  watches: spaces.flatMap(([herdrSpace, spaceName, , repos = {}]) => Object.entries(repos).map(([repo, at]) => ({ herdrSpace, spaceName, repo, running: typeof at === "string" ? null : at !== null, process: typeof at === "number" ? { pid: at, since: SINCE } : null, why: typeof at === "string" ? at : null }))),
  ...more,
});
/** What Herdr keeps while ALL is chosen and `all` was read for it. */
const inAll = (all: object | null) => ({ "hive-all-spaces": { space: "s1" }, "hive-seen-all": all });

/** A space's row: its name, how its watches stand, with the colour, why in the rest of the line, with its colour, or null, and the button, which is in brackets when it is dimmed, or null. */
type SpaceRow = [name: string, words: string, color: string, why: [string, string] | null, button: string | null];
/** The rows of the spaces in what was drawn, in order. */
const spaceRows = ({ ids }: ReturnType<typeof read>): SpaceRow[] => [...ids.keys()].filter((id) => /^services-tile-space-s\d$/.test(id)).map((id) => {
  const at = id.slice("services-tile-space-".length);
  const textOf = (id: string) => read(ids.get(id)).texts[0]!;
  const why = ids.has(`${id}-why`) ? textOf(`${id}-why`) : null;
  const button = ids.has(`services-tile-watch-${at}`) ? ids.get(`services-tile-watch-${at}`) : null;
  const label = button && read(button).texts[0]!.text;
  return [textOf(`${id}-name`).text, textOf(`${id}-words`).text, textOf(`${id}-words`).color!, why && [why.text, why.color!], button && ("click" in button ? label : `(${label})`)];
});

const ON: Space = ["s1", null, "/code/api", { api: 11 }];
const ON_ROW: SpaceRow = ["one", "watch on", "ansi2", null, "Stop"];
const FAILED = "node ended with 1";
/** Each row is what was read for ALL, the spaces' rows, the eye's colour and tooltip, and why over the list, each with its colour. */
const IN_ALL: [what: string, all: object | null, rows: SpaceRow[], eye: Icon, whys?: [string, string][]][] = [
  ["every space's watches run", readOf([ON, ["s2", "beta", "/s/beta", { web: 12, docs: 13 }]]), [ON_ROW, ["beta", "watch on", "ansi2", null, "Stop"]], ["ansi2", "one: watch on\nbeta: watch on"]],
  ["no watch runs", readOf([["s1", null, "/code/api", { api: null }], ["s2", "beta", "/s/beta", { web: null, docs: null }]]), [["one", "watch off", "dim", null, "Start"], ["beta", "watch off", "dim", null, "Start"]], ["dim", "one: watch off\nbeta: watch off"]],
  ["some of one space's run", readOf([["s2", "beta", "/s/beta", { web: 12, docs: null }], ON]), [["beta", "no watch for docs", "blocked", null, "Start"], ON_ROW], ["blocked", "beta: no watch for docs\none: watch on"]],
  ["the watch of one repo can't be read", readOf([ON, ["s2", "beta", "/s/beta", { web: 12, docs: "EISDIR" }]]), [ON_ROW, ["beta", "unknown for docs", "ansi1", ["Couldn't read the watch of docs: EISDIR", "ansi1"], null]], ["ansi1", "one: watch on\nbeta: unknown for docs"]],
  ["the watches of two repos can't be read", readOf([["s2", "beta", "/s/beta", { web: "EACCES", docs: "EISDIR" }]]), [["beta", "unknown for web and docs", "ansi1", ["Couldn't read the watch of web: EACCES · Couldn't read the watch of docs: EISDIR", "ansi1"], null]], ["ansi1", "beta: unknown for web and docs"]],
  ["nothing of one space can be read", readOf([["s2", null, null], ON], { unread: [{ herdrSpace: "s2", repo: null, why: "fatal: no" }] }), [["two", "unknown", "ansi1", ["fatal: no", "ansi1"], null], ON_ROW], ["ansi1", "two: unknown\none: watch on"]],
  ["the one repo of a space can't be opened", readOf([ON, ["s2", "beta", null, { web: "fatal: no" }]], { unread: [{ herdrSpace: "s2", repo: null, why: "no repo" }, { herdrSpace: "s2", repo: "web", why: "fatal: no" }] }), [ON_ROW, ["beta", "unknown for web", "ansi1", ["Couldn't read the watch of web: fatal: no", "ansi1"], null]], ["ansi1", "one: watch on\nbeta: unknown for web"]],
  ["one space is in no repo", readOf([["s2", null, null], ON]), [ON_ROW], ["ansi2", "one: watch on"]],
  ["one is a hive space with no repo", readOf([["s2", null, null, {}, true], ON], { unread: [{ herdrSpace: "s2", repo: null, why: "The space /s has no repo" }] }), [ON_ROW], ["ansi2", "one: watch on"]],
  ["the repos of one space are all an earlier one's", readOf([ON, ["s2", null, "/code/api"]]), [ON_ROW], ["ansi2", "one: watch on"]],
  ["two spaces are of one hive space", readOf([["s1", "acme", "/code/api", { api: 11 }], ["s2", "acme", "/code/web", { web: null }]]), [["acme (one)", "watch on", "ansi2", null, "Stop"], ["acme (two)", "watch off", "dim", null, "Start"]], ["blocked", "acme (one): watch on\nacme (two): watch off"]],
  ["a name and a why have a control character", readOf([["s1", "a\u001bb", "/code/api", { "w\u001bb": "no \u001b" }]]), [["a␛b", "unknown for w␛b", "ansi1", ["Couldn't read the watch of w␛b: no ␛", "ansi1"], null]], ["ansi1", "a␛b: unknown for w␛b"]],
  ["no space has a repo", readOf([["s1", null, null]]), [], ["dim", "No repo"]],
  ["the whole read failed after one that worked", readOf([ON, ["s2", "beta", "/s/beta", { web: null, docs: "EISDIR" }]], { problem: FAILED }), [["one", "unknown", "ansi1", null, null], ["beta", "unknown", "ansi1", null, null]], ["ansi1", `Couldn't read the watches: ${FAILED}\none: unknown\nbeta: unknown`], [[`Couldn't read the watches: ${FAILED}`, "ansi1"]]],
  ["the first read failed", { names: { s1: "one" }, away: [], problem: FAILED }, [], ["ansi1", `Couldn't read the watches: ${FAILED}`], [[`Couldn't read the watches: ${FAILED}`, "ansi1"]]],
  ["nothing has been read yet", null, [], ["dim", "Looking…"]],
  // Until the panel's next look after an update.
  ["an older panel read the spaces without their watches", { ...readOf([ON]), watches: undefined, unread: [{ herdrSpace: "s1", repo: null, why: "The space /s has no repo" }] }, [], ["dim", "Looking…"]],
  ["one space is on another computer", readOf([ON], { away: ["studio"] }), [ON_ROW], ["ansi2", "one: watch on"], [["studio is on another computer, so its watch isn't here.", "dim"]]],
  ["every space is on another computer", readOf([], { away: ["studio", "mini", "air"] }), [], ["dim", "studio, mini and air are on another computer, so their watches aren't here."], [["studio, mini and air are on another computer, so their watches aren't here.", "dim"]]],
];
for (const [what, all, spaces, eye, said = []] of IN_ALL) {
  test(`with ALL chosen, when ${what}, the Services tile has ${spaces.length === 0 ? "no row of a space" : `a row for ${spaces.map(([name]) => name).join(" and ")}`}, and its eye says how they all stand`, async () => {
    const { draw, whys } = await tile(seenIn({ running: null }, {}), inAll(all));
    const drawn = draw();
    assert.deepEqual(spaceRows(drawn), spaces);
    assert.deepEqual([drawn.ids.get("watch-icon").color, drawn.ids.get("watch-icon").tip], eye);
    assert.equal("click" in drawn.ids.get("watch-icon"), false, "one click is not to start or stop the watches of every space");
    assert.deepEqual(whys(drawn), said);
    assert.equal("click" in drawn.ids.get("services-tile-pause"), eye[1] !== "Looking…", "there is something to pause once a read has ended");
    assert.equal(drawn.ids.has("services-tile-spaces"), spaces.length > 0);
    for (const id of drawn.ids.keys()) if (/^services-tile-space-s\d-(name|words|why)$/.test(id)) assert.ok(drawn.ids.get(id).cut && "tip" in drawn.ids.get(id), `${id} is cut, with a tooltip`);
  });
}

test("with ALL chosen, the rows of the spaces are over the pills in Herdr's order, in a box that is as high as four of them and scrolls by itself", async () => {
  const { draw } = await tile(seenIn({}, {}), inAll(readOf(["s3", "s1", "s5", "s2", "s4"].map((id, i): Space => [id, null, `/code/${id}`, { [id]: 11 + i }]))));
  const drawn = draw();
  assert.deepEqual(spaceRows(drawn).map(([name]) => name), ["three", "one", "five", "two", "four"]);
  const { scrollsY, mostHigh, apart, fixed } = drawn.ids.get("services-tile-spaces");
  assert.deepEqual([scrollsY, mostHigh, apart, fixed], [true, 4 * 21 + 3 * 2, 2, true]);
  for (const id of ["s1", "s4"]) assert.deepEqual([drawn.ids.get(`services-tile-space-${id}`).high, drawn.ids.get(`services-tile-space-${id}`).fixed], [21, true]);
  const order = [...drawn.ids.keys()];
  assert.ok(order.indexOf("services-tile-spaces") < order.indexOf("tab-All"));
});

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
/** A click on the button of the space's row as it was drawn, and what it set off. */
const press = (drawn: ReturnType<typeof read>, id: string) => {
  const cx = context();
  drawn.ids.get(`services-tile-watch-${id}`).click({}, cx);
  cx.open = false;
  return cx;
};
/** Each row is a space's folder and its repos. */
const STARTED: [what: string, folder: string, repos: string[]][] = [["one repo", "/code/web", ["web"]], ["several repos", "/s/beta", ["web", "docs"]]];
for (const [what, folder, repos] of STARTED) {
  test(`with ALL chosen, a double click on Start in the row of a space with ${what} opens one tab in that space, and the button is dimmed until the watches run, or for 10 seconds`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW });
    const stands = (running: boolean) => readOf([["s1", null, "/code/api", { api: null }], ["s2", "beta", folder, Object.fromEntries(repos.map((repo, i) => [repo, running ? 12 + i : null]))]]);
    const { draw } = await tile(seenIn({}, {}), inAll(stands(false)));
    const before = draw();
    assert.equal(before.ids.get("services-tile-watch-s2").tip, "Run hive watch in a tab of its own");
    const { timers } = press(before, "s2");
    press(before, "s2"); // It can come before the button is drawn as dimmed.
    assert.deepEqual(world.runs, [["tab.new", { name: "hive watch", space: "s2", folder, argv: START, focus: false }]]);
    const rows = () => spaceRows(draw());
    const other: SpaceRow = ["one", "watch off", "dim", null, "Start"];
    assert.deepEqual(rows(), [other, ["beta", "starting…", "ansi3", null, "(Start)"]]);
    t.mock.timers.setTime(NOW + 9_999);
    assert.deepEqual(rows()[1]!.at(-1), "(Start)");
    world.kept["hive-seen-all"] = stands(true);
    assert.deepEqual(rows(), [other, ["beta", "watch on", "ansi2", null, "Stop"]]);
    world.kept["hive-seen-all"] = stands(false);
    t.mock.timers.setTime(NOW + 10_000);
    assert.deepEqual(rows(), [other, ["beta", "watch off", "dim", null, "Start"]]);
    const cx = context();
    for (const { tick } of timers) tick(cx);
    assert.deepEqual([timers.map(({ ms }: { ms: number }) => ms), cx.notified], [[10_000], 1], "the tile is drawn again then");
  });
}

test("with ALL chosen, a double click on Stop in the row of a space interrupts each of its watches once and no other, and the button is dimmed until they have ended, or for 20 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const stands = (web: number | null, docs: number | null) => readOf([ON, ["s2", "beta", "/s/beta", { web, docs }]]);
  const { draw } = await tile(seenIn({}, {}), inAll(stands(12, 13)));
  const before = draw();
  assert.equal(before.ids.get("services-tile-watch-s2").tip, "Interrupt hive watch, as Ctrl-C does");
  const { timers, spawned } = press(before, "s2");
  press(before, "s2"); // A second Ctrl-C would end them without waiting for their work.
  const stop = ["node", ["/home/herdr/mods/hive/stop.ts", "12", "13"]];
  assert.deepEqual([world.asked, world.runs], [[stop], []]);
  world.reads.shift()({ code: 0, stdout: "", stderr: "" });
  await Promise.all(spawned);
  const rows = () => spaceRows(draw());
  t.mock.timers.setTime(NOW + 19_999);
  assert.deepEqual(rows(), [ON_ROW, ["beta", "stopping…", "ansi3", null, "(Stop)"]]);
  world.kept["hive-seen-all"] = stands(null, null);
  assert.deepEqual(rows(), [ON_ROW, ["beta", "watch off", "dim", null, "Start"]]);
  world.kept["hive-seen-all"] = stands(12, null);
  t.mock.timers.setTime(NOW + 20_000);
  assert.deepEqual(rows()[1], ["beta", "no watch for docs", "blocked", ["The watch of web hasn't stopped yet. Stop again ends it at once, without waiting for its sessions.", "dim"], "Stop"]);
  const cx = context();
  for (const { tick } of timers) tick(cx);
  assert.deepEqual([timers.map(({ ms }: { ms: number }) => ms), cx.notified], [[20_000], 1], "the tile is drawn again then");
});

test("with ALL chosen, a Stop that couldn't interrupt a space's watch says why in red in its row, and can be pressed again", async () => {
  const { draw } = await tile(seenIn({}, {}), inAll(readOf([ON, ["s2", null, "/code/web", { web: 12 }]])));
  const { spawned } = press(draw(), "s2");
  world.reads.shift()({ code: 1, stdout: "", stderr: "Couldn't stop it: no\n" });
  await Promise.all(spawned);
  assert.deepEqual(spaceRows(draw()), [ON_ROW, ["two", "watch on", "ansi2", ["web: Couldn't stop it: no", "ansi1"], "Stop"]]);
  press(draw(), "s2");
  assert.equal(world.asked.length, 2);
});

/** What two spaces' watches did, and why that of a third's repo can't be read, in the read for ALL. */
const ALL_DID = readOf([ON, ["s2", "beta", "/s/beta", { web: 12 }]], {
  did: [...WATCHED.map((line) => ({ ...line, herdrSpace: "s1", spaceName: null, repo: "api" })), { time: at(14, 20, 40), name: "LAB-7", text: "pr is done", herdrSpace: "s2", spaceName: "beta", repo: "web" }],
  didUnread: [{ herdrSpace: "s2", repo: "docs", why: FOLDER }],
});
/** What the active space's own watch did, which the list has only while ALL isn't chosen. */
const OWN = seenIn({ did: [{ time: at(14, 22, 0), name: "LAB-9", text: "of the active space" }] }, { did: DISPATCHED });

test("with ALL chosen, the Services tile lists what the watches of every space did and what the dispatcher did as one list by time, and says what of it can't be read by repo and space", async () => {
  const { draw, pick, pause, see, rows, whys } = await tile(OWN, inAll(ALL_DID));
  const web: Row = ["14:20:40", EYE, "LAB-7", "pr is done"];
  const why = [`Couldn't read what the watch of docs in beta did: ${FOLDER}`, "ansi1"];
  for (const [pill, said, listed] of [["Watch", [why], [W1, web, W2]], ["Dispatcher", [], [D1, D2]], ["Tests", [], [D1]], ["All", [why], [D1, W1, web, D2, W2]]] as const) {
    pick(pill);
    assert.deepEqual([whys(), rows()], [said, listed], pill);
  }
  pause();
  see(seenIn({}, {}));
  world.kept["hive-seen-all"] = readOf([["s1", null, "/code/api", { api: null }]]);
  assert.deepEqual([rows(), whys()], [[D1, W1, web, D2, W2], [why]]);
  assert.deepEqual(spaceRows(draw()), [["one", "watch off", "dim", null, "Start"]], "the rows go on meanwhile");
  pause();
  assert.deepEqual([rows(), whys()], [[], []]);
});

test("with one space chosen, the Services tile has no row of a space and no button, and lists only that space's, also while what was read for ALL is still kept", async () => {
  const { draw, rows } = await tile(OWN, { "hive-all-spaces": null, "hive-seen-all": ALL_DID });
  const { ids } = draw();
  assert.deepEqual([...ids.keys()].filter((id) => /^services-tile-(space|watch)/.test(id)), []);
  assert.deepEqual(rows(), [["14:22:00", EYE, "LAB-9", "of the active space"], D1, D2]);
  assert.equal(ids.get("watch-icon").tip, THREE_RUN[0]![1]);
});

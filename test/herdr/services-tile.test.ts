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

/** The tile as it is just after Herdr started, with `seen` as what the panel last read. */
async function tile(seen: object) {
  fakeHerdr();
  newWorld({ props: { part: "services-tile" }, kept: { "hive-seen": { space: "s1", ...seen } } }); // Read in the space that is active.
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

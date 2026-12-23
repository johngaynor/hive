// Starts hive: none
// The Services tile of the layout hive-v3, drawn as main.js draws it for the
// layout, from what the block at the left of the head row shares.
import assert from "node:assert/strict";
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
const DISPATCHED = [
  { time: at(14, 21, 8), name: "rent-14", text: "Started LAB-137, shard 3 of 3" },
  { time: at(14, 20, 31), name: "rent-13", text: "Ready after 38s" },
];
/** What the panel read in the repo api, in which all three services run. `watch` and `dispatcher` are what differs of those two. */
const seenIn = (watch: object, dispatcher: object) => ({ repo: "/code/api", watch: { running: RUNS, did: [], didProblem: null, ...watch }, dispatcher: { running: RUNS, did: [], didProblem: null, ...dispatcher }, notifier: { running: RUNS } });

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

const PILLS = ["All", "Watch", "Dispatcher"];

/** The tile as it is just after Herdr started, with `seen` as what the panel last read. */
async function tile(seen: object) {
  fakeHerdr();
  newWorld({ props: { part: "services-tile" }, kept: { "hive-seen": seen } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  /** A view of the tile of its own, as Herdr makes one each time that the layout is switched to. */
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
    rows: (): Row[] => {
      const { ids } = draw();
      const rows: Row[] = [];
      for (let i = 0; ids.has(`services-tile-row-${i}`); i++) {
        const row = ids.get(`services-tile-row-${i}`);
        const [time, ...words] = read(row).texts.map(({ text }) => text);
        rows.push([time!, fileOf(row)!, ...words]);
      }
      return rows;
    },
    pressed: (drawn = draw()) => PILLS.filter((pill) => drawn.ids.get(`tab-${pill}`).fill === "foreground"),
    /** What the light says, with its fill, if any, and what the button at the right reads. */
    state: () => {
      const { ids } = draw();
      const light = ids.get("services-tile-light");
      return [...read(ids.get("services-tile-state")).texts.map(({ text }) => text), "fill" in light ? light.fill : `hollow ${light.edge}`, ...read(ids.get("services-tile-pause")).texts.map(({ text }) => text)];
    },
  };
}

test("the Services tile has its title, a green light with Live, the pills All, Watch and Dispatcher with All pressed, and Pause, in the frame of the other tiles", async () => {
  const { draw, pressed, state } = await tile(seenIn({}, {}));
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text), ["Services", "Live", ...PILLS, "Pause", "Nothing yet."]);
  assert.deepEqual([pressed(), state()], [["All"], ["Live", "ansi2", "Pause"]]);
  const { edge, corner } = ids.get("services-tile");
  assert.deepEqual([edge, corner], ["border", 8]);
});

const OFF = { running: null };
const WATCHES = [{ name: "api", running: true, process: RUNS, why: null }, { name: "web", running: false, process: null, why: null }];
/** Each row is what the panel read, and then the colour and the tooltip of the icons of the watch, the dispatcher and the notifier. */
const ICONS: [what: string, seen: object, icons: [color: string, tip: string][]][] = [
  ["run", seenIn({}, {}), [["ansi2", "Watch: Running. api, since 14:02, outside Herdr"], ["ansi2", "Dispatcher: Running. Since 14:02, outside Herdr"], ["ansi2", "Notifier: Running. Since 14:02, outside Herdr"]]],
  ["are off", { repo: "/code/api", watch: OFF, dispatcher: OFF, notifier: OFF }, [["dim", "Watch: Off. The pull requests of api wait until it runs."], ["dim", "Dispatcher: Off. hive test runs the tests at once on this Mac until it runs."], ["dim", "Notifier: Off. The bot's chats are read by nothing until it runs."]]],
  ["can't be read", { repo: null, watch: null, problem: "node ended with 1", dispatcher: { problem: "EACCES" }, notifier: { problem: "EISDIR" } }, [["ansi1", "Watch: Unknown. node ended with 1"], ["ansi1", "Dispatcher: Unknown. EACCES"], ["ansi1", "Notifier: Unknown. EISDIR"]]],
  ["are those of a space with several repos, one of which has no watch", { repo: null, watch: null, watches: WATCHES, did: [], didUnread: [], dispatcher: { running: RUNS }, notifier: OFF }, [["blocked", "Watch: no watch for web"], ["ansi2", "Dispatcher: Running. Since 14:02, outside Herdr"], ["dim", "Notifier: Off. The bot's chats are read by nothing until it runs."]]],
];
for (const [what, seen, icons] of ICONS) {
  test(`the Services tile has the three icons, in the sidebar's colours and with its tooltips, while the services ${what}`, async () => {
    const { ids } = (await tile(seen)).draw();
    const drawn = ["watch", "dispatcher", "notifier"].map((name) => ids.get(`${name}-icon`));
    assert.deepEqual(drawn.map(({ color, tip }) => [color, tip]), icons);
    assert.deepEqual(drawn.map(fileOf), [EYE, QUEUE, "mods/hive/bell.svg"]);
  });
}

test("the Services tile lists what the watch and the dispatcher did, the newest first, each cut to fit with all of it in its tooltip, and only the pressed pill's, which a later view of the tile keeps", async () => {
  const { made, draw, pick, rows, pressed } = await tile(seenIn({ did: WATCHED }, { did: DISPATCHED }));
  assert.deepEqual(rows(), [D1, W1, D2, W2]);
  const { ids } = draw();
  const text = ids.get("services-tile-text-1");
  assert.deepEqual([text.cut, text.tip], [true, LONG]);
  assert.deepEqual([0, 1, 2, 3].map((i) => ids.get(`services-tile-row-${i}`).edge), ["accent", "border", "border", "border"], "the newest is marked");
  for (const [pill, listed] of [["Watch", [W1, W2]], ["Dispatcher", [D1, D2]], ["All", [D1, W1, D2, W2]], ["Watch", [W1, W2]]] as const) {
    pick(pill);
    assert.deepEqual([pressed(), rows()], [[pill], listed]);
  }
  assert.deepEqual(pressed(made()()), ["Watch"]);
});

test("the Services tile lists the newest 200 of what the pressed pill has, in a list that scrolls in the height that is left", async () => {
  const many = (count: number, hour: number) => Array.from({ length: count }, (_, i) => ({ time: new Date(new Date(2026, 0, 5, hour).getTime() - i * 1000).toISOString(), name: "LAB-1", text: `${hour}: ${i}` }));
  const { draw, pick, rows } = await tile(seenIn({ did: many(230, 14) }, { did: many(100, 9) }));
  const texts = () => rows().map((row) => row.at(-1));
  const newest = Array.from({ length: 200 }, (_, i) => `14: ${i}`);
  assert.deepEqual(texts(), newest);
  const { scrollsY, leastHigh } = draw().ids.get("services-tile-list");
  assert.deepEqual([scrollsY, leastHigh], [true, 0]);
  pick("Dispatcher");
  assert.equal(texts().length, 100, "a busy watch doesn't push them out");
});

test("in the folder of a space with several repos, the Services tile lists what the watches of all of them did and what the dispatcher did as one list by time", async () => {
  const did = [...WATCHED.map((line) => ({ ...line, repo: "api" })), { time: at(14, 20, 40), name: "LAB-7", text: "pr is done", repo: "web" }];
  const { pick, rows } = await tile({ repo: null, watch: null, watches: WATCHES, did, didUnread: [], dispatcher: { running: RUNS, did: DISPATCHED }, notifier: OFF });
  const web: Row = ["14:20:40", EYE, "LAB-7", "pr is done"];
  assert.deepEqual(rows(), [D1, W1, web, D2, W2]);
  pick("Watch");
  assert.deepEqual(rows(), [W1, web, W2]);
});

test("the Services tile says Nothing yet. before the first look, and when the pressed pill's service did nothing", async () => {
  const { draw, pick, see } = await tile({});
  const says = () => {
    const { ids } = draw();
    return ids.has("services-tile-none") ? read(ids.get("services-tile-none")).texts : null;
  };
  const NONE = [{ text: "Nothing yet.", color: "dim" }];
  assert.deepEqual(says(), NONE);
  see(seenIn({ did: WATCHED }, {}));
  assert.equal(says(), null);
  pick("Dispatcher");
  assert.deepEqual(says(), NONE);
});

const FOLDER = "EISDIR: illegal operation on a directory, read";
/** Each row is what the panel read, whose service it couldn't read, what the tile says of it, in which colour, and the other's rows. */
const UNREAD: [what: string, seen: object, of: "Watch" | "Dispatcher", says: string, color: string, rows: Row[]][] = [
  ["the repo", { repo: "/code/api", watch: null, problem: "node ended with 1", dispatcher: { running: RUNS, did: DISPATCHED } }, "Watch", "Couldn't read the watch: node ended with 1", "ansi1", [D1, D2]],
  ["a space on another computer", { repo: null, watch: null, problem: "this space is on another computer", away: true, dispatcher: { running: RUNS, did: DISPATCHED } }, "Watch", "Couldn't read the watch: this space is on another computer", "dim", [D1, D2]],
  ["what the watch did", seenIn({ didProblem: FOLDER }, { did: DISPATCHED }), "Watch", `Couldn't read what the watch did: ${FOLDER}`, "ansi1", [D1, D2]],
  ["what the watch of one of several repos did", { repo: null, watch: null, watches: WATCHES, did: [], didUnread: [{ name: "web", why: FOLDER }], dispatcher: { running: RUNS, did: DISPATCHED } }, "Watch", `Couldn't read what the watch of web did: ${FOLDER}`, "ansi1", [D1, D2]],
  ["the dispatcher", { ...seenIn({ did: WATCHED }, {}), dispatcher: { problem: "EACCES" } }, "Dispatcher", "Couldn't read the dispatcher: EACCES", "ansi1", [W1, W2]],
  ["what the dispatcher did", seenIn({ did: WATCHED }, { didProblem: FOLDER }), "Dispatcher", `Couldn't read what the dispatcher did: ${FOLDER}`, "ansi1", [W1, W2]],
];
for (const [what, seen, of, says, color, listed] of UNREAD) {
  test(`when ${what} can't be read, the Services tile says why above the list and still lists the other's: ${says}`, async () => {
    const { draw, pick, rows } = await tile(seen);
    const whys = () => {
      const { ids } = draw();
      return ids.has("services-tile-unread") ? read(ids.get("services-tile-unread")).texts : [];
    };
    assert.deepEqual([whys(), rows()], [[{ text: says, color }], listed]);
    const order = [...draw().ids.keys()];
    assert.ok(order.indexOf("services-tile-unread") < order.indexOf("services-tile-list"));
    pick(of);
    assert.deepEqual([whys(), rows(), draw().ids.has("services-tile-none")], [[{ text: says, color }], [], false], "it may have done something");
    pick(of === "Watch" ? "Dispatcher" : "Watch");
    assert.deepEqual([whys(), rows()], [[], listed]);
  });
}

test("Pause keeps the Services tile's list and what couldn't be read through later reads, also in a later view, while the icons go on, and Resume shows the list as it stands now", async () => {
  const { made, draw, pick, pause, see, rows, state } = await tile(seenIn({ did: WATCHED }, { did: [DISPATCHED[1]!] }));
  pause();
  see(seenIn({ running: null, did: [], didProblem: FOLDER }, { did: DISPATCHED }));
  assert.deepEqual([state(), rows()], [["Paused", "hollow muted", "Resume"], [W1, D2, W2]]);
  assert.deepEqual([draw().ids.has("services-tile-unread"), draw().ids.get("watch-icon").color], [false, "dim"]);
  assert.deepEqual(read(made()().ids.get("services-tile-state")).texts.map(({ text }) => text), ["Paused"]);
  pick("Dispatcher");
  assert.deepEqual(rows(), [D2], "a pill goes by the kept list");
  pick("All");
  pause();
  assert.deepEqual([state(), rows(), draw().ids.has("services-tile-unread")], [["Live", "ansi2", "Pause"], [D1, D2], true]);
});

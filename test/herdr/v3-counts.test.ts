// Starts hive: none
// The six counts in the head row of the layout hive-v3, drawn from what the other
// parts of V3 read and share, beside the tiles and the widget that four of them come from.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const V3 = JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));
/** The node `id` in `node`, or undefined. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));

type Ended = { code: number; stdout: string; stderr: string };
const says = (data: object | null): Ended => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const FAILS: Ended = { code: 1, stdout: "", stderr: "Error: it broke\n" };

const card = (name: string, status: string, more: object = {}) => ({ id: null, title: name, name, folder: `/code/${name}`, status, text: "", since: 0, steps: ["plan", "build"], at: 1, asks: null, resume: null, answer: null, stop: null, ...more });
const cardsOf = (cards: object[], more: object = {}) => says({ repo: "/code/api", label: null, cards, watch: null, version: "1.2.3", ...more });
const machine = (name: string, state: string) => ({ name, state, text: state, more: null, since: null, tests: state === "busy" ? { ended: 1, failed: 0, all: 2 } : null });
const testsOf = (waiting: number, ...states: string[]) => says({ name: null, dispatcher: true, waiting, rows: states.map((state, i) => machine(`mini-${i}`, state)) });
const LATER = Date.UTC(2100);
const account = (name: string, used: number, resetsAt = LATER) => ({ name, folders: [null], limits: { asOf: LATER, weekly: { used, resets: "Mon 6am", resetsAt } }, problem: null });
const limitsOf = (...accounts: object[]) => says({ accounts });

/** How the reads of each script end, the first first. One with no more ends goes on. */
type Ends = { "cards.ts": Ended[]; "tests.ts": Ended[]; "limits.ts": Ended[]; "rented-totals.ts": Ended[] };

/** V3 as Herdr starts it with `kept` from its last run, once its reads have ended as `ends` says. `draw` gives what the part of that name draws. */
async function v3(kept: object, ends: Partial<Ends>) {
  fakeHerdr();
  newWorld({ layout: structuredClone(V3), kept: { "hive-bar-off": ["machines", "wifi"], ...kept } });
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const cxs: ReturnType<typeof context>[] = [];
  const parts = Object.fromEntries(["reader", "views", "needs", "test-runs", "bar", "issues", "services-tile"].map((part) => {
    world.props = { part };
    const cx = context();
    cxs.push(cx);
    const view: any = new Hive();
    view.init({}, cx);
    return [part, view];
  }));
  const end = async (script: string, how: Ended) => {
    world.reads[world.asked.map(([, [file]]: [string, string[]]) => path.basename(file!)).lastIndexOf(script)](how);
    await new Promise(setImmediate);
  };
  /** Has the reads that run now end as the first of each script in `ends` says, and then, each time after the timers have gone off once, as the next ones say. */
  const rounds = async (ends: Partial<Ends>) => {
    for (let round = 0; round < Math.max(0, ...Object.values(ends).map(({ length }) => length)); round++) {
      if (round > 0) tick();
      for (const [script, all] of Object.entries(ends)) {
        const how = all[round];
        if (how === undefined) continue;
        await end(script, how);
        if (script === "cards.ts" && how === FAILS) await end(script, FAILS); // It then reads what is of no repo.
      }
    }
  };
  const tick = () => {
    for (const cx of cxs) for (const { tick } of cx.timers) tick(cx);
  };
  await rounds(ends);
  return { draw: (part: string) => drawn(parts[part].render(context())), tick, rounds };
}

const NAMES = ["needs", "working", "rented", "tests", "weekly", "today"];
/** The six counts of what the head row draws, each as one line. */
const counts = ({ ids }: ReturnType<typeof drawn>) => NAMES.map((name) => drawn(ids.get(`v3-count-${name}`)).texts.map(({ text }) => text).join(" "));

const CARDS = [
  card("asks", "Asking", { asks: { key: "q1" } }),
  card("answered", "Asking", { asks: { key: "q2" } }), // Its answer is on its way, so it is working.
  card("stuck", "Stuck"),
  card("pull", "See PR"),
  ...["w1", "w2", "w3", "w4"].map((name) => card(name, "Working")),
  card("done", "Finished"),
];
/** Each row is how many runs wait, whether the bar shows, and the words of the count of the tests. */
const WAITS: [waiting: number, bar: boolean, words: string][] = [[0, true, "tests"], [1, false, "tests, 1 waits"], [3, true, "tests, 3 wait"]];
for (const [waiting, bar, words] of WAITS) {
  test(`in hive-v3, with ${waiting} waiting and the bar ${bar ? "on" : "off"}, the head row has the figures of the tiles Needs you and Test runs and that of the picked account in the Usage widget, and ends the tests' with "${words}"`, async () => {
    const { draw } = await v3(
      { "hive-bar": bar, "hive-bar-size": "regular", "hive-answers": { q2: "Yes" }, "hive-usage-pick": "b@acme.test" },
      { "cards.ts": [cardsOf(CARDS)], "tests.ts": [testsOf(waiting, "idle", "busy", "busy", "off", "unreachable", "idle", "idle")], "limits.ts": [limitsOf(account("me@acme.test", 9), account("b@acme.test", 56))], "rented-totals.ts": [RENTED] },
    );
    const head = draw("views");
    assert.deepEqual(counts(head), ["3 need you", "5 working", "3 rented $0.68/h", `2/5 ${words}`, "56% weekly", "$4.20 rented today"]);
    const [needs, working, rented, tests, weekly, today] =NAMES.map((name) => drawn(head.ids.get(`v3-count-${name}`)).texts);

    assert.deepEqual(needs![0], drawn(draw("needs").ids.get("needs-figures")).texts[2], "the count of the tile, in its colour");
    assert.equal(needs![0]!.color, "blocked");
    const [running, machines] = drawn(draw("test-runs").ids.get("runs-head")).texts.slice(1);
    assert.equal(tests![0]!.text, `${running!.text}${machines!.text}`);
    assert.equal(weekly![0]!.text, drawn(draw("bar").ids.get("bar-usage-1-figure")).texts[0]!.text);

    assert.deepEqual([working, tests, weekly, today].map((texts) => texts![0]!.color), ["accent", "foreground", "foreground", "foreground"]);
    assert.deepEqual(rented, [{ text: "3", color: "accent" }, { text: "rented", color: "accent" }, { text: "$0.68/h", color: "foreground" }]);
    for (const name of NAMES) {
      const count = head.ids.get(`v3-count-${name}`);
      const [figure, said] = count.kids;
      const isPill = name === "rented";
      assert.deepEqual([figure.font, figure.textSize, figure.bold, said.color], ["JetBrains Mono", 15, true, isPill ? "accent" : "muted"], name);
      // Any name that isn't there reads as a method of the kit's.
      assert.deepEqual(["edge", "edgeWide", "edgeDashed", "corner", "high"].map((key) => (key in count ? count[key] : null)), isPill ? ["accent", 1, true, 6, 22] : [null, null, null, null, null], `${name}: only the rented ones are in a pill`);
    }
    assert.equal(head.ids.get("v3-count-rented").kids[2].font, "JetBrains Mono", "the price");
  });
}

test("in hive-v3, the head row has the same counts while Compute shows, and goes on with what is read then", async (t) => {
  const { draw, tick, rounds } = await v3({}, { ...ZERO, "cards.ts": [cardsOf(CARDS)] });
  world.answer = (what: string, asked: any) => {
    if (what === "layout.select") find(world.layout, asked.stack).active = asked.child;
  };
  const pick = (view: string) => draw("views").ids.get(`v3-view-${view}`).click({}, context());
  t.after(() => pick("overview")); // The mod keeps the choice for as long as it runs.
  const before = counts(draw("views"));
  await pick("compute");
  assert.equal(draw("views").ids.get("v3-view-compute").fill, "selected");
  assert.deepEqual(counts(draw("views")), before);
  assert.deepEqual(before, ["4 need you", "4 working", "0 rented $0.00/h", "0/1 tests", "0% weekly", "$0.00 rented today"]);
  tick();
  await rounds({ "cards.ts": [cardsOf(BUSY)], "tests.ts": [testsOf(2, "busy", "idle", "idle")], "limits.ts": [limitsOf(account("me@acme.test", 56))], "rented-totals.ts": [says({ count: 1, hour: 0.17, today: 4.37 })] });
  assert.deepEqual(counts(draw("views")), ["1 need you", "1 working", "1 rented $0.17/h", "1/3 tests, 2 wait", "56% weekly", "$4.37 rented today"]);
});

/** A space with several repos, whose hive.yaml files name the teams LAB and WEB, as cards.ts gives it. */
const SHOP = { repo: null, label: "Space/shop", noRepo: "The space /s/shop has more than one repo.", repos: [{ name: "api", folder: "/code/api" }, { name: "web", folder: "/code/web" }], across: { folder: "/s/shop", teams: ["LAB", "WEB"], repos: [], unread: [] }, watches: [{ name: "api", running: false, process: null, why: null }], did: [], didUnread: [], dispatcher: { running: null, did: [] } };
/** Each row is the teams that are set in the settings, by the id of the space. */
const SET: [what: string, teams: object][] = [["no team", {}], ["another team", { s1: "OPS" }]];
for (const [what, teams] of SET) {
  test(`as hive-v3 starts in a space whose repos name their teams, with ${what} set in the settings, no part says of what isn't read yet that there is none, and the issues of the repos' teams are the first to be read`, async () => {
    const { draw, rounds } = await v3({ "hive-seen": { ...SHOP, space: "s1", cards: [] }, "hive-waiting": 4, "hive-machines": [machine("mini-0", "busy")], "hive-teams": teams, "hive-bar": true, "hive-bar-size": "regular", "hive-bar-off": ["wifi"] }, {});
    const says = (part: string) => draw(part).texts.map(({ text }) => text);
    const waits = () => drawn(draw("bar").ids.get("bar-waits")).texts.map(({ text }) => text).join("");
    const teamsRead = () => world.asked.map(([, args]: [string, string[]]) => args).filter(([file]: string[]) => path.basename(file!) === "issues.ts").map((args: string[]) => args.slice(1));
    const LOOKING = "Looking for the space's Linear team.";
    const none = (texts: string[]) => texts.filter((text) => /^(This space has no Linear team|Reading the open issues|Nothing yet)/.test(text));

    assert.deepEqual([says("issues").includes(LOOKING), none(says("issues")), teamsRead()], [true, [], []]);
    assert.deepEqual([says("services-tile").includes("Looking…"), none(says("services-tile"))], [true, []]);
    assert.ok(!("click" in draw("services-tile").ids.get("services-tile-pause")), "an empty list can't be kept");
    assert.equal(waits(), "– runs wait");

    await rounds({ "cards.ts": [cardsOf([], SHOP)], "tests.ts": [testsOf(2, "busy")] });
    assert.ok(says("issues").includes("Reading the open issues of LAB and WEB."));
    assert.deepEqual(teamsRead(), [["LAB", "WEB"]]);
    assert.deepEqual([says("services-tile").includes("Nothing yet."), "click" in draw("services-tile").ids.get("services-tile-pause")], [true, true]);
    assert.equal(waits(), "2 runs wait");

    world.space = "s2"; // What was read is still of the space before.
    assert.deepEqual([says("issues").includes(LOOKING), none(says("issues"))], [true, []]);
  });
}

test("a Test runs tile that is made while Vibe is on leaves the machines and the queue that the Tests section shares", async () => {
  fakeHerdr();
  const machines = [machine("mini-0", "busy")];
  newWorld({ layout: JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive.json"), "utf8")), kept: { "hive-machines": machines, "hive-waiting": 2 } });
  const { RunsTile }: any = await import("../../herdr/mods/hive/runs-tile.js");
  new RunsTile(context());
  assert.deepEqual([world.kept["hive-machines"], world.kept["hive-waiting"]], [machines, 2]);
});

const IDLE = [card("pull-open", "On PR"), card("done", "Finished")];
const BUSY = [card("stuck", "Stuck"), card("works", "Working")];
const SEVERAL = { repo: null, repos: [{ name: "api", folder: "/code/api" }, { name: "web", folder: "/code/web" }], unread: [{ name: "web", why: "It is broken." }] };
/** What Herdr kept from its last run. */
const OLD = {
  "hive-seen": { repo: "/code/api", cards: BUSY },
  "hive-machines": [machine("mini-0", "busy")],
  "hive-waiting": 2,
  "hive-usage": [account("me@acme.test", 88)],
  "hive-rented-totals": { count: 9, hour: 1.53, today: 8.8 },
};
/** Reads that find that everything is 0. */
const ZERO: Ends = { "cards.ts": [cardsOf([])], "tests.ts": [testsOf(0, "idle")], "limits.ts": [limitsOf(account("me@acme.test", 0))], "rented-totals.ts": [says({ count: 0, hour: 0, today: 0 })] };
const RENTED = says({ count: 3, hour: 0.68, today: 4.2 });
const USED = limitsOf(account("me@acme.test", 56));
const NO_FIGURES = ["– need you", "– working", "– rented –/h", "– tests", "– weekly", "– rented today"];
/** Each row is what Herdr kept, how the reads end, and the six counts. */
const KNOWN: [what: string, kept: object, ends: Partial<Ends>, counts: string[]][] = [
  ["everything known to be 0", {}, ZERO, ["0 need you", "0 working", "0 rented $0.00/h", "0/1 tests", "0% weekly", "$0.00 rented today"]],
  ["nothing read yet", {}, {}, NO_FIGURES],
  ["nothing read yet and old figures kept from Herdr's last run", OLD, {}, NO_FIGURES],
  ["a first read of the cards that failed", {}, { ...ZERO, "cards.ts": [FAILS] }, ["– need you", "– working", "0 rented $0.00/h", "0/1 tests", "0% weekly", "$0.00 rented today"]],
  ["a read of the cards that failed after one of only idle cards", {}, { ...ZERO, "cards.ts": [cardsOf(IDLE), FAILS] }, ["– need you", "– working", "0 rented $0.00/h", "0/1 tests", "0% weekly", "$0.00 rented today"]],
  ["a read of the cards that failed after one of cards that need you and work", {}, { ...ZERO, "cards.ts": [cardsOf(BUSY), FAILS] }, ["1 need you", "1 working", "0 rented $0.00/h", "0/1 tests", "0% weekly", "$0.00 rented today"]],
  ["a repo that can't be read beside one with a stuck card", {}, { ...ZERO, "cards.ts": [cardsOf([card("stuck", "Stuck")], SEVERAL)] }, ["1 need you", "– working", "0 rented $0.00/h", "0/1 tests", "0% weekly", "$0.00 rented today"]],
  ["a dispatcher that can't say, after runs that waited", {}, { ...ZERO, "tests.ts": [testsOf(2, "busy"), says({ name: null, problem: "The dispatcher gave no answer." })] }, ["0 need you", "0 working", "0 rented $0.00/h", "– tests", "0% weekly", "$0.00 rented today"]],
  ["a read of the machines that failed after one with runs that waited", {}, { ...ZERO, "tests.ts": [testsOf(2, "busy"), FAILS] }, ["0 need you", "0 working", "0 rented $0.00/h", "– tests", "0% weekly", "$0.00 rented today"]],
  ["machines that are all off or unreachable", {}, { ...ZERO, "tests.ts": [testsOf(0, "off", "unreachable")] }, ["0 need you", "0 working", "0 rented $0.00/h", "0/0 tests", "0% weekly", "$0.00 rented today"]],
  ["an account that is signed out after a read of its figure", {}, { ...ZERO, "limits.ts": [USED, limitsOf({ name: null, folders: [null], limits: null, problem: null })] }, ["0 need you", "0 working", "0 rented $0.00/h", "0/1 tests", "– weekly", "$0.00 rented today"]],
  ["a read of the limits that failed after one with a figure", {}, { ...ZERO, "limits.ts": [USED, FAILS] }, ["0 need you", "0 working", "0 rented $0.00/h", "0/1 tests", "– weekly", "$0.00 rented today"]],
  ["a week that has started again since", {}, { ...ZERO, "limits.ts": [limitsOf(account("me@acme.test", 56, 1))] }, ["0 need you", "0 working", "0 rented $0.00/h", "0/1 tests", "– weekly", "$0.00 rented today"]],
  ["no dispatcher, or one that can't say, after a read of what is rented", {}, { ...ZERO, "rented-totals.ts": [RENTED, says(null)] }, ["0 need you", "0 working", "– rented –/h", "0/1 tests", "0% weekly", "– rented today"]],
  ["a read of what is rented that failed after one with figures", {}, { ...ZERO, "rented-totals.ts": [RENTED, FAILS] }, ["0 need you", "0 working", "– rented –/h", "0/1 tests", "0% weekly", "– rented today"]],
  ["a read of what is rented whose output was cut off after one with figures", {}, { ...ZERO, "rented-totals.ts": [RENTED, { code: 0, stdout: '{"cou', stderr: "" }] }, ["0 need you", "0 working", "– rented –/h", "0/1 tests", "0% weekly", "– rented today"]],
  ["a read of what is rented that worked after one whose output was cut off", {}, { ...ZERO, "rented-totals.ts": [{ code: 0, stdout: '{"cou', stderr: "" }, RENTED] }, ["0 need you", "0 working", "3 rented $0.68/h", "0/1 tests", "0% weekly", "$4.20 rented today"]],
  ["a dispatcher of an older hive, which doesn't say what all cost today", {}, { ...ZERO, "rented-totals.ts": [says({ count: 2, hour: 0.34, today: null })] }, ["0 need you", "0 working", "2 rented $0.34/h", "0/1 tests", "0% weekly", "– rented today"]],
];
for (const [what, kept, ends, expected] of KNOWN) {
  test(`in hive-v3, with ${what}, the counts of the head row are ${expected.join(", ")}`, async () => {
    const { draw } = await v3(kept, ends);
    const head = draw("views");
    assert.deepEqual(counts(head), expected);
    assert.deepEqual(drawn(head.ids.get("v3-count-needs")).texts[0], drawn(draw("needs").ids.get("needs-figures")).texts[2], "as in the tile Needs you");
  });
}

test("in hive-v3, with too little room for the head row, the space around the counts goes first, then the counts from the right end, and what is at both ends keeps its own", async () => {
  const { draw } = await v3({}, ZERO);
  const { ids } = draw("views");
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const [logo, selector, toggle, left, box, right, end, ...more] = new ViewsHead().draw(THEME).kids;
  assert.equal(more.length, 0);
  assert.deepEqual([logo, selector, toggle].map(({ elementId, fixed }) => [elementId, fixed]), [["v3-logo", true], ["space-selector", true], ["v3-switch", true]]);
  for (const space of [left, right]) assert.deepEqual([space.grows, space.kids], [true, []], "as much on both sides, so that the counts are in the middle");
  assert.equal(box.elementId, "v3-counts");
  assert.deepEqual([box.leastWide, box.clips, "fixed" in box, "grows" in box, "centred" in box, "wraps" in box], [0, true, false, false, false, false], "it gives up its room, and cuts off what is at its right end");
  assert.deepEqual(box.kids.map(({ elementId, fixed }: any) => [elementId, fixed]), NAMES.map((name) => [`v3-count-${name}`, true]), "no count is squeezed");
  assert.equal(end.fixed, true);
  assert.deepEqual(["view-layout-vibe", "view-layout-v3"].filter((id) => !drawn(end).ids.has(id) || !ids.has(id)), []);
});

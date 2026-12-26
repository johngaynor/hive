// Starts hive: none
// How far the tests of a card are, in its row of the list Agents, as the section of
// issues-section.js draws it from what cards.ts gives and, on several machines, from
// what tests.ts prints, and the button of a card whose step the human has. The rest of
// that list is in agents.test.ts, what cards.ts gives in herdr.test.ts, what tests.ts
// prints in test/runner/stands.test.ts, and which tab the button goes to in tabs.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const FOLDER = "/code/api-worktrees/export";
/** A card whose step runs on Opus, as cards.ts gives it but for its `tests`. */
const working = (text: string, more: object = {}) => ({ id: "LAB-1", title: "Export orders", name: "export", folder: FOLDER, status: "Working", text, since: 1000, steps: ["plan", "build"], at: 1, model: "opus", cost: null, pid: 7, asks: null, link: null, resume: null, answer: null, said: null, clear: null, stop: { key: "s1", command: ["node", "cli.ts", "stop"] }, follow: ["node", "cli.ts", "follow"], ...more });

/** The section with these cards read and its pill Agents picked, and what `draw` then draws of it. */
async function agents(...cards: object[]) {
  newWorld();
  fakeHerdr();
  (globalThis as any).window = { paint_path: (_shape: unknown, color: string) => ({ size_full: () => ({ kids: [], elementId: "stripes", color }) }) }; // Herdr's own.
  const { IssuesSection } = await import("../../herdr/mods/hive/issues-section.js");
  const section: any = new IssuesSection(context());
  const draw = () => read(section.draw(THEME, false, 600, 400, context()));
  draw().ids.get("tab-Agents").click({}, context());
  world.kept["hive-seen"] = { repo: "/code/api", cards };
  return { section, draw };
}
/** Has the panel read what tests.ts printed, as the tile Test runs does, so that the section draws the machines that this shares. TypeScript takes the file for tests.ts, which is beside it. */
async function stand(printed: object): Promise<void> {
  const { readTests }: any = await import("../../herdr/mods/hive/tests.js");
  const ends = readTests();
  world.reads.at(-1)({ code: 0, stdout: JSON.stringify({ name: null, ...printed }), stderr: "" });
  await ends;
}
/** What tests.ts prints of these machines. */
const machines = (...rows: object[]) => ({ dispatcher: true, waiting: 0, rows });
const said = (tree: any) => read(tree).texts.map(({ text, color }) => `${text}:${color}`);
/** The ids of what was drawn that start with `start`. An element with none has a method in its place. */
const idsOf = (ids: Map<string, any>, start: string) => [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith(start));
/** How far the bar in this box is filled, or "stripes". */
const filled = (box: any): string => (read(box).ids.has("stripes") ? "stripes" : box.kids[0].kids[0].wide);
/** The same of the one bar of a card, which its row starts with. */
const barIn = (row: any) => filled(row.kids[0]);
/** The column of a card's row that has its line, and under it how far its tests are. */
const columnOf = (ids: Map<string, any>) => ids.get(`card-${FOLDER}`).kids.find((kid: any) => read(kid).ids.has(`text-${FOLDER}`));

const LINE = "build, running the tests on mini · 2 subagents";
const HALF = `${(100 * 143) / 185}%`;
/** Each row is how far the tests of a card are, the count in its text, and how its bar is filled, what failed and the count beside it. */
const BARS: [what: string, tests: { ended: number; failed: number; all: number | null; about: boolean }, inText: string, bar: string, failed: string | null, count: string][] = [
  ["143 of a reported total, of which 1 failed", { ended: 143, failed: 1, all: 185, about: false }, ": 143 of 185, 1 failed", HALF, "1 failed", "143/185"],
  ["143 of an estimated total", { ended: 143, failed: 0, all: 185, about: true }, ": 143 of about 185", HALF, null, "143/~185"],
  ["143 of no known total, of which 2 failed", { ended: 143, failed: 2, all: null, about: true }, ": 143 so far, 2 failed", "stripes", "2 failed", "143"],
  ["87, more than the total that they report,", { ended: 87, failed: 0, all: null, about: false }, ": 87 so far", "stripes", null, "87"],
  ["none yet of a reported total", { ended: 0, failed: 0, all: 185, about: false }, "", "0%", null, "0/185"],
  ["none yet of an estimated total", { ended: 0, failed: 0, all: 185, about: true }, "", "0%", null, "0/~185"],
  ["none yet of no known total", { ended: 0, failed: 0, all: null, about: true }, "", "stripes", null, ""],
];
for (const [what, tests, inText, bar, failed, count] of BARS) {
  test(`a card of whose tests ${what} have ended has a bar, what failed and the count under its line, over why Stop failed, and the count is only in the line's tooltip`, async () => {
    const text = LINE.replace(" ·", `${inText} ·`);
    const { section, draw } = await agents(working(text, { tests: { ...tests, line: LINE } }));
    section.presses.set("s1", { pid: 7, ended: Date.now(), why: "Its agent is still at work." });
    const { ids } = draw();
    const [row, line] = [ids.get(`tests-${FOLDER}`), ids.get(`text-${FOLDER}`)];
    assert.deepEqual([line.kids, line.tip], [[`Opus · ${LINE}`], `Opus · ${text}`]);

    assert.deepEqual([row.kids[0].elementId, barIn(row)], [`tests-bar-${FOLDER}`, bar]);
    assert.deepEqual(said(row), [...(failed === null ? [] : [`${failed}:ansi1`]), `${count}:muted`], "in that order after the bar");
    const its = row.kids.at(-1);
    assert.deepEqual([its.font, its.textSize], ["JetBrains Mono", 11]);
    if (failed !== null) assert.equal(row.kids[1].bold, true);
    assert.deepEqual([row.stacked, row.spans, row.wraps, row.kids[0].grows], ["across", true, true, true], "the bar takes the room that is left, and what doesn't fit wraps");

    const { stacked, kids: column } = columnOf(ids);
    assert.deepEqual([stacked, column.indexOf(row)], ["down", 2]);
    assert.ok(column[1].kids.includes(line), "right under the line");
    assert.deepEqual(said(column[3]), ["Its agent is still at work.:ansi1"]);
  });
}

/** A machine that runs tests of the card, or of the one in `checkout`, as tests.ts prints it. */
const at = (name: string, shard: string, tests: object | null, more: object = {}) => ({ name, state: "busy", text: "export · build", more: null, since: 1000, checkout: FOLDER, areas: [], shard, tests, ...more });
const idle = (name: string) => ({ name, state: "idle", text: "idle", more: null, since: 1000, tests: null });
const OTHERS = { checkout: "/code/other" };
/** That many machines, each at a shard of the card's tests, the last shard first, so that the first machines aren't those of the first shards. */
const shards = (of: number) => Array.from({ length: of }, (_, i) => at(`rent-${i + 1}`, `${i + 1}/${of}`, { ended: i + 1, failed: 0, all: 100 })).reverse();

/** A machine's row under a card: its tag, or null for none, the name that it has and the whole one, how its bar is filled, what failed, or null for none, and the count. */
type Part = [tag: string | null, name: string, whole: string, bar: string, failed: string | null, count: string];
/** The rows of the first 8 shards of `shards(of)`. */
const first8 = (of: number) => Array.from({ length: 8 }, (_, i): Part => [`${i + 1}/${of}`, `rent-${i + 1}`, `rent-${i + 1}`, `${i + 1}%`, null, `${i + 1}/100`]);
/** Each row is the machines that tests.ts prints, the rows that the card then has, the last line under those, or null for none, and how wide the columns of the tags and of the names are. */
const PARTS: [what: string, rows: object[], parts: Part[], last: string | null, tags: number, names: number][] = [
  [
    "3 machines at its shards, beside an idle one and one at another card's",
    [
      at("this Mac", "3/3", { ended: 87, failed: 0, all: null }),
      idle("mini-1"),
      at("john@mini-2", "1/3", { ended: 40, failed: 2, all: 80 }),
      at("mini-3", "2/3", { ended: 5, failed: 0, all: 9 }, OTHERS),
      at("ubuntu@rent-51549", "2/3", { ended: 30, failed: 0, all: 120 }, { about: true }),
    ],
    [["1/3", "mini-2", "john@mini-2", "50%", "2 failed", "40/80"], ["2/3", "rent-51549", "ubuntu@rent-51549", "25%", null, "30/~120"], ["3/3", "this Mac", "this Mac", "stripes", null, "87"]],
    null, 32, 70,
  ],
  [
    "2 machines at shards whose numbers have one digit and two",
    [at("mini-1", "10/12", { ended: 1, failed: 0, all: 4 }), at("mini-2", "2/12", { ended: 0, failed: 0, all: 4 })],
    [["2/12", "mini-2", "mini-2", "0%", null, "0/4"], ["10/12", "mini-1", "mini-1", "25%", null, "1/4"]],
    null, 44, 54,
  ],
  [
    "a machine at a shard, one at no shard with no count, and another at no shard",
    [at("mini-1", "1/2", { ended: 1, failed: 1, all: 5 }), at("this-one-has-a-long-name", "", null), at("mini-2", "", { ended: 3, failed: 0, all: 5 })],
    [[null, "this-one-has-a-long-name", "this-one-has-a-long-name", "stripes", null, ""], [null, "mini-2", "mini-2", "60%", null, "3/5"], ["1/2", "mini-1", "mini-1", "20%", "1 failed", "1/5"]],
    null, 32, 84,
  ],
  ["8 machines", shards(8), first8(8), null, 32, 54],
  ["10 machines", shards(10), first8(10), "and 2 more", 38, 54],
];
for (const [what, rows, parts, last, tags, names] of PARTS) {
  test(`a card whose tests run on ${what} has a row for ${last === null ? "each" : "the first 8, and how many more there are,"} under its line in the order of the shards, in place of the one bar`, async () => {
    const { section, draw } = await agents(working(LINE, { tests: { ended: 143, failed: 9, all: 555, about: false, line: LINE } }));
    section.presses.set("s1", { pid: 7, ended: Date.now(), why: "Its agent is still at work." });
    await stand(machines(...rows));
    const { ids } = draw();
    const stack = ids.get(`tests-${FOLDER}`);
    const drawn = parts.map((_, i) => ids.get(`tests-${FOLDER}-${i}`));
    assert.deepEqual(stack.kids.slice(0, parts.length).map((row: any) => row.elementId), drawn.map((row) => row.elementId));
    assert.equal(stack.stacked, "down", "the rows are under each other");
    assert.deepEqual(stack.kids.slice(parts.length).map((line: any) => [...said(line), line.textSize]), last === null ? [] : [[`${last}:muted`, 11]]);

    parts.forEach(([tag, name, whole, bar, failed, count], i) => {
      const [row, id] = [drawn[i], `tests-${FOLDER}-${i}`];
      const [tagBox, itsName, itsBar] = row.kids;
      assert.deepEqual(said(row), [...(tag === null ? [] : [`${tag}:muted`]), `${name}:muted`, ...(failed === null ? [] : [`${failed}:ansi1`]), `${count}:muted`], "in that order");
      assert.deepEqual([itsName.elementId, itsBar.elementId, filled(itsBar)], [`${id}-name`, `${id}-bar`, bar], "the bar is after the name");
      assert.deepEqual([ids.get(`${id}-shard`)?.tip, itsName.tip], [tag === null ? undefined : `Shard ${tag.replace("/", " of ")}`, whole]);
      assert.deepEqual([tagBox.fixed, tagBox.wide, itsName.fixed, itsName.wide], [true, tags, true, names], "so that the bars start in line");
      assert.deepEqual([row.stacked, row.spans, row.wraps, itsBar.grows], ["across", true, true, true], "the bar takes the room that is left, and what doesn't fit wraps");
      const its = row.kids.at(-1);
      assert.deepEqual([its.font, its.textSize], ["JetBrains Mono", 11]);
    });

    const { stacked, kids: column } = columnOf(ids);
    assert.deepEqual([stacked, column.indexOf(stack)], ["down", 2], "right under the line");
    assert.deepEqual(said(column[3]), ["Its agent is still at work.:ansi1"]);
    assert.ok(!said(ids.get(`card-${FOLDER}`)).includes("143/555:muted"), "the count of all the parts together isn't there");
  });
}

/** Each row is what tests.ts prints, after it had 2 machines at the card's tests, while the card has the one bar. */
const ONE_BAR: [when: string, printed: object][] = [
  ["only one machine runs a part of them", machines(idle("this Mac"), at("mini-1", "2/3", { ended: 5, failed: 2, all: 60 }))],
  ["the machines are all at the tests of other cards", machines(at("this Mac", "1/2", { ended: 5, failed: 2, all: 60 }, OTHERS), at("mini-1", "2/2", { ended: 6, failed: 2, all: 60 }, OTHERS))],
  ["the dispatcher can't say how its machines stand", { problem: "The dispatcher gave no answer in 5 seconds." }],
];
for (const [when, printed] of ONE_BAR) {
  test(`a card whose tests run has one bar again, of its own count, with no tag and no name, when ${when}`, async () => {
    const { draw } = await agents(working(LINE, { tests: { ended: 143, failed: 1, all: 185, about: true, line: LINE } }));
    await stand(machines(...shards(2)));
    assert.ok(draw().ids.has(`tests-${FOLDER}-1`), "2 machines had a row each");
    await stand(printed);
    const { ids } = draw();
    const row = ids.get(`tests-${FOLDER}`);
    assert.deepEqual([barIn(row), ...said(row)], [HALF, "1 failed:ansi1", "143/~185:muted"]);
    assert.deepEqual(idsOf(ids, "tests-"), [`tests-${FOLDER}`, `tests-bar-${FOLDER}`]);
  });
}

/** Each row is a card with no bar, by its text and what else it has. */
const NO_BAR: [what: string, text: string, more: object][] = [
  ["that waits to run its tests", "build, waiting to run the tests, 2nd in line", { tests: null }],
  ["that an older panel read, with no such field", "build, running the tests on mini: 143 of about 185, 1 failed", {}],
];
for (const [what, text, more] of NO_BAR) {
  test(`a card ${what} has no bar, and its whole text as its line, also while 2 machines have a run of its tests`, async () => {
    const { draw } = await agents(working(text, more));
    await stand(machines(...shards(2)));
    const { ids } = draw();
    assert.deepEqual(idsOf(ids, "tests-"), []);
    const line = ids.get(`text-${FOLDER}`);
    assert.deepEqual([line.kids, line.tip], [[`Opus · ${text}`], `Opus · ${text}`]);
  });
}

test("the search finds a card by the count of its tests, though its line doesn't have it", async () => {
  const tests = { ended: 143, failed: 0, all: 185, about: false, line: "build, running the tests" };
  const { section, draw } = await agents(
    working("build, running the tests: 143 of 185", { tests }),
    working("build, running the tests: 87 of 185", { folder: "/code/other", tests: { ...tests, ended: 87 } }),
  );
  const rows = () => idsOf(draw().ids, "card-");
  assert.deepEqual(rows(), [`card-${FOLDER}`, "card-/code/other"]);
  section.search.set_value("143 of 185");
  assert.deepEqual(rows(), [`card-${FOLDER}`]);
});

/** A card whose step the human has, in the session of the hive take that is the process 4123. */
const yours = (more: object = {}) => working("you have build, since 14:02", { pid: 4123, yours: true, had: null, stop: null, follow: null, ...more });
/** What Herdr has when that process runs in the tab t1, and what it is asked for to show that. */
const IN_TAB = { tabs: [{ id: "t1", name: "zsh", active: false }], panes: [{ tab: "t1", terminal: "t1", cwd: "/home" }], terminals: [{ address: "t1", foreground: { pid: 4123 } }] };
const SELECTS = ["tab.select", { id: "t1" }];
const TERMINAL = ["layout.select", { stack: "v3-views", child: "v3-terminal" }];
/** The section with this card, and with the session in the tab t1, unless `isThere` is false. `press` clicks on Go to tab, as it is drawn now or as it was `drawn`, and gives what that started. */
async function taken(card: object, isThere = true) {
  const { draw } = await agents(card);
  if (isThere) Object.assign(world, IN_TAB);
  const button = () => draw().ids.get(`go-to-${FOLDER}`);
  const press = (drawn = button()) => {
    const cx = context();
    drawn.click({}, cx);
    cx.open = false;
    return Promise.all(cx.spawned);
  };
  return { draw, button, press, lit: () => "click" in button(), red: () => draw().texts.filter(({ color }) => color === "ansi1").map(({ text }) => text) };
}

test("a card whose step the human has gets Go to tab in place of Stop and Follow, and two clicks on it go to the tab of the session once, and then show the view Terminal", async () => {
  const { draw, button, press, lit, red } = await taken(yours());
  const { ids } = draw();
  assert.deepEqual([...idsOf(ids, "stop-"), ...idsOf(ids, "follow-"), ...idsOf(ids, "go-to-")], [`stop-box-${FOLDER}`, `go-to-${FOLDER}`]);
  assert.deepEqual(read(ids.get(`stop-box-${FOLDER}`)).texts.map(({ text }) => text), ["Go to tab"]);
  let shown = () => {};
  world.answer = (what: string) => (what === "tab.select" ? new Promise<void>((resolve) => (shown = resolve)) : undefined);
  const before = button();
  assert.ok(lit());
  const pressed = press(before);
  assert.ok(!lit(), "it is dimmed while Herdr goes there");
  const again = press(before); // It can come before the button is drawn as dimmed.
  await new Promise(setImmediate);
  assert.deepEqual(world.runs, [SELECTS], "the view waits for the tab");
  shown();
  await Promise.all([pressed, again]);
  assert.deepEqual([world.runs, lit(), red()], [[SELECTS, TERMINAL], true, []]);
});

test("a card whose session Herdr finds in no tab says so in red with the process of its hive take, and the view stays, until Go to tab is pressed again or the human takes the card over anew", async () => {
  const { press, lit, red } = await taken(yours(), false);
  const says = "Herdr finds no tab with your session. hive take runs as process 4123, in the terminal where you started it.";
  const pressed = press();
  await new Promise(setImmediate);
  assert.deepEqual([JSON.parse(world.asked.at(-1)[1][1]).pids, lit()], [[4123], false], "idle.ts is asked whether that process runs");
  world.reads.at(-1)({ code: 0, stdout: JSON.stringify({ idle: [], bare: [], gone: [], ended: [] }), stderr: "" });
  await pressed;
  assert.deepEqual([red(), lit(), world.runs], [[says], true, []]);

  const reads = (card: object) => void (world.kept["hive-seen"] = { repo: "/code/api", cards: [card] });
  reads(yours({ since: Date.now() + 60_000 }));
  assert.deepEqual(red(), []);
  reads(yours());
  assert.deepEqual(red(), [says]);

  Object.assign(world, IN_TAB);
  await press();
  assert.deepEqual([red(), lit(), world.runs], [[], true, [SELECTS, TERMINAL]]);
});

test("the samples that Herdr's check draws have a card with a reported total and a failed test, one with an estimated total, one with no total, and one on 3 machines, of which one has a failed test, and two whose step the human has, of which one couldn't be gone to", async () => {
  const { section } = await agents();
  const { ids } = read(section.agentsSamples(THEME)[0]);
  const bars = idsOf(ids, "tests-").filter((id) => /^tests-bar-|-bar$/.test(id)).map((id) => filled(ids.get(id)));
  const share = (ended: number, all: number) => `${(100 * ended) / all}%`;
  assert.deepEqual(bars, [HALF, share(41, 96), "stripes", share(96, 185), share(71, 185), share(47, 185)]);
  assert.equal(ids.get("tests-/code/api-worktrees/refund-the-orders").stacked, "down", "the rows of the 3 machines are under each other");
  const rows = ["add-a-json-flag", "import-the-orders", "archive-old-orders", "refund-the-orders"].map((name) => said(ids.get(`tests-/code/api-worktrees/${name}`)));
  assert.deepEqual(rows, [
    ["1 failed:ansi1", "143/185:muted"],
    ["41/~96:muted"],
    ["87:muted"],
    ["1/3:muted", "mini-1:muted", "96/185:muted", "2/3:muted", "this Mac:muted", "1 failed:ansi1", "71/185:muted", "3/3:muted", "rent-51549:muted", "47/185:muted"],
  ]);
  const goTo = idsOf(ids, "go-to-").map((id) => said(ids.get(`card-${id.slice("go-to-".length)}`)).filter((text) => text.startsWith("Go to tab:") || text.endsWith(":ansi1")));
  assert.deepEqual(goTo, [["Go to tab:foreground"], ["Herdr finds no tab with your session. hive take runs as process 4123, in the terminal where you started it.:ansi1", "Go to tab:foreground"]]);
});

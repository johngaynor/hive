// Starts hive: none
// How far the tests of a card are, in its row of the list Agents, as the section of
// issues-section.js draws it from what cards.ts gives. The rest of that list is in
// agents.test.ts, and what cards.ts gives in herdr.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const FOLDER = "/code/api-worktrees/export";
/** A card whose step runs on Opus, as cards.ts gives it but for its `tests`. */
const working = (text: string, more: object = {}) => ({ id: "LAB-1", title: "Export orders", name: "export", folder: FOLDER, status: "Working", text, since: 1000, steps: ["plan", "build"], at: 1, model: "opus", cost: null, pid: 7, asks: null, link: null, resume: null, answer: null, said: null, clear: null, stop: { key: "s1", command: ["node", "cli.ts", "stop"] }, ...more });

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
const said = (tree: any) => read(tree).texts.map(({ text, color }) => `${text}:${color}`);
/** The ids of what was drawn that start with `start`. An element with none has a method in its place. */
const idsOf = (ids: Map<string, any>, start: string) => [...ids.keys()].filter((id) => typeof id === "string" && id.startsWith(start));
/** How far the bar in this row is filled, or "stripes". */
function barIn(row: any): string {
  const box = row.kids[0];
  return read(box).ids.has("stripes") ? "stripes" : box.kids[0].kids[0].wide;
}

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
    assert.deepEqual([row.spans, row.wraps, row.kids[0].grows], [true, true, true], "the bar takes the room that is left, and what doesn't fit wraps");

    const column = ids.get(`card-${FOLDER}`).kids.find(({ kids }: any) => kids.includes(row)).kids;
    assert.equal(column.indexOf(row), 2);
    assert.ok(column[1].kids.includes(line), "right under the line");
    assert.deepEqual(said(column[3]), ["Its agent is still at work.:ansi1"]);
  });
}

/** Each row is a card with no bar, by its text and what else it has. */
const NO_BAR: [what: string, text: string, more: object][] = [
  ["that waits to run its tests", "build, waiting to run the tests, 2nd in line", { tests: null }],
  ["that an older panel read, with no such field", "build, running the tests on mini: 143 of about 185, 1 failed", {}],
];
for (const [what, text, more] of NO_BAR) {
  test(`a card ${what} has no bar, and its whole text as its line`, async () => {
    const { ids } = (await agents(working(text, more))).draw();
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

test("the samples that Herdr's check draws have a card with a reported total and a failed test, one with an estimated total and one with no total", async () => {
  const { CARDS } = await import("../../herdr/mods/hive/card-list.js");
  const { ids } = (await agents(...CARDS)).draw();
  const rows = idsOf(ids, "tests-/").map((id) => ids.get(id));
  assert.deepEqual(rows.map((row) => [barIn(row), ...said(row)]), [
    [HALF, "1 failed:ansi1", "143/185:muted"],
    [`${(100 * 41) / 96}%`, "41/~96:muted"],
    ["stripes", "87:muted"],
  ]);
});

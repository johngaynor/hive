import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const row = (name: string, state = "idle") => ({ name, state, text: state, more: state === "unreachable" ? "can't run the tests: it has gone" : null, since: null, tests: null });
/** `count` machines, this Mac first and then mini-1, mini-2 and so on, with those in `down` unreachable. */
const rowsOf = (count: number, down: number[] = []) => Array.from({ length: count }, (_, i) => row(i === 0 ? "this Mac" : `mini-${i}`, down.includes(i) ? "unreachable" : "idle"));
const PAGER = ["machines-back", "machines-page", "machines-next"];

/** Nothing read or kept, and Herdr's `window`, which draws the light of a machine that can't be reached. */
function start() {
  fakeHerdr();
  newWorld();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) };
}

/** The grid of Machines, as Herdr starts it, with `count` machines. `look` draws it 320 wide and says what it shows. */
async function grid(count: number, down: number[] = []) {
  start();
  world.kept["hive-machines"] = rowsOf(count, down);
  const { MachinesGrid } = await import("../../herdr/mods/hive/grid.js");
  const section: any = new MachinesGrid(context());
  const look = () => {
    const { ids } = drawn(section.draw(THEME, false, 320));
    const cells = [...ids.keys()].filter((id) => /^machine-\d+$/.test(id)).map((id) => drawn(ids.get(id)).texts[0]!.text);
    const page = ids.has("machines-page") ? drawn(ids.get("machines-page")).texts.map(({ text }) => text).join("") : null;
    return { ids, cells, page };
  };
  return { section, look };
}

/** Each row is how many machines there are, those that can't be reached, and the page and the names that the grid shows first. Up to four, there is no pager. */
const FIRST: [count: number, down: number[], page: string | null, cells: string[]][] = [
  [1, [], null, ["this Mac"]],
  [4, [], null, ["this Mac", "mini-1", "mini-2", "mini-3"]],
  [5, [], "1/2", ["this Mac", "mini-1", "mini-2", "mini-3"]],
  [6, [5], "1/2", ["this Mac", "mini-1", "mini-2", "mini-3"]],
  [9, [], "1/3", ["this Mac", "mini-1", "mini-2", "mini-3"]],
];

for (const [count, down, page, cells] of FIRST) {
  test(`with ${count} machines, the grid shows ${cells.length} first${page === null ? ", with no arrows" : `, as page ${page}`}`, async () => {
    const { look } = await grid(count, down);
    const shown = look();
    assert.deepEqual([shown.page, shown.cells], [page, cells]);
    assert.deepEqual(PAGER.map((id) => shown.ids.has(id)), PAGER.map(() => page !== null));
    if (page === null) return;
    // The heading: the word, the red text of what can't be reached, and the arrows with the page between them.
    const heading = drawn(shown.ids.get("machines-head")).texts.filter(({ text }) => text !== "");
    const red = down.length === 0 ? [] : [{ text: `${down.length} unreachable`, color: "ansi1" }];
    assert.deepEqual(heading, [{ text: "Machines", color: undefined }, ...red, { text: page, color: "muted" }]);
    const head = shown.ids.get("machines-head").kids;
    assert.deepEqual(head.slice(-1)[0].kids.map((kid: any) => kid.elementId), PAGER, "the arrows are last, after the red text");
  });
}

test("the arrows move one page each, the one at an end is greyed and does nothing, and the section stays two rows high on every page", async () => {
  const { look } = await grid(9);
  const arrow = (id: string) => {
    const node = look().ids.get(id);
    return { click: "click" in node ? node.click : undefined, color: node.color };
  };
  const click = (id: string) => {
    const cx = context();
    arrow(id).click({}, cx);
    assert.equal(cx.notified, 1, `${id} has the grid drawn again`);
  };
  assert.deepEqual([arrow("machines-back").click, arrow("machines-back").color], [undefined, "dim"]);
  assert.equal(arrow("machines-next").color, "muted");

  click("machines-next");
  assert.deepEqual([look().page, look().cells], ["2/3", ["mini-4", "mini-5", "mini-6", "mini-7"]]);
  click("machines-next");
  assert.deepEqual([look().page, look().cells], ["3/3", ["mini-8"]]);
  assert.deepEqual([arrow("machines-next").click, arrow("machines-next").color], [undefined, "dim"]);
  assert.equal(arrow("machines-back").color, "muted");

  click("machines-back");
  assert.deepEqual([look().page, look().cells], ["2/3", ["mini-4", "mini-5", "mini-6", "mini-7"]]);
  click("machines-back");
  assert.deepEqual([look().page, arrow("machines-back").click], ["1/3", undefined]);

  const resizes = world.runs.filter(([what]: [string]) => what === "layout.resize").map(([, { px }]: [string, { px: number }]) => px);
  assert.deepEqual(resizes, [329], "it was two rows high from the first draw, and never resized");
});

test("when the page shown is gone, as machines went away, the grid shows the last, and the page stays from one draw to the next", async () => {
  const { look } = await grid(9);
  for (let i = 0; i < 2; i++) {
    const cx = context();
    look().ids.get("machines-next").click({}, cx);
  }
  assert.equal(look().page, "3/3");
  world.kept["hive-machines"] = rowsOf(6);
  assert.deepEqual([look().page, look().cells], ["2/2", ["mini-4", "mini-5"]]);
  assert.deepEqual([look().page, look().cells], ["2/2", ["mini-4", "mini-5"]], "the same again");
  world.kept["hive-machines"] = rowsOf(3);
  assert.deepEqual([look().page, look().cells], [null, ["this Mac", "mini-1", "mini-2"]]);
});

test("herdr-app check draws a grid of seven machines on its second page, two rows high", async () => {
  start();
  const { samples } = await import("../../herdr/mods/hive/grid.js");
  const { heightOf } = await import("../../herdr/mods/hive/cells.js");
  const pageText = ({ ids }: ReturnType<typeof drawn>) => (ids.has("machines-page") ? drawn(ids.get("machines-page")).texts.map(({ text }) => text).join("") : null);
  const later = samples(THEME).map((sample: unknown) => drawn(sample)).filter((each: ReturnType<typeof drawn>) => pageText(each) === "2/2");
  assert.equal(later.length, 1, "one sample is on a later page");
  const [{ ids }] = later as [ReturnType<typeof drawn>];
  const sample = [...ids.values()].find((each) => String(each.elementId).startsWith("grid-sample-"));
  const cells = [...ids.keys()].filter((id) => /^machine-\d+$/.test(id));
  assert.deepEqual([cells, sample.high, drawn(ids.get("machines-head")).texts.map(({ text }) => text)], [["machine-4", "machine-5", "machine-6"], 329, ["Machines", "1 unreachable", "2/2"]]);
  assert.equal(heightOf(7, 320, false), 329);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "./fake-herdr.ts";

const layoutOf = (name: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "..", `herdr/layouts/${name}.json`), "utf8"));

/** The block of the bar, as both layouts have it. */
const BAR = { id: "hive-bar", type: "block", size: { px: 30 }, hidden: true, content: { mod: "hive", props: { part: "bar" } } };

/** Each row is a layout, and what its row over the bar holds, from the left. */
const LAYOUTS: [name: string, row: string[]][] = [
  ["hive", ["sidebar", "sheet-left-margin", "body"]],
  ["hive-v2", ["sidebar", "body"]],
];
for (const [name, row] of LAYOUTS) {
  test(`in ${name}, the bar is a hidden block 30 pixels high along the bottom of the whole window, under the row of the sidebar and the body`, () => {
    const layout = layoutOf(name);
    assert.equal(layout.id, "root");
    assert.equal(layout.type, "column");
    for (const key of ["titlebar", "traffic_lights", "theme", "colors", "background", "terminal_padding"]) assert.ok(key in layout, `${key} stays on the root`);
    const [window, bar] = layout.children;
    assert.equal(layout.children.length, 2);
    assert.equal(window.id, "window");
    assert.equal(window.type, "row");
    assert.deepEqual(window.children.map(({ id }: { id: string }) => id), row);
    assert.deepEqual(bar, BAR);
  });
}

/** What Herdr was asked to do with the bar's block. */
const barRuns = () => world.runs.filter(([, asked]: [string, { id?: string }]) => asked?.id === "hive-bar");

const ELSEWHERE = [{ id: "s1", name: "api", active: false, tabs: [] }, { id: "s2", name: "web", active: true, tabs: [] }];
/** Each row is what Herdr kept over a restart, the spaces, and what the word's view then asks Herdr to do with the bar. */
const STARTS: [what: string, kept: object, spaces: object[] | null, run: string][] = [
  ["nothing kept, as it is the first time", {}, null, "layout.hide"],
  ["the bar kept off", { "hive-bar": false }, null, "layout.hide"],
  ["the bar kept on", { "hive-bar": true }, null, "layout.show"],
  ["the bar kept on, in another space", { "hive-bar": true }, ELSEWHERE, "layout.show"],
];
for (const [what, kept, spaces, run] of STARTS) {
  test(`as Herdr starts with ${what}, the word's view applies it, and the settings mark it`, async () => {
    newWorld({ kept, spaces });
    fakeHerdr();
    const Hive = (await import("../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    assert.deepEqual(barRuns(), [[run, { id: "hive-bar" }]]);
    const { Settings } = await import("../herdr/mods/hive/settings.js");
    const { ids } = drawn(new Settings(context()).draw(THEME));
    assert.equal(ids.get("settings-bar").fill, run === "layout.show" ? "accent" : "#3a3226");
  });
}

const RUNNING = { pid: 7, since: 1 };
/** Each row is what the panel last read, as seen.js shares it, and the colour of the light of the watch, the dispatcher and the notifier. */
const SEEN: [what: string, seen: object | undefined, lights: string[]][] = [
  ["nothing has been read yet", undefined, ["dim", "dim", "dim"]],
  ["all three run", { watch: { running: RUNNING }, dispatcher: { running: RUNNING }, notifier: { running: RUNNING } }, ["ansi2", "ansi2", "ansi2"]],
  ["only the dispatcher runs", { watch: { running: null }, dispatcher: { running: RUNNING }, notifier: { running: null } }, ["dim", "ansi2", "dim"]],
  ["the watch can't be read", { watch: null, problem: "Error: broken", dispatcher: { running: null }, notifier: { running: null } }, ["dim", "dim", "dim"]],
];
for (const [what, seen, lights] of SEEN) {
  test(`when ${what}, the bar's Services widget has a light and a name for the watch, the dispatcher and the notifier, green for each that runs and grey else`, async () => {
    newWorld(seen === undefined ? {} : { kept: { "hive-seen": seen } });
    fakeHerdr();
    const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
    const { texts, ids, fills } = drawn(new BarSection().draw(THEME));
    assert.equal(fills[0], "chrome", "the bar");
    assert.deepEqual(texts.map(({ text, color }) => [text, color]), [["Watch", "muted"], ["Dispatcher", "muted"], ["Notifier", "muted"]]);
    const shown = ["watch", "dispatcher", "notifier"].map((name) => ids.get(`bar-${name}`));
    assert.deepEqual(shown.map(({ fill }) => fill), lights);
    for (const light of shown) assert.deepEqual([light.wide, light.high], [7, 7]);
  });
}

test("with Services switched off, the bar draws no widget, and still shows", async () => {
  newWorld({ kept: { "hive-bar": true, "hive-bar-off": ["services"], "hive-seen": SEEN[1]![1] } });
  fakeHerdr();
  const { BarSection }: any = await import("../herdr/mods/hive/bar.js");
  const { texts, ids, fills } = drawn(new BarSection().draw(THEME));
  assert.deepEqual([texts, fills], [[], ["chrome"]]);
  assert.ok(ids.has("bar"));
  for (const name of ["watch", "dispatcher", "notifier"]) assert.ok(!ids.has(`bar-${name}`), name);
  assert.deepEqual(barRuns(), []);
});

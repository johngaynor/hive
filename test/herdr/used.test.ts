import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

(globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.

const stack = (active: string) => ({ id: "right-body", active, children: [] });

const asksFor = (view: string) => ["layout.select", { stack: "right-body", child: view }];

test("the row has the tab Dashboard with its count, and none for All spaces, then the icons of the routines, with no count while routines run and have ended, the terminals, the Hive view and the settings, and none for the machines or the factories, and each part of the layout but All spaces has one that asks for it", async () => {
  fakeHerdr();
  const routines = { running: [{ name: "flaky-tests", pid: 7, since: 1, ended: 4, waiting: 2 }], ended: [{ id: "flaky-tests-1", name: "flaky-tests", how: "stopped", runs: 4 }] };
  newWorld({ layout: stack("dashboard"), kept: { "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }], routines } } });
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const draw = () => drawn(new ViewsHead().draw(THEME));
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Vibe", "V3"]);
  const icons = ["view-routines", "view-work", "view-pixel", "view-settings"];
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["view-tabs", "view-dashboard", "view-layout-vibe", "view-layout-v3", ...icons]);
  assert.deepEqual(icons.map((id) => ids.get(id).tip), ["Routines", "Terminals", "Hive", "Settings"]);
  const [picture] = ids.get("view-routines").kids;
  assert.equal(picture.file, "mods/hive/cycle.svg");
  assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr", picture.file)));

  const { find }: any = await import("../../herdr/mods/hive/chat.js");
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8"));
  const { active, children } = find(layout, "right-body");
  const parts = children.map(({ id }: { id: string }) => id);
  assert.equal(active, "dashboard", "Herdr opens on it");
  assert.deepEqual(parts, ["work", "dashboard", "all-spaces", "routines", "pixel"]);
  for (const part of ["all-spaces", "routines"]) assert.deepEqual(find(layout, part).content, { mod: "hive", props: { part } });
  assert.equal(ids.get("view-all-spaces"), undefined, "the All spaces view is still in the layout, with no tab");
  for (const part of parts.filter((part: string) => part !== active && part !== "all-spaces")) {
    world.runs = [];
    ids.get(`view-${part}`).click();
    assert.deepEqual(world.runs, [asksFor(part)]);
  }

  /** The icons that are lit while the view shows. */
  const lit = (view: string) => {
    world.layout = stack(view);
    const { ids } = draw();
    return icons.filter((id) => {
      const icon = ids.get(id);
      const isLit = "fill" in icon;
      assert.deepEqual([icon.color, isLit && icon.fill], isLit ? ["foreground", "selected"] : ["muted", false]);
      return isLit;
    });
  };
  assert.deepEqual(parts.map(lit), [["view-work"], [], [], ["view-routines"], ["view-pixel"]]);
});

test("Herdr's first draws, before it knows its spaces and tabs, leave the Dashboard, and going to another tab then shows the terminals", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { Dashboard }: any = await import("../../herdr/mods/hive/dashboard.js");
  const view = new Dashboard(context());
  const draw = () => void view.draw(THEME);
  for (const state of [{ spaces: [] }, { spaces: null, tabs: [] }, { tabs: [{ id: "t1", active: true }] }]) {
    Object.assign(world, state);
    draw();
    draw();
    assert.deepEqual(world.runs, [], JSON.stringify(state));
  }
  world.tabs = [{ id: "t2", active: true }];
  draw();
  assert.deepEqual(world.runs, [asksFor("work")]);
});

test("a click on the word hive opens the Hive view, and the next one puts it away", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { togglePixel }: any = await import("../../herdr/mods/hive/pixel.js");
  togglePixel();
  world.layout = stack("pixel");
  togglePixel();
  assert.deepEqual(world.runs, [asksFor("pixel"), asksFor("work")]);
});

/** Each row is a view, its part of the stack, and the file and the class that draw it. The Dashboard has a case of its own above. */
const VIEWS: [what: string, part: string, file: string, name: string][] = [
  ["the Routines tab", "routines", "routineview.js", "RoutinesView"],
  ["the Hive view", "pixel", "pixel.js", "PixelHive"],
];
for (const [what, part, file, name] of VIEWS) {
  test(`going to another of Herdr's tabs shows the terminals again in place of ${what}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack(part), tabs: [{ id: "t1", active: true }] });
    const view = new (await import(`../../herdr/mods/hive/${file}`))[name](context());
    const draw = () => void view.draw(THEME, false, 800, 600, context());
    draw();
    assert.deepEqual(world.runs, []);
    world.tabs = [{ id: "t2", active: true }];
    draw();
    assert.deepEqual(world.runs, [asksFor("work")]);
  });
}

/** The Hive view over the tab t1, once these cards and machines were read, with the `cx` that it was made with. */
async function hiveView(cards: object[], machines: object[]) {
  fakeHerdr();
  newWorld({ layout: stack("pixel"), tabs: [{ id: "t1", active: true }] });
  const { PixelHive }: any = await import("../../herdr/mods/hive/pixel.js");
  /** Has the panel read these. */
  const reads = (cards: object[], machines: object[]) => Object.assign(world.kept, { "hive-seen": { space: "s1", repo: "/code/api", cards }, "hive-machines": machines });
  reads(cards, machines);
  const cx = context();
  const view = new PixelHive(cx);
  return { cx, reads, draw: (width: number, height: number) => view.draw(THEME, false, width, height, context()) };
}
const cardsOf = (...statuses: string[]) => statuses.map((status, i) => ({ folder: `/code/card-${i}`, status, asks: null, resume: null }));
const rentedOnes = (...states: string[]) => states.map((state, i) => ({ name: `rent-${i}`, state, isRented: true }));
/** What is in the hive scene, by the ids of its combs and its clouds. */
const standing = (el: any) => [...drawn(el).ids.keys()].filter((id) => /^scene-(comb|cloud)-/.test(id)).sort();

/** Each row is a room, the layout that fits it best, by its picture, how big that is in its own pixels, how big each of those is drawn, where its corner and the hive's middle are, the ids of its first two combs, and where the first card's cell and the second cloud are. */
const HIVES: [room: [number, number], name: string, own: [number, number], size: number, corner: [number, number], hive: [number, number], combs: [string, string], cell: [number, number], cloud: [number, number]][] = [
  [[1500, 500], "panel", [734, 210], 2, [16, 40], [367, 118], ["scene-comb--4,4", "scene-comb-4,-6"], [268, 164], [707, 87]],
  [[1600, 300], "strip", [734, 136], 2, [66, 14], [367, 86], ["scene-comb--4,2", "scene-comb-4,-4"], [268, 112], [710, 75]],
  [[480, 900], "square", [501, 460], 1, [-10, 220], [251, 238], ["scene-comb--4,8", "scene-comb-4,-8"], [152, 322], [472, 198]],
];
for (const [[width, height], name, [wide, high], size, corner, [hiveX, hiveY], combs, [cellX, cellY], [cloudX, cloudY]] of HIVES) {
  test(`the Hive view has the combs, the clouds and the bees of the hive scene in the layout ${name}, in the middle of a room of ${width} by ${height}, with no head row`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 }); // The scene is at its first moment.
    const { draw } = await hiveView(cardsOf("Working", "Asking", "Stuck", "See PR", "No PR", "On PR", "Working"), rentedOnes("busy", "idle"));
    const room = draw(width, height);
    const { ids, texts } = drawn(room);
    assert.deepEqual([room.fill, room.whole, room.clips, room.kids.length, texts], ["#0f0e0d", true, true, 1, []]);
    const [scene] = room.kids;
    assert.deepEqual([scene.apartFromFlow, [scene.atLeft, scene.atTop], scene.wide, scene.high], [true, corner, wide * size, high * size]);
    const [floor] = scene.kids; // With its clear edge of a pixel of the picture, which is cut off.
    assert.deepEqual([floor.file, floor.atLeft, floor.atTop, floor.wide, floor.high], [`mods/hive/pixel/${name}.gif`, -size, -size, (wide + 2) * size, (high + 2) * size]);
    const [hive] = ids.get("scene-hive").kids; // It is 60 to the left of its middle and 77 over it.
    assert.deepEqual([hive.atLeft, hive.atTop], [(hiveX - 60) * size, (hiveY - 77) * size]);
    assert.deepEqual(standing(room), [...combs, "scene-cloud-0", "scene-cloud-1"].sort());
    // The bee that circles the card that asks, the one that sits on the stuck one, and the two around the hive.
    for (const id of ["scene-bee-1", "scene-bee-2", "scene-bee-home-0", "scene-bee-home-1"]) assert.ok(ids.has(id), id);
    // The box of a cell is 11 to the left of where it stands and 28 over it, that of a cloud 40 and 14, and that of a bee 3 and 2.
    const cell = ids.get(combs[0]).kids.filter(({ wide }: { wide: number }) => wide === 22 * size)[5]; // From back to front, the first card's is the sixth.
    const cloud = ids.get("scene-cloud-1").kids[0];
    const bee = ids.get("scene-bee-home-0"); // It starts 54 to the right of the hive's middle and 46 over it.
    const places = { cell: [cell.atLeft, cell.atTop], cloud: [cloud.atLeft, cloud.atTop], bee: [bee.atLeft, bee.atTop] };
    const from = (x: number, y: number) => [x * size, y * size];
    assert.deepEqual(places, { cell: from(cellX - 11, cellY - 28), cloud: from(cloudX - 40, cloudY - 14), bee: from(hiveX + 54 - 3, hiveY - 46 - 2) });
  });
}

test("in the Hive view, a card whose answer or resume is on its way has no bubble over its cell any more", async () => {
  const [asks, stuck] = cardsOf("Asking", "Stuck");
  const { draw } = await hiveView([{ ...asks, asks: { key: "q1" } }, { ...stuck, resume: { key: "r1" } }], []);
  /** What is over the combs and the bees, which have an id each, and the floor, which has a file. */
  const bubbles = () => draw(1500, 500).kids[0].kids.filter((kid: object) => !("elementId" in kid) && !("file" in kid)).length;
  assert.equal(bubbles(), 2);
  world.kept["hive-answers"] = { q1: "Yes" };
  assert.equal(bubbles(), 1);
  world.kept["hive-answers"] = { q1: "Yes", r1: null };
  assert.equal(bubbles(), 0);
});

test("the Hive view has only the dark of the hive scene before Herdr has said how much room there is", async () => {
  const { draw } = await hiveView(cardsOf("Working"), []);
  const room = draw(Infinity, Infinity);
  assert.deepEqual([room.fill, room.whole, room.kids], ["#0f0e0d", true, []]);
});

test("in the Hive view, the comb of a new card rises as the time goes by, and each card and machine keeps its place when the room gets another layout", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
  const seven = cardsOf(...Array(7).fill("Working"));
  const { draw, reads } = await hiveView([], rentedOnes("idle", "idle"));
  draw(1500, 500);
  reads(seven, rentedOnes("idle", "idle"));
  /** How many cells of the first comb show. A cell's box is 22 wide, and what blinks on it is less. */
  const cells = () => drawn(draw(1500, 500)).ids.get("scene-comb--4,4").kids.filter(({ wide }: { wide: number }) => wide === 22 * 2).length;
  assert.equal(cells(), 0);
  t.mock.timers.tick(450);
  const some = cells();
  assert.ok(some > 0 && some < 7, `${some} cells are up, the core first`);
  t.mock.timers.tick(5000);
  assert.equal(cells(), 7);

  // With its first cards and the first machine gone, the seventh card would get the first comb and the machine the first cloud, were they given out afresh.
  reads(seven.slice(6), rentedOnes("idle", "idle").slice(1));
  draw(1500, 500);
  t.mock.timers.tick(5000);
  assert.deepEqual([standing(draw(1500, 500)), standing(draw(480, 900))], [["scene-cloud-1", "scene-comb-4,-6"], ["scene-cloud-1", "scene-comb-4,-8"]]);
});

const V3 = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive-v3.json"), "utf8"));
/** Each row is the layout, whether the window can be seen, and whether the Hive view is drawn again. */
const TICKS: [what: string, layout: object, visible: boolean, drawn: boolean][] = [
  ["while it shows", stack("pixel"), true, true],
  ["but not while the window is hidden", stack("pixel"), false, false],
  ["but not while the terminals show", stack("work"), true, false],
  ["but not in hive-v3", V3, true, false],
];
for (const [what, layout, visible, again] of TICKS) {
  test(`the Hive view is drawn again every 62 ms, ${what}`, async () => {
    const { cx } = await hiveView([], []);
    Object.assign(world, { layout, visible });
    assert.deepEqual(cx.timers.map(({ ms }: { ms: number }) => ms), [62]);
    const later = context();
    cx.timers[0].tick(later);
    assert.equal(later.notified, again ? 1 : 0);
  });
}

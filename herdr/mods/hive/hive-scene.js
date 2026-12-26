// Paints the hive scene: the hive on its honeycomb floor, with a comb for each 6 cards
// under way and one on a cloud for each rented machine that is connected, a bubble over
// each cell whose card needs you, and the bees. combs.js says which combs and cells
// show, moving.js how high they are and where the bees fly, and hive-art.js has their
// shapes. The tile Needs you of the layout hive-v3, in needs.js, has it while it
// has nothing to list, and then draws it again many times a second.
//
// Herdr has no canvas for a script. So what never moves, the floor and the cloud banks,
// is a picture that herdr/bees.ts makes, and the rest is painted over it as paths.
// Their points are in percent of a box, so that one path fits any size.
//
// Building a path is slow in Herdr, which stops a drawing after about 50 ms. So paths
// are kept once they are built, and there are few: those of the hive, of a cell in each
// state and at each height that it had, which all such cells share, of a whole comb on a
// cloud, with a run and with none, of a cloud at each size and drift, and of each door,
// blink, bubble and bee. A drawing only places them anew.
import { PathBuilder, div, image } from "gpui-kit";
import { LAYOUTS, cloudsOf, combsOf } from "./combs.js";
import {
  BEE_BOX, BLINK_BOX, BUBBLE_BOX, CELL_BOX, CLOUD_BOX, COMB_BOX, DARK, HIVE_BOX, beeShapes, blinkShapes, bubbleAt, bubbleShapes, cellShapes, cloudScale, cloudShapes, combShapes, doorShapes, floorAt, hasBubble, hiveAt, hiveShapes,
  layersOf, outlineOf,
} from "./hive-art.js";
import { CLOUDS, Moving, beesOf, blinkOf, bobAt, doorAt, driftAt, flyingAt, risen } from "./moving.js";

/** The paths that were built, each with its colour, by what they are of. */
const built = new Map();

/** The paths of `shapes()`, one for each layer, in the room `box`. */
function pathsOf(key, box, shapes) {
  if (!built.has(key)) {
    const place = ([x, y]) => [`${(100 * (x - box.left)) / box.width}%`, `${(100 * (y - box.top)) / box.height}%`];
    built.set(key, layersOf(shapes()).map((layer) => ({
      color: layer.color,
      path: layer.shapes.reduce((path, shape) => path.add_polygon(outlineOf(shape).map(place), true), PathBuilder.fill()).build(),
    })));
  }
  return built.get(key);
}

/** How often the scene is drawn again, which is about 16 times a second, as in its design. */
export const SCENE_MS = 62;

/** The scene in the layout `name` of LAYOUTS, with these `combs`, on the floor and on clouds, as `at` of Moving gives them for that layout, at the time `now` in seconds, each of its pixels `size` big. What is in it goes by its corner, so whoever draws it makes it `absolute` or `relative`. */
export function paintScene(combs, now, size, name = "panel") {
  const layout = LAYOUTS[name];
  /** What has these shapes, in its `box` round the pixel `x`, `y`. They are built once for each `key`. */
  const paint = (x, y, box, key, shapes) => div().absolute().left((x + box.left) * size).top((y + box.top) * size).w(box.width * size).h(box.height * size)
    .children(pathsOf(key, box, shapes).map(({ color, path }) => div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path(path, color).size_full())));
  /** A cell, with what blinks on it. One that is less than a pixel high isn't there. */
  const cellAt = (cell) => {
    const { kind, x, y } = cell;
    const high = Math.round(cell.high);
    if (high < 1) return [];
    const blink = blinkOf(cell, now);
    return [
      paint(x, y, CELL_BOX, `${kind} ${high}`, () => cellShapes(kind, high)),
      ...(blink === null ? [] : [paint(x, y - high, BLINK_BOX, `blink ${blink}`, () => blinkShapes(blink))]),
    ];
  };
  /** A comb on a cloud, between the two halves of that, with the light of its core. One that stands is painted as a whole, and one that rises or sinks cell by cell, since its cells then have many heights. */
  const cloudAt = ({ at: [x, y], cloud, cells }) => {
    const { s } = layout;
    const share = Math.round(cloud * 20) / 20; // In steps, so that there are few sizes to build.
    if (share < 0.08) return [];
    const scale = cloudScale(share, s);
    const drift = driftAt(x, scale, now);
    const half = (which) => paint(x, y, CLOUD_BOX, `cloud ${which} ${scale} ${drift}`, () => cloudShapes(which, scale, drift));
    const there = cells.map((cell) => ({ ...cell, whole: Number.isInteger(cell.high), high: Math.round(cell.high) })).filter(({ high }) => high >= 1);
    const stands = there.length === cells.length && there.every(({ whole }) => whole);
    const comb = stands
      ? [paint(x, y, COMB_BOX, `comb ${s} ${there.map(({ kind, high }) => `${kind} ${high}`)}`, () => combShapes(there.map((cell) => ({ ...cell, x: cell.x - x, y: cell.y - y })), s))]
      : there.map(({ kind, x, y, high }) => paint(x, y, CELL_BOX, `${kind} ${high} ${s}`, () => cellShapes(kind, high, s)));
    const light = there.filter(({ kind }) => kind === "core").map((core) => paint(core.x, core.y - core.high, BLINK_BOX, `blink small ${blinkOf(core, now)}`, () => blinkShapes(`small ${blinkOf(core, now)}`)));
    return [half("behind"), ...comb, ...light, half("before")];
  };
  // Each is as big as the scene, so that what is in it has its place in that.
  const whole = (id, kids) => div().id(id).absolute().left(0).top(0).size_full().children(kids);

  const hive = hiveAt(layout);
  const door = doorAt(now);
  const standing = [
    { depth: hive.depth, el: () => whole("scene-hive", [paint(hive.x, hive.y, HIVE_BOX, "hive", hiveShapes), paint(hive.x, hive.y, HIVE_BOX, `door ${door}`, () => doorShapes(door))]) },
    ...combs.map((comb) => (comb.cloud === null
      ? { depth: floorAt(layout, comb.at)[1], el: () => whole(`scene-comb-${comb.at}`, comb.cells.flatMap(cellAt)) }
      : { depth: comb.at[1], el: () => whole(`scene-cloud-${comb.index}`, cloudAt(comb)) })),
  ].sort((a, b) => a.depth - b.depth); // What stands further back is painted first.
  const bees = beesOf(combs).flatMap((bee) => {
    const flying = flyingAt(bee, now, layout);
    if (flying === null) return [];
    const { x, y, flip, honey } = flying;
    return [paint(x, y, BEE_BOX, `bee ${flip} ${honey}`, () => beeShapes(flip, honey)).id(`scene-bee-${bee.id}`)];
  });
  const bubbles = combs.flatMap(({ cells }) => cells).filter(({ kind, card }) => card > 0.8 && hasBubble(kind))
    .map(({ kind, x, y, high }) => paint(...bubbleAt(x, y - bobAt(now), Math.round(high)), BUBBLE_BOX, `bubble ${kind}`, () => bubbleShapes(kind)));
  // The picture has a clear pixel round it, which is cut off, since Herdr blends the edge of an image with whatever it keeps beside that.
  const floor = image(`mods/hive/pixel/${name}.gif`).absolute().left(-size).top(-size).w((layout.width + 2) * size).h((layout.height + 2) * size);
  return div().w(layout.width * size).h(layout.height * size).overflow_hidden().bg(DARK).child(floor).children(standing.map(({ el }) => el())).children(bees).children(bubbles);
}

/** The time that the samples are drawn at. */
export const SAMPLED = 1;
const STATUSES = ["Asking", "Stuck", "See PR", "No PR", "Working", "On PR", "Finished"];
const all = (i) => STATUSES[i % STATUSES.length];
const cards = (count, statusOf) => combsOf(Array.from({ length: count }, (_, i) => ({ folder: `/code/${i}`, status: statusOf(i) })), {}).combs;
/** The combs of this many cards, which have every status in turn. */
const sampleCards = (count) => cards(count, all);
const sample = (id, combs) => div().id(`scene-sample-${id}`).flex_none().child(paintScene(combs, SAMPLED, 1).relative());

/** The scene with only the first `half` of these combs, which is 1, or the second, which is 2, for a scene that a check has no time to draw whole. */
function halfSamples(id, combs, half) {
  const middle = Math.ceil(combs.length / 2);
  return [sample(`${id}-${half}`, half === 1 ? combs.slice(0, middle) : combs.slice(middle))];
}

/** What `herdr-app check` draws, so that a mistake in the scene fails it: the scene with no card, with cards of every state, with as many as there are cells, and with more. Each is a check of its own, since building and painting its paths takes long, but the last, which is drawn in two halves, each a check of its own. */
export const noneSamples = () => [sample(0, risen(cards(0, all)))];
export const fewSamples = () => [sample(1, risen(cards(7, all)))];
export const fullSamples = () => [sample(2, risen(cards(48, () => "Working")))];
export const overSamples = (half) => halfSamples(3, risen(cards(60, all)), half);

/** The same for a comb that is rising beside one that stands, which has paths at other heights to build, and so is a check of its own. */
export function movingSamples() {
  const moving = new Moving();
  moving.look(cards(6, all), 0);
  moving.look(cards(8, all), SAMPLED - 0.8);
  return [sample("rising", moving.at(SAMPLED))];
}

/** This many rented machines on their clouds, of which every other one runs tests. */
const sampleClouds = (count) => cloudsOf(Array.from({ length: count }, (_, i) => ({ name: `rent-${i + 1}`, state: i % 2 ? "idle" : "busy", isRented: true }))).combs;

/** The same with rented machines: as many cards and machines as there is room for, and more of both. A check has no time for all of either, so the combs on the floor and those on clouds are drawn apart. The floor of the first is one check, and its clouds, and the floor and the clouds of the second, are each drawn in two halves, each a check of its own. */
export const cloudCardsSamples = () => [sample("clouds-24-cards", risen(sampleCards(48)))];
export const cloudMachinesSamples = (half) => halfSamples("clouds-24-machines", risen(sampleClouds(24), CLOUDS), half);
export const moreCloudCardsSamples = (half) => halfSamples("clouds-30-cards", risen(sampleCards(60)), half);
export const moreCloudMachinesSamples = (half) => halfSamples("clouds-30-machines", risen(sampleClouds(30), CLOUDS), half);

/** The same for a machine whose comb is rising beside one that stands, and for one whose cloud still swells. */
export function movingCloudSamples() {
  const at = [0.2, 2].map((ago) => {
    const moving = new Moving(CLOUDS);
    moving.look(sampleClouds(1), SAMPLED - 5);
    moving.look(sampleClouds(2), SAMPLED - ago);
    return moving.at(SAMPLED);
  });
  return at.map((combs, i) => sample(`clouds-rising-${i}`, combs));
}

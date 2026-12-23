// Paints the hive scene: the hive on its honeycomb floor, with a comb for each 6 cards
// under way and a bubble over each cell whose card needs you. combs.js says which
// combs and cells show, and hive-art.js has their shapes. The tile Needs you of the
// layout hive-v3, in needs.js, has it as the design's long strip.
//
// Herdr has no canvas for a script. So what never moves, the floor and the cloud banks,
// is a picture that herdr/bees.ts makes, and the rest is painted over it as paths.
// Their points are in percent of a box, so that one path fits any size.
//
// Building a path is slow in Herdr, which stops a drawing after about 50 ms. So paths
// are kept once they are built, and there are few: those of the hive, and of a cell
// and a bubble in each state, which all the cells in that state share.
import { PathBuilder, div, image } from "gpui-kit";
import { LAYOUTS, combsOf } from "./combs.js";
import { BUBBLE_BOX, CELL_BOX, DARK, HIVE_BOX, bubbleAt, bubbleShapes, cellShapes, cellsOf, floorAt, hasBubble, hiveAt, hiveShapes, layersOf, outlineOf } from "./hive-art.js";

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

/** The strip with these `combs`, as combsOf gives them, each of its pixels `size` big. What is in it goes by its corner, so whoever draws it makes it `absolute` or `relative`. */
export function strip(combs, size) {
  const layout = LAYOUTS.strip;
  const boxAt = (x, y, box) => div().absolute().left((x + box.left) * size).top((y + box.top) * size).w(box.width * size).h(box.height * size);
  const paint = (el, paths) => el.children(paths.map(({ color, path }) => div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path(path, color).size_full())));
  const hive = hiveAt(layout);
  const standing = [{ depth: hive.depth, el: () => paint(boxAt(hive.x, hive.y, HIVE_BOX).id("scene-hive"), pathsOf("hive", HIVE_BOX, hiveShapes)) }];
  const bubbles = [];
  for (const { at, cells } of combs) {
    const [x, y] = floorAt(layout, at);
    const all = cellsOf(cells, x, y);
    // As big as the scene, so that its cells have their places in that.
    standing.push({ depth: y, el: () => div().id(`scene-comb-${at}`).absolute().left(0).top(0).size_full().children(all.map((cell) => paint(boxAt(cell.x, cell.y, CELL_BOX), pathsOf(cell.kind, CELL_BOX, () => cellShapes(cell.kind))))) });
    for (const { kind, x, y } of all) {
      if (hasBubble(kind)) bubbles.push(paint(boxAt(...bubbleAt(x, y), BUBBLE_BOX), pathsOf(`bubble ${kind}`, BUBBLE_BOX, () => bubbleShapes(kind))));
    }
  }
  standing.sort((a, b) => a.depth - b.depth); // What stands further back is painted first.
  // The picture has a clear pixel round it, which is cut off, since Herdr blends the edge of an image with whatever it keeps beside that.
  const floor = image("mods/hive/pixel/strip.gif").absolute().left(-size).top(-size).w((layout.width + 2) * size).h((layout.height + 2) * size);
  return div().w(layout.width * size).h(layout.height * size).overflow_hidden().bg(DARK).child(floor).children(standing.map(({ el }) => el())).children(bubbles);
}

/** What `herdr-app check` draws, so that a mistake in the scene fails it: with no card, with cards of every state, with as many as there are cells, and with more. */
export function samples() {
  const statuses = ["Asking", "Stuck", "See PR", "No PR", "Working", "On PR", "Finished"];
  const cards = (count, statusOf) => Array.from({ length: count }, (_, i) => ({ folder: `/code/${i}`, status: statusOf(i) }));
  const all = (i) => statuses[i % statuses.length];
  return [cards(0, all), cards(7, all), cards(48, () => "Working"), cards(60, all)]
    .map((cards, i) => div().id(`scene-sample-${i}`).flex_none().child(strip(combsOf(cards, {}).combs, 1).relative()));
}

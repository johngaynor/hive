// Paints the comb of the tile Needs you, from the lights that comb.js gives.
//
// Herdr has no canvas for a script, so the lights are painted as paths. Building a path is
// slow in Herdr, which stops a drawing after about 50 ms. So the picture is painted cell by
// cell, the lights of a cell's edge apart from those that fill it, with a path for each
// colour. The path of each shape is built once and kept, whatever its colour. There are few
// shapes, since those that fill a cell differ only by how high they go, and so a drawing
// with many cards mostly places the same ones.
import { PathBuilder, div } from "gpui-kit";
import { ASIDE, COLORS, Comb, EDGE, FILL, LIGHT, PITCH, TILE_HIGH, UP, pictureOf } from "./comb.js";

/** How big the box of a cell is, in pixels. Its cell is at its top left and is smaller, but in this one each pixel is a whole 2 percent. */
const BOX = 50;
const percent = (px) => `${(100 * px) / BOX}%`;

/** The paths that were built, by where their lights are. */
const built = new Map();

/** The path of these `lights`, each by how many lights it is from the left and the top of its box. */
function pathOf(lights) {
  const key = lights.join(" ");
  if (!built.has(key)) {
    const path = lights.reduce((path, [x, y]) => {
      const [left, right, top, bottom] = [x * PITCH, x * PITCH + LIGHT, y * PITCH, y * PITCH + LIGHT].map(percent);
      return path.add_polygon([[left, top], [right, top], [right, bottom], [left, bottom]], true);
    }, PathBuilder.fill());
    built.set(key, path.build());
  }
  return built.get(key);
}

/** The picture of `comb` in a tile that is `width` wide, which the comb has looked at. What is in it goes by its corner. */
export function paintComb(comb, width) {
  const { gw, wide, high, left } = pictureOf(width);
  const grid = comb.compose();
  const painted = new Set(); // The lights of the edges so far, since cells beside each other share some.
  const cells = comb.hex.filter(({ vis }) => vis).map(({ cx, cy }) => {
    const edges = new Map();
    for (const [x, y] of EDGE) {
      const at = (cy + y) * gw + cx + x;
      const color = grid[at] ?? 0; // None for a light over the picture or under it.
      if (color === 0 || painted.has(at)) continue;
      painted.add(at);
      add(edges, color, [x + ASIDE, y + UP]);
    }
    const fills = new Map();
    for (const [y, from, to] of FILL) {
      const color = grid[(cy + y) * gw + cx + from] ?? 0;
      if (color === 0) continue;
      for (let x = from; x <= to; x++) add(fills, color, [x + ASIDE, y + UP]);
    }
    return div().absolute().left((cx - ASIDE) * PITCH).top((cy - UP) * PITCH).w(BOX).h(BOX)
      .children([...edges, ...fills].map(([color, lights]) => div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path(pathOf(lights), COLORS[color]).size_full())));
  });
  return div().id("needs-comb").relative().left(left).flex_none().w(wide).h(high).children(cells);
}

/** Adds a light to those of its colour. */
function add(lights, color, light) {
  if (!lights.has(color)) lights.set(color, []);
  lights.get(color).push(light);
}

/** What `herdr-app check` draws, so that a mistake in the picture fails it: the whole picture in a tile 768 wide with this many cards, which have got to every step in turn. */
export function combSamples(count) {
  const steps = ["plan", "build", "review", "qa", "pr"];
  const cards = Array.from({ length: count }, (_, i) => ({ folder: `/code/${i}`, status: "Working", steps, at: i % (steps.length + 1), started: i, since: 0 }));
  const comb = new Comb();
  comb.look({ cards }, cards, 768);
  return [div().id(`comb-sample-${count}`).flex_none().w(768).h(TILE_HIGH).child(paintComb(comb, 768))];
}

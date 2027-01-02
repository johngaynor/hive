// Paints the comb of the tile Needs you, from the lights that comb.js gives.
//
// Herdr has no canvas for a script, so the lights are painted as paths. Building a path is
// slow in Herdr, which stops a drawing after about 50 ms. So the picture is painted cell by
// cell, the lights of a cell's edge apart from those that fill it, with a path for each
// colour. The path of each shape is built once and kept, whatever its colour. There are few
// shapes, since those that fill a cell differ only by how high they go, and in the 3 places
// that the shimmer of its top row can have, and so a drawing with many cards mostly places
// the same ones. The machines at the sides are painted the same way, a box for each.
//
// What a card that needs you has over its cell, which is the light at its middle and its
// ring, is painted over all the cells, in a box of its own. Painted with the cells, each
// size of the ring would give the cells that it crosses new shapes.
//
// All of it is in a box as big as the comb's window, which cuts off what is outside. So a
// cell at the window's edge is painted whole, and needs no shape of its own for each light
// that the comb is scrolled.
import { PathBuilder, div } from "gpui-kit";
import { NEEDS } from "./answers.js";
import { ASIDE, COLORS, Comb, EDGE, FILL, LIGHT, PITCH, RING, SLAB, TILE_HIGH, UP, WINDOW, pictureOf } from "./comb.js";

/** How big the box of a cell, a ring or a machine is, in pixels. What is in it is at its top left and is smaller, but in this one each pixel is a whole 2 percent. */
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

/** A box whose corner is this many lights from the left and the top of the picture, with these lights of each colour. */
function boxOf(x, y, colors) {
  return div().absolute().left(x * PITCH).top(y * PITCH).w(BOX).h(BOX)
    .children(colors.map(([color, lights]) => div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path(pathOf(lights), COLORS[color]).size_full())));
}

/** The picture of `comb` in a tile that is `width` wide, which the comb has looked at, in `frame`, or standing still for null. What is in it goes by its corner. */
export function paintComb(comb, width, frame) {
  const { gw, wide, high, left } = pictureOf(width);
  const { off } = comb;
  const whole = comb.composeAll(frame);
  const grid = comb.moves ? comb.composeAll(frame, false) : whole;
  /** Whether what goes this many lights up and down from `cy` is in the window, at least in part. */
  const shows = (cy, out) => cy + out >= off && cy - out < off + WINDOW;
  const painted = new Set(); // The lights of the edges so far, since cells beside each other share some.
  const cells = comb.hex.filter(({ vis, cy }) => vis && shows(cy, UP)).map(({ cx, cy }) => {
    const edges = new Map();
    for (const [x, y] of EDGE) {
      const at = (cy + y) * gw + cx + x;
      const color = grid[at] ?? 0; // None for a light over the first row of the comb.
      if (color === 0 || painted.has(at)) continue;
      painted.add(at);
      add(edges, color, [x + ASIDE, y + UP]);
    }
    const fills = new Map();
    for (const [y, from, to] of FILL) {
      for (let x = from; x <= to; x++) {
        const color = grid[(cy + y) * gw + cx + x] ?? 0;
        if (color !== 0) add(fills, color, [x + ASIDE, y + UP]);
      }
    }
    return boxOf(cx - ASIDE, cy - UP - off, [...edges, ...fills]);
  });
  const alarms = comb.alarms(frame).filter(({ cy }) => shows(cy, RING)).map(({ cx, cy, middle, ring }) => {
    const over = new Map();
    for (const [x, y] of [...middle, ...ring]) {
      const at = (cy + y) * gw + cx + x;
      if (whole[at] !== grid[at]) add(over, whole[at], [x + RING, y + RING]); // Else a card after it is over it.
    }
    return boxOf(cx - RING, cy - RING - off, [...over]);
  });
  const slabs = comb.slabs.map(({ x, y, colors }) => {
    const lights = new Map();
    for (const [right, down, part] of SLAB) add(lights, colors[part], [right, down]);
    return boxOf(x, y, [...lights]); // Where it is in the window, however far the comb is scrolled.
  });
  return div().id("needs-comb").relative().left(left).flex_none().w(wide).h(high)
    .child(div().absolute().left(0).top(0).w(wide).h(WINDOW * PITCH).overflow_hidden().children(cells).children(alarms).children(slabs));
}

/** Adds a light to those of its colour. */
function add(lights, color, light) {
  if (!lights.has(color)) lights.set(color, []);
  lights.get(color).push(light);
}

/** A comb in a tile 768 wide with this many cards, which have got to every step in turn. Those whose number `needs` says so of need you, each status in turn. */
export function sampleComb(count, needs) {
  const steps = ["plan", "build", "review", "qa", "pr"];
  const cards = Array.from({ length: count }, (_, i) => ({ folder: `/code/${i}`, status: needs(i) ? NEEDS[i % NEEDS.length] : "Working", steps, at: i % (steps.length + 1), started: i, since: 0 }));
  const comb = new Comb();
  comb.look({ cards }, cards, 768);
  return comb;
}

/** What `herdr-app check` draws, so that a mistake in the picture fails it: the whole picture of such a comb, whose first `needy` cards need you. There is a picture for each of the `frames`, where null is the one that stands still. With `atWork`, the tests of every second card run, and 8 rented machines are at the sides, of each look. */
export function combSamples(count, needy = 0, frames = [0], atWork = false) {
  const comb = sampleComb(count, (i) => i < needy);
  if (atWork) {
    const machines = Array.from({ length: 8 }, (_, i) => ({ name: `rent-${i + 1}`, state: ["busy", "idle", "unreachable"][i % 3], isRented: true }));
    comb.atTests(machines, comb.cards.filter((_, i) => i % 2 === 0).map(({ folder }) => folder));
  }
  return frames.map((frame) => div().id(`comb-sample-${count}-${needy}-${frame}${atWork ? "-work" : ""}`).flex_none().w(768).h(TILE_HIGH).child(paintComb(comb, 768, frame)));
}

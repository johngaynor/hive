// What you scroll the comb of the tile Needs you with, once it has more rows of cells than
// its window holds: the wheel and the trackpad, the keys, a thin scrollbar beside it, and a
// button at the top or the bottom of the window, which brings a card that needs you and is
// out of view there. comb.js keeps how far it is scrolled.
//
// Herdr's own boxes that scroll aren't used, since the mod uses nothing that reads or sets
// where they are, as the buttons need.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { paintComb, sampleComb } from "./comb-picture.js";
import { DOWN, PITCH, TILE_HIGH, WINDOW, pictureOf } from "./comb.js";
import { control, face } from "./dropdown.js";

/** How high the comb's window is, in pixels, and so the scrollbar too. */
const HIGH = WINDOW * PITCH;
/** How wide the scrollbar is, which the room beside the picture always has, and how high its thumb is at least. */
const BAR = 3;
const LEAST = 12;
/** How high a button is, as `control` of dropdown.js makes it. */
const BUTTON = 24;
/** How many lights down each key scrolls the comb, by the kit's name for the key: a row of cells, the window, or to an end. */
const KEYS = new Map([["up", -DOWN], ["down", DOWN], ["pageup", -WINDOW], ["pagedown", WINDOW], ["home", -Infinity], ["end", Infinity]]);

/** The `room` that has the picture of `comb` at its top, in a tile that is `width` wide, with what scrolls it, or as it was while the comb fits its window. A press on it gives it the keys, by its `focus`, a handle of Herdr's. */
export function scrolled(t, room, comb, width, focus) {
  if (comb.most === 0) return room;
  const { left, wide } = pictureOf(width);
  const high = Math.max(LEAST, Math.round((HIGH * WINDOW) / comb.rows));
  const top = Math.round(((HIGH - high) * comb.off) / comb.most);
  const bar = (part, from, to) => div().id(`needs-scroll-${part}`).absolute().left(left + wide).top(from).w(BAR).h(to - from);
  const page = (part, from, to, lights) => bar(part, from, to).on_click((_event, cx) => redrawn(comb.scrollBy(lights), cx));
  const { above, below } = comb.outOfView;
  return room.relative().track_focus(focus)
    .on_mouse_down("left", () => focus.focus())
    .on_key_down((event, cx) => {
      if (!KEYS.has(event.key)) return;
      cx.stop_propagation();
      redrawn(comb.scrollBy(KEYS.get(event.key)), cx);
    })
    .on_scroll_wheel((event, cx) => {
      const px = event.delta?.y; // More than 0 towards the top.
      if (!Number.isFinite(px)) return;
      cx.stop_propagation();
      redrawn(comb.scrollPx(-px), cx);
    })
    .when(top > 0, (el) => el.child(page("over", 0, top, -WINDOW)))
    .child(bar("thumb", top, top + high).bg(t.input))
    .when(top + high < HIGH, (el) => el.child(page("under", top + high, HIGH, WINDOW)))
    .when(above > 0, (el) => el.child(edge(left, wide, 0).child(button(t, comb, "above", above))))
    .when(below > 0, (el) => el.child(edge(left, wide, HIGH - BUTTON).child(button(t, comb, "below", below))));
}

/** Has the tile drawn again when the comb `moved`. */
function redrawn(moved, cx) {
  if (moved) cx.notify();
}

/** A line over the picture, this far from its top, with a button in its middle. */
const edge = (left, wide, top) => h_flex().absolute().left(left).top(top).w(wide).h(BUTTON).justify_center();

/** The button that brings the nearest of the `count` cards that need you and are `way` of the window. */
function button(t, comb, way, count) {
  const id = `needs-${way}`;
  return control(t, id).font_medium().text_color(t.ansi1).cursor_pointer().on_click((_event, cx) => redrawn(comb.bring(way), cx))
    .child(face(id).hover((s) => s.bg(t.hover)).child(div().flex_none().size(6).bg(t.ansi1)).child(`${count} ${way}`));
}

/** What `herdr-app check` draws, so that a mistake in any of this fails it: a comb of 120 cards that is scrolled halfway, with a card that needs you above its window and one below. `focus` is a handle that was made before drawing. */
export function samples(t, focus) {
  const count = 120;
  const plain = sampleComb(count, () => false);
  const first = Array.from({ length: count }, (_, i) => i).find((i) => plain.hex[plain.seats.get(`/code/${i}`)].row === 1); // The first row with room for a whole cell.
  const comb = sampleComb(count, (i) => i === first || i === count - 1);
  comb.scrollBy(Math.floor(comb.most / 2));
  const room = v_flex().id("comb-sample-room").size_full().child(paintComb(comb, 768, 0));
  return [div().id("comb-sample-scrolled").flex_none().w(768).h(TILE_HIGH).child(scrolled(t, room, comb, 768, focus))];
}

// The space selector of the head row of hive-v3, which has no sidebar to change the
// space in, and the menu that a click on it opens. The button has the look of the
// design system's Dropdown, and the menu that of its Menu, but that a tick marks the
// active space, where that has a square.
//
// The menu is a dialog of Herdr's, as the settings are, so that it is over the tiles
// and pushes nothing down. Herdr decides where it opens, and closes it on Esc or a
// click beside it. Nothing here learns of that, so the button looks the same while
// the menu is open.
//
// A click on a line only has Herdr show that space. main.js then reads its cards.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props, run, spaces } from "herdr";
import { control, face, mark } from "./dropdown.js";

/** How wide the button and the menu are, and how high the menu is at most, in pixels. */
const BUTTON = 200;
const MENU = 296;
const HIGHEST = 320;
/** How high a line of the menu is, the gap between two, and what is over the first and under the last: the edge and the room in it. */
const LINE = 24;
const GAP = 1;
const INSET = 2;
const EDGE = 1;

/** How high the menu is with `count` lines. It has room for one with none. */
function heightOf(count) {
  const lines = Math.max(count, 1);
  return Math.min(HIGHEST, lines * LINE + (lines - 1) * GAP + 2 * (INSET + EDGE));
}

function openSpaceMenu() {
  openOverlay({ mod: "hive", props: { part: "space-menu" }, kind: "dialog", width: MENU, height: heightOf(spaces().length) });
}

/** The name of the active space, or null when none is. */
export const activeName = () => spaces().find((space) => space.active)?.name ?? null;

/** The button, with `name` as the active space's, or a dash when that is null. The row also drags the window, so a press on the button is kept from it. */
export function spaceSelector(t, name) {
  return control(t, "space-selector").w(BUTTON).cursor_pointer().tooltip(name ?? "No space is active")
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(openSpaceMenu)
    .child(face("space-selector").w_full().hover((s) => s.bg(t.hover))
      .child(div().flex_none().text_color(t.muted).child("Space"))
      .child(mark(t, true))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(name ?? "–"))
      .child(svg("mods/hive/chevron.svg").flex_none().size(10).text_color(t.muted)));
}

/** The menu, which Herdr shows as this mod once more, in the dialog that the button opens. */
export class SpaceMenu {
  draw(t) {
    return menu(t, spaces(), (id) => {
      run("space.select", { id });
      closeOverlay(props().overlay);
    });
  }
}

/** The menu with a line for each of `all`, in that order. A click on one runs `pick` with the space's id. */
function menu(t, all, pick) {
  return v_flex().size_full().rounded(6).border_1().border_color(t.input).bg(t.raised).text_size(12).text_color(t.foreground)
    .child(v_flex().id("space-menu-lines").flex_1().min_h(0).p(INSET).gap(GAP).overflow_y_scrollbar()
      .children(all.map(({ id, name, active }) => h_flex().id(`space-menu-${id}`).flex_none().h(LINE).px(8).gap(8).items_center().rounded(4).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip(name).on_click(() => pick(id))
        .child(div().flex_none().w(12).text_color(t.accent).when(active, (el) => el.child("✓")))
        .child(div().flex_1().min_w(0).truncate().child(name)))));
}

/** What `herdr-app check` draws: the menu with a few spaces, one of them with a name too long for its line, with more than fit, with none active, and with none at all. */
export function samples(t) {
  const some = (count, active) => Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `space-${i}`, active: i === active }));
  const long = { id: "long", name: "a-space-with-a-name-that-is-far-too-long-to-fit-in-one-line-of-the-menu", active: false };
  return [[...some(2, 0), long], some(30, 20), some(2, null), []].map((all, i) =>
    div().id(`space-menu-sample-${i}`).w(MENU).h(heightOf(all.length)).flex_none().child(menu(t, all, () => {})));
}

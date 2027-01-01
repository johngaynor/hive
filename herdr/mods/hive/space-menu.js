// The space selector of the head row of hive-v3, and the menu that a click on it
// opens, with a tick on the active space, or on ALL, its first line, while that is chosen.
// The button has the look of the design system's Dropdown, and dropdown.js draws the
// menu.
//
// The menu is a dialog of Herdr's, so that it is over the tiles and pushes nothing
// down. Herdr decides where it opens, and closes it on Esc or a
// click beside it. Nothing here learns of that, so the button looks the same while
// the menu is open.
//
// A click on the line of a space only has Herdr show that space, and ends ALL. main.js
// then reads its cards. One on ALL asks Herdr for nothing, as all-spaces.js says.
import { div, svg } from "gpui-kit";
import { closeOverlay, openOverlay, props, run, spaces } from "herdr";
import { ALL, allChosen, chooseAll, endAll } from "./all-spaces.js";
import { control, face, mark, menu, menuHeight } from "./dropdown.js";

/** How wide the button and the menu are, in pixels. */
const BUTTON = 200;
const MENU = 296;

function openSpaceMenu() {
  openOverlay({ mod: "hive", props: { part: "space-menu" }, kind: "dialog", width: MENU, height: menuHeight(linesOf(spaces(), allChosen()).length) });
}

/** The lines of the menu: ALL, and then the spaces `all`. While ALL is `chosen`, only that is active. */
const linesOf = (all, chosen) => [{ ...ALL, active: chosen }, ...all.map(({ id, name, active }) => ({ id, name, active: active && !chosen }))];

/** What the button names: ALL while that is chosen, or else the active space, or null when none is. */
export const chosenName = () => (allChosen() ? ALL.name : spaces().find((space) => space.active)?.name ?? null);

/** The button, with `name` as chosenName gives it, or a dash when that is null. The row also drags the window, so a press on the button is kept from it. */
export function spaceSelector(t, name) {
  return control(t, "space-selector").w(BUTTON).cursor_pointer().tooltip(name ?? "No space is active")
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(openSpaceMenu)
    .child(face("space-selector").w_full().hover((s) => s.bg(t.hover))
      .child(div().flex_none().text_color(t.muted).child("Space"))
      .child(mark(t))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(name ?? "–"))
      .child(svg("mods/hive/chevron.svg").flex_none().size(10).text_color(t.muted)));
}

/** The menu, which Herdr shows as this mod once more, in the dialog that the button opens. */
export class SpaceMenu {
  draw(t) {
    return menu(t, "space-menu", linesOf(spaces(), allChosen()), (id) => {
      if (id === ALL.id) chooseAll();
      else {
        endAll(); // Also for the space that is active already, when nothing else ends it.
        run("space.select", { id });
      }
      closeOverlay(props().overlay);
    });
  }
}

/** What `herdr-app check` draws: the menu with a few spaces, one of them with a name too long for its line, with ALL chosen, with more than fit, with none active, and with none at all. */
export function samples(t) {
  const some = (count, active) => Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `space-${i}`, active: i === active }));
  const long = { id: "long", name: "a-space-with-a-name-that-is-far-too-long-to-fit-in-one-line-of-the-menu", active: false };
  return [linesOf([...some(2, 0), long], false), linesOf(some(2, 0), true), linesOf(some(30, 20), false), linesOf(some(2, null), false), linesOf([], false)].map((all, i) =>
    div().id(`space-menu-sample-${i}`).w(MENU).h(menuHeight(all.length)).flex_none().child(menu(t, "space-menu", all, () => {})));
}

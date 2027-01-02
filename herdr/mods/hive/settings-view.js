// The view Settings of the layout hive-v3, which is one part of this mod: a navigation at
// the left with a row for each section, and the one section that was chosen in the rest of
// the view. The section Space has two tiles side by side: what settings-space-tile.js draws
// of the hive space that you are in, and the chart of a factory of it, which factory-tile.js
// draws. Each of the other sections is one tile, which settings.js draws.
//
// The choice is kept only here, as v3-view.js keeps that of the view, so it lasts while
// Herdr runs, and Space shows when it starts.
//
// What draws the sections is made once and kept while another section shows, so a switch
// reads nothing, and what was typed in a box is still there. What a section reads is read
// whichever section shows: as the view comes to show, and for Space also every few seconds
// and at once in another space. So each drawing also has the one that isn't drawn look
// whether it has to read.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { FactoryTile, sampleTile as factorySample } from "./factory-tile.js";
import { Settings } from "./settings.js";
import { SettingsSpaceTile, sampleTile as spaceSample } from "./settings-space-tile.js";
import { frame } from "./tile.js";

/** The sections, in the order of their rows, and what the navigation calls each. Those but Space are by the names that settings.js has for them. */
const SECTIONS = { space: "Space", linear: "Linear", claude: "Claude", notifications: "Notifications", bar: "Bottom bar", rented: "Rented machines" };
/** How wide the navigation is, the column of the section Space beside the chart, and the tile of any other section at most, and the space between them, as the layout has it in the other views. */
const NAVIGATION = 180;
const SPACE = 360;
const MOST = 720;
const GAP = 6;

let chosen = "space";

/** Chooses the section called `name`, as SECTIONS has it. */
export function pickSection(name) {
  chosen = name;
}

export class SettingsView {
  constructor(cx) {
    this.settings = new Settings(cx);
    this.space = new SettingsSpaceTile(cx);
    this.factory = new FactoryTile();
  }

  draw(t, _narrow, _width, _height, cx) {
    const pick = (name, cx) => {
      pickSection(name);
      cx.notify();
    };
    if (chosen === "space") {
      this.settings.look(cx);
      return whole(t, chosen, pick, spaceColumns(this.space.draw(t, false, SPACE, Infinity, cx), this.factory.draw(t)));
    }
    this.space.watch(cx);
    return whole(t, chosen, pick, [column("settings-section-column", this.settings.draw(t, chosen, cx).max_w(MOST))]);
  }
}

/** The view: the navigation with the row of `name` highlighted, which calls `pick` with that of a row that is clicked, and `columns` beside it. */
function whole(t, name, pick, columns) {
  return h_flex().id("settings-view").size_full().items_start().gap(GAP).bg(t.chrome)
    .child(navigation(t, name, pick))
    .children(columns);
}

/** The navigation. Its rows look like the sides of the switch between the views, which views.js draws. */
function navigation(t, name, pick) {
  return frame(t, "settings-nav").w(NAVIGATION).flex_none().gap(2)
    .children(Object.entries(SECTIONS).map(([each, label]) => {
      const lit = each === name;
      return h_flex().id(`settings-nav-${each}`).flex_none().w_full().h(30).px(10).items_center().rounded(6).font_semibold().text_color(lit ? t.foreground : t.muted)
        .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_click((_event, cx) => pick(each, cx))
        .child(label);
    }));
}

/** What fills the width that is left, as high as the view, with `tile` in it. */
const column = (id, tile) => div().id(id).flex_1().min_w(0).h_full().child(tile);

/** The section Space: the tile of the space, and the chart in the rest of the width. */
const spaceColumns = (space, chart) => [
  div().id("settings-space-column").flex_none().w(SPACE).h_full().child(space),
  column("settings-factory-column", chart),
];

/** What `herdr-app check` draws, so that a mistake in the navigation or the section Space fails it: the navigation with the row of each other section highlighted and nothing beside it, since settings.js has samples of those, and the section Space with a space and with ALL chosen. `spaceView` is a SpaceView. */
export function samples(t, { spaceView }) {
  const sample = (id, width, name, columns) => div().id(`settings-view-sample-${id}`).w(width).h(600).flex_none().child(whole(t, name, () => {}, columns));
  return [
    ...Object.keys(SECTIONS).filter((name) => name !== "space").map((name) => sample(name, NAVIGATION, name, [])),
    ...[false, true].map((all) => sample(all ? "all" : "space", 1080, "space", spaceColumns(spaceSample(t, spaceView, all), factorySample(t, `settings-view-sample-${all ? "all" : "space"}-chart`, all)))),
  ];
}

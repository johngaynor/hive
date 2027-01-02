// The tile Factory of V3's view Settings, beside the tile Space in its section Space,
// where settings-view.js puts it: its title, and under that a factory of the hive space that you are in as a flowchart,
// which factory-chart.js draws, with no cards on its steps. It is the factory whose
// row was last clicked in the tile Space, or else the one that the space uses. The
// chart scrolls both ways by itself.
//
// It reads nothing. The tile Space, which space.js fills, reads the space, and
// space-read.js has what it last read and which factory was clicked. So where that
// tile says that it looks, that there is no space or why a read failed, this one
// does too, and after a read that failed, it keeps the chart under the reason.
//
// While ALL is chosen in the space selector, it only says to choose a space.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { CHOOSE_SPACE, allChosen } from "./all-spaces.js";
import { DEFAULT, GATED, LOOPS, chartParts } from "./factory-chart.js";
import { LOOKING, NO_SPACE, clicked, factoryDrawn, knownHere, spaceRead, unreadLine, where } from "./space-read.js";
import { frame } from "./tile.js";

const ID = "factory";

export class FactoryTile {
  draw(t) {
    return tile(t, allChosen() ? chooseBody(ID) : body(t, ID, knownHere(spaceRead(), where()), clicked()));
  }
}

/** The title, which is as that of the tile Space, over `under`. */
function tile(t, under) {
  return frame(t).gap(8)
    .child(div().flex_none().h(20).text_size(13).font_semibold().text_color(t.foreground).child("Factory"))
    .child(under);
}

/** What is under the title while ALL is chosen. */
const chooseBody = (id) => div().id(id).w_full().child(CHOOSE_SPACE);

/** All that is under the title, for what is `known` of the space, as knownHere gives it, and the factory that was clicked, as `at`, or null. A flowchart scrolls in a box of its own, under its head line, and anything else scrolls as a whole. */
function body(t, id, known, at) {
  const { space, problem } = known;
  const factory = factoryDrawn(known, at);
  const charted = factory !== null && factory.problems === undefined;
  return v_flex().id(id).w_full().flex_1().min_h(0).gap(8)
    .when(!charted, (el) => el.overflow_y_scrollbar())
    .when(problem !== undefined, (el) => el.child(div().id(`${id}-unread`).flex_none().text_color(t.ansi1).child(unreadLine(problem))))
    .children(space === undefined ? (problem === undefined ? [div().child(LOOKING)] : [])
      : space === null ? [div().child(NO_SPACE)]
      : chartParts(t, `${id}-chart`, factory, (box) => box.flex_1().min_h(0).overflow_scroll()));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const OWN = "/Users/you/.hive/spaces/api/factories";
const factory = (name, more = {}) => ({ name, whose: "space", folder: `${OWN}/${name}`, called: `the space api's factory ${name}`, used: false, graph: DEFAULT, ...more });
const BROKEN = factory("broken", { graph: undefined, problems: ["factory.yaml: name: isn't a string", "steps.build: names the agent nosuch, which isn't there"] });
const having = (...factories) => ({ of: "s1", space: { name: "api", factories } });
const UNREAD = "hive can't read your spaces: EACCES: permission denied, scandir '/Users/you/.hive/spaces'";
// Each is what is known of the space, and the folder of the factory clicked, if one was.
const SAMPLES = [
  [{}],
  [having(factory("default", { used: true }))],
  [having(factory("default", { used: true }), factory("gated", { graph: GATED })), `${OWN}/gated`],
  [having(factory("loops", { used: true, graph: LOOPS }))],
  [having({ ...BROKEN, used: true })],
  [having(factory("default"))],
  [{ of: "s1", space: null }],
  [{ problem: UNREAD }],
  [{ ...having(factory("default", { used: true })), problem: UNREAD }],
];

/** The tile with the chart of a space's factory, or with ALL chosen, for the sample of the section that it is in. What is under its title has the id `id`. */
export const sampleTile = (t, id, all) => tile(t, all ? chooseBody(id) : body(t, id, having(factory("default", { used: true })), null));

export function samples(t) {
  const sample = (name, under) => div().id(`factory-tile-sample-${name}`).w(1200).h(320).flex_none().child(tile(t, under(`factory-tile-sample-${name}-view`)));
  return [
    ...SAMPLES.map(([known, folder], i) => sample(i, (id) => body(t, id, known, folder === undefined ? null : { of: "s1", space: "api", folder }))),
    sample("all", chooseBody),
  ];
}

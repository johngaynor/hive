// The Factories tab, over the side that your terminals are on: a group for each
// space in ~/.hive/spaces, that of the repo you are in first, with the factory
// that its cards go through, or why none does, and then its own factories and
// hive's, each with whose it is, a mark on the one in use, a note on one of
// hive's that one of the space's own hides, and what is wrong with one that
// can't be used.
//
// factories.ts reads them with hive's own code, every few seconds while the tab
// shows. This works out nothing about spaces or factories. It only puts the
// current space first and draws what that says.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { seen } from "./seen.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 5000;
const MONO = "JetBrains Mono";
const SPACE = "Space/";
const NO_SPACES = "There are no spaces in ~/.hive/spaces.";
/** The sides of the tab and of the groups in it, and the gap between the groups. */
const PAD = 16;
const BETWEEN = 12;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const HOME = "/Users/you/.hive";
const SHIPPED = `${HOME}/hive/factories`;
const factory = (space, name, whose, more = {}) => ({
  name, whose, folder: whose === "hive" ? `${SHIPPED}/${name}` : `${HOME}/spaces/${space}/factories/${name}`,
  called: whose === "hive" ? `hive's factory ${name}` : `the space ${space}'s factory ${name}`, used: false, graph: {}, ...more,
});
const uses = (space, name, whose) => {
  const { folder, called } = factory(space, name, whose);
  return { written: name, name, whose, folder, called };
};
const SPACES_READ = {
  spaces: [
    {
      name: "api", folder: `${HOME}/spaces/api`, uses: uses("api", "default", "space"),
      factories: [
        factory("api", "default", "space", { used: true, hides: true }),
        factory("api", "small", "space"),
        factory("api", "broken", "space", { graph: undefined, problems: ["factory.yaml: name: isn't a string", "steps.build: names the agent nosuch, which isn't there"] }),
        factory("api", "default", "hive"),
      ],
    },
    { name: "hive", folder: `${HOME}/spaces/hive`, uses: uses("hive", "default", "hive"), factories: [factory("hive", "default", "hive", { used: true })] },
    {
      name: "web", folder: `${HOME}/spaces/web`, problem: `${HOME}/spaces/web/hive.yaml names the factory nosuch, which neither the space nor hive has`,
      factories: [factory("web", "default", "hive")],
    },
  ],
};
// Each is what was read, and the space of the repo you are in.
const SAMPLES = [
  [null, null],
  [SPACES_READ, "hive"],
  [{ spaces: [] }, null],
  [{ problem: "hive can't read your spaces, so it can't tell which factory this repo's cards go through: EACCES: permission denied, scandir '/Users/you/.hive/spaces'" }, null],
];

/** What factories.ts says, or `{ problem }` when the factories couldn't be read. An old list would pass for the one now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/factories.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

/** The name of the space of the repo you are in, from its label in Linear, or null when that can't be told. */
function current() {
  const { label } = seen();
  return typeof label === "string" && label.startsWith(SPACE) ? label.slice(SPACE.length) : null;
}

export class FactoriesView {
  /** What factories.ts last said, and null before it has. */
  data = null;
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.open = shown() === "factories";
      this.read(cx);
    });
  }

  read(cx) {
    if (this.busy || !this.open || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take();
      this.busy = false;
      if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === "factories"; // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "factories", this.data, current());
  }
}

export function samples(t) {
  return SAMPLES.map(([data, here], i) => div().id(`factories-sample-${i}`).w(720).h(900).flex_none().child(page(t, `factories-sample-${i}-view`, data, here)));
}

function page(t, id, data, here) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(PAD).gap(BETWEEN).text_size(12).text_color(t.muted)
    .children(data === null ? [div().child("Looking…")]
      : data.problem !== undefined ? [div().text_color(t.ansi1).child(`Couldn't read the factories: ${data.problem}`)]
      : data.spaces.length === 0 ? [div().child(NO_SPACES)]
      : ordered(data.spaces, here).map((space) => group(t, `${id}-${space.name}`, space)));
}

/** The spaces in hive's order, but that of the repo you are in first. */
function ordered(all, here) {
  const first = all.filter(({ name }) => name === here);
  return [...first, ...all.filter(({ name }) => name !== here)];
}

/** A space's group: its name and folder, the factory that it uses or why none, and its factories. */
function group(t, id, { name, folder, uses, problem, factories }) {
  const hidden = new Set(factories.filter(({ whose, hides }) => whose === "space" && hides === true).map(({ name }) => name));
  return v_flex().id(id).flex_none().w_full().px(PAD).py(14).gap(10).rounded(4).border_1().border_color(t.border).bg(t.chrome)
    .child(h_flex().w_full().flex_wrap().gap_x(8).gap_y(2).items_baseline()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(name))
      .child(div().min_w(0).truncate().text_color(t.dim).child(folder)))
    .child(problem !== undefined ? div().id(`${id}-problem`).text_color(t.ansi1).child(problem) : div().id(`${id}-uses`).text_color(t.foreground).child(`Uses ${uses?.called}`))
    .child(v_flex().w_full().gap(6).children(factories.map((each, i) => row(t, `${id}-factory-${i}`, each, each.whose === "hive" && hidden.has(each.name)))));
}

/** A factory: a mark when it is the one in use, its name, whose it is, a note when one of the space's own hides it, and what is wrong with it when it can't be used. */
function row(t, id, { name, whose, used, problems }, hiddenBy) {
  const broken = problems !== undefined;
  return v_flex().id(id).w_full().gap(2)
    .child(h_flex().w_full().flex_wrap().gap(8).items_center()
      .child(div().id(`${id}-mark`).flex_none().w(10).text_color(t.accent).when(used, (el) => el.child("●")))
      .child(div().flex_none().font_family(MONO).text_color(used ? t.foreground : t.muted).when(used, (el) => el.font_semibold()).child(name))
      .child(div().flex_none().px(6).rounded(3).border_1().border_color(t.border).text_size(11).text_color(t.dim).child(whose === "hive" ? "hive's" : "the space's"))
      .when(used, (el) => el.child(div().flex_none().text_color(t.accent).child("in use")))
      .when(hiddenBy, (el) => el.child(div().flex_none().text_color(t.dim).child(`the space's own ${name} hides it`)))
      .when(broken, (el) => el.child(div().flex_none().text_color(t.ansi1).child("can't be used"))))
    .when(broken, (el) => el.children(problems.map((problem) => div().pl(18).text_color(t.ansi1).child(`- ${problem}`))));
}

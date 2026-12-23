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
//
// Below the groups, it has a factory as a flowchart, which factory-chart.js draws:
// the one clicked in the list, told apart by its folder, or else the one that the
// current space uses. A click only chooses what is drawn, and once the clicked one
// is no longer in the list, the one in use is drawn again.
//
// The chart has each running card of the repo you are in whose run goes through
// the factory drawn, on the box of its step. Each factory in the list has a count
// of the running cards that are on its steps, by the same rule.
//
// Each group has Change…, which starts a chat in the space's folder, as the
// Chat section starts one, and picks it there in the Herdr space you are in.
// The chat changes the space with hive space, as chat.md says, and this tab
// shows the change once it reads the list again. A space that can start no card
// has Fix in chat in its place, whose chat has hive's reason as its first
// message. Below the groups, also with none, New space… starts a chat in the
// folder of the Herdr space you are in, whose first message says that you want
// a new hive space, so that it makes one with hive space new. The tile
// Space of V3's view Settings, which space.js fills, has the same three buttons.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { ELSEWHERE, NO_SPACE, here as chatHere, startChat } from "./chat.js";
import { DEFAULT, GATED, LOOPS, chartParts, step } from "./factory-chart.js";
import { cardsOnSteps } from "./flow.js";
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
const CHANGE = "Claude Code in this space's folder, to change it with hive space";
const FIX = "Claude Code in this space's folder, told why no card of it starts, to fix it with hive space";
const NEW_SPACE = "Claude Code in this Herdr space's folder, to make a hive space for its repo with hive space new";
/** The first message of the chat that New space… starts. */
const FIRST_NEW = "I want to make a new hive space.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const HOME = "/Users/you/.hive";
const SHIPPED = `${HOME}/hive/factories`;
/** A space's own, with steps of its own. */
const SMALL = {
  name: "Small",
  steps: [step("draft", { agent: "writer", model: "sonnet" }), step("check", { agent: "checker", main: false })],
  starts: [{ step: "draft" }],
  edges: [{ from: "draft", to: "check" }, { from: "check", to: "end", when: "It passed." }],
};
const factory = (space, name, whose, more = {}) => ({
  name, whose, folder: whose === "hive" ? `${SHIPPED}/${name}` : `${HOME}/spaces/${space}/factories/${name}`,
  called: whose === "hive" ? `hive's factory ${name}` : `the space ${space}'s factory ${name}`, used: false, graph: DEFAULT, ...more,
});
/** The space `name` alone, which uses `used`. */
const using = (name, used) => ({ spaces: [{ name, folder: `${HOME}/spaces/${name}`, uses: uses(name, used.name, "space"), factories: [factory(name, used.name, "space", { used: true, ...used })] }] });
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
        factory("api", "small", "space", { graph: SMALL }),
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
/** Running cards, as cards.ts gives them, of a repo whose space uses hive's default. */
const DEFAULT_STEPS = ["plan", "build", "review", "pr"];
const running = (id, name, status, at, more = {}) => ({ id, title: `The card ${name}`, name, status, steps: DEFAULT_STEPS, at, factory: `${SHIPPED}/default`, ...more });
const CARDS = [
  running("LAB-12", "export-orders", "Stuck", 2),
  running("LAB-13", "sort-orders", "Asking", 1),
  running(null, "add-a-json-flag", "Working", 0),
  ...["LAB-14", "LAB-15", null, "LAB-17"].map((id, i) => running(id, `more-${i}`, "Working", 1)),
  running("LAB-18", "of-its-own", "Working", 0, { factory: "/Users/you/factories/mine" }),
  running("LAB-19", "on-pr", "On PR", DEFAULT_STEPS.length),
];
// Each is what was read, the space of the repo you are in, the folder of the factory clicked, if one was, and the running cards, if any.
const SAMPLES = [
  [null, null],
  [SPACES_READ, "hive"],
  [SPACES_READ, "hive", `${HOME}/spaces/api/factories/small`],
  [{ spaces: [] }, null],
  [{ spaces: [] }, null, null, [], { folder: null, away: true }],
  [{ problem: "hive can't read your spaces, so it can't tell which factory this repo's cards go through: EACCES: permission denied, scandir '/Users/you/.hive/spaces'" }, null],
  [using("gates", { name: "gated", graph: GATED }), "gates"],
  [using("loops", { name: "loops", graph: LOOPS }), "loops"],
  [using("broken", { name: "broken", graph: undefined, problems: ["factory.yaml: name: isn't a string", "steps.build: names the agent nosuch, which isn't there"] }), "broken"],
  [SPACES_READ, "hive", null, CARDS],
  [SPACES_READ, "hive", `${HOME}/spaces/api/factories/small`, CARDS],
  [SPACES_READ, "hive", null, [], { folder: null, away: true }],
  [SPACES_READ, "hive", null, [], { folder: null, away: false }],
  [SPACES_READ, "hive", null, [], undefined, "Couldn't start a chat: no room"],
];

/** What factories.ts says, or `{ problem }` when the factories couldn't be read. An old list would pass for the one now. The tile Pipeline of hive-v3 reads them with it too. */
export async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/factories.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

/** The name of the space of the repo you are in, from its label in Linear, or null when that can't be told. */
export function current() {
  const { label } = seen();
  return typeof label === "string" && label.startsWith(SPACE) ? label.slice(SPACE.length) : null;
}

/** Starts the chats of Change…, Fix in chat and New space…, one at a time. The Factories tab and the tile Space, which have those buttons, have one each. */
export class ChatStarter {
  /** Whether a chat is starting, and why the last one couldn't, or null. */
  starting = false;
  problem = null;

  /** What the buttons need in the Herdr space you are in: its folder, or null, whether it is on another computer, why the last chat couldn't start, or null, and what a click calls with the chat's folder, the click's cx and the chat's first message, if any. */
  here() {
    const { folder, away } = chatHere();
    return { folder, away, problem: this.problem, change: (space, cx, first) => this.start(folder, space, cx, first) };
  }

  /** Starts a chat in the folder `space`, of a hive space or for New space… the Herdr space's own, picked in the Chat section of the Herdr space whose folder is `at`, with `first` as its first message, if any. A click while one starts does nothing. */
  start(at, space, cx, first) {
    if (this.starting) return;
    this.starting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await startChat(at, space, first);
        this.problem = null;
      } catch (error) {
        this.problem = `Couldn't start a chat: ${error.message}`;
      }
      this.starting = false;
      cx.notify();
    });
  }
}

export class FactoriesView {
  /** What factories.ts last said, and null before it has. */
  data = null;
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};
  /** The folder of the factory clicked, which is drawn while it is in the list, or null. */
  chosen = null;
  chats = new ChatStarter();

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
      if (this.chosen !== null && Array.isArray(this.data.spaces) && find(this.data.spaces, this.chosen) === null) this.chosen = null; // It is gone, so it isn't drawn again unasked.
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
    const choose = (folder, cx) => {
      this.chosen = folder;
      cx.notify();
    };
    return page(t, "factories", this.data, current(), this.chosen, choose, seen().cards ?? [], this.chats.here());
  }
}

export function samples(t) {
  return SAMPLES.map(([data, here, chosen = null, cards = [], at = { folder: "/code/api", away: false }, problem = null], i) =>
    div().id(`factories-sample-${i}`).w(720).h(900).flex_none().child(page(t, `factories-sample-${i}-view`, data, here, chosen, () => {}, cards, { ...at, problem, change: () => {} })));
}

/** `chosen` is the folder of the factory clicked, or null, `choose` what a click on a factory calls with its folder, `cards` the running cards of the repo you are in, as cards.ts gives them, and `chat` what Change…, Fix in chat and New space… need, as ChatStarter's `here` gives it. New space… is below the groups, or what is there in their place once the list is read, and above the chart. */
function page(t, id, data, here, chosen, choose, cards, chat) {
  const shows = Array.isArray(data?.spaces) ? drawn(data.spaces, here, chosen) : null;
  const add = () => h_flex().w_full().child(newSpaceButton(t, id, chat));
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(PAD).gap(BETWEEN).text_size(12).text_color(t.muted)
    .children(data === null ? [div().child("Looking…")]
      : data.problem !== undefined ? [div().text_color(t.ansi1).child(`Couldn't read the factories: ${data.problem}`), add()]
      : data.spaces.length === 0 ? [div().child(NO_SPACES), add()]
      : [...ordered(data.spaces, here).map((space) => group(t, `${id}-${space.name}`, space, shows?.folder, choose, cards, chat)), add(), chart(t, `${id}-chart`, shows, cards)])
    .when(chat.problem !== null, (el) => el.child(div().id(`${id}-chat-problem`).text_color(t.ansi1).child(chat.problem)));
}

/** The factory that the space of the repo you are in uses, or null when that can't be told. */
function inUse(all, here) {
  return all.find(({ name }) => name === here)?.factories.find(({ used }) => used === true) ?? null;
}

/** The factory in any space whose folder is `folder`, or null. */
function find(all, folder) {
  return all.flatMap(({ factories }) => factories).find((each) => each.folder === folder) ?? null;
}

/** The factory to draw: the one clicked while it is in the list, or else the one in use. */
function drawn(all, here, chosen) {
  return (chosen === null ? null : find(all, chosen)) ?? inUse(all, here);
}

/** The panel with the factory as a flowchart, as factory-chart.js draws it, with the running cards on their steps. */
function chart(t, id, factory, cards) {
  return v_flex().id(id).flex_none().w_full().px(PAD).py(14).gap(10).rounded(4).border_1().border_color(t.border).bg(t.chrome)
    .children(chartParts(t, id, factory, (box) => box.overflow_x_scroll(), cards));
}

/** The spaces in hive's order, but that of the repo you are in first. */
function ordered(all, here) {
  const first = all.filter(({ name }) => name === here);
  return [...first, ...all.filter(({ name }) => name !== here)];
}

/** A space's group: its name and folder, Change…, or Fix in chat when no card of it starts, the factory that it uses or why none, and its factories. `shows` is the folder of the factory drawn, `choose` what a click on one calls, `cards` the running cards, which each factory counts, and `chat` what the button needs, as `page` has it. */
function group(t, id, { name, folder, uses, problem, factories }, shows, choose, cards, chat) {
  const hidden = new Set(factories.filter(({ whose, hides }) => whose === "space" && hides === true).map(({ name }) => name));
  return v_flex().id(id).flex_none().w_full().px(PAD).py(14).gap(10).rounded(4).border_1().border_color(t.border).bg(t.chrome)
    .child(h_flex().w_full().gap(8).items_center()
      .child(h_flex().flex_1().min_w(0).flex_wrap().gap_x(8).gap_y(2).items_baseline()
        .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(name))
        .child(div().min_w(0).truncate().text_color(t.dim).child(folder)))
      .child(problem !== undefined ? fixButton(t, id, folder, chat, problem) : changeButton(t, id, folder, chat)))
    .child(problem !== undefined ? div().id(`${id}-problem`).text_color(t.ansi1).child(problem) : div().id(`${id}-uses`).text_color(t.foreground).child(`Uses ${uses?.called}`))
    .child(v_flex().w_full().gap(2).children(factories.map((each, i) => row(t, `${id}-factory-${i}`, each, each.whose === "hive" && hidden.has(each.name), each.folder === shows, choose, cards))));
}

/** Change… of the hive space in `folder`. The id of each of these three starts with `id`, and `chat` is what ChatStarter's `here` gives. */
export const changeButton = (t, id, folder, chat) => change(t, `${id}-change`, folder, chat, "Change…", CHANGE);

/** Fix in chat of the hive space in `folder`, whose chat has why no card of it starts, `problem`, as its first message. */
export const fixButton = (t, id, folder, chat, problem) => change(t, `${id}-fix`, folder, chat, "Fix in chat", FIX, problem);

/** New space…, for the Herdr space you are in. */
export const newSpaceButton = (t, id, chat) => change(t, `${id}-new-space`, chat.folder, chat, "New space…", NEW_SPACE, FIRST_NEW);

/** Change…, Fix in chat or New space…, as `label` says, drawn as Start a chat is in chat.js, which starts a chat in `folder`, the space's or for New space… the Herdr space's, with `first` as its first message, if any, and says `tip` when pointed at. With no Herdr space here to show the chat in, it is dimmed, says why when pointed at, and a click does nothing. A press on it is kept from what is around it, as on a factory. */
function change(t, id, folder, { folder: at, away, change }, label, tip, first) {
  const button = h_flex().id(id).flex_none().h(26).px(12).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation());
  if (at === null) return button.text_color(t.dim).tooltip(away ? ELSEWHERE : NO_SPACE).child(label);
  return button.text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tip).on_click((_event, cx) => change(folder, cx, first)).child(label);
}

/** A factory: a mark when it is the one in use, its name, how many running cards are on its steps when any are, as the chart puts them, whose it is, a note when one of the space's own hides it, and what is wrong with it when it can't be used. It is lit while it is the one drawn, and a click draws it. A press on it is kept from what is around it, as on a tab in views.js. */
function row(t, id, { name, whose, used, problems, folder, graph }, hiddenBy, lit, choose, cards) {
  const broken = problems !== undefined;
  const count = Object.values(cardsOnSteps(cards, folder, (graph?.steps ?? []).map((step) => step.name))).reduce((sum, on) => sum + on.length, 0);
  return v_flex().id(id).w_full().gap(2).px(4).py(2).rounded(4).cursor_pointer()
    .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((s) => s.bg(t.hover))).tooltip("Draw it")
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click((_event, cx) => choose(folder, cx))
    .child(h_flex().w_full().flex_wrap().gap(8).items_center()
      .child(div().id(`${id}-mark`).flex_none().w(10).text_color(t.accent).when(used, (el) => el.child("●")))
      .child(div().flex_none().font_family(MONO).text_color(used ? t.foreground : t.muted).when(used, (el) => el.font_semibold()).child(name))
      .when(count > 0, (el) => el.child(div().id(`${id}-count`).flex_none().px(6).rounded(3).border_1().border_color(t.border).text_size(11).text_color(t.foreground)
        .tooltip(count === 1 ? "1 running card goes through it" : `${count} running cards go through it`).child(String(count))))
      .child(div().flex_none().px(6).rounded(3).border_1().border_color(t.border).text_size(11).text_color(t.dim).child(whose === "hive" ? "hive's" : "the space's"))
      .when(used, (el) => el.child(div().flex_none().text_color(t.accent).child("in use")))
      .when(hiddenBy, (el) => el.child(div().flex_none().text_color(t.dim).child(`the space's own ${name} hides it`)))
      .when(broken, (el) => el.child(div().flex_none().text_color(t.ansi1).child("can't be used"))))
    .when(broken, (el) => el.children(problems.map((problem) => div().pl(18).text_color(t.ansi1).child(`- ${problem}`))));
}

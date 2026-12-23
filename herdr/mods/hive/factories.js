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
// Below the groups, it draws a factory as a flowchart, from its graph alone,
// where flow.js says each part goes: the one clicked in the list, told apart by
// its folder, or else the one that the current space uses. A click only chooses
// what is drawn, and once the clicked one is no longer in the list, the one in
// use is drawn again.
//
// Each running card of the repo you are in whose run goes through the factory
// drawn is on the box of its step, by its name, in the colour that the Agents
// rows give its status: the first 2 of a step, and then how many more there are.
// A click on one does what one on its row in the Agents list does. Each factory
// in the list has a count of the running cards that are on its steps, by the
// same rule.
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
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { COLORS, openCard } from "./agents.js";
import { shownAs } from "./answers.js";
import { ELSEWHERE, NO_SPACE, here as chatHere, startChat } from "./chat.js";
import { cardsOnSteps, layoutOf } from "./flow.js";
import { seen, sent } from "./seen.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 5000;
const MONO = "JetBrains Mono";
const SPACE = "Space/";
const NO_SPACES = "There are no spaces in ~/.hive/spaces.";
/** The sides of the tab and of the groups in it, and the gap between the groups. */
const PAD = 16;
const BETWEEN = 12;
const CLICK = "Click a factory to draw it";
const CHANGE = "Claude Code in this space's folder, to change it with hive space";
const FIX = "Claude Code in this space's folder, told why no card of it starts, to fix it with hive space";
const NEW_SPACE = "Claude Code in this Herdr space's folder, to make a hive space for its repo with hive space new";
/** The first message of the chat that New space… starts. */
const FIRST_NEW = "I want to make a new hive space.";
/** How many cards a step shows before it says how many more there are. */
const CARDS_SHOWN = 2;
/** A step with gates has one. */
const DIAMOND = PathBuilder.fill().move_to("50%", "0%").line_to("100%", "50%").line_to("50%", "100%").line_to("0%", "50%").close().build();

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const HOME = "/Users/you/.hive";
const SHIPPED = `${HOME}/hive/factories`;
const step = (name, more = {}) => ({ name, agent: "foreman", main: true, model: "opus", web: false, may: "change", card: "", gates: [], ...more });
/** As graphOf gives hive's default. */
const DEFAULT = {
  name: "Default",
  steps: [step("research", { web: true, may: "edit" }), step("plan", { gates: [{ name: "approve-plan", prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: "The card has the label approve-plan of the group Flow.", label: "Flow/approve-plan" }] }),step("build"), step("review", { agent: "reviewer", main: false, may: "read" }), step("pr", { model: "sonnet", card: "Flow/research" })],
  starts: [{ step: "research", label: "Flow/research" }, { step: "plan" }],
  edges: [
    { from: "research", to: "plan", when: "The human approved something." },
    { from: "research", to: "end", when: "The human approved nothing." },
    { from: "plan", to: "build" },
    { from: "build", to: "review" },
    { from: "review", to: "pr", when: "Nothing must be fixed." },
    { from: "review", to: "build", when: "Something must be fixed." },
    { from: "pr", to: "end", when: "The pull request is open and has all of the work." },
    { from: "pr", to: "review", when: "You settled a conflict or fixed a failed check and have not pushed it." },
  ],
};
/** A step with a gate and every badge. */
const GATED = {
  name: "Gated",
  steps: [
    step("build", { model: "", web: true, may: "edit", card: "Flow/research", gates: [{ name: "lint", prompt: "Run the linter.", outputs: "What it said." }, { name: "types", prompt: "Check the types.", outputs: "What it said.", label: "Flow/typed" }] }),
    step("check", { agent: "checker", main: false, model: "sonnet", may: "read" }),
  ],
  starts: [{ step: "build" }],
  edges: [{ from: "build", to: "check" }, { from: "check", to: "end", when: "It passed." }, { from: "check", to: "build", when: "It failed." }],
};
/** One whose back edges are chips, since a step has one to itself, and with a label on a chip and on an edge between two steps. Its edit is inside a step of its worker's. */
const LOOPS = {
  name: "Loops",
  steps: [step("draft"), step("edit", { agent: "editor", main: false, sharedWithin: "polish" })],
  starts: [{ step: "draft" }],
  edges: [{ from: "draft", to: "draft", label: "Flow/slow", when: "It isn't done." }, { from: "draft", to: "edit", label: "Flow/fast" }, { from: "edit", to: "end", when: "It reads well." }, { from: "edit", to: "draft", when: "It needs more." }],
};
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

/** The factory as a flowchart, with the running cards on their steps, what is wrong with it when it can't be used, or that none is drawn. */
function chart(t, id, factory, cards) {
  const box = v_flex().id(id).flex_none().w_full().px(PAD).py(14).gap(10).rounded(4).border_1().border_color(t.border).bg(t.chrome);
  if (factory === null) return box.child(div().id(`${id}-none`).text_color(t.dim).child(CLICK));
  const title = div().text_size(13).font_semibold().text_color(t.foreground).child(factory.called);
  if (factory.problems !== undefined) {
    return box.child(title)
      .child(v_flex().id(`${id}-problems`).gap(2).text_color(t.ansi1)
        .child(div().child("can't be used"))
        .children(factory.problems.map((problem) => div().child(`- ${problem}`))));
  }
  const graph = { steps: [], starts: [], edges: [], ...factory.graph };
  const on = cardsOnSteps(cards, factory.folder, graph.steps.map(({ name }) => name));
  const layout = layoutOf(graph, { cards: Object.keys(on).length > 0 });
  const { width, height } = layout;
  const x = (at) => `${(100 * at) / width}%`;
  const y = (at) => `${(100 * at) / height}%`;
  const over = (path, color) => div().absolute().left(0).top(0).size_full().child(paint(path, color));
  const color = (kind) => (kind === "back" ? t.dim : t.muted);
  const line = ({ points }) => points.slice(1).reduce((path, [px, py]) => path.line_to(x(px), y(py)), PathBuilder.stroke(1.5).move_to(x(points[0][0]), y(points[0][1]))).build();
  const head = ({ head: [a, b, c] }) => PathBuilder.fill().move_to(x(a[0]), y(a[1])).line_to(x(b[0]), y(b[1])).line_to(x(c[0]), y(c[1])).close().build();
  return box.child(title)
    .child(div().id(`${id}-scroll`).w_full().overflow_x_scroll()
      .child(div().relative().flex_none().w(width).h(height).text_size(10)
        .children(layout.edges.flatMap((edge) => [over(line(edge), color(edge.kind)), over(head(edge), color(edge.kind))]))
        .child(mark(t, `${id}-start`, layout.start, "start", true))
        .child(mark(t, `${id}-end`, layout.end, "end", false))
        .children(layout.boxes.map((place, i) => stepBox(t, `${id}-step-${i}`, place, graph.steps[i], layout.chips?.[place.name] ?? [], on[place.name] ?? [])))
        .children(layout.edges.flatMap((edge, i) => words(t, `${id}-edge-${i}`, edge)))));
}

/** The start, a dot, or the end, a ring, with its name below it. */
function mark(t, id, { x, y, w, h }, name, filled) {
  const dot = div().id(id).absolute().left(x).top(y).w(w).h(h).rounded_full();
  return div().absolute().left(0).top(0).size_full()
    .child(filled ? dot.bg(t.accent) : dot.border_2().border_color(t.accent))
    .child(h_flex().absolute().left(x - 10).top(y + h + 2).w(w + 20).justify_center().text_color(t.dim).child(name));
}

/** A step: its name, a diamond when it has gates, its agent and whose session, its model, its badges, its edges back when they are chips, and the cards on it. */
function stepBox(t, id, { x, y, w, h }, { name, agent, main, sharedWithin, model, web, may, card, gates }, chips, cards) {
  const badges = [web ? "web" : null, may === "change" ? null : `may: ${may}`, card === "" ? null : `card ${card}`].filter((badge) => badge !== null);
  return v_flex().id(id).absolute().left(x).top(y).w(w).h(h).px(8).py(6).gap(2).overflow_hidden().rounded(4).border_1().border_color(t.border).bg(t.background).text_size(11)
    .child(h_flex().gap(6).items_center()
      .child(div().min_w(0).truncate().font_family(MONO).font_semibold().text_color(t.foreground).child(name))
      .when(gates.length > 0, (el) => el.child(div().id(`${id}-gates`).flex_none().size(10).tooltip(`gates: ${gates.map((gate) => (gate.label === undefined ? gate.name : `${gate.name} (${gate.label})`)).join(", ")}`).child(paint(DIAMOND, t.accent)))))
    .child(h_flex().gap(6)
      .child(div().min_w(0).truncate().text_color(t.muted).child(agent))
      .child(sharedWithin === undefined
        ? div().flex_none().text_color(t.dim).child(main ? "main session" : "fresh session")
        : div().id(`${id}-session`).flex_none().text_color(t.dim).tooltip(`${agent} carries on its session within ${sharedWithin}`).child("shared session")))
    .child(div().truncate().text_color(t.muted).child(model === "" ? "default model" : model))
    .child(h_flex().gap(4).flex_wrap().children(badges.map((badge) => div().flex_none().px(4).rounded(3).border_1().border_color(t.border).text_size(10).text_color(t.dim).child(badge))))
    .children(chips.map(({ to, label, when }, i) => {
      const says = saidOf({ label, when });
      const text = `back to ${to}${says === "" ? "" : `: ${says}`}`;
      return div().id(`${id}-chip-${i}`).truncate().px(4).rounded(3).bg(t.surface).text_size(10).text_color(t.dim).tooltip(text).child(text);
    }))
    .when(cards.length > 0, (el) => el.child(onStep(t, `${id}-cards`, cards)));
}

/** The first cards on a step, each by its name in the colour of its status, and then how many more there are, which names them when pointed at. A click on a card does what one on its row in the Agents list does, with the card as that list shows it, and a press on it is kept from what is around it. */
function onStep(t, id, cards) {
  const pill = () => div().flex_none().px(4).rounded(3).border_1().border_color(t.border).font_family(MONO).text_size(10);
  const more = cards.slice(CARDS_SHOWN);
  return h_flex().id(id).mt_auto().gap(4).items_center().overflow_hidden()
    .children(cards.slice(0, CARDS_SHOWN).map((card, i) => {
      const { id: issue, name, title, status } = card;
      return pill().id(`${id}-${i}`).min_w(0).truncate().cursor_pointer().hover((s) => s.bg(t.hover)).text_color(t[COLORS[status]] ?? t.muted).tooltip(`${title} · ${status}`)
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(() => openCard(shownAs(card, new Map(Object.entries(sent())))))
        .child(issue ?? name);
    }))
    .when(more.length > 0, (el) => el.child(pill().id(`${id}-more`).text_color(t.dim).tooltip(more.map(({ id: issue, name }) => issue ?? name).join(", ")).child(`+${more.length}`)));
}

/** What an edge says: its label and its when, those that it has. */
const saidOf = ({ label, when }) => [label, when].filter((part) => part !== undefined).join(" · ");

/** What an edge says, where flow.js puts it, or nothing. */
function words(t, id, { kind, label, when, labelAt: { x, y, w, h } }) {
  const text = saidOf({ label, when });
  if (text === "") return [];
  const place = div().id(id).absolute().left(x).top(y).w(w).h(h).overflow_hidden().tooltip(text).text_color(kind === "back" ? t.dim : label !== undefined ? t.accent : t.muted);
  return [kind === "straight" ? place.flex().flex_col().justify_end().items_center().child(div().text_center().child(text)) : place.truncate().text_center().child(text)];
}

/** Herdr's own window takes the name here, so the kit's goes by this one. */
const paint = (path, color) => globalThis.window.paint_path(path, color).size_full();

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

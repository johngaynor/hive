// The All spaces tab, over the side that your terminals are on, right after the
// Dashboard: the cards of every space in ~/.hive/spaces, whichever space you are
// in. It is a view only. No card starts from it, and its rows have no button but
// Open PR, which opens a card's pull request in the browser, as on the Dashboard.
//
// Its first line is the line of Agents that /brief starts with, counted over
// every space. Then each space has a group, by name: its name, the factory that
// its cards go through in the Factories tab's words, or in red why no card of it
// starts, and whether a hive watch runs for its repo. Under that is a row for
// each card of its repo, in the Dashboard's order, or `No cards.`, or in red why
// they can't be read, which leaves the other spaces as they are. A space with
// several repos has the cards of all of them, each with its repo's name as a Tag
// before its title, and its watch in the Services tab's words. The repos whose
// watch or cards can't be read are named in red over the cards of the others,
// with why. A row has the name of the card's issue, or its own, its title, its
// status in the colour that the Agents section gives it, the step it stands on
// and how far along, the factory its run started with, the model of that step
// when the factory names one, and its age. A card with no run has only its name
// and its status, and that Tag.
//
// all-spaces.ts reads it all with hive's own code, every 10 seconds while the tab
// shows, as often as the Services tab is drawn again. This works out nothing
// about spaces or cards. It only draws what that says.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { COLORS, unreadRepos } from "./agents.js";
import { panel } from "./dashboard.js";
import { small, tag } from "./switch.js";
import { age, closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { SOME_WATCHED, spaceWatch } from "./watching.js";

/** The part of the layout that it is. */
const PART = "all-spaces";
/** How often it reads and is drawn again while it shows. */
const READ_MS = 10_000;
const NO_SPACES = "No spaces yet.";
const NO_CARDS = "No cards.";
/** The words for a watch that name no repo, which are short enough for a Tag. */
const WATCH_TAGS = ["watch on", "watch off"];
/** How wide the Tag with a card's repo is at most, so that a long name leaves room for the title. Hovering it says the whole name. */
const REPO_WIDTH = 160;
// A card's row, as the design system's CardRow has it: `row-height` high at least, with `radius-control` corners and
// `space-2_5` between its parts, its ID in a column `id-width` wide, its word in one `word-width` wide, so that the words of
// a list line up, and its end, here Open PR or nothing, in one `end-width` wide.
const ROW_HEIGHT = 36;
const RADIUS_CONTROL = 6;
const ROW_GAP = 10;
const ID_WIDTH = 60;
const WORD_WIDTH = 84;
const END_WIDTH = 60;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
const STEPS = ["plan", "build", "review", "pr"];
const card = (id, name, title, status, at, more = {}) => ({ id, name, title, status, steps: STEPS, at, factory: "default", model: "", since: NOW - 47 * 60_000, link: null, ...more });
const API = {
  name: "api", factory: "hive's factory default", watch: true,
  cards: [
    card("LAB-131", "sort", "Sort the orders", "Stuck", 1, { model: "opus" }),
    card(null, "export", "Export orders as CSV", "Asking", 0, { model: "Fable", since: NOW - 3 * 3_600_000 }),
    card("LAB-126", "total", "Show an order's total", "See PR", 4, { link: "https://github.com/acme/api/pull/31" }),
    card("LAB-128", "filter", "Filter the orders by status, by date and by the customer who placed them", "Working", 2, { factory: "small", since: NOW - 3 * 86_400_000 }),
    card(null, "cut-off", "cut-off", "Stuck", 0, { steps: [], factory: null }),
    card("LAB-129", "round", "Round the prices", "On PR", 4, { link: "https://github.com/acme/api/pull/33" }),
  ],
};
/** A space with two repos. */
const ACME = {
  name: "acme", factory: "hive's factory default", watch: null, watches: SOME_WATCHED, unread: [],
  cards: [
    card("LAB-141", "search", "Search the orders", "Asking", 0, { repo: "web" }),
    card("LAB-140", "refund", "Refund an order", "Working", 1, { repo: "api" }),
  ],
};
const EMPTY = { name: "docs", factory: "the space docs's factory small", watch: false, cards: [] };
const UNREAD = { name: "web", factory: "hive's factory default", watch: null, cards: null, why: "The space /Users/you/.hive/spaces/web has no repo, so hive can't tell which one this is for.\nTo add one, name the repo's main folder:\n  hive space repo \"web\" \"<repo's main folder>\"" };
const BROKEN = { name: "zoo", factory: null, factoryProblem: "/Users/you/.hive/spaces/zoo/hive.yaml names the factory nosuch, which neither the space nor hive has", watch: false, cards: [] };
const SAMPLES = [
  null,
  { agents: "Agents: 2 working, 3 wait for you, 2 stuck or failed", spaces: [ACME, API, EMPTY, UNREAD, BROKEN] },
  { agents: "Agents: 0 working, 0 wait for you, 0 stuck or failed", spaces: [] },
  { problem: "hive can't read your spaces: EACCES: permission denied, scandir '/Users/you/.hive/spaces'" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`all-spaces-sample-${i}`).w(720).h(i === 1 ? 830 : 120).flex_none().child(page(t, `all-spaces-sample-${i}-view`, data, NOW)));
}

/** What all-spaces.ts says, or `{ problem }` when it couldn't be read. An old list would pass for the one now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/all-spaces.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class AllSpacesView {
  /** What all-spaces.ts last said, and null before it has. */
  data = null;
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.open = shown() === PART;
      this.read(cx, true);
    });
  }

  /** Reads the spaces again while the tab shows, and draws it again when they have changed, or always when `tick` is set, so that the ages move. */
  read(cx, tick = false) {
    if (this.busy || !this.open || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take();
      this.busy = false;
      if (tick || JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === PART; // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, PART, this.data, Date.now());
  }
}

/** The whole tab: the line of Agents and a group for each space, that there are none, or why they can't be read. */
function page(t, id, data, now) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .children(data === null ? [div().text_color(t.muted).child("Looking…")]
      : data.problem !== undefined ? [div().id(`${id}-problem`).text_color(t.ansi1).child(`Couldn't read the spaces: ${data.problem}`)]
      : data.spaces.length === 0 ? [div().text_color(t.muted).child(NO_SPACES)]
      : [div().id(`${id}-agents`).flex_none().font_semibold().child(data.agents), ...data.spaces.map((space) => group(t, `${id}-${space.name}`, space, now))]);
}

/** A space's group: its name, the factory that its cards go through or why none does, whether its watch runs, or those of its repos, and then its cards, that it has none, or why they can't be read, all of them or those of one of its repos. */
function group(t, id, space, now) {
  const { name, factory, factoryProblem, watch, watches, cards, why } = space;
  const several = watches === undefined ? null : spaceWatch(watches);
  const watched = several?.words ?? (watch === null ? null : WATCH_TAGS[watch ? 0 : 1]);
  const unread = unreadRepos(space);
  const red = [...(several?.below ? [several.below] : []), ...unread];
  return panel(t, id)
    .child(h_flex().w_full().flex_wrap().gap_x(8).gap_y(2).items_baseline()
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(name))
      .child(factoryProblem !== undefined
        ? div().id(`${id}-factory`).min_w(0).text_size(12).text_color(t.ansi1).child(factoryProblem)
        : div().id(`${id}-factory`).min_w(0).truncate().text_size(12).text_color(t.muted).child(factory === null ? "Uses no factory" : `Uses ${factory}`))
      .when(watched !== null, (el) => el.child(WATCH_TAGS.includes(watched) ? tag(t, `${id}-watch`, watched)
        : div().id(`${id}-watch`).min_w(0).text_size(12).text_color(t.muted).child(watched)))) // It names repos, so it can be long, and wraps.
    .children(red.map((line, i) => div().id(`${id}-unread-${i}`).text_size(12).text_color(t.ansi1).child(line)))
    .children(cards === null ? [div().id(`${id}-why`).text_size(12).text_color(t.ansi1).child(why)]
      : cards.length > 0 ? [v_flex().w_full().gap(2).children(cards.map((card, i) => row(t, `${id}-card-${i}`, card, now)))]
      : unread.length > 0 ? [] // It can't say that there are none.
      : [div().id(`${id}-none`).text_size(12).text_color(t.muted).child(NO_CARDS)]);
}

/** Where a card stands in its steps, as in `build, 2 of 4`, or that it is past all of them. Nothing when it has none. */
function stepOf({ steps, at }) {
  if (steps.length === 0) return null;
  return at < steps.length ? `${steps[at]}, ${at + 1} of ${steps.length}` : `past all ${steps.length} steps`;
}

/** A card: its issue's name or its own, its repo's name when its space has several, its title, its status in its colour, and under the title its step, its factory, its model and its age. One with no run has only its name, that of such a repo, and its status. Open PR is on one that names a pull request. */
function row(t, id, card, now) {
  const { id: issue, name, title, status, factory, model, since, link, repo } = card;
  const ran = factory !== null;
  const under = ran ? [stepOf(card), factory, model === "" ? null : model, age(since, now)].filter((part) => part !== null).join(" · ") : null;
  const shown = ran ? issue ?? name : name;
  return h_flex().id(id).w_full().min_h(ROW_HEIGHT).px(8).py(4).gap(ROW_GAP).items_center().rounded(RADIUS_CONTROL).text_size(12)
    .child(div().id(`${id}-id`).flex_none().w(ID_WIDTH).truncate().text_color(t.dim).tooltip(shown).child(shown))
    .child(v_flex().flex_1().min_w(0)
      .when(ran || Boolean(repo), (el) => el.child(h_flex().w_full().gap(6).items_center()
        .when(Boolean(repo), (el) => el.child(tag(t, `${id}-repo`, repo).max_w(REPO_WIDTH).truncate().tooltip(repo)))
        .when(ran, (el) => el.child(div().id(`${id}-title`).flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).tooltip(title).child(title)))))
      .when(under !== null, (el) => el.child(div().id(`${id}-under`).truncate().text_size(11).text_color(t.dim).child(under))))
    .child(div().id(`${id}-word`).flex_none().w(WORD_WIDTH).font_semibold().text_color(t[COLORS[status]] ?? t.muted).child(status))
    .child(h_flex().id(`${id}-end`).flex_none().w(END_WIDTH).justify_end().text_size(11)
      .when(Boolean(link), (el) => el.child(small(t, `${id}-open`, "Open PR", "Open its pull request in the browser", (_event, cx) => cx.open_url(link)))));
}

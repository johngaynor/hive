// The section of the layout hive-v3 with the open issues of the space's Linear team,
// as Dependencies, which has them as cards in columns by how many steps they wait, or
// as Issues, which lists them by status, and with the cards of the repo you are in, as
// Agents. With ALL chosen in the space selector, the issues are those of every space's
// teams, and the cards those of every space. Its three pills pick
// which. Dependencies shows when Herdr starts, and the pick isn't kept over a restart.
// issues.js reads the issues and draws both of their lists, and card-list.js draws the
// cards. A click on a card opens nothing.
//
// Its search box finds issues, in whichever list shows, or cards while Agents does,
// and keeps its words when another is picked.
//
// This says when the issues are read: when it starts, every minute, on a click on
// Dependencies or Issues, and when you go to a space with another team or set another one.
// While ALL is chosen, that goes for the issues of every space, and those of the space you
// are in are read besides, but not on a click, so that its lists are back at once when ALL
// ends. The tile Pipeline goes by whichever of the two shows.
import { div } from "gpui-kit";
import { InputState, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { allChosen, listed } from "./all-spaces.js";
import { shownAs } from "./answers.js";
import { head, pill } from "./boxes.js";
import { CARDS as AGENTS, FOLLOWS, GOES, MACHINES, PRESSES, cardsBody, followCard, goToCard, stopCard } from "./card-list.js";
import { AGE_MS } from "./card-look.js";
import { ACROSS_SAMPLES, ALL_SAMPLES, EVERY, Issues, SAMPLES, body as issuesBody, dependenciesBody } from "./issues.js";
import { seen, sent } from "./seen.js";
import { machines } from "./tests.js";

/** How often the open issues are read again, whichever list shows, since the Issues pill always has their count. */
const ISSUES_MS = 60_000;
/** What draws each of the two lists of issues, by its pick. The third pick, "agents", is what cardsBody in card-list.js draws. */
const LISTS = { deps: dependenciesBody, issues: issuesBody };

/** Cards for the samples, of two of the issues in them, so that Dependencies draws their steps and Issues marks them. */
const CARDS = [
  { id: "LAB-131", title: "Sort the orders by date", status: "Stuck", at: 1 },
  { id: "LAB-1235", title: "The login link is broken", status: "Working", at: 0 },
].map((card) => ({ steps: ["plan", "build", "review", "pr"], folder: `/code/api-worktrees/${card.id}`, text: "", since: 0, cost: null, resume: null, ...card }));

export class IssuesSection {
  constructor(cx) {
    this.search = InputState.new({ placeholder: "Search" });
    this.search.on("change", (_event, cx) => cx.notify());
    /** Which list shows: the issues by how many steps they wait ("deps"), or by status ("issues"), or the cards ("agents"). */
    this.shows = "deps";
    this.issues = new Issues();
    /** Those of every space, which show in their place while ALL is chosen. */
    this.every = new Issues(EVERY);
    /** The id of the issue whose card the pointer is on in Dependencies, which lights it, the cards that its lines join it to and those of its sub-issues, makes its lines thicker and fades the others, or null. */
    this.lit = null;
    /** The presses of Stop on the cards, as stopOf in answers.js has them. */
    this.presses = new Map();
    /** Those of Follow, as followOf there has them. */
    this.follows = new Map();
    /** Those of Go to tab, as goToOf there has them. */
    this.goes = new Map();
    if (checking()) return;
    cx.timer.every(ISSUES_MS, (cx) => {
      this.issues.open(cx);
      if (allChosen()) this.every.open(cx);
    });
    cx.timer.every(AGE_MS, (cx) => {
      if (this.shows === "agents" && window()?.visible !== false) cx.notify();
    });
  }

  draw(t, _narrow, width, _height, cx) {
    const { space } = seen();
    const showing = () => (allChosen() ? this.every : this.issues);
    this.issues.follow(cx);
    if (allChosen()) this.every.follow(cx);
    return section(t, this.search, listed(), this.search.value(), (cx) => {
      this.search.set_value("");
      cx.notify();
    }, {
      shows: this.shows,
      width,
      issues: showing().state(),
      pick: (list, cx) => {
        this.shows = list;
        if (list !== "agents") showing().open(cx);
        cx.notify();
      },
      lit: {
        id: this.lit,
        enter: (id) => (this.lit = id),
        // The pointer can come onto another card before it is said to have left this one, which then stays lit.
        leave: (id) => {
          if (this.lit === id) this.lit = null;
        },
      },
      presses: this.presses,
      follows: this.follows,
      goes: this.goes,
      machines: machines(),
      stop: (card, cx) => stopCard(card, this.presses, cx),
      follow: (card, cx) => followCard(card, card.herdrSpace ?? space, this.follows, cx),
      goTo: (card, cx) => goToCard(card, this.goes, cx),
    });
  }

  samples(t) {
    return this.drawn(t, "issues", SAMPLES);
  }

  /** The issues in the folder of a space with several repos. */
  acrossSamples(t) {
    return this.drawn(t, "across", ACROSS_SAMPLES);
  }

  /** The issues of every space, with ALL chosen. */
  allSamples(t) {
    return this.drawn(t, "issues-all", ALL_SAMPLES);
  }

  /** The section for each of `samples`, which are as SAMPLES in issues.js has them. */
  drawn(t, name, samples) {
    const none = () => {};
    return samples.map(([shows, issues, search], i) => sample(`${name}-sample-${i}`, section(t, this.search, { cards: CARDS }, search, none, { shows, width: 600, issues, pick: none })));
  }

  /** The section with Agents picked: all the cards under a note, with no room for their steps, those that a search finds, and none. */
  agentsSamples(t) {
    return this.agentsDrawn(t, "issues-agents", [
      [{ repo: "/code/api", cards: AGENTS, problem: "node ended with 1" }, "", 600],
      [{ repo: "/code/api", cards: AGENTS }, "orders", 399],
      [{ repo: "/code/api", cards: [] }, "", 600],
    ]);
  }

  /** The same with ALL chosen: the cards of several spaces under a repo that can't be read and a space on another computer, and only the latter. */
  allAgentsSamples(t) {
    const elsewhere = "studio is on another computer, so its cards aren't here.";
    const names = [["acme", "api"], ["a-space-with-a-name-that-is-too-long-for-its-tag", "a-repo-with-a-long-name"]];
    const cards = AGENTS.slice(0, 6).map((card, i) => ({ ...card, spaceName: names[i % 2][0], repo: names[i % 2][1] }));
    return this.agentsDrawn(t, "issues-agents-all", [
      [{ all: true, read: true, cards, unread: [{ name: "docs in acme", why: "fatal: not a git repository" }], elsewhere }, "", 600],
      [{ all: true, read: true, cards: [], unread: [], elsewhere }, "", 600],
    ]);
  }

  /** The section with Agents picked for each of `samples`: what is listed, the search and the width. */
  agentsDrawn(t, name, samples) {
    const none = () => {};
    const [[, issues]] = SAMPLES;
    return samples.map(([at, search, width], i) => sample(`${name}-sample-${i}`, section(t, this.search, at, search, none, { shows: "agents", width, issues, pick: none, presses: PRESSES, follows: FOLLOWS, goes: GOES, machines: MACHINES, stop: none, follow: none, goTo: none })));
  }
}

/** A sample of the section, as high as the check draws each. */
function sample(id, drawn) {
  return div().id(id).h(240).flex_none().child(drawn);
}

/** The head over the list that shows. `at` is what was read of the repo, or with ALL chosen of every space, as `listed` of all-spaces.js gives it, with all the cards whatever the search, which the lists of issues go by too. Dependencies has no count, since it is of the issues that Issues counts. */
function section(t, box, at, search, clear, { shows, width, issues, pick, lit, ...view }) {
  const answered = new Map(Object.entries(sent()));
  const cards = (at.cards ?? []).map((card) => shownAs(card, answered));
  const pills = [
    pill(t, "Dependencies", shows === "deps", 0, (cx) => pick("deps", cx)),
    pill(t, "Issues", shows === "issues", issues.list?.length ?? 0, (cx) => pick("issues", cx)),
    pill(t, "Agents", shows === "agents", cards.length, (cx) => pick("agents", cx)),
  ];
  return v_flex().size_full().bg(t.background)
    .child(head(t, "issues", pills, box, search, clear))
    .children(shows === "agents" ? cardsBody(t, at, cards, search, width, view) : [LISTS[shows](t, issues, search, cards, width, lit)]);
}

// The section under Agents, in the column at the far right of the window: the
// open issues of the space's Linear team, as Dependencies, which has them as cards
// in columns by how many steps they wait, or as Issues, which lists them by status.
// Its two pills pick which. Dependencies shows when Herdr starts, and the pick
// isn't kept over a restart. issues.js reads the issues and draws both lists.
//
// V3 has no Agents section over this one, so there it has a third pill, Agents,
// with the cards as that section lists them, drawn by agents.js. V3 has no Dashboard
// and no terminals, so a click on a card opens nothing there.
//
// Its search box finds issues, in whichever list shows, or cards while Agents does,
// and keeps its words when another is picked. It is apart from that of Vibe's Agents.
//
// This says when the issues are read: when it starts, every minute, on a click on
// Dependencies or Issues, and when you go to a space with another team or set another one.
import { div } from "gpui-kit";
import { InputState, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { AGE_MS, CARDS as AGENTS, PRESSES, cardsBody, head, pill, stopCard } from "./agents.js";
import { shownAs } from "./answers.js";
import { ACROSS_SAMPLES, Issues, SAMPLES, activeSpace, body as issuesBody, dependenciesBody } from "./issues.js";
import { isV3 } from "./layout.js";
import { seen, sent } from "./seen.js";

/** How often the open issues are read again, whichever list shows, since the Issues pill always has their count. */
const ISSUES_MS = 60_000;
/** What draws each of the two lists of issues, by its pick. The third pick, "agents", is what cardsBody in agents.js draws. */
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
    /** Which list shows: the issues by how many steps they wait ("deps"), or by status ("issues"), or in V3 the cards ("agents"). */
    this.shows = "deps";
    this.issues = new Issues();
    /** The id of the issue whose card the pointer is on in Dependencies, which lights it, the cards that its lines join it to and those of its sub-issues, makes its lines thicker and fades the others, or null. */
    this.lit = null;
    /** The presses of Stop on the cards, as stopOf in answers.js has them. */
    this.presses = new Map();
    if (checking()) return;
    cx.timer.every(ISSUES_MS, (cx) => this.issues.open(cx));
    cx.timer.every(AGE_MS, (cx) => {
      if (this.shows === "agents" && isV3() && window()?.visible !== false) cx.notify();
    });
  }

  draw(t, _narrow, width, _height, cx) {
    const at = seen();
    const v3 = isV3();
    if (!v3 && this.shows === "agents") this.shows = "deps"; // Vibe has no such pill.
    this.issues.follow(cx);
    return section(t, this.search, at, this.search.value(), (cx) => {
      this.search.set_value("");
      cx.notify();
    }, {
      v3,
      shows: this.shows,
      width,
      // Just after you go to another space, what was read is still of the one before, whose label isn't this one's.
      issues: this.issues.state(at.space === activeSpace()?.id ? at.label ?? null : null),
      pick: (list, cx) => {
        this.shows = list;
        if (list !== "agents") this.issues.open(cx);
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
      stop: (card, cx) => stopCard(card, this.presses, cx),
    });
  }

  samples(t) {
    return this.drawn(t, "issues", SAMPLES);
  }

  /** The issues in the folder of a space with several repos. */
  acrossSamples(t) {
    return this.drawn(t, "across", ACROSS_SAMPLES);
  }

  /** The section for each of `samples`, which are as SAMPLES in issues.js has them. */
  drawn(t, name, samples) {
    const none = () => {};
    return samples.map(([shows, issues, search], i) => sample(`${name}-sample-${i}`, section(t, this.search, { cards: CARDS }, search, none, { v3: false, shows, width: 600, issues, pick: none })));
  }

  /** The section in V3 with Agents picked: all the cards under a note, with no room for their steps, those that a search finds, and none. */
  agentsSamples(t) {
    const none = () => {};
    const [[, issues]] = SAMPLES;
    return [
      [{ repo: "/code/api", cards: AGENTS, problem: "node ended with 1" }, "", 600],
      [{ repo: "/code/api", cards: AGENTS }, "orders", 399],
      [{ repo: "/code/api", cards: [] }, "", 600],
    ].map(([at, search, width], i) => sample(`issues-agents-sample-${i}`, section(t, this.search, at, search, none, { v3: true, shows: "agents", width, issues, pick: none, presses: PRESSES, stop: none })));
  }
}

/** A sample of the section, as high as the check draws each. */
function sample(id, drawn) {
  return div().id(id).h(240).flex_none().child(drawn);
}

/** The head over the list that shows. `at` is what was read of the repo, as `seen` gives it, with all its cards whatever the search. In V3, as `v3` says, there is a pill for them. Dependencies has no count, since it is of the issues that Issues counts. */
function section(t, box, at, search, clear, { v3, shows, width, issues, pick, lit, presses, stop }) {
  const answered = new Map(Object.entries(sent()));
  const cards = (at.cards ?? []).map((card) => shownAs(card, answered));
  const pills = [
    pill(t, "Dependencies", shows === "deps", 0, (cx) => pick("deps", cx)),
    pill(t, "Issues", shows === "issues", issues.list?.length ?? 0, (cx) => pick("issues", cx)),
    ...(v3 ? [pill(t, "Agents", shows === "agents", cards.length, (cx) => pick("agents", cx))] : []),
  ];
  return v_flex().size_full().bg(t.background)
    .child(head(t, "issues", pills, box, search, clear))
    .children(shows === "agents" ? cardsBody(t, at, cards, search, width, { presses, stop, opens: false }) : [LISTS[shows](t, issues, search, cards, width, lit)]);
}

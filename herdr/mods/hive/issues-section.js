// The section under Agents, in the column at the far right of the window: the
// open issues of the space's Linear team, as Dependencies, which has them as cards
// in columns by how many steps they wait, or as Issues, which lists them by status.
// Its two pills pick which. Dependencies shows when Herdr starts, and the pick
// isn't kept over a restart. issues.js reads the issues and draws both lists.
//
// Its search box finds issues, in whichever list shows, and keeps its words when
// the other is picked. It is apart from that of Agents, which finds cards.
//
// This says when the issues are read: when it starts, every minute, on a click on
// either pill, and when you go to a space with another team or set another one.
import { div } from "gpui-kit";
import { InputState, v_flex } from "gpui-base";
import { checking } from "herdr";
import { head, pill } from "./agents.js";
import { shownAs } from "./answers.js";
import { ACROSS_SAMPLES, Issues, SAMPLES, activeSpace, body as issuesBody, dependenciesBody } from "./issues.js";
import { seen, sent } from "./seen.js";

/** How often the open issues are read again, whichever list shows, since the Issues pill always has their count. */
const ISSUES_MS = 60_000;
/** What draws each of the two lists, by its pick. */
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
    /** Which list shows: the issues by how many steps they wait ("deps"), or by status ("issues"). */
    this.shows = "deps";
    this.issues = new Issues();
    /** The id of the issue whose card the pointer is on in Dependencies, which lights it, the cards that its lines join it to and those of its sub-issues, makes its lines thicker and fades the others, or null. */
    this.lit = null;
    if (checking()) return;
    cx.timer.every(ISSUES_MS, (cx) => this.issues.open(cx));
  }

  draw(t, _narrow, width, _height, cx) {
    const at = seen();
    this.issues.follow(cx);
    return section(t, this.search, at.cards ?? [], this.search.value(), (cx) => {
      this.search.set_value("");
      cx.notify();
    }, {
      shows: this.shows,
      width,
      // Just after you go to another space, what was read is still of the one before, whose label isn't this one's.
      issues: this.issues.state(at.space === activeSpace()?.id ? at.label ?? null : null),
      pick: (list, cx) => {
        this.shows = list;
        this.issues.open(cx);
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
    return samples.map(([shows, issues, search], i) => div().id(`${name}-sample-${i}`).h(240).flex_none()
      .child(section(t, this.search, CARDS, search, none, { shows, width: 600, issues, pick: none })));
  }
}

/** The head over the list that shows. `cards` are the repo's, as cards.ts gives them, all of them whatever the search. Dependencies has no count, since it is of the issues that Issues counts. */
function section(t, box, cards, search, clear, { shows, width, issues, pick, lit }) {
  const answered = new Map(Object.entries(sent()));
  const pills = [
    pill(t, "Dependencies", shows === "deps", 0, (cx) => pick("deps", cx)),
    pill(t, "Issues", shows === "issues", issues.list?.length ?? 0, (cx) => pick("issues", cx)),
  ];
  return v_flex().size_full().bg(t.background)
    .child(head(t, "issues", pills, box, search, clear))
    .child(LISTS[shows](t, issues, search, cards.map((card) => shownAs(card, answered)), width, lit));
}

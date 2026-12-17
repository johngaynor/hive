// The Dashboard, over the side that your terminals are on: all that the cards of
// the repo you are in ask you, each in full, with a button for the answer that
// its step recommends and a box for any other.
//
// Below them, Also needs you has the cards that wait for you with no question:
// See PR, No PR and Stuck. A card whose line names a pull request has Open PR,
// which opens it in the browser. A stuck one has all that its last step said, and
// the command that opens that step's session. One that `hive resume` goes on with
// has Resume, and one that `hive answer` does has a box for what its step is to do
// differently. After those it has what the watch that runs says needs you that
// isn't a card: the repo's main folder, when its default branch can't be brought
// up to date, and each machine that can't run the tests.
//
// Then Routines has those that ended with a report, the newest first, as cards.ts
// reads them, each with what became of its card. A click on one shows its report,
// which is read only then, and another puts it away. ended.js has the words.
//
// Last, Watch says whether the repo has a watch, since when, and when it last
// looked, with Start or Stop, which do what the Watch section's do. watching.js
// has its words, and when each can be pressed. Under it is what the repo's
// watches did, as cards.ts reads it, the newest first. It is dimmed while none
// runs.
//
// An answer is `hive answer`, and a resume `hive resume`, each run in a tab of
// its own in the card's folder, in place of an idle tab of the card's, which it
// closes first. tabs.js closes that tab once the step has ended and the card
// doesn't stay stuck. The panel can't read what that prints, so it looks at the
// card afresh just before, and again a while after. answers.js says what those
// looks mean. The Dashboard's tab counts the questions and all of Also needs
// you, less the cards whose answer or resume is on its way.
//
// views.js switches to this. A click on a card that asks you something or is
// stuck, in the Agents section, does too, and puts that card first. Going to
// another tab of the same space shows your terminals again. Another space has its
// own questions here.
import { div } from "gpui-kit";
import { Input, InputState, TextView, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { COLORS, unreadNote } from "./agents.js";
import { maySend, mayResume, mayTell, needing, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken, withFirst } from "./answers.js";
import { endedLine, reportOf } from "./ended.js";
import { lineOf } from "./find.js";
import { presses, seen, sent, tellSent } from "./seen.js";
import { small } from "./switch.js";
import { age, closedHere, goTo, openAnswer, openShell } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { startWatch, stopWatch } from "./watch.js";
import { STARTS_MS, STOPS_MS, keyOf, watchLine, whenOf } from "./watching.js";

/** How long hive has to take an answer, before the card can be answered again. */
const TAKES_MS = 20_000;
/** How often it looks for new questions, which each need a box. One can't be made while drawing. */
const BOXES_MS = 300;
/** How often it is drawn again while it shows, as when the watch last looked is in seconds. */
const LOOKED_MS = 10_000;

/** The folder of the card that shows first. It is no key, since a card whose run can't be read has none. */
let first = null;

/** Shows the Dashboard, with the card in this folder first. */
export function openDashboard(folder) {
  first = folder;
  show("dashboard");
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const ask = (key, quick, text) => ({ key, quick, text, command: ["node", "cli.ts", "answer"] });
const resumes = (key) => ({ key, command: ["node", "cli.ts", "resume"] });
const tells = (key) => ({ key, command: ["node", "cli.ts", "answer"] });
const says = (text, session = "0a1b2c3d") => ({ step: "build", text, session });
const CARDS = [
  { id: "LAB-128", title: "Filter the orders", name: "filter", status: "Approve?", asks: ask("q1", "approve", "**Type:** feat\n\n- [ ] It filters.\n\nApprove the plan.") },
  { id: null, title: "Export orders as CSV", name: "export", status: "Asking", asks: ask("q2", "yes", "Should the file have a header line?\n\nI recommend yes.") },
  { id: "LAB-131", title: "Sort the orders", name: "sort", status: "Stuck", text: "build failed: There is no orders table.", resume: resumes("r1"), answer: tells("r1"), said: says("There is no orders table.\n\n- The migration isn't on main.\n- `orders.ts` expects it.") },
].map((card) => ({ text: "", steps: ["plan", "build"], at: 0, since: 0, folder: `/code/${card.name}`, pid: null, cost: null, model: "", asks: null, link: null, resume: null, answer: null, said: null, ...card }));
const OTHERS = [
  { id: "LAB-126", title: "Show an order's total", name: "total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", link: "https://github.com/acme/api/pull/31" },
  { id: "LAB-125", title: "Page through the orders", name: "page", status: "No PR", text: "ended after review, with no pull request" },
  { id: null, title: "gone", name: "gone", status: "Stuck", text: "Its factory can't be read." },
  { id: "LAB-129", title: "Round the prices", name: "round", status: "On PR", text: "waits for the checks on https://github.com/acme/api/pull/33" },
].map((card) => ({ ...CARDS[2], resume: null, answer: null, said: null, ...card, folder: `/code/${card.name}` }));
/** Other ways to be stuck: with one line and no session, broken down, which can only be resumed, on no branch, and cut off as it started. */
const STUCK = [
  { name: "crashed", text: "build stopped: claude isn't installed", resume: resumes("r2"), answer: tells("r2"), said: says("claude isn't installed", null) },
  { name: "sliced", text: "broken down, but its worktree is still there", resume: resumes("r3"), answer: null, said: says("It is more than one slice.") },
  { name: "off-branch", text: "its worktree is on no branch, and needs to go back to card/off-branch", resume: null, answer: null, said: null },
  {
    id: null,
    title: "cut-off",
    name: "cut-off",
    text: "its start was cut off, and it has no run. Clear it away to start the card again",
    steps: [],
    resume: null,
    answer: null,
    said: null,
    clear: ['cd "/code/api"', 'git worktree remove --force --force "/code/api-worktrees/cut-off"', "git branch -D card/cut-off"],
  },
].map((card) => ({ ...CARDS[2], ...card, folder: `/code/${card.name}` }));
const API = { repo: "/code/api", cards: CARDS };
const ALSO = { repo: "/code/api", cards: [CARDS[2], ...OTHERS] };
const FAILED = { repo: "/code/api", title: "Export orders as CSV", text: "Name the columns", why: "The card is gone." };
const NOT_RESUMED = { repo: "/code/api", title: "Sort the orders", text: null, why: "hive hasn't resumed the card. Its tab, hive: sort, says why." };
const NOT_TOLD = { ...NOT_RESUMED, text: "Sort by date", why: "hive hasn't taken the answer. Its tab, hive: sort, says why." };
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
const RUNS = { pid: 7, since: new Date(2026, 0, 5, 14, 2).getTime() };
const NEEDS = [
  { kind: "repo", name: "api", text: "main isn't up to date, since the checkout is on mine" },
  { kind: "machine", name: "mini-3", text: "ssh: connect to host mini-3 port 22: Operation timed out" },
];
/** What the watches did, the newest first, with each kind of line. */
const DID = [
  ["LAB-128", "Sent back to pr, since a check failed on #31: typecheck", "#31"],
  ["LAB-126", "Sent back to pr, since #30 conflicts with main", "#30"],
  ["api", "Has the latest main"],
  ["LAB-125", "Merged, #29. Its worktree and branch are gone.", "#29"],
  ["LAB-133", "Started, since LAB-125 has merged"],
  ["LAB-132", "Not started after LAB-125 merged, since it waits for LAB-130"],
  ["LAB-134", "Couldn't be started after LAB-125 merged: There is a branch card/lab-134-sort-the-orders already."],
  ["LAB-124", "Couldn't read what it blocks, so nothing was started: Couldn't reach Linear."],
  ["LAB-123", "Couldn't be closed, so nothing that it blocks was started"],
  ["LAB-136", "Not started after LAB-120 was closed, since it waits for LAB-130"],
  ["LAB-135", "Started, since LAB-120 is closed"],
  ["LAB-120", "Closed, since its last open sub-issue, LAB-125, has merged"],
  ["LAB-119", "Couldn't be read or closed after LAB-124, a part of it, merged, so nothing that it blocks was started: Couldn't reach Linear."],
  ["LAB-131", "review asks you"],
  ["LAB-131", "build failed: There is no orders table."],
  ["LAB-131", "plan is done, and waits for your answer"],
  ["LAB-130", "Broken down into 2 sub-issues. Its worktree and branch are gone."],
  ["LAB-137", "Started, since LAB-130 was broken down"],
  ["LAB-130", "plan is done, and breaks the card down"],
  ["LAB-129", "build is done, on to review"],
  ["LAB-129", "pr is done"],
  ["mini-3", "Can run the tests again"],
  ["mini-3", "Can't run the tests"],
  ["api", "The watch started"],
  ["api", "The watch stopped"],
  ["api", "hive itself has changed, so the watch starts again"],
].map(([name, text, pull], i) => ({ time: new Date(NOW - i * 120_000).toISOString(), name, text, pull }));
/** One that isn't from today, and one that has no room. */
const OLD = [
  { ...DID[17], time: new Date(2025, 11, 14, 9, 5).toISOString() },
  { ...DID[0], name: "export-orders-as-csv-with-a-header-line", text: `${DID[0].text}, ${"and one more check, ".repeat(20)}` },
];
/** Routines that ended, with each thing that can have become of a card, and the reports of the first four: one that was read, one that is gone, one that is being read and one that can't be. */
const ISSUE = { name: "LAB-140", title: "Fix the flaky test of the timer", link: "https://linear.app/acme/issue/LAB-140" };
const ENDED = [
  { card: { what: "made", issue: ISSUE } },
  { card: { what: "added", issue: ISSUE } },
  { card: { what: "none" }, passed: 10, failed: 0 },
  { card: { what: "printed" } },
  { card: { what: "made", issue: ISSUE, why: "Couldn't reach Linear." } },
  { card: { what: "failed", why: "LINEAR_API_KEY isn't set, and hive found no key." } },
  { card: null },
  { card: null, problem: "The agent gave no report: the session ended with no answer: Not logged in", passed: 0, failed: 0 },
].map((more, i) => ({ id: `flaky-tests-${i}`, name: "flaky-tests", time: new Date(NOW - i * 5 * 3_600_000).toISOString(), passed: 7, failed: 3, problem: null, file: `/code/api/.git/hive-reports/${i}/report.md`, ...more }));
const REPORTS = new Map([
  ["flaky-tests-0", { text: "10 runs on abc1234: 7 passed, 3 failed.\n\n- Run 1 passed, in 48 seconds, on this Mac: run-1.txt\n\n# One flaky test\n\nIt waits for a timer." }],
  ["flaky-tests-1", { note: "The report is gone, since it was deleted.", fault: false }],
  ["flaky-tests-2", { note: "Reading the report…", fault: false }],
  ["flaky-tests-3", { note: "Couldn't read the report: cat: report.md: Permission denied", fault: true }],
]);
const watched = (watch, more = {}) => ({ repo: "/code/api", cards: [], ...more, watch: { running: RUNS, looked: NOW - 20_000, needs: [], start: [], ...watch } });
const stopped = (seconds, why) => ({ presses: { starts: {}, stops: { [keyOf(RUNS)]: { at: NOW - seconds * 1000, why } } } });
const SAMPLES = [
  [watched({ needs: NEEDS }), {}],
  [watched({ needs: NEEDS }, { cards: ALSO.cards }), {}],
  [watched({}), {}],
  [watched({ looked: null }), {}],
  [watched({}), stopped(1)],
  [watched({}), stopped(30)],
  [watched({}), stopped(1, "Couldn't stop it: kill EPERM")],
  [watched({ running: null }, { cards: CARDS.slice(0, 1) }), {}],
  [watched({ running: null, looked: null }), {}],
  [watched({ did: DID }), {}],
  [watched({ did: [...DID, ...OLD] }), {}],
  [watched({ running: null, did: DID }), {}],
  [watched({ did: [] }), {}],
  [watched({ running: null }), { presses: { starts: { "/code/api": NOW - 1000 }, stops: {} } }],
  [API, {}],
  [API, { sent: { q1: "approve", q2: "Name the columns" } }],
  [API, { failures: new Map([["q2", FAILED], ["gone", FAILED]]) }],
  [{ ...API, problem: "node ended with 1" }, {}],
  [{ ...API, cards: [] }, {}],
  [{ ...API, cards: CARDS.slice(2) }, {}],
  [{ repo: null, cards: [] }, {}],
  [{}, {}],
  [ALSO, {}],
  [ALSO, { sent: { r1: null } }],
  [ALSO, { sent: { r1: "Sort by date" } }],
  [ALSO, { failures: new Map([["r1", NOT_TOLD]]) }],
  [{ ...API, cards: STUCK }, {}],
  [API, { first: "/code/sort" }],
  [API, { first: "/code/export" }],
  [ALSO, { failures: new Map([["r1", NOT_RESUMED]]) }],
  [ALSO, { failures: new Map([["r0", NOT_RESUMED]]) }],
  [{ ...API, cards: [OTHERS[3]] }, {}],
  [{ ...API, cards: [], routines: { ended: ENDED } }, { reports: REPORTS }],
];

export function samples(t) {
  return SAMPLES.map(([at, state], i) => div().id(`dashboard-sample-${i}`).h(400).flex_none().child(page(t, at, { boxes: new Map(), sent: {}, failures: new Map(), reports: new Map(), presses: { starts: {}, stops: {} }, now: NOW, ...state })));
}

export class Dashboard {
  /** The box for the answer to each question, and to each stuck card, by its key. They stay while another repo's questions show. */
  boxes = new Map();
  /** The answers that hive didn't get, by the key of their question, and why. */
  failures = new Map();
  /** The reports that show, by the id of their routine: each its text, or a note in place of that. */
  reports = new Map();
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    this.cx = cx;
    if (checking()) return;
    this.makeBoxes();
    cx.timer.every(BOXES_MS, (cx) => {
      if (this.makeBoxes()) cx.notify();
    });
    cx.timer.every(LOOKED_MS, (cx) => {
      if (shown() === "dashboard" && window()?.visible !== false) cx.notify();
    });
  }

  /** Makes the boxes that are missing, and says whether there were any. */
  makeBoxes() {
    const keyOf = ({ asks, answer }) => (asks ?? answer)?.key; // A stuck card asks nothing.
    const missing = (seen().cards ?? []).filter((card) => keyOf(card) !== undefined && !this.boxes.has(keyOf(card)));
    for (const { folder, asks, answer } of missing) {
      const { key } = asks ?? answer;
      const box = InputState.new({ placeholder: !asks ? "Say what to do differently" : asks.quick === "approve" ? "Or say what to change" : "Or type another answer" });
      box.on("change", (_event, cx) => cx.notify());
      box.on("submit", (_event, cx) => {
        const card = seen().cards?.find((card) => card.folder === folder && keyOf(card) === key);
        if (card?.asks) this.send(card, box.value(), cx);
        else if (card !== undefined) this.carryOn(card, box.value(), cx);
      });
      this.boxes.set(key, box);
    }
    return missing.length > 0;
  }

  /** Answers the card, once a fresh look has shown that it still asks the same. */
  send(card, text, cx) {
    if (!maySend(card, new Set(Object.keys(sent())), text)) return;
    const { key, command } = card.asks;
    const { repo } = seen();
    const space = spaces().find((space) => space.active)?.id; // The tab opens there, whichever space you are in by then.
    tellSent({ ...sent(), [key]: text });
    this.failures.delete(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let why = whyNot(await look(card.folder), card);
      try {
        if (why === null) await openAnswer(card, [...command, text], key, space);
      } catch (error) {
        why = `Couldn't open a tab: ${error.message}`;
      }
      if (why !== null) this.fail(card, card.asks.key, { repo, text, why }, cx);
      else this.cx.timer.after(TAKES_MS, (cx) => this.check(card, { repo, text }, cx));
    });
  }

  /** Sees whether hive has taken the answer. */
  check(card, answer, cx) {
    cx.spawn(async (cx) => {
      const why = whyNotTaken(await look(card.folder), card);
      if (why !== null) this.fail(card, card.asks.key, { ...answer, why }, cx);
    });
  }

  /** Resumes the stuck card, or with a `text` tells it that, as what to do differently, once a fresh look has shown that it is stuck the same. */
  carryOn(card, text, cx) {
    const keys = new Set(Object.keys(sent()));
    if (text === null ? !mayResume(card, keys) : !mayTell(card, keys, text)) return;
    const of = text === null ? "resume" : "answer";
    const { key, command } = card[of];
    const { repo } = seen();
    const space = spaces().find((space) => space.active)?.id; // The tab opens there, whichever space you are in by then.
    tellSent({ ...sent(), [key]: text });
    this.failures.delete(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let why = whyNotResumed(await look(card.folder), card, of);
      try {
        if (why === null) await openAnswer(card, text === null ? command : [...command, text], key, space);
      } catch (error) {
        why = `Couldn't open a tab: ${error.message}`;
      }
      if (why !== null) this.fail(card, key, { repo, text, why }, cx);
      else this.cx.timer.after(TAKES_MS, (cx) => this.checkCarriedOn(card, of, { repo, text }, cx));
    });
  }

  /** Sees whether hive has gone on with the card. The key is let go whatever it finds, or a card that is stuck again could never be resumed. */
  checkCarriedOn(card, of, how, cx) {
    const { key } = card[of];
    cx.spawn(async (cx) => {
      const why = whyNotResumedYet(await look(card.folder), card, of);
      if (why !== null) this.fail(card, key, { ...how, why }, cx);
      else this.letGo(key, cx);
    });
  }

  /** Lets the key be used again. */
  letGo(key, cx) {
    const { [key]: _sent, ...others } = sent();
    tellSent(others);
    cx.notify();
  }

  /** Lets the question be answered, or the card resumed, again, and says why it has to be. The box still has what you typed. */
  fail(card, key, failure, cx) {
    this.failures.set(key, { title: card.title, ...failure });
    this.letGo(key, cx);
  }

  /** Starts a watch over the repo, or stops the one it has, unless that was pressed a moment ago, since a click can come before the button is drawn as dimmed. */
  press(cx) {
    const at = seen();
    const line = watchLine(at, presses(), Date.now());
    if (!line?.can) return;
    const { repo, watch } = at;
    if (line.button === "Start") startWatch(repo, watch);
    else cx.spawn(async (cx) => {
      await stopWatch(repo, watch.running); // Why it couldn't is among the presses.
      cx.notify();
    });
    cx.notify();
    this.cx.timer.after(line.button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
  }

  /** Shows a routine's report, read afresh, or puts it away. */
  toggle({ id, file }, cx) {
    cx.notify();
    if (this.reports.delete(id)) return;
    const reading = { note: "Reading the report…", fault: false };
    this.reports.set(id, reading);
    cx.spawn(async (cx) => {
      const read = await exec("cat", [file]).catch((error) => ({ code: 1, stdout: "", stderr: error.message }));
      if (this.reports.get(id) !== reading) return; // It was put away meanwhile.
      this.reports.set(id, reportOf(read));
      cx.notify();
    });
  }

  dismiss(key, cx) {
    this.failures.delete(key);
    cx.notify();
  }

  draw(t) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "dashboard" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    return page(t, seen(), { boxes: this.boxes, sent: sent(), failures: this.failures, reports: this.reports, first, presses: presses(), now: Date.now(), toggle: this.toggle.bind(this), send: this.send.bind(this), carryOn: this.carryOn.bind(this), press: this.press.bind(this), dismiss: this.dismiss.bind(this) });
  }
}

/** Reads the cards of the repo that `folder` is in afresh, as main.js does. Of those, only the one in `folder` counts here. */
async function look(folder) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, folder]);
    if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { cards: [], problem: error.message };
  }
}

/** `on` has how answering stands, the reports that show, the folder of the card that shows first, what was pressed of the watch, the time, and what a click does. */
function page(t, at, on) {
  const found = needing(at.cards ?? [], new Set(Object.keys(on.sent)), at.watch?.needs);
  const { first, questions, also, needs } = withFirst(found, on.first);
  const all = [...found.questions, ...found.also];
  const line = watchLine(at, on.presses, on.now);
  const did = at.watch?.did ?? []; // An older cards.ts gives none.
  const ended = at.routines?.ended ?? []; // Nor of these.
  const note = unreadNote(at) ?? (all.length + needs.length === 0 ? "Nothing needs you." : null);
  // An answer or a resume that isn't asked for any more has no place of its own below.
  const listed = (key) => all.some(({ asks, resume }) => asks?.key === key || resume?.key === key);
  const lost = [...on.failures].filter(([key, { repo }]) => repo === at.repo && !listed(key));
  return v_flex().id("dashboard").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .when(note !== null, (el) => el.child(div().flex_none().text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .children(lost.map((each) => unsent(t, each, on)))
    .when(first !== null, (el) => el.child(first.asks ? question(t, first, on) : other(t, first, on)))
    .children(questions.map((card) => question(t, card, on)))
    .when(also.length + needs.length > 0, (el) => el.child(div().flex_none().font_semibold().text_color(t.muted).child("Also needs you"))
      .children(also.map((card) => other(t, card, on))).children(needs.map((need) => notACard(t, need))))
    .when(ended.length > 0, (el) => el.child(div().flex_none().font_semibold().text_color(t.muted).child("Routines")).child(endedBox(t, ended, on)))
    .when(line !== null, (el) => el.child(watchRow(t, line, on)))
    .when(did.length > 0, (el) => el.child(didBox(t, did, at.watch.running !== null, on.now)));
}

/** A machine that can't run the tests, or the repo's main folder that can't be brought up to date, and why. */
function notACard(t, { kind, name, text }) {
  const [title, status] = kind === "machine" ? ["Can't run the tests", "Unreachable"] : ["Can't be brought up to date", "Stuck"];
  return panel(t, `need-${kind}-${name}`)
    .child(h_flex().gap(8).items_center().text_size(12)
      .child(div().flex_none().text_color(t.dim).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(title))
      .child(div().flex_none().font_semibold().text_color(t[COLORS.Stuck]).child(status)))
    .child(div().id(`need-text-${kind}-${name}`).text_color(t.muted).tooltip(text).child(text));
}

/** The routines that ended, a row for each, with its report below it once that was clicked. */
function endedBox(t, ended, on) {
  const lines = ended.map((routine) => endedLine(routine, on.now));
  const width = widthOf(lines.map(({ when }) => when));
  return panel(t, "dashboard-ended").p(6).gap(0)
    .children(ended.map((routine, i) => {
      const { id, name } = routine;
      const { when, counts, text, fault, link } = lines[i];
      const report = on.reports.get(id);
      return v_flex().flex_none().w_full()
        .child(h_flex().id(`ended-${id}`).w_full().px(10).py(5).gap(10).items_start().rounded(6).text_size(12).cursor_pointer().hover((s) => s.bg(t.hover))
          .tooltip(report === undefined ? "Show its report" : "Put its report away").on_click((_event, cx) => on.toggle(routine, cx))
          .child(div().flex_none().w(width).text_color(t.dim).child(when))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(h_flex().w_full().gap(10)
              .child(div().flex_1().min_w(0).truncate().font_semibold().child(name))
              .child(div().flex_none().text_color(t.muted).child(counts)))
            .child(div().w_full().text_color(fault ? t.ansi1 : t.muted).child(text)))
          // The box keeps a click on the button from the row.
          .when(link !== null, (el) => el.child(div().id(`ended-issue-box-${id}`).flex_none().on_click((_event, cx) => cx.stop_propagation())
            .child(small(t, `ended-issue-${id}`, "Open issue", "Open the issue of its card in the browser", (_event, cx) => cx.open_url(link))))))
        // Out of the row, so that selecting its text doesn't put it away.
        .when(report !== undefined, (el) => el.child(div().w_full().px(10).py(8)
          .child(report.text === undefined
            ? div().text_size(12).text_color(report.fault ? t.ansi1 : t.muted).child(report.note)
            : TextView.markdown(`ended-report-${id}`, report.text).raw_html(false).selectable(true))));
    }));
}

/** How much room these times need. With a day in front of some, all need more. */
const widthOf = (whens) => (whens.some((when) => when.includes(" ")) ? 92 : 60);

/** Whether the repo has a watch, as watchLine says it, with the button that starts or stops it. */
function watchRow(t, { color, words, button, can, below, fault }, on) {
  const tip = button === "Start" ? "Run hive watch in a tab of its own" : "Interrupt it, as Ctrl-C does";
  return v_flex().id("dashboard-watch").flex_none().w_full().gap(4)
    .child(h_flex().gap(8).items_center()
      .child(div().flex_none().size(8).rounded_full().bg(t[color]))
      .child(div().flex_none().font_semibold().text_color(t.muted).child("Watch"))
      .child(div().flex_1().min_w(0).text_size(12).text_color(t.dim).child(words))
      .when(button !== null, (el) => el.child(small(t, "dashboard-watch-button", button, ...(can ? [tip, (_event, cx) => on.press(cx)] : [])))))
    .when(below !== null, (el) => el.child(div().text_size(12).text_color(fault ? t.ansi1 : t.muted).child(below)));
}

/** What the repo's watches did, a line for each thing, dimmed while none runs. */
function didBox(t, did, runs, now) {
  const whens = did.map(({ time }) => whenOf(time, now));
  const width = widthOf(whens);
  return panel(t, "dashboard-did").p(6).gap(0).when(!runs, (el) => el.opacity(0.45))
    .children(did.map(({ name, text, pull }, i) => {
      const [before, after] = pull !== undefined && text.includes(pull) ? [text.slice(0, text.indexOf(pull)), text.slice(text.indexOf(pull) + pull.length)] : ["", text];
      return h_flex().w_full().px(10).py(5).gap(10).text_size(12)
        .child(div().flex_none().w(width).text_color(t.dim).child(whens[i]))
        .child(div().id(`did-name-${i}`).flex_none().w(60).truncate().text_color(t.dim).tooltip(name).child(name))
        .child(h_flex().id(`did-text-${i}`).flex_1().min_w(0).overflow_hidden().text_color(t.muted).tooltip(text)
          .when(before !== "", (el) => el.child(div().flex_none().child(before)))
          .when(after !== text, (el) => el.child(div().flex_none().text_color(t.foreground).child(pull)))
          .child(div().flex_1().min_w(0).truncate().child(after)));
    }));
}

const panel = (t, id) => v_flex().id(id).flex_none().w_full().p(14).gap(10).rounded(8).border_1().border_color(t.border).bg(t.chrome);

/** An answer that hive didn't get, with what it said, so that you can use it elsewhere. */
function unsent(t, [key, { title, text, why }], on) {
  return panel(t, `unsent-${key}`)
    .child(h_flex().gap(8).items_start()
      .child(div().flex_1().min_w(0).text_color(t.ansi1).child(`Your ${text === null ? "resume of" : "answer to"} ${title} wasn't sent. ${why}`))
      .child(div().id(`unsent-close-${key}`).flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Clear this").on_click((_event, cx) => on.dismiss(key, cx)).child("×")))
    .when(text !== null, (el) => el.child(div().text_color(t.muted).child(`You answered: ${text}`)));
}

/** A card that needs you with no question, how it stands, and what you can do about it. One of an older panel has no `answer`, `said` or `clear`. */
function other(t, card, on) {
  const { id, title, status, steps, at, since, folder, link, resume, answer, said, clear } = card;
  const failure = resume && on.failures.get(resume.key);
  const way = resume ? on.sent[resume.key] : undefined;
  const waits = way === undefined; // For you, since nothing is on its way.
  const text = lineOf(card);
  const buttons = [
    ...(link ? [small(t, `open-${folder}`, "Open PR", "Open its pull request in the browser", (_event, cx) => cx.open_url(link))] : []),
    ...(status === "Stuck" && waits ? [small(t, `shell-${folder}`, "Open a terminal", "Go to a shell in its folder", (_event, cx) => cx.spawn(() => openShell(card)))] : []),
    ...(resume && waits ? [small(t, `resume-${folder}`, "Resume", "Go on with it as it was, as hive resume does", (_event, cx) => on.carryOn(card, null, cx))] : []),
  ];
  return panel(t, `other-${folder}`)
    .child(h_flex().gap(8).items_center().text_size(12)
      .when(id !== null, (el) => el.child(div().flex_none().text_color(t.dim).child(id)))
      .child(div().id(`other-title-${folder}`).flex_1().min_w(0).truncate().text_size(14).font_semibold().tooltip(title).child(title))
      .child(div().flex_none().text_color(t.dim).child(`${steps[at] ?? ""} · ${age(since)}`))
      .child(div().flex_none().font_semibold().text_color(t[COLORS[status]]).child(status)))
    .child(div().id(`other-text-${folder}`).text_color(t.muted).tooltip(text).child(text))
    .when(Boolean(clear), (el) => el.child(div().w_full().child(TextView.markdown(`other-clear-${folder}`, `\`\`\`sh\n${clear.join("\n")}\n\`\`\``).raw_html(false).selectable(true))))
    // The line above has the whole of it already when it is one line and the card is stuck on that.
    .when(Boolean(said) && !text.includes(said.text), (el) => el
      .child(div().text_size(12).text_color(t.dim).child(`How ${said.step} ended:`))
      .child(div().w_full().child(TextView.markdown(`other-said-${folder}`, said.text).raw_html(false).selectable(true))))
    .when(Boolean(said?.session), (el) => el
      .child(div().w_full().text_size(12).child(TextView.markdown(`other-session-${folder}`, `To see how ${said.step} went: \`claude --resume ${said.session}\``).raw_html(false).selectable(true))))
    .when(failure !== undefined && failure !== null, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(failure.why)))
    .when(!waits, (el) => el.child(div().text_color(t.working).child(way === null ? "hive resume is on its way" : `Your answer is on its way: ${way}`)))
    .when(Boolean(answer) && waits, (el) => el.child(h_flex().w_full().gap(8).items_center().children(typed(t, answer.key, on, (text, cx) => on.carryOn(card, text, cx)))))
    .when(buttons.length > 0, (el) => el.child(h_flex().gap(8).items_center().children(buttons)));
}

/** The box with this key, and Send beside it, which does nothing until something is typed. */
function typed(t, key, on, send) {
  const box = on.boxes.get(key);
  const text = box?.value() ?? "";
  const click = text.trim() === "" ? [] : ["Send what you typed", (_event, cx) => send(text, cx)];
  return [
    h_flex().flex_1().min_w(0).h(28).items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .when(box !== undefined, (el) => el.child(Input.new(box).flex_1().min_w(0).h(26).px(8).text_size(12).text_color(t.foreground))),
    small(t, `send-${key}`, "Send", ...click),
  ];
}

/** A card, all that it asks, and what you can answer. */
function question(t, card, on) {
  const { id, title, status, steps, at, since, asks } = card;
  const { key } = asks;
  const answer = on.sent[key];
  const failure = on.failures.get(key);
  return panel(t, `question-${key}`)
    .child(h_flex().gap(8).items_center().text_size(12)
      .when(id !== null, (el) => el.child(div().flex_none().text_color(t.dim).child(id)))
      .child(div().id(`question-title-${key}`).flex_1().min_w(0).truncate().text_size(14).font_semibold().tooltip(title).child(title))
      .child(div().flex_none().text_color(t.dim).child(`${steps[at] ?? ""} · ${age(since)}`))
      .child(div().flex_none().font_semibold().text_color(t[COLORS[status]]).child(status)))
    .child(div().w_full().child(TextView.markdown(`question-text-${key}`, asks.text).raw_html(false).selectable(true)))
    .when(failure !== undefined, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(failure.why)))
    .child(answer === undefined ? reply(t, card, on) : div().text_color(t.working).child(`Your answer is on its way: ${answer}`));
}

function reply(t, card, on) {
  const { key, quick } = card.asks;
  const [label, tip] = quick === "approve" ? ["Approve", "Approve it, and the card goes on"] : ["Yes", "Say yes to what it recommends"];
  return h_flex().w_full().gap(8).items_center()
    .child(small(t, `quick-${key}`, label, tip, (_event, cx) => on.send(card, quick, cx)))
    .children(typed(t, key, on, (text, cx) => on.send(card, text, cx)))
    .child(small(t, `terminal-${key}`, "Open a terminal", "Go to its tab, or open one in its folder", () => goTo(card)));
}

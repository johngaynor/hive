// The Routines tab, over the side that your terminals are on: a row for each
// routine that runs on the repo you are in, while it does, with a Stop that
// interrupts it as Ctrl-C does. routines.js has its words, and when Stop can be
// pressed. After those come the ones that ended, the newest first, in the words
// of ended.js: each with what became of its card, or that it was stopped, was
// killed or failed with no report. A click on one with a report shows that,
// which is read only then, and another puts it away. Routines need nothing from
// you, so the tab has no count.
//
// As on the Dashboard, another space shows its own repo here, and going to
// another tab of the same space shows your terminals again.
import { div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { exec, spaces } from "herdr";
import { unreadNote } from "./agents.js";
import { panel } from "./dashboard.js";
import { endedLine, reportOf } from "./ended.js";
import { routineRows } from "./routines.js";
import { presses, seen } from "./seen.js";
import { small, stopRunning } from "./switch.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { STOPS_MS, keyOf } from "./watching.js";

/** What the tab says when no routine runs or has ended. */
const NONE = "No routine runs or has ended on this repo. Start one with hive do.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
/** Routines that ended, with each thing that can have become of a card and each way to leave no report, and the reports of the first four: one that was read, one that is gone, one that is being read and one that can't be. */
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
  { how: "stopped", runs: 4 },
  { how: "killed", runs: 1 },
  { how: "killed", began: new Date(NOW - 50 * 3_600_000).toISOString(), time: null, runs: null },
  { how: "failed", runs: 0, why: "The tests couldn't be run: just isn't installed, or isn't on your PATH" },
].map((more, i) => ({ id: `flaky-tests-${i}`, name: "flaky-tests", time: new Date(NOW - i * 5 * 3_600_000).toISOString(), passed: 7, failed: 3, problem: null, file: `/code/api/.git/hive-reports/${i}/report.md`, ...more }));
const REPORTS = new Map([
  ["flaky-tests-0", { text: "10 runs on abc1234: 7 passed, 3 failed.\n\n- Run 1 passed, in 48 seconds, on this Mac: run-1.txt\n\n# One flaky test\n\nIt waits for a timer." }],
  ["flaky-tests-1", { note: "The report is gone, since it was deleted.", fault: false }],
  ["flaky-tests-2", { note: "Reading the report…", fault: false }],
  ["flaky-tests-3", { note: "Couldn't read the report: cat: report.md: Permission denied", fault: true }],
]);
/** Routines that run: one where the dispatcher can't say how many runs wait, and has a long name, one since the day before, and one that is stopping, one that hasn't stopped in time, and one that couldn't be stopped. */
const FLAKY = { name: "flaky-tests", pid: 11, since: new Date(2026, 0, 5, 14, 2).getTime(), ended: 4, waiting: 2 };
const STOPPED = [13, 14, 15].map((pid) => ({ ...FLAKY, pid }));
const STOPS = Object.fromEntries([{ at: NOW - 1000 }, { at: NOW - 30_000 }, { at: NOW - 1000, why: "Couldn't stop it: kill EPERM" }].map((press, i) => [keyOf(STOPPED[i]), press]));
const RUNNING = [{ ...FLAKY, waiting: null, name: "a-routine-with-a-long-name-".repeat(8) }, { ...FLAKY, pid: 12, since: NOW - 26 * 3_600_000, ended: 1, waiting: 1 }, ...STOPPED];
const API = { repo: "/code/api", cards: [] };
const NO_STOPS = { starts: {}, stops: {} };
/** Herdr's check gives all the samples together little time, so each has a state that no other has. */
const SAMPLES = [
  [{ ...API, routines: { running: RUNNING, ended: ENDED } }, { reports: REPORTS, presses: { starts: {}, stops: STOPS } }],
  [{ ...API, routines: { running: RUNNING.slice(0, 1), ended: [] } }, {}],
  [{ ...API, routines: { running: [], ended: [] } }, {}],
  [{ ...API, problem: "node ended with 1" }, {}],
  [{ repo: null, cards: [] }, {}],
  [{}, {}],
];

export function samples(t) {
  return SAMPLES.map(([at, state], i) => div().id(`routines-sample-${i}`).h(400).flex_none().child(page(t, at, { reports: new Map(), presses: NO_STOPS, now: NOW, ...state })));
}

export class RoutinesView {
  /** The reports that show, by the id of their routine: each its text, or a note in place of that. */
  reports = new Map();
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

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

  draw(t) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "routines" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    return page(t, seen(), { reports: this.reports, presses: presses(), now: Date.now(), toggle: this.toggle.bind(this) });
  }
}

/** `on` has the reports that show, what was pressed, the time, and what a click on a routine that ended does. */
function page(t, at, on) {
  const routines = routineRows(at, on.presses, on.now);
  const ended = at.routines?.ended ?? []; // An older cards.ts gives none.
  const note = unreadNote(at) ?? (routines.length + ended.length === 0 ? NONE : null);
  return v_flex().id("routines").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .when(note !== null, (el) => el.child(div().flex_none().text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .when(note === null, (el) => el.children(routines.map((routine) => routineRow(t, routine)))
      .when(ended.length > 0, (el) => el.child(endedBox(t, ended, on))));
}

/** The routines that ended, a row for each, with its report below it once that was clicked. One that left no report can't be. */
function endedBox(t, ended, on) {
  const lines = ended.map((routine) => endedLine(routine, on.now));
  const width = widthOf(lines.map(({ when }) => when));
  return panel(t, "routines-ended").p(6).gap(0)
    .children(ended.map((routine, i) => {
      const { id, name } = routine;
      const { when, counts, text, fault, link } = lines[i];
      const report = on.reports.get(id);
      return v_flex().flex_none().w_full()
        .child(h_flex().id(`ended-${id}`).w_full().px(10).py(5).gap(10).items_start().rounded(6).text_size(12)
          .when(routine.how === undefined, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .tooltip(report === undefined ? "Show its report" : "Put its report away").on_click((_event, cx) => on.toggle(routine, cx)))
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

/** A routine that runs, as routineRows says it, with its Stop. */
function routineRow(t, { key, name, words, can, below, fault }) {
  const click = can ? ["Interrupt it, as Ctrl-C does", (_event, cx) => stopRoutine(key, cx)] : [];
  return v_flex().id(`routine-${key}`).flex_none().w_full().gap(4)
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_none().size(8).rounded_full().bg(t.ansi2))
      .child(div().id(`routine-name-${key}`).min_w(0).truncate().font_semibold().tooltip(name).child(name))
      .child(div().flex_none().text_size(12).text_color(t.dim).child(words))
      .child(div().flex_1())
      .child(div().flex_none().child(small(t, `routine-stop-${key}`, "Stop", ...click))))
    .when(below !== null, (el) => el.child(div().text_size(12).text_color(fault ? t.ansi1 : t.muted).child(below)));
}

/** Interrupts the routine with this key, unless it has ended or its Stop was pressed a moment ago, since a click can come before the button is drawn as dimmed. */
function stopRoutine(key, cx) {
  const row = routineRows(seen(), presses(), Date.now()).find((row) => row.key === key);
  if (!row?.can) return;
  cx.spawn(async (cx) => {
    await stopRunning(row.running); // Why it couldn't is among the presses.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(STOPS_MS, (cx) => cx.notify());
}

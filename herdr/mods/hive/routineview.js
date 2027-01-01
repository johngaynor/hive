// The view Routines of the layout hive-v3, one tile that fills the right side, with the
// frame of tile.js and a title, under which the rows scroll by themselves. The block at
// the left of the head row reads what they are of, as main.js says. First a row for
// each routine that hive do lists, with what it does, where the repo's hive.yaml
// names a place for a routine's card and the routine gives one, that it can make
// a card there and start it, or add to its open issue, and a Start. The rows are in
// groups, each under a heading that says where its routines come from, as startGroups in
// routines.js has them: a repo that a factory imports them from, hive, or the factory
// itself. While an
// import of the routine isn't fetched yet, the row says that in place of the card,
// and where a card would go. While hive's own routines aren't fetched yet, a line
// below says so in place of their rows, and another does for any that the repo's
// factory gets from an import, which take the place of hive's own of the same name. Start runs
// `hive do <name>` in the repo's main folder as a chat does, as starting.js says,
// so that the routine runs on by itself, also once Herdr is closed. While that
// runs, the row says it is starting. Once it has ended well, Start can be pressed
// again, as two can run at once, and the routine soon shows below. When it
// fails, the row says why in red.
//
// Then a row for each routine that runs on the repo you are in, while it does,
// with a Stop that interrupts it as Ctrl-C does. routines.js has the words of
// both, and when Start and Stop can be pressed. After those come the ones that
// ended, the newest first, in the words of ended.js: each with what became of
// its card, or that it was stopped, was killed or failed with no report. A click
// on one with a report shows that, which is read only then, and another puts it
// away.
//
// In the folder of a space with several repos, the rows are those of the routines
// that can be started, run and ended on all of them, each with its repo's name as
// a Tag. Start then runs `hive do --repo <repo> <name>` in the space's folder. A
// repo of a space whose routines can't be read is named in red over those that run
// and ended on the others, with why. Another space shows its own repo here.
//
// With ALL chosen in the space selector, the rows are those of the repos of every
// space on this computer, as routinesSeen in all-spaces.js gives them, each with its
// space's name as a Tag before its repo's. Start then runs hive do where the row's
// own repo has it. A space that can't be read is named as a repo is, and a line says
// which spaces are on other computers.
import { div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { exec, spaces } from "herdr";
import { ALL, routinesSeen } from "./all-spaces.js";
import { panel } from "./boxes.js";
import { noCardsNote, unreadRepos } from "./card-list.js";
import { endedLine, reportOf } from "./ended.js";
import { plain } from "./plain.js";
import { routineRows, startGroups, startRows } from "./routines.js";
import { presses } from "./seen.js";
import { pressKey, startWith, startsIn } from "./starting.js";
import { repoTag, small, stopRunning } from "./switch.js";
import { frame } from "./tile.js";
import { NO_REPO, STOPS_MS, keyOf } from "./watching.js";

/** What the tile says under the routines that can be started, when none runs or has ended. */
const NONE = "No routine runs or has ended on this repo.";
/** What it says then in the folder of a space with several repos. */
const NONE_ACROSS = "No routine runs or has ended on any repo of this space.";
/** What it says then with ALL chosen. */
const NONE_ALL = "No routine runs or has ended on any repo of these spaces.";

/** What it says in place of the routines that routines/source.yaml of hive's checkout names, until hive has fetched them. */
const UNFETCHED_NOTE = "hive's routines aren't fetched yet. hive do fetches them.";
/** What it says in place of those that a factory gets from an import, until hive has fetched that. Whether there are any isn't known before, nor whether one has the name of a routine of hive's own that has a row. Start on such a row does the import's, when it can be fetched. In the folder of a space with several repos, hive do fetches none of these, so it names the repo. */
const IMPORT_UNFETCHED_NOTE = "Any routines that the factory imports aren't fetched yet, and take the place of hive's own of the same name. hive do in the repo fetches them.";

/** How long hive do gets to start a routine, in ms, as hive run gets to start a card. */
const START_MS = 120_000;

/** What `herdr-app check` draws of the routines that can be started, of which the factory imports one and adds one. */
const CAN = [
  { name: "flaky-tests", description: "Runs the repo's tests many times on the latest commit of the default branch, and gives one card that lists each test that passes in some runs and fails in others", card: true, from: { what: "import", repo: "acme/parts" } },
  { name: "security", description: "Looks through the repo for security vulnerabilities on the latest commit of the default branch, and gives one card that lists each with how it could be used and how bad it is", card: true, from: { what: "factory" } },
];
/** One of hive's own, whose import isn't fetched yet. */
const UNFETCHED = { name: "dead-code", description: "Finds the code, tests, files and dependencies that nothing in the repo uses", fetched: false, from: { what: "hive" } };
const START = ["node", "/hive/src/cli.ts", "do"];
/** Presses of Start in the folder, each by the id of its row: one that runs, one that failed, and one whose end couldn't be seen. */
const STARTS = (folder, ...presses) => new Map(presses.map(([id, press]) => [pressKey(folder, id), press]));
const NO_ORIGIN = "A routine works on the default branch of the repo's origin, and this repo has no remote called origin.";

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
  [ENDED[0].file, { text: "10 runs on abc1234: 7 passed, 3 failed.\n\n- Run 1 passed, in 48 seconds, on this Mac: run-1.txt\n\n# One flaky test\n\nIt waits for a timer." }],
  [ENDED[1].file, { note: "The report is gone, since it was deleted.", fault: false }],
  [ENDED[2].file, { note: "Reading the report…", fault: false }],
  [ENDED[3].file, { note: "Couldn't read the report: cat: report.md: Permission denied", fault: true }],
]);
/** Routines that run: one where the dispatcher can't say how many runs wait, and has a long name, one since the day before, and one that is stopping, one that hasn't stopped in time, and one that couldn't be stopped. */
const FLAKY = { name: "flaky-tests", pid: 11, since: new Date(2026, 0, 5, 14, 2).getTime(), ended: 4, waiting: 2 };
const STOPPED = [13, 14, 15].map((pid) => ({ ...FLAKY, pid }));
const STOPS = Object.fromEntries([{ at: NOW - 1000 }, { at: NOW - 30_000 }, { at: NOW - 1000, why: "Couldn't stop it: kill EPERM" }].map((press, i) => [keyOf(STOPPED[i]), press]));
const RUNNING = [{ ...FLAKY, waiting: null, name: "a-routine-with-a-long-name-".repeat(8) }, { ...FLAKY, pid: 12, since: NOW - 26 * 3_600_000, ended: 1, waiting: 1 }, ...STOPPED];
const API = { repo: "/code/api", cards: [], space: "s1" };
const NO_STOPS = { starts: {}, stops: {} };
/** Herdr's check gives all the samples together little time, so each has a state that no other has. */
const SAMPLES = [
  [{ ...API, routines: { running: RUNNING, ended: ENDED, can: [UNFETCHED, ...CAN], start: START, issues: "LAB" } }, { reports: REPORTS, presses: { starts: {}, stops: STOPS }, starts: STARTS(API.repo, ["flaky-tests", {}]) }],
  [
    { ...API, routines: { running: RUNNING.slice(0, 1), ended: [], can: CAN, start: START, issues: "github" } },
    { starts: STARTS(API.repo, ["flaky-tests", { ended: NOW, why: NO_ORIGIN }], ["security", { ended: NOW, why: "Couldn't see whether it started: timed out. Look for its row among the routines that run before you start it again." }]) },
  ],
  [{ ...API, routines: { running: [], ended: [], can: CAN, unfetched: true, importUnfetched: true, start: START } }, {}],
  [{ ...API, routines: { running: [], ended: [], can: CAN, start: START } }, { space: "s2" }],
  [{ ...API, routines: { running: [], ended: [] } }, {}],
  [{ ...API, problem: "node ended with 1" }, {}],
  [{ repo: null, cards: [] }, {}],
  [{}, {}],
];

/** The folder of a space with two repos, one with a long name. A routine of each has the same id. */
const LONG = "a-repo-with-a-long-name-".repeat(4);
const SEVERAL = { repo: null, repos: [{ name: "api", folder: "/code/api" }, { name: LONG, folder: "/code/long" }], noRepo: NO_REPO, across: { folder: "/spaces/acme", teams: ["LAB"], repos: [], unread: [] }, cards: [], space: "s1" };
/** The routines that can be started there. Only api's hive.yaml names a place for a routine's card. */
const CAN_ACROSS = [["api", "LAB"], [LONG, null]].flatMap(([repo, issues]) => CAN.map((routine) => ({ ...routine, repo, issues })));
const across = (more) => ({ ...SEVERAL, routines: { running: [], ended: [], can: CAN_ACROSS, start: START, issues: null, unread: [], ...more } });
const ON_LONG = { ...ENDED[0], repo: LONG, file: "/code/long/.git/hive-reports/0/report.md" };
const UNREAD = [{ name: "web", why: "fatal: detected dubious ownership in repository at '/code/web'" }];
const ACROSS_SAMPLES = [
  [across({ running: [{ ...FLAKY, repo: "api" }, { ...RUNNING[0], pid: 12, repo: LONG }], ended: [{ ...ENDED[0], repo: "api" }, ON_LONG, { ...ENDED[8], repo: "api" }] }), { reports: new Map([[ON_LONG.file, REPORTS.get(ENDED[0].file)]]) }],
  [across({}), { starts: STARTS(SEVERAL.across.folder, ["api flaky-tests", {}], [`${LONG} flaky-tests`, { ended: NOW, why: NO_ORIGIN }]) }],
  [across({ running: [{ ...FLAKY, repo: "api" }], unread: UNREAD }), { space: "s2" }],
];

/** With ALL chosen: the repo api of two spaces, of which the second has several repos and a long name, and the two notes on what isn't there. */
const IN_ONE = { herdrSpace: "s1", spaceName: "acme", repo: "api" };
const IN_LONG = { herdrSpace: "s2", spaceName: "a-space-with-a-name-that-is-too-long-for-its-tag", repo: "api" };
const CAN_ALL = [{ ...IN_ONE, folder: "/code/api", several: false, issues: "LAB" }, { ...IN_LONG, folder: "/spaces/long", several: true, issues: null }].flatMap((of) => CAN.map((routine) => ({ ...routine, ...of })));
const every = (routines, more) => ({ all: true, space: ALL.id, read: true, elsewhere: null, routines: { running: [], ended: [], can: CAN_ALL, start: START, unread: [], ...routines }, ...more });
const ALL_SAMPLES = [
  [every({ running: [{ ...FLAKY, ...IN_ONE }, { ...RUNNING[0], pid: 12, ...IN_LONG }], ended: [{ ...ENDED[0], ...IN_ONE }, { ...ENDED[8], ...IN_LONG }] }), { starts: STARTS("/spaces/long", ["s2 api flaky-tests", {}], ["s2 api security", { ended: NOW, why: NO_ORIGIN }]) }],
  [every({ can: [], unread: [{ name: "docs in acme", why: UNREAD[0].why }] }, { elsewhere: "studio is on another computer, so its routines aren't here." }), {}],
  [every({ can: [] }), {}],
];

/** The samples `all`, drawn. */
const drawn = (t, name, all) => all.map(([at, state], i) => div().id(`${name}-sample-${i}`).h(400).flex_none().child(tile(t, at, { reports: new Map(), presses: NO_STOPS, starts: new Map(), space: "s1", now: NOW, ...state })));

export function samples(t) {
  return drawn(t, "routines", SAMPLES);
}

/** The folder of a space with several repos, apart from the others, which leave little room in one check. */
export function acrossSamples(t) {
  return drawn(t, "routines-across", ACROSS_SAMPLES);
}

/** Those with ALL chosen, apart for the same reason. */
export function allSamples(t) {
  return drawn(t, "routines-all", ALL_SAMPLES);
}

export class RoutinesView {
  /** The reports that show, by their file, since two repos can each have a routine with the same id: each its text, or a note in place of that. */
  reports = new Map();
  /** The last press of Start on each routine, by pressKey of the folder that hive do runs in and the row's id, as startRows in routines.js has them. */
  starts = new Map();

  /**
   * Runs hive do for the routine whose row has this `id`, as startRows gives it for what was read as `at`, unless no
   * routine can be started there now, or this one is starting already, since a click can come before the button is
   * drawn as dimmed.
   */
  start(at, id, cx) {
    if (cantStart(at, spaces().find((space) => space.active)?.id) !== null) return;
    const row = startRows(at, this.starts, null).find((row) => row.id === id);
    if (!row?.can) return;
    const press = {};
    this.starts.set(pressKey(folderOf(at, row), id), press);
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await startIn(at, row);
      Object.assign(press, { ended: Date.now(), why });
      cx.notify();
    });
  }

  /** Shows a routine's report, read afresh, or puts it away. */
  toggle({ file }, cx) {
    cx.notify();
    if (this.reports.delete(file)) return;
    const reading = { note: "Reading the report…", fault: false };
    this.reports.set(file, reading);
    cx.spawn(async (cx) => {
      const read = await exec("cat", [file]).catch((error) => ({ code: 1, stdout: "", stderr: error.message }));
      if (this.reports.get(file) !== reading) return; // It was put away meanwhile.
      this.reports.set(file, reportOf(read));
      cx.notify();
    });
  }

  draw(t) {
    const space = spaces().find((space) => space.active)?.id;
    const at = routinesSeen();
    return tile(t, at, { reports: this.reports, presses: presses(), starts: this.starts, space, now: Date.now(), toggle: this.toggle.bind(this), start: (id, cx) => this.start(at, id, cx) });
  }
}

/** Why no routine can be started in the repo, or the space with several, that was read as `at`, when `space` is the active one, or null. Just after you go to another space, what was read is still of the one before. With ALL chosen, it is of every space, whichever is active. */
function cantStart(at, space) {
  const looking = "Looking for cards.";
  if (!at.all && at.space !== space) return looking;
  return noCardsNote(at) ?? (at.routines?.start ? null : looking); // Just after an update of the panel, there can still be no `start`.
}

/** The folder that hive do runs in for a `row` of startRows: with ALL chosen the row's own, and else the one that startsIn has for what was read as `at`. */
const folderOf = (at, row) => (at.all ? row.folder : startsIn(at));

/** Runs hive do for the routine of a `row` of startRows in its folder, on the space's repo that the row is of when it has several, and gives back why it couldn't start it, or null. */
async function startIn(at, row) {
  const { name, repo, several = repo !== null } = row; // With ALL chosen, a row names its repo also in a space with one.
  const folder = folderOf(at, row);
  const which = several ? ["--repo", repo, name] : [name];
  try {
    const { code, stderr } = await exec(...startWith([...at.routines.start, ...which], folder), { cwd: folder, timeout: START_MS });
    return code === 0 ? null : stderr.trim() || `Couldn't start it: hive do ended with ${code}`;
  } catch (error) {
    // The hive that it started may still go on.
    return `Couldn't see whether it started: ${error.message}. Look for its row among the routines that run before you start it again.`;
  }
}

/** The tile: its title, and under it the rows, which scroll by themselves. `at` and `on` are as `rowsIn` takes them. The title and the space under it are as those of the tile Space. */
function tile(t, at, on) {
  return frame(t).gap(8)
    .child(div().flex_none().h(20).text_size(13).font_semibold().text_color(t.foreground).child("Routines"))
    .child(rowsIn(v_flex().id("routines").w_full().flex_1().min_h(0).overflow_y_scrollbar().gap(12).text_size(13).text_color(t.foreground), t, at, on));
}

/**
 * `box` with all that there is to say of the routines that were read as `at` in it. `on` has the reports that show,
 * what was pressed, the presses of Start, the active space, the time, what a click on a routine that ended does, and
 * what Start does.
 */
function rowsIn(box, t, at, on) {
  const unread = noCardsNote(at);
  const starts = unread === null ? startRows(at, on.starts, cantStart(at, on.space)) : [];
  const routines = routineRows(at, on.presses, on.now);
  const ended = at.routines?.ended ?? []; // An older cards.ts gives none.
  const missing = at.problem ? [] : unreadRepos(at.routines ?? {}, "routines"); // With a problem, the routines are those of an earlier look.
  const elsewhere = at.elsewhere ?? null; // Only with ALL chosen.
  const none = at.all ? NONE_ALL : at.repos?.length > 0 ? NONE_ACROSS : NONE;
  const note = unread ?? (routines.length + ended.length + missing.length === 0 && elsewhere === null ? none : null); // A repo that couldn't be read, or a space on another computer, may have some.
  return box
    .when(starts.length > 0, (el) => el.child(panel(t, "routines-can").p(6).gap(0).children(startGroups(starts).flatMap((group) => startGroup(t, group, on.start)))))
    .when(unread === null && at.routines?.unfetched === true, (el) => el.child(div().flex_none().text_color(t.muted).child(UNFETCHED_NOTE)))
    .when(unread === null && at.routines?.importUnfetched === true, (el) => el.child(div().flex_none().text_color(t.muted).child(IMPORT_UNFETCHED_NOTE)))
    .when(note !== null, (el) => el.child(div().flex_none().text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .children(missing.map((line) => div().flex_none().text_color(t.ansi1).child(plain(line))))
    .when(elsewhere !== null, (el) => el.child(div().flex_none().text_color(t.muted).child(plain(elsewhere))))
    .when(unread === null, (el) => el.children(routines.map((routine) => routineRow(t, routine)))
      .when(ended.length > 0, (el) => el.child(endedBox(t, ended, on))));
}

/** The Tags of a routine's row, whose ids start with `row`: its space's, with ALL chosen, and then its repo's, when the row names one. Both names show with signs for the control characters. */
function tagsOf(t, row, id, space, repo) {
  return [
    ...(space ? [repoTag(t, `${row}-space-${id}`, plain(space))] : []),
    ...(repo ? [repoTag(t, `${row}-repo-${id}`, plain(repo))] : []),
  ];
}

/** A group of startGroups: its heading, when it has one, as those of the view Issues look, and its rows. */
function startGroup(t, { heading, rows }, start) {
  return [
    ...(heading === null ? [] : [groupHeading(t, heading)]),
    ...rows.map((row) => startRow(t, row, start)),
  ];
}

const groupHeading = (t, heading) => h_flex().flex_none().w_full().px(10).pt(8).pb(2).items_center().text_size(11)
  .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.muted).child(heading));

/** A routine that can be started, as startRows says it, with its repo when the space has several, and its space too with ALL chosen, its Start, the card it can make or that its import isn't fetched yet, and below that whether it is starting or why it couldn't. */
function startRow(t, { id, name, space, repo, description, line, can, starting, why }, start) {
  const where = repo === null ? "here" : plain(`on ${repo}${space ? ` in ${space}` : ""}`);
  const click = can && start ? [`Run hive do for it ${where}, as a chat does, so that it runs on by itself`, (_event, cx) => start(id, cx)] : [];
  const below = starting ? "starting…" : why;
  return h_flex().id(`routine-can-${id}`).flex_none().w_full().px(10).py(5).gap(10).items_start()
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(h_flex().w_full().gap(10)
        .when(repo !== null, (el) => el.items_center().children(tagsOf(t, "routine-can", id, space, repo)))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(name)))
      .child(div().w_full().text_size(12).text_color(t.muted).child(description))
      .when(line !== null, (el) => el.child(div().w_full().text_size(12).text_color(t.muted).child(line)))
      .when(below !== null, (el) => el.child(div().w_full().text_size(12).text_color(starting ? t.muted : t.ansi1).child(below))))
    .child(div().flex_none().child(small(t, `routine-start-${id}`, "Start", ...click)));
}

/** The routines that ended, a row for each, with its report below it once that was clicked. One that left no report can't be. */
function endedBox(t, ended, on) {
  const lines = ended.map((routine) => endedLine(routine, on.now));
  const width = widthOf(lines.map(({ when }) => when));
  return panel(t, "routines-ended").p(6).gap(0)
    .children(ended.map((routine, i) => {
      const { name, repo, herdrSpace, spaceName } = routine;
      const id = [herdrSpace, repo, routine.id].filter(Boolean).join(" "); // Two repos can each have one with the same id, and with ALL chosen, two spaces a repo of the same name.
      const { when, counts, text, fault, link } = lines[i];
      const report = on.reports.get(routine.file);
      return v_flex().flex_none().w_full()
        .child(h_flex().id(`ended-${id}`).w_full().px(10).py(5).gap(10).items_start().rounded(6).text_size(12)
          .when(routine.how === undefined, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .tooltip(report === undefined ? "Show its report" : "Put its report away").on_click((_event, cx) => on.toggle(routine, cx)))
          .child(div().flex_none().w(width).text_color(t.dim).child(when))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(h_flex().w_full().gap(10)
              .when(Boolean(repo), (el) => el.items_center().children(tagsOf(t, "ended", id, spaceName, repo)))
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
function routineRow(t, { key, name, space, repo, words, can, below, fault }) {
  const click = can ? ["Interrupt it, as Ctrl-C does", (_event, cx) => stopRoutine(key, cx)] : [];
  return v_flex().id(`routine-${key}`).flex_none().w_full().gap(4)
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_none().size(8).rounded_full().bg(t.ansi2))
      .children(tagsOf(t, "routine", key, space, repo))
      .child(div().id(`routine-name-${key}`).min_w(0).truncate().font_semibold().tooltip(name).child(name))
      .child(div().flex_none().text_size(12).text_color(t.dim).child(words))
      .child(div().flex_1())
      .child(div().flex_none().child(small(t, `routine-stop-${key}`, "Stop", ...click))))
    .when(below !== null, (el) => el.child(div().text_size(12).text_color(fault ? t.ansi1 : t.muted).child(below)));
}

/** Interrupts the routine with this key, unless it has ended or its Stop was pressed a moment ago, since a click can come before the button is drawn as dimmed. */
function stopRoutine(key, cx) {
  const row = routineRows(routinesSeen(), presses(), Date.now()).find((row) => row.key === key);
  if (!row?.can) return;
  cx.spawn(async (cx) => {
    await stopRunning(row.running); // Why it couldn't is among the presses.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(STOPS_MS, (cx) => cx.notify());
}

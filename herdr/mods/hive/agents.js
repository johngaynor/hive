// The Agents section: the cards of the repo you are in, those that need you
// first, each with its steps, the model of the step it is on, how it stands and
// since when. A click on one goes to the tab that hive runs it in, or opens one
// in its folder. A click on one that waits for your answer shows what it asks,
// in the Dashboard, and one on a stuck card why it is stuck. openCard does
// that, for a click on a card in the Factories chart too. In the folder of a space
// with several repos, it has the cards of all of them, each with its repo's name. The Block Chains tab beside it lists the open issues of the
// space's Linear team by what blocks them, with those that are ready to start at the top, the Issues tab after that
// by status, and the Dependencies tab last as cards in columns by how many steps they wait. issues.js reads and draws
// all three.
//
// A card that is running has Stop, which runs `hive stop` in its folder. What
// that says when it fails is under the card's line.
//
// A card whose app, a command service, is up on this Mac's tailnet address has
// Open app, which opens its URL there in the browser, as cards.ts reads it.
//
// An issue that is ready to start has Start, which runs `hive run` for it in the
// repo's main folder, or in the folder of a space with several repos, which hive
// goes to the repo of the issue's label from, as starting.js says. What that says when it fails is under
// the issue's title. Start all, over them, does the same for each that shows, one
// after the other.
//
// main.js reads the cards. This only draws them.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { checking, exec, layout, settings, window } from "herdr";
import { shownAs, stopOf } from "./answers.js";
import { find } from "./chat.js";
import { openDashboard } from "./dashboard.js";
import { found, lineOf } from "./find.js";
import { ACROSS_SAMPLES, Issues, MONO, READ, SAMPLES, SAMPLE_STARTS, activeSpace, body as issuesBody, chainsBody, dependenciesBody, numberWidth } from "./issues.js";
import { seen, sent, tellSent } from "./seen.js";
import { SHOWS_MS, pressKey, startOf, startWith } from "./starting.js";
import { small, tag } from "./switch.js";
import { age, goTo, tabFor } from "./tabs.js";
import { NO_REPO } from "./watching.js";

/** How often a card's time is drawn again, which counts in minutes. */
const AGE_MS = 30_000;
/** How often the open issues are read again, whichever tab shows, since the Issues tab always has their count. */
const ISSUES_MS = 60_000;
/** How long `hive stop` gets. It gives up by itself after about 20 seconds, and says why, so this is well over that. */
const STOP_MS = 60_000;
/** How long `hive run` gets. It asks the keychain and Linear, and fetches from origin, before the card is under way and it ends. */
const START_MS = 120_000;
/** Below this width there is no room for the steps. The line under a card's title names the one it is on. */
const NO_STEPS = 400;
/** What draws each tab that lists the open issues. */
const ISSUE_TABS = { issues: issuesBody, chains: chainsBody, deps: dependenciesBody };

/** The colour of each status. */
export const COLORS = { Stuck: "ansi1", "No PR": "blocked", "Approve?": "blocked", Asking: "blocked", "See PR": "blocked", Working: "working", "On PR": "muted", Finished: "done" };

/** What a card's row of steps says it is on, from its `steps` and `at`, the one it is on. */
export function stepsTip(steps, at) {
  return at < steps.length ? `On ${steps[at]}, step ${at + 1} of ${steps.length}` : `Past all ${steps.length} steps`;
}

/** One small rectangle in `color`, for a step of a card or a sub-issue of a parent. */
export function smallBar(color) {
  return div().flex_none().w(10).h(4).rounded(2).bg(color);
}

/** A small rectangle for each of a card's `steps`: in the dim colour before `at`, the one it is on, in `color` at it, and in the border colour after it. */
export function stepBars(t, steps, at, color) {
  return steps.map((_step, i) => smallBar(i < at ? t.dim : i === at ? color : t.border));
}

/** What `herdr-app check` draws, so that a mistake in a row fails it. */
const STEPS = ["plan", "build", "review", "pr"];
const stops = (key) => ({ key, command: ["node", "cli.ts", "stop"] });
const CARDS = [
  { id: "LAB-131", title: "Sort the orders by date", name: "sort-the-orders", status: "Stuck", text: "build failed: There is no orders table.", at: 1, cost: 0.4, resume: { key: "r1", command: ["node", "cli.ts", "resume"] } },
  { id: "LAB-123", title: "Export orders as CSV", name: "export-orders", status: "Asking", text: "plan asks: Should the file have a header line?", at: 0, cost: null, model: "fable" },
  { id: null, title: "Add a --json flag", name: "add-a-json-flag", status: "Working", text: "build, running the tests: 143 of about 185, 1 failed", at: 1, cost: 12.345, model: "sonnet", stop: stops("s1") },
  { id: "LAB-132", title: "Count the orders", name: "count-the-orders", status: "Working", text: "plan", at: 0, cost: null, stop: stops("s2") },
  { id: "LAB-133", title: "Merge two orders", name: "merge-two-orders", status: "Working", text: "review", at: 2, cost: 4.2, stop: stops("s3"), app: { name: "web", url: "http://100.64.0.1:56009" } },
  { id: "LAB-125", title: "Page through the orders", name: "page-through", status: "No PR", text: "ended after review, with no pull request", at: 4, cost: 3.1 },
  { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", at: 4, cost: 6.2, link: "https://github.com/acme/api/pull/31" },
  { id: "LAB-128", title: "Filter by customer", name: "filter-by-customer", status: "On PR", text: "waits for the checks on https://github.com/acme/api/pull/33", at: 4, cost: 8 },
  { id: "#12", title: "Fix the login link", name: "fix-the-login-link", status: "Finished", text: "merged, but its worktree is still there, since it has changes that aren't committed", at: 4, cost: 123.4 },
  { id: null, title: "gone", name: "gone", status: "Stuck", text: "Its factory can't be read.", steps: [], at: 0, cost: null },
  { id: "LAB-130", title: "Group the orders", name: "group-the-orders", status: "Stuck", text: "its worktree is on no branch, and needs to go back to card/group-the-orders", at: 4, cost: 2.2 },
  { id: null, title: "cut-off", name: "cut-off", status: "Stuck", text: "its start was cut off, and it has no run. Clear it away to start the card again", steps: [], at: 0, cost: null },
].map((card) => ({ steps: STEPS, folder: `/code/api-worktrees/${card.name}`, since: 0, pid: null, model: "", link: null, resume: null, stop: null, app: null, ...card }));
/** One of them is being stopped, and one couldn't be. */
const PRESSES = new Map([["s2", { pid: null }], ["s3", { pid: null, ended: 1, why: "The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill 41" }]]);
/** The repos of a space with two, as cards.ts gives them. */
const REPOS = [{ name: "api", folder: "/code/api" }, { name: "web", folder: "/code/web" }];
/** A repo of a space that git can't open, as cards.ts gives it. */
const UNREAD = [{ name: "docs", why: "fatal: detected dubious ownership in repository at '/code/docs'" }];

export class AgentsSection {
  constructor(cx) {
    this.cx = cx;
    this.search = InputState.new({ placeholder: "Search" });
    this.search.on("change", (_event, cx) => cx.notify());
    /** Which list shows: the cards ("agents"), or the open issues of the space's Linear team, by status ("issues"), by what blocks them ("chains") or by how many steps they wait ("deps"). */
    this.tab = "agents";
    this.issues = new Issues();
    /** The presses of Stop, as stopOf in answers.js has them. */
    this.presses = new Map();
    /** The last press of Start on each issue, by pressKey, as startOf in starting.js has them. */
    this.starts = new Map();
    /** The id of the issue whose card the pointer is on in Dependencies, which lights it, its lines, the cards they join and those of its sub-issues, or null. */
    this.lit = null;
    if (checking()) return;
    tellSent({}); // Herdr has just started, so no answer is on its way.
    cx.timer.every(AGE_MS, (cx) => {
      if (window()?.visible !== false) cx.notify();
    });
    cx.timer.every(ISSUES_MS, (cx) => this.issues.open(cx));
  }

  draw(t, _narrow, width, _height, cx) {
    const at = seen();
    const search = this.search.value();
    this.issues.follow(cx);
    const view = {
      tab: this.tab,
      width,
      // Just after you go to another space, what was read is still of the one before, whose label isn't this one's.
      issues: this.issues.state(at.space === activeSpace()?.id ? at.label ?? null : null),
      pick: (tab, cx) => {
        this.tab = tab;
        if (tab in ISSUE_TABS) this.issues.open(cx);
        cx.notify();
      },
      presses: this.presses,
      stop: (card, cx) => this.stop(card, cx),
      starts: {
        cant: cantStart(at),
        of: (identifier) => startOf(this.starts.get(pressKey(startsIn(at), identifier)), Date.now()),
        start: (identifiers, cx) => this.start(at, identifiers, cx),
      },
      lit: {
        id: this.lit,
        enter: (id) => (this.lit = id),
        // The pointer can come onto another card before it is said to have left this one, which then stays lit.
        leave: (id) => {
          if (this.lit === id) this.lit = null;
        },
      },
    };
    return section(t, this.search, at, search, width >= NO_STEPS, (cx) => {
      this.search.set_value("");
      cx.notify();
    }, view);
  }

  /** Runs hive stop for the card, unless that was pressed already, since a click can come before the button is drawn as dimmed. */
  stop(card, cx) {
    if (!stopOf(card, this.presses).can) return;
    const { key, command: [file, ...args] } = card.stop;
    const press = { pid: card.pid };
    this.presses.set(key, press);
    cx.notify();
    cx.spawn(async (cx) => {
      let why = null;
      try {
        const { code, stderr } = await exec(file, args, { cwd: card.folder, timeout: STOP_MS });
        if (code !== 0) why = stderr.trim() || `Couldn't stop it: hive stop ended with ${code}`;
      } catch (error) {
        why = `Couldn't stop it: ${error.message}`;
      }
      Object.assign(press, { ended: Date.now(), why }); // Another hive may run the card by now, with a press of its own in the map.
      cx.notify();
    });
  }

  /**
   * Runs hive run for each of the issues where startsIn has it for what was read as `at`, one after the other, since each
   * makes a worktree and asks Linear. They all count as starting from the click on. It does nothing when no issue can be
   * started, and leaves out those that are starting already, since a click can come before the button is drawn as dimmed.
   */
  start(at, identifiers, cx) {
    if (cantStart(at) !== null) return;
    const presses = new Map();
    for (const identifier of identifiers) {
      const key = pressKey(startsIn(at), identifier);
      if (!startOf(this.starts.get(key), Date.now()).can) continue;
      const press = {};
      this.starts.set(key, press);
      presses.set(identifier, press);
    }
    cx.notify();
    cx.spawn(async (cx) => {
      for (const [identifier, press] of presses) {
        const why = await startIn(at, identifier);
        Object.assign(press, { ended: Date.now(), why });
        if (why === null) this.cx.timer.after(SHOWS_MS, (cx) => cx.notify()); // When no card has come by then, Start can be clicked again.
        cx.notify();
      }
    });
  }

  /** All the cards are drawn only once: the check stops a drawing that takes too long. */
  samples(t) {
    const none = () => {};
    const agents = { tab: "agents", width: 600, issues: READ, pick: none, presses: PRESSES, stop: none };
    return [
      [{ repo: "/code/api", cards: CARDS, problem: "node ended with 1" }, "", agents],
      [{ repo: "/code/api", cards: CARDS }, "csv", agents],
      [{ repo: "/code/api", cards: CARDS }, "no such card", agents],
      [{ repo: "/code/api", cards: [] }, "", { ...agents, issues: { ...READ, list: null } }],
      [{ repo: null, cards: [] }, "", agents],
      [{ repo: null, repos: REPOS, cards: CARDS.slice(0, 3).map((card, i) => ({ ...card, repo: REPOS[i % 2].name })), noRepo: NO_REPO }, "", agents],
      [{ repo: null, repos: REPOS, cards: [], noRepo: NO_REPO }, "", agents],
      [{ repo: null, repos: REPOS, cards: [], noRepo: NO_REPO, unread: UNREAD }, "", agents],
      [{ repo: null, cards: [], noRepo: NO_REPO }, "", agents],
      ...SAMPLES.map(([tab, issues, search]) => [{ repo: "/code/api", cards: CARDS }, search, { tab, width: 600, issues, pick: none, starts: SAMPLE_STARTS }]),
    ].map(([at, search, view], i) => div().id(`agents-sample-${i}`).h(240).flex_none().child(section(t, this.search, at, search, true, none, view)));
  }

  /** The issues in the folder of a space with several repos, apart from the others, which leave little room in one check. */
  acrossSamples(t) {
    const none = () => {};
    return ACROSS_SAMPLES.map(([tab, issues, search], i) => div().id(`across-sample-${i}`).h(240).flex_none()
      .child(section(t, this.search, { repo: null, repos: REPOS, cards: CARDS.slice(0, 3), noRepo: NO_REPO }, search, true, none, { tab, width: 600, issues, pick: none, starts: SAMPLE_STARTS })));
  }
}

function section(t, box, at, search, steps, clear, view) {
  const answered = new Map(Object.entries(sent()));
  const cards = (at.cards ?? []).map((card) => shownAs(card, answered));
  const count = view.issues.list?.length ?? 0;
  const top = head(t, box, cards.length, count, search, clear, view);
  if (view.tab in ISSUE_TABS) return v_flex().size_full().bg(t.background).child(top).child(ISSUE_TABS[view.tab](t, view.issues, search, cards, view.starts, view.width, view.lit));
  const shown = found(cards, search);
  const note = noteOf(at) ?? (shown.length === 0 && cards.length > 0 ? "No card matches the search." : null);
  // Of all the cards, and not only those the search finds, so that the column holds still as you type.
  const idWidth = numberWidth(cards.map(({ id }) => id));
  return v_flex().size_full().bg(t.background)
    .child(top)
    .when(note !== null, (el) => el.child(div().flex_none().px(16).py(8).text_size(12).text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .children(unreadRepos(at).map((line) => div().flex_none().px(16).py(8).text_size(12).text_color(t.ansi1).child(line)))
    .child(v_flex().id("agents").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar()
      .children(shown.map((card) => row(t, card, idWidth, steps, view))));
}

/** What is in place of the cards, or above them when they are from an earlier look. With a repo whose cards couldn't be read, it can't say that there are none. */
export function noteOf(at) {
  return noCardsNote(at) ?? (at.cards.length === 0 && unreadRepos(at).length === 0 ? "No cards yet. Start one with hive run." : null);
}

/** A line for each repo of the space whose cards, or what else `what` names, are missing, with its name and why, for Agents, the Dashboard and the Routines tab to have over those of the others. Just after an update of the panel, there can still be no `unread`. */
export function unreadRepos({ unread }, what = "cards") {
  return (unread ?? []).map(({ name, why }) => `Couldn't read the ${what} of ${name}: ${why}`);
}

/** What unreadNote says where the cards show, in Agents and the Dashboard, and the routines, in the Routines tab. A space with several repos has those of all of them, so there it is null unless they couldn't be read. */
export function noCardsNote(at) {
  return !at.problem && at.repos?.length > 0 ? null : unreadNote(at);
}

/** What is said when the cards couldn't be read, or there is no repo to read them of, or null. That is why the space can't be used, when its folder is that of a space with several repos or none. The Dashboard has its own words for no cards. */
export function unreadNote({ repo, problem, noRepo }) {
  if (problem) return `Couldn't read the cards: ${problem}`;
  if (repo === undefined) return "Looking for cards.";
  if (repo === null) return noRepo ?? "Open a terminal in a repo to see its cards.";
  return null;
}

/** The folder that hive run starts an issue from: the main folder of the repo that was read as `at`, or that of the space when it has several repos, where hive goes by the issue's `Repo/` label. */
function startsIn(at) {
  return at.repo ?? at.across?.folder;
}

/** Why no issue can be started in the repo, or the space with several, that was read as `at`, or null. Just after you go to another space, that is still the one before, which the issues that show aren't for. */
function cantStart(at) {
  const looking = "Looking for cards.";
  if (at.space !== activeSpace()?.id) return looking;
  return noCardsNote(at) ?? (at.start ? null : looking); // Just after an update of the panel, there can still be no `start`.
}

/** Runs hive run for the issue where startsIn has it for what was read as `at`, and gives back why it couldn't start it, or null. */
async function startIn(at, identifier) {
  const folder = startsIn(at);
  try {
    const { code, stderr } = await exec(...startWith([...at.start, identifier], folder), { cwd: folder, timeout: START_MS });
    return code === 0 ? null : stderr.trim() || `Couldn't start it: hive run ended with ${code}`;
  } catch (error) {
    // The hive that it started may still go on.
    return `Couldn't see whether it started: ${error.message}. Look for its card in Agents before you start it again.`;
  }
}

/** A tab of the head. The one that shows is the filled pill, with its count at its end. */
function pill(t, name, shows, count, click) {
  return h_flex().id(`tab-${name}`).flex_none().px(10).py(3).gap(6).items_center().rounded(6).cursor_pointer()
    .when(shows, (el) => el.bg(t.foreground).text_color(t.background))
    .when(!shows, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
    .on_click((_event, cx) => click(cx))
    .child(div().font_semibold().child(name))
    .when(count > 0, (el) => el.child(div().opacity(0.7).child(String(count))));
}

/** The four tabs, Agents, Block Chains, Issues and Dependencies, and the search box, which is for the list that shows. What is typed in it stays when another one is picked. Block Chains and Dependencies have no count, since they show as many issues as Issues does. */
function head(t, box, count, issues, search, clear, { tab, pick }) {
  return h_flex().h(40).flex_none().pl(besideLights()).pr(12).gap(10).items_center().border_b(1).border_color(t.border).text_size(12)
    .child(pill(t, "Agents", tab === "agents", count, (cx) => pick("agents", cx)))
    .child(pill(t, "Block Chains", tab === "chains", 0, (cx) => pick("chains", cx)))
    .child(pill(t, "Issues", tab === "issues", issues, (cx) => pick("issues", cx)))
    .child(pill(t, "Dependencies", tab === "deps", 0, (cx) => pick("deps", cx)))
    .child(h_flex().id("agents-search").flex_1().min_w(0).h(26).pr(3).gap(2).items_center().rounded(6).border_1().border_color(t.border)
      .on_key_down((event, cx) => {
        if (event.key !== "escape" || search === "") return;
        cx.stop_propagation();
        clear(cx);
      })
      .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground))
      .when(search !== "", (el) => el.child(div().id("agents-clear").flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Clear the search").on_click((_event, cx) => clear(cx)).child("×"))));
}

/** Where the head can start. With the sidebar hidden, the window's own buttons are over its left end. */
function besideLights() {
  const { platform, fullscreen } = window() ?? {};
  const covered = platform === "macos" && !fullscreen && find(layout(), "sidebar")?.hidden;
  return covered ? 76 / settings().zoom : 12;
}

/** `idWidth` is how wide the column of the cards' numbers is, as numberWidth gives it, so that each number shows whole and the titles line up, which give up room to it. It is 0, with no column, when no card has a number. `withSteps` whether there is room for the steps. `presses` has those of Stop, and `stop` is what a click on it does. */
function row(t, card, idWidth, withSteps, { presses, stop }) {
  const { id, title, folder, status, since, steps, at, cost, app, repo } = card;
  const text = lineOf(card);
  const tab = tabFor(card);
  const color = t[COLORS[status]];
  const { can, why } = stopOf(card, presses);
  return h_flex().id(`card-${folder}`).flex_none().w_full().min_h(36).px(10).py(4).gap(10).items_center().rounded(8).cursor_pointer().text_size(12)
    .when(tab?.shows === true, (el) => el.bg(t.selected)).when(tab?.shows !== true, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click(() => openCard(card))
    .when(idWidth > 0, (el) => el.child(div().id(`id-${folder}`).flex_none().w(idWidth).font_family(MONO).text_color(t.dim).child(id ?? "")))
    .child(v_flex().flex_1().min_w(0)
      .child(h_flex().w_full().gap(6).items_center()
        .when(Boolean(repo), (el) => el.child(tag(t, `repo-${folder}`, repo)))
        .child(div().id(`title-${folder}`).flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).tooltip(title).child(title)))
      .child(div().id(`text-${folder}`).max_h(30).overflow_hidden().text_size(11).line_height(1.35).text_color(t.muted).tooltip(text).child(text))
      .when(why !== null, (el) => el.child(div().text_size(11).line_height(1.35).text_color(t.ansi1).child(why))))
    .when(withSteps && steps.length > 0, (el) => el.child(h_flex().id(`steps-${folder}`).flex_none().gap(3).items_center().tooltip(stepsTip(steps, at))
      .children(stepBars(t, steps, at, color))))
    .child(v_flex().flex_none().w(58).gap(2).items_start()
      .child(div().w_full().truncate().font_semibold().text_color(color).child(status))
      // The box keeps a click from the row, also one on the dimmed button, such as the second of a double click.
      .when(status === "Working", (el) => el.child(div().id(`stop-box-${folder}`).on_click((_event, cx) => cx.stop_propagation())
        .child(small(t, `stop-${folder}`, "Stop", ...(can ? ["Stop it, as hive stop does", (_event, cx) => stop(card, cx)] : [])))))
      .when(app != null, (el) => el.child(div().id(`open-app-box-${folder}`).on_click((_event, cx) => cx.stop_propagation())
        .child(small(t, `open-app-${folder}`, "Open app", `Open ${app.name} in the browser, at ${app.url} on this Mac's tailnet address`, (_event, cx) => cx.open_url(app.url))))))
    .child(v_flex().flex_none().w(46).items_end().text_size(11).text_color(t.dim)
      .child(div().child(age(since)))
      .when(cost !== null, (el) => el.child(div().id(`cost-${folder}`).tooltip("What its steps have cost so far, as Claude Code works it out").child(money(cost)))));
}

/** What a click on a card does, as `shownAs` in answers.js gives it: one that asks something, or is stuck, shows in the Dashboard, and any other goes to its tab, or opens one in its folder. The Factories chart's cards do the same. */
export function openCard(card) {
  if (card.asks || card.status === "Stuck") openDashboard(card.folder);
  else goTo(card);
}

function money(dollars) {
  return `$${dollars.toFixed(dollars < 100 ? 2 : 0)}`;
}

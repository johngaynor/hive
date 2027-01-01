// The list of the cards of the repo you are in, those that need you first, each with
// its steps, the model of the step it is on, how it stands and since when. The section
// of issues-section.js shows it under its pill Agents. In the folder of a space with
// several repos, it has the cards of all of them, each with its repo's name. With ALL
// chosen in the space selector, it has those of every space, each with its space's name
// too. A click on a row opens nothing.
//
// A card that is running has Stop, which runs `hive stop` in its folder. What
// that says when it fails is under the card's line. Beside it is Follow, which
// goes to the view Terminal with a tab in front that runs `hive follow` in the
// card's folder, as openFollow in tabs.js finds or opens it. Why that failed is
// under the line too.
//
// A card whose step you have has Go to tab in place of both, since `hive stop` would
// refuse and no step runs that one could follow. It goes to the view Terminal with the
// tab in front that your session runs in, as goToTake in tabs.js finds it. When there
// is none, that is under the line.
//
// The line of a working card starts with a small beating bee for each subagent
// that its agent has open, up to 3.
//
// While hive runs a working card's tests, how far they are is a bar under its line,
// with what failed and the count, which its line then doesn't have. When several
// machines run parts of them, each has such a bar of its own part.
//
// Here too are the notes on cards that couldn't be read, which the tiles and the
// dialogs say as well. main.js reads the cards. This only draws them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec } from "herdr";
import { ALL } from "./all-spaces.js";
import { followOf, goToOf, stopOf } from "./answers.js";
import { beeIn } from "./bee.js";
import { COLORS, money, stepBars, stepsTip } from "./card-look.js";
import { found, lineOf } from "./find.js";
import { MONO, numberWidth } from "./issues.js";
import { repoTag, small, tag } from "./switch.js";
import { goToTake, openFollow } from "./tabs.js";
import { machineName, namesWidth, progressParts, shardTag } from "./tests.js";
import { pickV3View } from "./v3-view.js";
import { age } from "./watching.js";

/** How long `hive stop` gets. It gives up by itself after about 20 seconds, and says why, so this is well over that. */
const STOP_MS = 60_000;
/** Below this width there is no room for the steps. The line under a card's title names the one it is on. */
const NO_STEPS = 400;
/** How big each bee is that a working card's line starts with, one for each open subagent, and the most of them. */
const BEE = 16;
const MOST_BEES = 3;
/** The most machines that a card has a row for. A line says how many more run its tests. */
const MOST_PARTS = 8;

/** What `herdr-app check` draws, so that a mistake in a row fails it. */
const STEPS = ["plan", "build", "review", "pr"];
const stops = (key) => ({ key, command: ["node", "cli.ts", "stop"] });
export const CARDS = [
  { id: "LAB-131", title: "Sort the orders by date", name: "sort-the-orders", status: "Stuck", text: "build failed: There is no orders table.", at: 1, cost: 0.4, resume: { key: "r1", command: ["node", "cli.ts", "resume"] } },
  { id: "LAB-123", title: "Export orders as CSV", name: "export-orders", status: "Asking", text: "plan asks: Should the file have a header line?", at: 0, cost: null, model: "fable" },
  { id: null, title: "Add a --json flag", name: "add-a-json-flag", status: "Working", text: "build, running the tests: 143 of 185, 1 failed · 2 subagents", tests: { ended: 143, failed: 1, all: 185, about: false, line: "build, running the tests · 2 subagents" }, at: 1, cost: 12.345, model: "sonnet", subagents: 2, stop: stops("s1") },
  { id: "LAB-134", title: "Import the orders", name: "import-the-orders", status: "Working", text: "build, running the tests on mini: 41 of about 96", tests: { ended: 41, failed: 0, all: 96, about: true, line: "build, running the tests on mini" }, at: 1, cost: 3.6, stop: stops("s6") },
  { id: "LAB-135", title: "Archive old orders", name: "archive-old-orders", status: "Working", text: "review, running the tests on this Mac: 87 so far, none since 14:12", tests: { ended: 87, failed: 0, all: null, about: true, line: "review, running the tests on this Mac, none since 14:12" }, at: 2, cost: 5.1, stop: stops("s7") },
  { id: "LAB-136", title: "Refund the orders", name: "refund-the-orders", status: "Working", text: "build, running the tests in 3 shards, on mini-1, this Mac, ubuntu@rent-51549: 214 of 555, 1 failed", tests: { ended: 214, failed: 1, all: 555, about: false, line: "build, running the tests in 3 shards, on mini-1, this Mac, ubuntu@rent-51549" }, at: 1, cost: 2.7, stop: stops("s8") },
  { id: "LAB-132", title: "Count the orders", name: "count-the-orders", status: "Working", text: "plan", at: 0, cost: null, stop: stops("s2") },
  { id: "LAB-133", title: "Merge two orders", name: "merge-two-orders", status: "Working", text: "review, 3 subagents: Read for defects, Read for security, Read for tests", at: 2, cost: 4.2, subagents: 3, stop: stops("s3") },
  { id: "LAB-125", title: "Page through the orders", name: "page-through", status: "No PR", text: "ended after review, with no pull request", at: 4, cost: 3.1 },
  { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", at: 4, cost: 6.2, link: "https://github.com/acme/api/pull/31" },
  { id: "LAB-128", title: "Filter by customer", name: "filter-by-customer", status: "On PR", text: "waits for the checks on https://github.com/acme/api/pull/33", at: 4, cost: 8 },
  { id: "#12", title: "Fix the login link", name: "fix-the-login-link", status: "Finished", text: "merged, but its worktree is still there, since it has changes that aren't committed", at: 4, cost: 123.4 },
  { id: null, title: "gone", name: "gone", status: "Stuck", text: "Its factory can't be read.", steps: [], at: 0, cost: null },
  { id: "LAB-130", title: "Group the orders", name: "group-the-orders", status: "Stuck", text: "its worktree is on no branch, and needs to go back to card/group-the-orders", at: 4, cost: 2.2 },
  { id: null, title: "cut-off", name: "cut-off", status: "Stuck", text: "its start was cut off, and it has no run. Clear it away to start the card again", steps: [], at: 0, cost: null },
  { id: null, title: "Round the prices", name: "round-the-prices", status: "Working", text: "review, 1 of 3 subagents left: Read for tests", at: 2, cost: 2.5, subagents: 1, stop: stops("s4") },
  { id: null, title: "Compare the couriers", name: "compare-the-couriers", status: "Working", text: "plan, 5 subagents: Read the rates, Read the limits, Read the zones, Read the returns, Read the reviews", at: 0, cost: 1.8, subagents: 5, stop: stops("s5") },
  { id: "LAB-137", title: "Split an order", name: "split-an-order", status: "Working", text: "you have build, since 14:02", at: 1, cost: 1.2, pid: 4120, yours: true },
  { id: "LAB-138", title: "Price the orders", name: "price-the-orders", status: "Working", text: "you have build, since 13:48", at: 1, cost: 0.9, pid: 4123, yours: true },
].map((card) => ({ steps: STEPS, folder: `/code/api-worktrees/${card.name}`, since: 0, pid: null, model: "", link: null, resume: null, stop: null, follow: card.stop ? ["node", "cli.ts", "follow"] : null, yours: false, subagents: 0, tests: null, ...card }));
/** The machines that run the tests of LAB-136, as `machines` of tests.js has them. */
export const MACHINES = [
  { name: "this Mac", shard: "2/3", tests: { ended: 71, failed: 1, all: 185 } },
  { name: "mini-1", shard: "1/3", tests: { ended: 96, failed: 0, all: 185 } },
  { name: "ubuntu@rent-51549", shard: "3/3", tests: { ended: 47, failed: 0, all: 185 } },
].map((machine) => ({ state: "busy", checkout: "/code/api-worktrees/refund-the-orders", ...machine }));
/** One of them is being stopped, and one couldn't be. */
export const PRESSES = new Map([["s2", { pid: null }], ["s3", { pid: null, ended: 1, why: "The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill 41" }]]);
/** The tab of one of them is being opened, and that of one, which couldn't be stopped either, couldn't be. */
export const FOLLOWS = new Map([["count-the-orders", {}], ["merge-two-orders", { ended: 1, why: "Couldn't open a tab: the space is gone" }]].map(([name, press]) => [`/code/api-worktrees/${name}`, press]));
/** Herdr finds the session on one of them in no tab. */
export const GOES = new Map([["/code/api-worktrees/price-the-orders", { ended: 1, why: "Herdr finds no tab with your session. hive take runs as process 4123, in the terminal where you started it." }]]);

/** Runs hive stop for the card, unless `presses`, those of Stop that the section keeps, says that it was pressed already, since a click can come before the button is drawn as dimmed. */
export function stopCard(card, presses, cx) {
  if (!stopOf(card, presses).can) return;
  const { key, command: [file, ...args] } = card.stop;
  const press = { pid: card.pid };
  presses.set(key, press);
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

/** Goes to the tab that follows the card, in the view Terminal, with a new one in the Herdr space with the id `space`, which the card was read in, unless `follows`, the presses of Follow that the section keeps, says that this is under way already. When Herdr can't, the view stays. */
export function followCard(card, space, follows, cx) {
  if (followOf(card, follows).can) goToTab(card, () => openFollow(card, space), follows, cx);
}

/** The same for the tab with your session on the card, whose step you have, unless `goes`, the presses of Go to tab, says so. It opens none. */
export function goToCard(card, goes, cx) {
  if (goToOf(card, goes).can) goToTab(card, () => goToTake(card), goes, cx);
}

/** Notes a press in `presses`, by the card's folder, and has `go` go to a tab of the card, then shows the view Terminal. When `go` throws, the view stays, and the press says why. */
function goToTab(card, go, presses, cx) {
  const press = {};
  presses.set(card.folder, press);
  cx.notify();
  cx.spawn(async (cx) => {
    let why = null;
    try {
      await go();
      pickV3View("terminal");
    } catch (error) {
      why = error.message; // It starts with what Herdr couldn't do.
    }
    Object.assign(press, { ended: Date.now(), why });
    cx.notify();
  });
}

/**
 * What is under the head: the notes, if any, and the rows of those of `cards` that
 * `search` finds, which scroll, for a section `width` wide. `cards` are those of
 * `at`, which is as `listed` of all-spaces.js gives it, as `shownAs` has them. `view` is what `row` takes.
 */
export function cardsBody(t, at, cards, search, width, view) {
  const shown = found(cards, search);
  const note = noteOf(at) ?? (shown.length === 0 && cards.length > 0 ? "No card matches the search." : null);
  // Of all the cards, and not only those the search finds, so that the column holds still as you type.
  const idWidth = numberWidth(cards.map(({ id }) => id));
  const line = (color, text) => div().flex_none().px(16).py(8).text_size(12).text_color(color).child(text);
  return [
    ...(note === null ? [] : [line(at.problem ? t.ansi1 : t.muted, note)]),
    ...unreadRepos(at).map((text) => line(t.ansi1, text)),
    ...(at.elsewhere ? [line(t.muted, at.elsewhere)] : []),
    v_flex().id("agents").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar()
      .children(shown.map((card) => row(t, card, idWidth, width >= NO_STEPS, view))),
  ];
}

/** What is in place of the cards, or above them when they are from an earlier look. With a repo whose cards couldn't be read, or a space on another computer, it can't say that there are none. */
function noteOf(at) {
  return noCardsNote(at) ?? (at.cards.length === 0 && unreadRepos(at).length === 0 && !at.elsewhere ?"No cards yet. Start one with hive run." : null);
}

/** A line for each repo of the space whose cards, or what else `what` names, are missing, with its name and why, to have over those of the others. Just after an update of the panel, there can still be no `unread`. */
export function unreadRepos({ unread }, what = "cards") {
  return (unread ?? []).map(({ name, why }) => `Couldn't read the ${what} of ${name}: ${why}`);
}

/** What unreadNote says where the cards or the routines show. A space with several repos has those of all of them, so there it is null unless they couldn't be read. So it is with ALL chosen, once anything was read, as `listed` of all-spaces.js has it. */
export function noCardsNote(at) {
  if (at.all) return unreadNote({ repo: at.read ? ALL.id : undefined, problem: at.problem });
  return !at.problem && at.repos?.length > 0 ? null : unreadNote(at);
}

/** What is said when the cards couldn't be read, or there is no repo to read them of, or null. That is why the space can't be used, when its folder is that of a space with several repos or none. */
export function unreadNote({ repo, problem, noRepo }) {
  if (problem) return `Couldn't read the cards: ${problem}`;
  if (repo === undefined) return "Looking for cards.";
  if (repo === null) return noRepo ?? "Open a terminal in a repo to see its cards.";
  return null;
}

/** `idWidth` is how wide the column of the cards' numbers is, as numberWidth gives it, so that each number shows whole and the titles line up, which give up room to it. It is 0, with no column, when no card has a number. `withSteps` whether there is room for the steps. `presses` has those of Stop, and `stop` is what a click on it does, as `follows` and `follow` are for Follow, and `goes` and `goTo` for Go to tab. `machines` are those of tests.js, with the runs of any card. */
function row(t, card, idWidth, withSteps, { presses, follows, goes, machines, stop, follow, goTo }) {
  const { id, title, folder, status, since, steps, at, cost, repo, spaceName, tests = null } = card; // Just after an update of the panel, a card can still have no tests.
  const text = lineOf(card);
  const line = tests === null ? text : lineOf({ ...card, text: tests.line });
  const color = t[COLORS[status]];
  const toStop = stopOf(card, presses);
  const toFollow = followOf(card, follows);
  const toGo = goToOf(card, goes);
  const whys = [toStop.why, toFollow.why, toGo.why].filter((why) => why !== null);
  const buttons = card.yours
    ? [small(t, `go-to-${folder}`, "Go to tab", ...(toGo.can ? ["Show the tab that your session runs in", (_event, cx) => goTo(card, cx)] : []))]
    : [
      small(t, `stop-${folder}`, "Stop", ...(toStop.can ? ["Stop it, as hive stop does", (_event, cx) => stop(card, cx)] : [])),
      small(t, `follow-${folder}`, "Follow", ...(toFollow.can ? ["Watch what it is doing, as hive follow does", (_event, cx) => follow(card, cx)] : [])),
    ];
  const bees = status === "Working" ? Math.min(card.subagents ?? 0, MOST_BEES) : 0; // Just after an update of the panel, a card can still have no number.
  return h_flex().id(`card-${folder}`).flex_none().w_full().min_h(36).px(10).py(4).gap(10).items_center().rounded(8).text_size(12)
    .when(idWidth > 0, (el) => el.child(div().id(`id-${folder}`).flex_none().w(idWidth).font_family(MONO).text_color(t.dim).child(id ?? "")))
    .child(v_flex().flex_1().min_w(0)
      .child(h_flex().w_full().gap(6).items_center()
        .when(Boolean(spaceName), (el) => el.child(repoTag(t, `space-${folder}`, spaceName)))
        .when(Boolean(repo), (el) => el.child(tag(t, `repo-${folder}`, repo)))
        .child(div().id(`title-${folder}`).flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).tooltip(title).child(title)))
      .child(h_flex().w_full().gap(6).items_start()
        .when(bees > 0, (el) => el.child(h_flex().flex_none().gap(2).children(Array.from({ length: bees }, () => beeIn("bee-beat.gif", BEE).relative().flex_none()))))
        .child(div().id(`text-${folder}`).flex_1().min_w(0).max_h(30).overflow_hidden().text_size(11).line_height(1.35).text_color(t.muted).tooltip(text).child(line)))
      .when(tests !== null, (el) => el.child(testsOf(t, folder, tests, machines)))
      .children(whys.map((why) => div().text_size(11).line_height(1.35).text_color(t.ansi1).child(why))))
    .when(withSteps && steps.length > 0, (el) => el.child(h_flex().id(`steps-${folder}`).flex_none().gap(3).items_center().tooltip(stepsTip(steps, at))
      .children(stepBars(t, steps, at, color))))
    .child(v_flex().flex_none().w(104).gap(2).items_start()
      .child(div().w_full().truncate().font_semibold().text_color(color).child(status))
      .when(status === "Working", (el) => el.child(h_flex().id(`stop-box-${folder}`).gap(4).on_click((_event, cx) => cx.stop_propagation()).children(buttons))))
    .child(v_flex().flex_none().w(46).items_end().text_size(11).text_color(t.dim)
      .child(div().child(age(since)))
      .when(cost !== null, (el) => el.child(div().id(`cost-${folder}`).tooltip("What its steps have cost so far, as Claude Code works it out").child(money(cost)))));
}

/** How far the tests of the card in `folder` are: a row for each of `machines` that runs a part of them, when several do, or else one row of `tests`, the count of all the parts together, as cards.ts gives it. */
function testsOf(t, folder, tests, machines) {
  const parts = machines.filter(({ state, checkout }) => state === "busy" && checkout === folder);
  return parts.length < 2 ? testsRow(t, `tests-${folder}`, `tests-bar-${folder}`, tests) : partRows(t, `tests-${folder}`, parts);
}

/** A row for each of the machines in `parts`, by the number of its shard, after those of no shard, such as a pinned area, and how many more there are than the most that show. The tags share a column, as do the names, so that the bars start in line. */
function partRows(t, id, parts) {
  const sorted = [...parts].sort((a, b) => shardNumber(a) - shardNumber(b));
  const shown = sorted.slice(0, MOST_PARTS);
  // What a tag has around its characters, and what each of those takes, and at least the room that the tile Test runs keeps for one.
  const tagWidth = Math.max(32, ...shown.map(({ shard = "" }) => 14 + 6 * shard.length));
  const nameWidth = namesWidth(shown.map(({ name }) => name));
  return v_flex().id(id).w_full().gap(2)
    .children(shown.map(({ name, shard = "", tests, about = false }, i) => testsRow(t, `${id}-${i}`, `${id}-${i}-bar`, tests && { ...tests, about }, [
      h_flex().flex_none().w(tagWidth).children([shardTag(t, `${id}-${i}-shard`, shard)].filter((tag) => tag !== null)),
      machineName(t, `${id}-${i}-name`, name, nameWidth),
    ])))
    .when(sorted.length > shown.length, (el) => el.child(div().text_size(11).text_color(t.muted).child(`and ${sorted.length - shown.length} more`)));
}

/** The number of a machine's shard, such as 2 for 2/12, or 0 for a run that is no shard. */
const shardNumber = ({ shard = "" }) => Number(shard.split("/")[0]);

/** A row of how far `tests` are, after what is in `before`: the bar, what failed and the count, which has a ~ before an estimated total. With none ended and no total known, or with null for `tests`, it has no count. What doesn't fit wraps. */
function testsRow(t, id, barId, tests, before = []) {
  const { ended, all, about } = tests ?? { ended: 0, all: null };
  const count = all !== null ? `${ended}/${about ? "~" : ""}${all}` : ended === 0 ? "" : String(ended);
  const { bar, failed, count: counted } = progressParts(t, barId, tests, count);
  return h_flex().id(id).w_full().flex_wrap().gap_x(8).items_center().text_size(11).children([...before, bar, ...(failed === null ? [] : [failed]), counted]);
}

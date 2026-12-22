// The Issues tab of the Agents section: the open issues of the Linear team that
// the space you are in has, by status, with the sub-issues under their parents.
// Both tabs list only the space's own issues: those with the label of the repo's
// space, Space/<name>, and those with no Space label. One with another space's
// label is left out, unless the label can't be told, as with no repo, and the
// count is of those listed. Its blockers still come from the team's whole list,
// so an issue that another space's issue blocks stays blocked, and in Block
// Chains that issue shows over it, only there, with a tag that names its space.
// While the space's label can be told, one with no Space label has a tag, no
// space, in both tabs, since the watch won't start it from Todo until it has the
// space's label, which pointing at the tag names. hive puts it on no issue.
// One that has a card in the repo is marked. A click on one opens it in Linear.
// The Block Chains tab has the same issues in four sections: at the top those that
// are ready to start, then the blocked ones, each under what blocks it, then the
// unblocked ones, and last, dulled, those with sub-issues, which hive never builds.
// One that is ready to start is an unblocked one in the backlog with no card, and
// is with the unblocked ones too. An unblocked one that blocks others is also with
// the blocked ones.
// The Dependencies tab has the same issues as small cards, each with its
// identifier and status, in columns by how many steps they wait for, as graph.js
// places them, with another space's issue that blocks one of them, and those with
// no relations at all in rows below. One that has a card in the repo with steps
// has a rectangle for each step under its status, as its row in the Agents tab
// has. A parent, which has sub-issues that hive builds in its place, says how many
// of them are done where its status would be, and has a rectangle for each of them
// in place of the steps. A line in the dim colour, behind the cards, joins each
// blocker to what it blocks. Pointing at a card shows its title, and the step its
// card is on, or a parent's status and how far its sub-issues are, and a click
// opens it in Linear.
//
// Each row of Ready to start has Start at its end, which agents.js runs. The row
// says under its title that the issue is starting, or why it couldn't be started.
// The section's heading has Start all, which starts each issue that shows there.
//
// issues.ts reads them, with hive's own code, as load.ts does for load.js. It is
// one read for all three tabs. They are read whichever tab shows, since Issues always
// has their count: when the panel starts, every minute, which agents.js times,
// and when you go to a space with another team, or set another one in the
// settings. A click on any of the three reads them too. Nothing is read while the
// window can't be seen, or for a space with no team. This also keeps each
// space's team.
//
// In the folder of a space with several repos, the issues are those of every team
// that a repo of the space names in its hive.yaml, in one list, and only when none
// names one, those of the team set in the settings. Each row of Issues and Block
// Chains then has the name of its issue's repo, by its label Repo/<name>, as a Tag.
// While the team of one of the repos can't be told, nothing is read, since an issue
// that one of its issues blocks would pass for one that can start. The tabs then say
// which repo and why, and keep what was last read in that folder, until the issues
// of another space are read.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, setShared, shared, spaces, window } from "herdr";
import { COLORS, smallBar, stepBars, stepsTip } from "./agents.js";
import { foundIssues } from "./find.js";
import { graphOf, subIssueCounts, subIssueKinds } from "./graph.js";
import { chainsOf, groupsOf, ownIssues, repoNameOf } from "./groups.js";
import { seen } from "./seen.js";
import { startOf } from "./starting.js";
import { small, tag } from "./switch.js";
import { issuesNote, noMatch, teamOf, teamsOf, withTeam } from "./teams.js";

/** What Herdr keeps of the teams: the key of each space's, by the space's id. */
const TEAMS = "hive-teams";

export const activeSpace = () => spaces().find((space) => space.active);

/**
 * How long a read of Linear gets, in ms, with all the pages of a list. The script's own limits are 30 seconds for
 * the keychain and 30 for Linear, one after the other, for each page. So when the first page can't be had, it gets
 * to say why before this stops it.
 */
export const READ_MS = 90_000;
/** How much further in a sub-issue starts than its parent, and a blocked issue than its blocker. */
const INDENT = 20;
/** The font of the numbers, whose every letter is 0.6 of its size wide, so that their column can be just as wide as the longest needs. */
export const MONO = "JetBrains Mono";
/** How wide a letter of a number is, in the 12 pixels of a row's text. */
const LETTER = 0.6 * 12;

/** How wide the column of numbers is that shows each of `identifiers` whole, or 0 when none of them is a number. A null is a card with no number. Every row of a list gets the same, so that the numbers line up. The 2 pixels are slack for rounding. */
export function numberWidth(identifiers) {
  const longest = Math.max(0, ...identifiers.map((identifier) => identifier?.length ?? 0));
  return longest === 0 ? 0 : Math.ceil(longest * LETTER) + 2;
}

/** The key of the team of the space with the id `id`, or null. */
export function teamFor(id) {
  return teamOf(shared(TEAMS), id);
}

/** What cards.ts gives of the space you are in as `across`, when that is the folder of a space with several repos, or null. Just after you go to another space, what was read is still of the one before. */
function acrossHere() {
  const { space, across = null } = seen();
  return space === activeSpace()?.id ? across : null;
}

/** The keys of the teams whose issues are listed in the space you are in. */
function teamsHere() {
  return teamsOf(acrossHere(), teamFor(activeSpace()?.id));
}

/** The repos of the space you are in whose team can't be told, each with why, when it has several. */
function unreadHere() {
  return acrossHere()?.unread ?? []; // Just after an update of the panel, there can still be none.
}

/** Has the space with the id `id` keep `key` for its team, or none with null. It is the id of the space that was asked about, whichever one is active now. */
export function setTeam(key, id) {
  if (id !== undefined) setShared(TEAMS, withTeam(shared(TEAMS), id, key));
}

/** The issues that `herdr-app check` draws. i2 is the only one with sub-issues, which are one that is done, i1 in progress, i3 not started, a cancelled one and a trashed one, and it blocks i1, which blocks i3, as i4 does too. What blocks i4 isn't in the list, so i4 is unblocked. It is the first that blocks i3, so it is the head of a chain. i5, i6 and i7 are ready to start: i6 is starting, and i7 couldn't be started. All but i8 are the space's own, api's: i6 and i7 have no label of a space, so each has the tag no space. i8 is of the space web, and blocks i9, so Block Chains shows it over i9 with its space's tag. */
const ISSUES = [
  { id: "i9", identifier: "LAB-1240", title: "Email the receipts", state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: ["Space/api"], blockers: [{ id: "i8" }] },
  { id: "i8", identifier: "LAB-1239", title: "Send mail from the shop", state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: ["Space/web"], blockers: [] },
  { id: "i7", identifier: "LAB-1238", title: "Round the prices", state: { name: "Backlog", type: "backlog", position: 0 }, parent: null, labels: [], blockers: [] },
  { id: "i6", identifier: "LAB-1237", title: "Count the orders", state: { name: "Backlog", type: "backlog", position: 0 }, parent: null, labels: ["Area/orders"], blockers: [] },
  { id: "i5", identifier: "LAB-1236", title: "Show the orders of a customer", state: { name: "Backlog", type: "backlog", position: 0 }, parent: null, labels: ["Space/api"], blockers: [] },
  { id: "i4", identifier: "LAB-1235", title: "The login link is broken", state: { name: "Triage", type: "triage", position: 0 }, parent: null, labels: ["Space/api", "Bug"], blockers: [{ id: "closed" }] },
  { id: "i3", identifier: "LAB-1234", title: "Export orders as CSV", state: { name: "Backlog", type: "backlog", position: 0 }, parent: { id: "i2" }, labels: ["Space/api"], blockers: [{ id: "i4" }, { id: "i1" }] },
  { id: "i1", identifier: "LAB-131", title: "Sort the orders by date", state: { name: "In Progress", type: "started", position: 1.5 }, parent: { id: "i2" }, labels: ["Space/api"], blockers: [{ id: "i2" }] },
  { id: "i2", identifier: "LAB-130", title: "A title that is so long that it can't fit on one row of the panel, however wide that is", state: { name: "Todo", type: "unstarted", position: 1 }, parent: null, labels: ["Space/api"], blockers: [], subIssues: [{ type: "completed", trashed: false }, { type: "started", trashed: false }, { type: "backlog", trashed: false }, { type: "canceled", trashed: false }, { type: "backlog", trashed: true }] },
].map((issue) => ({ url: `https://linear.app/acme/issue/${issue.identifier}`, subIssues: [], ...issue }));
/** A team's issues as they were read, in the space api, and the same when a later read failed. */
export const READ = { teams: ["LAB"], list: ownIssues(ISSUES, "Space/api"), all: ISSUES, label: "Space/api", repos: null, problem: null };
const STALE = { ...READ, problem: "Couldn't reach Linear. Check your connection, and try again." };
const SAMPLE_PRESSES = { "LAB-1237": {}, "LAB-1238": { ended: 1, why: "LAB-1238 Round the prices is blocked, so hive doesn't start it yet. It waits for:\n- OPS-7 Agree on the rounding, https://linear.app/acme/issue/OPS-7" } };
/** How the starts of those issues stand, as `chainsBody` takes them. */
export const SAMPLE_STARTS = { cant: null, of: (identifier) => startOf(SAMPLE_PRESSES[identifier], 2), start() {} };
/**
 * What `herdr-app check` draws, so that a mistake in any of the states fails it: the tab, the issues, and the search.
 * Herdr's check gives all the samples together little time, so only what the tabs draw differently is here for each of
 * them: all the issues, a search that finds a sub-issue without its parent and its blockers, and one that finds only the
 * issue that is starting, which dims Start all.
 */
export const SAMPLES = [
  ["issues", STALE, ""],
  ["chains", STALE, ""],
  ["issues", READ, "csv"],
  ["chains", READ, "csv"],
  ["chains", READ, "count the orders"],
  ["issues", STALE, "no such issue"],
  ["chains", { ...READ, list: [] }, ""],
  ["issues", { ...READ, list: null }, ""],
  ["chains", { ...READ, list: null, problem: "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear." }, ""],
  ["issues", { teams: [], list: null, problem: null }, ""],
  ["deps", READ, ""],
  ["deps", READ, "csv"],
  ["deps", STALE, ""],
  ["deps", { ...READ, list: [] }, ""],
];
/** The same issues in the folder of a space with several repos, of two teams: i7, which couldn't be started, has no repo, i9 the name of none of them, and the others one of the two. */
const ACROSS = ISSUES.map((issue, i) => ({ ...issue, labels: [...issue.labels, ...({ i7: [], i9: ["Repo/docs"] }[issue.id] ?? [["Repo/web", "Repo/orders-api"][i % 2]])] }));
const READ_ACROSS = { ...READ, teams: ["LAB", "WEB"], list: ownIssues(ACROSS, READ.label), all: ACROSS, repos: [{ name: "orders", links: ["orders", "orders-api"] }, { name: "web", links: ["web"] }] };
/** What `herdr-app check` draws of such a space, as SAMPLES has it. */
export const ACROSS_SAMPLES = [
  ["issues", READ_ACROSS, ""],
  ["chains", { ...READ_ACROSS, problem: `WEB: ${STALE.problem}` }, ""],
  ["issues", { ...READ_ACROSS, list: [] }, ""],
  ["issues", { ...READ_ACROSS, teams: ["LAB"], list: null, unread: [{ name: "web", why: "hive.yaml can't be used, since it isn't YAML." }, { name: "docs", why: "fatal: not a git repository" }] }, ""],
];

export class Issues {
  /** The keys of the teams that `list` and `problem` are of, as one text, and the open issues read, or null before the first. */
  of = null;
  /** The folder of the space with several repos that they were read in, or null when it was elsewhere. */
  folder = null;
  list = null;
  problem = null;
  busy = false;

  /** Whether what was read is of the teams of the space you are in. While the team of one of its repos can't be told, its teams aren't all known, so it goes by the space's folder. */
  mine() {
    if (this.of === null) return false;
    if (unreadHere().length > 0) return this.folder === acrossHere().folder;
    const teams = teamsHere();
    return teams.length > 0 && teams.join(" ") === this.of;
  }

  /**
   * What the tabs show now: the issues that are the space's own, by its label, `label`, as `list`, and all that were
   * read, as `all`. With `label` null, `list` has all of them. Nothing of other teams shows, and what was read of these
   * stays up while they are read again. `repos` has the space's repos, by which each row names its own, in the folder of
   * a space with several, and is null elsewhere. `unread` has those of them whose team can't be told, each with why.
   */
  state(label) {
    const mine = this.mine();
    const all = mine ? this.list : null;
    return { teams: teamsHere(), list: all && ownIssues(all, label), all, label, repos: acrossHere()?.repos ?? null, problem: mine ? this.problem : null, unread: unreadHere() };
  }

  /** Reads the issues again, as either tab is clicked, and every minute whichever tab shows, but not while a repo's team can't be told. */
  open(cx) {
    if (!checking() && !this.busy && unreadHere().length === 0 && teamsHere().length > 0) this.read(cx);
  }

  /** Reads them when the space has teams that aren't those they are of, as at the start, when they are of none. It is called while drawing. */
  follow(cx) {
    if (teamsHere().join(" ") !== this.of) this.open(cx);
  }

  read(cx) {
    if (window()?.visible === false) return;
    const teams = teamsHere();
    const key = teams.join(" ");
    if (this.of !== key) [this.of, this.list, this.problem] = [key, null, null];
    this.folder = acrossHere()?.folder ?? null;
    this.busy = true;
    cx.spawn(async (cx) => {
      let list = null;
      let problem = null;
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/issues.ts`, ...teams], { timeout: READ_MS });
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        list = JSON.parse(stdout).issues;
      } catch (error) {
        problem = error.message;
      }
      this.busy = false;
      if (!this.mine()) {
        // You have gone to another space meanwhile, or its teams have changed. Nothing is of these teams any more, so that coming back reads them again. The draw after this reads the others'.
        [this.of, this.folder, this.list, this.problem] = [null, null, null, null];
        return cx.notify();
      }
      // What was read before still shows when this read failed.
      [this.list, this.problem] = problem === null ? [list, null] : [this.list, problem];
      cx.notify();
    });
  }
}

/** The Issues tab, by status. `cards` are the repo's. */
export function body(t, state, search, cards) {
  return found(t, state, search, "issues", (shown, _all, label) => groupsOf(shown, cards, label));
}

/** The Block Chains tab, with the issues that are ready to start, the blocked ones, each under its blocker, the unblocked ones, and those with sub-issues. `cards` are the repo's. `starts` is for Start and Start all: why nothing can be started, or null, as `cant`, how the start `of` an issue stands by its identifier, as startOf in starting.js gives it, and what a click does with the identifiers of the issues to start, as `start`. */
export function chainsBody(t, state, search, cards, starts) {
  return found(t, state, search, "chains", (shown, all, label) => chainsOf(shown, all, cards, label), starts);
}

/**
 * The Dependencies tab: the space's own issues, and another space's that blocks one of them, as small cards in columns
 * by how many steps they wait, as graphOf in graph.js places them, with those that have no relations in rows under
 * the graph. `width` is the panel's, which those rows wrap to. `lit` has the id of the issue that the pointer is on, or
 * null, as `id`, and what the pointer coming onto a card and leaving it do with the card's id, as `enter` and `leave`.
 * That card, its lines, the cards at their other ends and the cards of its sub-issues are in the accent colour.
 */
export function dependenciesBody(t, state, search, cards, _starts, width, lit = { id: null, enter() {}, leave() {} }) {
  const { shown, el } = noted(t, state, search);
  const graph = graphOf(shown, state.all ?? [], state.label ?? null, width - 12);
  const litLinks = new Set(graph.links.filter(({ from, to }) => lit.id !== null && (from === lit.id || to === lit.id)));
  const litCards = new Set([...litLinks].flatMap(({ from, to }) => [from, to]));
  const showing = [...graph.cards, ...graph.free].map(({ issue }) => issue);
  if (showing.some(({ id }) => id === lit.id)) {
    litCards.add(lit.id);
    for (const { id, parent } of showing) if (parent?.id === lit.id) litCards.add(id);
  }
  // The repo's card of each issue, by its identifier, as cardedBy in groups.js tells it. One with no number is of no issue.
  const byIdentifier = new Map(cards.filter(({ id }) => id != null).map((one) => [one.id, one]));
  const card = (one) => depCard(t, one, byIdentifier.get(one.issue.identifier) ?? null, litCards.has(one.issue.id), lit);
  const heading = (text, { left, width: wide }, top) => div().absolute().left(left).top(top).w(wide).text_size(11).font_semibold().text_color(t.muted).truncate().child(text);
  return el.child(div().id("deps").flex_1().min_h(0).w_full().p(6).overflow_scroll()
    .child(div().relative().flex_none().w(graph.width).h(graph.height)
      .children(graph.links.map((link) => connector(t, link, graph, litLinks.has(link))))
      .children(graph.columns.map((column) => heading(column.heading, column, column.top)))
      .children(graph.cards.map(card))
      .when(graph.free.length > 0, (el) => el.child(heading("No relations", graph.free[0], graph.freeTop)))
      .children(graph.free.map(card))));
}

/** The line from a blocker to what it blocks, in the Dependencies tab, as graphOf works it out: its boxes, and the square at its end, in the dim colour, or the accent colour when it is `lit`. They are in one element as big as the `graph`, under the cards, so that the relation has one id. */
function connector(t, { from, to, segments, end }, graph, lit) {
  const box = ({ left, top, width, height }) => div().absolute().left(left).top(top).w(width).h(height).bg(lit ? t.accent : t.dim);
  return div().id(`link-${from}-${to}`).absolute().left(0).top(0).w(graph.width).h(graph.height)
    .children([...segments.map(box), box({ ...end, width: END, height: END })]);
}

/** How big the square is at the blocked end of a line, as graphOf has it. */
const END = 6;

/** The colour of a parent's bar for a sub-issue, by how far that is, as subIssueKinds in graph.js has it. */
const KIND_COLORS = { done: "dim", inProgress: "working", notStarted: "border" };

/** The row of small rectangles under a card's status in the Dependencies tab, cut off at the card's edge when they don't fit. */
function barRow(id, bars) {
  return h_flex().id(id).flex_none().w_full().min_w(0).mt(4).gap(3).items_center().overflow_hidden().children(bars);
}

/**
 * A card of the Dependencies tab, at its place: the issue's identifier, and its status under it, with its border and
 * identifier in the accent colour when it is `lit`. When the issue has a card of the repo, `card`, with steps, a
 * rectangle for each of them is under the status, as in the card's row of the Agents tab, cut off at the edge when
 * they don't fit. Pointing at it shows its title, the step that card is on, and names the space of another space's
 * issue, and makes it the issue that `pointed`, as dependenciesBody has it, lights. A click opens it in Linear.
 *
 * A parent, as subIssueCounts in graph.js tells it, has how many of its sub-issues are done in place of its status, and
 * a rectangle for each of them that counts in place of the steps, also when it has a card, since hive builds its
 * sub-issues and not the issue itself. Pointing at it shows its status and all the counts in place of the step.
 */
function depCard(t, { issue, space, left, top, width, height }, card, lit, pointed) {
  const { id, identifier, title, url, state } = issue;
  const counts = subIssueCounts(issue);
  const steps = counts === null ? (card?.steps ?? []) : [];
  const lines = [title];
  if (counts !== null) lines.push(state.name, `hive builds its sub-issues, not this issue: ${counts.done} done, ${counts.inProgress} in progress, ${counts.notStarted} not started`);
  if (steps.length > 0) lines.push(stepsTip(steps, card.at));
  if (space !== null) lines.push(`Of the space ${space}, not this one`);
  const tip = lines.join("\n");
  return v_flex().id(`dep-${id}`).absolute().left(left).top(top).w(width).h(height).px(10).justify_center().rounded(6).border_1().border_color(lit ? t.accent : t.border).bg(t.surface).cursor_pointer().text_size(12)
    .tooltip(tip)
    .on_click((_event, cx) => cx.open_url(url))
    .on_hover((hovered, cx) => {
      if (hovered) pointed.enter(id);
      else pointed.leave(id);
      cx.notify();
    })
    .child(div().truncate().font_family(MONO).text_color(lit ? t.accent : t.foreground).child(identifier))
    .child(div().truncate().text_size(11).text_color(t.muted).child(counts === null ? state.name : `${counts.done}/${counts.total} sub-issues`))
    .when(counts !== null, (el) => el.child(barRow(`dep-subs-${id}`, subIssueKinds(issue).map((kind) => smallBar(t[KIND_COLORS[kind]])))))
    .when(steps.length > 0, (el) => el.child(barRow(`dep-steps-${id}`, stepBars(t, steps, card.at, t[COLORS[card.status]]))));
}

/** What the search finds of the space's own issues, as `shown`, and an element with the note above them, when there is one, and the line that the search found none, which is for the tab to add its list to. */
function noted(t, { teams, list, problem, unread = [] }, search) {
  const count = list === null ? null : list.length;
  const shown = foundIssues(list ?? [], search);
  const note = issuesNote({ teams, count, problem, unread });
  const none = noMatch({ count, found: shown.length });
  const el = v_flex().flex_1().min_h(0).w_full()
    .when(note !== null, (el) => el.child(line(note, problem || unread.length > 0 ? t.ansi1 : t.muted)))
    .when(none !== null, (el) => el.child(line(none, t.muted)));
  return { shown, el };
}

/** What the search finds of the space's own issues, in the element `id`, or why there is nothing to show. `grouped` gives the named groups of what it finds, from that, the team's whole list, from which blockers come, and the space's label, or null when that can't be told. Only Block Chains has `starts`. */
function found(t, state, search, id, grouped, starts) {
  const { shown, el } = noted(t, state, search);
  const groups = grouped(shown, state.all ?? [], state.label ?? null);
  // One width for the numbers of every row in the list, also those of another space's blockers, so that they line up.
  const width = numberWidth(groups.flatMap(({ rows }) => rows.map(({ issue }) => issue.identifier)));
  return el.child(v_flex().id(id).flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar().children(groups.flatMap((one) => group(t, one, width, starts, state.repos ?? null))));
}

/** A group's name as a heading, and its rows, whose numbers are in a column `width` wide, and which name their repos when there are `repos`. Only a section of Block Chains can be `dulled`. The heading of Ready to start, whose rows are all `ready`, has Start all at its end. */
function group(t, { name, dulled = false, rows }, width, starts, repos) {
  return [
    h_flex().flex_none().w_full().px(10).pt(8).pb(2).gap(10).items_center().text_size(11)
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.muted).child(name))
      .when(rows[0].ready === true, (el) => el.child(startAll(t, rows.map(({ issue }) => issue.identifier), starts))),
    ...rows.map((one) => row(t, one, width, dulled, starts, repos)),
  ];
}

/** Start all, which starts the issues of the section's rows, dimmed while they are all starting, or with why none can be. */
function startAll(t, identifiers, { cant, of, start }) {
  const starting = identifiers.every((identifier) => of(identifier).starting);
  const does = starting ? [] : cant !== null ? [cant] : ["Start each issue that shows here, one after the other", (_event, cx) => start(identifiers, cx)];
  return div().flex_none().text_size(12).child(small(t, "start-all", "Start all", ...does));
}

function line(text, color) {
  return div().flex_none().px(16).py(8).text_size(12).text_color(color).child(text);
}

/** An issue's row, with its number whole in a column `width` wide, which the title gives up room to. `blockers` are the listed issues that block it, which only the rows of Block Chains have. One that is `dulled` has all its words in the muted colour, other than its card's mark. A `head` is an unblocked issue in Blocked, over those it blocks: its title is semi-bold. A `ready` one is in Ready to start, and has a Start of its own. The elements of both have ids of their own, since the issue has a row in Unblocked too. One with a `space` is of that other space, and in Blocked only as a blocker: a tag says which. One with a `noSpace`, the space's label, has no label of a space, so the watch won't start it from Todo: a tag says so, and names that label. In the folder of a space with several repos, which `repos` are, each has the name of its own as a Tag, or `no repo` in the colour of a warning, since hive then can't tell where to start it. What another space's issue is labelled with is a repo of that space, so it shows as it is. */
function row(t, { issue, depth, hasCard, blockers = [], head = false, ready = false, space = null, noSpace = null }, width, dulled, starts, repos) {
  const { id, identifier, title, url, state } = issue;
  const repo = repos === null ? null : repoNameOf(issue, space === null ? repos : []);
  const { starting, why } = ready ? starts.of(identifier) : { starting: false, why: null };
  const names = blockers.map((blocker) => blocker.identifier);
  const key = ready ? `ready-${id}` : head ? `head-${id}` : id;
  return h_flex().id(`issue-${key}`).flex_none().w_full().min_h(36).pl(10 + depth * INDENT).pr(10).py(4).gap(10).items_center().rounded(8).cursor_pointer().text_size(12)
    .hover((s) => s.bg(t.hover))
    .on_click((_event, cx) => cx.open_url(url))
    .child(div().id(`issue-id-${key}`).flex_none().w(width).font_family(MONO).text_color(dulled ? t.muted : t.dim).child(identifier))
    .child(v_flex().flex_1().min_w(0)
      .child(div().id(`issue-title-${key}`).truncate().text_size(13).when(head, (el) => el.font_semibold()).text_color(dulled ? t.muted : t.foreground).tooltip(title).child(title))
      .when(starting, (el) => el.child(div().text_size(11).line_height(1.35).text_color(t.working).child("Starting…")))
      .when(why !== null, (el) => el.child(div().text_size(11).line_height(1.35).text_color(t.ansi1).child(why))))
    .when(names.length > 0, (el) => el.child(div().id(`issue-blockers-${key}`).flex_none().text_color(t.muted).tooltip(`Blocked by ${names.join(" and ")}`).child(`by ${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`)))
    .when(space !== null, (el) => el.child(div().id(`issue-space-${key}`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.muted).tooltip(`Of the space ${space}, not this one`).child(space)))
    .when(repos !== null, (el) => el.child(tag(t, `issue-repo-${key}`, repo ?? "no repo", repo === null ? t.blocked : t.muted)))
    .when(noSpace !== null, (el) => el.child(div().id(`issue-no-space-${key}`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.muted).tooltip(`The watch won't start it from Todo until it has the label ${noSpace}`).child("no space")))
    .when(hasCard, (el) => el.child(div().id(`issue-card-${key}`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.working).tooltip("It has a card in this repo already").child("card")))
    .child(div().flex_none().w(84).truncate().text_color(t.muted).child(state.name))
    .when(ready, (el) => el.child(startButton(t, identifier, starting, starts)));
}

/** Start, dimmed while the issue is starting, or with why it can't be. The box keeps a click from the row, also one on the dimmed button, such as the second of a double click. */
function startButton(t, identifier, starting, { cant, start }) {
  const does = starting ? [] : cant !== null ? [cant] : ["Start its card, as hive run does", (_event, cx) => start([identifier], cx)];
  return div().id(`start-box-${identifier}`).flex_none().on_click((_event, cx) => cx.stop_propagation())
    .child(small(t, `start-${identifier}`, "Start", ...does));
}

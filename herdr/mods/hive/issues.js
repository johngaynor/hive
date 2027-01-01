// The two lists of issues of the section that issues-section.js draws, with a pill for
// each and a search box for both.
//
// Issues has the open issues of the Linear team that
// the space you are in has, by status, with the sub-issues under their parents.
// It lists only the space's own issues: those with the label of the repo's
// space, Space/<name>, and those with no Space label. One with another space's
// label is left out, unless the label can't be told, as with no repo, and the
// count is of those listed. While the space's label can be told, one with no
// Space label has a tag, no space, since the watch won't start it from Todo
// until it has the space's label, which pointing at the tag names. hive puts it
// on no issue. One that has a card in the repo is marked. A click on one opens
// it in Linear.
// Dependencies has the same issues as small cards, each with its
// identifier and status, in columns by how many steps they wait for, as graph.js
// places them, with another space's issue that blocks one of them, and those with
// no relations at all in rows below. One that has a card in the repo with steps
// has a rectangle for each step under its status, as its row in Agents
// has. A parent, which has sub-issues that hive builds in its place, says how many
// of them are done where its status would be, and has a rectangle for each of them
// in place of the steps. A curve behind the cards joins each blocker to what it
// blocks, and ends there in an open chevron. Its colour and stroke say whether the
// blocker is being worked on, stuck or not started, as a legend under the chart
// says while there is a line. Pointing at a card makes its
// lines thicker and fades the others, and shows its title, and the step its card is
// on, or a parent's status and how far its sub-issues are, and a click opens it in
// Linear.
//
// issues.ts reads them, with hive's own code. It is
// one read for both lists. They are read whichever shows, since the Issues pill always
// has their count: when the section starts, every minute, which issues-section.js times,
// and when you go to a space with another team, or set another one in the
// settings. A click on either pill reads them too. Nothing is read while the
// window can't be seen, or for a space with no team, or before main.js has
// read the space, which says of which teams its repos are. This also keeps each
// space's team. The tile Pipeline shows those in Todo from the same read, by issuesHere.
//
// In the folder of a space with several repos, the issues are those of every team
// that a repo of the space names in its hive.yaml, in one list, and only when none
// names one, those of the team set in the settings. Each row of Issues then has
// the name of its issue's repo, by its label Repo/<name>, as a Tag.
// While the team of one of the repos can't be told, nothing is read, since an issue
// that one of its issues blocks would pass for one that can start. Both lists then say
// which repo and why, and what was last read there can still show below that.
//
// While ALL is chosen in the space selector, both lists have the issues of every team that
// a repo of any space names, and of the team set for a space whose repos name none, in one
// read, whatever label of a space they have. Each row of Issues has the name of its space
// as a Tag, by its label, or no space, and pointing at a card of Dependencies names it too.
// One that has a card in any of the spaces is marked, and has its steps. The tile Pipeline
// shows those in Todo of all of them too. Those of the space you are in are then read
// besides, so that they are there at once when ALL ends.
import { PathBuilder, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, setShared, shared, spaces, window } from "herdr";
import { allChosen, choiceOfAll, teamsSeen } from "./all-spaces.js";
import { COLORS, smallBar, stepBars, stepsTip } from "./card-look.js";
import { foundIssues } from "./find.js";
import { graphOf, subIssueCounts, subIssueKinds } from "./graph.js";
import { groupsOf, ownIssues, repoNameOf, spaceNameOf } from "./groups.js";
import { plain } from "./plain.js";
import { seen } from "./seen.js";
import { repoTag, tag } from "./switch.js";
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
/** How much further in a sub-issue starts than its parent. */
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

/**
 * Whether the panel has yet to read the space you are in, so that its repos' teams aren't known: before the first look,
 * as after main.js has cleared what Herdr kept, and just after you go to another space.
 */
function looking() {
  const { repo, space } = seen();
  return repo === undefined || space !== activeSpace()?.id;
}

/** The repos of the space you are in whose team can't be told, each with why, when it has several. */
function unreadHere() {
  return acrossHere()?.unread ?? []; // Just after an update of the panel, there can still be none.
}

/** Has the space with the id `id` keep `key` for its team, or none with null. It is the id of the space that was asked about, whichever one is active now. */
export function setTeam(key, id) {
  if (id !== undefined) setShared(TEAMS, withTeam(shared(TEAMS), id, key));
}

/** The issues that `herdr-app check` draws. i2 is the only one with sub-issues, which are one that is done, i1 in progress, i3 not started, a cancelled one and a trashed one, and it blocks i1, which blocks i3, as i4 does too. What blocks i4 isn't in the list, so nothing listed blocks i4. i5, i6 and i7 have no relations. All but i8 are the space's own, api's: i6 and i7 have no label of a space, so each has the tag no space. i8 is of the space web, and blocks i9, so Dependencies has it as a card too. */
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
/** A team's issues as they were read, in the space api, and the same when a later read failed. The samples of the tile Pipeline have them too. */
export const READ = { teams: ["LAB"], list: ownIssues(ISSUES, "Space/api"), all: ISSUES, label: "Space/api", repos: null, problem: null };
export const STALE = { ...READ, problem: "Couldn't reach Linear. Check your connection, and try again." };
/**
 * What `herdr-app check` draws, so that a mistake in any of the states fails it: the list, the issues, and the search.
 * Herdr's check gives all the samples together little time, so only what the lists draw differently is here for each of
 * them: all the issues, and a search that finds a sub-issue without its parent and its blockers.
 */
export const SAMPLES = [
  ["issues", STALE, ""],
  ["issues", READ, "csv"],
  ["issues", STALE, "no such issue"],
  ["issues", { ...READ, list: null }, ""],
  ["issues", { ...READ, list: null, problem: "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear." }, ""],
  ["issues", { teams: [], list: null, problem: null }, ""],
  ["issues", { teams: [], list: null, problem: null, looking: true }, ""],
  ["deps", READ, ""],
  ["deps", READ, "csv"],
  ["deps", STALE, ""],
  ["deps", { ...READ, list: [] }, ""],
];
/** The same issues in the folder of a space with several repos, of two teams: i7 has no repo, i9 the name of none of them, and the others one of the two. */
const ACROSS = ISSUES.map((issue, i) => ({ ...issue, labels: [...issue.labels, ...({ i7: [], i9: ["Repo/docs"] }[issue.id] ?? [["Repo/web", "Repo/orders-api"][i % 2]])] }));
export const READ_ACROSS = { ...READ, teams: ["LAB", "WEB"], list: ownIssues(ACROSS, READ.label), all: ACROSS, repos: [{ name: "orders", links: ["orders", "orders-api"] }, { name: "web", links: ["web"] }] };
/** What `herdr-app check` draws of such a space, as SAMPLES has it. */
export const ACROSS_SAMPLES = [
  ["issues", { ...READ_ACROSS, problem: `WEB: ${STALE.problem}` }, ""],
  ["issues", { ...READ_ACROSS, list: [] }, ""],
  ["issues", { ...READ_ACROSS, teams: ["LAB"], list: null, unread: [{ name: "web", why: "hive.yaml can't be used, since it isn't YAML." }, { name: "docs", why: "fatal: not a git repository" }] }, ""],
];
/** The same issues with ALL chosen, as EVERY has them: those of the space api go by the links of its repos, and the others by their label alone. The samples of the tile Pipeline have them too. */
export const READ_ALL = { ...READ_ACROSS, list: ACROSS, label: null, repos: null, every: true, unseen: null, groups: [{ spaceName: "api", links: READ_ACROSS.repos }, { spaceName: "web", links: null }] };
/** What `herdr-app check` draws of them, as SAMPLES has it. */
export const ALL_SAMPLES = [
  ["issues", READ_ALL, ""],
  ["deps", READ_ALL, ""],
  ["issues", { ...READ_ALL, unread: [{ name: "docs in web", why: "fatal: not a git repository" }] }, "web"],
  ["issues", { ...READ_ALL, teams: [], list: null, looking: true }, ""],
  ["issues", { ...READ_ALL, teams: [], list: null, unseen: "node ended with 1" }, ""],
  ["issues", { ...READ_ALL, teams: [], list: null, missing: [{ name: "web", why: "fatal: not a git repository" }] }, ""],
];

/** The Issues of the newest section there has been, by whose they are, HERE or EVERY, which other tiles go by, so that Linear is asked only once. */
const newest = new Map();

/** The label of the space you are in, or null when it can't be told. Just after you go to another space, what was read is still of the one before, whose label isn't this one's. */
function labelHere() {
  const { space, label } = seen();
  return space === activeSpace()?.id ? label ?? null : null;
}

/**
 * Whose issues an Issues has: those of the space you are in. `teams` gives the keys of their teams, `unread` the repos
 * whose team can't be told, each with why, and `looking` whether the teams aren't known yet. `key` tells the teams that
 * a read is for from any others, and `place` tells where it was read while a team can't be told: the folder of the space
 * with several repos, or null elsewhere. `more` is what else `state` gives for the lists.
 */
const HERE = {
  teams: teamsHere,
  unread: unreadHere,
  looking,
  key: () => teamsHere().join(" "),
  place: () => acrossHere()?.folder ?? null,
  more: () => ({ label: labelHere(), repos: acrossHere()?.repos ?? null }),
};

/** The keys of the teams of every space that was read for ALL, once each: those that its repos name, or else the one set for it. Just after an update of the panel, a group can still have no teams. */
function teamsOfAll() {
  return [...new Set((teamsSeen().groups ?? []).flatMap(({ herdrSpace, teams = [] }) => teamsOf({ teams }, teamFor(herdrSpace))))];
}

/**
 * The same of every space, for while ALL is chosen. What was read under another choice of ALL isn't this one's. Besides
 * what the lists take in a space, `every` says that it is this, `groups` are those of GroupsOverview in
 * src/card/overview-groups.ts, by whose names and links a row tells its repo, and `unseen` is why the spaces couldn't be
 * read, when they never were, or null. `missing` has each space of which nothing could be read, by name and why.
 */
export const EVERY = {
  teams: teamsOfAll,
  unread: () => teamsSeen().unread,
  looking: () => teamsSeen().groups === null && teamsSeen().problem === null,
  key: () => [choiceOfAll(), ...teamsOfAll()].join(" "),
  place: choiceOfAll,
  more: () => {
    const { groups, missing, problem } = teamsSeen();
    return { every: true, label: null, repos: null, groups: groups ?? [], unseen: groups === null ? problem : null, missing };
  },
};

/** What the section of Dependencies and Issues has of the issues that it lists, as `state` gives it, for another tile to show: those of the space you are in, or of every space while ALL is chosen. It reads nothing. Before there is a section, it is as while the teams are looked for. */
export function issuesHere() {
  const every = allChosen();
  return newest.get(every ? EVERY : HERE)?.state() ?? { teams: [], list: null, problem: null, looking: true, every };
}

export class Issues {
  /** `whose` is HERE or EVERY. */
  constructor(whose = HERE) {
    this.whose = whose;
    newest.set(whose, this);
  }

  /** The key of the teams that `list` and `problem` are of, as `whose` gives it, and the open issues read, or null before the first. */
  of = null;
  /** The place that they were read in, as `whose` gives it. */
  place = null;
  list = null;
  problem = null;
  busy = false;

  /** Whether what was read is of the teams that it is for now. While the team of a repo can't be told, the teams aren't all known, so it goes by the place. */
  mine() {
    if (this.of === null) return false;
    if (this.whose.unread().length > 0) return this.place === this.whose.place();
    return this.whose.teams().length > 0 && this.whose.key() === this.of;
  }

  /**
   * What the lists show now: the issues that are the space's own, by its label, `label`, as `list`, and all that were
   * read, as `all`. With `label` null, `list` has all of them. Only what is the space's, as `mine` tells, shows, and it
   * stays up while it is read again. `repos` has the space's repos, by which each row names its own, in the folder of
   * a space with several, and is null elsewhere. `unread` has those of them whose team can't be told, each with why.
   * `looking` says that the space's teams aren't known yet. For every space, EVERY says what there is besides.
   */
  state() {
    const mine = this.mine();
    const all = mine ? this.list : null;
    const more = this.whose.more();
    return { ...more, teams: this.whose.teams(), list: all && ownIssues(all, more.label), all, problem: mine ? this.problem : null, unread: this.whose.unread(), looking: this.whose.looking() };
  }

  /** Reads the issues again, as either pill is clicked, and every minute whichever list shows, but not while a repo's team can't be told, nor before the teams are known, when a read of others would hold up theirs. */
  open(cx) {
    const { looking, unread, teams } = this.whose;
    if (!checking() && !this.busy && !looking() && unread().length === 0 && teams().length > 0) this.read(cx);
  }

  /** Reads them when they aren't of the teams that they are for now, as at the start, when they are of none. It is called while drawing. */
  follow(cx) {
    if (this.whose.key() !== this.of) this.open(cx);
  }

  read(cx) {
    if (window()?.visible === false) return;
    const teams = this.whose.teams();
    const key = this.whose.key();
    if (this.of !== key) [this.of, this.list, this.problem] = [key, null, null];
    this.place = this.whose.place();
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
        // You have gone to another space meanwhile, its teams have changed, or ALL has ended or was chosen anew. Nothing is of these teams any more, so that coming back can read them again.
        [this.of, this.place, this.list, this.problem] = [null, null, null, null];
        return cx.notify();
      }
      // What was read before still shows when this read failed.
      [this.list, this.problem] = problem === null ? [list, null] : [this.list, problem];
      cx.notify();
    });
  }
}

/** Issues, by status. `cards` are the repo's, or those of every space with ALL chosen. */
export function body(t, state, search, cards) {
  const { shown, el } = noted(t, state, search);
  const groups = groupsOf(shown, cards, state.label ?? null);
  // One width for the numbers of every row in the list, so that they line up.
  const width = numberWidth(shown.map(({ identifier }) => identifier));
  return el.child(v_flex().id("issues").flex_1().min_h(0).p(6).gap(2).overflow_y_scrollbar().children(groups.flatMap((one) => group(t, one, width, state))));
}

/** A group's name as a heading, and its rows, whose numbers are in a column `width` wide, and which name their repos and their spaces as `state` has them. */
function group(t, { name, rows }, width, state) {
  return [
    h_flex().flex_none().w_full().px(10).pt(8).pb(2).gap(10).items_center().text_size(11)
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.muted).child(name)),
    ...rows.map((one) => row(t, one, width, state)),
  ];
}

/**
 * The name of an issue's repo, as its row's Tag has it, null for `no repo`, or undefined for no Tag. In the folder of a
 * space with several repos, it goes by those, `repos`. With `every`, it goes by those of the issue's space, by the first
 * of `groups` that is of it and has several, and for any other issue by the label alone.
 */
function repoOf(issue, { repos = null, every = false, groups = [] }) {
  if (!every) return repos === null ? undefined : repoNameOf(issue, repos);
  const space = spaceNameOf(issue);
  const links = space === null ? null : groups.find((group) => group.spaceName === space && group.links)?.links;
  return links ? repoNameOf(issue, links) : repoNameOf(issue, []) ?? undefined;
}

/** What the tag of an issue with no label of a space says with ALL chosen, when no one label can be named. */
export const NO_SPACE = "No watch starts it from Todo until it has the label of its space";

/** The tag of an issue with no label of a space, whose tooltip, `tip`, says what comes of that. */
export function noSpaceTag(t, id, tip) {
  return div().id(id).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.muted).tooltip(tip).child("no space");
}

/** An issue's row, with its number whole in a column `width` wide, which the title gives up room to. One with a `noSpace`, the space's label, has no label of a space, so the watch won't start it from Todo: a tag says so, and names that label. With several repos, each has the name of its own as a Tag, as repoOf has it by `at`, what `state` of Issues gives, or `no repo` in the colour of a warning, since hive then can't tell where to start it. With ALL chosen, the name of its space is a Tag before that, or the tag says that it has none. */
function row(t, { issue, depth, hasCard, noSpace }, width, at) {
  const { id, identifier, title, url, state } = issue;
  const { every = false } = at;
  const repo = repoOf(issue, at);
  const space = spaceNameOf(issue);
  return h_flex().id(`issue-${id}`).flex_none().w_full().min_h(36).pl(10 + depth * INDENT).pr(10).py(4).gap(10).items_center().rounded(8).cursor_pointer().text_size(12)
    .hover((s) => s.bg(t.hover))
    .on_click((_event, cx) => cx.open_url(url))
    .child(div().id(`issue-id-${id}`).flex_none().w(width).font_family(MONO).text_color(t.dim).child(identifier))
    .child(v_flex().flex_1().min_w(0)
      .child(div().id(`issue-title-${id}`).truncate().text_size(13).text_color(t.foreground).tooltip(title).child(title)))
    .when(every, (el) => el.child(space === null ? noSpaceTag(t, `issue-no-space-${id}`, NO_SPACE) : repoTag(t, `issue-space-${id}`, plain(space))))
    .when(repo !== undefined, (el) => el.child(tag(t, `issue-repo-${id}`, plain(repo ?? "no repo"),repo === null ? t.blocked : t.muted)))
    .when(noSpace !== null, (el) => el.child(noSpaceTag(t, `issue-no-space-${id}`, `The watch won't start it from Todo until it has the label ${noSpace}`)))
    .when(hasCard, (el) => el.child(div().id(`issue-card-${id}`).flex_none().px(6).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.working).tooltip(every ? "It has a card already" : "It has a card in this repo already").child("card")))
    .child(div().flex_none().w(84).truncate().text_color(t.muted).child(state.name));
}

/**
 * Dependencies: the space's own issues, and another space's that blocks one of them, as small cards in columns
 * by how many steps they wait, as graphOf in graph.js places them, with those that have no relations in rows under
 * the graph. `width` is the panel's, which those rows wrap to. `lit` has the id of the issue that the pointer is on, or
 * null, as `id`, and what the pointer coming onto a card and leaving it do with the card's id, as `enter` and `leave`.
 * While that card shows, it, the cards at the other ends of its lines and the cards of its sub-issues are in the accent
 * colour, its lines are thicker, and all the other lines are faded. Under what scrolls is the legend of the lines, when
 * there is any.
 */
export function dependenciesBody(t, state, search, cards, width, lit = { id: null, enter() {}, leave() {} }) {
  const { shown, el } = noted(t, state, search);
  // The repo's card of each issue, by its identifier, as cardedBy in groups.js tells it. One with no number is of no issue.
  const byIdentifier = new Map(cards.filter(({ id }) => id != null).map((one) => [one.id, one]));
  const cardOf = ({ identifier }) => byIdentifier.get(identifier) ?? null;
  const graph = graphOf(shown, state.all ?? [], state.label ?? null, width - 12, (issue) => stepsOf(cardOf(issue)).length > 0);
  const litLinks = new Set(graph.links.filter(({ from, to }) => lit.id !== null && (from === lit.id || to === lit.id)));
  const litCards = new Set([...litLinks].flatMap(({ from, to }) => [from, to]));
  const showing = [...graph.cards, ...graph.free].map(({ issue }) => issue);
  const pointed = showing.some(({ id }) => id === lit.id); // Not when a search has hidden the card that the pointer was on.
  if (pointed) {
    litCards.add(lit.id);
    for (const { id, parent } of showing) if (parent?.id === lit.id) litCards.add(id);
  }
  const card = (one) => depCard(t, one, cardOf(one.issue), litCards.has(one.issue.id), lit, state.every ?? false);
  const issueOf = new Map(showing.map((issue) => [issue.id, issue]));
  const line = (link) => {
    const blocker = issueOf.get(link.from);
    const isLit = litLinks.has(link);
    return connector(t, link, graph, LINES[standOf(blocker, cardOf(blocker))], isLit, pointed && !isLit);
  };
  const heading = (text, { left, width: wide }, top) => div().absolute().left(left).top(top).w(wide).text_size(11).font_semibold().text_color(t.muted).truncate().child(text);
  return el.child(div().id("deps").flex_1().min_h(0).w_full().p(6).overflow_scroll()
    .child(div().relative().flex_none().w(graph.width).h(graph.height)
      .children(graph.links.map(line))
      .children(graph.columns.map((column) => heading(column.heading, column, column.top)))
      .children(graph.cards.map(card))
      .when(graph.free.length > 0, (el) => el.child(heading("No relations", graph.free[0], graph.freeTop)))
      .children(graph.free.map(card))))
    .when(graph.links.length > 0, (el) => el.child(legend(t)));
}

/** The line of a relation by how its blocker stands, as standOf tells it: its colour in the theme, how thick it is, its dashes, or null when it is solid, and what the legend says that it means. The legend has them in this order. */
const LINES = {
  inProgress: { color: "accent", thick: 2, dashes: null, means: "blocker being worked on" },
  stuck: { color: "ansi1", thick: 1.5, dashes: null, means: "blocker stuck" },
  notStarted: { color: "dim", thick: 1.5, dashes: [4, 4], means: "blocker not started" },
};
/** How big the legend's sample of a line is. */
const SAMPLE = { width: 22, height: 6 };
/** How much thicker the lines of the card that the pointer is on are. */
const LIT_MORE = 0.5;
/** The opacity of the other lines meanwhile. */
const FADED = 0.18;

/** How the issue of a blocker stands, by the repo's card of it, `card`, and by its status in Linear when it has none, which is null then. */
function standOf({ state }, card) {
  if (card?.status === "Stuck") return "stuck";
  return card !== null || state.type === "started" ? "inProgress" : "notStarted";
}

/** The line from a blocker to what it blocks, in Dependencies, as graphOf works it out: the curve through its points, and the open chevron at its end, which is never dashed. Its `color`, how `thick` it is and its `dashes` are those of one of LINES. A `lit` line is thicker, and its chevron isn't. A `faded` one is faint with its chevron. They are in one element as big as the `graph`, under the cards, so that the relation has one id. */
function connector(t, { from, to, points, chevron }, graph, { color, thick, dashes }, lit, faded) {
  return div().id(`link-${from}-${to}`).absolute().left(0).top(0).w(graph.width).h(graph.height).opacity(faded ? FADED : 1)
    .child(painted(t, points, graph, { color, thick: lit ? thick + LIT_MORE : thick, dashes }))
    .child(painted(t, chevron, graph, { color, thick, dashes: null }));
}

/** A line through `points`, over the whole of the element that it goes in, which is `width` by `height`. */
function painted(t, [first, ...rest], { width, height }, { color, thick, dashes }) {
  const place = ([x, y]) => [`${(100 * x) / width}%`, `${(100 * y) / height}%`];
  const path = rest.reduce((path, point) => path.line_to(...place(point)), PathBuilder.stroke(thick).move_to(...place(first)));
  // Herdr's own window takes the name here, so the kit's goes by this one.
  return div().absolute().left(0).top(0).size_full().child(globalThis.window.paint_path((dashes === null ? path : path.dash_array(dashes)).build(), t[color]).size_full());
}

/** The row under the chart of Dependencies that says what each kind of line means, with a sample of each. It doesn't scroll with the chart, and wraps in a narrow panel. */
function legend(t) {
  const { width, height } = SAMPLE;
  const across = [[0, height / 2], [width, height / 2]];
  return h_flex().id("deps-legend").flex_none().flex_wrap().w_full().px(12).pt(6).pb(6).gap_x(22).gap_y(4).items_center().border_t(1).border_color(t.border)
    .children(Object.values(LINES).map((kind) => h_flex().flex_none().gap(8).items_center()
      .child(div().relative().flex_none().w(width).h(height).child(painted(t, across, SAMPLE, kind)))
      .child(div().flex_none().text_size(11).text_color(t.muted).child(kind.means))));
}

/** The colour of a parent's bar for a sub-issue, by how far that is, as subIssueKinds in graph.js has it. */
const KIND_COLORS = { done: "dim", inProgress: "working", notStarted: "border" };

/** The steps of the repo's card of an issue, or none when it has no card, which is null then. */
function stepsOf(card) {
  return card?.steps ?? [];
}

/** How high the lines of a card with its identifier and its status are. With them and its bars, a card that is as low as graph.js makes one with bars has 8 pixels free under those. */
const IDENTIFIER_H = 19;
const STATUS_H = 18;

/** The row of small rectangles under a card's status in Dependencies, cut off at the card's edge when they don't fit. */
function barRow(id, bars) {
  return h_flex().id(id).flex_none().w_full().min_w(0).pt(4).gap(3).items_center().overflow_hidden().children(bars);
}

/**
 * A card of Dependencies, at its place: the issue's identifier, and its status under it, with its border and
 * identifier in the accent colour when it is `lit`. When the issue has a card of the repo, `card`, with steps, a
 * rectangle for each of them is under the status, as in the card's row in Agents, cut off at the edge when
 * they don't fit. Pointing at it shows its title, the step that card is on, and names the space of another space's
 * issue, and makes it the issue that `pointed`, as dependenciesBody has it, lights. A click opens it in Linear.
 *
 * A parent, as subIssueCounts in graph.js tells it, has how many of its sub-issues are done in place of its status, and
 * a rectangle for each of them that counts in place of the steps, also when it has a card, since hive builds its
 * sub-issues and not the issue itself. Pointing at it shows its status and all the counts in place of the step.
 *
 * With `every`, as with ALL chosen, pointing at any card names its space, or says that it has none.
 */
function depCard(t, { issue, space, left, top, width, height }, card, lit, pointed, every) {
  const { id, identifier, title, url, state } = issue;
  const counts = subIssueCounts(issue);
  const steps = counts === null ? stepsOf(card) : [];
  const lines = [title];
  if (counts !== null) lines.push(state.name, `hive builds its sub-issues, not this issue: ${counts.done} done, ${counts.inProgress} in progress, ${counts.notStarted} not started`);
  if (steps.length > 0) lines.push(stepsTip(steps, card.at));
  if (space !== null) lines.push(`Of the space ${plain(space)}, not this one`);
  const itsSpace = spaceNameOf(issue);
  if (every) lines.push(itsSpace === null ? "Of no space: no watch starts it from Todo until it has the label of its space" : `Of the space ${plain(itsSpace)}`);
  const tip = lines.join("\n");
  return v_flex().id(`dep-${id}`).absolute().left(left).top(top).w(width).h(height).px(10).justify_center().rounded(6).border_1().border_color(lit ? t.accent : t.border).bg(t.surface).cursor_pointer().text_size(12)
    .tooltip(tip)
    .on_click((_event, cx) => cx.open_url(url))
    .on_hover((hovered, cx) => {
      if (hovered) pointed.enter(id);
      else pointed.leave(id);
      cx.notify();
    })
    .child(div().flex_none().h(IDENTIFIER_H).truncate().font_family(MONO).text_color(lit ? t.accent : t.foreground).child(identifier))
    .child(div().flex_none().h(STATUS_H).truncate().text_size(11).text_color(t.muted).child(counts === null ? state.name : `${counts.done}/${counts.total} sub-issues`))
    .when(counts !== null, (el) => el.child(barRow(`dep-subs-${id}`, subIssueKinds(issue).map((kind) => smallBar(t[KIND_COLORS[kind]])))))
    .when(steps.length > 0, (el) => el.child(barRow(`dep-steps-${id}`, stepBars(t, steps, card.at, t[COLORS[card.status]]))));
}

/** Whether the note on the issues, of what `state` of Issues gives, says that something couldn't be read, and so is in red. */
export const isWrong = ({ teams, problem, unread = [], unseen = null, missing = [] }) => Boolean(problem) || unread.length > 0 || unseen !== null || (missing.length > 0 && teams.length === 0);

/** What the search finds of the space's own issues, as `shown`, and an element with the note above them, when there is one, and the line that the search found none, which is for the caller to add its list to. */
function noted(t, { teams, list, problem, unread = [], looking = false, every = false, unseen = null, missing = [] }, search) {
  const count = list === null ? null : list.length;
  const shown = foundIssues(list ?? [], search, every ? spaceNameOf : undefined);
  const note = issuesNote({ teams, count, problem, unread, looking, every, unseen, missing });
  const none = noMatch({ count, found: shown.length });
  const el = v_flex().flex_1().min_h(0).w_full()
    .when(note !== null, (el) => el.child(line(note, isWrong({ teams, problem, unread, unseen, missing }) ? t.ansi1 : t.muted)))
    .when(none !== null, (el) => el.child(line(none, t.muted)));
  return { shown, el };
}

function line(text, color) {
  return div().flex_none().px(16).py(8).text_size(12).text_color(color).child(text);
}

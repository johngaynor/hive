// ALL, the first line of the space selector's menu, which has Needs you, Agents and the
// counts of the head row show the cards of every Herdr space on this computer, the view
// Routines their routines, Dependencies and Issues the issues of their Linear teams, and the
// tile Services and the bar how the watches of each stand. The tiles of the view Cards,
// Pipeline, Card timeline and Flow, go by the cards of them all too. In the view Settings,
// the tiles Space and Factory and the team in the section Linear, which are of one space, say
// CHOOSE_SPACE.
//
// ALL is no space of Herdr's. Herdr's active space stays the one that it was when ALL was
// chosen, and all that isn't named here goes on with that one, from `seen` in seen.js.
// ALL ends when a space is chosen in the menu, and when another space becomes active. That
// it is chosen is kept with setShared, so that it lasts when the panel is loaded again.
//
// main.js reads the cards, the routines and the watches of all the spaces at once while ALL is
// chosen. `listed` has the cards for what lists them, with their repos, `routinesSeen` the
// routines, and `seenIn` has what was read of one of the spaces, in the form that `seen` has,
// for the dialogs and for what is sent to a card, as `seenFor` has it of the space of one
// card. With ALL not chosen, each of these is what `seen` gives. `teamsSeen` has what
// issues.js reads the issues by, and `watchesSeen` what services.js and services-tile.js show
// of the watches.
import { setShared, shared, spaces } from "herdr";
import { plain } from "./plain.js";
import { seen } from "./seen.js";

/** The line of ALL in the menu: its id, which no space of Herdr's has, and its name, which is the button's too. */
export const ALL = { id: "hive-all", name: "ALL" };

/** What stands in place of the settings of one space while ALL is chosen. */
export const CHOOSE_SPACE = "Choose a space in the selector to see its settings.";

const CHOSEN = "hive-all-spaces";
const READ = "hive-seen-all";

const activeId = () => spaces().find((space) => space.active)?.id ?? null;

/** Whether ALL is chosen. It no longer is once another space is active than when it was chosen, also before endAll has been called. While none is active, it still is. */
export function allChosen() {
  const chosen = shared(CHOSEN) ?? null;
  if (chosen === null) return false;
  const active = activeId();
  return active === null || active === chosen.space;
}

/** Chooses ALL. */
export function chooseAll() {
  if (allChosen()) return;
  tellAll(null); // What an ALL that has just ended had read.
  setShared(CHOSEN, { space: activeId(), choice: Math.random() });
}

/** The number that tells this choice of ALL from any other, so that what was read under another isn't taken for this one's, or null with ALL not chosen. */
export function choiceOfAll() {
  return allChosen() ? shared(CHOSEN).choice ?? 0 : null; // ALL can have been chosen before an update of the panel, with no number.
}

/** Ends ALL, if it is still kept as chosen, and forgets what was read for it. */
export function endAll() {
  if ((shared(CHOSEN) ?? null) !== null) setShared(CHOSEN, null);
  tellAll(null);
}

/** Whether ALL is still kept as chosen though it has ended, so that endAll has to be called. Without that, it would be chosen again once its space is active again. */
export const hasEnded = () => (shared(CHOSEN) ?? null) !== null && !allChosen();

/**
 * What main.js last read for ALL, or null before the first read. It has the `groups`, `repos`, `cards`, `reads`, `unread`,
 * `teamsUnread`, `routines`, `watches`, `did` and `didUnread` of GroupsOverview in src/card/overview-groups.ts, which are missing until a read has worked. `names` has the name of
 * each Herdr space that was read, by its id, and `away` the names of those on other computers. After a read that
 * failed, `problem` says why, and the rest is from the one before.
 */
export function seenAll() {
  return shared(READ) ?? null;
}

export function tellAll(read) {
  if (JSON.stringify(read) !== JSON.stringify(seenAll())) setShared(READ, read); // It has every part of Herdr drawn again.
}

/**
 * What Needs you, Agents, the head row's counts and the tiles of the view Cards go by. With ALL not chosen, it is what
 * `seen` gives. Else it has `all` as true, whether anything was `read` yet, the `cards` of every space, missing until
 * then, each with the id of its `herdrSpace` and as `spaceName` the name that its row shows, `unread`, as unreadRepos in
 * card-list.js takes it, `closed`, the folders of the worktrees of every space that can't be opened, as in `seen`,
 * `elsewhere`, the line on the spaces on other computers, or null, and the `problem` of a read that failed.
 *
 * `repos` has each repo of every space once, and none until anything was read: as `name` what it is shown as, such as
 * `docs in acme`, as `repo` the name that its cards have for it, its main `folder`, its `herdrSpace` and `spaceName` as
 * those of a card, the name of its hive space as `hiveSpace`, or null, its `links`, as GroupsOverview has them, and
 * whether its cards could be read, as `isRead`. `hiveSpaces` has the name of each hive space that a space is of, once,
 * and null when there are repos whose hive space can't be told.
 */
export function listed() {
  if (!allChosen()) return seen();
  const { names = {}, away = [], groups = [], repos = [], reads = [], cards, unread = [], problem } = seenAll() ?? {};
  const shownAs = (one) => shownIn(names, one).spaceName;
  const isUnread = (one) => unread.some(({ herdrSpace, repo }) => herdrSpace === one.herdrSpace && repo === one.repo);
  const isOfSome = (group) => group.spaceName !== null || repos.some(({ herdrSpace }) => herdrSpace === group.herdrSpace);
  return {
    all: true,
    space: ALL.id,
    read: cards !== undefined,
    cards: cards?.map((card) => shownIn(names, card)),
    repos: repos.map((one) => ({ name: `${one.repo} in ${shownAs(one)}`, repo: one.repo, folder: one.folder, herdrSpace: one.herdrSpace, spaceName: shownAs(one), hiveSpace: one.spaceName, links: one.links, isRead: !isUnread(one) })),
    hiveSpaces: [...new Set(groups.filter(isOfSome).map(({ spaceName }) => spaceName))],
    unread: named(unread),
    closed: reads.flatMap(({ closed }) => closed ?? []),
    elsewhere: elsewhereLine(away, "cards"),
    problem,
  };
}

/** The main folders of the repos that the panel last read, from what `listed` gives, and as `key` what tells them and the Herdr space from others. They are also there after a read of the cards that failed, which has no `repos` but with ALL chosen. pipeline-tile.js and merge-reads.js read by them. */
export function placeOf({ all = false, space = null, repo = null, across = null, repos }) {
  const folders = (all ? repos : across?.repos)?.map(({ folder }) => folder) ?? (repo === null ? [] : [repo]);
  return { key: JSON.stringify([space, folders]), folders };
}

/** `one`, a card or a routine, with the name that its row shows of its space: that of its hive space, or of its Herdr space, as `names` has it, when it is in none. */
const shownIn = (names, one) => ({ ...one, spaceName: one.spaceName ?? names[one.herdrSpace] ?? one.herdrSpace });

/**
 * What the view Routines lists. With ALL not chosen, it is what `seen` gives. Else it has `all`, `read`, `elsewhere` and
 * `problem` as `listed` has them, and the `routines` of every space, missing until they were read. Each of those has the
 * id of its `herdrSpace` and as `spaceName` the name that its row shows, and one that can be started also the `folder`
 * that hive do runs in, and as `several` whether that is of a space with several repos, where it goes by `--repo`.
 * `routines.unread` has the spaces of which nothing could be read too, as unreadRepos in card-list.js takes it.
 */
export function routinesSeen() {
  if (!allChosen()) return seen();
  const { names = {}, away = [], groups = [], unread = [], routines, problem } = seenAll() ?? {};
  const startedIn = (herdrSpace) => {
    const { folder, links } = groups.find((group) => group.herdrSpace === herdrSpace);
    return { folder, several: links !== null };
  };
  return {
    all: true,
    space: ALL.id,
    read: routines !== undefined,
    routines: routines && {
      ...routines,
      running: routines.running.map((routine) => shownIn(names, routine)),
      ended: routines.ended.map((routine) => shownIn(names, routine)),
      can: routines.can.map((routine) => ({ ...shownIn(names, routine), ...startedIn(routine.herdrSpace) })),
      unread: named([...unread.filter(({ repo }) => repo === null), ...routines.unread]),
    },
    elsewhere: elsewhereLine(away, "routines"),
    problem,
  };
}

/** Each of `unread`, which are as Unread in src/card/overview-groups.ts, by the name that it is shown with: that of its space, after its repo's when it is of one, as in `docs in acme`. */
function named(unread) {
  const { names = {}, groups = [] } = seenAll() ?? {};
  const nameOf = (id) => groups.find(({ herdrSpace }) => herdrSpace === id)?.spaceName ?? names[id] ?? id;
  return unread.map(({ herdrSpace, repo, why }) => ({ name: repo === null ? nameOf(herdrSpace) : `${repo} in ${nameOf(herdrSpace)}`, why }));
}

/**
 * What was read for ALL of the spaces' Linear teams: the `groups`, or null before a read has worked, `unread`, the repos
 * whose team can't be told, each by its name and why, `missing`, the same of the spaces of which nothing could be read,
 * and the `problem` of a read that failed, or null.
 */
export function teamsSeen() {
  const { groups = null, teamsUnread = [], unread = [], problem = null } = seenAll() ?? {};
  return { groups, unread: named(teamsUnread), missing: named(unread.filter(({ repo }) => repo === null)), problem };
}

/**
 * What was read for ALL of the watches, or null with ALL not chosen. `read` says whether a read has ended, also one that
 * failed, for which `problem` says why, while the rest is from the one before. `rows` has each space that has a repo of its
 * own, in Herdr's order: its Herdr space's id, as `space`, its `name`, its `watches`, as spaceWatch in watching.js takes them,
 * where they are started, as `watch` of a group in GroupsOverview, and `why`, which is null unless nothing of the space could
 * be read. A repo that an earlier space has too is only that one's. `did` has what the watches did, `didUnread` the repos of
 * which that can't be read, each by its name and its space's, and `elsewhere` is the line on the spaces on other computers,
 * or null. The names and the whys of spaces and repos have signs for the control characters, as they are only shown.
 */
export function watchesSeen() {
  if (!allChosen()) return null;
  const all = seenAll();
  const { names = {}, away = [], groups = [], watches = [], did = [], didUnread = [], unread = [], problem } = all ?? {};
  const read = all !== null && (all.watches !== undefined || problem !== undefined); // An older panel kept a read with no watches, until this one's first.
  const rows = (read ? groups : []).flatMap(({ herdrSpace, spaceName, watch, empty }) => {
    const its = watches.filter((one) => one.herdrSpace === herdrSpace).map(({ repo, running, process, why }) => ({ name: plain(repo), running, process, why: why && plain(why) }));
    const why = its.length > 0 || empty ? null : unread.find((one) => one.herdrSpace === herdrSpace && one.repo === null)?.why ?? null;
    if (its.length === 0 && why === null) return [];
    const own = names[herdrSpace] ?? herdrSpace;
    return [{ space: herdrSpace, name: spaceName ?? own, own, watches: its, watch, why: why && plain(why) }];
  });
  const isShared = (name) => rows.filter((row) => row.name === name).length > 1; // Such as that of two Herdr spaces, each on another repo of one hive space.
  return {
    read,
    rows: rows.map(({ own, ...row }) => ({ ...row, name: plain(isShared(row.name) ? `${row.name} (${own})` : row.name) })),
    did,
    didUnread: named(didUnread).map(({ name, why }) => ({ name: plain(name), why: plain(why) })),
    elsewhere: elsewhereLine(away.map(plain), "watches", "watch isn't"),
    problem,
  };
}

/** The line on the spaces with these names, which are on other computers, so that `what` of theirs, such as their cards, is missing, or null with none. `ofOne` says that of a single space, where it reads otherwise. */
function elsewhereLine(names, what, ofOne = `${what} aren't`) {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is on another computer, so its ${ofOne} here.`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are on another computer, so their ${what} aren't here.`;
}

/**
 * What was read of the Herdr space with the id `space`, in the form that `seen` has. Its cards have that id as
 * `herdrSpace`. It is what `seen` gives with no id, with ALL not chosen, and for a space that wasn't read for ALL. Of
 * one whose read broke off, there is only why, as its `problem`.
 */
export function seenIn(space) {
  const all = allChosen() ? seenAll() : null;
  if (all === null || space === undefined || !Object.hasOwn(all.names, space)) return seen();
  const its = all.reads?.find(({ herdrSpace }) => herdrSpace === space);
  if (its === undefined) return { space, cards: [], problem: all.problem ?? all.unread?.find(({ herdrSpace, repo }) => herdrSpace === space && repo === null)?.why };
  const { herdrSpace: _, cards, space: hiveSpace, spaceUnsure, ...read } = its;
  const whole = new Map(all.cards.map((card) => [card.folder, card]));
  return {
    ...read,
    space,
    hiveSpace: spaceUnsure ? null : hiveSpace,
    // The card of a repo that two spaces lead to is in the list only once, as the first one's.
    cards: cards.flatMap(({ folder, repo }) => (whole.has(folder) ? [{ ...whole.get(folder), herdrSpace: space, repo }] : [])),
    problem: all.problem,
  };
}

/**
 * What `seenIn` gives of the space of the card in `folder`, among those that `listed` has, with the `spaceName` that the
 * card's row shows. When the active space was read with that card too, since its repo is of both, it is of that one. With no such card there, it has no cards. It is what `seen` gives with ALL not chosen, and before a
 * read for it has worked.
 */
export function seenFor(folder) {
  const { all = false, cards, space, problem } = listed();
  if (!all || cards === undefined) return seen();
  const card = cards.find((one) => one.folder === folder);
  if (card === undefined) return { space, cards: [], problem };
  const active = activeId();
  const isOfActive = seenAll().reads?.some(({ herdrSpace, cards }) => herdrSpace === active && cards.some((one) => one.folder === folder)) ?? false;
  const its = seenIn(isOfActive ? active : card.herdrSpace);
  return { ...its, cards: its.cards.map((one) => (one.folder === folder ? { ...one, spaceName: card.spaceName } : one)) };
}

/** What was read of each space whose cards are listed: with ALL chosen, of all that were read, and else of the active one. */
export function seenEach() {
  const reads = allChosen() ? seenAll()?.reads : undefined;
  return reads === undefined ? [seen()] : reads.map(({ herdrSpace }) => seenIn(herdrSpace));
}

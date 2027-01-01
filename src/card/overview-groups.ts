// Reads several Herdr spaces at once, for what the panel shows of all of them, as
// herdr/mods/hive/cards.ts prints it when it is given groups of folders, one for each.
// cardsOf in overview.ts decides for each group on its repo or its hive space, as it
// does for the one space that the panel is otherwise for, and this puts what it gives
// of them together, each thing with the Herdr space, the hive space and the repo that it
// is of. A repo that several groups lead to is read as the first one's.

import { realpathSync } from "node:fs";
import path from "node:path";
import { aboutHive, byNeed, cardsOf, placeAcross, routinesHere, whyOf } from "./overview.ts";
import type { Card, RepoWatch, RoutinesHere, UnreadRepo } from "./overview.ts";
import type { Did } from "./log.ts";
import { worktreesOf } from "../git/worktree.ts";
import { plain } from "../plain.ts";
import { repoInSpace, whyUnopened } from "../space/space.ts";
import type { LinkedRepo, OtherRepo } from "../space/space.ts";

/** A Herdr space: its id, and its folders as cardsOf takes them, its own last, or "" when it has none. */
export interface Group {
  id: string;
  folders: string[];
}

/** What each thing that was read is of. */
export interface Tags {
  /** The id of the Herdr space whose folders lead to the repo, the first of them when several do. */
  herdrSpace: string;
  /** The name of the hive space, or null when the repo is in none or in several, or hive can't tell. */
  spaceName: string | null;
  /** The name of the repo: that of its link in the hive space, or of its main folder when hive can't tell the space or the link. */
  repo: string;
}

/** What couldn't be read, and why. */
export interface Unread {
  herdrSpace: string;
  /** The name of the repo, or null when nothing of the Herdr space could be read. */
  repo: string | null;
  why: string;
}

type Tagged<T> = Omit<T, "repo"> & Tags;

/** What cardsOf gave of one group, for what the panel does with the cards of one Herdr space alone. */
export interface GroupRead extends Pick<Read, "repo" | "label" | "labels" | "allLabels" | "namesIn" | "space" | "spaceUnsure" | "noRepo" | "noGitIn" | "repos" | "closed" | "unread"> {
  herdrSpace: string;
  /** Each of its cards, also of a repo that an earlier group has, by its worktree, with its repo as cardsOf names it, or null. The rest of it is in the `cards` of GroupsOverview. */
  cards: { folder: string; repo: string | null }[];
}

/**
 * What is read of several Herdr spaces. The card of a worktree that can't be opened is missing from `cards`, though it
 * may still be under way. Only the `closed` of its group in `reads` has it.
 */
export interface GroupsOverview {
  /**
   * Each group given, in order, also one that can't be read, which has no name, no labels and no teams. `labels` are as
   * cardsOf has them. `teams` has the key of each Linear team that a repo of the group names, once each, also of a repo
   * that an earlier group has. `folder` is where a routine is started: the main folder of the group's one repo, or the
   * space's folder when it has several, where `hive do` goes by `--repo`. It is null for a group with no repo. `links` has
   * each repo that git opens of a space with several, with the names of all of its links, and is null for any other group.
   * `watch` is how a watch is started for every repo of the group: the repo's main folder, or that of a space with
   * several, and the command to run there. It is null when nothing of the group could be read, and when git opens none of
   * its repos. `empty` says whether the group is of a hive space that has no repo, which is in `unread` all the same.
   */
  groups: { herdrSpace: string; spaceName: string | null; labels: string[]; teams: string[]; folder: string | null; links: LinkedRepo[] | null; watch: { folder: string; start: string[] } | null; empty: boolean }[];
  /**
   * Each repo that git opens, once, by group, with its main folder. `links` has the names of all of its links in its hive
   * space, any of which a `Repo/` label can have, also when its group is only its checkout. It is null when that space has
   * no other repo, so that an issue needs no such label, and when hive can't tell.
   */
  repos: Tagged<{ folder: string; links: string[] | null }>[];
  /** The cards of all of them, in the order of one repo's. */
  cards: Tagged<Card>[];
  /** Each group given, in order, but for those whose read broke off. */
  reads: GroupRead[];
  /** Each repo that a later group leads to as well, by its name there, with what the things of the repo are tagged with, as `first`. */
  shared: { herdrSpace: string; repo: string; first: Tags }[];
  /** Each group of which nothing could be read, and each repo whose cards couldn't be. A group in no repo is in neither. */
  unread: Unread[];
  /** The key of each Linear team that one of the repos names, once each. */
  teams: string[];
  /** The repos whose team can't be told. One that only they name is missing from `teams`. */
  teamsUnread: Unread[];
  /** Whether a watch runs for each repo. When that can't be read, `running` is null and `why` says why. */
  watches: Tagged<Omit<RepoWatch, "name">>[];
  /** What the watches did, by group, by repo and then the newest first. */
  did: Tagged<Did>[];
  /** The repos of which that can't be read, whose names have signs for the control characters, as cardsOf has them here. */
  didUnread: Unread[];
  routines: {
    /** By group and then by repo. */
    running: Tagged<RoutinesHere["running"][number]>[];
    /** The newest first over all groups, of each repo as many as routinesHere gives. */
    ended: Tagged<RoutinesHere["ended"][number]>[];
    /** Each routine that hive do lists, for each repo, with where its card goes there. */
    can: Tagged<RoutinesHere["can"][number]>[];
    /** As in Routines of overview.ts. */
    unfetched?: true;
    importUnfetched?: true;
    /** The command that starts one in the `folder` of its group, once its name is added at the end, after `--repo` and the repo's name when the group has several repos. */
    start: RoutinesHere["start"];
    /** The repos of which a routine can't be read, or none can. */
    unread: Unread[];
  };
  dispatcher: ReturnType<typeof aboutHive>["dispatcher"];
  notifier: ReturnType<typeof aboutHive>["notifier"];
  remote: ReturnType<typeof aboutHive>["remote"];
  version: string;
}

type Read = ReturnType<typeof cardsOf>;

/** What a group has of the repos that git opens, each thing with its repo's name. */
interface Opened {
  repos: OtherRepo[];
  watches: RepoWatch[];
  did: (Did & { repo: string })[];
  /** Here the names are as `plain` gives them, as in cardsOf. */
  didUnread: UnreadRepo[];
  teams: string[];
  teamsUnread: UnreadRepo[];
}

/**
 * What is read of `groups`, each thing once. A group that can't be read leaves the others as they are.
 * A repo that several groups lead to is the first one's of those that can be read, also when its cards can't be, and the
 * later ones have nothing of it but a line in `shared`. One that git can't open can't be told from another, so each
 * group that has it names it.
 */
export async function overviewOfGroups(groups: Group[]): Promise<GroupsOverview> {
  const all: Omit<GroupsOverview, "routines" | keyof ReturnType<typeof aboutHive>> = { groups: [], repos: [], cards: [], reads: [], shared: [], unread: [], teams: [], teamsUnread: [], watches: [], did: [], didUnread: [] };
  const teams = new Set<string>();
  const kept: { folder: string; tags: Tags }[] = [];
  const closed: Unread[] = [];
  /** Whose each repo is, by its main folder, and the last group that it was seen in. */
  const owners = new Map<string, { tags: Tags; seenIn: number }>();
  for (const [at, { id: herdrSpace, folders }] of groups.entries()) {
    let read: Read;
    try {
      read = cardsOf(folders);
    } catch (error) {
      all.groups.push({ herdrSpace, spaceName: null, labels: [], teams: [], folder: null, links: null, watch: null, empty: false });
      all.unread.push({ herdrSpace, repo: null, why: whyOf(error) }); // Any error, as one from git, which isn't a HiveError.
      continue;
    }
    const spaceName = read.label === null ? null : read.label.slice("Space/".length);
    const its = openedIn(read);
    all.groups.push({ herdrSpace, spaceName, labels: read.labels, teams: its.teams, folder: read.repo ?? read.across?.folder ?? null, links: read.across?.repos ?? null, watch: startIn(read), empty: isEmpty(read) });
    const { repo, label, labels, allLabels, namesIn, space, spaceUnsure, noRepo, noGitIn, repos, closed: shut, unread } = read;
    all.reads.push({ herdrSpace, repo, label, labels, allLabels, namesIn, space, spaceUnsure, noRepo, noGitIn, repos, closed: shut, unread, cards: read.cards.map(({ folder, repo }) => ({ folder, repo })) });
    const why = whyNone(read);
    if (why !== null) all.unread.push({ herdrSpace, repo: null, why });

    const tagsOf = (repo: string): Tags => ({ herdrSpace, spaceName, repo });
    const own = its.repos.filter(({ name, folder }) => {
      const main = mainOf(folder);
      const owner = owners.get(main);
      if (owner === undefined) {
        owners.set(main, { tags: tagsOf(name), seenIn: at });
        return true;
      }
      if (owner.seenIn !== at) all.shared.push({ herdrSpace, repo: name, first: owner.tags }); // Otherwise it is a second link to it in this space.
      owner.seenIn = at;
      return false;
    });
    const names = new Set(own.map(({ name }) => name));
    const shownNames = new Set(own.map(({ name }) => plain(name)));
    const unreadOf = (repos: UnreadRepo[], of = names): Unread[] => repos.flatMap(({ name, why }) => (of.has(name) ? [{ herdrSpace, repo: name, why }] : []));
    kept.push(...own.map(({ name, folder }) => ({ folder, tags: tagsOf(name) })));
    all.repos.push(...own.map(({ name, folder }) => ({ ...tagsOf(name), folder, links: linksIn(read, name, folder) })));
    all.cards.push(...read.cards.flatMap((card) => {
      const repo = card.repo ?? its.repos[0]!.name; // With one repo, its cards don't name it.
      return names.has(repo) ? [{ ...card, ...tagsOf(repo) }] : [];
    }));
    all.did.push(...its.did.flatMap((line) => (names.has(line.repo) ? [{ ...line, ...tagsOf(line.repo) }] : [])));
    all.watches.push(...its.watches.flatMap(({ name, ...watch }) => (names.has(name) ? [{ ...watch, ...tagsOf(name) }] : [])));
    for (const team of its.teams) teams.add(team); // Also that of a repo left out, which is the same by any group.
    all.didUnread.push(...unreadOf(its.didUnread, shownNames));
    all.teamsUnread.push(...unreadOf(its.teamsUnread));
    if (read.repos !== null) all.unread.push(...unreadOf(read.unread));

    // Those that git can't open, of which there is nothing but why.
    for (const { name, why } of read.unread.filter(({ name }) => !read.repos?.some((repo) => repo.name === name))) {
      const unread = { herdrSpace, repo: name, why };
      closed.push(unread);
      all.unread.push(unread);
      all.teamsUnread.push(unread);
      all.didUnread.push({ ...unread, repo: plain(name) });
      all.watches.push({ ...tagsOf(name), running: null, process: null, why });
    }
  }
  all.cards.sort(byNeed);
  return { ...all, teams: [...teams], routines: await routinesOfAll(kept, closed), ...aboutHive() };
}

/** Why nothing of a group could be read, or null when something was, or when it is in no repo. */
function whyNone({ repo, repos, noRepo, closed }: Read): string | null {
  if (repo !== null || repos !== null) return null;
  const [first] = closed;
  return noRepo ?? (first === undefined ? null : plain(whyUnopened(first) ?? `git finds no checkout in ${first}`)); // With null, git may well open it, as a bare repo.
}

/** The folder that the watches of a group are started in, and the command, or null when cardsOf gave neither. */
function startIn({ repo, watch, across }: Read): { folder: string; start: string[] } | null {
  if (across !== null) return { folder: across.folder, start: across.watch };
  return repo === null || watch === null ? null : { folder: repo, start: watch.start };
}

/** Whether what decided for a group is the folder of a hive space that has no repo, also none that git can't open. */
function isEmpty({ repo, repos, noRepo, noGitIn, space, reposIn, unread }: Read): boolean {
  return repo === null && repos === null && noRepo !== null && noGitIn === null && space !== null && reposIn[space]?.length === 0 && unread.length === 0;
}

/** What cardsOf gave of the repos that git opens, for one repo in the form that it has for several. */
function openedIn(read: Read): Opened {
  const { repo, repos, watch, across } = read;
  if (repos !== null) return { repos, watches: read.watches!, did: read.did!, didUnread: read.didUnread!, teams: across!.teams, teamsUnread: across!.unread };
  if (repo === null) return { repos: [], watches: [], did: [], didUnread: [], teams: [], teamsUnread: [] };
  const name = (read.label === null ? null : read.namesIn[read.label]?.[0]) ?? path.basename(repo);
  const { running, did, didProblem } = watch!;
  return {
    repos: [{ name, folder: repo }],
    watches: [{ name, running: running !== null, process: running, why: null }],
    did: did.map((line) => ({ ...line, repo: name })),
    didUnread: didProblem === null ? [] : [{ name: plain(name), why: didProblem }],
    ...teamOf(name, repo),
  };
}

/** The names of the links of the repo `name`, whose main folder is `folder`, of the group that `read` is of, as `links` of a repo in GroupsOverview has them. */
function linksIn({ across, label }: Read, name: string, folder: string): string[] | null {
  if (across !== null) return across.repos.find((repo) => repo.name === name)?.links ?? null;
  if (label === null) return null;
  try {
    const { own, label: needed } = repoInSpace(folder);
    return needed === null ? null : own.links;
  } catch {
    return null; // Any error, as the space can have changed since it was read, and the repo's cards are there all the same.
  }
}

/** The team of a repo that is alone in its group, as acrossOf in overview.ts tells those of several. */
function teamOf(name: string, repo: string): Pick<Opened, "teams" | "teamsUnread"> {
  try {
    const place = placeAcross(repo);
    return { teams: place === null || place === "github" ? [] : [place], teamsUnread: [] };
  } catch (error) {
    return { teams: [], teamsUnread: [{ name, why: whyOf(error) }] };
  }
}

/** The real path of the main folder of the repo that `folder` is of, or that of `folder` itself when git can't tell. */
function mainOf(folder: string): string {
  try {
    return realpathSync.native(worktreesOf(folder).repo);
  } catch {
    try {
      return realpathSync.native(folder);
    } catch {
      return folder; // It has just gone.
    }
  }
}

/** The routines of the repos in `kept`, each with its tags, and why for each repo of which one can't be read, also those in `closed`, which git can't open. routinesHere reads them as those of one space, so that the dispatcher is asked only once. */
async function routinesOfAll(kept: { folder: string; tags: Tags }[], closed: Unread[]): Promise<GroupsOverview["routines"]> {
  // Two groups can each have a repo of the same name, so each goes by its place here.
  const { running, ended, can, unfetched, importUnfetched, start, unread } = await routinesHere({ repo: null, repos: kept.map(({ folder }, i) => ({ name: String(i), folder })), unread: [] });
  const tagsAt = (place: string): Tags => kept[Number(place)]!.tags;
  const tagged = <T extends { repo?: string }>(routine: T): Tagged<T> => ({ ...routine, ...tagsAt(routine.repo!) });
  return {
    running: running.map(tagged),
    ended: ended.map(tagged),
    can: can.map(tagged),
    ...(unfetched && kept.length > 0 ? { unfetched } : {}),
    ...(importUnfetched ? { importUnfetched } : {}),
    start,
    unread: [...closed, ...unread.map(({ name, why }) => {
      const { herdrSpace, repo } = tagsAt(name);
      return { herdrSpace, repo, why };
    })],
  };
}

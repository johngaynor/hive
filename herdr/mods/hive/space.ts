// Prints the hive space that you are in, as JSON, for the tiles Space and Factory of V3's
// view Settings to draw: its name, its folder, its label in Linear, whether it has a CLAUDE.md, the factory
// that its cards go through, why no card of it starts, which of its repos start
// none since their factory isn't for them, each factory that it can
// name, with its folder and its graph, and whether one of its own is behind the
// shared repo that it imports, by what hive last kept of GitHub's answer, since this
// doesn't ask, each link in its repos/, with the repo's main folder, its Linear team,
// whether a watch runs for it and its label, or why it can't be used, and the
// designs that it names, with when each was saved. It is null when you are in none,
// and why in its place when hive can't tell which one it is. A link in repos/ whose
// name starts with a dot, such as .DS_Store, is left out when it leads to no repo.
// It asks no network for a repo's team, which it reads as origin was last fetched.
//
// What is only drawn has signs for its control characters, as plain in
// src/plain.ts puts them. The names of the space, its factories and its links, the
// folders of the space and its factories, and the links of its designs are as they
// are on the disk, since space.js gives them back to hive to act on, or tells
// factories apart by them. Beside each of these that it also draws and that has a
// control character is one with signs, such as `shownName`, to draw.
//
// It is given the name of the space of the repo you are in, or "" when the panel
// can't tell that, and the folder of the Herdr space, or "". The folder counts
// when no space has that name: a space's own folder is that space, also with no
// repo or with links that hive can't use, and one in a checkout is in the space
// that links to its repo. space.js draws it.

import { homedir } from "node:os";
import path from "node:path";
import { placeAcross, watchesOf } from "../../../src/card/overview.ts";
import type { RepoWatch } from "../../../src/card/overview.ts";
import { HiveError, saidBy } from "../../../src/error.ts";
import { checkoutOf } from "../../../src/git/git.ts";
import { worktreesOf } from "../../../src/git/worktree.ts";
import { plain } from "../../../src/plain.ts";
import { DESIGN_KINDS, savedDesign, spaceNamed, whenSaved } from "../../../src/repo/design.ts";
import type { DesignKind, NamedDesign } from "../../../src/repo/design.ts";
import { SpacesUnread, eachLink, hasSeveralRepos, listSpaces, spaceAt, spaceDesigns, spaceOf, spacesWith } from "../../../src/space/space.ts";
import type { FactoryListing, LinkOrWhy, SpaceListing } from "../../../src/space/space.ts";

/** A space as the tile shows it. */
export interface ShownSpace {
  name: string;
  /** The name with signs, when it has a control character. So are the others that start with `shown`. */
  shownName?: string;
  folder: string;
  shownFolder?: string;
  /** The label in Linear that its issues need, `Space/<name>`. */
  label: string;
  claudeMd: boolean;
  /** The factory that its hive.yaml names, in hive's words, such as "hive's factory default", when there is such a one. When each of its repos goes through one of its own, it has all of these, with commas between. */
  uses?: string;
  /** What is wrong with what its hive.yaml names as its factory, so that no card of it starts, or none of some of its repos, when each goes through one of its own. When it is so only as origin was last fetched, a card may start all the same. */
  problem?: string;
  /** Each repo, by its link, that starts no card since its factory isn't for it, with why, when there is any and `problem` doesn't say so. */
  notFor?: SpaceListing["notFor"];
  /** Its own factories, then those that its repos hold, each with that repo's name as `repo`, and then hive's, each with its graph, or with what is wrong with it when it can't be used. One of its own is `behind` when the space or one of its repos uses it and it imports another commit of a shared repo than the newest one that hive kept. hive's move only with hive, and a repo's with the repo, so these never say it. */
  factories: (Pick<FactoryListing, "name" | "whose" | "repo" | "folder" | "called" | "used" | "graph" | "problems"> & { shownName?: string; behind?: true })[];
  /** Each link in its repos/, in order, also one that can't be used, but for one whose name starts with a dot and that leads to no repo. */
  repos: ShownRepo[];
  /** Why its repos/ can't be read, when it can't. `repos` is then empty. */
  reposProblem?: string;
  /** Each kind of design, with the link that its hive.yaml names, if any, and when it was saved from that link, such as "2026-12-19 16:46 UTC", if it was, or as `problem` why its files can't be read. */
  designs?: { kind: DesignKind; link?: string; shownLink?: string; saved?: string; problem?: string }[];
  /** Why there are no `designs`, when its hive.yaml can't be read or the `design` in it can't be used. */
  designsProblem?: string;
}

/** A link in the space's repos/ as the tile shows it: a repo that can be used, or why it can't. */
export type ShownRepo =
  | {
      name: string;
      shownName?: string;
      /** The repo's main folder. */
      main: string;
      /** The key of the Linear team that its hive.yaml names in `issues`, on origin's default branch as last fetched, or null when it names none or that can't be read. */
      team: string | null;
      teamProblem?: string;
      watch: RepoWatch;
      /** The label in Linear that its issues need, `Repo/<name>`, when the space has several repos. */
      label?: string;
    }
  | { name: string; shownName?: string; main?: string; problem: string };

/** `value` with signs for the control characters in each text of it, for what is only drawn. */
function signs<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, each) => (typeof each === "string" ? plain(each) : each));
}

/** `text` with signs, as `key`, when it has a control character, for what is printed as it is and also drawn. */
function shownAs<K extends string>(key: K, text: string): { [key in K]?: string } {
  const shown = plain(text);
  return shown === text ? {} : ({ [key]: shown } as { [key in K]?: string });
}

/** The space called `name`, or else the one that `folder` is of, or null when that is in none. It throws a HiveError when `folder` is in a checkout whose repo is in several, or when the spaces can't be read. */
function spaceHere(name: string, folder: string): ShownSpace | null {
  const spaces = listSpaces();
  const named = spaces.find((space) => space.name === name);
  if (named !== undefined) return shownOf(named);
  const of = folder === "" ? null : folderOfSpace(folder);
  const found = of === null ? undefined : spaces.find((space) => space.name === path.basename(of));
  return found === undefined ? null : shownOf(found);
}

/** The folder of the space that `folder` is of, or null when it is in none. */
function folderOfSpace(folder: string): string | null {
  const own = spaceAt(folder); // Its repos/ isn't read, so a link there that hive can't use doesn't keep the tile from showing the space.
  if (own !== null) return own;
  const checkout = checkoutOf(folder);
  if (checkout === null) return null;
  const { repo } = worktreesOf(checkout);
  if (spacesWith(repo, path.join(homedir(), ".hive/spaces")).length === 0) return null;
  return spaceOf(checkout); // It says why when there are several.
}

function shownOf({ name, folder, claudeMd, uses, problem: own, repos = [], notFor, shared = [], factories }: SpaceListing): ShownSpace {
  const behind = new Set(shared.flatMap(({ factory, commit, newest = commit }) => (newest === commit ? [] : [factory])));
  // When `factory` names one that each of several repos holds itself, the space has none, and each of these has its own.
  const going = repos.filter(({ byFactory }) => byFactory);
  const called = [uses, ...going.map((repo) => repo.uses)].flatMap((used) => (used === undefined ? [] : [used.called])).join(", ");
  const problem = [own, ...going.map((repo) => repo.problem)].filter((each) => each !== undefined).join("\n");
  return {
    name,
    ...shownAs("shownName", name),
    folder,
    ...shownAs("shownFolder", folder),
    ...signs({ label: `Space/${name}`, claudeMd, ...(called === "" ? {} : { uses: called }), ...(problem === "" ? {} : { problem }), ...(notFor === undefined ? {} : { notFor }) }),
    factories: factories.map(({ name, whose, repo, folder, called, used, graph, problems }) => ({ name, ...shownAs("shownName", name), folder, ...signs({ whose, ...(repo === undefined ? {} : { repo }), called, used, ...(whose === "space" && behind.has(folder) ? { behind: true as const } : {}), ...(graph === undefined ? {} : { graph }), ...(problems === undefined ? {} : { problems }) }) })),
    ...reposOf(folder),
    ...shownDesigns(folder),
  };
}

/** The links in the repos/ of the space in `folder` that eachLink gives, or why that can't be read. */
function reposOf(folder: string): Pick<ShownSpace, "repos" | "reposProblem"> {
  try {
    const several = hasSeveralRepos(folder); // Not linkedRepos, which throws for a link that leads to itself, and leaves out a repo that hive can't use, as while its own git folder has a commondir.
    return { repos: eachLink(folder).map((link) => repoOf(link, several)) };
  } catch (error) {
    if (!(error instanceof SpacesUnread)) throw error;
    return { repos: [], reposProblem: plain(error.why) };
  }
}

function repoOf({ name, main, why }: LinkOrWhy, several: boolean): ShownRepo {
  const named = { name, ...shownAs("shownName", name) };
  if (why !== null) return { ...named, ...signs({ ...(main === null ? {} : { main }), problem: why }) };
  return { ...named, ...signs({ main, ...teamOf(main), watch: watchesOf([{ name, folder: main }], [])[0]!, ...(several ? { label: `Repo/${name}` } : {}) }) };
}

/** The Linear team of the repo in `main`, or why it can't be read. `github` is no team. */
function teamOf(main: string): { team: string | null; teamProblem?: string } {
  try {
    const place = placeAcross(main);
    return { team: place === "github" ? null : place };
  } catch (error) {
    return { team: null, teamProblem: saidBy(error) }; // Any error, as one from git, which isn't a HiveError.
  }
}

/** The designs that the hive.yaml of the space in `folder` names, or why they can't be told, which is no reason not to show the rest of the space. */
function shownDesigns(folder: string): Pick<ShownSpace, "designs" | "designsProblem"> {
  try {
    const named = spaceNamed(folder, spaceDesigns(folder), {});
    const designs = DESIGN_KINDS.map((kind) => {
      const one = named[kind];
      if (one === undefined) return { kind };
      return { kind, link: one.link, ...shownAs("shownLink", one.link), ...signs(whetherSaved(kind, one)) };
    });
    return { designs };
  } catch (error) {
    if (error instanceof SpacesUnread) return { designsProblem: plain(`${path.join(folder, "hive.yaml")} can't be read, so hive can't tell which designs it names: ${error.why}`) }; // Its message is about the factory.
    if (!(error instanceof HiveError)) throw error;
    return { designsProblem: plain(error.message) };
  }
}

/** When the design `one` was saved, if it was, or why the file system didn't let hive look at its files. */
function whetherSaved(kind: DesignKind, one: NamedDesign): { saved?: string; problem?: string } {
  try {
    const saved = savedDesign(kind, one);
    return saved === null ? {} : { saved: whenSaved(saved.at) };
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === undefined) throw error;
    return { problem: message };
  }
}

function said(name: string, folder: string): { space: ShownSpace | null } | { problem: string } {
  try {
    return { space: spaceHere(name, folder) };
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    return { problem: plain(error.message) };
  }
}

const [name = "", folder = ""] = process.argv.slice(2);
console.log(JSON.stringify(said(name, folder)));

// What the tool list_spaces of hive remote gives: each space with its repos, and why
// one of these can't be used. Each field is picked by itself, since what space.ts
// gives of a space also has folders, and advice with commands in it.
//
// Also has what the tools that take a space share with it: which spaces there are,
// what is said when one is asked for that there is none of, and the folders of a
// space's links, which are to be kept out of an answer.

import { homedir } from "node:os";
import path from "node:path";
import { saidBy } from "../error.ts";
import { LEADS } from "../factory/factory.ts";
import { besides, worktreesOf } from "../git/worktree.ts";
import { SpacesUnread, UnusableFactory, eachLink, eachSpace, isMisnamed, missingFrom, listSpaces as readSpaces } from "../space/space.ts";
import type { LinkOrWhy, SpaceListing } from "../space/space.ts";
import { ToolFailed, hiding, ownTokens, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** A space or a repo of one, by name, and what hive finds wrong with it, or null when that is nothing. A repo with null may still start no card, such as when its space's factory can't be used or it is in another space too. */
interface Told {
  name: string;
  why: string | null;
}

/** Each space, and what is wrong with it or a repo of it. Throws a ToolFailed when hive can't read the spaces, or what is to be kept out of the answer. */
export function listSpaces(): { spaces: (Told & { repos: Told[] })[] } {
  const tokens = ownTokens();
  const spaces = spacesOrFail(tokens);
  /** Those that are to be kept out of the texts. */
  const folders = spaces.flatMap(({ folder }) => foldersAt(folder));
  const listings = listingsOrFail(tokens, folders);
  const found = spaces.map(({ name, folder, why }): Told & { repos: Told[] } => {
    if (why !== null) return { name, why, repos: [] };
    const listing = listings.find((one) => one.name === name);
    if (listing === undefined) return { name, why: "it isn't there any more", repos: [] };
    folders.push(...listing.factories.map((factory) => factory.folder));
    const { links, unread } = linksOf(folder);
    folders.push(...links.flatMap((link) => foldersOf(folder, link)));
    const none = links.some((link) => link.why === null) ? null : "The space has no repo that hive can use.";
    return { name, why: whyOf(listing, listing) ?? unread ?? none, repos: links.map((link) => ({ name: link.name, why: link.why ?? whyNoCard(link, links, listing) })) };
  });
  const hidden = hiding(tokens, folders); // Only here are all of them known.
  const told = ({ name, why }: Told): Told => ({ name: shown(name, hidden), why: why === null ? null : reason(why, hidden) });
  return { spaces: found.map((space) => ({ ...told(space), repos: space.repos.map(told) })) };
}

/** What eachSpace gives. Throws a ToolFailed when the spaces can't be read. */
export function spacesOrFail(tokens: string[]): ReturnType<typeof eachSpace> {
  try {
    return eachSpace();
  } catch (error) {
    throw asFailed(error, tokens, [".hive", ".hive/spaces"].flatMap((name) => missingFrom(path.join(homedir(), name)) ?? []));
  }
}

/** Throws a ToolFailed that names the spaces when `asked` is no name of one of them. */
export function refuseOther(asked: unknown, spaces: ReturnType<typeof spacesOrFail>, tokens: string[]): void {
  if (spaces.some(({ name }) => name === asked)) return;
  const hidden = hiding(tokens, spaces.map(({ folder }) => folder));
  const wrong = typeof asked === "string" ? `There is no space "${shown(asked, hidden)}".` : "space is to be the name of a space, as text.";
  throw new ToolFailed(`${wrong} ${spaces.length === 0 ? "There are no spaces." : `The spaces are: ${spaces.map(({ name }) => shown(name, hidden)).join(", ")}.`}`);
}

/** What listSpaces of space.ts gives. Throws a ToolFailed when it can't read a space at all, as one that is a link to itself. */
function listingsOrFail(tokens: string[], folders: string[]): SpaceListing[] {
  try {
    return readSpaces();
  } catch (error) {
    throw asFailed(error, tokens, folders);
  }
}

/** A ToolFailed in place of a SpacesUnread, without `folders` in its text. Any other error stays as it is. */
function asFailed(error: unknown, tokens: string[], folders: string[]): unknown {
  return error instanceof SpacesUnread ? new ToolFailed(`hive can't read your spaces: ${reason(error.why, hiding(tokens, folders))}`) : error;
}

/** Why factoryOf threw `error` in place of giving a repo's factory, fit to give: as list_spaces says it when the factory can't be used, or else in the first sentence of hive's own words, such as that the repo is in another space too. It goes by the error alone, since a second read can find something else, as when git words a failed fetch in another way, or can fail on another space. */
export function asListed(error: unknown, hidden: Hidden): string {
  return reason(error instanceof UnusableFactory ? unusable(error.factory, error.problems) : unquoted(saidBy(error)), hidden);
}

/** The folder of a space, and where it leads when that isn't there. */
export function foldersAt(space: string): string[] {
  return [space, missingFrom(space)].filter((folder) => folder !== null);
}

/** The folders that a text about a link of the space in `space` can name: where it leads, and when git opens that, the repo's main folder, which may be another one, and its worktrees. */
export function foldersOf(space: string, { name, main, why }: LinkOrWhy): string[] {
  const leadsTo = main ?? missingFrom(path.join(space, "repos", name));
  const known = leadsTo === null ? [] : [leadsTo, besides(leadsTo)];
  if (why !== null) return known;
  try {
    const closed: string[] = [];
    const { repo, worktrees } = worktreesOf(main, ({ folder }) => closed.push(folder));
    return [...known, repo, besides(repo), ...worktrees.map(({ folder }) => folder), ...closed];
  } catch {
    return known; // git can't list them, which whoever reads the repo's cards says.
  }
}

/** The links of the space in `folder`, or none and why they can't be read. */
export function linksOf(folder: string): { links: LinkOrWhy[]; unread: string | null } {
  try {
    return { links: eachLink(folder), unread: null };
  } catch (error) {
    return { links: [], unread: error instanceof SpacesUnread ? error.why : saidBy(error) };
  }
}

/** Why no card of the repo that `link` leads to starts, by what the space's hive.yaml names for that repo alone, or since its factory isn't for the repo. Null when neither is so. What it names for another link to the same repo counts for this one too. */
function whyNoCard(link: LinkOrWhy, links: LinkOrWhy[], listing: SpaceListing): string | null {
  const repos = listing.repos ?? [];
  const leadsToSame = (name: string) => links.some((other) => other.name === name && other.main === link.main);
  const named = repos.find(({ name }) => name === link.name) ?? repos.find((repo) => !isMisnamed(repo) && leadsToSame(repo.name));
  return (named === undefined ? null : whyOf(named, listing)) ?? listing.notFor?.find(({ name }) => name === link.name)?.why ?? null;
}

/** The files or folders that a problem of a factory starts with, each before a colon, but the last maybe before a space, where the key in it follows. More than one is of an import file, and then one of the factory that it imports. */
const PLACES = /^(?:[\w@./-]*[./][\w@./-]*: )*(?:[\w@./-]*[./][\w@./-]*(?=:)|[\w@./-]*\.(?:ya?ml|md)(?= ))/;

/** Where resolveFactory quotes what a hive.yaml names as a factory, up to the end, when that isn't one plain word, maybe after a prefix. */
const NO_NAME = /names the factory (?![\p{L}\p{N}_.-]+(?::[\p{L}\p{N}_.-]+)?, (?:which neither |but (?:the space has|hive ships) no |but the repo [\p{L}\p{N}_.-]+ has no folder |but [\p{L}\p{N}_.-]+: is no )).*/su;

/** A problem with what a hive.yaml names as a factory, without why the file isn't YAML, and without what it names when that is no plain word, since each can quote a line with a command or a key in it. */
const unquoted = (problem: string): string => problem.replace(/(\/hive\.yaml isn't YAML): .*/s, "$1.").replace(NO_NAME, "names a factory that hive can't find.");

/** The problem of what is named for a space or a repo, or null. When it is that the factory can't be used, which hive's first sentence doesn't say, it is given as unusable has it, and any other as unquoted does. */
function whyOf({ uses, problem }: Pick<SpaceListing, "uses" | "problem">, { factories }: SpaceListing): string | null {
  if (problem === undefined) return null;
  const problems = factories.find(({ folder }) => folder === uses?.folder)?.problems;
  return uses === undefined || problems === undefined ? unquoted(problem) : unusable(uses.name, problems);
}

/** That the factory called `name` can't be used for `problems`, with the file or folder that hive's first reason starts with, which may be fine itself, as when git can't fetch what it names. The rest of the reason isn't given, since it can quote a file. */
function unusable(name: string, problems: string[]): string {
  const first = problems.find((one) => !one.endsWith(LEADS)) ?? "";
  const [places] = PLACES.exec(first) ?? [];
  if (places === undefined) return `Its factory ${name} can't be used.`;
  const isUnfetched = first.startsWith(": git couldn't fetch ", places.length);
  return `Its factory ${name} can't be used: ${isUnfetched ? `git couldn't fetch what ${places} names` : `hive's reason is about ${places}`}.`;
}

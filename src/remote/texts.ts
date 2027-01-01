// Makes a text fit to leave the computer in an answer of hive remote. hive's own
// tokens show as <token> and paths as <path>, links stay whole, and a long text
// is cut. What is hidden goes first, so that no cut leaves half of it. IP addresses
// show as <address> where a tool asks for that.

import { readFileSync, realpathSync } from "node:fs";
import { isIPv4, isIPv6 } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError } from "../error.ts";
import { plain } from "../plain.ts";
import { dispatcherFile } from "../runner/reach.ts";
import { remoteFile } from "./files.ts";

/** Why a tool can't answer, in words that are fit for the client. */
export class ToolFailed extends HiveError {}

/** What is kept out of a text. */
export interface Hidden {
  tokens: string[];
  /** Finds the folders that are known, each with what follows it in a path. */
  folders: RegExp;
  /** Whether each IP address is kept out too, which the texts of a card keep. */
  addresses?: true;
  /** Takes out what only one tool hides, also from links, once the tokens and paths are out, so that it leaves no half of a path. */
  more?: (text: string) => string;
}

/** The most characters of a text that are given. */
const LONGEST = 4000;

/** The marks that quote. */
const QUOTES = "\"'`“”‘’";

/** What a path goes on with. An angle bracket ends it, as in HTML, unless it is that of a hidden token. */
const REST = `(?:<token>|[^\\s<>${QUOTES}])*`;

/** What a path starts after, but for the start of the text, a colon and file://. Not a star or an @, since a glob of a repo can have the one and an import there the other, as in `@/ui/button`. */
const BEFORE = `\\s${QUOTES}([{<>=,;|`;

/** A word that starts with /, ~/ or //, as Claude Code's rules write a whole path. After a colon it is no //, which would be a link's. */
const PATH = new RegExp(`(?:(?<=^|[${BEFORE}:]|file://)~?/|(?<=^|[${BEFORE}])//)(?!/)${REST}`, "gu");

/** A link, up to the next space or quote, or to an angle bracket. */
const LINK = new RegExp(`(https?://[^\\s<>${QUOTES}]+)`, "giu");

/** hive's own tokens that are on this computer: hive remote's two and the dispatcher's two. Throws a ToolFailed when one is there and can't be read. */
export function ownTokens(): string[] {
  return [remoteFile("token"), remoteFile("act-token"),dispatcherFile("token"), dispatcherFile("own-token")].flatMap((file) => {
    try {
      const token = readFileSync(file, "utf8").trim();
      return token === "" ? [] : [token];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new ToolFailed("hive can't read one of its own tokens, so it can't keep it out of an answer.");
    }
  });
}

/** What is to be kept out of a text: the tokens, the home folder and these folders. Each folder is also found by its real path, and one in the home folder as `~/`. A path to any other place is found by its look, but only up to a space in it. */
export function hiding(tokens: string[], folders: string[]): Hidden {
  const homes = bothOf(homedir());
  const all = [...homes, ...folders.flatMap(bothOf)].flatMap((folder) => {
    const home = homes.find((home) => folder.startsWith(`${home}/`));
    return home === undefined ? [folder] : [folder, `~${folder.slice(home.length)}`];
  });
  const known = [...new Set(all.map(plain))].filter((folder) => folder !== "/").sort((a, b) => b.length - a.length); // The longest first, since one may be the start of another.
  const name = "\\p{L}\\p{N}_\\-"; // What a folder's name would go on with, so that it is another's.
  const any = (some: string[]) => some.map((folder) => folder.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("|") || "(?!)"; // With none, nothing is found.
  const isDeep = (folder: string) => /^\/[^/]+\//.test(folder);
  // One such as /Users/me is hidden wherever it is, as in -L/Users/me/lib. One such as /root or ~/api only as a word's start, since src/root/ has it too.
  return { tokens, folders: new RegExp(`(?:(?:${any(known.filter(isDeep))})|(?:(?<=file://)|(?<![${name}.~/]))(?:${any(known.filter((folder) => !isDeep(folder)))}))(?![${name}])${REST}`, "gu") };
}

/** The folder as it is given and by its real path, which is left out when there is none, as of a folder that is gone. */
function bothOf(folder: string): string[] {
  try {
    return [folder, realpathSync.native(folder)];
  } catch {
    return [folder];
  }
}

/** The text with nothing in it that is hidden, cut when it is long. */
export function shown(text: string, hidden: Hidden): string {
  return cut(clean(text, hidden));
}

export const shownOrNull = (text: string | null, hidden: Hidden) => (text === null ? null : shown(text, hidden));

/** The first line of the text, as shown gives it. */
export function firstLine(text: string, hidden: Hidden): string {
  return cut(lineOf(clean(text, hidden)));
}

/** The first line of a text in hive's own words, as shown gives it, with no command and no process id in it, as unnamed has it. `said` is a part of it that a step said, which stays as it is but for what is hidden. It counts as hive's words when the text doesn't have it. */
export function ownLine(text: string, said: string | null, hidden: Hidden): string {
  return cut(wholeOwnLine(text, said, hidden));
}

/** What ownLine gives, and after an empty line all of `more`, which a step said, as shown gives it. The two are cut as one. */
export function ownLineAnd(text: string, said: string | null, more: string, hidden: Hidden): string {
  return cut(`${wholeOwnLine(text, said, hidden)}\n\n${clean(more, hidden)}`);
}

function wholeOwnLine(text: string, said: string | null, hidden: Hidden): string {
  const own = (part: string) => unnamed(clean(part, hidden));
  const at = said === null ? -1 : text.indexOf(said);
  if (said === null || at === -1) return lineOf(own(text));
  return lineOf(own(text.slice(0, at)) + clean(said, hidden) + own(text.slice(at + said.length)));
}

/** The first sentence of a reason that hive gives, as ownLine gives it, since what follows it is for whoever is at this computer. */
export function reason(text: string, hidden: Hidden): string {
  const line = lineOf(unnamed(clean(text, hidden)));
  return cut(/^.*?\.(?=\s|$)/u.exec(line)?.[0] ?? line);
}

/** A command that failed, in node's words for that. It ends with its line, or where hive goes on after it: with a link, `and` or `but` after a comma, with where the card's worktree is to go back to, or with a full stop before what a step said. */
const FAILED = /Command failed: .*?(?=, (?:https?:\/\/|and |but )| \(its worktree is |\. $|$)/gm;

/** A text of hive's own without a command that failed, and without the id that lock.ts gives of a process. */
function unnamed(text: string): string {
  return text.replace(FAILED, "a command failed").replace(/\bthe process \d+/g, "a process");
}

const lineOf = (text: string) => text.split("\n", 1)[0]!;

/** The text with `<token>` in place of each of `tokens`, and all else as it is. */
export function withoutTokens(text: string, tokens: string[]): string {
  return tokens.reduce((left, token) => left.replaceAll(token, "<token>"), text);
}

function clean(text: string, { tokens, folders, addresses, more = (left) => left }: Hidden): string {
  const left = withoutTokens(plain(text), tokens).split(LINK).map((part, i) => (i % 2 === 1 ? part : part.replace(folders, asPath).replace(PATH, (word) => (hasTwoParts(word) ? asPath(word) : word)))).join(""); // Every second part is a link.
  return more(addresses ? withoutAddresses(left) : left);
}

/** What may be an IPv6 address: a word, or the part of one between an @, a quote or a bracket. */
const WORD = new RegExp(`[^\\s@()[\\]<>${QUOTES}]+`, "gu");

/** What may be an IPv4 address, also within a word, with the port after it. */
const DOTTED = /(?<!\d|\d\.)(\d{1,3}(?:\.\d{1,3}){3})(?!\d|\.\d)(?::\d+)?/g;

/** The text with `<address>` in place of each IP address, and of the port after an IPv4 one. */
function withoutAddresses(text: string): string {
  return text
    .replace(WORD, (word) => {
      const marks = isIPv6(word) ? "" : /[.,;:!?]*$/.exec(word)![0]; // Those at its end are the sentence's, unless they are the address's own.
      return isIPv6(word.slice(0, word.length - marks.length)) ? `<address>${marks}` : word;
    })
    .replace(DOTTED, (found, address: string) => (isIPv4(address) ? "<address>" : found));
}

/** `<path>` in place of a path, with the marks at its end that are the sentence's and not the path's. */
function asPath(found: string): string {
  return `<path>${/[.,;:!?)\]}]*$/.exec(found)![0]}`;
}

/** Whether a word is a path and not a route, such as /mcp. The ~ counts as a part. */
function hasTwoParts(word: string): boolean {
  return word.replace(/[.,;:!?)\]}]*$/, "").split("/").filter((part) => part !== "").length >= 2;
}

/** The text, or when it is longer its first `most` characters and how many it has. */
export function cut(text: string, most = LONGEST): string {
  const characters = [...text]; // Whole ones, where a string has two units for some.
  return characters.length <= most ? text : `${characters.slice(0, most).join("")} … (cut, ${characters.length.toLocaleString("en-US")} characters in all)`;
}

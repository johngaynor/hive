// Notes where the git folders of a worktree are as hive makes it, and refuses to
// go on there once the worktree leads to others. Whoever can write the
// worktree's .git could otherwise have hive's git, which runs outside every
// sandbox, obey the settings of a git folder of their own. The notes are in
// ~/.hive, where nothing in a sandbox can write. A commondir in a repo's own git
// folder has git obey other settings too. None is to be there, so this refuses
// to go on in the repo's main folder while there is one, with no note of it. This
// only reads files, and starts no git.

import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { HiveError, saidBy } from "../error.ts";
import { hiveFolder, read, save } from "../files.ts";
import { plain } from "../plain.ts";

/** A checkout and its git folders, as they are to be. */
export interface GitPlace {
  folder: string;
  /** Its own git folder. */
  gitDir: string;
  /** The one that all the repo's worktrees share, where git finds their settings and hooks. */
  commonDir: string;
}

/** The file that leads elsewhere than it is to, and where, or null when it leads nowhere. When it can't be read as a path, `unread` says why. */
interface Astray {
  file: ".git" | "commondir";
  to: string | null;
  unread?: string;
}

/** That hive runs no git in a worktree, since it leads to other git folders than hive noted, or its note can't be read. */
export class NoGitThere extends HiveError {
  /** The worktree. */
  folder: string;
  /** Whether it has no .git at all, as while hive removes the worktree. */
  gone: boolean;

  constructor(message: string, folder: string) {
    super(message);
    this.folder = folder;
    this.gone = tried(() => (lstatSync(path.join(folder, ".git")), folder)) === null;
  }
}

/** That hive runs no git in a repo's main folder, since the repo's own git folder has a commondir. */
export class NoGitInMain extends HiveError {
  /** The main folder. */
  folder: string;
  /** The repo's own git folder. */
  gitDir: string;
  /** Whether git, on its way up from the folder where it was to start, comes to the git folder itself, and not to a .git that is that folder or leads to it. Git then takes no folder on that way for the checkout. */
  inGitFolder: boolean;

  constructor(message: string, folder: string, gitDir: string, inGitFolder: boolean) {
    super(message);
    this.folder = folder;
    this.gitDir = gitDir;
    this.inGitFolder = inGitFolder;
  }
}

/** That git can't go through the worktrees of a repo, since the commondir of one of them, or one in the repo's own git folder, can't be read or names no folder. git fails at such a one, or waits for good when it is a named pipe, whichever worktree it is asked about. */
export class NoListing extends HiveError {
  /** The shared git folder of the repo. */
  shared: string;

  constructor(message: string, shared: string) {
    super(message);
    this.shared = shared;
  }
}

/** The folder of ~/.hive that has the notes. */
const PLACES = "git-places";

/** Notes where the worktree in `folder`, which hive has just made, has its git folders, over any older note. Only what makes a worktree may call it, since a .git that was replaced later would be noted as the right one. */
export function notePlace(folder: string): void {
  const gitDir = real(gitDirOf(folder));
  const place: GitPlace = { folder: real(folder), gitDir, commonDir: real(commonDirOf(gitDir)) };
  hiveFolder(PLACES);
  save(noteOf(place.folder), `${JSON.stringify(place, null, 2)}\n`);
}

/** Removes the note of the worktree that was in `folder`, if there is one. */
export function forgetPlace(folder: string): void {
  rmSync(noteOf(realOrGone(folder)), { force: true });
}

/**
 * Throws a NoGitThere when `folder` is in a worktree that hive noted, and that no
 * longer leads to its git folders. It goes by the nearest folder upwards with a
 * note, whatever .git is on the way there, since git passes by one that it can't
 * use. A worktree with no note is let be, and gets none. So is a folder that
 * can't be entered, where no git can start either.
 *
 * Throws a NoGitInMain when `folder` is in a repo's main folder whose git folder
 * has a commondir. For this it goes by the nearest folder upwards that has a git
 * folder or is one, as usedIn says, and by none above that, nor by one in or
 * above a folder with a note.
 */
export function checkPlace(folder: string): void {
  let at: string;
  try {
    at = real(folder);
    lstatSync(path.join(at, ".git"), { throwIfNoEntry: false });
  } catch {
    return;
  }
  const passed: string[] = [];
  let used: Used | null = null;
  for (; ; passed.push(at), at = path.dirname(at)) {
    const place = notedIn(at);
    if (place !== null) {
      const astray = leadsAstray(place);
      if (astray !== null) throw new NoGitThere(refusal(place, astray), at);
      return;
    }
    if (used === null) {
      used = usedIn(at);
      if (used !== null && used.isOwn && hasCommonDir(used.gitDir)) {
        throw new NoGitInMain(commonDirRefusal(at, used.gitDir), at, used.gitDir, used.isItself || passed.includes(used.gitDir));
      }
    }
    if (path.dirname(at) === at) return;
  }
}

/** The git folder that git goes by in a folder, as its real path, whether it is a repo's own, and not that of a worktree, and whether it is that folder itself, with no .git that leads to it. */
interface Used {
  gitDir: string;
  isOwn: boolean;
  isItself: boolean;
}

/**
 * The git folder of `folder`, a real path, or null when it has none. That is
 * `folder` itself when isItsMain says so and its .git leads to none. A .git leads
 * to none when that has no HEAD or can't be looked into. Git passes by such a
 * .git, or fails at it, but for one that names a path that isn't UTF-8 or has a
 * NUL in it, which git goes by. HEAD may be a link to a branch that has no file,
 * which git takes too, so where it leads doesn't count. A .git that is itself a
 * folder is the repo's own, whatever `folder` is called. The folder with the
 * worktrees' git folders may be a link to elsewhere, so both the path that .git
 * names and the real one count.
 */
function usedIn(folder: string): Used | null {
  const led = tried(() => {
    const named = gitDirOf(folder);
    const gitDir = real(named);
    lstatSync(path.join(gitDir, "HEAD"));
    return { gitDir, isOwn: lstatSync(path.join(folder, ".git")).isDirectory() || !(isOfWorktree(named) || isOfWorktree(gitDir)), isItself: false };
  });
  return led ?? (isItsMain(folder) ? { gitDir: folder, isOwn: true, isItself: true } : null);
}

/**
 * Whether `folder`, a real path, is itself a repo's own git folder under another
 * name than .git, as git init --separate-git-dir makes one. Git takes such a
 * folder for the repo's main folder. It knows it by its HEAD, and by an objects
 * and a refs that it can enter, which it looks for in the folder that a commondir
 * names. At a commondir that names none, git fails, and looks no further up. A
 * bare repo is one too. One called .git counts as the folder that it is in, and
 * that of a worktree as the one that it is in.
 */
function isItsMain(folder: string): boolean {
  if (path.basename(folder) === ".git" || isOfWorktree(folder) || !hasHead(folder)) return false;
  const common = tried(() => real(commonDirOf(folder)));
  return common === null || ["objects", "refs"].every((name) => tried(() => (accessSync(path.join(common, name), constants.X_OK), name)) !== null);
}

/** Whether git takes the HEAD in `folder` for that of a git folder, so that a folder that only looks like one doesn't end the way up: a link to a path that starts with refs/, which needn't be there, or a file that names such a ref or starts with a commit's hash. Its bytes are read as latin1, since a branch's name needn't be UTF-8. */
function hasHead(folder: string): boolean {
  const head = path.join(folder, "HEAD");
  const names = tried(() => {
    if (lstatSync(head).isSymbolicLink()) return readlinkSync(head).startsWith("refs/");
    return lstatSync(head).isFile() && /^(ref:[ \t\r\n]*refs\/|[0-9a-fA-F]{40})/.test(readFileSync(head, "latin1"));
  });
  return names === true;
}

/** Whether the path `gitDir` is right in the `worktrees` of a git folder, where git makes the git folders of a repo's worktrees. That folder has a HEAD, which another folder with a `worktrees` in it has not. */
function isOfWorktree(gitDir: string): boolean {
  const worktrees = path.dirname(gitDir);
  return path.basename(worktrees) === "worktrees" && tried(() => lstatSync(path.join(path.dirname(worktrees), "HEAD"))) !== null;
}

/** Whether the git folder `gitDir` has anything called commondir, also a link that leads nowhere. It isn't opened, since a read of a pipe may never end. */
function hasCommonDir(gitDir: string): boolean {
  return lstatSync(path.join(gitDir, "commondir"), { throwIfNoEntry: false }) !== undefined;
}

/** What to say of a repo's main folder whose git folder has a commondir, on one line, and with nothing of what that holds. A .git that is a file can name a folder of any name. */
function commonDirRefusal(folder: string, gitDir: string): string {
  const shared = signed(gitDir);
  return `hive runs no git in ${signed(folder)}, since the git folder of its repo, ${shared}, has a commondir, and git would obey the settings of the folder that this names. Only the git folder of a worktree is to have one. Look at what made it, and then remove ${shared}/commondir.`;
}

/** Throws a NoListing when git can't go through the worktrees of the repo that `folder` is in, as it does to list them, to make or remove one, to delete a branch and to fetch. It looks at each of them, with a note or without, and at the repo's own git folder, which git goes through for the main folder. In that folder itself, checkPlace refuses first. */
export function checkListing(folder: string): void {
  const shared = sharedBy(folder);
  if (shared === null) return;
  const named = namedBy(() => commonDirOf(shared));
  if (named.to === null || realOf(named.to) === null) {
    const own = signed(shared);
    throw new NoListing(`git can't go through the worktrees of the repo, since its git folder, ${own}, has a commondir that names no folder or can't be read. Only the git folder of a worktree is to have one. Look at what made it, and then remove ${own}/commondir.`, shared);
  }
  for (const { gitDir } of worktreesIn(shared)) {
    const common = namedBy(() => commonDirOf(gitDir));
    if (common.to !== null && realOf(common.to) !== null) continue;
    const file = path.join(gitDir, "commondir");
    throw new NoListing(`git can't go through the worktrees of the repo, since the commondir of ${gitDir} ${leads(file, common)}, and should lead to ${shared}. To put it right, make ${file} a file with only this line: "${shared}".`, shared);
  }
}

/** The worktrees of the repo whose shared git folder is `shared`, as `git worktree list` gives them, but with no git: each one's own git folder, its folder, and its branch, or null when it is on none, or HEAD names one that git's rules refuse. git leaves out one whose gitdir can't be read too. */
export function worktreesIn(shared: string): { gitDir: string; folder: string; branch: string | null }[] {
  let names: string[];
  try {
    names = readdirSync(path.join(shared, "worktrees"));
  } catch {
    return []; // It has none, or git can't open the folder either.
  }
  return names.flatMap((name) => {
    const gitDir = path.join(shared, "worktrees", name);
    const dotGit = tried(() => lineOf(path.join(gitDir, "gitdir"), ""));
    if (dotGit === null) return [];
    const folder = (path.isAbsolute(dotGit) ? dotGit : path.resolve(gitDir, dotGit)).replace(/\/\.git$/, "");
    return [{ gitDir, folder, branch: branchIn(gitDir) }];
  });
}

/** The branch that the checkout in `folder` is on, as its HEAD names it, or null when that names none that git's rules take, or can't be read. It doesn't follow a branch that is a symbolic ref to another, as `git branch --show-current` does. */
export function branchOf(folder: string): string | null {
  return tried(() => branchIn(gitDirOf(folder)));
}

/** The branch that the HEAD in the git folder `gitDir` names, or null, as for branchOf. As git does, it takes any space around the name, and a link to a path that starts with refs/, which it doesn't read through, since the file there can name another branch. */
function branchIn(gitDir: string): string | null {
  const head = path.join(gitDir, "HEAD");
  const ref = tried(() => {
    const link = lstatSync(head).isSymbolicLink() ? readlinkSync(head) : "";
    return link.startsWith("refs/") ? link : lineOf(head, "ref:").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  });
  const branch = ref?.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
  return branch !== null && canBeBranch(branch) ? branch : null;
}

/** What no name of a branch has, by the rules of `git check-ref-format --branch`. */
const NO_BRANCH = [/^-/, /^HEAD$/, /[\0-\x20\x7f~^:?*[\\]/, /\.\./, /@\{/, /\.$/, /(^|\/)(\.|\/|$)/, /\.lock(\/|$)/];

/** Whether git's rules let a branch have this name. Another in HEAD could have gh take it for something else, such as the URL of a pull request of another repo. */
function canBeBranch(name: string): boolean {
  return !NO_BRANCH.some((rule) => rule.test(name));
}

/**
 * The git folders that `folder` goes by, each by its real path, whatever they are
 * called: the nearest one upwards that git may use, as usedIn says, and each one
 * with a config that a nearer .git leads to, which git can't use. For a worktree's
 * it gives the one that it is in, which all the repo's worktrees share. It
 * follows no commondir, since that may name any folder.
 */
export function gitFoldersOf(folder: string): string[] {
  const found: string[] = [];
  for (const at of upFrom(folder)) {
    const used = usedIn(at);
    if (used !== null) return [...found, used.isOwn || !isOfWorktree(used.gitDir) ? used.gitDir : path.dirname(path.dirname(used.gitDir))];
    const left = tried(() => real(gitDirOf(at)));
    if (left !== null && tried(() => lstatSync(path.join(left, "config"))) !== null) found.push(left);
  }
  return found;
}

/** Whether git, which goes by the git folder `gitDir` in `folder`, went past a .git to come to it, since it can't use that one. */
export function wentPast(folder: string, gitDir: string): boolean {
  const to = realOf(gitDir);
  for (const at of upFrom(folder)) {
    if (at === to) return false;
    if (tried(() => lstatSync(path.join(at, ".git"))) !== null) return tried(() => real(gitDirOf(at))) !== to;
  }
  return false;
}

/** The real path of `folder`, and of each folder above it, from the nearest up. None when it can't be had. */
function upFrom(folder: string): string[] {
  const at = realOf(folder);
  if (at === null) return [];
  const above = path.dirname(at);
  return above === at ? [at] : [at, ...upFrom(above)];
}

/** The shared git folder of the repo that `folder` is in, or null when it is in none, or its files don't say. */
function sharedBy(folder: string): string | null {
  return tried(() => {
    let at = real(folder);
    while (lstatSync(path.join(at, ".git"), { throwIfNoEntry: false }) === undefined) {
      if (isItsMain(at)) return at;
      if (path.dirname(at) === at) throw new NamesNone(`${folder} is in no repo`);
      at = path.dirname(at);
    }
    return real(commonDirOf(real(gitDirOf(at))));
  });
}

/**
 * Which file has the checkout lead to other git folders than those of `place`, or
 * null when none does. One whose .git still names its own git folder, where that
 * is gone or can't be opened, isn't astray: git can't use it either.
 */
export function leadsAstray({ folder, gitDir, commonDir }: GitPlace): Astray | null {
  const named = namedBy(() => gitDirOf(folder));
  if (named.to === null) return { file: ".git", ...named };
  const [own, noted] = [realOf(named.to), realOf(gitDir)];
  if (own === null && noted === null && path.normalize(named.to) === gitDir) return null; // With git's setting for relative paths, it names it with .. in it.
  if (own === null || own !== noted) return { file: ".git", ...named };
  const common = namedBy(() => commonDirOf(own));
  const shared = common.to === null ? null : realOf(common.to);
  return shared !== null && shared === realOf(commonDir) ? null : { file: "commondir", ...common };
}

/** What `find` gives as where a file leads, or null when it fails, with why when that is not that the file is gone or names nothing. */
function namedBy(find: () => string): Omit<Astray, "file"> {
  try {
    return { to: find() };
  } catch (error) {
    return error instanceof NamesNone || (error as NodeJS.ErrnoException).code === "ENOENT" ? { to: null } : { to: null, unread: saidBy(error) };
  }
}

/** That a .git or commondir names no folder. */
class NamesNone extends Error {}

/** What to say of a worktree that leads astray, on one line, since the watch lists it so. */
function refusal({ folder, gitDir, commonDir }: GitPlace, astray: Astray): string {
  const { whose, at, should, line } =
    astray.file === ".git"
      ? { whose: "its .git", at: path.join(folder, ".git"), should: gitDir, line: `gitdir: ${gitDir}` }
      : { whose: "the commondir of its git folder", at: path.join(gitDir, "commondir"), should: commonDir, line: commonDir };
  return `hive runs no git in the worktree ${folder}, since ${whose} ${leads(at, astray)}, and should lead to ${should}. Something has changed it since hive made the worktree, and git would obey the settings there. To put it right, make ${at} a file with only this line: "${line}". If you changed it yourself, as with git worktree repair after you moved the repo, remove hive's note of where it led instead: "${noteOf(folder)}".`;
}

/** What to say of where the .git or commondir at `at` leads. */
function leads(at: string, { to, unread }: Omit<Astray, "file">): string {
  return unread !== undefined ? `can't be read as a path (${unread})` : to === null ? "leads to no git folder" : leadsTo(at, to);
}

/** How the .git or commondir at `at` leads to `to`. That is `at` itself when it is a folder or a link to one, and also when it is a file that names itself. Of a link to a file, it says where the link leads and not what the file has, since whoever made the link may not be able to read that file, such as one with a key in it. */
function leadsTo(at: string, to: string): string {
  const own = lstatSync(at, { throwIfNoEntry: false }); // There is none when a git folder has no commondir.
  if (own?.isSymbolicLink()) return `is a link that leads to ${shown(realOf(at) ?? at)}`;
  return to === at && own?.isDirectory() ? "is a folder itself" : `leads to ${shown(to)}`;
}

/** How much of a path from a .git or commondir is shown. */
const LONGEST = 300;

/** The path that a .git or commondir names, in quotes, on one line, with a sign for each control character, and cut when it is long. Anyone may have written it, and what hive says of it is also in what a chat in a space's folder is told. */
function shown(to: string): string {
  const whole = [...to];
  const cut = whole.length > LONGEST ? `${whole.slice(0, LONGEST).join("")}…` : to;
  return `"${signed(cut).replace(/["\\]/g, "\\$&")}"`; // Without a \ before each \ too, one before a quote would seem to end the path there.
}

/** The text on one line, with a sign for each control character and line break. */
export function signed(text: string): string {
  return plain(text.replace(/[\t\n\r]/g, (mark) => String.fromCharCode(0x2400 + mark.charCodeAt(0))).replace(/[\u2028\u2029]/g, "�")); // plain leaves these.
}

/**
 * The note of the worktree in `folder`, a real path, or null when it has none.
 * Throws a NoGitThere when the note can't be read. When it can't be told whether
 * there is one, as when ~/.hive is closed, only a folder whose .git is a file may
 * have one: a repo's main folder, which has none, works on then.
 */
function notedIn(folder: string): GitPlace | null {
  const file = noteOf(folder);
  try {
    const text = read(file);
    return text === null ? null : { ...(JSON.parse(text) as GitPlace), folder };
  } catch (error) {
    const isSeen = tried(() => (lstatSync(file), file)) !== null;
    if (!isSeen && !lstatSync(path.join(folder, ".git"), { throwIfNoEntry: false })?.isFile()) return null;
    throw new NoGitThere(`hive runs no git in ${folder}, since its note of where the git folder is, ${file}, can't be read: ${saidBy(error)}.`, folder);
  }
}

/** The file with the note of the worktree in `folder`, a real path. */
function noteOf(folder: string): string {
  return path.join(homedir(), ".hive", PLACES, `${createHash("sha256").update(folder).digest("hex")}.json`);
}

/** The git folder that the .git of `folder` is or names. */
function gitDirOf(folder: string): string {
  const dotGit = path.join(folder, ".git");
  if (statSync(dotGit).isDirectory()) return dotGit;
  return from(folder, lineOf(dotGit, "gitdir: "));
}

/** Whether the .git of `folder` leads to a git folder that has a commondir, as that of a worktree does. A repo's own is to have none, and while it has one, this takes the repo's main folder for a worktree too. False when that can't be told, as when that git folder is gone. */
export function namesWorktree(folder: string): boolean {
  return tried(() => (lstatSync(path.join(gitDirOf(folder), "commondir")), folder)) !== null;
}

/** The shared git folder that the git folder `gitDir`, a real path, names. A repo's own names none, and is that itself. */
function commonDirOf(gitDir: string): string {
  const file = path.join(gitDir, "commondir");
  return lstatSync(file, { throwIfNoEntry: false }) === undefined ? gitDir : from(gitDir, lineOf(file, ""));
}

/** The path `to`, as a file in `folder` names it. Each .. stays in it, which path.resolve would take off as text: after a link, the system goes up from where the link leads, and git goes by that. */
function from(folder: string, to: string): string {
  return path.isAbsolute(to) ? to : `${folder}/${to}`;
}

/** What the file has after `start`, just as git takes it: all of it but the ends of lines at its end. Git keeps a space there, so that it names another folder. Throws when it is no regular file, before it reads any of it, since a read of a pipe or a device may never end. Throws too when the file isn't UTF-8, since git goes by its bytes, and the text would name another folder, and when it has a NUL in it, where git takes the path to end. */
function lineOf(file: string, start: string): string {
  if (!statSync(file).isFile()) throw new Error("it is no regular file");
  const bytes = readFileSync(file);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("it isn't UTF-8");
  }
  if (text.includes("\0")) throw new Error("it has a NUL in it");
  const rest = text.slice(start.length).replace(/[\r\n]+$/, "");
  if (!text.startsWith(start) || rest === "") throw new NamesNone(`${file} names no folder`);
  return rest;
}

const real = (folder: string) => realpathSync.native(folder);

/** The real path of a folder, or null when it is gone or can't be reached. */
const realOf = (folder: string) => tried(() => real(folder));

/** The real path of a folder, or what it was when the folder is gone. */
function realOrGone(folder: string): string {
  return tried(() => real(folder)) ?? (path.dirname(folder) === folder ? folder : path.join(realOrGone(path.dirname(folder)), path.basename(folder)));
}

/** What `find` gives, or null when it fails. */
function tried<T>(find: () => T): T | null {
  try {
    return find();
  } catch {
    return null;
  }
}

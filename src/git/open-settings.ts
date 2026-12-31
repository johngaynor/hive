// Tells whether git goes by settings from a file that an agent can write. Such a
// file could have origin lead elsewhere, with a hive.yaml of the agent's own on
// its default branch. The agents' sandbox and the tests' keep both from the
// settings in the repo's git folder, but not from a file that those include.

import { existsSync, lstatSync, readlinkSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { git, gitRaw } from "./git.ts";
import { worktreesOf } from "./worktree.ts";

/** The temporary folders that the tests' sandbox lets them write, as sandbox.sh has them, and those of Linux. */
const TEMPORARY = [tmpdir(), "/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp", "/private/var/folders"];

/** The package caches that it lets them write, by their paths from the home folder. */
const CACHES = [".npm", ".cache", "Library/Caches"];

/** How many links a path can go through, as on Linux. */
const MOST_LINKS = 40;

/**
 * The first file that git takes a setting from in `checkout`, or would once it has
 * one, and that an agent can write, by its full path as git or the setting that
 * includes it names it, or null when there is none. An agent can write a file in
 * the checkout, in the repo's main folder, in either git folder, in one of the
 * `temporary` folders and in a package cache, also when only a link that leads to
 * it is there. The settings that git itself keeps in the git folders are guarded
 * by the sandboxes, so they don't count. The user's own file, and one that the
 * settings include, count also while they are missing or empty, or while a
 * condition doesn't hold, since an agent could fill one for just as long as hive
 * asks origin. The system's file counts only while it has a setting, since git has
 * said where that is only since some version. It throws when git can't list its
 * settings, or when a path can't be followed.
 */
export function settingsAgentsCanWrite(checkout: string, temporary: string[] = TEMPORARY): string | null {
  const [top = "", own = "", shared = ""] = git(checkout, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir").split("\n");
  const caches = CACHES.map((name) => path.join(homedir(), name));
  const open = [top, worktreesOf(checkout).repo, own, shared, ...temporary, ...caches].map((folder) => folderAt(follow(folder).real));
  const guarded = [path.join(shared, "config"), path.join(shared, "config.worktree"), path.join(own, "config.worktree")].map((file) => path.join(follow(path.dirname(file)).real, path.basename(file)));
  const isOpen = (file: string, isIncluded: boolean) => {
    const { real, entered } = follow(file);
    if (!isIncluded && guarded.includes(real)) return false; // One that is included could be a link that an agent can lead elsewhere.
    return entered.some((folder) => open.some((one) => isSame(one, folderAt(folder))));
  };
  const files = new Map(ownFiles(top).map((file) => [file, false]));
  addListed(files, checkout, top);
  for (const [file, isIncluded] of files) { // Also goes through those that are added meanwhile.
    if (isOpen(file, isIncluded)) return path.normalize(file);
    // By itself, since git doesn't read a file whose condition doesn't hold, and so doesn't list what that includes.
    if (isIncluded && existsSync(file)) addListed(files, checkout, top, "--file", file);
  }
  return null;
}

/** The files that git reads a user's own settings from, also while they aren't there or are empty, when git lists nothing of them. */
function ownFiles(top: string): string[] {
  const { GIT_CONFIG_GLOBAL: only, XDG_CONFIG_HOME: folder } = process.env;
  if (only !== undefined) return only === "" ? [] : [from(top, only)];
  return [path.join(homedir(), ".gitconfig"), from(top, path.join(folder || path.join(homedir(), ".config"), "git/config"))];
}

/** Adds the files that git takes its settings from in `checkout`, whose top is `top`, or with --file only that one, and those that these include, each by its full path, with whether a setting includes it. */
function addListed(files: Map<string, boolean>, checkout: string, top: string, ...of: string[]): void {
  // Each setting is where it comes from, a NUL, its name, a line break, its value and a NUL. One with no value has no line break.
  const parts = gitRaw(checkout, { maxBuffer: Infinity }, "config", ...of, "--list", "--show-origin", "--null").split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [origin, setting] = [parts[i]!, parts[i + 1]!];
    if (!origin.startsWith("file:")) continue; // Such as those that hive itself gives git.
    const file = from(top, origin.slice("file:".length));
    if (!files.has(file)) files.set(file, false);
    const [, value] = /^include(?:if\.[^\n]*)?\.path\n([^]+)$/i.exec(setting) ?? [];
    if (value === undefined || /^(~[^/]|%\()/.test(value)) continue; // Where git finds another user's home folder, or its own, isn't known here.
    const included = value.startsWith("~") ? from(homedir(), value.replace(/^~\/*/, "")) : from(path.dirname(file), value);
    if (files.get(included) === true) continue;
    files.delete(included); // So that it goes to the end, and is looked at as one that is included.
    files.set(included, true);
  }
}

/** A path from `folder`, or the path itself when it is a full one. It keeps each .., since what that leads to depends on the links before it. */
const from = (folder: string, name: string) => (path.isAbsolute(name) ? name : `${folder}/${name}`);

/** Where a full path leads, link by link, as far as it is there, and every folder that is entered on the way, of which each link on it is in one. */
function follow(file: string): { real: string; entered: string[] } {
  const entered: string[] = [];
  const left = file.split("/");
  let at = "/";
  for (let links = 0; left.length > 0; ) {
    const name = left.shift()!;
    if (name === "" || name === ".") continue;
    if (name === "..") {
      at = path.dirname(at);
      continue;
    }
    entered.push(at);
    const next = path.join(at, name);
    if (lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink() !== true) {
      at = next;
      continue;
    }
    if (++links > MOST_LINKS) throw new Error(`${file} goes through more than ${MOST_LINKS} links`);
    const to = readlinkSync(next);
    left.unshift(...to.split("/"));
    if (path.isAbsolute(to)) at = "/";
  }
  return { real: at, entered };
}

/** A folder by its path, and by what the disk has it by, when it is there. */
interface Folder {
  name: string;
  id: string | null;
}

function folderAt(name: string): Folder {
  const found = statSync(name, { bigint: true, throwIfNoEntry: false });
  return { name, id: found === undefined ? null : `${found.dev} ${found.ino}` };
}

/** Whether they are one folder, also when a disk that ignores case has it by another spelling. */
const isSame = (one: Folder, other: Folder) => one.name === other.name || (one.id !== null && one.id === other.id);

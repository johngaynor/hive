// Tells which repo on GitHub a checkout is of, from its git remotes alone. The
// watch asks on every pass, so nothing here goes to the network. gh picks the
// repo that `issues: github` goes by, and this picks the same one.

import { git } from "./git.ts";

/** The remotes that gh takes first, in its order. */
const FIRST = ["upstream", "github", "origin"];

/** An address on github.com, over https or ssh, and the owner and name in it. The second form is ssh's short one, as in git@github.com:acme/api.git. */
const ADDRESS = /^(?:(?:https|ssh):\/\/(?:[^/]*@)?(?:www\.|ssh\.)?github\.com(?::\d+)?\/|(?:[^/:]*@)?(?:ssh\.)?github\.com:\/?)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;

/** A repo as gh repo set-default writes it. */
const FULL_NAME = /^[\w.-]+\/[\w.-]+$/;

/**
 * The repo on GitHub, as owner/name, that the repo that `checkout` is of works
 * with, or null when none of its remotes is on github.com. It is that of the
 * remote that `gh repo set-default` marked, or else of `upstream`, `github` or
 * `origin`, in that order, or else of any other. It gives nothing else of an
 * address, which can hold a token.
 */
export function githubRepoOf(checkout: string): string | null {
  const repos = remotesOf(checkout);
  if (repos.size === 0) return null;
  const names = [...FIRST.filter((name) => repos.has(name)), ...[...repos.keys()].filter((name) => !FIRST.includes(name))];
  const marks = marksOf(checkout);
  const marked = names.find((name) => marks.has(name));
  if (marked === undefined) return repos.get(names[0]!)!;
  const mark = marks.get(marked)!;
  return FULL_NAME.test(mark) ? mark : repos.get(marked)!; // It is "base" for the remote's own repo.
}

/** The repo on GitHub, as owner/name, that the remote `origin` leads to, whatever the other remotes are, or null when that isn't on github.com or isn't there. */
export function originRepoOf(checkout: string): string | null {
  return remotesOf(checkout).get("origin") ?? null;
}

/** An address that git takes for a folder on this computer: a file:// one, or one with no colon before its first slash. */
const ON_DISK = /^(?:file:\/\/|[^:/]*(?:\/|$))/;

/**
 * Whether each remote of the repo that `checkout` is of leads to a folder on
 * this computer, as that of a benchmark's trial does, or it has none. gh finds
 * no repo by those, so no card there has a pull request. An address on any other
 * host doesn't count as one, since gh may be signed in there, as to a GitHub
 * Enterprise.
 */
export function isOnlyOnDisk(checkout: string): boolean {
  return addressesOf(checkout).every(({ address }) => ON_DISK.test(address));
}

/** The repo of each remote that is on github.com, as owner/name, by the remote's name. */
function remotesOf(checkout: string): Map<string, string> {
  const repos = new Map<string, string>();
  for (const { name, address } of addressesOf(checkout)) {
    const repo = ADDRESS.exec(address)?.[1];
    if (repo !== undefined && !repos.has(name)) repos.set(name, repo); // As for gh, the address for pushes counts only where the one for fetches isn't on GitHub.
  }
  return repos;
}

/** The addresses of each remote as git goes by them, with what insteadOf makes of them: the one for fetches, and then the one for pushes. */
function addressesOf(checkout: string): { name: string; address: string }[] {
  return git(checkout, "remote", "--verbose").split("\n").flatMap((line) => {
    const [, name, address] = /^([^\t]+)\t(.*) \((?:fetch|push)\)/.exec(line) ?? [];
    return name === undefined || address === undefined ? [] : [{ name, address }]; // A remote with no address has only its name there.
  });
}

/** What `gh repo set-default` wrote of each remote that it marked, by the remote's name. */
function marksOf(checkout: string): Map<string, string> {
  let printed: string;
  try {
    printed = git(checkout, "config", "--null", "--get-regexp", "^remote\\..*\\.gh-resolved$");
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return new Map(); // None is marked. Any other status is a failure.
    throw error;
  }
  const settings = printed.split("\0").filter((setting) => setting !== "").map((setting) => setting.split("\n") as [key: string, value?: string]);
  return new Map(settings.map(([key, value = ""]) => [key.slice("remote.".length, -".gh-resolved".length), value]));
}

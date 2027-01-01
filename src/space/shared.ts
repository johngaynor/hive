// Asks GitHub whether a space is behind the shared repos that its factories
// import, for hive factories and hive space update. listSpaces of space.ts doesn't
// ask, since Herdr's panel and hive remote call it often.

import { readImports } from "../factory/imports.ts";
import { newestOf } from "../git/origin.ts";
import { asWord } from "../plain.ts";
import type { SpaceListing } from "./space.ts";

/** Gives what newestOf does, and asks each repo only once, however often it is called for it. GitHub takes an owner and a repo in any capitals. */
export function askNewest(): typeof newestOf {
  const asked = new Map<string, ReturnType<typeof newestOf>>();
  return (owner, repo) => {
    const key = `${owner}/${repo}`.toLowerCase();
    const known = asked.get(key) ?? newestOf(owner, repo);
    asked.set(key, known);
    return known;
  };
}

/**
 * For each of `spaces`, a line for each commit of a shared repo that an import file
 * of a factory names, when the space or one of its repos uses that factory: whether
 * it is the newest of the repo's default branch, and with another one there, the
 * command that moves the space, or why GitHub couldn't be asked. hive has no history
 * to tell which of two commits is older, so any other than the newest counts as
 * behind. What a shared factory imports itself is left out, since that moves with
 * it, and so are an import file with a problem, which listSpaces gives, and what a
 * factory that a repo holds itself imports, which only a change to that repo moves.
 */
export function sharedRepos(spaces: SpaceListing[]): string[][] {
  const newest = askNewest();
  return spaces.map((space) => {
    const used = new Set([space, ...(space.repos ?? [])].flatMap(({ uses }) => (uses?.whose === "space" ? [uses.folder] : [])));
    const lines = [...used].flatMap((folder) =>
      readImports(folder).imports.map(({ owner, repo, commit }) => {
        const at = `${owner}/${repo} at ${commit}`;
        const now = newest(owner, repo);
        if ("why" in now) return `${at}. ${now.why}`;
        if (now.commit === commit) return `${at}, the newest`;
        return `${at}, and the newest is ${now.commit}. To move the space: hive space update ${asWord(space.name)}`;
      }),
    );
    return [...new Set(lines)];
  });
}

// Asks GitHub whether a space is behind the shared repos that its factories
// import, for hive factories and hive space update. listSpaces of space.ts doesn't
// ask, since Herdr's panel and hive remote call it often.

import { readImports } from "../factory/imports.ts";
import { newestOf } from "../git/origin.ts";
import { asWord } from "../plain.ts";
import type { SpaceListing } from "./space.ts";

/** The shared repo that hive space factory --extend takes a factory from when it is given no source. */
export const USUAL_SOURCE = "johngaynor/hive-factories";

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
 * it, and so is an import file with a problem, which listSpaces gives.
 */
export function sharedRepos(spaces: SpaceListing[]): string[][] {
  const newest = askNewest();
  return spaces.map((space) => {
    const used = [{ uses: space.uses, forRepo: "" }, ...(space.repos ?? []).map(({ name, uses }) => ({ uses, forRepo: ` --repo ${asWord(name)}` }))];
    const lines = used.flatMap(({ uses, forRepo }) =>
      uses === undefined
        ? []
        : readImports(uses.folder).imports.map(({ owner, repo, commit }) => {
            const at = `${owner}/${repo} at ${commit}`;
            const now = newest(owner, repo);
            if ("why" in now) return `${at}. ${now.why}`;
            if (now.commit === commit) return `${at}, the newest`;
            return `${at}, and the newest is ${now.commit}. To move the space: ${moving(space, uses, `${owner}/${repo}`, forRepo)}`;
          }),
    );
    return [...new Set(lines)];
  });
}

/** The command that moves `space` to the newest commit of `source`, which the factory that it `uses` imports. One of hive's moves only with hive, so the space gets one of its own, which extends the same shared one, or goes to the one that it has of that name. `forRepo` is the flag for a factory that only one repo uses. */
function moving(space: SpaceListing, uses: NonNullable<SpaceListing["uses"]>, source: string, forRepo: string): string {
  const update = `hive space update ${asWord(space.name)}`;
  if (uses.whose === "space") return update;
  const set = `hive space factory ${asWord(space.name)}`;
  if (space.factories.some(({ whose, name }) => whose === "space" && name === uses.name)) return `${set} ${asWord(`space:${uses.name}`)}${forRepo}, and then ${update}`;
  return `${set} --extend ${asWord(uses.name)}${source === USUAL_SOURCE ? "" : ` --source ${source}`}${forRepo}`;
}

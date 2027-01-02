// Asks GitHub whether a space is behind the shared repos that its factories
// import, for hive factories and hive space update, and has newest.ts keep what it
// says. listSpaces of space.ts doesn't ask, since Herdr's panel and hive remote call
// it often. It gives what was kept, as sharedOf tells it.

import { readImports } from "../factory/imports.ts";
import type { Import } from "../factory/imports.ts";
import { newestOf } from "../git/origin.ts";
import { asWord } from "../plain.ts";
import { keepNewest, repoKey } from "./newest.ts";
import type { Kept } from "./newest.ts";

/** A commit of a shared repo that an import file of a factory names, as `hive factories --json` gives it. */
export interface SharedImport {
  /** The factory's folder. */
  factory: string;
  /** The shared repo, as <owner>/<repo>. */
  repo: string;
  commit: string;
  /** The newest commit of the repo's default branch, as GitHub last gave it to hive, and when that was. Neither is there when hive has none. */
  newest?: string;
  asked?: string;
}

/** The shared repo that hive space new and hive space factory --extend take a factory from when they are given no source. */
export const USUAL_SOURCE = "johngaynor/hive-factories";

/** Gives what newestOf does, and asks each repo only once, however often it is called for it. Each commit that GitHub gives is kept, as keepNewest does. */
export function askNewest(): typeof newestOf {
  const asked = new Map<string, ReturnType<typeof newestOf>>();
  return (owner, repo) => {
    const key = repoKey(`${owner}/${repo}`);
    const known = asked.get(key);
    if (known !== undefined) return known;
    const now = newestOf(owner, repo);
    if ("commit" in now) keepNewest(key, now.commit);
    asked.set(key, now);
    return now;
  };
}

/** A factory that a space uses, as far as this needs it. These are parts of what SpaceListing of space.ts has, which can't be imported here, since that file imports this one. */
interface Uses {
  whose: "space" | "repo";
  folder: string;
}

/** The factories that a space and its repos use. */
interface Using {
  uses?: Uses;
  repos?: { uses?: Uses }[];
}

interface Listed extends Using {
  name: string;
}

/** The folder of each factory of the space's own that it or one of its repos uses, once, with what its import files name. What a shared factory imports itself is left out, since that moves with it, and so are an import file with a problem, which listSpaces gives, and a factory that a repo holds itself, whose imports only a change to that repo moves. */
function inUse(space: Using): { folder: string; imports: Import[] }[] {
  const used = new Set([space, ...(space.repos ?? [])].flatMap(({ uses }) => (uses?.whose === "space" ? [uses.folder] : [])));
  return [...used].map((folder) => ({ folder, imports: readImports(folder).imports }));
}

/** Each commit of a shared repo that a factory in use by `space` or one of its repos imports, as inUse gives them, with the newest one of `kept`, which keptNewest gives. It asks no one. */
export function sharedOf(space: Using, kept: Map<string, Kept>): SharedImport[] {
  return inUse(space).flatMap(({ folder, imports }) =>
    imports.map(({ owner, repo: name, commit }) => {
      const repo = `${owner}/${name}`;
      const newest = kept.get(repoKey(repo));
      return { factory: folder, repo, commit, ...(newest === undefined ? {} : { newest: newest.commit, asked: newest.asked }) };
    }),
  );
}

/**
 * For each of `spaces`, a line for each commit of a shared repo that an import file
 * of a factory names, when the space or one of its repos uses that factory: whether
 * it is the newest of the repo's default branch, and with another one there, the
 * command that moves the space, or why GitHub couldn't be asked. hive has no history
 * to tell which of two commits is older, so any other than the newest counts as
 * behind. inUse says what is left out.
 */
export function sharedRepos(spaces: Listed[]): string[][] {
  const newest = askNewest();
  return spaces.map((space) => {
    const lines = inUse(space).flatMap(({ imports }) =>
      imports.map(({ owner, repo, commit }) => {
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

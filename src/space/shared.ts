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
  name: string;
  whose: "space" | "hive" | "repo";
  folder: string;
}

/** The factories that a space and its repos use. */
interface Using {
  uses?: Uses;
  repos?: { name: string; uses?: Uses }[];
}

interface Listed extends Using {
  name: string;
  factories: { name: string; whose: Uses["whose"]; folder: string }[];
}

/** Each factory that the space or one of its repos uses, once, with what its import files name, and the flag for each that uses it: none for the space itself. What a shared factory imports itself is left out, since that moves with it, and so are an import file with a problem, which listSpaces gives, and a factory that a repo holds itself, whose imports only a change to that repo moves. */
function inUse(space: Using): { uses: Uses; flags: string[]; imports: Import[] }[] {
  const used = new Map<string, { uses: Uses; flags: string[] }>();
  for (const { uses, flag } of [{ uses: space.uses, flag: "" }, ...(space.repos ?? []).map(({ name, uses }) => ({ uses, flag: ` --repo ${asWord(name)}` }))]) {
    if (uses === undefined || uses.whose === "repo") continue;
    const known = used.get(uses.folder);
    if (known === undefined) used.set(uses.folder, { uses, flags: [flag] });
    else known.flags.push(flag);
  }
  return [...used.values()].map((one) => ({ ...one, imports: readImports(one.uses.folder).imports }));
}

/** Each commit of a shared repo that a factory in use by `space` or one of its repos imports, as inUse gives them, with the newest one of `kept`, which keptNewest gives. It asks no one. */
export function sharedOf(space: Using, kept: Map<string, Kept>): SharedImport[] {
  return inUse(space).flatMap(({ uses, imports }) =>
    imports.map(({ owner, repo: name, commit }) => {
      const repo = `${owner}/${name}`;
      const newest = kept.get(repoKey(repo));
      return { factory: uses.folder, repo, commit, ...(newest === undefined ? {} : { newest: newest.commit, asked: newest.asked }) };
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
    const lines = inUse(space).flatMap(({ uses, flags, imports }) =>
      imports.map(({ owner, repo, commit }) => {
        const at = `${owner}/${repo} at ${commit}`;
        const now = newest(owner, repo);
        if ("why" in now) return `${at}. ${now.why}`;
        if (now.commit === commit) return `${at}, the newest`;
        return `${at}, and the newest is ${now.commit}. To move the space${moving(space, uses, `${owner}/${repo}`, flags)}`;
      }),
    );
    return [...new Set(lines)];
  });
}

/** How to move `space` to the newest commit of `source`, which the factory that it `uses` imports, as words that come after "To move the space". One of hive's moves only with hive, so the space gets one of its own, which extends the same shared one, or goes to the one that it has of that name, when that imports `source` too. `flags` has one for each that uses the factory, the space or a repo. */
function moving(space: Listed, uses: Uses, source: string, flags: string[]): string {
  const update = `hive space update ${asWord(space.name)}`;
  if (uses.whose === "space") return `: ${update}`;
  const set = `hive space factory ${asWord(space.name)}`;
  const toOwn = (some: string[]) => some.map((flag) => `${set} ${asWord(`space:${uses.name}`)}${flag}`);
  const own = space.factories.find(({ whose, name }) => whose === "space" && name === uses.name);
  const isOfSource = own !== undefined && readImports(own.folder).imports.some((one) => `${one.owner}/${one.repo}`.toLowerCase() === source.toLowerCase());
  if (isOfSource) return `: ${[...toOwn(flags), update].join(", and then ")}`;
  // The first makes the space's own, and the rest go to that one, since --extend refuses a name that is taken.
  const extend = [`${set} --extend ${asWord(uses.name)}${source === USUAL_SOURCE ? "" : ` --source ${source}`}${flags[0]}`, ...toOwn(flags.slice(1))].join(", and then ");
  return own === undefined ? `: ${extend}` : `, first give its own factory ${uses.name} another name, since that one doesn't import ${source}, and then: ${extend}`;
}

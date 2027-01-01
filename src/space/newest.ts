// Keeps the newest commit of each shared repo that hive asked GitHub for, with
// when that was, in ~/.hive/newest-commits.json. So hive factories --json and
// Herdr's tile Space can say that a space is behind without asking GitHub. What is
// kept is only told, and no card and no space goes by it.

import { homedir } from "node:os";
import path from "node:path";
import { mapping } from "../factory/schema.ts";
import { hiveFolder, read, save } from "../files.ts";

const FILE = "newest-commits.json";

/** The newest commit of a repo's default branch, and when GitHub said so, as an ISO time. */
export interface Kept {
  commit: string;
  asked: string;
}

/** A repo as the file names it, since GitHub takes an owner and a repo in any capitals. */
export const repoKey = (repo: string): string => repo.toLowerCase();

/** What is kept of each repo, by its repoKey. What can't be read, as a file that isn't there or an entry of another form, counts as not kept. */
export function keptNewest(): Map<string, Kept> {
  let all: unknown;
  try {
    all = JSON.parse(read(path.join(homedir(), ".hive", FILE)) ?? "{}");
  } catch {
    return new Map();
  }
  return new Map(
    Object.entries(mapping(all) ?? {}).flatMap(([key, entry]): [string, Kept][] => {
      const { commit, asked } = mapping(entry) ?? {};
      const isKept = typeof commit === "string" && /^[0-9a-f]{40,64}$/.test(commit) && typeof asked === "string" && !Number.isNaN(Date.parse(asked));
      return isKept ? [[key, { commit, asked }]] : [];
    }),
  );
}

/** Keeps `commit` as the newest one of `repo`, as GitHub just gave it, beside what is kept of other repos. When it can't be written, as in the sandbox of a chat, what was kept stays, since whoever asked has the answer all the same. */
export function keepNewest(repo: string, commit: string): void {
  try {
    const all = keptNewest().set(repoKey(repo), { commit, asked: new Date().toISOString() });
    save(path.join(hiveFolder(), FILE), `${JSON.stringify(Object.fromEntries(all), null, 2)}\n`);
  } catch {}
}

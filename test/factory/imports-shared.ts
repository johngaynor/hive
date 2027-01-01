// What the tests of what a factory or a routine imports share: a repo on disk
// that git takes for one on github.com, and factories and a routine that import
// from it. It calls no test(), since test/count.ts loads it only once.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { ROUTINE, clonedRepo, inSpace, setEnv } from "../fake-claude.ts";
import { FACTORY } from "../fake-cli.ts";
import { PARTS_COMMIT } from "./shipped-shared.ts";

export function tempFolder(t: TestContext): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  return folder;
}

/** Writes each of `files`, by its name in imports/, in `folder`, and gives back `folder`. */
export function withImports(folder: string, files: Record<string, string>): string {
  mkdirSync(path.join(folder, "imports"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, "imports", name), text);
  return folder;
}

/**
 * Has git take a folder on disk for github.com, with the repo acme/parts there, or
 * the one that `named` names as <owner>/<repo>. `commit` has `change` change the
 * files of that repo, whose folder it is given, and gives back the commit. This
 * test gets a home folder of its own, unless `ownHome` is false, as for one that
 * needs a space, which is in the home that all of its file's tests share.
 */
export function sharedRepo(t: TestContext, { ownHome = true, named = "acme/parts" }: { ownHome?: boolean; named?: string } = {}) {
  const folder = tempFolder(t);
  const [home, hub, work] = ["home", "hub", "work"].map((name) => path.join(folder, name)) as [string, string, string];
  for (const made of [home, hub]) mkdirSync(made);
  if (ownHome) setEnv(t, "HOME", home);
  setEnv(t, "GIT_CONFIG_COUNT", "1");
  setEnv(t, "GIT_CONFIG_KEY_0", `url.${hub}/.insteadOf`);
  setEnv(t, "GIT_CONFIG_VALUE_0", "https://github.com/");
  const repo = path.join(hub, `${named}.git`);
  git(folder, "init", "--quiet", "--initial-branch=main", work);
  git(folder, "init", "--quiet", "--bare", "--initial-branch=main", repo);
  const commit = (change: (work: string) => void): string => {
    change(work);
    git(work, "add", "--all");
    git(work, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", `--message=A commit in ${folder}`); // So that no two tests make the same commit in one second, and hive then has it already where they share a home.
    git(work, "push", "--quiet", repo, "main");
    return git(work, "rev-parse", "HEAD");
  };
  const sources = path.join(homedir(), ".hive/sources");
  const fetched = path.join(sources, "exact/github.com", named);
  /** What is in the folder that holds the repo's commits, a fetch's own folder too, but for the commit that fetchShipped put there, which is none of this repo's. */
  const kept = () => (existsSync(fetched) ? readdirSync(fetched).filter((name) => name !== PARTS_COMMIT).sort() : []);
  return { repo, commit, sources, fetched, kept };
}

/** The repo of sharedRepo with a copy of the test factory in factories/default, which `change` changes. `sha` is its commit, and `commitFactory` makes another, once `change` has changed that copy, and gives it back. */
export function sharedDefault(t: TestContext, change: (factory: string) => void = () => {}, options: { ownHome?: boolean; named?: string } = {}) {
  const shared = sharedRepo(t, options);
  const commitFactory = (change: (factory: string) => void) => shared.commit((work) => change(path.join(work, "factories/default")));
  const sha = commitFactory((factory) => {
    cpSync(FACTORY, factory, { recursive: true });
    change(factory);
  });
  return { ...shared, sha, commitFactory };
}

/** Puts a git first on the PATH whose first `times` fetches fail, each with a last line of its own, as when a server that can't be reached is given up after another time. Any later fetch, and all else, is git's own. */
export function failingFetches(t: TestContext, times: number): void {
  const folder = tempFolder(t);
  const count = path.join(folder, "count");
  const fails = `echo >> "${count}"; n=$(($(wc -l < "${count}"))); if [ "$n" -le ${times} ]; then echo "fatal: no answer after $n ms" >&2; exit 128; fi`;
  writeFileSync(path.join(folder, "git"), `#!/bin/sh\nfor one in "$@"; do\n  if [ "$one" = fetch ]; then ${fails}; break; fi\ndone\nPATH="${process.env.PATH}" exec git "$@"\n`, { mode: 0o755 });
  setEnv(t, "PATH", `${folder}:${process.env.PATH}`);
}

/** The factory.yaml of a factory whose blueprint extends `from`. */
export const extending = (from = "base/default") => `schemaVersion: "0.2.0"\nname: Strict\nrepositories: []\nworkerDefaults: { harness: { type: claude-code, model: "" } }\nblueprint: { extends: ${from} }\n`;

/** An import file that takes the factory in `folder` of that repo at `sha`, which is the one of sharedDefault unless another is given. */
export const importing = (sha: string, blueprints = "default", workers = "foreman, reviewer", folder = "factories/default") =>
  `source: acme/parts@${sha}\npath: ${folder}\nblueprints: { include: [${blueprints}] }\nworkers: { include: [${workers}] }\n`;

/** Writes an export manifest with `bundles`, as YAML, in `folder`, that of a shared factory, routine or repo. */
export function withManifest(folder: string, bundles: string): void {
  writeFileSync(path.join(folder, "warp-factory-component-exports.yaml"), `schemaVersion: "0.2.0"\nbundles: ${bundles}\n`);
}

/** Makes a factory in `folder` that takes its blueprint and its workers from the factory in that repo at `sha`, in place of what is there, and gives back `folder`. */
export function strict(folder: string, sha: string): string {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "factory.yaml"), extending());
  return withImports(folder, { "base.yaml": importing(sha) });
}

/** Where hive keeps the newest commit of each shared repo that it asked GitHub for. */
export const KEPT_NEWEST = path.join(homedir(), ".hive/newest-commits.json");

/** The space acme, whose own factory ours is one commit behind acme/parts, with nothing kept of that yet. `file` is its import file. What is kept goes after the test, since all of a file's tests share a home. */
export function behindSpace(t: TestContext) {
  const { sha, commit, repo } = sharedDefault(t, () => {}, { ownHome: false });
  const newer = commit((work) => writeFileSync(path.join(work, "newer"), ""));
  const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: "factory: space:ours\n" });
  const file = path.join(strict(path.join(space, "factories/ours"), sha), "imports/base.yaml");
  t.after(() => rmSync(KEPT_NEWEST, { recursive: true, force: true }));
  return { space, older: sha, newer, commit, repo, file };
}

/** The repo of sharedRepo with a copy of the test routine in routines/dead-code, which `change` changes, and in `folder` a routine my-dead-code that takes its blueprint and its worker from there. `sha` is the commit. Nothing is fetched yet. */
export function sharedRoutine(t: TestContext, change: (routine: string) => void = () => {}, options: { ownHome?: boolean } = {}) {
  const shared = sharedRepo(t, options);
  const sha = shared.commit((work) => {
    const routine = path.join(work, "routines/dead-code");
    cpSync(ROUTINE, routine, { recursive: true });
    change(routine);
  });
  const folder = path.join(tempFolder(t), "my-dead-code");
  withImports(folder, { "base.yaml": importing(sha, "dead-code", "finder", "routines/dead-code") });
  writeFileSync(path.join(folder, "factory.yaml"), extending("base/dead-code"));
  return { ...shared, sha, folder };
}

/** Writes `text` as the SKILL.md in the folder `at` of a factory or a routine. */
export const skillFile = (at: string, text: string) => (folder: string): void => {
  mkdirSync(path.join(folder, at), { recursive: true });
  writeFileSync(path.join(folder, at, "SKILL.md"), text);
};
/** Puts a skill in the folder `at` of a factory or a routine, with `lines` as its frontmatter. */
export const skillWith = (at: string, ...lines: string[]) => skillFile(at, ["---", ...lines, "---", "Tidy it.", ""].join("\n"));
export const DESCRIBED = "description: Tidies.";
/** Puts a skill with nothing wrong in it in each of the folders `at` of a factory or a routine, with the name of its folder and the lines `more` in its frontmatter. */
export const skillsWith = (at: string[], ...more: string[]) => (folder: string): void => {
  for (const each of at) skillWith(each, `name: ${path.basename(each)}`, DESCRIBED, ...more)(folder);
};
export const withSkills = (...at: string[]) => skillsWith(at);

/** Writes the worker called `name` of the factory in `folder`, with `settings` at its top. */
export function writeWorker(folder: string, name: string, settings: string, prompt: string): void {
  mkdirSync(path.join(folder, "workers", name), { recursive: true });
  writeFileSync(path.join(folder, "workers", name, "worker.md"), `---\n${settings}\n---\n${prompt}\n`);
}

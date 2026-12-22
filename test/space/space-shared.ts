// Helpers that the tests of the hive space commands share.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { clonedRepo, ownSpaceFolder } from "../fake-claude.ts"; // It gives the tests a home folder of their own as it loads, which SPACES is in.

export const SPACES = path.join(homedir(), ".hive/spaces");

/** A repo in no space, and the name of a space for it that no other test uses, which is taken away after the test. */
export function newRepo(t: TestContext): { checkout: string; name: string } {
  const { checkout } = clonedRepo(t, { space: false });
  const name = `new-${path.basename(path.dirname(checkout))}`;
  t.after(() => rmSync(path.join(SPACES, name), { recursive: true, force: true }));
  return { checkout, name };
}

/** The spaces there are, each with the text of its hive.yaml. */
export function spaces(): Record<string, string | null> {
  const names = existsSync(SPACES) ? readdirSync(SPACES).sort() : [];
  return Object.fromEntries(names.map((name) => [name, existsSync(path.join(SPACES, name, "hive.yaml")) ? readFileSync(path.join(SPACES, name, "hive.yaml"), "utf8") : null]));
}

/** The spaces there are, each with the text of its hive.yaml and what is in its repos, each link with where it leads. */
export function spacesAndRepos(): Record<string, { yaml: string | null; repos: Record<string, string> | null }> {
  return Object.fromEntries(
    Object.entries(spaces()).map(([name, yaml]) => {
      const repos = path.join(SPACES, name, "repos");
      const entries = existsSync(repos) ? Object.fromEntries(readdirSync(repos).sort().map((one) => [one, lstatSync(path.join(repos, one)).isSymbolicLink() ? readlinkSync(path.join(repos, one)) : "(no link)"])) : null;
      return [name, { yaml, repos: entries }];
    }),
  );
}

/** A repo A in a space of its own, and a repo B in no space. */
export function twoRepos(t: TestContext): { a: string; b: string; space: string; name: string; old: string } {
  const a = clonedRepo(t).checkout;
  const b = clonedRepo(t, { space: false }).checkout;
  const space = ownSpaceFolder(a);
  return { a, b, space, name: path.basename(space), old: `repos/${path.basename(path.dirname(a))}` };
}

/** What hive space repo --add says of the labels, for a space that then has `repos`, each by its name and main folder. */
export function labelsNote(space: string, repos: [name: string, main: string][]): string {
  return `The space ${space} now has several repos, so each of its issues needs the label of its repo to start: ${repos.map(([name, main]) => `Repo/${name} for ${main}`).join(", ")}`;
}

/** A folder in no checkout with the folder inside in it, which the space's repos has a link to as `web`, beside A. */
export function linkedOutside(t: TestContext, space: string): { folder: string; inside: string } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-plain-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const inside = path.join(folder, "inside");
  mkdirSync(inside);
  symlinkSync(inside, path.join(space, "repos/web"));
  return { folder, inside };
}

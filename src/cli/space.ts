// The hive space commands: each reads what follows its word, has
// src/space/edit.ts make the change, and says what it did, for a person
// or with --json for a program.

import path from "node:path";
import { parseArgs } from "node:util";
import { HiveError } from "../error.ts";
import { inOneLine } from "../plain.ts";
import { changeRepo, extendFactory, newSpace, removeSpace, renameSpace, setDesign, setFactory, setRepoFactory, updateSpace } from "../space/edit.ts";
import type { SpaceChange, SpaceRemoval } from "../space/edit.ts";
import { fail, say } from "./out.ts";
import { USAGE } from "./usage.ts";

/** hive space new, with what follows `new`: makes the space, and says what it wrote, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
export function spaceNew(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { repo: { type: "string", multiple: true }, factory: { type: "string" }, source: { type: "string" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 1 || values.repo === undefined) return fail(USAGE, 2);
  sayChange(values.json === true, () => newSpace({ name: positionals[0]!, repos: values.repo!, factory: values.factory, source: values.source, dryRun: values["dry-run"] === true }), ({ space, folder, written }) =>
    written ? `Made the space ${space} in ${folder}:` : `The space ${space} would be made in ${folder}, but --dry-run writes nothing:`,
  );
}

/** hive space repo, with what follows `repo`: puts the repo whose main folder it is given in the space in place of the links that it has, or with --add beside them, or with --remove takes them out, or only the one that a name after the space names, and says what it wrote, as spaceNew does. */
export function spaceRepo(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { add: { type: "boolean" }, remove: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  const [add, remove] = [values.add === true, values.remove === true];
  if ((add && remove) || (positionals.length !== 2 && !(remove && positionals.length === 1))) return fail(USAGE, 2);
  const [name, second] = [positionals[0]!, positionals[1]]; // With --remove, second is undefined when no name is given, and never when an empty one is.
  const dryRun = values["dry-run"] === true;
  sayChange(values.json === true, () => changeRepo(remove ? { space: name, repo: null, only: second, dryRun } : { space: name, repo: second!, add, dryRun }), ({ space, folder, written }) => {
    if (remove && second !== undefined) return written ? `Took the repo ${second} out of the space ${space} in ${folder}:` : `The repo ${second} of the space ${space} would be taken out in ${folder}, but --dry-run writes nothing:`;
    if (add) return written ? `Added a repo to the space ${space} in ${folder}:` : `A repo would be added to the space ${space} in ${folder}, but --dry-run writes nothing:`;
    if (remove) return written ? `Took the repo out of the space ${space} in ${folder}:` : `The repo of the space ${space} would be taken out in ${folder}, but --dry-run writes nothing:`;
    return written ? `Changed the repo of the space ${space} in ${folder}:` : `The repo of the space ${space} would be changed in ${folder}, but --dry-run writes nothing:`;
  });
}

/** hive space factory, with what follows `factory`: sets the factory that the space's hive.yaml names, or with --repo the one that it names for that repo, which --remove takes out, or with --extend gives the space one of its own and sets that, and says what it wrote, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
export function spaceFactory(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { repo: { type: "string" }, extend: { type: "string" }, source: { type: "string" }, remove: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  const { repo, extend, source } = values;
  const [remove, dryRun] = [values.remove === true, values["dry-run"] === true];
  if (positionals.length !== (remove || extend !== undefined ? 1 : 2) || (remove && (repo === undefined || extend !== undefined)) || (source !== undefined && extend === undefined)) return fail(USAGE, 2);
  const name = positionals[0]!;
  if (extend !== undefined) {
    const whose = repo === undefined ? "" : `, for its repo ${repo},`;
    return sayChange(values.json === true, () => extendFactory({ space: name, extend, source, repo, dryRun }), ({ space, folder, written }) =>
      written ? `Gave the space ${space} its own factory ${extend}${whose} in ${folder}:` : `The space ${space} would get its own factory ${extend}${whose} in ${folder}, but --dry-run writes nothing:`,
    );
  }
  if (repo !== undefined) {
    return sayChange(values.json === true, () => setRepoFactory({ space: name, repo, factory: remove ? null : positionals[1]!, dryRun }), ({ space, folder, written, hiveYaml }) => {
      if (remove && hiveYaml.removed.length === 0) return `Nothing to take out of the space ${space} in ${folder}:`;
      if (remove) return written ? `Took the factory of the repo ${repo} of the space ${space} out in ${folder}:` : `The factory of the repo ${repo} of the space ${space} would be taken out in ${folder}, but --dry-run writes nothing:`;
      return written ? `Set the factory of the repo ${repo} of the space ${space} in ${folder}:` : `The factory of the repo ${repo} of the space ${space} would be set in ${folder}, but --dry-run writes nothing:`;
    });
  }
  sayChange(values.json === true, () => setFactory({ space: name, factory: positionals[1]!, dryRun }), ({ space, folder, written }) =>
    written ? `Set the factory of the space ${space} in ${folder}:` : `The factory of the space ${space} would be set in ${folder}, but --dry-run writes nothing:`,
  );
}

/** hive space update, with what follows `update`: moves the space's own factories to the newest commit of what they import, and says what it wrote, as spaceFactory does. A set of arguments that it can't take is the usage, with exit 2. */
export function spaceUpdate(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 1) return fail(USAGE, 2);
  sayChange(values.json === true, () => updateSpace({ space: positionals[0]!, dryRun: values["dry-run"] === true }), ({ space, folder, written, imports = [] }) => {
    if (imports.length === 0) return `Nothing to move in the space ${space} in ${folder}:`;
    return written ? `Moved the space ${space} to the newest commit of what its factories import, in ${folder}:` : `The space ${space} would be moved to the newest commit of what its factories import, in ${folder}, but --dry-run writes nothing:`;
  });
}

/** hive space design, with what follows `design`: sets the link of a design that the space's hive.yaml names, or with --remove takes it out, and says what it wrote, as spaceFactory does. A set of arguments that it can't take is the usage, with exit 2. */
export function spaceSetDesign(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { remove: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  const remove = values.remove === true;
  if (positionals.length !== (remove ? 2 : 3)) return fail(USAGE, 2);
  const [name, kind] = [positionals[0]!, positionals[1]!];
  sayChange(values.json === true, () => setDesign({ space: name, kind, link: remove ? null : positionals[2]!, dryRun: values["dry-run"] === true }), ({ space, folder, written, hiveYaml }) => {
    if (remove && hiveYaml.removed.length === 0) return `Nothing to take out of the space ${space} in ${folder}:`;
    if (remove) return written ? `Took the ${kind} design out of the space ${space} in ${folder}:` : `The ${kind} design of the space ${space} would be taken out in ${folder}, but --dry-run writes nothing:`;
    return written ? `Set the ${kind} design of the space ${space} in ${folder}:` : `The ${kind} design of the space ${space} would be set in ${folder}, but --dry-run writes nothing:`;
  });
}

/** Says what `change` did, under the header that `header` gives it, or with `json` all of it for a program. A refusal with `json` is { refused } on stdout, with exit 1, and without it is thrown. */
function sayChange(json: boolean, change: () => SpaceChange, header: (change: SpaceChange) => string): void {
  let done: SpaceChange;
  try {
    done = change();
  } catch (error) {
    if (!json || !(error instanceof HiveError)) throw error;
    say(JSON.stringify({ refused: error.message }, null, 2));
    process.exitCode = 1;
    return;
  }
  say(json ? JSON.stringify(done, null, 2) : spaceChangeText(header(done), done));
}

/** hive space rename, with what follows `rename`: renames the space's folder, and says what it did and left as it was, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
export async function spaceRename(rest: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { "dry-run": { type: "boolean" }, json: { type: "boolean" }, label: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 2) return fail(USAGE, 2);
  // It asks Linear, so it is awaited here, and sayChange then says what it gave or why it refused, as for the others.
  let done: SpaceChange | HiveError;
  let teams: string[] = [];
  try {
    ({ change: done, teams } = await renameSpace({ space: positionals[0]!, to: positionals[1]!, dryRun: values["dry-run"] === true, label: values.label === true }));
  } catch (error) {
    if (!(error instanceof HiveError)) throw error;
    done = error;
  }
  sayChange(
    values.json === true,
    () => {
      if (done instanceof HiveError) throw done;
      return done;
    },
    ({ space, written, renamed, label }) => {
      const [from, to] = [renamed!.from, renamed!.to];
      const header = written ? `Renamed the space ${space} to ${path.basename(to)}: ${from} → ${to}` : `The space ${space} would be renamed to ${path.basename(to)}: ${from} → ${to}, but --dry-run writes nothing`;
      if (label === undefined) return header;
      if (label === null) return `${header}\nLinear has no label Space/${space} in the ${teams.length > 1 ? "repos' teams" : "repo's team"}, so there was none to rename.`;
      return `${header}\n${written ? `Renamed the label ${label.from} to ${label.to} in Linear.` : `The label ${label.from} would be renamed to ${label.to} in Linear, but --dry-run changes nothing there.`}`;
    },
  );
}

/** hive space remove, with what follows `remove`: removes the space, and says what it removed, for a person or with --json for a program. A set of arguments that it can't take is the usage, with exit 2. */
export function spaceRemove(rest: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { "dry-run": { type: "boolean" }, json: { type: "boolean" } } });
  } catch {
    return fail(USAGE, 2);
  }
  const { positionals, values } = parsed;
  if (positionals.length !== 1) return fail(USAGE, 2);
  const json = values.json === true;
  let removal: SpaceRemoval;
  try {
    removal = removeSpace({ name: positionals[0]!, dryRun: values["dry-run"] === true });
  } catch (error) {
    if (!json || !(error instanceof HiveError)) throw error;
    say(JSON.stringify({ refused: error.message }, null, 2));
    process.exitCode = 1;
    return;
  }
  say(json ? JSON.stringify(removal, null, 2) : spaceRemovalText(removal));
}

/** What hive space remove removed, or would remove, for a person. */
function spaceRemovalText({ space, folder, removed, links, factories, untouched }: SpaceRemoval): string {
  const lines = [removed ? `Removed the space ${space} from ${folder}:` : `The space ${space} would be removed from ${folder}, but --dry-run deletes nothing:`];
  for (const { link, to } of links.removed) lines.push(`  ${link} → ${to}, removed`);
  for (const name of factories) lines.push(`  factories/${name}, deleted`);
  if (untouched.length > 0) lines.push("Left as it is:", ...untouched.map((note) => `  ${note}`));
  return lines.join("\n");
}

/** What a hive space command changed, or would change, for a person, under `header`. */
function spaceChangeText(header: string, { files = [], imports = [], hiveYaml, links, notFor, untouched }: SpaceChange): string {
  const lines = [header];
  for (const { file, text } of files) lines.push(`  ${file}:`, ...text.trimEnd().split("\n").map((line) => `    + ${line}`));
  for (const { file, path: at, removed, added, differs } of imports) {
    lines.push(`  ${file}:`, ...removed.map((line) => `    - ${line}`), ...added.map((line) => `    + ${line}`));
    lines.push(`    ${differs ? "Something" : "Nothing"} ${at === undefined ? "in the repo" : `under ${inOneLine(at)}`} differs between the two commits.`);
  }
  if (hiveYaml.removed.length + hiveYaml.added.length > 0) lines.push("  hive.yaml:", ...hiveYaml.removed.map((line) => `    - ${line}`), ...hiveYaml.added.map((line) => `    + ${line}`));
  for (const { link, to } of links.made) lines.push(`  ${link} → ${to}`);
  for (const { link, to } of links.removed) lines.push(`  ${link} → ${to}, removed`);
  if (notFor !== undefined) lines.push("No card starts through the factory in a repo that it isn't for:", ...notFor.map((why) => `  ${why}`));
  if (untouched.length > 0) lines.push("Left as it is:", ...untouched.map((note) => `  ${note}`));
  return lines.join("\n");
}

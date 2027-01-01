// The hive show, hive factories, hive imports and hive expand commands. The first
// two say what a factory, or each space with its factories, holds, for a person,
// and hive show also which secrets of its steps' MCP servers this computer lacks.
// The third fetches what a factory imports, at any depth, and says where it is,
// and the last gives the factory that comes of that, or of one with skills, and
// says which routines it has.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { lacksOnce, serversShown } from "../card/step-servers.ts";
import { expanded, filesIn } from "../factory/expand.ts";
import { SPEC, allOf, readFactory, sharedWithin } from "../factory/factory.ts";
import type { Factory } from "../factory/factory.ts";
import { fetchAll } from "../factory/imports.ts";
import { inOneLine } from "../plain.ts";
import { routinesOfFactory } from "../routine/source.ts";
import { sharedRepos } from "../space/shared.ts";
import { isMisnamed, listSpaces } from "../space/space.ts";
import type { FactoryListing, SpaceListing } from "../space/space.ts";
import { fail, say } from "./out.ts";

/** Fetches all that the factory or routine in `folder` imports, at any depth, as fetchAll says, and prints where each import is, or else only the problems. */
export function fetchImports(folder: string): void {
  try {
    if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return fail(`There is no folder ${folder}.`);
  } catch (error) {
    return fail(`${folder} can't be read: ${(error as Error).message}`); // Such as one in a folder that the user can't open.
  }
  const { lines, problems } = fetchAll(folder);
  if (problems.length > 0) fail(`${folder}'s imports can't be used:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  else say(lines.length === 0 ? `${folder} imports nothing.` : lines.join("\n"));
}

/** What hive expand says of the factory in `folder`: where it is expanded to, with which files, and its factory.yaml there, or that it extends nothing, for one that has no skill either, and the routines that it has. It throws a FactoryError when `expanded` or readFactory does, and so not for a key that only a routine can have, for an automation with a wrong stage or for what is wrong in one that an import gives, though no card goes through a factory with one of these. */
export function expandedText(folder: string): string {
  const plain = expanded(folder);
  readFactory(plain); // One that isn't expanded may be broken too, or not be there.
  const routines = routinesText(folder);
  if (plain === folder) return [`${folder} extends nothing, so hive reads it as it is.`, ...routines].join("\n\n");
  const files = filesIn(plain).map((file) => `  ${inOneLine(file)}`); // Its folders and files can be named in a shared repo.
  return [[`${folder} expands to ${plain}, with these files:`, ...files].join("\n"), ...routines, readFileSync(path.join(plain, SPEC), "utf8").trimEnd()].join("\n\n");
}

/** The routines that the factory in `folder` has, each with where it comes from, and why some can't be read, as a paragraph each, and none for a factory with neither. Whether a routine can be used isn't told. */
function routinesText(folder: string): string[] {
  const { routines, problem } = routinesOfFactory(folder);
  const rows = routines.map(({ folder, from }) => ({ name: inOneLine(path.basename(folder)), from: from === null ? "the factory itself" : `${from.repo} at ${from.commit}` }));
  const width = Math.max(...rows.map(({ name }) => name.length));
  const listed = rows.length === 0 ? [] : [["Its routines:", ...rows.map(({ name, from }) => `  ${name.padEnd(width)}   from ${from}`)].join("\n")];
  return [...listed, ...(problem === null ? [] : [problem])];
}

/** What hive show says of `factory`: where a card starts, and each step with how its agent runs, the MCP servers that it has and what this computer lacks for these, what it may do and where the card goes next. */
export async function show(factory: Factory): Promise<string> {
  const lacks = lacksOnce(); // For all of the steps, since many can have the same server.
  const lines = [`${factory.name}, for ${factory.repos.join(", ") || "any repo"}`, `Starts at ${factory.first}`];
  const forLabels = (labels: string[]) => `, for a card with the ${labels.length === 1 ? "label" : "labels"} ${allOf(labels)}`;
  for (const { labels, step } of factory.labelled) lines.push(`Starts at ${step}${forLabels(labels)}`);
  for (const step of Object.values(factory.steps)) {
    const outer = sharedWithin(step);
    const own = step.agent === factory.mainAgent ? "the main agent" : outer === undefined ? "a fresh session" : `carries on its session within ${outer}`;
    lines.push("", `${step.name} (${step.agent}, ${own})`);
    if (step.model !== "") lines.push(`  runs on ${step.model}`);
    const agent = factory.agents[step.agent]!;
    if (agent.effort !== "") lines.push(`  works at ${agent.effort} effort`);
    if (step.web) lines.push("  can search the web and read pages");
    lines.push(...(await serversShown(step, agent, lacks)).map((line) => `  ${line}`));
    if (step.may === "edit") lines.push("  may change files, but not commit, push or open a pull request");
    if (step.may === "read") lines.push("  may only read");
    for (const gate of step.gates) lines.push(`  asks you: ${gate.prompt}${gate.when === undefined ? "" : ` When: ${gate.when}`}${gate.label === undefined ? "" : ` Only for a card with the label ${gate.label}`}`);
    for (const { step: name, labelled = [], when } of step.next) {
      const end = when === undefined ? "" : `: ${when}`;
      lines.push(...labelled.map((way) => `  then ${way.step}${forLabels(way.labels)}${end}`), `  then ${name}${end}`);
    }
  }
  return lines.join("\n");
}

/** hive factories without --json: lists each space, and asks GitHub whether what its factories import is the newest. */
export function spacesShown(): void {
  const spaces = listSpaces();
  say(factoriesText(spaces, sharedRepos(spaces)));
}

/** Each space, for a person: which factory it uses or why none, the same for each repo that goes by another, which repos start no card since their factory isn't for them, whether it has a CLAUDE.md that its cards' steps are given, then its own factories, those that each of its repos holds and hive's, with what is wrong with each that can't be used, and then its lines of `shared`, which sharedRepos gives for `spaces`. */
function factoriesText(spaces: SpaceListing[], shared: string[][]): string {
  if (spaces.length === 0) return `There are no spaces in ${path.join(homedir(), ".hive/spaces")}.`;
  const indent = (text: string, by: string) => text.split("\n").map((line) => `${by}${line}`).join("\n");
  return spaces
    .map(({ name, folder, claudeMd, uses, problem, lastFetched, repos = [], notFor = [], factories }, at) => {
      // A card that starts asks origin, which may have another version of a repo's own factory than the one that was last fetched.
      const noCard = (of: string, why: string, lastFetched?: true) => [lastFetched ? `  hive can't tell whether a card of ${of} starts:` : `  No card of ${of} starts:`, indent(why, "    ")];
      const lines = [`${name}, in ${folder}`];
      if (uses !== undefined) lines.push(`  Uses ${uses.called}`);
      for (const repo of repos) {
        if (repo.uses !== undefined) lines.push(`  Its repo ${repo.name} uses ${repo.uses.called}`);
        if (isMisnamed(repo)) lines.push(`  ${repo.problem}`);
        else if (repo.problem !== undefined) lines.push(...noCard(`its repo ${repo.name}`, repo.problem, repo.lastFetched));
      }
      for (const { name, why, lastFetched } of notFor) lines.push(...noCard(`its repo ${name}`, why, lastFetched));
      lines.push(claudeMd ? "  Has a CLAUDE.md, which each step of its cards is given" : "  Has no CLAUDE.md");
      const some = repos.some((repo) => repo.problem === undefined && !notFor.some(({ name }) => name === repo.name)); // The space's own factory keeps no card of such a repo from starting, though something else may, such as a link that hive can't use.
      if (problem !== undefined) lines.push(...noCard(some ? "its other repos" : "it", problem, lastFetched));
      const titleOf = ({ whose, repo }: FactoryListing) => (whose === "hive" ? "hive's factories:" : whose === "space" ? "Its own factories:" : `The repo ${repo}'s factories:`);
      for (const title of new Set(factories.map(titleOf))) {
        const listed = factories.filter((factory) => titleOf(factory) === title);
        lines.push(`  ${title}`);
        for (const factory of listed) {
          const hides = factory.hides ? `, which hides hive's factory ${factory.name}` : "";
          if (factory.problems === undefined) lines.push(`    ${factory.name}${hides}`);
          else lines.push(`    ${factory.name}${hides}, ${hides === "" ? "which" : "and"} can't be used:`, ...factory.problems.map((one) => indent(`- ${one}`, "      ")));
        }
      }
      if (shared[at]!.length > 0) lines.push("  Shared repos that its factories import:", ...shared[at]!.map((line) => indent(line, "    ")));
      return lines.join("\n");
    })
    .join("\n\n");
}

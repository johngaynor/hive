// The hive design commands: each reads the designs that the hive.yaml of the
// repo or of its space names, through src/repo/design.ts, and says what it
// found or recorded.

import path from "node:path";
import { HiveError } from "../error.ts";
import { checkoutOf } from "../git/git.ts";
import { worktreesOf } from "../git/worktree.ts";
import { DESIGN_KINDS, isSaved, makeOwnDesignFolder, ownDesignFiles, recordSaved, savedDesign, spaceNamed, whenSaved } from "../repo/design.ts";
import type { DesignKind, NamedDesign, NamedDesigns } from "../repo/design.ts";
import { designsOf } from "../repo/designs-of.ts";
import { hasSeveralRepos, openedRepos, spaceAt, spaceDesigns } from "../space/space.ts";
import type { SpaceOfRepos } from "../space/space.ts";
import { checkout, pickedRepo, severalHere } from "./out.ts";

/** Lists the designs that the hive.yaml of the repo this is in or that of its space names, the space's winning where it has one repo and the repo's where it has several, each with its link, the folder to save its files into, when they were saved there from that link, and which file names it. In the folder of a space with more than one repo, it lists only the space's, since no repo is meant. */
export function design(): string {
  const several = severalCounted();
  if (several !== null) return spaceDesign(several);
  const { repo } = worktreesOf(checkout());
  const designs = designsOf(repo);
  const named = DESIGN_KINDS.filter((kind) => designs[kind] !== undefined);
  if (named.length === 0) return `Neither the hive.yaml of ${repo} nor that of its space names a design, so the repo names no design. Name one under design, as system or prototypes, with its link on claude.ai, in either.`;
  return [`The designs named for ${repo}:`, ...designLines(designs), designNote()].join("\n");
}

/** What severalHere gives, but also for a space that has more than one repo only with one in whose main folder hive runs no git, which `repos` then leaves out. Such a repo counts for which design wins, so here too no one repo is meant. */
function severalCounted(): SpaceOfRepos | null {
  const several = severalHere();
  if (several !== null) return several;
  const space = checkoutOf(process.cwd()) === null ? spaceAt(process.cwd()) : null;
  return space !== null && hasSeveralRepos(space) ? { space, repos: openedRepos(space).repos } : null;
}

/** What hive design says of the designs of a space with more than one repo, from its folder: those that the space's hive.yaml names, and where to find those that each repo names for itself, or why a repo can't be opened. */
function spaceDesign({ space, repos }: SpaceOfRepos): string {
  const file = path.join(space, "hive.yaml");
  const designs = spaceNamed(space, spaceDesigns(space), {});
  const closed = openedRepos(space).closed.map(({ name, why }) => `  ${name}: hive can't open this repo: ${why}`);
  const each = [...repos.map(({ name, main }) => `  ${name}: ${main}`), ...closed].join("\n");
  if (DESIGN_KINDS.every((kind) => designs[kind] === undefined)) {
    return `The hive.yaml of the space ${space}, ${file}, names no design. Name one under design there, as system or prototypes, with its link on claude.ai, for all of the space's repos. A repo can also name its own in its hive.yaml, which wins there over the space's. To list those, run hive design in its repo:\n${each}`;
  }
  const others = `A design that a repo names for itself in its own hive.yaml wins there over the space's, and isn't listed here. To list those, run hive design in its repo:\n${each}`;
  return [`The designs named in the hive.yaml of the space ${space}, for all of its repos:`, ...designLines(designs), designNote(), others].join("\n");
}

/** What hive design says under the designs that it lists. A function, since the command runs before a const this far down would be set. */
function designNote(): string {
  return "Save each file under the path that it has in the design. Each card's worktree gets a copy in .hive-design/ as hive makes it, of each design that is saved.";
}

/** Each design that is named, with its link, the folder to save its files into, when they were saved there from that link, and which file names it. */
function designLines(designs: NamedDesigns): string[] {
  return DESIGN_KINDS.filter((kind) => designs[kind] !== undefined).map((kind) => {
    const one = designs[kind]!;
    const saved = savedDesign(kind, one);
    const state =
      saved !== null
        ? `Its files were saved there on ${whenSaved(saved.at)}.`
        : isSaved(one.folder)
          ? `Its files there aren't recorded as saved for this link. Save them again, then run hive design saved ${kind}.` // As when the link has changed since.
          : `Nothing is saved there yet. Save its files there, then run hive design saved ${kind}.`;
    const by = one.from === "space" ? `Named in the space's hive.yaml, ${one.file}.` : "Named in the repo's hive.yaml.";
    const over = one.overrides === undefined ? "" : `\n    The repo's hive.yaml also names a ${kind} design, ${one.overrides}, which the space's overrides. It can be removed from the repo's hive.yaml.`;
    return `  ${kind}: ${one.link}\n    save its files in ${one.folder}\n    ${state}\n    ${by}${over}`;
  });
}

/** Records that a chat has just saved the files of the design of `kind`, from the link that the hive.yaml of the repo's space or the repo's own names now, beside the folder that `hive design` gives. In the folder of a space with more than one repo, only the space's designs can be recorded. */
export function designSaved(kind: string): string {
  if (!(DESIGN_KINDS as readonly string[]).includes(kind)) throw new HiveError(`hive design saved takes ${DESIGN_KINDS.join(" or ")}, not ${kind}.`);
  const several = severalCounted();
  let one: NamedDesign | undefined;
  if (several === null) {
    const { repo } = worktreesOf(checkout());
    one = designsOf(repo)[kind as DesignKind];
    if (one === undefined) throw new HiveError(`Neither the hive.yaml of ${repo} nor that of its space names a ${kind} design, so the repo names no ${kind} design, and there is nothing to record. Name it under design, with its link on claude.ai, in either.`);
  } else {
    const { space } = several;
    one = spaceNamed(space, spaceDesigns(space), {})[kind as DesignKind];
    if (one === undefined) throw new HiveError(`The hive.yaml of the space ${space}, ${path.join(space, "hive.yaml")}, names no ${kind} design, so there is nothing to record here. Run hive design saved ${kind} in the repo that names it, or name it under design in the space's hive.yaml, with its link on claude.ai.`);
  }
  if (!isSaved(one.folder)) throw new HiveError(`No file of the ${kind} design is saved in ${one.folder}. Save its files there first, then run this again.`);
  const { at } = recordSaved(kind as DesignKind, one);
  return `Recorded that the ${kind} design, ${one.link}, was saved in ${one.folder} on ${whenSaved(at)}. Each card's worktree that hive makes from now on gets a copy of it.`;
}

/** Makes the folder, shared by the worktrees of the repo this is in, or from its space's folder of the one called `repoName`, that a chat saves the files of the design that `issue` links itself into, and says where it is and which files are saved there already. Only the user can open it from then on, also when others could before. */
export async function designCard(issue: string, repoName?: string): Promise<string> {
  const name = issue.replace(/[^A-Za-z0-9-]/g, "");
  if (name === "") throw new HiveError(`hive design card takes the name of an issue, such as LAB-123, with letters, digits or -, not ${issue}.`);
  const { repo } = worktreesOf(await pickedRepo({ called: `${name}'s card`, naming: `hive design card --repo <name> ${name}` }, repoName));
  const folder = makeOwnDesignFolder(repo, name);
  const files = ownDesignFiles(repo, name);
  const saved = files.length === 0 ? "Nothing is saved there yet." : `Saved there already:\n${files.map((file) => `  ${file.split(path.sep).join("/")}`).join("\n")}`;
  return `Save the files of ${name}'s own design in ${folder}, each under the path that it has in the design, such as project/Name.dc.html, with the stylesheets that it links beside it. The card's worktree gets a copy of them in .hive-design/ as hive makes it, and again as each of its steps starts.\n${saved}`;
}

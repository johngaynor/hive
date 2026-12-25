// Gives the session of a worker its skills: those of the factory, and those of the
// worker itself, in a folder that Claude Code takes as a plugin. A session can only
// be given a whole folder, and the skills of the workers of one factory differ, so
// each set of skills has a folder of its own, ~/.hive/skills/<hash>/factory. It is
// named by the hash of its files, so it never changes, and sessions whose skills are
// the same share one. Only an expanded factory gives any. It never changes either, so
// a card keeps the skills that it started with, and what is in it hive has checked.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HiveError } from "../error.ts";
import { hiveFolder } from "../files.ts";
import { filesIn, hashOf, isExpanded, isFolder, isOfFiles } from "./expand.ts";
import type { Files } from "./expand.ts";
import { skillsOf } from "./skills.ts";

/** The folder in ~/.hive that the plugins are in. */
const PLUGINS = "skills";

/** The name of each plugin, and of its folder. Claude Code puts it before the name of each skill, as in factory:tidy. */
const NAME = "factory";

/**
 * The folder of the skills of the worker called `worker`, as SessionSpec has it, from
 * the factory in `folder`, or undefined when the worker has none, or `folder` isn't an
 * expanded factory's, as for a card whose factory has got its first skill since hive
 * last read it. It is made when it isn't there. It throws a HiveError when that fails,
 * and then no part of it is there.
 */
export function pluginOf(folder: string, worker: string): string | undefined {
  if (!isExpanded(folder)) return undefined;
  const skills = skillsOf(folder, worker);
  if (skills.length === 0) return undefined;
  try {
    const files: Files = new Map([[".claude-plugin/plugin.json", Buffer.from(JSON.stringify({ name: NAME }))]]);
    for (const { name, at } of skills) {
      for (const file of filesIn(path.join(folder, at))) files.set(`skills/${name}/${file}`, readFileSync(path.join(folder, at, file)));
    }
    return realpathSync(keep(files)); // Claude Code's rules on the folder, and the sandbox, go by a path with no link in it.
  } catch (error) {
    if (!isOfFiles(error)) throw error;
    throw new HiveError(`hive can't keep the skills of ${worker} in ~/.hive/${PLUGINS}: ${error.message}`);
  }
}

/** Puts `files`, those of a plugin, in its folder in that of their hash, whole or not at all, unless it is there already, and gives it. */
function keep(files: Files): string {
  const all = hiveFolder(PLUGINS);
  const hash = hashOf(files);
  const plugin = path.join(all, hash, NAME);
  if (isFolder(plugin)) return plugin;
  const partial = mkdtempSync(path.join(all, `${hash}.`));
  try {
    const writing = path.join(partial, hash);
    for (const [name, bytes] of files) {
      const file = path.join(writing, NAME, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    try {
      renameSync(writing, path.join(all, hash));
    } catch (error) {
      if (!isFolder(plugin)) throw error; // Otherwise another hive has just made the same one.
    }
    return plugin;
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

// Reads the dev instances that a repo names under dev in its hive.yaml, for the tile Dev
// of the panel, which starts each with `just dev`, or `just dev <name>` for one with a name.
// Unlike what commands.ts reads, this is the file in the repo's main folder as it is on the
// disk, since that checkout is what an instance runs. commands.ts passes over the key, so
// that one that can't be used here stops nothing else, and nothing else in the file
// stops this, unless the file isn't YAML.

import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { COMMANDS_FILE } from "./commands.ts";
import { saidBy } from "../error.ts";
import { inOneLine, plain } from "../plain.ts";

/** A dev instance, each of its keys null when it has none. */
interface DevInstance {
  name: string | null;
  url: string | null;
}

/** The instances in the file's order, and why the key can't be used, or null when it can. There are none when it can't. */
export interface DevRead {
  instances: DevInstance[];
  problem: string | null;
}

const NAME = /^[a-z0-9-]+$/;
const WEB = /^https?:\/\//;

/** A reason that can be shown, on one line. */
const unusable = (problem: string): DevRead => ({ instances: [], problem: plain(inOneLine(problem)) });

/** What the hive.yaml in `folder`, the main folder of a repo, names. With no such file, that is none. */
export function readDev(folder: string): DevRead {
  const file = path.join(folder, COMMANDS_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return unusable(saidBy(error));
    return isLink(file) ? unusable("the file is a link that leads nowhere") : { instances: [], problem: null };
  }
  return parseDev(text);
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false; // Nothing is there.
  }
}

/** A value of the file, as a reason has it. An alias in YAML can lead back to what it is in, which JSON can't write. */
function shown(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "a value that holds itself";
  }
}

/** What a hive.yaml with this text names. The first thing that is wrong with its dev is the problem. */
export function parseDev(text: string): DevRead {
  let data: unknown;
  try {
    data = parse(text, { schema: "failsafe" }); // Each value is then text as it is written, so that 3 is a name too.
  } catch (error) {
    return unusable(`it isn't YAML: ${(error as Error).message.split("\n")[0]}`);
  }
  const { dev } = Object(data) as { dev?: unknown };
  if (dev === undefined) return { instances: [], problem: null };
  if (!Array.isArray(dev)) return unusable(`it has to be a list, not ${shown(dev)}`);
  const instances: DevInstance[] = [];
  for (const [i, entry] of (dev as unknown[]).entries()) {
    const problem = wrongWith(entry, i + 1, instances);
    if (problem !== null) return unusable(problem);
    const { name = null, url = null } = entry as Partial<DevInstance>;
    instances.push({ name, url });
  }
  return { instances, problem: null };
}

/** What is wrong with the entry, the `n`th of the list, after those `before` it, or null when nothing is. */
function wrongWith(entry: unknown, n: number, before: DevInstance[]): string | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return `entry ${n} has to be a map with a name, a url, both or neither, not ${shown(entry)}`;
  const { name, url, ...others } = entry as Record<string, unknown>;
  const [other] = Object.keys(others);
  if (other !== undefined) return `entry ${n} has the key ${other}, which hive doesn't know`;
  if (name !== undefined && (typeof name !== "string" || !NAME.test(name))) return `the name ${shown(name)} can have only the letters a to z, digits and -`;
  if (url !== undefined && (typeof url !== "string" || !WEB.test(url))) return `the url ${shown(url)} has to start with http:// or https://`;
  if (url !== undefined && !URL.canParse(url)) return `the url ${shown(url)} isn't a valid URL`; // Such as one with no host, or with a port over 65535.
  if (!before.some((one) => one.name === (name ?? null))) return null;
  return name === undefined ? "two entries have no name" : `two entries have the name ${name}`;
}

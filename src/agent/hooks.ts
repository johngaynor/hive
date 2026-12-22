// Keeps git in an agent's session from running a hook that the agent could have
// written. git runs hooks from the folder that core.hooksPath names, which
// husky and similar tools set to one in the repo, and a push or a fetch of the
// agent's runs outside the sandbox.

import { readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import { git } from "../git/git.ts";

/** The variable that says which of git's settings in the environment is hive's, by its number, for withoutHooksEntry. */
const ENTRY = "HIVE_HOOKS_ENTRY";

/** The names of the variables that hold the setting of git's with the number `n`. */
const entry = (n: number) => ({ key: `GIT_CONFIG_KEY_${n}`, value: `GIT_CONFIG_VALUE_${n}` });

/**
 * The folder that git in a session in `folder` is to take its hooks from, or
 * null when it can go by the repo's own setting. `shared` is the git folder that
 * the repo's worktrees share. When core.hooksPath leads to where the agent can
 * write, that is the `hooks` folder there, which the sandbox keeps from the
 * agent, or /dev/null when that leads to such a place too.
 */
export function hooksFor(folder: string, shared: string): string | null {
  const set = hooksPath(folder);
  if (set === undefined || !canWrite(set, folder, shared)) return null;
  const hooks = path.join(shared, "hooks");
  return canWrite(hooks, folder, shared) ? "/dev/null" : hooks;
}

/** The core.hooksPath of git's config files, or undefined when none sets it. One that only a command has, as by `-c`, isn't the agent's. */
function hooksPath(folder: string): string | undefined {
  let printed: string;
  try {
    printed = git(folder, "config", "--null", "--show-scope", "--type=path", "--get-all", "core.hooksPath");
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return undefined; // It isn't set. Any other status is a failure.
    throw error;
  }
  const fields = printed.split("\0"); // A scope and a value in turn, and "" at the end.
  return fields.filter((_, index) => index % 2 === 1 && fields[index - 1] !== "command").at(-1);
}

/**
 * Whether the agent can write what is at `written`, which counts from `folder`,
 * or change where it leads. It can write in `folder` and in `shared`, but for
 * the `hooks` there. So this follows the path one part and one link at a time,
 * since a link in the worktree that leads out of it can be made to lead elsewhere.
 */
function canWrite(written: string, folder: string, shared: string): boolean {
  const [root, common] = [realpathSync.native(folder), realpathSync.native(shared)];
  const isIn = (place: string, parent: string) => place === parent || place.startsWith(`${parent}${path.sep}`);
  const isOpen = (place: string) => (isIn(place, root) || isIn(place, common)) && !isIn(place, path.join(common, "hooks"));
  const parts = written.split("/");
  let at = path.isAbsolute(written) ? "/" : root;
  for (let links = 0; parts.length > 0; ) {
    const next = path.join(at, parts.shift()!);
    // The two folders themselves can't be replaced, only what is in them. A `..` or an empty part goes to no new place.
    if (next.length > at.length && next !== root && next !== common && isOpen(next)) return true;
    const link = linkAt(next);
    if (link === null) {
      at = asOnDisk(next);
      continue;
    }
    if (++links > 40) return true; // They go round in a circle, and git gives up on them too.
    if (path.isAbsolute(link)) at = "/";
    parts.unshift(...link.split("/"));
  }
  return isOpen(at);
}

/** Where the link at `file` leads, as it is written, or null when no link is there. */
function linkAt(file: string): string | null {
  try {
    return readlinkSync(file);
  } catch {
    return null;
  }
}

/** The path as its names are on the disk, since a Mac takes them in any case, or as it is written when nothing is there. */
function asOnDisk(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    return file;
  }
}

/** The environment with core.hooksPath set to `hooks` for every git, after the settings that it has already. Those go before the config files, and the last of them counts. */
export function withHooksEntry(env: NodeJS.ProcessEnv, hooks: string): NodeJS.ProcessEnv {
  const n = Number(env.GIT_CONFIG_COUNT ?? 0);
  const { key, value } = entry(n);
  return { ...env, GIT_CONFIG_COUNT: String(n + 1), [key]: "core.hooksPath", [value]: hooks, [ENTRY]: String(n) };
}

/** The environment without what withHooksEntry added, and with all of the other settings. */
export function withoutHooksEntry(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { [ENTRY]: own, ...rest } = env;
  if (own === undefined) return rest;
  const last = Number(rest.GIT_CONFIG_COUNT) - 1;
  for (let n = Number(own); n < last; n++) {
    rest[entry(n).key] = rest[entry(n + 1).key];
    rest[entry(n).value] = rest[entry(n + 1).value];
  }
  delete rest[entry(last).key];
  delete rest[entry(last).value];
  if (last === 0) delete rest.GIT_CONFIG_COUNT;
  else rest.GIT_CONFIG_COUNT = String(last);
  return rest;
}

// Keeps git in an agent's session from running a hook that the agent could have
// written in a folder of hooks. git takes them from the folder that
// core.hooksPath names, which husky and similar tools set to one in the repo,
// and a push or a fetch of the agent's runs outside the sandbox. A hook that
// git's config defines by itself, as `hook.<name>.command`, isn't looked at here.

import { execFileSync } from "node:child_process";
import { readlinkSync, realpathSync } from "node:fs";
import path from "node:path";

/** The variable that says which of git's settings in the environment is hive's, by its number, for withoutHooksEntry. */
const ENTRY = "HIVE_HOOKS_ENTRY";

/** The names of the variables that hold the setting of git's with the number `n`. */
const entry = (n: number) => ({ key: `GIT_CONFIG_KEY_${n}`, value: `GIT_CONFIG_VALUE_${n}` });

/**
 * The folder that git in a session in `folder`, with the environment `env`, is
 * to take its hooks from, or null when it can go by the settings that it has.
 * `shared` is the git folder that the repo's worktrees share, whose `hooks` git
 * uses when core.hooksPath isn't set. When git would take them from where the
 * agent can write, it gets that `hooks`, which the sandbox keeps from the agent,
 * or /dev/null when that is a link to such a place itself.
 */
export function hooksFor(folder: string, shared: string, env: NodeJS.ProcessEnv): string | null {
  const hooks = path.join(shared, "hooks");
  const set = hooksPath(folder, env);
  if (set === "") return null; // It names no folder, so git runs no hooks from one, and someone may have wanted that.
  if (!canWrite(set ?? hooks, folder, shared)) return null;
  return canWrite(hooks, folder, shared) ? "/dev/null" : hooks;
}

/** The core.hooksPath that git in `folder` goes by with the environment `env`, which can hold settings too, or undefined when it isn't set. It starts git itself, so that no setting that hive gives its own git counts. */
function hooksPath(folder: string, env: NodeJS.ProcessEnv): string | undefined {
  try {
    const printed = execFileSync("git", ["config", "--null", "--type=path", "--get", "core.hooksPath"], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
    return printed.replace(/\0$/, "");
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return undefined; // It isn't set. Any other status is a failure.
    throw error;
  }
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

/** The setting as GIT_CONFIG_PARAMETERS has one, after another. That is where git puts what `git -c` gives, for the git that it starts itself. git takes a \ there as it is, and refuses one outside the quotes but before a ' or a !, so this isn't `quoted`. */
const parameter = (hooks: string) => ` 'core.hooksPath=${hooks.replaceAll("'", "'\\''")}'`;

/** The environment with core.hooksPath set to `hooks` for every git, after the settings that it has already. Those go before the config files, and the last of them counts. The ones in GIT_CONFIG_PARAMETERS come after the numbered ones, so where it has any, the setting goes there too. */
export function withHooksEntry(env: NodeJS.ProcessEnv, hooks: string): NodeJS.ProcessEnv {
  const n = Number(env.GIT_CONFIG_COUNT ?? 0);
  const { key, value } = entry(n);
  const parameters = env.GIT_CONFIG_PARAMETERS ? { GIT_CONFIG_PARAMETERS: env.GIT_CONFIG_PARAMETERS + parameter(hooks) } : {};
  return { ...env, ...parameters, GIT_CONFIG_COUNT: String(n + 1), [key]: "core.hooksPath", [value]: hooks, [ENTRY]: String(n) };
}

/** The environment without what withHooksEntry added, and with all of the other settings. */
export function withoutHooksEntry(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { [ENTRY]: own, ...rest } = env;
  if (own === undefined) return rest;
  const added = parameter(rest[entry(Number(own)).value] ?? "");
  if (rest.GIT_CONFIG_PARAMETERS !== undefined) rest.GIT_CONFIG_PARAMETERS = rest.GIT_CONFIG_PARAMETERS.replace(added, "");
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

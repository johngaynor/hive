// Keeps git in an agent's session from taking its hooks from a folder in the
// session's own folder or in the repo's git folder, where the agent can write.
// git takes them from the folder that core.hooksPath names, which husky and
// similar tools set to one in the repo, and a push or a fetch of the agent's
// runs outside the sandbox. The other places that an agent can write, such as
// Claude Code's temporary folders, aren't looked at here, and neither is a hook
// that git's config defines by itself, as `hook.<name>.command`.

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
 * uses when core.hooksPath isn't set. When git would take them from a place in
 * `folder` or `shared` that the agent can write, it gets that `hooks`, which the
 * sandbox keeps from the agent, or /dev/null when that is a link to such a place
 * itself.
 */
export function hooksFor(folder: string, shared: string, env: NodeJS.ProcessEnv): string | null {
  const hooks = path.join(shared, "hooks");
  const set = hooksPath(folder, env, ["--type=path"]);
  const written = hooksPath(folder, env);
  if (written === "") return null; // It names no folder, so git runs no hooks from one, and someone may have wanted that.
  const from = [set || hooks];
  if (written?.startsWith(OPTIONAL)) {
    const behind = hooksPath(folder, withHooksEntry(env, written.slice(OPTIONAL.length)), ["--type=path"]) ?? "";
    // When nothing is there, git has no path for it, or gives an earlier core.hooksPath, and can use the shared `hooks` until something is.
    if (set !== behind) from.push(behind, hooks);
  }
  if (!from.some((place) => canWrite(place, folder, shared))) return null;
  return canWrite(hooks, folder, shared) ? "/dev/null" : hooks;
}

/** What a newer git takes before a path in its settings, to go by the path only when something is there. An older one takes it as a part of the path. */
const OPTIONAL = ":(optional)";

/** The core.hooksPath that git in `folder` goes by with the environment `env`, which can hold settings too, or undefined when git gives none. It is as it is written, or with `--type=path` in `how` as the path that git makes of it. It starts git itself, so that no setting that hive gives its own git counts. */
function hooksPath(folder: string, env: NodeJS.ProcessEnv, how: string[] = []): string | undefined {
  try {
    const printed = execFileSync("git", ["config", "--null", ...how, "--get", "core.hooksPath"], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
    return printed.replace(/\0$/, "");
  } catch (error) {
    if ((error as { status?: number | null }).status === 1) return undefined; // It isn't set, or git has no path for it. Any other status is a failure.
    throw error;
  }
}

/**
 * Whether what is at `written`, which counts from `folder`, is in `folder` or in
 * `shared`, where the agent can write all but the `hooks` of `shared`, or whether
 * the agent can change there where it leads. No other place that the agent can
 * write is looked for. So this follows the path one part and one link at a time,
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

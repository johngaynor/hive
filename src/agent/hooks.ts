// Keeps git in an agent's session from taking its hooks from a folder in the
// session's own folder, from one in the repo's git folder other than its
// `hooks`, and from one reached through a link in either. The agent can write in
// most of those places. git takes its hooks from the folder that core.hooksPath
// names, which husky and similar tools set to one in the repo, and a push or a
// fetch of the agent's runs outside the sandbox. The other places that an agent
// can write, such as Claude Code's temporary folders, aren't looked at here, and
// neither is a hook that git's config defines by itself, as
// `hook.<name>.command`.
//
// It also tells a chat in Telegram whether git in a repo's main folder would take
// its hooks from where a card's agent can write.

import { existsSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { settingOf } from "../git/git.ts";

/** The variable that says which of git's settings in the environment is hive's, by its number, for withoutHooksEntry. */
const ENTRY = "HIVE_HOOKS_ENTRY";

/** The names of the variables that hold the setting of git's with the number `n`. */
const entry = (n: number) => ({ key: `GIT_CONFIG_KEY_${n}`, value: `GIT_CONFIG_VALUE_${n}` });

/**
 * The folder that git in a session in `folder`, with the environment `env`, is
 * to take its hooks from, or null when it can go by the settings that it has.
 * `shared` is the git folder that the repo's worktrees share, whose `hooks` git
 * uses when core.hooksPath isn't set. When canWrite says so of the place that
 * git would take them from, it gets that `hooks`, which the sandbox keeps from
 * the agent, or /dev/null when that is a link to such a place itself.
 */
export function hooksFor(folder: string, shared: string, env: NodeJS.ProcessEnv): string | null {
  const hooks = path.join(shared, "hooks");
  const agents: Writable = { shared: [shared], worktrees: [folder] };
  if (!hooksOf(folder, shared, env).some((place) => canWrite(place, folder, agents))) return null;
  return canWrite(hooks, folder, agents) ? "/dev/null" : hooks;
}

/** Whether git in the main folder `main`, whose git folder is `shared`, with the environment `env`, can take a hook from where `agents` can write, by its folder or by a link in that. The main folder itself isn't such a place, so a `.husky` there is none. Nor is a file in place of the folder, such as /dev/null, where git finds no hook. It throws when the folder can't be listed, since git may still find a hook in it by its name. */
export function hasOpenHooks(main: string, shared: string, env: NodeJS.ProcessEnv, agents: Writable): boolean {
  return hooksOf(main, shared, env).some((place) => {
    if (canWrite(place, main, agents)) return true;
    const at = path.isAbsolute(place) ? place : `${main}/${place}`;
    return existsSync(at) && statSync(at).isDirectory() && readdirSync(at).some((name) => canWrite(`${place}/${name}`, main, agents));
  });
}

/** The folders that git in `folder`, with the environment `env`, can take its hooks from, each as it is written, or none when core.hooksPath names no folder. `shared` is as for hooksFor. */
function hooksOf(folder: string, shared: string, env: NodeJS.ProcessEnv): string[] {
  const hooks = path.join(shared, "hooks");
  const set = settingOf(folder, env, "core.hooksPath", "--type=path");
  const written = settingOf(folder, env, "core.hooksPath");
  if (written === "") return []; // git runs no hooks from a folder then, and someone may have wanted that.
  const from = [set || hooks];
  if (written?.startsWith(OPTIONAL)) {
    const behind = settingOf(folder, withHooksEntry(env, written.slice(OPTIONAL.length)), "core.hooksPath", "--type=path") ?? "";
    from.push(behind);
    // Until something is there, git can use the shared `hooks`. What it gives doesn't tell, since that can be an earlier core.hooksPath, even one with the same path.
    if (!existsSync(path.isAbsolute(behind) ? behind : `${folder}/${behind}`)) from.push(hooks);
  }
  return from;
}

/** What a newer git takes before a path in its settings, to go by the path only when something is there. An older one takes it as a part of the path. */
const OPTIONAL = ":(optional)";

/** Where agents can write: the git folders that a repo's worktrees share, but for the `hooks` of each, and the worktrees. */
export interface Writable {
  shared: string[];
  worktrees: string[];
}

/**
 * Whether what is at `written`, which counts from `folder`, is where `agents` can
 * write, or whether they can change there where it leads. All of a shared git
 * folder but its `hooks` counts as written by an agent, though the sandbox keeps
 * parts of it from the agent's commands. No other place that an agent can write
 * is looked for. So this follows the path one part and one link at a time, since
 * a link in a worktree that leads out of it can be made to lead elsewhere.
 */
function canWrite(written: string, folder: string, agents: Writable): boolean {
  const shared = agents.shared.map(asOnDisk);
  const roots = [...shared, ...agents.worktrees.map(asOnDisk)];
  const isIn = (place: string, parent: string) => place === parent || place.startsWith(`${parent}${path.sep}`);
  const isOpen = (place: string) => roots.some((root) => isIn(place, root)) && !shared.some((common) => isIn(place, path.join(common, "hooks")));
  const parts = written.split("/");
  let at = path.isAbsolute(written) ? "/" : realpathSync.native(folder);
  for (let links = 0; parts.length > 0; ) {
    const next = path.join(at, parts.shift()!);
    // These folders themselves can't be replaced, only what is in them. A `..` or an empty part goes to no new place.
    if (next.length > at.length && !roots.includes(next) && isOpen(next)) return true;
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

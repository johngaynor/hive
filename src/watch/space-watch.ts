// Watches every repo of a space that has several, for hive watch in the space's
// folder. It starts an ordinary hive watch for each, in the repo's main folder,
// and prints what they say with the repo's name before each line. They are
// processes of their own, since a watch works in its repo's folder and waits for
// its git, and so that a crash or a restart of one is nothing to the others.
//
// Each has a process group of its own too. So Stop in Herdr, which interrupts
// the whole group of a watch, stops only that one, and a Ctrl-C in the terminal
// reaches only this process, which passes it on to each.

import { spawn } from "node:child_process";
import path from "node:path";
import type { Readable } from "node:stream";
import { hearInterrupt, whenKilled } from "../card/stop.ts";
import { HiveError, saidBy } from "../error.ts";
import type { SpaceOfRepos } from "../space/space.ts";
import { watchOf } from "./file.ts";

/** How this hive prints: `say` on stdout, `complain` on stderr. */
interface Out {
  say: (text: string) => void;
  complain: (text: string) => void;
}

/** What ends a watch when it is stopped, as src/cli/cards.ts has it. */
const STOPPED = 130;

/**
 * Watches each of the repos until all of their watches have ended, and gives
 * back the exit code: 1 when any ended with an error, or else that of a watch
 * that was stopped. Throws a HiveError, and starts none, when a watch runs
 * already for one of them, or hive can't tell.
 */
export async function watchSpace({ space, repos }: SpaceOfRepos, out: Out): Promise<number> {
  /** The process groups of the watches that run. */
  const running = new Set<number>();
  const pass = (signal: NodeJS.Signals) => {
    for (const group of running) {
      try {
        process.kill(-group, signal);
      } catch {} // It has ended by itself just now.
    }
  };
  let stopped = false;
  // Heard before the first one starts, so that none is left behind.
  process.on("SIGINT", () => {
    stopped = true;
    pass("SIGINT");
  });
  whenKilled(pass);
  process.once("exit", () => pass("SIGTERM")); // Only a crash of this hive leaves any by then.

  try {
    refuseSecond(space, repos);
  } catch (error) {
    await hearInterrupt(); // A Ctrl-C reaches the ps that it asks too, and may be all that went wrong.
    if (stopped) return STOPPED;
    throw error;
  }
  const failed = await Promise.all(repos.map((repo) => watchRepo(repo, running, () => stopped, out)));
  return failed.includes(true) ? 1 : STOPPED;
}

/** Throws a HiveError that names each of the repos that a watch runs for already, if any, or the one that it can't tell that of. */
function refuseSecond(space: string, repos: SpaceOfRepos["repos"]): void {
  const watched = repos.flatMap(({ name, main }) => {
    try {
      const watch = watchOf(main);
      return watch === null ? [] : [`  ${name} (pid ${watch.pid})`];
    } catch (error) {
      // Also what is no HiveError, such as of a lock that can't be read or a git that fails.
      throw new HiveError(`hive can't tell whether a watch runs already for ${name}, so it starts none for the space ${path.basename(space)}:\n${saidBy(error)}`);
    }
  });
  if (watched.length > 0) throw new HiveError(`A hive watch runs already for these repos of the space ${path.basename(space)}, so stop them first:\n${watched.join("\n")}`);
}

/** Starts the watch of one repo, has its group in `running` until it has ended, and prints what it says, and how it ended unless `allStopped`. Gives back whether that was with an error. */
async function watchRepo({ name, main }: SpaceOfRepos["repos"][number], running: Set<number>, allStopped: () => boolean, { say, complain }: Out): Promise<boolean> {
  const named = (lines: string[]) => lines.map((line) => (line === "" ? `${name}:` : `${name}: ${line}`)).join("\n");
  const watch = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "watch"], { cwd: main, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const group = watch.pid;
  if (group !== undefined) running.add(group);

  /** What it wrote to stderr since it last wrote to stdout, which is why it ended if it does so now. */
  let held: string[] = [];
  const tellHeld = () => {
    if (held.length > 0) complain(named(held));
    held = [];
  };
  onLines(watch.stderr, (lines) => held.push(...lines));
  onLines(watch.stdout, (lines) => {
    tellHeld();
    say(named(lines));
  });

  // Not its exit, since what it said last may come after that.
  const { code, signal, error } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>((resolve) => {
    watch.once("error", (error) => resolve({ code: null, signal: null, error })); // It couldn't be started.
    watch.once("close", (code, signal) => resolve({ code, signal }));
  });
  if (group !== undefined) running.delete(group);

  if (code === STOPPED || signal === "SIGINT") {
    tellHeld();
    if (!allStopped()) say(named(["its watch has stopped."]));
    return false;
  }
  if (error !== undefined) held.push(`it couldn't be started: ${error.message}`);
  else if (signal !== null) held.push(`${signal} ended it.`);
  else if (held.length === 0) held.push(`it exited with ${code}, and said nothing.`);
  complain(named(["its watch has ended:", ...held]));
  return true;
}

/** Calls `take` with the lines that come from `stream`, only whole ones until it ends. */
function onLines(stream: Readable, take: (lines: string[]) => void): void {
  let rest = "";
  stream.setEncoding("utf8").on("data", (text: string) => {
    const lines = (rest + text).split("\n");
    rest = lines.pop()!;
    if (lines.length > 0) take(lines);
  });
  stream.on("end", () => {
    if (rest !== "") take([rest]);
  });
}

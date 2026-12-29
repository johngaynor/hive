// What the dispatcher-left*.test.ts files and dispatcher-earlier-runs.test.ts
// share: the processes that tests leave running, the ps, kill and sleep that the
// worker gets in place of the real ones as it stops those, and what hive test says
// of them. It calls no test() itself: test/count.ts loads it once for all of them.

import { writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { commands, setEnv } from "../fake-claude.ts";

/** What node runs for a process that only goes on, far longer than any test. */
export const GOES_ON = "setTimeout(() => {}, 300000)";

/** Puts a ps first on the PATH that does `first` in the home folder, and then what the real one does. */
export const putPs = (t: TestContext, first: string) => commands(t, { ps: `cd "$HOME"\n${first}\nPATH="${process.env.PATH}" exec ps "$@"` });

/** What a call of ps has, in a pattern of sh, when worker.sh looks with it for the mark of the run, as it does first in each look at the end of a run, and when it looks for the parent and the group of each process. */
export const FOR_MARK = '*"-o lstart= -o args="*';
export const FOR_PARENTS = '*"-o ppid= -o pgid= -o stat="*';

/** What a ps does that fails. */
export const FAILS = 'echo "ps: it failed" >&2; exit 1';

/** Notes its id in the file "keeper", and goes on after a TERM, of which it notes the time in the file "termed". It starts another process, which it notes in the file "kept", and again one in place of each that ends. */
export const KEEPER = `const { spawn } = require("node:child_process");
const { appendFileSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
process.once("SIGTERM", () => writeFileSync("termed", String(Date.now())));
const start = () => {
  const kept = spawn(process.execPath, ["-e", "${GOES_ON}"], { stdio: "ignore" });
  appendFileSync("kept", kept.pid + "\\n");
  kept.on("exit", start);
};
start();
writeFileSync("keeper", String(process.pid));
`;

/**
 * Has the worker's bash read that script before its own, such as for a kill of the
 * test's. A bash whose stdin is a socket, as Node's pipes are, and whose SHLVL is
 * below 2 can take itself to be started over the network. It then reads ~/.bashrc in
 * place of BASH_ENV. On a rented machine, where sudo starts the tests, SHLVL would be 1
 * there. So this sets it to 1 for the worker, and its bash makes that 2.
 */
export function putInBash(t: TestContext, home: string, script: string): void {
  writeFileSync(path.join(home, "before.sh"), script);
  setEnv(t, "BASH_ENV", path.join(home, "before.sh"));
  setEnv(t, "SHLVL", "1");
}

/** Starts a process that the tests leave at once, in a session of its own, from the script of that name in the home folder. */
export const leaves = (script: string) => `"${process.execPath}" -e 'require("node:child_process").spawn(process.execPath, [process.env.HOME + "/${script}"], { detached: true, stdio: "ignore" }).unref()'`;

/** Notes its id in the file "keeper", and goes on after a TERM. With a file "next", which it takes away, it starts another of itself in a session of its own, and only goes on. The other gets the variables in the file "marks" too, when there is one. */
export const NEXT = `const { spawn } = require("node:child_process");
const { existsSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
process.chdir(process.env.HOME);
process.on("SIGTERM", () => {});
const marks = existsSync("marks") ? JSON.parse(readFileSync("marks", "utf8")) : {};
writeFileSync("keeper.new", String(process.pid));
renameSync("keeper.new", "keeper");
const waits = setInterval(() => {
  try {
    rmSync("next");
  } catch {
    return;
  }
  clearInterval(waits);
  spawn(process.execPath, [__filename], { detached: true, stdio: "ignore", env: { ...process.env, ...marks } });
  ${GOES_ON};
}, 10);
`;

/** What sh does to put the id of the last NEXT in "id", and to have that one start another of itself and wait until the other has noted its id. */
export const STARTS_NEXT = `id=$(cat "$HOME/keeper")
: > "$HOME/next"
tries=0
until [ "$(cat "$HOME/keeper")" != "$id" ] || [ "$tries" = 200 ]; do
  tries=$((tries + 1))
  /bin/sleep 0.05
done`;

/**
 * A kill for the worker's bash that sends nothing to the processes in the file
 * "keeper", as if they were another user's, which the tests can't start. It makes
 * the file "killed" at the first KILL that would go to one. So that no row goes by
 * how fast the machine is, each KILL after that waits until the STARTS_ONE of
 * dispatcher-left-cant-stop.test.ts has noted the one that it starts, and one that
 * goes to what a KEEPER started last lasts until that has started the next. When
 * the real kill fails, this returns 1, and not with a return that has no number: the
 * worker's finish is a trap, in which that one gives what the script was to exit with
 * in bash 5.2. After tests that passed, that is 0, by which finish would take a group
 * that has gone for one that is there.
 */
export const SPARES = `kill() {
  local one last tries IFS=" "
  local -a to=()
  if [ "$1" = -KILL ] && [ -e "$HOME/killed" ]; then
    for tries in {1..200}; do
      [ -e "$HOME/starting" ] || break
      sleep 0.05
    done
  fi
  for one in "$@"; do
    if ! grep -qxF -e "$one" "$HOME/keeper"; then to+=("$one"); elif [ "$1" = -KILL ]; then : > "$HOME/killed"; fi
  done
  last=$(tail -n 1 "$HOME/kept" 2> /dev/null)
  builtin kill "\${to[@]}" || return 1
  if [ "$1" = -KILL ] && [ -n "$last" ] && [[ " \${to[*]} " = *" $last "* ]]; then
    for tries in {1..200}; do
      [ "$(tail -n 1 "$HOME/kept")" = "$last" ] || break
      sleep 0.05
    done
  fi
}
`;

export const CANT_BE_STOPPED = "this Mac: what the tests left running can't be stopped, which is process";
export const STARTS_MORE = "this Mac: what the tests left running still starts new processes, so some of it may go on";

/**
 * A sleep for the worker's bash, after which the seconds that this counts are as
 * many as before, but 60 more when there is a file "jump", as when the machine was
 * asleep. That is far longer than each time that the worker waits for as a run
 * ends, and without a jump none of those passes, also when the machine stalls. It
 * names the real sleep by its path, since with "command" the worker's counter
 * ended after its first one on a Mac.
 */
export const JUMPS = `sleep() {
  clock=\${clock:-$SECONDS}
  /bin/sleep "$@"
  [ ! -e "$HOME/jump" ] || { rm "$HOME/jump"; clock=$((clock + 60)); }
  SECONDS=$clock
}
`;

// Starts hive: dispatcher, test
// What the tests of a run left that goes on after its TERM gets a KILL 10 seconds
// after that. Each test waits for those seconds, so these are in a file of their own.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dispatcherIn, isGoing, ownHome, startTest, startedBy } from "../dispatching.ts";
import { until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { FAILS, FOR_MARK, FOR_PARENTS, KEEPER, leaves, putInBash, putPs } from "./dispatcher-left-shared.ts";
import { butTurns, test } from "./dispatcher-shared.ts";

/**
 * A ps for the end of a run that has a KEEPER. The first look takes 6 seconds.
 * One that begins 8 seconds or more after the TERM lasts until the KILL is due.
 * The two looks after that one fail, the second only after 6 seconds, which is
 * longer than the worker goes on after a KILL.
 */
const SLOW_AND_FAILS = `case "$*" in
  ${FOR_MARK})
    rm -f failing
    if [ ! -e slowed ]; then
      : > slowed
      sleep 6
    elif [ ! -e due ]; then
      if [ -s termed ] && [ $(($(date +%s) - $(cat termed) / 1000)) -ge 9 ]; then : > due; sleep 4; fi
    elif [ ! -e failed ]; then
      : > failing
      if [ -e failed-once ]; then : > failed; sleep 6; else : > failed-once; fi
      ${FAILS}
    fi ;;
  ${FOR_PARENTS}) [ ! -e failing ] || { ${FAILS}; } ;;
esac`;

/**
 * A ps for the end of a run that has a KEEPER, which fails from the TERM until
 * 14 seconds or more after it, so also for a while once the KILL is due. In the
 * first 8 of those it fails at once, so that far more than 20 looks do. After
 * that, a look takes about a second, so that far fewer than 20 do from when the
 * KILL is due.
 */
const FAILS_FROM_TERM = `case "$*" in ${FOR_MARK} | ${FOR_PARENTS})
  if [ -s termed ]; then
    since=$(($(date +%s) - $(cat termed) / 1000))
    if [ "$since" -lt 15 ]; then
      : > failed
      [ "$since" -lt 8 ] || sleep 0.3
      ${FAILS}
    fi
  fi ;;
esac`;

/** A ps for the end of a run that has a KEEPER, which fails at the look after the first KILL, and only after 6 seconds, which is longer than the worker goes on after a KILL. */
const FAILS_AFTER_KILL = `case "$*" in
  ${FOR_MARK})
    rm -f failing
    if [ -e killed ] && [ ! -e failed ]; then
      : > failed
      : > failing
      sleep 6
      ${FAILS}
    fi ;;
  ${FOR_PARENTS}) [ ! -e failing ] || { ${FAILS}; } ;;
esac`;

/**
 * A ps for the end of a run that has a KEEPER, with NOTES_KILL. In the look after
 * the first KILL, it first says again what ran before that, as when a big process
 * is still ending. Then the rest of that look takes 6 seconds, which is longer
 * than the worker goes on after a KILL.
 */
const SLOW_AFTER_KILL = `case "$*" in ${FOR_PARENTS})
  if [ ! -e killed ]; then
    PATH="${process.env.PATH}" ps "$@" > ran
    cat ran
    exit
  elif [ ! -e said-again ]; then
    : > said-again
    cat ran
    exit
  elif [ ! -e failed ]; then
    : > failed
    sleep 6
  fi ;;
esac`;

/** A kill for the worker's bash, which makes the file "killed" just before the first KILL goes to a KEEPER. */
const NOTES_KILL = `kill() {
  local IFS=" "
  if [ "$1" = -KILL ] && [ -s "$HOME/keeper" ] && [[ " $* " = *" $(cat "$HOME/keeper") "* ]]; then : > "$HOME/killed"; fi
  builtin kill "$@"
}
`;

/** A kill for the worker's bash, which has a KEEPER start another process just before the first KILL goes to that one, so after the look that the KILL goes by. */
const STARTS_BEFORE_KILL = `kill() {
  local kept tries IFS=" "
  if [ "$1" = -KILL ] && [ ! -e "$HOME/killed" ] && [ -s "$HOME/keeper" ] && [[ " $* " = *" $(cat "$HOME/keeper") "* ]]; then
    kept=$(wc -l < "$HOME/kept")
    builtin kill -KILL "$(tail -n 1 "$HOME/kept")"
    for tries in {1..200}; do
      [ "$(wc -l < "$HOME/kept")" = "$kept" ] || break
      sleep 0.05
    done
    : > "$HOME/killed"
  fi
  builtin kill "$@"
}
`;

/** Each row is what goes wrong before the worker has seen all that the tests left end by its KILL, the ps that does it, which makes the file "failed" then, and a kill for the worker's bash, which makes the file "killed". */
const GETS_KILL: [when: string, ps: string, kill: string][] = [
  ["the look before the TERM took long, and ps fails twice as the KILL is due", SLOW_AND_FAILS, ""],
  ["ps has failed at more than 20 looks before the KILL is due, and still fails then", FAILS_FROM_TERM, ""],
  ["one of them starts another just before its KILL, and ps then fails for longer than the worker goes on after a KILL", FAILS_AFTER_KILL, STARTS_BEFORE_KILL],
  ["the look right after the KILL still finds it, and then takes longer than the worker goes on after a KILL", SLOW_AFTER_KILL, NOTES_KILL],
];

for (const [when, ps, kill] of GETS_KILL) {
  test(`what the tests left that goes on after its TERM gets a KILL 10 seconds after that, with what it has started since, which gets no TERM while its parent runs, also when ${when}`, async (t) => {
    putPs(t, ps);
    const home = ownHome(t, `${leaves("keeper.cjs")}; until [ -s "$HOME/keeper" ]; do sleep 0.05; done`);
    putInBash(t, home, kill);
    await dispatcherIn(home);
    writeFileSync(path.join(home, "keeper.cjs"), KEEPER);
    const { said, ended } = startTest(t);
    await until("it runs", () => existsSync(path.join(home, "keeper")) && startedBy(home, "keeper") !== "");
    const keeper = startedBy(home, "keeper");
    remember(Number(keeper));
    assert.equal(await ended, 0, said());
    const kept = startedBy(home, "kept").split("\n");
    remember(...kept.map(Number));
    await until("it has stopped", () => !isGoing(keeper), 5);
    await until("all that it started has stopped", () => !kept.some(isGoing), 5);
    assert.equal(butTurns(said()), "");
    assert.ok(existsSync(path.join(home, "failed")), "ps did what this row is about");
    assert.equal(existsSync(path.join(home, "killed")), kill !== "", "the kill of this row had its KILL");
    assert.ok(existsSync(path.join(home, "termed")), "it got a TERM first");
    // It would be 5 seconds if they counted from before a slow look. A busy machine may note the TERM late.
    const had = Date.now() - Number(startedBy(home, "termed"));
    assert.ok(had > 7000, `it had ${had} milliseconds after its TERM`);
    assert.ok(kept.length > 1, "the first of them got the TERM too, as it ran by then");
    assert.ok(kept.length < 5, `it started ${kept.length}, so what it started got a TERM, and not only the KILL`);
  });
}

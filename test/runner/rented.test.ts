// Starts hive: worker, test
// Since when each machine is up and what it has cost, by a clock that the test
// sets: the module alone, and then through a dispatcher in this process.

import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { HOST, PROTOCOL, ask } from "../../src/runner/reach.ts";
import type { WorkerState } from "../../src/runner/reach.ts";
import { costAt, costOf, openTimes, savedAt, savedTimes, timesAt } from "../../src/runner/rented.ts";
import type { Stretch, Times, UpTime } from "../../src/runner/rented.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { AGAIN, LIMIT, NAMED, WAITS, dispatchHere, hasBegun, letEnd, otherComputer, ownHome, startNamed, startWorker, tokenOf, until } from "../dispatching.ts";
import type { Computer, Named, Working } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";

/** A test that fails when it isn't done in time. Those that go through the dispatcher start many processes. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: 2 * LIMIT }, work);

const MINUTE = 60_000;

/** What is so at a minute: whether mini is there, and its price for an hour, null for none, or undefined when the prices can't be read. */
type Look = [minute: number, isThere: boolean, price: number | null | undefined];

/** mini is there from one minute to another, a look at each, at that price. */
const during = (from: number, to: number, price: number | null | undefined): Look[] => Array.from({ length: to - from + 1 }, (_, i) => [from + i, true, price]);

/** A line of mini's in ~/.hive/rented.jsonl: from which minute to which, its price for an hour and its cost. */
type Line = [from: number, to: number, price: number, cost: number];

const lineOf = ({ name, from, to, price, cost }: Stretch, began = 0): Line => {
  assert.equal(name, "mini");
  return [(Date.parse(from) - began) / MINUTE, (Date.parse(to) - began) / MINUTE, price, Number(cost.toFixed(6))];
};

/** Each row is the looks at mini, then the minute since when it is up with its cost, or null when it has no time, and the lines that it got. */
const LOOKS: [what: string, looks: Look[], up: [since: number, cost: number] | null, lines: Line[]][] = [
  ["is up since it connected, and costs the hours since then times its price", during(3, 33, 2), [3, 1], []],
  ["that is gone for just under 5 minutes has been up all along", [...during(0, 10, 6), [14.99, false, 6], [14.99, true, 6]], [0, 1.499], []],
  ["that is gone for 5 minutes is up since it is back", [...during(0, 10, 6), [15, true, 6]], [15, 0], [[0, 10, 6, 1]]],
  ["that is gone has the cost that it had when it was last heard from", [...during(0, 10, 6), [14, false, 6]], [0, 1], []],
  ["that is still gone after 5 minutes has no time any more", [...during(0, 10, 6), [15, false, 6], [16, false, 6]], null, [[0, 10, 6, 1]]],
  ["with no price that is gone for 5 minutes gets no line", [...during(0, 10, null), [15, false, null]], null, []],
  ["whose price changed while it was gone for 5 minutes had the old one", [...during(0, 10, 6), [15, false, 12]], null, [[0, 10, 6, 1]]],
  ["whose dispatcher's computer slept for an hour is up since that woke", [...during(0, 10, 6), [70, true, 6], [71, true, 6]], [70, 0.1], [[0, 10, 6, 1]]],
  ["that gets its first price late costs that from when it connected", [...during(0, 29, null), [30, true, 2]], [0, 1], []],
  ["that gets its first price while it is gone costs that from when it connected", [...during(0, 30, null), [32, false, 2]], [0, 1], []],
  ["whose price changes while it is up costs the sum at both", [...during(0, 30, 2), ...during(30, 60, 4)], [0, 3], [[0, 30, 2, 1]]],
  ["whose price changes twice at one moment gets no line for the one between", [...during(0, 30, 2), [30, true, 3], ...during(30, 60, 4)], [0, 3], [[0, 30, 2, 1]]],
  ["whose price changes and that then leaves gets a line for each price", [...during(0, 30, 2), ...during(30, 60, 4), [65, false, 4]], null, [[0, 30, 2, 1], [30, 60, 4, 2]]],
  ["whose price changes while it is gone costs the old one until it was last heard from", [...during(0, 30, 2), [32, false, 4], [34, true, 4], ...during(35, 60, 4)], [0, 3], [[0, 30, 2, 1]]],
  ["whose price changed while it was gone, and that is seen only once it is back, costs the old one until it was last heard from", [...during(0, 30, 2), [34, true, 4], ...during(35, 60, 4)], [0, 3], [[0, 30, 2, 1]]],
  ["whose price was taken away and set again isn't counted for the time between", [...during(0, 30, 2), ...during(30, 60, null), ...during(60, 90, 4)], [0, 3], [[0, 30, 2, 1]]],
  ["whose price is taken away keeps what it cost", [...during(0, 30, 2), ...during(30, 60, null)], [0, 1], [[0, 30, 2, 1]]],
  ["keeps its price while the prices can't be read", [...during(0, 30, 2), ...during(31, 60, undefined)], [0, 2], []],
];

/** Goes on from the times that the files have, at the level off for a machine that connects. */
const opened = () => openTimes(() => "off");

/** What a line of mini's says of its runs: from which minute to which, for how many minutes it had a run, how many it was given, and its level. */
type Used = [from: number, to: number, busy: number, runs: number, level: string];

function usedOf({ from, to, busy, runs, level }: Stretch, began = 0): Used {
  return [(Date.parse(from) - began) / MINUTE, (Date.parse(to) - began) / MINUTE, busy! / 60, runs!, level!];
}

/** What a dispatcher tells the times of mini, each at a minute. */
interface Told {
  /** mini is there, from then on at that price when one is given. */
  at: (minute: number, price?: number | null) => void;
  /** The dispatcher's computer slept until then. */
  wakes: (minute: number) => void;
  given: (minute: number) => void;
  ran: (minute: number) => void;
  /** It has gone, and was last heard from then. */
  left: (minute: number) => void;
  /** It is still gone then. */
  gone: (minute: number) => void;
  /** The level from then on. */
  level: (name: string) => void;
  /** The dispatcher stops, and saves the times. */
  stops: (minute: number) => void;
  /** Another dispatcher starts, by whether mini still has its run. With no stop before, the last one was killed. */
  starts: (minute: number, hasRun: boolean) => void;
}

/** Each row is what the times are told of mini, which costs $60 an hour at first, and what its lines say then. */
const USES: [what: string, tell: (mini: Told) => void, lines: Used[]][] = [
  ["with two runs that end was busy for both", ({ at, given, ran, left, gone }) => { at(0); given(1); ran(3); given(3); ran(3.5); at(10); left(10); gone(15); }, [[0, 10, 2.5, 2, "off"]]],
  ["that leaves with its run was busy until then", ({ at, given, ran, left, gone }) => { at(0); given(4); at(10); left(10); ran(10); gone(15); }, [[0, 10, 6, 1, "off"]]],
  ["whose price changes during a run has the seconds of each time, and the run in the first", ({ at, given, ran, left, gone }) => { at(0); given(4); at(6); at(6, 120); at(8); ran(9); at(10); left(10); gone(15); }, [[0, 6, 2, 1, "off"], [6, 10, 3, 0, "off"]]],
  ["whose price changes twice at one moment has the run that it got in between in the next line", ({ at, given, ran, left, gone }) => { at(0); at(5); at(5, 120); given(5); at(5, 240); ran(6); at(10); left(10); gone(15); }, [[0, 5, 0, 0, "off"], [5, 10, 1, 1, "off"]]],
  ["that gets its first price late has its runs from when it connected", ({ at, given, ran, left, gone }) => { at(0, null); given(1); ran(2); at(5, 60); given(6); ran(9); at(10); left(10); gone(15); }, [[0, 10, 4, 2, "off"]]],
  ["whose price was taken away has none of the runs from before the next one", ({ at, given, ran, left, gone }) => { at(0); given(1); ran(2); at(3); at(3, null); given(4); at(6, null); at(6, 60); ran(7); at(10); left(10); gone(15); }, [[0, 3, 1, 1, "off"], [6, 10, 1, 0, "off"]]],
  ["that was last heard from before its run ended was busy until it was heard from", ({ at, given, ran, left, gone }) => { at(0); given(1); at(4); ran(4); left(2); gone(7); }, [[0, 2, 1, 1, "off"]]],
  ["that comes back after its run ended unheard wasn't busy while it was gone", ({ at, given, ran, left, gone }) => { at(0); given(1); at(4); ran(4); left(2); at(6); at(10); left(10); gone(15); }, [[0, 10, 1, 1, "off"]]],
  ["that vanishes with its run and comes back wasn't busy while it was gone", ({ at, given, ran, left, gone }) => { at(0); given(1); at(4); left(3); ran(4); at(6); given(7); ran(8); at(10); left(10); gone(15); }, [[0, 10, 3, 2, "off"]]],
  ["whose dispatcher's computer slept during a run goes on with it, and wasn't given it anew", ({ at, wakes, given, ran, left, gone }) => { at(0); given(4); at(5); wakes(65); ran(67); at(70); left(70); gone(75); }, [[0, 5, 1, 1, "off"], [65, 70, 2, 0, "off"]]],
  ["has the level at which it connected on each line, until it connects anew", ({ at, left, gone, level }) => { level("low"); at(0); level("a new level"); at(5); at(5, 120); at(10); left(10); gone(15); at(20); at(22); left(22); gone(27); }, [[0, 5, 0, 0, "low"], [5, 10, 0, 0, "low"], [20, 22, 0, 0, "a new level"]]],
  ["that had a run and connects anew once its time has ended has no run then", ({ at, given, ran, left, gone }) => { at(0); given(1); ran(2); at(3); left(3); gone(8); at(10); at(11); left(11); gone(16); }, [[0, 3, 1, 1, "off"], [10, 11, 0, 0, "off"]]],
  ["is never busy for longer than it was up", ({ at, given, ran, left, gone }) => { at(0); given(0); ran(3); given(3); left(2); gone(7); }, [[0, 2, 2, 2, "off"]]],
  ["keeps its runs and its level while the dispatcher is off for 2 minutes, which don't count", ({ at, given, ran, left, gone, level, stops, starts }) => { level("low"); at(0); given(1); ran(2); given(3); stops(4); level("off"); starts(6, true); at(6); ran(7); at(8); left(8); gone(13); }, [[0, 8, 3, 2, "low"]]],
  ["whose run goes on while the dispatcher is off for 18 minutes has it from when it connects anew", ({ at, given, ran, left, gone, stops, starts }) => { at(0); given(1); stops(2); starts(20, true); at(20); ran(22); at(23); left(23); gone(28); }, [[0, 2, 1, 1, "off"], [20, 23, 2, 0, "off"]]],
  ["whose dispatcher is killed just after it gave a run was given that", ({ at, given, ran, left, gone, starts }) => { at(0); given(1); starts(2, true); at(2); ran(4); at(5); left(5); gone(10); }, [[0, 5, 2, 1, "off"]]],
  ["whose dispatcher is killed just after a run of 6 seconds had it for those", ({ at, given, ran, left, gone, starts }) => { at(0); given(0); ran(0.1); at(0.15); starts(1, false); at(1); at(2); left(2); gone(7); }, [[0, 2, 0.1, 1, "off"]]],
];

for (const [what, tell, lines] of USES) {
  anyTest(`a machine ${what}`, (t) => {
    const home = ownHome(t, "exit 0");
    mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
    let [isThere, price, level]: [boolean, number | null, string] = [false, 60, "off"];
    let times = openTimes(() => level);
    let looked = 0;
    const look = (minute: number) => {
      times.look(minute * MINUTE, isThere ? ["mini"] : [], () => price);
      looked = minute;
    };
    tell({
      at: (minute, its = price) => {
        while (isThere && looked + 1 < minute) look(looked + 1); // Or it would have slept.
        [isThere, price] = [true, its];
        look(minute);
      },
      wakes: look,
      given: (minute) => {
        look(minute); // As the dispatcher does at each run that it gives, and at each that is gone.
        times.given("mini", minute * MINUTE);
      },
      ran: (minute) => {
        look(minute);
        times.ran("mini", minute * MINUTE);
      },
      left: (minute) => {
        isThere = false;
        times.left("mini", minute * MINUTE);
      },
      gone: look,
      level: (name) => (level = name),
      stops: (minute) => {
        look(minute);
        times.keep();
      },
      starts: (minute, hasRun) => {
        times = openTimes(() => level);
        isThere = false;
        if (hasRun) times.goesOn("mini", minute * MINUTE);
      },
    });
    assert.deepEqual(usesOf(home), lines);
  });
}

for (const [what, looks, up, lines] of LOOKS) {
  anyTest(`a machine ${what}`, () => {
    let times: UpTime[] = [];
    const ended: Stretch[] = [];
    for (const [minute, isThere, price] of looks) {
      const at = timesAt(times, minute * MINUTE, isThere ? ["mini"] : [], () => price);
      times = at.times;
      ended.push(...at.ended);
    }
    const got = times.map((time) => [time.since / MINUTE, Number(costOf(time).toFixed(6))]);
    assert.deepEqual(got, up === null ? [] : [up]);
    assert.deepEqual(ended.map((line) => lineOf(line)), lines);
  });
}

/** It is 09:00 on 14 December, by the local time of wherever the test runs. */
const NOW = new Date(2026, 11, 14, 9, 0).getTime();
const at = (daysAgo: number, hour: number) => new Date(2026, 11, 14 - daysAgo, hour, 0).getTime();

/** A line from one moment to another, at $1 an hour, with something else in place of some of it. */
const line = (from: number, to: number, other: Record<string, unknown> = {}) =>
  JSON.stringify({ name: "mini", from: new Date(from).toISOString(), to: new Date(to).toISOString(), price: 1, cost: (to - from) / (60 * MINUTE), ...other });
/** A time of mini's that isn't ended yet, at $2 an hour, which cost $100 before at another price, of which there is a line. */
const time = (from: number, heard: number): UpTime => ({ name: "mini", since: from, heard, price: 2, from, before: 100 });

/** Each row is the lines of the file, the times that aren't ended, and what all cost today and in the last 7 days. */
const SUMS: [what: string, lines: string[], times: UpTime[], today: number, week: number][] = [
  ["no time", [], [], 0, 0],
  ["a time over midnight, which counts on each day for its part", [line(at(1, 22), at(0, 3))], [], 3, 5],
  ["a time from 6 days ago", [line(at(6, 0), at(6, 2))], [], 0, 2],
  ["a time from 7 days ago, which doesn't count", [line(at(7, 10), at(7, 12)), line(at(7, 22), at(6, 0))], [], 0, 0],
  ["a time over the start of the 7 days, which counts from there", [line(at(7, 23), at(6, 2))], [], 0, 2],
  ["a time that began before the 7 days and isn't ended yet", [], [time(at(8, 9), NOW)], 18, 2 * (6 * 24 + 9)],
  ["a time that isn't ended yet beside those that are, also of another machine", [line(at(0, 1), at(0, 2)), line(at(0, 1), at(0, 4), { name: "you@mini-2" })], [time(at(0, 8), NOW)], 6, 6],
  ["a time that ended while no dispatcher ran, and has no line yet", [], [time(at(1, 23), at(0, 1))], 2, 4],
  ["a time that has its line already", [line(at(0, 1), at(0, 2), { price: 2, cost: 2 })], [time(at(0, 1), at(0, 2) - 5000)], 2, 2],
  [
    "damaged lines, which are left out",
    ["{", "null", "[]", ...[{ name: undefined }, { name: "my mini" }, { from: "then" }, { to: 5 }, { to: new Date(at(0, 1)).toISOString() }, { price: "1" }, { cost: null }].map((other) => line(at(0, 1), at(0, 2), other)), line(at(0, 1), at(0, 2)), '{"name":"mini"'],
    [],
    1,
    1,
  ],
];

for (const [what, lines, times, today, week] of SUMS) {
  anyTest(`what the rented machines cost today and in the last 7 days, from the files, with ${what}`, (t) => {
    const home = ownHome(t, "exit 0");
    mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
    writeFileSync(path.join(home, ".hive/rented.jsonl"), lines.map((text) => `${text}\n`).join(""));
    writeFileSync(path.join(home, ".hive/dispatcher/up"), JSON.stringify(times));
    const cost = costAt(savedAt(NOW, () => 2), NOW);
    assert.deepEqual([cost.today, cost.week].map((sum) => Number(sum.toFixed(6))), [today, week]);
  });
}

/** The lines of the file in that home folder. */
function stretchesIn(home: string): Stretch[] {
  const file = path.join(home, ".hive/rented.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((text) => JSON.parse(text) as Stretch) : [];
}

/** mini's lines as the file in that home folder has them, by the minute since `began`. */
const linesOf = (home: string, began = 0): Line[] => stretchesIn(home).map((stretch) => lineOf(stretch, began));

/** What those lines say of its runs. */
const usesOf = (home: string, began = 0): Used[] => stretchesIn(home).map((stretch) => usedOf(stretch, began));

anyTest("a dispatcher that was killed between adding a line and saving the times adds no second one, and counts that time once", (t) => {
  const home = ownHome(t, "exit 0");
  const file = path.join(home, ".hive/dispatcher/up");
  mkdirSync(path.dirname(file), { recursive: true });
  const times = opened();
  times.look(0, ["mini"], () => 60);
  times.given("mini", 0);
  times.look(6000, ["mini"], () => 60);
  const before = readFileSync(file, "utf8"); // In which mini was last heard from at 0.
  times.look(6000, ["mini"], () => 120);
  assert.deepEqual(linesOf(home), [[0, 0.1, 60, 0.1]]);

  writeFileSync(file, before);
  const again = opened();
  again.look(12_000, ["mini"], () => 120);
  assert.deepEqual(linesOf(home), [[0, 0.1, 60, 0.1]]);
  assert.equal(Number(costOf(again.of("mini")!).toFixed(6)), 0.3);
  assert.equal(Number(again.cost(12_000).week.toFixed(6)), 0.3);
  again.look(12_000, ["mini"], () => 60);
  assert.deepEqual(usesOf(home), [[0, 0.1, 0.1, 1, "off"], [0.1, 0.2, 0, 0, "off"]], "the run counts only in the line that was there");
});

anyTest("times that were saved before hive kept the runs count from 0, at the level that holds when they are read", (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  writeFileSync(path.join(home, ".hive/dispatcher/up"), JSON.stringify([{ name: "mini", since: 0, heard: 10 * MINUTE, price: 60, from: 0, before: 0 }]));
  let level = "low";
  let times = openTimes(() => level);
  level = "off";
  times.look(10 * MINUTE + 5000, ["mini"], () => 60);
  times = openTimes(() => level); // By another dispatcher, after that one was killed.
  times.look(11 * MINUTE, ["mini"], () => 60);
  times.given("mini", 11 * MINUTE);
  times.look(13 * MINUTE, ["mini"], () => 60);
  times.ran("mini", 13 * MINUTE);
  times.look(18 * MINUTE, [], () => 60);
  assert.deepEqual(usesOf(home), [[0, 13, 2, 1, "low"]]);
});

/**
 * mini costs $60 an hour for a minute, and then $120 for one. Each row is the files that no one can read or write, by
 * their names in ~/.hive, and whether that is only until the price changes, or from then on until the dispatcher has
 * stopped. Then come the lines that mini has once the next dispatcher ran, and what that one says that mini cost.
 */
const IN_THE_WAY: [when: string, files: string[], isAtStart: boolean, lines: Line[], next: number][] = [
  ["can't be read when the dispatcher starts", ["rented.jsonl"], true, [[0, 1, 60, 1], [1, 2, 120, 2]], 3],
  ["can't be written when a time ends", ["rented.jsonl"], false, [[1, 2, 120, 2]], 2],
  ["can't be written when a time ends, and nor can the times", ["rented.jsonl", "dispatcher/up.new"], false, [[0, 1, 60, 1], [1, 2, 120, 2]], 3],
];

for (const [when, files, isAtStart, lines, next] of IN_THE_WAY) {
  anyTest(`a file of what the rented machines cost that ${when} doesn't end the dispatcher, which counts all of mini's time, and the next one counts $${next}`, (t) => {
    const home = ownHome(t, "exit 0");
    mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
    const block = () => files.forEach((name) => mkdirSync(path.join(home, ".hive", name))); // A folder, which no one can read or write as a file, not even root.
    const free = () => files.forEach((name) => rmSync(path.join(home, ".hive", name), { recursive: true }));
    const look = (times: Times, minute: number, price: number) => times.look(minute * MINUTE, ["mini"], () => price);
    const weekOf = (times: Times) => Number(times.cost(2 * MINUTE).week.toFixed(6));
    look(opened(), 0, 60); // By an earlier dispatcher, whose times this one goes on from.
    if (isAtStart) block();
    const times = opened();
    look(times, 1, 60);
    if (isAtStart) free();
    else block();
    look(times, 1, 120);
    look(times, 2, 120);
    assert.equal(weekOf(times), 3);
    assert.equal(times.of("mini")!.since, 0);
    times.keep(); // As it does when it stops.
    if (!isAtStart) free();

    const after = opened();
    look(after, 2, 120);
    assert.equal(weekOf(after), next);
    look(after, 2, 60);
    assert.deepEqual(linesOf(home), lines);
    assert.equal(weekOf(after), next);
  });
}

/** mini's time as the file in that home folder has it. */
const savedIn = (home: string) => (JSON.parse(readFileSync(path.join(home, ".hive/dispatcher/up"), "utf8")) as UpTime[]).find(({ name }) => name === "mini");

anyTest("a machine that vanishes was last heard from when the dispatcher says, but never later than its time has it, as after a sleep", (t) => {
  const home = ownHome(t, "exit 0");
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  const times = opened();
  times.look(0, ["mini"], () => 2);
  times.look(2 * MINUTE, ["mini"], () => 2);
  times.left("mini", MINUTE);
  assert.equal(savedIn(home)!.heard, MINUTE);
  times.left("mini", 60 * MINUTE);
  assert.equal(savedIn(home)!.heard, MINUTE);
});

/** A time as the file has it, with something else in place of some of it. */
const timeWith = (other: Record<string, unknown>) => JSON.stringify([{ name: "mini", since: 0, heard: 0, price: 2, from: 0, before: 0, ...other }]);

/** Each row is what the file has that can't be read as times. */
const UNREADABLE: [what: string, text: string][] = [
  ["no JSON", "no list"],
  ["no list", "{}"],
  ["null", "null"],
  ["a list with null in it", "[null]"],
  ["a time with no name", timeWith({ name: undefined })],
  ["a time whose name no worker can have", timeWith({ name: "my mini" })],
  ["a time whose moment is a text", timeWith({ heard: "0" })],
  ["a time with no cost before", timeWith({ before: null })],
  ["a time whose price is a text", timeWith({ price: "2" })],
  ["a time whose busy time is a text", timeWith({ busy: "0" })],
  ["a time whose level is no text", timeWith({ level: 1 })],
  ["a time whose number of runs is a text", timeWith({ runs: "1" })],
  ["a time with a run that began at no moment", timeWith({ run: { to: null } })],
  ["a time with a run whose end is a text", timeWith({ run: { from: 0, to: "0" } })],
];

for (const [what, text] of UNREADABLE) {
  anyTest(`a file of the times that has ${what} is named with why, and the dispatcher counts from then on`, (t) => {
    const file = path.join(ownHome(t, "exit 0"), ".hive/dispatcher/up");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    assert.throws(savedTimes, ({ message }: Error) => message.startsWith(`Since when the rented machines are up can't be read from ${file}: `));
    opened().look(MINUTE, ["mini"], () => 3);
    assert.deepEqual(savedTimes(), [{ name: "mini", since: MINUTE, heard: MINUTE, price: 3, from: MINUTE, before: 0, busy: 0, runs: 0, level: "off", run: null }]);
  });
}

anyTest("the times are saved at each change and every 10 seconds, and a file that can't be written doesn't end the dispatcher", (t) => {
  const home = ownHome(t, "exit 0");
  const file = path.join(home, ".hive/dispatcher/up");
  mkdirSync(path.dirname(file), { recursive: true });
  const times = opened();
  const look = (second: number, price: number) => times.look(second * 1000, ["mini"], () => price);
  look(0, 2);
  look(9, 2);
  assert.equal(savedIn(home)!.heard, 0);
  look(10, 2);
  assert.equal(savedIn(home)!.heard, 10_000);
  look(11, 3);
  assert.deepEqual([savedIn(home)!.heard, savedIn(home)!.price], [11_000, 3]);
  rmSync(file);
  mkdirSync(path.join(file, "in the way"), { recursive: true });
  look(12, 4);
  assert.equal(times.of("mini")!.price, 4);
  rmSync(file, { recursive: true });
  look(13, 4);
  assert.deepEqual([savedIn(home)!.heard, savedIn(home)!.price], [13_000, 4], "the next look tries again");
});

/** mini as the dispatcher of this process's home folder answers to GET /state, or undefined when it doesn't list it. */
const miniNow = async () => (await standsHere())!.machines.find(({ name }) => name === "mini");
const rentedNow = async (): Promise<WorkerState["rented"]> => (await miniNow())?.rented;

const setPrices = (home: string, text: string) => writeFileSync(path.join(home, ".hive/dispatcher/prices"), text);

/** A dispatcher in this process with mini connected, which costs $60 an hour, so $1 a minute. `at` sets the clock to that many minutes after mini connected, which was at `began`. */
async function rentedMini(t: TestContext, began = Date.now()): Promise<{ home: string; port: number; mini: Computer; worker: Working; began: number; at: (minute: number) => void; stop: () => Promise<void> }> {
  const home = ownHome(t, `${NAMED}\n[ ! -e "$HOME/fails" ]`);
  t.mock.timers.enable({ apis: ["Date"], now: began }); // The dispatcher is in this process, and all else goes by the real time.
  const { port, stop } = await dispatchHere(t, {});
  setPrices(home, "60 mini\n");
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, port, "mini");
  await until("mini is there", async () => (await rentedNow()) !== undefined);
  return { home, port, mini, worker, began, at: (minute) => t.mock.timers.setTime(began + minute * MINUTE), stop };
}

/** Asserts that mini is up since that minute and has cost that much, to a tenth of a cent. */
async function isUp(began: number, since: number, cost: number): Promise<void> {
  const its = (await rentedNow())!;
  assert.deepEqual([(its.since - began) / MINUTE, Number(its.cost.toFixed(3))], [since, cost]);
}

/** Stops the worker as Ctrl-C does, and waits until the dispatcher doesn't have it any more. */
async function stopWorker({ process: worker, ended }: Working): Promise<void> {
  process.kill(-worker.pid!, "SIGINT");
  await ended;
  await until("mini has left", async () => (await miniNow()) === undefined);
}

/** Each row is for how many minutes mini or the dispatcher is gone, once mini was up for 3, and since when mini is up then, with its cost a minute later and the lines that it has got. */
const AWAY: [minutes: number, since: number, cost: number, lines: Line[]][] = [
  [4, 0, 8, []],
  [6, 9, 1, [[0, 3, 60, 3]]],
];

for (const [minutes, since, cost, lines] of AWAY) {
  const what = since === 0 ? "has been up all along" : "is up since it is back";
  test(`a machine whose worker is stopped and starts again after ${minutes} minutes ${what}`, async (t) => {
    const { home, mini, port, worker, began, at } = await rentedMini(t);
    at(3);
    await isUp(began, 0, 3);
    await stopWorker(worker);
    at(3 + minutes);
    startWorker(mini, port, "mini");
    await until("mini is back", async () => (await rentedNow()) !== undefined);
    at(4 + minutes);
    await isUp(began, since, cost);
    assert.deepEqual(linesOf(home, began), lines);
    if (lines.length > 0) assert.equal(statSync(path.join(home, ".hive/rented.jsonl")).mode & 0o777, 0o600, "only the user can read it");
  });

  test(`a machine whose dispatcher was off for ${minutes} minutes ${what}`, async (t) => {
    const { home, port, began, at, stop } = await rentedMini(t);
    at(3);
    await stop();
    assert.equal(savedIn(home)!.heard, began + 3 * MINUTE, "it stopped at that moment");
    at(3 + minutes);
    await dispatchHere(t, {}, port);
    await until("mini is back", async () => (await rentedNow()) !== undefined);
    at(4 + minutes);
    await isUp(began, since, cost);
    assert.deepEqual(linesOf(home, began), lines);
  });
}

test("what the rented machines cost counts each price that a machine had, also once it has none, and is the same for the next dispatcher", async (t) => {
  const { home, port, began, at, stop } = await rentedMini(t, new Date().setHours(12, 0, 0, 0)); // So that no midnight comes in between.
  /** Asserts that all cost that much, today as in the last 7 days. */
  const allCost = async (dollars: number) => {
    const { today, week } = (await standsHere())!.rentedCost!;
    assert.deepEqual([today, week].map((sum) => Number(sum.toFixed(3))), [dollars, dollars]);
  };
  at(3);
  await allCost(3);
  setPrices(home, "120 mini\n");
  await until("the new price counts", async () => (await rentedNow())?.price === 120);
  at(5);
  await allCost(7);
  setPrices(home, "");
  await until("mini has no price", async () => (await rentedNow()) === undefined);
  at(6);
  await allCost(7);
  assert.deepEqual(linesOf(home, began), [[0, 3, 60, 3], [3, 5, 120, 4]]);
  await stop();
  await dispatchHere(t, {}, port);
  await allCost(7);
});

/** Has mini run the tests called "a", which this computer can't take. */
async function keepMiniBusy(t: TestContext, home: string, mini: Computer): Promise<Named> {
  writeFileSync(path.join(home, ".hive/dispatcher/off"), "this Mac\n");
  await until("this Mac is off", async () => (await standsHere())!.machines[0]!.state === "off");
  const a = startNamed(t, "a");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  return a;
}

test("a machine that had a run when the dispatcher stopped and never comes back isn't connected, also once its run is cancelled, and left at that moment", async (t) => {
  const { home, port, mini, worker, began, at, stop } = await rentedMini(t);
  const a = await keepMiniBusy(t, home, mini);
  at(1);
  await stop();
  process.kill(-worker.process.pid!, "SIGKILL");
  await worker.ended;
  at(2);
  await dispatchHere(t, {}, port);
  const stands = async () => {
    const { state, isConnected, rented } = (await miniNow())!;
    return [state, isConnected, rented];
  };
  assert.deepEqual(await stands(), ["busy", false, undefined], "it isn't there, though its run may still go on");
  await until("a goes on", () => a.said().includes(AGAIN));
  a.process.kill("SIGINT");
  await a.ended;
  await until("its run is cancelled", async () => (await miniNow())!.state !== "busy");
  assert.deepEqual((await stands()).slice(1), [false, undefined], "nothing was heard from it");
  assert.equal(savedIn(home)!.heard, began + MINUTE);
  at(6);
  await until("its time has ended", () => savedIn(home) === undefined);
  assert.deepEqual(usesOf(home, began), [[0, 1, 1, 1, "off"]]);
});

test("a machine that goes on with its run after the dispatcher was off for 4 minutes has been up all along, and costs the price that changed meanwhile from when it was last heard from", async (t) => {
  const { home, port, mini, worker, began, at, stop } = await rentedMini(t);
  const a = await keepMiniBusy(t, home, mini);
  at(3);
  await stop();
  setPrices(home, "120 mini\n");
  at(7);
  await dispatchHere(t, {}, port);
  await until("mini is back", async () => (await rentedNow()) !== undefined);
  at(8);
  await isUp(began, 0, 3 + 5 * 2);
  assert.deepEqual(linesOf(home, began), [[0, 3, 60, 3]], "the old price ended, though the dispatcher was off for less than 5 minutes");
  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
  await hasNoRun();
  await stopWorker(worker);
  at(13);
  await until("its time has ended", () => savedIn(home) === undefined);
  assert.deepEqual(usesOf(home, began), [[0, 3, 3, 1, "off"], [3, 8, 1, 0, "off"]], "it wasn't busy while the dispatcher was off, and wasn't given the run anew");
});

/** Waits until the dispatcher has no run on mini any more. */
const hasNoRun = () => until("mini has no run", async () => (await miniNow())?.state === "idle");

/** Each row is how a run on mini ends, what does that, and whether mini stays, which it does for a minute more. */
const ENDS: [how: string, end: (run: { t: TestContext; home: string; port: number; a: Named; mini: Computer; worker: Working }) => Promise<void>, stays: boolean][] = [
  ["passes", async ({ a, mini }) => {
    letEnd(mini.home, "a");
    assert.equal(await a.ended, 0, a.said());
  }, true],
  ["fails", async ({ a, mini }) => {
    writeFileSync(path.join(mini.home, "fails"), "");
    letEnd(mini.home, "a");
    assert.equal(await a.ended, 1, a.said());
  }, true],
  ["is cancelled", async ({ a }) => {
    a.process.kill("SIGINT");
    await a.ended;
  }, true],
  ["goes back in its queue as its worker is stopped", ({ worker }) => stopWorker(worker), false],
  ["goes back in its queue for another machine, since it failed before any test", async ({ t, home, port, a, mini }) => {
    startWorker(otherComputer(t, tokenOf(home)), port, "mini-2");
    await until("mini-2 is there", async () => (await standsHere())!.machines.some(({ name, state }) => name === "mini-2" && state === "idle"));
    writeFileSync(path.join(mini.home, "fails"), "");
    letEnd(mini.home, "a");
    await until("a runs on mini-2", () => a.said().includes("Running the tests on mini-2."));
  }, true],
];

for (const [how, end, stays] of ENDS) {
  test(`a machine whose run ${how} was busy until then`, async (t) => {
    const { home, port, mini, worker, began, at } = await rentedMini(t);
    at(1);
    const a = await keepMiniBusy(t, home, mini);
    at(3);
    await end({ t, home, port, a, mini, worker });
    if (stays) {
      await hasNoRun();
      at(4);
      await stopWorker(worker);
    }
    at(9);
    await until("its time has ended", () => savedIn(home) === undefined);
    assert.deepEqual(usesOf(home, began), [[0, stays ? 4 : 3, 2, 1, "off"]]);
    a.process.kill("SIGINT");
    await a.ended;
  });
}

test("a run that is given just after a price was set counts at that price", async (t) => {
  const { home, mini, worker, began, at } = await rentedMini(t);
  const off = path.join(home, ".hive/dispatcher/off");
  writeFileSync(off, "mini\n");
  await until("mini is off", async () => (await miniNow())?.state === "off");
  const b = startNamed(t, "b");
  await until("b runs here", () => hasBegun(home, "b"));
  const a = startNamed(t, "a");
  await until("a waits", () => a.said().includes(WAITS));
  at(2);
  await until("mini is up for 2 minutes", () => savedIn(home)!.heard === began + 2 * MINUTE);
  at(3); // All at once, so that the dispatcher gives the run before it looks at the prices by itself.
  setPrices(home, "120 mini\n");
  writeFileSync(off, "");
  await until("a runs on mini", () => hasBegun(mini.home, "a"));
  at(4);
  letEnd(mini.home, "a");
  assert.equal(await a.ended, 0, a.said());
  await hasNoRun();
  await stopWorker(worker);
  at(9);
  await until("its time has ended", () => savedIn(home) === undefined);
  assert.deepEqual(usesOf(home, began), [[0, 2, 0, 0, "off"], [2, 4, 1, 1, "off"]]);
  letEnd(home, "b");
  await b.ended;
});

test("a machine that was up before hive kept the runs gets the level that holds as the dispatcher starts, also one that was set for a while", async (t) => {
  const home = ownHome(t, "exit 0");
  fakeAws(t, { prints: { Reservations: [] } });
  const now = Date.now();
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  setPrices(home, "60 mini\n");
  writeFileSync(path.join(home, ".hive/dispatcher/rent-level"), `low ${new Date(now + 60 * MINUTE).toISOString()}\noff\n`);
  writeFileSync(path.join(home, ".hive/dispatcher/up"), JSON.stringify([{ name: "mini", since: now - MINUTE, heard: now, price: 60, from: now - MINUTE, before: 0 }]));
  await dispatchHere(t, {});
  await until("its level is saved", () => savedIn(home)?.level !== undefined);
  assert.equal(savedIn(home)!.level, "low");
});

test("a machine has the level that was last read when it connects while the level can't be read, and off when the dispatcher hasn't read one", async (t) => {
  fakeAws(t, { prints: { Reservations: [] } }); // Which the dispatcher asks at any level but off.
  const { home, mini, port, worker, at, stop } = await rentedMini(t);
  const file = path.join(home, ".hive/dispatcher/rent-level");
  /** Has mini leave, and connect anew once its time has ended. */
  const connectsAnew = async (its: Working, minute: number) => {
    await stopWorker(its);
    at(minute);
    await until("its time has ended", () => savedIn(home) === undefined);
    const next = startWorker(mini, port, "mini");
    await until("mini is back", async () => (await rentedNow()) !== undefined);
    return next;
  };
  assert.equal(savedIn(home)!.level, "off");
  writeFileSync(file, "low\n");
  const second = await connectsAnew(worker, 10);
  assert.equal(savedIn(home)!.level, "low");
  rmSync(file);
  mkdirSync(file); // Which no one can read as a file.
  await connectsAnew(second, 20);
  assert.equal(savedIn(home)!.level, "low");
  await stop();
  at(30);
  await dispatchHere(t, {}, port);
  await until("mini is back once more", async () => (await rentedNow()) !== undefined);
  assert.equal(savedIn(home)!.level, "off");
});

/** Asks the dispatcher something as mini's worker does, in place of a worker, so that the test knows when. */
const askAsMini = (home: string, port: number, method: "GET" | "POST", route: string, more: Record<string, string> = {}) =>
  ask({ host: HOST, port, token: tokenOf(home) }, method, route, { worker: "mini", id: "another process", version: String(PROTOCOL), ...more }).end();

/** Waits until the dispatcher has answered that with nothing to do. */
async function isTold(request: ReturnType<typeof askAsMini>): Promise<void> {
  const [answer] = await once(request, "response");
  assert.equal(answer.statusCode, 204);
  answer.resume();
}

test("a price that changes just before a machine that was gone asks for work counts from when it was last heard from", async (t) => {
  const { home, port, worker, began, at } = await rentedMini(t);
  at(3);
  await stopWorker(worker);
  at(7);
  setPrices(home, "120 mini\n"); // The dispatcher has no time to look at it by itself before the worker asks.
  await isTold(askAsMini(home, port, "GET", "/work"));
  at(8);
  await isUp(began, 0, 3 + 5 * 2);
});

test("a machine that vanished and is then stopped by hand was last heard from when it was stopped", async (t) => {
  const { home, port, worker, began, at } = await rentedMini(t);
  at(3);
  await stopWorker(worker);
  const waits = askAsMini(home, port, "GET", "/work", { ready: "yes" });
  await until("mini waits for a run", async () => (await miniNow())?.isConnected === true);
  waits.destroy();
  await until("mini has vanished", async () => (await miniNow())?.isConnected === false);
  at(7);
  await isTold(askAsMini(home, port, "POST", "/leave"));
  assert.equal(savedIn(home)!.heard, began + 7 * MINUTE);
  at(9); // 6 minutes after it vanished, and 2 after it was stopped.
  await isTold(askAsMini(home, port, "GET", "/work"));
  at(10);
  await isUp(began, 0, 10);
});

test("a price that is set, changed or taken away counts within 2 seconds, and holds when the worker and the dispatcher start again", async (t) => {
  const { home, port, mini, worker, stop } = await rentedMini(t);
  /** Goes by the file, which the dispatcher writes, since it reads the prices when it is asked how it stands too. */
  const counts = async (text: string, price: number | null) => {
    const set = performance.now();
    setPrices(home, text);
    await until(`mini costs ${price}`, () => savedIn(home)?.price === price);
    assert.ok(performance.now() - set < 3000, `the dispatcher had it ${performance.now() - set} ms after it was set`);
  };
  await counts("", null);
  assert.equal(await rentedNow(), undefined);
  await counts("2 mini\n", 2);
  await counts("3 you@mini\n", 3);
  rmSync(path.join(home, ".hive/dispatcher/prices"));
  mkdirSync(path.join(home, ".hive/dispatcher/prices")); // Which no one can read as a file.
  assert.equal((await rentedNow())!.price, 3, "the last ones count while the file can't be read");
  rmSync(path.join(home, ".hive/dispatcher/prices"), { recursive: true });
  setPrices(home, "3 you@mini\n");

  await stopWorker(worker);
  startWorker(mini, port, "mini");
  await until("mini is back", async () => (await rentedNow())?.price === 3);
  await stop();
  await dispatchHere(t, {}, port);
  await until("mini is back once more", async () => (await rentedNow())?.price === 3);
});

test("a dispatcher that starts while the prices can't be read goes on with those that the machines had, until it can read them", async (t) => {
  const { home, port, began, at, stop } = await rentedMini(t);
  const prices = path.join(home, ".hive/dispatcher/prices");
  at(3);
  await stop();
  rmSync(prices);
  mkdirSync(prices); // Which no one can read as a file.
  await dispatchHere(t, {}, port);
  await until("mini is back", async () => (await miniNow())?.isConnected === true);
  at(4);
  await isUp(began, 0, 4);
  rmSync(prices, { recursive: true });
  setPrices(home, "120 mini\n");
  await until("the new price counts", async () => (await rentedNow())?.price === 120);
  at(5);
  await isUp(began, 0, 6);
});

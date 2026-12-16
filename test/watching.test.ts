import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatcherTip, heightOf, tipOf, watchLine, whenOf } from "../herdr/mods/hive/watching.js";

const API = "/code/api";
const SINCE = new Date(2026, 0, 5, 14, 2).getTime();
const running = { since: SINCE };

// How high the Watch section is, for each state it can be in. It is one row in all of them, so that it never changes height.
const STATES: [what: string, at: object | null, narrow: boolean][] = [
  ["runs in a tab", { repo: API, running, tab: "t1" }, false],
  ["runs in a tab and is being stopped", { repo: API, running, tab: "t1", stopping: true }, false],
  ["runs outside Herdr", { repo: API, running, tab: null }, false],
  ["runs outside Herdr and is being stopped", { repo: API, running, tab: null, stopping: true }, false],
  ["is not known yet", null, false],
  ["has no repo", { repo: null }, false],
  ["is off", { repo: API, running: null }, false],
  ["is starting", { repo: API, running: null, starting: true }, false],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, false],
  ["runs, in the narrow panel", { repo: API, running, tab: "t1" }, true],
  ["is off, in the narrow panel", { repo: API, running: null }, true],
];
for (const [what, at, narrow] of STATES) {
  test(`the Watch section is 36px high while the watch ${what}`, () => assert.equal(heightOf(at, narrow), 36));
}

/** The states of the Dispatcher section, which knows of no repo, and what hovering its status says in each. */
const UNTIL = "hive test runs the tests at once on this Mac until it runs.";
const DISPATCHER: [what: string, at: object | null, tip: string][] = [
  ["is not known yet", null, ""],
  ["is unknown", { problem: "node ended with 1" }, "node ended with 1"],
  ["is off", { running: null }, UNTIL],
  ["is starting", { running: null, starting: true }, UNTIL],
  ["runs in a tab", { running, tab: "t1" }, "Since 14:02"],
  ["runs outside Herdr", { running, tab: null }, "Since 14:02, outside Herdr"],
];
for (const [what, at, tip] of DISPATCHER) {
  test(`the Dispatcher section is 36px high and says "${tip}" on hover while the dispatcher ${what}`, () => {
    assert.deepEqual([heightOf(at, false), heightOf(at, true)], [36, 36]);
    assert.equal(dispatcherTip(at), tip);
  });
}

const NOW = new Date(2026, 0, 5, 18, 0).getTime();
const PID = { pid: 7, since: SINCE };
const KEY = `7 ${SINCE}`;
const runs = (looked: number | null, waitsFor: string[] = []) => ({ repo: API, watch: { running: PID, looked, needs: [], waitsFor } });
const off = (looked: number | null) => ({ repo: API, watch: { running: null, looked, needs: [] } });
const ago = (seconds: number) => NOW - seconds * 1000;
const RUNNING = "running since 14:02 · looked 20s ago";
const OFF = "off, so pull requests aren't looked at";

/** Each row is the repo as the panel read it, what was pressed, and then the words of the Dashboard's Watch row, its button, whether that can be pressed, and what is below. With no words there is no row. */
const LINES: [what: string, at: object, presses: object, words: string | null, button?: string | null, can?: boolean, below?: RegExp][] = [
  ["runs and has looked", runs(ago(20)), {}, RUNNING, "Stop", true],
  ["looked minutes ago", runs(ago(190)), {}, "running since 14:02 · looked 3m ago", "Stop", true],
  ["has yet to look", runs(null), {}, "running since 14:02 · hasn't looked yet", "Stop", true],
  ["was read by an older panel", { repo: API, watch: { running: PID } }, {}, "running since 14:02 · hasn't looked yet", "Stop", true],
  ["waits for one card to start again", runs(ago(20), ["LAB-796"]), {}, "restarting, waits for LAB-796 · looked 20s ago", "Stop", true],
  ["waits for two cards to start again", runs(ago(20), ["LAB-796", "#12"]), {}, "restarting, waits for LAB-796 and #12 · looked 20s ago", "Stop", true],
  ["waits for three cards to start again", runs(ago(20), ["LAB-796", "#12", "a-card"]), {}, "restarting, waits for LAB-796, #12 and a-card · looked 20s ago", "Stop", true],
  ["was told to stop while it waits to start again", runs(ago(20), ["LAB-796"]), { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop", runs(ago(20)), { stops: { [KEY]: { at: ago(19) } } }, "stopping…", "Stop", false],
  ["was told to stop a while ago", runs(ago(20)), { stops: { [KEY]: { at: ago(20) } } }, RUNNING, "Stop", true, /^It hasn't stopped yet.*without waiting for its sessions/],
  ["couldn't be stopped", runs(ago(20)), { stops: { [KEY]: { at: ago(1), why: "Couldn't stop it: no" } } }, RUNNING, "Stop", true, /^Couldn't stop it: no$/],
  ["runs, after another was stopped", runs(ago(20)), { stops: { "6 1": { at: ago(1) } } }, RUNNING, "Stop", true],
  ["is off", off(null), {}, OFF, "Start", true],
  ["is off, and the last one looked", off(ago(3 * 3600 + 300)), {}, `${OFF} · looked 3h 5m ago`, "Start", true],
  ["is off, after it was told to stop", off(null), { stops: { [KEY]: { at: ago(1), why: "no" } } }, OFF, "Start", true],
  ["was told to start", off(null), { starts: { [API]: ago(9) } }, "starting…", "Start", false],
  ["was told to start a while ago", off(null), { starts: { [API]: ago(10) } }, OFF, "Start", true],
  ["of another repo was told to start", off(null), { starts: { "/code/web": ago(1) } }, OFF, "Start", true],
  ["runs, just after it was told to start", runs(ago(20)), { starts: { [API]: ago(9) } }, RUNNING, "Stop", true],
  ["couldn't be read", { repo: API, watch: null, problem: "node ended with 1" }, {}, "unknown, since the cards couldn't be read", null],
  ["has no repo", { repo: null, watch: null }, {}, null],
  ["is not known yet", {}, {}, null],
];
for (const [what, at, presses, words, button = null, can = false, below] of LINES) {
  test(`the Dashboard says ${words === null ? "nothing of" : `"${words}" of`} a watch that ${what}`, () => {
    const line: any = watchLine(at, { starts: {}, stops: {}, ...presses }, NOW);
    if (words === null) return assert.equal(line, null);
    assert.deepEqual([line.words, line.button, line.can], [words, button, can]);
    if (below === undefined) assert.equal(line.below, null);
    else assert.match(line.below, below);
  });
}

/** Each row is when a watch did something, here in this computer's time, and how the Dashboard says that at 18:00 on January 5. */
const WHENS: [at: Date, when: string][] = [
  [new Date(2026, 0, 5, 14, 2), "14:02"],
  [new Date(2026, 0, 5, 0, 0), "00:00"],
  [new Date(2026, 0, 4, 18, 0), "Jan 4 18:00"],
  [new Date(2025, 11, 14, 9, 5), "Dec 14 09:05"],
];
for (const [at, when] of WHENS) {
  test(`what a watch did has the time "${when}"`, () => assert.equal(whenOf(at.toISOString(), NOW), when));
}

// What hovering the status says, for each state.
const TIPS: [what: string, at: object | null, tip: string][] = [
  ["is not known yet", null, ""],
  ["has no repo", { repo: null }, "Open a terminal in a repo to watch it."],
  ["is unknown", { repo: API, problem: "this space is on another computer" }, "this space is on another computer"],
  ["is off", { repo: API, running: null }, "The pull requests of api wait until it runs."],
  ["is starting", { repo: API, running: null, starting: true }, "The pull requests of api wait until it runs."],
  ["runs in a tab", { repo: API, running, tab: "t1" }, "api, since 14:02"],
  ["runs outside Herdr", { repo: API, running, tab: null }, "api, since 14:02, outside Herdr"],
];
for (const [what, at, tip] of TIPS) {
  test(`hovering the status says "${tip}" while the watch ${what}`, () => assert.equal(tipOf(at), tip));
}

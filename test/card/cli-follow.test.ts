// Starts hive: follow, watch, carry-on, run, answer, resume, stop
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs, { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { startCarrying } from "../../src/card/detach.ts";
import { followCard } from "../../src/card/follow.ts";
import { cardsOf } from "../../src/card/overview.ts";
import { agentIn, handRun, isLocked, lockRun, outputOf, readRun, recordOf, runnerOf, saveRun } from "../../src/card/run-file.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { HiveError } from "../../src/error.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { dropWorktree, makeWorktree } from "../../src/git/worktree.ts";
import { isGoing } from "../../src/lock.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { answered, breakPs, clonedRepo, commands, event, fakeClaude, fillDisk, fromChat, ghIssue, linkAfter, loseGit, modeOf, newRun, setEnv, until } from "../fake-claude.ts";
import { CLI, FACTORY, asks, hive, stops, twoSlices, workingClaude } from "../fake-cli.ts";
import { handoff, watched } from "../fake-watch.ts";
import { heard } from "../heard.ts";
import { remember } from "../leftovers.ts";

const BEGINS = "Running plan, with foreman. This can take a few minutes.\n";
/** What there is of that line when the disk is full halfway through it. */
const HALF = BEGINS.slice(0, BEGINS.length / 2);
const GONE = "This card is gone, since its worktree has been cleared away.\n";
const PLANNED = answered("main", { status: "done", handoff: "The plan.", next: "build" });

/** The last line for a card that stands as `stands` says, which is how Agents in Herdr has it too. */
function lastLine(checkout: string, stands: string | RegExp): string {
  const { status, text } = cardsOf([checkout]).cards.find(({ name }) => name === "a-card")!;
  if (typeof stands === "string") assert.equal(`${status}: ${text}`, stands);
  else assert.match(`${status}: ${text}`, stands);
  return `No step of this card is running now. ${status}: ${text}\n`;
}

/** How long hive follow has to print something, or to end. */
const FOLLOW_SECONDS = 30;

/**
 * Runs hive follow in `folder` as a process of its own, in a process group of its
 * own, as in a terminal. `out` is what it has printed so far. `has` waits until it
 * has printed a text, as heard does. `ended` waits until it has ended, and gives
 * how, or fails with what it has printed by then.
 */
function follows(folder: string) {
  const following = spawn(process.execPath, [CLI, "follow"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const { out, err, how, printed, has } = heard("hive follow", following);
  const ended = async () => {
    for (const end = Date.now() + FOLLOW_SECONDS * 1000; how() === null; await setTimeout(50)) if (Date.now() > end) assert.fail(`waited too long until hive follow ends. ${printed()}`);
    return { how: how(), out: out(), err: err() };
  };
  return { pid: following.pid!, out, has: (text: string) => has(text, FOLLOW_SECONDS), ended };
}

/** What dims a line in a terminal, and what ends that. */
const [DIM, UNDIM] = ["\u001b[2m", "\u001b[22m"];

/**
 * Runs hive in `cwd` as in a terminal: with colours, and in a process group of its
 * own, which Ctrl-C reaches there. `printed` is what that terminal has by now, and
 * `fromStep` the part of it from the plan step's start on, with no colours. `has`
 * waits until it has a text, as heard does. `ended` waits until hive has ended and
 * all that it printed is there, and gives its exit code.
 */
function inTerminal(t: TestContext, cwd: string, ...args: string[]) {
  setEnv(t, "FORCE_COLOR", "1"); // Its output isn't a terminal here.
  for (const name of ["NO_COLOR", "NODE_DISABLE_COLORS"]) setEnv(t, name, undefined); // With these, node warns that it leaves them out.
  const running = spawn("sh", ["-c", 'exec "$@" 2>&1', "sh", process.execPath, CLI, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true }); // One pipe for both, so that all of it stays in order.
  const { out: printed, how, has } = heard(`hive ${args[0]}`, running);
  const fromStep = () => {
    const all = printed();
    assert.ok(all.includes(BEGINS), JSON.stringify(all));
    return all.slice(all.indexOf(BEGINS)).replaceAll(DIM, "").replaceAll(UNDIM, "");
  };
  const ended = async () => {
    await until("hive has ended in the terminal", () => how() !== null, 30);
    return how()![0];
  };
  return { pid: running.pid!, printed, fromStep, has: (text: string) => has(text, 30), ended };
}

/** Has each session of the claude that is first on the PATH say what `says` gives it, whenever that is called, and answer only once `finish` is, each time for one session. */
function talkingClaude(t: TestContext) {
  const { PATH } = process.env;
  const folder = commands(t, {});
  const [say, go] = [path.join(folder, "say"), path.join(folder, "go")];
  // It ends too once the test has, which takes the folder away.
  const loop = `while [ -d "${folder}" ]; do\n  if [ -e "${say}" ]; then cat "${say}"; rm -f "${say}"; fi\n  if [ -e "${go}" ]; then rm -f "${go}"; break; fi\n  sleep 0.05\ndone`;
  writeFileSync(path.join(folder, "claude"), `#!/bin/sh\n${loop}\nPATH="${PATH}" exec claude "$@"\n`, { mode: 0o755 });
  const says = (text: string) => {
    writeFileSync(`${say}.new`, event("assistant", { type: "text", text }));
    renameSync(`${say}.new`, say);
  };
  return { says, finish: () => writeFileSync(go, "") };
}

/** A card that a hive watch in a process of its own runs, whose sessions give `outputs`, once its first session has said `Reading.`, and what talkingClaude gives for it. */
async function watchedCard(t: TestContext, outputs: string[], code = 0) {
  const { checkout, folder } = watched(t, [], outputs, code);
  saveRun({ ...readRun(folder)!, byWatch: true });
  const claude = talkingClaude(t);
  claude.says("Reading.");
  spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("its session has said something", () => existsSync(outputOf(folder)) && readFileSync(outputOf(folder), "utf8").includes("  Reading.\n"), 30);
  return { checkout, folder, ...claude };
}

/** A card with a run in a worktree of its own, whose steps gave `handoffs`. */
function newCard(t: TestContext, handoffs: Handoff[] = []) {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs });
  return { checkout, folder };
}

/** Hands the run in `folder` to a process that stands in for the card's own hive. `end` ends that, and comes back once it has ended. It awaits nothing, so that nothing else in this process goes on meanwhile. */
function standIn(folder: string) {
  const other = spawn("sleep", ["1000"], { stdio: "ignore", detached: true });
  handRun(folder, other.pid!);
  const by = readFileSync(fileOf(folder, "hive-run.lock"), "utf8");
  return {
    pid: other.pid!,
    end: () => {
      other.kill("SIGKILL");
      for (let times = 0; isGoing(by); times++) assert.ok(times < 1000, "it has ended");
    },
  };
}

/** Has the hive that has the run in `folder` have had it since `seconds` ago. */
function hadFor(folder: string, seconds: number): void {
  const since = new Date(Date.now() - seconds * 1000);
  utimesSync(fileOf(folder, "hive-run.lock"), since, since);
}

/** Leaves what an earlier hive printed with the card in `folder`, from an hour ago. */
function leaveOutput(folder: string): void {
  writeFileSync(outputOf(folder), "What an earlier hive printed.\n");
  const then = new Date(Date.now() - 3_600_000);
  utimesSync(outputOf(folder), then, then);
}

test("hive follow prints all that the hive of a card that hive watch runs has printed, then each new line soon after it, goes on with the next step, and ends once the card asks", async (t) => {
  const { checkout, folder, says, finish } = await watchedCard(t, [PLANNED, asks]);
  const following = follows(folder);
  await following.has("  Reading.\n");
  assert.ok(following.out().startsWith(BEGINS), following.out());

  // The session waits all the while, so that each line comes by itself. The quickest counts, since a machine can stall for a few seconds.
  const took: number[] = [];
  for (const line of ["One.", "Two.", "Three."]) {
    says(line);
    await until("the card's hive has printed it", () => readFileSync(outputOf(folder), "utf8").includes(`  ${line}\n`));
    const printed = Date.now();
    await following.has(`  ${line}\n`);
    took.push(Date.now() - printed);
  }
  assert.ok(Math.min(...took) < 3000, `the lines took ${took.join(", ")} ms`);

  finish();
  await following.has("\nRunning build, with foreman. This can take a few minutes.\n");
  finish();
  const { how, out, err } = await following.ended();
  assert.deepEqual([how, err], [[0, null], ""]);
  assert.equal(out, readFileSync(outputOf(folder), "utf8") + lastLine(checkout, "Asking: build asks: Text or a number?"));
});

/** Each row is a command that runs a card in a terminal, the hand-offs that the card has by then, or null when the command starts it, and what is in the place of the file that hive follow reads, given a file outside the worktree. */
const IN_TERMINAL: [args: string[], handoffs: Handoff[] | null, put: (folder: string, other: string) => void][] = [
  [["run", FACTORY, "A card"], null, () => {}],
  [["answer", "A number."], [handoff("plan", null, { text: "Which?", needsHuman: true })], leaveOutput],
  [["resume"], [], (folder, other) => symlinkSync(other, outputOf(folder))],
];
for (const [args, handoffs, put] of IN_TERMINAL) {
  test(`hive follow prints with no colours what hive ${args[0]} prints in another terminal from the first step on, each line while the agent is still at work, goes on with the next step, and ends once the card asks`, async (t) => {
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    const other = path.join(path.dirname(checkout), "other.txt");
    writeFileSync(other, "Another file.\n");
    if (handoffs !== null) {
      makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs });
      put(folder, other);
    }
    fakeClaude(t, [PLANNED, asks]);
    const { says, finish } = talkingClaude(t);
    says("Reading.");
    const terminal = inTerminal(t, handoffs === null ? checkout : folder, ...args);
    await terminal.has("  Reading.");

    const following = follows(folder);
    await following.has("  Reading.\n");
    says("One."); // The session waits all the while.
    await following.has("  One.\n");
    finish();
    await following.has("\nRunning build, with foreman. This can take a few minutes.\n");
    finish();
    const { how, out, err } = await following.ended();
    assert.deepEqual([how, err, await terminal.ended()], [[0, null], "", 0]);
    assert.equal(out, terminal.fromStep() + lastLine(checkout, "Asking: build asks: Text or a number?"));
    assert.doesNotMatch(out, /[^\P{Cc}\n]/u);
    for (const line of ["Reading.", "One."]) assert.ok(terminal.printed().includes(`\n${DIM}  ${line}${UNDIM}\n`), JSON.stringify(terminal.printed()));
    assert.equal(modeOf(outputOf(folder)), 0o600);
    assert.equal(readFileSync(other, "utf8"), "Another file.\n");
  });
}

const [ONE, TWO, THREE] = ["One.", "Two.", "Three."].map((text) => event("assistant", { type: "text", text })) as [string, string, string];

/** Each row is why hive can't keep what a card prints in a terminal, what has that be so, the error that hive gives for it, and what is in the file's place in the end. */
const NOT_KEPT: [why: string, put: (t: TestContext, checkout: string, folder: string) => void, error: RegExp, left: (output: string) => void][] = [
  [
    "the disk is full halfway through a line and has room again after that",
    (t, checkout) => fillDisk(t, checkout, "Two."),
    /ENOSPC: no space left on device, write/,
    (output) => assert.equal(readFileSync(output, "utf8"), `${BEGINS}  One.\n  T`),
  ],
  [
    "the disk is full halfway through the first line and has room again after that",
    (t, checkout) => fillDisk(t, checkout, BEGINS.trimEnd()),
    /ENOSPC: no space left on device, write/,
    (output) => assert.equal(readFileSync(output, "utf8"), HALF),
  ],
  ["a folder is in the place of the file", (_t, _checkout, folder) => mkdirSync(outputOf(folder)), /.*\bEISDIR\b.*/, (output) => assert.deepEqual(readdirSync(output), [])],
  [
    "a link to another file takes the place of the file before hive has made it",
    (t, checkout) => {
      const other = path.join(path.dirname(checkout), "other.txt");
      writeFileSync(other, "Another file.\n");
      linkAfter(t, checkout, "rmSync", "hive-output.txt", other);
    },
    /Something else put a file or a link at \S+\/hive-output\.txt just as hive was making its own there for what it prints, so hive left it alone\./,
    (output) => assert.equal(readFileSync(readlinkSync(output), "utf8"), "Another file.\n"),
  ],
];
for (const [why, put, error, left] of NOT_KEPT) {
  test(`when ${why}, the terminal that a card runs in says once that hive follow doesn't show the rest, and the card runs on through its next step`, (t) => {
    const { checkout, folder } = newCard(t);
    fakeClaude(t, [ONE + TWO + THREE + PLANNED, ONE + asks]);
    put(t, checkout, folder);
    const { status, stdout, stderr } = hive(folder, "resume");
    assert.match(stderr, new RegExp(`^hive couldn't keep what this card prints, so hive follow doesn't show the rest: ${error.source}\\n$`));
    assert.equal(status, 0);
    assert.ok(stdout.startsWith(`${BEGINS}  One.\n  Two.\n  Three.\n\n## plan\n\nThe plan.\n`), stdout);
    assert.match(stdout, /\nRunning build, with foreman\. This can take a few minutes\.\n  One\.\n\n## build\n\nText or a number\?\n[^]*answer yes\n/);
    assert.deepEqual(readRun(folder)!.handoffs.map(({ step, text }) => [step, text]), [["plan", "The plan."], ["build", "Text or a number?"]]);
    left(outputOf(folder));
  });
}

/** Each row is how a card's hive ends while hive follow follows it. `start` starts the card, and gives back what ends that hive. Then comes how the card stands. */
const ENDS: [how: string, start: (t: TestContext) => Promise<{ checkout: string; folder: string; end: () => void }>, stands: string | RegExp][] = [
  [
    "a watch started the card's hive and its session gives no answer",
    async (t) => {
      const { checkout, folder, finish } = await watchedCard(t, [""], 1);
      return { checkout, folder, end: finish };
    },
    "Stuck: plan stopped: the session ended with no answer: claude exited with 1",
  ],
  [
    "a chat started it and hive stop stops it from another terminal",
    async (t) => {
      const { started } = workingClaude(t);
      const { checkout } = clonedRepo(t);
      const folder = path.join(`${checkout}-worktrees`, "a-card");
      const { printed } = await fromChat(checkout, "run", FACTORY, "A card");
      remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
      await until("the agent is at work", () => existsSync(started) && agentIn(folder) !== null);
      remember();
      return { checkout, folder, end: () => assert.match(hive(folder, "stop").stdout, /^The card has stopped\./) };
    },
    "Stuck: stopped before plan was done",
  ],
  [
    "hive stop stops it, with a run that can't be read since before hive follow began and that hive has no record of",
    async (t) => {
      const { started } = workingClaude(t);
      const { checkout } = clonedRepo(t);
      const folder = path.join(`${checkout}-worktrees`, "a-card");
      const { printed } = await fromChat(checkout, "run", FACTORY, "A card");
      remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
      await until("the agent is at work", () => existsSync(started) && agentIn(folder) !== null);
      remember();
      recordOf(folder).drop();
      writeFileSync(fileOf(folder), "{");
      return { checkout, folder, end: () => assert.match(hive(folder, "stop").stdout, /^The card has stopped\./) };
    },
    /^Stuck: The run in \S+hive-run\.json can't be read, so this card can't go on\. /,
  ],
  [
    "hive run started it in a terminal and Ctrl-C stops it there",
    async (t) => {
      const { started } = workingClaude(t);
      const { checkout } = clonedRepo(t);
      const folder = path.join(`${checkout}-worktrees`, "a-card");
      const { pid } = inTerminal(t, checkout, "run", FACTORY, "A card");
      await until("the agent is at work", () => existsSync(started) && agentIn(folder) !== null, 30);
      remember();
      return { checkout, folder, end: () => void process.kill(-pid, "SIGINT") };
    },
    "Stuck: stopped before plan was done",
  ],
];
for (const [how, start, stands] of ENDS) {
  test(`hive follow prints what is left, then how the card stands, once ${how}`, async (t) => {
    const { checkout, folder, end } = await start(t);
    const following = follows(folder);
    await following.has("Running plan, with foreman.");
    end();
    const { how, out, err } = await following.ended();
    assert.deepEqual([how, err], [[0, null], ""]);
    const printed = readFileSync(outputOf(folder), "utf8");
    assert.ok(!printed.trimEnd().endsWith("This can take a few minutes."), "the card's hive says why it ended");
    assert.equal(out, printed + lastLine(checkout, stands));
  });
}

/** Each row is where a card is started that its first step breaks down. `start` starts it with `args`, and gives back what gives all that its hive has printed from that step on, once that has ended. */
const BROKEN_DOWN: [where: string, start: (t: TestContext, checkout: string, folder: string, ...args: string[]) => Promise<() => Promise<string>>][] = [
  [
    "a chat",
    async (_, checkout, folder, ...args) => {
      const { printed } = await fromChat(checkout, ...args);
      remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
      return async () => readFileSync(path.join(checkout, ".git/hive-output-12-export-orders.txt"), "utf8");
    },
  ],
  [
    "a terminal", // Its file goes with the worktree, before the last line is printed.
    async (t, checkout, _, ...args) => {
      const { fromStep, ended } = inTerminal(t, checkout, ...args);
      return async () => {
        assert.equal(await ended(), 0);
        return fromStep();
      };
    },
  ],
];
for (const [where, start] of BROKEN_DOWN) {
  test(`hive follow of a card that was started in ${where} prints all of its breakdown, and then that the card is gone`, async (t) => {
    const { gh, checkout, folder, folderOf, orders, csv, filters, slicing, link, made } = twoSlices(t);
    const { started, finish } = workingClaude(t, [slicing, asks], path.basename(folder));
    gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), made(filters), "{}", ghIssue({ ...csv, parent: orders })];
    const kept = await start(t, checkout, folder, "run", FACTORY, link(12));
    await until("the agent is at work", () => existsSync(started), 30);

    const following = follows(folder);
    await following.has(BEGINS);
    finish();
    const { how, out, err } = await following.ended();
    assert.deepEqual([how, err], [[0, null], ""]);
    const printed = await kept();
    assert.match(printed, /\nThis card's own worktree and branch are gone\.\n/);
    assert.doesNotMatch(printed, /hive couldn't keep/);
    assert.equal(out, printed + GONE);
    await stops(folderOf("13-download-a-csv"));
  });
}

/** Each row is a card that no hive runs, how it stands, the hand-offs that it has by then, and what else is done to it, if anything. */
const STANDS: [what: string, stands: string | RegExp, handoffs: Handoff[], also?: (folder: string) => void][] = [
  ["asks", "Asking: plan asks: Which?", [handoff("plan", null, { text: "Which?\nMore.", needsHuman: true })]],
  ["failed at a step", "Stuck: build failed: No.", [handoff("plan", "build"), handoff("build", null, { text: "No.\nMore." })]],
  ["was stopped before a step", "Stuck: stopped before build was done", [handoff("plan", "build")]],
  ["has a run that something else changed", /^Stuck: The run in \S+hive-run\.json was changed by something other than hive, so this card can't go on\. /, [handoff("plan", "build")], (folder) => writeFileSync(fileOf(folder), JSON.stringify({ ...readRun(folder)!, card: "Another card" }))],
];
for (const [what, stands, handoffs, also] of STANDS) {
  test(`hive follow of a card that no hive runs and that ${what} prints only how it stands, and nothing that an earlier hive printed`, (t) => {
    const { checkout, folder } = newCard(t, handoffs);
    leaveOutput(folder);
    also?.(folder);
    const { status, stdout, stderr } = hive(folder, "follow");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.equal(stdout, lastLine(checkout, stands));
  });
}

/**
 * Follows the card in `folder` in this process, by a clock that stands still but
 * for the seconds that `pass` is given, so that none of hive follow's limits runs
 * out while this machine stalls. `said` is what it has printed, and `over` the last
 * line, or what it failed with, once there is either. `ends` waits for that, with
 * the clock going on.
 */
function followsHere(t: TestContext, checkout: string, folder: string) {
  let now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const pass = (seconds: number) => t.mock.timers.setTime((now += seconds * 1000));
  let said = "";
  const over: unknown[] = [];
  void followCard(folder, checkout, (text) => (said += `${text}\n`)).then(
    (last) => over.push(last),
    (error: unknown) => over.push(error instanceof HiveError ? error.message : error),
  );
  const ends = () => until("hive follow has ended", () => (pass(0.5), over.length > 0));
  return { said: () => said, over, pass, ends };
}

test("hive follow prints nothing while the watch has the card, such as to clear it away once its hive has ended, and then that it is gone", async (t) => {
  const { checkout, folder } = newCard(t);
  const own = standIn(folder);
  writeFileSync(outputOf(folder), "The card's own hive.\n");
  const { said, over, pass, ends } = followsHere(t, checkout, folder);
  assert.equal(said(), "The card's own hive.\n");
  own.end();
  await setTimeout(1500); // It looks every second, so it has seen that no hive has the card.
  // This process stands in for the watch from here on, for far longer than hive follow gives a hive to print something, or a card to be taken up.
  t.after(lockWatch(checkout)!);
  assert.notEqual(lockRun(folder), null);
  pass(3600);
  await setTimeout(2500);
  assert.deepEqual([said(), over], ["The card's own hive.\n", []]);
  assert.equal(dropWorktree(folder), null);
  await ends();
  assert.deepEqual([said(), over], ["The card's own hive.\n", [GONE.trimEnd()]]);
});

test("hive follow prints the last line of a card's hive, and then all of the next hive that the watch starts for it, each once", async (t) => {
  const { checkout, folder } = newCard(t);
  fakeClaude(t, [asks]);
  const { finish } = talkingClaude(t);
  t.after(lockWatch(checkout)!); // This process stands in for the watch.
  const first = standIn(folder);
  writeFileSync(outputOf(folder), "One.\n");
  const { said, over, ends } = followsHere(t, checkout, folder);
  assert.equal(said(), "One.\n");
  appendFileSync(outputOf(folder), "Two.\n");
  first.end();
  assert.notEqual(lockRun(folder), null);
  handRun(folder, (await startCarrying(folder)).pid);

  await until("it prints that the next hive runs the plan", () => said().includes(BEGINS), 30);
  finish();
  await until("that hive has ended", () => !isLocked(folder), 30);
  await ends();
  const second = readFileSync(outputOf(folder), "utf8");
  assert.ok(second.startsWith(BEGINS), second);
  assert.equal(said(), `One.\nTwo.\n${second}`);
  assert.deepEqual(over, [lastLine(checkout, "Asking: plan asks: Text or a number?").trimEnd()]);
});

test("hive follow prints the last line of a card's hive, and then all of the next hive, each once, when that one has come and ended before hive follow looks again", async (t) => {
  const { checkout, folder } = newCard(t, [handoff("plan", "build")]);
  const output = outputOf(folder);
  const first = standIn(folder);
  writeFileSync(output, "One.\n");
  const { said, over, ends } = followsHere(t, checkout, folder);
  assert.equal(said(), "One.\n");
  // hive follow goes on in this process, and nothing is awaited here, so it can't look before all of this is so.
  appendFileSync(output, "Two.\n");
  first.end();
  const second = standIn(folder);
  rmSync(output); // The next hive prints to a new file.
  writeFileSync(output, "Three.\nFour.\n");
  second.end();
  assert.deepEqual([said(), over], ["One.\n", []]);

  await ends();
  assert.deepEqual([said(), over], ["One.\nTwo.\nThree.\nFour.\n", [lastLine(checkout, "Stuck: stopped before build was done").trimEnd()]]);
});

test("a hive that a watch starts for a card prints to a new file, and a link in its place is removed, not what it leads to", async (t) => {
  const { folder } = newCard(t);
  const other = path.join(path.dirname(folder), "other.txt");
  writeFileSync(other, "Another file.\n");
  symlinkSync(other, outputOf(folder));
  const { drop, ended } = await startCarrying(folder);
  assert.ok(lstatSync(outputOf(folder)).isFile());
  drop();
  await until("that hive has ended", () => ended.aborted);
  assert.equal(readFileSync(other, "utf8"), "Another file.\n");
});

test("a watch starts no hive for a card, and writes to no other file, when a link to that takes the place of what the hive prints to before it is made", async (t) => {
  const { folder } = newCard(t);
  const [output, other] = [outputOf(folder), path.join(path.dirname(folder), "other.txt")];
  writeFileSync(other, "Another file.\n");
  chmodSync(other, 0o644);
  const remove = fs.rmSync;
  const mocked = t.mock.method(fs, "rmSync", (...args: Parameters<typeof remove>) => {
    remove(...args);
    if (args[0] === output) symlinkSync(other, output);
  });
  syncBuiltinESMExports(); // Or what imports it by its name keeps the real one.
  try {
    const why = `Something else put a file or a link at ${output} just as hive was making its own there for what it prints, so hive left it alone.`;
    await assert.rejects(startCarrying(folder).then(({ drop }) => drop()), (error) => (assert.ok(error instanceof HiveError, String(error)), assert.equal(error.message, why), true));
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual([readFileSync(other, "utf8"), modeOf(other)], ["Another file.\n", 0o644]);
});

// Its own limit fails it if it ever takes the 20 seconds that it is about.
test("hive follow of a card whose hive was killed says after 20 seconds that its agent is still at work, and how to stop it", { timeout: 20_000 }, async (t) => {
  const { started } = workingClaude(t);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("its agent is at work", () => existsSync(started) && agentIn(folder) !== null);
  const agent = agentIn(folder)!;
  remember();
  running.kill("SIGKILL");
  await once(running, "exit");

  const { said, over, pass } = followsHere(t, checkout, folder);
  pass(20);
  await setTimeout(1500); // It looks every second.
  assert.deepEqual([said(), over], ["", []], "it still waits");
  pass(0.001);
  await until("it has ended", () => over.length > 0);
  assert.deepEqual([said(), over], ["", [`The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill ${agent}`]]);
});

/** Each row is when ps begins to fail each time, as when the computer can start no more processes. */
const PS_FAILS: [when: string, fromStart: boolean][] = [
  ["from the start", true],
  ["once it has begun to print", false],
];
for (const [when, fromStart] of PS_FAILS) {
  test(`when ps fails ${when}, hive follow asks it again for 20 seconds, and then fails and says why`, async (t) => {
    const { checkout, folder } = newCard(t);
    const own = standIn(folder);
    writeFileSync(outputOf(folder), "One.\n");
    if (fromStart) breakPs(t);
    const { said, over, pass } = followsHere(t, checkout, folder);
    assert.equal(said(), fromStart ? "" : "One.\n");
    if (!fromStart) {
      breakPs(t);
      appendFileSync(outputOf(folder), "Two.\n");
      await until("it prints on all the same", () => said() === "One.\nTwo.\n");
    }
    pass(20);
    await setTimeout(1500); // It looks every second.
    assert.deepEqual(over, [], "it still asks");
    pass(0.001);
    await until("it has ended", () => over.length > 0);
    assert.deepEqual(over, [`Couldn't tell whether the process ${own.pid} is going, since ps failed: ps: no more processes`]);
  });
}

/** Each row is what hive asks ps for when that fails once, as the last line of a card that no hive runs is to come, what is so for hive to ask it, and which time it is asked that is. */
const PS_FAILS_ONCE: [what: string, put: (checkout: string, folder: string) => void, nth: number][] = [
  ["whether the watch is still going", (checkout) => void lockWatch(checkout), 1],
  // The hive that had the card last has ended, and another process has its id now. Whether that one is the hive is asked first by hive follow itself.
  ["how the card stands", (_, folder) => writeFileSync(fileOf(folder, "hive-run.lock"), `${process.pid} Thu Jan  1 00:00:00 2026`), 2],
];
for (const [what, put, nth] of PS_FAILS_ONCE) {
  test(`when ps fails once as hive follow asks it ${what}, it asks again and then prints how the card stands`, async (t) => {
    const { checkout, folder } = newCard(t, [handoff("plan", "build")]);
    put(checkout, folder);
    const { PATH } = process.env;
    const left = path.join(path.dirname(checkout), "ps-left");
    writeFileSync(left, String(nth));
    commands(t, { ps: `n=$(cat "${left}")\necho $((n - 1)) > "${left}"\n[ "$n" != 1 ] || { echo "ps: no more processes" >&2; exit 1; }\nPATH="${PATH}" exec ps "$@"` });
    const { said, over } = followsHere(t, checkout, folder);
    await until("it has ended", () => over.length > 0);
    assert.ok(Number(readFileSync(left, "utf8")) < 0, "ps has failed, and was asked again");
    assert.deepEqual([said(), over], ["", [lastLine(checkout, "Stuck: stopped before build was done").trimEnd()]]);
  });
}

/** Has the worktree in `folder` have no run, as if hive had never saved one there. */
function loseRun(folder: string): void {
  recordOf(folder).drop();
  rmSync(fileOf(folder));
}

/**
 * Each row is what hive follow asks git when none can be started, as while the
 * computer can start no more processes. Then comes who has the card for hive
 * follow to ask that, what git is asked last before there is none, and how often
 * by then, or null when there is none from the start, whether it can be started
 * again later, and how the card stands then.
 */
const NO_GIT: [what: string, put: (folder: string) => ReturnType<typeof standIn> | null, after: [asked: string | null, times?: number], isBack: boolean, stands?: RegExp][] = [
  ["where the card's files are", () => null, [null], true],
  ["whether the watch has a card whose hive has printed nothing here", standIn, ["--git-common-dir"], true],
  ["whether the watch has a card whose hive has printed nothing here", standIn, ["--git-common-dir"], false],
  ["which worktrees there are", () => null, ["--git-path hive-run.json"], true],
  ["for the files that say how the card stands", () => null, ["--git-path hive-run.lock"], true],
  ["whether a card whose worktree is on no branch has one", (folder) => (git(folder, "checkout", "--quiet", "--detach"), null), ["--git-path hive-pull.json"], true, /^Stuck: stopped before build was done \(.* to card\/a-card\)$/],
  [
    "whether a card whose worktree is on no branch and has no run has one",
    (folder) => {
      git(folder, "checkout", "--quiet", "--detach");
      loseRun(folder);
      return null;
    },
    ["--git-common-dir", 3], // For the log, for the watch, and for whether the card is being started.
    true,
    /^Stuck: its start was cut off, /,
  ],
];
for (const [what, put, after, isBack, stands = /^Stuck: stopped before build was done$/] of NO_GIT) {
  test(`when no git can be started as hive follow asks it ${what}, it asks again for 20 seconds, and then ${isBack ? "goes on once git can" : "fails and says why"}`, async (t) => {
    const { checkout, folder } = newCard(t, [handoff("plan", "build")]);
    const own = put(folder);
    const { isGone, bringBack } = loseGit(t, ...after);
    const { said, over, pass, ends } = followsHere(t, checkout, folder);
    assert.ok(isGone(), "git was asked that, and is gone since");
    await setTimeout(1500); // It looks every second.
    pass(20);
    await setTimeout(1500);
    assert.deepEqual([said(), over], ["", []], "it still asks");
    if (!isBack) {
      pass(0.001);
      await until("it has ended", () => over.length > 0);
      assert.deepEqual([said(), over], ["", ["Couldn't tell who runs this card or how it stands, since git couldn't be started: spawnSync git ENOENT"]]);
      return;
    }
    bringBack();
    if (own !== null) {
      await until("it goes on", () => said() !== "");
      own.end();
    }
    await ends();
    assert.deepEqual([said(), over], [own === null ? "" : nothingYet(own.pid), [lastLine(checkout, stands).trimEnd()]]);
  });
}

const notThere = (folder: string) => `hive can't tell how this card stands, since its worktree isn't in ${folder} any more, though git still has it, as when it was moved, or deleted by hand. If it was moved, run hive follow where it is now.`;

/** Each row is why hive can't tell how a card stands once its hive has ended, what is done to its worktree for that, and what hive follow says. */
const UNTOLD: [why: string, spoil: (folder: string, checkout: string) => void, says: (folder: string, checkout: string) => string][] = [
  [
    "its worktree can't be opened",
    (folder) => chmodSync(folder, 0),
    (folder) => `hive can't tell how this card stands, since its worktree can't be opened: EACCES: permission denied, stat '${folder}/.git'`,
  ],
  [
    "it has no run any more",
    (folder) => {
      git(folder, "checkout", "--quiet", "-b", "another"); // Or it would be a card whose start was cut off.
      loseRun(folder);
    },
    () => "hive can't tell how this card stands, since its worktree has no run any more",
  ],
  ["its worktree was moved with git", (folder, checkout) => void git(checkout, "worktree", "move", folder, `${folder}-moved`), notThere],
  ["its worktree was moved without git", (folder) => renameSync(folder, `${folder}-moved`), notThere],
  ["its worktree was deleted without git", (folder) => rmSync(folder, { recursive: true }), notThere],
  [
    "the repo's main folder was moved",
    (_, checkout) => renameSync(checkout, `${checkout}-moved`),
    (_, checkout) => `Couldn't tell who runs this card or how it stands, since the repo's main folder can't be opened: ENOENT: no such file or directory, access '${checkout}'`,
  ],
];
for (const [why, spoil, says] of UNTOLD) {
  test(`hive follow fails, and says why, when a card's hive has ended and ${why}`, async (t) => {
    const { checkout, folder } = newCard(t);
    const own = standIn(folder);
    writeFileSync(outputOf(folder), "One.\nTwo.");
    const { said, over, ends } = followsHere(t, checkout, folder);
    assert.deepEqual([said(), over], ["One.\n", []], "it holds back a line that isn't whole yet");
    spoil(folder, checkout);
    try {
      own.end();
      await ends();
    } finally {
      if (existsSync(folder)) chmodSync(folder, 0o700); // So that the test's own cleanup can remove it.
    }
    assert.deepEqual([said(), over], ["One.\nTwo.\n", [says(folder, checkout)]]);
  });
}

test("hive follow says that a card is gone only once git has removed its own folder for the worktree too, which comes last", async (t) => {
  const { checkout, folder } = newCard(t);
  const own = standIn(folder);
  const gitFolder = path.dirname(outputOf(folder));
  writeFileSync(outputOf(folder), "One.\n");
  const { said, over, pass, ends } = followsHere(t, checkout, folder);
  rmSync(folder, { recursive: true });
  own.end();
  await setTimeout(1500); // It looks every second, so it has seen that no hive has the card.
  pass(20);
  await setTimeout(1500);
  assert.deepEqual([said(), over], ["One.\n", []], "it still waits");
  rmSync(gitFolder, { recursive: true });
  await ends();
  assert.deepEqual([said(), over], ["One.\n", [GONE.trimEnd()]]);
});

/** Saves the run in `folder` as that of a benchmark's trial. */
const asTrial = (folder: string) => saveRun({ ...readRun(folder)!, trial: { stopBefore: ["build"], repo: "/repo" } });
const IN_TRIAL = "This is a benchmark's trial, and hive keeps nothing of what its steps are doing.\n";

/** Each row is where hive follow is refused, given a repo's main folder and a card's worktree, and what it says. */
const REFUSED: [where: string, folderOf: (checkout: string, folder: string) => string, says: (checkout: string) => string][] = [
  ["a checkout with no run, as hive stop is", (checkout) => checkout, (checkout) => hive(checkout, "stop").stderr],
  [
    "the worktree of a card that isn't running, whose run can't be read and that hive has no record of, as hive stop is",
    (_, folder) => (recordOf(folder).drop(), writeFileSync(fileOf(folder), "{"), folder),
    (checkout) => hive(path.join(`${checkout}-worktrees`, "a-card"), "stop").stderr,
  ],
  ["a benchmark's trial", (_, folder) => (asTrial(folder), folder), () => IN_TRIAL],
  [
    "a benchmark's trial whose run something else changed",
    (_, folder) => {
      asTrial(folder);
      writeFileSync(fileOf(folder), JSON.stringify(newRun("Another card", folder)));
      return folder;
    },
    () => IN_TRIAL,
  ],
  [
    "a worktree that was moved by hand",
    (_, folder) => {
      renameSync(folder, `${folder}-moved`);
      return `${folder}-moved`;
    },
    () => "hive can't tell how this card stands, since git doesn't list the worktree in this folder, as when it was moved by hand, which git worktree repair puts right when you run it here.\n",
  ],
];
for (const [where, folderOf, says] of REFUSED) {
  test(`hive follow is refused in ${where}`, (t) => {
    const { checkout, folder } = newCard(t);
    const { status, stdout, stderr } = hive(folderOf(checkout, folder), "follow");
    assert.deepEqual([status, stdout, stderr], [1, "", says(checkout)]);
    assert.notEqual(stderr, "");
  });
}

/** Each row is how hive follow ends while the card goes on, by the signal that then comes to all of its process group. */
const LEFT: [how: string, signal: "SIGINT" | "SIGHUP"][] = [
  ["Ctrl-C", "SIGINT"],
  ["its terminal closing", "SIGHUP"],
];
for (const [how, signal] of LEFT) {
  test(`${how} ends only hive follow, which has changed nothing, and the card runs on to its hand-off`, async (t) => {
    const { checkout, folder, finish } = await watchedCard(t, [asks]);
    const files = [...["hive-run.json", "hive-run.lock", "hive-output.txt"].map((name) => fileOf(folder, name)), path.join(checkout, ".git/hive-log.jsonl")];
    const kept = () => files.map((file) => [readFileSync(file, "utf8"), statSync(file).mtimeMs]);
    const [before, runner] = [kept(), runnerOf(folder)];
    assert.notEqual(runner, null);

    const following = follows(folder);
    await following.has("  Reading.\n");
    remember();
    process.kill(-following.pid, signal);
    const { how, err } = await following.ended();
    assert.deepEqual([how, err], [[null, signal], ""]);
    assert.deepEqual(kept(), before);
    assert.equal(runnerOf(folder), runner);

    finish();
    await until("the card has stopped", () => !isLocked(folder), 30);
    assert.deepEqual(readRun(folder)!.handoffs.map(({ step, text }) => [step, text]), [["plan", "Text or a number?"]]);
  });
}

const nothingYet = (pid: number) => `There is nothing here yet from the hive that runs this card, process ${pid}.\n`;

/** Each row is what is in the place of the file that a card's hive prints to while none of its lines is there, and what hive follow prints of that once the hive has ended. */
const NOTHING_HERE: [what: string, put: (folder: string) => void, rest: string][] = [
  ["the file of an earlier hive", leaveOutput, ""],
  ["an empty file of its own", (folder) => writeFileSync(outputOf(folder), ""), ""],
  ["a file of its own with half of its first line", (folder) => writeFileSync(outputOf(folder), HALF), `${HALF}\n`],
];
for (const [what, put, rest] of NOTHING_HERE) {
  test(`hive follow of a card whose hive has printed nothing here, with ${what} there, says so once, after 10 seconds, and then how the card stands`, async (t) => {
    const { checkout, folder } = newCard(t, [handoff("plan", "build")]);
    const own = standIn(folder);
    put(folder);
    const { said, over, pass, ends } = followsHere(t, checkout, folder);
    pass(5);
    await setTimeout(2500); // It looks every second.
    assert.deepEqual([said(), over], ["", []]);
    pass(5);
    await until("it says that nothing is here yet", () => said() !== "", 30);
    await setTimeout(2500);
    assert.deepEqual([said(), over], [nothingYet(own.pid), []]);

    own.end();
    await ends();
    assert.deepEqual([said(), over], [nothingYet(own.pid) + rest, [lastLine(checkout, "Stuck: stopped before build was done").trimEnd()]]);
  });
}

test("hive follow of a card in a terminal says after 10 seconds that nothing is here yet when the disk was full at the first line, and then how the card stands", async (t) => {
  const { checkout, folder } = newCard(t);
  fakeClaude(t, [asks]);
  const { says, finish } = talkingClaude(t);
  says("Reading.");
  fillDisk(t, checkout, BEGINS.trimEnd());
  const terminal = inTerminal(t, folder, "resume");
  await terminal.has("  Reading.");
  hadFor(folder, 10);
  const following = follows(folder);
  await following.has(nothingYet(terminal.pid));
  finish();
  const { how, out, err } = await following.ended();
  assert.deepEqual([how, err, await terminal.ended()], [[0, null], "", 0]);
  assert.equal(out, `${nothingYet(terminal.pid)}${HALF}\n${lastLine(checkout, "Asking: plan asks: Text or a number?")}`);
});

test("hive follow says nothing of a hive that has let go of the card and printed nothing here, however long that hive goes on", async (t) => {
  const { checkout, folder } = newCard(t, [handoff("plan", "build")]);
  const own = standIn(folder);
  writeFileSync(outputOf(folder), "");
  const { said, over, pass, ends } = followsHere(t, checkout, folder);
  rmSync(fileOf(folder, "hive-run.lock"));
  pass(3600);
  await setTimeout(2500); // It looks every second.
  assert.deepEqual([said(), over], ["", []]);
  own.end();
  await ends();
  assert.deepEqual([said(), over], ["", [lastLine(checkout, "Stuck: stopped before build was done").trimEnd()]]);
});

test("hive follow prints what a card's hive prints for the first time after 10 seconds, and all that it prints until its process has ended, also once it has let go of the card", async (t) => {
  const { checkout, folder } = newCard(t, [handoff("plan", "build")]);
  const own = standIn(folder);
  hadFor(folder, 10);
  const following = follows(folder);
  await following.has(nothingYet(own.pid));
  appendFileSync(outputOf(folder), "One.\n");
  await following.has("One.\n");
  rmSync(fileOf(folder, "hive-run.lock"));
  await setTimeout(3500); // It gives a card that no hive has 2 seconds to be taken up.
  appendFileSync(outputOf(folder), "Two.\n");
  await following.has("Two.\n");
  appendFileSync(outputOf(folder), "It failed.\n");
  own.end();
  const { how, out, err } = await following.ended();
  assert.deepEqual([how, err], [[0, null], ""]);
  assert.equal(out, `${nothingYet(own.pid)}One.\nTwo.\nIt failed.\n${lastLine(checkout, "Stuck: stopped before build was done")}`);
});

/** Each row is what is in the place of the file that a card's hive prints to, and why hive follow can't read it. */
const UNREADABLE: [what: string, put: (file: string) => void, why: RegExp][] = [
  ["a link to somewhere else", (file) => (writeFileSync(`${file}.other`, "Another file.\n"), symlinkSync(`${file}.other`, file)), /ELOOP: .*/],
  ["a pipe", (file) => void assert.equal(spawnSync("mkfifo", [file]).status, 0), /it is no ordinary file/],
  ["a file that nobody may read", (file) => writeFileSync(file, "One.\n", { mode: 0 }), /EACCES: .*/],
];
for (const [what, put, why] of UNREADABLE) {
  test(`hive follow fails, and says why, when ${what} is in the place of what the card's hive prints`, async (t) => {
    const { folder } = newCard(t);
    standIn(folder);
    put(outputOf(folder));
    const { how, out, err } = await follows(folder).ended();
    assert.deepEqual([how, out], [[1, null], ""]);
    assert.ok(err.startsWith(`hive can't read ${outputOf(folder)}, which has what this card's hive prints: `), err);
    assert.match(err, new RegExp(`: ${why.source}\\n$`));
  });
}

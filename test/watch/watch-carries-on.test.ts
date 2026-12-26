// Starts hive: watch, carry-on
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Handoff } from "../../src/card/run-types.ts";
import { read } from "../../src/files.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { holder } from "../../src/lock.ts";
import { END } from "../../src/factory/factory.ts";
import { agentNote, carriedIn, lockRun, outputOf, readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { event, ghPull, leaveSpace, linearWith, until } from "../fake-claude.ts";
import { BRANCH, CONFLICT, DONE, NEXT, REVIEWED, asks, chain, didFor, fixed, folderOf, handoff, idle, sliced, slicing, waitingClaude, watched } from "../fake-watch.ts";
import { remember } from "../leftovers.ts";

/** Each row is where a card that a merge started had got to when its watch was stopped, and the step that the next watch runs. */
const CARRIED_ON: [handoffs: Handoff[], step: string][] = [
  [[], "plan"],
  [[handoff("plan", "build")], "build"],
];

for (const [handoffs, step] of CARRIED_ON) {
  test(`a card that a merge started, and whose watch was stopped before ${step} was done, is carried on by the next watch`, async (t) => {
    const { checkout, watch, calls, go } = chain(t, [NEXT]);
    const stop = new AbortController();
    watch.on.chained = () => stop.abort();
    await pass(watch, stop.signal);
    await go();
    const folder = folderOf(checkout, "lab-13-next-card");
    saveRun({ ...readRun(folder)!, handoffs });

    await pass(watch, stop.signal);
    await idle(watch);
    assert.equal(calls().length, 0, "a watch that is stopping starts no session");

    const next = newWatch(checkout);
    const [status] = await pass(next);
    await idle(next);
    assert.match(status!.text, new RegExp(`^${step} is running, since \\d\\d:\\d\\d$`));
    assert.equal(status!.needsYou, false);
    assert.deepEqual(calls().map(({ cwd }) => cwd), [folder]);
  });
}

/** Starts a hive watch as a process of its own. What it prints goes to the file `said`, beside the checkout. */
function watchApart(checkout: string) {
  const said = path.join(path.dirname(checkout), "watch-said.txt");
  const to = openSync(said, "w");
  const first = spawn(process.execPath, [path.join(import.meta.dirname, "../../src/cli.ts"), "watch"], { cwd: checkout, stdio: ["ignore", to, to], detached: true });
  closeSync(to);
  return { first, said };
}

/** Waits until the session of the card in `folder` has `started`. When that takes too long, it fails with what the watch and the card's own hive said, and with the process that has the card, as its lock names it and as ps has it by now, since a card is only handed over when those two are the same. */
async function untilAtWork(started: () => boolean, folder: string, said: string, seconds?: number): Promise<void> {
  try {
    await until("its session is at work", started, seconds);
  } catch (error) {
    const tell = (what: string, ask: () => string | null) => {
      try {
        return `${what}:\n${ask()?.trim() ?? "(there is no such file)"}`;
      } catch (wrong) {
        return `${what}:\n(it can't be told: ${(wrong as Error).message})`; // Why the wait failed is still said.
      }
    };
    const lock = () => read(fileOf(folder, "hive-run.lock"));
    assert.fail(
      [
        (error as Error).message,
        tell("The watch said", () => read(said)),
        tell("The card's own hive said", () => read(outputOf(folder))),
        tell("Its lock names", lock),
        tell("ps now has that process as", () => holder(parseInt(lock() ?? ""))),
      ].join("\n"),
    );
  }
}

interface TakenOver {
  what: string;
  /** Whether the repo is taken out of its space before the next watch starts. */
  noSpace?: true;
  /** Where the card has got to, and what each of its sessions then answers. */
  handoffs: Handoff[];
  claude: string[];
  /** What GitHub says of its pull request once the sessions that the first watch had started for it have ended. */
  pull: (folder: string) => object;
  /** How it stands then, or null when it is gone. */
  stands: RegExp | null;
  /** The hand-offs that the next watch tells of in the end, and what the Services tile has of those. */
  told: string[];
  noted: string[];
  /** What Linear is asked for, in the repo of `checkout`. */
  changes: object[] | ((checkout: string) => object[]);
}
const REVIEW_DONE = [handoff("review", "pr")];
const TAKEN_OVER: TakenOver[] = [
  { what: "goes through its next steps", handoffs: REVIEW_DONE, claude: REVIEWED, pull: () => ({}), stands: /^ready to merge/, told: ["a-card: pr", "a-card: review", "a-card: pr"], noted: ["pr is done, on to review", "review is done, on to pr", "pr is done"], changes: [] },
  { what: "is sent back, in a repo that is in no space by then,", noSpace: true, handoffs: REVIEW_DONE, claude: [fixed, asks], pull: () => CONFLICT, stands: /^pr is running, .* conflicts with main$/, told: ["a-card: pr", "a-card: pr"], noted: ["pr is done", "Sent back to pr, since #1 conflicts with main", "pr asks you"], changes: [] },
  {
    what: "is broken down into sub-issues",
    handoffs: [],
    claude: [slicing, asks],
    pull: () => ({}),
    stands: null,
    told: ["a-card: plan", "lab-14-download-a-csv: plan"],
    noted: ["plan is done, and breaks the card down", "Broken down into 2 sub-issues. Its worktree and branch are gone."],
    changes: (checkout) => [...sliced(checkout), { issue: "id-14", state: "progress" }],
  },
  {
    what: "is cleared away once it has merged",
    handoffs: REVIEW_DONE,
    claude: [fixed],
    pull: (folder) => ({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }),
    stands: null,
    told: ["a-card: pr"],
    noted: ["pr is done", "Merged, #1. Its worktree and branch are gone."],
    changes: [DONE(13)],
  },
];

for (const { what, noSpace = false, handoffs, claude, pull, stands, told, noted, changes } of TAKEN_OVER) {
  test(`a card whose session runs on as its watch ends ${what} by the next one, which tells of each hand-off once`, async (t) => {
    const { checkout, folder, gh, calls } = watched(t, handoffs, claude);
    const issue = "https://linear.app/acme/issue/LAB-13";
    saveRun({ ...readRun(folder)!, card: `LAB-13 A card\n\nLink: ${issue}`, issue, byWatch: true });
    const { started, finish } = waitingClaude(t);
    const { first, said } = watchApart(checkout);
    await untilAtWork(started, folder, said);
    remember();
    first.kill("SIGKILL");
    await once(first, "exit");
    if (noSpace) leaveSpace(checkout);

    const linear = linearWith(t, [{ number: 13, title: "A card" }]);
    const tells: string[] = [];
    const next = newWatch(checkout, { handoff: (card, { step }) => tells.push(`${card}: ${step}`), chained: () => {} });
    const running = `${handoffs.length === 0 ? "plan" : "pr"} is running`;
    assert.ok((await pass(next))[0]!.text.startsWith(running));
    assert.deepEqual([tells, calls().length], [[], 0], "it has yet to answer");

    finish();
    await idle(next);
    if (existsSync(folder)) gh.set({ [BRANCH]: ghPull(pull(folder)) });
    const status = (await pass(next)).find(({ card }) => card === "a-card");
    await idle(next);
    if (stands === null) assert.deepEqual([status, existsSync(folder)], [undefined, false]);
    else assert.match(status!.text, stands);
    assert.deepEqual([tells, calls().length], [told, told.length], "each session has run once");
    assert.deepEqual(didFor(checkout, "LAB-13"), noted.map((text) => `LAB-13: ${text}`));
    assert.deepEqual(linear.changes(), typeof changes === "function" ? changes(checkout) : changes);
  });
}

test("when a card's session isn't at work in time, the wait for it says what the watch and the card's own hive said, and who has the card", async (t) => {
  const { checkout, folder } = watched(t, REVIEW_DONE, [""], 1);
  saveRun({ ...readRun(folder)!, byWatch: true });
  const { first, said } = watchApart(checkout);
  const stopped = "a-card: pr stopped: the session ended with no answer";
  await until("the watch says that the session ended", () => readFileSync(said, "utf8").includes(stopped), 30);
  const free = lockRun(folder)!;
  await assert.rejects(untilAtWork(() => false, folder, said, 0.1), ({ message }: Error) => {
    const [waited, watchSaid, hiveSaid, lock, now] = message.split(/^(?:The watch said|The card's own hive said|Its lock names|ps now has that process as):$/m);
    assert.equal(waited, "waited too long until its session is at work\n");
    assert.match(watchSaid!, /^\nWatching every card of /);
    assert.ok(watchSaid!.includes(stopped));
    assert.match(hiveSaid!, /the session ended with no answer/);
    assert.match(lock!, new RegExp(`^\\n${process.pid} .*\\d{4}\\n$`));
    assert.equal(now, lock!.trimEnd());
    return true;
  });
  free();
  remember();
  first.kill("SIGKILL");
  await once(first, "exit");
});

test("what a card's agent says and does is kept in the card's hive-output.txt, and the watch prints only its hand-off", async (t) => {
  const acts = event("assistant", { type: "text", text: "I'll read the code." }, { type: "tool_use", name: "Bash", input: { command: "echo hi" } });
  const { checkout, folder } = watched(t, [], [acts + asks]);
  saveRun({ ...readRun(folder)!, byWatch: true });
  const { first, said } = watchApart(checkout);
  await until("the watch prints the hand-off", () => /^## a-card: plan\n\nWhich one\?$/m.test(readFileSync(said, "utf8")), 30);
  remember();
  first.kill("SIGKILL");
  await once(first, "exit");
  const [kept, printed] = [outputOf(folder), said].map((file) => readFileSync(file, "utf8")) as [string, string];
  for (const line of ["I'll read the code.", "Bash echo hi"]) {
    assert.ok(kept.includes(`\n  ${line}\n`), `its file has ${JSON.stringify(kept)}`);
    assert.ok(!printed.includes(line), `the watch printed ${JSON.stringify(printed)}`);
  }
});

test("a watch prints how to look at the session of each hand-off that no watch has told of, but for a step that an older hive skipped, which has none", async (t) => {
  const skipped: Handoff = { step: "qa", text: "hive skipped qa.", next: "pr", skipped: true, answers: [] };
  const { checkout, folder } = watched(t, [handoff("review", "qa"), skipped, handoff("pr", END)]);
  carriedIn(folder).begin({ pid: spawnSync("true").pid, told: 1 }); // The hive of the watch before, which has ended.
  const { first, said } = watchApart(checkout);
  await until("the watch prints the last hand-off", () => readFileSync(said, "utf8").includes("pr is done. To see how it went: claude --resume main\n"), 30);
  remember();
  first.kill("SIGKILL");
  await once(first, "exit");
  const printed = readFileSync(said, "utf8");
  assert.ok(printed.includes("\n## a-card: qa\n\nhive skipped qa.\n\nqa is done.\n\n## a-card: pr\n"), JSON.stringify(printed));
});

test("a card that a merge started says why its session ended, until another hive has run it", async (t) => {
  const { checkout, watch, calls, go } = chain(t, [NEXT], { claude: [""], code: 1 });
  await go();
  await pass(watch);
  await idle(watch);
  const [crashed] = await pass(watch);
  assert.match(crashed!.text, /^plan stopped: the session ended with no answer/);
  assert.ok(crashed!.needsYou && crashed!.resume);
  await idle(watch);
  assert.equal(calls().length, 1, "it isn't tried again by itself");
  const folder = folderOf(checkout, "lab-13-next-card");
  // One that has only the card's run, as a hive take that is refused, runs no step of it.
  let free = lockRun(folder)!;
  await pass(watch);
  free();
  const [stays] = await pass(watch);
  await idle(watch);
  assert.deepEqual([stays!.text, calls().length], [crashed!.text, 1]);

  free = lockRun(folder)!;
  const agent = spawn("sleep", ["60"]);
  t.after(() => agent.kill("SIGKILL"));
  agentNote(folder)(agent.pid!);
  await pass(watch);
  agent.kill("SIGKILL");
  await once(agent, "exit");
  free();
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^plan is running/);
});

test("a card that a merge started, whose session stopped for want of credit, says so as the panel does", async (t) => {
  const said = { type: "assistant", message: { content: [{ type: "text", text: "Credit balance is too low" }] }, error: "billing_error" };
  const result = { type: "result", session_id: "s1", is_error: true, result: "Credit balance is too low" };
  const { watch, calls, go } = chain(t, [NEXT], { claude: [`${JSON.stringify(said)}\n${JSON.stringify(result)}`], code: 1 });
  await go();
  await pass(watch);
  await idle(watch);
  const [stopped] = await pass(watch);
  await idle(watch);
  assert.equal(stopped!.text, "plan stopped, since the account or API key has no credit left to pay for it: Credit balance is too low");
  assert.ok(stopped!.needsYou && stopped!.resume);
  assert.equal(calls().length, 1, "it isn't tried again by itself");
});

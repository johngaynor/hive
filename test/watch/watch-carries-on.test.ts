// Starts hive: watch, carry-on
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Handoff } from "../../src/card/run-types.ts";
import { git } from "../../src/git/git.ts";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { ghPull, leaveSpace, linearWith, until } from "../fake-claude.ts";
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
  /** The hand-offs that the next watch tells of in the end, and what the Watch tab has of those. */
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
    const first = spawn(process.execPath, [path.join(import.meta.dirname, "../../src/cli.ts"), "watch"], { cwd: checkout, stdio: "ignore", detached: true });
    await until("its session is at work", started);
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

test("a card that a merge started says why its session ended, until another hive has run it",async (t) => {
  const { checkout, watch, calls, go } = chain(t, [NEXT], { claude: [""], code: 1 });
  await go();
  await pass(watch);
  await idle(watch);
  const [crashed] = await pass(watch);
  assert.match(crashed!.text, /^plan stopped: the session ended with no answer/);
  assert.ok(crashed!.needsYou && crashed!.resume);
  await idle(watch);
  assert.equal(calls().length, 1, "it isn't tried again by itself");
  const free = lockRun(folderOf(checkout, "lab-13-next-card"))!;
  await pass(watch);
  free();
  const [status] = await pass(watch);
  await idle(watch);
  assert.match(status!.text, /^plan is running/);
});

test("a card that a merge started, whose session stopped for want of credit, says so as the Dashboard does", async (t) => {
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

import assert from "node:assert/strict";
import { chmodSync, existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { END } from "../src/factory.ts";
import type { Handoff } from "../src/step.ts";
import { git, holdOf, isLocked, lockRun, lockWatch, readRun, runnerOf, saveRun } from "../src/store.ts";
import type { StoppedBy } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import type { Watch } from "../src/watch.ts";
import { cardName, makeWorktree } from "../src/worktree.ts";
import { clonedRepo, closing, didOf, fakeGh, fakeLinear, fromChat, ghLink, ghPull, newRun, readsStatuses, statusAnswer, until } from "./fake-claude.ts";
import { FACTORY, workingClaude } from "./fake-cli.ts";
import { BRANCH, CONFLICT, NOTE, ON, SLICE, TURN_OFF, URL, detach, didFor, fromIssue, handoff, idle, opened, sentBack, watched } from "./fake-watch.ts";
import { remember } from "./leftovers.ts";

const cardOf = (name: string) => `${name} A card\n\nLink: https://linear.app/acme/issue/${name}`;
const CARD = cardOf("LAB-12");
const NOTED = "LAB-12: Stopped from Linear";
const ENDED = `stopped from Linear after pr was done, ${URL}`;

/** Stands in for Linear, whose issues have the statuses of these types, by their names. The first `failing` reads of them fail. `reads` is what each was given. */
function statusLinear(t: TestContext, types: Record<string, string>, failing = 0) {
  const reads: object[] = [];
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    if (readsStatuses(query) && reads.push(variables) <= failing) return { errors: [{ message: "It is down." }] };
    return statusAnswer(query, variables, (name) => types[name]) ?? closing({ number: 12, title: "A card", state: types["LAB-12"]! })(query, variables);
  });
  return { types, reads, requests };
}

/** A card from LAB-12 that has got as far as `handoffs`, and a watch on its repo. `said` is what the watches say in the terminal. */
function fromLinear(t: TestContext, handoffs: Handoff[]) {
  const card = watched(t, handoffs);
  saveRun({ ...readRun(card.folder)!, card: CARD });
  const said: string[] = [];
  const listen = (watch: Watch) => {
    watch.on.chained = (text) => said.push(text);
    return watch;
  };
  listen(card.watch);
  return { ...card, said, newWatch: () => listen(newWatch(card.checkout)) };
}

/** Each row is how a card stands that isn't running as its issue is cancelled: its hand-offs, what GitHub says of its pull request, if it has one, how it is listed then, whether auto-merge is turned off, and whether its worktree is on no branch. */
const STANDS: [what: string, handoffs: Handoff[], pull: object | string | null, text: string, turnsOff?: boolean, detached?: boolean][] = [
  ["is at its end, with auto-merge on", [opened], ghPull(ON), ENDED, true],
  ["is partway through a fix, with auto-merge on", [...sentBack(1), handoff("pr", "review")], ghPull({ ...CONFLICT, ...ON }), `stopped from Linear before review was done, ${URL}`, true],
  ["waits at a question", [handoff("pr", null, { needsHuman: true })], null, "stopped from Linear before pr was done"],
  ["has a step that failed", [handoff("plan", null)], null, "stopped from Linear before plan was done"],
  ["is to be broken down", [handoff("plan", END, { slices: [SLICE] })], null, "stopped from Linear after plan was done"],
  ["is on no branch", [opened], ghPull(), `stopped from Linear after pr was done ${NOTE}`, false, true],
  ["has a pull request that GitHub can't be asked about", [opened], "error connecting to api.github.com", "GitHub couldn't be asked about its pull request: error connecting to api.github.com"],
];
for (const [what, handoffs, pull, text, turnsOff = false, detached = false] of STANDS) {
  test(`the first pass that finds its issue cancelled holds a card that ${what}, and notes it once`, async (t) => {
    const { checkout, folder, gh, calls, newWatch } = fromLinear(t, handoffs);
    statusLinear(t, { "LAB-12": "canceled" });
    if (pull !== null) gh.set({ [BRANCH]: pull });
    if (detached) detach(folder);
    for (const watch of [newWatch(), newWatch()]) {
      const [status] = await pass(watch);
      await idle(watch);
      assert.deepEqual([status!.text, status!.needsYou], [text, true]);
      assert.equal(holdOf(folder).by(), "Linear");
      assert.deepEqual(didFor(checkout, "LAB-12"), [NOTED]);
      assert.deepEqual(gh.merges().map(({ asked }) => asked), turnsOff ? [TURN_OFF] : []);
      if (turnsOff) gh.set({ [BRANCH]: ghPull() });
    }
    assert.equal(calls().length, 0, "no step runs");
    assert.deepEqual(readRun(folder)!.handoffs, handoffs);
    assert.notEqual(git(checkout, "branch", "--list", BRANCH), "");
  });
}

test("a card that has merged is cleared away, and not stopped, when its issue is cancelled", async (t) => {
  const { checkout, folder, watch } = fromIssue(t, "MERGED");
  const { reads } = statusLinear(t, { "LAB-12": "canceled" });
  assert.deepEqual(await pass(watch), []);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(didFor(checkout, "LAB-12"), ["LAB-12: Merged, #1. Its worktree and branch are gone."]);
  assert.deepEqual(reads, [], "only the statuses of cards that haven't merged are read");
});

/** Each row is what started the card whose agent is at work, given its repo and the watch that then passes. Gives back the card's folder. */
const RUNS: [what: string, start: (checkout: string, watch: Watch) => Promise<string>][] = [
  [
    "the watch",
    async (checkout, watch) => {
      const { folder } = makeWorktree(checkout, CARD);
      saveRun({ ...newRun(CARD, folder), byWatch: true });
      await pass(watch);
      return folder;
    },
  ],
  [
    "hive run",
    async (checkout) => {
      await fromChat(checkout, "run", FACTORY, CARD);
      return path.join(`${checkout}-worktrees`, cardName(CARD));
    },
  ],
];
for (const [what, start] of RUNS) {
  test(`a card that ${what} started is interrupted with its agent once its issue is cancelled`, async (t) => {
    const { started, ended } = workingClaude(t);
    fakeGh(t);
    const { types } = statusLinear(t, { "LAB-12": "started" });
    const { checkout } = clonedRepo(t);
    const watch = newWatch(checkout);
    const folder = await start(checkout, watch);
    remember(runnerOf(folder) ?? assert.fail("no hive runs the card"));
    await until("the agent is at work", () => existsSync(started));
    remember();
    assert.match((await pass(watch))[0]!.text, /^plan is running/, "its issue isn't cancelled yet");

    types["LAB-12"] = "canceled";
    const [status] = await pass(watch);
    assert.equal(status!.text, "stopped from Linear before plan was done");
    assert.deepEqual([existsSync(ended), isLocked(folder)], [true, false], "the agent was interrupted, and its hive has ended");
    await idle(watch);
    await pass(watch);
    assert.deepEqual([isLocked(folder), readRun(folder)!.handoffs], [false, []], "no pass runs it again");
    assert.deepEqual(didFor(checkout, "LAB-12"), [NOTED]);
    assert.equal(cardsOf([checkout]).cards[0]!.status, "Stuck");
    assert.notEqual(git(checkout, "branch", "--list", `card/${cardName(CARD)}`), "");
  });
}

const READY = `ready to merge, ${URL}`;
const YOURS = `stopped by you after pr was done, ${URL}`;
/** Each row is what is done before each pass: the human puts the hold on or lifts it, or the issue moves to a status of that type. With each, how the card is listed after the pass, whose hold it has, and how often it was noted as stopped by then. */
const SEQUENCES: [what: string, steps: [doing: string, text: string, by: StoppedBy | null, noted: number][]][] = [
  ["that the human held first stays theirs, and isn't stopped once they go on with it", [["put", YOURS, "you", 0], ["canceled", YOURS, "you", 0], ["lift", READY, null, 0], ["canceled", READY, null, 0]]],
  ["that the human goes on with is stopped again only once its issue has left Canceled and come back", [["canceled", ENDED, "Linear", 1], ["lift", READY, null, 1], ["started", READY, null, 1], ["canceled", ENDED, "Linear", 2]]],
  ["that was stopped stays so when its issue leaves Canceled, and isn't stopped twice", [["canceled", ENDED, "Linear", 1], ["unstarted", ENDED, "Linear", 1], ["canceled", ENDED, "Linear", 1]]],
  ["whose issue moves to any other status isn't stopped", [["backlog", READY, null, 0], ["triage", READY, null, 0], ["duplicate", READY, null, 0], ["completed", READY, null, 0]]],
];
for (const [what, steps] of SEQUENCES) {
  test(`a card ${what}`, async (t) => {
    const { checkout, folder, gh, newWatch } = fromLinear(t, [opened]);
    const { types } = statusLinear(t, { "LAB-12": "started" });
    gh.set({ [BRANCH]: ghPull() });
    for (const [doing, text, by, noted] of steps) {
      if (doing === "put") holdOf(folder).put();
      else if (doing === "lift") holdOf(folder).lift();
      else types["LAB-12"] = doing;
      const [status] = await pass(newWatch());
      assert.deepEqual([status!.text, holdOf(folder).by(), didFor(checkout, "LAB-12")], [text, by, Array(noted).fill(NOTED)], `after ${doing}`);
    }
  });
}

test("a hold from Linear never takes the place of one that is on, and the human's does", (t) => {
  const hold = holdOf(watched(t, [opened]).folder);
  assert.deepEqual([hold.put("Linear"), hold.by()], [true, "Linear"]);
  assert.deepEqual([hold.put(), hold.by()], [true, "you"]);
  assert.deepEqual([hold.put("Linear"), hold.by()], [false, "you"]);
});

/** Makes a card of each of `cards` in the repo, which waits at a question. */
function addCards(checkout: string, ...cards: string[]): void {
  for (const card of cards) {
    const { folder } = makeWorktree(checkout, card);
    saveRun({ ...newRun(card, folder), handoffs: [handoff("pr", null, { needsHuman: true })] });
  }
}

test("a pass reads the statuses of all cards from Linear with one query", async (t) => {
  const { checkout, watch } = fromLinear(t, [opened]);
  addCards(checkout, cardOf("LAB-13"), cardOf("WEB-3"), "Some text");
  const { reads, requests } = statusLinear(t, { "LAB-12": "started", "LAB-13": "canceled", "WEB-3": "canceled" });
  const stands = await pass(watch);
  const { filter } = reads[0] as { filter: { or: { team: { key: { eq: string } }; number: { in: number[] } }[] } };
  assert.deepEqual(filter.or.flatMap(({ team, number }) => number.in.map((one) => `${team.key.eq}-${one}`)).sort(), ["LAB-12", "LAB-13", "WEB-3"]);
  assert.equal(requests.length, 1);
  assert.equal(stands.filter(({ text }) => text === "stopped from Linear before pr was done").length, 2);
});

test("a pass over no card from Linear asks Linear nothing", async (t) => {
  const { checkout, watch } = watched(t, [opened]);
  addCards(checkout, `#12 A GitHub card\n\nLink: ${ghLink(12)}`);
  const { requests } = statusLinear(t, {});
  assert.equal((await pass(watch)).length, 2);
  assert.deepEqual(requests, []);
});

test("when the statuses can't be read, the watch says why once, sees to the cards all the same, and tries again on the next pass", async (t) => {
  const { checkout, folder, gh, calls, watch, said } = fromLinear(t, [opened]);
  addCards(checkout, "Some text");
  const { reads } = statusLinear(t, { "LAB-12": "canceled" }, 2);
  gh.set({ [BRANCH]: ghPull(CONFLICT) });
  assert.equal((await pass(watch)).length, 2);
  await idle(watch);
  assert.equal(calls().length, 1, "the card is sent back for its conflict");
  await pass(watch);
  await idle(watch);
  const noted = () => didOf(checkout).filter((line) => line.includes("couldn't be read"));
  assert.deepEqual([said.length, noted().length, holdOf(folder).isOn()], [1, 1, false], said.join("\n"));
  assert.match(said[0]!, /^hive couldn't read the statuses of the cards' issues in Linear, [^]*It is down\./);
  assert.match(noted()[0]!, /It is down\.$/);

  await pass(watch);
  assert.deepEqual([reads.length, holdOf(folder).by(), said.length], [3, "Linear", 1]);
});

test("a card whose hive doesn't end in time is held, and why it still runs is said once", async (t) => {
  const { checkout, folder, watch, said } = fromLinear(t, [opened]);
  statusLinear(t, { "LAB-12": "canceled" });
  // This test stands in for another watch, which has the card's run and no agent, and never lets go of it.
  t.after(lockWatch(checkout)!);
  const free = lockRun(folder)!;
  const now = Date.now;
  let calls = 0;
  t.mock.method(Date, "now", () => now() + 5000 * calls++); // Or it would take the 20 seconds.
  for (let passes = 0; passes < 2; passes++) {
    const [status] = await pass(watch);
    assert.equal(status!.needsYou, false, status!.text);
    assert.equal(holdOf(folder).by(), "Linear");
    assert.deepEqual(didFor(checkout, "LAB-12"), [`${NOTED}, but what runs it hasn't ended: hive watch hasn't let go of this card yet. Wait until it does. It runs no more steps of it.`]);
    assert.equal(said.length, 1, said.join("\n"));
  }
  free();
  assert.equal((await pass(watch))[0]!.text, "stopped from Linear after pr was done");
  assert.equal(didFor(checkout, "LAB-12").length, 1);
});

test("a card that can't be held is tried again on each pass, and why is said once", async (t) => {
  const { checkout, folder, watch, said } = fromLinear(t, [opened]);
  statusLinear(t, { "LAB-12": "canceled" });
  const kept = git(folder, "rev-parse", "--absolute-git-dir");
  chmodSync(kept, 0o555);
  try {
    await pass(watch);
    await pass(watch);
  } finally {
    chmodSync(kept, 0o755); // Or the test's folder can't be removed.
  }
  assert.equal(holdOf(folder).isOn(), false);
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(didFor(checkout, "LAB-12").join("\n"), /^LAB-12: Couldn't be stopped from Linear: [^\n]*EACCES[^\n]*$/);
  await pass(watch);
  assert.equal(holdOf(folder).by(), "Linear");
  assert.equal(didFor(checkout, "LAB-12").at(-1), NOTED);
});

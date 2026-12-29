// Starts hive: run, carry-on
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../../src/card/overview.ts";
import { END } from "../../src/factory/factory.ts";
import { MOST_TIMES } from "../../src/card/position.ts";
import type { Handoff } from "../../src/card/run-types.ts";
import { git } from "../../src/git/git.ts";
import { holdOf, isLocked, lockRun, readRun, runnerOf, saveRun } from "../../src/card/run-file.ts";
import type { StoppedBy } from "../../src/card/run-file.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import type { Watch } from "../../src/watch/types.ts";
import { cardName, makeWorktree } from "../../src/git/worktree.ts";
import { TASK, judged, withTarget } from "../fake-scorer.ts";
import { clonedRepo, closing, copyOfFactory, didOf, fakeGh, fakeLinear, fromChat, ghLink, ghPull, newRun, readsStatuses, statusAnswer, until } from "../fake-claude.ts";
import { FACTORY, workingClaude } from "../fake-cli.ts";
import { BRANCH, CONFLICT, NOTE, ON, SLICE, TURN_OFF, URL, detach, didFor, fromIssue, handoff, idle, opened, runFile, sentBack, watched } from "../fake-watch.ts";
import { remember } from "../leftovers.ts";

const cardOf = (name: string) => `${name} A card\n\nLink: https://linear.app/acme/issue/${name}`;
const CARD = cardOf("LAB-12");
const NOTED = "LAB-12: Stopped from Linear";
const GOES_ON = "LAB-12: Goes on, since its issue was moved to Todo";
const ENDED = `stopped from Linear after pr was done, ${URL}`;

/** A change of an issue, as Linear's history has it: the type of the status that it was moved to, or null for another change, how many minutes ago, and whose it was, if Linear says. */
type Change = [to: string | null, minutes: number, actor: string | null];
/** The user that hive's key belongs to, and another one. */
const ME = "me";
const SOMEONE = "someone";
const MOVED: Change[] = [["canceled", 5, ME], ["unstarted", 1, ME]];

/** What else Linear is to do: the issue's history, a page for each list, how many reads of that fail, the type of the issue's status by the time of them, the replies to its question, and whether it can't be moved. */
interface Told {
  history?: Change[][];
  unread?: number;
  since?: string;
  replies?: string[];
  stays?: boolean;
}

/** Stands in for Linear, whose issues have the statuses of these types, by their names. The first `failing` reads of them fail. `reads` is what each was given, `asked` how often the issue's history was asked for, and `changes` what each change was given. */
function statusLinear(t: TestContext, types: Record<string, string>, failing = 0, { history = [MOVED], unread = 0, since, replies = [], stays = false }: Told = {}) {
  const reads: object[] = [];
  const changes: object[] = [];
  let asked = 0;
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    if (readsStatuses(query) && reads.push(variables) <= failing) return { errors: [{ message: "It is down." }] };
    if (query.includes("history(")) {
      if (++asked <= unread) return { errors: [{ message: "It is down." }] };
      const page = Number(variables.after ?? 0);
      const nodes = history[page]!.map(([to, minutes, actor]) => ({ createdAt: at(minutes), actor: actor && { id: actor }, toState: to && { type: to } }));
      return { data: { viewer: { id: ME }, issue: { state: { type: since ?? types["LAB-12"] }, history: { nodes, pageInfo: { hasNextPage: page + 1 < history.length, endCursor: String(page + 1) } } } } };
    }
    if (query.includes("children(first: 250)")) return { data: { viewer: { id: ME }, comment: { children: { nodes: replies.map((body) => ({ body, createdAt: at(1), user: { id: ME } })) } } } };
    if (query.startsWith("mutation")) {
      changes.push(variables);
      if (query.includes("commentResolve")) return { data: { commentResolve: { success: true } } };
      if (stays) return { errors: [{ message: "It may not write." }] };
      if (variables.state === "progress") types["LAB-12"] = "started";
    }
    return statusAnswer(query, variables, (name) => types[name]) ?? closing({ number: 12, title: "A card", state: types["LAB-12"]! })(query, variables);
  });
  return { types, reads, requests, changes, asked: () => asked };
}

/** A card from LAB-12 that has got as far as `handoffs`, and a watch on its repo. `claude` is as for watched. `said` is what the watches say in the terminal. */
function fromLinear(t: TestContext, handoffs: Handoff[], claude?: string[]) {
  const card = watched(t, handoffs, claude);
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

    for (const file of [started, ended]) rmSync(file);
    types["LAB-12"] = "unstarted";
    assert.match((await pass(watch))[0]!.text, /^plan is running/);
    await until("the agent is at work again", () => existsSync(started));
    remember(runnerOf(folder) ?? assert.fail("no hive runs the card"));
    remember();
    assert.deepEqual([types["LAB-12"], holdOf(folder).isOn(), readRun(folder)!.byWatch], ["started", false, true]);
    assert.deepEqual(didFor(checkout, "LAB-12"), [NOTED, GOES_ON]);
    types["LAB-12"] = "canceled";
    assert.equal((await pass(watch))[0]!.text, "stopped from Linear before plan was done", "another move to Canceled stops it again");
    await idle(watch);
  });
}

test("a card whose run something else changed as it runs is still interrupted with its agent once its issue is cancelled", async (t) => {
  const { started, ended } = workingClaude(t);
  fakeGh(t);
  const { types } = statusLinear(t, { "LAB-12": "started" });
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, CARD);
  saveRun({ ...newRun(CARD, folder), byWatch: true });
  const first = newWatch(checkout);
  await pass(first);
  remember(runnerOf(folder) ?? assert.fail("no hive runs the card"));
  await until("the agent is at work", () => existsSync(started));
  remember();

  writeFileSync(runFile(folder), JSON.stringify({ ...readRun(folder)!, handoffs: [opened] }));
  const next = newWatch(checkout);
  const CHANGED = /^The run in .*hive-run\.json was changed by something other than hive, .* once its worktree and branch are gone\.$/;
  assert.match((await pass(next))[0]!.text, CHANGED);
  assert.deepEqual([isLocked(folder), existsSync(ended)], [true, false], "its issue isn't cancelled yet");
  const down = t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError("fetch failed")));
  assert.match((await pass(next))[0]!.text, /once its worktree and branch are gone\. hive couldn't tell whether its issue is cancelled, which would stop it: Couldn't reach Linear\./);
  down.mock.restore();

  types["LAB-12"] = "canceled";
  assert.match((await pass(next))[0]!.text, CHANGED);
  assert.deepEqual([existsSync(ended), isLocked(folder), holdOf(folder).by()], [true, false, "Linear"], "the agent was interrupted, and its hive has ended");
  assert.deepEqual(didFor(checkout, "LAB-12"), [NOTED]);
  await Promise.all([idle(first), idle(next)]);
});

/** Each row is what something other than hive did to the run of a card as it runs, so that the run names no issue any more, and what the watch says of the card. */
const NAMELESS: [what: string, spoil: (run: string) => void, says: RegExp][] = [
  ["removed", (run) => rmSync(run), /^The run that hive saved in .*hive-run\.json is gone, [^:]*$/],
  ["damaged", (run) => writeFileSync(run, "{"), /^The run in .*hive-run\.json was changed by something other than hive, .* once its worktree and branch are gone\.$/],
  ["emptied", (run) => writeFileSync(run, "{}"), /^The run in .*hive-run\.json was changed by something other than hive, .* once its worktree and branch are gone\.$/],
  ["gave a list for its text", (run) => writeFileSync(run, JSON.stringify({ ...JSON.parse(readFileSync(run, "utf8")), card: [CARD] })),/^The run in .*hive-run\.json was changed by something other than hive, .* once its worktree and branch are gone\.$/],
];
for (const [what, spoil, says] of NAMELESS) {
  test(`a card whose run something else ${what} as it runs isn't stopped from Linear, and the watch says only what is wrong with the run`, async (t) => {
    const { folder, gh, newWatch } = fromLinear(t, [opened]);
    const { requests } = statusLinear(t, { "LAB-12": "canceled" });
    gh.set({ [BRANCH]: ghPull(ON) });
    t.after(lockRun(folder)!);
    spoil(runFile(folder));
    const [status] = await pass(newWatch());
    assert.match(status!.text, says);
    assert.deepEqual([status!.needsYou, holdOf(folder).isOn(), isLocked(folder)], [true, false, true]);
    assert.deepEqual(gh.merges().map(({ asked }) => asked), [TURN_OFF]);
    assert.deepEqual(requests, [], "Linear is asked about no issue");
  });
}

const READY = `ready to merge, ${URL}`;
const YOURS = `stopped by you after pr was done, ${URL}`;
const BY_APP = `stopped by an app after pr was done, ${URL}`;
/** Each row is what is done before each pass: the human, or an app, puts the hold on, the human lifts it, or the issue moves to a status of that type. With each, how the card is listed after the pass, whose hold it has, and how often it was noted as stopped by then. */
const SEQUENCES: [what: string, steps: [doing: string, text: string, by: StoppedBy | null, noted: number][]][] = [
  ["that the human held first stays theirs, and isn't stopped once they go on with it", [["put", YOURS, "you", 0], ["canceled", YOURS, "you", 0], ["lift", READY, null, 0], ["canceled", READY, null, 0]]],
  ["that the human goes on with is stopped again only once its issue has left Canceled and come back", [["canceled", ENDED, "Linear", 1], ["lift", READY, null, 1], ["started", READY, null, 1], ["canceled", ENDED, "Linear", 2]]],
  ["that was stopped stays so when its issue leaves Canceled, and isn't stopped twice", [["canceled", ENDED, "Linear", 1], ["started", ENDED, "Linear", 1], ["canceled", ENDED, "Linear", 1]]],
  ["that the human stopped stays so when its issue is moved to Canceled and back to Todo", [["put", YOURS, "you", 0], ["canceled", YOURS, "you", 0], ["unstarted", YOURS, "you", 0]]],
  ["that an app stopped stays so when its issue is moved to Canceled and back to Todo", [["app", BY_APP, "app", 0], ["canceled", BY_APP, "app", 0], ["unstarted", BY_APP, "app", 0]]],
  ["whose issue moves to any other status isn't stopped", [["backlog", READY, null, 0], ["triage", READY, null, 0], ["duplicate", READY, null, 0], ["completed", READY, null, 0]]],
];
for (const [what, steps] of SEQUENCES) {
  test(`a card ${what}`, async (t) => {
    const { checkout, folder, gh, newWatch } = fromLinear(t, [opened]);
    const { types, asked } = statusLinear(t, { "LAB-12": "started" });
    gh.set({ [BRANCH]: ghPull() });
    for (const [doing, text, by, noted] of steps) {
      if (doing === "put") holdOf(folder).put();
      else if (doing === "app") holdOf(folder).put("app");
      else if (doing === "lift") holdOf(folder).lift();
      else types["LAB-12"] = doing;
      const [status] = await pass(newWatch());
      assert.deepEqual([status!.text, holdOf(folder).by(), didFor(checkout, "LAB-12")], [text, by, Array(noted).fill(NOTED)], `after ${doing}`);
    }
    assert.equal(asked(), 0, "Linear isn't asked who moved the issue");
  });
}

const FAILED_STEP = handoff("pr", null);
const DONE_SLICE = { ...SLICE, made: { id: "id-13", name: "LAB-13", title: SLICE.title, link: "https://linear.app/acme/issue/LAB-13" }, linked: true, start: "left" as const };
/** Each row is where a card with something left to run was as Linear stopped it, how many steps run once its issue is in Todo, what the watch notes of them last, and whether the issue can't be moved on. */
const GOES: [what: string, handoffs: Handoff[], ran: number, last: string, stays?: boolean][] = [
  ["was partway", [handoff("review", "pr")], 1, "LAB-12: pr is done"],
  ["had a step that failed", [FAILED_STEP], 1, "LAB-12: pr is done"],
  ["had a step that ran as often as it may", Array.from({ length: MOST_TIMES }, () => FAILED_STEP), 1, "LAB-12: pr is done"],
  ["was at its breakdown", [handoff("plan", END, { slices: [DONE_SLICE] })], 0, "LAB-12: Broken down into 1 sub-issue. Its worktree and branch are gone."],
  ["was partway, though its issue can't be moved", [handoff("review", "pr")], 1, "LAB-12: pr is done", true],
];
for (const [what, handoffs, ran, last, stays = false] of GOES) {
  test(`the first pass that finds its issue in Todo goes on with a card that ${what}`, async (t) => {
    const { checkout, folder, calls, said, newWatch } = fromLinear(t, handoffs);
    const { changes, asked } = statusLinear(t, { "LAB-12": "unstarted" }, 0, { stays });
    const hold = holdOf(folder);
    hold.put("Linear");
    const watch = newWatch();
    const [status] = await pass(watch);
    assert.deepEqual([status?.needsYou ?? false, hold.isOn()], [false, false], status?.text); // One that is broken down may have gone by then.
    await idle(watch);
    await pass(watch);
    await idle(watch);

    assert.equal(calls().length, ran);
    const did = didFor(checkout, "LAB-12");
    assert.deepEqual([did[0], did.filter((line) => line === GOES_ON).length, did.at(-1)], [GOES_ON, 1, last]);
    assert.deepEqual([changes, asked()], [[{ issue: "id-12", state: "progress" }], 1]);
    if (stays) assert.match(said.join("\n"), /^hive couldn't move LAB-12 to In Progress, so move it yourself: \S+ .*It may not write\.[^\n]*$/);
    else assert.equal(said.join("\n"), "LAB-12 is now In Progress.");
    assert.equal(existsSync(folder), ran > 0);
    if (ran > 0) assert.deepEqual([readRun(folder)!.byWatch, readRun(folder)!.handoffs.at(-2)!.resumed], [true, true]);
  });
}

const ASKED = handoff("pr", null, { needsHuman: true, text: "Which one?", question: { comment: "comment-1", answers: 0 } });
/** Each row is how a card with no step to run stood as Linear stopped it, the replies to its question, how it is listed once its issue is in Todo, and how many steps run. */
const STOOD: [what: string, last: Handoff, replies: string[], text: RegExp, ran: number][] = [
  ["is at its end is seen to again", opened, [], new RegExp(`^${READY}$`), 0],
  ["waited at a question waits at it again", ASKED, [], /^pr asks you: Which one\?$/, 0],
  ["waited at a question takes a reply in its thread", ASKED, ["The second."], /^pr is running/, 1],
];
for (const [what, last, replies, text, ran] of STOOD) {
  test(`once its issue is in Todo, a card that ${what}`, async (t) => {
    const { checkout, folder, gh, calls, watch } = fromLinear(t, [last]);
    const { changes } = statusLinear(t, { "LAB-12": "unstarted" }, 0, { replies });
    gh.set({ [BRANCH]: ghPull() });
    holdOf(folder).put("Linear");
    for (let passes = 0; passes < (ran > 0 ? 1 : 2); passes++) {
      const [status] = await pass(watch);
      assert.match(status!.text, text);
      await idle(watch);
    }
    assert.deepEqual([holdOf(folder).isOn(), calls().length], [false, ran]);
    assert.deepEqual(didFor(checkout, "LAB-12").filter((line) => line === GOES_ON), [GOES_ON]);
    assert.deepEqual(changes[0], { issue: "id-12", state: "progress" });
    if (ran === 0) assert.deepEqual([changes.length, readRun(folder)!.handoffs], [1, [last]], "nothing is posted again");
    else assert.deepEqual(readRun(folder)!.handoffs[0]!.answers, replies);
  });
}

test("a card at its end that Linear stopped before its judge started is scored once its issue is in Todo", async (t) => {
  const { folder, gh, calls, watch } = fromLinear(t, [{ ...opened, unscored: true }], [judged("good")]);
  saveRun({ ...readRun(folder)!, factory: withTarget(copyOfFactory(t), "whole", TASK) });
  const { types } = statusLinear(t, { "LAB-12": "canceled" });
  gh.set({ [BRANCH]: ghPull() });
  for (const [type, text, judges] of [["canceled", ENDED, 0], ["unstarted", "pr has ended, and no step is at work", 1], ["started", READY, 1]] as const) {
    types["LAB-12"] = type;
    assert.deepEqual((await pass(watch)).map((status) => status.text), [text], type);
    await idle(watch);
    assert.equal(calls().length, judges, type);
  }
});

const OTHERS = "LAB-12: Stays stopped, since someone other than the owner of hive's Linear key moved its issue to Todo";
const UNNAMED = "LAB-12: Stays stopped, since Linear doesn't say who moved its issue to Todo";
/** Each row is what Linear tells of an issue that is in Todo, what the watch notes over its passes, and after how many the card goes on, if it does. */
const MOVERS: [what: string, told: Told, noted: (string | RegExp)[], goes?: number][] = [
  ["was moved to Todo by someone else", { history: [[["canceled", 5, ME], ["unstarted", 1, SOMEONE]]] }, [OTHERS]],
  ["was moved to Todo by someone that Linear doesn't name", { history: [[["canceled", 5, ME], ["unstarted", 1, null]]] }, [UNNAMED]],
  ["has no move to Todo in its history", { history: [[["unstarted", 9, ME], ["canceled", 5, ME]]] }, [UNNAMED]],
  ["was moved to Todo by the key's owner first and by someone else since", { history: [[["unstarted", 1, SOMEONE], ["canceled", 5, ME]], [["unstarted", 9, ME]]] }, [OTHERS]],
  ["was moved to Todo by the key's owner, as a later page says, and changed by someone else since", { history: [[[null, 1, SOMEONE], ["unstarted", 9, SOMEONE]], [["unstarted", 2, ME]]] }, [GOES_ON], 1],
  ["has a history that can't be read at first", { unread: 2 }, [/^LAB-12: Who moved its issue to Todo couldn't be read, so it stays stopped: .*It is down\.$/, GOES_ON], 3],
  ["has left Todo by the time that its history is read", { since: "started" }, []],
];
for (const [what, told, noted, goes] of MOVERS) {
  test(`a card that Linear stopped ${goes === undefined ? "stays so" : "goes on once that is known"} when its issue ${what}`, async (t) => {
    const { checkout, folder, gh, watch, said } = fromLinear(t, [opened]);
    const { changes } = statusLinear(t, { "LAB-12": "unstarted" }, 0, told);
    gh.set({ [BRANCH]: ghPull() });
    holdOf(folder).put("Linear");
    for (let passes = 1; passes <= (goes ?? 2); passes++) {
      const [status] = await pass(watch);
      assert.equal(status!.text, passes === goes ? READY : ENDED);
    }
    assert.equal(holdOf(folder).by(), goes === undefined ? "Linear" : null);
    const did = didFor(checkout, "LAB-12");
    assert.equal(did.length, noted.length, did.join("\n"));
    noted.forEach((line, i) => (typeof line === "string" ? assert.equal(did[i], line) : assert.match(did[i]!, line)));
    assert.equal(said.length, noted.length, said.join("\n"));
    assert.equal(changes.length, goes === undefined ? 0 : 1);
  });
}

test("a hold from Linear or an app never takes the place of one that is on, and the human's does", (t) => {
  const hold = holdOf(watched(t, [opened]).folder);
  for (const [by, other] of [["Linear", "app"], ["app", "Linear"]] as const) {
    assert.deepEqual([hold.put(by), hold.by()], [true, by]);
    assert.deepEqual([hold.put(other), hold.by()], [false, by]);
    assert.deepEqual([hold.put(), hold.by()], [true, "you"]);
    assert.deepEqual([hold.put(by), hold.by()], [false, "you"]);
    hold.lift();
  }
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

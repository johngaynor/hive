// Starts hive: carry-on
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { holdOf, readRun, saveRun } from "../../src/card/run-file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import type { Watch } from "../../src/watch/watch-types.ts";
import { STATES, fakeLinear, linearIssue, newRun, statusAnswer } from "../fake-claude.ts";
import { didFor, handoff, idle, watched } from "../fake-watch.ts";

const CARD = "LAB-12 A card\n\nLink: https://linear.app/acme/issue/LAB-12";
/** The user that hive's key belongs to, and another one. */
const ME = "me";
const SOMEONE = "someone";
const ASKED = handoff("pr", null, { needsHuman: true, text: "Which one?", question: { comment: "comment-1", answers: 0 } });
const ASKING = "pr asks you: Which one?";

/** A comment on the issue: in the question's thread when `parent` is its id, or outside it when that is null. */
interface Comment {
  body: string;
  minutes: number;
  user: string;
  parent: string | null;
}

const reply = (body: string, minutes: number, user = ME): Comment => ({ body, minutes, user, parent: "comment-1" });

/** Stands in for Linear, whose issue LAB-12 has `comments`, and whose question's thread can't be read the first `failing` times. Gives back what it was asked to change, and how often the thread was read. */
function threadLinear(t: TestContext, comments: Comment[], failing = 0) {
  let reads = 0;
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    if (query.includes("viewer")) {
      reads++;
      if (reads <= failing) return { errors: [{ message: "It is down." }] };
      // Linear gives them in no order that hive goes by.
      const children = comments.filter(({ parent }) => parent === variables.id).reverse();
      const nodes = children.map(({ body, minutes, user }) => ({ body, createdAt: new Date(Date.now() - minutes * 60_000).toISOString(), user: { id: user } }));
      return { data: { viewer: { id: ME }, comment: { children: { nodes } } } };
    }
    if (query.includes("commentResolve")) return { data: { commentResolve: { success: true } } };
    if (query.includes("issueUpdate")) return { data: { issueUpdate: { success: true } } };
    if (/team\(/.test(query)) return { data: { team: { states: { nodes: STATES[variables.type!] } } } };
    return statusAnswer(query, variables, () => "started") ?? { data: { issue: linearIssue({ number: 12, title: "A card" }) } };
  });
  const asked = () => requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: object });
  return { changes: () => asked().filter(({ query }) => query.startsWith("mutation")).map(({ variables }) => variables), reads: () => reads };
}

/** A card from LAB-12 that waits at the question that hive posted as comment-1, and a watch on its repo. `said` is what the watch says in the terminal. */
function asking(t: TestContext) {
  const card = watched(t, [ASKED]);
  saveRun({ ...newRun(CARD, card.folder), handoffs: [ASKED] });
  const said: string[] = [];
  const listen = (watch: Watch) => {
    watch.on.chained = (text) => said.push(text);
    return watch;
  };
  listen(card.watch);
  return { ...card, said, newWatch: () => listen(newWatch(card.checkout)) };
}

/** Each row is how the reply comes: the comments on the issue, how many passes can't read the thread, and whether a watch passes before the reply comes, and the next watch is the one that takes it. */
const ANSWERED: [what: string, comments: Comment[], failing: number, later: boolean][] = [
  ["the first reply by the key's user", [reply("Take the second.", 5)], 0, false],
  ["only the earlier of two replies by the key's user", [reply("Take the second.", 5), reply("No, the first.", 2)], 0, false],
  ["a reply that came while no watch ran, on the next watch's first pass", [reply("Take the second.", 5)], 0, true],
  ["a reply in a thread that couldn't be read on two passes, on the next one, saying why once", [reply("Take the second.", 5)], 2, false],
];

for (const [what, comments, failing, later] of ANSWERED) {
  test(`the watch answers a card's question with ${what}, and the step runs again`, async (t) => {
    const card = asking(t);
    const thread: Comment[] = later ? [] : comments;
    const { changes, reads } = threadLinear(t, thread, failing);
    let watch = card.watch;
    for (let passes = 0; passes < failing; passes++) {
      const [status] = await pass(watch);
      assert.equal(status!.text, ASKING);
    }
    if (later) {
      const [status] = await pass(watch);
      assert.equal(status!.text, ASKING);
      thread.push(...comments);
      watch = card.newWatch();
    }
    const [status] = await pass(watch);
    await idle(watch);

    assert.equal(status!.needsYou, false, status!.text);
    assert.equal(card.calls().length, 1, "the step runs again");
    assert.match(card.calls()[0]!.message, /\*\*The human answered:\*\* Take the second\.\n/);
    assert.deepEqual(changes(), [{ id: "comment-1" }, { issue: "id-12", state: "progress" }]);
    const [asked] = readRun(card.folder)!.handoffs;
    assert.deepEqual(asked!.answers, ["Take the second."]);
    assert.equal(asked!.question!.settled, true);
    assert.equal(reads(), failing + (later ? 2 : 1));
    const did = didFor(card.checkout, "LAB-12");
    assert.ok(did.includes("LAB-12: Answered in Linear"), did.join("\n"));
    const couldnt = card.said.filter((line) => line.startsWith("hive couldn't read the replies to the question on LAB-12"));
    assert.equal(couldnt.length, failing > 0 ? 1 : 0, card.said.join("\n"));
    if (failing > 0) assert.match(couldnt[0]!, /It is down\./);
    assert.equal(did.filter((line) => line.startsWith("LAB-12: Its replies in Linear couldn't be read")).length, failing > 0 ? 1 : 0, did.join("\n"));
  });
}

/** Each row is what is on the issue, whether the human has stopped the card, and how the card stands after the pass. */
const LEFT: [what: string, comments: Comment[], held: boolean, stands: string][] = [
  ["a reply by another user", [reply("Take the second.", 5, SOMEONE)], false, ASKING],
  ["a comment by the key's user outside the question's thread", [{ ...reply("Take the second.", 5), parent: null }], false, ASKING],
  ["a reply to a card that the human has stopped", [reply("Take the second.", 5)], true, "stopped by you before pr was done"],
];

for (const [what, comments, held, stands] of LEFT) {
  test(`the watch leaves ${what} alone`, async (t) => {
    const card = asking(t);
    const { changes, reads } = threadLinear(t, comments);
    if (held) holdOf(card.folder).put();
    const [status] = await pass(card.watch);
    await idle(card.watch);

    assert.equal(status!.text, stands);
    assert.equal(status!.needsYou, true);
    assert.equal(card.calls().length, 0);
    assert.deepEqual(changes(), []);
    assert.equal(reads(), held ? 0 : 1);
    assert.deepEqual(readRun(card.folder)!.handoffs, [ASKED]);
    assert.deepEqual(didFor(card.checkout, "LAB-12"), []);
  });
}

// The tools answer_card and resume_card of hive remote.
// Starts hive: remote, answer, resume
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there, but for those that give the server a command of
// their own.

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { holdOf, isLocked, runnerOf } from "../../src/card/run-file.ts";
import type { Handoff, Run } from "../../src/card/run-types.ts";
import { runIn } from "../../src/card/stop-way.ts";
import { fileOf } from "../../src/git/git.ts";
import type { IssueName } from "../../src/trackers/tracker.ts";
import { CLI, test, until } from "../dispatching.ts";
import { fakeClaude, inSpace, takenOver } from "../fake-claude.ts";
import { asks, stops, workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";
import { aRepo, acted, change, getCard, handedOff, logs, loseFactory, newCard, servedWith, spoilToken, standsOf, startRemote, works } from "./remote-shared.ts";

type Tool = "answer_card" | "resume_card";

const asked = (text: string, ...answers: string[]): Handoff => ({ ...handedOff("plan", text, null), needsHuman: true, answers });
const ASKS = [asked("Which?")];
const FAILED = [handedOff("plan", "No.", null)];
const RESUMED = [{ ...FAILED[0]!, resumed: true }];
/** Of a card that was resumed once, and whose breakdown isn't finished, with the first of its two sub-issues once that is made. */
const sliced = (made?: IssueName): Handoff[] => [{ ...handedOff("plan", "In parts.", END), resumed: true, slices: [{ title: "First part", text: "Do it.", needs: [], ...(made && { made, linked: true }) }, { title: "Second part", text: "Do that.", needs: [] }] }];
const TO_BUILD =[handedOff("plan", "The plan.", "build")];
const ON_PR = [handedOff("pr", "Opened.", END)];
/** Of a card that waits at the gate after plan. */
const AT_GATE: Partial<Run> = { handoffs: TO_BUILD, labels: ["Flow/approve-plan"] };

const GATE = "Not answered: the card waits at a gate, and answer_card approves none. Ask for the approval with approve_card.";
const ANSWERED = "Not answered: this was already answered.";
const OTHER = "Not answered: the card no longer stands as it did.";
const TAKES_NONE = "Not answered: the card takes no answer as it stands.";
const MOVED = "Not resumed: the card is no longer stuck where it was.";
const NOT_STUCK = "Not resumed: the card isn't stuck where it can go on.";
const NONE = "No card has that issue or worktree name.";
const NO_TOKEN = "hive can't read one of its own tokens, so it can't keep it out of an answer.";

/** What `tool` is given for the card, with a text when it takes one. */
const givenTo = (tool: Tool, card: string, stands: string, text = "A number.") => ({ card, stands, ...(tool === "answer_card" && { text }) });

/** The text of the card's run, and whether something has the card. */
const stateOf = (folder: string) => [readFileSync(fileOf(folder), "utf8"), isLocked(folder)];

for (const [tool, handoffs] of [["answer_card", ASKS], ["resume_card", FAILED]] as const) {
  test(`${tool} changes nothing with the first token, and says so`, async (t) => {
    const claude = fakeClaude(t, [asks]); // So that none starts the real one, whatever goes wrong.
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const remote = await startRemote(t);
    const folder = newCard(checkout, "A card", "A card", handoffs);
    const before = stateOf(folder);
    const given = givenTo(tool, "a-card", await standsOf(remote, "a-card"));
    const why = `${tool} needs the act token.`;
    assert.deepEqual(await acted(remote, tool, given, { token: "first" }), { isError: true, text: why, found: null, line: { tool, card: "a-card", given, did: "refused", why } });
    assert.deepEqual([stateOf(folder), claude.calls()], [before, []]);
  });
}

const LONG = `Start here. ${"é".repeat(3978)} End here.`;

/** Each row is a card that goes on, the tool that has it do so, its hand-offs, and the text that it is given. */
const GOES_ON: [what: string, tool: Tool, handoffs: Handoff[], text?: string][] = [
  ["that asks, with as long a text as it takes", "answer_card", ASKS, LONG],
  ["that is stuck", "answer_card", FAILED, "--force isn't needed: use $(date) and `id`"],
  ["that is stuck", "resume_card", FAILED],
];
for (const [what, tool, handoffs, text] of GOES_ON) {
  test(`${tool} has a card go on ${what}, and gives it as get_card then does`, async (t) => {
    const { started, finish, calls } = workingClaude(t);
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const remote = await startRemote(t);
    const title = (folder: string, token: string) => `Look in ${folder} by ${token} ${"x".repeat(5000)}`;
    const folder = newCard(checkout, "A card", title(`${checkout}/src`, remote.act), handoffs);
    const given = givenTo(tool, "a-card", await standsOf(remote, "a-card"), text);

    const { isError, text: said, found, line } = await acted(remote, tool, given, { pids: [remote.process.pid!] });
    const runner = runnerOf(folder) ?? assert.fail(`no hive runs the card: ${said}`);
    remember(runner);
    assert.ok(!said.includes(String(runner)));
    const clean = title("<path>", "<token>");
    assert.deepEqual([isError, found.status, found.step, found.title], [false, "Working", "plan", `${clean.slice(0, 4000)} … (cut, ${clean.length.toLocaleString("en-US")} characters in all)`]);
    assert.deepEqual(line, { tool, card: "a-card", given, did: "done" });
    await until("the agent is at work", () => existsSync(started) && readFileSync(started, "utf8") !== "");
    const { line: _, ...now } = (await getCard(remote, { card: "a-card" })).found;
    const { line: __, ...then } = found;
    assert.deepEqual(then, now);

    finish();
    await stops(folder);
    const [call, ...more] = calls();
    assert.deepEqual([more, call?.askedBy, call?.chat], [[], null, null], "one agent ran, and nothing tells it who asked");
    if (text !== undefined) assert.ok(call!.message.includes(text), call!.message);
  });
}

const NEEDS_TEXT = "answer_card needs text of 1 to 4,000 characters";
const needsCard = (tool: Tool) => `${tool} needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.`;
const needsStands = (tool: Tool) => `${tool} needs stands as text: what get_card gave as stands of the card.`;

/** Each row is what a tool is given that it can't take, and what it says. */
const ARGUMENTS: [tool: Tool, given: object | undefined, says: string][] = [
  ["answer_card", undefined, needsCard("answer_card")],
  ["answer_card", { card: 12, stands: "0", text: "Yes" }, needsCard("answer_card")],
  ["answer_card", { card: "a-card", text: "Yes" }, needsStands("answer_card")],
  ["answer_card", { card: "a-card", stands: "0" }, `${NEEDS_TEXT}.`],
  ["answer_card", { card: "a-card", stands: "0", text: 7 }, `${NEEDS_TEXT}.`],
  ["answer_card", { card: "a-card", stands: "0", text: "" }, `${NEEDS_TEXT}, and was given an empty one.`],
  ["answer_card", { card: "a-card", stands: "0", text: " \n " }, `${NEEDS_TEXT}, and was given an empty one.`],
  ["answer_card", { card: "a-card", stands: "0", text: "x".repeat(4001) }, `${NEEDS_TEXT}, and was given one of 4,001.`],
  ["answer_card", { card: "a-card", stands: "0", text: "Yes", force: true }, "answer_card takes only card, stands and text, and was given force."],
  ["answer_card", { card: "another", stands: "0", text: "Yes" }, NONE],
  ["resume_card", undefined, needsCard("resume_card")],
  ["resume_card", { card: "a-card" }, needsStands("resume_card")],
  ["resume_card", { card: "a-card", stands: "0", text: "Yes" }, "resume_card takes only card and stands, and was given text."],
  ["resume_card", { card: "another", stands: "0" }, NONE],
];

/** Has the card's run be no JSON, so that it can't be read. */
const spoilRun = (folder: string) => writeFileSync(fileOf(folder), "{");

const crashed =(folder: string, time: string) => logs(folder, "build", "crashed", { time, why: "Connection error." });
const [NINE, TEN] = ["2026-01-05T09:00:00.000Z", "2026-01-05T10:00:00.000Z"];

/** Each row is a card that isn't to go on by the tool: what makes it as get_card is asked, what happens to it then, and what is said. */
const REFUSED: [tool: Tool, what: string, make: (folder: string, t: TestContext) => void, move: (folder: string, t: TestContext) => void, says: string, text?: string][] = [
  ["answer_card", "whose step the human has by now", (folder) => change(folder, { handoffs: TO_BUILD }), (folder, t) => (works(t, folder), change(folder, { taken: [takenOver(0)] })), "Not answered: the human has the card's step. It is now Working: build."],
  ["answer_card", "whose step the human had already", (folder, t) => (change(folder, { handoffs: TO_BUILD }), works(t, folder), change(folder, { taken: [takenOver(0)] })), () => {}, "Not answered: the human has the card's step. It is now Working: build."],
  ...["approve", "Approved.", "change it"].map((text): (typeof REFUSED)[number] => ["answer_card", `that waits at a gate, with the text ${text}`, (folder) => change(folder, AT_GATE), () => {}, GATE, text]),
  ["answer_card", "that has come to a gate since it asked", (folder) => change(folder, { handoffs: ASKS }), (folder) => change(folder, { ...AT_GATE, handoffs: [asked("Which?", "This."), ...TO_BUILD] }), GATE],
  ["answer_card", "that asked, and works on the answer", (folder) => change(folder, { handoffs: ASKS }), (folder, t) => (change(folder, { handoffs: [asked("Which?", "This.")] }), works(t, folder)), `${ANSWERED} It is now Working: plan.`],
  ["answer_card", "that asked, and has moved on since", (folder) => change(folder, { handoffs: ASKS }), (folder, t) => (change(folder, { handoffs: [asked("Which?", "This."), ...TO_BUILD] }), works(t, folder)), `${ANSWERED} It is now Working: build.`],
  ["answer_card", "that asked, and asks the same again", (folder) => change(folder, { handoffs: ASKS }), (folder) => change(folder, { handoffs: [asked("Which?", "This."), asked("Which?")] }), `${ANSWERED} It is now Asking: plan.`],
  ["answer_card", "that asks, and whose factory can't be read by now", (folder) => change(folder, { handoffs: ASKS }), loseFactory, `${OTHER} It is now Stuck.`],
  ["answer_card", "that asks, and whose run can't be read by now", (folder) => change(folder, { handoffs: ASKS }), spoilRun, `${OTHER} It is now Stuck.`],
  ["answer_card", "whose run can't be read", spoilRun, () => {}, `${TAKES_NONE} It is now Stuck.`],
  ["answer_card", "whose factory can't be read", loseFactory, () => {}, `${TAKES_NONE} It is now Stuck.`],
  ["answer_card", "that was stuck, and works now",(folder) => change(folder, { handoffs: FAILED }), (folder, t) => works(t, folder), `${OTHER} It is now Working: plan.`],
  ["answer_card", "that went on, and is stuck at the same step again", (folder) => (change(folder, { handoffs: TO_BUILD }), crashed(folder, NINE)), (folder) => crashed(folder, TEN), `${OTHER} It is now Stuck: build.`],
  ["answer_card", "that works", (folder, t) => works(t, folder), () => {}, `${TAKES_NONE} It is now Working: plan.`],
  ["answer_card", "that is on its pull request", (folder) => change(folder, { handoffs: ON_PR }), () => {}, `${TAKES_NONE} It is now On PR.`],
  ["resume_card", "whose step the human has by now", (folder) => change(folder, { handoffs: TO_BUILD }), (folder, t) => (works(t, folder), change(folder, { taken: [takenOver(0)] })), "Not resumed: the human has the card's step. It is now Working: build."],
  ["resume_card", "that works by now", (folder) => change(folder, { handoffs: FAILED }), (folder, t) => works(t, folder), `${MOVED} It is now Working: plan.`],
  ["resume_card", "that went on, and is stuck at the same step again", (folder) => (change(folder, { handoffs: TO_BUILD }), crashed(folder, NINE)), (folder) => crashed(folder, TEN), `${MOVED} It is now Stuck: build.`],
  ["resume_card", "whose run can't be read by now", (folder) => change(folder, { handoffs: FAILED }), spoilRun, `${MOVED} It is now Stuck.`],
  ["resume_card", "whose factory can't be read by now", (folder) => change(folder, { handoffs: FAILED }), loseFactory, `${MOVED} It is now Stuck.`],
  ["resume_card", "whose run can't be read", spoilRun, () => {}, `${NOT_STUCK} It is now Stuck.`],
  ["resume_card", "whose factory can't be read", loseFactory, () => {}, `${NOT_STUCK} It is now Stuck.`],
  ["resume_card", "that asks",(folder) => change(folder, { handoffs: ASKS }), () => {}, `${NOT_STUCK} It is now Asking: plan.`],
  ["resume_card", "that waits at a gate", (folder) => change(folder, AT_GATE), () => {}, `${NOT_STUCK} It is now Approve?: plan.`],
  ["resume_card", "that works", (folder, t) => works(t, folder), () => {}, `${NOT_STUCK} It is now Working: plan.`],
  ["resume_card", "that is on its pull request", (folder) => change(folder, { handoffs: ON_PR }), () => {}, `${NOT_STUCK} It is now On PR.`],
];

/** The most rows of REFUSED that one test goes through, since all those of a tool can take longer on a busy machine than a test has. */
const MOST = 8;
/** Each tool's rows of REFUSED in parts of about the same size, in their order, with which part each is and of how many. */
const PARTS = (["answer_card", "resume_card"] as const).flatMap((tool) => {
  const rows = REFUSED.filter(([its]) => its === tool);
  const parts = Math.ceil(rows.length / MOST);
  const size = Math.ceil(rows.length / parts);
  return Array.from({ length: parts }, (_, i) => ({ tool, part: i + 1, parts, rows: rows.slice(i * size, (i + 1) * size) }));
});

for (const { tool, part, parts, rows } of PARTS) {
  test(`${tool} changes nothing and says why and how the card stands when it isn't to go on, and the record has each such call, part ${part} of ${parts}`, async (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const remote = await startRemote(t);
    const refused = async (given: object | undefined, card: string | null, why: string, what: string) =>
      assert.deepEqual(await acted(remote, tool, given, { pids: [process.pid] }), { isError: true, text: why, found: null, line: { tool, card, given: given ?? null, did: "refused", why } }, what);
    for (const [, given, says] of ARGUMENTS.filter(([its]) => its === tool && part === 1)) {
      const { card } = Object(given) as { card?: unknown };
      await refused(given, typeof card === "string" ? card : null, says, JSON.stringify(given));
    }

    for (const [i, [, what, make, move, says, text]] of rows.entries()) {
      const card = `card-${i}`;
      const folder = newCard(checkout, `Card ${i}`);
      make(folder, t);
      const stands = await standsOf(remote, card);
      move(folder, t);
      const before = stateOf(folder);
      await refused(givenTo(tool, card, stands, text), card, says, `a card ${what}`);
      if (says === GATE) await refused(givenTo(tool, card, "0", text), card, says, `a card ${what}, with another stands`);
      assert.deepEqual(stateOf(folder), before, `a card ${what}`);
    }
    assert.deepEqual(claude.calls(), []);
  });
}

test("answer_card approves no gate that the card comes to between the look at it and hive answer", async (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const folder = newCard(checkout, "A card", "A card", ASKS);
  let before: unknown[] = [];
  const { remote, told } = await servedWith(t, async (...asked) => {
    change(folder, AT_GATE);
    before = stateOf(folder);
    return runIn(...asked);
  });
  const given = givenTo("answer_card", "a-card", await standsOf(remote, "a-card"), "approve");
  assert.deepEqual(await acted(remote, "answer_card", given), { isError: true, text: GATE, found: null, line: { tool: "answer_card", card: "a-card", given, did: "refused", why: GATE } });
  assert.ok(told.some((text) => text.includes("This card waits at a gate, and an AI app can't approve one.")), told.join("\n"));
  assert.deepEqual([stateOf(folder), claude.calls()], [before, []]);
});

/** How the command ended that a tool had run. */
type Ended = Partial<Awaited<ReturnType<typeof runIn>>>;
const [OK, ERROR, LATE]: Ended[] = [{ ok: true }, { ok: false }, { ok: false, isLate: true }];

const KEPT = "The card was given the answer, but couldn't go on. What hive remote prints says why.";
const UNREAD = (does: string) => `hive was told to ${does} the card, which ended with an error, and hive can't give how the card stands now.`;
const TOLD = "The card was told to go on, but couldn't. What hive remote prints says why.";
const STILL = (does: string) => `hive was told to ${does} the card, but didn't say within 2 minutes that it goes on. It may still.`;
const UNSURE = (does: string) => `hive was told to ${does} the card, which ended with an error, and hive can't read the card's run, so it can't tell what came of that.`;
const STILL_UNREAD =(does: string) => `hive was told to ${does} the card, but didn't say within 2 minutes that it goes on, and hive can't give how the card stands now. It may still go on.`;
const FAILS = { answer_card: "Not answered: hive couldn't answer the card. What hive remote prints says why.", resume_card: "Not resumed: hive couldn't resume the card. What hive remote prints says why." };

/** Each row is a tool, how the command ends that it has run, the card's hand-offs before that, what has happened to the card by then, what is answered, or null when the card is given, and what the record says that the call did. */
const ENDS: [tool: Tool, how: string, ended: Ended, handoffs: Handoff[], happens: (folder: string, t: TestContext) => void, says: string | null, did: "done" | "refused"][] = [
  ["answer_card", "well", OK!, ASKS, (folder, t) => works(t, folder), null, "done"],
  ["answer_card", "well, with the card gone", OK!, ASKS, (folder) => rmSync(folder, { recursive: true }), `The card was answered, but hive can't give how it stands now. ${NONE}`, "done"],
  ["answer_card", "well, with a token that can't be read", OK!, ASKS, (_, t) => spoilToken(t), `The card was answered, but hive can't give how it stands now. ${NO_TOKEN}`, "done"],
  ["answer_card", "with an error, with the card gone", ERROR!, ASKS, (folder) => rmSync(folder, { recursive: true }), `${UNREAD("answer")} ${NONE}`, "done"],
  ["answer_card", "with an error, with a token that can't be read", ERROR!, ASKS, (_, t) => spoilToken(t), `${UNREAD("answer")} ${NO_TOKEN}`, "done"],
  ["answer_card", "late", LATE!, ASKS, () => {}, `${STILL("answer")} It is now Asking: plan.`, "done"],
  ["answer_card", "late, with the card gone", LATE!, ASKS, (folder) => rmSync(folder, { recursive: true }), `${STILL_UNREAD("answer")} ${NONE}`, "done"],
  ["answer_card", "late, with a token that can't be read", LATE!, ASKS, (_, t) => spoilToken(t), `${STILL_UNREAD("answer")} ${NO_TOKEN}`, "done"],
  ["answer_card", "with an error, with a run that can't be read", ERROR!, ASKS, spoilRun, `${UNSURE("answer")} It is now Stuck.`, "done"],
  ["answer_card", "with an error, with a run that something other than hive changed", ERROR!, ASKS, (folder) => writeFileSync(fileOf(folder), `${readFileSync(fileOf(folder), "utf8")}\n`), `${UNSURE("answer")} It is now Stuck.`, "done"],
  ["answer_card", "with an error, once a question had the answer",ERROR!, ASKS, (folder) => change(folder, { handoffs: [asked("Which?", "A number.")] }), `${KEPT} It is now Stuck: plan.`, "done"],
  ["answer_card", "with an error, once a stuck step had the text", ERROR!, FAILED, (folder) => change(folder, { told: [{ text: "A number.", after: 1 }] }), `${KEPT} It is now Stuck: plan.`, "done"],
  ["answer_card", "with an error, after the human's own answer", ERROR!, ASKS, (folder) => change(folder, { handoffs: [asked("Which?", "A letter.")] }), `${ANSWERED} It is now Stuck: plan.`, "refused"],
  ["answer_card", "with an error, as a question has the same answer from another, and the card works on that", ERROR!, ASKS, (folder, t) => (change(folder, { handoffs: [asked("Which?", "A number.")] }), works(t, folder)), `${ANSWERED} It is now Working: plan.`, "refused"],
  ["answer_card", "with an error, as a stuck step has the same text from another, and the card works on that", ERROR!, FAILED, (folder, t) => (change(folder, { told: [{ text: "A number.", after: 1 }] }), works(t, folder)), `${OTHER} It is now Working: plan.`, "refused"],
  ["answer_card", "with an error, as the card is at a gate by then",ERROR!, ASKS, (folder) => change(folder, AT_GATE), GATE, "refused"],
  ["answer_card", "with an error, and nothing kept, though an earlier question had the same answer", ERROR!, [asked("How?", "A number."), ...ASKS], () => {}, `${FAILS.answer_card} It is now Asking: plan.`, "refused"],
  ["resume_card", "well", OK!, FAILED, (folder, t) => works(t, folder), null, "done"],
  ["resume_card", "well, with the card gone", OK!, FAILED, (folder) => rmSync(folder, { recursive: true }), `The card was resumed, but hive can't give how it stands now. ${NONE}`, "done"],
  ["resume_card", "with an error, with the card gone", ERROR!, FAILED, (folder) => rmSync(folder, { recursive: true }), `${UNREAD("resume")} ${NONE}`, "done"],
  ["resume_card", "late", LATE!, FAILED, () => {}, `${STILL("resume")} It is now Stuck: plan.`, "done"],
  ["resume_card", "late, with the card gone", LATE!, FAILED, (folder) => rmSync(folder, { recursive: true }), `${STILL_UNREAD("resume")} ${NONE}`, "done"],
  ["resume_card", "with an error, with a run that can't be read", ERROR!, FAILED, spoilRun, `${UNSURE("resume")} It is now Stuck.`, "done"],
  ["resume_card", "with an error, as the watch has the card by then",ERROR!, FAILED, (folder, t) => works(t, folder), `${MOVED} It is now Working: plan.`, "refused"],
  ["resume_card", "with an error, once the card was told to go on", ERROR!, FAILED, (folder) => change(folder, { handoffs: RESUMED }), `${TOLD} It is now Stuck: plan.`, "done"],
  ["resume_card", "with an error, once a sub-issue was made of a card that was resumed before", ERROR!, sliced(), (folder) => change(folder, { handoffs: sliced({ id: "1", name: "LAB-1", title: "First part", link: "https://linear.app/acme/issue/LAB-1" }) }), `${TOLD} It is now Stuck.`, "done"],
  ["resume_card", "with an error, and a card that was resumed before as it was", ERROR!, RESUMED, () => {}, `${FAILS.resume_card} It is now Stuck: plan.`, "refused"],
  ["resume_card", "with an error, and the card as it was", ERROR!, FAILED, () => {}, `${FAILS.resume_card} It is now Stuck: plan.`, "refused"],
];
for (const [tool, how, ended, handoffs, happens, says, did] of ENDS) {
  test(`${tool} says what became of the card when its command ends ${how}`, async (t) => {
    const { checkout } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const folder = newCard(checkout, "A card", "A card", handoffs);
    const printed = `Stop it with:\n  kill ${process.pid}\nin ${folder}`;
    const { remote, told, ran } = await servedWith(t, async () => {
      happens(folder, t);
      return { ok: false, ...ended, said: printed };
    });
    const given = givenTo(tool, "a-card", await standsOf(remote, "a-card"), " A number.\n"); // Which hive answer trims.

    const { isError, text, found, line } = await acted(remote, tool, given, { pids: [process.pid] });
    assert.deepEqual(ran, [[folder, tool === "answer_card" ? ["node", CLI, "answer", " A number.\n"] : ["node", CLI, "resume"], "app"]]);
    if (says === null) assert.deepEqual([isError, found.status, found.step], [false, "Working", "plan"]);
    else assert.deepEqual([isError, text], [true, says]);
    const known = says?.endsWith(NO_TOKEN) === true ? { card: null, given: null } : { card: "a-card", given };
    assert.deepEqual(line, { tool, ...known, did, ...(did === "refused" && { why: says }) });
    assert.equal(told.some((text) => text.includes(printed)), ended.ok !== true, "what the command printed with an error is only told here");
    assert.equal(told.some((text) => text.includes("took longer than 2 minutes")), ended.isLate === true, "and so is that hive remote ended it");
  });
}

test("resume_card says that a stopped card was told to go on when its command ends with an error once the card is stopped no more", async (t) => {
  const { checkout } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  const folder = newCard(checkout, "A card", "A card", RESUMED);
  holdOf(folder).put("app");
  const { remote } = await servedWith(t, async () => {
    holdOf(folder).lift();
    return { ok: false, said: "No." };
  });
  const given = givenTo("resume_card", "a-card", await standsOf(remote, "a-card"));
  assert.deepEqual(await acted(remote, "resume_card", given), { isError: true, text: `${TOLD} It is now Stuck: plan.`, found: null, line: { tool: "resume_card", card: "a-card", given, did: "done" } });
});

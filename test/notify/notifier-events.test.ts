// Which events the notifier sends to the chat, and which it passes over.
// notifier-acts.test.ts has how a card is acted on from there.
// Starts hive: notifier
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { noteEvent } from "../../src/card/events.ts";
import type { EventFields, EventName } from "../../src/card/events.ts";
import { test } from "../dispatching.ts";
import { until } from "../fake-claude.ts";
import { ALL, NOTIFY, PAIRED, buttonsOf, fresh, sentOf, startNotifier, textOf } from "./notifier-shared.ts";

const CARD = { repo: "/repo", card: "lab-12-a-card", title: "A card" };
const PULL = "https://github.com/acme/api/pull/7";
const LINEAR = "https://linear.app/acme/issue/LAB-12/a-card";
const GITHUB = "https://github.com/acme/api/issues/12";

/** Each row is an event, its fields, the head of its message, whether it comes with no sound, and its links. */
const EVENTS: [event: EventName, fields: EventFields, head: string, silent: boolean, links: [string, string][]][] = [
  ["needs-human", { ...CARD, summary: "plan asks you: Text or a number?", issue: LINEAR, question: "Text or a number?", recommends: true }, "lab-12-a-card: A card", false, [["Open in Linear", LINEAR]]],
  ["failed", { ...CARD, summary: "build failed: No.", issue: GITHUB }, "lab-12-a-card: A card", false, [["Open issue", GITHUB]]],
  ["waiting-on-you", { ...CARD, summary: "Needs you: held back", pull: PULL, issue: LINEAR }, "lab-12-a-card: A card", false, [["Open PR", PULL], ["Open in Linear", LINEAR]]],
  ["limit-wait", { ...CARD, summary: "build waits for the weekly limit, until Mon 6am", issue: LINEAR }, "lab-12-a-card: A card", true, [["Open in Linear", LINEAR]]],
  ["cant-rent", { summary: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again. 10 runs wait." }, "The dispatcher can't rent", false, []],
  ["cant-start", { repo: "/code/api", summary: "No issue in Todo is started: claude isn't installed, or isn't on your PATH" }, "The watch of api can't start claude", false, []],
  ["started", { ...CARD, summary: "Started, at plan" }, "lab-12-a-card: A card", true, []],
  ["pr-opened", { ...CARD, summary: `pr opened its pull request, ${PULL}`, pull: PULL }, "lab-12-a-card: A card", true, [["Open PR", PULL]]],
  ["merged", { ...CARD, summary: `Merged, ${PULL}`, pull: PULL }, "lab-12-a-card: A card", true, [["Open PR", PULL]]],
  ["routine-ended", { repo: "/repo", routine: "flaky-tests", summary: "flaky-tests ended: none flaky" }, "Routine flaky-tests", true, []],
];
for (const [event, fields, head, silent, links] of EVENTS) {
  test(`a ${event} event is sent to the paired chat once, ${silent ? "with no sound" : "with sound"}, with what it is about, why, and links`, async (t) => {
    const { telegram } = fresh(t);
    const notifier = await startNotifier(t, telegram);
    noteEvent(event, () => fields);
    await until("the message is sent", () => sentOf(telegram).length === 1);
    await wait(1200); // It is sent only once.
    const [sent, ...more] = sentOf(telegram);
    assert.deepEqual(more, []);
    assert.deepEqual([sent!.body.chat_id, textOf(sent!), sent!.body.disable_notification ?? false], [PAIRED, `${head}\n${fields.summary}`, silent]);
    assert.deepEqual(buttonsOf(sent!).map(({ text, url }) => [text, url]), links);
    assert.equal(await notifier.stop(), 130);
  });
}

/** The id of the last line of the events file. */
const lastEventId = () => (JSON.parse(readFileSync(path.join(homedir(), ".hive/events.jsonl"), "utf8").trim().split("\n").at(-1)!) as { id: string }).id;

/** Waits until the notifier has seen to the last event written, sent or not, and a few passes more. */
async function seenToLast(saved: (name: string) => string | null) {
  const last = lastEventId();
  await until("the notifier has seen to the last event", () => (JSON.parse(saved("events") ?? "null") as { id: string } | null)?.id === last);
  await wait(1200); // Several passes, so that nothing more is sent, and nothing is said again.
}

const DEFAULTS = ["needs-human", "failed", "waiting-on-you", "limit-wait", "cant-rent", "cant-start"];

/** Each row is how `~/.hive/notify` is, the events that are then sent, and what the notifier's output says once of it, if anything. */
const SWITCHES: [name: string, notify: string | null | { folder: true }, sent: string[], says: RegExp | null][] = [
  ["no file", null, DEFAULTS, null],
  ["a file that names merged, with a note and a blank line", "  merged  \n\n# a note\n", ["merged"], null],
  ["an empty file", "", [], null],
  ["a file with a line that names no event", "needs-human\nbogus\n", DEFAULTS, /has a line that names no event: "bogus"/],
  ["a folder in place of the file", { folder: true }, DEFAULTS, /can't be read: EISDIR/],
];
for (const [name, notify, sent, says] of SWITCHES) {
  test(`with ${name} at ~/.hive/notify, the notifier sends ${sent.join(", ") || "no event"}, and passes over the others`, async (t) => {
    const { telegram, saved } = fresh(t, { notify });
    const notifier = await startNotifier(t, telegram);
    for (const [event, fields] of EVENTS) noteEvent(event, () => fields);
    await seenToLast(saved);
    const summaries = new Map(EVENTS.map(([event, fields]) => [fields.summary, event]));
    assert.deepEqual(sentOf(telegram).map((message) => summaries.get(textOf(message).split("\n")[1]!)), EVENTS.map(([event]) => event).filter((event) => sent.includes(event)));
    const problems = notifier.said().split("\n").filter((line) => line.includes(NOTIFY));
    if (says === null) assert.deepEqual(problems, [], notifier.said());
    else {
      assert.equal(problems.length, 1, notifier.said());
      assert.match(problems[0]!, says);
      assert.match(problems[0]!, /so the notifier sends the defaults: needs-human, failed, waiting-on-you, limit-wait, cant-rent, cant-start\./);
      for (const event of ALL) assert.ok(problems[0]!.includes(event), `${event} isn't in ${problems[0]}`);
    }
    assert.equal(await notifier.stop(), 130);
  });
}

test("a change to ~/.hive/notify applies from the next event, with no restart of the notifier", async (t) => {
  const { telegram, saved } = fresh(t, { notify: "" });
  const notifier = await startNotifier(t, telegram);
  noteEvent("failed", () => ({ ...CARD, summary: "Before" }));
  await seenToLast(saved);
  assert.deepEqual(sentOf(telegram), []);
  writeFileSync(NOTIFY, "failed\n");
  noteEvent("failed", () => ({ ...CARD, summary: "After" }));
  await seenToLast(saved);
  assert.deepEqual(sentOf(telegram).map((message) => textOf(message).split("\n")[1]), ["After"]);
  assert.equal(await notifier.stop(), 130);
});

test("with no chat paired, the events are passed over and nothing is sent", async (t) => {
  const { telegram, saved } = fresh(t, { paired: false });
  const notifier = await startNotifier(t, telegram);
  noteEvent("failed", () => ({ ...CARD, summary: "build failed: No." }));
  await until("the event is passed over", () => saved("events")?.includes('"id"') === true && JSON.parse(saved("events")!).id !== "");
  assert.deepEqual(sentOf(telegram), []);
  assert.equal(await notifier.stop(), 130);
});

test("across a restart of the notifier, no event is sent twice and none written while it was off is lost", async (t) => {
  const { telegram } = fresh(t);
  const note = (n: number) => noteEvent("started", () => ({ ...CARD, summary: `Event ${n}` }));
  let notifier = await startNotifier(t, telegram);
  note(1);
  note(2);
  await until("two are sent", () => sentOf(telegram).length === 2);
  assert.equal(await notifier.stop(), 130);
  note(3);
  note(4);
  notifier = await startNotifier(t, telegram);
  await until("four are sent", () => sentOf(telegram).length >= 4);
  await wait(1200);
  assert.deepEqual(sentOf(telegram).map((sent) => textOf(sent).split("\n")[1]), ["Event 1", "Event 2", "Event 3", "Event 4"]);
  assert.equal(await notifier.stop(), 130);
});

test("a notifier that has never read the events sends none from before it started", async (t) => {
  const { telegram } = fresh(t);
  noteEvent("started", () => ({ ...CARD, summary: "Before" }));
  noteEvent("started", () => ({ ...CARD, summary: "Also before" }));
  const notifier = await startNotifier(t, telegram);
  noteEvent("started", () => ({ ...CARD, summary: "After" }));
  await until("one is sent", () => sentOf(telegram).length === 1);
  await wait(1200);
  assert.deepEqual(sentOf(telegram).map((sent) => textOf(sent).split("\n")[1]), ["After"]);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is when the line that the notifier last saw to was written, now that trimming has taken it away, and the lines that are then sent. The file has lines written at 10:00, 10:01 and 10:02. */
const TRIMMED: [what: string, time: string, sent: string[]][] = [
  ["between two lines", "2026-12-19T10:00:30.000Z", ["At 10:01", "At 10:02"]],
  ["at the same time as the next line, written by another hive", "2026-12-19T10:01:00.000Z", ["At 10:01", "At 10:02"]],
];
for (const [what, time, sent] of TRIMMED) {
  test(`once the line it last saw to was trimmed away, written ${what}, the notifier goes on from that line's time`, async (t) => {
    const { telegram } = fresh(t);
    const lines = ["10:00", "10:01", "10:02"].map((at, i) => ({ id: `kept-${i}`, time: `2026-12-19T${at}:00.000Z`, event: "started", ...CARD, summary: `At ${at}` }));
    writeFileSync(path.join(homedir(), ".hive/events.jsonl"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    writeFileSync(path.join(homedir(), ".hive/notifier/events"), `${JSON.stringify({ id: "trimmed", time })}\n`);
    const notifier = await startNotifier(t, telegram);
    await until("they are sent", () => sentOf(telegram).length >= sent.length);
    await wait(1200);
    assert.deepEqual(sentOf(telegram).map((message) => textOf(message).split("\n")[1]), sent);
    assert.equal(await notifier.stop(), 130);
  });
}

test("when Telegram can't be reached, the notifier tries the event again until it is sent once, and noting it waits for nothing", async (t) => {
  const { telegram } = fresh(t);
  const notifier = await startNotifier(t, telegram);
  telegram.fail("throws");
  const begun = Date.now();
  noteEvent("failed", () => ({ ...CARD, summary: "build failed: No." }));
  assert.ok(Date.now() - begun < 500, "noting the event waits for nothing");
  await until("the notifier says it tries again", () => /Telegram couldn't be reached for sendMessage\. .*\nIt tries again in 5 seconds\./.test(notifier.said()));
  telegram.fail(null);
  await until("the message is sent", () => sentOf(telegram).length === 1, 20);
  await wait(1200);
  assert.equal(sentOf(telegram).length, 1);
  assert.equal(await notifier.stop(), 130);
});

/** Each row is an event whose message Telegram refuses, what it is about, and what the notifier calls it. */
const REFUSED: [event: EventName, about: Omit<EventFields, "summary">, called: string][] = [
  ["failed", CARD, "The failed event of lab-12-a-card"],
  ["cant-rent", {}, "The cant-rent event"],
];
for (const [event, about, called] of REFUSED) {
  test(`a message of a ${event} event that Telegram refuses is passed over, and the next event is sent`, async (t) => {
    const { telegram } = fresh(t);
    const notifier = await startNotifier(t, telegram);
    telegram.fail("rejects");
    noteEvent(event, () => ({ ...about, summary: "Refused" }));
    await until("the notifier says why", () => notifier.said().includes(`Telegram couldn't do sendMessage: Bad Request: chat not found\n${called} isn't sent.`));
    telegram.fail(null);
    noteEvent("failed", () => ({ ...CARD, summary: "Sent" }));
    await until("the next is sent", () => sentOf(telegram).length === 1);
    await wait(1200);
    assert.deepEqual(sentOf(telegram).map((sent) => textOf(sent).split("\n")[1]), ["Sent"]);
    assert.equal(await notifier.stop(), 130);
  });
}

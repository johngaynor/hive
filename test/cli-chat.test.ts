import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { isLocked, lockRun, outputOf, readRun, runnerOf, saveRun } from "../src/store.ts";
import type { Run } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { clonedRepo, fakeClaude, fromChat, newRun, setEnv, until } from "./fake-claude.ts";
import { FACTORY, asks, hive, workingClaude } from "./fake-cli.ts";
import { remember } from "./leftovers.ts";

/** Each row is a command that goes on with a card, and the hand-offs that the card has by then. With null, the command starts the card. */
const FROM_CHAT: [args: string[], handoffs: Run["handoffs"] | null][] = [
  [["run", FACTORY, "A card"], null],
  [["answer", "A number."], [{ step: "plan", text: "Which?", next: null, needsHuman: true, session: "main", answers: [] }]],
  [["resume"], [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }]],
];
for (const [args, handoffs] of FROM_CHAT) {
  test(`a card that a chat runs with hive ${args[0]} runs on to its hand-off when the chat is killed`, async (t) => {
    const { started, finish } = workingClaude(t);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    if (handoffs !== null) {
      makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs });
    }

    const { chat, printed } = await fromChat(handoffs === null ? checkout : folder, ...args);
    remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
    const says = `${handoffs === null ? `The card runs in ${folder}, on the branch card/a-card.\n` : ""}Running plan, with foreman.`;
    assert.ok(printed.startsWith(says), printed);
    assert.ok(printed.includes(outputOf(folder)), printed);
    assert.ok(printed.endsWith("\nended with 0\n"), printed);

    const statuses = new Set<string>();
    const look = () => statuses.add(cardsOf([checkout]).cards[0]?.status ?? "gone");
    look();
    await until("the agent is at work", () => look() && existsSync(started) && readFileSync(started, "utf8") !== "");
    assert.equal(readFileSync(started, "utf8"), "unset unset\n", "the agent doesn't seem to be in a chat");
    remember();
    process.kill(-chat.pid!, "SIGKILL");
    await once(chat, "exit");
    for (let times = 0; times < 5; times++) look();
    assert.deepEqual([...statuses], ["Working"]);

    finish();
    await until("the run has stopped", () => look() && !isLocked(folder));
    look();
    assert.equal(statuses.has("Stuck"), false, [...statuses].join(", "));
    assert.deepEqual(readRun(folder)!.handoffs.slice(handoffs?.length ?? 0).map(({ text }) => text), ["Text or a number?"]);
    assert.match(readFileSync(outputOf(folder), "utf8"), /\n## plan\n\nText or a number\?\n[^]*answer yes\n/);
    assert.deepEqual(leftOutputs(checkout), []);
  });
}

/** The files with what a hive printed that are with no card. */
function leftOutputs(checkout: string): string[] {
  return readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-output"));
}

/** Each row is a command that starts no step: where it is run, on the checkout and the worktree of a card that waits for an answer, its exit code and what it says. */
const NO_STEP: [what: string, args: string[], where: (t: TestContext, checkout: string, folder: string) => string, code: number, says: RegExp][] = [
  ["run of a card that was started before", ["run", FACTORY, "A card"], (_, checkout) => checkout, 1, /^There is a branch card\/a-card already\./],
  ["run with a link that can't be read", ["run", FACTORY, "https://example.com/orders"], (_, checkout) => checkout, 1, /^hive can't read a card from /],
  ["resume in a checkout with no run", ["resume"], (_, checkout) => checkout, 1, /^This checkout has no run\./],
  [
    "answer to a card that is running",
    ["answer", "yes"],
    (t, _, folder) => {
      t.after(lockRun(folder)!);
      return folder;
    },
    1,
    /^This card is running already/,
  ],
  ["resume of a card that waits for an answer", ["resume"], (_, _checkout, folder) => folder, 0, /^Which\?\n[^]*answer yes\n/],
];
for (const [what, args, where, code, says] of NO_STEP) {
  test(`hive ${what} says the same in a chat as outside one, and fails in the same way`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), handoffs: [{ step: "plan", text: "Which?", next: null, needsHuman: true, session: "main", answers: [] }] });
    const cwd = where(t, checkout, folder);
    const ended = () => {
      const { status, stdout, stderr } = hive(cwd, ...args);
      return { status, stdout, stderr };
    };

    const outside = ended();
    assert.equal(outside.status, code);
    assert.match(code === 0 ? outside.stdout : outside.stderr, says);
    setEnv(t, "HIVE_CHAT", "1");
    assert.deepEqual(ended(), outside);
    assert.deepEqual(leftOutputs(checkout), []);
    assert.equal(existsSync(outputOf(folder)), false, "no run has printed anything");
    assert.equal(claude.calls().length, 0);
  });
}

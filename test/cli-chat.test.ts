import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { git, isLocked, lockRun, outputOf, readRun, runnerOf, saveRun } from "../src/store.ts";
import type { Run } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { IN_CHAT, clonedRepo, fakeClaude, fromChat, fromShell, ghIssue, newRun, setEnv, until } from "./fake-claude.ts";
import { FACTORY, asks, hive, twoSlices, workingClaude } from "./fake-cli.ts";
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

/** Each row is where hive breaks a card down, its marks in the environment, and the files that are left with what it printed itself. */
const BROKEN_IN: [where: string, marks: Record<string, string>, left: string[]][] = [
  ["a terminal", {}, []],
  ["a chat", IN_CHAT, ["hive-output-12-export-orders.txt"]],
];
for (const [where, marks, left] of BROKEN_IN) {
  test(`a sub-issue that was started from ${where} runs on to its hand-off when that is closed, and what hive printed can be read`, async (t) => {
    const { gh, checkout, folder, folderOf, orders, csv, filters, slicing, link, made } = twoSlices(t);
    const own = folderOf("13-download-a-csv");
    const { started, finish } = workingClaude(t, [slicing, asks], path.basename(own));
    gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), made(filters), "{}", ghIssue({ ...csv, parent: orders })];

    const { shell, printed } = await fromShell(marks, checkout, "run", FACTORY, link(12));
    const first = existsSync(folder) ? runnerOf(folder) : null; // In a chat, the hive that breaks the card down goes on too.
    if (first !== null) remember(first);
    assert.ok(printed.endsWith("\nended with 0\n"), printed);
    await until("the sub-issue's agent is at work", () => existsSync(started) && readFileSync(started, "utf8") !== "");
    remember(runnerOf(own) ?? assert.fail(`no hive runs the sub-issue: ${printed}`));
    assert.equal(readFileSync(started, "utf8"), "unset unset\n", "the agent doesn't seem to be in a chat");
    process.kill(-shell.pid!, "SIGHUP");
    await once(shell, "exit");

    const [file] = left.map((name) => path.join(checkout, ".git", name));
    if (file !== undefined) assert.ok(printed.includes(` ${file}\n`), printed);
    const said = () => (file === undefined ? printed : existsSync(file) ? readFileSync(file, "utf8") : "");
    await until("the card that was broken down is gone", () => said().includes("\nThis card's own worktree and branch are gone.\n"));
    assert.ok(said().includes(`What it prints is kept in ${outputOf(own)}\n`), said());
    assert.ok(said().includes(`- #13 Download a CSV, ${link(13)}\n  It has started.\n\nBlocked:\n- #14 Keep the filters, ${link(14)}\n  It waits for #13 Download a CSV.\n`), said());
    assert.equal(existsSync(folder), false);

    assert.deepEqual(cardsOf([checkout]).cards.map(({ status }) => status), ["Working"]);
    finish();
    await until("the run has stopped", () => !isLocked(own));
    assert.match(readFileSync(outputOf(own), "utf8"), /\n## plan\n\nText or a number\?\n[^]*answer yes\n/);
    assert.deepEqual(leftOutputs(checkout), left);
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
  [
    "do in a repo with no origin",
    ["do", "flaky-tests"],
    (_, checkout) => {
      git(checkout, "remote", "remove", "origin");
      return checkout;
    },
    1,
    /this repo has no remote called origin\.\n$/,
  ],
  ["do with a name that is no routine's", ["do", "nope"], (_, checkout) => checkout, 1, /^There is no routine nope\.\n/],
  ["do with no name, outside a checkout", ["do"], (_, checkout) => path.dirname(checkout), 0, /^The routines, /],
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

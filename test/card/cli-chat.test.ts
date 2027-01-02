// Starts hive: run, answer, resume, do
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf, routinesOf } from "../../src/card/overview.ts";
import { startWith } from "../../herdr/mods/hive/starting.js";
import { git } from "../../src/git/git.ts";
import { isLocked, lockRun, outputOf, readRun, runnerOf, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { IN_CHAT, clonedRepo, fakeClaude, fromChat, fromShell, ghIssue, linearIssue, linkAfter, linkSecondRepo, modeOf, newRun, ownSpaceFolder, setEnv, standInForLinear, until } from "../fake-claude.ts";
import { FACTORY, asks, hive, twoSlices, workingClaude } from "../fake-cli.ts";
import { remember } from "../leftovers.ts";

/** The folder of the space of the repo in `checkout`, once it has a second repo, and links the first as web too, since the link that it has already is named at random. */
function severalRepos(checkout: string, t: TestContext): string {
  const space = ownSpaceFolder(checkout);
  linkSecondRepo(t, space, checkout);
  symlinkSync(checkout, path.join(space, "repos/web"));
  return space;
}

/** Each row is a command that goes on with a card, the hand-offs that the card has by then, and where the command is run, given the repo's main folder and the card's worktree. With null, the command starts the card. The worktree is a-card, unless the row names another. */
const FROM_CHAT: [args: string[], handoffs: Run["handoffs"] | null, where: [name: string, (checkout: string, folder: string, t: TestContext) => string], worktree?: string][] = [
  [["run", FACTORY, "A card"], null, ["the repo's main folder", (checkout) => checkout]],
  [["run", "A card"], null, ["its space's folder", ownSpaceFolder]],
  [["run", "--repo", "web", "A card"], null, ["the folder of its space with several repos", (checkout, _, t) => severalRepos(checkout, t)]],
  [
    ["run", "LAB-12"],
    null,
    [
      "the folder of its space with several repos, by its Repo label,",
      (checkout, _, t) => {
        // It is in progress already, so that hive has no move of it to tell of.
        standInForLinear(t, checkout, linearIssue({ number: 12, title: "Export orders", state: "started", labels: [{ name: "web", group: "Repo" }] }));
        return severalRepos(checkout, t);
      },
    ],
    "lab-12-export-orders",
  ],
  [["answer", "A number."], [{ step: "plan", text: "Which?", next: null, needsHuman: true, session: "main", answers: [] }], ["the card's worktree", (_, folder) => folder]],
  [["resume"], [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }], ["the card's worktree", (_, folder) => folder]],
];
for (const [args, handoffs, [where, from], worktree = "a-card"] of FROM_CHAT) {
  test(`a card that a chat runs with hive ${args[0]}${args[0] === "run" ? ` from ${where}` : ""} runs on to its hand-off when the chat is killed`, async (t) => {
    const { started, finish } = workingClaude(t);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, worktree);
    if (handoffs !== null) {
      makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs });
    }

    const { chat, printed } = await fromChat(from(checkout, folder, t), ...args);
    remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
    const through = args.includes(FACTORY) ? `the factory in ${FACTORY}` : `the space ${path.basename(ownSpaceFolder(checkout))}'s factory default`; // With none given, it is the one that the space names.
    const says = `${handoffs === null ? `The card runs in ${folder}, on the branch card/${worktree}, through ${through}.\n` : ""}Running plan, with foreman.`;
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
    assert.equal(modeOf(outputOf(folder)), 0o600);
    assert.deepEqual(leftOutputs(checkout), []);
  });
}

/**
 * What a Start in Herdr runs, as startWith gives it, from an app with none of what the shell's own files set. Those
 * files set the PATH, and do all that must not get in the way: they print, go elsewhere, and leave a program running.
 * It gives back how `command` ended in `checkout`, once nothing holds its output, and remembers then what the shell's
 * files left running.
 */
function fromHerdr(t: TestContext) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(home, { recursive: true }));
  symlinkSync(path.join(homedir(), ".hive"), path.join(home, ".hive")); // It has the repo's space.
  writeFileSync(path.join(home, ".profile"), `PATH='${process.env.PATH}'\necho noise\necho noise >&2\nsleep 1000 &\necho $! >> "$HOME/left"\ncd /\n`);
  return async (command: string[], checkout: string) => {
    const [file, args] = startWith(command, checkout) as [string, string[]];
    // Detached, since an interactive sh takes over the terminal that the tests run in.
    const run = spawn(file, args, { cwd: checkout, env: { HOME: home, PATH: "/usr/bin:/bin", SHELL: "/bin/sh" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let stderr = "";
    run.stderr.setEncoding("utf8").on("data", (text) => (stderr += text));
    run.stdout.resume();
    const left = () => (existsSync(path.join(home, "left")) ? readFileSync(path.join(home, "left"), "utf8").trim().split("\n").map(Number) : []);
    const [code] = await once(run, "close"); // It comes only once nothing holds its output any more.
    remember(...left());
    return { code, stderr };
  };
}

test("Start on a routine in Herdr ends once its agent is under way, and the routine runs on, and in a repo with no origin it prints only hive's own words", async (t) => {
  const { started, finish } = workingClaude(t);
  const { checkout } = clonedRepo(t);
  const shell = fromHerdr(t);
  const { start } = await routinesOf(checkout);
  const running = async () => (await routinesOf(checkout)).running;

  assert.deepEqual(await shell([...start!, "flaky-tests"], checkout), { code: 0, stderr: "" });
  await until("the agent is at work", () => existsSync(started) && readFileSync(started, "utf8") !== "");
  const shown = await running();
  remember(...shown.map(({ pid }) => pid));
  assert.deepEqual(shown.map(({ name }) => name), ["flaky-tests"], "the panel has it");

  finish();
  await until("the routine has ended", async () => (await running()).length === 0, 60);

  git(checkout, "remote", "remove", "origin");
  const failed = await shell([...start!, "flaky-tests"], checkout);
  assert.deepEqual(failed, { code: 1, stderr: "A routine works on the default branch of the repo's origin, and this repo has no remote called origin.\n" });
});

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

/** Each row is when a link takes the place of the file that the hive that a chat starts prints to, what hive run prints then, and what the card hands off, or null when it isn't started. */
const LINKED: [when: string, call: "rmSync" | "openSync", prints: RegExp, handsOff: string[] | null][] = [
  [
    "before hive has made it, and starts no card",
    "rmSync",
    /^Something else put a file or a link at \S+\/hive-output-\d+\.txt just as hive was making its own there for what it prints, so hive left it alone\.\nended with 1\n$/,
    null,
  ],
  ["once hive has made it, and runs the card on", "openSync", /^The card runs in [^\n]*\nRunning plan, with foreman\.[^]*\nended with 0\n$/, ["Text or a number?"]],
];
for (const [when, call, prints, handsOff] of LINKED) {
  test(`hive run in a chat neither writes nor prints another file when a link to that takes the place of what the card's hive prints to ${when}`, async (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    const other = path.join(path.dirname(checkout), "other.txt");
    writeFileSync(other, "Another file.\n");
    linkAfter(t, checkout, call, "hive-output-<pid>.txt", other);
    const { printed } = await fromChat(checkout, "run", FACTORY, "A card");
    assert.match(printed, prints);
    assert.ok(!printed.includes("Another file."), printed);
    if (handsOff === null) assert.deepEqual([existsSync(folder), claude.calls()], [false, []]);
    else {
      await until("the run has stopped", () => !isLocked(folder));
      assert.deepEqual(readRun(folder)!.handoffs.map(({ text }) => text), handsOff);
    }
    assert.equal(readFileSync(other, "utf8"), "Another file.\n");
  });
}

/** The files with what a hive printed that are with no card. */
function leftOutputs(checkout: string): string[] {
  return readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-output"));
}

/** What a command that works only in a card's own worktree says in the folder of a space with several repos. */
const GO_THERE = /^This is the folder of the space [^\s/]+, and a card's run is in the card's own worktree\. Go there first\.\n$/;

/** Each row is a command that starts no step: where it is run, on the checkout and the worktree of a card that waits for an answer, its exit code and what it says. */
const NO_STEP: [what: string, args: string[], where: (t: TestContext, checkout: string, folder: string) => string, code: number, says: RegExp][] = [
  ["run of a card that was started before", ["run", FACTORY, "A card"], (_, checkout) => checkout, 1, /^There is a branch card\/a-card already\./],
  ["run with a link that can't be read", ["run", FACTORY, "https://example.com/orders"], (_, checkout) => checkout, 1, /^hive can't read a card from /],
  [
    "run with no --repo, in the folder of a space with several repos,",
    ["run", "Another card"],
    (t, checkout) => {
      linkSecondRepo(t, ownSpaceFolder(checkout), checkout);
      return ownSpaceFolder(checkout);
    },
    1,
    /^The space \S+ has several repos, so hive can't tell which one this card is for:\n[^]*\nName the repo: hive run --repo <name> "<card>"\n$/,
  ],
  ["resume in a checkout with no run",["resume"], (_, checkout) => checkout, 1, /^This checkout has no run\./],
  ["resume in the folder of a space with one repo", ["resume"], (_, checkout) => ownSpaceFolder(checkout), 1, /^This checkout has no run\./],
  [
    "resume in the folder of a space with one repo that is linked twice",
    ["resume"],
    (_, checkout) => {
      symlinkSync(checkout, path.join(ownSpaceFolder(checkout), "repos/again"));
      return ownSpaceFolder(checkout);
    },
    1,
    /^The space \S+ has more than one repo, /,
  ],
  ["resume in the folder of a space with several repos", ["resume"], (t, checkout) => severalRepos(checkout, t), 1, GO_THERE],
  ["answer in the folder of a space with several repos", ["answer", "x"], (t, checkout) => severalRepos(checkout, t), 1, GO_THERE],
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
    "resume of a card that review sends back a 4th time",
    ["resume"],
    (_, _checkout, folder) => {
      const handoff = (step: string, text: string, next: string) => ({ step, text, next, session: "main", answers: [] });
      const rounds = Array.from({ length: 4 }, () => [handoff("build", "Built.", "review"), handoff("review", "No test.", "build")]).flat();
      saveRun({ ...newRun("A card", folder), handoffs: [handoff("plan", "The plan.", "build"), ...rounds] });
      return folder;
    },
    0,
    /^No test\.\n\nreview has sent this card back to build 3 times with no word from you in between, and sends it back again\. Approve to have build go on with it, or say what to do instead\.\n[^]*answer approve\n/,
  ],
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
  [
    "do with no --repo, in the folder of a space with several repos,",
    ["do", "flaky-tests"],
    (t, checkout) => {
      linkSecondRepo(t, ownSpaceFolder(checkout), checkout);
      return ownSpaceFolder(checkout);
    },
    1,
    /^hive can't tell whether there is a routine or automation flaky-tests:\nThe space \S+ has several repos, so hive can't tell which one this routine or automation is for:\n[^]*\nName the repo: hive do --repo <name> flaky-tests\n$/,
  ],
  ["do with a name that is neither a routine's nor an automation's", ["do", "nope"], (_, checkout) => checkout, 1, /^There is no routine or automation nope\.\n/],
  ["do with no name, outside a checkout", ["do"], (_, checkout) => path.dirname(checkout), 0, /^This folder is in no checkout and isn't a space's, /],
];
for (const [what, args, where, code, says] of NO_STEP) {
  test(`hive ${what} says the same in a chat as outside one, and fails in the same way`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), handoffs: [{ step: "plan", text: "Which?", next: null, needsHuman: true, session: "main", answers: [] }] });
    const cwd = where(t, checkout, folder);
    const { handoffs } = readRun(folder)!;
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
    const left = readRun(folder)!.handoffs.map(({ noted, ...handoff }) => handoff); // That the events file has the question is all that may be new.
    assert.deepEqual(left, handoffs, "no hand-off is added, or marked as resumed");
  });
}

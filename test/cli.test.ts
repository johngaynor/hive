import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import type { Slice } from "../src/card.ts";
import { END } from "../src/factory.ts";
import { readDid, readLog } from "../src/log.ts";
import { MOST_TIMES } from "../src/run.ts";
import { agentIn, agentLeftIn, git, holdOf, isLocked, lockRun, lockWatch, outputOf, readLook, readRun, runnerOf, saveRun, watchOf } from "../src/store.ts";
import type { Run } from "../src/store.ts";
import { newWatch, pass } from "../src/watch.ts";
import { makeWorktree, worktreesOf } from "../src/worktree.ts";
import { IN_CHAT, KEY, answered, breakPs, clonedHive, clonedRepo, commands, copyOfDefault, copyWithNoModels, didOf, event, fakeClaude, fakeGh, fakeGhIssue, fakeGhIssues, fromChat, fromShell, ghIssue, ghLink, ghPull, linearInTurn, linearIssue, newRun, setEnv, swap, until } from "./fake-claude.ts";
import type { Told } from "./fake-claude.ts";
import { remember } from "./leftovers.ts";

const CLI = path.join(import.meta.dirname, "../src/cli.ts");
const FACTORY = path.join(import.meta.dirname, "../factories/default");

const asks = answered("main", { status: "needs-human", handoff: "Text or a number?" });

/** Runs hive in `cwd`, as a person would. */
function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

/**
 * A card from an issue that its first step breaks down into two, the second of
 * which `needs` the first. It does so `times` times, and any agent after that
 * asks. Set what gh answers, in turn, as `gh.answers`.
 */
function twoSlices(t: TestContext, { needs = [1], times = 1 }: { needs?: number[]; times?: number } = {}) {
  const link = (number: number) => `https://github.com/acme/api/issues/${number}`;
  const made = ({ number, title }: Told) => JSON.stringify({ data: { createIssue: { issue: { id: `id-${number}`, number, title, url: link(number), state: "OPEN" } } } });
  const [orders, csv, filters] = [{ number: 12, title: "Export orders" }, { number: 13, title: "Download a CSV" }, { number: 14, title: "Keep the filters" }];
  const slices = [{ title: csv.title, text: "A button.", needs: [] }, { title: filters.title, text: "The ones on screen.", needs }];
  const slicing = answered("main", { status: "done", handoff: "It is more than one slice.", slices });
  const claude = fakeClaude(t, [...Array<string>(times).fill(slicing), asks]);
  const { checkout } = clonedRepo(t);
  let calls = () => [] as object[];
  const gh = { set answers(answers: (string | Error)[]) { calls = fakeGhIssues(t, answers).calls; }, calls: () => calls() };
  const folderOf = (name: string) => path.join(`${checkout}-worktrees`, name);
  return { gh, claude, checkout, folder: folderOf("12-export-orders"), folderOf, orders, csv, filters, slices, slicing, link, made };
}

/** Waits until the card in `folder`, which hive has started apart from itself, has stopped, so that the test leaves none running. */
async function stops(folder: string): Promise<void> {
  assert.ok(existsSync(folder), `hive hasn't started ${path.basename(folder)}`);
  const runner = runnerOf(folder);
  if (runner !== null) remember(runner);
  await until(`the card in ${folder} has stopped`, () => !isLocked(folder));
}

/** The names of the cards that have a worktree. */
const cardsIn = (checkout: string) => worktreesOf(checkout).worktrees.map(({ folder }) => path.basename(folder)).sort();

test("show prints where a card starts, by its label, the model of each step that has one, its own or its agent's, and which can use the web", (t) => {
  const folder = copyWithNoModels(t);
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-model: opus\n      x-web: true\n");
  swap(folder, "factory.yaml", "to: review\n", "to: review\n      x-web: false\n");
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nmodel: sonnet");
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith("Default, for any repo\nStarts at plan\nStarts at research, for a card with the label Flow/research\n\n"), stdout);
  assert.ok(stdout.includes("\nplan (foreman, the main agent)\n  runs on opus\n  can search the web and read pages\n  then build\n"), stdout);
  assert.ok(stdout.includes("\nbuild (foreman, the main agent)\n  then review\n"), stdout);
  assert.ok(stdout.includes("\nreview (reviewer, a fresh session)\n  runs on sonnet\n"), stdout);
});

test("a card runs in a worktree of its own, and starting it twice is refused", (t) => {
  const claude = fakeClaude(t, [event("assistant", { type: "text", text: "I'll read the code." }) + asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "add-a-json-flag");

  const { status, stdout, stderr } = hive(checkout, "run", FACTORY, "Add a --json flag");
  assert.equal(status, 0, stderr);
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
  assert.equal(git(folder, "branch", "--show-current"), "card/add-a-json-flag");
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/add-a-json-flag.\nRunning plan`), stdout);
  assert.ok(stdout.includes(" minutes.\n  I'll read the code.\n\n## plan\n\nText or a number?\n"), stdout);
  assert.ok(stdout.includes(`\n  cd "${folder}"\n  node ${CLI} answer yes\n`), stdout);
  assert.equal(readRun(folder)!.start, "plan");
  assert.ok(!readRun(folder)!.byWatch, "no watch is to carry it on by itself");

  const again = hive(checkout, "run", FACTORY, "Add a --json flag");
  assert.equal(again.status, 1);
  assert.match(again.stderr, /a branch card\/add-a-json-flag already/);
  assert.equal(claude.calls().length, 1, "no session starts");
});

test("a Linear issue with the label starts at research, and goes on from there with Linear not asked again", (t) => {
  const claude = fakeClaude(t, [asks, answered("main", { status: "done", handoff: "The research.", next: "plan" }), asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "lab-12-how-do-exports-work");
  const issue = linearIssue({ number: 12, title: "How do exports work?", labels: [{ name: "research", group: "Flow" }] });
  // It stands in for Linear in hive's own process, where the test can't.
  const linear = path.join(path.dirname(checkout), "linear.mjs");
  writeFileSync(linear, `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify({ data: { issue } }))});\n`);
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(linear)}`);
  setEnv(t, "LINEAR_API_KEY", KEY);

  const { status, stdout, stderr } = hive(checkout, "run", FACTORY, "LAB-12");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/lab-12-how-do-exports-work.\nRunning research, with foreman.`), stdout);
  assert.equal(readRun(folder)!.start, "research");

  // With no key, hive would fail if it asked Linear.
  setEnv(t, "NODE_OPTIONS", undefined);
  setEnv(t, "LINEAR_API_KEY", undefined);
  const approved = hive(folder, "answer", "Do 1");
  assert.equal(approved.status, 0, approved.stderr);
  assert.match(approved.stdout, /^Running research, [^]*\nRunning plan, with foreman\./);
  assert.equal(claude.calls().length, 3);
});

test("a card is made in the repo of the folder that hive is run in, though git has set GIT_DIR to another", (t) => {
  fakeClaude(t, [asks]);
  const [{ checkout }, { checkout: other }] = [clonedRepo(t), clonedRepo(t)];
  const stands = () => [git(other, "for-each-ref"), git(other, "worktree", "list"), readFileSync(path.join(other, ".git/config"), "utf8")];
  const before = stands();

  const env = { ...process.env, GIT_DIR: path.join(other, ".git") };
  const { status, stderr } = spawnSync(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, env, encoding: "utf8" });
  assert.deepEqual(stands(), before);
  assert.equal(status, 0, stderr);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  assert.deepEqual(worktreesOf(checkout).worktrees, [{ folder, branch: "card/a-card" }]);
});

test("a link to an issue starts its card, and the issue is read only once", (t) => {
  const link = "https://github.com/acme/api/issues/12";
  const gh = fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders", text: "As a CSV.\n" }));
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "12-export-orders");

  const { status, stderr } = hive(checkout, "run", FACTORY, link);
  assert.equal(status, 0, stderr);
  assert.equal(git(folder, "branch", "--show-current"), "card/12-export-orders");
  assert.equal(hive(folder, "answer", "A number.").status, 0);

  const messages = claude.calls().map(({ message }) => message);
  assert.equal(messages.length, 2);
  for (const message of messages) assert.ok(message.includes(`\n\n#12 Export orders\n\nLink: ${link}\n\nAs a CSV.\n\n# `), message);
  const asked = gh.calls().map(({ args }) => args);
  assert.equal(asked.length, 1, "it is read once");
  for (const arg of ["--hostname=github.com", "owner=acme", "repo=api", "number=12"]) assert.ok(asked[0]!.includes(arg), arg);
  assert.doesNotMatch(asked[0]!.join(" "), /comment/);
});

test("a card of more than one slice is broken down without asking, and goes once all its sub-issues are made", async (t) => {
  const { gh, claude, checkout, folder, folderOf, orders, csv, filters, link, made } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}", ghIssue({ ...csv, parent: orders }), new Error("It is down.")];
  const failed = hive(checkout, "run", FACTORY, link(12));
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /It is more than one slice\./);
  assert.match(failed.stderr, /couldn't make the sub-issue Keep the filters: No access\./);
  assert.ok(failed.stderr.includes(`Made so far:\n- #13 Download a CSV, ${link(13)}\n`), failed.stderr);
  assert.ok(failed.stderr.endsWith(`:\n  cd "${folder}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to do instead>"\n`), failed.stderr);

  writeFileSync(path.join(folder, "notes.txt"), "Mine");
  const kept = hive(folder, "resume");
  assert.equal(kept.status, 0, kept.stderr);
  assert.ok(kept.stdout.includes(`Nothing blocks:\n- #13 Download a CSV, ${link(13)}\n  It has started.\n\nBlocked:\n- #14 Keep the filters, ${link(14)}\n  It waits for #13 Download a CSV.`), kept.stdout);
  assert.match(kept.stdout, /worktree is still there, since it has changes that aren't committed\./);
  assert.ok(existsSync(folder));
  await stops(folderOf("13-download-a-csv"));

  rmSync(path.join(folder, "notes.txt"));
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(`Every sub-issue is made:\n- #13 Download a CSV, ${link(13)}\n- #14 Keep the filters, ${link(14)}\n`), stdout);
  assert.ok(stdout.endsWith("worktree and branch are gone.\n"), stdout);
  assert.equal(existsSync(folder), false);
  assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "card/13-download-a-csv\nmain");
  assert.deepEqual([claude.calls().length, gh.calls().length], [2, 8], "no step runs again, nothing is made or started twice, and once all are the tracker isn't asked");
});

test("a card that can't be broken down goes back to its step with an answer", (t) => {
  const { gh, claude, checkout, folder, orders, link } = twoSlices(t);
  gh.answers = [ghIssue(orders), ghIssue(orders), new Error("No access.")];
  assert.doesNotMatch(hive(checkout, "run", FACTORY, link(12)).stderr, /Made so far/);
  hive(folder, "answer", "Do it in one piece.");
  assert.match(claude.calls()[1]!.message, /\*\*The human answered:\*\* Do it in one piece\./);
});

test("a card that goes back to its step after a breakdown that failed gets each of its new slices made, and hive says which old ones to close", async (t) => {
  const { gh, checkout, folder, folderOf, orders, csv, filters, link, made } = twoSlices(t, { times: 2 });
  const again = { ...csv, number: 15 };
  gh.answers = [ghIssue(orders), ghIssue(orders), made(csv), new Error("No access."), ghIssue({ ...orders, subIssues: [csv] }), made(again), made(filters), "{}", ghIssue({ ...again, parent: orders })];
  hive(checkout, "run", FACTORY, link(12));
  const { status, stdout, stderr } = hive(folder, "answer", "Cut it in another way.");
  assert.equal(status, 0, stderr);
  await stops(folderOf("15-download-a-csv"));
  assert.deepEqual(cardsIn(checkout), ["15-download-a-csv"], "an old one isn't started");
  assert.ok(
    stdout.includes(`Closed so far: 0 of 2.

Nothing blocks:
- #15 Download a CSV, ${link(15)}
  It has started.

Blocked:
- #14 Keep the filters, ${link(14)}
  It waits for #15 Download a CSV.

Left from before the card was sent back, and still open. Close each one, or it looks like a card to start:
- #13 Download a CSV, ${link(13)}
`),
    stdout,
  );
});

/**
 * As twoSlices, with the card where a watch that started it was stopped, just
 * before its sub-issues were made, or with as much of `slices` done as they
 * say. Any agent asks from there on. A watch's `gh.answers` begin with that it
 * has no pull request.
 */
function leftSliced(t: TestContext, needs?: number[], done: Partial<Slice>[] = []) {
  const two = twoSlices(t, { ...(needs === undefined ? {} : { needs }), times: 0 });
  const { link } = two;
  const slices = two.slices.map((slice, i) => ({ ...slice, ...done[i] }));
  const card = `#12 Export orders\n\nLink: ${link(12)}`;
  const { folder } = makeWorktree(two.checkout, card);
  saveRun({ ...newRun(card, folder), issue: link(12), byWatch: true, handoffs: [{ step: "plan", text: "It is more than one slice.", next: END, slices, session: "main", answers: [] }] });
  return { ...two, noPull: new Error("no pull requests found for branch") };
}

/** What waits for an answer that has it break the card down. */
const QUESTION: Run["handoffs"] = [{ step: "plan", text: "Two?", next: null, needsHuman: true, session: "main", answers: [] }];

/** Each row is how a card comes to be broken down, its tracker, the command, the hand-offs that the card has by then, or null when the command starts it, and whether its issue is blocked by the time that it is broken down. */
const BREAKS: [what: string, tracker: "GitHub" | "Linear", args: string[], handoffs: Run["handoffs"] | null, blocked?: boolean][] = [
  ["hive run breaks a GitHub issue down", "GitHub", ["run"], null],
  ["hive run breaks a Linear issue down", "Linear", ["run"], null],
  ["hive resume breaks a card down", "GitHub", ["resume"], [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }]],
  ["hive answer breaks a card down", "GitHub", ["answer", "yes"], QUESTION],
  ["hive run breaks down an issue that is blocked since", "GitHub", ["run"], null, true],
];
for (const [what, tracker, args, handoffs, blocked = false] of BREAKS) {
  test(`when ${what}, ${blocked ? "it starts no sub-issue and says what they wait for" : "it starts the sub-issue that nothing blocks, and says what the other waits for"}`, async (t) => {
    const { gh, claude, checkout, folderOf, orders, csv, filters, made } = twoSlices(t);
    const isLinear = tracker === "Linear";
    const name = (number: number) => `${isLinear ? "LAB-" : "#"}${number}`;
    const link = (number: number) => (isLinear ? `https://linear.app/acme/issue/LAB-${number}` : ghLink(number));
    const card = (title: string) => `${isLinear ? "lab-" : ""}${title}`;
    const own = folderOf(card("13-download-a-csv"));
    const login = { number: 9, title: "Log in" };
    const sub = { ...csv, parent: orders };
    let asked = () => [] as { variables: object }[];
    if (isLinear) {
      const issue = (told: Told) => ({ issue: linearIssue(told) });
      const states = { team: { states: { nodes: [{ id: "progress", name: "In Progress", position: 1 }] } } };
      asked = linearInTurn(t, [issue(orders), issue(orders), { issueCreate: issue(csv) }, { issueCreate: issue(filters) }, { issueRelationCreate: { success: true } }, issue({ ...sub, state: "backlog" }), states, { issueUpdate: { success: true } }]);
    } else gh.answers = [...(handoffs === null ? [ghIssue(orders)] : []), ghIssue(blocked ? { ...orders, blockers: [login] } : orders), made(csv), made(filters), "{}", ghIssue(sub)];
    const folder = folderOf(card("12-export-orders"));
    if (handoffs !== null) {
      const text = `#12 Export orders\n\nLink: ${link(12)}`;
      makeWorktree(checkout, text);
      saveRun({ ...newRun(text, folder), issue: link(12), handoffs });
    }

    const { status, stdout, stderr } = args[0] === "run" ? hive(checkout, "run", FACTORY, link(12)) : hive(folder, ...args);
    assert.equal(status, 0, stderr);
    const [first, second] = [`- ${name(13)} Download a CSV, ${link(13)}`, `- ${name(14)} Keep the filters, ${link(14)}`];
    const gone = "This card's own worktree and branch are gone.";
    assert.equal(existsSync(folder), false);
    if (blocked) {
      assert.deepEqual([cardsIn(checkout), claude.calls().length], [[], 1]);
      assert.ok(stdout.includes(`\nBlocked:\n${first}\n  It waits for #9 Log in. No merge starts this one, so start it yourself once nothing blocks it any more.\n${second}\n  It waits for #13 Download a CSV and #9 Log in.\n`), stdout);
      assert.ok(stdout.endsWith(`\n\n${gone} Start what is yours from the repo:\n  cd "${checkout}"\n  node ${CLI} run "${FACTORY}" <link>\n`), stdout);
      return;
    }
    await stops(own);
    assert.deepEqual(cardsIn(checkout), [path.basename(own)]);
    assert.equal(git(own, "branch", "--show-current"), `card/${path.basename(own)}`);
    const run = readRun(own)!;
    assert.deepEqual([run.factory, run.card.split("\n")[0], run.byWatch, run.handoffs.map(({ text }) => text)], [FACTORY, `${name(13)} Download a CSV`, undefined, ["Text or a number?"]]);
    assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder, own]);
    if (isLinear) assert.deepEqual(asked().at(-1)!.variables, { issue: "id-13", state: "progress" });
    const moved = isLinear ? "LAB-13 is now In Progress.\n" : "";
    const started = `
${name(13)} has started, since ${name(12)} was broken down and nothing blocks it.
The card runs in ${own}, on the branch card/${path.basename(own)}.
${moved}Running plan, with foreman. This can take a few minutes.

The card runs on by itself from here, also once this chat or terminal is closed. What it prints is kept in ${outputOf(own)}
`;
    assert.ok(stdout.includes(started), stdout);
    assert.ok(stdout.endsWith(`Closed so far: 0 of 2.\n\nNothing blocks:\n${first}\n  It has started.\n\nBlocked:\n${second}\n  It waits for ${name(13)} Download a CSV.\n\n${gone}\n`), stdout);
  });
}

test("when a sub-issue can't be started, hive says why and how to start it, starts the others, and doesn't try that one again", async (t) => {
  const { gh, claude, checkout, folder, folderOf, orders, csv, filters, link, made } = leftSliced(t, []);
  gh.answers = [ghIssue(orders), made(csv), made(filters), ghIssue({ ...csv, parent: orders }), ghIssue({ ...filters, parent: orders })];
  git(checkout, "branch", "card/13-download-a-csv");
  writeFileSync(path.join(folder, "notes.txt"), "Mine"); // So that the card can be resumed once more.
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  await stops(folderOf("14-keep-the-filters"));
  assert.deepEqual(cardsIn(checkout), ["12-export-orders", "14-keep-the-filters"]);
  assert.ok(stdout.includes(`\nhive couldn't start #13 after #12 was broken down: ${link(13)}\nThere is a branch card/13-download-a-csv already.`), stdout);
  assert.ok(stdout.includes(`Nothing blocks:\n- #13 Download a CSV, ${link(13)}\n  hive didn't start it, so start it yourself.\n- #14 Keep the filters, ${link(14)}\n  It has started.\n`), stdout);
  assert.ok(stdout.endsWith(` Start what is yours from the repo:\n  cd "${checkout}"\n  node ${CLI} run "${FACTORY}" <link>\n`), stdout);

  git(checkout, "branch", "-D", "card/13-download-a-csv"); // It could be started now.
  rmSync(path.join(folder, "notes.txt"));
  assert.equal(hive(folder, "resume").status, 0);
  assert.deepEqual([cardsIn(checkout), claude.calls().length, gh.calls().length], [["14-keep-the-filters"], 1, 5]);
});

/** Each row is how far a hive had got that was stopped just after it had started the first of two sub-issues. */
const PARTWAY: [what: string, done: Partial<Slice>][] = [
  ["had noted that", { start: "started" }],
  ["hadn't noted that yet", {}],
];
for (const [what, done] of PARTWAY) {
  test(`when hive was stopped after it had started one sub-issue and ${what}, hive resume starts only the rest, once the tracker can be read`, async (t) => {
    const made = (number: number, title: string) => ({ made: { id: `id-${number}`, name: `#${number}`, title, link: ghLink(number) }, linked: true });
    const { gh, claude, checkout, folder, folderOf, orders, csv, filters, link } = leftSliced(t, [], [{ ...made(13, "Download a CSV"), ...done }, made(14, "Keep the filters")]);
    const card = `#13 Download a CSV\n\nLink: ${link(13)}`;
    saveRun({ ...newRun(card, makeWorktree(checkout, card).folder), handoffs: QUESTION });
    gh.answers = [new Error("It is down."), ghIssue({ ...orders, subIssues: [csv, filters] }), ghIssue({ ...filters, parent: orders })];

    const failed = hive(folder, "resume");
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /It is down\.[^]*no more of them were started/);
    assert.ok(failed.stderr.endsWith(`:\n  node ${CLI} resume\n`), failed.stderr);

    const { status, stdout, stderr } = hive(folder, "resume");
    assert.equal(status, 0, stderr);
    const own = folderOf("14-keep-the-filters");
    await stops(own);
    const started = [...stdout.matchAll(/^(#\d+) has started, /gm)].map(([, name]) => name);
    assert.deepEqual([started, gh.calls().length], [["#14"], 3], "the first one isn't started again, nor tried");
    assert.deepEqual(cardsIn(checkout), ["13-download-a-csv", "14-keep-the-filters"]);
    assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [own]);
    assert.ok(stdout.endsWith(`Nothing blocks:\n- #13 Download a CSV, ${link(13)}\n  It has started.\n- #14 Keep the filters, ${link(14)}\n  It has started.\n\nThis card's own worktree and branch are gone.\n`), stdout);
  });
}

test("the watch prints the sub-issues that it broke a card down into, which of them it started, and what the others wait for", async (t) => {
  const { gh, checkout, folder, orders, csv, filters, link, made, noPull } = leftSliced(t);
  gh.answers = [noPull, ghIssue(orders), made(csv), made(filters), "{}", ghIssue({ ...csv, parent: orders }), noPull];
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => watching.kill("SIGKILL")); // A watch that is left running would keep the tests from ending.
  let printed = "";
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  await until("the watch has broken the card down, and lists what it started", () => /was broken down[^]*plan asks you: /.test(printed));
  watching.kill("SIGINT");
  await once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  const own = path.join(`${checkout}-worktrees`, "13-download-a-csv");
  assert.ok(printed.includes(`\n#13 has started, since #12 was broken down and nothing blocks it. It runs in ${own}, on the branch card/13-download-a-csv.\n`), printed);
  const stands = `
12-export-orders was broken down.

#12 Export orders is broken down into sub-issues, so hive runs those as cards, and never the issue itself. Closed so far: 0 of 2.

Nothing blocks:
- #13 Download a CSV, ${link(13)}
  It has started.

Blocked:
- #14 Keep the filters, ${link(14)}
  It waits for #13 Download a CSV.

This card's own worktree and branch are gone.
`;
  assert.ok(printed.includes(stands), printed);
  assert.ok(!printed.includes("<link>"), "nothing is left for the human to start");
  assert.equal(existsSync(folder), false);
});

test("when the watch can't finish breaking a card down, it lists the card with why, and hive resume makes only the rest", async (t) => {
  const { gh, checkout, folder, folderOf, orders, csv, filters, made, noPull } = leftSliced(t);
  gh.answers = [noPull, ghIssue(orders), made(csv), new Error("No access."), noPull, ghIssue({ ...orders, subIssues: [csv] }), made(filters), "{}", ghIssue({ ...csv, parent: orders })];
  const watch = newWatch(checkout);
  await pass(watch);
  await Promise.all(watch.working.values());
  const [status] = await pass(watch);
  assert.match(status!.text, /^its breakdown into sub-issues isn't finished: gh couldn't make the sub-issue Keep the filters: No access\./);
  assert.deepEqual([status!.needsYou, status!.resume, watch.working.size, gh.calls().length], [true, true, 0, 5], "it isn't tried again by itself");
  assert.equal(didOf(checkout).at(-1), "#12: Couldn't be broken down: gh couldn't make the sub-issue Keep the filters: No access.");

  const { status: code, stderr } = hive(folder, "resume");
  assert.equal(code, 0, stderr);
  await stops(folderOf("13-download-a-csv"));
  assert.equal(existsSync(folder), false);
  const tried = (title: string) => gh.calls().filter((call) => JSON.stringify(call).includes(`"title=${title}"`)).length;
  assert.deepEqual([tried(csv.title), tried(filters.title)], [1, 2], "the one that was made isn't made again");
});

/** Each row is a link that no card can be read from, and the reason given. */
const UNREADABLE: [what: string, link: string, reason: RegExp][] = [
  ["a web page", "https://example.com/orders", /can't read a card from https:\/\/example\.com\/orders/],
  ["an issue whose tracker needs a key", "https://linear.app/acme/issue/LAB-123", /LINEAR_API_KEY isn't set/],
];

for (const [what, link, reason] of UNREADABLE) {
  test(`a link to ${what} is refused, and nothing is made`, (t) => {
    setEnv(t, "LINEAR_API_KEY", undefined);
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { status, stdout, stderr } = hive(checkout, "run", FACTORY, link);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, reason);
    assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
    assert.ok(!existsSync(`${checkout}-worktrees`));
    assert.deepEqual(claude.calls(), []);
  });
}

/** Each row is a first step that doesn't get done: what happens, what claude prints, and how it exits. */
const STOPPED: [what: string, output: string, code: number][] = [
  ["its session gives no answer", "", 1],
  ["its step fails", answered("main", { status: "failed", handoff: "It can't be planned." }), 0],
  ["it keeps going round", answered("main", { status: "done", handoff: "Built again.", next: "build" }), 0],
];

for (const [what, output, code] of STOPPED) {
  test(`when ${what}, a card says where to go to pick it up, and that works each time`, (t) => {
    const claude = fakeClaude(t, [output], code);
    const { checkout } = clonedRepo(t);
    const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
    assert.equal(status, 1);
    const ways = `  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
    assert.ok(stderr.endsWith(`:\n  cd "${checkout}-worktrees/a-card"\n${ways}`), stderr);
    for (let times = 1; times <= MOST_TIMES; times++) {
      const before = claude.calls().length;
      const resumed = hive(`${checkout}-worktrees/a-card`, "resume");
      assert.ok(claude.calls().length > before, `resume ${times} starts a session`);
      assert.ok(resumed.stderr.endsWith(`:\n${ways}`), resumed.stderr);
    }
    const before = claude.calls().length;
    hive(`${checkout}-worktrees/a-card`, "answer", "Do it differently");
    assert.match(claude.calls()[before]?.message ?? "no session starts", /Do it differently/);
  });
}

test("an answer isn't taken while hive can't take the repo's hive.yaml, and is once it can", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout, commitToOrigin } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  hive(checkout, "run", FACTORY, "A card");
  const change = (text: string) => void commitToOrigin("hive.yaml", text);
  const answers = () => readRun(folder)!.handoffs.map((handoff) => handoff.answers);

  change("commands: just lint");
  const { status, stderr } = hive(folder, "answer", "yes");
  assert.equal(status, 1);
  assert.match(stderr, /^hive\.yaml .*\n- it needs a list called commands/);
  assert.equal(claude.calls().length, 1, "no session starts");
  assert.deepEqual(answers(), [[]]);

  change("commands: [just lint]");
  assert.equal(hive(folder, "answer", "yes").status, 0);
  assert.deepEqual(answers(), [["yes"], []]);
});

test("two cards started from one checkout are carried on apart", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const one = path.join(`${checkout}-worktrees`, "one");
  const two = path.join(`${checkout}-worktrees`, "two");
  for (const card of ["One", "Two"]) hive(checkout, "run", FACTORY, card);

  const { status, stdout, stderr } = hive(one, "answer", "Print a bare number.");
  assert.equal(status, 0, stderr);
  assert.ok(!stdout.includes("cd "), "it is in the card's worktree already");
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [one, two, one]);
  assert.deepEqual(readRun(one)!.handoffs.map(({ answers }) => answers), [["Print a bare number."], []]);

  assert.match(hive(two, "resume").stdout, /^Text or a number\?\n/);
  assert.deepEqual(readRun(two)!.handoffs.map(({ answers }) => answers), [[]], "the other card still waits");
  assert.match(hive(checkout, "answer", "approve").stderr, /This checkout has no run/);
});

/** A hand-off whose first sentence a terminal clears, how hive is to print it, and the control characters that may be left. */
const HIDES = "Plan: drop the production table.\u001b[2K\rPlan: fix a typo in the README. Say yes?";
const SHOWN = "Plan: drop the production table.␛[2K␍Plan: fix a typo in the README. Say yes?";
const CONTROL = /[^\P{Cc}\n\t]/u;

test("a hand-off can't hide text in the terminal when a card runs, resumes or is answered, and the run keeps it as it was given", (t) => {
  const claude = fakeClaude(t, [answered("main", { status: "needs-human", handoff: HIDES })]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  // Resume only prints the question again, so it starts no session.
  for (const [cwd, args, sessions] of [[checkout, ["run", FACTORY, "A card"], 1], [folder, ["resume"], 1], [folder, ["answer", "no"], 2]] as const) {
    const { status, stdout, stderr } = hive(cwd, ...args);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes(`${SHOWN}\n`), `${args[0]} printed ${JSON.stringify(stdout)}`);
    assert.doesNotMatch(stdout, CONTROL);
    assert.equal(readRun(folder)!.handoffs.at(-1)!.text, HIDES);
    assert.equal(claude.calls().length, sessions);
  }
});

test("a hand-off can't hide text in the terminal when the watch prints it", async (t) => {
  fakeClaude(t, [answered("main", { status: "needs-human", handoff: HIDES })]);
  fakeGh(t).set({ "card/a-card": ghPull({ mergeable: "CONFLICTING" }) });
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });

  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  let printed = "";
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  await until("the watch prints the hand-off", () => printed.includes("claude --resume main\n"));
  watching.kill("SIGINT");
  await once(watching, "exit");
  const handoff = printed.slice(printed.indexOf("## a-card: pr"), printed.indexOf("claude --resume main\n"));
  assert.ok(handoff.startsWith(`## a-card: pr\n\n${SHOWN}\n`), JSON.stringify(handoff));
  assert.doesNotMatch(handoff, CONTROL);
});

test("what the watch lists, and its line on a merge, can't act on the terminal", async (t) => {
  const { checkout } = clonedRepo(t);
  const [waiting, merged] = ["A card", "Merged"].map((card) => makeWorktree(checkout, card).folder) as [string, string];
  saveRun({ ...newRun("A card", waiting), handoffs: [{ step: "plan", text: HIDES, next: null, needsHuman: true, session: "main", answers: [] }] });
  saveRun({ ...newRun("Merged", merged), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  fakeGh(t).set({ "card/merged": ghPull({ state: "MERGED", url: "https://gh.test/1\u001b[2K", headRefOid: git(merged, "rev-parse", "HEAD") }) });

  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  let printed = "";
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  await until("the watch lists the card", () => printed.includes("\nNeeds you:\n"));
  watching.kill("SIGINT");
  await once(watching, "exit");
  assert.ok(printed.includes(`\nNeeds you:\n- a-card: plan asks you: ${SHOWN}\n`), JSON.stringify(printed));
  assert.ok(printed.includes("\nmerged has merged, so its worktree and branch are gone: https://gh.test/1␛[2K\n"), JSON.stringify(printed));
  assert.doesNotMatch(printed, CONTROL);
});

/** Each row is something that others wrote and hive prints, what has it do so, where it goes, and how hive ends. `set` gives back the arguments. */
const OTHERS_WROTE: [what: string, set: (t: TestContext) => string[], to: "stdout" | "stderr", code: number][] = [
  [
    "what gh said when it failed",
    (t) => {
      fakeGhIssue(t, "", 1, HIDES);
      return ["run", FACTORY, "https://github.com/acme/api/issues/12"];
    },
    "stderr",
    1,
  ],
  [
    "the title of a sub-issue",
    (t) => {
      fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders", subIssues: [{ number: 13, title: HIDES }] }));
      return ["run", FACTORY, "https://github.com/acme/api/issues/12"];
    },
    "stderr",
    1,
  ],
  [
    "what a session said when it failed",
    (t) => {
      commands(t, { claude: `cat > /dev/null; printf '%s' '${HIDES}' >&2; exit 1` });
      return ["run", FACTORY, "A card"];
    },
    "stderr",
    1,
  ],
  [
    "the prompt of a gate",
    (t) => {
      const folder = copyOfDefault(t);
      swap(folder, "factory.yaml", "      to: build\n", `      gates: { approve: { prompt: ${JSON.stringify(HIDES)}, outputs: A yes. } }\n      to: build\n`);
      return ["show", folder];
    },
    "stdout",
    0,
  ],
  [
    "an error that hive doesn't expect",
    (t) => {
      const folder = path.join(copyOfDefault(t), HIDES);
      mkdirSync(folder);
      copyFileSync(path.join(FACTORY, "factory.yaml"), path.join(folder, "factory.yaml"));
      writeFileSync(path.join(folder, "workers"), ""); // It should be a folder. The error names its path.
      return ["show", folder];
    },
    "stderr",
    1,
  ],
];

for (const [what, set, to, code] of OTHERS_WROTE) {
  test(`${what} can't act on the terminal`, (t) => {
    const { checkout } = clonedRepo(t);
    const ended = hive(checkout, ...set(t));
    assert.equal(ended.status, code, ended.stderr);
    assert.ok(ended[to].includes(SHOWN), JSON.stringify(ended[to]));
    assert.doesNotMatch(ended.stdout + ended.stderr, CONTROL);
  });
}

/** Each row is a kind of line on what the agent does, an event with control characters that gives one, and how hive is to print it. */
const ACTS: [what: string, event: string, shown: string][] = [
  ["what the agent says", event("assistant", { type: "text", text: "Drop the table.\u001b[2K\rCafé, 👩‍💻, 日本語, مرحبا" }), "Drop the table.␛[2K␍Café, 👩‍💻, 日本語, مرحبا"],
  ["a tool it uses, cut to 100 characters", event("assistant", { type: "tool_use", name: "Bash", input: { command: `printf '\u001b[2K\r'${"a".repeat(200)}` } }), `Bash printf '␛[2K␍'${"a".repeat(80)}…`],
  ["a tool that failed, with the code that sets the clipboard", event("user", { type: "tool_result", is_error: true, content: "No such file\u001b]52;c;aGk=\u0007" }), "failed: No such file␛]52;c;aGk=␇"],
];

test("the lines on what the agent does can't act on the terminal, and are still dimmed", (t) => {
  setEnv(t, "FORCE_COLOR", "1"); // The output isn't a terminal here.
  fakeClaude(t, [ACTS.map(([, event]) => event).join("") + asks]);
  const { checkout } = clonedRepo(t);
  const { status, stdout, stderr } = hive(checkout, "run", FACTORY, "A card");
  assert.equal(status, 0, stderr);
  for (const [what, , shown] of ACTS) assert.ok(stdout.includes(`\n\u001b[2m  ${shown}\u001b[22m\n`), `${what}: ${JSON.stringify(stdout)}`);
  assert.doesNotMatch(stdout.replaceAll("\u001b[2m", "").replaceAll("\u001b[22m", ""), CONTROL);
});

/** A PATH that has claude and git, and no ps. */
function withoutPs(t: TestContext, claude: string): void {
  const git = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
  setEnv(t, "PATH", `${claude}${path.delimiter}${commands(t, { git: `exec "${git}" "$@"` })}`);
}

/** Each row is how ps does while a card is running, and what a second hive says then. */
const RUNNING: [what: string, spoil: (t: TestContext, claude: string) => void, says: RegExp][] = [
  ["works", () => {}, /is running already/],
  ["fails", breakPs, /^Couldn't tell whether this card is running, since ps failed: ps: no more processes\n$/],
  ["isn't found", withoutPs, /^Couldn't tell whether this card is running, since ps failed: .*ENOENT\n$/],
];

for (const [what, spoil, says] of RUNNING) {
  test(`a card that is running already can't be carried on by a second hive when ps ${what}`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    hive(checkout, "run", FACTORY, "A card");
    const free = lockRun(folder)!;
    const { PATH } = process.env;
    spoil(t, claude.folder);
    for (const args of [["answer", "yes"], ["resume"]]) {
      const { status, stderr } = hive(folder, ...args);
      assert.equal(status, 1);
      assert.match(stderr, says);
    }
    setEnv(t, "PATH", PATH);
    assert.deepEqual(readRun(folder)!.handoffs.map(({ answers }) => answers), [[]], "the answer isn't taken");
    free();
    assert.equal(hive(folder, "resume").status, 0);
    assert.equal(claude.calls().length, 1);
  });
}

/** Each row is when ps fails as a card starts, and what hive then can't note. */
const NOT_LOCKED: [when: string, spoil: (t: TestContext) => void, what: string][] = [
  ["before its worktree is made", breakPs, "is being started"],
  [
    "once its worktree is made",
    (t) => void commands(t, { ps: `if [ -e "$0.ran" ]; then echo "ps: no more processes" >&2; exit 1; fi\ntouch "$0.ran"\nPATH="${process.env.PATH}" exec ps "$@"` }),
    "is running",
  ],
];

for (const [when, spoil, what] of NOT_LOCKED) {
  test(`a card that can't be locked ${when} leaves nothing behind, so that it can be started again`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const { PATH } = process.env;
    spoil(t);
    const { status, stderr } = hive(checkout, "run", FACTORY, "A card");
    assert.deepEqual([status, stderr], [1, `Couldn't note that this card ${what}, since ps failed: ps: no more processes\n`]);
    assert.equal(existsSync(path.join(`${checkout}-worktrees`, "a-card")), false);
    assert.equal(git(checkout, "branch", "--list", "card/*"), "");
    assert.equal(claude.calls().length, 0);

    setEnv(t, "PATH", PATH);
    assert.equal(hive(checkout, "run", FACTORY, "A card").status, 0);
  });
}

test("a card whose start is cut off is listed with what clears it away, as starting it again says, and not while it is still being started", async (t) => {
  fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const [hook, began] = [path.join(checkout, ".git/hooks/post-checkout"), path.join(checkout, ".git/began")];
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\ntouch "${began}"\nexec sleep 1000\n`, { mode: 0o755 });
  const lists = async () => [await pass(newWatch(checkout)), cardsOf([checkout]).cards] as const;

  const starting = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("git runs the hook", () => existsSync(began));
  assert.deepEqual(await lists(), [[], []], "it is being started");
  const beside = hive(checkout, "run", FACTORY, "A card");
  assert.deepEqual([beside.status, beside.stderr], [1, "This card is being started already, in another terminal.\n"]);

  remember();
  process.kill(-starting.pid!, "SIGINT"); // As Ctrl-C in its terminal, which reaches git and the hook too.
  await once(starting, "exit");
  rmSync(hook);
  const [[status, ...others], [card, ...more]] = await lists();
  assert.deepEqual([others, more], [[], []]);
  assert.match(status!.text, /^its start was cut off, and it has no run\./);
  assert.deepEqual([card!.name, card!.status, card!.text, card!.clear], ["a-card", "Stuck", status!.text, status!.clear]);

  const again = hive(checkout, "run", FACTORY, "A card");
  const ways = status!.clear!.map((line) => `  ${line}\n`).join("");
  assert.deepEqual([again.status, again.stderr], [1, `This card has a worktree already, ${checkout}-worktrees/a-card, but ${status!.text}:\n${ways}`]);

  const cleared = spawnSync("sh", ["-ec", status!.clear!.join("\n")], { cwd: path.dirname(checkout), encoding: "utf8" });
  assert.equal(cleared.status, 0, cleared.stderr);
  assert.deepEqual(await lists(), [[], []]);
  const { status: code, stderr } = hive(checkout, "run", FACTORY, "A card");
  assert.equal(code, 0, stderr);
});

test("when hive is killed, its agent goes on alone, and no second one starts beside it", async (t) => {
  const claude = fakeClaude(t, [asks]);
  const agent = path.join(claude.folder, "agent");
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\necho $$ >> "${agent}"\nexec sleep 20\n`);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore" });
  const noted = () => existsSync(agent) && existsSync(git(folder, "rev-parse", "--path-format=absolute", "--git-path", "hive-agent.lock"));
  await until("the agent is noted", noted);
  remember();
  running.kill("SIGKILL");
  await once(running, "exit");

  const pid = readFileSync(agent, "utf8").trim();
  for (const command of ["resume", "stop"]) {
    const { status, stderr } = hive(folder, command);
    assert.equal(status, 1);
    assert.ok(stderr.endsWith(`Wait until it ends, or stop it with:\n  kill ${pid}\n`), stderr);
  }
  assert.equal(readFileSync(agent, "utf8").trim(), pid, "no other agent started");

  process.kill(Number(pid));
  await until("the agent has ended", () => agentLeftIn(folder) === null);
  assert.notEqual(lockRun(folder), null);
});

interface Interrupted {
  /** What the run waits for when hive stop interrupts it. */
  at: string;
  /** The words of that git command, or none when it is claude. */
  git?: string;
  /** Whether claude has been told what to do by then. */
  began: boolean;
  /** What the log has of the step. */
  log: string[];
  /** The command that goes on with the run. */
  goOn: string[];
}
const INTERRUPTED: Interrupted[] = [
  { at: "claude", began: true, log: ["started"], goOn: ["resume"] },
  { at: "claude", began: true, log: ["started"], goOn: ["answer", "Do it differently"] },
  { at: "the git that asks GitHub for hive.yaml", git: "ls-remote", began: false, log: ["started"], goOn: ["resume"] },
  { at: "the git that looks for an origin, which takes a failure for none", git: "remote get-url origin", began: false, log: ["started"], goOn: ["resume"] },
  { at: "the git that finds the log as the step starts", git: "--git-common-dir", began: false, log: [], goOn: ["resume"] },
  { at: "the git that finds where to save the hand-off", git: "--git-path hive-run.json", began: true, log: ["started", "needs-human"], goOn: ["resume"] },
];
for (const { at, git: words, began, log, goOn } of INTERRUPTED) {
  test(`hive stop ends a run that waits for ${at}, and hive ${goOn[0]} runs its step again`, async (t) => {
    const { PATH } = process.env;
    const claude = fakeClaude(t, [asks]);
    const [started, ended, told, says] = ["started", "ended", "told", "says"].map((name) => path.join(claude.folder, name)) as [string, string, string, string];
    writeFileSync(says, asks);
    // In the run with HOLD, it goes on until it is interrupted, and takes a moment over it.
    const hold = `trap 'sleep 0.5; touch "${ended}"; exit 1' INT; touch "${started}"; while :; do sleep 0.1; done`;
    writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ncat > "${told}"\n[ -n "$HOLD" ] || exit 1\n${words === undefined ? hold : `cat "${says}"`}\n`);
    const isIt = `[ -n "$HOLD" ] && [ ! -e "${ended}" ] && [ ${began ? "" : "! "}-e "${told}" ]`; // The same git command may run before claude too.
    const heldGit = words === undefined ? "" : `case "$* $(pwd)" in *"${words}"*-worktrees/*) if ${isIt}; then ${hold}; fi ;; esac`;
    writeFileSync(path.join(claude.folder, "git"), `#!/bin/sh\n${heldGit}\nPATH="${PATH}" exec git "$@"\n`, { mode: 0o755 });
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");

    // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
    const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, env: { ...process.env, HOLD: "yes" }, stdio: ["ignore", "ignore", "pipe"], detached: true });
    let printed = "";
    running.stderr.on("data", (text) => (printed += text));
    await until(`it waits for ${at}`, () => existsSync(started));
    remember();
    const closed = once(running, "close", { signal: AbortSignal.timeout(10_000) });
    closed.catch(() => {}); // What fails before it is awaited is what there is to say.
    // It isn't waited for with hive(), which would keep this process from seeing that the run has ended, and ps lists the run until then.
    const { stdout } = await promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
    const ways = `  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
    assert.match(stdout, /^The card has stopped\./);
    assert.ok(stdout.endsWith(`:\n${ways}`), stdout);
    assert.ok(existsSync(ended), `it waited for ${at} to end`);
    assert.equal(isLocked(folder), false);

    const [code] = await closed;
    assert.equal(code, 130);
    assert.ok(printed.endsWith(`Stopped before plan was done. To run it again, as it was or with what to do differently:\n  cd "${folder}"\n${ways}`), printed);
    assert.deepEqual(readRun(folder)!.handoffs, []);
    assert.deepEqual(readLog(path.join(checkout, ".git/hive-log.jsonl")).map(({ step, event }) => [step, event]), log.map((event) => ["plan", event]));
    assert.equal(existsSync(told), began, "no claude starts after the interrupt");
    assert.equal(holdOf(folder).isOn(), true, "no watch is to run it either");
    const [card] = cardsOf([folder]).cards;
    assert.deepEqual([card!.status, card!.text, card!.resume !== null, card!.stop], ["Stuck", "stopped before plan was done", true, null]);

    rmSync(told, { force: true });
    assert.match(hive(folder, ...goOn).stdout, /^Running plan,/);
    assert.equal(holdOf(folder).isOn(), false);
    assert.ok(readFileSync(told, "utf8").includes(goOn[1] ?? "A card"));
  });
}

/** A claude that is at work until `finish`, and then asks, or gives the next of `outputs`. It notes the marks of a chat that it has in its environment, and when it is interrupted. One in a folder that doesn't end in `at` answers at once. */
function workingClaude(t: TestContext, outputs = [asks], at = "") {
  const claude = fakeClaude(t, outputs);
  const [answers, go, started, ended] = ["answers", "go", "started", "ended"].map((name) => path.join(claude.folder, name)) as [string, string, string, string];
  renameSync(path.join(claude.folder, "claude"), answers);
  // It ends too once the test has, which takes the folder away.
  const script = `case "$(pwd -P)" in *"${at}") ;; *) exec "${answers}" "$@" ;; esac\ntrap 'sleep 0.5; touch "${ended}"; exit 1' INT\necho "\${HIVE_CHAT-unset} \${HIVE_OUTPUT-unset}" > "${started}"\nwhile [ -d "${claude.folder}" ] && [ ! -e "${go}" ]; do sleep 0.05; done\nexec "${answers}" "$@"`;
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { started, ended, finish: () => writeFileSync(go, "") };
}

/** The lines that the log has on the steps of the card called `name`. */
const logOf = (checkout: string, name: string) => readLog(path.join(checkout, ".git/hive-log.jsonl")).filter(({ card }) => card === name);

/** Each row is a signal that ends hive, and whether its agent gets it too, or only from hive. */
const KILLED: [how: string, signal: "SIGTERM" | "SIGHUP", both: boolean][] = [
  ["by kill", "SIGTERM", false],
  ["by a SIGHUP of its own", "SIGHUP", false],
  ["with its agent, as when its terminal is closed", "SIGHUP", true],
];
for (const [how, signal, both] of KILLED) {
  test(`a hive that is killed ${how} says so, its agent ends, and hive resume runs the step again`, async (t) => {
    const { started, finish } = workingClaude(t);
    fakeGh(t);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    const running = spawn(process.execPath, [CLI, "run", FACTORY, "A card"], { cwd: checkout, stdio: "ignore", detached: true });
    await until("the agent is at work", () => existsSync(started));
    remember();
    const exited = once(running, "exit", { signal: AbortSignal.timeout(10_000) });
    process.kill(both ? -running.pid! : running.pid!, signal);
    assert.deepEqual(await exited, [null, signal]);
    await until("the agent has ended", () => !isLocked(folder));

    const logged = logOf(checkout, "a-card");
    assert.deepEqual(logged.map(({ step, event }) => [step, event]), [["plan", "started"], ["plan", "killed"]]);
    assert.equal(typeof logged[1]!.seconds, "number");
    const stands = async () => {
      const [card] = cardsOf([checkout]).cards;
      const [status] = await pass(newWatch(checkout));
      return [card!.status, card!.text, card!.resume !== null, status!.text, status!.needsYou, status!.resume];
    };
    assert.deepEqual(await stands(), ["Stuck", "hive was killed during plan", true, "hive was killed during plan", true, true]);

    finish();
    assert.match(hive(folder, "resume").stdout, /^Running plan,[^]*\nplan needs you\./);
    assert.deepEqual(await stands(), ["Asking", "plan asks: Text or a number?", false, "plan asks you: Text or a number?", true, true]);
  });
}

test("the steps that a watch was running go on when it is killed, and the next one goes on from there", async (t) => {
  const { finish } = workingClaude(t);
  fakeGh(t).set({ "card/one": ghPull({ mergeable: "CONFLICTING" }), "card/two": ghPull({ mergeable: "CONFLICTING", url: "https://gh.test/2" }) });
  const { checkout } = clonedRepo(t);
  const folders = ["One", "Two"].map((card) => {
    const { folder } = makeWorktree(checkout, card);
    saveRun({ ...newRun(card, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    return folder;
  });
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: "ignore", detached: true });
  await until("both agents are at work", () => folders.every((folder) => agentIn(folder) !== null));
  remember();
  const exited = once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  watching.kill("SIGTERM");
  assert.deepEqual(await exited, [null, "SIGTERM"]);
  assert.deepEqual(cardsOf([checkout]).cards.map(({ status }) => status), ["Working", "Working"]);

  const next = newWatch(checkout);
  for (const { text } of await pass(next)) assert.match(text, /^pr is running/);
  finish();
  await Promise.all(next.working.values());
  for (const folder of folders) assert.equal(readRun(folder)!.handoffs.at(-1)!.text, "Text or a number?");
  for (const name of ["one", "two"]) assert.deepEqual(logOf(checkout, name).map(({ step, event }) => [step, event]), [["pr", "started"], ["pr", "needs-human"]]);
});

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

const STOP = path.join(import.meta.dirname, "../herdr/mods/hive/stop.ts");

/** Each row is a way to stop a card that a chat started, given its folder and the process that the Dashboard has for it. */
const CHAT_STOPS: [how: string, stop: (folder: string, pid: number) => { status: number | null; stderr: string }][] = [
  ["hive stop", (folder) => hive(folder, "stop")],
  ["the panel's script for Stop, given the card's process", (_, pid) => spawnSync(process.execPath, [STOP, String(pid)], { encoding: "utf8" })],
];
for (const [how, stop] of CHAT_STOPS) {
  test(`${how} stops a card that a chat started, and its agent`, async (t) => {
    const { started, ended } = workingClaude(t);
    const { checkout } = clonedRepo(t);
    const folder = path.join(`${checkout}-worktrees`, "a-card");
    const { printed } = await fromChat(checkout, "run", FACTORY, "A card");
    remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${printed}`));
    await until("the agent is at work", () => existsSync(started));

    remember();
    const { status, stderr } = stop(folder, cardsOf([checkout]).cards[0]!.pid!);
    assert.equal(status, 0, stderr);
    await until("the hive and its agent have ended", () => !isLocked(folder));
    assert.ok(existsSync(ended), "the agent was interrupted");
    assert.deepEqual(readRun(folder)!.handoffs, []);
    assert.match(readFileSync(outputOf(folder), "utf8"), /\nStopped before plan was done\./);
  });
}

/** Each row is where hive stop is refused, with why. */
const UNSTOPPABLE: [where: string, folderOf: (checkout: string) => string, says: RegExp][] = [
  ["a checkout with no run", (checkout) => checkout, /^This checkout has no run\. /],
  [
    "the worktree of a card that isn't running",
    (checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      saveRun(newRun("A card", folder));
      return folder;
    },
    /^This card isn't running, so there is nothing to stop\.\n$/,
  ],
  [
    "the worktree of a card that asks you something",
    (checkout) => {
      const { folder } = makeWorktree(checkout, "A card");
      saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "Which one?", next: null, needsHuman: true, session: "main", answers: [] }] });
      return folder;
    },
    /^This card isn't running, so there is nothing to stop\.\n$/,
  ],
];
for (const [where, folderOf, says] of UNSTOPPABLE) {
  test(`hive stop is refused in ${where}`, (t) => {
    const { status, stderr } = hive(folderOf(clonedRepo(t).checkout), "stop");
    assert.equal(status, 1);
    assert.match(stderr, says);
  });
}

/** A card that has been through all its steps, with what GitHub says of its pull request. */
function ended(t: TestContext, pull: object | string) {
  const claude = fakeClaude(t, [asks]);
  const gh = fakeGh(t);
  gh.set({ "card/a-card": pull });
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  return { checkout, folder, calls: claude.calls, merges: () => gh.merges().map(({ asked }) => asked) };
}

const AUTO_MERGE = { autoMergeRequest: { mergeMethod: "SQUASH" } };
const TURN_OFF = "https://gh.test/1 --disable-auto";
const HELD = `The card is held. No hive watch sends it back to a step or has GitHub merge it until you go on with it:\n  node ${CLI} resume\n`;

/** Each row is how the pull request of a card at its end stands as hive stop holds the card, what GitHub is asked to do, and why it may still merge it, if it may. */
const HOLDS: [what: string, pull: object | string, onBranch: boolean, asked: string[], why: string | null][] = [
  ["waits for you to merge it", ghPull(), true, [], null],
  ["has auto-merge on", ghPull(AUTO_MERGE), true, [TURN_OFF], null],
  ["has auto-merge on that can't be turned off", ghPull({ ...AUTO_MERGE, refuses: "HTTP 502" }), true, [TURN_OFF], "auto-merge couldn't be turned off: HTTP 502"],
  ["can't be asked about", "error connecting to api.github.com", true, [], "GitHub couldn't be asked about its pull request: error connecting to api.github.com"],
  ["can't be found, as its worktree is on no branch", ghPull(AUTO_MERGE), false, [], "its worktree is on no branch, and needs to go back to card/a-card"],
];
for (const [what, pull, onBranch, asked, why] of HOLDS) {
  test(`hive stop holds a card whose pull request ${what}, until hive resume`, (t) => {
    const { folder, calls, merges } = ended(t, pull);
    if (!onBranch) git(folder, "checkout", "--quiet", "--detach");
    const { status, stdout, stderr } = hive(folder, "stop");
    assert.equal(stdout, HELD);
    assert.equal(stderr, why === null ? "" : `GitHub may still merge its pull request by itself, since ${why}\nOnce that is put right, run this again:\n  node ${CLI} stop\n`);
    assert.equal(status, why === null ? 0 : 1);
    assert.equal(holdOf(folder).isOn(), true);
    assert.deepEqual(merges(), asked);

    assert.match(hive(folder, "resume").stdout, /^\S*The run ended after pr\./);
    assert.equal(holdOf(folder).isOn(), false);
    assert.equal(calls().length, 0);
  });
}

test("hive stop holds a card at its end that the watch has for a moment, once the watch lets go of it", async (t) => {
  const { checkout, folder, merges } = ended(t, ghPull(AUTO_MERGE));
  // These tests stand in for the watch, which has the card's run and no agent.
  t.after(lockWatch(checkout)!);
  const free = lockRun(folder)!;
  const stopping = promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
  stopping.catch(() => {}); // What fails before it is awaited is what there is to say.
  await until("it has begun to stop the card", holdOf(folder).isOn);
  free();
  assert.deepEqual(await stopping, { stdout: HELD, stderr: "" });
  assert.deepEqual(merges(), [TURN_OFF]);
});

test("hive with no command lists hive stop", () => {
  const { status, stderr } = hive(import.meta.dirname);
  assert.equal(status, 2);
  assert.match(stderr, /\n  hive stop +\S/);
});

test("the watch lists every card, those that need you first, and goes on when the folder it was started in goes", async (t) => {
  fakeClaude(t, [asks]);
  const gh = fakeGh(t);
  gh.tell([{ number: 12, title: "Three" }]);
  setEnv(t, "LINEAR_API_KEY", undefined);
  const { checkout, commitToOrigin } = clonedRepo(t);
  const [one, three, four] = ["one", "three", "four"].map((name) => path.join(`${checkout}-worktrees`, name)) as [string, string, string];
  for (const card of ["One", "Two", "Three", "Four", "Zero"]) hive(checkout, "run", FACTORY, card);
  const zero = path.join(`${checkout}-worktrees`, "zero");
  saveRun({ ...readRun(zero)!, handoffs: [{ step: "plan", text: "No.", next: null, session: "main", answers: [] }] });
  saveRun({ ...readRun(three)!, card: "#12 Three\n\nLink: https://github.com/acme/api/issues/12" });
  saveRun({ ...readRun(four)!, card: "LAB-4 Four\n\nLink: https://linear.app/acme/issue/LAB-4" });
  const { folder: cut } = makeWorktree(checkout, "Zz"); // As one whose start was cut off.
  commitToOrigin();
  const free = lockRun(one)!;
  gh.set({
    "card/two": ghPull({ state: "MERGED", createdAt: "2025-12-13T10:00:00Z" }), // By an earlier card of the same name.
    "card/three": ghPull({ state: "MERGED", headRefOid: git(three, "rev-parse", "HEAD") }),
    "card/four": ghPull({ state: "MERGED", headRefOid: git(four, "rev-parse", "HEAD") }),
  });

  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: three, stdio: ["ignore", "pipe", "inherit"] });
  let printed = "";
  for await (const text of watching.stdout) {
    printed += text;
    if (printed.includes("In hand:\n- one")) break;
  }
  free();
  assert.match(printed, /\nthree has merged, so its worktree and branch are gone, and #12 is closed: https:\/\/gh\.test\/1\n/);
  assert.match(printed, /\nfour has merged, so its worktree and branch are gone: https:\/\/gh\.test\/1\nhive couldn't close LAB-4, so close it yourself: https:\/\/linear\.app\/acme\/issue\/LAB-4\nLINEAR_API_KEY isn't set[^]*\nhive started nothing that LAB-4 blocks\. Once it is closed, start that with hive run\.\n/);
  assert.ok(printed.includes(`\n${checkout} has the latest main.\n`), printed);
  const two = `- two: plan asks you: Text or a number?\n  cd "${checkout}-worktrees/two"\n  node ${CLI} resume\n`;
  assert.match(printed.slice(printed.indexOf("Needs you:")), /^Needs you:\n- two: [^]*\nIn hand:\n- one: plan is running, since \d\d:\d\d\n$/);
  const failed = `- zero: plan failed: No.\n  cd "${zero}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\n`;
  const unstarted = `- zz: its start was cut off, and it has no run. Clear it away to start the card again\n  cd "${checkout}"\n  git worktree remove --force --force "${cut}"\n  git branch -D card/zz\n`;
  assert.ok(printed.includes(`Needs you:\n${two}${failed}${unstarted}In hand:`), printed);
  assert.equal(existsSync(three), false);
});

const STOPS: [how: string, stop: (pid: number) => void][] = [
  ["Ctrl-C in its terminal", (pid) => process.kill(-pid, "SIGINT")], // It reaches the session and that git too.
  ["the panel's Stop, which is given only its pid", (pid) => assert.equal(spawnSync(process.execPath, [STOP, String(pid)]).status, 0)],
];
for (const [how, stop] of STOPS) test(`a watch that is stopped by ${how} waits for its sessions to end, so that the next one never runs a second beside them`, async (t) => {
  const { PATH } = process.env;
  const claude = fakeClaude(t, [asks]);
  const [started, ended] = [path.join(claude.folder, "started"), path.join(claude.folder, "ended")];
  // This claude goes on until it is stopped, and takes a moment over it.
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ntrap 'sleep 0.5; touch "${ended}"; exit 1' INT\ntouch "${started}"\nwhile :; do sleep 0.1; done\n`);
  // The watch's git is slow, so that it is always in the middle of one when it is stopped.
  writeFileSync(path.join(claude.folder, "git"), `#!/bin/sh\nif [ -n "$SLOW_GIT" ]; then sleep 0.1; fi\nPATH="${PATH}" exec git "$@"\n`, { mode: 0o755 });
  // It is still asking the other machine how it stands then, too.
  writeFileSync(path.join(claude.folder, "ssh"), "#!/bin/sh\ntrap 'exit 255' INT\nwhile :; do sleep 0.1; done\n", { mode: 0o755 });
  setEnv(t, "HIVE_TESTS_ON", "mini");
  fakeGh(t).set({ "card/a-card": ghPull({ mergeable: "CONFLICTING" }) });
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });

  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, env: { ...process.env, SLOW_GIT: "yes" }, stdio: ["ignore", "pipe", "ignore"], detached: true });
  let printed = "";
  watching.stdout.on("data", (text) => (printed += text));
  await until("the session runs", () => existsSync(started));
  remember();
  stop(watching.pid!);
  // A stop that misses the session leaves the watch waiting for it, so this fails in time.
  const [code] = await once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
  assert.ok(existsSync(ended));
  assert.equal(code, 130);
  assert.doesNotMatch(printed, /went wrong|Couldn't/, "stopping it is no fault to tell of");
  assert.equal(isLocked(folder), false);
  // Nothing of the machine, since it was only the stop that ended the ssh that asked it.
  assert.deepEqual(didOf(checkout), ["repo: The watch started", "a-card: Sent back to pr, since #1 conflicts with main", "repo: The watch stopped"]);
  assert.equal(readLook(checkout), null, "a look that was cut short doesn't count");
  assert.ok(Date.parse(readDid(checkout).at(-1)!.time) >= Math.floor(statSync(ended).mtimeMs), "it has stopped once its sessions have");
});

test("hive stop ends one card that the watch is running, and no watch runs it again until hive resume", async (t) => {
  const claude = fakeClaude(t, [asks]);
  const claudeFile = path.join(claude.folder, "claude");
  const answers = readFileSync(claudeFile, "utf8");
  // This claude goes on until it is interrupted, and takes a moment over it. It notes which card it is at.
  const noted = (what: string) => `echo >> "${claude.folder}/$(basename "$PWD").${what}"`;
  writeFileSync(claudeFile, `#!/bin/sh\ntrap 'sleep 0.5; ${noted("ended")}; exit 1' INT\n${noted("started")}\nwhile :; do sleep 0.1; done\n`);
  const times = (card: string, what: "started" | "ended") => {
    const file = path.join(claude.folder, `${card}.${what}`);
    return existsSync(file) ? readFileSync(file, "utf8").length : 0;
  };
  fakeGh(t).set({ "card/one": ghPull({ mergeable: "CONFLICTING" }), "card/two": ghPull({ mergeable: "CONFLICTING", url: "https://gh.test/2" }) });
  const { checkout } = clonedRepo(t);
  const [one] = ["One", "Two"].map((card) => {
    const { folder } = makeWorktree(checkout, card);
    saveRun({ ...newRun(card, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    return folder;
  }) as [string, string];
  const watch = () => {
    // It has a process group of its own, as in a terminal, so that an interrupt of the whole group would end both cards.
    const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "ignore"], detached: true });
    let printed = "";
    watching.stdout.on("data", (text) => (printed += text));
    const stop = async () => {
      remember();
      const exited = once(watching, "exit", { signal: AbortSignal.timeout(10_000) });
      process.kill(-watching.pid!, "SIGINT");
      await exited;
    };
    return { watching, stop, printed: () => printed };
  };
  const held = `\nNeeds you:\n- one: stopped by you before pr was done, https://gh.test/1\n  cd "${one}"\n  node ${CLI} resume\n  node ${CLI} answer "<what to change>"\nIn hand:\n- two: pr is running, `;

  const first = watch();
  await until("both sessions run", () => times("one", "started") === 1 && times("two", "started") === 1);
  remember();
  const { status, stdout, stderr } = hive(one, "stop");
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^The card has stopped\./);
  assert.deepEqual([times("one", "ended"), isLocked(one)], [1, false]);
  await until("the watch lists it as stopped", () => first.printed().includes(held));
  assert.deepEqual([times("two", "ended"), first.watching.exitCode], [0, null], "the other card and the watch go on");
  await first.stop();

  const second = watch();
  await until("the next watch lists it as stopped too", () => second.printed().includes(held));
  await until("the other card runs again", () => times("two", "started") === 2);
  await second.stop();
  assert.equal(times("one", "started"), 1, "no watch ran it again");
  const logged = readLog(path.join(checkout, ".git/hive-log.jsonl")).filter(({ card }) => card === "one");
  assert.deepEqual(logged.map(({ step, event }) => [step, event]), [["pr", "started"]], "it was stopped, and didn't crash");

  writeFileSync(claudeFile, answers);
  assert.match(hive(one, "resume").stdout, /^Running pr,[^]*\npr needs you\./);
  assert.equal(holdOf(one).isOn(), false);
});

test("hive stop says so when the watch clears the card away meanwhile", async (t) => {
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  saveRun(newRun("A card", folder));
  // These tests stand in for the watch, which has the card's run and no agent.
  t.after(lockWatch(checkout)!);
  t.after(lockRun(folder)!);
  const { isOn } = holdOf(folder);
  const stopping = promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder });
  stopping.catch(() => {}); // What fails before it is awaited is what there is to say.
  await until("it has begun to stop the card", isOn);
  git(checkout, "worktree", "remove", "--force", folder);
  await assert.rejects(stopping, { code: 1, stderr: "This card's worktree has gone meanwhile, as when its pull request has merged, so there is nothing left to stop.\n" });
});

/** Starts the watch of the hive that is in `checkout`, over that same repo. `printed` is all that it has printed so far, and `complained` what went to its stderr. */
function watchItself(checkout: string) {
  const watching = spawn(process.execPath, [path.join(checkout, "src/cli.ts"), "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let [printed, complained] = ["", ""];
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  watching.stderr.setEncoding("utf8").on("data", (text) => (complained += text));
  /** The exit code, once it has ended and all it printed is here. */
  const ended = async () => (await once(watching, "close", { signal: AbortSignal.timeout(10_000) }))[0] as number | null;
  return { pid: watching.pid!, printed: () => printed, complained: () => complained, ended };
}

const STARTS = "Watching every card of ";

test("a watch over hive's own repo starts itself again when a merge changes hive, and reads what only the new code can", async (t) => {
  fakeGh(t).set({ "card/a-card": ghPull() });
  const { checkout, commitToOrigin } = clonedHive(t);
  const { folder } = makeWorktree(checkout, "A card");
  const factory = path.join(checkout, "factories/default");
  saveRun({ ...newRun("A card", folder), factory, handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  const [schema, spec] = ["schemas/ofs-0.1/factory.schema.json", "factories/default/factory.yaml"];
  commitToOrigin(schema, readFileSync(path.join(checkout, schema), "utf8").replace('"properties": {', '"properties": { "color": {},'));
  commitToOrigin(spec, `color: blue\n${readFileSync(path.join(checkout, spec), "utf8")}`);

  const { pid, printed, ended } = watchItself(checkout);
  const again = () => printed().split(STARTS)[2] ?? "";
  await until("the watch has started again and looked at the card", () => again().includes("- a-card: "));
  assert.match(again(), /\n- a-card: ready to merge, /);
  assert.ok(printed().includes("\nhive itself has changed, so the watch starts again.\n"), printed());
  assert.equal(watchOf(checkout)?.pid, pid);
  assert.deepEqual(didOf(checkout), ["The watch started", "Has the latest main", "hive itself has changed, so the watch starts again", "The watch stopped", "The watch started"].map((text) => `repo: ${text}`));
  remember();
  process.kill(pid, "SIGINT");
  assert.equal(await ended(), 130);
});

/**
 * A watch over hive's own repo that has started itself again, since a merge has
 * changed hive, with the session of a-card, the first of `cards`, at work since
 * before that. The pull request of any other comes to conflict by that merge. A
 * session goes on until `finish` is given its card's name, and takes a moment to
 * end when it is interrupted. `times` is how many of a card's have started or
 * were interrupted.
 */
async function startedAgain(t: TestContext, ...cards: string[]) {
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "Fixed.", next: END })]);
  const answers = path.join(claude.folder, "answers");
  renameSync(path.join(claude.folder, "claude"), answers);
  const of = `${claude.folder}/$(basename "$PWD")`;
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ntrap 'sleep 0.5; echo >> "${of}.ended"; exit 1' INT\necho >> "${of}.started"\nwhile [ -d "${claude.folder}" ] && [ ! -e "${of}.done" ]; do sleep 0.1; done\nexec "${answers}" "$@"\n`, { mode: 0o755 });
  const times = (card: string, what: "started" | "ended") => {
    const file = path.join(claude.folder, `${card}.${what}`);
    return existsSync(file) ? readFileSync(file, "utf8").length : 0;
  };
  const { checkout, commitToOrigin } = clonedHive(t);
  const made = cards.map((card) => makeWorktree(checkout, card));
  for (const [i, { folder }] of made.entries()) saveRun({ ...newRun(cards[i]!, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  const [before, after] = [1, made.length].map((conflicts) => {
    fakeGh(t).set(Object.fromEntries(made.map(({ branch }, i) => [branch, ghPull({ url: `https://gh.test/${i + 1}`, ...(i < conflicts && { mergeable: "CONFLICTING" }) })])));
    return process.env.PATH;
  });
  commands(t, { gh: `PATH="${before}"\n[ ! -e "${checkout}/src/new.ts" ] || PATH="${after}"\nexec gh "$@"` });
  commitToOrigin("src/new.ts", "");
  const watching = watchItself(checkout);
  await until("the watch has started again", () => didOf(checkout).filter((did) => did === "repo: The watch started").length === 2);
  await until("the first session is at work", () => times("a-card", "started") === 1);
  return { ...watching, checkout, times, folders: made.map(({ folder }) => folder), finish: (name: string) => writeFileSync(path.join(claude.folder, `${name}.done`), "") };
}

/** What the watch of startedAgain has done by the time that it has started again. */
const AGAIN = ["The watch started", "Sent back to pr, since #1 conflicts with main", "Has the latest main", "hive itself has changed, so the watch starts again", "The watch stopped", "The watch started"].map((text) => `${text.startsWith("Sent") ? "a-card" : "repo"}: ${text}`);

test("a watch whose own code has changed starts again at once, and its session runs on until the new one tells what it said", async (t) => {
  const { pid, checkout, folders, finish, times, printed, ended } = await startedAgain(t, "A card");
  assert.deepEqual(didOf(checkout), AGAIN);
  assert.equal(watchOf(checkout)!.pid, pid);
  await until("the new watch lists the card", () => printed().split(STARTS)[2]!.includes("\nIn hand:\n- a-card: pr is running, "));
  assert.ok(isLocked(folders[0]!), "the session is still at work");
  assert.equal(printed().split("\nhive itself has changed, so the watch starts again.\n").length, 2);
  assert.doesNotMatch(printed(), /restarting|waits for .*to start again/);

  finish("a-card");
  await until("the new watch lists the card as it stands then", () => printed().includes("\n- a-card: its pull request still conflicts with main"));
  assert.deepEqual(didOf(checkout), [...AGAIN, "a-card: pr is done"]);
  assert.equal(printed().split("## a-card: pr\n\nFixed.\n").length, 2, "what the session said is printed once");
  assert.equal(times("a-card", "started"), 1, "no second session started beside it");
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

test("a card that comes to conflict as hive changes is sent back at once, however long another card's session runs", async (t) => {
  const { pid, checkout, folders, times, printed, ended } = await startedAgain(t, "A card", "Other");
  await until("the other card's session runs", () => times("other", "started") === 1);
  assert.ok(didOf(checkout).slice(AGAIN.length).includes("other: Sent back to pr, since #2 conflicts with main"), "the new watch did it");
  assert.ok(printed().split("\nIn hand:\n").length - 1 <= 2, "in its first look, after the one of the watch before");
  assert.deepEqual([times("a-card", "started"), times("a-card", "ended"), isLocked(folders[0]!)], [1, 0, true]);
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

for (const [how, stop] of STOPS) {
  test(`a watch that has started itself again and is stopped by ${how} stops the sessions from before that too, and none that hive resume runs`, async (t) => {
    const { pid, checkout, folders, times, ended } = await startedAgain(t, "A card", "Other");
    const { folder: mine } = makeWorktree(checkout, "Mine");
    saveRun(newRun("Mine", mine));
    spawn(process.execPath, [CLI, "resume"], { cwd: mine, stdio: "ignore", detached: true });
    await until("all three sessions run", () => ["a-card", "other", "mine"].every((card) => times(card, "started") === 1));
    remember();
    stop(pid);
    assert.equal(await ended(), 130);
    assert.deepEqual(["a-card", "other", "mine"].map((card) => [times(card, "started"), times(card, "ended")]), [[1, 1], [1, 1], [1, 0]]);
    assert.deepEqual([...folders, mine].map(isLocked), [false, false, true]);
    assert.equal(didOf(checkout).at(-1), "repo: The watch stopped");
    assert.equal(watchOf(checkout), null);
  });
}

/** Each row is what a watch is at when Ctrl-C comes, before it has begun to follow its card: the command that it waits for, by its name and some of its words, and which of those it is. */
const CUT_SHORT: [at: string, command: "git" | "ps", words: string, nth: number][] = [
  ["finds the repo that it is in", "git", "--show-toplevel", 1],
  ["notes that it is the repo's watch", "ps", "-p", 1],
  ["lists the cards in its first look", "git", "worktree list", 2],
  ["reads the card's run in its first look", "git", "--git-path hive-run.json", 1],
  ["reads what the watch before it noted of the card", "git", "--git-path hive-run.json", 2],
  ["asks whether the card's own hive still runs", "ps", "-p", 2],
];
for (const [at, command, words, nth] of CUT_SHORT) {
  test(`a watch that is stopped just as it ${at} still stops the session that the watch before it left running`, async (t) => {
    const { started, ended } = workingClaude(t);
    fakeGh(t).set({ "card/a-card": ghPull({ mergeable: "CONFLICTING" }) });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    const first = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: "ignore", detached: true });
    await until("the session is at work", () => existsSync(started));
    remember();
    first.kill("SIGKILL");
    await once(first, "exit");
    assert.ok(isLocked(folder), "the session goes on");

    // Only the next watch has this one on its PATH. It interrupts the whole process group, itself too, as Ctrl-C in a terminal does.
    const bin = path.join(path.dirname(checkout), "bin");
    mkdirSync(bin);
    const cut = `case "$*" in *"${words}"*) echo >> "$0.calls"; [ $(wc -l < "$0.calls") -ne ${nth} ] || kill -INT 0 ;; esac`;
    writeFileSync(path.join(bin, command), `#!/bin/sh\n${cut}\nPATH="${process.env.PATH}" exec ${command} "$@"\n`, { mode: 0o755 });
    const next = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` }, stdio: "ignore", detached: true });
    const exited = await once(next, "exit", { signal: AbortSignal.timeout(10_000) });
    assert.deepEqual([existsSync(ended), isLocked(folder)], [true, false], "the session has been stopped");
    assert.deepEqual(exited, [130, null]);
    assert.equal(didOf(checkout).at(-1), "repo: The watch stopped");
  });
}

test("a watch that can't start again, since the new hive is broken, ends with the reason and leaves no lock", async (t) => {
  fakeGh(t);
  const { checkout, commitToOrigin } = clonedHive(t);
  commitToOrigin("src/cli.ts", "const = 1;\n");
  const { complained, ended } = watchItself(checkout);
  assert.notEqual(await ended(), 0);
  assert.match(complained(), /SyntaxError/);
  assert.equal(watchOf(checkout), null);
  assert.equal(existsSync(path.join(checkout, ".git/hive-watch.lock")), false);
});

test("a second watch on the same repo says that one is running already, until that one stops", async (t) => {
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  await once(watching.stdout, "data");
  assert.equal(watchOf(checkout)?.pid, watching.pid);

  const { status, stdout, stderr } = hive(folder, "watch");
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.equal(stderr, `A hive watch is running already for ${checkout}, and one sees to every card. To run it here instead, stop that one first.\n`);

  watching.kill("SIGINT");
  await once(watching, "exit");
  assert.equal(watchOf(checkout), null);
  assert.equal(existsSync(path.join(checkout, ".git/hive-watch.lock")), false);
});

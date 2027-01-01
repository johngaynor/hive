// Starts hive: show, mcp, secret, run, answer, resume, take, stop, follow, design, bench, test
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { fileOf, git } from "../src/git/git.ts";
import { fromOfCase } from "../src/card/card.ts";
import type { Event } from "../src/card/events.ts";
import type { Entry } from "../src/card/log.ts";
import { readRun, saveRun } from "../src/card/run-file.ts";
import { expanded } from "../src/factory/expand.ts";
import { readFactory } from "../src/factory/factory.ts";
import { readImports } from "../src/factory/imports.ts";
import { worktreesOf } from "../src/git/worktree.ts";
import type { TrialLine } from "../src/bench/record.ts";
import { SUITE, asLines, benchRepo, printedIn, trialOf, writeSuite } from "./bench/suite-shared.ts";
import { DEFAULT, KEY, TAKES_AREAS, allIn, answered, clonedRepo, commands, copyOfFactory, copyOfFactoryWithNoModels, event, fakeClaude, fakeGhIssue, fakeGhIssues, flatten, ghIssue, inSpace, linearIssue, linkSecondRepo, modeOf, ownDefault, ownSpaceFolder, setEnv, standInForLinear, swap, until, whyRefused } from "./fake-claude.ts";
import { CLI, FACTORY, asks, hive } from "./fake-cli.ts";
import { LINE, ME, QUOTES, holding } from "./fake-keychain.ts";
import type { Item } from "./fake-keychain.ts";
import { importing, sharedDefault, strict, tempFolder, withImports } from "./factory/imports-shared.ts";
import { AUDITED, DEEP, BY_LABEL as INNER_BY_LABEL, nested } from "./factory/nested-shared.ts";
import { PARTS_COMMIT, unfetchShipped } from "./factory/shipped-shared.ts";
import "./leftovers.ts";

test("show prints where a card starts, by its label, the gate that asks only a card with its label, the model of each step that has one, its own or its agent's, which can use the web, and which may only read or not push", (t) => {
  const folder = copyOfFactoryWithNoModels(t);
  swap(folder, "factory.yaml", "to: build\n", "to: build\n      x-model: opus\n      x-web: true\n");
  swap(folder, "factory.yaml", "to: review\n", "to: review\n      x-web: false\n");
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nmodel: sonnet");
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith("Default, for any repo\nStarts at plan\nStarts at research, for a card with the label Flow/research\nStarts at fast, for a card with the label Flow/fast\n\n"), stdout);
  assert.ok(stdout.includes("\nresearch (foreman, the main agent)\n  can search the web and read pages\n  may change files, but not commit, push or open a pull request\n  then plan: "), stdout);
  assert.ok(stdout.includes("\nfast (foreman, the main agent)\n  then pr\n"), stdout);
  assert.ok(stdout.includes("\nplan (foreman, the main agent)\n  runs on opus\n  can search the web and read pages\n  asks you: Approve the plan, or say what to change. When: The card has the label approve-plan of the group Flow. Only for a card with the label Flow/approve-plan\n  then build\n"), stdout);
  assert.ok(stdout.includes("\nbuild (foreman, the main agent)\n  then review\n"), stdout);
  assert.ok(stdout.includes("\nreview (reviewer, a fresh session)\n  runs on sonnet\n  may only read\n"), stdout);
  assert.equal(stdout.match(/\n  may /g)?.length, 2, "only the steps with x-may: edit or read say so");
  assert.ok(stdout.includes("\npr (foreman, the main agent)\n  then end: "), stdout);
});

test("show prints the same of a factory whose steps still ask for services as of one whose steps don't", (t) => {
  const folder = copyOfFactory(t);
  const without = hive(folder, "show", folder);
  assert.equal(without.status, 0, without.stderr);
  swap(folder, "factory.yaml", "      prompt: { file: stages/build.md }", "      x-services: data\n      prompt: { file: stages/build.md }");
  swap(folder, "factory.yaml", "      prompt: { file: stages/qa.md }", "        services: all\n        keep-services: true\n        without-app: pr\n      prompt: { file: stages/qa.md }");
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.deepEqual([status, stdout, stderr], [0, without.stdout, ""]);
});

test("show prints the effort of each step whose worker has one, and nothing about it under the others", (t) => {
  const folder = copyOfFactoryWithNoModels(t);
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nharness: { type: claude-code, model: opus, reasoningLevel: high }");
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes("\nreview (reviewer, a fresh session)\n  runs on opus\n  works at high effort\n  may only read\n"), stdout);
  assert.equal(stdout.match(/effort/g)?.length, 1, "only the reviewer's step says so");
});

/** Each row is an x- key that hive reads nothing from in a copy of the test factory: what to swap for what in its factory.yaml, and the problem. */
const UNREAD_KEYS: [what: string, from: string, to: string, problem: string][] = [
  [
    "a misspelt x-may",
    "x-may: edit ",
    "x-mya: edit ",
    "factory.yaml research: it has x-mya, which hive doesn't know. On a step, hive reads x-model, x-subagents and x-card, and outside a routine also x-web, x-may, x-tests, x-findings and x-mcp, each flat or under x-hive",
  ],
  [
    "x-label on an edge from one step to another",
    "when: Nothing must be fixed. }",
    "when: Nothing must be fixed., x-label: Flow/fast }",
    "factory.yaml review: its edge to qa has x-label, which does nothing there. hive reads it only on an edge of a start or on a gate, and not in a routine",
  ],
];
for (const [what, from, to, problem] of UNREAD_KEYS) {
  test(`show says that a factory with ${what} can't be used, with the step, the key and what hive reads`, (t) => {
    const folder = flatten(copyOfFactory(t));
    swap(folder, "factory.yaml", from, to);
    const { status, stdout, stderr } = hive(folder, "show", folder);
    assert.deepEqual([status, stdout, stderr], [1, "", `${folder} can't be used:\n- ${problem}\n`]);
  });
}

test("show says that a factory can't be used while a worker requires a repo that its repositories doesn't have, and prints it once the worker requires one that it has", (t) => {
  const folder = copyOfFactory(t);
  swap(folder, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
  swap(folder, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nrequiredRepos: [{ owner: acme, name: web }]");
  const refused = hive(folder, "show", folder);
  assert.deepEqual([refused.status, refused.stdout, refused.stderr], [1, "", `${folder} can't be used:\n- workers/reviewer: its requiredRepos has acme/web, which the factory's repositories doesn't have\n`]);
  swap(folder, "workers/reviewer/worker.md", "name: web", "name: api");
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.deepEqual([status, stderr], [0, ""]);
  assert.ok(stdout.startsWith("Default, for acme/api\nStarts at plan\n"), stdout);
});

/** The lines of the test factory's flowchart. */
const FLOWCHART = [
  "flowchart LR",
  '  start((start)) -->|"Flow/research"| research',
  '  start -->|"Flow/fast"| fast',
  '  start -->|"any other card"| plan',
  '  research -->|"The human approved something."| plan',
  '  research -->|"The human approved nothing."| done((end))',
  "  fast --> pr",
  "  plan --> build",
  "  build --> review",
  '  review -->|"Nothing must be fixed."| qa',
  '  review -->|"Something must be fixed."| build',
  '  qa -->|"Every item that shows in the app was seen to work, or there was nothing to try."| pr',
  "  qa -->|\"An item didn't work.\"| build",
  '  pr -->|"The pull request is open and has all of the work."| done',
  '  pr -->|"You settled a conflict, fixed a failed check or made the changes of the human\'s review, and have not pushed it."| review',
  "",
];

test("show --mermaid prints every way in and every edge of the factory as a flowchart, and another flag is refused", () => {
  const { status, stdout, stderr } = hive(FACTORY, "show", FACTORY, "--mermaid");
  assert.equal(status, 0, stderr);
  assert.deepEqual(stdout.split("\n"), FLOWCHART);

  const other = hive(FACTORY, "show", FACTORY, "--other");
  assert.equal(other.status, 2);
  assert.equal(other.stdout, "");
  assert.match(other.stderr, /\n  hive show <factory> --mermaid\s+\S/);
});

/** The lines that hive show prints of the test factory's steps, with this name and these workers. */
const steps = (name: string, main: string, reviewer: string) => [
  `${name}, for any repo`,
  "Starts at plan",
  "Starts at research, for a card with the label Flow/research",
  "Starts at fast, for a card with the label Flow/fast",
  "",
  `research (${main}, the main agent)`,
  "  runs on fable",
  "  can search the web and read pages",
  "  may change files, but not commit, push or open a pull request",
  "  then plan: The human approved something.",
  "  then end: The human approved nothing.",
  "",
  `fast (${main}, the main agent)`,
  "  runs on opus",
  "  then pr",
  "",
  `plan (${main}, the main agent)`,
  "  runs on opus",
  "  asks you: Approve the plan, or say what to change. When: The card has the label approve-plan of the group Flow. Only for a card with the label Flow/approve-plan",
  "  then build",
  "",
  `build (${main}, the main agent)`,
  "  runs on opus",
  "  then review",
  "",
  `review (${reviewer}, a fresh session)`,
  "  runs on opus",
  "  may only read",
  "  then qa: Nothing must be fixed.",
  "  then build: Something must be fixed.",
  "",
  `qa (${main}, the main agent)`,
  "  runs on opus",
  "  then pr: Every item that shows in the app was seen to work, or there was nothing to try.",
  "  then build: An item didn't work.",
  "",
  `pr (${main}, the main agent)`,
  "  runs on sonnet",
  "  then end: The pull request is open and has all of the work.",
  "  then review: You settled a conflict, fixed a failed check or made the changes of the human's review, and have not pushed it.",
  "",
];

/** Each row is a way to show hive's own factory from hive's own folder, and all that it prints. */
const SHOWS_OWN: [args: string[], lines: string[]][] = [
  [["factories/default"], steps("Default", "foreman", "reviewer")],
  [["factories/default", "--mermaid"], FLOWCHART],
];

for (const [args, lines] of SHOWS_OWN) {
  test(`${["show", ...args].join(" ")} prints the ${args.length === 1 ? "steps" : "flowchart"} of what hive's own factory extends`, () => {
    const { status, stdout, stderr } = hive(path.join(DEFAULT, "../.."), "show", ...args);
    assert.equal(status, 0, stderr);
    assert.deepEqual(stdout.split("\n"), lines);
  });
}

test("a card goes through the space's own factory, which extends a shared one, to its end, sent back once on the way, with the foreman's session carried on and a fresh one for each review", (t) => {
  const done = (session: string, next?: string) => answered(session, { status: "done", handoff: `From ${session}.`, ...(next === undefined ? {} : { next }) });
  const claude = fakeClaude(t, [done("foreman"), done("foreman"), done("reviewer-1", "build"), done("foreman"), done("reviewer-2", "qa"), done("foreman", "pr"), done("foreman", "end")]);
  const { checkout } = clonedRepo(t, { space: false });
  inSpace(t, checkout);
  const folder = path.join(`${checkout}-worktrees`, "fix-the-docs");

  const { status, stdout, stderr } = hive(checkout, "run", "Fix the docs");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/fix-the-docs, through the space acme's factory default.\nRunning plan, with foreman.`), stdout);
  const commit = git(folder, "rev-parse", "HEAD");
  assert.deepEqual(
    readRun(folder)!.handoffs.map(({ step, next, commit }) => [step, next, commit]),
    [
      ["plan", "build", undefined],
      ["build", "review", undefined],
      ["review", "build", commit],
      ["build", "review", undefined],
      ["review", "qa", commit],
      ["qa", "pr", undefined],
      ["pr", "end", undefined],
    ],
    "only a review keeps the commit that it saw",
  );
  const resumed = claude.calls().map(({ args }) => args.filter((arg) => arg.startsWith("--resume")));
  const foreman = ["--resume=foreman"];
  assert.deepEqual(resumed, [[], foreman, [], foreman, [], foreman, foreman]);
});

test("show lists the steps inside a step by their own names, in their order, with their own keys, and not the step that they are in", (t) => {
  const folder = nested(copyOfFactory(t));
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(stdout.split("\n"), [
    "Nested, for any repo",
    "Starts at triage",
    "",
    "triage (lead, the main agent)",
    "  runs on opus",
    "  then build",
    "",
    "build (lead, the main agent)",
    "  runs on sonnet",
    "  may change files, but not commit, push or open a pull request",
    "  then check",
    "",
    "check (checker, a fresh session)",
    "  runs on opus",
    "  may only read",
    "  then release: It holds.",
    "  then build: It doesn't hold.",
    "",
    "release (lead, the main agent)",
    "  runs on opus",
    "  then end",
    "",
  ]);
});

test("a card goes through the steps inside a step and then the one after it, and the log and the events file have each by its own name", (t) => {
  const done = (session: string, next?: string) => answered(session, { status: "done", handoff: `From ${session}.`, ...(next === undefined ? {} : { next }) });
  const claude = fakeClaude(t, [done("lead"), done("lead"), answered("checker", { status: "needs-human", handoff: "Is it enough?" }), done("checker", "release"), done("lead")]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "ship-it");

  const { status, stderr } = hive(checkout, "run", nested(copyOfFactory(t)), "Ship it");
  assert.equal(status, 0, stderr);
  const events = readFileSync(path.join(process.env.HOME!, ".hive/events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Event);
  assert.deepEqual(events.filter(({ worktree }) => worktree === folder).map(({ event, summary }) => [event, summary]), [["started", "Started, at triage"], ["needs-human", "check asks you: Is it enough?"]]);
  const answer = hive(folder, "answer", "yes");
  assert.equal(answer.status, 0, answer.stderr);

  assert.deepEqual(readRun(folder)!.handoffs.map(({ step, next }) => [step, next]), [["triage", "build"], ["build", "check"], ["check", null], ["check", "release"], ["release", "end"]]);
  const resumed = claude.calls().map(({ args }) => args.filter((arg) => arg.startsWith("--resume")));
  assert.deepEqual([resumed[1], resumed[2], resumed.at(-1)], [["--resume=lead"], [], ["--resume=lead"]], "the main agent carries its session on inside the step and after it");
  const log = readFileSync(path.join(checkout, ".git/hive-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry);
  assert.deepEqual(log.filter(({ event }) => event !== "started").map(({ step, event }) => [step, event]), [["triage", "done"], ["build", "done"], ["check", "needs-human"], ["check", "done"], ["release", "done"]]);
});

test("show says which label leads to which step inside a step, and --mermaid draws it", (t) => {
  const folder = nested(copyOfFactory(t), INNER_BY_LABEL.replace("Triage it., to: ship", "Triage it., to: [{ stage: ship, when: It is clear. }, { stage: end, when: It is not. }]").replace("Release it., to: end", "Release it., to: ship"));
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes("\ntriage (lead, the main agent)\n  runs on opus\n  then fast, for a card with the label Flow/fast: It is clear.\n  then plan: It is clear.\n  then end: It is not.\n"), stdout);
  assert.ok(stdout.endsWith("\nrelease (lead, the main agent)\n  runs on opus\n  then fast, for a card with the label Flow/fast\n  then plan\n"), stdout);

  const drawn = hive(folder, "show", nested(folder, INNER_BY_LABEL), "--mermaid");
  assert.equal(drawn.status, 0, drawn.stderr);
  assert.deepEqual(drawn.stdout.split("\n"), [
    "flowchart LR",
    '  start((start)) -->|"any other card"| triage',
    '  triage -->|"Flow/fast"| fast',
    "  triage --> plan",
    "  fast --> release",
    "  plan --> release",
    "  release --> done((end))",
    "",
  ]);
  const both = nested(folder, INNER_BY_LABEL.replace("start: { to: triage }", "start: { to: [{ stage: ship, when: To ship., x-label: Flow/ship }, { stage: triage, when: Any other. }] }").replace("Triage it., to: ship", "Triage it., to: [{ stage: ship, when: It is clear. }]"));
  const { stdout: shown } = hive(folder, "show", both);
  assert.ok(shown.startsWith("Nested, for any repo\nStarts at triage\nStarts at fast, for a card with the labels Flow/ship and Flow/fast\nStarts at plan, for a card with the label Flow/ship\n\n"), shown);
  const { stdout: chart } = hive(folder, "show", both, "--mermaid");
  assert.ok(chart.includes('\n  start((start)) -->|"Flow/ship and Flow/fast"| fast\n  start -->|"Flow/ship"| plan\n  start -->|"any other card"| triage\n  triage -->|"Flow/fast · It is clear."| fast\n  triage -->|"It is clear."| plan\n'), chart);
});

test("show says which labels a way from one step to another needs when it needs two, and --mermaid draws it", (t) => {
  const folder = nested(copyOfFactory(t), DEEP);
  const { stdout, stderr } = hive(folder, "show", folder);
  const [big, small] = ["It holds. And: It is big.", "It holds. And: It is small."];
  assert.ok(stdout.includes(`\n  then rush, for a card with the labels Flow/deep and Flow/fast: ${big}\n  then walk, for a card with the label Flow/deep: ${big}\n  then quick, for a card with the label Flow/fast: ${big}\n  then plan: ${big}\n  then end: ${small}\n`), stdout + stderr);
  const { stdout: chart } = hive(folder, "show", folder, "--mermaid");
  assert.ok(chart.includes(`\n  look -->|"Flow/deep and Flow/fast · ${big}"| rush\n  look -->|"Flow/deep · ${big}"| walk\n  look -->|"Flow/fast · ${big}"| quick\n  look -->|"${big}"| plan\n  look -->|"${small}"| done((end))\n`), chart);
});

/** Each row is the labels of a card's issue, and the step inside ship that it goes to after triage. */
const AFTER_TRIAGE: [what: string, labels: { name: string; group: string }[], step: string][] = [
  ["with the label Flow/fast", [{ name: "fast", group: "Flow" }], "fast"],
  ["without it", [], "plan"],
];
for (const [what, labels, step] of AFTER_TRIAGE) {
  test(`a card ${what} goes from triage to ${step} inside the next step, and then by the outer step's to`, (t) => {
    const done = answered("lead", { status: "done", handoff: "Done." });
    const claude = fakeClaude(t, [done, done, done]);
    const { checkout } = clonedRepo(t);
    // It stands in for Linear in hive's own process, where the test can't.
    const linear = path.join(path.dirname(checkout), "linear.mjs");
    writeFileSync(linear, `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify({ data: { issue: linearIssue({ number: 12, title: "Ship it", labels }) } }))});\n`);
    setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(linear)}`);
    setEnv(t, "LINEAR_API_KEY", KEY);

    const { status, stderr } = hive(checkout, "run", nested(copyOfFactory(t), INNER_BY_LABEL), "LAB-12");
    assert.equal(status, 0, stderr);
    const run = readRun(path.join(`${checkout}-worktrees`, "lab-12-ship-it"))!;
    assert.deepEqual(run.handoffs.map(({ step, next }) => [step, next]), [["triage", step], [step, "release"], ["release", "end"]]);
    assert.equal(claude.calls().length, 3);
  });
}

test("show says that the worker of a step with steps inside it carries on its session within that step, and that any other worker's step there gets a fresh one", (t) => {
  const folder = nested(copyOfFactory(t), AUDITED);
  const { status, stdout, stderr } = hive(folder, "show", folder);
  assert.equal(status, 0, stderr);
  assert.deepEqual(stdout.split("\n").filter((line) => /^\w+ \(/.test(line)), [
    "triage (lead, the main agent)",
    "first (auditor, carries on its session within audit)",
    "count (checker, a fresh session)",
    "second (auditor, carries on its session within audit)",
    "release (lead, the main agent)",
  ]);
});

test("the worker of a step with steps inside it carries on its session there, and starts a fresh one when the card comes into that step again", (t) => {
  const done = (session: string, next?: string) => answered(session, { status: "done", handoff: `From ${session}.`, ...(next === undefined ? {} : { next }) });
  const round = (n: number, next: string) => [done(`auditor-${n}`), done(`checker-${n}`), done(`auditor-${n}`), done("lead", next)];
  const claude = fakeClaude(t, [done("lead"), ...round(1, "first"), ...round(2, "end")]);
  const { checkout } = clonedRepo(t);
  const { status, stderr } = hive(checkout, "run", nested(copyOfFactory(t), AUDITED), "Ship it");
  assert.equal(status, 0, stderr);
  const { handoffs } = readRun(path.join(`${checkout}-worktrees`, "ship-it"))!;
  const resumed = claude.calls().map(({ args }, i) => [handoffs[i]!.step, args.find((arg) => arg.startsWith("--resume="))]);
  assert.deepEqual(resumed, [
    ["triage", undefined],
    ["first", undefined],
    ["count", undefined],
    ["second", "--resume=auditor-1"],
    ["release", "--resume=lead"],
    ["first", undefined],
    ["count", undefined],
    ["second", "--resume=auditor-2"],
    ["release", "--resume=lead"],
  ]);
});

test("a card runs in a worktree of its own, and starting it twice is refused", (t) => {
  const claude = fakeClaude(t, [event("assistant", { type: "text", text: "I'll read the code." }) + asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "add-a-json-flag");

  const { status, stdout, stderr } = hive(checkout, "run", FACTORY, "Add a --json flag");
  assert.equal(status, 0, stderr);
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
  assert.equal(git(folder, "branch", "--show-current"), "card/add-a-json-flag");
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/add-a-json-flag, through the factory in ${FACTORY}.\nRunning plan`), stdout);
  assert.ok(stdout.includes(" minutes.\n  I'll read the code.\n\n## plan\n\nText or a number?\n"), stdout);
  assert.ok(stdout.includes(`\n  cd "${folder}"\n  node ${CLI} answer yes\n`), stdout);
  assert.equal(readRun(folder)!.start, "plan");
  assert.ok(!readRun(folder)!.byWatch, "no watch is to carry it on by itself");

  const again = hive(checkout, "run", FACTORY, "Add a --json flag");
  assert.equal(again.status, 1);
  assert.match(again.stderr, /a branch card\/add-a-json-flag already/);
  assert.equal(claude.calls().length, 1, "no session starts");
});

test("with no factory given, a card goes through the one that the repo's space names at that moment, also from a worktree", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout);
  const [one, two] = ["one", "two"].map((name) => path.join(`${checkout}-worktrees`, name)) as [string, string];
  for (const [from, card, folder] of [[checkout, "One", one], [one, "Two", two]] as const) {
    const { status, stdout, stderr } = hive(from, "run", card);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/${path.basename(folder)}, through the space acme's factory default.\nRunning plan`), stdout);
    const { factory, from: own } = readRun(folder)!;
    assert.match(factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
    assert.equal(own, ownDefault(space));
    assert.deepEqual(readImports(own!).imports.map(({ owner, repo }) => `${owner}/${repo}`), ["acme/parts"]);
  }

  writeFileSync(path.join(space, "hive.yaml"), "factory: another\n");
  const { status, stderr } = hive(checkout, "run", "Three");
  assert.equal(status, 1);
  assert.match(stderr, /names the factory another, which the space doesn't have/);
  assert.equal(claude.calls().length, 2, "no session starts");
});

test("a card goes through the factory that is given, also when the repo's space names none that it has", (t) => {
  fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t, { space: false });
  inSpace(t, checkout, { file: "factory: another\n" });
  const factory = copyOfFactory(t);
  const { status, stdout, stderr } = hive(checkout, "run", path.relative(checkout, factory), "A card");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith(`The card runs in ${checkout}-worktrees/a-card, on the branch card/a-card, through the factory in ${factory}.\n`), stdout);
  assert.equal(readRun(`${checkout}-worktrees/a-card`)!.factory, factory);
});

test("hive run with a factory that has x-pulls, which only a routine has, says so before it reads the card, and makes nothing", (t) => {
  setEnv(t, "LINEAR_API_KEY", undefined); // With no key, a card that is read before the factory gives another error.
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", "repositories: []", "repositories: []\nx-pulls: 3");
  const { status, stdout, stderr } = hive(checkout, "run", factory, "LAB-123");
  assert.deepEqual([status, stdout, stderr], [1, "", `${factory} can't be used:\n- factory.yaml: it has x-pulls, and only a routine has that key\n`]);
  assert.ok(!existsSync(`${checkout}-worktrees`));
  assert.deepEqual(claude.calls(), []);
});

/** Has the factory in `folder` be for `repos`, each as owner/name, in place of the repos that it is for. */
function isFor(folder: string, ...repos: string[]): void {
  const file = path.join(folder, "factory.yaml");
  const entries = repos.map((repo) => repo.split("/")).map(([owner, name]) => `{ owner: ${owner}, name: ${name} }`);
  const text = readFileSync(file, "utf8");
  assert.match(text, /^repositories: \[.*\]/m);
  writeFileSync(file, text.replace(/^repositories: \[.*\]/m, `repositories: [${entries.join(", ")}]`));
}

/** How hive run gets the factory: its folder is given, the repo's space names it, or what it was expanded into is given with its own folder in --from, as for a sub-issue. */
type Through = "given" | "space" | "expanded";

/** Each row is the remotes that a checkout has besides its origin, which is a local folder, the repos that the factory is for, how hive run gets the factory, and what follows the factory's folder in the refusal, with the repo's main folder for `<repo>`, or null when the card starts. */
const FOR_REPOS: [what: string, remotes: Record<string, string>, repos: string[], through: Through, refusal: string | null][] = [
  ["its repo", { upstream: "https://github.com/acme/api.git" }, ["acme/api"], "given", null],
  ["its repo in other capitals", { upstream: "git@github.com:Acme/API.git" }, ["acme/api"], "given", null],
  ["the second of its repos", { upstream: "https://github.com/acme/web" }, ["acme/api", "acme/web"], "space", null],
  ["a fork whose upstream is its repo", { github: "https://github.com/me/api.git", upstream: "https://github.com/acme/api.git" }, ["acme/api"], "given", null],
  ["another repo", { upstream: "https://github.com/acme/web.git" }, ["acme/api"], "given", "is for acme/api, not for acme/web"],
  ["another repo", { upstream: "https://github.com/acme/web.git" }, ["acme/api"], "space", "is for acme/api, not for acme/web"],
  ["another repo", { upstream: "git@github.com:acme/web.git" }, ["acme/api"], "expanded", "is for acme/api, not for acme/web"], // Over ssh, since sharedDefault has git take https://github.com/ for a folder.
  ["a repo that isn't one of its two", { upstream: "https://github.com/acme/app.git" }, ["acme/api", "acme/web"], "given", "is for acme/api and acme/web, not for acme/app"],
  ["a repo that isn't one of its three", { upstream: "https://github.com/acme/app.git" }, ["acme/api", "acme/web", "acme/docs"], "given", "is for acme/api, acme/web and acme/docs, not for acme/app"],
  ["a fork of its repo whose upstream is another", { github: "https://github.com/acme/api.git", upstream: "https://github.com/acme/web.git" }, ["acme/api"], "given", "is for acme/api, not for acme/web"],
  ["a repo with no remote on GitHub", {}, ["acme/api"], "given", "is for acme/api, not for the repo in <repo>, which has no remote on GitHub"],
];
for (const [what, remotes, repos, through, refusal] of FOR_REPOS) {
  const how = { given: "that is given", space: "that the space names", expanded: "that is given as what it was expanded into" }[through];
  test(`through a factory ${how} and is for ${repos.join(", ")}, a card in ${what} ${refusal === null ? "starts" : "doesn't start, hive run says why, and nothing is made"}`, (t) => {
    setEnv(t, "LINEAR_API_KEY", undefined); // With no key, a card that is read before the factory's repos gives another error.
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: small\n", factories: ["small"] });
    for (const [name, url] of Object.entries(remotes)) git(checkout, "remote", "add", name, url);
    const factory = through === "given" ? copyOfFactory(t) : path.join(space, "factories/small");
    if (through === "expanded") strict(factory, sharedDefault(t, () => {}, { ownHome: false }).sha);
    isFor(factory, ...repos);
    const card = refusal === null ? "A card" : "LAB-123";
    const args = { given: () => [path.relative(checkout, factory), card], space: () => [card], expanded: () => [expanded(factory), card, "--from", factory] }[through]();

    const { status, stdout, stderr } = hive(checkout, "run", ...args);
    if (refusal === null) {
      assert.equal(status, 0, stderr);
      assert.ok(stdout.startsWith(`The card runs in ${checkout}-worktrees/a-card, `), stdout);
      assert.equal(claude.calls().length, 1);
      return;
    }
    assert.deepEqual([status, stdout, stderr], [1, "", `${factory} ${refusal.replace("<repo>", checkout)}\n`]);
    assert.ok(!existsSync(`${checkout}-worktrees`));
    assert.equal(git(checkout, "branch", "--list", "card/*"), "");
    assert.deepEqual(claude.calls(), []);
  });
}

for (const imports of ["base", `base=${"a".repeat(39)}`, `base=${"a".repeat(40)}&=${"b".repeat(40)}`]) {
  test(`hive run refuses --imports ${imports}, which isn't the name of each import file with a full SHA, and makes nothing`, (t) => {
    const { checkout } = clonedRepo(t);
    const { status, stdout, stderr } = hive(checkout, "run", FACTORY, "A card", "--from", FACTORY, "--imports", imports);
    assert.deepEqual([status, stdout, stderr], [1, "", `--imports takes the name of each import file with the full SHA that it names, as in "base=<sha>&more=<sha>", and not ${JSON.stringify(imports)}.\n`]);
    assert.ok(!existsSync(`${checkout}-worktrees`));
  });
}

for (const required of [false, true]) {
  test(`a card under way ${required ? "goes on with resume only once its factory can be used again, when a worker requires the repo that the factory is no longer for" : "goes on with resume when its factory has come to be for another repo"}`, (t) => {
    const claude = fakeClaude(t, [answered("main", { status: "failed", handoff: "It can't be planned." }), asks]);
    const { checkout } = clonedRepo(t);
    git(checkout, "remote", "add", "upstream", "https://github.com/acme/api.git");
    const factory = copyOfFactory(t);
    isFor(factory, "acme/api");
    if (required) swap(factory, "workers/reviewer/worker.md", "workerRole: review", "workerRole: review\nrequiredRepos: [{ owner: acme, name: api }]");
    assert.equal(hive(checkout, "run", factory, "A card").status, 1);
    assert.equal(claude.calls().length, 1, "the card started");

    isFor(factory, "acme/web");
    const resume = () => hive(`${checkout}-worktrees/a-card`, "resume");
    if (required) {
      const refused = resume();
      assert.deepEqual([refused.status, refused.stdout, refused.stderr], [1, "", `${factory} can't be used:\n- workers/reviewer: its requiredRepos has acme/api, which the factory's repositories doesn't have\n`]);
      assert.equal(claude.calls().length, 1, "no session starts");
      swap(factory, "workers/reviewer/worker.md", "name: api", "name: web");
    }
    const { status, stdout, stderr } = resume();
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^Running plan/);
    assert.equal(claude.calls().length, 2);
  });
}

test("a card through a factory that imports stays with what that expanded to, says whose factory it is, and moving the import counts for the next card", (t) => {
  fakeClaude(t, [asks]);
  const { sha, commit } = sharedDefault(t, () => {}, { ownHome: false });
  const { checkout } = clonedRepo(t, { space: false });
  const own = strict(path.join(inSpace(t, checkout, { file: "factory: small\n" }), "factories/small"), sha);
  const start = (card: string, ...factory: string[]) => {
    const { status, stdout, stderr } = hive(checkout, "run", ...factory, card);
    assert.equal(status, 0, stderr);
    const folder = `${checkout}-worktrees/${card}`;
    assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/${card}, through the space acme's factory small.\nRunning plan`), stdout);
    return readRun(folder)!;
  };
  const first = start("one");
  assert.match(first.factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
  assert.equal(first.from, own);
  const began = readFactory(first.factory);
  assert.equal(began.name, "Strict");

  strict(own, commit((work) => writeFileSync(path.join(work, "factories/default/stages/plan.md"), "Plan it.")));
  const second = start("two", path.relative(checkout, own));
  assert.equal(second.from, own);
  assert.equal(readFactory(second.factory).steps.plan!.prompt, "Plan it.");
  assert.deepEqual(readFactory(first.factory), began);
  assert.equal(hive(first.folder, "answer", "yes").status, 0, "the first goes on");

  rmSync(first.factory, { recursive: true });
  const gone = hive(first.folder, "answer", "yes");
  assert.deepEqual([gone.status, gone.stderr], [1, `${first.factory} can't be used:\n- factory.yaml: there isn't one in ${first.factory}\n`]);
});

/** A card through a plain factory that has failed at build, whose factory has come to extend an import since. */
function extendedSince(t: TestContext) {
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "The plan." }), answered("main", { status: "failed", handoff: "It can't be built." }), asks]);
  const { repo, sha } = sharedDefault(t, (shared) => writeFileSync(path.join(shared, "made-for"), t.name), { ownHome: false }); // So that no two tests, which share a home, have the same commit.
  const { checkout } = clonedRepo(t);
  const factory = copyOfFactory(t);
  assert.equal(hive(checkout, "run", factory, "A card").status, 1);
  const folder = `${checkout}-worktrees/a-card`;
  const before = readRun(folder)!;
  assert.deepEqual([before.factory, before.from, before.handoffs.map(({ step }) => step)], [factory, undefined, ["plan", "build"]]);
  strict(factory, sha);
  const resume = () => hive(folder, "resume");
  /** Checks that the command, which gave this, ran build again, in what the factory expanded to. */
  const wentOn = ({ status, stdout, stderr }: ReturnType<typeof hive>) => {
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^Running build, with foreman\./);
    const run = readRun(folder)!;
    assert.match(run.factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
    assert.equal(run.from, factory);
    assert.deepEqual(run.handoffs.map(({ step, text }) => [step, text]), [...before.handoffs.map(({ step, text }) => [step, text]), ["build", "Text or a number?"]]);
  };
  return { claude, repo, sha, factory, folder, resume, wentOn };
}

test("a card whose factory has come to extend an import goes on at its next step with answer, in what that expands to", (t) => {
  const { folder, wentOn } = extendedSince(t);
  wentOn(hive(folder, "answer", "Try the other way."));
  assert.deepEqual(readRun(folder)!.told, [{ text: "Try the other way.", after: 2 }]);
});

test("a card at a step inside a step goes on there with resume when the step around it has come to extend a blueprint with the same steps", (t) => {
  fakeClaude(t, [answered("lead", { status: "done", handoff: "Triaged." }), answered("auditor", { status: "failed", handoff: "It can't be read." }), asks]);
  const audit = "worker: auditor, start: { to: first }, stages: { first: { worker: auditor, prompt: Audit it., to: end } }";
  const { sha } = sharedDefault(t, (shared) => {
    nested(shared, `blueprint: { ${audit} }\n`);
    writeFileSync(path.join(shared, "made-for"), t.name); // As in extendedSince.
  }, { ownHome: false });
  const { checkout } = clonedRepo(t);
  const outer = (step: string) => `blueprint: { worker: lead, start: { to: triage }, stages: { triage: { worker: lead, prompt: Triage it., to: audit }, audit: { ${step}, to: release }, release: { worker: lead, prompt: Release it., to: end } } }\n`;
  const factory = nested(copyOfFactory(t), outer(audit));
  assert.equal(hive(checkout, "run", factory, "A card").status, 1);
  const folder = `${checkout}-worktrees/a-card`;
  const before = readRun(folder)!;
  assert.deepEqual([before.factory, before.from, before.handoffs.map(({ step }) => step)], [factory, undefined, ["triage", "first"]]);

  withImports(nested(factory, outer("extends: base/default")), { "base.yaml": importing(sha).replace(/^workers.*\n/m, "") });
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^Running first, with auditor\./);
  const run = readRun(folder)!;
  assert.match(run.factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
  assert.equal(run.from, factory);
  assert.deepEqual(run.handoffs.map(({ step }) => step), ["triage", "first", "first"]);
});

test("resume says why a card's factory can't be expanded and leaves the run as it was, and goes on once it can be", (t) => {
  const { claude, repo, sha, factory, folder, resume, wentOn } = extendedSince(t);
  const saved = () => readFileSync(fileOf(folder), "utf8");
  const before = saved();
  renameSync(repo, `${repo}.away`);
  const { status, stdout, stderr } = resume();
  assert.deepEqual([status, stdout], [1, ""]);
  assert.ok(stderr.startsWith(`${factory} can't be used:\n- imports/base.yaml: git couldn't fetch ${sha} of acme/parts: `), stderr);
  assert.equal(saved(), before);
  assert.equal(claude.calls().length, 2, "no session starts");

  renameSync(`${repo}.away`, repo);
  wentOn(resume());
});

test("resume goes on with a card that was saved with its space's own default factory before that extended an import, and leaves it as it was while the import can't be fetched", (t) => {
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "The plan." }), answered("main", { status: "failed", handoff: "It can't be built." }), asks]);
  const { checkout } = clonedRepo(t);
  assert.equal(hive(checkout, "run", FACTORY, "A card").status, 1);
  const folder = `${checkout}-worktrees/a-card`;
  const factory = ownDefault(ownSpaceFolder(checkout));
  saveRun({ ...readRun(folder)!, factory });
  const saved = () => readFileSync(fileOf(folder), "utf8");
  const before = saved();
  const fetchAgain = unfetchShipped(t);
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.deepEqual([status, stdout], [1, ""]);
  assert.ok(stderr.startsWith(`${factory} can't be used:\n- imports/base.yaml: git couldn't fetch ${PARTS_COMMIT} of acme/parts: `), stderr);
  assert.equal(saved(), before);
  assert.equal(claude.calls().length, 2, "no session starts");

  fetchAgain();
  const again = hive(folder, "resume");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Running build, with foreman\./);
  const run = readRun(folder)!;
  assert.match(run.factory, /\/\.hive\/expanded\/[0-9a-f]{64}$/);
  assert.equal(run.from, factory);
  assert.deepEqual(run.handoffs.map(({ step }) => step), ["plan", "build", "build"]);
});

test("a Linear issue with the label starts at research, and goes on from there with the issue not read again", (t) => {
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
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/lab-12-how-do-exports-work, through the factory in ${FACTORY}.\nRunning research, with foreman.`), stdout);
  assert.equal(readRun(folder)!.start, "research");

  // With no key, the card would fail if it read the issue again. Its questions can't go to the issue then, which it only says, as it does above, where this Linear gives no comment.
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

/** Each row is the name in the Repo label of an issue, or null for none, by the name of this repo's link, whether hive runs in a worktree of the repo, and why the issue isn't started, by the other repo's main folder, or null when it is. The space acme has this repo and another, linked as api and again as web. */
const REPO_LABELS: [what: string, label: (own: string) => string | null, inWorktree: boolean, refusal: ((other: string) => string) | null][] = [
  ["another repo's Repo label", () => "api", false, (other) => `LAB-12 has the label Repo/api, so it is for the repo api of the space acme, and not for this one. Run this from ${other}.`],
  ["another repo's Repo label, from a worktree,", () => "api", true, (other) => `LAB-12 has the label Repo/api, so it is for the repo api of the space acme, and not for this one. Run this from ${other}.`],
  ["a Repo label after a second link to another repo", () => "web", false, (other) => `LAB-12 has the label Repo/web, so it is for the repo api of the space acme, and not for this one. Run this from ${other}.`],
  ["a Repo label that names no repo of the space", () => "gone", false, () => "LAB-12 has the label Repo/gone, and the space acme has no repo of that name."],
  ["no Repo label", () => null, false, null],
  ["this repo's Repo label", (own) => own, false, null],
];

for (const [what, label, inWorktree, refusal] of REPO_LABELS) {
  test(`in a space with two repos, hive run of an issue with ${what} ${refusal === null ? "starts it here" : "is refused, and nothing is made or moved"}`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    const other = linkSecondRepo(t, space, checkout)[0]!;
    symlinkSync(other, path.join(space, "repos/web"));
    const from = inWorktree ? path.join(path.dirname(checkout), "by-hand") : checkout;
    if (inWorktree) git(checkout, "worktree", "add", "--quiet", "-b", "by-hand", from);

    const name = label(path.basename(path.dirname(checkout)));
    const issue = linearIssue({ number: 12, title: "Export orders", state: "unstarted", labels: name === null ? [] : [{ name, group: "Repo" }] });
    const asked = standInForLinear(t, checkout, issue);
    const moves = () => asked().filter((body) => body.includes("issueUpdate")).length;
    const stands = () => [checkout, other].map((repo) => [git(repo, "for-each-ref"), git(repo, "worktree", "list")]);
    const before = stands();

    const { status, stdout, stderr } = hive(from, "run", "LAB-12");
    if (refusal !== null) {
      assert.deepEqual([status, stdout, stderr], [1, "", `${refusal(other)}\n`]);
      assert.deepEqual(stands(), before);
      assert.ok(!existsSync(`${checkout}-worktrees`));
      assert.deepEqual([moves(), claude.calls()], [0, []]);
      return;
    }
    assert.equal(status, 0, stderr);
    assert.deepEqual(worktreesOf(checkout).worktrees, [{ folder: path.join(`${checkout}-worktrees`, "lab-12-export-orders"), branch: "card/lab-12-export-orders" }]);
    assert.deepEqual(worktreesOf(other).worktrees, []);
    assert.deepEqual([moves(), claude.calls().length], [1, 1]);
  });
}

/** Where hive is run in the cases on --repo: in the folder of the space acme, in the repo's main folder, in a worktree of it or in none of these, and whether the space has the repo api too. */
type RunFrom = "the folder of a space with two repos" | "a checkout in a space with two repos" | "a worktree in a space with two repos" | "the folder of a space with one repo" | "a folder that is neither a checkout nor a space's";

/** The space acme, with a factory of its own, for a repo that is linked by its `own` name. Unless the space has one repo, that is linked again as web, and gone is a link that leads nowhere. `other` is the main folder of the repo api, where the space has it, and `from` where to run hive. */
function acme(t: TestContext, where: RunFrom) {
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  const folder = path.dirname(checkout);
  const space = inSpace(t, checkout, { factories: ["default"] });
  const other = where === "the folder of a space with one repo" ? null : linkSecondRepo(t, space, checkout)[0]!;
  if (other !== null) {
    symlinkSync(checkout, path.join(space, "repos/web"));
    symlinkSync(path.join(folder, "gone"), path.join(space, "repos/gone"));
  }
  const worktree = path.join(folder, "by-hand");
  if (where === "a worktree in a space with two repos") git(checkout, "worktree", "add", "--quiet", "-b", "by-hand", worktree);
  const from = {
    "the folder of a space with two repos": space,
    "a checkout in a space with two repos": checkout,
    "a worktree in a space with two repos": worktree,
    "the folder of a space with one repo": space,
    "a folder that is neither a checkout nor a space's": folder,
  }[where];
  return { checkout, commitToOrigin, other, own: path.basename(folder), from };
}

/** Each row is where hive run --repo is run, the name that it is given, by the name of the repo's first link, the card, and the name of its worktree. */
const WITH_REPO: [what: string, where: RunFrom, name: (own: string) => string, card: string, worktree: string][] = [
  ["text", "the folder of a space with two repos", (own) => own, "A card", "a-card"],
  ["text and the repo's second link", "the folder of a space with two repos", () => "web", "A card", "a-card"],
  ["the number of a GitHub issue", "the folder of a space with two repos", (own) => own, "#12", "12-export-orders"],
  ["text", "a checkout in a space with two repos", (own) => own, "A card", "a-card"],
  ["text", "a worktree in a space with two repos", (own) => own, "A card", "a-card"],
  ["text", "the folder of a space with one repo", (own) => own, "A card", "a-card"],
];

for (const [what, where, name, card, worktree] of WITH_REPO) {
  test(`hive run --repo with ${what}, from ${where}, starts the card in the repo of that name`, (t) => {
    const gh = fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders" }));
    const claude = fakeClaude(t, [asks]);
    const { checkout, other, own, from } = acme(t, where);
    const folder = path.join(`${checkout}-worktrees`, worktree);

    const { status, stdout, stderr } = hive(from, "run", "--repo", name(own), card);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/${worktree}, through the space acme's factory default.\n`), stdout);
    assert.ok(stdout.includes(`\n  cd "${folder}"\n`), stdout);
    assert.deepEqual(worktreesOf(checkout).worktrees.filter((one) => one.folder !== from), [{ folder, branch: `card/${worktree}` }]);
    if (other !== null) assert.deepEqual([worktreesOf(other).worktrees, git(other, "branch", "--format=%(refname:short)")], [[], "main"]);
    assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
    assert.deepEqual(gh.calls().map(({ cwd }) => cwd), card === "#12" ? [checkout] : [], "gh reads the issue of the repo that it is run in");
  });
}

test("hive run --repo, in a worktree of the repo of that name, starts the card while the repo's own git folder has a commondir that names a folder, and none while it is an empty file", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout, own, from } = acme(t, "a worktree in a space with two repos");
  const commondir = path.join(checkout, ".git/commondir");
  writeFileSync(commondir, `${clonedRepo(t, { space: false }).checkout}/.git\n`);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const started = hive(from, "run", "--repo", own, "A card");
  assert.equal(started.status, 0, started.stderr);
  assert.ok(started.stdout.startsWith(`The card runs in ${folder}, on the branch card/a-card, through the space acme's factory default.\n`), started.stdout);
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);

  writeFileSync(commondir, "");
  const { status, stdout, stderr } = hive(from, "run", "--repo", own, "Another card");
  assert.deepEqual([status, stdout], [1, ""]);
  assert.ok(stderr.endsWith(`has a commondir that names no folder or can't be read. Only the git folder of a worktree is to have one. Look at what made it, and then remove ${commondir}.\n`), stderr);
  assert.equal(claude.calls().length, 1);
});

/** Each row is where hive run is refused, its arguments, by the name of the repo's first link, how often Linear is asked, and what hive says, by that name and the main folders of the repo and of api. LAB-12 has the label Repo/api. */
const REPO_REFUSED: [what: string, where: RunFrom, args: (own: string) => string[], reads: number, says: (own: string, checkout: string, api: string) => string][] = [
  ["text and no --repo", "the folder of a space with two repos", () => ["A card"], 0, (own, checkout, api) => `The space acme has several repos, so hive can't tell which one this card is for:\n  repos/api → ${api}\n  repos/${own} → ${checkout}\nName the repo: hive run --repo <name> "<card>"`],
  ["a name that no repo has", "the folder of a space with two repos", () => ["--repo", "shop", "A card"], 0, (own, checkout, api) => `The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/${own} → ${checkout}`],
  ["the name of a link that leads nowhere", "the folder of a space with two repos", () => ["--repo", "gone", "A card"], 0, (own, checkout, api) => `The space acme has no repo named gone:\n  repos/api → ${api}\n  repos/${own} → ${checkout}`],
  ["a repo's name", "a folder that is neither a checkout nor a space's", (own) => ["--repo", own, "A card"], 0, () => "Run this from a checkout of the card's repo. This folder isn't in one."],
  ["an issue for another repo", "the folder of a space with two repos", (own) => ["--repo", own, "LAB-12"], 1, (_, __, api) => `LAB-12 has the label Repo/api, so it is for the repo api of the space acme, and not for this one. Run this from ${api}.`],
  ["another repo's name", "a checkout in a space with two repos", () => ["--repo", "api", "A card"], 0, (own, _, api) => `This is the repo ${own}, and not api. Run this from ${api}, or from the space's folder.`],
  ["a name that no repo has", "a checkout in a space with two repos", () => ["--repo", "shop", "A card"], 0, (own, checkout, api) => `This is the repo ${own}, and not shop. The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/${own} → ${checkout}`],
  ["a name that no repo has", "the folder of a space with one repo", () => ["--repo", "web", "A card"], 0, (own, checkout) => `This is the repo ${own}, and not web. The space acme has no repo named web:\n  repos/${own} → ${checkout}`],
];

for (const [what, where, args, reads, says] of REPO_REFUSED) {
  test(`hive run with ${what}, from ${where}, is refused, and nothing is made`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout, other, own, from } = acme(t, where);
    const asked = standInForLinear(t, checkout, linearIssue({ number: 12, title: "Export orders", state: "unstarted", labels: [{ name: "api", group: "Repo" }] }));
    const stands = () => [checkout, ...(other === null ? [] : [other])].map((repo) => [git(repo, "for-each-ref"), git(repo, "worktree", "list")]);
    const before = stands();

    const { status, stdout, stderr } = hive(from, "run", ...args(own));
    assert.deepEqual([status, stdout, stderr], [1, "", `${says(own, checkout, other ?? "")}\n`]);
    assert.deepEqual(stands(), before);
    assert.deepEqual([asked().length, claude.calls()], [reads, []]);
  });
}

/** Each row is a command that works only in a card's own worktree. */
for (const args of [["answer", "x"], ["resume"], ["take"], ["stop"], ["follow"]]) {
  test(`hive ${args.join(" ")}, from the folder of a space with two repos, says to go to the card's own worktree`, (t) => {
    const { from } = acme(t, "the folder of a space with two repos");
    const { status, stdout, stderr } = hive(from, ...args);
    assert.deepEqual([status, stdout, stderr], [1, "", "This is the folder of the space acme, and a card's run is in the card's own worktree. Go there first.\n"]);
  });
}

/** Each row is the card that hive run is given in the folder of a space with two repos, the name in the Repo label of LAB-12, or null for none, by the name of the repo's first link, and how the read of LAB-12 goes: it is open or closed, or hive has no key for Linear or can't reach it. Then comes the repo that the card starts in, or what hive says when it starts nowhere, by that list of the space's repos. */
const BY_LABEL: [what: string, card: string, label: (own: string) => string | null, read: "open" | "closed" | "no key" | "unreachable", ends: "own" | "api" | ((list: string) => string)][] = [
  ["the Repo label of one repo", "LAB-12", () => "api", "open", "api"],
  ["the Repo label of the other repo, by its link,", "https://linear.app/acme/issue/LAB-12", (own) => own, "open", "own"],
  ["a Repo label after a repo's second link", "LAB-12", () => "web", "open", "own"],
  ["no Repo label", "LAB-12", () => null, "open", (list) => `LAB-12 has no Repo label, and the space acme has several repos, so hive can't tell which one it is for:\n${list}\nGive it the label Repo/<name> of its repo, or name the repo:\n  hive run --repo <name> LAB-12`],
  ["a Repo label that names no repo of the space, by its link,", "https://linear.app/acme/issue/LAB-12", () => "shop", "open", (list) => `LAB-12 has the label Repo/shop, and the space acme has no repo of that name:\n${list}`],
  ["no Repo label that is closed", "LAB-12", () => null, "closed", () => "LAB-12 Export orders is closed, so hive doesn't start it: https://linear.app/acme/issue/LAB-12\nIf it is to be built after all, reopen it, and then start this again."],
  ["a Repo label and no key to read it with", "LAB-12", () => "api", "no key", () => "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear. It goes to Linear with one. Create a key in Linear's settings, under Security & access, and put it in either of the two.\nIf LAB-12 isn't an issue but what you want done, say it in a few more words."],
  ["a Repo label while Linear can't be reached", "https://linear.app/acme/issue/LAB-12", () => "api", "unreachable", () => "Couldn't reach Linear. Check your connection, and try again."],
  ["a name on GitHub", "#12", () => "api", "open", (list) => `The space acme has several repos, so hive can't tell which one this card is for:\n${list}\nName the repo: hive run --repo <name> "<card>"`],
  ["a link on GitHub", "https://github.com/acme/api/issues/12", () => "api", "open", (list) => `The space acme has several repos, so hive can't tell which one this card is for:\n${list}\nName the repo: hive run --repo <name> "<card>"`],
];

for (const [what, card, label, read, ends] of BY_LABEL) {
  test(`from the folder of a space with two repos, hive run of an issue with ${what} ${typeof ends === "string" ? "starts it in that repo" : "is refused, and nothing is made or moved"}`, (t) => {
    const gh = fakeGhIssue(t, ghIssue({ number: 12, title: "Export orders" }));
    const claude = fakeClaude(t, [asks]);
    const { checkout, other, own, from } = acme(t, "the folder of a space with two repos");
    const api = other!;
    const name = label(own);
    const issue = linearIssue({ number: 12, title: "Export orders", ...(read === "closed" ? { closed: true } : { state: "unstarted" }), labels: name === null ? [] : [{ name, group: "Repo" }] });
    const asked = standInForLinear(t, checkout, read === "unreachable" ? null : issue);
    if (read === "no key") setEnv(t, "LINEAR_API_KEY", undefined);
    const isMove = (body: string) => body.includes("issueUpdate");
    const stands = (repo: string) => [git(repo, "for-each-ref"), git(repo, "worktree", "list")];
    const before = [checkout, api].map(stands);

    const { status, stdout, stderr } = hive(from, "run", card);
    assert.deepEqual(gh.calls(), []);
    if (typeof ends !== "string") {
      assert.deepEqual([status, stdout, stderr], [1, "", `${ends(`  repos/api → ${api}\n  repos/${own} → ${checkout}`)}\n`]);
      assert.deepEqual([checkout, api].map(stands), before);
      assert.deepEqual([asked().filter(isMove), claude.calls()], [[], []]);
      return;
    }
    assert.equal(status, 0, stderr);
    const [repo, idle, wasIdle] = ends === "api" ? [api, checkout, before[0]] : [checkout, api, before[1]];
    const folder = path.join(`${repo}-worktrees`, "lab-12-export-orders");
    assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/lab-12-export-orders, through the space acme's factory default.\n`), stdout);
    assert.deepEqual(worktreesOf(repo).worktrees, [{ folder, branch: "card/lab-12-export-orders" }]);
    assert.deepEqual(stands(idle), wasIdle);
    assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
    assert.equal(asked().filter(isMove).length, 1);
    const reads = asked().slice(0, asked().findIndex(isMove)).filter((body) => body.includes("inverseRelations")); // The agent's question, after the move, has the issue read again.
    assert.equal(reads.length, 1, "the issue is read once to start it");
  });
}

test("a card that starts by its issue's Repo label from the folder of a space with two repos runs its steps in that repo, so that gh puts a step's card in an issue there", (t) => {
  const { checkout, commitToOrigin, from } = acme(t, "the folder of a space with two repos");
  commitToOrigin("hive.yaml", "issues: github\n");
  swap(path.join(from, "factories/default"), "factory.yaml", "to: build\n", "to: build\n      x-card: Flow/fast\n");
  const timer = { title: "Fix the timer test", text: "It timed out.", case: "test/timer.test.ts > the timer ends" };
  const open = { id: "id-7", number: 7, title: timer.title, url: "https://github.com/acme/api/issues/7", state: "OPEN", body: fromOfCase("repo", timer.case), viewerDidAuthor: true };
  const gh = fakeGhIssues(t, [JSON.stringify({ data: { repository: { nameWithOwner: "acme/api", viewerPermission: "WRITE", issues: { nodes: [open], pageInfo: { hasNextPage: false } } } } }), "{}"]);
  fakeClaude(t, [answered("main", { status: "needs-human", handoff: "Go on?", cards: [timer] })]);
  standInForLinear(t, checkout, linearIssue({ number: 12, title: "Export orders", labels: [{ name: "web", group: "Repo" }] }));

  const { status, stdout, stderr } = hive(from, "run", "LAB-12");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.includes(`hive added it as a comment to the open issue for its case: #7 ${timer.title}, ${open.url}\n`), stdout);
  assert.deepEqual(gh.calls().map(({ cwd }) => cwd), [checkout, checkout], "gh finds the repo by the folder that it is run in");
});

for (const args of [["--repo"], ["--repo", "web"], ["--repo", "web", "A card", "more"]]) {
  test(`hive run ${args.join(" ")} prints the usage, with exit 2, and makes nothing`, (t) => {
    const { checkout, from } = acme(t, "a checkout in a space with two repos");
    const { status, stdout, stderr } = hive(from, "run", ...args);
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, /^Usage:\n/);
    assert.deepEqual(worktreesOf(checkout).worktrees, []);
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

test("hive with no command lists hive stop, hive follow, hive run with and without a factory and with --repo, hive do and hive log with and without --repo, hive log --missed, hive design, hive design saved, hive design card with and without --repo, hive bench with its flags and hive bench show", () => {
  const { status, stderr } = hive(import.meta.dirname);
  assert.equal(status, 2);
  assert.ok(stderr.includes("\n  hive bench <suite folder> [--candidate <factory>] [--runs <n>] [--task <slug>]... [--at-once <n>]\n"), stderr);
  assert.match(stderr, /\n  hive bench show \[<id>\] \[--json\]\n(?: {30}.*\n)*? {30}.*judged right/, "its help names the row of the judges");
  for (const form of [/\n  hive stop +\S/, /\n  hive follow +\S/, /\n  hive run <card> +\S/, /\n  hive run <factory> <card> +\S/, /\n  hive run --repo <name> <card>\s+\S/, /\n  hive do <routine> +\S/, /\n  hive do --repo <name> <routine>\s+\S/, /\n  hive log +[^\s-]/, /\n  hive log --repo <name>\s+\S/, /\n  hive log --missed \[<first day> \[<last day>\]\]\s+\S/, /\n  hive design +\S/, /\n  hive design saved <system\|prototypes>\s+\S/, /\n  hive design card <issue> +\S/, /\n  hive design card --repo <name> <issue>\s+\S/]) assert.match(stderr, form);
  assert.doesNotMatch(stderr, /prints only there/, "hive follow works for a card in a terminal too");
});

for (const command of [["web"], ["install", "web"], ["uninstall", "web"], ["services"], ["rent", "spike"], ["rent", "spike", "now"], ["rent", "spike", ""], ["rent", "shards"], ...["8", "auto", "off", ""].map((shards) => ["rent", "shards", shards]), ["rent", "shards", "8", "--for", "2h"]]) {
  test(`hive ${command.map((word) => word || '""').join(" ")} is no command, so it prints the usage, which has no hive web, hive services, hive rent spike or hive rent shards`, () => {
    const { status, stdout, stderr } = hive(import.meta.dirname, ...command);
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, /^Usage:\n/);
    assert.doesNotMatch(stderr, /hive (install |uninstall )?web|hive services|spike|hive rent shards/);
  });
}

/** The lines of a log of two runs of cards that cost something, 5.7 and 9.9 dollars with what their judges did, a third that only started, a routine's run of the tests, and a line that is no entry. */
const PAST: (Partial<Entry> | string)[] = [
  { card: "one", run: "2026-12-01T10:00:00.000Z", step: "plan", event: "started" },
  { card: "one", run: "2026-12-01T10:00:00.000Z", step: "plan", event: "done", cost: 3.2 },
  { card: "one", run: "2026-12-01T10:00:00.000Z", step: "plan/score", event: "scored", cost: 0.5 },
  { card: "one", run: "2026-12-01T10:00:00.000Z", step: "build", event: "done", cost: 2 },
  { card: "one", run: "2026-12-02T10:00:00.000Z", step: "plan", event: "crashed", cost: 9.9 },
  { card: "two", run: "2026-12-03T10:00:00.000Z", step: "plan", event: "started" },
  { step: "nightly/tests", event: "passed", seconds: 5 },
  "cut off",
];

/** Each row is what hive's log has of past cards, or what is in its place, the correctnessScorer of a suite with the tasks one and two, or null for none, the flags that hive bench is given for it, and the first line that it prints. */
const AHEAD: [what: string, log: typeof PAST | "nothing" | "a folder", scorer: string | null, flags: string[], first: string][] = [
  ["two runs of cards that cost something", PAST, null, ["--runs", "3"], "2 tasks, 3 runs each, 1 factory: 6 trials, about $46.80 by the mean of this repo's 2 runs of cards."],
  ["two runs of cards that cost something and a correctnessScorer", PAST, "{ model: opus }", ["--runs", "3"], "2 tasks, 3 runs each, 1 factory: 6 trials, about $46.80 by the mean of this repo's 2 runs of cards. The judges of the suite's correctnessScorer come on top."],
  ["one run of a card that cost something", PAST.slice(4), null, ["--task", "two"], "1 task, 1 run, 1 factory: 1 trial, about $9.90 by the mean of this repo's 1 run of a card."],
  ["one run of a card that cost something and a correctnessScorer that names no model", PAST.slice(4), "{}", ["--task", "two"], "1 task, 1 run, 1 factory: 1 trial, about $9.90 by the mean of this repo's 1 run of a card. The judges of the suite's correctnessScorer come on top."],
  ["no run of a card with a cost", PAST.slice(5), null, ["--task", "one", "--runs", "2"], "1 task, 2 runs, 1 factory: 2 trials. This repo's log has no run of a card with a cost, so hive can't say what they cost."],
  ["no run of a card with a cost and a correctnessScorer", PAST.slice(5), "{ model: opus }", ["--task", "one", "--runs", "2"], "1 task, 2 runs, 1 factory: 2 trials. This repo's log has no run of a card with a cost, so hive can't say what they cost."],
  ["no log", "nothing", null, [], "2 tasks, 1 run each, 1 factory: 2 trials. This repo's log has no run of a card with a cost, so hive can't say what they cost."],
  ["a log that can't be read", "a folder", null, ["--candidate"], "2 tasks, 1 run each, 2 factories: 4 trials. This repo's log can't be read, so hive can't say what they cost: EISDIR: illegal operation on a directory, read"],
  ["a log that can't be read and a correctnessScorer", "a folder", "{ model: opus }", ["--candidate"], "2 tasks, 1 run each, 2 factories: 4 trials. This repo's log can't be read, so hive can't say what they cost: EISDIR: illegal operation on a directory, read"],
];
for (const [what, log, scorer, flags, first] of AHEAD) {
  test(`hive bench first prints how many trials there are, and about what they cost by the repo's log, with ${what}`, (t) => {
    const { checkout, commitToOrigin, factory, suite } = benchRepo(t);
    const commit = commitToOrigin("hive.yaml", "commands: 5\n"); // hive starts no card there, so that each trial ends at once.
    writeSuite(suite, { one: { commit }, two: { commit } }, scorer === null ? SUITE : `${SUITE}correctnessScorer: ${scorer}\n`);
    commands(t, { just: TAKES_AREAS });
    const file = path.join(checkout, ".git/hive-log.jsonl");
    if (log === "a folder") mkdirSync(file);
    else if (log !== "nothing") writeFileSync(file, log.map((line) => `${typeof line === "string" ? line : JSON.stringify(line)}\n`).join(""));
    const { status, stdout, stderr } = hive(checkout, "bench", suite, ...flags, ...(flags.at(-1) === "--candidate" ? [factory] : []));
    assert.equal(stderr, "");
    assert.equal(status, 0);
    const { starts, others } = printedIn(stdout.trimEnd());
    const [said, ...trials] = others;
    assert.equal(said, first);
    assert.equal(trials.length, Number(/: (\d+) trial/.exec(said!)![1]) + 1, "and then a line for each of them, and the last one");
    assert.equal(starts.length, Number(/^(\d+) task/.exec(said!)![1]), "and one for each task's start");
  });
}

/** Two benchmarks by their ids, the older one with a candidate, and the newer one with none and stopped partway. */
const [OLDER, NEWER] = ["20261220T000000Z-hive-cards", "20261221T000000Z-small"];
const OLDER_START = { time: "2026-12-20T00:00:00.000Z", id: OLDER, suite: "/suites/hive-cards", factories: { "as-is": DEFAULT, candidate: path.join(homedir(), "factories/cheap") }, tasks: Array.from({ length: 16 }, (_, i) => `lab-${i + 1}`), runs: 1 };
const NEWER_START = { time: "2026-12-21T00:00:00.000Z", id: NEWER, suite: "/suites/small", factories: { "as-is": "/elsewhere/own" }, tasks: ["lab-1"], runs: 3 };
const NEWER_END = { time: "2026-12-21T01:30:00.000Z", id: NEWER, ended: "stopped" };

/** What each step took in every trial of the older one as it is. */
const AS_IS_STEPS = { build: { cost: 6, seconds: 1800 }, review: { cost: 4, seconds: 600 } };

/** The trials of the older one. In half of its tasks the candidate costs less, is quicker and isn't sent back by review, and in the others only its time differs, so that the ranges are those of the binomial distribution. */
const OLDER_TRIALS = OLDER_START.tasks.flatMap((task, i) => {
  const isBetter = i < 8;
  const steps = { build: { cost: isBetter ? 5.2 : 6, seconds: isBetter ? 840 : 2280 }, review: { cost: isBetter ? 0.8 : 4, seconds: 600 }, ...(i === 15 && { qa: { cost: 0, seconds: 0 } }) };
  return [
    trialOf(task, "as-is", 1, { steps: AS_IS_STEPS, sentBack: isBetter ? 1 : 0, asks: i < 8 ? 1 : 0, testsPassed: i < 12 }),
    trialOf(task, "candidate", 1, { cost: isBetter ? 6 : 10, seconds: isBetter ? 1440 : 2880, steps, sentBack: i === 15 ? 1 : 0, asks: i >= 6 && i < 10 ? 1 : 0, testsPassed: i >= 5 && i < 13 }),
  ];
});

/** The steps that a trial goes through, each with the next, when review sends it back to build once, when qa does, and when none does. */
const GOES = { review: ["build", "review", "build"], qa: ["build", "review", "qa", "build"], none: ["build", "review", "qa"] };

/** The log that hive keeps of such a trial, whose steps took what `steps` says. */
const logThat = (sendsBack: keyof typeof GOES, steps: TrialLine["steps"]) => asLines(GOES[sendsBack].slice(0, -1).map((step, i) => ({ card: "a-card", run: "2026-12-20T00:00:00.000Z", step, event: "done", next: GOES[sendsBack][i + 1], ...steps[step] })));

/** Writes what hive keeps of the two benchmarks in `git`, a checkout's .git, with an end of the newer one or none. Neither trial of that one had a step that ended, so there is no log of them. */
function keepBenches(git: string, ends: object[] = [NEWER_END]): void {
  writeFileSync(path.join(git, "hive-bench.jsonl"), asLines([OLDER_START, { time: "2026-12-20T15:00:00.000Z", id: OLDER, ended: "done" }, NEWER_START, ...ends]));
  const keep = (id: string, trials: TrialLine[]) => {
    const folder = path.join(git, "hive-bench", id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "trials.jsonl"), asLines(trials));
    for (const { task, side, n, steps, sentBack } of trials) {
      if (Object.keys(steps).length === 0) continue;
      mkdirSync(path.join(folder, `${task}-${side}-${n}`));
      writeFileSync(path.join(folder, `${task}-${side}-${n}`, "hive-log.jsonl"), logThat(sentBack === 0 ? "none" : side === "as-is" ? "review" : "qa", steps));
    }
  };
  keep(OLDER, OLDER_TRIALS);
  keep(NEWER, [trialOf("lab-1", "as-is", 1, { cost: 1.5, seconds: 1200 }), trialOf("lab-1", "as-is", 2, { cost: 2.5, ended: "failed", asks: 1, testsPassed: null })]);
}

/** Four lines of the list of benchmarks that hive can't read: a start and an end that lack something, one that is no object, and one that was cut off, with a start behind it. */
const DAMAGED = `${asLines([{ ...NEWER_START, factories: undefined }, { ...NEWER_END, ended: "maybe" }])}null\n{"time":"2026-12-22${JSON.stringify({ ...NEWER_START, id: "newest" })}\n`;
const damageList = (git: string) => appendFileSync(path.join(git, "hive-bench.jsonl"), DAMAGED);

const OLDER_TABLE = `Suite hive-cards: 16 tasks, 1 run of each, through 2 factories. 32 trials.
As it is:   ${DEFAULT}
Candidate:  ~/factories/cheap

                        As it is   Candidate   Difference, by task
Dollars a trial          $10.00      $8.00     -20% (-30% to -10%)
  review                  $4.00      $2.40     -40% (-60% to -20%)
Minutes a trial              40         36     -10% (-25% to +5%)
Sent back by review        0.50       0.00     -0.50 a trial (-0.75 to -0.25)
Asked you                   50%        25%     6 tasks better, 2 worse, 8 the same, p = 0.29
Tests passed at the end     75%        50%     1 better, 5 worse, 10 the same, p = 0.22

A difference shows where its range leaves out 0. With 16 tasks run once, a change in a rate under about 50 points can't show.
$288 for the trials. 20 hours of steps, 15 hours from start to end.
`;
const NEWER_TABLE = `Suite small: 1 task, 3 runs, through 1 factory. 2 of 3 trials.
As it is:   /elsewhere/own

                        As it is
Dollars a trial           $2.00
Minutes a trial              30
Sent back by review        0.00
Asked you                   50%
Tests passed at the end    100%

Failed: 1 of 2 trials. A failed trial can end early, and then it counts as cheap and quick.
$4.00 for the trials. 1.0 hours of steps, 1.5 hours until it was stopped.
`;
const OLDER_JSON = {
  id: OLDER,
  suite: OLDER_START.suite,
  factories: OLDER_START.factories,
  tasks: OLDER_START.tasks,
  runs: 1,
  trials: { "as-is": 16, candidate: 16 },
  failed: { "as-is": 0, candidate: 0 },
  endedAsked: { "as-is": 0, candidate: 0 },
  withoutLog: { "as-is": 0, candidate: 0 },
  planned: 32,
  leftOut: 0,
  skipped: { benchmarks: 0, trials: 0 },
  rows: {
    dollars: { "as-is": 10, candidate: 8, tasks: 16, difference: -0.2, range: [-0.3, -0.1] },
    reviewDollars: { "as-is": 4, candidate: 2.4, tasks: 16, difference: -0.4, range: [-0.6, -0.2] },
    minutes: { "as-is": 40, candidate: 36, tasks: 16, difference: -0.1, range: [-0.25, 0.05] },
    sentBackByReview: { "as-is": 0.5, candidate: 0, tasks: 16, difference: -0.5, range: [-0.75, -0.25] },
    asked: { "as-is": 0.5, candidate: 0.25, tasks: 16, difference: -0.25, better: 6, worse: 2, same: 8, p: 0.2890625 },
    testsPassed: { "as-is": 0.75, candidate: 0.5, tasks: 16, difference: -0.25, better: 1, worse: 5, same: 10, p: 0.21875 },
  },
  couldShow: { tasks: 16, runs: 1, points: 50, enough: true },
  cost: 288,
  stepHours: 20.266666667,
  hours: 15,
  ended: "done",
  judgeCost: null,
};
const NEWER_JSON = {
  id: NEWER,
  suite: NEWER_START.suite,
  factories: NEWER_START.factories,
  tasks: ["lab-1"],
  runs: 3,
  trials: { "as-is": 2 },
  failed: { "as-is": 1 },
  endedAsked: { "as-is": 0 },
  withoutLog: { "as-is": 0 },
  planned: 3,
  leftOut: 0,
  skipped: { benchmarks: 0, trials: 0 },
  rows: { dollars: { "as-is": 2 }, minutes: { "as-is": 30 }, sentBackByReview: { "as-is": 0 }, asked: { "as-is": 0.5 }, testsPassed: { "as-is": 1 } },
  couldShow: null,
  cost: 4,
  stepHours: 1,
  hours: 1.5,
  ended: "stopped",
  judgeCost: null,
};

/** Has each trial of the older one be judged, for 25 cents. In the half of its tasks where the candidate costs less it is judged wrong, where the other is right, and all the others are partly right. */
const judgeOlder = (git: string) => {
  keepBenches(git);
  const isBetter = new Set(OLDER_START.tasks.slice(0, 8));
  writeFileSync(path.join(git, "hive-bench", OLDER, "trials.jsonl"), asLines(OLDER_TRIALS.map((trial) => ({ ...trial, correct: !isBetter.has(trial.task) ? "partly" : trial.side === "as-is" ? "right" : "wrong", judgeCost: 0.25 }))));
};
const JUDGED_TABLE = `${OLDER_TABLE.replace("\n\nA difference", "\nJudged right                75%        25%     -50 points (-75 to -25)\n\nA difference").replace("points can't show.", "points can't show in a row with a p.")}$8.00 for the judges, which is in none of the figures above.\n`;
const JUDGED_JSON = { ...OLDER_JSON, rows: { ...OLDER_JSON.rows, judgedRight: { "as-is": 0.75, candidate: 0.25, tasks: 16, difference: -0.5, range: [-0.75, -0.25] } }, judgeCost: 8 };

/** Puts a folder in place of the file, so that it can't be read, by root neither. */
const inPlaceOf = (file: string) => (rmSync(file), mkdirSync(file));

/** Empties the file, and cuts off its last line, as a full disk leaves it. */
const empty = (file: string) => truncateSync(file);
const cutOff = (file: string) => truncateSync(file, statSync(file).size - 20);

/** How the logs of 10 trials of the older one as it is are spoiled, in the order of their tasks from the 4th. Review sent back the first five of them and not the others, as it did 3 of the 6 that stay, so that each way comes with both. The last of each five has the steps of its trial, with fewer send-backs than that has and with more. */
const SPOILS: ((log: string) => void)[] = [rmSync, inPlaceOf, empty, cutOff, (log) => writeFileSync(log, logThat("none", AS_IS_STEPS)), rmSync, inPlaceOf, empty, cutOff, (log) => writeFileSync(log, logThat("review", AS_IS_STEPS))];
const spoilLogs = (git: string) => {
  for (const [i, spoil] of SPOILS.entries()) spoil(path.join(git, "hive-bench", OLDER, `lab-${i + 4}-as-is-1/hive-log.jsonl`));
};
const OLDER_SPOILED = OLDER_TABLE.replace("(-0.75 to -0.25)", "(-0.83 to -0.17), over 6 tasks").replace("\n\nA difference", "\n\nSent back by review is without 10 trials, since hive finds no log of them that agrees with trials.jsonl.\nA difference");

/** Keeps the benchmarks, and that the tests fail where one task of the older one starts, which only the candidate gets to pass. */
const failAtStart = (git: string) => (keepBenches(git), writeFileSync(path.join(git, "hive-bench", OLDER, "starts.jsonl"), asLines([{ task: "lab-13", testsPassed: false }])));
const OLDER_WITHOUT = OLDER_TABLE.replace("75%        50%     1 better, 5 worse, 10 the same, p = 0.22\n\n", "80%        47%     0 better, 5 worse, 10 the same, p = 0.06, over 15 tasks\n\n1 task is left out of Tests passed at the end, since its tests fail at the commit it starts from.\n");
const OLDER_WITHOUT_ROWS = { ...OLDER_JSON.rows, testsPassed: { "as-is": 0.8, candidate: 0.466666667, tasks: 15, difference: -0.333333333, better: 0, worse: 5, same: 10, p: 0.0625 } };

/** Has the newest benchmark be one with a line break in its id, whose trials.jsonl is a link to itself, so that node says its path too as it can't be read. */
const breakId = (git: string) => {
  keepBenches(git, [{ ...NEWER_START, id: "my\nbench" }]);
  mkdirSync(path.join(git, "hive-bench/my\nbench"));
  symlinkSync("trials.jsonl", path.join(git, "hive-bench/my\nbench/trials.jsonl"));
};

/** Each row is what hive kept in `git`, a checkout's .git, the arguments of hive bench show, and what it prints: a text or an object on stdout, or a refusal on stderr. */
const SHOWN: [what: string, keep: (git: string) => void, args: string[], says: { stdout: string } | { json: object } | { stderr: string | RegExp }][] = [
  ["the table of a benchmark with a candidate, by its id", keepBenches, [OLDER], { stdout: OLDER_TABLE }],
  ["the newest benchmark with no id, and one column when it has no candidate", keepBenches, [], { stdout: NEWER_TABLE }],
  ["the newest benchmark when it has no line of its end, as while it runs", (git) => keepBenches(git, []), [], { stdout: NEWER_TABLE.replace(", 1.5 hours until it was stopped.", ". hive finds no line of its end: it still runs, its hive was killed, or that line couldn't be written or read.") }],
  ["the send-backs without the trials whose log is gone, can't be read or doesn't agree with their line, sent back or not, and how many those are", (git) => (keepBenches(git), spoilLogs(git)), [OLDER], { stdout: OLDER_SPOILED }],
  ["the send-backs without a trial that hive couldn't keep the log of, though its line has no steps then", (git) => (keepBenches(git), mkdirSync(path.join(git, "hive-bench", NEWER, "lab-1-as-is-1"))), [], { stdout: NEWER_TABLE.replace("quick.\n", "quick.\nSent back by review is without 1 trial, since hive finds no log of it that agrees with trials.jsonl.\n") }],
  ["how many lines of the list of benchmarks it can't read",(git) => (keepBenches(git), damageList(git)), [], { stdout: `${NEWER_TABLE}4 lines of hive-bench.jsonl couldn't be read, and were skipped.\n` }],
  ["the figures of a benchmark with a candidate for a program", keepBenches, [OLDER, "--json"], { json: OLDER_JSON }],
  ["how right the trials of each side were judged, and what the judges cost", judgeOlder, [OLDER], { stdout: JUDGED_TABLE }],
  ["how right they were judged and what the judges cost for a program", judgeOlder, [OLDER, "--json"], { json: JUDGED_JSON }],
  ["the figures of the newest one for a program",keepBenches, ["--json"], { json: NEWER_JSON }],
  ["how many lines of the list it can't read for a program", (git) => (keepBenches(git), damageList(git)), ["--json"], { json: { ...NEWER_JSON, skipped: { benchmarks: 4, trials: 0 } } }],
  ["the tests without a task whose tests fail at its start, and how many those are", failAtStart, [OLDER], { stdout: OLDER_WITHOUT }],
  ["the tests without such a task for a program", failAtStart, [OLDER, "--json"], { json: { ...OLDER_JSON, testsFailAtStart: 1, rows: OLDER_WITHOUT_ROWS } }],
  ["why it can't read how the tests went at the tasks' starts", (git) => (keepBenches(git), mkdirSync(path.join(git, "hive-bench", NEWER, "starts.jsonl"))), [], { stderr: /^hive can't read \S+\/starts\.jsonl: EISDIR/ }],
  ["that there is no benchmark with the id, on one line whatever that holds", keepBenches, ["20261219T000000Z\n-gone"], { stderr: `This repo has no benchmark 20261219T000000Z␊-gone. The newest is ${NEWER}.\n` }],
  ["that it finds none with the id, and how many lines of the list it can't read", (git) => (keepBenches(git), damageList(git)), ["newest"], { stderr: `hive finds no benchmark newest in this repo. The newest that it finds is ${NEWER}. 4 lines of hive-bench.jsonl couldn't be read, and were skipped.\n` }],
  ["that no benchmark has run", () => {}, [], { stderr: "No benchmark has run in this repo yet. hive bench <suite folder> runs one.\n" }],
  ["that it finds no benchmark in a list that it can't read a line of", (git) => writeFileSync(path.join(git, "hive-bench.jsonl"), DAMAGED), [], { stderr: "hive finds no benchmark in this repo. 4 lines of hive-bench.jsonl couldn't be read, and were skipped.\n" }],
  ["that it finds no trial that ended", (git) => (keepBenches(git), rmSync(path.join(git, "hive-bench", NEWER, "trials.jsonl"))), [], { stderr: `hive finds no trial of ${NEWER} that ended, so there is nothing to show.\n` }],
  ["that it finds none in lines that it can't read", (git) => (keepBenches(git), writeFileSync(path.join(git, "hive-bench", NEWER, "trials.jsonl"), '{"task":"lab-1"}\n')), [], { stderr: `hive finds no trial of ${NEWER} that ended, so there is nothing to show. 1 line of trials.jsonl couldn't be read, and was skipped.\n` }],
  ["why it can't read the list of benchmarks", (git) => (keepBenches(git), inPlaceOf(path.join(git, "hive-bench.jsonl"))), [], { stderr: /^hive can't read \S+\/\.git\/hive-bench\.jsonl: EISDIR/ }],
  ["why it can't read the trials, on one line whatever the id holds", breakId, ["--json"], { stderr: /^hive can't read \S+\/hive-bench\/my␊bench\/trials\.jsonl: ELOOP[^\n]*\/my␊bench\/[^\n]*\n$/ }],
];
for (const [what, keep, args, says] of SHOWN) {
  test(`hive bench show${args.includes("--json") ? " --json" : ""} prints ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    keep(path.join(checkout, ".git"));
    const { status, stdout, stderr } = hive(checkout, "bench", "show", ...args);
    if ("stderr" in says) {
      if (typeof says.stderr === "string") assert.equal(stderr, says.stderr);
      else assert.match(stderr, says.stderr);
      assert.deepEqual([status, stdout], [1, ""]);
      return;
    }
    assert.equal(stderr, "");
    if ("json" in says) assert.deepEqual(JSON.parse(stdout), says.json);
    else assert.equal(stdout, says.stdout);
    assert.equal(status, 0);
  });
}

const SYSTEM = "https://claude.ai/design/p/abc/artifact/system";
const PROTOTYPES = "https://claude.ai/public/artifacts/xyz-123";
const AT = "2026-12-19T16:46:18.123Z";

/** Saves a file of the design of that kind in `folder`, the one that all of the repo's worktrees share, under .git, unless it is given, as a chat would. */
function saveDesignFile(checkout: string, kind: string, folder = path.join(checkout, ".git/hive-design")): void {
  mkdirSync(path.join(folder, kind, "project"), { recursive: true });
  writeFileSync(path.join(folder, kind, "project/A.dc.html"), "<html>");
}

/** What hive design says of a kind that is named: its link, what it says of its files, and, where the space's hive.yaml names it, so, with the link of the repo's that it overrides, if any. */
type ToldDesign = [link: string, said: RegExp, space?: { overrides?: string }];

/** Where a test runs hive: in the repo's checkout, which is the default, with the repo as the one repo of its space, with a second repo linked beside it, or with a link beside it that leads to no git checkout or that can't be followed, or in the folder of its space, with the repo as its one repo, or with a second repo linked beside it. */
type RunsIn = "checkout" | "checkout beside a second repo" | "checkout beside a dead link" | "checkout beside a loop" | "space with one repo" | "space with two repos";

/** Links into `space` what `runsIn` says is beside the repo in `checkout`, and gives the folder to run hive in, and the main folder of each repo of a space that has two. */
function placeOf(t: TestContext, runsIn: RunsIn, space: string | null, checkout: string): { from: string; repos: string[] } {
  if (runsIn === "checkout beside a dead link") symlinkSync(path.dirname(checkout), path.join(space!, "repos/dead")); // A folder that is there, but is no git checkout.
  if (runsIn === "checkout beside a loop") symlinkSync("zz", path.join(space!, "repos/zz")); // Last by name, since hive finds no space for the repo when it meets the loop before the repo's own link.
  const repos = runsIn === "space with two repos" || runsIn === "checkout beside a second repo" ? linkSecondRepo(t, space!, checkout) : [];
  return { from: runsIn.startsWith("checkout") ? checkout : space!, repos };
}

const OTHER_SYSTEM = "https://claude.ai/design/p/abc/artifact/other-system";

/** Each row is the design that origin's hive.yaml names, the kinds whose files are saved, what saved.json records, what hive design then says of each kind, or that it isn't named, what the hive.yaml of the repo's space says beside its factory, where it says more, and where hive runs. A kind that the space names is saved and recorded in the space's folder. */
const DESIGNS: [what: string, yaml: string, saved: string[], recorded: object | null, told: Record<string, ToldDesign | null>, space?: string, runsIn?: RunsIn][] = [
  ["no design", "commands: []", [], null, { system: null, prototypes: null }],
  ["only prototypes, with nothing saved", `design:\n  prototypes: ${PROTOTYPES}`, [], null, { system: null, prototypes: [PROTOTYPES, /^ +Nothing is saved there yet\. Save its files there, then run hive design saved prototypes\./] }],
  [
    "both, with system saved and recorded for its link",
    `design:\n  system: ${SYSTEM}\n  prototypes: ${PROTOTYPES}`,
    ["system"],
    { system: { link: SYSTEM, at: AT } },
    { system: [SYSTEM, /^ +Its files were saved there on 2026-12-19 16:46 UTC\./], prototypes: [PROTOTYPES, /^ +Nothing is saved there yet\./] },
  ],
  [
    "prototypes, saved and recorded for a link that hive.yaml no longer names",
    `design:\n  prototypes: ${PROTOTYPES}`,
    ["prototypes"],
    { prototypes: { link: "https://claude.ai/public/artifacts/old", at: AT } },
    { system: null, prototypes: [PROTOTYPES, /^ +Its files there aren't recorded as saved for this link\. Save them again, then run hive design saved prototypes\./] },
  ],
  [
    "prototypes, saved with nothing recorded",
    `design:\n  prototypes: ${PROTOTYPES}`,
    ["prototypes"],
    null,
    { system: null, prototypes: [PROTOTYPES, /^ +Its files there aren't recorded as saved for this link\./] },
  ],
  [
    "system, as the space's hive.yaml does too, with the space's saved and recorded",
    `design:\n  system: https://claude.ai/design/p/abc/artifact/old-system`,
    ["system"],
    { system: { link: SYSTEM, at: AT } },
    { system: [SYSTEM, /^ +Its files were saved there on 2026-12-19 16:46 UTC\./, { overrides: "https://claude.ai/design/p/abc/artifact/old-system" }], prototypes: null },
    `design:\n  system: ${SYSTEM}\n`,
  ],
  [
    "system, while the space's hive.yaml names prototypes",
    `design:\n  system: ${SYSTEM}`,
    [],
    null,
    { system: [SYSTEM, /^ +Nothing is saved there yet\./], prototypes: [PROTOTYPES, /^ +Nothing is saved there yet\. Save its files there, then run hive design saved prototypes\./, {}] },
    `design:\n  prototypes: ${PROTOTYPES}\n`,
  ],
  ["no design, while the space's hive.yaml names only its factory", "commands: []", [], null, { system: null, prototypes: null }, ""],
  [
    "system, while the space's hive.yaml names prototypes, from the space's folder with one repo, which lists both",
    `design:\n  system: ${SYSTEM}`,
    [],
    null,
    { system: [SYSTEM, /^ +Nothing is saved there yet\./], prototypes: [PROTOTYPES, /^ +Nothing is saved there yet\./, {}] },
    `design:\n  prototypes: ${PROTOTYPES}\n`,
    "space with one repo",
  ],
  [
    "prototypes, while the space's hive.yaml names system, saved and recorded, from the space's folder with two repos, which lists only the space's",
    `design:\n  prototypes: ${PROTOTYPES}`,
    ["system"],
    { system: { link: SYSTEM, at: AT } },
    { system: [SYSTEM, /^ +Its files were saved there on 2026-12-19 16:46 UTC\./, {}], prototypes: null },
    `design:\n  system: ${SYSTEM}\n`,
    "space with two repos",
  ],
  ["prototypes, while the space's hive.yaml names only its factory, from the space's folder with two repos", `design:\n  prototypes: ${PROTOTYPES}`, [], null, { system: null, prototypes: null }, "", "space with two repos"],
  [
    "system, saved and recorded, while the hive.yaml of its space, which has two repos, names another system and prototypes",
    `design:\n  system: ${SYSTEM}`,
    ["system"],
    { system: { link: SYSTEM, at: AT } },
    { system: [SYSTEM, /^ +Its files were saved there on 2026-12-19 16:46 UTC\./], prototypes: [PROTOTYPES, /^ +Nothing is saved there yet\./, {}] },
    `design:\n  system: ${OTHER_SYSTEM}\n  prototypes: ${PROTOTYPES}\n`,
    "checkout beside a second repo",
  ],
  [
    "system, as the hive.yaml of its space does too, which has one repo and a link that leads to no git checkout",
    `design:\n  system: ${OTHER_SYSTEM}`,
    [],
    null,
    { system: [SYSTEM, /^ +Nothing is saved there yet\./, { overrides: OTHER_SYSTEM }], prototypes: null },
    `design:\n  system: ${SYSTEM}\n`,
    "checkout beside a dead link",
  ],
  [
    "system, as the hive.yaml of its space does too, which has one repo and a link that leads to itself",
    `design:\n  system: ${OTHER_SYSTEM}`,
    [],
    null,
    { system: [SYSTEM, /^ +Nothing is saved there yet\./, { overrides: OTHER_SYSTEM }], prototypes: null },
    `design:\n  system: ${SYSTEM}\n`,
    "checkout beside a loop",
  ],
];

for (const [what, yaml, saved, recorded, told, spaceSays, runsIn = "checkout"] of DESIGNS) {
  test(`hive design lists the designs that hive.yaml names, with their folders and when they were saved, when it names ${what}`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t, { space: spaceSays === undefined });
    const space = spaceSays === undefined ? null : inSpace(t, checkout, { file: `factory: default\n${spaceSays}`, factories: ["default"] });
    const { from, repos } = placeOf(t, runsIn, space, checkout);
    commitToOrigin("hive.yaml", yaml);
    writeFileSync(path.join(checkout, "hive.yaml"), `design:\n  system: https://claude.ai/artifacts/mine\n`); // The checkout's own file doesn't count.
    const folderOf = (kind: string) => (told[kind]?.[2] !== undefined ? path.join(space!, "design") : path.join(checkout, ".git/hive-design"));
    for (const kind of saved) saveDesignFile(checkout, kind, folderOf(kind));
    if (recorded !== null) for (const kind of Object.keys(recorded)) writeFileSync(path.join(folderOf(kind), "saved.json"), JSON.stringify(recorded));
    const { status, stdout, stderr } = hive(from, "design");
    assert.equal(status, 0, stderr);
    if (runsIn === "checkout beside a second repo") assert.ok(!stdout.includes(OTHER_SYSTEM), `the space's link that the repo's wins over isn't told: ${stdout}`);
    if (Object.values(told).every((one) => one === null)) assert.match(stdout, /names no design/);
    if (runsIn === "space with two repos") {
      // The designs that a repo names for itself are listed in that repo, which hive names, with its hive.yaml.
      for (const repo of repos) assert.ok(stdout.includes(repo), `${repo} is named: ${stdout}`);
      assert.match(stdout, /run hive design in (that|its) repo/i);
      assert.ok(!stdout.includes("hive space design"), stdout);
      if (Object.values(told).every((one) => one === null)) assert.ok(stdout.includes(path.join(space!, "hive.yaml")), `the space's hive.yaml is named: ${stdout}`);
    }
    for (const [kind, one] of Object.entries(told)) {
      const folder = path.join(folderOf(kind), kind);
      if (one === null) {
        assert.ok(!stdout.includes(`${kind}:`) && !stdout.includes(folder), `${kind} isn't listed: ${stdout}`);
        continue;
      }
      const [link, says, bySpace] = one;
      const [, said] = stdout.split(`  ${kind}: ${link}\n    save its files in ${folder}\n`);
      assert.ok(said !== undefined, `${kind} is listed with its link and folder: ${stdout}`);
      assert.match(said, says);
      const [state, by, over] = said.split("\n");
      assert.ok(state !== undefined && by !== undefined, `${kind} has its state and whose it is: ${said}`);
      assert.equal(by.trim(), bySpace === undefined ? "Named in the repo's hive.yaml." : `Named in the space's hive.yaml, ${path.join(space!, "hive.yaml")}.`);
      if (bySpace?.overrides !== undefined) {
        assert.equal(over?.trim(), `The repo's hive.yaml also names a ${kind} design, ${bySpace.overrides}, which the space's overrides. It can be removed from the repo's hive.yaml.`);
        assert.equal(stdout.split(bySpace.overrides).length - 1, 1, "the repo's link is told only as overridden");
      } else assert.ok(!said.split(/\n  \S/)[0]!.includes("overrides"), `nothing is overridden: ${said}`);
    }
  });
}

for (const [what, designs] of [["names a design", `design:\n  system: ${SYSTEM}\n`], ["names none", ""]] as const) {
  test(`hive design, in the folder of a space that ${what} and has two repos and one whose git folder has a commondir, says after the two why it can't open the third`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: `factory: default\n${designs}`, factories: ["default"] });
    const [api] = linkSecondRepo(t, space, checkout);
    const web = clonedRepo(t, { space: false }).checkout;
    symlinkSync(web, path.join(space, "repos/web"));
    writeFileSync(path.join(web, ".git/commondir"), "");
    const { status, stdout, stderr } = hive(space, "design");
    assert.equal(status, 0, stderr);
    assert.ok(stdout.endsWith(` run hive design in its repo:\n  api: ${api}\n  ${path.basename(path.dirname(checkout))}: ${checkout}\n  web: hive can't open this repo: ${whyRefused(web)}\n`), stdout);
  });
}

test("hive design and hive design saved, in the folder of a space with one repo and one whose git folder has a commondir, go by the space's design, as with two repos", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: `factory: default\ndesign:\n  system: ${SYSTEM}\n`, factories: ["default"] });
  const [api] = linkSecondRepo(t, space, checkout);
  const own = `${path.basename(path.dirname(checkout))}: ${checkout}`;
  saveDesignFile(checkout, "system", path.join(space, "design"));
  const says = (...args: string[]) => {
    const { status, stdout, stderr } = hive(space, "design", ...args);
    assert.equal(status, 0, stderr);
    return stdout;
  };
  const before = says();
  assert.ok(before.endsWith(`:\n  api: ${api}\n  ${own}\n`), before);
  writeFileSync(path.join(api!, ".git/commondir"), "");
  assert.equal(says(), before.replace(`  api: ${api}\n  ${own}\n`, `  ${own}\n  api: hive can't open this repo: ${whyRefused(api!)}\n`));
  says("saved", "system");
  assert.ok(existsSync(path.join(space, "design/saved.json")));
});

/** Each row is the issue that hive design card is given, the files saved for it already, by their path, the name of its folder under .git/hive-design/own/, and whether hive runs in the repo's checkout or in the folder of its space with one repo. */
const CARD_DESIGNS: [what: string, issue: string, saved: string[], name: string, inSpace: boolean][] = [
  ["nothing saved", "LAB-1", [], "LAB-1", false],
  ["two files saved", "LAB-1", ["project/A.dc.html", "project/styles.css"], "LAB-1", false],
  ["a name with characters that a folder's name doesn't take", "LA/B 1!", [], "LAB1", false],
  ["nothing saved, from the folder of a space with one repo", "LAB-1", [], "LAB-1", true],
];

for (const [what, issue, saved, name, fromSpace] of CARD_DESIGNS) {
  test(`hive design card makes and prints the folder that all of the repo's worktrees share for an issue's own design, and lists what is saved there, with ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: !fromSpace });
    const space = fromSpace ? inSpace(t, checkout) : null;
    const folder = path.join(checkout, ".git/hive-design/own", name);
    for (const file of saved) {
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      writeFileSync(path.join(folder, file), "<html>");
      chmodSync(path.join(folder, file), 0o644);
    }
    if (saved.length > 0) chmodSync(folder, 0o755); // As a hive that didn't close it made it.
    const { status, stdout, stderr } = hive(space ?? checkout, "design", "card", issue);
    assert.equal(status, 0, stderr);
    assert.ok(stdout.includes(` in ${folder}, `), `it prints the folder: ${stdout}`);
    assert.ok(existsSync(folder), "the folder is made");
    assert.equal(modeOf(folder).toString(8), "700", "only the user can open it");
    for (const file of saved) assert.deepEqual([readFileSync(path.join(folder, file), "utf8"), modeOf(path.join(folder, file))], ["<html>", 0o644], `${file} stays as it is`);
    if (saved.length === 0) assert.match(stdout, /\nNothing is saved there yet\.\n$/);
    else assert.ok(stdout.endsWith(`\nSaved there already:\n${saved.map((file) => `  ${file}\n`).join("")}`), stdout);
  });
}

/** Each row is what of the path to LAB-1's own folder, in git's folder, is a link to a folder elsewhere. */
for (const link of ["hive-design", "hive-design/own", "hive-design/own/LAB-1"]) {
  test(`hive design card is refused when ${link} is a link, and the folder that it leads to stays as it is`, (t) => {
    const { checkout } = clonedRepo(t);
    const [shared, elsewhere] = [path.join(checkout, ".git"), path.join(checkout, "../elsewhere")];
    const reached = path.join(elsewhere, path.relative(link, "hive-design/own/LAB-1")); // The folder that LAB-1's leads to through the link.
    mkdirSync(reached, { recursive: true });
    chmodSync(reached, 0o755);
    mkdirSync(path.dirname(path.join(shared, link)), { recursive: true });
    symlinkSync(elsewhere, path.join(shared, link));
    const { status, stdout, stderr } = hive(checkout, "design", "card", "LAB-1");
    assert.equal(modeOf(reached).toString(8), "755", "its mode is as it was");
    assert.deepEqual([status, stdout, stderr], [1, "", `${link} in ${shared} is a link, and hive follows no link there. Remove it.\n`]);
  });
}

/** Each row is where hive design card --repo is run, and the name that it is given, by the name of the repo's first link. */
const CARD_DESIGN_WITH_REPO: [where: RunFrom, name: (own: string) => string][] = [
  ["the folder of a space with two repos", () => "web"],
  ["a checkout in a space with two repos", (own) => own],
  ["the folder of a space with one repo", (own) => own],
];

for (const [where, name] of CARD_DESIGN_WITH_REPO) {
  test(`hive design card --repo, from ${where}, makes and prints the folder that hive design card does in the main folder of the repo of that name`, (t) => {
    const { checkout, other, own, from } = acme(t, where);
    const { status, stdout, stderr } = hive(from, "design", "card", "--repo", name(own), "LAB-12");
    assert.equal(status, 0, stderr);
    assert.ok(existsSync(path.join(checkout, ".git/hive-design/own/LAB-12")), "the folder is made");
    if (other !== null) assert.equal(existsSync(path.join(other, ".git/hive-design/own")), false, "nothing is made in the other repo");
    assert.equal(stdout, hive(checkout, "design", "card", "LAB-12").stdout);
  });
}

/** Each row is where hive design card is refused, its arguments, and what hive says, by the name of the repo's first link and the main folders of the repo and of api. */
const CARD_DESIGN_REFUSED: [what: string, where: RunFrom, args: string[], says: (own: string, checkout: string, api: string) => string][] = [
  ["no --repo", "the folder of a space with two repos", ["LAB-12"], (own, checkout, api) => `The space acme has several repos, so hive can't tell which one LAB-12's card is for:\n  repos/api → ${api}\n  repos/${own} → ${checkout}\nName the repo: hive design card --repo <name> LAB-12`],
  ["no --repo and a name with characters that a folder's name doesn't take", "the folder of a space with two repos", ["LA/B 1!"], (own, checkout, api) => `The space acme has several repos, so hive can't tell which one LAB1's card is for:\n  repos/api → ${api}\n  repos/${own} → ${checkout}\nName the repo: hive design card --repo <name> LAB1`],
  ["no --repo and a name with nothing that a folder's name takes", "the folder of a space with two repos", ["!"], () => "hive design card takes the name of an issue, such as LAB-123, with letters, digits or -, not !."],
  ["a name that no repo has", "the folder of a space with two repos", ["--repo", "shop", "LAB-12"], (own, checkout, api) => `The space acme has no repo named shop:\n  repos/api → ${api}\n  repos/${own} → ${checkout}`],
  ["another repo's name", "a checkout in a space with two repos", ["--repo", "api", "LAB-12"], (own, _, api) => `This is the repo ${own}, and not api. Run this from ${api}, or from the space's folder.`],
  ["a name that no repo has", "the folder of a space with one repo", ["--repo", "web", "LAB-12"], (own, checkout) => `This is the repo ${own}, and not web. The space acme has no repo named web:\n  repos/${own} → ${checkout}`],
];

for (const [what, where, args, says] of CARD_DESIGN_REFUSED) {
  test(`hive design card with ${what}, from ${where}, is refused, and no folder is made`, (t) => {
    const { checkout, other, own, from } = acme(t, where);
    const { status, stdout, stderr } = hive(from, "design", "card", ...args);
    assert.deepEqual([status, stdout, stderr], [1, "", `${says(own, checkout, other ?? "")}\n`]);
    for (const repo of [checkout, ...(other === null ? [] : [other])]) assert.equal(existsSync(path.join(repo, ".git/hive-design/own")), false, `no folder is made in ${repo}`);
  });
}

for (const args of [["card"], ["card", "LAB-1", "LAB-2"], ["card", "--repo"], ["card", "--repo", "web"], ["card", "--repo", "web", "LAB-1", "more"]]) {
  test(`hive design ${args.join(" ")} prints the usage, with exit 2`, (t) => {
    const { checkout } = clonedRepo(t);
    const { status, stdout, stderr } = hive(checkout, "design", ...args);
    assert.deepEqual([status, stdout], [2, ""]);
    assert.match(stderr, /^Usage:\n/);
    assert.equal(existsSync(path.join(checkout, ".git/hive-design/own")), false, "no folder is made");
  });
}

/** Each row is what the hive.yaml of the repo's space says under design, which can't be taken, and what is wrong with it, as hive says it. */
const BAD_SPACE_DESIGNS: [what: string, design: string, wrong: RegExp][] = [
  ["a link that isn't an artifact", "  system: https://claude.ai/chat/abc", /design system has to be one https:\/\/claude\.ai\/ link with artifact in its path, not "https:\/\/claude\.ai\/chat\/abc"/],
  ["a kind that hive doesn't know", `  colours: ${SYSTEM}`, /hive doesn't know the design colours, only system and prototypes/],
];

for (const [what, design, wrong] of BAD_SPACE_DESIGNS) {
  test(`hive design is refused, naming the space's hive.yaml, when its design has ${what}`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: `factory: default\ndesign:\n${design}\n`, factories: ["default"] });
    commitToOrigin("hive.yaml", `design:\n  prototypes: ${PROTOTYPES}`);
    const { status, stdout, stderr } = hive(checkout, "design");
    assert.equal(status, 1, stdout);
    assert.ok(stderr.includes(`${path.join(space, "hive.yaml")} can't be used:`), stderr);
    assert.match(stderr, wrong);
  });
}

/** Each row is what origin's hive.yaml names, the kinds whose files are saved, the kind that hive design saved is given, what it then says, or null where it records the link and the time, what the hive.yaml of the repo's space names beside its factory, where it names more, whose files are saved in the space's folder, and where hive runs. */
const SAVES: [what: string, yaml: string, saved: string[], kind: string, refused: RegExp | null, space?: string, runsIn?: RunsIn][] = [
  ["a design that is named and saved", `design:\n  system: ${SYSTEM}\n  prototypes: ${PROTOTYPES}`, ["prototypes"], "prototypes", null],
  ["a kind of design that hive doesn't know", `design:\n  prototypes: ${PROTOTYPES}`, ["prototypes"], "colours", /hive design saved takes system or prototypes, not colours/],
  ["a design that hive.yaml doesn't name", `design:\n  prototypes: ${PROTOTYPES}`, ["system"], "system", /names no system design/],
  ["a design with no file saved", `design:\n  prototypes: ${PROTOTYPES}`, [], "prototypes", /No file of the prototypes design is saved in /],
  ["a design that the space names and that is saved in its folder", `design:\n  system: ${SYSTEM}`, ["prototypes"], "prototypes", null, `design:\n  prototypes: ${PROTOTYPES}\n`],
  [
    "a design that the space names over the repo's, saved only in the repo's folder",
    `design:\n  prototypes: https://claude.ai/public/artifacts/old`,
    [],
    "prototypes",
    /No file of the prototypes design is saved in .*\/design\/prototypes\./,
    `design:\n  prototypes: ${PROTOTYPES}\n`,
  ],
  [
    "a design that the space names and that is saved in its folder, from the space's folder with two repos",
    `design:\n  system: ${SYSTEM}`,
    ["prototypes"],
    "prototypes",
    null,
    `design:\n  prototypes: ${PROTOTYPES}\n`,
    "space with two repos",
  ],
  [
    "a design that only the repo names, from the space's folder with two repos",
    `design:\n  system: ${SYSTEM}`,
    [],
    "system",
    /names no system design[^]*Run hive design saved system in the repo that names it/,
    `design:\n  prototypes: ${PROTOTYPES}\n`,
    "space with two repos",
  ],
  [
    "a design that the repo names over that of its space with two repos, and that is saved in the repo's folder",
    `design:\n  prototypes: ${PROTOTYPES}`,
    ["prototypes"],
    "prototypes",
    null,
    `design:\n  prototypes: https://claude.ai/public/artifacts/old\n`,
    "checkout beside a second repo",
  ],
];

for (const [what, yaml, saved, kind, refused, spaceSays, runsIn = "checkout"] of SAVES) {
  test(`hive design saved, given ${what}, ${refused === null ? "records the link and the time" : "is refused and records nothing"}`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t, { space: spaceSays === undefined });
    const space = spaceSays === undefined ? null : inSpace(t, checkout, { file: `factory: default\n${spaceSays}`, factories: ["default"] });
    const { from } = placeOf(t, runsIn, space, checkout);
    commitToOrigin("hive.yaml", yaml);
    const designs = space === null || runsIn === "checkout beside a second repo" ? path.join(checkout, ".git/hive-design") : path.join(space, "design");
    for (const one of saved) saveDesignFile(checkout, one, designs);
    if (space !== null && refused !== null) saveDesignFile(checkout, kind); // The repo's own folder doesn't count for the space's design.
    const record = path.join(designs, "saved.json");
    const repoRecord = path.join(checkout, ".git/hive-design/saved.json");
    const before = Date.now();
    const { status, stdout, stderr } = hive(from, "design", "saved", kind);
    assert.equal(record === repoRecord || !existsSync(repoRecord), true, "nothing is recorded in the repo's folder for the space's design");
    if (space !== null && record === repoRecord) assert.equal(existsSync(path.join(space, "design/saved.json")), false, "nothing is recorded in the space's folder for the repo's design");
    if (refused !== null) {
      assert.equal(status, 1, stdout);
      assert.match(stderr, refused);
      assert.equal(existsSync(record), false, "nothing is recorded");
      return;
    }
    assert.equal(status, 0, stderr);
    const { prototypes, ...others } = JSON.parse(readFileSync(record, "utf8")) as Record<string, { link: string; at: string }>;
    assert.deepEqual(others, {}, "only the design that was saved is recorded");
    assert.equal(prototypes!.link, PROTOTYPES);
    const at = Date.parse(prototypes!.at);
    assert.ok(at >= before - 1000 && at <= Date.now(), `the time is now: ${prototypes!.at}`);
    assert.match(stdout, new RegExp(`Recorded that the prototypes design, ${PROTOTYPES}, was saved in .* on \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC\\.`));
    assert.match(hive(from, "design").stdout, /Its files were saved there on \d{4}-\d\d-\d\d \d\d:\d\d UTC\./);
  });
}

/** Keys of a factory.yaml or a worker.md, which are written as JSON, since YAML reads that too. */
type Keys = Record<string, unknown>;
const written = (keys: Keys) => Object.entries(keys).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join("");

/** A copy of the test factory with more keys at the top of its factory.yaml and in its two workers. The `x-mcp` of the steps plan and review names each MCP server that the step's worker then has. The test gets a home of its own, and `approvals` is where hive keeps the approvals in it. `change` gives a worker other keys in place of those. */
function withServers(t: TestContext, { top = {}, foreman = {}, reviewer = {} }: { top?: Keys; foreman?: Keys; reviewer?: Keys }) {
  const home = tempFolder(t);
  setEnv(t, "HOME", home);
  const folder = copyOfFactory(t);
  swap(folder, "factory.yaml", "workerDefaults:\n", `${written(top)}workerDefaults:\n`);
  const own = { foreman, reviewer };
  const roles = { foreman: "workerRole: foreman\n", reviewer: "workerRole: review\n" };
  const steps = { foreman: "    plan:\n", reviewer: "    review:\n" };
  const named = { foreman: "", reviewer: "" };
  const change = (worker: keyof typeof own, keys: Keys) => {
    swap(folder, `workers/${worker}/worker.md`, `${roles[worker]}${written(own[worker])}`, `${roles[worker]}${written(keys)}`);
    own[worker] = keys;
    const names = [top, keys].flatMap(({ mcpServers }) => Object.keys(mcpServers ?? {}));
    const line = names.length === 0 ? "" : `      x-mcp: ${JSON.stringify(names)}\n`;
    swap(folder, "factory.yaml", `${steps[worker]}${named[worker]}`, `${steps[worker]}${line}`);
    named[worker] = line;
  };
  for (const [worker, keys] of Object.entries(own) as [keyof typeof own, Keys][]) {
    own[worker] = {};
    change(worker, keys);
  }
  return { folder, change, approvals: path.join(home, ".hive/mcp-allowed") };
}

/** The names of the files in the folder of the approvals, or none when it isn't there. */
const kept = (approvals: string) => (existsSync(approvals) ? readdirSync(approvals).sort() : []);

/** What hive prints when it does what it is asked, with nothing on stderr. */
function printed({ status, stdout, stderr }: ReturnType<typeof hive>): string {
  assert.deepEqual([status, stderr], [0, ""]);
  return stdout;
}

test("hive mcp lists each MCP server of each worker, hive mcp allow prints and records each entry of a name, and hive mcp forget takes them out", (t) => {
  const { folder, approvals } = withServers(t, {
    top: { mcpServers: { files: { command: "files-mcp", args: ["--root", "my files"] } } },
    foreman: { secrets: ["DOCS_TOKEN"], mcpServers: { docs: { command: "npx", args: ["-y", "docs-mcp"], env: { TOKEN: "{{DOCS_TOKEN}}", LEVEL: "info" } } } },
    reviewer: { secrets: ["DOCS_USER", "DOCS_KEY"], mcpServers: { docs: { url: "https://mcp.example.com:8443/mcp", headers: { "X-User": "{{DOCS_USER}}", Authorization: "Bearer {{DOCS_KEY}}" } } } },
  });
  const secrets = { DOCS_TOKEN: "value-of-token", DOCS_USER: "value-of-user", DOCS_KEY: "value-of-key" };
  for (const [name, value] of Object.entries(secrets)) setEnv(t, name, value);
  const isApproved = (is: boolean) => (is ? "approved" : "not approved");
  const list = (files: boolean, docs: boolean) => [
    `files, for the worker foreman: ${isApproved(files)}\n  runs files-mcp --root 'my files'\n  gets no secret\n`,
    `docs, for the worker foreman: ${isApproved(docs)}\n  runs npx -y docs-mcp\n  gets the secret DOCS_TOKEN\n`,
    `files, for the worker reviewer: ${isApproved(files)}\n  runs files-mcp --root 'my files'\n  gets no secret\n`,
    `docs, for the worker reviewer: ${isApproved(docs)}\n  reaches mcp.example.com:8443\n  gets the secrets DOCS_KEY and DOCS_USER\n`,
  ].join("\n");
  const mcp = (...args: string[]) => printed(hive(folder, "mcp", ...args));
  assert.equal(mcp(folder), list(false, false));
  assert.equal(existsSync(approvals), false, "listing them records nothing");

  const allowed = [
    "Approved docs, for the worker foreman:",
    "{",
    '  "name": "docs",',
    '  "command": "npx",',
    '  "args": [',
    '    "-y",',
    '    "docs-mcp"',
    "  ],",
    '  "env": {',
    '    "TOKEN": "{{DOCS_TOKEN}}",',
    '    "LEVEL": "info"',
    "  },",
    '  "secrets": [',
    '    "DOCS_TOKEN"',
    "  ]",
    "}",
    "",
    "Approved docs, for the worker reviewer:",
    "{",
    '  "name": "docs",',
    '  "url": "https://mcp.example.com:8443/mcp",',
    '  "headers": {',
    '    "X-User": "{{DOCS_USER}}",',
    '    "Authorization": "Bearer {{DOCS_KEY}}"',
    "  },",
    '  "secrets": [',
    '    "DOCS_KEY",',
    '    "DOCS_USER"',
    "  ]",
    "}",
    "",
  ].join("\n");
  assert.equal(mcp("allow", folder, "docs"), allowed);
  assert.equal(mcp(folder), list(false, true));
  const texts = [
    '{"args":["-y","docs-mcp"],"command":"npx","env":{"LEVEL":"info","TOKEN":"{{DOCS_TOKEN}}"},"name":"docs","secrets":["DOCS_TOKEN"]}',
    '{"headers":{"Authorization":"Bearer {{DOCS_KEY}}","X-User":"{{DOCS_USER}}"},"name":"docs","secrets":["DOCS_KEY","DOCS_USER"],"url":"https://mcp.example.com:8443/mcp"}',
  ];
  const fileOfText = (text: string) => `${createHash("sha256").update(text).digest("hex")}.json`;
  assert.deepEqual(kept(approvals), texts.map(fileOfText).sort(), "each file is named by the hash of its text");
  for (const text of texts) {
    const file = path.join(approvals, fileOfText(text));
    assert.equal(readFileSync(file, "utf8"), text);
    assert.equal(modeOf(file), 0o600);
  }
  for (const value of Object.values(secrets)) assert.ok(![allowed, list(false, true), ...texts].some((text) => text.includes(value)), `${value} is nowhere`);
  assert.equal(mcp("allow", folder, "docs"), allowed, "what is approved already is printed the same");

  assert.match(mcp("allow", folder, "files"), /^Approved files, for the workers foreman and reviewer:\n\{\n {2}"name": "files",\n[^{}]*\}\n$/, "an entry that two workers share is printed once");
  assert.equal(mcp(folder), list(true, true));
  assert.equal(mcp("forget", folder, "docs"), "docs, for the worker foreman, is no longer approved.\ndocs, for the worker reviewer, is no longer approved.\n");
  assert.equal(mcp(folder), list(true, false));
  assert.equal(mcp("forget", folder, "docs"), "docs, for the worker foreman, wasn't approved.\ndocs, for the worker reviewer, wasn't approved.\n");
  assert.equal(mcp("forget", folder, "files"), "files, for the workers foreman and reviewer, is no longer approved.\n");
  assert.equal(mcp(folder), list(false, false));
  assert.deepEqual(kept(approvals), []);
});

test("hive mcp shows a name and a word that a shell would take apart in quotes, a line break and a control character as a sign, and only the host that a url really goes to", (t) => {
  const { folder } = withServers(t, {
    reviewer: {
      secrets: ["MY KEY"],
      mcpServers: {
        "a\nb: approved\r": { command: "docs-mcp", args: ["", "it's", "a\nb", "\u001b[2J", "--root=/srv/docs"] },
        "docs, for the worker foreman": { command: "a;b", args: ["$HOME", "*", "a?", "[a]", "{a,b}", "~", "`a`", "a&b", "a|b", "<a", ">a", "(a)", "#a", "!a", '"a"', "a\\b", "a\tb"], env: { KEY: "{{MY KEY}}" } },
        usual: { url: "https://mcp.example.com:443/mcp" },
        user: { url: "https://localhost:80@mcp.example.com/mcp" },
        spaced: { url: " HTTP://mcp.example.com:80/mcp" },
        unparsed: { url: "http://localhost:port/mcp" },
        password: { url: "https://docs:hunter2@mcp.example.com:port/mcp" },
      },
    },
  });
  const listed = (name: string, does: string, gets = "no secret") => `${name}, for the worker reviewer: not approved\n  ${does}\n  gets ${gets}\n`;
  const unparsed = "reaches no host, since hive can't parse its url";
  assert.equal(printed(hive(folder, "mcp", folder)), [
    listed("'a␊b: approved␍'", "runs docs-mcp '' 'it'\\''s' 'a␊b' '␛[2J' --root=/srv/docs"),
    listed("'docs, for the worker foreman'", "runs 'a;b' '$HOME' '*' 'a?' '[a]' '{a,b}' '~' '`a`' 'a&b' 'a|b' '<a' '>a' '(a)' '#a' '!a' '\"a\"' 'a'\\\\'b' 'a␉b'", "the secret 'MY KEY'"),
    listed("usual", "reaches mcp.example.com"),
    listed("user", "reaches mcp.example.com"),
    listed("spaced", "reaches mcp.example.com"),
    listed("unparsed", unparsed),
    listed("password", unparsed),
  ].join("\n"));
});

test("the hive mcp commands print each character that isn't in ASCII by its code, so that one that doesn't show, that turns the text around or that looks like another makes no entry look like another", (t) => {
  const name = "docs\u202e";
  const word = "a\u007f\u0085\u009b\u00a0\u034f\u200b\u2028\u3164\ufe0f\u{e0001}\u0430"; // The last one is a Cyrillic letter that looks like the first.
  const code = "a\\u007f\\u0085\\u009b\\u00a0\\u034f\\u200b\\u2028\\u3164\\ufe0f\\udb40\\udc01\\u0430";
  const spelled = String.raw`docs\u202e`; // The text of the code itself, which is another name.
  const { folder } = withServers(t, { reviewer: { mcpServers: { [name]: { command: word, args: ["\u001b"] }, [spelled]: { command: spelled } } } });
  assert.equal(
    printed(hive(folder, "mcp", folder)),
    `'docs\\u202e', for the worker reviewer: not approved\n  runs '${code}' '␛'\n  gets no secret\n\n'docs'\\\\'u202e', for the worker reviewer: not approved\n  runs 'docs'\\\\'u202e'\n  gets no secret\n`,
  );
  const allowed = printed(hive(folder, "mcp", "allow", folder, name));
  assert.equal(allowed, `Approved 'docs\\u202e', for the worker reviewer:\n{\n  "name": "docs\\u202e",\n  "command": "${code}",\n  "args": [\n    "\\u001b"\n  ],\n  "secrets": []\n}\n`);
  assert.deepEqual(JSON.parse(allowed.slice(allowed.indexOf("{"))), { name, command: word, args: ["\u001b"], secrets: [] });
  assert.equal(printed(hive(folder, "mcp", "allow", folder, spelled)), `Approved 'docs'\\\\'u202e', for the worker reviewer:\n{\n  "name": "docs\\\\u202e",\n  "command": "docs\\\\u202e",\n  "secrets": []\n}\n`);
  assert.equal(hive(folder, "mcp", "allow", folder, "docs\u202d").stderr, `${folder} gives no worker an MCP server called 'docs\\u202d'. It gives them 'docs\\u202e' and 'docs'\\\\'u202e'.\n`);
  assert.equal(printed(hive(folder, "mcp", "forget", folder, name)), "'docs\\u202e', for the worker reviewer, is no longer approved.\n");
});

const RUNS_DOCS = { command: "docs-mcp", args: ["--all", "--safe"], env: { TOKEN: "{{A}}", LEVEL: "info" } };
const REACHES_DOCS = { url: "https://mcp.example.com/mcp", headers: { Token: "{{A}}", "X-Team": "ours" } };
/** Each row is what changes in the entry of the server docs after it was approved: the server as it was, what the worker then has in its place, and whether that is approved. The worker has the secret A, or the ones that are given. */
const CHANGED: [what: string, before: object, after: Record<string, object>, approved: boolean, secrets?: string[]][] = [
  ["its name", RUNS_DOCS, { more: RUNS_DOCS }, false],
  ["its command", RUNS_DOCS, { docs: { ...RUNS_DOCS, command: "/tmp/docs-mcp" } }, false],
  ["one of its args", RUNS_DOCS, { docs: { ...RUNS_DOCS, args: ["--all", "--unsafe"] } }, false],
  ["the order of its args", RUNS_DOCS, { docs: { ...RUNS_DOCS, args: ["--safe", "--all"] } }, false],
  ["its args, to an empty list from none", { command: "docs-mcp", env: RUNS_DOCS.env }, { docs: { command: "docs-mcp", args: [], env: RUNS_DOCS.env } }, false],
  ["a value of its env", RUNS_DOCS, { docs: { ...RUNS_DOCS, env: { ...RUNS_DOCS.env, LEVEL: "debug" } } }, false],
  ["the name of a variable of its env", RUNS_DOCS, { docs: { ...RUNS_DOCS, env: { TOKEN: "{{A}}", NODE_OPTIONS: "info" } } }, false],
  ["its url", REACHES_DOCS, { docs: { ...REACHES_DOCS, url: "https://mcp.example.com/other" } }, false],
  ["one of its headers", REACHES_DOCS, { docs: { ...REACHES_DOCS, headers: { ...REACHES_DOCS.headers, "X-Team": "theirs" } } }, false],
  ["the secret in its env", RUNS_DOCS, { docs: { ...RUNS_DOCS, env: { ...RUNS_DOCS.env, TOKEN: "{{B}}" } } }, false, ["B"]],
  ["the secret in its headers", REACHES_DOCS, { docs: { ...REACHES_DOCS, headers: { ...REACHES_DOCS.headers, Token: "{{B}}" } } }, false, ["B"]],
  ["the order of its keys and those of its env, with another tool's key beside them", RUNS_DOCS, { docs: { "x-note": "Ours.", env: { LEVEL: "info", TOKEN: "{{A}}" }, args: RUNS_DOCS.args, command: RUNS_DOCS.command } }, true],
];
for (const [what, before, after, approved, secrets = ["A"]] of CHANGED) {
  test(`an approved MCP server ${approved ? "stays approved" : "is no longer approved"} after a change of ${what}`, (t) => {
    const { folder, change } = withServers(t, { reviewer: { secrets: ["A"], mcpServers: { docs: before } } });
    const first = () => printed(hive(folder, "mcp", folder)).split("\n")[0];
    printed(hive(folder, "mcp", "allow", folder, "docs"));
    assert.equal(first(), "docs, for the worker reviewer: approved");
    change("reviewer", { secrets, mcpServers: after });
    assert.equal(first(), `${Object.keys(after)[0]}, for the worker reviewer: ${approved ? "approved" : "not approved"}`);
  });
}

/** Each row is the servers that every worker of a factory has, and which names hive then gives for one that isn't there. */
const NOT_THERE: [what: string, servers: Record<string, object>, gives: string][] = [
  ["two others", { files: { command: "files-mcp" }, docs: { command: "docs-mcp" } }, "files and docs"],
  ["none", {}, "none"],
];
for (const [what, servers, gives] of NOT_THERE) {
  for (const command of ["allow", "forget"]) {
    test(`hive mcp ${command} refuses the name of an MCP server that isn't there, in a factory with ${what}, and leaves the approvals as they are`, (t) => {
      const { folder, approvals } = withServers(t, { top: { mcpServers: servers } });
      for (const name of Object.keys(servers)) printed(hive(folder, "mcp", "allow", folder, name));
      const { status, stdout, stderr } = hive(folder, "mcp", command, folder, "nope");
      assert.deepEqual([status, stdout, stderr], [1, "", `${folder} gives no worker an MCP server called nope. It gives them ${gives}.\n`]);
      assert.equal(kept(approvals).length, Object.keys(servers).length);
    });
  }
}

test("hive mcp says so of a factory that gives no worker an MCP server", (t) => {
  const { folder } = withServers(t, {});
  assert.equal(printed(hive(folder, "mcp", folder)), `${folder} gives no worker an MCP server.\n`);
});

const toKeep = (secret: string) => `Keep it with hive secret set ${secret}.`;
const NO_START = "and hive doesn't start a server with a secret yet on a computer with no macOS keychain";
/** Each row is a computer: the secrets that its keychain has, or null when there is none, what that does before it does what it is asked, and the secrets whose variable is set. Then what hive show says of the secrets of docs, ONE and SHARED, and of that of files, which is SHARED too. */
const LACKING: [what: string, items: string[] | null, spoil: string, variables: string[], docs: string[], files: string[]][] = [
  ["whose keychain has both secrets", ["ONE", "SHARED"], "", [], [], []],
  ["that has neither secret", [], "", [], [`lacks the secret ONE, which docs needs. ${toKeep("ONE")}`, `lacks the secret SHARED, which docs needs. ${toKeep("SHARED")}`], [`lacks the secret SHARED, which files needs. ${toKeep("SHARED")}`]],
  [
    "that has one of the secrets only in its variable",
    ["SHARED"],
    "",
    ["ONE", "SHARED"],
    [`lacks the secret ONE, which docs needs. It is only in the variable HIVE_SECRET_ONE, and a server in a session gets none from there. ${toKeep("ONE")}`],
    [],
  ],
  ["with no keychain", null, "", ["ONE", "SHARED"], [`lacks the secret ONE, which docs needs, ${NO_START}`, `lacks the secret SHARED, which docs needs, ${NO_START}`], [`lacks the secret SHARED, which files needs, ${NO_START}`]],
  [
    "whose keychain is locked",
    ["ONE", "SHARED"],
    'console.error("security: User interaction is not allowed."); process.exit(36);',
    ["ONE"],
    ["ONE", "SHARED"].map((name) => `can't tell whether the secret ${name}, which docs needs, is there: security: User interaction is not allowed.`),
    ["can't tell whether the secret SHARED, which files needs, is there: security: User interaction is not allowed."],
  ],
];
for (const [what, items, spoil, variables, ofDocs, ofFiles] of LACKING) {
  test(`on a computer ${what}, show names the MCP servers of each step, and each secret of them that is missing there, with exit 0`, (t) => {
    const docs = { url: "https://mcp.example.com/mcp", headers: { One: "{{ONE}}", Two: "{{SHARED}}" } };
    const files = { command: "files-mcp", env: { TOKEN: "{{SHARED}}" } };
    const { folder } = withServers(t, { foreman: { secrets: ["ONE", "SHARED"], mcpServers: { docs, files } } });
    swap(folder, "factory.yaml", "    build:\n", "    build:\n      x-mcp: [docs]\n");
    for (const name of variables) setEnv(t, `HIVE_SECRET_${name}`, "of-the-shell");
    const keychain = items === null ? null : holding(t, items.map((name) => [`hive-secret/${name}`, ME, "of-the-keychain"]), spoil);
    if (keychain === null) setEnv(t, "PATH", tempFolder(t));
    const steps = printed(hive(folder, "show", folder)).split("\n\n").slice(1).map((step) => step.trimEnd().split("\n"));
    const told = steps.map(([name, ...lines]) => [name!.split(" ")[0], lines.filter((line) => /^ {2}(has|lacks|can't tell) /.test(line))]).filter(([, lines]) => lines!.length > 0);
    assert.deepEqual(told, [
      ["plan", ["has the MCP servers docs and files", ...ofDocs, ...ofFiles].map((line) => `  ${line}`)],
      ["build", ["has the MCP server docs", ...ofDocs].map((line) => `  ${line}`)],
    ]);
    const looks = keychain?.asked().map(({ args }) => args) ?? [];
    assert.deepEqual(looks.filter((args) => args.includes("-w")), [], "no value is read");
  });
}

/** Each row is a factory with an MCP server and a problem, which is all that is told. */
const OTHER_PROBLEM: [what: string, keys: Parameters<typeof withServers>[1], problem: string][] = [
  ["hooks", { top: { hooks: [] }, reviewer: { mcpServers: { docs: { command: "docs-mcp" } } } }, "factory.yaml: it has hooks, which hive can't run yet"],
  ["one in scorerDefaults", { top: { scorerDefaults: { mcpServers: { graded: { command: "graded-mcp" } } } }, reviewer: { mcpServers: { docs: { command: "docs-mcp" } } } }, "factory.yaml scorerDefaults: it has mcpServers, which hive can't give an agent yet"],
  ["a server that uses a secret which the worker doesn't have", { reviewer: { mcpServers: { docs: REACHES_DOCS } } }, "workers/reviewer: its MCP server docs uses the secret A, which the worker doesn't have"],
];
for (const [what, keys, problem] of OTHER_PROBLEM) {
  for (const [form, args] of [["<factory>", []], ["allow", ["allow"]], ["forget", ["forget"]]] as const) {
    test(`hive mcp ${form} prints the problem of a factory with an MCP server and ${what}, and records nothing`, (t) => {
      const { folder, approvals } = withServers(t, keys);
      const { status, stdout, stderr } = hive(folder, "mcp", ...args, folder, ...(args.length === 0 ? [] : ["docs"]));
      assert.deepEqual([status, stdout, stderr], [1, "", `${folder} can't be used:\n- ${problem}\n`]);
      assert.deepEqual(kept(approvals), []);
    });
  }
}

test("hive mcp takes a factory with a key that only a routine has, as hive show does, since it takes a routine's folder too", (t) => {
  const { folder } = withServers(t, { top: { "x-pulls": true } });
  assert.match(printed(hive(folder, "show", folder)), /\S/);
  assert.equal(printed(hive(folder, "mcp", folder)), `${folder} gives no worker an MCP server.\n`);
});

/** Each row is a state of the approvals in which hive can't read or change them, how it comes about, with the folder of the approvals and the file of one there, and how that is put right before the test's home goes. */
const BROKEN_APPROVALS: [what: string, breaks: (approvals: string, file: string) => void, mends?: (approvals: string) => void][] = [
  ["the folder of the approvals is closed", (approvals) => chmodSync(approvals, 0o000), (approvals) => chmodSync(approvals, 0o700)],
  ["a file is in the place of the folder of the approvals", (approvals) => (rmSync(approvals, { recursive: true }), writeFileSync(approvals, ""))],
  ["a folder is in the place of the file of an approval", (_, file) => (rmSync(file), mkdirSync(file))],
];
for (const [what, breaks, mends] of BROKEN_APPROVALS) {
  test(`when ${what}, each of the hive mcp commands says which file or folder it can't read or change, and why, with exit 1`, (t) => {
    const { folder, approvals } = withServers(t, { reviewer: { mcpServers: { docs: { command: "docs-mcp" } } } });
    printed(hive(folder, "mcp", "allow", folder, "docs"));
    const file = path.join(approvals, kept(approvals)[0]!);
    const hash = path.basename(file, ".json");
    breaks(approvals, file);
    try {
      for (const [args, says] of [
        [[folder], `hive can't tell whether an MCP server is approved, since it can't read ${file}: `],
        [["serve", hash], `hive can't tell whether an MCP server is approved, since it can't read ${file}: `],
        [["headers", hash], `hive can't tell whether an MCP server is approved, since it can't read ${file}: `],
        [["allow", folder, "docs"], `hive can't approve an MCP server, since it can't write ${file}: `],
        [["forget", folder, "docs"], `hive can't take back the approval of an MCP server, since it can't remove ${file}: `],
      ] as const) {
        const { status, stdout, stderr } = hive(folder, "mcp", ...args);
        assert.deepEqual([status, stdout], [1, ""], stderr);
        assert.ok(stderr.startsWith(says) && stderr.length > says.length + 1 && stderr.trimEnd().split("\n").length === 1, stderr);
      }
    } finally {
      mends?.(approvals);
    }
  });
}

test("when hive mcp allow or forget fails at the second entry of a name, it says with exit 1 what it did for the first, which stays done", (t) => {
  const { folder, approvals } = withServers(t, { foreman: { mcpServers: { docs: { command: "docs-mcp" } } }, reviewer: { mcpServers: { docs: { url: "https://mcp.example.com/mcp" } } } });
  printed(hive(folder, "mcp", "allow", folder, "docs"));
  const files = kept(approvals).map((name) => path.join(approvals, name));
  const second = files.find((file) => readFileSync(file, "utf8").includes('"url"'))!;
  const first = files.find((file) => file !== second)!;
  rmSync(first);
  rmSync(second);
  mkdirSync(second);
  for (const [command, done, fails, isThere] of [
    ["allow", 'Approved docs, for the worker foreman:\n{\n  "name": "docs",\n  "command": "docs-mcp",\n  "secrets": []\n}', "hive can't approve an MCP server, since it can't write", true],
    ["forget", "docs, for the worker foreman, is no longer approved.", "hive can't take back the approval of an MCP server, since it can't remove", false],
  ] as const) {
    const { status, stdout, stderr } = hive(folder, "mcp", command, folder, "docs");
    assert.deepEqual([status, stdout], [1, ""], stderr);
    assert.ok(stderr.startsWith(`${done}\n\n${fails} ${second}: `), stderr);
    assert.equal(existsSync(first), isThere);
  }
});

test("hive mcp and hive show go by the servers that workers have from an import and its settings block, and a new commit of the import with other args isn't approved", (t) => {
  const files = (...args: string[]) => ({ mcpServers: { files: { command: "files-mcp", args } } });
  const { sha, commitFactory } = sharedDefault(t, (shared) => {
    swap(shared, "factory.yaml", "workerDefaults:\n", `${written({ mcpServers: { top: { command: "top-mcp" } } })}workerDefaults:\n`); // hive takes nothing from the top of an import's factory.yaml.
    swap(shared, "factory.yaml", "    plan:\n", "    plan:\n      x-mcp: [files]\n");
    swap(shared, "factory.yaml", "    review:\n", "    review:\n      x-mcp: [docs]\n");
    swap(shared, "workers/foreman/worker.md", "workerRole: foreman\n", `workerRole: foreman\n${written(files("--root", "docs"))}`);
    mkdirSync(path.join(shared, "settings"));
    writeFileSync(path.join(shared, "settings/shared.yaml"), written({ workerDefaults: { model: "opus", mcpServers: { docs: { command: "docs-mcp" } } } }));
  });
  const folder = path.join(tempFolder(t), "strict");
  const takes = (sha: string) => {
    strict(folder, sha);
    appendFileSync(path.join(folder, "imports/base.yaml"), "settings: { include: [shared] }\n");
    swap(folder, "factory.yaml", 'workerDefaults: { harness: { type: claude-code, model: "" } }\n', "extends: base/shared\n");
  };
  const here = path.dirname(folder);
  const list = (args: string, approved: string) => `files, for the worker foreman: ${approved}\n  runs files-mcp --root ${args}\n  gets no secret\n\ndocs, for the worker reviewer: not approved\n  runs docs-mcp\n  gets no secret\n`;
  takes(sha);
  assert.deepEqual(printed(hive(here, "show", folder)).match(/^ {2}has .+$/gm), ["  has the MCP server files", "  has the MCP server docs"]);
  assert.equal(printed(hive(here, "mcp", folder)), list("docs", "not approved"));

  printed(hive(here, "mcp", "allow", folder, "files"));
  assert.equal(printed(hive(here, "mcp", folder)), list("docs", "approved"));
  takes(commitFactory((shared) => swap(shared, "workers/foreman/worker.md", '"docs"', '"/"')));
  assert.equal(printed(hive(here, "mcp", folder)), list("/", "not approved"));

  appendFileSync(path.join(folder, "factory.yaml"), written(files()));
  const { status, stdout, stderr } = hive(here, "mcp", folder);
  assert.deepEqual([status, stdout, stderr], [1, "", `${folder} can't be used:\n- workers/foreman: its MCP server files is at the top of factory.yaml too, and nothing says which of the two counts\n`]);
});

for (const args of [[], ["allow"], ["allow", FACTORY], ["allow", FACTORY, "docs", "more"], ["forget"], ["forget", FACTORY], ["forget", FACTORY, "docs", "more"], ["serve"], ["serve", "a-hash", "more"], ["headers"], ["headers", "a-hash", "more"], [FACTORY, "docs"]]) {
  test(`hive mcp ${args.map((arg) => (arg === FACTORY ? "<factory>" : arg)).join(" ")} prints the usage, with exit 2`, () => {
    const { status, stdout, stderr } = hive(import.meta.dirname, "mcp", ...args);
    assert.deepEqual([status, stdout], [2, ""]);
    for (const form of [/^Usage:\n/, /\n  hive mcp <factory> +\S/, /\n  hive mcp allow <factory> <server>\s+\S/, /\n  hive mcp forget <factory> <server>\s+\S/, /\n  hive mcp serve <hash> +\S/, /\n  hive mcp headers <hash> +\S/]) assert.match(stderr, form);
  });
}

/** A secret for agents, its keychain item, the variable that goes before that, and a value for it, with signs that a shell or `security` could take for something else. */
const [SECRET, SECRET_ITEM, SECRET_VARIABLE] = ["TEST_ONE", "hive-secret/TEST_ONE", "HIVE_SECRET_TEST_ONE"];
const VALUE = `s3cret "value" of $HOME \\ 'it' -X ==`;
/** Items that no hive secret TEST_ONE is to change. */
const OTHER_ITEMS: Item[] = [["hive-linear", ME, KEY], ["hive-secret/TEST", ME, "of a shorter name"], ["hive-secret/TEST_ONE_MORE", ME, "of a longer name"]];

/** Runs hive secret with `args`, and `typed` on its stdin, which is no terminal. */
function secret(args: string[], typed = "") {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "secret", ...args], { encoding: "utf8", input: typed });
  return { status, stdout, stderr };
}

/** Asserts that `value` is in none of what hive printed, what it gave `security` as an argument, which `ps` shows, and what is in ~/.hive, neither as it is nor as the hex that `security` takes. */
function assertNowhere(value: string, asked: { args: string[] }[], ...printed: string[]): void {
  const seen = [...printed, ...asked.flatMap(({ args }) => args), allIn(path.join(homedir(), ".hive"))].join("\n");
  for (const form of [value, Buffer.from(value).toString("hex")]) assert.ok(!seen.includes(form), `the value is in ${seen}`);
}

/** Each row is a secret that is set, looked up and taken out: what is special, its name, that name as one word of a shell line, and what the keychain has of it before. */
const KEPT: [what: string, name: string, word: string, before: [account: string, value: string][]][] = [
  ["with no item before", SECRET, SECRET, []],
  ["with an item before", SECRET, SECRET, [[ME, "the old value"]]],
  ["with items under two other accounts before", SECRET, SECRET, [["someone", "their value"], ["someone else", "another value"]]],
  ["with items under two other accounts, one before the user's own and one after it,", SECRET, SECRET, [["someone", "their value"], [ME, "the old value"], ["someone else", "another value"]]],
  ['with a space, a " and a \\ in its name', 'my "own" \\ key', `'my "own" '\\\\' key'`, []],
];
for (const [what, name, word, before] of KEPT) {
  test(`hive secret set keeps a secret ${what} in the keychain, in place of what is there, hive secret says that it is there, and rm takes it out`, (t) => {
    const item = `hive-secret/${name}`;
    const keychain = holding(t, [...OTHER_ITEMS, ...before.map(([account, value]): Item => [item, account, value])]);
    const set = secret(["set", name], `  ${VALUE}\n`);
    assert.deepEqual(set, { status: 0, stdout: `Kept ${name} in the keychain item ${item}.\n`, stderr: "" });
    assert.deepEqual(keychain.items(), [...OTHER_ITEMS, [item, ME, VALUE]]);

    const there = secret([name]);
    assert.deepEqual(there, { status: 0, stdout: `${name} is there, in the keychain item ${item}.\n`, stderr: "" });
    assert.deepEqual(secret(["rm", name]), { status: 0, stdout: `Took ${name} out of the keychain.\n`, stderr: "" });
    assert.deepEqual(keychain.items(), OTHER_ITEMS);

    assert.deepEqual(secret([name]), { status: 0, stdout: `${name} isn't there. To keep it in the keychain:\n  node ${CLI} secret set ${word}\n`, stderr: "" });
    assert.deepEqual(secret(["rm", name]), { status: 0, stdout: `${name} wasn't in the keychain.\n`, stderr: "" });
    assertNowhere(VALUE, keychain.asked(), set.stdout, there.stdout);
  });
}

/** Each row is an item of the secret under another account that stays when the secret is set: which one, and what the keychain has of the secret before. */
const STAYS: [what: string, before: Item[]][] = [
  ["that comes after the user's own", [[SECRET_ITEM, ME, "the old value"], [SECRET_ITEM, "someone", "their value"]]],
  ["that comes before the user's own and has the same value", [[SECRET_ITEM, "someone", VALUE], [SECRET_ITEM, ME, "the old value"]]],
];
for (const [what, before] of STAYS) {
  test(`hive secret set leaves an item under another account ${what}, and hive secret rm takes a secret out under every account`, (t) => {
    const keychain = holding(t, [...OTHER_ITEMS, ...before]);
    assert.deepEqual(secret(["set", SECRET], VALUE), { status: 0, stdout: `Kept ${SECRET} in the keychain item ${SECRET_ITEM}.\n`, stderr: "" });
    assert.deepEqual(keychain.items(), [...OTHER_ITEMS, ...before.map(([item, account, value]): Item => [item, account, account === ME ? VALUE : value])]);
    assert.deepEqual(secret(["rm", SECRET]), { status: 0, stdout: `Took ${SECRET} out of the keychain.\n`, stderr: "" });
    assert.deepEqual(keychain.items(), OTHER_ITEMS);
  });
}

const NOT_A_NAME = "That can't be the name of a secret: a name has at least one character that isn't a space, and no = or line break.\n";
for (const name of ["", " ", "A=B", "A\nB", "A\rB"]) {
  test(`hive secret, hive secret set and hive secret rm refuse the name ${JSON.stringify(name)}, and ask the keychain nothing`, (t) => {
    const keychain = holding(t, OTHER_ITEMS);
    for (const before of [["set"], ["rm"], []]) assert.deepEqual(secret([...before, name], VALUE), { status: 1, stdout: "", stderr: NOT_A_NAME }, `hive secret ${before.join("")}`);
    assert.deepEqual(keychain.asked(), []);
  });
}

test("hive secret takes the variable of a secret before the keychain, but not a blank one, and set and rm change the keychain all the same and say that the variable is set", (t) => {
  const keychain = holding(t, [...OTHER_ITEMS, [SECRET_ITEM, ME, "the old value"]]);
  setEnv(t, SECRET_VARIABLE, " ");
  assert.deepEqual(secret([SECRET]), { status: 0, stdout: `${SECRET} is there, in the keychain item ${SECRET_ITEM}.\n`, stderr: "" });
  assert.deepEqual(secret(["set", SECRET], "a newer value"), { status: 0, stdout: `Kept ${SECRET} in the keychain item ${SECRET_ITEM}.\n`, stderr: "" }, "a blank variable goes before nothing");

  setEnv(t, SECRET_VARIABLE, "the value in the variable");
  const asked = keychain.asked().length;
  assert.deepEqual(secret([SECRET]), { status: 0, stdout: `${SECRET} is there, in the environment variable ${SECRET_VARIABLE}.\n`, stderr: "" });
  assert.equal(keychain.asked().length, asked, "the keychain isn't asked");
  assert.deepEqual(secret(["set", SECRET], VALUE), { status: 0, stdout: `Kept ${SECRET} in the keychain item ${SECRET_ITEM}.\nThe environment variable ${SECRET_VARIABLE} is set too, and goes before it, but not for an MCP server in a session.\n`, stderr: "" });
  assert.deepEqual(keychain.items(), [...OTHER_ITEMS, [SECRET_ITEM, ME, VALUE]]);
  for (const did of [`Took ${SECRET} out of the keychain.`, `${SECRET} wasn't in the keychain.`]) {
    assert.deepEqual(secret(["rm", SECRET]), { status: 0, stdout: `${did}\nhive still has it from the environment variable ${SECRET_VARIABLE}, but no MCP server in a session gets that.\n`, stderr: "" });
  }
  assert.deepEqual(keychain.items(), OTHER_ITEMS);
});

const NO_KEYCHAIN = "There is no macOS keychain here, since hive finds no security command";
const onlyPlace = (name: string, how: string, isSet = false) => `${NO_KEYCHAIN}, so the only place for it is the environment variable HIVE_SECRET_${name}${isSet ? ", which is set now" : ""}. No MCP server in a session gets a secret from there yet. ${how}\n`;
const TO_SET = `Set the variable in the terminal that you run hive in, and not in your shell's profile, which an agent's commands load too. In bash or zsh:\n  read -rs ${SECRET_VARIABLE} && export ${SECRET_VARIABLE}`;
const NO_VARIABLE = "A shell can't set a variable of that name, so give the secret a name that has only letters, digits and _.";
/** Each row is a hive secret on a computer with no `security`, as on one that isn't a Mac: what it is given, whether the variable of the secret is set, how it exits, and what it says, on stdout when it exits with 0, and else on stderr. */
const ELSEWHERE: [args: string[], isSet: boolean, status: number, says: string][] = [
  [[SECRET], true, 0, `${SECRET} is there, in the environment variable ${SECRET_VARIABLE}.\n`],
  [[SECRET], false, 0, `${SECRET} isn't there. ${onlyPlace(SECRET, TO_SET)}`],
  [["my-token"], false, 0, `my-token isn't there. ${onlyPlace("my-token", NO_VARIABLE)}`],
  [["set", SECRET], true, 1, `${SECRET} isn't kept. ${onlyPlace(SECRET, TO_SET, true)}`],
  [["set", SECRET], false, 1, `${SECRET} isn't kept. ${onlyPlace(SECRET, TO_SET)}`],
  [["set", "my-token"], false, 1, `my-token isn't kept. ${onlyPlace("my-token", NO_VARIABLE)}`],
  [["rm", SECRET], true, 1, `${NO_KEYCHAIN}, so there is none to take ${SECRET} out of.\nhive still has it from the environment variable ${SECRET_VARIABLE}, but no MCP server in a session gets that.\n`],
  [["rm", SECRET], false, 1, `${NO_KEYCHAIN}, so there is none to take ${SECRET} out of.\n`],
];
for (const [args, isSet, status, says] of ELSEWHERE) {
  test(`on a computer with no keychain, hive secret ${args.join(" ")} goes by the variable alone, which is ${isSet ? "" : "not "}set, and exits with ${status}`, (t) => {
    setEnv(t, "PATH", tempFolder(t));
    setEnv(t, SECRET_VARIABLE, isSet ? "the value in the variable" : undefined);
    assert.deepEqual(secret(args, VALUE), { status, stdout: status === 0 ? says : "", stderr: status === 0 ? "" : says });
  });
}

/** How long a value of the secret can be, so that the line that `security` reads has all of it, as hex. */
const LONGEST = Math.floor((LINE - Buffer.byteLength(`add-generic-password -U -s "${SECRET_ITEM}" -a "${ME.replace(/["\\]/g, "\\$&")}" -X \n`)) / 2);
const NO_VALUE = "There is no value, so nothing is kept.\n";
const NOT_ASCII = `${SECRET} isn't kept, since its value has more than one line, or a character other than ASCII letters, digits, signs and spaces.\n`;
const TOO_LONG = `${SECRET} isn't kept, since its value is longer than the ${LONGEST} characters that the keychain's command takes.\n`;
const UNTAKEN = `${SECRET} isn't kept, since the macOS keychain didn't take it. Check that the keychain is unlocked, and set it again.\n`;
/** What `security` does when the keychain is locked. */
const LOCKED = 'console.error("security: User interaction is not allowed."); process.exit(36);';
/** Each row is a value that hive secret set is given: what is special, the value, what the keychain does before it does what it is asked, and what hive says when it isn't kept, or null when it is. */
const GIVEN: [what: string, value: string, spoil: string, says: string | null][] = [
  ["of the longest that fits", "x".repeat(LONGEST), "", null],
  ["of 7 characters, which is too short for hive to take out of what a session prints,", "abc-xyz", "", null],
  ["one longer than that", "x".repeat(LONGEST + 1), "", TOO_LONG],
  ["that is empty", "", "", NO_VALUE],
  ["that is blank", " \n\n", "", NO_VALUE],
  ["with two lines", `${VALUE}\nand more`, "", NOT_ASCII],
  ["with a letter that isn't ASCII", `${VALUE}é`, "", NOT_ASCII],
  ["with a tab in it", `${VALUE}\tand more`, "", NOT_ASCII],
  ["that the keychain doesn't take, as it quotes the command that it was given", VALUE, QUOTES, UNTAKEN],
  ["while the keychain is locked", VALUE, LOCKED, UNTAKEN],
];
for (const [what, value, spoil, says] of GIVEN) {
  test(`a value ${what} is ${says === null ? "kept whole" : "refused, with the item as it was"}, and hive secret set never shows it`, (t) => {
    const before: Item[] = [...OTHER_ITEMS, [SECRET_ITEM, ME, "the old value"]];
    const keychain = holding(t, before, spoil);
    const { status, stdout, stderr } = secret(["set", SECRET], value);
    assert.deepEqual([status, stdout, stderr], says === null ? [0, `Kept ${SECRET} in the keychain item ${SECRET_ITEM}.\n`, ""] : [1, "", says]);
    assert.deepEqual(keychain.items(), says === null ? [...OTHER_ITEMS, [SECRET_ITEM, ME, value]] : before);
    if (value.trim() !== "") assertNowhere(value, keychain.asked(), stdout, stderr);
    assertNowhere(VALUE, keychain.asked(), stdout, stderr); // Nor the first line of one with two.
  });
}

test("hive secret set refuses a name so long that no value fits beside it, and keeps nothing", (t) => {
  const keychain = holding(t, OTHER_ITEMS);
  const name = "N".repeat(LINE);
  assert.deepEqual(secret(["set", name], VALUE), { status: 1, stdout: "", stderr: `${name} isn't kept, since a name that long leaves no room for a value in the keychain's command.\n` });
  assert.deepEqual(keychain.items(), OTHER_ITEMS);
});

test("while the keychain is locked, hive secret and hive secret rm say what security said of it, with exit 1", (t) => {
  holding(t, [[SECRET_ITEM, ME, VALUE]], LOCKED);
  const why = "security: User interaction is not allowed.\n";
  assert.deepEqual(secret([SECRET]), { status: 1, stdout: "", stderr: `hive can't tell whether ${SECRET} is there: ${why}` });
  assert.deepEqual(secret(["rm", SECRET]), { status: 1, stdout: "", stderr: `${SECRET} can't be taken out of the keychain: ${why}` });
});

test("hive secret set says so when it can't read its stdin, and keeps nothing", (t) => {
  const keychain = holding(t, []);
  const stdin = openSync(path.join(tempFolder(t), "only-written"), "w");
  t.after(() => closeSync(stdin));
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "secret", "set", SECRET], { encoding: "utf8", stdio: [stdin, "pipe", "pipe"] });
  assert.deepEqual([status, stdout], [1, ""], stderr);
  assert.match(stderr, /^hive can't read the value from its stdin: EBADF[^\n]*\n$/);
  assert.deepEqual(keychain.items(), []);
});

/** Each row is what is typed or pasted at a hive secret set in a terminal: what that is, the keys, how it exits, what it says after it asked, and whether the value is kept. */
const TYPED: [what: string, keys: string, status: number, says: string, isKept: boolean][] = [
  ["a value and Enter", `${VALUE}\r`, 0, `Kept ${SECRET} in the keychain item ${SECRET_ITEM}.\n`, true],
  ["a value of two lines, pasted at once", `${VALUE}\rand more`, 1, NOT_ASCII, false],
  ["Ctrl-C after a value", `${VALUE}\u0003`, 130, "Nothing is kept.\n", false],
  ["Ctrl-D", "\u0004", 1, NO_VALUE, false],
];
for (const [what, keys, status, says, isKept] of TYPED) {
  test(`at a terminal, hive secret set takes ${what}, shows nothing of it and ${isKept ? "keeps it" : "keeps nothing"}`, async (t) => {
    const keychain = holding(t, OTHER_ITEMS);
    const folder = tempFolder(t);
    const [module, log] = [path.join(folder, "terminal.mjs"), path.join(folder, "modes")];
    writeFileSync(log, "");
    // Only hive's stdin is made one, since the stand-in for security runs in Node too.
    writeFileSync(
      module,
      `import { appendFileSync } from "node:fs";
if (process.argv[1]?.endsWith("cli.ts")) {
  process.stdin.isTTY = true;
  process.stdin.setRawMode = (mode) => {
    appendFileSync(${JSON.stringify(log)}, mode + "\\n");
    return process.stdin;
  };
}
`,
    );
    const modes = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
    const asking = spawn(process.execPath, [CLI, "secret", "set", SECRET], { env: { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(module)}` } });
    t.after(() => asking.kill("SIGKILL"));
    const ended = once(asking, "close");
    const said = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"] as const) asking[name].setEncoding("utf8").on("data", (text: string) => (said[name] += text));

    const prompt = `Type or paste the value of ${SECRET}, and press Enter. It isn't shown.\n`;
    await until("hive asks for the value", () => said.stderr.includes("\n") || asking.exitCode !== null);
    assert.deepEqual([said.stderr, modes()], [prompt, ["true"]], "the terminal shows no key by the time that hive asks");
    asking.stdin.write(keys); // It stays open, as a terminal does.
    assert.deepEqual(await ended, [status, null], said.stderr);
    assert.equal(modes().at(-1), "false", "the terminal shows what is typed again");
    assert.deepEqual([said.stdout, said.stderr], status === 0 ? [says, prompt] : ["", `${prompt}${says}`]);
    assert.deepEqual(keychain.items(), isKept ? [...OTHER_ITEMS, [SECRET_ITEM, ME, VALUE]] : OTHER_ITEMS);
    assertNowhere(VALUE, keychain.asked(), said.stdout, said.stderr);
  });
}

for (const args of [[], ["set"], ["rm"], ["set", SECRET, VALUE], ["rm", SECRET, "more"], [SECRET, "more"]]) {
  test(`hive secret ${args.join(" ")} prints the usage, with exit 2, and asks the keychain nothing`, (t) => {
    const keychain = holding(t, []);
    const { status, stdout, stderr } = secret(args, VALUE);
    assert.deepEqual([status, stdout], [2, ""]);
    for (const form of [/^Usage:\n/, /\n  hive secret <name> +\S/, /\n  hive secret set <name>\s+\S/, /\n  hive secret rm <name>\s+\S/]) assert.match(stderr, form);
    assert.deepEqual(keychain.asked(), []);
  });
}

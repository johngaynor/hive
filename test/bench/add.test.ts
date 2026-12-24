// Starts hive: bench
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { readFactory } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { clonedRepo, copyOfFactory, linearInTurn, linearIssue, modeOf, setEnv, standInForLinear } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";
import { hive } from "../fake-cli.ts";
import "../leftovers.ts";

const [FIRST_RUN, NEWEST_RUN] = ["2026-12-03T09:00:00.000Z", "2026-12-06T09:00:00.000Z"];
const CARD = "lab-123-export-orders";
const SUITE = "name: Try\nscopeMode: task\n";
const LIST = "- [ ] A manager can download the orders.\n  Shown by: a test\n\n- [ ] Nobody else can.";
const TEXT = `Managers keep asking.\n\n**Done when:**\n\n${LIST}\n\n**Out of scope:** Filters.\n\n- Not this`;

/** A line of the log, of the newest run of the card unless `more` says otherwise. */
const line = (step: string, event: string, more: object = {}) => ({ time: NEWEST_RUN, card: CARD, run: NEWEST_RUN, step, event, ...more });
const CLEAN = [line("plan", "done", { next: "build" }), line("build", "done", { next: "review" }), line("review", "done", { next: "qa" })];
const SENT_BACK = [...CLEAN.slice(0, 2), line("review", "done", { next: "build" }), ...CLEAN.slice(1)];
const ASKED = line("plan", "needs-human");

/** What a test has other than most of them. */
interface Given {
  /** What Linear says of the issue, or null when it can't be reached. */
  issue?: Partial<Told> | null;
  log?: object[];
  /** The subject of the newest commit that the card was merged as. */
  subject?: string;
  /** How many lines that commit adds and removes. */
  lines?: [added: number, removed: number];
  /** Whether that commit adds a big binary file too. */
  binary?: true;
  /** The suite.yaml, or null for none. */
  suite?: string | null;
  /** Other files of the suite, by their paths in its folder. */
  files?: Record<string, string>;
  /** Changes what was made, just before hive runs. */
  last?: (checkout: string, folder: string, t: TestContext) => void;
}

const logIn = (checkout: string) => path.join(checkout, ".git/hive-log.jsonl");

/** Has the disk be full in each hive that the test starts, once it has written half of a text that has `word`. */
function fillDisk(t: TestContext, checkout: string, word: string): void {
  const module = path.join(path.dirname(checkout), "full.mjs");
  writeFileSync(
    module,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const write = fs.writeFileSync;
fs.writeFileSync = (file, text, ...how) => {
  if (!String(text).includes(${JSON.stringify(word)})) return write(file, text, ...how);
  write(file, String(text).slice(0, text.length / 2), ...how);
  throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
};
syncBuiltinESMExports();
`,
  );
  setEnv(t, "NODE_OPTIONS", `${process.env.NODE_OPTIONS} --import=${pathToFileURL(module)}`);
}

/** Runs hive bench add for LAB-123, or for `named`, in a repo whose history has the card merged, and gives back what it said and what there is then. */
function adding(t: TestContext, { issue = {}, log = CLEAN, subject = "feat: export orders (LAB-123) (#2)", lines = [3, 2], binary, suite = SUITE, files = {}, last }: Given = {}, named = "LAB-123") {
  setEnv(t, "GIT_COMMITTER_DATE", "2026-12-01T00:00:00Z");
  const { origin, checkout } = clonedRepo(t);
  const other = path.join(path.dirname(checkout), "other");
  const asTest = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  const commit = (day: string, message: string, text?: string) => {
    setEnv(t, "GIT_COMMITTER_DATE", `2026-12-${day}T00:00:00Z`);
    if (text !== undefined) writeFileSync(path.join(other, "orders.txt"), text);
    git(other, "add", "--all");
    git(other, ...asTest, "commit", "--quiet", "--allow-empty", `--message=${message}`);
    return git(other, "rev-parse", "HEAD");
  };
  commit("02", "feat: before the first run");
  const start = commit("04", "chore: before the newest run", "old\n".repeat(lines[1]));
  git(other, "checkout", "--quiet", "-b", "side");
  commit("05", "feat: on a side branch, nearer to the run");
  git(other, "checkout", "--quiet", "main");
  setEnv(t, "GIT_COMMITTER_DATE", "2026-12-07T00:00:00Z");
  git(other, ...asTest, "merge", "--quiet", "--no-ff", "--message=chore: merge the side branch", "side");
  commit("08", "fix: a first try (LAB-123) (#1)");
  if (binary) writeFileSync(path.join(other, "orders.bin"), "\0\n".repeat(600));
  const merged = commit("09", subject, "new\n".repeat(lines[0]));
  commit("10", "chore: a later one\n\nIt follows (LAB-123).");
  git(other, "push", "--quiet", origin, "main");
  git(checkout, "config", "remote.origin.pushurl", "git@github.com:acme/shop.git"); // Only this one, so that hive still fetches from the folder.
  writeFileSync(logIn(checkout), log.map((one) => `${JSON.stringify(one)}\n`).join(""));

  const factory = copyOfFactory(t);
  const folder = path.join(factory, "benchmarks/try");
  mkdirSync(path.join(folder, "tasks"), { recursive: true });
  for (const [name, text] of Object.entries({ ...files, ...(suite === null ? {} : { "suite.yaml": suite }) })) writeFileSync(path.join(folder, name), text);
  standInForLinear(t, checkout, issue === null ? null : linearIssue({ number: 123, title: "Export orders: as CSV", text: TEXT, closed: true, ...issue }));
  last?.(checkout, folder, t);
  /** Each file of the suite with its text. */
  const all = () => Object.fromEntries((readdirSync(folder, { recursive: true, encoding: "utf8" }) as string[]).filter((name) => statSync(path.join(folder, name), { throwIfNoEntry: false })?.isFile()).map((name) => [name, readFileSync(path.join(folder, name), "utf8")]));
  const before = all();
  const { status, stdout, stderr } = hive(checkout, "bench", "add", folder, named);
  chmodSync(folder, 0o755); // A row may have closed it.
  return { status, stdout, stderr, before, after: all(), start, merged, folder, task: () => readFactory(factory).suites[0]!.tasks.at(-1)! };
}

test("hive bench add makes a task from a closed issue, its newest run and the commit that it was merged as, and says what to check", (t) => {
  const log = [
    ...SENT_BACK.map((one) => ({ ...one, run: FIRST_RUN })),
    ...CLEAN,
    line("plan", "needs-human", { card: "lab-1234-another", run: "2026-12-08T09:00:00.000Z" }),
  ];
  const { status, stdout, stderr, start, merged, folder, task, after } = adding(t, { log, issue: { labels: [{ name: "web", group: "Repo" }, { name: "Bug" }] } });
  assert.equal(stderr, "");
  assert.equal(status, 0);
  assert.deepEqual(task(), {
    slug: "lab-123",
    title: "Export orders: as CSV",
    prompt: `LAB-123 Export orders: as CSV\n\n${TEXT}`,
    successCriteria: LIST,
    tags: ["feat", "small", "clean"],
    repo: { owner: "acme", repo: "shop", commit: start },
    card: "LAB-123",
    run: NEWEST_RUN,
    merged,
    labels: ["Repo/web", "Bug"],
  });
  assert.ok(after["tasks/lab-123.yaml"]!.includes(`\n  - github.com:acme/shop@${start}\n`), after["tasks/lab-123.yaml"]);
  assert.equal(
    stdout,
    `Made the task ${path.join(folder, "tasks/lab-123.yaml")}, and added it to ${path.join(folder, "suite.yaml")}.

Check by hand:
- The text of LAB-123 is as it is now, and may have changed since its run began at ${NEWEST_RUN}.
- A trial starts from ${start}, the newest commit on main before that run: chore: before the newest run
`,
  );
});

test("hive bench add takes an issue by its link, and a list that ends the issue's text to its last line", (t) => {
  const { stdout, stderr, task } = adding(t, { issue: { text: `**Done when:**\n${LIST}` } }, "https://linear.app/acme/issue/LAB-123/export-orders");
  assert.equal(stderr, "");
  assert.equal(task().card, "LAB-123");
  assert.equal(task().successCriteria, LIST);
  assert.ok(!stdout.includes("has no list"), stdout);
});

test("hive bench add keeps a suite.yaml that is a link as one, and the mode of the file that it leads to", (t) => {
  let kept = "";
  const { stderr, folder, task } = adding(t, {
    last: (_, folder) => {
      kept = path.join(folder, "../../kept.yaml");
      renameSync(path.join(folder, "suite.yaml"), kept);
      chmodSync(kept, 0o640);
      symlinkSync(kept, path.join(folder, "suite.yaml"));
    },
  });
  assert.equal(stderr, "");
  assert.equal(task().slug, "lab-123");
  assert.ok(lstatSync(path.join(folder, "suite.yaml")).isSymbolicLink());
  assert.equal(readFileSync(kept, "utf8"), `${SUITE}tasks:\n  - lab-123\n`);
  assert.equal(modeOf(kept), 0o640);
});

const PARENT: Told = { number: 7, title: "Orders", text: "**Done when:**\n- [ ] All of it." };

/** Each row is an issue whose own text has no list under Done when. */
const NO_LIST: [what: string, issue: Partial<Told>][] = [
  ["an issue with no Done when", { text: "Managers keep asking." }],
  ["an issue with a text under Done when, and then a list", { text: "**Done when:**\nIt works.\n\n- Not this" }],
  ["an issue with what YAML could change, such as line breaks as on Windows", { text: "One.  \r\n\r\n\tTwo: #3\r\n  \r\n--- 'four' \"five\" \\n" }],
  ["a sub-issue whose parent has the list", { text: "Managers keep asking.", parent: PARENT }],
];
for (const [what, issue] of NO_LIST) {
  test(`hive bench add takes the whole text as successCriteria for ${what}, and says so`, (t) => {
    const { stdout, stderr, task } = adding(t, { issue });
    assert.equal(stderr, "");
    const { prompt, successCriteria } = task();
    assert.ok(prompt.startsWith(`LAB-123 Export orders: as CSV\n\n${issue.text}`), prompt);
    assert.equal(prompt.includes("- [ ] All of it."), issue.parent !== undefined);
    assert.equal(successCriteria, prompt);
    assert.ok(stdout.includes("\nLAB-123 has no list under **Done when:**, so successCriteria is its whole text.\n"), stdout);
  });
}

const OLD = { "tasks/old.yaml": `title: Old\nprompt: Do it.\nsuccessCriteria: It is done.\nstartingRepoRefs: [github.com:acme/shop@${"0a1b".repeat(10)}]\n`, "tasks/older.yaml": `title: Older\nprompt: Do it.\nsuccessCriteria: It is done.\nstartingRepoRefs: [github.com:acme/shop@${"0a1b".repeat(10)}]\n` };
const REST = "x-hive:   {stop-before: [pr]}   # as it is\n";

/** Each row is what a suite.yaml has for its tasks, and what it has after. */
const TASKS: [what: string, before: string, after: string, files?: Record<string, string>][] = [
  ["no tasks", `${SUITE}${REST}# The end`, `${SUITE}${REST}# The end\ntasks:\n  - lab-123\n`],
  ["tasks with no value", `${SUITE}tasks:   # none yet\n${REST}`, `${SUITE}tasks: [lab-123]   # none yet\n${REST}`],
  ["tasks that are null", `${SUITE}tasks: null # none yet\n${REST}`, `${SUITE}tasks: [lab-123] # none yet\n${REST}`],
  ["tasks that are []", `${SUITE}tasks: []\n${REST}`, `${SUITE}tasks: [lab-123]\n${REST}`],
  ["tasks in brackets", `${SUITE}tasks: [ old,older ] # two\n${REST}`, `${SUITE}tasks: [ old,older, lab-123 ] # two\n${REST}`, OLD],
  ["tasks on lines of their own", `# A suite\n${SUITE}tasks:\n- old   # the first\n# between\n- older # the last\n# after\n\n${REST}`, `# A suite\n${SUITE}tasks:\n- old   # the first\n# between\n- older # the last\n- lab-123\n# after\n\n${REST}`, OLD],
  ["tasks on indented lines, with no line break at the end", `${SUITE}tasks:\n  -  old\n  -  older`, `${SUITE}tasks:\n  -  old\n  -  older\n  -  lab-123\n`, OLD],
  ["line breaks as on Windows", `${SUITE}tasks:\n  - old\n  - older\n${REST}`.replaceAll("\n", "\r\n"), `${SUITE}tasks:\n  - old\n  - older\n  - lab-123\n${REST}`.replaceAll("\n", "\r\n"), OLD],
];
for (const [what, suite, expected, files = {}] of TASKS) {
  test(`hive bench add puts the task at the end of a suite.yaml with ${what}, and changes nothing else in it`, (t) => {
    const { stderr, after, task } = adding(t, { suite, files });
    assert.equal(stderr, "");
    assert.equal(after["suite.yaml"], expected);
    assert.equal(task().slug, "lab-123");
  });
}

/** Each row is how the card was merged and how its run went, and the task's tags. */
const TAGS: [what: string, given: Given, tags: string[]][] = [
  ["149 lines", { lines: [100, 49] }, ["feat", "small", "clean"]],
  ["150 lines", { lines: [100, 50] }, ["feat", "medium", "clean"]],
  ["499 lines", { lines: [99, 400] }, ["feat", "medium", "clean"]],
  ["500 lines", { lines: [100, 400] }, ["feat", "large", "clean"]],
  ["5 lines and a binary file", { binary: true }, ["feat", "small", "clean"]],
  ["a qa step that sent it back after a review that didn't", { log: [...CLEAN, line("qa", "done", { next: "build" }), ...CLEAN.slice(1), line("qa", "done", { next: "pr" })] }, ["feat", "small", "clean"]],
  ["a fix with a scope", { subject: "fix(web): the export (LAB-123)" }, ["fix", "small", "clean"]],
  ["a chore that breaks something", { subject: "chore!: tidy (LAB-123)" }, ["chore", "small", "clean"]],
  ["a subject of another kind", { subject: "docs: the export (LAB-123)" }, ["small", "clean"]],
  ["a review that sent it back", { log: SENT_BACK }, ["feat", "small", "sent-back"]],
  ["a question", { log: [ASKED, ...CLEAN] }, ["feat", "small", "asked"]],
  ["a question and a review that sent it back", { log: [ASKED, ...SENT_BACK] }, ["feat", "small", "sent-back", "asked"]],
  ["only an older run that was sent back and asked", { log: [...CLEAN, ...[ASKED, ...SENT_BACK].map((one) => ({ ...one, run: FIRST_RUN }))] }, ["feat", "small", "clean"]],
];
for (const [what, given, tags] of TAGS) {
  test(`hive bench add gives a card with ${what} the tags ${tags.join(", ")}`, (t) => {
    const { stdout, stderr, task } = adding(t, given);
    assert.equal(stderr, "");
    assert.deepEqual(task().tags, tags);
    assert.equal(stdout.includes("It has no tag for the kind of change"), tags.length === 2, stdout);
  });
}

/** Each row is what hive bench add refuses, and what it then says. */
const REFUSED: [what: string, given: Given, says: RegExp, named?: string][] = [
  ["an issue when Linear can't be reached", { issue: null }, /^Couldn't reach Linear\. [^\n]*\n$/],
  ["an issue that Linear can't give, with no word of a typed text", { last: (_, __, t) => void linearInTurn(t, []) }, /^Linear couldn't give LAB-123: [^\n]*\nCheck the link or the name, [^\n]*\n$/],
  ["an issue with more relations than hive reads",{ last: (checkout, _, t) => void standInForLinear(t, checkout, { ...linearIssue({ number: 123, title: "Export orders" }), inverseRelations: { nodes: [], pageInfo: { hasNextPage: true } } }) }, /^LAB-123 has more relations than hive can read\. Take those off it that aren't needed, and try again\. hive run can also take the card's text in place of the issue\.\n$/],
  ["an issue whose title is empty", { issue: { title: "" } }, /^The task of LAB-123 would be refused:\n- tasks\/lab-123\.yaml title: /],
  ["what is no Linear issue", {}, /^hive can't read an issue from https:\/\/github\.com\/acme\/shop\/issues\/12\. /, "https://github.com/acme/shop/issues/12"],
  ["an issue with sub-issues", { issue: { subIssues: [{ number: 124, title: "A part" }] } }, /^LAB-123 has sub-issues, and hive makes no task of an issue that has any, also when it was built as a card itself\. Its sub-issues are LAB-124\.\n$/],
  ["an issue with the label Flow/research", { issue: { labels: [{ name: "research", group: "Flow" }] } }, /^LAB-123 has the label Flow\/research, and hive makes no task of an issue that has it, since its text asks a question\.\n$/],
  ["no merged commit", { issue: { number: 125 }, log: CLEAN.map((one) => ({ ...one, card: "lab-125" })) }, /^No commit on origin's main has \(LAB-125\) in its subject, /, "LAB-125"],
  ["no run in the log", { log: CLEAN.map((one) => ({ ...one, card: "lab-1234-another" })) }, /^The log of this repo has no run of LAB-123, /],
  ["a repo with no log", { last: (checkout) => rmSync(logIn(checkout)) }, /^There is no .*\/\.git\/hive-log\.jsonl, so hive can't tell when LAB-123 started\. /],
  ["a log that can't be read", { last: (checkout) => (rmSync(logIn(checkout)), mkdirSync(logIn(checkout))) }, /^.*\/\.git\/hive-log\.jsonl can't be read: EISDIR[^\n]*\n$/],
  ["a log that is a link to nothing", { last: (checkout) => (rmSync(logIn(checkout)), symlinkSync("nowhere", logIn(checkout))) }, /^.*\/\.git\/hive-log\.jsonl is a link that leads to no file\.\n$/],
  ["a run from after a commit that followed the merge", { log: CLEAN.map((one) => ({ ...one, run: "2026-12-11T09:00:00.000Z" })) }, /^The newest run of LAB-123 began at 2026-12-11T09:00:00\.000Z, after it was merged as [0-9a-f]{40}, /],
  ["a run from before every commit", { log: CLEAN.map((one) => ({ ...one, run: "2026-11-01T09:00:00.000Z" })) }, /^No commit on origin's main is from before 2026-11-01T09:00:00\.000Z, /],
  ["a run from after the merge", { log: CLEAN.map((one) => ({ ...one, run: "2026-12-09T09:00:00.000Z" })) }, /^The newest run of LAB-123 began at 2026-12-09T09:00:00\.000Z, after it was merged as [0-9a-f]{40}, /],
  ["a task that is there already", { files: { "tasks/lab-123.yaml": "title: Mine\n" } }, /^There is a file .*\/tasks\/lab-123\.yaml already\./],
  ["a task that is there as .yml", { files: { "tasks/lab-123.yml": "title: Mine\n" } }, /^There is a file .*\/tasks\/lab-123\.yml already\./],
  ["a task that the suite names already", { suite: `${SUITE}tasks: [lab-123]\n` }, /suite\.yaml has lab-123 in tasks already, with no file /],
  ["a folder with no suite.yaml", { suite: null }, /^There is no .*\/benchmarks\/try\/suite\.yaml, so that folder is no suite\./],
  ["a suite.yaml that can't be read", { suite: null, last: (_, folder) => mkdirSync(path.join(folder, "suite.yaml")) }, /^.*\/benchmarks\/try\/suite\.yaml can't be read: EISDIR[^\n]*\n$/],
  ["a suite.yaml that is a link to nothing", { suite: null, last: (_, folder) => symlinkSync("nowhere", path.join(folder, "suite.yaml")) }, /^.*\/benchmarks\/try\/suite\.yaml is a link that leads to no file\.\n$/],
  ["a suite.yaml that fails its schema", { suite: `${SUITE}seconds: 9\n` }, /^The suite has to be put right first:\n- .*suite\.yaml: must NOT have additional properties: seconds$/m],
  ["a suite.yaml in braces", { suite: "{ name: Try, scopeMode: task }\n" }, /^hive can't tell where to add lab-123 to tasks in /],
  ["an origin that isn't on GitHub", { last: (checkout) => void git(checkout, "config", "--unset", "remote.origin.pushurl") }, /^The repo's origin isn't on github\.com, /],
  ["a repo with no origin", { last: (checkout) => void git(checkout, "remote", "remove", "origin") }, /^This repo has no remote called origin, /],
  ["a suite.yaml that can't be written", { last: (_, folder) => chmodSync(path.join(folder, "suite.yaml"), 0o444) }, /^The task couldn't be written: EACCES/],
  ["a suite whose folder can't be written", { last: (_, folder) => chmodSync(folder, 0o555) }, /^The task couldn't be written: EACCES/],
  ["a disk that is full halfway through the task's file", { last: (checkout, _, t) => fillDisk(t, checkout, "successCriteria") }, /^The task couldn't be written: ENOSPC/],
  ["a disk that is full halfway through the suite.yaml", { last: (checkout, _, t) => fillDisk(t, checkout, "scopeMode") }, /^The task couldn't be written: ENOSPC/],
];
for (const [what, given, says, named] of REFUSED) {
  test(`hive bench add refuses ${what}, and changes no file`, (t) => {
    const { status, stdout, stderr, before, after } = adding(t, given, named);
    assert.match(stderr, says);
    assert.equal(stdout, "");
    assert.equal(status, 1);
    assert.deepEqual(after, before);
  });
}

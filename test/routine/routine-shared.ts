// What the tests of hive do in the routine-*.test.ts files share: hive as a
// person runs it, what a routine leaves in its repo, and a repo whose tracker
// is stood in for. It calls no test(), since test/count.ts loads it only once.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { routinesOf } from "../../src/card/overview.ts";
import type { Use } from "../../src/runner/compute.ts";
import { readEnded } from "../../src/routine/ended.ts";
import { readLines, readLog } from "../../src/card/log.ts";
import { git } from "../../src/git/git.ts";
import { cardName } from "../../src/git/worktree.ts";
import { KEY, ROUTINE, STATES, all, answered, clonedRepo, commands, fromChat, ghIssue, ghLink, inSpace, linearIssue, setEnv } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";

export const CLI = path.join(import.meta.dirname, "../../src/cli.ts");

/** Runs hive in `cwd`, as a person would. */
export function hive(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
}

/** Puts a routine called `name` in `routines`, such as the routines/ of a factory, whose description is `My own <name>` and whose prompt is `My prompt of <name>.`, and gives back its folder. */
export function addRoutine(routines: string, name: string): string {
  const folder = path.join(routines, name);
  cpSync(ROUTINE, folder, { recursive: true });
  const spec = path.join(folder, "factory.yaml");
  writeFileSync(spec, readFileSync(spec, "utf8").replace(/^description: .*$/m, `description: My own ${name}`));
  writeFileSync(path.join(folder, "stages/find.md"), `My prompt of ${name}.\n`);
  return folder;
}

/** What a routine is to leave as it was in the repo, beside its report. */
export const stateOf = (checkout: string) => [
  git(checkout, "status", "--porcelain"),
  git(checkout, "branch", "--all"),
  git(checkout, "worktree", "list", "--porcelain"),
  existsSync(`${checkout}-worktrees`),
];

/** A script for just that numbers its runs, as $n from 1 on. `here` is the folder that it is in. */
export const numbered = (script: string) => `here=$(dirname "$0"); echo run >> "$here/runs"; n=$(grep -c run "$here/runs"); ${script}`;

/** A script for claude that runs the tests `times` times, one run after another, with what hive test says in the file `said` beside it. */
export const testing = (times: number) => `here=$(dirname "$0"); i=0; while [ $i -lt ${times} ]; do i=$((i + 1)); hive test >> "$here/said" 2>&1; done`;

/** The runs of the tests that hive compute has counted. */
export const uses = () => readLines<Use>(path.join(process.env.HOME!, ".hive/compute.jsonl"));

/** What the repo's record has of the one routine that ended there: its name, how many runs passed and failed, why there is no report, and what became of its card. */
export function endedIn(checkout: string) {
  const [routine, ...others] = readEnded(checkout);
  assert.ok(routine !== undefined && others.length === 0, "the record has one routine");
  assert.ok(routine.how === undefined, "it ended with a report");
  assert.ok(existsSync(routine.file), "the record leads to the report");
  const { name, passed, failed, problem, card } = routine;
  return { name, passed, failed, problem, card };
}

/** What the panel has of the one routine that left no report there: how it ended, how many runs had ended by then, and why it failed. It began, and ended if that is known, between `from` and now. */
export async function cutShortIn(checkout: string, from: number) {
  const { running, ended } = await routinesOf(checkout);
  const [routine, ...others] = ended;
  assert.ok(routine !== undefined && others.length === 0 && running.length === 0, "the panel has one routine, and it has ended");
  assert.ok(routine.how !== undefined, "it left no report");
  const { name, how, began, time, runs, why } = routine;
  const times = [from, Date.parse(began!), ...(time === null ? [] : [Date.parse(time)]), Date.now()];
  assert.deepEqual(times, times.toSorted((a, b) => a - b));
  return { name, how, timed: time !== null, runs, why };
}

/** The log of the repo, with the times left out. */
export const logOf = (checkout: string) =>
  readLog(path.join(checkout, ".git/hive-log.jsonl")).map(({ time: _, seconds, cpu, ...rest }) => ({ ...rest, ...(cpu === undefined ? {} : { cpu: typeof cpu }), timed: seconds !== undefined }));

export const FIX = { title: "Fix the timer's test", text: "It failed in 1 of 2 runs." };
const LABEL = { id: "label", name: "research", parent: { name: "Flow" }, team: null };

/** The line of an issue that hive made of what flaky-tests found in the repo of these tests. */
export const FROM = "Made by hive's routine flaky-tests, in the repo repo.";

export const LINK = "https://linear.app/acme/issue/LAB-12";
/** The issue of FIX as Linear gives it, in the backlog. */
export const issueWith = (...labels: { name: string; group: string }[]) => linearIssue({ number: 12, title: FIX.title, state: "backlog", labels });

export const ON_GITHUB = ghLink(12);
/** What gh prints for the open issues of a repo with none of the routine's, as an account that has `permission` there. */
export const ghOpen = (permission: string) => ({ data: { repository: { nameWithOwner: "acme/api", viewerPermission: permission, issues: all([]) } } });

export type Place = "LAB" | "github";
/** What stands in for each place that hive.yaml can name answers a query that has the key in it: it has the label, and no open issue of the routine. */
const ANSWERS: Record<Place, Record<string, object>> = {
  LAB: {
    "issues(": { data: { issues: { nodes: [] } } },
    "commentCreate(": { data: { commentCreate: { success: true } } },
    "teams(": { data: { teams: { nodes: [{ id: "home", key: "LAB", name: "Lab" }] } } },
    "issueLabels(": { data: { issueLabels: { nodes: [LABEL] } } },
    "issueCreate(": { data: { issueCreate: { issue: issueWith() } } },
    "issue(": { data: { issue: issueWith({ name: "research", group: "Flow" }) } },
    // The team's statuses to do, as Linear may give them, out of order. Its others are only In Progress.
    '"type":"unstarted"': { data: { team: { states: { nodes: STATES.unstarted } } } },
    "team(": { data: { team: { states: { nodes: [{ id: "progress", name: "In Progress", position: 1 }] } } } },
    "issueUpdate(": { data: { issueUpdate: { success: true } } },
  },
  github: {
    "issues(": ghOpen("TRIAGE"),
    "label(": { data: { repository: { id: "home", nameWithOwner: "acme/api", viewerPermission: "TRIAGE", label: { id: "label", name: "Flow/research" } } } },
    "createIssue(": { data: { createIssue: { issue: { id: "id-12", number: 12, title: FIX.title, url: ON_GITHUB, state: "OPEN" } } } },
    "issueOrPullRequest(": JSON.parse(ghIssue({ number: 12, title: FIX.title })),
  },
};

/**
 * A repo in the space acme, whose own hive.yaml has `place` for its issues, with
 * an agent for flaky-tests that gives `card`. What stands in for Linear in hive's own
 * process, where the test can't, and for GitHub as gh, answers as ANSWERS says,
 * unless `has` says otherwise. The agent of the card, whose worktree is to be
 * `folder`, is at work until `finish`, and then asks. After `hold`, the agent of
 * flaky-tests does nothing until the function that it gives back is called. That
 * agent first runs the script that `meanwhile` is given, if it is.
 */
export function withPlace(t: TestContext, has: Record<string, object> = {}, key: string | undefined = KEY, card: typeof FIX | null = FIX, place: Place = "LAB") {
  // With no key in the environment, hive asks the keychain, which isn't to be the real one.
  const bin = commands(t, {
    just: "exit 0",
    security: "exit 1",
    gh: `exec "${process.execPath}" "$(dirname "$0")/gh.cjs" "$@"`,
    claude: `here=$(dirname "$0")
if [ ! -e "$here/reported" ]; then
while [ -e "$here/hold" ]; do sleep 0.05; done
[ ! -e "$here/meanwhile" ] || sh "$here/meanwhile"
touch "$here/reported"; ${testing(2)}; cat << 'EOF'
${answered("s1", { report: "One is flaky.", card })}
EOF
exit; fi
while [ -d "$here" ] && [ ! -e "$here/go" ]; do sleep 0.05; done
cat << 'EOF'
${answered("main", { status: "needs-human", handoff: "Which are to be done?" })}
EOF`,
  });
  const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
  commitToOrigin("hive.yaml", `issues: ${place}\n`);
  inSpace(t, checkout);
  const [linear, log] = ["linear.mjs", "asked.jsonl"].map((name) => path.join(path.dirname(checkout), name)) as [string, string];
  const answers = { ...ANSWERS[place], ...has };
  // As gh does, it prints an error apart, and fails.
  writeFileSync(path.join(bin, "gh.cjs"), `const { appendFileSync } = require("node:fs");
const given = process.argv.filter((_, i, all) => all[i - 1] === "-f").map((arg) => [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]);
const { query, ...variables } = Object.fromEntries(given);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ query, variables, cwd: process.cwd() }) + "\\n");
const answer = Object.entries(${JSON.stringify(answers)}).find(([part]) => query.includes(part))[1];
if (answer.errors === undefined) process.stdout.write(JSON.stringify(answer));
else {
  process.stderr.write(answer.errors[0].message);
  process.exitCode = 1;
}
`);
  writeFileSync(linear,`import { appendFileSync } from "node:fs";
const answers = Object.entries(${JSON.stringify(answers)});
globalThis.fetch = async (_, { body }) => {
  appendFileSync(${JSON.stringify(log)}, body + "\\n");
  return new Response(JSON.stringify(answers.find(([query]) => body.includes(query))[1]));
};
if (process.env.NO_RESUME && process.argv[2] === "resume") {
  console.error("It can't go on.");
  process.exit(1);
}
`);
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(linear)}`);
  setEnv(t, "LINEAR_API_KEY", key);
  return {
    checkout,
    folder: path.join(`${checkout}-worktrees`, cardName(`${place === "LAB" ? "LAB-12" : "#12"} ${FIX.title}`)),
    hold: () => {
      writeFileSync(path.join(bin, "hold"), "");
      return () => rmSync(path.join(bin, "hold"));
    },
    meanwhile: (script: string) => writeFileSync(path.join(bin, "meanwhile"), script),
    finish: () => writeFileSync(path.join(bin, "go"), ""),
    /** What Linear, or gh, was asked, and for gh, the folder that it was run in. */
    asked: () => readLines<{ query: string; variables: Record<string, unknown>; cwd?: string }>(log),
  };
}

/** How the record has the issue of FIX in each place. */
export const ISSUES: Record<Place, object> = { LAB: { name: "LAB-12", title: FIX.title, link: LINK }, github: { name: "#12", title: FIX.title, link: ON_GITHUB } };

/** Has a chat do flaky-tests on the repo in `checkout`, whose agent is to be at work until the chat has been told that the routine runs on. The chat is in that repo, or in the folder `from`, where it names the repo as `name`. Gives back what the chat was told: the process that does the routine, the file with what that prints, and the command that stops it. */
export async function doneApart(checkout: string, named?: { from: string; name: string }) {
  const { chat, printed } = await fromChat(named?.from ?? checkout, "do", ...(named === undefined ? [] : ["--repo", named.name]), "flaky-tests");
  const told = /^Running judge, with judge\.[^]*\nThe routine runs on by itself [^]* kept in (.*)\n[^\n]*:\n  (kill (\d+))\nended with 0\n$/.exec(printed);
  assert.ok(told !== null, printed);
  const [, file, stop, pid] = told as unknown as [string, string, string, string];
  remember(Number(pid));
  assert.equal(file, path.join(checkout, ".git", `hive-output-flaky-tests-${pid}.txt`));
  return { chat, file, stop, pid: Number(pid) };
}

/** What hive do printed after its report, and the folder of that as a card names it, once it is sure that the report is kept. */
export function afterReport(stdout: string): { after: string; kept: string } {
  const file = /^The report is kept in (.*)$/m.exec(stdout)?.[1];
  assert.ok(file !== undefined && readFileSync(file, "utf8").endsWith("\n\nOne is flaky.\n"), `the report is kept: ${stdout}`);
  return { after: stdout.split("\nThe output of each run is beside it.\n")[1]!, kept: `\`hive-reports/${path.basename(path.dirname(file))}\`` };
}

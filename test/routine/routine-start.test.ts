// Starts hive: do
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { isLocked, lockStart, outputOf, readRun, runnerOf } from "../../src/card/run-file.ts";
import { makeWorktree, worktreesOf } from "../../src/git/worktree.ts";
import { isGoing } from "../dispatching.ts";
import { KEY, clonedRepo, inSpace, linkSecondRepo, ownDefault, setEnv, until } from "../fake-claude.ts";
import { remember } from "../leftovers.ts";
import { CLI, FIX, FROM, ISSUES, LINK, ON_GITHUB, afterReport, doneApart, endedIn, hive, issueWith, withPlace } from "./routine-shared.ts";
import type { Place } from "./routine-shared.ts";

const NO_LABEL = "It has no label, since there is no label Flow/research there, and hive makes none.\n";

const MADE = `\nhive made the card an issue: LAB-12 ${FIX.title}, ${LINK}\n`;
/** What Linear says when it has no label for the issue. */
const UNLABELLED = { "issueLabels(": { data: { issueLabels: { nodes: [] } } }, "issue(": { data: { issue: issueWith() } } };

/** `state` is the status that the issue is made in: in Linear, the team's first to do, and on GitHub none. */
const IN_LINEAR = { made: MADE, makes: "issueCreate(", state: "todo" as string | undefined, moved: "LAB-12 is now In Progress.\n", moves: [{ issue: "id-12", state: "progress" }] };
const IN_GITHUB = { made: `\nhive made the card an issue: #12 ${FIX.title}, ${ON_GITHUB}\n`, makes: "createIssue(", state: undefined, moved: "", moves: [] };
/** What Linear says when it has the routine's label, the space's and the repo's. */
const ALL_LABELS = { "issueLabels(": { data: { issueLabels: { nodes: [["flow", "Flow", "research"], ["space", "Space", "acme"], ["repo", "Repo", "api"]].map(([id, group, name]) => ({ id, name, parent: { name: group }, team: null })) } } } };
/** Each row is the place in hive.yaml, the answers of its own that it gives, what hive says of the label, how it goes there, the labels that the issue is made with, and whether the repo's space, where its link is called api, has a second repo. The chat is then in the space's folder, and names the repo. */
const STARTED: [what: string, place: Place, has: Record<string, object>, says: string, how: typeof IN_LINEAR | typeof IN_GITHUB, labels: string | string[], two?: true][] = [
  ["a team in hive.yaml that has the label", "LAB", ALL_LABELS, "", IN_LINEAR, ["flow", "space"]],
  ["a team in hive.yaml that has the label, and --repo in the folder of a space of two repos", "LAB", ALL_LABELS, "", IN_LINEAR, ["flow", "space", "repo"], true],
  ["a team in hive.yaml that has no such label", "LAB", UNLABELLED, NO_LABEL, IN_LINEAR, []],
  ["github in hive.yaml, whose issues hive reads no labels of", "github", {}, "", IN_GITHUB, "label"],
];

for (const [what, place, has, says, { made: printedOf, makes, state, moved, moves }, labels, two] of STARTED) {
  test(`with ${what}, hive do makes the card an issue there and starts it at research, also when the chat that it was run in is killed before the routine's agent is done`, async (t) => {
    const { checkout, folder, hold, finish, asked } = withPlace(t, has, KEY, FIX, place);
    const repos = path.join(homedir(), ".hive/spaces/acme/repos");
    renameSync(path.join(repos, path.basename(path.dirname(checkout))), path.join(repos, "api"));
    if (two) inSpace(t, clonedRepo(t, { space: false }).checkout);
    const letGo = hold();
    const { chat, file, pid } = await doneApart(checkout, two && { from: path.dirname(repos), name: "api" });
    const own = path.join(`${checkout}-worktrees`, `flaky-tests-${pid}`);
    assert.ok(existsSync(own), "the routine is still going");
    process.kill(-chat.pid!, "SIGKILL");
    await once(chat, "exit");
    letGo();
    await until("the routine has ended", () => !isGoing(pid), 60);

    const said = readFileSync(file, "utf8");
    assert.ok(existsSync(folder), `no card is started: ${said}`);
    remember(runnerOf(folder) ?? assert.fail(`no hive runs the card: ${said}`));
    assert.ok(!existsSync(own), "the routine's checkout is gone");
    assert.ok(said.startsWith("Running judge, with judge."), said);
    const { after, kept } = afterReport(said);
    const starts = `${printedOf}${says}The card runs in ${folder}, on the branch card/${path.basename(folder)}, through the space acme's factory default.\n${moved}Running research, with foreman.`;
    assert.ok(after.startsWith(starts), after);
    assert.ok(after.includes(` is kept in ${outputOf(folder)}\n`), after);
    const made = asked().find(({ query }) => query.includes(makes))!;
    const text = String(made.variables.text);
    assert.ok(text.startsWith(`${FIX.text}\n\n`) && text.includes(kept), text);
    assert.ok(text.endsWith(`\n\n${FROM}`), text);
    assert.equal(made.variables.state, state);
    assert.deepEqual(made.variables.labels, labels);
    assert.deepEqual(asked().filter(({ query }) => query.includes("issueUpdate(")).map(({ variables }) => variables), moves);
    const { start, from, handoffs } = readRun(folder)!;
    assert.deepEqual([start, from, handoffs], ["research", ownDefault(path.dirname(repos)), []]);
    assert.deepEqual(endedIn(checkout).card, { what: "made", issue: ISSUES[place] });

    finish();
    await until("the run has stopped", () => !isLocked(folder));
    assert.deepEqual(readRun(folder)!.handoffs.map(({ step, text }) => [step, text]), [["research", "Which are to be done?"]]);
  });
}

const runIt = (link: string) => `\n  node ${CLI} run ${link}\n`;
const RUN_IT = runIt(LINK);

/** Each row is why the card of an issue that was made doesn't get going: what the tracker says, what else is in the way, what hive says of it, how it says to start the card, and whether its run is there by then. It is in Linear, unless `place` says otherwise. With `named`, hive is run in the space's folder, where the space has a second repo, and --repo names this one. */
const NOT_STARTED: [what: string, has: Record<string, object>, spoil: (t: TestContext, checkout: string, name: string, meanwhile: (script: string) => void) => void, why: RegExp, how: (folder: string, checkout: string) => string, left: boolean, place?: "github", named?: true][] = [
  ["Linear can't give the issue", { "issue(": { errors: [{ message: "It is down." }] } }, () => {}, /It is down\./, () => `To start it:${RUN_IT}`, false],
  ["the repo is in no space any more once the agent is at work", {}, (_, _checkout, _name, meanwhile) => meanwhile(`rm -r '${path.join(homedir(), ".hive/spaces/acme")}'`), /is in no space/, () => `To start it:${RUN_IT}`, false],
  [
    "there is such a branch already, and the issue has no label",
    UNLABELLED,
    (_, checkout, name) => git(checkout, "branch", `card/${name}`),
    /There is a branch card\/lab-12-\S+ already\./,
    () => `To start it, give the issue the label Flow/research first, since hive run goes by the issue's own labels:${RUN_IT}`,
    false,
  ],
  ["the hive that is to run it fails", {}, (t) => setEnv(t, "NO_RESUME", "yes"), /^It can't go on\.\n/, (folder) => `${LINK}\nOnce that is put right, go on with it:\n  cd "${folder}"\n  node ${CLI} resume\n`, true],
  [
    "gh can't give the issue",
    { "issueOrPullRequest(": { errors: [{ message: "It is down." }] } },
    () => {},
    /It is down\./,
    () => `To start it, at the factory's first step and not at the one that the label Flow/research leads to, since hive run reads no labels of this issue:${runIt(ON_GITHUB)}`,
    false,
    "github",
  ],
  [
    "gh can't give the issue, and --repo named the repo in the folder of a space of two repos",
    { "issueOrPullRequest(": { errors: [{ message: "It is down." }] } },
    () => {},
    /It is down\./,
    (_, checkout) => `, since hive run reads no labels of this issue:\n  cd "${checkout}"${runIt(ON_GITHUB)}`,
    false,
    "github",
    true,
  ],
];

for (const [what, has, spoil, why, how, left, place, named] of NOT_STARTED) {
  test(`when ${what}, hive do says why the card isn't started and how to start it, keeps the report and fails`, (t) => {
    const { checkout, folder, meanwhile, asked } = withPlace(t, has, KEY, FIX, place);
    spoil(t, checkout, path.basename(folder), meanwhile);
    const space = path.join(homedir(), ".hive/spaces/acme");
    if (named) linkSecondRepo(t, space, checkout);
    const { status, stdout, stderr } = named ? hive(space, "do", "--repo", path.basename(path.dirname(checkout)), "flaky-tests") : hive(checkout, "do", "flaky-tests");
    assert.equal(status, 1);
    assert.ok(afterReport(stdout).after.startsWith(place === "github" ? IN_GITHUB.made : MADE), stdout);
    assert.match(stderr, why);
    const { why: noted, ...became } = endedIn(checkout).card as { why: string };
    assert.deepEqual(became, { what: "made", issue: ISSUES[place ?? "LAB"] });
    assert.match(`${noted}\n`, why);
    assert.ok(stderr.endsWith(how(folder, checkout)), stderr);
    if (place === "github") assert.deepEqual([...new Set(asked().map(({ cwd }) => cwd))], [checkout], "gh goes by the repo that it is run in");
    assert.doesNotMatch(stderr, /make it yourself/);
    assert.equal(existsSync(folder), left);
    if (left) assert.deepEqual([readRun(folder)!.start, readRun(folder)!.handoffs, isLocked(folder)], ["research", [], false]);
    assert.deepEqual(readdirSync(path.join(checkout, ".git")).filter((name) => name.startsWith("hive-output")), []);
  });
}

test("in a chat in the folder of a space of two repos, hive do --repo does the routine on a repo that comes to be in another space too meanwhile, as in a terminal, and says why its card isn't started and how to start it from there", async (t) => {
  const { checkout, folder, hold } = withPlace(t);
  const space = path.join(homedir(), ".hive/spaces/acme");
  linkSecondRepo(t, space, checkout);
  const letGo = hold();
  const { file, pid } = await doneApart(checkout, { from: space, name: path.basename(path.dirname(checkout)) });
  inSpace(t, checkout, { name: "other" }); // From the start, hive could tell no factory, and so no routine.
  letGo();
  await until("the routine has ended", () => !isGoing(pid), 60);

  const said = readFileSync(file, "utf8");
  assert.ok(afterReport(said).after.startsWith(MADE), said);
  assert.match(said, /hive couldn't start the card\. \S+ is in more than one space/);
  assert.ok(said.endsWith(`To start it:\n  cd "${checkout}"${RUN_IT}`), said);
  assert.equal(existsSync(folder), false);
});

/** Each row is how far another start of the routine's card has got, such as by a watch, and what does that. */
const OVERTAKEN: [what: string, other: (checkout: string, name: string) => void][] = [
  ["is still going", (checkout, name) => void lockStart(checkout, name)],
  ["has made its worktree", (checkout, name) => void makeWorktree(checkout, name)],
];

for (const [what, other] of OVERTAKEN) {
  test(`when another start of the routine's card ${what}, hive do says so in one line, starts no second one and doesn't fail`, (t) => {
    const { checkout, folder, asked } = withPlace(t);
    other(checkout, path.basename(folder));
    const before = worktreesOf(checkout).worktrees;
    const { status, stdout, stderr } = hive(checkout, "do", "flaky-tests");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.equal(afterReport(stdout).after, `${MADE}Something else, such as hive watch, has started the card already, so hive do leaves it to that.\n`);
    assert.deepEqual(endedIn(checkout).card, { what: "made", issue: ISSUES.LAB });
    assert.deepEqual(worktreesOf(checkout).worktrees, before);
    assert.ok(!asked().some(({ query }) => query.includes("issueUpdate(")), "it doesn't move the issue");
  });
}

// Starts hive: run, resume
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git } from "../../src/git/git.ts";
import { outputOf, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run, Slice } from "../../src/card/run-types.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { spaceLabel } from "../../src/space/space.ts";
import { STATES, copyOfFactory, ghIssue, ghLink, leaveSpace, linearInTurn, linearIssue, newRun } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";
import { CLI, FACTORY, QUESTION, cardsIn, hive, leftSliced, stops, twoSlices } from "../fake-cli.ts";
import "../leftovers.ts";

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
      const todo = { team: { states: { nodes: STATES.unstarted } } };
      // The workspace has the label of the repo's space, which each sub-issue gets.
      const space = { issueLabels: { nodes: [{ id: "space", name: spaceLabel(checkout).slice("Space/".length), parent: { name: "Space" }, team: null }] } };
      asked = linearInTurn(t, [issue(orders), issue(orders), todo, space, { issueCreate: issue(csv) }, todo, space, { issueCreate: issue(filters) },{ issueRelationCreate: { success: true } }, issue({ ...sub, state: "backlog" }), states, { issueUpdate: { success: true } }]);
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
    // Once it has moved, its card asks, so hive reads it again to post the question there.
    if (isLinear) assert.deepEqual(asked().slice(-2).map(({ variables }) => variables), [{ issue: "id-13", state: "progress" }, { id: "LAB-13" }]);
    if (isLinear) assert.deepEqual(asked().flatMap(({ variables }) => {
      const { parent, labels } = variables as { parent?: string; labels?: string[] };
      return parent === undefined ? [] : [labels];
    }), [["space"], ["space"]], "each sub-issue has the label of the repo's space");
    const moved = isLinear ? "LAB-13 is now In Progress.\n" : "";
    const started = `
${name(13)} has started, since ${name(12)} was broken down and nothing blocks it.
The card runs in ${own}, on the branch card/${path.basename(own)}, through the factory in ${FACTORY}.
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

/** Each row is a card whose factory was expanded, the SHAs that it has of what that imported, and what these are in the command to start a sub-issue by hand. */
const EXPANDED: [what: string, imports: Run["imports"], written: string][] = [
  ["which has the SHAs that this imported", { "--a": "a".repeat(40), "o'ne&two": "b".repeat(40) }, ` --imports "--a=${"a".repeat(40)}&o%27ne%26two=${"b".repeat(40)}"`],
  ["which is from before hive kept the SHAs that this imported", undefined, ""],
];
for (const [what, imports, written] of EXPANDED) test(`the sub-issues of a card whose factory was expanded, ${what}, go through the same folder, and keep whose factory it is and those SHAs, also in the command to start one by hand`, async (t) => {
  const { gh, checkout, folder, folderOf, orders, csv, filters, made } = leftSliced(t, []);
  gh.answers = [ghIssue(orders), made(csv), made(filters), ghIssue({ ...csv, parent: orders }), ghIssue({ ...filters, parent: orders })];
  const [factory, from] = [copyOfFactory(t), path.join(path.dirname(checkout), "factories/small")];
  saveRun({ ...readRun(folder)!, factory, from, ...(imports !== undefined && { imports }) });
  git(checkout, "branch", "card/13-download-a-csv"); // So that this one can't be started.
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  const own = folderOf("14-keep-the-filters");
  await stops(own);
  assert.deepEqual([readRun(own)!.factory, readRun(own)!.from, readRun(own)!.imports], [factory, from, imports]);
  assert.ok(stdout.includes(`\nThe card runs in ${own}, on the branch card/14-keep-the-filters, through the factory in ${from}.\n`), stdout);
  assert.ok(stdout.endsWith(` Start what is yours from the repo:\n  cd "${checkout}"\n  node ${CLI} run "${factory}" <link> --from "${from}"${written}\n`), stdout);
});

test("in a repo that is in no space, hive resume breaks a card down and clears it away, and says why it starts no sub-issue", (t) => {
  const { gh, claude, checkout, folder, orders, csv, filters, link, made } = leftSliced(t, []);
  leaveSpace(checkout);
  gh.answers = [ghIssue(orders), made(csv), made(filters)];
  const { status, stdout, stderr } = hive(folder, "resume");
  assert.equal(status, 0, stderr);
  assert.deepEqual([cardsIn(checkout), git(checkout, "branch", "--format=%(refname:short)"), claude.calls().length], [[], "main", 0]);
  for (const number of [13, 14]) assert.ok(stdout.includes(`\nhive couldn't start #${number} after #12 was broken down: ${link(number)}\n${checkout} is in no space, `), stdout);
  assert.equal(stdout.match(/\n {2}hive didn't start it, so start it yourself\.\n/g)?.length, 2, stdout);
  assert.ok(stdout.includes("This card's own worktree and branch are gone."), stdout);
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

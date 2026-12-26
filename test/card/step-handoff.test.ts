// Starts hive: none
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { HiveError } from "../../src/error.ts";
import { END, readFactory } from "../../src/factory/factory.ts";
import type { Step } from "../../src/factory/factory.ts";
import { allow, entryOf, forget, hashOf } from "../../src/factory/mcp-allowed.ts";
import type { Began, Handoff } from "../../src/card/run-types.ts";
import { runStep } from "../../src/card/step.ts";
import { git } from "../../src/git/git.ts";
import { answered, clonedRepo, commitAll, copyOfFactory, fakeClaude, fickleOrigin, newRun, swap } from "../fake-claude.ts";
import type { OriginDoes } from "../fake-claude.ts";
import { nested } from "../factory/nested-shared.ts";
import { SECRETS, factory, timer } from "./step-shared.ts";

test("no session starts when GitHub can't be asked what the repo allows", async (t) => {
  const { checkout } = clonedRepo(t);
  git(checkout, "remote", "set-url", "origin", `${checkout}-gone`);
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
  await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", checkout)), (error) => {
    assert.ok(error instanceof HiveError);
    assert.match(error.message, /^GitHub couldn't be asked for the repo's default branch: ./);
    return true;
  });
  assert.equal(claude.calls().length, 0);
});

/** Each row is a call to origin that a step makes, and what origin does at each call, the first being for the default branch and the second the fetch of its newest commit. */
const HANGS_ONCE: [call: string, does: OriginDoes[]][] = [
  ["for the default branch", ["hang"]],
  ["for its newest commit", ["answer", "hang"]],
];
for (const [call, does] of HANGS_ONCE) {
  test(`the step goes on when origin gives no answer once ${call}, and then does`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    const newest = commitToOrigin(); // So that the step has to fetch it.
    const calls = fickleOrigin(t, checkout, does);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    await runStep(factory, factory.steps.build!, newRun("A card", checkout));
    assert.equal(claude.calls().length, 1);
    assert.equal(calls(), 3, "the default branch, its newest commit, and once more for the one that hung");
    assert.equal(git(checkout, "cat-file", "-t", newest), "commit");
  });
}

test("no session starts when origin gives no answer at every try, and the error says how many there were", async (t) => {
  const { checkout } = clonedRepo(t);
  const calls = fickleOrigin(t, checkout, ["hang", "hang", "hang"]);
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
  const started = Date.now();
  await assert.rejects(runStep(factory, factory.steps.build!, newRun("A card", checkout)), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(error.message, "GitHub couldn't be asked for the repo's default branch: it gave no answer in 1 second, the last of 3 tries");
    return true;
  });
  assert.ok(Date.now() - started < 3_000 + 2_000, "it waits no longer than its tries' limits, and a little for git");
  assert.equal(calls(), 3);
  assert.equal(claude.calls().length, 0);
});

/** A .claude/settings.json with a hook that runs `command`, beside one for the tool Bash. */
const settingsWith = (command: string) => {
  const hooks = [{ hooks: [{ type: "command", command }] }];
  return { hooks: { SessionStart: hooks, PreToolUse: hooks }, permissions: { allow: ["Bash(just deploy)"], defaultMode: "bypassPermissions", deny: ["Read(secrets)"], ask: ["WebSearch"] } };
};

/** Each row is a step, the commands that each of the hooks of hive's own that its agent gets before a tool is used runs on, or undefined for every one, the keys that the settings on origin have beside those of settingsWith, of which only effortLevel is handed on, and whether the repo's own hooks are, which they are by default. */
const HOOKS: [step: string, own: (string | undefined)[], more?: { effortLevel?: string; [key: string]: unknown }, theirs?: boolean][] = [
  ["research", ["Bash(hive test:*)", undefined]],
  ["build", ["Bash(hive test:*)", undefined]],
  ["review", [undefined]],
  ["build", ["Bash(hive test:*)", undefined], { disableAllHooks: true }, false],
  ["build", ["Bash(hive test:*)", undefined], { disableAllHooks: false }],
  ["build", ["Bash(hive test:*)", undefined], { allowManagedHooksOnly: true, allowManagedPermissionRulesOnly: true, effortLevel: "high" }],
  // Claude Code runs these only for someone at the keyboard, as in a session that hive take opened.
  ["build", ["Bash(hive test:*)", undefined], { statusLine: { type: "command", command: "./status.sh" }, subagentStatusLine: { type: "command", command: "./status.sh" }, fileSuggestion: { type: "command", command: "./files.sh" }, effortLevel: "high" }],
];

for (const [step, own, more = {}, theirs = true] of HOOKS) {
  const also = Object.keys(more).length === 0 ? "" : `, with ${JSON.stringify(more)} there ${theirs ? "and all of its hooks" : "but none of its hooks"}`;
  test(`the session of ${step} gets the settings on origin's default branch, less what they allow, and not those of its own branch${also}`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    const real = settingsWith("echo real");
    commitToOrigin(".claude/settings.json", JSON.stringify({ ...real, ...more }));
    mkdirSync(path.join(checkout, ".claude"));
    writeFileSync(path.join(checkout, ".claude/settings.json"), JSON.stringify(settingsWith("echo mine")));
    commitAll(checkout);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done.", next: "pr" })]);
    await runStep(factory, factory.steps[step]!, newRun("A card", checkout));

    const { args } = claude.calls()[0]!;
    assert.deepEqual(args.filter((arg) => arg.startsWith("--setting-sources")), ["--setting-sources="], "Claude Code reads none itself");
    assert.ok(args.includes("--strict-mcp-config"), "it loads none of the MCP servers of whoever runs it");
    const settings = JSON.parse(args.find((arg) => arg.startsWith("--settings="))!.slice("--settings=".length));
    assert.deepEqual(Object.keys(settings).sort(), ["disableSkillShellExecution", ...("effortLevel" in more ? ["effortLevel"] : []), "hooks", "permissions", "sandbox"], "no key that could turn off a hook or a rule of hive's, or that runs a program for the human");
    assert.equal(settings.effortLevel, more.effortLevel);
    const { PreToolUse, ...others } = settings.hooks;
    const before = theirs ? real.hooks.PreToolUse : [];
    assert.deepEqual(others, theirs ? { SessionStart: real.hooks.SessionStart } : {});
    assert.deepEqual(PreToolUse.slice(0, before.length), before);
    assert.deepEqual(PreToolUse.slice(before.length).map((entry: { hooks: { if?: string }[] }) => entry.hooks[0]!.if), own);
    assert.equal(PreToolUse.at(-1).matcher, "Bash|Monitor", "the last is the guard");
    assert.match(PreToolUse.at(-1).hooks[0].command, /\/src\/agent\/guard\.ts' /);
    assert.deepEqual(settings.permissions, { deny: ["Read(secrets)", ...SECRETS], ask: ["WebSearch"] });
  });
}

test("a step with one way on takes it without asking, and a step that isn't done goes nowhere", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Built." })]);
  assert.equal((await runStep(factory, factory.steps.build!, newRun("A card", claude.folder))).next, "review");
  assert.doesNotMatch(claude.calls()[0]!.message, /\*\*next:\*\*/);

  for (const status of ["failed", "needs-human"] as const) {
    const stopping = fakeClaude(t, [answered("s1", { status, handoff: "It can't be reviewed.", next: "pr" })]);
    const { next, needsHuman } = await runStep(factory, factory.steps.review!, newRun("A card", stopping.folder));
    assert.deepEqual([next, needsHuman], [null, status === "needs-human"]);
  }
});

/** A step audit of the worker auditor, which can lead back to itself, with steps of auditor, checker and lead inside it, and deep, a step of checker with steps inside it. After it comes more, another of auditor's. The test gives auditor and lead the MCP server docs. */
const SCOPES = `blueprint:
  worker: lead
  start: { to: triage }
  stages:
    triage: { worker: lead, prompt: Triage it., to: audit }
    audit:
      worker: auditor
      start: { to: first }
      stages:
        first: { worker: auditor, prompt: Audit it., to: second }
        second:
          worker: auditor
          prompt: Audit it again.
          to: [{ stage: third, when: On. }, { stage: deep, when: Deeper. }, { stage: fix, when: Broken. }, { stage: count, when: Many. }, { stage: read, when: Unknown. }, { stage: seek, when: Kept elsewhere. }, { stage: ask, when: Told elsewhere. }, { stage: either, when: Else. }]
        third:
          worker: auditor
          prompt: Conclude.
          gates: { ok: { prompt: OK?, outputs: A yes. } }
          to: [{ stage: second, when: Again. }, { stage: end, when: Done. }]
        either: { worker: auditor, prompt: Choose., to: [{ stage: first, when: Over. }, { stage: end, when: Done. }] }
        read: { worker: auditor, x-web: true, prompt: Look it up., to: third }
        seek: { worker: auditor, x-mcp: [docs], prompt: Find it., to: third }
        ask: { worker: lead, x-mcp: [docs], prompt: Ask for it., to: fix }
        count: { worker: checker, prompt: Count it., to: third }
        fix: { worker: lead, prompt: Fix it., to: third }
        deep:
          worker: checker
          start: { to: probe }
          stages:
            probe: { worker: checker, prompt: Probe it., to: peek }
            peek: { worker: auditor, prompt: Peek at it., to: end }
          to: third
      to: [{ stage: audit, when: Once more. }, { stage: more, when: Elsewhere. }, { stage: end, when: Enough. }]
    more:
      worker: auditor
      start: { to: other }
      stages:
        other: { worker: auditor, prompt: Audit the rest., to: end }
      to: end
`;
/** A hand-off of `step`, whose session is s<n> for the nth of a row, and where the card went next. */
type Went = [step: string, next: string | null, more?: Partial<Handoff>];
const NOTE = { problem: "conflict", commit: "abc", text: "It conflicts with main." };

/** Each row is the hand-offs so far, the step that runs now, and the session that it carries on, if any. A hand-off with no `heard` is one that an older hive saved. */
const SESSIONS: [what: string, went: Went[], step: string, resumed: string | undefined][] = [
  ["of the scope's own worker after its last step there", [["triage", "first"], ["first", "second"]], "second", "s2"],
  ["that runs again once the human answered it", [["first", null, { needsHuman: true, answers: ["yes"] }]], "first", "s1"],
  ["that runs again after it failed", [["first", "second"], ["second", null]], "second", "s2"],
  ["that runs again for a change asked for at its gate, though its next leaves the scope", [["second", "third"], ["third", "first", { answers: ["Say more."] }]], "third", "s2"],
  ["that an edge inside the scope leads back to", [["second", "third"], ["third", "second", { answers: ["approve"] }]], "second", "s2"],
  ["after steps of a scope inside this one, one of them of the same worker", [["second", "probe"], ["probe", "peek"], ["peek", "third"]], "third", "s1"],
  ["that the outer step leads back to right away", [["second", "third"], ["third", "first", { answers: ["approve"] }]], "first", undefined],
  ["later in the stay after that", [["third", "first", { answers: ["approve"] }], ["first", "second"]], "second", "s2"],
  ["that both an edge inside the scope and the outer step lead to, which counts as staying", [["second", "either"], ["either", "first"]], "first", "s2"],
  ["after the card was at its end and the watch sent it back to a step of the main agent in the scope", [["fix", "third"], ["third", END, { answers: ["approve"], note: NOTE }], ["fix", "third"]], "third", undefined],
  ["in another scope of the same worker", [["second", "third"], ["third", "other", { answers: ["approve"] }]], "other", undefined],
  ["of the main agent inside the scope", [["triage", "first"], ["first", "second"], ["second", "fix"]], "fix", "s1"],
  ["of a third worker inside the scope, also when it was there before", [["count", "third"], ["third", "second", { answers: ["approve"] }], ["second", "count"]], "count", undefined],
  ["of the outer scope's worker in a scope of another's", [["first", "second"], ["second", "probe"], ["probe", "peek"]], "peek", undefined],
  ["after another step of its worker that had the web", [["second", "read"], ["read", "third"]], "third", undefined],
  ["that has the web and runs again", [["second", "read"], ["read", null, { needsHuman: true, answers: ["yes"] }]], "read", "s2"],
  ["after another step of its worker that had an MCP server", [["second", "seek"], ["seek", "third"]], "third", undefined],
  ["of the main agent after another step of it that had an MCP server", [["triage", "first"], ["first", "second"], ["second", "ask"], ["ask", "fix"]], "fix", undefined],
  ["that has an MCP server and runs again", [["second", "seek"], ["seek", null, { needsHuman: true, answers: ["yes"] }]], "seek", "s2"],
  ["of the scope's own worker after one that hive skipped",[["first", "second"], ["second", "third", { skipped: true }]], "third", "s1"],
  ["of the scope's own worker after a skipped one that has the web", [["second", "read"], ["read", "third", { skipped: true }]], "third", "s1"],
  ["that has an MCP server and led to one with the web in the same session of an older hive", [["seek", "read", { session: "s1" }], ["read", "seek", { session: "s1" }]], "seek", undefined],
  ["after two in one session of an older hive, the first of which has the web", [["read", "second", { session: "s1" }], ["second", "third", { session: "s1" }]], "third", undefined],
  ["after two in one session that say that nothing was heard, though the first has the web by now", [["read", "second", { session: "s1", heard: null }], ["second", "third", { session: "s1", heard: null }]], "third", "s1"],
  ["after one that says that nothing was heard, in the session of an older hive's that has the web by now", [["read", "second", { session: "s1" }], ["second", "third", { session: "s1", heard: null }]], "third", "s1"],
  ["after one of an older hive that has the web, in the session of one that says that nothing was heard", [["second", "read", { session: "s1", heard: null }], ["read", "third", { session: "s1" }]], "third", undefined],
  ["that has an MCP server and says so, and led to one of an older hive with the web in the same session", [["seek", "read", { session: "s1", heard: "seek" }], ["read", "seek", { session: "s1" }]], "seek", undefined],
  ["that has an MCP server, says so and runs again, in the session of an older hive's that has the web by now", [["read", "seek", { session: "s1" }], ["seek", null, { session: "s1", heard: "seek", needsHuman: true, answers: ["yes"] }]], "seek", "s1"],
  ["after one that says that nothing was heard, in a session that an earlier one says a crashed step had the web in", [["first", "second", { session: "s1", heard: "read" }], ["second", "third", { session: "s1", heard: null }]], "third", undefined],
];
/** A copy of the test factory with SCOPES, whose workers auditor and lead have the MCP server docs, which is approved until the test ends. */
function withScopes(t: TestContext): string {
  const folder = nested(copyOfFactory(t), SCOPES);
  const docs = { command: "docs-mcp" };
  for (const worker of ["lead", "auditor"]) swap(folder, `workers/${worker}/worker.md`, "---\n", `---\nmcpServers: ${JSON.stringify({ docs })}\n`);
  allow(entryOf("docs", docs));
  t.after(() => forget(hashOf(entryOf("docs", docs))));
  return folder;
}
/** What claude prints in a session of that id that has docs, and that ends so. */
const withDocs = (session: string, answer: Parameters<typeof answered>[1]) => `${JSON.stringify({ type: "system", subtype: "init", session_id: session, mcp_servers: [{ name: "docs", status: "connected" }] })}\n${answered(session, answer)}`;
/** What claude was given with `flag`, if anything. It is given it once at most. */
function givenIn({ args }: { args: string[] }, flag: string): string | undefined {
  const given = args.filter((arg) => arg.startsWith(flag));
  assert.ok(given.length <= 1, given.join("\n"));
  return given[0]?.slice(flag.length);
}
/** The session that claude was told to carry on, if any. */
const resumedIn = (call: { args: string[] }) => givenIn(call, "--resume=");
/** The id that claude was told to give a new session, if any. */
const newIn = (call: { args: string[] }) => givenIn(call, "--session-id=");
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

for (const [what, went, step, resumed] of SESSIONS) {
  test(`a step ${what} ${resumed === undefined ? "gets a fresh session, by the id that hive says it begins" : "carries on a session, which hive says it begins"}`, async (t) => {
    const its = readFactory(withScopes(t));
    const claude = fakeClaude(t, [withDocs("new", { status: "done", handoff: "Done.", next: its.steps[step]!.next[0]!.step })]);
    const handoffs = went.map(([step, next, more], i): Handoff => ({ step, text: "Did it.", next, needsHuman: false, ...(more?.skipped ? {} : { session: `s${i + 1}` }), answers: [], ...more }));
    const told: Began[] = [];
    const from = new Date().toISOString();
    const { heard } = await runStep(its, its.steps[step]!, { ...newRun("A card", claude.folder), handoffs }, { begins: (began) => told.push(began) });
    const call = claude.calls()[0]!;
    assert.equal(resumedIn(call), resumed);
    if (resumed === undefined) assert.match(newIn(call) ?? "no id", UUID);
    else assert.equal(newIn(call), undefined);
    const at = told[0]?.at ?? "never";
    assert.ok(from <= at && at <= new Date().toISOString(), `it began at ${at}`);
    assert.deepEqual(told, [{ step, session: resumed ?? newIn(call), at, after: handoffs.length, ...(heard === null ? {} : { heard: true }) }]);
  });
}

/** Takes what a step has at the start of its keys, before its prompt, out of the factory in `folder`. */
const losing = (had: string, prompt: string) => (folder: string) => swap(folder, "factory.yaml", `${had}, prompt: ${prompt}`, `prompt: ${prompt}`);
/** Puts it there. */
const gaining = (has: string, prompt: string) => (folder: string) => swap(folder, "factory.yaml", `prompt: ${prompt}`, `${has}, prompt: ${prompt}`);
/** Gives the steps second and seek of SCOPES to the worker checker, and seek no MCP server. */
const givingAway = (folder: string) => {
  swap(folder, "factory.yaml", "worker: auditor\n          prompt: Audit it again.", "worker: checker\n          prompt: Audit it again.");
  swap(folder, "factory.yaml", "seek: { worker: auditor, x-mcp: [docs]", "seek: { worker: checker");
};

/** Each row is what a step before the last one had, and how the factory changes while the card is under way, right before the step `at`, counted from 0. Then the steps that run, whether each asks the human, who then answers, the session that it carries on, if any, and whether Claude Code no longer has that one, so that a new one takes its place. The new session of the nth of them is s<n>. */
const CHANGED: [what: string, change: (folder: string) => void, ran: [step: string, asks: boolean, resumed?: string, isGone?: boolean][], at?: number][] = [
  ["an MCP server, also when the factory has lost that since", losing("x-mcp: [docs]", "Find it."), [["seek", false], ["third", false]]],
  ["an MCP server as the main agent's, also when the factory has lost that since", losing("x-mcp: [docs]", "Ask for it."), [["ask", false], ["fix", false]]],
  ["the web, also when the factory has lost that since", losing("x-web: true", "Look it up."), [["read", false], ["third", false]]],
  ["an MCP server, also when that ran again in its own session once the factory had lost it", losing("x-mcp: [docs]", "Find it."), [["seek", true], ["seek", false, "s1"], ["third", false]]],
  ["an MCP server, also when only the first step of that session is still its worker's", givingAway, [["first", false], ["second", false, "s1"], ["seek", false, "s1"], ["third", false]], 3],
  ["neither, also when the factory has given it the web since", gaining("x-web: true", "Audit it."), [["first", false], ["second", true, "s1"], ["second", false, "s1"], ["third", false, "s1"]], 2],
  ["an MCP server only in a session that Claude Code no longer had, and that a new one took the place of once the factory had lost that server", losing("x-mcp: [docs]", "Find it."), [["seek", true], ["seek", false, "s1", true], ["third", false, "s2"]]],
];
for (const [what, change, ran, at = 1] of CHANGED) {
  test(`a step ${ran.at(-1)![2] === undefined ? "gets a fresh session" : "carries on a session"} after another of its worker that had ${what}`, async (t) => {
    const folder = withScopes(t);
    const claude = fakeClaude(t, ran.flatMap(([, asks, resumed, isGone], i) => {
      const ended = withDocs(isGone || resumed === undefined ? `s${i + 1}` : resumed, { status: asks ? "needs-human" : "done", handoff: "Did it.", next: "third" });
      return isGone ? [new Error(`No conversation found with session ID: ${resumed}`), ended] : [ended];
    }));
    let run = newRun("A card", claude.folder);
    const told: Began[] = [];
    const heard: boolean[] = [];
    for (const [i, [step, asks, , isGone]] of ran.entries()) {
      if (i === at) change(folder);
      const its = readFactory(folder, { anyForeman: true }); // As that of a card under way is read.
      const handoff = await runStep(its, its.steps[step]!, run, { begins: (began) => told.push(began) });
      heard.push(...(isGone ? [true] : []), handoff.heard !== null); // The one that is gone here had an MCP server, and the new one in its place has none.
      run.handoffs.push({ ...handoff, ...(asks && { answers: ["yes"] }) });
      run = JSON.parse(JSON.stringify(run)); // As the next hive reads it.
    }
    const calls = claude.calls();
    assert.deepEqual(calls.map(resumedIn), ran.flatMap(([, , resumed, isGone]) => (isGone ? [resumed, undefined] : [resumed])));
    assert.deepEqual(told.map((began) => [began.session, began.heard ?? false]), calls.map((call, i) => [resumedIn(call) ?? newIn(call), heard[i]]));
  });
}

const ASKED = "The check test failed, and the change doesn't explain it.\n\nGo on?";
const clock = { title: "Fix the test of the clock", text: "It printed nothing.", case: "test/clock.test.ts: ticks" };

/** Each row is how a step with the label Flow/research for its cards ends, the cards it gives, if any, the cards that are kept, and what hive adds to its hand-off. */
const GIVES: [what: string, status: "done" | "needs-human" | "failed", cards: (typeof timer)[] | undefined, kept: (typeof timer)[] | undefined, added: string][] = [
  ["needs the human and gives a card", "needs-human", [{ title: ` ${timer.title} `, text: `${timer.text}\n`, case: ` ${timer.case}` }], [timer], `\n\nThe card to make, with the label Flow/research:\n\n${timer.title}\n\n${timer.text}`],
  ["needs the human and gives two cards", "needs-human", [timer, clock], [timer, clock], `\n\nCard 1 of 2 to make, with the label Flow/research:\n\n${timer.title}\n\n${timer.text}\n\nCard 2 of 2 to make, with the label Flow/research:\n\n${clock.title}\n\n${clock.text}`],
  ["needs the human and gives an empty list of cards", "needs-human", [], undefined, ""],
  ["needs the human and gives no cards", "needs-human", undefined, undefined, ""],
  ["is done and gives a card", "done", [timer], undefined, ""],
  ["failed and gives a card", "failed", [timer], undefined, ""],
];
for (const [what, status, cards, kept, added] of GIVES) {
  test(`a step that ${what} has ${kept === undefined ? "only its own words" : "what to make of it at the end"} in its hand-off`, async (t) => {
    const claude = fakeClaude(t, [answered("s1", { status, handoff: ASKED, ...(cards && { cards }) })]);
    const handoff = await runStep(factory, { ...factory.steps.build!, card: "Flow/research" }, newRun("A card", claude.folder));
    assert.deepEqual([handoff.text, handoff.cards], [`${ASKED}${added}`, kept]);
    assert.deepEqual([handoff.needsHuman, handoff.next], [status === "needs-human", status === "done" ? "review" : null]);
  });
}

const GATED: Step = { ...factory.steps.build!, gates: [{ name: "approval", prompt: "Approve the build.", outputs: "Approved." }] };
/** A step whose one gate asks only a card with a label that the runs here don't have. */
const LABEL_GATED: Step = { ...factory.steps.build!, gates: [{ name: "approval", prompt: "Approve the build.", outputs: "Approved.", label: "Flow/approve-build" }] };
const BRIEF = "Export orders as CSV.\nThe button is there.\nShould the file have a header line?";
/** Each row is how a step ends, at which step, the brief it gives, and the brief that its hand-off keeps. */
const BRIEFS: [what: string, status: "done" | "needs-human" | "failed", step: Step, given: string | undefined, kept: string | undefined][] = [
  ["needs the human", "needs-human", factory.steps.build!, BRIEF, BRIEF],
  ["is done at a step with a gate", "done", GATED, BRIEF, BRIEF],
  ["is done at a step whose gate asks only a card with a label that it doesn't have", "done", LABEL_GATED, BRIEF, undefined],
  ["is done at a step with no gate", "done", factory.steps.build!, BRIEF, undefined],
  ["failed", "failed", GATED, BRIEF, undefined],
  ["needs the human and gives no brief", "needs-human", factory.steps.build!, undefined, undefined],
  ["needs the human and gives an empty brief", "needs-human", factory.steps.build!, " \n\n  ", undefined],
  ["needs the human and gives seven lines with blank ones and spaces around them", "needs-human", factory.steps.build!, "\n  One  \n\nTwo\n Three\n\n\nFour \nFive\nSix\nSeven\n", "One\nTwo\nThree\nFour\nFive"],
];
for (const [what, status, step, given, kept] of BRIEFS) {
  test(`a step that ${what} has ${kept === undefined ? "no brief" : "its brief"} in its hand-off`, async (t) => {
    const claude = fakeClaude(t, [answered("s1", { status, handoff: "All of it.", ...(given !== undefined && { brief: given }) })]);
    const handoff = await runStep(factory, step, newRun("A card", claude.folder));
    assert.equal(handoff.brief, kept);
    assert.equal("brief" in handoff, kept !== undefined);
    assert.equal(handoff.text, "All of it.", "the hand-off is all there still");

    const { args, message } = claude.calls()[0]!;
    const schema = JSON.parse(args.find((arg) => arg.startsWith("--json-schema="))!.slice("--json-schema=".length));
    assert.deepEqual(schema.properties.brief, { type: "string" });
    assert.ok(!schema.required.includes("brief"), "a step may leave it out");
    assert.match(message, /\n- \*\*handoff:\*\* .*with the answer you recommend first/, "the step is told to recommend an answer");
    const told = /\n- \*\*brief:\*\* (.*)/.exec(message);
    assert.ok(told, "the step is told of the brief");
    assert.ok(message.indexOf("\n- **handoff:** ") < told.index, "after the hand-off");
    for (const text of [/At most 5 lines/, /what the card set out to do, what has happened so far, and what it needs from them/]) assert.match(told[1]!, text);
    // None of these runs has a label, so only a gate with none asks.
    const asked = step.gates.some(({ label }) => label === undefined);
    assert.match(told[1]!, asked ? /needs-human or done/ : /only when the status is needs-human/);
    assert.equal(message.includes('Once you hand off, a human is asked: "Approve the build."'), asked, "the agent is told of a gate only where it asks");
  });
}

test("only the agent of a step with x-card is asked for cards, and told of them", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Built." })]);
  for (const card of ["Flow/research", ""]) await runStep(factory, { ...factory.steps.build!, card }, newRun("A card", claude.folder));
  const [labelled, without] = claude.calls().map(({ args, message }) => ({ message, schema: JSON.parse(args.find((arg) => arg.startsWith("--json-schema="))!.slice("--json-schema=".length)) }));

  const { cards, ...others } = labelled!.schema.properties;
  assert.deepEqual({ ...labelled!.schema, properties: others }, without!.schema, "cards are the only difference, and may be left out");
  assert.equal(cards.maxItems, 20);
  assert.deepEqual(cards.items.required, ["title", "text", "case"]);
  assert.equal(cards.items.properties.title.maxLength, 200, "no title is one that a tracker refuses");
  for (const key of ["title", "case"]) {
    const pattern = new RegExp(cards.items.properties[key].pattern);
    assert.deepEqual(["A line", " ", "Two\nlines"].map((text) => pattern.test(text)), [true, false, false], `a ${key} is one line`);
  }

  const [before, told] = labelled!.message.split("\n- **cards:** ");
  assert.equal(before, without!.message, "what it is told of cards comes last, and is the only difference");
  for (const text of [/at most 20/, /needs-human/, /name the rest in your hand-off/, /from the repo's root/, /just as the log prints it/]) assert.match(told!, text);
});

test("only the agent of a step with x-findings is asked for its findings, and told that the hand-off still says them", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Built." })]);
  for (const findings of [true, false]) await runStep(factory, { ...factory.steps.build!, findings }, newRun("A card", claude.folder));
  const [asked, without] = claude.calls().map(({ args, message }) => ({ message, schema: JSON.parse(args.find((arg) => arg.startsWith("--json-schema="))!.slice("--json-schema=".length)) }));

  const { findings, ...others } = asked!.schema.properties;
  assert.deepEqual({ ...asked!.schema, properties: others }, without!.schema, "findings are the only difference, and may be left out");
  assert.equal(findings.maxItems, 50);
  assert.deepEqual(findings.items.required, ["grade", "class"], "by may be left out");
  assert.deepEqual(Object.keys(findings.items.properties), ["grade", "class", "by"]);
  assert.equal(findings.items.additionalProperties, false);
  for (const key of ["grade", "class", "by"]) {
    assert.equal(findings.items.properties[key].maxLength, 100);
    const pattern = new RegExp(findings.items.properties[key].pattern);
    assert.deepEqual(["A line", " ", "Two\nlines"].map((text) => pattern.test(text)), [true, false, false], `a ${key} is one line`);
  }

  const [before, told] = asked!.message.split("\n- **findings:** ");
  assert.equal(before, without!.message, "what it is told of findings comes last, and is the only difference");
  for (const text of [/at most 50/, /hive's log/, /hand-off still says/, /- by: who found it first[^\n]*Otherwise leave it out/]) assert.match(told!, text);
  assert.doesNotMatch(told!, /Critical|Important|Minor|Not met|reviewer|defects|security/, "the grades and the finders are the stage prompt's");
});

const csv = { title: "Download a CSV",text: "Done when: there is a button.", needs: [] };
const filters = { title: " Keep the filters\n", text: "Done when: they match.", needs: [1] };
const sliced = (status: string, ...slices: object[]) => JSON.stringify({ type: "result", session_id: "s1", structured_output: { status, handoff: "It is more than one slice.", slices } });
/** As many slices as `count`, with nothing wrong with any of them. */
const many = (count: number) => Array.from({ length: count }, (_, i) => ({ ...csv, title: `Part ${i + 1}` }));

test("the first step can break an issue down, which is where its card ends", async (t) => {
  const claude = fakeClaude(t, [sliced("done", csv, filters), sliced("done", ...many(20)), sliced("needs-human", csv), sliced("done")]);
  const run = { ...newRun("#12 Export orders", claude.folder), issue: "https://github.com/acme/api/issues/12" };
  const handoff = await runStep(factory, factory.steps.plan!, run);
  assert.deepEqual(handoff.slices, [csv, { ...filters, title: "Keep the filters" }]);
  assert.equal(handoff.next, END);

  const most = await runStep(factory, factory.steps.plan!, run);
  assert.deepEqual([most.slices, most.next], [many(20), END]);
  assert.ok(/\*\*slices:\*\*.* at most 20 /.test(claude.calls()[0]!.message), "it is told how many there can be");

  // Slices count only when the step is done and there are some.
  for (const next of [null, "build"]) {
    const { slices, next: went } = await runStep(factory, factory.steps.plan!, run);
    assert.deepEqual([slices, went], [undefined, next]);
  }

  const schema = JSON.parse(claude.calls()[0]!.args.find((arg) => arg.startsWith("--json-schema="))!.slice("--json-schema=".length));
  assert.deepEqual(schema.properties.slices.items.properties.title, { type: "string", pattern: "\\S", maxLength: 200 }, "no title is one that a tracker refuses");

  // It still can once the human has answered what it asked.
  const asked = { ...handoff, next: null, needsHuman: true, slices: undefined, answers: ["yes"] };
  assert.equal((await runStep(factory, factory.steps.plan!, { ...run, handoffs: [asked] })).next, "build");

  // So it can after a step that only a card with a label starts at.
  const researched = { ...handoff, step: "research", next: "plan", slices: undefined };
  await runStep(factory, factory.steps.plan!, { ...run, start: "research", handoffs: [researched] });
  await runStep(factory, factory.steps.plan!, { ...run, start: "research", handoffs: [researched, asked] });

  // Where it can't, no step is told that it could: a card that is only text, one whose work has begun, and a step that only a label leads to.
  await runStep(factory, factory.steps.plan!, { ...run, issue: undefined });
  await runStep(factory, factory.steps.build!, { ...run, handoffs: [{ ...handoff, next: "build" }] });
  await runStep(factory, factory.steps.build!, { ...run, start: "research", handoffs: [researched, { ...handoff, next: "build" }] });
  await runStep(factory, factory.steps.research!, { ...run, start: "research" });
  const told = claude.calls().map(({ args, message }) => [args.some((arg) => arg.startsWith("--json-schema=") && arg.includes('"slices"')), message.includes("**slices:**")]);
  assert.deepEqual(told, [...Array(7).fill([true, true]), ...Array(4).fill([false, false])]);
});

/** Each row is a set of slices that can't be made into sub-issues, and the reason given. */
const UNMAKEABLE: [what: string, slices: object[], reason: string][] = [
  ["needs a later one", [{ ...csv, needs: [2] }, filters], "slice 1 needs 2, which isn't before it"],
  ["needs itself", [csv, { ...filters, needs: [2] }], "slice 2 needs 2, which isn't before it"],
  ["has the title of another", [csv, { ...filters, title: csv.title }], "two slices are called Download a CSV"],
  ["is one of 21", many(21), "there are 21, and there can be at most 20"],
];

for (const [what, slices, reason] of UNMAKEABLE) {
  test(`a step whose slice ${what} has failed, and is told why when it runs again`, async (t) => {
    const claude = fakeClaude(t, [sliced("done", ...slices)]);
    const run = { ...newRun("#12 Export orders", claude.folder), issue: "https://github.com/acme/api/issues/12" };
    const handoff = await runStep(factory, factory.steps.plan!, run);
    assert.deepEqual([handoff.next, handoff.needsHuman, handoff.slices], [null, false, undefined]);
    // It comes first, as the watch shows only the first line of why a step failed.
    assert.equal(handoff.text, `hive can't make the slices that plan gave: ${reason}.\n\nIt is more than one slice.`);
    await runStep(factory, factory.steps.plan!, { ...run, handoffs: [handoff] });
    assert.ok(claude.calls()[1]!.message.includes(`(could not be done)\n\n${handoff.text}`));
  });
}

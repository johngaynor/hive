// Starts hive: run, watch
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { END } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { readRun, saveRun } from "../../src/card/run-file.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { PLAN_GATE, answered, clonedRepo, commands, copyOfFactory, event, fakeClaude, fakeGh, fakeGhIssue, ghIssue, ghPull, newRun, setEnv, subagentEvent, swap, until } from "../fake-claude.ts";
import { CLI, FACTORY, asks, hive } from "../fake-cli.ts";
import "../leftovers.ts";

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
      const folder = copyOfFactory(t);
      swap(folder, "factory.yaml", PLAN_GATE, `approve: { prompt: ${JSON.stringify(HIDES)}, outputs: A yes. }`);
      return ["show", folder];
    },
    "stdout",
    0,
  ],
  [
    "an error that hive doesn't expect",
    (t) => {
      const folder = path.join(copyOfFactory(t), HIDES);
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
  ["what a subagent does, after its description", subagentEvent("one", "Read\u001b[2K\rall", "assistant", { type: "tool_use", name: "Bash", input: { command: "echo hi" } }), "[Read␛[2K␍all] Bash echo hi"],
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

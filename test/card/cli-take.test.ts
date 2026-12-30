// Starts hive: take, resume, answer, stop
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { appendLine, logOf, readLog } from "../../src/card/log.ts";
import type { Entry } from "../../src/card/log.ts";
import { cardsOf } from "../../src/card/overview.ts";
import { agentIn, carriedIn, holdOf, isLocked, lockRun, readRun, recordOf, runnerOf, saveRun, savedAt } from "../../src/card/run-file.ts";
import type { StoppedBy } from "../../src/card/run-file.ts";
import type { Began, Handoff, Run, Taken } from "../../src/card/run-types.ts";
import { expanded } from "../../src/factory/expand.ts";
import { END } from "../../src/factory/factory.ts";
import { allow, entryOf, forget, hashOf } from "../../src/factory/mcp-allowed.ts";
import type { McpServer } from "../../src/factory/servers.ts";
import { fileOf, git } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { AUDITED, nested } from "../factory/nested-shared.ts";
import { API_KEY, IN_CHAT, clockOf, clonedRepo, closeRecords, commands, copyOfFactory, fakeClaude, fakeGh, fakeGhIssue, fakeKeychain, ghPull, loseClaude, minutesAgo, newRun, setAccount, setBilling, setEnv, swap, takenOver, until } from "../fake-claude.ts";
import { CLI, asks, hive, workingClaude } from "../fake-cli.ts";
import { heard } from "../heard.ts";
import { hearing } from "../hearing.ts";
import type { Hearing } from "../hearing.ts";
import { remember } from "../leftovers.ts";

/** What `step` handed on to `next` when it was done, in the session called `session`. */
const done = (step: string, next: string, session = "main"): Handoff => ({ step, text: `What ${step} did.`, next, session, answers: [] });

/** The hand-offs of a card that is stuck at build, which carries on the session of plan. */
const AT_BUILD = [done("plan", "build")];

/** Those of one that is stuck at review, whose worker isn't the main one, and which has a session of its own each time. */
const AT_REVIEW = [...AT_BUILD, done("build", "review")];

/** What `step` handed off as failed, in the session called `session`. */
const failed = (step: string, session?: string): Handoff => ({ ...done(step, "", session), next: null });

/** The hand-offs of a card whose review failed, in the session called critic. */
const FAILED_AT_REVIEW = [...AT_REVIEW, failed("review", "critic")];

/** Logs of `step` of the card in `folder` what `event` says, as of this many minutes ago, in `session`, if any. With `of`, the line is of that card or run of the same repo. */
const logs = (folder: string, step: string, event: Entry["event"], minutes: number, session?: string, of: Pick<Entry, "card" | "run"> = {}) =>
  appendLine(logOf(folder), { time: minutesAgo(minutes).toISOString(), card: "a-card", run: newRun("A card", folder).started, step, event, session, ...of });

/** Logs a whole run of `step` of that card, as hive does: that it began, this many minutes ago, and a minute later that it ended with `event`, in `session`, if any. A step that crashed with none did so before it had one, as when claude isn't on the PATH. */
function ran(folder: string, step: string, event: Entry["event"], minutes: number, session?: string): void {
  logs(folder, step, "started", minutes);
  logs(folder, step, event, minutes - 1, session);
}

/** That the human had `step` of that card in `session`, from 30 to 20 minutes ago, once there were `after` hand-offs, which it logs as hive does. */
function had(folder: string, step: string, session: string, after: number): Taken {
  logs(folder, `${step}/taken`, "started", 30);
  logs(folder, `${step}/taken`, "ended", 20, session);
  return { ...takenOver(30, 20), step, session, after };
}

/** That hive began a session for `step` this many minutes ago, called `session`, once there were `after` hand-offs. */
const began = (step: string, session: string, after: number, minutes: number): Began => ({ step, session, at: minutesAgo(minutes).toISOString(), after });

/** Logs, as the newest lines, that review crashed on another card of the repo and on an earlier one of the same name, since the cards of a repo share the log. */
function othersCrash(folder: string): void {
  for (const whose of [{ card: "another-card" }, { run: "2025-01-01T00:00:00.000Z" }]) logs(folder, "review", "crashed", 1, "another", whose);
}

/** What the agent of a step is told, and what takes its place in a session that the human has taken over. */
const NO_ONE = "No one is at the keyboard while you work, so nothing can be asked or approved until the step ends.";
const TAKEN_OVER =
  "The human has taken this step over and is at the keyboard, so you can ask them, and they can approve a command that isn't allowed here. Don't end the step: hive takes no hand-off from this session, and runs the step once more after it.";

/** The flags that only a session which prints its answer has. */
const PRINTS = /^--(?:print$|output-format=|verbose$|json-schema=|permission-prompts=)/;

/** What hive sets in a session's environment that the stand-in for claude doesn't tell of. */
const SETS = ["HIVE_FOR_AGENT", "BASH_MAX_TIMEOUT_MS", "HIVE_HOOKS_ENTRY", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"];

/** The arguments of a session with hive's own files in git's folders taken out of the paths that no command may write, and those files. Which of them are named goes by which are there as the session starts. */
function withoutOwnFiles(args: string[]): { args: string[]; files: string[] } {
  const files: string[] = [];
  const flag = "--settings=";
  const kept = args.map((arg) => {
    if (!arg.startsWith(flag)) return arg;
    const settings = JSON.parse(arg.slice(flag.length)) as { sandbox: { filesystem: { denyWrite: string[] } } };
    const { filesystem } = settings.sandbox;
    filesystem.denyWrite = filesystem.denyWrite.filter((file) => {
      const isOwn = /\/hive-[^/*]+$/.test(file);
      if (isOwn) files.push(file);
      return !isOwn;
    });
    return `${flag}${JSON.stringify(settings)}`;
  });
  return { args: kept, files };
}

/** Gives the main worker of the factory in `folder` a skill, so that hive has the factory expanded, and gives back `folder`. */
function withSkill(folder: string): string {
  mkdirSync(path.join(folder, "workers/foreman/skills/tidy"), { recursive: true });
  writeFileSync(path.join(folder, "workers/foreman/skills/tidy/SKILL.md"), "---\nname: tidy\ndescription: Tidies.\n---\nTidy it.\n");
  return folder;
}

/** Gives the main worker of the copy of the test factory in `folder` the MCP server `name`, and its step build that server, and gives back `folder`. With `isApproved`, the server's entry is approved until the test ends. */
function withServer(t: TestContext, folder: string, { name = "docs", server = { command: "docs-mcp" } as McpServer, isApproved = true } = {}): string {
  swap(folder, "workers/foreman/worker.md", "workerRole: foreman\n", `workerRole: foreman\nmcpServers: ${JSON.stringify({ [name]: server })}\n`);
  swap(folder, "factory.yaml", "prompt: { file: stages/build.md }", `x-mcp: [${name}]\n      prompt: { file: stages/build.md }`);
  if (isApproved) {
    const entry = entryOf(name, server);
    allow(entry);
    t.after(() => forget(hashOf(entry)));
  }
  return folder;
}

/** Each row is a card that is stuck at a step, how it is set up, which gives what its run has, what the step's session is to be given among its arguments, some of what its environment is to have, and what hive take notes on its hand-offs of what the session is to hear. */
const TAKEN: [what: string, set: (t: TestContext, repo: ReturnType<typeof clonedRepo>) => Partial<Run>, args: RegExp[], env: object, noted?: string[]][] = [
  [
    "build on a chosen account, with an effort, a skill of its worker's, and the settings and a command of origin's default branch",
    (t, { commitToOrigin }) => {
      commitToOrigin("hive.yaml", "commands: [just lint]\n");
      commitToOrigin(".claude/settings.json", JSON.stringify({ permissions: { deny: ["Read(./private/**)"] } }));
      setAccount(t, "second", "second");
      const from = withSkill(copyOfFactory(t));
      swap(from, "factory.yaml", 'model: ""', 'model: "", reasoningLevel: high');
      return { factory: expanded(from), from, handoffs: AT_BUILD };
    },
    [/^--resume=main$/, /^--model=opus$/, /^--effort=high$/, /^--plugin-dir=./, /^--permission-mode=acceptEdits$/, /^--allowedTools=.*Bash\(just lint\)/, /^--settings=.*Read\(\.\/private\/\*\*\)/],
    { configDir: path.join(homedir(), ".hive/accounts/second"), billedTo: null },
  ],
  [
    "build in API mode, which review sent the card back to",
    (t) => {
      setBilling(t, "api");
      fakeKeychain(t, API_KEY);
      return { handoffs: [...AT_BUILD, done("build", "review"), done("review", "build", "other")] };
    },
    [/^--resume=main$/, /^--permission-mode=acceptEdits$/],
    { billedTo: API_KEY, scrub: "1" },
  ],
  ["plan, whose first run handed off as failed", () => ({ handoffs: [{ ...done("plan", "build"), next: null }] }), [/^--resume=main$/], { billedTo: null }],
  ["build, which has an MCP server of its worker's", (t) => ({ factory: withServer(t, copyOfFactory(t)), handoffs: AT_BUILD }), [/^--resume=main$/, /^--mcp-config=.*"docs"/, /^--allowedTools=.*mcp__docs/], { billedTo: null }, ["build"]],
  [
    "a step inside a step whose worker isn't the main one and may only read, in a repo with no origin",
    (t, { checkout }) => {
      git(checkout, "remote", "remove", "origin");
      fakeGhIssue(t, "", 1, "no git remotes found"); // So hive is to ask it nothing.
      return { factory: nested(copyOfFactory(t), AUDITED), handoffs: [done("triage", "first"), done("first", "count", "auditor"), done("count", "second", "other")] };
    },
    [/^--resume=auditor$/, /^--permission-mode=manual$/, /^--disallowedTools=Edit,/],
    { billedTo: null },
  ],
  [
    "review, which crashed in a session of its own",
    (_, { checkout }) => (ran(checkout, "review", "crashed", 20, "critic"), { handoffs: AT_REVIEW }),
    [/^--resume=critic$/, /^--permission-mode=manual$/],
    { billedTo: null },
  ],
  ["plan, whose first run crashed", (_, { checkout }) => (ran(checkout, "plan", "crashed", 10, "first"), { handoffs: [] }), [/^--resume=first$/], { billedTo: null }],
  ["review, which handed off as failed", (_, { checkout }) => (ran(checkout, "review", "failed", 10, "critic"), { handoffs: FAILED_AT_REVIEW }), [/^--resume=critic$/], { billedTo: null }],
  [
    "review, which handed off as failed, and then crashed in a new one",
    (_, { checkout }) => {
      ran(checkout, "review", "failed", 20, "critic");
      ran(checkout, "review", "crashed", 10, "newer");
      return { handoffs: FAILED_AT_REVIEW };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "review, which crashed in a new one since the human had it",
    (_, { checkout }) => {
      ran(checkout, "review", "crashed", 40, "critic");
      const taken = [had(checkout, "review", "critic", 2)];
      ran(checkout, "review", "crashed", 10, "newer");
      return { handoffs: AT_REVIEW, taken };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "review, which crashed in a new one since the human had it, and then crashed before it had any",
    (_, { checkout }) => {
      ran(checkout, "review", "crashed", 40, "critic");
      const taken = [had(checkout, "review", "critic", 2)];
      ran(checkout, "review", "crashed", 10, "newer");
      ran(checkout, "review", "crashed", 5);
      return { handoffs: AT_REVIEW, taken };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "plan, whose first run crashed, and whose next two crashed before they had any",
    (_, { checkout }) => {
      ran(checkout, "plan", "crashed", 30, "first");
      for (const minutes of [20, 10]) ran(checkout, "plan", "crashed", minutes);
      return { handoffs: [] };
    },
    [/^--resume=first$/],
    { billedTo: null },
  ],
  [
    "review, which handed off as failed, and then crashed before it had a new one",
    (_, { checkout }) => {
      ran(checkout, "review", "failed", 20, "critic");
      ran(checkout, "review", "crashed", 10);
      return { handoffs: FAILED_AT_REVIEW };
    },
    [/^--resume=critic$/],
    { billedTo: null },
  ],
  [
    "review, which handed off as failed in one and crashed in the next, and which the human had in another one since",
    (_, { checkout }) => {
      ran(checkout, "review", "failed", 60, "critic");
      ran(checkout, "review", "crashed", 40, "second");
      return { handoffs: FAILED_AT_REVIEW, taken: [had(checkout, "review", "newer", 3)] };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "build, which crashed in another one than it carries on by itself, before the tests ran in its worktree",
    (_, { checkout }) => {
      ran(checkout, "build", "crashed", 20, "newer");
      ran(checkout, "build/tests", "passed", 10);
      return { handoffs: AT_BUILD };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  ["build, which the human had in another one than it carries on by itself", (_, { checkout }) => ({ handoffs: AT_BUILD, taken: [had(checkout, "build", "newer", 1)] }), [/^--resume=newer$/], { billedTo: null }],
  [
    // As when the factory got a gate after plan only since build crashed.
    "plan, which the human sent the card back to once build had crashed",
    (_, { checkout }) => (ran(checkout, "build", "crashed", 20, "newer"), { handoffs: [{ ...done("plan", "build"), answers: ["Sort by date."] }] }),
    [/^--resume=main$/],
    { billedTo: null },
  ],
  [
    "review, which handed off as failed, and was then stopped in a new one",
    (_, { checkout }) => {
      ran(checkout, "review", "failed", 20, "critic");
      logs(checkout, "review", "started", 10);
      return { handoffs: FAILED_AT_REVIEW, began: began("review", "newer", 3, 10) };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "review, which handed off as failed, and was then stopped before hive had begun a new one",
    (_, { checkout }) => {
      ran(checkout, "review", "failed", 20, "critic");
      logs(checkout, "review", "started", 10);
      return { handoffs: FAILED_AT_REVIEW, began: began("review", "critic", 2, 20) };
    },
    [/^--resume=critic$/],
    { billedTo: null },
  ],
  [
    "review, which crashed, which the human had since, and whose hive was then killed in a new one",
    (_, { checkout }) => {
      ran(checkout, "review", "crashed", 40, "critic");
      const taken = [had(checkout, "review", "critic", 2)];
      ran(checkout, "review", "killed", 10);
      return { handoffs: AT_REVIEW, taken, began: began("review", "newer", 2, 10) };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "review, which was stopped in one, and which the human had in another one since",
    (_, { checkout }) => {
      logs(checkout, "review", "started", 40);
      return { handoffs: AT_REVIEW, taken: [had(checkout, "review", "newer", 2)], began: began("review", "critic", 2, 40) };
    },
    [/^--resume=newer$/],
    { billedTo: null },
  ],
  [
    "plan, whose first run crashed in another one than hive had begun, by the log",
    (_, { checkout }) => (ran(checkout, "plan", "crashed", 10, "newer"), { handoffs: [], began: began("plan", "first", 0, 10) }),
    [/^--resume=newer$/],
    { billedTo: null },
  ],
];
for (const [what, set, args, env, heardBy = []] of TAKEN) {
  test(`hive take opens the session of ${what}, in its own terminal, with all that hive resume gives the step but what only a session that prints has`, (t) => {
    const claude = fakeClaude(t, ["What Claude Code shows.\n", asks]);
    fakeGh(t);
    const repo = clonedRepo(t);
    const { checkout } = repo;
    const { folder } = makeWorktree(checkout, "A card");
    for (const name of [...SETS, "GIT_CONFIG_PARAMETERS"]) setEnv(t, name, undefined);
    saveRun({ ...newRun("A card", folder), ...set(t, repo) });
    othersCrash(folder);
    git(checkout, "config", "core.hooksPath", ".husky"); // So that hive has git take its hooks from elsewhere.
    const noted = path.join(claude.folder, "noted");
    commands(t, { claude: `{ echo "\${PATH%%:*}"; for name in ${SETS.join(" ")}; do echo "$name=$(printenv "$name")"; done; } >> "${noted}"\nexec "${claude.folder}/claude" "$@"` });

    const typed = "What the human types.\n";
    const take = spawnSync(process.execPath, [CLI, "take"], { cwd: folder, encoding: "utf8", input: typed });
    assert.deepEqual([take.status, take.stderr], [0, ""]);
    assert.ok(take.stdout.includes("What Claude Code shows.\n"), take.stdout);
    assert.deepEqual(readRun(folder)!.handoffs.flatMap(({ heard }) => heard ?? []), heardBy);
    hive(folder, "resume");
    const [taken, resumed, ...more] = claude.calls();
    assert.ok(taken !== undefined && resumed !== undefined && more.length === 0, "each starts one session");

    for (const arg of args) assert.ok(taken.args.some((given) => arg.test(given)), `it is given ${arg}, and not only ${taken.args.join("\n")}`);
    const [open, printing] = [withoutOwnFiles(taken.args), withoutOwnFiles(resumed.args)];
    assert.equal(printing.args.filter((arg) => PRINTS.test(arg)).length, 5);
    assert.ok(printing.args.some((arg) => arg.includes(NO_ONE)));
    assert.deepEqual(open.args, printing.args.filter((arg) => !PRINTS.test(arg)).map((arg) => arg.replace(NO_ONE, TAKEN_OVER)));
    assert.ok(open.files.includes(fileOf(folder, "hive-stopped")), "no command of the session may lift the hold");

    const { args: _, message, at, watchdog, ...given } = taken;
    const { args: __, message: told, at: ___, watchdog: waits, ...alike } = resumed;
    assert.deepEqual(given, alike);
    for (const [name, value] of Object.entries(env)) assert.equal(given[name as keyof typeof given], value, name);
    assert.deepEqual([watchdog, waits], [null, "1"], "only a session with no one at the keyboard waits out a usage limit");
    assert.equal(message, typed);
    const own = [path.join(import.meta.dirname, "../../bin"), "HIVE_FOR_AGENT=yes", "BASH_MAX_TIMEOUT_MS=2147483647", "HIVE_HOOKS_ENTRY=0", "GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=core.hooksPath", `GIT_CONFIG_VALUE_0=${checkout}/.git/hooks`];
    assert.equal(readFileSync(noted, "utf8"), [...own, ...own, ""].join("\n"));
  });
}

const AUTO_MERGE = { autoMergeRequest: { mergeMethod: "SQUASH" } };
const TURN_OFF = "https://gh.test/1 --disable-auto";

/** The log of the repo whose main folder is `checkout`. */
const logIn = (checkout: string) => path.join(checkout, ".git/hive-log.jsonl");
/** Whether that log has a line on a step that the human took over. */
const saysTaken = (checkout: string) => readLog(logIn(checkout)).some(({ step }) => step.endsWith("/taken"));

/** The commands of this hive to copy, as it prints them in the card's own worktree. */
const ways = (...own: string[]) => own.map((command) => `  node ${CLI} ${command}\n`).join("");
const STUCK = ["resume", 'answer "<what to change>"'];

const OPENING = "Opening the session of build. The card is held, and the step's limits hold in it, but not for a line that you start with !. Leave it with /exit.\n";
const HELD = `You had build from <time> to <time>, and its session has ended. The card is held, and no hive watch runs it until you hand it back. The step then runs once more, as it was or with what to do differently:\n${ways(...STUCK)}`;
const RUNNING = "This card is running already, in another terminal or in hive watch. Wait until it stops.\n";

/** How a session that was taken over ends. */
interface Ends {
  /** Ends it, given the process of hive, that of the session, what has the session end by itself, and what can hold hive as it waits to hear a signal. */
  end: (hive: number, session: number, finish: () => void, hearing: Hearing) => unknown;
  /** The exit code of hive take, and the signal that ended it, one of them null. */
  how: [number | null, NodeJS.Signals | null];
  /** What hive prints on stderr once the session has ended, when it lives on. */
  says?: string;
  /** Whether the session goes on alone. */
  isLeft?: true;
  /** What hands the card back. */
  back?: string[];
}
/** Sends `signal` to the session, and to hive only once that has seen the session end, as when the system is slow to give hive its own. Gives back whether hive was still there to get it. */
async function sessionFirst(signal: NodeJS.Signals, hive: number, session: number, { hold, heard }: Hearing): Promise<boolean> {
  hold();
  process.kill(session, signal);
  await heard(hive);
  try {
    return process.kill(hive, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    return false;
  }
}
/** How it ends by Ctrl-C, which hive outlives. */
const BY_CTRL_C: Omit<Ends, "end"> = {
  how: [1, null],
  says: "Claude Code ended with 1. When it said that it has no such session, it has cleared that away, it is one of another account than hive's agents are on now, or the step was stopped before Claude Code had saved any of it.\n",
  back: ["answer", "Do it differently"],
};
const ENDS: [what: string, ends: Ends][] = [
  ["it ends by itself", { end: (_, __, finish) => finish(), how: [0, null], says: "" }],
  ["a Ctrl-C ends it, which reaches hive too", { end: (hive) => process.kill(-hive, "SIGINT"), ...BY_CTRL_C }],
  [
    "a Ctrl-C ends it, which reaches hive only after that",
    {
      end: async (hive, session, _, hearing) => {
        assert.ok(await sessionFirst("SIGINT", hive, session, hearing), "hive waits to hear the Ctrl-C once the session has ended");
        hearing.letGo();
      },
      ...BY_CTRL_C,
    },
  ],
  ["it is killed", { end: (_, session) => process.kill(session, "SIGKILL"), how: [1, null], says: "Claude Code was ended by SIGKILL.\n" }],
  ["hive is ended by kill", { end: (hive) => process.kill(hive, "SIGTERM"), how: [null, "SIGTERM"] }],
  ["its terminal is closed", { end: (hive) => process.kill(-hive, "SIGHUP"), how: [null, "SIGHUP"] }],
  ["its terminal is closed, and the session ends before hive hears of it", { end: (hive, session, _, hearing) => sessionFirst("SIGHUP", hive, session, hearing), how: [null, "SIGHUP"] }],
  ["hive is killed with no chance to end it", { end: (hive) => process.kill(hive, "SIGKILL"), how: [null, "SIGKILL"], isLeft: true }],
];
for (const [what, { end, how, says, isLeft = false, back = ["resume"] }] of ENDS) {
  test(`a card whose step the human has taken over is run by no other hive and by no watch, and isn't merged by itself, while the session is open and once ${what}, until hive ${back[0]}`, async (t) => {
    const { started, ended, finish } = workingClaude(t);
    const gh = fakeGh(t);
    gh.set({ "card/a-card": ghPull(AUTO_MERGE) });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    const earlier = takenOver(200, 190);
    saveRun({ ...newRun("A card", folder), byWatch: true, handoffs: AT_BUILD, taken: [earlier] });
    const longAgo = minutesAgo(180);
    utimesSync(fileOf(folder), longAgo, longAgo); // When it was saved last, which was before the human took it.
    carriedIn(folder).tell({ pid: 1, told: 1 });
    // The stand-in notes a call only once it is told to end, so each session is noted here as it starts.
    const real = path.dirname(started);
    const sessions = path.join(real, "sessions");
    commands(t, { claude: `session=new\nfor arg; do case "$arg" in --resume=*) session=$arg ;; esac; done\necho "$session" >> "${sessions}"\nexec "${real}/claude" "$@"` });
    const begun = () => readFileSync(sessions, "utf8");
    const asked = () => gh.merges().map(({ asked }) => asked);
    const watched = async () => (await pass(newWatch(checkout))).map(({ text, needsYou }) => [text, needsYou]);

    const hears = hearing(t);
    const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} ${hears.option}`.trim() };
    const from = new Date();
    // It has a process group of its own, as in a terminal.
    const taking = spawn(process.execPath, [CLI, "take"], { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const take = heard("hive take", taking);
    await take.has(OPENING, 30);
    await until("the session is at work", () => existsSync(started), 30);
    remember();
    assert.deepEqual([begun(), asked(), carriedIn(folder).note()], ["--resume=main\n", [TURN_OFF], null]);
    assert.deepEqual([holdOf(folder).by(), hive(folder, "resume").stderr], ["you", RUNNING]);
    const [[text, needsYou]] = (await watched()) as [[string, boolean]];
    const theirs = [from, new Date()].map((time) => `you have build, since ${clockOf(time)}`);
    assert.ok(theirs.includes(text), `the watch says since when the human has it, and not: ${text}`);
    assert.equal(needsYou, false);
    const inHerdr = () => cardsOf([checkout]).cards.map(({ status, text }) => [status, text]);
    assert.deepEqual(inHerdr(), [["Working", text]]);
    const { since } = cardsOf([checkout]).cards[0]!;
    assert.ok(since >= from.getTime() && since <= Date.now(), "its age in Herdr counts from when the human took it");
    assert.equal(begun(), "--resume=main\n");
    const logged = () => readLog(logIn(checkout)).map(({ step, event, seconds, session }) => [step, event, typeof seconds, session]);
    const opened = ["build/taken", "started", "undefined", undefined];
    assert.deepEqual(logged(), [opened]);

    const session = agentIn(folder)!;
    const stop = hive(folder, "stop");
    assert.deepEqual([stop.status, stop.stdout, stop.stderr], [1, "", `You have build of this card since ${text.slice(-5)}, so there is nothing to stop. Leave its session with /exit, or end it with:\n  kill ${taking.pid}\n`]);
    assert.deepEqual([agentIn(folder), existsSync(ended), take.how(), holdOf(folder).by()], [session, false, null, "you"], "hive stop interrupts nothing");

    await end(taking.pid!, session, finish, hears);
    if (isLeft) {
      await until("hive has ended", () => taking.signalCode !== null, 30);
      for (const command of ["resume", "stop"]) assert.equal(hive(folder, command).stderr, `The hive that ran this card was stopped, but its agent is still at work. Wait until it ends, or stop it with:\n  kill ${session}\n`);
      assert.deepEqual([await watched(), inHerdr()], [[[`build is running, since ${text.slice(-5)}`, false]], [["Working", "build"]]], "neither says that the human has it");
      assert.equal(begun(), "--resume=main\n");
      process.kill(session, "SIGTERM");
    }
    await until("hive take and its session have ended", () => take.how() !== null && !isLocked(folder), 30);
    assert.deepEqual(take.how(), how);
    const shown = what === "it ends by itself" ? asks : "";
    assert.equal(take.out().replace(/\d\d:\d\d/g, "<time>"), `${OPENING}${shown}${says === undefined ? "" : HELD}`);
    assert.equal(take.err(), says ?? "");

    assert.equal(holdOf(folder).by(), "you");
    assert.deepEqual([await watched(), inHerdr()], [[["stopped by you before build was done, https://gh.test/1", true]], [["Stuck", "stopped before build was done"]]]);
    assert.deepEqual([begun(), asked()], ["--resume=main\n", [TURN_OFF]]);
    // A hive that is killed by SIGKILL can say nothing any more.
    assert.deepEqual(logged(), [opened, ...(isLeft ? [] : [["build/taken", ...(says === undefined ? ["killed", "number", undefined] : ["ended", "number", "main"])]])]);
    const [first, ...taken] = readRun(folder)!.taken!;
    assert.deepEqual([first, taken.map(({ step, session, after, to }) => [step, session, after, to === undefined])], [earlier, [["build", "main", 1, isLeft]]]);

    finish();
    assert.match(hive(folder, ...back).stdout, /^Running build, with foreman\./);
    assert.deepEqual([holdOf(folder).by(), begun()], [null, "--resume=main\n--resume=main\n"]);
  });
}

/** Each row is a step that starts a session of its own, what the card's run has by then, and what ends that as the step is at work, given the card's worktree and the process of its hive. */
const CUT_SHORT: [step: string, run: Partial<Run>, how: string, cut: (folder: string, hive: number) => Promise<unknown>][] = [
  ["plan", {}, "hive stop stopped it", (folder) => promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder })],
  ["review", { handoffs: AT_REVIEW }, "hive stop stopped it", (folder) => promisify(execFile)(process.execPath, [CLI, "stop"], { cwd: folder })],
  ["research", { start: "research" }, "its hive was ended by kill", async (_, hive) => process.kill(hive, "SIGTERM")],
  [
    "review",
    { handoffs: AT_REVIEW },
    "its hive was killed with no chance to end it, and it was ended after that",
    async (folder, hive) => {
      const agent = agentIn(folder)!;
      process.kill(hive, "SIGKILL");
      await until("hive has ended", () => runnerOf(folder) === null, 30);
      process.kill(agent, "SIGTERM");
    },
  ],
];
for (const [step, run, how, cut] of CUT_SHORT) {
  test(`hive take opens the first session that ${step} has on a card, once ${how}, and the step's next run carries it on`, async (t) => {
    const { started, finish } = workingClaude(t);
    fakeGh(t);
    const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
    saveRun({ ...newRun("A card", folder), ...run });
    // The stand-in notes no call that is cut short, so the session of each is noted here as it starts.
    const real = path.dirname(started);
    const sessions = path.join(real, "sessions");
    commands(t, { claude: `for arg; do case "$arg" in --resume=*|--session-id=*) echo "$arg" >> "${sessions}" ;; esac; done\nexec "${real}/claude" "$@"` });

    // It has a process group of its own, as in a terminal, or the interrupt would reach these tests.
    const running = spawn(process.execPath, [CLI, "resume"], { cwd: folder, stdio: "ignore", detached: true });
    await until("the step is at work", () => existsSync(started) && agentIn(folder) !== null, 30);
    remember();
    await cut(folder, running.pid!);
    await until("hive and its agent have ended", () => (running.exitCode ?? running.signalCode) !== null && !isLocked(folder), 30);
    assert.equal(readRun(folder)!.handoffs.length, run.handoffs?.length ?? 0, "it handed off nothing");

    finish();
    const take = hive(folder, "take");
    assert.deepEqual([take.status, take.stderr], [0, ""]);
    assert.match(hive(folder, "resume").stdout, new RegExp(`^Running ${step}, `));
    const noted = readFileSync(sessions, "utf8").trimEnd().split("\n");
    const id = /^--session-id=(.+)$/.exec(noted[0]!)?.[1];
    assert.deepEqual(noted, [`--session-id=${id}`, `--resume=${id}`, `--resume=${id}`]);
  });
}

/** Puts the run in `folder` with `more` in the place of the one there, straight in its file, as something other than hive does. */
const edit = (folder: string, more: Partial<Run>) => writeFileSync(fileOf(folder), JSON.stringify({ ...readRun(folder)!, ...more }));
const CHANGED = "The run in \\S+/hive-run\\.json was changed by something other than hive, so this card can't go on\\. .*\\n";
const changes = (folder: string) => edit(folder, { card: "Another card" });

/** What becomes of a card's run while the human has the session of its step open. */
interface Meanwhile {
  change: (folder: string, t: TestContext) => void;
  /** What is wrong with the run then, in the words of hive, as a regular expression, or nothing. */
  wrong?: string;
  /** What ends the session, when it doesn't end by itself: hive stop, or a kill of hive take, which says nothing then. */
  by?: "hive stop" | "kill";
  /** Whether the run then says when the session ended. In any case it stays as it is otherwise. */
  saysWhen?: true;
}
const MEANWHILE: [what: string, meanwhile: Meanwhile][] = [
  ["something else has changed", { change: changes, wrong: CHANGED }],
  ["something else has changed", { change: changes, wrong: CHANGED, by: "hive stop" }],
  ["something else has changed", { change: changes, wrong: CHANGED, by: "kill" }],
  ["something else has removed", { change: (folder) => rmSync(fileOf(folder)), wrong: "The run that hive saved in \\S+/hive-run\\.json is gone, so this card can't go on\\. .*\\n" }],
  ["the human has removed, with hive's record of it,", { change: (folder) => (rmSync(fileOf(folder)), recordOf(folder).drop()), wrong: "It is gone, so this card can't go on\\. Look at what its worktree and branch hold, and start the card again once they are gone\\.\\n" }],
  ["hive can't save, since it can't write its records,", { change: (_, t) => closeRecords(t), wrong: "hive can't keep a record of the run in \\S+/hive-run\\.json, since it can't read or write \\S+\\. EACCES: .*\\n" }],
  ["the human has changed, and dropped hive's record of,", { change: (folder) => (changes(folder), recordOf(folder).drop()), saysWhen: true }],
  ["the human has put back as it was before, and dropped hive's record of,", { change: (folder) => (edit(folder, { taken: undefined }), recordOf(folder).drop()) }],
];
for (const [what, { change, wrong, by, saysWhen = false }] of MEANWHILE) {
  const says = wrong === undefined || by === "kill" ? "" : `${by === "hive stop" ? "Claude Code ended with 1\\. .*\\n" : ""}You had build from <time> to <time>, and its session has ended\\. The card is held, and this is wrong with its run: ${wrong}`;
  test(`a run that ${what} while the human has a step stays as it is once ${by === undefined ? "their session has ended" : `${by} has ended their session`}${says === "" ? "" : ", and hive take says what is wrong with it, and not to go on"}`, async (t) => {
    const { started, finish } = workingClaude(t);
    fakeGh(t).set({ "card/a-card": ghPull(AUTO_MERGE) });
    const { folder } = makeWorktree(clonedRepo(t).checkout, "A card");
    saveRun({ ...newRun("A card", folder), handoffs: AT_BUILD });
    const taking = spawn(process.execPath, [CLI, "take"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const take = heard("hive take", taking);
    await take.has(OPENING, 30);
    await until("the session is at work", () => existsSync(started), 30);
    remember();

    change(folder, t);
    const kept = () => (existsSync(fileOf(folder)) ? readFileSync(fileOf(folder), "utf8") : null);
    const before = kept();
    if (by === undefined) finish();
    else if (by === "kill") process.kill(taking.pid!, "SIGTERM");
    else assert.match(hive(folder, "stop").stdout, new RegExp(`^The card has stopped\\. ${wrong}$`));
    await until("hive take and its session have ended", () => take.how() !== null && !isLocked(folder), 30);
    if (saysWhen) {
      const { taken: [own], ...run } = JSON.parse(before!) as Run & { taken: [Taken] };
      const { to } = readRun(folder)!.taken![0]!;
      assert.ok(to !== undefined && to >= own.from, `it ended at ${to}`);
      assert.deepEqual(JSON.parse(kept()!), { ...run, taken: [{ ...own, to }] });
    } else assert.equal(kept(), before);
    const shown = (text: string) => text.replace(/ \d\d:\d\d\b/g, " <time>");
    assert.match(shown(take.err()), new RegExp(`^${says}$`));
    assert.equal(shown(take.out()), `${OPENING}${by === undefined ? asks : ""}${wrong === undefined ? HELD : ""}`);
    assert.deepEqual([take.how(), holdOf(folder).by()], [by === "kill" ? [null, "SIGTERM"] : [wrong === undefined ? 0 : 1, null], "you"]);
  });
}

/** How a card is that hive take is refused for: what its run has, how else it is set up, what hive says, and what gh is asked to change, which is nothing when that is left out. */
interface Refused {
  run?: Partial<Run>;
  set?: (t: TestContext, folder: string, gh: ReturnType<typeof fakeGh>) => void;
  says: string | ((folder: string) => string);
  asked?: string[];
}

const fresh = (step: string) => `${step} would start a new session on this card, so there is none to open. To run the step, as it was or with what to do differently:\n${ways(...STUCK)}`;
const waits = (...replies: string[]) => `This card waits for your answer, so no step of it is stuck. To see what it asks, or to answer it:\n${ways("resume", ...replies)}`;
const mayMerge = (why: string) => `GitHub may still merge its pull request by itself, since ${why}. Once that is put right, run this again:\n${ways("take")}`;

const SLICE = { title: "Download a CSV", text: "A button.", needs: [] };
const ISSUE = { id: "i21", name: "LAB-21", title: "Fix it", link: "https://linear.app/acme/issue/LAB-21" };

/** All that says how the card in `folder` stands, which hive take leaves as it is when it refuses: its run, when that was saved, its hold, the watch's note, and who has it. */
const stands = (folder: string) => ({ run: readFileSync(fileOf(folder), "utf8"), savedAt: savedAt(folder).getTime(), hold: holdOf(folder).by(), note: carriedIn(folder).note(), runner: runnerOf(folder), isLocked: isLocked(folder) });

/** What hive says of the only claude on the PATH, after loseClaude, when that isn't a program. */
const noProgram = () => `${path.join(process.env.PATH!, "claude")} isn't a program that you may run, and there is no other claude on your PATH\n`;

/** Puts the card through a factory whose step build has an MCP server, as withServer gives it one. */
const serving = (given: Parameters<typeof withServer>[2]) => (t: TestContext, folder: string) => saveRun({ ...readRun(folder)!, factory: withServer(t, copyOfFactory(t), given) });

const REFUSED: [what: string, refused: Refused][] = [
  ["is running", { set: (t, folder) => t.after(lockRun(folder)!), says: RUNNING }],
  ["asks a step's question", { run: { handoffs: [...AT_BUILD, { step: "build", text: "Text or a number?", next: null, needsHuman: true, session: "main", answers: [] }] }, says: waits("answer yes", 'answer "<your answer>"') }],
  ["waits at a gate", { run: { labels: ["Flow/approve-plan"] }, says: waits("answer approve", 'answer "<what to change>"') }],
  ["has been through all its steps", { run: { handoffs: [...AT_BUILD, done("pr", END)] }, says: "This card has been through all its steps, so it has none left to take over.\n" }],
  ["was broken down", { run: { handoffs: [{ ...done("plan", END), slices: [{ ...SLICE, linked: true }] }] }, says: "This card was broken down into sub-issues, so it has no step left to take over.\n" }],
  [
    "has a breakdown that isn't finished",
    { run: { handoffs: [{ ...done("plan", END), slices: [{ ...SLICE, linked: true }, SLICE] }] }, says: `This card's breakdown into sub-issues isn't finished, so no step of it is stuck. To make the rest, or to say what plan is to do instead:\n${ways("resume", 'answer "<what to do instead>"')}` },
  ],
  [
    "waits for the issue of its failed check",
    { run: { handoffs: [...AT_BUILD, { ...done("pr", END), next: null, needsHuman: true, cards: [{ title: "Fix it", text: "It fails.", case: "test/a.test.ts: it adds", put: { issue: ISSUE, how: "added" } }] }] }, says: "This card waits for LAB-21 Fix it, https://linear.app/acme/issue/LAB-21, so no step of it is stuck.\n" },
  ],
  ["is a benchmark's trial", { run: { trial: { stopBefore: [], repo: "/repo" } }, says: "This is a benchmark's trial, and no one takes a step of it over.\n" }],
  ["is at its first step", { run: { handoffs: [] }, says: fresh("plan") }],
  ["is at review", { run: { handoffs: AT_REVIEW }, says: fresh("review") }],
  ["is at review again, whose last session hive began before the card's last hand-off", { run: { handoffs: [...AT_REVIEW, done("review", "build", "critic"), done("build", "review")], began: began("review", "critic", 2, 30) }, says: fresh("review") }],
  // As when the factory has come to have the card go elsewhere after its last hand-off.
  ["is at review, where the last session that hive began was of another step", { run: { handoffs: AT_REVIEW, began: began("qa", "newer", 2, 10) }, says: fresh("review") }],
  // hive resume saves the run of such a card with what its factory expands to.
  ["is at review, through a factory that has come to have a skill since", { set: (t, folder) => saveRun({ ...readRun(folder)!, factory: withSkill(copyOfFactory(t)), handoffs: AT_REVIEW }), says: fresh("review") }],
  ["is at plan, right after research, which had the web", { run: { handoffs: [done("research", "plan")] }, says: fresh("plan") }],
  ["is at plan, which failed in the session in which research had the web, as an older hive left it", { run: { handoffs: [done("research", "plan"), failed("plan")] }, says: fresh("plan") }],
  ["is at its first step, which crashed before it had a session", { run: { handoffs: [] }, set: (_, folder) => ran(folder, "plan", "crashed", 10), says: fresh("plan") }],
  [
    "is at review, which failed, and began again since with no word of how that ended",
    { run: { handoffs: FAILED_AT_REVIEW }, set: (_, folder) => (ran(folder, "review", "failed", 20, "critic"), logs(folder, "review", "started", 10)), says: fresh("review") },
  ],
  [
    "is at review, which failed and was stopped as it ran again, both under an older hive, once a newer one had begun a session of build",
    { run: { handoffs: FAILED_AT_REVIEW, began: began("build", "main", 1, 30) }, set: (_, folder) => (ran(folder, "review", "failed", 20, "critic"), logs(folder, "review", "started", 10)), says: fresh("review") },
  ],
  [
    "is at review, which failed, crashed in a new session, and was killed as it ran again",
    {
      run: { handoffs: FAILED_AT_REVIEW },
      set: (_, folder) => {
        ran(folder, "review", "failed", 30, "critic");
        ran(folder, "review", "crashed", 20, "second");
        ran(folder, "review", "killed", 10);
      },
      says: fresh("review"),
    },
  ],
  [
    "is at review, which failed, was stopped as it ran again, and then crashed before it had a session",
    {
      run: { handoffs: FAILED_AT_REVIEW },
      set: (_, folder) => {
        ran(folder, "review", "failed", 30, "critic");
        logs(folder, "review", "started", 20);
        ran(folder, "review", "crashed", 10);
      },
      says: fresh("review"),
    },
  ],
  [
    "is stuck where hive's log can't be read",
    {
      set: (_, folder) => mkdirSync(logOf(folder)),
      says: (folder) => `hive can't tell which session to open, since the log in ${logOf(folder)}, which says in which one a step crashed, can't be read: EISDIR: illegal operation on a directory, read. Once that is put right, run this again:\n${ways("take")}`,
    },
  ],
  ["has a pull request that GitHub can't be asked about", { set: (_, __, gh) => gh.set({ "card/a-card": "error connecting to api.github.com" }), says: mayMerge("GitHub couldn't be asked about its pull request: error connecting to api.github.com") }],
  // Its error ends in a full stop of its own.
  ["has auto-merge on that can't be turned off", { set: (_, __, gh) => gh.set({ "card/a-card": ghPull({ ...AUTO_MERGE, refuses: "It is down." }) }), says: mayMerge("auto-merge couldn't be turned off: It is down"), asked: [TURN_OFF] }],
  ["is stuck at a step whose MCP server isn't approved", { set: serving({ isApproved: false }), says: (folder) => `The MCP server docs isn't approved. Approve its entry with hive mcp allow ${readRun(folder)!.factory} docs, which prints it.\n` }],
  ["is stuck at a step with an MCP server whose name no session takes", { set: serving({ name: "a__b" }), says: "the session can't start, since its MCP server 'a__b' has a name that can't be in a rule for Claude Code's tools. Give it one with only the letters from A to Z, digits and -, and single _ between them\n" }],
  ["is stuck at a step with an MCP server whose url no session takes", { set: serving({ server: { url: "https://mcp.example.com/${PATH}" } }), says: "the session can't start, since the url of its MCP server docs has a ${ in it, and Claude Code could put a variable of its own environment there, such as a key\n" }],
  ["is stuck where claude isn't on the PATH", { set: (t) => void loseClaude(t), says: "claude isn't installed, or isn't on your PATH\n" }],
  ["is stuck where the claude on the PATH can't be run", { set: (t) => writeFileSync(loseClaude(t), "#!/bin/sh\n", { mode: 0o644 }), says: noProgram }],
  ["is stuck where the claude on the PATH is a folder", { set: (t) => mkdirSync(loseClaude(t)), says: noProgram }],
  [
    "is stuck where hive's agents are to run on an account with no folder",
    { set: (t) => void setAccount(t, "gone"), says: `${homedir()}/.hive/account names an account that has no folder here, ~/.hive/accounts/gone. Name another one there, or sign in to it with:\n  CLAUDE_CONFIG_DIR=~/.hive/accounts/gone claude auth login\n` },
  ],
  [
    "is stuck where git can't say what core.hooksPath is",
    {
      set: (t) => void commands(t, { git: `case "$*" in *"--get core.hooksPath") echo 'fatal: bad config line 3' >&2; exit 128 ;; esac\nPATH="${process.env.PATH}" exec git "$@"` }),
      says: (folder) => `the session can't start, since hive can't tell where git takes the hooks of ${folder} from: fatal: bad config line 3\n`,
    },
  ],
  ["is stuck, in a chat", { set: (t) => Object.entries(IN_CHAT).forEach(([name, value]) => setEnv(t, name, value)), says: `hive take opens Claude Code in a terminal, and this is a chat. Run it in a terminal:\n${ways("take")}` }],
];
for (const [what, { run = {}, set, says, asked = [] }] of REFUSED) {
  test(`hive take is refused for a card that ${what}, and leaves it as it was`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const gh = fakeGh(t);
    gh.set({ "card/a-card": ghPull(AUTO_MERGE) });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), byWatch: true, handoffs: AT_BUILD, ...run });
    holdOf(folder).put("Linear");
    carriedIn(folder).tell({ pid: 1, told: 1 });
    set?.(t, folder, gh);
    othersCrash(folder);
    const before = stands(folder);

    const { status, stdout, stderr } = hive(folder, "take");
    assert.deepEqual([status, stdout, stderr], [1, "", typeof says === "string" ? says : says(folder)]);
    assert.deepEqual([stands(folder), saysTaken(checkout)], [before, false]);
    assert.deepEqual([claude.calls(), gh.merges().map(({ asked }) => asked)], [[], asked]);
  });
}

const STAYS = `the session was stopped before it began. The card is held, and no hive watch runs it until you go on with it, as it was or with what to do differently:\n${ways(...STUCK)}`;

/** What goes wrong once hive take holds the card, and before the session has begun. */
interface NotBegun {
  /** Who held the card before, when anyone did. */
  before?: StoppedBy;
  /** What else is set up, given the card's worktree. */
  set?: (t: TestContext, folder: string) => void;
  /** The commands that something happens at, as scripts, in which `on` is true from when hive take has the hold on and the watch's note dropped. `interrupt` interrupts a process, as Ctrl-C and hive stop do, and only once, since the test runs these commands too. `files` are those of the hold, of the watch's note and of the run. */
  scripts?: (on: string, interrupt: (pid: string) => string, files: { hold: string; note: string; run: string }) => Record<string, string>;
  says: string | RegExp;
  /** Whether the human holds the card from then on. */
  stays?: true;
  /** What a watch, or something other than hive, has changed of how the card stands since hive take began. */
  meanwhile?: Partial<ReturnType<typeof stands>>;
}

/** The rest of the script of a command that is run as it was. */
const really = (name: string) => `PATH="${process.env.PATH}" exec ${name} "$@"`;
/** A ps that can't say what the session's process is. */
const noPs = (on: string) => ({ ps: `if ${on}; then echo "ps: no more processes" >&2; exit 1; fi\n${really("ps")}` });
const NOT_NOTED = "the session was stopped before it began, since hive couldn't note its process: ps failed: ps: no more processes\n";
/** Has the git with which hive finds where to note the session's process, before it waits to hear an interrupt, do `first` before that. */
const noteGit = (on: string, first: string) => ({ git: `case "$*" in *hive-agent.lock*) if ${on}; then ${first}; fi ;; esac\n${really("git")}` });
/** Has the git that hive asks for core.hooksPath after that wait, right before it starts Claude Code, do `first` before it answers. */
const hooksGit = (on: string, first: string) => ({ git: `case "$*" in *"--get core.hooksPath") if ${on}; then ${first}; fi ;; esac\n${really("git")}` });
/** The git with which hive finds the log, which does `first` before that. */
const logGit = (on: string, first: string) => ({ git: `case "$*" in *--git-common-dir*) if ${on}; then ${first}; fi ;; esac\n${really("git")}` });
const RECORDS = path.join(homedir(), ".hive/saved-runs");

const NOT_BEGUN: [what: string, notBegun: NotBegun][] = [
  ["its process can't be noted", { scripts: noPs, says: NOT_NOTED }],
  ["its process can't be noted", { before: "Linear", scripts: noPs, says: NOT_NOTED }],
  ["its process can't be noted", { before: "you", scripts: noPs, says: NOT_NOTED }],
  ["its process can't be noted", { before: "app", scripts: noPs, says: NOT_NOTED }],
  [
    "its process can't be noted, and a watch told of the last hand-offs and stopped the card from Linear while GitHub was asked",
    { scripts: (on, _, { hold, note }) => ({ ...noPs(on), gh: `rm -f "${note}"\nprintf Linear > "${hold}"\n${really("gh")}` }), says: NOT_NOTED, meanwhile: { hold: "Linear", note: null } },
  ],
  // Its process is noted by then, and is to be ended.
  [
    "the run can't be saved",
    {
      set: (t) => t.after(() => chmodSync(RECORDS, 0o700)),
      scripts: (on) => ({ ps: `if ${on}; then chmod 500 "${RECORDS}"; fi\n${really("ps")}` }),
      says: /^hive can't keep a record of the run in \S+, since it can't read or write \S+\. EACCES: [^\n]*\n$/,
    },
  ],
  ["the claude on the PATH is a script whose interpreter is gone", { set: (t) => writeFileSync(loseClaude(t), "#!/gone/sh\n", { mode: 0o755 }), says: /^\/\S+\/claude can't be started, since what runs it isn't there, such as the program that its first line names\n$/ }],
  ["the repo's CLAUDE.md is too long for the arguments of a command", { before: "Linear", set: (_, folder) => writeFileSync(path.join(folder, "CLAUDE.md"), "x".repeat(2 * 1024 * 1024)), says: "claude can't be started, since what hive gives it is too long, such as the repo's CLAUDE.md (E2BIG)\n" }],
  ["Ctrl-C or hive stop comes before Claude Code is there, and ends the git that hive waits for", { scripts: (on, interrupt) => noteGit(on, interrupt("0")), says: STAYS, stays: true }],
  ["Ctrl-C or hive stop comes before Claude Code is there, and hive hears it only once its git has answered", { scripts: (on, interrupt) => noteGit(on, interrupt("$PPID")), says: STAYS, stays: true }],
  ["Ctrl-C or hive stop comes right before Claude Code is started, and ends the git that hive asks for core.hooksPath", { scripts: (on, interrupt) => hooksGit(on, interrupt("0")), says: STAYS, stays: true }],
  ["Ctrl-C or hive stop comes right before Claude Code is started, and hive hears it only once the git that it asks for core.hooksPath has answered", { scripts: (on, interrupt) => hooksGit(on, interrupt("$PPID")), says: STAYS, stays: true }],
  // The run says by then that the human has the step.
  ["Ctrl-C or hive stop comes as Claude Code starts, and ends the git with which hive finds the log", { scripts: (on, interrupt) => logGit(on, interrupt("0")), says: STAYS, stays: true }],
  [
    "Ctrl-C or hive stop comes as Claude Code starts, and ends the git with which hive finds the log, right after something else has changed the run",
    { scripts: (on, interrupt, { run }) => logGit(on, `touch -r "${run}" "${run}.was"; printf Changed > "${run}"; touch -r "${run}.was" "${run}"; ${interrupt("0")}`), says: new RegExp(`^the session was stopped before it began\\. The card is held, and this is wrong with its run: ${CHANGED}$`), stays: true, meanwhile: { run: "Changed" } },
  ],
  ["Ctrl-C or hive stop comes as its process is noted", { before: "Linear", scripts: (on, interrupt) => ({ ps: `if ${on}; then ${interrupt("0")}; fi\n${really("ps")}` }), says: STAYS, stays: true }],
];
for (const [what, { before, set, scripts, says, stays = false, meanwhile }] of NOT_BEGUN) {
  const was = before === undefined ? "wasn't held" : { you: "the human had stopped", Linear: "was stopped from Linear", app: "an app had stopped" }[before];
  test(`when ${what}, hive take says so, and ${stays ? "holds" : "leaves"} a card that ${was}${stays ? ", with auto-merge off" : " as it was, but for auto-merge, which stays off"}`, async (t) => {
    const { started } = workingClaude(t);
    const gh = fakeGh(t);
    gh.set({ "card/a-card": ghPull(AUTO_MERGE) });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), byWatch: true, handoffs: AT_BUILD });
    if (before !== undefined) holdOf(folder).put(before);
    carriedIn(folder).tell({ pid: 1, told: 1 });
    set?.(t, folder);
    const [hold, note, run] = ["hive-stopped", "hive-carried.json", "hive-run.json"].map((name) => fileOf(folder, name)) as [string, string, string];
    // The human's hold is empty, and one from Linear isn't. A folder can be made only once.
    if (scripts !== undefined) commands(t, scripts(`[ -e "${hold}" ] && [ ! -s "${hold}" ] && [ ! -e "${note}" ]`, (pid) => `mkdir "${started}-interrupted" 2>/dev/null && kill -INT ${pid}`, { hold, note, run }));
    const stood = stands(folder);

    const taking = spawn(process.execPath, [CLI, "take"], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const take = heard("hive take", taking);
    await until("hive take has ended", () => take.how() !== null, 30);
    assert.deepEqual([take.how(), take.out()], [[1, null], ""]);
    if (typeof says === "string") assert.equal(take.err(), says);
    else assert.match(take.err(), says);
    assert.deepEqual(stands(folder), { ...stood, ...meanwhile, ...(stays && { hold: "you", note: null }) }); // With a session left at work, it would be locked.
    assert.deepEqual([gh.merges().map(({ asked }) => asked), saysTaken(checkout)], [[TURN_OFF], false]);
  });
}

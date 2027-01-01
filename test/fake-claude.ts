// Stand-ins for claude, gh, Linear and the keychain, so that the tests start no
// real session, read no real key, and ask GitHub, Linear and other machines nothing.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { readDid } from "../src/card/log.ts";
import { PATIENCE } from "../src/git/origin.ts";
import { fileOf, git } from "../src/git/git.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { HiveError } from "../src/error.ts";
import { lockRun } from "../src/card/run-file.ts";
import type { CaseCard, Run, Slice, Taken } from "../src/card/run-types.ts";
import { fetchShipped, writeOwnDefault } from "./factory/shipped-shared.ts";
import "./leftovers.ts";

process.env.HIVE_DISPATCHER_PORT = "0"; // Any that is free, since test files run at once, and whoever runs them may have a dispatcher on the usual one.
delete process.env.HIVE_FOR_AGENT; // An agent may run them, and a hive test that a test starts is as one by hand.
delete process.env.HIVE_CHAT; // They may be run from a chat, and a hive that a test starts is to stay with the test.
delete process.env.HIVE_OWN_CLAUDE_CONFIG_DIR; // A chat on an account, or an agent there, may hand it on, and what hive hides goes by it.

// hive counts every run of the tests in the home folder, and those that a test makes aren't real ones.
const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-home-")));
process.env.HOME = home;
process.on("exit", () => rmSync(home, { recursive: true }));

/** Lets a worker with that home folder, and hive test with no dispatcher, run tests on a computer with no sandbox for them, as Linux is, by the file with which its owner says so. ~/.hive gets the usual mode, so that a test still sees that hive closes it to others. */
export function letTestsRun(home: string): void {
  mkdirSync(path.join(home, ".hive"), { recursive: true });
  writeFileSync(path.join(home, ".hive/unsandboxed-tests"), "");
}
letTestsRun(home);

// A space's own default, and hive's own factories and routines, import a repo on GitHub, so what they import is there as if hive had fetched it before.
fetchShipped(home);
process.env.GIT_ALLOW_PROTOCOL = "file:ext"; // So that a test that would fetch over the network all the same fails, rather than reach it. A few tests stand in for a remote with git's ext.

// Most of the time that hive takes to start goes to node loading its modules, so each hive that a test starts reads them from what the ones before it compiled. It isn't in the home folder, since tests look at what that holds.
const compiled = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-compiled-")));
process.env.NODE_COMPILE_CACHE = compiled;
process.on("exit", () => rmSync(compiled, { recursive: true, force: true }));

// Whoever runs the tests may have a key in the keychain. This one holds none, unless a test puts fakeKeychain before it.
const bin = path.join(home, "bin");
mkdirSync(bin);
writeFileSync(path.join(bin, "security"), "#!/bin/sh\necho 'security: The specified item could not be found in the keychain.' >&2\nexit 44\n", { mode: 0o755 });
// Nor is any test to change what starts by itself on the computer that runs it, which a home folder of its own wouldn't prevent.
writeFileSync(path.join(bin, "launchctl"), "#!/bin/sh\necho 'This launchctl is a stand-in that does nothing.' >&2\nexit 1\n", { mode: 0o755 });
writeFileSync(path.join(bin, "systemctl"), "#!/bin/sh\necho 'This systemctl is a stand-in that does nothing.' >&2\nexit 1\n", { mode: 0o755 });
writeFileSync(path.join(bin, "loginctl"), "#!/bin/sh\necho 'This loginctl is a stand-in that does nothing.' >&2\nexit 1\n", { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

export async function until(what: string, isSo: () => boolean | Promise<boolean>, seconds = 10): Promise<void> {
  for (let tries = 0; !(await isSo()); tries++) {
    if (tries === seconds * 20) assert.fail(`waited too long until ${what}`);
    await setTimeout(50);
  }
}

/** Puts a file in the place of the folder of hive's records of the runs that it saved, until the test ends, so that hive can neither read one nor tell whether there is one. */
export function spoilRecords(t: TestContext): void {
  const records = path.join(home, ".hive/saved-runs");
  const aside = `${records}-aside`;
  mkdirSync(records, { recursive: true });
  renameSync(records, aside);
  writeFileSync(records, "");
  t.after(() => {
    rmSync(records);
    renameSync(aside, records);
  });
}

/** Has hive read its records of the runs that it saved but write none, until the test ends. */
export function closeRecords(t: TestContext): void {
  const records = path.join(home, ".hive/saved-runs");
  mkdirSync(records, { recursive: true });
  chmodSync(records, 0o500);
  t.after(() => chmodSync(records, 0o700));
}

/** All that is in the files in `folder`, and in those of its folders. */
export function allIn(folder: string): string {
  if (!existsSync(folder)) return "";
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => path.join(folder, name)).filter((file) => statSync(file).isFile()).map((file) => readFileSync(file, "utf8")).join("\n");
}

/** What tells a chat from a terminal in its environment. */
export const IN_CHAT = { HIVE_CHAT: "1" };

/** Has a stand-in for a terminal, or for a chat with the `marks` of one, run hive in `cwd`, and waits until that command has ended. The shell itself goes on. `printed` is what the command printed, and then its exit code. */
export async function fromShell(marks: Record<string, string>, cwd: string, ...args: string[]) {
  const cli = path.join(import.meta.dirname, "../src/cli.ts");
  const command = ["-c", '"$@" 2>&1; echo "ended with $?"; exec sleep 1000', "sh", process.execPath, cli, ...args];
  const shell = spawn("sh", command, { cwd, env: { ...process.env, ...marks }, stdio: ["ignore", "pipe", "ignore"], detached: true });
  let printed = "";
  shell.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  await until(`hive ${args[0]} ends in the shell`, () => /ended with \d+\n$/.test(printed), 60); // A routine runs the tests first.
  return { shell, printed };
}

/** The same from a chat. */
export async function fromChat(cwd: string, ...args: string[]) {
  const { shell: chat, printed } = await fromShell(IN_CHAT, cwd, ...args);
  return { chat, printed };
}

/** What the watches of the repo did, as Herdr's Services tile is told of it, in the order they did it. */
export function didOf(checkout: string): string[] {
  return readDid(checkout).map(({ name, text }) => `${name}: ${text}`);
}

/** What one call to a stand-in was given. */
interface Call {
  args: string[];
  message: string;
  cwd: string;
  /** Whether its environment had LINEAR_API_KEY. */
  hadKey: boolean;
  /** The ANTHROPIC_API_KEY in its environment, or null when that had none. */
  billedTo: string | null;
  /** The CLAUDE_CONFIG_DIR in its environment, or null when that had none. */
  configDir: string | null;
  /** The HIVE_OWN_CLAUDE_CONFIG_DIR in its environment, or null when that had none. */
  ownConfigDir: string | null;
  /** Which of the tokens that Claude Code puts before its own sign-in its environment had. */
  tokens: string[];
  /** The CLAUDE_CODE_RETRY_WATCHDOG in its environment, or null when that had none. */
  watchdog: string | null;
  /** The CLAUDE_CODE_SUBPROCESS_ENV_SCRUB in its environment, or null when that had none. */
  scrub: string | null;
  /** The CLAUDE_CODE_EFFORT_LEVEL in its environment, or null when that had none. */
  effortLevel: string | null;
  /** The HIVE_CHAT in its environment, or null when that had none. */
  chat: string | null;
  /** The HIVE_ASKED_BY in its environment, or null when that had none. */
  askedBy: string | null;
  /** Whether its environment had HIVE_TELEGRAM_TOKEN. */
  hadBotToken: boolean;
  /** The names in its environment that start with HIVE_SECRET_, each a secret for agents. */
  secrets: string[];
  /** When it was called, in milliseconds. */
  at: number;
}

/**
 * Puts a claude first on the PATH that prints the next of `outputs` each time
 * it is called, or the last once they run out. `folder` is a checkout to work
 * in, and `calls` is what each call was given. An error among `outputs` is one
 * that it fails with.
 */
export function fakeClaude(t: TestContext, outputs: (string | Error)[], code = 0): { folder: string; calls: () => Call[] } {
  const claude = fakeCommand(t, "claude", outputs, code);
  execFileSync("git", ["init", "--quiet"], { cwd: claude.folder });
  return claude;
}

/** Puts a gh first on the PATH that answers for an issue: it prints `output`, and `complaint` as its error. */
export function fakeGhIssue(t: TestContext, output: string, code = 0, complaint = ""): { calls: () => Call[] } {
  return fakeCommand(t, "gh", [output], code, complaint);
}

/** Puts a gh first on the PATH that prints the next of `outputs` each time it is called. One that is an error is what it fails with. */
export function fakeGhIssues(t: TestContext, outputs: (string | Error)[]): { calls: () => Call[] } {
  return fakeCommand(t, "gh", outputs, 0);
}

/** An issue as a test tells of it, with what isn't said left out. It is open unless `closed`. */
export interface Told {
  number: number;
  title: string;
  text?: string;
  closed?: boolean;
  /** The type of its state in Linear, when it isn't that of an issue in hand, or a completed one. */
  state?: string;
  /** The id of its team in Linear, or of its repo in GitHub, when it isn't the one that most are in. */
  team?: string;
  blockers?: Told[];
  parent?: Told;
  subIssues?: Told[];
  /** Its labels in Linear, each with the group that it is in, if any. */
  labels?: { name: string; group?: string }[];
  /** The moves of it in Linear's history, the oldest first, each to a status of that type and by that user, or by no one that Linear names when that is null. By default the owner of hive's key moved it to the status it has. */
  moves?: [to: string, by: string | null][];
  /** What else was changed of it, as Linear's history has it. By default nothing was. */
  edits?: Edit[];
  /** Who made it, or no one that its tracker names, such as an integration in Linear, when that is null. By default the owner of hive's key, or the account that gh is signed in as. */
  creator?: string | null;
  /** Who was the last to edit its text on GitHub, or no one that GitHub names when that is null. By default no one has edited it. */
  editor?: string | null;
  /** Who was the last to change its title on GitHub, or no one that GitHub names when that is null. By default no one has changed it. */
  renamer?: string | null;
  /** When it was made, as its tracker says it, and when that editor edited it and when that one changed its title, as GitHub says it. Each is the start of 2026 by default, which is also the time of the first move in Linear's history. */
  madeAt?: string;
  editedAt?: string;
  renamedAt?: string;
}

/** A change of an issue in Linear's history, other than a move. One that gives none of `title`, `text` and `under` changed something else, such as a label. */
export interface Edit {
  /** When its entry was made, in minutes after the issue's first move. The moves come a minute apart, and an edit at the minute of one is in that move's own entry, by whoever moved it. */
  at: number;
  /** When its entry was last updated, in the same minutes, when that is later, or null when Linear doesn't say. */
  until?: number | null;
  /** Whose the entry is, or no one's that Linear names when that is null or left out. */
  by?: string | null;
  /** Whether it changed the title. */
  title?: true;
  /** Who changed the description, or null when Linear doesn't list them. With false, Linear says that no one did, and left out, it says nothing of the description. */
  text?: string[] | null | false;
  /** The number of the issue that it was put under. */
  under?: number;
}

/** The user that hive's Linear key belongs to, which is also the account that gh is signed in as, and another one. */
export const ME = "me";
export const SOMEONE = "someone";

/** The link of an issue in the repo acme/api, or in the one that is called `repo` when that isn't the one that most are in. */
export function ghLink(number: number, repo = "home"): string {
  return `https://github.com/acme/${repo === "home" ? "api" : repo}/issues/${number}`;
}

/** What gh prints when hive asks it for the issue, or for what that blocks, which is `blocked`. */
export function ghIssue(told: Told, blocked: Told[] = []): string {
  const start = "2026-01-01T00:00:00Z";
  const issue = ({ number, title, text = "", closed = false, team = "home", blockers = [], parent, subIssues = [], creator = ME, editor, renamer, madeAt = start, editedAt = start, renamedAt = start }: Told): object => ({
    __typename: "Issue",
    viewerDidAuthor: creator === ME,
    author: creator && { login: creator },
    createdAt: madeAt,
    editor: editor ? { login: editor } : null,
    lastEditedAt: editor === undefined ? null : editedAt,
    timelineItems: { nodes: renamer === undefined ? [] : [{ actor: renamer && { login: renamer }, createdAt: renamedAt }] },
    id: `id-${number}`,
    repository: { id: team, nameWithOwner: ghLink(number, team).split("/").slice(3, 5).join("/"), viewerPermission: "WRITE" },
    number,
    title,
    url: ghLink(number, team),
    state: closed ? "CLOSED" : "OPEN",
    body: text,
    blockedBy: { nodes: blockers.map(issue) },
    parent: parent === undefined ? null : issue(parent),
    subIssues: { nodes: subIssues.map(issue) },
  });
  return JSON.stringify({ data: { repository: { issueOrPullRequest: issue(told) }, node: { blocking: all(blocked.map(issue)) } } });
}

/** A key for Linear, as the tests have it in the environment. */
export const KEY = "lin_api_secret";

/** An open issue that others name. */
export const OTHER = { id: "id-999", identifier: "LAB-999", title: "Another issue", url: "https://linear.app/acme/issue/LAB-999", trashed: null, state: { name: "Todo", type: "unstarted" } };

/** What the statuses of each type are called, as a team has them by default. */
const STATUS_NAMES: Record<string, string> = { triage: "Triage", backlog: "Backlog", unstarted: "Todo", started: "In Progress", completed: "Done" };

/** A status of the type `type`, with its name. */
function stateOf(type: string): { name: string; type: string } {
  return { name: STATUS_NAMES[type] ?? type, type };
}

/** An issue's history as Linear gives it: an entry for each of `moves`, a minute apart, and one for each of `edits` that isn't in a move's own. */
export function linearHistory(moves: NonNullable<Told["moves"]>, edits: Edit[] = []): object[] {
  const time = (minute: number) => new Date(Date.UTC(2026, 0, 1) + minute * 60_000).toISOString();
  const entry = (at: number, by: string | null, to: string | null, edit?: Edit) => ({
    createdAt: time(at),
    updatedAt: edit?.until === null ? null : time(edit?.until ?? at),
    actor: by === null ? null : { id: by },
    toState: to === null ? null : { type: to },
    toTitle: edit?.title ? "Another title" : null,
    updatedDescription: edit?.text === undefined ? null : edit.text !== false,
    descriptionUpdatedBy: edit?.text ? edit.text.map((id) => ({ id })) : null,
    toParent: edit?.under === undefined ? null : { id: `id-${edit.under}` },
  });
  const own = edits.filter(({ at }) => moves[at] === undefined);
  return [...moves.map(([to, by], i) => entry(i, by, to, edits.find(({ at }) => at === i))), ...own.map((edit) => entry(edit.at, edit.by ?? null, null, edit))];
}

/** An issue as Linear gives it. Each of its blockers is a relation, beside one that isn't a blocker. It blocks nothing. */
export function linearIssue({ number, title, text = "", closed = false, state, team = "home", blockers = [], parent, subIssues = [], labels = [], moves, edits, creator = ME, madeAt = "2026-01-01T00:00:00Z" }: Told): object {
  const relations = [...blockers.map((blocker) => ({ type: "blocks", issue: linearIssue(blocker) })), { type: "related", issue: OTHER }];
  const type = typeOfTold({ number, title, closed, ...(state === undefined ? {} : { state }) });
  return {
    creator: creator && { id: creator },
    createdAt: madeAt,
    history: all(linearHistory(moves ?? [[type, ME]], edits)),
    id: `id-${number}`,
    team: { id: team },
    identifier: `LAB-${number}`,
    title,
    url: `https://linear.app/acme/issue/LAB-${number}`,
    description: text,
    trashed: null,
    state: stateOf(typeOfTold({ number, title, closed, ...(state === undefined ? {} : { state }) })),
    inverseRelations: all(relations),
    relations: all([]),
    parent: parent === undefined ? null : linearIssue(parent),
    children: all(subIssues.map(linearIssue)),
    labels: { nodes: labels.map(({ name, group }) => ({ name, parent: group === undefined ? null : { name: group } })) },
  };
}

/** A list in Linear's answer that has all there is. */
export function all(nodes: object[]): object {
  return { nodes, pageInfo: { hasNextPage: false } };
}

/** Stands in for Linear, which answers each request with `body`, or with what that gives for the request's query. Gives back the requests it got. A `key` of null is none. */
export function fakeLinear(t: TestContext, body: unknown, status = 200, key: string | null = KEY): { url: string; init: RequestInit }[] {
  setEnv(t, "LINEAR_API_KEY", key ?? undefined);
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    new Headers(init.headers); // As the real one, it refuses a header that can't be sent, and quotes it.
    requests.push({ url, init });
    const asked = JSON.parse(init.body as string) as { query: string; variables: Record<string, string> };
    const answer = typeof body === "function" ? body(asked.query, asked.variables) : body;
    return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status });
  });
  return requests;
}

/** Stands in for Linear in each hive that the test starts, where fakeLinear can't. It answers each request with the next of `answers` as its data, or with no data for null, whichever hive it comes from. Gives back what they asked. */
export function linearInTurn(t: TestContext, answers: (object | null)[]): () => { query: string; variables: object }[] {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const log = path.join(folder, "asked.jsonl");
  const module = path.join(folder, "linear.mjs");
  writeFileSync(
    module,
    `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const [log, answers] = ${JSON.stringify([log, answers])};
globalThis.fetch = async (_, { body }) => {
  const before = existsSync(log) ? readFileSync(log, "utf8").trim().split("\\n").length : 0;
  appendFileSync(log, body.replaceAll("\\n", " ") + "\\n");
  return new Response(JSON.stringify(before < answers.length ? { data: answers[before] } : { errors: [{ message: "It wasn't to be asked again." }] }));
};
`,
  );
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  setEnv(t, "LINEAR_API_KEY", KEY);
  return () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
}

/** Has something stand in for Linear in hive's own process, where the test can't, which answers with `issue`, or can't be reached when that is null, and gives back what it was asked. One answer has what a read, and a move to In Progress, each look for. */
export function standInForLinear(t: TestContext, checkout: string, issue: object | null): () => string[] {
  const [linear, asked] = ["linear.mjs", "asked"].map((file) => path.join(path.dirname(checkout), file)) as [string, string];
  const answer = JSON.stringify({ data: { issue, team: { states: { nodes: [{ id: "progress", name: "In Progress", position: 1 }] } }, issueUpdate: { success: true } } });
  writeFileSync(linear, `import { appendFileSync } from "node:fs";\nglobalThis.fetch = async (url, { body }) => {\n  appendFileSync(${JSON.stringify(asked)}, body + "\\n");\n  ${issue === null ? 'throw new TypeError("fetch failed")' : `return new Response(${JSON.stringify(answer)})`};\n};\n`);
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(linear)}`);
  setEnv(t, "LINEAR_API_KEY", KEY);
  return () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : []);
}

/** The states that a team has of each type, each type with two, given out of order. */
export const STATES: Record<string, { id: string; name: string; position: number }[]> = {
  unstarted: [{ id: "later", name: "Later", position: 2 }, { id: "todo", name: "Todo", position: 1 }],
  completed: [{ id: "released", name: "Released", position: 5 }, { id: "done", name: "Done", position: 3.5 }],
  started: [{ id: "review", name: "In Review", position: 2.5 }, { id: "progress", name: "In Progress", position: 1.5 }],
};

/** Whether the query is the one that each pass of a watch sends for the statuses of its cards' issues. */
export const readsStatuses = (query: string) => query.includes("$filter: IssueFilter!");

/** The requests that Linear got but for those, which each pass sends while a card from Linear hasn't merged. */
export const besidesStatuses = (requests: object[]) => (requests as { init: RequestInit }[]).filter(({ init }) => !readsStatuses((JSON.parse(init.body as string) as { query: string }).query));

/** What Linear answers to that query, or null when it isn't that. `typeOf` gives the type of an issue's status by the issue's name, or undefined when Linear has no such issue. */
export function statusAnswer(query: string, variables: unknown, typeOf: (name: string) => string | undefined): object | null {
  if (!readsStatuses(query)) return null;
  const { filter } = variables as { filter: { or: { team: { key: { eq: string } }; number: { in: number[] } }[] } };
  const names = filter.or.flatMap(({ team, number }) => number.in.map((one) => `${team.key.eq}-${one}`));
  return { data: { issues: all(names.flatMap((name) => (typeOf(name) === undefined ? [] : [{ url: `https://linear.app/acme/issue/${name}/its-title`, state: { type: typeOf(name) } }]))) } };
}

/** The type of the status that an issue has in Linear. */
const typeOfTold = ({ closed, state }: Told) => state ?? (closed ? "completed" : "started");

/** What Linear answers to a query for the team LAB, or for labels by their name, of which the workspace has one in the group Space, `label-<name>`, and one in the group Repo, `repo-<name>`, so that the label of any space and any repo is found there. It is null when the query is neither. */
function spaceLabelAnswer(query: string, variables?: Record<string, string>): object | null {
  if (query.includes("teams(")) return { data: { teams: { nodes: [{ id: "team-lab", key: "LAB", name: "Lab" }] } } };
  if (!query.includes("issueLabels(")) return null;
  const name = variables?.name ?? "";
  const inGroup = (id: string, group: string) => ({ id: `${id}-${name}`, name, isGroup: false, parent: { name: group }, team: null });
  return { data: { issueLabels: { nodes: [inGroup("label", "Space"), inGroup("repo", "Repo")] } } };
}

/** What Linear answers to each query as it tells of an issue, whose team has two states of each type, and then moves it. It gives the states of the type asked for, or completed ones. Nothing is to be archived. The team has the label of any space and any repo, as spaceLabelAnswer has it. The owner of hive's key is ME. */
export function closing(told: Told, states = STATES): (query: string, variables?: Record<string, string>) => object {
  return (query, variables) => statusAnswer(query, variables, (name) => (name === `LAB-${told.number}` ? typeOfTold(told) : undefined)) ?? spaceLabelAnswer(query, variables) ?? ({
    data: query.includes("completedAt") ? { issues: all([]) } : query.startsWith("mutation") ? { issueUpdate: { success: true } } : /team\(/.test(query) ? { team: { states: { nodes: states[variables?.type ?? "completed"] } } } : { viewer: { id: ME }, issue: linearIssue(told) },
  });
}

/** Stands in for Linear as `closing` has it, with the team's `states`, and tells of `parent` too when it is asked for that by its name. `changes` is what each change it was asked for was given. */
export function closingLinear(t: TestContext, told: Told, parent = told, states = STATES): { requests: object[]; changes: () => object[] } {
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => closing(variables.id === `LAB-${parent.number}` ? parent : told, states)(query, variables));
  return { requests, changes: () => changesIn(requests) };
}

/** What each change among the requests that Linear got was given. */
function changesIn(requests: { init: RequestInit }[]): object[] {
  const asked = requests.map(({ init }) => JSON.parse(init.body as string) as { query: string; variables: object });
  return asked.filter(({ query }) => query.startsWith("mutation")).map(({ variables }) => variables);
}

/**
 * Stands in for Linear with all of `issues`, each asked for by its name or its
 * id. An issue blocks those that name it in their `blockers`, and once it is
 * closed, it is closed wherever it is named. A sub-issue that it is asked to
 * make gets the next number after theirs, is in Todo, as hive makes it, and can be asked
 * for from then on. The queries that `fails` finds, each with its variables
 * after it as JSON, get an error. `requests` and `changes` are as in
 * closingLinear.
 */
export function linearWith(t: TestContext, issues: Told[], fails?: RegExp): { requests: object[]; changes: () => object[] } {
  const done = new Set(issues.filter(({ closed }) => closed).map(({ number }) => number));
  const now = (told: Told): Told => {
    const { blockers = [], parent, subIssues = [] } = told;
    const closed = done.has(told.number) ? { closed: true, state: "completed" } : {};
    return { ...told, ...closed, blockers: blockers.map(now), subIssues: subIssues.map(now), ...(parent === undefined ? {} : { parent: now(parent) }) };
  };
  const newest = Math.max(...issues.map(({ number }) => number));
  const made: (Told & { parent: Told; blockers: Told[] })[] = [];
  const withMade = (told: Told): Told => {
    const own = made.filter(({ parent }) => parent.number === told.number).map(({ parent, ...sub }) => sub); // With its parent, it would go round for ever.
    return { ...told, subIssues: [...(told.subIssues ?? []), ...own] };
  };
  const requests = fakeLinear(t, (query: string, variables: Record<string, string>) => {
    if (fails?.test(`${query} ${JSON.stringify(variables)}`)) return { errors: [{ message: "It is down." }] };
    const known = [...issues, ...made];
    const parents = known.flatMap(({ parent }) => parent ?? []); // One that only its sub-issue names can be asked for too.
    const named = (id = "") => [...known, ...parents].find((issue) => issue.number === Number(/\d+$/.exec(id)?.[0]));
    const statuses = statusAnswer(query, variables, (name) => {
      const issue = named(name);
      return issue && typeOfTold(now(issue));
    });
    if (statuses !== null) return statuses;
    if (query.includes("issueCreate")) {
      const { title, text, parent } = variables as { title: string; text: string; parent: string };
      const sub = { number: newest + made.length + 1, title, text, state: "unstarted", parent: named(parent)!, blockers: [] };
      made.push(sub);
      return { data: { issueCreate: { issue: linearIssue(sub) } } };
    }
    if (query.includes("issueRelationCreate")) {
      made.find(({ number }) => number === named(variables.issue)!.number)!.blockers.push(named(variables.blocker)!);
      return { data: { issueRelationCreate: { success: true } } };
    }
    const number = Number(/\d+$/.exec(variables.issue ?? variables.id ?? "")?.[0]);
    if (variables.state === "done") done.add(number);
    const told = named(variables.id);
    if (told === undefined || variables.issue !== undefined) return closing(issues[0]!)(query, variables);
    const blocked = known.filter(({ blockers = [] }) => blockers.some((blocker) => blocker.number === number));
    const relations = [{ type: "related", relatedIssue: { ...OTHER, team: { id: "home" } } }, ...blocked.map((issue) => ({ type: "blocks", relatedIssue: linearIssue(now(issue)) }))];
    return { data: { viewer: { id: ME }, issue: { ...linearIssue(now(withMade(told))), relations: all(relations) } } };
  });
  return { requests, changes: () => changesIn(requests) };
}

/** Puts a macOS keychain first on the PATH that holds `key` in every item, or when `key` is a map, the key of each item that it has, and no other item. Gives back what it was asked, a line for each time. */
export function fakeKeychain(t: TestContext, key: string | Record<string, string>): () => string[] {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  const log = path.join(folder, "asked");
  // As security does, it ends with 44 when it has no such item.
  const answer =
    typeof key === "string"
      ? `echo '${key}'\n`
      : `case "$3" in\n${Object.entries(key).map(([item, value]) => `  '${item}') echo '${value}';;\n`).join("")}  *) echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2; exit 44;;\nesac\n`;
  writeFileSync(path.join(folder, "security"), `#!/bin/sh\necho "$*" >> "${log}"\n${answer}`, { mode: 0o755 });
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
  t.after(() => rmSync(folder, { recursive: true }));
  return () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
}

/** A key for Anthropic, as the tests have it in the keychain. */
export const API_KEY = "sk-ant-secret";

/** Has `~/.hive/billing` say `text` until the test ends, or not be there when that is null. */
export function setBilling(t: TestContext, text: string | null): void {
  const file = path.join(home, ".hive/billing");
  mkdirSync(path.dirname(file), { recursive: true });
  if (text === null) rmSync(file, { force: true });
  else writeFileSync(file, text);
  t.after(() => rmSync(file, { recursive: true, force: true })); // A test can put a folder there.
}

/** Has `~/.hive/api-key` say `text` until the test ends, or not be there when that is null. */
export function setApiKey(t: TestContext, text: string | null): void {
  const file = path.join(home, ".hive/api-key");
  mkdirSync(path.dirname(file), { recursive: true });
  rmSync(file, { recursive: true, force: true });
  if (text !== null) writeFileSync(file, text);
  t.after(() => rmSync(file, { recursive: true, force: true })); // A test can put a folder there.
}

/** Has `~/.hive/account` say `text` until the test ends, or not be there when that is null, with a folder in `~/.hive/accounts` for each of `names`. Gives back the folder that those are in. */
export function setAccount(t: TestContext, text: string | null, ...names: string[]): string {
  const file = path.join(home, ".hive/account");
  const accounts = path.join(home, ".hive/accounts");
  mkdirSync(accounts, { recursive: true });
  for (const name of names) mkdirSync(path.join(accounts, name), { recursive: true });
  if (text === null) rmSync(file, { force: true });
  else writeFileSync(file, text);
  t.after(() => [file, accounts].forEach((made) => rmSync(made, { recursive: true, force: true }))); // A test can put a folder in place of the file.
  return accounts;
}

function fakeCommand(t:TestContext, name: string, outputs: (string | Error)[], code: number, complaint = ""): { folder: string; calls: () => Call[] } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  const log = path.join(folder, "calls.jsonl");
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Call) : []);
  // Only claude is given its message there. The watch leaves the stdin of its gh open, so one that read it would never end.
  const message = name === "claude" ? 'fs.readFileSync(0, "utf8")' : '""';
  // The watch asks claude for its version to see whether it starts, which is no session, so it uses up no output and counts as no call.
  const version = name === "claude" ? 'if (process.argv[2] === "--version") return console.log("2.1.348 (Claude Code)");\n' : "";
  writeFileSync(
    path.join(folder, name),
    `#!${process.execPath}
${version}const fs = require("node:fs");
const [log, outputs, complaint] = ${JSON.stringify([log, outputs.map((output) => (output instanceof Error ? { error: output.message } : output)), complaint])};
const before = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\\n").length : 0;
const call = { args: process.argv.slice(2), message: ${message}, cwd: process.cwd(), hadKey: "LINEAR_API_KEY" in process.env, billedTo: process.env.ANTHROPIC_API_KEY ?? null, configDir: process.env.CLAUDE_CONFIG_DIR ?? null, ownConfigDir: process.env.HIVE_OWN_CLAUDE_CONFIG_DIR ?? null, tokens: ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN"].filter((name) => name in process.env), watchdog: process.env.CLAUDE_CODE_RETRY_WATCHDOG ?? null, scrub: process.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB ?? null,effortLevel: process.env.CLAUDE_CODE_EFFORT_LEVEL ?? null, chat: process.env.HIVE_CHAT ?? null, askedBy: process.env.HIVE_ASKED_BY ?? null, hadBotToken: "HIVE_TELEGRAM_TOKEN" in process.env, secrets: Object.keys(process.env).filter((name) => name.startsWith("HIVE_SECRET_")), at: Date.now() };
fs.appendFileSync(log, JSON.stringify(call) + "\\n");
const output = outputs[Math.min(before, outputs.length - 1)];
process.stdout.write(output.error === undefined ? output : "");
process.stderr.write(output.error ?? complaint);
process.exitCode = output.error === undefined ? ${code} : 1;
`,
  );
  chmodSync(path.join(folder, name), 0o755);
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
  t.after(() => rmSync(folder, { recursive: true }));
  return { folder, calls };
}

/** Puts commands first on the PATH, each a shell script, and gives back the folder they are in. */
export function commands(t: TestContext, scripts: Record<string, string>): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [name, script] of Object.entries(scripts)) {
    writeFileSync(path.join(folder, name), `#!/bin/sh\n${script}\n`);
    chmodSync(path.join(folder, name), 0o755);
  }
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
  return folder;
}

/** Has only git, ps, gh and security be on the PATH, each as it was, and so no claude, whatever whoever runs the tests has. Gives back the path that a claude there would have. */
export function loseClaude(t: TestContext): string {
  const { PATH } = process.env;
  const folder = commands(t, Object.fromEntries(["git", "ps", "gh", "security"].map((name) => [name, `PATH="${PATH}" exec ${name} "$@"`])));
  setEnv(t, "PATH", folder);
  return path.join(folder, "claude");
}

/** Puts a git first on the PATH that, once it has made a worktree, makes the file `began` and then goes on until it is stopped, so that whoever makes one is held there. */
export function holdWorktrees(t: TestContext, began: string): void {
  const real = `PATH="${process.env.PATH}"`;
  commands(t, { git: `case "$*" in *"worktree add"*) ${real} git "$@"; touch "${began}"; exec sleep 1000 ;; esac\n${real} exec git "$@"` });
}

/** Puts a docker first on the PATH that does nothing but note that it was run, and gives back the arguments of each call. */
export function noteDocker(t: TestContext): () => string[] {
  const folder = commands(t, { docker: 'echo "$*" >> "$0-was-asked"' });
  const asked = path.join(folder, "docker-was-asked");
  return () => (existsSync(asked) ? readFileSync(asked, "utf8").split("\n").filter(Boolean) : []);
}

/** What a stand-in for just does first, so that a worker that asks for its version doesn't start its tests. */
export const SAYS_VERSION = `[ "$1" != --version ] || { echo "just 1.0"; exit; }\n`;

/** What a stand-in for just does first, for hive to see that its just test takes areas, and to know its version. */
export const TAKES_AREAS = `${SAYS_VERSION}[ "$1" != --dump ] || { echo '{"recipes":{"test":{"parameters":[{"kind":"star","name":"areas"}]}}}'; exit; }\n`;

/** Has ps fail from here on, as when the computer can start no more processes. */
export function breakPs(t: TestContext): void {
  commands(t, { ps: 'echo "ps: no more processes" >&2; exit 1' });
}

/** Has the next git that is run with `args`, one after another, be ended by a signal, as by a Ctrl-C that reaches it. Any other is the real one. */
export function cutOffGit(t: TestContext, args: string): void {
  commands(t, { git: `case "$*" in *"${args}"*) mkdir "$0-was-cut-off" 2>/dev/null && kill -INT $$ ;; esac\nPATH="${process.env.PATH}" exec git "$@"` });
}

/**
 * Leaves only the real git and ps on the PATH, and takes that git away too once it
 * was run `times` times with `after`, one argument after another, or at once when
 * `after` is null, so that no git can be started, as when the computer can start no
 * more processes. `isGone` says whether that is so yet, and `bringBack` puts all
 * that was on the PATH back.
 */
export function loseGit(t: TestContext, after: string | null, times = 1): { isGone: () => boolean; bringBack: () => void } {
  const { PATH } = process.env;
  const folder = commands(t, { ps: `PATH="${PATH}" exec ps "$@"` });
  const script = path.join(folder, "git");
  const count = `echo >> "$0-asked"\n  [ $(($(wc -l < "$0-asked"))) -lt ${times} ] || rm "$0"`;
  if (after !== null) writeFileSync(script, `#!/bin/sh\nPATH="${PATH}"\ncase "$*" in *"${after}"*)\n  ${count} ;;\nesac\nexec git "$@"\n`, { mode: 0o755 });
  setEnv(t, "PATH", folder);
  return { isGone: () => !existsSync(script), bringBack: () => setEnv(t, "PATH", PATH) };
}

/** The variables that each test has set. */
const changed =new WeakMap<TestContext, Set<string>>();

/** Sets an environment variable for one test, or takes it away when `value` is undefined. */
export function setEnv(t: TestContext, name: string, value: string | undefined): void {
  const set = (to: string | undefined) => {
    if (to === undefined) delete process.env[name];
    else process.env[name] = to;
  };
  const before = process.env[name];
  set(value);
  const names = changed.get(t) ?? new Set();
  if (names.has(name)) return; // What it was before the test is put back already.
  changed.set(t, names.add(name));
  t.after(() => set(before));
}

/**
 * Puts a gh first on the PATH that knows the pull requests that `set` was last
 * given, by branch, as `gh pr view --json` prints them, each with its `checks`
 * as `gh pr checks --json` does. A string in place of one is an error for gh
 * to fail with. `merges` is each `gh pr merge` it was asked for, which turns
 * auto-merge on or off, or with neither `--auto` nor `--disable-auto` merges the
 * pull request at once, or fails with the pull request's `refuses`. `behind` is
 * how many commits its base has and it doesn't, none when left out, or an error
 * to fail with. `updates` is the link of each that it was asked to update the
 * branch of, which changes nothing, or fails with its `refusesUpdate`. It also
 * tells of the issues that `tell` was last given, each by its number or its id,
 * and fails to read what the `fails` given with them matches, as linearWith has it.
 * As in linearWith, an issue blocks those that name it in their `blockers`, and
 * once it is closed, it is closed wherever it is named. `closes` is the id of
 * each that it was asked to close. It makes sub-issues as linearWith does, and
 * an issue that is part of none, from 21 on, in acme/api, which has no labels
 * and no open issue that hive made. `makes` is what each issue that it made,
 * and each blocking link, was asked for with.
 * Every branch requires a check by a ruleset, until `rule` says what GitHub
 * gives of a branch's rulesets and of its protection, where a string is an error
 * to fail with. `ruleAsks` is the path of each time that it was asked for either.
 * It is signed in as `me`, until `signIn` gives another login, or an error to
 * fail with. It gives the comments of a review of a pull request from the
 * `comments` that the review was set with, or fails with them when they are a
 * string.
 * Its calls are safe to run at once, as the watch does for its cards: each
 * change is made under a lock, and each file is written whole, so that a read
 * never sees it half-written.
 */
export function fakeGh(t: TestContext): {
  set: (pulls: Record<string, object | string>) => void;
  merges: () => { asked: string; at: number }[];
  updates: () => string[];
  tell: (issues: Told[], fails?: RegExp) => void;
  closes: () => string[];
  makes: () => object[];
  rule: (rules: object[] | string, protection?: object | string) => void;
  ruleAsks: () => string[];
  signIn: (login: string | { fails: string }) => void;
} {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  const file = path.join(folder, "pulls.json");
  const log = path.join(folder, "merges.jsonl");
  const updated = path.join(folder, "updated.txt");
  const issues = path.join(folder, "issues.json");
  const closed = path.join(folder, "closed.txt");
  const made = path.join(folder, "made.jsonl");
  const updates = () => readFileSync(updated, "utf8").split("\n").slice(0, -1);
  const merges = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { asked: string; at: number }) : []);
  const makes = () => (existsSync(made) ? readFileSync(made, "utf8").trim().split("\n").map((line) => JSON.parse(line) as object) : []);
  // A gh may read the file while a test writes it, so it is written beside it and moved into place whole.
  const save = (to: string, text: string) => {
    writeFileSync(`${to}.${process.pid}`, text);
    renameSync(`${to}.${process.pid}`, to);
  };
  const set = (pulls: Record<string, object | string>) => save(file, JSON.stringify(pulls));
  const closes = () => readFileSync(closed, "utf8").split("\n").slice(0, -1);
  const tell = (known: Told[], fails?: RegExp) => {
    const blockedBy = (blocker: Told) => known.filter(({ blockers = [] }) => blockers.some(({ number }) => number === blocker.number));
    const answers = Object.fromEntries(known.map((told) => [`id-${told.number}`, ghIssue(told, blockedBy(told))]));
    save(issues, JSON.stringify({ answers, fails: fails?.source, done: known.filter((told) => told.closed).map(({ number }) => `id-${number}`) }));
  };
  const branch = path.join(folder, "branch.json");
  const ruleLog = path.join(folder, "rule-asks.txt");
  const rule = (rules: object[] | string, protection: object | string = UNPROTECTED) => save(branch, JSON.stringify({ rules, protection }));
  const ruleAsks = () => readFileSync(ruleLog, "utf8").split("\n").slice(0, -1);
  const user = path.join(folder, "user.json");
  const signIn = (login: string | { fails: string }) => save(user, JSON.stringify(login));
  signIn("me");
  set({});
  tell([]);
  rule([CHECK_RULE]);
  writeFileSync(ruleLog, "");
  writeFileSync(closed, "");
  writeFileSync(updated, "");
  writeFileSync(
    path.join(folder, "gh"),
    `#!${process.execPath}
const fs = require("node:fs");
const [pr, command, which, ...options] = process.argv.slice(2);
// The watch runs a gh for each card at once, so a change is made under a lock, which is freed however this ends.
const lock = () => {
  const held = ${JSON.stringify(path.join(folder, "lock"))};
  const until = Date.now() + 10000;
  for (;;) {
    try {
      fs.mkdirSync(held);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (Date.now() > until) throw new Error("this gh waited 10 seconds for the lock " + held + ", which another gh holds");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
  process.on("exit", () => fs.rmSync(held, { recursive: true, force: true }));
};
// A read with no lock may come at any time, so a file is written beside it and moved into place whole.
const save = (file, text) => {
  fs.writeFileSync(file + "." + process.pid, text);
  fs.renameSync(file + "." + process.pid, file);
};
const compared = /^repos\\/{owner}\\/{repo}\\/compare\\/(.+)\\.\\.\\.(.+)$/.exec(command);
if (pr === "api" && compared !== null) {
  const pulls = Object.values(JSON.parse(fs.readFileSync(${JSON.stringify(file)}, "utf8")));
  const { behind = 0 } = pulls.find(({ baseRefName, headRefOid }) => baseRefName === compared[1] && headRefOid === compared[2]);
  if (typeof behind === "string") console.error(behind);
  else console.log(behind);
  process.exit(typeof behind === "string" ? 1 : 0);
}
const ofBranch = /^repos\\/{owner}\\/{repo}\\/(rules\\/)?branches\\/[^/?]+(\\?per_page=100)?$/.exec(command);
if (pr === "api" && ofBranch !== null) {
  fs.appendFileSync(${JSON.stringify(ruleLog)}, command + "\\n");
  const { rules, protection } = JSON.parse(fs.readFileSync(${JSON.stringify(branch)}, "utf8"));
  const answer = ofBranch[1] === undefined ? protection : rules;
  if (typeof answer === "string") console.error(answer);
  else console.log(JSON.stringify(answer));
  process.exit(typeof answer === "string" ? 1 : 0);
}
if (pr === "api" && command === "user") {
  const login = JSON.parse(fs.readFileSync(${JSON.stringify(user)}, "utf8"));
  if (typeof login !== "string") {
    console.error(login.fails);
    process.exit(1);
  }
  console.log(login);
  process.exit();
}
if (pr === "api") {
  const given =Object.fromEntries(process.argv.filter((arg) => /^\\w+=/.test(arg)).map((arg) => [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]));
  // The comments of a review are those it was set with, or an error to fail with.
  if (given.query.includes("PullRequestReview")) {
    const pulls = Object.values(JSON.parse(fs.readFileSync(${JSON.stringify(file)}, "utf8")));
    const review = pulls.flatMap(({ reviews = [] }) => reviews).find(({ id }) => id === given.id);
    const { comments = [] } = review ?? {};
    if (typeof comments === "string") {
      console.error(comments);
      process.exit(1);
    }
    console.log(JSON.stringify({ data: { node: review === undefined ? null : { comments: { nodes: comments } } } }));
    process.exit();
  }
  const home = { id: "home", nameWithOwner: "acme/api", viewerPermission: "WRITE" };
  const viewer = { login: JSON.parse(fs.readFileSync(${JSON.stringify(user)}, "utf8")) };
  // Whoever is signed in wrote the issues that this gh makes, later than those that a test tells of, and no one has edited or renamed them.
  const own = { viewerDidAuthor: true, author: viewer, createdAt: "2026-01-02T00:00:00Z", editor: null, lastEditedAt: null, timelineItems: { nodes: [] } };
  // The repo has no open issue that hive made, and no label at all.
  if (given.query.includes("issues(states: OPEN")) {
    console.log(JSON.stringify({ data: { repository: { ...home, issues: { nodes: [], pageInfo: { hasNextPage: false } } } } }));
    process.exit();
  }
  if (given.query.includes("label(name:")) {
    console.log(JSON.stringify({ data: { repository: { ...home, label: null } } }));
    process.exit();
  }
  if (given.query.includes("createIssue(") && given.parent === undefined) {
    const { query, ...asked } = given;
    fs.appendFileSync(${JSON.stringify(made)}, JSON.stringify(asked) + "\\n");
    const known = JSON.parse(fs.readFileSync(${JSON.stringify(issues)}, "utf8"));
    const number = Math.max(20, ...Object.keys(known.answers).map((id) => Number(id.slice(3)))) + 1;
    const issue = { __typename: "Issue", ...own, id: "id-" + number, number, title: asked.title, url: "https://github.com/acme/api/issues/" + number, state: "OPEN", body: asked.text, blockedBy: { nodes: [] }, repository: { id: "home", viewerPermission: "WRITE" }, parent: null, subIssues: { nodes: [] } };
    known.answers[issue.id] = JSON.stringify({ data: { repository: { nameWithOwner: "acme/api", issueOrPullRequest: issue }, node: { blocking: { nodes: [], pageInfo: { hasNextPage: false } } } } });
    fs.writeFileSync(${JSON.stringify(issues)}, JSON.stringify(known));
    console.log(JSON.stringify({ data: { createIssue: { issue } } }));
    process.exit();
  }
  if (/(createIssue|addBlockedBy)\\(/.test(given.query)) {
    const { query, ...asked } = given;
    fs.appendFileSync(${JSON.stringify(made)}, JSON.stringify(asked) + "\\n");
    lock();
    const known = JSON.parse(fs.readFileSync(${JSON.stringify(issues)}, "utf8"));
    const change = (id, by) => {
      const { data } = JSON.parse(known.answers[id]);
      by(data.repository.issueOrPullRequest, data.node.blocking.nodes);
      known.answers[id] = JSON.stringify({ data });
    };
    const read = (id) => JSON.parse(known.answers[id]).data.repository.issueOrPullRequest;
    if (query.includes("createIssue(")) {
      const parent = { ...read(asked.parent), subIssues: { nodes: [] } };
      const number = Math.max(...Object.keys(known.answers).map((id) => Number(id.slice(3)))) + 1;
      const issue = { ...parent, ...own, id: "id-" + number, number, title: asked.title, body: asked.text, url: parent.url.replace(/\\d+$/, number), blockedBy: { nodes: [] }, parent: null };
      change(asked.parent, ({ subIssues }) => subIssues.nodes.push(issue));
      const blocking = { nodes: [], pageInfo: { hasNextPage: false } };
      known.answers[issue.id] = JSON.stringify({ data: { repository: { issueOrPullRequest: { ...issue, parent } }, node: { blocking } } });
      console.log(JSON.stringify({ data: { createIssue: { issue } } }));
    } else {
      const [issue, blocker] = [read(asked.issue), read(asked.blocker)];
      change(asked.issue, ({ blockedBy }) => blockedBy.nodes.push(blocker));
      change(asked.blocker, (_, blocking) => blocking.push(issue));
      change(issue.parent.id, ({ subIssues }) => subIssues.nodes.find(({ id }) => id === issue.id).blockedBy.nodes.push(blocker));
      console.log("{}");
    }
    save(${JSON.stringify(issues)}, JSON.stringify(known));
    process.exit();
  }
  if (given.query.startsWith("mutation")) {
    if (!given.query.includes("closeIssue(")) throw new Error("this gh can only close an issue, or make a sub-issue and block it");
    fs.appendFileSync(${JSON.stringify(closed)}, given.issue + "\\n");
    console.log("{}");
    process.exit();
  }
  const { answers, done, fails } = JSON.parse(fs.readFileSync(${JSON.stringify(issues)}, "utf8"));
  const { query, ...variables } = given;
  if (fails !== undefined && new RegExp(fails).test(query + " " + JSON.stringify(variables))) {
    console.error("It is down.");
    process.exit(1);
  }
  const closed = [...done, ...fs.readFileSync(${JSON.stringify(closed)}, "utf8").split("\\n")];
  const answer = JSON.parse(answers[given.id ?? "id-" + given.number]);
  answer.data.viewer = viewer;
  console.log(JSON.stringify(answer, (_, value) => (closed.includes(value?.id) ? { ...value, state: "CLOSED" } : value)));
  process.exit();
}
if (pr === "pr" && command === "merge") lock();
const pulls = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, "utf8"));
if (pr === "pr" && command === "merge") {
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ asked: [which, ...options].join(" "), at: Date.now() }) + "\\n");
  const pull = Object.values(pulls).find(({ url }) => url === which);
  if (pull.refuses !== undefined) {
    console.error(pull.refuses);
    process.exit(1);
  }
  if (options.includes("--auto")) pull.autoMergeRequest = { mergeMethod: "SQUASH" };
  else if (options.includes("--disable-auto")) pull.autoMergeRequest = null;
  else pull.state = "MERGED";
  save(${JSON.stringify(file)}, JSON.stringify(pulls));
  process.exit();
}
if (pr === "pr" && command === "update-branch") {
  fs.appendFileSync(${JSON.stringify(updated)}, [which, ...options].join(" ") + "\\n");
  const { refusesUpdate } = Object.values(pulls).find(({ url }) => url === which);
  if (refusesUpdate !== undefined) console.error(refusesUpdate);
  process.exit(refusesUpdate === undefined ? 0 : 1);
}
const answers = {
  view: () => pulls[which] ?? \`no pull requests found for branch "\${which}"\`,
  checks: () => {
    const { checks } = Object.values(pulls).find(({ url }) => url === which);
    return checks.length > 0 ? checks : "no checks reported on the 'card/a' branch";
  },
};
if (pr !== "pr" || !Object.hasOwn(answers, command)) throw new Error("this gh can only view a pull request and its checks, update its branch, and turn auto-merge on and off");
const answer = answers[command]();
if (typeof answer === "string") {
  console.error(answer);
  process.exitCode = 1;
} else console.log(JSON.stringify(answer));
`,
  );
  chmodSync(path.join(folder, "gh"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${folder}${path.delimiter}${before}`;
  t.after(() => {
    process.env.PATH = before;
    rmSync(folder, { recursive: true });
  });
  return { set, merges, updates, tell, closes, makes, rule, ruleAsks, signIn };
}

/** A ruleset's rule that requires a check, as GitHub gives it of a branch. */
export const CHECK_RULE = { type: "required_status_checks", parameters: { required_status_checks: [{ context: "tests" }] } };
/** What GitHub gives of a branch that no branch protection rule holds for. It says `protected` when a ruleset does. */
export const UNPROTECTED = { protected: true, protection: { enabled: false, required_status_checks: { enforcement_level: "off", contexts: [], checks: [] } } };
/** How gh fails when it asks for the rulesets of a private repo on GitHub's free plan. */
export const FREE_PLAN = "gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)";

/** An open pull request that is ready to merge, opened just now, as gh prints it, changed by `change`. */
export function ghPull(change: object = {}): object {
  return { url: "https://gh.test/1", createdAt: new Date().toISOString(), state: "OPEN", baseRefName: "main", headRefOid: "c1", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", autoMergeRequest: null, checks: [{ name: "tests", state: "SUCCESS" }], reviews: [], ...change };
}

/**
 * A checkout on main, cloned from an origin that is a folder too.
 * `commitToOrigin` puts a commit on origin's main that the checkout hasn't
 * seen, with a file in it when it is given a name, and gives back its hash.
 * The repo is in a space of its own, unless `space` is false. `format` is what
 * git makes its hashes with.
 */
export function clonedRepo(t: TestContext, { space = true, format = "sha1" }: { space?: boolean; format?: "sha1" | "sha256" } = {}): { origin: string; checkout: string; commitToOrigin: (file?: string, text?: string) => string } {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(folder, { recursive: true }));
  const origin = path.join(folder, "origin.git");
  const checkout = path.join(folder, "repo");
  const other = path.join(folder, "other");
  const commit = () => {
    const settings = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
    git(other, ...settings, "commit", "--quiet", "--allow-empty", "--message=A commit");
    return git(other, "rev-parse", "HEAD");
  };
  git(folder, "init", "--quiet", "--initial-branch=main", `--object-format=${format}`, other);
  commit();
  git(folder, "clone", "--quiet", "--bare", other, origin);
  git(folder, "clone", "--quiet", origin, checkout);
  const commitToOrigin = (file?: string, text = "From origin") => {
    if (file !== undefined) {
      mkdirSync(path.dirname(path.join(other, file)), { recursive: true });
      writeFileSync(path.join(other, file), text);
      git(other, "add", file);
    }
    const hash = commit();
    git(other, "push", "--quiet", origin, "main");
    return hash;
  };
  if (space) inSpace(t, checkout, { name: ownSpace(checkout) });
  return { origin, checkout, commitToOrigin };
}

/**
 * Puts an object of `type` with `content` in the place of the one that has
 * `hash` in the git folder of `checkout`, as a script of an agent could. That
 * one has to be there in a file of its own, as git keeps what a small fetch
 * brought. It is removed first, since a clone of a folder can share its files.
 */
export function plantObject(checkout: string, hash: string, type: "commit" | "tree" | "blob", content: string | Buffer): void {
  const file = fileOf(checkout, `objects/${hash.slice(0, 2)}/${hash.slice(2)}`);
  const bytes = Buffer.from(content);
  rmSync(file);
  writeFileSync(file, deflateSync(Buffer.concat([Buffer.from(`${type} ${bytes.length}\0`), bytes])));
}

/** What origin does at a call: hangs, says `said` and ends as git does when it can't go on, or answers. */
export type OriginDoes = "hang" | { said: string } | "answer";

/**
 * Has origin of a clonedRepo's `checkout` do at each call what `does` says, in
 * order, and answer after the last, and has hive wait 1 second for each try
 * with no pause between. Gives back how many times origin was called.
 */
export function fickleOrigin(t: TestContext, checkout: string, does: OriginDoes[]): () => number {
  const folder = path.dirname(checkout);
  const calls = path.join(folder, "origin-calls");
  const script = path.join(folder, "upload-pack.sh");
  const at = does.map((what, index) => {
    const doing = what === "hang" ? "exec sleep 3 2>/dev/null" : what === "answer" ? "exec git-upload-pack \"$@\"" : `echo '${what.said.replaceAll("'", "'\\''")}' >&2; exit 128`;
    return `  ${index + 1}) ${doing} ;;`;
  });
  // A hang keeps git's pipe open, so that git waits, but not the test's stderr, which would keep the test waiting for the sleep.
  writeFileSync(script, ["#!/bin/sh", `echo >> '${calls}'`, `case $(wc -l < '${calls}' | tr -d ' ') in`, ...at, "esac", 'exec git-upload-pack "$@"', ""].join("\n"));
  chmodSync(script, 0o755);
  git(checkout, "config", "remote.origin.uploadpack", script);
  waitLess(t);
  return () => (existsSync(calls) ? readFileSync(calls, "utf8").length : 0);
}

/** Has hive wait 1 second for each try at a repo on GitHub, with no pause between. */
export function waitLess(t: TestContext): void {
  const { limits, pause } = PATIENCE;
  Object.assign(PATIENCE, { limits: limits.map(() => 1), pause: 0 });
  t.after(() => Object.assign(PATIENCE, { limits, pause }));
}

/** The name of the space that only the clonedRepo in `checkout` is in. */
const ownSpace = (checkout: string) => path.basename(path.dirname(checkout));

/** The folder of the space that only the clonedRepo in `checkout` is in, from which hive acts on that repo. */
export const ownSpaceFolder = (checkout: string) => path.join(home, ".hive/spaces", ownSpace(checkout));

/** Takes a clonedRepo out of its space. */
export function leaveSpace(checkout: string): void {
  rmSync(path.join(home, ".hive/spaces", ownSpace(checkout)), { recursive: true });
}

/** The folder of the factory called default that `space` has of its own. */
export const ownDefault = (space: string) => path.join(space, "factories/default");

/**
 * Puts the repo with its main folder in `checkout` in the space called `name`,
 * whose hive.yaml says `file`, or isn't there when that is null. The space has a
 * factory of its own by each name in `factories`, a copy of the test factory. With
 * no `file`, hive.yaml says `factory: default`, and the space has that one of its
 * own too, which extends a factory of the made-up repo acme/parts unless
 * `factories` has it. So a test that needs hive's own default, or a space with no
 * factory of its own, gives a `file`, which can say the same. The space is made in
 * the tests' own home folder, and goes when the test ends. Gives back its folder.
 */
export function inSpace(t: TestContext, checkout: string, { name = "acme", file, factories = [] }: { name?: string; file?: string | null; factories?: string[] } = {}): string {
  const space = path.join(home, ".hive/spaces", name);
  t.after(() => rmSync(space, { recursive: true, force: true }));
  mkdirSync(path.join(space, "repos"), { recursive: true });
  symlinkSync(checkout, path.join(space, "repos", path.basename(path.dirname(checkout)))); // Each clonedRepo is called repo, and only the folder it is in has a name of its own.
  if (file !== null) writeFileSync(path.join(space, "hive.yaml"), file ?? "factory: default\n");
  if (file === undefined && !factories.includes("default")) writeOwnDefault(space);
  for (const factory of factories) cpSync(FACTORY, path.join(space, "factories", factory), { recursive: true });
  return space;
}

/** Links a second repo into `space`, as api, beside the one in `checkout`, so that the space has several, and gives the main folder of each of its repos. */
export function linkSecondRepo(t: TestContext, space: string, checkout: string): string[] {
  const other = clonedRepo(t, { space: false }).checkout;
  symlinkSync(other, path.join(space, "repos/api"));
  return [other, checkout];
}

/** Has `link`, in a space's repos/, lead to a card's worktree of another repo, whose .git is gone. */
export function linkLost(t: TestContext, link: string): void {
  const { folder } = makeWorktree(clonedRepo(t, { space: false }).checkout, "A lost card");
  rmSync(path.join(folder, ".git"));
  rmSync(link, { force: true });
  symlinkSync(folder, link);
}

/** What hive says as it refuses to run git in `folder`. */
export function whyRefused(folder: string): string {
  try {
    git(folder, "status");
  } catch (error) {
    if (error instanceof HiveError) return error.message;
    throw error;
  }
  throw new Error(`hive runs git in ${folder}`);
}

/** What hive says of `folder`, which is in a repo with files whose git folder is `gitDir`, while core.bare is on in the repo's config. */
export const whyBare = (folder: string, gitDir = `${folder}/.git`) =>
  `git finds no checkout in ${folder}, since core.bare is on for its repo, as for a bare one. hive takes it for a repo with files, since its git folder, ${gitDir}, has an index. If that is right, set core.bare to false in the settings there. If it is to be bare, remove ${gitDir}/index instead.`;

/** A clonedRepo that is hive's own: it has a copy of this hive in it, which can be run from the checkout. */
export function clonedHive(t: TestContext): ReturnType<typeof clonedRepo> {
  const repo = clonedRepo(t);
  const root = path.join(import.meta.dirname, "..");
  const other = path.join(path.dirname(repo.checkout), "other"); // What commitToOrigin pushes from.
  for (const name of ["src", "schemas", "bin", "factories", "routines", "test/fixture", "package.json"]) cpSync(path.join(root, name), path.join(other, name), { recursive: true, verbatimSymlinks: true });
  git(other, "add", "--all");
  repo.commitToOrigin();
  git(repo.checkout, "pull", "--quiet", "--ff-only");
  symlinkSync(path.join(root, "node_modules"), path.join(repo.checkout, "node_modules"));
  return repo;
}

/** Commits all that is in `folder`. */
export function commitAll(folder: string): void {
  git(folder, "add", "--all");
  git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "--message=Work");
}

/** The branch of the agent in `tamperedRepo`. */
const AGENTS = "card/agent";

/** Each row is a way that an agent can have the repo's refs, which all worktrees share, say that its own commit is origin's latest. `latest` is the real one. */
export const TAMPERED: [what: string, tamper: (folder: string, latest: string) => void][] = [
  ["git update-ref on origin/HEAD", (folder) => git(folder, "update-ref", "refs/remotes/origin/HEAD", "HEAD")],
  ["git symbolic-ref on origin/HEAD", (folder) => git(folder, "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${AGENTS}`)],
  ["a git fetch into origin/HEAD", (folder) => git(folder, "fetch", "--quiet", "origin", `${AGENTS}:refs/remotes/origin/HEAD`)],
  ["a git fetch into a ref that replaces origin's commit", (folder, latest) => git(folder, "fetch", "--quiet", "origin", `${AGENTS}:refs/replace/${latest}`)],
  ["a push of a branch called x/HEAD", (folder) => git(folder, "push", "--quiet", "origin", "HEAD:refs/heads/x/HEAD")],
];

/** What `hive.yaml` allows on origin's default branch in `tamperedRepo`. The agent's own allows something else. */
export const REAL_COMMANDS = "commands: [just lint]";

/** A checkout whose main is behind origin's, and where an agent has pushed a branch that allows itself a command, and then done `tamper`. `latest` is the newest commit on origin's main. */
export function tamperedRepo(t: TestContext, tamper: (folder: string, latest: string) => void): { checkout: string; latest: string } {
  const { checkout, commitToOrigin } = clonedRepo(t);
  const latest = commitToOrigin("hive.yaml", REAL_COMMANDS);
  git(checkout, "fetch", "--quiet", "origin");
  const folder = path.join(path.dirname(checkout), "agent");
  git(checkout, "worktree", "add", "--quiet", "--no-track", "-b", AGENTS, folder, latest);
  writeFileSync(path.join(folder, "hive.yaml"), "commands: [just deploy]");
  commitAll(folder);
  git(folder, "push", "--quiet", "origin", AGENTS);
  tamper(folder, latest);
  return { checkout, latest };
}

/** What claude prints when the session `session` ends with `answer`, having cost `cost` dollars in all. */
export function answered(session: string, answer: { status: "done" | "needs-human" | "failed"; handoff: string; next?: string; slices?: Slice[]; cards?: CaseCard[] } | { report: string; card?: { title: string; text: string } | null } | { label: string; why: string }, cost = 0): string {
  return JSON.stringify({ type: "result", session_id: session, total_cost_usd: cost, result: "", structured_output: answer });
}

/** What claude prints when the agent says or does something, or, as a `user`, when it is told something. */
export function event(type: "assistant" | "user", ...content: object[]): string {
  return `${JSON.stringify({ type, message: { content } })}\n`;
}

/** What claude prints when the call `id` of the Agent tool starts a subagent, or with another `type`, a task of that type. */
export function subagentStarted(id: string, description: string, type = "local_agent"): string {
  return `${JSON.stringify({ type: "system", subtype: "task_started", task_id: `task-${id}`, tool_use_id: id, description, task_type: type })}\n`;
}

/** What claude prints when the subagent or other task that the call `id` started has ended, as `status` says. */
export function subagentEnded(id: string, status = "completed"): string {
  return `${JSON.stringify({ type: "system", subtype: "task_notification", task_id: `task-${id}`, tool_use_id: id, status })}\n`;
}

/** What claude prints, as event does, for the subagent that the call `id` started, with its description when there is one. */
export function subagentEvent(id: string, description: string | undefined, type: "assistant" | "user", ...content: object[]): string {
  return `${JSON.stringify({ type, message: { content }, parent_tool_use_id: id, agent_id: `task-${id}`, task_description: description })}\n`;
}

/** The test factory, for a test that needs some factory to run a card through, so that a change to one that hive ships doesn't break it. A card that starts through a space that inSpace made with no `file` goes through what the space's own default expands to instead, which has the same steps, workers and prompts. */
export const FACTORY = path.join(import.meta.dirname, "fixture/factory");

/** The test routine, which imports nothing, for a test that needs some routine to change a copy of, or one that has all of its own files. Its one step is `find`, and its worker `finder`. */
export const ROUTINE = path.join(import.meta.dirname, "fixture/routine");

/** A copy of the test factory, for a test to change. */
export function copyOfFactory(t: TestContext): string {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  cpSync(FACTORY, folder, { recursive: true });
  return folder;
}

/** A copy of the test factory with no model on any step, for a test to set its own. */
export function copyOfFactoryWithNoModels(t: TestContext): string {
  const folder = copyOfFactory(t);
  const file = path.join(folder, "factory.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^ +model: .*\n/gm, ""));
  return folder;
}

/** Has the copy of the test factory in `folder` write hive's keys flat, such as `x-may`, in place of under `x-hive`, for a test of the flat form, and gives back `folder`. All else in its factory.yaml stays as it is, the comments too. */
export function flatten(folder: string): string {
  const file = path.join(folder, "factory.yaml");
  const flat = readFileSync(file, "utf8")
    .replace(/^ {6}x-hive:\n((?: {8}.*\n)+)/gm, (_, keys: string) => keys.replace(/^ {8}/gm, "      x-"))
    .replace(/x-hive: \{ (label: [^}]+) \}/g, "x-$1");
  assert.doesNotMatch(flat, /x-hive:/, "every key is flat");
  writeFileSync(file, flat);
  return folder;
}

/** The gate after plan in the test factory's factory.yaml, which asks only a card with its label, for a test to swap for one that asks every card. */
export const PLAN_GATE = 'approve-plan: { prompt: "Approve the plan, or say what to change.", outputs: "Approved, or what to change.", when: The card has the label approve-plan of the group Flow., x-hive: { label: Flow/approve-plan } }';

/** Puts `to` in place of the first `from` in one of the folder's files. */
export function swap(folder: string, file: string, from: string, to: string): void {
  const text = readFileSync(path.join(folder, file), "utf8");
  assert.ok(text.includes(from), `${file} has ${from} to swap`);
  writeFileSync(path.join(folder, file), text.replace(from, to));
}

/** Has the disk be full in each hive that the test starts, once it has written half of a text that has `word`. The other texts are written all the same, also after that one. */
export function fillDisk(t: TestContext, checkout: string, word: string): void {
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
  setEnv(t, "NODE_OPTIONS", `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(module)}`.trim());
}

/** Has a link to `to` take the place of the file called `name` right after a hive that the test starts has first removed or opened it, as `call` says. In `name`, `<pid>` stands for that hive's own process. */
export function linkAfter(t: TestContext, checkout: string, call: "rmSync" | "openSync", name: string, to: string): void {
  const module = path.join(path.dirname(checkout), "link.mjs");
  writeFileSync(
    module,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
const { ${call}: real, rmSync } = fs;
const name = ${JSON.stringify(name)}.replace("<pid>", process.pid);
let isLinked = false;
fs.${call} = (file, ...how) => {
  const gives = real(file, ...how);
  if (!isLinked && path.basename(String(file)) === name) {
    isLinked = true;
    rmSync(file, { force: true });
    fs.symlinkSync(${JSON.stringify(to)}, file);
  }
  return gives;
};
syncBuiltinESMExports();
`,
  );
  setEnv(t, "NODE_OPTIONS", `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(module)}`.trim());
}

/** Who can read, write and open a file or folder, such as 0o600. */
export const modeOf = (file: string) => statSync(file).mode & 0o777;

/** The default factory that hive ships, for a test of hive's own folder, or of which factory a space's hive.yaml leads to. A space's `factory: default` leads to it only when the space has none of its own by that name, which one that inSpace made with no `file` has. It extends an import, so a run through it has this in `from`. What it imports is a copy of the test factory here, as fetchShipped puts it. */
export const DEFAULT = path.join(import.meta.dirname, "../factories/default");

/** The other factory that hive ships, for the same tests. In the tests it has the steps of the test factory too, but its workers are writer and editor. */
export const DOCS = path.join(import.meta.dirname, "../factories/docs");

/** A run through the test factory that nothing has happened in yet. */
export function newRun(card: string, folder: string): Run {
  return { factory: FACTORY, card, folder, started: "2026-01-01T00:00:00.000Z", handoffs: [] };
}

export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/** The human's take-over of build, which began this many minutes ago and hasn't ended, or ended `to` minutes ago. */
export const takenOver = (minutes: number, to?: number): Taken => ({ step: "build", session: "main", from: minutesAgo(minutes).toISOString(), after: 1, ...(to !== undefined && { to: minutesAgo(to).toISOString() }) });

/** Each row is the take-overs of build that the run of a card at build has, in turn, whose hive got it as gotAnHourAgo says, and whether the human has the step, since the last of them. */
export const TAKE_OVERS: [what: string, taken: Taken[], isTheirs: boolean][] = [
  ["goes on", [takenOver(30)], true],
  ["goes on, after an earlier one that has ended", [takenOver(50, 40), takenOver(30)], true],
  ["has ended", [takenOver(30, 20)], false],
  ["a hive that was killed left with no end", [takenOver(90)], false],
];

/** Has these tests stand in for a hive that got the run in `folder` an hour ago, until the test ends. */
export function gotAnHourAgo(t: TestContext, folder: string): void {
  t.after(lockRun(folder)!);
  utimesSync(fileOf(folder, "hive-run.lock"), minutesAgo(60), minutesAgo(60));
}

/** The time of day of `time`, as hive shows it. */
export const clockOf = (time: string | number | Date) => new Date(time).toTimeString().slice(0, 5);

// Starts hive: mcp, run, resume, secret set, take
// What a session that is given MCP servers hands to Claude Code, how it ends when
// one of them isn't connected, and that the values of their secrets are in nothing
// that hive keeps or passes on of what Claude Code prints.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { parse, stringify } from "yaml";
import { SessionError, runSession } from "../../src/agent/claude.ts";
import type { SessionServer, SessionSpec } from "../../src/agent/claude.ts";
import type { Event } from "../../src/card/events.ts";
import { readLines } from "../../src/card/log.ts";
import { outputOf, readRun, saveRun } from "../../src/card/run-file.ts";
import type { Run } from "../../src/card/run-types.ts";
import { runStep } from "../../src/card/step.ts";
import { HiveError } from "../../src/error.ts";
import { readFactory } from "../../src/factory/factory.ts";
import { allow, entryOf, hashOf } from "../../src/factory/mcp-allowed.ts";
import type { McpServer } from "../../src/factory/servers.ts";
import { fileOf } from "../../src/git/git.ts";
import { makeWorktree } from "../../src/git/worktree.ts";
import { API_KEY, allIn, answered, clonedRepo, commands, copyOfFactory, event, fakeClaude, fakeGh, fakeKeychain, fromChat, linearIssue, newRun, setBilling, setEnv, standInForLinear, swap, until } from "../fake-claude.ts";
import { CLI, hive, stops } from "../fake-cli.ts";
import { ME, holding } from "../fake-keychain.ts";
import "../leftovers.ts";

/** A server with a `url` and one with a `command`, as a session is given them. */
const DOCS = { name: "docs", hash: "0d".repeat(32), url: "https://mcp.example.com/mcp?of=it's" };
const FILES = { name: "My-files_2", hash: "1f".repeat(32) };

/** A session in `folder` that is given `servers`. */
const specOf = (folder: string, servers: SessionServer[] | undefined): SessionSpec => ({ folder, model: "", effort: "", prompt: "You are it.", message: "Do it.", answer: {}, may: "read", web: false, subagents: false, commands: [], settings: {}, servers });

/** What claude prints as a session begins, with `servers` as its list of MCP servers, or no list. */
const init = (servers?: unknown): string => `${JSON.stringify({ type: "system", subtype: "init", session_id: "s1", mcp_servers: servers })}\n`;
const connected = (...names: string[]) => names.map((name) => ({ name, status: "connected" }));

/** The file of the approval with that hash. */
const approvalOf = (hash: string) => path.join(process.env.HOME!, ".hive/mcp-allowed", `${hash}.json`);

/** Approves the entry of the server called `name` until the test ends, and gives the server as a session is given it. */
function approved(t: TestContext, name: string, server: McpServer): SessionServer {
  const entry = entryOf(name, server);
  const hash = hashOf(entry);
  allow(entry);
  t.after(() => rmSync(approvalOf(hash), { recursive: true, force: true })); // A test can put a folder there.
  return { name, hash, url: server.url };
}

const ANSWER = answered("s1", { status: "done", handoff: "Done." }, 0.25);
/** What claude prints in a session that has both servers. */
const BOTH = `${init(connected(DOCS.name, FILES.name))}${ANSWER}`;

/** What claude was given beside its settings, with the JSON of its MCP servers apart. */
function givenIn(args: string[]): { flags: string[]; config: unknown } {
  const flag = "--mcp-config=";
  const config = args.find((arg) => arg.startsWith(flag));
  return { flags: args.filter((arg) => !arg.startsWith("--settings=")).map((arg) => (arg.startsWith(flag) ? flag : arg)), config: config && JSON.parse(config.slice(flag.length)) };
}

/** The JSON for DOCS and FILES: hive's own program, by the full path of its node and its own file. */
const CONFIG = {
  mcpServers: {
    docs: { type: "http", url: DOCS.url, headersHelper: `'${process.execPath}' '${CLI}' 'mcp' 'headers' '${DOCS.hash}'` },
    "My-files_2": { type: "stdio", command: process.execPath, args: [CLI, "mcp", "serve", FILES.hash] },
  },
};
const START = ["--print"];
const SHAPE = ["--output-format=stream-json", "--verbose", "--json-schema={}", "--append-system-prompt=You are it.", "--setting-sources="];
const REFUSED = "--disallowedTools=Edit,Write,NotebookEdit,ScheduleWakeup,Grep,Glob,Agent,Workflow,Skill";
const LINT = { commands: ["just lint"], web: true };

/** Each row is a session, what it is given beside what specOf has, its servers, and all that claude is to get but its settings, where `--mcp-config=` stands for that flag with CONFIG. */
const GIVEN: [what: string, more: Partial<SessionSpec>, servers: SessionServer[] | undefined, flags: string[]][] = [
  ["a new session with one of each kind", LINT, [DOCS, FILES], [...START, ...SHAPE, "--mcp-config=", "--strict-mcp-config", "--permission-prompts=none", "--allowedTools=Bash(just lint),WebSearch,WebFetch,mcp__docs,mcp__My-files_2", "--permission-mode=manual", REFUSED]],
  ["a session that is carried on with one of each kind", { ...LINT, resume: "s0" }, [DOCS, FILES], [...START, "--resume=s0", ...SHAPE, "--mcp-config=", "--strict-mcp-config", "--permission-prompts=none", "--allowedTools=Bash(just lint),WebSearch,WebFetch,mcp__docs,mcp__My-files_2", "--permission-mode=manual", REFUSED]],
  ["a session that is allowed nothing else", {}, [DOCS, FILES], [...START, ...SHAPE, "--mcp-config=", "--strict-mcp-config", "--permission-prompts=none", "--allowedTools=mcp__docs,mcp__My-files_2", "--permission-mode=manual", `${REFUSED},WebSearch,WebFetch`]],
  ["a session that is told of none", LINT, undefined, [...START, ...SHAPE, "--strict-mcp-config", "--permission-prompts=none", "--allowedTools=Bash(just lint),WebSearch,WebFetch", "--permission-mode=manual", REFUSED]],
  ["a session with an empty list of them, which is allowed nothing,", {}, [], [...START, ...SHAPE, "--strict-mcp-config", "--permission-prompts=none", "--permission-mode=manual", `${REFUSED},WebSearch,WebFetch`]],
];

for (const [what, more, servers, flags] of GIVEN) {
  const has = servers !== undefined && servers.length > 0;
  test(`${what} ${has ? "gets each MCP server as a command of hive's by its hash, and a rule that allows its tools" : "gets no argument on MCP servers but the one that every session has"}`, async (t) => {
    const claude = fakeClaude(t, [BOTH]);
    await runSession({ ...specOf(claude.folder, servers), ...more });
    assert.deepEqual(givenIn(claude.calls()[0]!.args), { flags, config: has ? CONFIG : undefined });
  });
}

test("a session that Claude Code no longer has is given its MCP servers again when a new one takes its place", async (t) => {
  const claude = fakeClaude(t, [new Error("No conversation found with session ID: old"), BOTH]);
  await runSession({ ...specOf(claude.folder, [DOCS, FILES]), resume: "old" });
  const calls = claude.calls().map(({ args }) => args);
  assert.deepEqual(calls.map((args) => args.includes("--resume=old")), [true, false]);
  for (const args of calls) {
    assert.deepEqual(givenIn(args).config, CONFIG);
    assert.ok(args.includes("--allowedTools=mcp__docs,mcp__My-files_2"));
  }
});

test("what Claude Code is told to run for each MCP server is this hive, which fills in the secret that no argument has", async (t) => {
  const secret = "s3cret of {{ONE}}";
  setEnv(t, "HIVE_SECRET_ONE", secret);
  const docs = approved(t, "docs", { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } });
  const files = approved(t, "files", { command: process.execPath, args: ["-e", "process.stdout.write(process.env.TOKEN)"], env: { TOKEN: "{{ONE}}" } });
  const claude = fakeClaude(t, [`${init(connected("docs", "files"))}${ANSWER}`]);
  commands(t, { hive: "echo another hive", node: "echo another node" }); // Whoever runs hive can have either first on the PATH.
  await runSession(specOf(claude.folder, [docs, files]));

  const { args } = claude.calls()[0]!;
  assert.deepEqual(args.filter((arg) => arg.includes("s3cret") || arg.includes("{{")), []);
  const { mcpServers } = givenIn(args).config as { mcpServers: { docs: { headersHelper: string }; files: { command: string; args: string[] } } };
  const ran = ([command, ...rest]: string[]) => {
    const { status, stdout, stderr } = spawnSync(command!, rest, { cwd: claude.folder, encoding: "utf8" });
    return [status, stdout, stderr];
  };
  assert.deepEqual(ran(["sh", "-c", mcpServers.docs.headersHelper]), [0, `${JSON.stringify({ Authorization: `Bearer ${secret}` })}\n`, ""]);
  assert.deepEqual(ran([mcpServers.files.command, ...mcpServers.files.args]), [0, secret, ""]);
});

const badName = (shown: string) => `the session can't start, since its MCP server ${shown} has a name that can't be in a rule for Claude Code's tools. Give it one with only the letters from A to Z, digits and -, and single _ between them`;
const BAD_URL = "the session can't start, since the url of its MCP server docs has a ${ in it, and Claude Code could put a variable of its own environment there, such as a key";

/** Each row is what a server has that Claude Code could read as more or other than what is written: a name, in the list of tools that are allowed, or a url. Then what hive says of it. */
const UNSAFE: [what: string, server: SessionServer, says: string][] = [
  ['the name "x,Bash"', { ...FILES, name: "x,Bash" }, badName("'x,Bash'")],
  ["a space in its name", { ...FILES, name: "my docs" }, badName("'my docs'")],
  ["two _ in a row in its name", { ...FILES, name: "a__b" }, badName("'a__b'")],
  ["a _ at the start of its name", { ...FILES, name: "_docs" }, badName("'_docs'")],
  ["a _ at the end of its name", { ...FILES, name: "docs_" }, badName("'docs_'")],
  ["a wildcard for a name", { ...FILES, name: "*" }, badName("'*'")],
  ["a bracket in its name", { ...FILES, name: "docs)" }, badName("'docs)'")],
  ["an empty name", { ...FILES, name: "" }, badName("''")],
  ["a line break in its name", { ...FILES, name: "docs\n" }, badName("'docs␊'")],
  ["a variable in the query of its url", { ...DOCS, url: "https://mcp.example.com/mcp?k=${ANTHROPIC_API_KEY}" }, BAD_URL],
  ["a variable in place of the host in its url", { ...DOCS, url: "https://${HOST:-mcp.example.com}/mcp" }, BAD_URL],
];
for (const [what, server, says] of UNSAFE) {
  test(`a session with an MCP server that has ${what} doesn't start`, async (t) => {
    const claude = fakeClaude(t, [BOTH]);
    await assert.rejects(runSession(specOf(claude.folder, [server])), (error) => {
      assert.ok(error instanceof SessionError);
      assert.equal(error.message, says);
      return true;
    });
    assert.equal(claude.calls().length, 0);
  });
}

/** What a claude does as it is stopped. */
interface Last {
  prints: string;
  exits: number;
}

/** Puts a claude first on the PATH that prints `said`, and then waits until `goOn` is called, but no longer than 20 seconds, and answers. When it hears a SIGTERM while it waits, it prints what `last` has and ends with its exit code, and `isStopped` says so. */
function waitingClaude(t: TestContext, said: string, last: Last = { prints: "", exits: 143 }) {
  const folder = commands(t, {});
  const [go, stopped] = [path.join(folder, "go"), path.join(folder, "stopped")];
  const script = `cat > /dev/null
stop() {
  touch "${stopped}"
  printf '%s' '${last.prints}'
  exit ${last.exits}
}
trap stop TERM
printf '%s' '${said}'
n=0
while [ ! -e "${go}" ] && [ $n -lt 400 ]; do sleep 0.05; n=$((n + 1)); done
printf '%s' '${ANSWER}'`;
  commands(t, { claude: script });
  return { goOn: () => writeFileSync(go, ""), isStopped: () => existsSync(stopped) };
}

/** Each row is what Claude Code lists of DOCS and FILES as the session begins, and what hive says of those that aren't connected. The last two still answer as they are stopped, the second with the exit code of a session in which all went well. */
const NOT_CONNECTED: [what: string, listed: unknown, says: string, last?: Last][] = [
  ["failed beside one that is connected", [{ name: "docs", status: "failed" }, ...connected(FILES.name)], "docs (failed)"],
  ["is still pending", [...connected("docs"), { name: FILES.name, status: "pending" }], "My-files_2 (pending)"],
  ["has a status with a line break in it", [{ name: "docs", status: "failed\nby hand" }, ...connected(FILES.name)], "docs (failed␊by hand)"],
  ["has a status that is no text", [{ name: "docs", status: 3 }, ...connected(FILES.name)], "docs (no status)"],
  ["isn't in the list", [null, ...connected(FILES.name, "docs-2")], "docs (not in Claude Code's list)"],
  ["isn't told of, since there is no list,", undefined, "docs (not in Claude Code's list), My-files_2 (not in Claude Code's list)"],
  ["isn't told of, since what is there is no list,", {}, "docs (not in Claude Code's list), My-files_2 (not in Claude Code's list)"],
  ["failed beside one that isn't in the list", [{ name: "docs", status: "failed" }], "docs (failed), My-files_2 (not in Claude Code's list)"],
  ["failed, and that still gives an answer as it is stopped,", [{ name: "docs", status: "failed" }, ...connected(FILES.name)], "docs (failed)", { prints: ANSWER, exits: 143 }],
  ["failed, and that ends well with an answer as it is stopped,", [{ name: "docs", status: "failed" }, ...connected(FILES.name)], "docs (failed)", { prints: ANSWER, exits: 0 }],
];
for (const [what, listed, says, last] of NOT_CONNECTED) {
  test(`a session with an MCP server that ${what} is stopped, and fails with which it was`, async (t) => {
    const { checkout } = clonedRepo(t);
    const claude = waitingClaude(t, init(listed), last);
    await assert.rejects(runSession(specOf(checkout, [DOCS, FILES])), (error) => {
      assert.ok(error instanceof SessionError);
      assert.equal(error.message, `the session can't go on, since not every MCP server of the step is connected: ${says}`);
      assert.deepEqual(error.session, last === undefined ? undefined : { id: "s1", cost: 0.25 });
      return true;
    });
    assert.ok(claude.isStopped(), "hive stops it while it is at work");
  });
}

test("a session goes on by the first event that lists its MCP servers, whatever comes before and after that, and however a server that isn't its own stands", async (t) => {
  const { checkout } = clonedRepo(t);
  const before = `${JSON.stringify({ type: "system", subtype: "hook_started", session_id: "s1" })}\n`;
  const first = init([{ name: "another", status: "failed" }, ...connected("docs", FILES.name)]);
  const later = init([{ name: "docs", status: "failed" }]);
  const claude = waitingClaude(t, `${before}${first}${later}${event("assistant", { type: "text", text: "Goes on." })}`);
  // Once hive has read that, it has read what comes before it too.
  const { answer } = await runSession({ ...specOf(checkout, [DOCS, FILES]), doing: (line) => line === "Goes on." && claude.goOn() });
  assert.deepEqual(answer, { status: "done", handoff: "Done." });
  assert.equal(claude.isStopped(), false);
});

/** Each row is what claude does in a session with DOCS and FILES without a word on them, with its exit code, why the session then fails, and the session that the error has. */
const UNTOLD: [what: string, output: string | Error, code: number, why: string, session: SessionError["session"]][] = [
  ["answers", ANSWER, 0, "the session's answer doesn't count, since Claude Code didn't say whether the MCP servers of the step are connected: docs, My-files_2", { id: "s1", cost: 0.25 }],
  ["fails by itself with an error", new Error("Out of memory."), 1, "the session ended with no answer: Out of memory.", undefined],
  ["fails by itself with a result", JSON.stringify({ type: "result", session_id: "s1", total_cost_usd: 0.25, is_error: true, result: "Not logged in" }), 1, "the session ended with no answer: Not logged in", { id: "s1", cost: 0.25 }],
];
for (const [what, output, code, why, session] of UNTOLD) {
  test(`a session that ${what} without a word on its MCP servers has failed, and says why`, async (t) => {
    const claude = fakeClaude(t, [output], code);
    await assert.rejects(runSession(specOf(claude.folder, [DOCS, FILES])), (error) => {
      assert.ok(error instanceof SessionError);
      assert.deepEqual([error.message, error.session], [why, session]);
      return true;
    });
  });
}

/** A value that JSON writes another way. */
const QUOTING = 'a "quoted" \\ value';

/** A value that other writers of JSON write in still other ways than JSON.stringify, and how those of Go and PHP do, and one that writes each sign by its code in capitals. */
const SIGNS = String.raw`a&b/<c>é😀-"\ `.trim();
const SIGNS_IN_JSON = [String.raw`a\u0026b/\u003cc\u003eé😀-\"\\`, String.raw`a&b\/<c>\u00e9\ud83d\ude00-\"\\`, String.raw`a\u0026b\u002F\u003Cc\u003E\u00E9\uD83D\uDE00\u002D\u0022\u005C`];

/** A value with each control character that JSON has a letter for. */
const CONTROLS = "a\bb\fc\nd\re\tf";

/** A value as long as a big file with a key in it, of which JSON writes much another way. */
const LONG = '{"key":"/+\n"}'.repeat(2000);

/**
 * Each row is what a session hands off, the secrets of its servers, each with what
 * its variable and its keychain item have, the hand-off as claude prints it, and as
 * hive gives it back. The first secret is that of a server with a `url`, and the
 * others are those of one with a `command`. With a `key`, the session is billed to
 * that. When it `isGone`, Claude Code no longer has the session to go on with.
 */
const TAKEN_OUT: [what: string, secrets: Record<string, { variable?: string; item?: string }>, says: string, gives: string, more?: { key?: string; isGone?: true }][] = [
  [
    "each value whole, where one is the start of another and one its end",
    { ONE: { item: "token-12" }, TWO: { item: "token-1234-end" }, THREE: { item: "1234-end" } },
    "token-1234-end, token-12 and 1234-end, and token-12 again",
    "<the secret TWO>, <the secret ONE> and <the secret THREE>, and <the secret ONE> again",
  ],
  ['a value with a " and a \\ in it, also in JSON that is itself text', { ONE: { variable: QUOTING } }, `${QUOTING} in ${JSON.stringify({ token: QUOTING })}`, '<the secret ONE> in {"token":"<the secret ONE>"}'],
  ["a value as other writers of JSON have it in a text", { ONE: { variable: SIGNS } }, [SIGNS, ...SIGNS_IN_JSON].join(" or "), "<the secret ONE> or <the secret ONE> or <the secret ONE> or <the secret ONE>"],
  ["a value whose first character JSON can write with a \\", { ONE: { variable: "&x9-token-1" } }, String.raw`{"token":"\u0026x9-token-1"}`, '{"token":"<the secret ONE>"}'],
  ["a value with control characters, in JSON that is itself text", { ONE: { variable: CONTROLS } }, JSON.stringify({ token: CONTROLS }), '{"token":"<the secret ONE>"}'],
  ["a value as it is, whose \\ and the letter after it would be another character in JSON", { ONE: { variable: String.raw`corp\builder-7` } }, String.raw`It is corp\builder-7.`, "It is <the secret ONE>."],
  ["a value right after itself", { ONE: { item: "token-12" } }, "token-12token-12", "<the secret ONE><the secret ONE>"],
  ["a long value, also in JSON that is itself text", { ONE: { variable: LONG } }, `${LONG} in ${JSON.stringify({ token: LONG })}`, '<the secret ONE> in {"token":"<the secret ONE>"}'],
  ["a value with signs that a pattern gives a meaning", { ONE: { item: "^a.b*c+(d)|[e]{2}?$" } }, "^a.b*c+(d)|[e]{2}?$, not axb*c+(d)", "<the secret ONE>, not axb*c+(d)"],
  ["the value of the variable and that of the keychain, which differ", { ONE: { variable: "of-the-shell", item: "of-the-keychain" } }, "of-the-shell and of-the-keychain", "<the secret ONE> and <the secret ONE>"],
  ["a value that is in what takes the place of another", { ONE: { item: "another-value" }, TWO: { item: "the secret" } }, "another-value isn't the secret", "<the secret ONE> isn't <the secret TWO>"],
  ['the value of a secret with a " and a $& in its name', { ONE: {}, 'my "$&"': { variable: "of-an-odd-name" } }, "It is of-an-odd-name.", 'It is <the secret my "$&">.'],
  ["the first name of a value that two secrets have", { ONE: { item: "the-same-value" }, TWO: { item: "the-same-value" } }, "It is the-same-value.", "It is <the secret ONE>."],
  ["a value beside the Anthropic key, which another secret has too", { ONE: { item: "of-the-keychain" }, TWO: { item: API_KEY } }, `${API_KEY} and of-the-keychain`, "<the key> and <the secret ONE>", { key: API_KEY }],
  ["a value beside an Anthropic key of 6 characters", { ONE: { item: "of-the-keychain" } }, "sk-ant and of-the-keychain", "<the key> and <the secret ONE>", { key: "sk-ant" }],
  ["a value of 8 characters, but none of 7", { ONE: { item: "1234567" }, TWO: { item: "abcdefgh" } }, "1234567 and abcdefgh", "1234567 and <the secret TWO>"],
  ["a value beside a secret whose value is empty", { ONE: { item: "" }, TWO: { item: "of-the-keychain" } }, "It is of-the-keychain.", "It is <the secret TWO>."],
  ["a value beside a secret that is missing", { ONE: {}, TWO: { item: "of-the-keychain" } }, "It is of-the-keychain.", "It is <the secret TWO>."],
  ["a value in the session that takes the place of one that Claude Code no longer has", { ONE: { item: "of-the-keychain" } }, "It is of-the-keychain.", "It is <the secret ONE>.", { isGone: true }],
  ["a value that is a word of what Claude Code says when it no longer has a session", { ONE: { item: "conversation" } }, "It is conversation.", "It is <the secret ONE>.", { isGone: true }],
];
for (const [what, secrets, says, gives, { key, isGone = false } = {}] of TAKEN_OUT) {
  test(`hive takes the values of its MCP servers' secrets out of what a session hands off: ${what}`, async (t) => {
    const [first, ...others] = Object.keys(secrets);
    const items: Record<string, string> = key === undefined ? {} : { "hive-anthropic": key };
    for (const [name, { variable, item }] of Object.entries(secrets)) {
      setEnv(t, `HIVE_SECRET_${name}`, variable);
      if (item !== undefined) items[`hive-secret/${name}`] = item;
    }
    const keychain = fakeKeychain(t, items);
    if (key !== undefined) setBilling(t, "api");
    const docs = approved(t, "docs", { url: DOCS.url, headers: { Authorization: `Bearer {{${first}}}` } });
    const files = approved(t, "files", { command: "files-mcp", env: Object.fromEntries(others.map((name, at) => [`TOKEN_${at}`, `{{${name}}}`])) });
    const session = `${init(connected("docs", "files"))}${answered("s1", { status: "done", handoff: says })}`;
    const claude = fakeClaude(t, isGone ? [new Error("No conversation found with session ID: old"), session] : [session]);

    const { answer } = await runSession({ ...specOf(claude.folder, [docs, files]), ...(isGone ? { resume: "old" } : {}) });
    assert.deepEqual(answer, { status: "done", handoff: gives });
    assert.equal(claude.calls().length, isGone ? 2 : 1);
    assert.deepEqual(keychain().filter((asked) => !asked.includes("hive-anthropic")).sort(), Object.keys(secrets).map((name) => `find-generic-password -s hive-secret/${name} -w`).sort(), "each is read once");
  });
}

/** Each row is a value that is also a word which hive goes by in what Claude Code prints, and what that word is. */
const WORDS: [what: string, value: string][] = [
  ["the name of its server", "postgres"],
  ["the status of a server that is connected", "connected"],
  ["the type of an event", "assistant"],
  ["the type of a part of a message", "tool_use"],
  ["the id of the session", "session-1"],
];
for (const [what, value] of WORDS) {
  test(`a session goes on when the value of its MCP server's secret is also ${what}, and only what it says is without that`, async (t) => {
    setEnv(t, "HIVE_SECRET_ONE", value);
    const server = approved(t, "postgres", { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } });
    const says = `It is ${value}.`;
    const uses = { type: "tool_use", name: "Bash", input: { command: `echo ${value}` } };
    const claude = fakeClaude(t, [[init(connected("postgres")), event("assistant", { type: "text", text: says }), event("assistant", uses), answered("session-1", { status: "done", handoff: says })].join("")]);
    const lines: string[] = [];
    const { id, answer } = await runSession({ ...specOf(claude.folder, [server]), doing: (line) => void lines.push(line) });
    const shown = "It is <the secret ONE>.";
    assert.deepEqual({ id, answer, lines }, { id: "session-1", answer: { status: "done", handoff: shown }, lines: [shown, "Bash echo <the secret ONE>"] });
  });
}

test("a session's answer keeps each word that hive gave it to choose from, also when that is a secret's value, and that value stays nowhere else in it", async (t) => {
  setEnv(t, "HIVE_SECRET_ONE", "security");
  const docs = approved(t, "docs", { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } });
  const [toChoose, text] = [{ enum: ["security", "build"] }, { type: "string" }];
  const shape = { type: "object", properties: { next: toChoose, handoff: text, findings: { type: "array", items: { type: "object", properties: { step: toChoose, class: text } } } } };
  const given = { next: "security", handoff: "security", findings: [{ step: "security", class: "security" }] };
  const claude = fakeClaude(t, [`${init(connected("docs"))}${JSON.stringify({ type: "result", session_id: "s1", total_cost_usd: 0.25, structured_output: given })}\n`]);
  const { answer } = await runSession({ ...specOf(claude.folder, [docs]), answer: shape });
  assert.deepEqual(answer, { next: "security", handoff: "<the secret ONE>", findings: [{ step: "security", class: "<the secret ONE>" }] });
});

/** Each row is how a session with the server docs fails, whose secret has the value `rate_limit`, with what Claude Code prints after or in its first event, and the message and the limit that the session then fails with. */
const FAILS: [what: string, status: string, prints: object[], says: RegExp, limit: SessionError["limit"]][] = [
  ["stops at a usage limit is known to have", "connected", [{ type: "assistant", error: "rate_limit" }, { type: "result", session_id: "s1", total_cost_usd: 0, is_error: true, result: "Refused: rate_limit" }], /no answer: Refused: <the secret ONE>$/, { kind: "usage" }],
  ["has a server that isn't connected says how that stands", "failed: rate_limit", [], /connected: docs \(failed: <the secret ONE>\)$/, undefined],
];
for (const [what, status, prints, says, limit] of FAILS) {
  test(`a session that ${what}, without the value of a secret, also when that is a word which hive goes by`, async (t) => {
    setEnv(t, "HIVE_SECRET_ONE", "rate_limit");
    const docs = approved(t, "docs", { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } });
    const claude = fakeClaude(t, [`${init([{ name: "docs", status }])}${prints.map((one) => `${JSON.stringify(one)}\n`).join("")}`], 1);
    await assert.rejects(runSession(specOf(claude.folder, [docs])), (error) => {
      assert.ok(error instanceof SessionError);
      assert.match(error.message, says);
      assert.deepEqual(error.limit, limit);
      return true;
    });
  });
}

/** Each row is what hive waits for as a session is stopped before it starts, the item of that in the keychain, and each item that hive has asked for in all. */
const HELD: [what: string, held: string, asked: string[]][] = [
  ["the Anthropic key", "hive-anthropic", ["hive-anthropic"]],
  ["the first of two secrets", "hive-secret/ONE", ["hive-anthropic", "hive-secret/ONE"]],
];
for (const [what, held, asked] of HELD) {
  test(`a session that is stopped while hive waits for ${what} ends that wait, asks the keychain for nothing more and doesn't start`, async (t) => {
    setBilling(t, "api");
    const late = path.join(commands(t, {}), "late");
    const waits = `if (args[2] === ${JSON.stringify(held)}) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20_000); fs.writeFileSync(${JSON.stringify(late)}, ""); }`;
    const keychain = holding(t, [["hive-anthropic", ME, API_KEY], ["hive-secret/ONE", ME, "of-the-keychain"], ["hive-secret/TWO", ME, "of-the-other-one"]], waits);
    const docs = approved(t, "docs", { url: DOCS.url, headers: { One: "{{ONE}}", Two: "{{TWO}}" } });
    const claude = fakeClaude(t, [`${init(connected("docs"))}${ANSWER}`]);
    const items = () => keychain.asked().map(({ args }) => args[2]);
    const stopping = new AbortController();
    const failed = assert.rejects(runSession({ ...specOf(claude.folder, [docs]), stop: stopping.signal }), new SessionError("the session was stopped before it began"));
    await until(`hive waits for ${what}`, () => items().includes(held));
    stopping.abort("SIGTERM");
    await failed;
    assert.ok(!existsSync(late), "the wait was ended");
    assert.deepEqual(items(), asked);
    assert.equal(claude.calls().length, 0);
  });
}

/** Has the next git that hive waits for send it a signal, once, and then answer. The session is stopped as soon as hive hears that signal. */
function stopInGit(stopping: AbortController, t: TestContext): void {
  const stop = () => stopping.abort("SIGTERM");
  process.on("SIGWINCH", stop); // Not one that stops hive, since leftovers.ts has those end this file's process, nor SIGUSR2, for which Node can write a report with the environment in it.
  t.after(() => process.off("SIGWINCH", stop));
  commands(t, { git: `mkdir "$0-told" 2>/dev/null && kill -WINCH $PPID\nPATH="${process.env.PATH}" exec git "$@"` });
}

/** Each row is what keeps a session from starting as hive tells which one begins or right after, the url of its MCP server, what is done with its id, how often that is told, and why it doesn't start. */
const NOT_BEGUN: [what: string, url: string, tell: (stopping: AbortController, t: TestContext) => void, times: number, says: RegExp][] = [
  ["its id can't be saved", DOCS.url, () => { throw new HiveError("The disk is full."); }, 1, /^The disk is full\.$/],
  ["it is stopped just then", DOCS.url,(stopping) => stopping.abort("SIGTERM"), 1, /^the session was stopped before it began$/],
  ["it is stopped right after that, and hive hears it only once its git has answered", DOCS.url, stopInGit, 1, /^the session was stopped before it began$/],
  ["it can't be given its MCP server, so none begins", "https://docs.example/${KEY}", () => {}, 0, /^the session can't start, since the url of its MCP server docs has a \$\{ in it/],
];
for (const [what, url, tell, times, says] of NOT_BEGUN) {
  test(`no claude is started for a session when ${what}`, async (t) => {
    const claude = fakeClaude(t, [ANSWER]);
    const starts = path.join(claude.folder, "starts");
    commands(t, { claude: `echo started >> "${starts}"\nexec "${claude.folder}/claude" "$@"` }); // The stand-in itself notes a call only once it has its message, which a claude that hive left alone never gets.
    const stopping = new AbortController();
    const told: string[] = [];
    const begins = (session: string) => (told.push(session), tell(stopping, t));
    await assert.rejects(runSession({ ...specOf(claude.folder, [approved(t, "docs", { url })]), begins, stop: stopping.signal }), { message: says });
    assert.equal(told.length, times);
    await runSession(specOf(claude.folder, undefined)); // One that was started before it has said so by the time that this one has ended.
    assert.equal(readFileSync(starts, "utf8"), "started\n", "only the session after it is started");
  });
}

test("a session that has no key to be billed to says so, and hive asks for no secret of its MCP server's first", async (t) => {
  setBilling(t, "api");
  const keychain = holding(t, [["hive-secret/ONE", ME, "of-the-keychain"]]);
  const docs = approved(t, "docs", { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } });
  const claude = fakeClaude(t, [`${init(connected("docs"))}${ANSWER}`]);
  await assert.rejects(runSession(specOf(claude.folder, [docs])), /hive found no key in the macOS keychain/);
  assert.deepEqual(keychain.asked().map(({ args }) => args[2]), ["hive-anthropic"]);
  assert.equal(claude.calls().length, 0);
});

for (const servers of [undefined, []]) {
  test(`a session with ${servers === undefined ? "no word on MCP servers" : "an empty list of them"} hands off what claude prints, also the value of a secret, and hive looks for none`, async (t) => {
    setEnv(t, "HIVE_SECRET_ONE", "of-the-shell");
    const keychain = fakeKeychain(t, { "hive-secret/ONE": "of-the-keychain" });
    const answer = { status: "done" as const, handoff: "of-the-shell and of-the-keychain" };
    const claude = fakeClaude(t, [answered("s1", answer)]);
    assert.deepEqual((await runSession(specOf(claude.folder, servers))).answer, answer);
    assert.deepEqual(keychain(), []);
  });
}

/** What `security` does when the keychain is locked. */
const LOCKED = 'console.error("security: User interaction is not allowed."); process.exit(36);';

/** Each row is what hive can't read as a session starts,how that comes to be for a server whose approval has that hash, and why the session then doesn't start. The server's secret is `O\tNE`, and its variable is set. */
const UNREADABLE: [what: string, spoil: (t: TestContext, hash: string) => void, why: (hash: string) => string][] = [
  ["the keychain, which is locked", (t) => void holding(t, [], LOCKED),() => "hive can't read the secret O␉NE: security: User interaction is not allowed."],
  ["an approval as it was approved, since it was changed by hand", (_, hash) => appendFileSync(approvalOf(hash), " "), (hash) => `${approvalOf(hash)} isn't what was approved, since its text doesn't have the hash that it is named by. Approve the server again with hive mcp allow <factory> <server>.`],
  [
    "an approval at all, since a folder is in its place",
    (_, hash) => {
      rmSync(approvalOf(hash));
      mkdirSync(approvalOf(hash));
    },
    (hash) => `hive can't tell whether an MCP server is approved, since it can't read ${approvalOf(hash)}: EISDIR: illegal operation on a directory, read`,
  ],
];
for (const [what, spoil, why] of UNREADABLE) {
  test(`a session with an MCP server doesn't start when hive can't read ${what}`, async (t) => {
    setEnv(t, "HIVE_SECRET_O\tNE", "of-the-shell");
    const docs = approved(t, "docs", { url: DOCS.url, headers: { Authorization: "Bearer {{O\tNE}}" } });
    spoil(t, docs.hash);
    const claude = fakeClaude(t, [`${init(connected("docs"))}${ANSWER}`]);
    await assert.rejects(runSession(specOf(claude.folder, [docs])), (error) => {
      assert.ok(error instanceof SessionError);
      assert.equal(error.message, `the session can't start, since ${why(docs.hash)}`);
      return true;
    });
    assert.equal(claude.calls().length, 0);
  });
}

/** Gives the foreman of the copy of the test factory in `folder` the MCP servers `servers`, with each secret that they use, and its steps in `x-mcp` what `steps` has for them. Gives back `folder`. */
function serving(folder: string, servers: Record<string, McpServer>, steps: Record<string, string[]>): string {
  const secrets = [...new Set([...JSON.stringify(servers).matchAll(/\{\{([^}]+)\}\}/g)].map(([, name]) => name))];
  swap(folder, "workers/foreman/worker.md", "workerRole: foreman\n", `workerRole: foreman\nmcpServers: ${JSON.stringify(servers)}\nsecrets: ${JSON.stringify(secrets)}\n`);
  const file = path.join(folder, "factory.yaml");
  const spec = parse(readFileSync(file, "utf8"));
  for (const [step, names] of Object.entries(steps)) spec.blueprint.stages[step]["x-hive"].mcp = names;
  writeFileSync(file, stringify(spec));
  return folder;
}

/** Takes the MCP servers of `step` out of the factory in `folder`. */
function loseServers(folder: string, step: string): void {
  const file = path.join(folder, "factory.yaml");
  const spec = parse(readFileSync(file, "utf8"));
  delete spec.blueprint.stages[step]["x-hive"].mcp;
  writeFileSync(file, stringify(spec));
}

/** The session that claude was told to carry on, if any. */
const resumedIn = ({ args }: { args: string[] }) => args.find((arg) => arg.startsWith("--resume="))?.slice("--resume=".length);

test("the session of each step gets just the MCP servers that its x-mcp names and is told of them, and that of a step without it gets none", async (t) => {
  const servers = { docs: { url: DOCS.url }, files: { command: "files-mcp" } };
  const steps = { plan: ["docs"], build: ["files"], qa: ["files", "docs"], pr: [] };
  const factory = readFactory(serving(copyOfFactory(t), servers, { plan: steps.plan, build: steps.build, qa: steps.qa }));
  const [docs, files] = [approved(t, "docs", servers.docs), approved(t, "files", servers.files)];
  const claude = fakeClaude(t, Object.values(steps).map((names) => `${init(connected(...names))}${ANSWER}`));
  const run = newRun("A card", claude.folder);
  for (const step of Object.keys(steps)) run.handoffs.push(await runStep(factory, factory.steps[step]!, run));
  const given = claude.calls().map(({ args }) => {
    const argument = (flag: string) => args.find((arg) => arg.startsWith(flag))!;
    return { config: givenIn(args).config, rules: argument("--allowedTools=").match(/mcp__[\w-]+/g), told: argument("--append-system-prompt=").match(/You may use the tools [^.]*\./)?.[0] };
  });
  const [toDocs, toFiles] = [{ docs: { type: "http", url: DOCS.url, headersHelper: `'${process.execPath}' '${CLI}' 'mcp' 'headers' '${docs.hash}'` } }, { files: { type: "stdio", command: process.execPath, args: [CLI, "mcp", "serve", files.hash] } }];
  assert.deepEqual(given, [
    { config: { mcpServers: toDocs }, rules: ["mcp__docs"], told: "You may use the tools of the MCP server docs in this step, with no one asked." },
    { config: { mcpServers: toFiles }, rules: ["mcp__files"], told: "You may use the tools of the MCP server files in this step, with no one asked." },
    { config: { mcpServers: { ...toFiles, ...toDocs } }, rules: ["mcp__files", "mcp__docs"], told: "You may use the tools of the MCP servers files and docs in this step, with no one asked." },
    { config: undefined, rules: null, told: undefined },
  ]);
});

/** A server with a `url` that is given the secrets `names`, and one with a `command` that is. */
const reaching = (...names: string[]): McpServer => ({ url: DOCS.url, ...(names.length === 0 ? {} : { headers: Object.fromEntries(names.map((name, at) => [`Token-${at}`, `{{${name}}}`])) }) });
const running = (...names: string[]): McpServer => ({ command: "files-mcp", ...(names.length === 0 ? {} : { env: Object.fromEntries(names.map((name, at) => [`TOKEN_${at}`, `{{${name}}}`])) }) });

/** What a computer has for the servers of a step: those of them whose entry isn't approved, the secrets that the keychain has, whether that is locked, the secrets whose variable is set, and what spoils that, given the hash of the entry of docs. With `keptFrom`, the card's factory is a folder that hive expanded one into: the one in that folder, or with null, one that the run doesn't name. */
interface Here {
  unapproved?: string[];
  items?: string[];
  isLocked?: true;
  variables?: string[];
  spoil?: (t: TestContext, docs: string) => void;
  keptFrom?: string | null;
}
const isntApproved = (folder: string, name: string) => `The MCP server ${name} isn't approved. Approve its entry with hive mcp allow ${folder} ${name}, which prints it.`;
const isntThere = (server: string, secret: string, how = `Keep it with hive secret set ${secret}.`) => `The MCP server ${server} needs the secret ${secret}, which isn't there. ${how}`;
const onlyVariable = (secret: string, variable: string, how = `Keep it with hive secret set ${secret}.`) => `The MCP server docs needs the secret ${secret}, which is only in the variable ${variable}, and a server in a session gets none from there. ${how}`;
const CHANGED_BY_HAND = "isn't what was approved, since its text doesn't have the hash that it is named by. Approve the server again with hive mcp allow <factory> <server>.";
const TAKES_NONE = "hive secret set takes no such name, so give the secret another one in the factory.";
const CANT_SHOW = "Its name has a character that isn't shown here as it is, so give the secret another one in the factory, such as one of only ASCII letters, digits and _, and run hive secret set with that.";
const isGone = (name: string, where: string) => `The step plan names the MCP server ${name}, which its worker foreman doesn't have. Put that right in ${where}.`;
const KEEPS = "The card keeps the factory as it is now, so once you have changed that, start the card again.";

/** Each row is a step that can't start: what is wrong with its worker's MCP servers, those, the ones that its `x-mcp` names, what the computer has, and what hive says, given the factory's folder and the file of the approval of docs. */
const STOPPED: [what: string, servers: Record<string, McpServer>, names: string[], here: Here, says: (folder: string, approval: string) => string[]][] = [
  ["one that isn't approved", { docs: reaching() }, ["docs"], { unapproved: ["docs"] }, (folder) => [isntApproved(folder, "docs")]],
  ["one whose entry has changed since it was approved", { docs: { ...running(), args: ["--all"] } }, ["docs"], { unapproved: ["docs"], spoil: (t) => void approved(t, "docs", running()) }, (folder) => [isntApproved(folder, "docs")]],
  [
    "one whose approval was changed by hand, and whose secret isn't there either",
    { docs: reaching("ONE") },
    ["docs"],
    { spoil: (_, docs) => appendFileSync(approvalOf(docs), " ") },
    (_, approval) => [`${approval} ${CHANGED_BY_HAND}`, isntThere("docs", "ONE")],
  ],
  [
    "one whose approval can't be read, beside one that isn't approved",
    { docs: reaching(), files: running() },
    ["docs", "files"],
    { unapproved: ["files"], spoil: (_, docs) => (rmSync(approvalOf(docs)), mkdirSync(approvalOf(docs))) },
    (folder, approval) => [`hive can't tell whether an MCP server is approved, since it can't read ${approval}: EISDIR: illegal operation on a directory, read`, isntApproved(folder, "files")],
  ],
  ["one with a secret that is nowhere", { docs: running("ONE") }, ["docs"], {}, () => [isntThere("docs", "ONE")]],
  ["one with a secret that is only in its variable", { docs: reaching("ONE") }, ["docs"], { variables: ["ONE"] }, () => [onlyVariable("ONE", "HIVE_SECRET_ONE")]],
  ["one with a secret of two words that is only in its variable", { docs: reaching("my token") }, ["docs"], { variables: ["my token"] }, () => [onlyVariable("'my token'", "'HIVE_SECRET_my token'")]],
  ["one with a secret whose name hive doesn't take", { docs: reaching("ONE=1") }, ["docs"], {}, () => [isntThere("docs", "ONE=1", TAKES_NONE)]],
  [
    "one with a secret whose name has another letter than it seems",
    { docs: reaching("Tоken") }, // The o is Cyrillic.
    ["docs"],
    {},
    () => [isntThere("docs", "'T\\u043eken'", CANT_SHOW)],
  ],
  [
    "one with two secrets while the keychain is locked, though the variable of one is set",
    { docs: reaching("TWO", "ONE") },
    ["docs"],
    { variables: ["ONE"], isLocked: true },
    () => ["ONE", "TWO"].map((name) => `hive can't tell whether ${name} is there: security: User interaction is not allowed.`),
  ],
  [
    "two that lack three things between them",
    { docs: reaching("ONE", "TWO"), files: running("TWO", "THREE") },
    ["files", "docs"],
    { unapproved: ["files"], items: ["TWO"] },
    (folder) => [isntApproved(folder, "files"), isntThere("files", "THREE"), isntThere("docs", "ONE")],
  ],
  [
    "two that its worker no longer has, since the factory was changed while the card was under way, beside one that isn't approved",
    { docs: reaching() },
    ["files", "a\nb", "docs"],
    { unapproved: ["docs"] },
    (folder) => [...["files", "'a␊b'"].map((name) => isGone(name, folder)), isntApproved(folder, "docs")],
  ],
  // hive mcp allow takes no factory with such a step, and nobody can put this one right, so nothing is said of docs.
  ["two that its worker no longer has, in a factory that the card keeps, beside one that isn't approved", { docs: reaching() }, ["files", "docs", "more"], { unapproved: ["docs"], keptFrom: "/their/my factory" }, () => [...["files", "more"].map((name) => isGone(name, "'/their/my factory'")), KEEPS]],
  ["one that its worker no longer has, in a factory that the card keeps from one that it doesn't name", { docs: reaching() }, ["files", "docs"], { keptFrom: null }, () => [isGone("files", "the factory that it was expanded from"), KEEPS]],
  ["one with a secret whose name hive doesn't take, in a factory that the card keeps, beside one that isn't approved", { docs: reaching("ONE=1"), files: running() }, ["docs", "files"], { unapproved: ["files"], keptFrom: "/their/factory" }, (folder) => [isntThere("docs", "ONE=1", TAKES_NONE), isntApproved(folder, "files"), KEEPS]],
  ["one with a secret that is only in its variable, whose name has a letter that isn't in ASCII, in a factory that the card keeps", { docs: reaching("clé") }, ["docs"], { variables: ["clé"], keptFrom: "/their/factory" }, () => [onlyVariable("'cl\\u00e9'", "'HIVE_SECRET_cl\\u00e9'", CANT_SHOW), KEEPS]],
  ["one that lacks its approval and a secret, in a factory that the card keeps", { docs: reaching("ONE") }, ["docs"], { unapproved: ["docs"], keptFrom: "/their/factory" }, (folder) => [isntApproved(folder, "docs"), isntThere("docs", "ONE")]],
];
for (const [what, servers, names, { unapproved = [], items = [], isLocked = false, variables = [], spoil, keptFrom }, says] of STOPPED) {
  test(`a step that names ${what} stops before its session starts, and says all that puts it right, with no value read`, async (t) => {
    const own = serving(copyOfFactory(t), servers, { plan: names });
    const folder = keptFrom === undefined ? own : path.join(process.env.HOME!, ".hive/expanded", "0f".repeat(32));
    if (keptFrom !== undefined) {
      cpSync(own, folder, { recursive: true });
      t.after(() => rmSync(folder, { recursive: true }));
    }
    for (const [name, server] of Object.entries(servers)) if (!unapproved.includes(name)) approved(t, name, server);
    for (const name of variables) setEnv(t, `HIVE_SECRET_${name}`, "of-the-shell");
    const keychain = holding(t, items.map((name) => [`hive-secret/${name}`, ME, "of-the-keychain"]), isLocked ? LOCKED : "");
    const docs = hashOf(entryOf("docs", servers.docs!));
    spoil?.(t, docs);
    const claude = fakeClaude(t, [ANSWER]);
    const factory = readFactory(folder, { anyForeman: true }); // As that of a card under way is read.
    await assert.rejects(runStep(factory, factory.steps.plan!, { ...newRun("A card", claude.folder), factory: folder, ...(typeof keptFrom === "string" && { from: keptFrom }) }), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.equal(error.message, says(folder, approvalOf(docs)).join("\n"));
      return true;
    });
    assert.deepEqual(claude.calls(), []);
    assert.deepEqual(keychain.asked().filter(({ args }) => args.includes("-w")), []);
  });
}

/** Leaves no `security` on the PATH until the test ends, as on a computer that isn't a Mac: only the git, the ps and the claude that are first on it now. */
function loseKeychain(t: TestContext): void {
  const { PATH } = process.env;
  setEnv(t, "PATH", commands(t, Object.fromEntries(["git", "ps", "claude"].map((name) => [name, `PATH="${PATH}" exec ${name} "$@"`]))));
}

const noServer = (secrets: string) => `The MCP server docs takes the ${secrets}, and hive doesn't start a server with a secret yet on a computer with no macOS keychain.`;
/** Each row is the server docs of a step on a computer with no keychain, whether its entry is approved, and why the step then stops, or null when its session starts. The variable of each secret is set. */
const NO_KEYCHAIN: [what: string, docs: McpServer, isApproved: boolean, says: string | null][] = [
  ["a url and a secret", reaching("ONE"), true, noServer("secret ONE")],
  ["a command and a secret", running("ONE"), true, noServer("secret ONE")],
  ["a command and two secrets", running("TWO", "ONE"), true, noServer("secrets ONE and TWO")],
  ["a url and a secret, which isn't approved either,", reaching("ONE"), false, noServer("secret ONE")],
  ["a url and no secret", reaching(), true, null],
  ["a command and no secret", running(), true, null],
];
for (const [what, docs, isApproved, says] of NO_KEYCHAIN) {
  test(`on a computer with no keychain, a step whose MCP server has ${what} ${says === null ? "starts its session with it" : "stops before its session starts, though the variable is set"}`, async (t) => {
    const folder = serving(copyOfFactory(t), { docs }, { plan: ["docs"] });
    if (isApproved) approved(t, "docs", docs);
    for (const name of ["ONE", "TWO"]) setEnv(t, `HIVE_SECRET_${name}`, "of-the-shell");
    const claude = fakeClaude(t, [`${init(connected("docs"))}${ANSWER}`]);
    loseKeychain(t);
    const factory = readFactory(folder);
    const step = runStep(factory, factory.steps.plan!, { ...newRun("A card", claude.folder), factory: folder });
    if (says === null) assert.equal((await step).text, "Done.");
    else await assert.rejects(step, new HiveError(says));
    assert.deepEqual(claude.calls().map(({ args }) => args.some((arg) => /^--allowedTools=.*,mcp__docs$/.test(arg))), says === null ? [true] : []);
  });
}

test("a card whose step's MCP server isn't approved and lacks its secret stops with the two commands that put it right, and hive resume then starts its first session, with the server", (t) => {
  const { checkout } = clonedRepo(t);
  const docs = reaching("ONE");
  const factory = path.join(path.dirname(checkout), "my factory"); // Its name has to be quoted in a command.
  cpSync(serving(copyOfFactory(t), { docs }, { plan: ["docs"] }), factory, { recursive: true });
  const approval = approvalOf(hashOf(entryOf("docs", docs)));
  t.after(() => rmSync(approval, { force: true }));
  const keychain = holding(t, []);
  const claude = fakeClaude(t, [`${init(connected("docs"))}${answered("main", { status: "needs-human", handoff: "Text or a number?" })}`]);
  const { status, stderr } = hive(checkout, "run", factory, "A card");
  assert.equal(status, 1);
  assert.equal(claude.calls().length, 0);
  assert.ok(stderr.includes(`${isntApproved(`'${factory}'`, "docs")}\n${isntThere("docs", "ONE")}\n`), stderr);
  const folder = `${checkout}-worktrees/a-card`;
  assert.deepEqual(readRun(folder)!.handoffs, []);

  commands(t, { hive: `exec '${process.execPath}' '${CLI}' "$@"` });
  const said = [/ with (hive mcp allow .+ docs), which prints it\./, / with (hive secret set ONE)\./].map((command) => command.exec(stderr)![1]!);
  for (const command of said) {
    const ran = spawnSync("sh", ["-c", command], { cwd: checkout, encoding: "utf8", input: "of-the-user\n" });
    assert.equal(ran.status, 0, ran.stderr);
  }
  assert.deepEqual([existsSync(approval), keychain.items()], [true, [["hive-secret/ONE", ME, "of-the-user"]]]);

  const resumed = hive(folder, "resume");
  assert.deepEqual(claude.calls().map(({ args }) => args.filter((arg) => /^--(allowedTools=|resume)/.test(arg)).map((arg) => arg.match(/mcp__\w+/)?.[0])), [["mcp__docs"]], resumed.stderr);
  assert.equal(readRun(folder)!.handoffs.at(-1)!.text, "Text or a number?");
});

test("a step that crashed with an MCP server in the session of the step before it, and that runs again without one, still has the next step of its worker start a fresh session", (t) => {
  const { checkout } = clonedRepo(t);
  const docs = reaching();
  approved(t, "docs", docs);
  const factory = serving(copyOfFactory(t), { docs }, { build: ["docs"] });
  const claude = fakeClaude(t, [
    answered("main", { status: "done", handoff: "The plan." }),
    new Error("The server is gone."),
    answered("main", { status: "done", handoff: "Built without it." }),
    answered("critic", { status: "done", handoff: "It holds.", next: "qa" }),
    answered("fresh", { status: "needs-human", handoff: "Which app?" }),
  ]);
  const crashed = hive(checkout, "run", factory, "A card");
  assert.match(crashed.stderr, /The server is gone\./);
  loseServers(factory, "build");

  const folder = `${checkout}-worktrees/a-card`;
  const { stderr } = hive(folder, "resume");
  assert.deepEqual(readRun(folder)!.handoffs.map(({ step }) => step), ["plan", "build", "review", "qa"], stderr);
  assert.deepEqual(claude.calls().map(resumedIn), [undefined, "main", "main", undefined, undefined]);
});

/** Each row is how plan ended with an MCP server in a session of its own, called main, what claude prints for that, and what leaves its card so, given the repo's checkout and the factory. */
const HAD_SERVER: [how: string, outputs: string[], leave: (checkout: string, factory: string) => void][] = [
  [
    "crashed",
    [`${init(connected("docs"))}${JSON.stringify({ type: "result", session_id: "main", total_cost_usd: 0, result: "The server is gone." })}`],
    (checkout, factory) => assert.match(hive(checkout, "run", factory, "A card").stderr, /The server is gone\./),
  ],
  [
    "was stopped",
    [],
    (checkout, factory) => saveRun({ ...newRun("A card", makeWorktree(checkout, "A card").folder), factory, began: { step: "plan", session: "main", at: "2026-12-25T14:02:00.000Z", after: 0, heard: true } }),
  ],
];
for (const [how, outputs, leave] of HAD_SERVER) {
  test(`a step that ${how} with an MCP server in a session of its own, which the human then takes over without that server, still has the next step of its worker start a fresh session`, (t) => {
    const docs = reaching();
    approved(t, "docs", docs);
    const factory = serving(copyOfFactory(t), { docs }, { plan: ["docs"] });
    const claude = fakeClaude(t, [
      ...outputs,
      "What Claude Code shows.\n",
      answered("main", { status: "done", handoff: "The plan." }),
      answered("fresh", { status: "needs-human", handoff: "Which app?" }),
    ]);
    fakeGh(t);
    const { checkout } = clonedRepo(t);
    leave(checkout, factory);
    loseServers(factory, "plan");

    const folder = `${checkout}-worktrees/a-card`;
    const taken = hive(folder, "take");
    assert.deepEqual([taken.status, taken.stderr], [0, ""]);
    const { stderr } = hive(folder, "resume");
    assert.deepEqual(readRun(folder)!.handoffs.map(({ step }) => step), ["plan", "build"], stderr);
    assert.deepEqual(claude.calls().map(resumedIn), [...outputs.map(() => undefined), "main", "main", undefined]);
  });
}

test("a step that is to have an MCP server in a session that only the human's take-over tells of, and crashes, has that noted there, so that the next step of its worker starts a fresh session", async (t) => {
  const docs = reaching();
  approved(t, "docs", docs);
  const folder = serving(copyOfFactory(t), { docs }, { plan: ["docs"] });
  const claude = fakeClaude(t, [new Error("The server is gone."), answered("main", { status: "done", handoff: "The plan." }), answered("fresh", { status: "done", handoff: "Built." })]);
  const run: Run = { ...newRun("A card", claude.folder), taken: [{ step: "plan", session: "main", from: "2026-12-25T14:02:00.000Z", after: 0, heard: null }] };
  const heard = () => run.taken![0]!.heard;
  const saves: unknown[] = [];
  const step = (name: string) => {
    const its = readFactory(folder, { anyForeman: true }); // As that of a card under way is read.
    return runStep(its, its.steps[name]!, run, { save: () => saves.push(heard()) });
  };
  await assert.rejects(step("plan"), /The server is gone\./);
  assert.deepEqual([heard(), saves], ["plan", ["plan"]]);
  loseServers(folder, "plan");
  for (const name of ["plan", "build"]) run.handoffs.push(await step(name));
  assert.deepEqual(claude.calls().map(resumedIn), ["main", "main", undefined]);
  assert.deepEqual(saves, ["plan"], "it is saved only once");
});

test("a card whose step has an MCP server leaves the value of its secret in no file of hive's, no event and no comment on its issue, both when the session fails with it and when it asks with it", async (t) => {
  const secret = 's3cret-"one"\\of it';
  holding(t, [["hive-secret/ONE", ME, secret]]);
  const claude = fakeClaude(t, [
    new Error(`The server said ${secret}.`),
    [
      init(connected("docs")),
      event("assistant", { type: "text", text: `I was given ${secret}.` }),
      event("user", { type: "tool_result", is_error: true, content: `Refused ${secret}` }),
      answered("main", { status: "needs-human", handoff: `Is ${secret} yours?` }),
    ].join(""),
  ]);
  const { checkout } = clonedRepo(t);
  const asked = standInForLinear(t, checkout, linearIssue({ number: 12, title: "Export orders", state: "unstarted" }));
  const docs = { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } };
  approved(t, "docs", docs);
  const factory = serving(copyOfFactory(t), { docs }, { plan: ["docs"] });
  const folder = `${checkout}-worktrees/lab-12-export-orders`;
  /** Has a chat run hive, whose card then runs on by itself, and gives all that is in hive-output.txt once that has ended with how to go on. */
  const keptOf = async (cwd: string, ...args: string[]): Promise<string> => {
    const { printed } = await fromChat(cwd, ...args);
    assert.ok(existsSync(folder), printed);
    await stops(folder);
    const kept = () => readFileSync(outputOf(folder), "utf8");
    await until("the card's hive has said how to go on", () => /\n {2}node .* answer "<[^>]+>"\n$/.test(kept())); // It says so after it has let go of the card.
    return kept();
  };
  const failed = await keptOf(checkout, "run", factory, "LAB-12");
  const asks = await keptOf(folder, "resume");
  assert.deepEqual(claude.calls().map(({ args }) => args.some((arg) => arg.startsWith("--mcp-config="))), [true, true], "each session has the server");

  const [run, log] = [fileOf(folder), path.join(checkout, ".git/hive-log.jsonl")].map((file) => readFileSync(file, "utf8")) as [string, string];
  const said = "The server said <the secret ONE>.";
  const question = "Is <the secret ONE> yours?";
  assert.ok(failed.includes(said), failed);
  for (const text of ["I was given <the secret ONE>.", "failed: Refused <the secret ONE>", question]) assert.ok(asks.includes(text), asks);
  assert.equal(readRun(folder)!.handoffs.at(-1)!.text, question);
  assert.ok(run.includes(question), run);
  assert.ok(log.includes(said), log);
  const events = readLines<Event>(path.join(process.env.HOME!, ".hive/events.jsonl")).filter((one) => one.worktree === folder && one.event !== "started");
  assert.deepEqual(events.map((one) => [one.event, one.summary, one.question]), [
    ["failed", `plan crashed: the session ended with no answer: ${said}`, undefined],
    ["needs-human", `plan asks you: ${question}`, question],
  ]);
  const comments = asked().map((body) => JSON.parse(body) as { query: string; variables: { text: string } }).filter(({ query }) => query.includes("commentCreate"));
  assert.deepEqual(comments.map(({ variables }) => variables.text.split("\n")[0]), [question]);

  // By its start alone, which is the same however the rest is written.
  const places = { "git's folder": allIn(path.join(checkout, ".git")), "~/.hive": allIn(path.join(process.env.HOME!, ".hive")), "what Linear was sent": asked().join("\n"), "what the first hive printed": failed };
  for (const [where, text] of Object.entries(places)) assert.ok(!text.includes("s3cret-"), `the value is in ${where}`);
});

test("a card goes on to the step that its agent picks, and asks when it says so, also when both words are values of its MCP server's secrets", (t) => {
  holding(t, [["hive-secret/ONE", ME, "security"], ["hive-secret/TWO", ME, "needs-human"]]);
  const docs = { url: DOCS.url, headers: { One: "{{ONE}}", Two: "{{TWO}}" } };
  approved(t, "docs", docs);
  const factory = copyOfFactory(t);
  const choice = "      to:\n        - { stage: security, when: It has a server. }\n        - { stage: build, when: It has none. }\n";
  const security = "    security:\n      worker: foreman\n      x-hive: { may: change }\n      prompt: { file: stages/build.md }\n      outputs: What it found.\n      to: build\n";
  swap(factory, "factory.yaml", "      to: build\n", `${choice}${security}`);
  serving(factory, { docs }, { plan: ["docs"], security: ["docs"] });
  const claude = fakeClaude(t, [
    `${init(connected("docs"))}${answered("main", { status: "done", handoff: "The plan.", next: "security" })}`,
    `${init(connected("docs"))}${answered("main", { status: "needs-human", handoff: "Is security yours?" })}`,
  ]);
  const { checkout } = clonedRepo(t);
  const { stderr } = hive(checkout, "run", factory, "A card");
  const { handoffs } = readRun(`${checkout}-worktrees/a-card`)!;
  assert.deepEqual(handoffs.map(({ step, next, needsHuman, text }) => [step, next, needsHuman, text]), [
    ["plan", "security", false, "The plan."],
    ["security", null, true, "Is <the secret ONE> yours?"],
  ], stderr);
  assert.equal(claude.calls().length, 2);
});

// Starts hive: mcp
// What a session that is given MCP servers hands to Claude Code, and how it ends
// when one of them isn't connected.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { SessionError, runSession } from "../../src/agent/claude.ts";
import type { SessionServer, SessionSpec } from "../../src/agent/claude.ts";
import { allow, entryOf, forget, hashOf } from "../../src/factory/mcp-allowed.ts";
import type { McpServer } from "../../src/factory/servers.ts";
import { answered, clonedRepo, commands, event, fakeClaude, setEnv } from "../fake-claude.ts";
import { CLI } from "../fake-cli.ts";

/** A server with a `url` and one with a `command`, as a session is given them. */
const DOCS = { name: "docs", hash: "0d".repeat(32), url: "https://mcp.example.com/mcp?of=it's" };
const FILES = { name: "My-files_2", hash: "1f".repeat(32) };

/** A session in `folder` that is given `servers`. */
const specOf = (folder: string, servers: SessionServer[] | undefined): SessionSpec => ({ folder, model: "", effort: "", prompt: "You are it.", message: "Do it.", answer: {}, may: "read", web: false, subagents: false, commands: [], settings: {}, servers });

/** What claude prints as a session begins, with `servers` as its list of MCP servers, or no list. */
const init = (servers?: unknown): string => `${JSON.stringify({ type: "system", subtype: "init", session_id: "s1", mcp_servers: servers })}\n`;
const connected = (...names: string[]) => names.map((name) => ({ name, status: "connected" }));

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
  const approved = (name: string, server: McpServer): SessionServer => {
    const entry = entryOf(name, server);
    allow(entry);
    t.after(() => forget(hashOf(entry)));
    return { name, hash: hashOf(entry), url: server.url };
  };
  const docs = approved("docs", { url: DOCS.url, headers: { Authorization: "Bearer {{ONE}}" } });
  const files = approved("files", { command: process.execPath, args: ["-e", "process.stdout.write(process.env.TOKEN)"], env: { TOKEN: "{{ONE}}" } });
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

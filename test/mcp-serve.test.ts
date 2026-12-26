// Starts hive: mcp
// What hive mcp serve and hive mcp headers make of an approved MCP server and its
// secrets. The tests of the other hive mcp commands are in cli.test.ts.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { allow, entryOf, forget, hashOf } from "../src/factory/mcp-allowed.ts";
import type { McpEntry } from "../src/factory/mcp-allowed.ts";
import type { McpServer } from "../src/factory/servers.ts";
import { setEnv, until } from "./fake-claude.ts";
import { CLI, hive } from "./fake-cli.ts";
import { tempFolder } from "./factory/imports-shared.ts";
import { ME, holding } from "./fake-keychain.ts";
import { remember } from "./leftovers.ts";

/** The values of the secrets ONE and TWO. Each has the other in it as a server uses one, and ONE has what a replacement could take for the text that it replaces. */
const [ONE, TWO] = ["$& of {{TWO}}", "$1 of {{ONE}}"];

/** The folder of `home` that the program of each server gets an empty folder of its own in. */
const startsIn = (home: string) => path.join(home, ".hive/mcp-serve");

/** What is left of the folders of the programs, in `startsIn(home)` and in the TMPDIR of a test. */
const leftIn = ({ home, tmp }: { home: string; tmp: string }) => [startsIn(home), tmp].flatMap((folder) => (existsSync(folder) ? readdirSync(folder) : []));

/** The folders of a test: `work`, which hive is run in and which stands for a card's worktree, `tmp`, which is hive's TMPDIR, and `bin`, which is first on the PATH and has the program docs-mcp, which does `does`. The test gets a home of its own, for the approvals and the folders of the programs. It comes after `holding`, which puts a folder in TMPDIR too. */
function places(t: TestContext, does: string) {
  const folder = tempFolder(t);
  const [home, work, tmp, bin] = ["home", "work", "tmp", "bin"].map((name) => path.join(folder, name)) as [string, string, string, string];
  for (const made of [home, work, tmp, bin]) mkdirSync(made);
  program(bin, "docs-mcp", does);
  setEnv(t, "HOME", home);
  setEnv(t, "TMPDIR", tmp);
  setEnv(t, "PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  return { folder, home, work, tmp, bin };
}

/** Makes a program in `folder` that is the JavaScript `does`. */
function program(folder: string, name: string, does: string): void {
  writeFileSync(path.join(folder, name), `#!${process.execPath}\n${does}\n`, { mode: 0o755 });
}

/** Approves `server` under the name docs, and gives back its hash. */
function approve(server: McpServer): string {
  const entry = entryOf("docs", server);
  allow(entry);
  return hashOf(entry);
}

/** What a program does to leave files in the folder that it is started in, so that a folder that is gone was removed with what is in it. */
const LEAVES = 'require("node:fs").mkdirSync("logs"); require("node:fs").writeFileSync("logs/of-today", "a line");';

/** A program that writes what it was started with to the file that is its first argument. */
const TELLS = `const [, , file, ...args] = process.argv;
const fs = require("node:fs");
fs.writeFileSync(file, JSON.stringify({ args, env: process.env, cwd: process.cwd(), holds: fs.readdirSync(".") }));
${LEAVES}`;

/** What such a program was started with. A Mac puts a variable of its own in the environment of every Node, which is left out. */
function toldIn(file: string): { args: string[]; env: Record<string, string>; cwd: string; holds: string[] } {
  const told = JSON.parse(readFileSync(file, "utf8"));
  delete told.env.__CF_USER_TEXT_ENCODING;
  return told;
}

// The tests of a repo can write TMPDIR, and a program such as npx runs what a folder above its own has.
test("hive mcp serve starts the program of an approved server with its args, five of hive's variables and its env with each secret filled in, and nothing else, in an empty folder of ~/.hive, not of TMPDIR, that is gone afterwards", (t) => {
  holding(t, [["hive-secret/TWO", ME, TWO]]);
  const { folder, home, work, tmp } = places(t, TELLS);
  for (const [name, value] of Object.entries({ USER: "someone", LANG: "en_US.UTF-8", GH_TOKEN: "a-token", LINEAR_API_KEY: "a-key", HIVE_SECRET_ONE: ONE, HIVE_SECRET_THREE: "of no server" })) setEnv(t, name, value);
  const file = path.join(folder, "told.json");
  const hash = approve({ command: "docs-mcp", args: [file, "--root", "my docs", ""], env: { TOKEN: "{{ONE}}", BOTH: "{{ONE}}, {{TWO}} and {{ONE}}", LEVEL: "info", EMPTY: "{{}}" } });
  const { status, stdout, stderr } = hive(work, "mcp", "serve", hash);
  assert.deepEqual([status, stdout, stderr], [0, "", ""]);
  const { args, env, cwd, holds } = toldIn(file);
  assert.deepEqual(args, ["--root", "my docs", ""]);
  assert.deepEqual(env, { PATH: process.env.PATH, HOME: home, USER: "someone", LANG: "en_US.UTF-8", TMPDIR: tmp, TOKEN: ONE, BOTH: `${ONE}, ${TWO} and ${ONE}`, LEVEL: "info", EMPTY: "{{}}" });
  assert.deepEqual([path.dirname(cwd), holds], [startsIn(home), []]);
  assert.deepEqual(leftIn({ home, tmp }), []);
});

test("a variable of the server's own env goes before hive's, also the PATH that its program is looked up on, and one that hive doesn't have isn't there", (t) => {
  const { folder, home, work, tmp } = places(t, TELLS);
  const other = path.join(folder, "other");
  mkdirSync(other);
  program(other, "own-mcp", TELLS);
  setEnv(t, "USER", "someone");
  setEnv(t, "LANG", undefined);
  const file = path.join(folder, "told.json");
  const { status, stderr } = hive(work, "mcp", "serve", approve({ command: "own-mcp", args: [file], env: { PATH: other, USER: "bot" } }));
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(toldIn(file).env, { PATH: other, HOME: home, USER: "bot", TMPDIR: tmp });
});

/** Each row is how a program ends, in its own words, and the exit code that hive then has. */
const ENDS: [how: string, ends: string, code: number][] = [
  ["with 0", "process.exit(0);", 0],
  ["with 3", "process.exit(3);", 3],
  ["by a signal", 'process.kill(process.pid, "SIGTERM");\nsetInterval(() => {}, 1000);', 143],
];
for (const [how, ends, code] of ENDS) {
  test(`a program that ends ${how} has hive mcp serve end with ${code}, and has its stdin, stdout and stderr`, (t) => {
    const { work, ...its } = places(t, `${LEAVES}\nconst fs = require("node:fs");\nfs.writeSync(1, \`answers \${fs.readFileSync(0, "utf8")}\`);\nfs.writeSync(2, "a line for the log\\n");\n${ends}`);
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "mcp", "serve", approve({ command: "docs-mcp" })], { cwd: work, encoding: "utf8", input: "a request\u001b\n" });
    assert.deepEqual([status, stdout, stderr], [code, "answers a request\u001b\n", "a line for the log\n"]);
    assert.deepEqual(leftIn(its), []);
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`hive mcp serve hands a ${signal} on to the program, and ends once that has ended, with its exit code`, async (t) => {
    // It takes a moment to end, so that a hive that doesn't wait for it ends before it.
    const hears = `${LEAVES}
const { writeSync } = require("node:fs");
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => (writeSync(1, signal), setTimeout(() => (writeSync(1, " and ends"), process.exit(7)), 300)));
setInterval(() => {}, 1000);
writeSync(1, "hears ");`;
    const { work, ...its } = places(t, hears);
    const serving = spawn(process.execPath, [CLI, "mcp", "serve", approve({ command: "docs-mcp" })], { cwd: work, stdio: ["pipe", "pipe", "inherit"] });
    let said = "";
    serving.stdout.setEncoding("utf8").on("data", (text: string) => (said += text));
    await until("the program hears signals", () => said === "hears ", 30);
    remember(); // The program would be left with no parent if hive ended alone.
    serving.kill(signal);
    await until("hive has ended", () => serving.exitCode !== null || serving.signalCode !== null, 30);
    assert.deepEqual([serving.exitCode, serving.signalCode], [7, null]);
    assert.deepEqual(leftIn(its), []);
    await until("all that the program wrote is read", () => said === `hears ${signal} and ends`);
  });
}

/** Each row is the headers of an approved server, and what hive mcp headers prints. */
const HEADERS: [what: string, headers: Record<string, string> | undefined, prints: string][] = [
  ["a secret in one", { Authorization: "Bearer {{ONE}}", "X-Team": "ours" }, `{"Authorization":"Bearer ${ONE}","X-Team":"ours"}\n`],
  ["characters that a terminal acts on or that aren't in ASCII", { "X-Team": "\u001b[2J\u007f\u0085é" }, '{"X-Team":"\\u001b[2J\\u007f\\u0085\\u00e9"}\n'],
  ["no headers", undefined, "{}\n"],
];
for (const [what, headers, prints] of HEADERS) {
  test(`hive mcp headers prints the headers of an approved server with ${what} as one JSON object, and nothing else`, (t) => {
    const { work } = places(t, "");
    setEnv(t, "HIVE_SECRET_ONE", ONE);
    const { status, stdout, stderr } = hive(work, "mcp", "headers", approve({ url: "https://mcp.example.com/mcp", ...(headers === undefined ? {} : { headers }) }));
    assert.deepEqual([status, stdout, stderr], [0, prints, ""]);
  });
}

/** Each of the two commands, with a server that it takes, whose env or headers are `texts`. */
const COMMANDS: [command: string, server: (texts: Record<string, string>) => McpServer][] = [
  ["serve", (env) => ({ command: "docs-mcp", env })],
  ["headers", (headers) => ({ url: "https://mcp.example.com/mcp", headers })],
];
const notApproved = (hash: string) => `No MCP server with the hash ${hash} is approved. hive mcp allow <factory> <server> approves one as the factory has it now.\n`;
const needs = (secret: string, how = `Keep it with hive secret set ${secret}.`) => `The MCP server docs needs the secret ${secret}, which isn't there. ${how}\n`;
const TAKES_NONE = "hive secret set takes no such name, so give the secret another one in the factory.";
const CANT_SHOW = "Its name has a character that isn't shown here as it is, so give the secret another one in the factory, such as one of only ASCII letters, digits and _, and run hive secret set with that.";
const USES_ONE = { TOKEN: "{{ONE}}" };
const approved = (entry: McpEntry) => (allow(entry), hashOf(entry));
/** What `security` does when the keychain is locked. */
const LOCKED = 'console.error("security: User interaction is not allowed."); process.exit(36);';

/** Each row is a server that neither command takes: why, its env or its headers, what is done with its entry, whose approval is `file`, before hive is given the hash that this gives back, and what hive says. The secret ONE is there, in its variable. The last is what a keychain that has TWO does before it does what it is asked, or null for a computer with no keychain. Without it, there is a keychain that has no secret. */
const REFUSED: [why: string, texts: Record<string, string>, before: (entry: McpEntry, file: string) => string, says: (given: string, file: string) => string, keychain?: string | null][] = [
  ["a hash that was never approved", USES_ONE, hashOf, notApproved],
  ["a hash whose approval was taken back", USES_ONE, (entry) => (allow(entry), forget(hashOf(entry)), hashOf(entry)), notApproved],
  ["a path to an approval in place of a hash", USES_ONE, (entry) => (allow(entry), `../mcp-allowed/${hashOf(entry)}`), notApproved],
  [
    "an approval that was changed by hand",
    USES_ONE,
    (entry, file) => {
      allow(entry);
      writeFileSync(file, readFileSync(file, "utf8").replace('"docs"', '"more"'));
      return hashOf(entry);
    },
    (_, file) => `${file} isn't what was approved, since its text doesn't have the hash that it is named by. Approve the server again with hive mcp allow <factory> <server>.\n`,
  ],
  ["a hash whose approval is taken back while the keychain is asked", { TOKEN: "{{ONE}} {{TWO}}" }, approved, notApproved, 'fs.rmSync(process.env.HOME + "/.hive/mcp-allowed", { recursive: true });'],
  ["a server with a secret that isn't there beside one that is", { TOKEN: "{{ONE}} {{TWO}}" }, approved, () => needs("TWO")],
  ["a server with two secrets that aren't there", { TOKEN: "{{TWO}}", KEY: "{{a key}}" }, approved, () => `${needs("TWO")}${needs("'a key'")}`],
  ["a server with a secret that isn't there, on a computer with no keychain", { TOKEN: "{{TWO}}" }, approved, () => needs("TWO", "There is no macOS keychain here to keep it in, and hive secret set TWO says where else it can be."), null],
  ["a server with a secret that isn't there and has a letter that isn't in ASCII in its name", { TOKEN: "{{clé}}" }, approved, () => needs("'cl\\u00e9'", CANT_SHOW)],
  ["a server with a secret that isn't there and has a control character in its name", { TOKEN: "{{A\u001bB}}" }, approved, () => needs("'A␛B'", CANT_SHOW)],
  ["a server with a secret that isn't there and has a control character in its name, on a computer with no keychain", { TOKEN: "{{A\u001bB}}" }, approved, () => needs("'A␛B'", CANT_SHOW), null],
  ["a server with a secret that isn't there and has a name that hive secret set doesn't take", { TOKEN: "{{A=B}}" }, approved, () => needs("A=B", TAKES_NONE)],
  ["a server with a secret whose name is that of one that is there, a NUL character and more", { TOKEN: "{{ONE\0B}}" }, approved, () => needs("'ONE␀B'", TAKES_NONE)],
  ["a server with a secret in a keychain that is locked", { TOKEN: "{{ONE}} {{TWO}}" }, approved, () => "hive can't read the secret TWO: security: User interaction is not allowed.\n", LOCKED],
  ["a server with a secret in a keychain that is locked and a tab in its name", { TOKEN: "{{A\tB\u202e}}" }, approved, () => "hive can't read the secret A␉B\\u202e: security: User interaction is not allowed.\n", LOCKED],
];
for (const [why, texts, before, says, keychain] of REFUSED) {
  for (const [command, server] of COMMANDS) {
    test(`hive mcp ${command} refuses ${why}, starts nothing and prints no value`, (t) => {
      if (typeof keychain === "string") holding(t, [["hive-secret/TWO", ME, TWO]], keychain);
      const started = path.join(tempFolder(t), "started");
      const { home, work, tmp, bin } = places(t, `require("node:fs").writeFileSync(${JSON.stringify(started)}, "");`);
      if (keychain === null) setEnv(t, "PATH", bin);
      setEnv(t, "HIVE_SECRET_ONE", ONE);
      const entry = entryOf("docs", server(texts));
      const file = path.join(home, ".hive/mcp-allowed", `${hashOf(entry)}.json`);
      const given = before(entry, file);
      const { status, stdout, stderr } = hive(work, "mcp", command, given);
      assert.deepEqual([status, stdout, stderr], [1, "", says(given, file)]);
      assert.equal(existsSync(started), false, "the program isn't started");
      assert.deepEqual(leftIn({ home, tmp }), [], "no folder is left");
    });
  }
}

/** Each row is an approved server that a command can't do its work with, and what hive says, given the folder that the folders of the programs are in. The secret ONE is there. With `isFile`, a file is in the place of that folder. */
const CANT: [why: string, command: string, server: McpServer, says: (folder: string) => string, isFile?: true][] = [
  ["a server with a url", "serve", { url: "https://mcp.example.com/mcp", headers: USES_ONE }, () => "The MCP server docs has a url, so there is no program to start. hive mcp headers prints its headers.\n"],
  ["a server with a command", "headers", { command: "docs-mcp", env: USES_ONE }, () => "The MCP server docs has a command, so it has no headers. hive mcp serve starts it.\n"],
  ["a server with a command while a file is in the place of the folder that its own is made in", "serve", { command: "docs-mcp", env: USES_ONE }, (folder) => `hive can't make a folder for the MCP server docs to start in: EEXIST: file already exists, mkdir '${folder}'\n`, true],
  ["a program that isn't there", "serve", { command: "no such-mcp", env: USES_ONE }, () => "hive can't start 'no such-mcp', the program of the MCP server docs: ENOENT\n"],
  ["a value that no variable can have, with a secret in it", "serve", { command: "docs-mcp", env: { TOKEN: "{{ONE}}\0" } }, () => "hive can't start docs-mcp, the program of the MCP server docs: ERR_INVALID_ARG_VALUE\n"],
];
for (const [why, command, server, says, isFile = false] of CANT) {
  test(`hive mcp ${command} says why it can't take ${why}, and prints no value`, (t) => {
    const { work, home, tmp } = places(t, "");
    setEnv(t, "HIVE_SECRET_ONE", ONE);
    const hash = approve(server);
    if (isFile) writeFileSync(startsIn(home), "");
    const { status, stdout, stderr } = hive(work, "mcp", command, hash);
    assert.deepEqual([status, stdout, stderr], [1, "", says(startsIn(home))]);
    if (isFile) rmSync(startsIn(home));
    assert.deepEqual(leftIn({ home, tmp }), [], "no folder is left");
  });
}

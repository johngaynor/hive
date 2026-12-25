// Starts hive: none
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { ENDED, LABEL, besideOf, chatsOf, claudeWith, nameOf } from "../../herdr/mods/hive/chats.js";
import { idleOf, processes } from "../../herdr/mods/hive/idle.ts";
import { quoted } from "../../src/plain.ts";
import { until } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";
import "../leftovers.ts";
import { putMacAwk } from "../mac-awk.ts";

/** A terminal as Herdr lists it. */
const terminal = (address: string, more: object = {}) => ({ address, state: "live", title: "Claude Code", created_ms: 1, labels: { [LABEL]: "/code/api" }, ...more });
const addresses = (terminals: object[]) => chatsOf(terminals, "/code/api").map(({ address }: { address: string }) => address);

test("a space has the running chats of its folder, the oldest first", () => {
  assert.deepEqual(addresses([terminal("t3", { created_ms: 3 }), terminal("t2", { created_ms: 2 })]), ["t2", "t3"]);
});

const OTHERS: [what: string, more: object][] = [
  ["of another folder", { labels: { [LABEL]: "/code/web" } }],
  ["that is no chat", { labels: {} }],
  ["that has no labels", { labels: undefined }],
  ["that has ended", { state: "finished" }],
  ["in which Claude Code has ended", { title: ENDED }],
  ["on another computer", { address: "mini/t1" }],
];
for (const [what, more] of OTHERS) {
  test(`a terminal ${what} isn't a chat of the space`, () => {
    assert.deepEqual(addresses([terminal("t1", more), terminal("t2")]), ["t2"]);
  });
}

const NAMES: [title: string | undefined, name: string][] = [
  [undefined, "New chat"],
  ["", "New chat"],
  ["✳ Claude Code", "New chat"],
  ["✳ Export orders as CSV", "Export orders as CSV"],
  ["⠂ Which cards need me", "Which cards need me"],
  ["(draft) Plan", "(draft) Plan"],
];
for (const [title, name] of NAMES) {
  test(`a chat with the title ${JSON.stringify(title)} is called ${name}`, () => {
    assert.equal(nameOf({ title }), name);
  });
}

test("closing a chat shows the one to its right, or else to its left, or none", () => {
  const [a, b, c] = ["t1", "t2", "t3"].map((address) => terminal(address));
  assert.equal(besideOf([a, b, c], b!), c);
  assert.equal(besideOf([a, b, c], c!), b);
  assert.equal(besideOf([a], a!), undefined);
});

const HOLDS = '[ "$*" = "find-generic-password -s hive-linear -w" ] && echo lin_api_keychain';
/** A keychain that also holds the key that hive's agents are billed to. */
const HOLDS_BOTH = 'case "$*" in *hive-linear*) echo lin_api_keychain;; *hive-anthropic*) echo sk-ant-keychain;; esac';

/** What a shell would change, if it read the prompt as part of a command. */
const AWKWARD = `Say "yes" or 'no'.\n\n- It's $HOME, \`hive run\`, $(hive run) and C:\\new * ; exit`;
const OWN = readFileSync(path.join(import.meta.dirname, "../../src/agent/chat-prompt.md"), "utf8").trimEnd();

/** What has Claude Code run on another account than the one it is signed in to, as an environment has it, and as your shell's profile sets it, with another folder, which is the one that counts. */
const SIGNED_IN = { CLAUDE_CONFIG_DIR: "/before-the-profile", CLAUDE_CODE_OAUTH_TOKEN: "a-token", ANTHROPIC_AUTH_TOKEN: "a-token" };
const SIGNS_IN = Object.entries({ ...SIGNED_IN, CLAUDE_CONFIG_DIR: "/own" }).map(([name, value]) => `export ${name}=${value}`).join("\n");
/** What a chat on an account hands down, as when Herdr was opened from one. */
const HANDED_DOWN = 'export CLAUDE_CONFIG_DIR="$HOME/.hive/accounts/first" HIVE_OWN_CLAUDE_CONFIG_DIR=/own';

/** Each row is a chat that starts: the variables in its environment, what your shell's profile says, the keychain's `security` if there is one, the key that Claude Code gets, whether the keychain is asked, what the file with hive's prompt holds, if there is one, the line about its space that it is given, if any, its first message, if any, and the name of the folder of the account that it is given, if any. That a chat has no HIVE_SECRET_my-token shows something only where /bin/sh is bash, as on a Mac: dash, which it often is on Linux, hands on no variable with such a name to begin with. */
const STARTS: [what: string, env: Record<string, string>, profile: string, security: string | null, key: string, asked: boolean, prompt: string | null, about?: string, first?: string, account?: string][] = [
  ["has the key that the keychain holds", {}, "", HOLDS, "lin_api_keychain", true, null],
  ["keeps a key that is in its environment", { LINEAR_API_KEY: "lin_api_env" }, "", HOLDS, "lin_api_env", false, null],
  ["keeps a key that your shell's profile sets", {}, "export LINEAR_API_KEY=lin_api_profile", HOLDS, "lin_api_profile", false, null],
  ["has no key when the keychain holds none", {}, "", "echo 'security: no such item' >&2; exit 44", "unset", true, null],
  ["has no key when there is no keychain", {}, "", null, "unset", false, null],
  ["has hive's prompt, just as its file has it", {}, "", null, "unset", false, AWKWARD],
  ["has the prompt that is in the repo", {}, "", null, "unset", false, OWN],
  ["has no prompt from hive when its file is empty", {}, "", null, "unset", false, ""],
  ["has the line about its space after the file's prompt, just as it was given", {}, "", null, "unset", false, OWN, AWKWARD],
  ["has the line about its space as its whole prompt when the file is empty", {}, "", null, "unset", false, "", AWKWARD],
  ["has its first message, just as it was given, as Claude Code's first", {}, "", null, "unset", false, null, undefined, AWKWARD],
  ["has its first message after the prompt and the line about its space", {}, "", null, "unset", false, OWN, AWKWARD, AWKWARD],
  ["has no Telegram token, though its environment and your shell's profile set one", { HIVE_TELEGRAM_TOKEN: "123:from-the-environment" }, "export HIVE_TELEGRAM_TOKEN=123:from-the-profile", null, "unset", false, null],
  ["has no secret for agents, though its environment sets two, one with a name that a shell can't set, and your shell's profile another", { HIVE_SECRET_MADE_UP: "from-the-environment", "HIVE_SECRET_my-token": "from-the-environment" }, "export HIVE_SECRET_OTHER='from the profile'", null, "unset", false, AWKWARD, undefined, AWKWARD],
  ["stays on your own sign-in, also when the keychain holds the key that hive's agents are billed to", {}, "", HOLDS_BOTH, "lin_api_keychain", true, null],
  ["with no account given keeps the sign-in that your shell's profile sets", {}, SIGNS_IN, null, "unset", false, null],
  ["runs on the account it is given, whatever sign-in its environment and your shell's profile set", SIGNED_IN, SIGNS_IN, null, "unset", false, null, undefined, undefined, "second"],
  ["runs on the account it is given, and still hands on your own folder, when it starts from a chat on another account", {}, HANDED_DOWN, null, "unset", false, null, undefined, undefined, "second"],
  ["runs on the account it is given, by a path that a shell would change, beside its prompt and its first message", {}, "", null, "unset", false, OWN, AWKWARD, AWKWARD, `Jo's "new" $HOME`],
];
/** The session of a chat whose folder is `folder`, as claudeWith takes it. With no `again`, the script that brings the chat back is one that isn't there. */
const sessionIn = (folder: string, again = "/no-panel/chat-again.ts") => ({ id: ID, folder, againFile: again, resumes: false });
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

/** A home for one chat, by a path that a shell would change, with what your shell's profile says there, the keychain's `security` if there is one, the awk of putMacAwk, and a `claude` that notes what it gets, and the folder that it is in. */
function homeOf(t: TestContext, profile = "", security: string | null = null): string {
  const home = mkdtempSync(path.join(tmpdir(), `hive-Jo's "new" $HOME-`));
  t.after(() => rmSync(home, { recursive: true }));
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  const fake = (name: string, script: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  // Of a token or a key it notes only the name, when it is set, since the shell's own files may set a real one, and a failed test prints what was noted.
  const kept = ["HIVE_TELEGRAM_TOKEN", "ANTHROPIC_API_KEY", "HIVE_CHAT_ACCOUNT", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN", "HIVE_SECRET_MADE_UP", "HIVE_SECRET_my-token", "HIVE_SECRET_OTHER"].join(" ");
  fake("claude", `printf '%s\\0' "\${LINEAR_API_KEY-unset}" "\${HIVE_CHAT-unset}" "$@" > "$HOME/claude"; { for name in ${kept}; do ! /usr/bin/printenv "$name" > /dev/null || printf '%s ' "$name"; done; printf '%s' "\${CLAUDE_CONFIG_DIR-unset} \${HIVE_OWN_CLAUDE_CONFIG_DIR-unset}"; } > "$HOME/kept"; pwd -P > "$HOME/folder"`);
  fake("sleep", ""); // So that no chat waits for the second that the terminal outlives Claude.
  putMacAwk(bin);
  if (security !== null) fake("security", `echo asked > "$HOME/asked"\n${security}`);
  // A login shell on macOS puts the system's folders first, and the real keychain with them.
  writeFileSync(path.join(home, ".profile"), `PATH=${quoted(bin)}\n${profile}\n`);
  return home;
}
/** Runs the command of a chat in the home that homeOf made, until it ends. Gives the key, the HIVE_CHAT and the arguments that `claude` got, as `got`, or null when none started, all that the terminal shows, the pid of the terminal's program, and the exit code or the signal that this ended with. */
async function runChat(home: string, [command, ...args]: string[], env: Record<string, string> = {}): Promise<{ got: string[] | null; output: string; pid: number; ended: number | NodeJS.Signals }> {
  const notes = path.join(home, "claude");
  rmSync(notes, { force: true });
  // Detached, since an interactive sh takes over the terminal that the tests run in.
  const chat = spawn(command!, args, { cwd: home, env: { HOME: home, PATH: path.join(home, "bin"), SHELL: "/bin/sh", ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let output = "";
  for (const stream of [chat.stdout, chat.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (output += text));
  const [code, signal] = await once(chat, "close");
  return { got: existsSync(notes) ? readFileSync(notes, "utf8").split("\0").slice(0, -1) : null, output, pid: chat.pid!, ended: code ?? signal };
}
for (const [what, env, profile, security, key, asked, prompt, about, first, account] of STARTS) {
  test(`a chat ${what}`, async (t) => {
    const home = homeOf(t, profile, security);
    const file = path.join(home, `Jo's "new" $HOME chat.md`);
    const folder = account === undefined ? null : path.join(home, ".hive/accounts", account);
    const command = claudeWith(file, about, first, folder, sessionIn(home));
    if (folder !== null) assert.deepEqual(command.flatMap((arg, i) => (arg.includes(folder) ? [i] : [])), [command.length - 1], "the folder is an argument of its own, and in no command");
    if (prompt !== null) writeFileSync(file, prompt === "" ? "" : `${prompt}\n`); // Only now, since a chat has the file as it is when it starts.
    const { got, output } = await runChat(home, command, env);

    const whole = [prompt, about].filter(Boolean).join("\n\n");
    const added = whole ? [`--append-system-prompt=${whole}`] : [];
    assert.deepEqual(got, [key, "1", "--permission-mode=auto", `--session-id=${ID}`, ...added, ...(first ? [first] : [])]);
    const own = profile === SIGNS_IN || profile === HANDED_DOWN;
    const signIn = folder !== null ? `${folder} ${own ? "/own" : "unset"}` : own ? "CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN /own unset" : "unset unset";
    assert.equal(readFileSync(path.join(home, "kept"), "utf8"), signIn, "no chat gets the Telegram token, an ANTHROPIC_API_KEY or a secret for agents, and one on an account's folder gets no token either, and hands your own CLAUDE_CONFIG_DIR on to hive under another name");
    assert.equal(existsSync(path.join(home, "asked")), asked);
    assert.ok(output.includes(ENDED));
    assert.doesNotMatch(output, /lin_api|security/); // It can have other lines, such as that sh has no terminal.
    assert.doesNotMatch(output, /7577/, "a terminal that gives no token is told nothing");
  });
}

test("no chat starts when awk fails, since that lists the secrets for agents that a chat isn't to get", async (t) => {
  const home = homeOf(t, "export HIVE_SECRET_OTHER='from the profile'");
  writeFileSync(path.join(home, "bin/awk"), "#!/bin/sh\nexit 2\n");
  const { got, output } = await runChat(home, claudeWith(path.join(home, "chat.md"), "", "", null, sessionIn(home)));
  assert.equal(got, null);
  assert.ok(output.includes(ENDED));
});

/** What a chat's terminal is told, over OSC 7577, of how to bring the chat back: all of it, its `pid`, its `time`, the `argv` of the command, the `body` that is signed, and the `mac` that signs it. Fails unless it is told so once. */
function reportIn(output: string) {
  const all = [...output.matchAll(/\x1b\]7577;(pid=(\d+):time=(\d+):argv=([^:\x1b]*)):mac=([^\x1b]*)\x1b\\/g)];
  assert.equal(all.length, 1, JSON.stringify(output));
  const [whole, body, pid, time, argv, mac] = all[0] as unknown as string[];
  return { whole: whole!, body: body!, pid: Number(pid), time: Number(time), argv: argv!.split(",").map((item) => Buffer.from(item, "base64").toString("utf8")), mac };
}
const signed = (body: string, token: string) => createHash("sha256").update(`${body}:${token}`).digest("hex");
const PANEL = path.join(import.meta.dirname, "../../herdr/mods/hive");

/**
 * A chat in the folder of the hive space acme, which has no repo, that ran in a
 * terminal of Herdr's and told it how to bring the chat back. It has a long
 * prompt, line about its space and first message, and runs on the account whose
 * folder is `account`, if any. The panel is linked into Herdr's folder, as `just
 * herdr` links it, and `node` is only where your shell's profile says. With
 * `cards`, the panel has only the script that brings the chat back, beside a
 * stand-in for cards.ts that runs that.
 *
 * `again` runs the command that Herdr was told, as Herdr does after a restart of
 * the computer: by way of your login shell, from another folder, with a new
 * token and none of the chat's environment.
 */
async function toldChat(t: TestContext, account: string | null, cards: string | null = null) {
  const home = homeOf(t, 'PATH="$PATH:/usr/bin:/bin"', HOLDS); // It has the system's folders, so the keychain there is always a stand-in.
  writeFileSync(path.join(home, "bin/node"), `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
  const panel = path.join(home, "herdr/mods/hive");
  mkdirSync(cards === null ? path.dirname(panel) : panel, { recursive: true });
  if (cards === null) symlinkSync(PANEL, panel);
  else {
    symlinkSync(path.join(PANEL, "chat-again.ts"), path.join(panel, "chat-again.ts"));
    writeFileSync(path.join(panel, "cards.ts"), cards);
  }
  const folder = path.join(home, ".hive/spaces/acme");
  mkdirSync(folder, { recursive: true });
  const accountFolder = account === null ? null : path.join(home, ".hive/accounts", account);
  if (accountFolder !== null) mkdirSync(accountFolder, { recursive: true });
  const file = path.join(home, "chat.md");
  const long = AWKWARD.repeat(50);
  writeFileSync(file, `${long}\n`);

  const started = await runChat(home, claudeWith(file, long, long, accountFolder, sessionIn(folder, path.join(panel, "chat-again.ts"))), { OSC7577_TOKEN: "the first token" });
  const report = reportIn(started.output);
  const again = (token: string) => runChat(home, ["/bin/sh", "-lc", 'exec "$@"', "sh", ...report.argv], { PATH: "/usr/bin:/bin", OSC7577_TOKEN: token });
  return { home, panel, folder, accountFolder, long, started, report, again };
}

/** Each row is the account's folder that a chat runs on, if any, by its name. */
const COMES_BACK: [what: string, account: string | null][] = [
  ["on your own sign-in", null],
  ["on an account", `Jo's "new" $HOME`],
];
for (const [what, account] of COMES_BACK) {
  test(`a chat ${what} tells its terminal a command that goes on with its session, in its folder, told of its space as it is by then, and that tells the terminal the same again`, async (t) => {
    const before = Math.floor(Date.now() / 1000);
    const { home, panel, folder, accountFolder, long, started, report, again } = await toldChat(t, account);
    assert.deepEqual(started.got, ["lin_api_keychain", "1", "--permission-mode=auto", `--session-id=${ID}`, `--append-system-prompt=${long}\n\n${long}`, long]);
    assert.equal(report.pid, started.pid, "it is of the terminal's own program");
    assert.ok(report.time >= before && report.time <= Date.now() / 1000, `${report.time} is when it ran`);
    assert.equal(report.mac, signed(report.body, "the first token"));
    assert.ok(Buffer.byteLength(report.whole) < 2048, `${Buffer.byteLength(report.whole)} bytes, and a terminal need not take more than 2048`);
    assert.ok(!started.output.includes("the first token"), "the token shows nowhere");

    const { about } = JSON.parse(spawnSync(process.execPath, [path.join(panel, "cards.ts"), folder], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" } }).stdout);
    assert.match(about, /^This chat is in the folder of the hive space acme, /);
    const back = await again("the second token");
    assert.deepEqual(back.got, ["lin_api_keychain", "1", "--permission-mode=auto", `--resume=${ID}`, `--append-system-prompt=${OWN}\n\n${about}`], "with no first message");
    assert.equal(readFileSync(path.join(home, "folder"), "utf8").trim(), realpathSync(folder));
    assert.equal(readFileSync(path.join(home, "kept"), "utf8"), `${accountFolder ?? "unset"} unset`);
    const next = reportIn(back.output);
    assert.deepEqual([next.argv, next.pid, next.mac], [report.argv, back.pid, signed(next.body, "the second token")]);
  });
}

/** Each row is how cards.ts ends while a chat is brought back, when that gives no line about the chat's space, and what a stand-in for it runs to end so. */
const UNREAD: [what: string, cards: string][] = [
  ["fails, whatever it printed", 'console.log(JSON.stringify({ about: "It failed." }));\nprocess.exitCode = 1;\n'],
  ["prints what isn't JSON", 'console.log("{");\n'],
  ["says that the folder is no space's", "console.log(JSON.stringify({ about: null }));\n"],
  ["never ends", "setInterval(() => {}, 1000);\n"],
];
for (const [what, cards] of UNREAD) {
  test(`a chat that is brought back when cards.ts ${what} goes on all the same, and is told nothing of its space`, { timeout: 120_000 }, async (t) => {
    const chat = await toldChat(t, null, cards);
    const { got } = await chat.again("the second token");
    assert.deepEqual(got, ["lin_api_keychain", "1", "--permission-mode=auto", `--resume=${ID}`, `--append-system-prompt=${OWN}`]);
  });
}

test("a chat whose folder goes right after hive looked at it starts no Claude Code in another folder", async (t) => {
  const { home, panel, folder } = await toldChat(t, null);
  const { stdout } = spawnSync(process.execPath, [path.join(panel, "chat-again.ts"), ID, folder], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" } });
  assert.match(stdout, /claude --permission-mode=auto /);
  rmSync(folder, { recursive: true });
  assert.equal((await runChat(home, ["/bin/sh", "-c", stdout])).got, null);
});

type Told = { panel: string; folder: string; accountFolder: string | null };
const itsFolder = ({ folder }: Told) => folder;
const itsAccounts = ({ accountFolder }: Told) => accountFolder!;
const nothing = () => {};
const aFile = (at: string) => writeFileSync(at, "");
const aFolder = (mode: number) => (at: string) => mkdirSync(at, { mode });
/** Each row is what a chat that is brought back needs, what is in the place of that by then, and what the terminal then says, before the path of it. */
const GONE: [what: string, of: (chat: Told) => string, inPlace: (at: string) => void, says: string][] = [
  ["its folder is gone", itsFolder, nothing, "This chat can't go on: its folder is gone: "],
  ["its folder is a file by now", itsFolder, aFile, "This chat can't go on: its folder is no folder any more: "],
  ["its folder can't be read", itsFolder, aFolder(0o000), "This chat can't go on: its folder can't be read, with EACCES: "],
  ["its folder can be listed, and nothing in it opened", itsFolder, aFolder(0o600), "This chat can't go on: its folder can't be read, with EACCES: "],
  ["the folder of its account is gone", itsAccounts, nothing, "This chat can't go on: the folder of its account is gone: "],
  ["the folder of its account is a file by now", itsAccounts, aFile, "This chat can't go on: the folder of its account is no folder any more: "],
  ["the folder of its account can't be read", itsAccounts, aFolder(0o000), "This chat can't go on: the folder of its account can't be read, with EACCES: "],
  ["the folder of its account can be listed, and nothing in it opened", itsAccounts, aFolder(0o600), "This chat can't go on: the folder of its account can't be read, with EACCES: "],
  ["the panel's script that brings it back is gone", ({ panel }) => panel, nothing, "Cannot find module '"],
];
for (const [what, of, inPlace, says] of GONE) {
  test(`a chat that is brought back when ${what} starts no Claude Code, says why, and ends as one that you ended`, async (t) => {
    const chat = await toldChat(t, "se\u001b[2Jcond\nline");
    const at = of(chat);
    renameSync(at, path.join(chat.home, "gone")); // Which moves the link to the panel, and not the panel.
    inPlace(at);
    try {
      const { got, output, ended } = await chat.again("the second token");
      assert.deepEqual([got, ended], [null, 0]);
      assert.ok(output.includes(`${says}${at.replace("\u001b", "␛").replace("\n", "␊")}`), JSON.stringify(output));
      assert.doesNotMatch(output, says.startsWith("This") ? /^ +at /m : /This chat/, "no stack trace for what hive tells itself");
      assert.ok(output.includes(ENDED));
    } finally {
      if (existsSync(at)) chmodSync(at, 0o700); // So that the test's folder can be removed.
    }
  });
}

/** Each row is how Claude Code ends in a chat, as its stand-in does, and how the terminal's program then ends: with 0, which is final for Herdr, or of a signal, which has Herdr bring the chat back. */
const ENDS: [what: string, claude: string, ended: number | string][] = [
  ["as with /exit", "exit 0", 0],
  ["with an error, as for a conversation that it doesn't have,", "exit 1", 0],
  ["by a kill -9", "kill -KILL $$", 0],
  ["with 129, as it does at a SIGHUP,", "exit 129", "SIGHUP"],
  ["by a SIGHUP itself", "kill -HUP $$", "SIGHUP"],
  ["with 143, as it does at a SIGTERM,", "exit 143", "SIGHUP"],
  ["by a SIGTERM itself", "kill -TERM $$", "SIGHUP"],
];
for (const [what, claude, ended] of ENDS) {
  test(`a chat in which Claude Code ends ${what} ${ended === 0 ? "ends for good" : "is left to Herdr as lost"}`, async (t) => {
    const home = homeOf(t);
    writeFileSync(path.join(home, "bin/claude"), `#!/bin/sh\n${claude}\n`, { mode: 0o755 });
    const chat = await runChat(home, claudeWith(path.join(home, "chat.md"), "", "", null, sessionIn(home)));
    assert.equal(chat.ended, ended);
    assert.equal(chat.output.includes(ENDED), ended === 0, "only one that ends for good is said to have ended");
  });
}

test("a shell at its prompt that Claude Code runs in a chat, as from the editor of your message, isn't taken for one that came back in the chat's place", async (t) => {
  const home = homeOf(t);
  writeFileSync(path.join(home, "bin/claude"), "#!/bin/sh\n/bin/sh\n", { mode: 0o755 });
  const [command, ...args] = claudeWith(path.join(home, "chat.md"), "", "", null, sessionIn(home));
  const chat = spawn(command!, args, { cwd: home, env: { HOME: home, PATH: path.join(home, "bin"), SHELL: "/bin/sh" }, stdio: ["pipe", "ignore", "ignore"], detached: true });
  t.after(() => chat.stdin.destroy()); // At which the shell ends, and the chat with it.
  const noted = path.join(home, "shell");
  chat.stdin.write('echo $$ > "$HOME/shell"\n');
  await until("the shell is at its prompt", () => existsSync(noted) && readFileSync(noted, "utf8").endsWith("\n"));
  const pid = Number(readFileSync(noted, "utf8"));
  const listed = processes();
  chat.stdin.end();
  assert.deepEqual(await once(chat, "close"), [0, null]);

  /** What ps would list with only the shell and as many of those above it as `above` in a terminal, since the tests have none, and with none of what the tests run in, which can be a chat too. */
  const inTerminal = (above: number) => {
    const lines: string[] = [];
    for (let at = pid; lines.length <= above && at !== process.pid; ) {
      const [, parent, command] = new RegExp(`^ *${at} +(\\d+) +\\S+ +(.+)$`, "m").exec(listed)!;
      lines.push(`${at} ${lines.length === above || Number(parent) === process.pid ? 1 : parent} ttys003 ${command}`);
      at = Number(parent);
    }
    return ["1 0 ?? /sbin/launchd", ...lines].join("\n");
  };
  assert.deepEqual(idleOf([pid], [], inTerminal(Infinity)).bare, []);
  assert.deepEqual(idleOf([pid], [], inTerminal(0)).bare, [pid], "but it is one when the chat isn't above it");
});

/** What a file in ~/.hive is when it can't be read. */
const A_FOLDER = { isFolder: true };
/** Each row is what ~/.hive/billing and ~/.hive/account have, each null when it isn't there, and what chat-account.ts then gives: the name of the folder in ~/.hive/accounts that a new chat runs on, null for claude's own sign-in, or why no chat may start. */
const CHOSEN: [what: string, billing: string | null | typeof A_FOLDER, account: string | null | typeof A_FOLDER, gives: string | null | RegExp][] = [
  ["with nothing set up", null, null, null],
  ["with nothing in ~/.hive/account", "subscription\n", "\n", null],
  ["with an account chosen", null, "second\n", "second"],
  ["with an account chosen, and Subscription mode too", "subscription\n", "second\n", "second"],
  ["in API mode with an account chosen", "api\n", "second\n", null],
  ["in API mode with a path in ~/.hive/account", "api\n", "../x\n", null],
  ["with an account whose folder is missing", null, "nope\n", /\.hive\/account names an account that has no folder here, ~\/\.hive\/accounts\/nope\. [^\n]*\n {2}CLAUDE_CONFIG_DIR=~\/\.hive\/accounts\/nope claude auth login\n$/],
  ["with a path in ~/.hive/account", null, "/tmp\n", /\.hive\/account has something other than the name of a folder in it/],
  ["with an account that can't be read", null, A_FOLDER, /can't be read from \/.*\.hive\/account: EISDIR/],
  ["with something else in ~/.hive/billing", "sk-ant-secret\n", "second\n", /\.hive\/billing has neither api nor subscription in it/],
  ["with ~/.hive/billing that can't be read", A_FOLDER, "second\n", /can't be read from \/.*\.hive\/billing: EISDIR/],
];
for (const [what, billing, account, gives] of CHOSEN) {
  test(`${what}, chat-account.ts ${gives === null ? "gives a new chat no folder" : typeof gives === "string" ? "gives a new chat that account's folder" : "says why no chat may start"}, and asks for no key`, (t) => {
    const home = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(home, { recursive: true }));
    mkdirSync(path.join(home, ".hive/accounts/second"), { recursive: true });
    for (const [name, has] of [["billing", billing], ["account", account]] as const) {
      const file = path.join(home, ".hive", name);
      if (typeof has === "string") writeFileSync(file, has);
      else if (has !== null) mkdirSync(file);
    }
    writeFileSync(path.join(home, "security"), '#!/bin/sh\necho asked > "$HOME/asked"\necho sk-ant-keychain\n', { mode: 0o755 });

    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/chat-account.ts")], { encoding: "utf8", env: { HOME: home, PATH: home } });
    if (gives instanceof RegExp) {
      assert.deepEqual([status, stdout], [1, ""]);
      assert.match(stderr, gives);
      assert.doesNotMatch(stderr, /^ +at |sk-ant/m, "no stack trace, and nothing of what a file holds");
    } else {
      assert.deepEqual([status, stderr], [0, ""]);
      assert.equal(JSON.parse(stdout), gives && path.join(home, ".hive/accounts", gives));
    }
    assert.equal(existsSync(path.join(home, "asked")), false, "the keychain isn't asked");
  });
}

const SPACE = "/Users/jo/.hive/spaces/acme";
const REPOS = [{ name: "api", folder: "/Users/jo/projects/api" }, { name: "web", folder: "/Users/jo/projects/shop-web" }];
const SEVERAL = `The space ${SPACE} has more than one repo, so hive can't tell which one this is for.`;
const SEVERAL_REPOS = `This chat is in the folder of the hive space acme, ${SPACE}. It has several repos, each here with its name and its main folder, where its code is:\n\n- api: /Users/jo/projects/api\n- web: /Users/jo/projects/shop-web`;
const ONE_REPO = `This chat is in the folder of the hive space acme, ${SPACE}. Its one repo is api, whose main folder is /Users/jo/projects/api: the code is there. \`hive\` commands that you run in the space's folder act on that repo.`;

/** Each row is how the read of `cards.ts` ends when Start a chat is pressed in the space's folder, and the line about the space that the chat is given. */
const PRESSES: [what: string, ends: object, about: string][] = [
  ["is told of its space's one repo", { code: 0, stdout: JSON.stringify({ repo: "/Users/jo/projects/api", label: null, cards: [], watch: null, start: null, space: SPACE, noRepo: null, about: ONE_REPO }), stderr: "" }, ONE_REPO],
  ["is told of each of its space's several repos", { code: 0, stdout: JSON.stringify({ repo: null, label: null, cards: [], watch: null, start: null, space: SPACE, noRepo: SEVERAL, repos: REPOS, about: SEVERAL_REPOS }), stderr: "" }, SEVERAL_REPOS],
  ["in a folder that is no space's is told nothing of it", { code: 0, stdout: JSON.stringify({ repo: null, label: null, cards: [], watch: null, start: null, space: null, noRepo: null, about: null }), stderr: "" }, ""],
  ["starts anyway when cards.ts fails", { code: 1, stdout: "", stderr: "Error: no node\n" }, ""],
  ["starts anyway when cards.ts gives what isn't JSON", { code: 0, stdout: "{", stderr: "" }, ""],
];
/** The page in the space's folder that Start a chat is on, and what presses that, or another button that starts a chat, with how the reads of `cards.ts` and of `chat-account.ts` end. */
async function startPage() {
  newWorld({ spaces: [{ id: "s1", name: "acme", active: true, folder: SPACE, tabs: [] }] });
  fakeHerdr();
  const { NoChat }: any = await import("../../herdr/mods/hive/chat.js");
  const page = new NoChat();
  const press = async (cards: object, account: object, on = page, button = "chat-start") => {
    const cx = context();
    world.asked = [];
    read(on.draw(THEME)).ids.get(button).click({}, cx);
    cx.open = false;
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/cards.ts", SPACE], { timeout: 10_000 }], ["node", ["/home/herdr/mods/hive/chat-account.ts"], { timeout: 10_000 }]]);
    for (const ends of [cards, account]) world.reads.shift()(ends);
    await Promise.all(cx.spawned);
  };
  return { page, press };
}
/** How `chat-account.ts` ends when a new chat runs on the account in `folder`, or on claude's own when that is null. */
const onAccount = (folder: string | null) => ({ code: 0, stdout: `${JSON.stringify(folder)}\n`, stderr: "" });
/** The id of the session of a chat that was started with the call `asked`, which has to be a UUID, as claude takes no other. */
function idIn([args]: string[][]): string {
  const [id, ...others] = args!.flatMap((arg) => /^--session-id=(.*)$/.exec(arg)?.[1] ?? []);
  assert.match(id ?? "none", /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(others, []);
  return id!;
}
/** The whole call that starts a chat on the account in `folder` with the session called `id`, so that nothing else, such as a variable for its environment, is given to it. Start a chat gives no first message. With `keep` false, Herdr isn't asked to keep it. */
const started = (about: string, folder: string | null, id: string, keep = true) => [[
  ...["run", "--bg", "--json", "--no-parent", "--cwd", SPACE, "--label", `${LABEL}=${SPACE}`, ...(keep ? ["--keep"] : []), "--"],
  ...claudeWith("/home/herdr/mods/hive/../../../src/agent/chat-prompt.md", about, "", folder, { id, folder: SPACE, againFile: "/home/herdr/mods/hive/chat-again.ts", resumes: false }),
]];

for (const [what, ends, about] of PRESSES) {
  test(`a chat that Start a chat starts ${what}`, async () => {
    const { page, press } = await startPage();
    await press(ends, onAccount(null));
    assert.deepEqual(world.hcs, [started(about, null, idIn(world.hcs[0]))]);
    assert.deepEqual(world.kept["hive-chats"], { [SPACE]: "t1" });
    assert.equal(page.starter.problem, null);
  });
}

/** Each row is how `hc -V` ends, and whether Herdr is then asked to keep the chat: only by a herdr-core that would bring it back, and not as a bare shell. */
const CORES: [what: string, core: object, keep: boolean][] = [
  ["is 0.1.23, the first that can", { code: 0, stdout: "hc 0.1.23\n", stderr: "" }, true],
  ["is 0.2.0", { code: 0, stdout: "hc 0.2.0\n", stderr: "" }, true],
  ["is 1.0.0", { code: 0, stdout: "1.0.0", stderr: "" }, true],
  ["is 0.1.22", { code: 0, stdout: "hc 0.1.22\n", stderr: "" }, false],
  ["is 0.1.9", { code: 0, stdout: "hc 0.1.9\n", stderr: "" }, false],
  ["fails to say its version", { code: 1, stdout: "hc 0.1.23\n", stderr: "no server\n" }, false],
  ["says no version", { code: 0, stdout: "hc\n", stderr: "" }, false],
  ["can't be asked", new Error("no hc"), false],
];
for (const [what, core, keep] of CORES) {
  test(`with a herdr-core that ${what}, a chat starts, and Herdr is ${keep ? "" : "not "}asked to keep it`, async () => {
    const { page, press } = await startPage();
    world.core = core;
    await press(PRESSES[0]![1], onAccount(null));
    assert.deepEqual(world.hcs, [started(ONE_REPO, null, idIn(world.hcs[0]), keep)]);
    assert.equal(page.starter.problem, null);
  });
}

test("a chat that Start a chat starts from a mod folder that is a link has the whole prompt of the checkout that it leads to, and then the line about its space", async (t) => {
  const { press } = await startPage();
  await press(PRESSES[0]![1], onAccount(null));
  const home = homeOf(t);
  const herdr = path.join(home, "herdr");
  mkdirSync(path.join(herdr, "mods"), { recursive: true });
  symlinkSync(path.join(import.meta.dirname, "../../herdr/mods/hive"), path.join(herdr, "mods/hive")); // As `just herdr` links it.
  const asked: string[] = world.hcs[0][0];
  const { got } = await runChat(home, asked.slice(asked.indexOf("--") + 1).map((arg) => arg.replace("/home/herdr", herdr)));
  assert.deepEqual(got, ["unset", "1", "--permission-mode=auto", `--session-id=${idIn(world.hcs[0])}`, `--append-system-prompt=${OWN}\n\n${ONE_REPO}`]);
});

test("each chat starts on the account that is chosen by then, with a session of its own, and one that runs is left as it is", async () => {
  const { press } = await startPage();
  const { ChatHead }: any = await import("../../herdr/mods/hive/chat.js");
  const head = new ChatHead(context());
  const folders = ["/Users/jo/.hive/accounts/second", "/Users/jo/.hive/accounts/third", null];
  for (const [i, folder] of folders.entries()) {
    const running = Array.from({ length: i }, (_, n) => terminal(`t${n + 1}`, { created_ms: n, labels: { [LABEL]: SPACE } }));
    world.terminals = running;
    world.hcEnds = { code: 0, stdout: JSON.stringify({ address: `t${i + 1}` }), stderr: "" };
    // With a chat running, the + beside the row of chats starts another.
    await (i === 0 ? press(PRESSES[0]![1], onAccount(folder)) : press(PRESSES[0]![1], onAccount(folder), head, "chat-add"));
    assert.deepEqual(world.hcs.at(-1), started(ONE_REPO, folder, idIn(world.hcs.at(-1))));
    assert.deepEqual([world.hcs.length, world.runs], [i + 1, []], `nothing is asked of the ${running.length} chats that run`);
  }
  assert.equal(new Set(world.hcs.map(idIn)).size, folders.length, "no two chats have the same session");
});

test("× on a chat has Herdr end that one for good, and no other", async () => {
  await startPage();
  const { ChatHead }: any = await import("../../herdr/mods/hive/chat.js");
  world.terminals = ["t1", "t2"].map((address, i) => terminal(address, { created_ms: i, labels: { [LABEL]: SPACE } }));
  read(new ChatHead(context()).draw(THEME)).ids.get("chat-close-t1").click({}, context());
  assert.deepEqual(world.runs, [["terminal.kill", { terminal: "t1" }]]);
});

const BACK_AT = Date.parse("2026-12-26T09:00:00Z");
/** A chat's terminal whose foreground process is `pid`. */
const shell = (address: string, pid: number, more: object = {}) => terminal(address, { labels: { [LABEL]: SPACE }, foreground: { pid }, ...more });
/** How idle.ts ends when it says that each process it was asked of is an idle shell, and that those with a pid in `bare` are bare ones. */
const saysBare = (bare: number[]) => ({ code: 0, stdout: JSON.stringify({ idle: [7, 8, 9], bare, gone: [] }), stderr: "" });
/** Each row is what each look of the panel finds: how many milliseconds it comes after the first, Herdr's terminals, and the pids that idle.ts says are bare shells. Then it has the pids that idle.ts is asked of at each look, with null for a look at which it isn't asked, and which terminals are ended. */
const LOOKS: [what: string, looks: [after: number, terminals: object[], bare: number[]][], asked: (number[] | null)[], ended: string[]][] = [
  ["a bare shell at two looks", [[0, [shell("t1", 7)], [7]], [4000, [shell("t1", 7)], [7]]], [[7], [7]], ["t1"]],
  ["a bare shell in another space than the one you are in", [[0, [shell("t1", 7, { labels: { [LABEL]: "/code/web" } })], [7]], [5000, [shell("t1", 7, { labels: { [LABEL]: "/code/web" } })], [7]]], [[7], [7]], ["t1"]],
  ["a bare shell with the title of a chat that has ended", [[0, [shell("t1", 7, { title: ENDED })], [7]], [5000, [shell("t1", 7, { title: ENDED })], [7]]], [[7], [7]], ["t1"]],
  ["a bare shell beside a chat that runs", [[0, [shell("t1", 7), shell("t2", 8)], [8]], [5000, [shell("t1", 7), shell("t2", 8)], [8]]], [[7, 8], [7, 8]], ["t2"]],
  ["a bare shell at one look only", [[0, [shell("t1", 7)], [7]], [5000, [shell("t1", 7)], []], [10_000, [shell("t1", 7)], [7]]], [[7], [7], [7]], []],
  ["a bare shell at two looks less than 4 seconds apart, as when you go to another space", [[0, [shell("t1", 7)], [7]], [3999, [shell("t1", 7)], [7]]], [[7], [7]], []],
  ["another bare shell at the second look", [[0, [shell("t1", 7)], [7]], [5000, [shell("t1", 8)], [8]]], [[7], [8]], []],
  ["a chat that runs", [[0, [shell("t1", 7)], []], [5000, [shell("t1", 7)], []]], [[7], [7]], []],
  ["a terminal with no process in front", [[0, [terminal("t1"), shell("t2", 7, { foreground: null })], [7]], [5000, [terminal("t1"), shell("t2", 7, { foreground: null })], [7]]], [null, null], []],
  ["a terminal that is no chat", [[0, [shell("t1", 7, { labels: {} }), shell("t2", 8, { labels: undefined })], [7, 8]], [5000, [shell("t1", 7, { labels: {} }), shell("t2", 8, { labels: undefined })], [7, 8]]], [null, null], []],
  ["a terminal that has finished", [[0, [shell("t1", 7, { state: "finished" })], [7]], [5000, [shell("t1", 7, { state: "finished" })], [7]]], [null, null], []],
  ["a chat on another computer", [[0, [shell("mini/t1", 7)], [7]], [5000, [shell("mini/t1", 7)], [7]]], [null, null], []],
];
/** The panel's look at the chats' shells, which has none in mind from the test before, with the clock at BACK_AT. */
async function shellLooks(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: BACK_AT });
  await startPage();
  const { endShells }: any = await import("../../herdr/mods/hive/chat.js");
  await endShells();
  return endShells as () => Promise<void>;
}
for (const [what, looks, asked, ended] of LOOKS) {
  test(`a look at the chats that finds ${what} ends ${ended.length > 0 ? "that one" : "none"}`, async (t) => {
    const endShells = await shellLooks(t);
    const pids: (number[] | null)[] = [];
    for (const [after, terminals, bare] of looks) {
      t.mock.timers.setTime(BACK_AT + after);
      Object.assign(world, { terminals, asked: [], reads: [] });
      const look = endShells();
      pids.push(world.asked.length === 0 ? null : JSON.parse(world.asked[0][1][1]).pids);
      assert.deepEqual(world.asked.map(([, [file]]: [string, string[]]) => file), world.asked.length === 0 ? [] : ["/home/herdr/mods/hive/idle.ts"]);
      world.reads.shift()?.(saysBare(bare));
      await look;
    }
    assert.deepEqual(pids, asked);
    assert.deepEqual(world.runs, ended.map((address) => ["terminal.kill", { terminal: address }]));
  });
}

test("a bare shell in which something was started while the panel looked at it is left alone, and so is every chat when idle.ts can't tell", async (t) => {
  const endShells = await shellLooks(t);
  /** A look `after` the first, of which idle.ts says `says`, while the terminal's foreground process becomes `pid`. */
  const look = async (after: number, says: object, pid = 7) => {
    t.mock.timers.setTime(BACK_AT + after);
    world.terminals = [shell("t1", 7)];
    const looking = endShells();
    world.terminals = [shell("t1", pid)];
    world.reads.shift()(says);
    await looking;
  };
  await look(0, saysBare([7]));
  await look(5000, saysBare([7]), 8);
  await look(10_000, saysBare([7]));
  await look(15_000, { code: 1, stdout: "", stderr: "Couldn't tell: no ps\n" });
  await look(20_000, saysBare([7]));
  assert.deepEqual(world.runs, [], "no two looks in a row found it bare");
  await look(25_000, saysBare([7]));
  assert.deepEqual(world.runs, [["terminal.kill", { terminal: "t1" }]], "a shell that stays bare after that is ended");
});

test("a bare shell in which something is started while another is being ended is left alone, and one that can't be ended is tried again at the next look", async (t) => {
  const endShells = await shellLooks(t);
  /** A look `after` the first that finds these terminals, of which idle.ts says that those with a pid in `bare` are bare shells. */
  const look = async (after: number, terminals: object[], bare: number[]) => {
    t.mock.timers.setTime(BACK_AT + after);
    world.terminals = terminals;
    const looking = endShells();
    world.reads.shift()(saysBare(bare));
    await looking;
  };
  const three = [shell("t1", 7), shell("t2", 8), shell("t3", 9)];
  const busy = [three[0]!, shell("t2", 80), three[2]!];
  await look(0, three, [7, 8, 9]);
  world.answer = async (_kill: string, { terminal }: { terminal: string }) => {
    if (terminal !== "t1") return;
    world.terminals = busy;
    throw new Error("t1 can't be ended");
  };
  await look(5000, three, [7, 8, 9]);
  assert.deepEqual(world.runs, [["terminal.kill", { terminal: "t1" }], ["terminal.kill", { terminal: "t3" }]]);
  world.runs = [];
  await look(10_000, busy.slice(0, 2), [7]);
  assert.deepEqual(world.runs, [["terminal.kill", { terminal: "t1" }]]);
});

const NO_FOLDER = "/Users/jo/.hive/account names an account that has no folder here, ~/.hive/accounts/nope. Name another one there, or sign in to it with:\n  CLAUDE_CONFIG_DIR=~/.hive/accounts/nope claude auth login";
/** Each row is how `chat-account.ts` ends when it gives no account, and why no chat starts then. */
const UNTOLD: [what: string, ends: object, why: string][] = [
  ["the account's folder is missing", { code: 1, stdout: "", stderr: `${NO_FOLDER}\n` }, NO_FOLDER],
  ["chat-account.ts fails with no word of why", { code: 7, stdout: "", stderr: "" }, "node ended with 7"],
  ["chat-account.ts ends well but prints nothing", { code: 0, stdout: "", stderr: "" }, "Unexpected end of JSON input"],
  ["node can't be run", Promise.reject(new Error("no node")), "no node"],
];
for (const [, ends] of UNTOLD) if (ends instanceof Promise) ends.catch(() => {}); // It is only awaited in its test.
for (const [what, ends, why] of UNTOLD) {
  test(`when ${what}, Start a chat starts none and says why, and the next press tries again`, async () => {
    const { page, press } = await startPage();
    await press(PRESSES[0]![1], ends);
    assert.deepEqual(world.hcs, []);
    assert.equal(world.kept["hive-chats"], undefined);
    assert.deepEqual(read(page.draw(THEME)).texts[0], { text: `Couldn't start a chat: ${why}`, color: "ansi1" });

    await press(PRESSES[0]![1], onAccount(null));
    assert.equal(world.hcs.length, 1);
    assert.equal(page.starter.problem, null);
  });
}

test("the Chat head starts 12 px in, also in a window that isn't in full screen, since the window's own buttons are over the head row", async () => {
  newWorld({ fullscreen: false });
  fakeHerdr();
  const { ChatHead }: any = await import("../../herdr/mods/hive/chat.js");
  assert.equal(new ChatHead(context()).draw(THEME).padLeft, 12);
});

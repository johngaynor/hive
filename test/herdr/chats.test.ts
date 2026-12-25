import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { ENDED, LABEL, besideOf, chatsOf, claudeWith, nameOf } from "../../herdr/mods/hive/chats.js";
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
/** A home for one chat, with what your shell's profile says there, the keychain's `security` if there is one, the awk of putMacAwk, and a `claude` that notes what it gets. */
function homeOf(t: TestContext, profile = "", security: string | null = null): string {
  const home = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(home, { recursive: true }));
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  const fake = (name: string, script: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  // Of a token or a key it notes only the name, when it is set, since the shell's own files may set a real one, and a failed test prints what was noted.
  const kept = ["HIVE_TELEGRAM_TOKEN", "ANTHROPIC_API_KEY", "HIVE_CHAT_ACCOUNT", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN", "HIVE_SECRET_MADE_UP", "HIVE_SECRET_my-token", "HIVE_SECRET_OTHER"].join(" ");
  fake("claude", `printf '%s\\0' "\${LINEAR_API_KEY-unset}" "\${HIVE_CHAT-unset}" "$@" > "$HOME/claude"; { for name in ${kept}; do ! /usr/bin/printenv "$name" > /dev/null || printf '%s ' "$name"; done; printf '%s' "\${CLAUDE_CONFIG_DIR-unset} \${HIVE_OWN_CLAUDE_CONFIG_DIR-unset}"; } > "$HOME/kept"`);
  fake("sleep", ""); // So that no chat waits for the second that the terminal outlives Claude.
  putMacAwk(bin);
  if (security !== null) fake("security", `echo asked > "$HOME/asked"\n${security}`);
  // A login shell on macOS puts the system's folders first, and the real keychain with them.
  writeFileSync(path.join(home, ".profile"), `PATH='${bin}'\n${profile}\n`);
  return home;
}
/** Runs the command of a chat in the home that homeOf made, until it ends. Gives the key, the HIVE_CHAT and the arguments that `claude` got, as `got`, or null when it wasn't started, and all that the terminal shows. */
async function runChat(home: string, [command, ...args]: string[], env: Record<string, string> = {}): Promise<{ got: string[] | null; output: string }> {
  // Detached, since an interactive sh takes over the terminal that the tests run in.
  const chat = spawn(command!, args, { cwd: home, env: { HOME: home, PATH: path.join(home, "bin"), SHELL: "/bin/sh", ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let output = "";
  for (const stream of [chat.stdout, chat.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (output += text));
  await once(chat, "close");
  const noted = path.join(home, "claude");
  return { got: existsSync(noted) ? readFileSync(noted, "utf8").split("\0").slice(0, -1) : null, output };
}
for (const [what, env, profile, security, key, asked, prompt, about, first, account] of STARTS) {
  test(`a chat ${what}`, async (t) => {
    const home = homeOf(t, profile, security);
    const file = path.join(home, `Jo's "new" $HOME chat.md`);
    const folder = account === undefined ? null : path.join(home, ".hive/accounts", account);
    const command = claudeWith(file, about, first, folder);
    if (folder !== null) assert.deepEqual(command.flatMap((arg, i) => (arg.includes(folder) ? [i] : [])), [command.length - 1], "the folder is an argument of its own, and in no command");
    if (prompt !== null) writeFileSync(file, prompt === "" ? "" : `${prompt}\n`); // Only now, since a chat has the file as it is when it starts.
    const { got, output } = await runChat(home, command, env);

    const whole = [prompt, about].filter(Boolean).join("\n\n");
    const added = whole ? [`--append-system-prompt=${whole}`] : [];
    assert.deepEqual(got, [key, "1", "--permission-mode=auto", ...added, ...(first ? [first] : [])]);
    const own = profile === SIGNS_IN || profile === HANDED_DOWN;
    const signIn = folder !== null ? `${folder} ${own ? "/own" : "unset"}` : own ? "CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN /own unset" : "unset unset";
    assert.equal(readFileSync(path.join(home, "kept"), "utf8"), signIn, "no chat gets the Telegram token, an ANTHROPIC_API_KEY or a secret for agents, and one on an account's folder gets no token either, and hands your own CLAUDE_CONFIG_DIR on to hive under another name");
    assert.equal(existsSync(path.join(home, "asked")), asked);
    assert.ok(output.includes(ENDED));
    assert.doesNotMatch(output, /lin_api|security/); // It can have other lines, such as that sh has no terminal.
  });
}

test("no chat starts when awk fails, since that lists the secrets for agents that a chat isn't to get", async (t) => {
  const home = homeOf(t, "export HIVE_SECRET_OTHER='from the profile'");
  writeFileSync(path.join(home, "bin/awk"), "#!/bin/sh\nexit 2\n");
  const { got, output } = await runChat(home, claudeWith(path.join(home, "chat.md")));
  assert.equal(got, null);
  assert.ok(output.includes(ENDED));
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
/** The whole call that starts a chat on the account in `folder`, so that nothing else, such as a variable for its environment, is given to it. Start a chat gives no first message. */
const started = (about: string, folder: string | null) => [["run", "--bg", "--json", "--no-parent", "--cwd", SPACE, "--label", `${LABEL}=${SPACE}`, "--", ...claudeWith("/home/herdr/mods/hive/../../../src/agent/chat-prompt.md", about, "", folder)]];

for (const [what, ends, about] of PRESSES) {
  test(`a chat that Start a chat starts ${what}`, async () => {
    const { page, press } = await startPage();
    await press(ends, onAccount(null));
    assert.deepEqual(world.hcs, [started(about, null)]);
    assert.deepEqual(world.kept["hive-chats"], { [SPACE]: "t1" });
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
  assert.deepEqual(got, ["unset", "1", "--permission-mode=auto", `--append-system-prompt=${OWN}\n\n${ONE_REPO}`]);
});

test("each chat starts on the account that is chosen by then, and one that runs is left as it is", async () => {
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
    assert.deepEqual(world.hcs.at(-1), started(ONE_REPO, folder));
    assert.deepEqual([world.hcs.length, world.runs], [i + 1, []], `nothing is asked of the ${running.length} chats that run`);
  }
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

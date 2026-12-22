import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ENDED, LABEL, aboutSpace, besideOf, chatsOf, claudeWith, nameOf } from "../../herdr/mods/hive/chats.js";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";
import "../leftovers.ts";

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
const OWN = readFileSync(path.join(import.meta.dirname, "../../herdr/mods/hive/chat.md"), "utf8").trimEnd();

/** Each row is a chat that starts, in a home folder where another account is chosen for hive's agents: the keys in its environment, what your shell's profile says, the keychain's `security` if there is one, the key that Claude Code gets, whether the keychain is asked, what the file with hive's prompt holds, if there is one, the line about its space that it is given, if any, its first message, if any, and who pays for hive's agents, which is an API key when left out. */
const STARTS: [what: string, env: Record<string, string>, profile: string, security: string | null, key: string, asked: boolean, prompt: string | null, about?: string, first?: string, billing?: "subscription"][] = [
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
  ["stays on your own sign-in, also when the keychain holds the key that hive's agents are billed to", {}, "", HOLDS_BOTH, "lin_api_keychain", true, null],
  ["stays on your own sign-in, also when hive's agents work on the subscription of another account", {}, "", null, "unset", false, null, undefined, undefined, "subscription"],
];
for (const [what, env, profile, security, key, asked, prompt, about, first, billing = "api"] of STARTS) {
  test(`a chat ${what}`, async (t) => {
    const home = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(home, { recursive: true }));
    const bin = path.join(home, "bin");
    mkdirSync(bin);
    const fake = (name: string, script: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    // Of what no chat gets, it notes only the names that are set, since the shell's own files may set a real key, and a failed test prints what was noted.
    const kept = ["HIVE_TELEGRAM_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR"].map((name) => `\${${name}+${name} }`).join("");
    fake("claude", `printf '%s\\0' "\${LINEAR_API_KEY-unset}" "\${HIVE_CHAT-unset}" "$@" > "$HOME/claude"; printf '%s' "${kept}" > "$HOME/kept"`);
    fake("sleep", ""); // So that no row waits for the second that the terminal outlives Claude.
    if (security !== null) fake("security", `echo asked > "$HOME/asked"\n${security}`);
    // A login shell on macOS puts the system's folders first, and the real keychain with them.
    writeFileSync(path.join(home, ".profile"), `PATH='${bin}'\n${profile}\n`);
    mkdirSync(path.join(home, ".hive/accounts/second"), { recursive: true });
    writeFileSync(path.join(home, ".hive/billing"), `${billing}\n`);
    writeFileSync(path.join(home, ".hive/account"), "second\n");

    const file = path.join(home, `Jo's "new" $HOME chat.md`);
    const [command, ...args] = claudeWith(file, about, first) as [string, ...string[]];
    if (prompt !== null) writeFileSync(file, prompt === "" ? "" : `${prompt}\n`); // Only now, since a chat has the file as it is when it starts.
    // Detached, since an interactive sh takes over the terminal that the tests run in.
    const chat = spawn(command, args, { cwd: home, env: { HOME: home, PATH: bin, SHELL: "/bin/sh", ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    for (const stream of [chat.stdout, chat.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (output += text));
    await once(chat, "close");

    const whole = [prompt, about].filter(Boolean).join("\n\n");
    const added = whole ? [`--append-system-prompt=${whole}`] : [];
    assert.deepEqual(readFileSync(path.join(home, "claude"), "utf8").split("\0").slice(0, -1), [key, "1", "--permission-mode=auto", ...added, ...(first ? [first] : [])]);
    assert.equal(readFileSync(path.join(home, "kept"), "utf8"), "", "no chat gets the Telegram token, an ANTHROPIC_API_KEY or a CLAUDE_CONFIG_DIR");
    assert.equal(existsSync(path.join(home, "asked")), asked);
    assert.ok(output.includes(ENDED));
    assert.doesNotMatch(output, /lin_api|security/); // It can have other lines, such as that sh has no terminal.
  });
}

const SPACE = "/Users/jo/.hive/spaces/acme";
const NO_REPO = `The space ${SPACE} has no repo, so hive can't tell which one this is for.\nTo add one, name the repo's main folder:\n  hive space repo "acme" "<repo's main folder>"`;
const REPOS = [{ name: "api", folder: "/Users/jo/projects/api" }, { name: "web", folder: "/Users/jo/projects/shop-web" }];
const SEVERAL = `The space ${SPACE} has more than one repo, so hive can't tell which one this is for.`;
const SEVERAL_REPOS = `This chat is in the folder of the hive space acme, ${SPACE}. It has several repos, each here with its name and its main folder, where its code is:\n\n- api: /Users/jo/projects/api\n- web: /Users/jo/projects/shop-web`;
const ONE_REPO = `This chat is in the folder of the hive space acme, ${SPACE}. Its one repo is api, whose main folder is /Users/jo/projects/api: the code is there. \`hive\` commands that you run in the space's folder act on that repo.`;

/** Each row is what `cards.ts` gave for a chat's folder, and the line about its space that the chat is told, if any. */
const ABOUTS: [what: string, read: object, line: string | null][] = [
  ["a space with one repo", { repo: "/Users/jo/projects/api", space: SPACE, noRepo: null }, ONE_REPO],
  ["a space with several repos", { repo: null, space: SPACE, noRepo: SEVERAL, repos: REPOS }, SEVERAL_REPOS],
  ["a space that can't be used", { repo: null, space: SPACE, noRepo: NO_REPO, repos: null }, `This chat is in the folder of the hive space acme, ${SPACE}. hive can't work from there, and says why:\n\n${NO_REPO}`],
  ["a folder that is no space's", { repo: "/Users/jo/projects/api", space: null, noRepo: null }, null],
  ["a folder that an older cards.ts said nothing of", { repo: "/Users/jo/projects/api" }, null],
];
for (const [what, read, line] of ABOUTS) {
  test(`a chat in ${what} is told ${line === null ? "nothing of it" : "of it"}`, () => {
    assert.equal(aboutSpace(read), line);
  });
}

/** Each row is how the read of `cards.ts` ends when Start a chat is pressed in the space's folder, and the line about the space that the chat is given. */
const PRESSES: [what: string, ends: object, about: string][] = [
  ["is told of its space's one repo", { code: 0, stdout: JSON.stringify({ repo: "/Users/jo/projects/api", label: null, cards: [], watch: null, start: null, space: SPACE, noRepo: null }), stderr: "" }, ONE_REPO],
  ["is told of each of its space's several repos", { code: 0, stdout: JSON.stringify({ repo: null, label: null, cards: [], watch: null, start: null, space: SPACE, noRepo: SEVERAL, repos: REPOS }), stderr: "" }, SEVERAL_REPOS],
  ["in a folder that is no space's is told nothing of it", { code: 0, stdout: JSON.stringify({ repo: null, label: null, cards: [], watch: null, start: null, space: null, noRepo: null }), stderr: "" }, ""],
  ["starts anyway when cards.ts fails", { code: 1, stdout: "", stderr: "Error: no node\n" }, ""],
  ["starts anyway when cards.ts gives what isn't JSON", { code: 0, stdout: "{", stderr: "" }, ""],
];
for (const [what, ends, about] of PRESSES) {
  test(`a chat that Start a chat starts ${what}`, async () => {
    newWorld({ spaces: [{ id: "s1", name: "acme", active: true, folder: SPACE, tabs: [] }] });
    fakeHerdr();
    const { NoChat }: any = await import("../../herdr/mods/hive/chat.js");
    const page = new NoChat();
    const press = context();
    read(page.draw(THEME)).ids.get("chat-start").click({}, press);
    press.open = false;

    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/cards.ts", SPACE], { timeout: 10_000 }]]);
    world.reads.shift()(ends);
    await Promise.all(press.spawned);

    // The whole call, so that nothing else, such as a variable for its environment, is given to it. Start a chat gives no first message.
    const command = claudeWith("/home/herdr/mods/hive/chat.md", about, "");
    assert.deepEqual(world.hcs, [[["run", "--bg", "--json", "--no-parent", "--cwd", SPACE, "--label", `${LABEL}=${SPACE}`, "--", ...command]]]);
    assert.deepEqual(world.kept["hive-chats"], { [SPACE]: "t1" });
    assert.equal(page.starter.problem, null);
  });
}

/** Each row is whether the sidebar is hidden and the window in full screen, the zoom, and how far in the Chat head then starts, which has the window's own buttons over it only in a window with no sidebar. */
const STARTS_AT: [hidden: boolean, fullscreen: boolean, zoom: number, left: number][] = [
  [true, false, 1, 76],
  [true, false, 2, 38],
  [true, true, 1, 12],
  [false, false, 1, 12],
];
for (const [hidden, fullscreen, zoom, left] of STARTS_AT) {
  test(`with the sidebar ${hidden ? "hidden" : "showing"}, ${fullscreen ? "in" : "not in"} full screen and at zoom ${zoom}, the Chat head starts ${left} px in`, async () => {
    newWorld({ fullscreen, zoom, layout: { id: "root", children: [{ id: "sidebar", hidden, children: [] }] } });
    fakeHerdr();
    const { ChatHead }: any = await import("../../herdr/mods/hive/chat.js");
    assert.equal(new ChatHead(context()).draw(THEME).padLeft, left);
  });
}

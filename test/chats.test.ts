import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ENDED, LABEL, besideOf, chatsOf, claudeWith, nameOf } from "../herdr/mods/hive/chats.js";
import "./leftovers.ts";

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

/** What a shell would change, if it read the prompt as part of a command. */
const AWKWARD = `Say "yes" or 'no'.\n\n- It's $HOME, \`hive run\`, $(hive run) and C:\\new * ; exit`;
const OWN = readFileSync(path.join(import.meta.dirname, "../herdr/mods/hive/chat.md"), "utf8").trimEnd();

/** Each row is a chat that starts: the key in its environment, what your shell's profile says, the keychain's `security` if there is one, the key that Claude Code gets, whether the keychain is asked, and what the file with hive's prompt holds, if there is one. */
const STARTS: [what: string, env: Record<string, string>, profile: string, security: string | null, key: string, asked: boolean, prompt: string | null][] = [
  ["has the key that the keychain holds", {}, "", HOLDS, "lin_api_keychain", true, null],
  ["keeps a key that is in its environment", { LINEAR_API_KEY: "lin_api_env" }, "", HOLDS, "lin_api_env", false, null],
  ["keeps a key that your shell's profile sets", {}, "export LINEAR_API_KEY=lin_api_profile", HOLDS, "lin_api_profile", false, null],
  ["has no key when the keychain holds none", {}, "", "echo 'security: no such item' >&2; exit 44", "unset", true, null],
  ["has no key when there is no keychain", {}, "", null, "unset", false, null],
  ["has hive's prompt, just as its file has it", {}, "", null, "unset", false, AWKWARD],
  ["has the prompt that is in the repo", {}, "", null, "unset", false, OWN],
  ["has no prompt from hive when its file is empty", {}, "", null, "unset", false, ""],
];
for (const [what, env, profile, security, key, asked, prompt] of STARTS) {
  test(`a chat ${what}`, async (t) => {
    const home = mkdtempSync(path.join(tmpdir(), "hive-"));
    t.after(() => rmSync(home, { recursive: true }));
    const bin = path.join(home, "bin");
    mkdirSync(bin);
    const fake = (name: string, script: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    fake("claude", `printf '%s\\0' "\${LINEAR_API_KEY-unset}" "\${HIVE_CHAT-unset}" "$@" > "$HOME/claude"`);
    fake("sleep", ""); // So that no row waits for the second that the terminal outlives Claude.
    if (security !== null) fake("security", `echo asked > "$HOME/asked"\n${security}`);
    // A login shell on macOS puts the system's folders first, and the real keychain with them.
    writeFileSync(path.join(home, ".profile"), `PATH='${bin}'\n${profile}\n`);

    const file = path.join(home, `Jo's "new" $HOME chat.md`);
    const [command, ...args] = claudeWith(file) as [string, ...string[]];
    if (prompt !== null) writeFileSync(file, prompt === "" ? "" : `${prompt}\n`); // Only now, since a chat has the file as it is when it starts.
    // Detached, since an interactive sh takes over the terminal that the tests run in.
    const chat = spawn(command, args, { cwd: home, env: { HOME: home, PATH: bin, SHELL: "/bin/sh", ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    for (const stream of [chat.stdout, chat.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (output += text));
    await once(chat, "close");

    const added = prompt ? [`--append-system-prompt=${prompt}`] : [];
    assert.deepEqual(readFileSync(path.join(home, "claude"), "utf8").split("\0").slice(0, -1), [key, "1", "--permission-mode=auto", ...added]);
    assert.equal(existsSync(path.join(home, "asked")), asked);
    assert.ok(output.includes(ENDED));
    assert.doesNotMatch(output, /lin_api|security/); // It can have other lines, such as that sh has no terminal.
  });
}

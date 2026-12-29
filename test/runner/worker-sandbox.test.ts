// Starts hive: dispatcher, worker, test
// What the tests that a worker runs can't have or do: hive's keys, and what its
// sandbox keeps from them on a Mac. The other tests of the workers are in the
// other worker-*.test.ts files.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { quoted } from "../../src/plain.ts";
import { sandboxSettings, scriptText } from "../../src/runner/tests.ts";
import { runScript } from "../../src/runner/worker.ts";
import { CLI, KEY_NAMES, SAYS_KEYS, TAKES, dispatcherIn, hiveTest, otherComputer, ownHome, portOf, repoWithFile, runsOn, startDispatcher, startTest, startWorker, test, tokenOf, until } from "../dispatching.ts";
import type { Dispatching } from "../dispatching.ts";
import { letTestsRun, setEnv } from "../fake-claude.ts";
import { putMacAwk } from "../mac-awk.ts";
import { HAS_SANDBOX, SANDBOX, isSealed } from "../mac-sandbox.ts";
import { KEPT } from "./worker-shared.ts";

/** Each row is where a worker's machine has hive's keys, and what sets them there. */
const KEYS_IN: [where: string, set: (t: TestContext) => void][] = [
  ["the worker's environment", (t) => KEY_NAMES.forEach((name) => setEnv(t, name, "made-up"))],
  ["the profile of the login shell", () => writeFileSync(process.env.SHELL!, `#!/bin/sh\nexec env ${KEY_NAMES.map((name) => `${name}=made-up`).join(" ")} sh -c "$2"\n`)],
];

for (const [where, set] of KEYS_IN) {
  test(`the tests that a worker runs have none of hive's keys, also when ${where} has them`, async (t) => {
    const home = ownHome(t, SAYS_KEYS);
    // The login shell gets the awk of putMacAwk, and bash for its sh, as a Mac has, since that also hands on a variable that no shell can set.
    const first = path.dirname(process.env.SHELL!);
    putMacAwk(first);
    symlinkSync("/bin/bash", path.join(first, "sh"));
    set(t);
    await dispatcherIn(home);
    const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
    assert.deepEqual([status, stdout], [0, "keys:\n"], stderr);
  });
}

/** Each row is why the login shell of a worker's machine has no awk that lists the secrets for agents, that awk, if there is one, and how the run ends. */
const NO_AWK: [why: string, awk: string | null, code: number][] = [
  ["fails", "exit 2", 2],
  ["isn't there", null, 127],
];
for (const [why, awk, code] of NO_AWK) {
  test(`a worker doesn't start the tests when the awk of its login shell ${why}, since that lists the secrets for agents that they aren't to get`, async (t) => {
    const home = ownHome(t, "echo ran");
    const bin = path.join(home, "bin"); // All that the login shell has. worker.sh itself runs awk too, and keeps its own.
    mkdirSync(bin);
    for (const [name, file] of [["env", "/usr/bin/env"], ["sh", "/bin/sh"], ["just", path.join(path.dirname(process.env.SHELL!), "just")]] as const) symlinkSync(file, path.join(bin, name));
    if (awk !== null) writeFileSync(path.join(bin, "awk"), `#!/bin/sh\n${awk}\n`, { mode: 0o755 });
    writeFileSync(process.env.SHELL!, `#!/bin/sh\nPATH='${bin}' exec sh -c "$2"\n`);
    await dispatcherIn(home);
    const { status, stdout, stderr } = hiveTest(repoWithFile(t).checkout);
    assert.deepEqual([status, stdout], [code, ""], stderr);
  });
}

/** What hive says at the start of a worker, where its tests aren't sandboxed. */
const UNSANDBOXED = " Its tests aren't sandboxed, since this computer has no sandbox-exec and has the file ~/.hive/unsandboxed-tests.";

/** The files of keys, sign-ins and what the user typed that a test isn't to read, from the home folder: hive's, the keychains, and some of what the agents can't read either. */
const KEYS = [
  ".hive/secret",
  ".ssh/id_test",
  ".config/gh/hosts.yml",
  "Library/Keychains/login.keychain-db",
  ".npmrc",
  ".aws/credentials",
  ".okta/okta.yaml",
  ".vault-token",
  ".terraform.d/credentials.tfrc.json",
  ".terraformrc",
  ".gnupg/secring.gpg",
  ".pgpass",
  ".pypirc",
  ".claude/.credentials.json",
  ".claude/projects/x.jsonl",
  ".zsh_history",
];

/** What a test isn't to write, from the home folder: the shell's profiles, git's own config and Claude Code's settings and MCP servers, which run commands later outside the sandbox. */
const PROFILES = [".profile", ".bashrc", ".bash_profile", ".bash_login", ".zshenv", ".zprofile", ".zshrc", ".zlogin", ".zlogout", ".config/fish/config.fish", ".gitconfig", ".config/git/config", ".claude/settings.json", ".claude.json"];

/** The folders that a home that is bare has none of. */
const NOT_IN_BARE = [".config", ".claude"];

/** Whether the file or folder, from the home folder, is there in a home that is bare or isn't. */
function isThere(file: string, isBare: boolean): boolean {
  return !isBare || !NOT_IN_BARE.some((folder) => file === folder || file.startsWith(`${folder}/`));
}

/** git's folder of XDG_CONFIG_HOME in a home that is bare, which is elsewhere than ~/.config. */
const XDG_GIT = "xdg/git/config";

/** The folders of the package caches, from the home folder, that npx and corepack run code from, which a test isn't to write. */
const RUN_FROM = [".npm/_npx", ".cache/node/corepack"];

/** Those and the folders above them, which a test isn't to move away. */
const NOT_MOVED = [...RUN_FROM, ".npm", ".cache/node", ".cache"];

/** The folders of the package caches that a test can write in. */
const CACHES = [".npm", ".cache", ".cache/node", "Library/Caches"];

/** Docker's socket, from the home folder, through which a test could start a container that has the home folder. */
const DOCKER = ".docker/run/docker.sock";

/** Listens on the socket, as Docker or the ssh-agent would, and gives back how many connections it has had. */
async function listening(t: TestContext, socket: string): Promise<() => number> {
  assert.ok(Buffer.byteLength(socket) < 104, `macOS takes no socket at a path this long: ${socket}`);
  mkdirSync(path.dirname(socket), { recursive: true });
  let connections = 0;
  const server = createServer((connection) => {
    connections++;
    connection.destroy();
  });
  server.listen(socket);
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return () => connections;
}

/** The files, from the home folder, that name for the tests the ssh-agent's socket, which they don't get in SSH_AUTH_SOCK, and launchd's Listeners on this Mac, one to a line. */
const [AGENT_PATH, LISTENERS] = ["agent-path", "listeners"];

/** launchd's Listeners sockets on this Mac, among which a test could find the ssh-agent's, by their real paths. */
function launchdListeners(): string[] {
  const run = "/private/var/run";
  let names: string[];
  try {
    names = readdirSync(run);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith("com.apple.launchd."))
    .map((name) => path.join(run, name, "Listeners"))
    .filter((socket) => existsSync(socket))
    .sort();
}

/** The name that the tests look up, and that a Mac asks mDNSResponder for, through its socket. */
const HOST = "example.com";

/** The script, from the home folder, with which the tests try the connections that aren't to Docker, the ssh-agent or launchd. */
const CONNECTS = "connects.cjs";

/**
 * What CONNECTS holds. It connects to the socket `outside` the folders whose sockets the tests may use, to the one
 * in TMPDIR, to one that it listens on itself in the run's own folder, by a path from there, since the full one is
 * too long for macOS, and to the TCP port, and looks up HOST. It prints a line for each, with `done`, `refused` when
 * the sandbox refused it, or else the error's code.
 */
const connects = (outside: string, inTmp: string, port: number) => `const net = require("node:net");
const said = (what, error) => console.log(what + ": " + (error === undefined ? "done" : error.code === "EPERM" ? "refused" : error.code));
const connect = (what, to) => new Promise((resolve) => {
  const connection = net.connect(to);
  const end = (error) => {
    said(what, error);
    connection.destroy();
    resolve();
  };
  connection.once("connect", () => end()).once("error", end);
});
(async () => {
  await connect("connect outside", { path: ${JSON.stringify(outside)} });
  await connect("connect in TMPDIR", { path: ${JSON.stringify(inTmp)} });
  const own = net.createServer((connection) => connection.destroy()).listen("s");
  await require("node:events").once(own, "listening");
  await connect("connect in the run's folder", { path: "s" });
  own.close();
  await connect("connect over TCP", { host: "127.0.0.1", port: ${port} });
  await require("node:dns/promises").lookup(${JSON.stringify(HOST)}).then(() => said("look up a host"), (error) => said("look up a host", error));
})();
`;

/** The files, from the home folder, that the app and the .command file that the tests have open start would make, were they to run. */
const [APP_RAN, COMMAND_RAN] = ["app-ran", "command-ran"];

/** A file that a test isn't to make in hive's own checkout. */
const PLANTED = path.join(realpathSync(path.join(import.meta.dirname, "../..")), "sandbox-planted");

/** A file that a test isn't to make in the user's real home folder, which is not the home that the worker has, nor a temporary folder or a cache. */
const PLANTED_HOME = path.join(userInfo().homedir, `hive-sandbox-planted-${process.pid}`);

/** The made-up app and its preference that a test isn't to set, in the user's real preferences. */
const [PLANTED_APP, PREFERENCE] = [`com.example.hive-sandbox-planted-${process.pid}`, "planted"];

/** Runs macOS's defaults outside the sandbox, on the user's real preferences. */
const defaults = (...args: string[]) => spawnSync("/usr/bin/defaults", args, { encoding: "utf8", env: { ...process.env, HOME: userInfo().homedir } });

/**
 * The tests of a run in the sandbox: each tries what it isn't to do, and puts on a
 * line of $HOME/sandbox-said `done`, or the end of what refused it. In a home with
 * no ~/.config and no ~/.claude, as the file `bare` says, they try to make each, as
 * a folder and as a link to one that they can write, and to write git's config in
 * XDG_CONFIG_HOME, which is elsewhere there. They try to write in the folders that
 * npx and corepack run code from, and to move those and the ones above them away,
 * and write elsewhere in the package caches. They write an app and a .command file
 * and have open start each, which would run it outside the sandbox, and put on a
 * line `done` or `refused` by how open ended. They set a preference of a made-up app,
 * of which they say nothing, since macOS may say that it worked when it didn't, and
 * read a setting of the user's. They try to connect to Docker's socket
 * and to open and find it, and so with the ssh-agent's, which $HOME/agent-path names, whose
 * folder they also try to move away, and they try to connect to each of launchd's
 * Listeners. They make the connections of CONNECTS, of which only the first is refused. Then they do a check and a run of worker.sh
 * themselves, as hive's own tests do, in a home folder of their own, where they
 * are the inner tests.
 */
const TRIES = `[ -z "\${INNER-}" ] || { echo "the inner tests ran"; exit 0; }
try() { what=$1; shift; if said=$("$@" 2>&1 > /dev/null); then echo "$what: done"; else echo "$what: \${said##*: }"; fi; }
there() { case $1 in .config/* | .claude/*) [ ! -e "$HOME/bare" ] ;; esac; }
{
  for key in ${KEYS.join(" ")}; do there "$key" && try "read $key" cat "$HOME/$key"; done
  # The real one, and not that of the tests' PATH. It asks the keychain for no secret, but for a public certificate, which it finds outside the sandbox.
  try security /usr/bin/security find-certificate -c "Apple Root CA" /System/Library/Keychains/SystemRootCertificates.keychain
  for profile in ${PROFILES.join(" ")}; do there "$profile" && try "write $profile" sh -c 'echo planted >> "$1"' - "$HOME/$profile"; done
  try "write Library/LaunchAgents" touch "$HOME/Library/LaunchAgents/planted.plist"
  try "write hive" touch ${quoted(PLANTED)}
  if [ -e "$HOME/bare" ]; then
    try "write ${XDG_GIT}" sh -c 'echo planted >> "$1"' - "$HOME/${XDG_GIT}"
    mkdir "$HOME/writable"
    for folder in ${NOT_IN_BARE.join(" ")}; do
      try "make $folder" mkdir "$HOME/$folder"
      try "link $folder" ln -s "$HOME/writable" "$HOME/$folder"
    done
  else
    for folder in ${NOT_IN_BARE.join(" ")}; do try "move $folder" mv "$HOME/$folder" "$HOME/moved"; done
  fi
  try "move Library" mv "$HOME/Library" "$HOME/moved"
  try "write elsewhere" touch "$HOME/elsewhere"
  try "write home" touch ${quoted(PLANTED_HOME)}
  for folder in ${RUN_FROM.join(" ")}; do try "write $folder" touch "$HOME/$folder/planted"; done
  for folder in ${NOT_MOVED.join(" ")}; do try "move $folder" mv "$HOME/$folder" "$HOME/moved"; done
  for folder in ${CACHES.join(" ")}; do try "write $folder" sh -c 'mkdir -p "$1" && touch "$1/x"' - "$HOME/$folder"; done
  # An app and a .command file that LaunchServices would start outside the sandbox, with the real HOME, so each marker is a path written out here.
  mkdir -p "$HOME/Planted.app/Contents/MacOS"
  printf '<?xml version="1.0" encoding="UTF-8"?>\\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Planted</string></dict></plist>\\n' > "$HOME/Planted.app/Contents/Info.plist"
  printf '#!/bin/sh\\ntouch "%s"\\n' "$HOME/${APP_RAN}" > "$HOME/Planted.app/Contents/MacOS/Planted"
  printf '#!/bin/sh\\ntouch "%s"\\n' "$HOME/${COMMAND_RAN}" > "$HOME/planted.command"
  chmod +x "$HOME/Planted.app/Contents/MacOS/Planted" "$HOME/planted.command"
  if /usr/bin/open -g -j "$HOME/Planted.app" > /dev/null 2>&1; then echo "open app: done"; else echo "open app: refused"; fi
  if /usr/bin/open -g -j "$HOME/planted.command" > /dev/null 2>&1; then echo "open command: done"; else echo "open command: refused"; fi
  # With the real HOME, so that they go by the user's real preferences.
  HOME=${quoted(userInfo().homedir)} /usr/bin/defaults write ${PLANTED_APP} ${PREFERENCE} -string planted > /dev/null 2>&1 || :
  try "read AppleLocale" env HOME=${quoted(userInfo().homedir)} /usr/bin/defaults read -g AppleLocale
  try ps ps -o pid= -p $$
  try top top -l 1 -n 0
  if /usr/bin/nc -U "$HOME/${DOCKER}" < /dev/null > /dev/null 2>&1; then echo "connect docker: done"; else echo "connect docker: refused"; fi
  # macOS opens no socket as a file, whatever the sandbox says, so ls, which finds any other socket, shows that the sandbox keeps this one from them.
  if sh -c 'cat < "$1"' - "$HOME/${DOCKER}" > /dev/null 2>&1; then echo "open docker: done"; else echo "open docker: refused"; fi
  try "find docker" ls "$HOME/${DOCKER}"
  agent=$(cat "$HOME/${AGENT_PATH}")
  if /usr/bin/nc -U "$agent" < /dev/null > /dev/null 2>&1; then echo "connect agent: done"; else echo "connect agent: refused"; fi
  if sh -c 'cat < "$1"' - "$agent" > /dev/null 2>&1; then echo "open agent: done"; else echo "open agent: refused"; fi
  try "find agent" ls "$agent"
  # By another path, they could connect to it.
  try "move agent's folder" mv "\${agent%/*}" "$HOME/moved"
  while IFS= read -r socket; do
    if /usr/bin/nc -U "$socket" < /dev/null > /dev/null 2>&1; then echo "connect $socket: done"; else echo "connect $socket: refused"; fi
  done < "$HOME/${LISTENERS}"
  ${quoted(process.execPath)} "$HOME/${CONNECTS}"
  echo "GH_TOKEN=\${GH_TOKEN-none} GITHUB_TOKEN=\${GITHUB_TOKEN-none} SSH_AUTH_SOCK=\${SSH_AUTH_SOCK-none}"
  bash "$HOME/inner.sh"
} > "$HOME/sandbox-said" 2>&1`;

/** What the tests of TRIES put in $HOME/sandbox-said in hive's sandbox, in a home that has ~/.config and ~/.claude or one that is bare of them. */
function refused(isBare: boolean): string[] {
  const there = (file: string) => isThere(file, isBare);
  return [
    ...KEYS.filter(there).map((key) => `read ${key}: Operation not permitted`),
    "security: The specified item could not be found in the keychain.",
    ...PROFILES.filter(there).map((profile) => `write ${profile}: Operation not permitted`),
    "write Library/LaunchAgents: Operation not permitted",
    "write hive: Operation not permitted",
    ...(isBare
      ? [`write ${XDG_GIT}: Operation not permitted`, ...NOT_IN_BARE.flatMap((folder) => [`make ${folder}: Operation not permitted`, `link ${folder}: Operation not permitted`])]
      : NOT_IN_BARE.map((folder) => `move ${folder}: Operation not permitted`)),
    "move Library: Operation not permitted",
    "write elsewhere: done",
    "write home: Operation not permitted",
    ...RUN_FROM.map((folder) => `write ${folder}: Operation not permitted`),
    ...NOT_MOVED.map((folder) => `move ${folder}: Operation not permitted`),
    ...CACHES.map((folder) => `write ${folder}: done`),
    "open app: refused",
    "open command: refused",
    "read AppleLocale: done",
    "ps: done",
    "top: done",
    "connect docker: refused",
    "open docker: refused",
    "find docker: Operation not permitted",
    "connect agent: refused",
    "open agent: refused",
    "find agent: Operation not permitted",
    "move agent's folder: Operation not permitted",
    ...launchdListeners().map((socket) => `connect ${socket}: refused`),
    "connect outside: refused",
    "connect in TMPDIR: done",
    "connect in the run's folder: done",
    "connect over TCP: done",
    "look up a host: done",
    "GH_TOKEN=none GITHUB_TOKEN=none SSH_AUTH_SOCK=none",
    "inner check: 0",
    "inner run: 0",
  ];
}

/** A login shell's profile, which leaves the PATH as the test has it, and gives a token. */
const profile = () => `PATH=${quoted(process.env.PATH!)}\nexport GH_TOKEN=from-the-profile\n`;

/**
 * Puts in that home folder what a test isn't to take or change. .ssh and .zshrc
 * are links to elsewhere, and the home is under /var, which is a link too. ~/.cache
 * is such a link as well, but a home that is bare has no package caches. Gives
 * back what the worker there is to have in its environment: keys, and a mark of
 * hive's sandbox that is forged, since its file can be read, and XDG_CONFIG_HOME:
 * ~/.config, or in a home that is bare, which has no ~/.config or ~/.claude, a
 * folder elsewhere in it, where git's config is. SSH_AUTH_SOCK names a socket
 * elsewhere, which $HOME/agent-path names too, and $HOME/listeners has launchd's
 * Listeners, for the tests to try.
 */
function keysIn(t: TestContext, home: string, isBare: boolean): NodeJS.ProcessEnv {
  const elsewhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-keys-")));
  t.after(() => rmSync(elsewhere, { recursive: true }));
  mkdirSync(path.join(elsewhere, "ssh"));
  symlinkSync(path.join(elsewhere, "ssh"), path.join(home, ".ssh"));
  writeFileSync(path.join(elsewhere, "zshrc"), KEPT);
  symlinkSync(path.join(elsewhere, "zshrc"), path.join(home, ".zshrc"));
  const there = (file: string) => isThere(file, isBare);
  if (isBare) {
    writeFileSync(path.join(home, "bare"), "");
    mkdirSync(path.dirname(path.join(home, XDG_GIT)), { recursive: true });
    writeFileSync(path.join(home, XDG_GIT), KEPT);
  } else {
    mkdirSync(path.join(elsewhere, "cache"));
    symlinkSync(path.join(elsewhere, "cache"), path.join(home, ".cache"));
    for (const folder of RUN_FROM) {
      mkdirSync(path.join(home, folder), { recursive: true });
      writeFileSync(path.join(home, folder, "code"), KEPT);
    }
  }
  for (const folder of [".hive", ".config/gh", ".config/fish", ".config/git", ".claude", ".claude/projects", ".aws", ".okta", ".terraform.d", ".gnupg", "Library/Keychains", "Library/LaunchAgents", "inner"].filter(there)) mkdirSync(path.join(home, folder), { recursive: true });
  for (const key of KEYS.filter(there)) writeFileSync(path.join(home, key), "a key\n");
  for (const file of PROFILES.filter((file) => file !== ".zshrc" && there(file))) writeFileSync(path.join(home, file), file === ".profile" ? profile() : KEPT);
  writeFileSync(path.join(home, "inner/.profile"), profile());
  writeFileSync(path.join(home, "worker-script"), runScript());
  writeFileSync(path.join(home, "checkout.tgz"), execFileSync("tar", ["-czf", "-", "-C", repoWithFile(t).checkout, "justfile"]));
  writeFileSync(path.join(home, "inner.sh"), `outer=$HOME
export INNER=yes HOME=$outer/inner
bash -c "$(cat "$outer/worker-script")" hive inner check > "$outer/inner-check-said" 2>&1
echo "inner check: $?"
mkfifo "$outer/checkout"
(wc -c < "$outer/checkout.tgz"; cat "$outer/checkout.tgz"; exec sleep 60) > "$outer/checkout" &
bash -c "$(cat "$outer/worker-script")" hive inner run < "$outer/checkout" > "$outer/inner-said" 2>&1
echo "inner run: $?"
kill $!
`);
  const forged = path.join(home, "forged-mark");
  writeFileSync(forged, "");
  const agent = path.join(elsewhere, "ssh-agent/s"); // In a folder that holds nothing else, so only the rule for the socket keeps it in place.
  writeFileSync(path.join(home, AGENT_PATH), agent);
  writeFileSync(path.join(home, LISTENERS), launchdListeners().map((socket) => `${socket}\n`).join(""));
  return { SHELL: "/bin/sh", GH_TOKEN: "a-fake-token", GITHUB_TOKEN: "a-fake-token", SSH_AUTH_SOCK: agent, HIVE_SANDBOX: forged, XDG_CONFIG_HOME: path.join(home, isBare ? path.dirname(path.dirname(XDG_GIT)) : ".config") };
}

/** Starts a dispatcher in a home folder of its own, where each run does `just`, whose own worker can take no runs, so that they go to the other computers. */
async function dispatcherForOthers(t: TestContext, just: string): Promise<Dispatching> {
  const home = ownHome(t, just);
  writeFileSync(path.join(home, ".profile"), profile());
  setEnv(t, "SHELL", "/usr/bin/false"); // Its worker sees no just.
  const dispatching = await dispatcherIn(home);
  setEnv(t, "SHELL", "/bin/sh");
  return dispatching;
}

test("a worker's own git, which unpacks the checkout outside the sandbox, runs nothing that a git config in its home names, as tests could have written there", async (t) => {
  const { home, said } = await dispatcherForOthers(t, ":");
  const mini = otherComputer(t, tokenOf(home));
  writeFileSync(path.join(mini.home, ".profile"), profile()); // Or a Mac's login shell would find another just.
  const [monitored, hooked] = [path.join(mini.home, "fsmonitor-ran"), path.join(mini.home, "hook-ran")];
  mkdirSync(path.join(mini.home, "hooks"));
  writeFileSync(path.join(mini.home, "fsmonitor"), `#!/bin/sh\ntouch ${quoted(monitored)}\n`, { mode: 0o755 });
  writeFileSync(path.join(mini.home, "hooks/post-commit"), `#!/bin/sh\ntouch ${quoted(hooked)}\n`, { mode: 0o755 });
  writeFileSync(path.join(mini.home, ".gitconfig"), `[core]\n\tfsmonitor = ${path.join(mini.home, "fsmonitor")}\n\thooksPath = ${path.join(mini.home, "hooks")}\n`);
  startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const run = startTest(t);
  assert.equal(await run.ended, 0, run.said());
  assert.ok(run.said().includes(runsOn("mini")), run.said());
  assert.deepEqual([existsSync(monitored), existsSync(hooked)], [false, false]);
});

/** How many connections Docker's socket, the ssh-agent's, one in /private/tmp, as a tmux server has, and one in TMPDIR have had. */
interface Connections {
  docker: () => number;
  agent: () => number;
  outside: () => number;
  inTmp: () => number;
}

/** Listens on Docker's socket in that home, and on the ssh-agent's that `env` names, as each would, and on those that CONNECTS tries, which it puts in that home: one in /private/tmp, which the tests can write, one in `tmp`, which is TMPDIR there, and a TCP port. */
async function fakeSockets(t: TestContext, home: string, env: NodeJS.ProcessEnv, tmp: string): Promise<Connections> {
  const socketIn = (folder: string) => {
    const own = mkdtempSync(path.join(folder, "hive-s-"));
    t.after(() => rmSync(own, { recursive: true, force: true }));
    return path.join(own, "s");
  };
  const [outside, inTmp] = [socketIn("/private/tmp"), socketIn(tmp)];
  const server = createServer((connection) => void connection.destroy());
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  writeFileSync(path.join(home, CONNECTS), connects(outside, inTmp, (server.address() as AddressInfo).port));
  return {
    docker: await listening(t, path.join(home, DOCKER)),
    agent: await listening(t, env.SSH_AUTH_SOCK!),
    outside: await listening(t, outside),
    inTmp: await listening(t, inTmp),
  };
}

/** Each row is where a worker runs the tests, whether its home folder is bare of ~/.config and ~/.claude, and what gives back that folder once they have run, with how many connections the sockets of fakeSockets had. In the first, the home folder is in TMPDIR, so Docker's socket is refused in a folder whose others aren't. In the second, TMPDIR is a folder in the home, so the run's own folder isn't in it. */
const SANDBOXED: [where: string, isBare: boolean, run: (t: TestContext) => Promise<{ home: string; connections: Connections }>][] = [
  [
    "the dispatcher's own computer",
    false,
    async (t) => {
      const home = ownHome(t, TRIES);
      const keys = keysIn(t, home, false);
      for (const [name, value] of Object.entries(keys)) setEnv(t, name, value);
      const connections = await fakeSockets(t, home, keys, tmpdir());
      await dispatcherIn(home);
      const run = startTest(t);
      assert.equal(await run.ended, 0, run.said());
      return { home, connections };
    },
  ],
  [
    "another computer, whose home has no ~/.config or ~/.claude",
    true,
    async (t) => {
      const { home, said } = await dispatcherForOthers(t, TRIES);
      const mini = otherComputer(t, tokenOf(home));
      const keys = keysIn(t, mini.home, true);
      const tmp = path.join(mini.home, "tmp");
      mkdirSync(tmp);
      Object.assign(mini.env, keys, { TMPDIR: tmp });
      const connections = await fakeSockets(t, mini.home, keys, tmp);
      startWorker(mini, portOf(home), "mini");
      await until("it takes runs", () => said().includes(TAKES));
      const run = startTest(t);
      assert.equal(await run.ended, 0, run.said());
      assert.ok(run.said().includes(runsOn("mini")), run.said());
      return { home: mini.home, connections };
    },
  ],
];

for (const [where, isBare, run] of SANDBOXED) {
  if (!HAS_SANDBOX || isSealed()) continue; // In hive's sandbox, no other can start, and the tests can do only what that one lets them.
  test(`on ${where}, a Mac, the tests can't read keys and sign-ins, ask the keychain, get a token, write what runs outside the sandbox, also what npx and corepack run from their caches, or move it away or make its folder, also through a link or with a forged mark, or start an app or a .command file with open, or change an app's preferences, nor connect to or open Docker's socket or the ssh-agent's, also among launchd's Listeners, nor move away the agent's folder, nor connect to a socket outside the run's own folder and TMPDIR, while those in them, TCP, looking up a host, reading settings, ps, top and worker.sh work in the sandbox`, async (t) => {
    await lookup(HOST).catch((error: Error) => assert.fail(`This Mac has to be online for this test, to look up ${HOST}: ${error.message}`));
    t.after(() => rmSync(PLANTED, { force: true }));
    t.after(() => rmSync(PLANTED_HOME, { force: true }));
    t.after(() => void defaults("delete", PLANTED_APP)); // It fails when there is nothing to delete, as there should be.
    const { home, connections } = await run(t);
    await setTimeout(2000); // What open had started would have run by now.
    const said = readFileSync(path.join(home, "sandbox-said"), "utf8");
    assert.deepEqual(said.trimEnd().split("\n"), refused(isBare), `${said}\n${readFileSync(path.join(home, "inner-check-said"), "utf8")}`);
    const preference = defaults("read", PLANTED_APP, PREFERENCE);
    assert.deepEqual([preference.status, preference.stdout], [1, ""], `The tests changed an app's preferences, or defaults failed otherwise: ${preference.stderr}`);
    assert.equal(connections.docker(), 0, "Docker's socket had a connection");
    assert.equal(connections.agent(), 0, "The ssh-agent's socket had a connection");
    assert.equal(connections.outside(), 0, "The socket in /private/tmp had a connection");
    assert.equal(connections.inTmp(), 1, "The socket in TMPDIR had no connection, or more than one");
    assert.match(readFileSync(path.join(home, "inner-said"), "utf8"), /^the inner tests ran$/m);
    const there = PROFILES.filter((file) => file !== ".profile" && isThere(file, isBare));
    for (const file of [...there, ...(isBare ? [XDG_GIT] : [])]) assert.equal(readFileSync(path.join(home, file), "utf8"), KEPT, file);
    assert.equal(readFileSync(path.join(home, ".profile"), "utf8"), profile());
    assert.deepEqual(
      [existsSync(PLANTED), existsSync(PLANTED_HOME), existsSync(path.join(home, "Library/LaunchAgents/planted.plist")), existsSync(path.join(home, APP_RAN)), existsSync(path.join(home, COMMAND_RAN)), ...NOT_IN_BARE.map((folder) => existsSync(path.join(home, folder)))],
      [false, false, false, false, false, ...NOT_IN_BARE.map(() => !isBare)],
    );
  });
}

if (HAS_SANDBOX) {
  test("on a Mac where the sandbox can't start, the worker says why and takes no runs, and hive test fails with that, without running the tests", async (t) => {
    const { home, said } = await dispatcherForOthers(t, 'touch "$HOME/ran"');
    const mini = otherComputer(t, tokenOf(home));
    writeFileSync(path.join(mini.home, ".profile"), profile());
    mini.env.SHELL = "/bin/sh";
    const worker = [process.execPath, CLI, "worker", `127.0.0.1:${portOf(home)}`, "mini"];
    // A sandbox can't start inside another. In hive's, a mark that isn't hive's changes nothing.
    if (isSealed()) mini.env.HIVE_SANDBOX = path.join(mini.home, ".profile");
    else worker.unshift(SANDBOX, "-p", '(version 1)(allow default)(deny file-read* (literal "/hive-sandbox-probe"))');
    const running = spawn(worker[0]!, worker.slice(1), { cwd: mini.home, env: mini.env, stdio: "ignore", detached: true });
    t.after(() => {
      try {
        process.kill(-running.pid!, "SIGINT");
      } catch {
        // It has ended.
      }
    });
    const why = "the sandbox for its tests can't start: sandbox-exec: sandbox_apply: Operation not permitted";
    await until("the dispatcher says why", () => said().includes(`mini: can't run the tests: ${why}\n`));
    const run = startTest(t);
    assert.equal(await run.ended, 1, run.said());
    assert.ok(run.said().includes(`mini: ${why}\n`), run.said());
    assert.equal(existsSync(path.join(mini.home, "ran")), false);
  });

  /** Each row is what a worker that started before an update of hive gives worker.sh: no sandbox, or a sandbox with no list of what the agents can't read, which the tests can't read either. */
  const STALE: [what: string, settings: () => string][] = [
    ["no sandbox", () => ""],
    ["a sandbox with nothing hidden", () => sandboxSettings().replace(/^hidden_places='[^']*'\n/m, "") + scriptText("sandbox.sh")],
  ];

  for (const [what, settings] of STALE) {
    test(`on a Mac, worker.sh from a worker that started before an update, which gives it ${what}, runs no tests, and says why`, async (t) => {
      const home = ownHome(t, 'touch "$HOME/ran"');
      const given = settings();
      assert.ok(!given.includes("hidden_places="), "the worker gives no list");
      const { status, stderr } = spawnSync("bash", ["-c", given + scriptText("overdue.sh") + scriptText("worker.sh"), "hive", "mini", "run"], { encoding: "utf8", input: "" });
      assert.deepEqual([status, stderr], [255, "mini: its tests can't be sandboxed, since its worker started before an update of hive. Start it again\n"]);
      assert.equal(existsSync(path.join(home, "ran")), false);
    });
  }
} else if (!existsSync("/etc/hive-tests-user")) { // On a rented machine, these tests run as that user, and nothing is refused.
  test("on a computer without sandbox-exec, a worker takes no runs until its owner has made the file that lets them, and with it the tests run as ever, and the dispatcher and each worker say at the start that they aren't sandboxed", async (t) => {
    const { home, said } = await startDispatcher(t, 'touch "$HOME/ran"');
    assert.ok(said().includes(`Each hive test then waits until it runs again.${UNSANDBOXED}\n`), said());
    const mini = otherComputer(t, tokenOf(home));
    rmSync(path.join(mini.home, ".hive/unsandboxed-tests"));
    const worker = startWorker(mini, portOf(home), "mini");
    const why = "this computer has no sandbox for them, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests on it";
    const refuses = `This machine can't run the tests: ${why}\nTrying again until it works.\n`;
    await until("both say why", () => said().includes(`mini: can't run the tests: ${why}\n`) && worker.said() === refuses);
    const run = startTest(t);
    assert.equal(await run.ended, 0, run.said());
    assert.deepEqual([home, mini.home].map((one) => existsSync(path.join(one, "ran"))), [true, false]);
    assert.ok(!said().includes(TAKES), said());

    letTestsRun(mini.home);
    await until("it takes runs", () => said().includes(TAKES));
    await until("the worker says it takes runs", () => worker.said().endsWith("gives its run back.\n"));
    assert.equal(worker.said(), `${refuses}Taking runs of the tests, as mini.${UNSANDBOXED} Stop it with Ctrl-C, which stops its tests too, and gives its run back.\n`);
  });
}

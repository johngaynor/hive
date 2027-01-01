// Starts hive: install, uninstall, notifier, remote, dispatcher, test
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { hostname, userInfo } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { HiveError } from "../src/error.ts";
import { END } from "../src/factory/factory.ts";
import { uninstallKind } from "../src/launchd.ts";
import type { Kind } from "../src/launchd.ts";
import { dispatcherOf, mayNotEncrypt } from "../src/runner/reach.ts";
import { git } from "../src/git/git.ts";
import { isLocked, saveRun } from "../src/card/run-file.ts";
import { watchOf } from "../src/watch/file.ts";
import { makeWorktree } from "../src/git/worktree.ts";
import { CLI, LIMIT, LOST, NAMED, WAITS, dispatcherIn, hasBegun, isGoing, leadNames, letEnd, otherComputer, ownAddresses, portOf, rowsIn, runsOn, sandboxMark, startDispatcher, startNamed, startedBy, tokenOf } from "./dispatching.ts";
import type { Computer } from "./dispatching.ts";
import { TAKES_AREAS, clonedRepo, fakeGh, ghPull, newRun, setEnv, until, whyRefused } from "./fake-claude.ts";
import { STOPS, workingClaude } from "./fake-cli.ts";
import { fakeTelegram } from "./fake-telegram.ts";
import { heard } from "./heard.ts";
import { remember } from "./leftovers.ts";

/** What the panel's Stop runs, with the pid. */
const STOP = path.join(import.meta.dirname, "../herdr/mods/hive/stop.ts");

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

const DOMAIN = `gui/${process.getuid!()}`;
const serviceOf = (kind: Kind) => `${DOMAIN}/hive.${kind}`;

/** The PATH that launchd gives what it starts. */
const BARE = "/usr/bin:/bin:/usr/sbin:/sbin";

/**
 * A launchctl that notes its calls. An agent is loaded while the file `loaded` is
 * there. Its bootout sends SIGTERM to the process that the file names, if any, and
 * returns before the agent is gone, as the real one can. What waits for that has a
 * process group of its own, or a run that hive ends as overdue in another test file
 * would take it for its own and stop it (see tests-wont-end.test.ts). bash makes
 * that group, since sh can't on every system without a terminal. The agent left
 * from hive web is loaded while the file `web-loaded` is there, and its bootout
 * removes that file at once. Its bootstrap starts no process, but does what the
 * file `starts` says, if that is there.
 */
const launchctlOf = (kind: Kind) => `cd "$HOME/launchd" || exit
echo "$*" >> calls
case "$1 $2" in
  "print ${DOMAIN}") [ ! -e nobody ] ;;
  "print ${serviceOf(kind)}") [ -e loaded ] ;;
  "bootstrap ${DOMAIN}")
    [ ! -e nobody ] || { echo "Bootstrap failed: 125: Domain does not support specified action" >&2; exit 125; }
    [ ! -e broken ] && [ ! -e loaded ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; }
    : > loaded
    [ ! -e starts ] || . ./starts ;;
  "bootout ${serviceOf(kind)}")
    [ ! -e stuck ] || { echo "Boot-out failed: 1: Operation not permitted" >&2; exit 1; }
    pid=$(cat loaded)
    [ -z "$pid" ] || kill -TERM "$pid"
    bash -c 'set -m; { sleep 0.3; while [ -n "$1" ] && kill -0 "$1"; do sleep 0.05; done; rm loaded; } &' launchctl "$pid" > /dev/null 2>&1
    echo "Boot-out failed: 36: Operation now in progress" >&2
    exit 36 ;;
  "print ${DOMAIN}/hive.web") [ -e web-loaded ] ;;
  "bootout ${DOMAIN}/hive.web") rm web-loaded 2> /dev/null || { echo "Boot-out failed: 3: No such process" >&2; exit 3; } ;;
  *) exit 64 ;;
esac`;

interface Mac extends Computer {
  /** What its launchctl knows of. */
  kind: Kind;
  hive: (...args: string[]) => { status: number | null; stdout: string; stderr: string };
  /** Makes a file that the stand-in for launchctl goes by. */
  note: (name: "nobody" | "broken" | "stuck" | "loaded" | "web-loaded" | "starts", text?: string) => void;
  /** What launchctl was called with so far, without the calls that only ask. */
  changes: () => string[];
  plist: string;
  login: string;
}

/** The PATH that a computer's login shell sets: node's folder, the computer's own PATH, and last a folder with a stand-in for claude, since CI has none. A claude that a test puts on the PATH comes before that one. */
function loginPath({ home, env }: Computer): string {
  const last = path.join(home, "last");
  mkdirSync(last);
  writeFileSync(path.join(last, "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  return [path.dirname(process.execPath), env.PATH, last].join(":");
}

/** A Mac with a launchctl, and a login shell that alone sets the PATH on which node and claude are, and the dispatcher's port, which is any that is free. */
function mac(t: TestContext, kind: Kind = "worker", token?: string): Mac {
  const computer = otherComputer(t, token);
  const { home, env, put } = computer;
  const folder = path.join(home, "launchd");
  mkdirSync(folder);
  put("launchctl", launchctlOf(kind));
  put("login", `HIVE_DISPATCHER_PORT=0 PATH='${loginPath(computer)}' exec sh -c "$2"`);
  const login = path.join(home, "bin/login");
  env.SHELL = login;
  env.HIVE_SYSTEM = "darwin"; // CI runs these on Linux too.
  const calls = path.join(folder, "calls");
  return {
    ...computer,
    kind,
    login,
    hive: (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: "utf8", timeout: LIMIT }),
    note: (name, text = "") => writeFileSync(path.join(folder, name), text),
    changes: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter((call) => !call.startsWith("print ")) : []),
    plist: path.join(home, `Library/LaunchAgents/hive.${kind}.plist`),
  };
}

/** What systemctl is given for the timer that ends a rented machine, after `systemctl --user`. */
const TIMES = "enable --now hive.rent-end.timer";

/** What systemctl is given for the worker's unit, after `systemctl --user`. */
const [ASKS, RELOAD, ENABLE, DISABLE, STOPS_IT] = ["show --property=ActiveState hive.worker.service", "daemon-reload", "enable --now hive.worker.service", "disable --now hive.worker.service", "stop hive.worker.service"];

/**
 * A systemctl that notes its calls. The worker runs while the file `loaded` is
 * there, and is in the state that the file `state` names, if that is there, until
 * it is stopped. Its disable, which needs the unit's file, and its stop, which
 * doesn't, send SIGINT to the process that `loaded` names, if any, and return once
 * that is gone, as the real one does for a unit with that KillSignal. With the file
 * `shuts` there, an enable that fails, and a disable or a stop that doesn't, leave a
 * folder of the unit that can't be written.
 */
const SYSTEMCTL = `cd "$HOME/systemd" || exit
echo "$*" >> calls
[ ! -e nobus ] || { echo "Failed to connect to bus: No medium found" >&2; exit 1; }
case "$*" in
  "--user ${ASKS}") if [ -e state ]; then echo "ActiveState=$(cat state)"; elif [ -e loaded ]; then echo ActiveState=active; else echo ActiveState=inactive; fi ;;
  "--user ${RELOAD}") [ ! -e unread ] || { echo "Failed to reload daemon: Connection timed out" >&2; exit 1; } ;;
  "--user ${TIMES}") [ ! -e untimed ] || { echo "Failed to enable unit: The timer is masked." >&2; exit 1; } ;;
  "--user ${ENABLE}")
    [ -e broken ] || exit 0
    [ ! -e shuts ] || chmod 555 ../.config/systemd/user
    echo "Failed to enable unit: Unit is masked." >&2
    exit 1 ;;
  "--user ${DISABLE}" | "--user ${STOPS_IT}")
    [ "$2" = stop ] || [ -e ../.config/systemd/user/hive.worker.service ] || { echo "Failed to disable unit: Unit file hive.worker.service does not exist." >&2; exit 1; }
    [ ! -e stuck ] || { echo "Failed to stop hive.worker.service: Access denied" >&2; exit 1; }
    [ ! -e shuts ] || chmod 555 ../.config/systemd/user
    rm -f state
    [ -e loaded ] || exit 0
    pid=$(cat loaded)
    [ -z "$pid" ] || kill -INT "$pid"
    while [ -n "$pid" ] && kill -0 "$pid" 2> /dev/null; do sleep 0.05; done
    rm loaded ;;
  *) exit 64 ;;
esac`;

/** What loginctl is given to have the user's systemd run from boot on, with nobody signed in. */
const LINGERS = `--no-ask-password enable-linger ${userInfo().username}`;

/** A loginctl that notes its calls, and fails while the file `refused` is there. */
const LOGINCTL = `cd "$HOME/systemd" || exit
echo "$*" >> lingers
[ ! -e refused ] || { echo "Could not enable linger: Interactive authentication required." >&2; exit 1; }`;

interface Linux extends Computer {
  kind: "worker";
  hive: Mac["hive"];
  /** Makes a file that the stand-in for systemctl goes by, or for `refused` that for loginctl. */
  note: (name: "nobus" | "unread" | "untimed" | "broken" | "shuts" | "stuck" | "loaded" | "state" | "refused", text?: string) => void;
  /** What systemctl was called with so far, after `--user`. */
  calls: () => string[];
  /** What loginctl was called with so far. */
  lingers: () => string[];
  unit: string;
  log: string;
  login: string;
}

/** A Linux computer with a systemctl and a loginctl, and a login shell as that of mac. */
function linux(t: TestContext, token?: string): Linux {
  const computer = otherComputer(t, token);
  const { home, env, put } = computer;
  const folder = path.join(home, "systemd");
  mkdirSync(folder);
  put("systemctl", SYSTEMCTL);
  put("loginctl", LOGINCTL);
  put("login", `PATH='${loginPath(computer)}' exec sh -c "$2"`);
  const login = path.join(home, "bin/login");
  env.SHELL = login;
  env.HIVE_SYSTEM = "linux";
  const noted = (file: string) => (existsSync(path.join(folder, file)) ? readFileSync(path.join(folder, file), "utf8").trim().split("\n") : []);
  return {
    ...computer,
    kind: "worker",
    login,
    hive: (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: "utf8", timeout: LIMIT }),
    note: (name, text = "") => writeFileSync(path.join(folder, name), text),
    calls: () => noted("calls").map((call) => call.replace(/^--user /, "")),
    lingers: () => noted("lingers"),
    unit: path.join(home, ".config/systemd/user/hive.worker.service"),
    log: path.join(home, ".hive/worker.log"),
  };
}

/** A Mac for the dispatcher, where each run does `just`. This process has its home folder too, as hive test there does. */
function dispatcherMac(t: TestContext, just: string): Mac {
  const mini = mac(t, "dispatcher");
  mini.put("just", TAKES_AREAS + just);
  setEnv(t, "HOME", mini.home);
  setEnv(t, "SHELL", mini.login);
  return mini;
}

/** Starts the dispatcher from the plist, and waits until it can take runs. */
async function launchDispatcher(mini: Mac): Promise<Launched> {
  const launched = launch(mini);
  await until("the dispatcher can take runs", () => existsSync(path.join(mini.home, ".hive/dispatcher/port")), 30);
  return launched;
}

/** Runs hive install or hive uninstall while what launchd started runs. It isn't mini.hive, which holds up this process. What launchd started is this one's child here, and would count as running until it is asked how that ended. */
async function whileItRuns({ home, env, kind }: Mac | Linux, command: "install" | "uninstall"): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const running = spawn(process.execPath, [CLI, command, kind], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, [status]] = await Promise.all([text(running.stdout), text(running.stderr), once(running, "close")]);
  return { status: status as number | null, stdout, stderr };
}

const remove = (computer: Mac | Linux) => whileItRuns(computer, "uninstall");

/** The whole plist of an agent called `name`, that runs `command` in `folder`. Only those of the dispatcher, the notifier and hive remote are told by a variable that launchd started them. */
const agentOf = ({ home, login }: Mac, name: string, command: string, folder: string, keepAlive: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>Label</key>
<string>hive.${name}</string>
<key>ProgramArguments</key>
<array>
<string>${login}</string>
<string>-lc</string>
<string>exec node '${CLI}' ${command}</string>
</array>
<key>EnvironmentVariables</key>
<dict>
<key>SHELL</key>
<string>${login}</string>${["dispatcher", "notifier", "remote"].includes(name) ? "\n<key>HIVE_FROM_LAUNCHD</key>\n<string>1</string>" : ""}
</dict>
<key>WorkingDirectory</key>
<string>${folder}</string>
<key>StandardOutPath</key>
<string>${home}/.hive/${name}.log</string>
<key>StandardErrorPath</key>
<string>${home}/.hive/${name}.log</string>
<key>RunAtLoad</key>
<true/>
${keepAlive}<key>ProcessType</key>
<string>Interactive</string>
<key>ExitTimeOut</key>
<integer>30</integer>
</dict>
</plist>
`;
const plistOf = (mini: Mac, command: string) => agentOf(mini, "worker", `worker ${command}`, mini.home, "<key>KeepAlive</key>\n<true/>\n");
const AFTER_ERROR = "<key>KeepAlive</key>\n<dict>\n<key>SuccessfulExit</key>\n<false/>\n</dict>\n";
const dispatcherPlistOf = (mini: Mac) => agentOf(mini, "dispatcher", "dispatcher", mini.home, AFTER_ERROR);
const watchPlistOf = (mini: Mac, name: string, repo: string) => agentOf(mini, name, "watch", repo, "");

/** The files in the folder that launchd reads at login. */
const installedOn = ({ plist }: Mac) => (existsSync(path.dirname(plist)) ? readdirSync(path.dirname(plist)).sort() : []);

/** Starts what the plist says as launchd does: in a process group of its own, with its output in the log, and with nothing of this environment but the mark of hive's sandbox, which the tests may be in. */
function startAsLaunchd({ home, login }: Mac, plist: string) {
  const text = readFileSync(plist, "utf8");
  const plain = (xml: string) => xml.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  const strings = /<array>(.*?)<\/array>/s.exec(text)![1]!.matchAll(/<string>(.*?)<\/string>/gs);
  const [shell, ...args] = [...strings].map(([, text]) => plain(text!));
  const cwd = plain(/<key>WorkingDirectory<\/key>\n<string>(.*?)<\/string>/s.exec(text)![1]!);
  const own = /<key>EnvironmentVariables<\/key>\n<dict>(.*?)<\/dict>/s.exec(text)![1]!.matchAll(/<key>(.*?)<\/key>\n<string>(.*?)<\/string>/gs);
  const { username } = userInfo();
  const log = openSync(plain(/<key>StandardOutPath<\/key>\n<string>(.*?)<\/string>/s.exec(text)![1]!), "a");
  try {
    return spawn(shell!, args, { cwd, env: { HOME: home, USER: username, LOGNAME: username, SHELL: login, PATH: BARE, ...sandboxMark(), ...Object.fromEntries([...own].map(([, name, value]) => [name!, plain(value!)])) }, stdio: ["ignore", log, log], detached: true });
  } finally {
    closeSync(log); // The process has its own.
  }
}

interface Launched {
  pid: number;
  ended: Promise<unknown[]>;
}

/** Starts what the plist of the agent has, as launchd does. */
function launch(mini: Mac): Launched {
  const launched = startAsLaunchd(mini, mini.plist);
  return { pid: launched.pid!, ended: once(launched, "close") };
}

test("hive install worker has launchd start the worker now, at login and each time that it ends, and one with another address and name takes its place", async (t) => {
  const mini = mac(t, "worker");
  const log = path.join(mini.home, ".hive/worker.log");
  mkdirSync(path.dirname(log), { recursive: true });
  writeFileSync(log, "from before\n", { mode: 0o644 });
  const first = mini.hive("install", "worker", "100.64.0.1", "mini");
  assert.deepEqual([first.status, first.stderr], [0, ""]);
  assert.match(first.stdout, /^The worker mini has started, /);
  assert.ok(first.stdout.includes(log), first.stdout);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "'100.64.0.1' 'mini'"));
  const load = `bootstrap ${DOMAIN} ${mini.plist}`;
  assert.deepEqual(mini.changes(), [load]);
  assert.deepEqual([statSync(log).mode & 0o777, readFileSync(log, "utf8")], [0o600, "from before\n"]);

  const second = mini.hive("install", "worker", "100.64.0.2:5000"); // It goes by its hostname.
  assert.deepEqual([second.status, second.stderr], [0, ""]);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "'100.64.0.2:5000'"));
  assert.deepEqual(mini.changes(), [load, `bootout ${serviceOf("worker")}`, load]);
  assert.deepEqual(readdirSync(path.dirname(mini.plist)), ["hive.worker.plist"]);
});

/** Each row is a kind of process that is installed with nobody signed in, what it is given, what hive says of it, and its plist. */
const NOBODY: [kind: Kind, args: string[], says: RegExp, plist: (mini: Mac) => string][] = [
  ["worker", ["100.64.0.1", "mini"], /^Nobody is signed in on this computer's screen, so the worker mini starts at the next login/, (mini) => plistOf(mini, "'100.64.0.1' 'mini'")],
  ["remote", [], /^Nobody is signed in on this computer's screen, so hive remote starts at the next login, and again each time that it crashes or ends with an error\. What it says goes to /, (mini) => agentOf(mini, "remote", "remote", mini.home, AFTER_ERROR)],
];

for (const [kind, args, says, plist] of NOBODY) {
  test(`with nobody signed in on the screen, hive install ${kind} says that it starts at the next login, and hive uninstall ${kind} removes it all the same`, async (t) => {
    const mini = mac(t, kind);
    mini.note("nobody");
    const { status, stdout, stderr } = mini.hive("install", kind, ...args);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.match(stdout, says);
    assert.equal(readFileSync(mini.plist, "utf8"), plist(mini));
    assert.equal(mini.hive("uninstall", kind).status, 0);
    assert.ok(!existsSync(mini.plist));
  });
}

/** What hive install worker says when the network of the address that `where` names may not encrypt. */
const unencrypted = (where: string) => `Warning: the workers' token and your code cross the network of ${where} unencrypted, unless something else encrypts it, such as a VPN. Others on that network may read them, or answer in the dispatcher's place and run commands on this computer. ${ADVICE}`;

const ADVICE = "Have the dispatcher listen on its computer's Tailscale address instead, and give this worker that one.\n";

/** What the names in WARNED lead to, but for localhost and gone.invalid, which the system looks up. */
const LEADS = { "mac.local": ["100.64.0.1", "192.168.1.5"], "slow.local": null };

/** Each row is an address for hive install worker, and all that it says on stderr. No row needs a network. */
const WARNED: [address: string, says: string | RegExp][] = [
  ["192.168.1.5", unencrypted("192.168.1.5")],
  ["mac.local", unencrypted("mac.local (192.168.1.5)")],
  ["slow.local", `Warning: hive can't tell whether the network of slow.local encrypts what crosses it, since the name can't be looked up: there was no answer in 2 seconds. ${ADVICE}`],
  ["gone.invalid", new RegExp(`^Warning: hive can't tell whether the network of gone\\.invalid encrypts what crosses it, since the name can't be looked up: .+\\. ${ADVICE}$`)],
  ["127.0.0.1", ""],
  ["[::1]", ""],
  ["localhost", ""],
  ["100.64.0.1", ""],
  ["[fd7a:115c:a1e0::1]", ""],
];

for (const [address, says] of WARNED) {
  test(`on a Mac, hive install worker ${address} ${says === "" ? "warns of nothing" : "warns of the network"}, and installs the worker`, async (t) => {
    const mini = mac(t, "worker");
    leadNames(mini, LEADS);
    const { status, stdout, stderr } = mini.hive("install", "worker", address, "mini");
    assert.equal(status, 0, stderr);
    if (typeof says === "string") assert.equal(stderr, says);
    else assert.match(stderr, says);
    assert.match(stdout, /^The worker mini has started, /);
    assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, `'${address}' 'mini'`));
  });
}

/** Makes a repo in the home folder, where the tests run hive. */
const withRepo = ({ home }: Computer) => void git(home, "init", "--quiet", "repo");

const noNode = ({ put }: Computer) => put("login", 'PATH=/nowhere; eval "$2"');

/** Has the login shell find node and no claude, also where this computer has one, after it does `first`. */
function noClaude({ home, put }: Computer, first = ":"): void {
  const only = path.join(home, "only-node");
  mkdirSync(only);
  symlinkSync(process.execPath, path.join(only, "node"));
  put("login", `${first}; PATH='${only}'; eval "$2"`);
}

/** What noClaude's login shell does first to become a bash whose profile exports a function claude. A bash that it starts by the name sh gets that function too, as on a Mac. CI's sh is dash, which takes in no function. */
const EXPORTS = `exec bash -c 'claude() { :; }; export -f claude; PATH="$HOME/only-node"; eval "$0"' "$2"`;

/** Has the login shell find node, and never answer whether it finds claude. hive waits a twentieth of its limit for that answer alone. */
function hangsOnClaude({ home, env, put }: Computer): void {
  put("login", `case "$2" in *claude*) exec sleep 120 ;; esac; PATH='${path.dirname(process.execPath)}'; eval "$2"`);
  const module = path.join(home, "sooner.mjs");
  writeFileSync(module, `import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const { spawnSync } = child;
child.spawnSync = (file, args, options) => spawnSync(file, args, args?.[0] === "-lc" && args[1].includes("claude") ? { ...options, timeout: options.timeout / 20 } : options);
syncBuiltinESMExports();
`);
  env.NODE_OPTIONS = `--import=${pathToFileURL(module)}`;
}

/** Has only git and the computer's own stand-ins on the PATH, without the one for `command`. */
function without(command: "launchctl" | "systemctl" | "loginctl",{ home, env, put }: Computer): void {
  rmSync(path.join(home, "bin", command), { force: true });
  put("git", `PATH='${process.env.PATH}' exec git "$@"`);
  env.PATH = path.join(home, "bin");
}

const noLaunchctl = (mini: Computer) => without("launchctl", mini);

/** Makes the space acme in the home folder, with a link in its `repos` for each of `links`, by name, to the folder given. Gives back the space's folder. */
function withSpace({ home }: Mac, links: Record<string, string>): string {
  const space = path.join(home, ".hive/spaces/acme");
  mkdirSync(path.join(space, "repos"), { recursive: true });
  for (const [name, folder] of Object.entries(links)) symlinkSync(folder, path.join(space, "repos", name));
  return space;
}

/** All that hive install watch says when the space that withSpace makes has no repo. */
const noRepoIn = ({ home }: Mac) => `Nothing is installed, since the space ${home}/.hive/spaces/acme has no repo.\n`;

/** Has nobody read `folder` or reach what is in it, or with another `mode` what that leaves. Gives back what undoes that, or the home folder couldn't be cleared away. */
function shut(folder: string, mode = 0o000): () => void {
  chmodSync(folder, mode);
  return () => chmodSync(folder, 0o755);
}

/** What hive install watch says of `folder` in the home folder when it can't read the spaces, up to which read failed. */
const unreadIn = (folder: string) => ({ home }: Mac) => `Nothing is installed, since hive can't tell which repos ${home}/${folder} stands for: EACCES: permission denied, `;

/** Each row is what hive doesn't install, why, what makes it so, which may give back a function that undoes it, what it is given, what it says, and the calls that change something. */
const REFUSED: [kind: "worker" | "remote" | "watch", why: string, set: (mini: Mac, t: TestContext) => unknown, args: string[], says: string | ((mini: Mac) => string), changes: (mini: Mac) => string[]][] = [
  ["worker", "the address is none", () => {}, ["http://mac.local", "mini"], "http://mac.local is no address of a dispatcher.", () => []],
  ["worker", "no worker can have the name", () => {}, ["100.64.0.2", "my mini"], "A worker can't be called my mini.", () => []],
  ["worker", "a login shell finds no node, though this terminal does", noNode, ["100.64.0.2", "mini"], "node isn't installed, or isn't on the PATH of a login shell", () => []],
  ["worker", "there is no launchctl", noLaunchctl, ["100.64.0.2", "mini"], "there is no launchctl here", () => []],
  ["worker", "launchctl can't load it", ({ note }) => note("broken"), ["100.64.0.2", "mini"], "Bootstrap failed: 5: Input/output error", ({ plist }) => [`bootstrap ${DOMAIN} ${plist}`]],
  ["remote", "launchctl can't load it", ({ note }) => note("broken"), [], "launchd couldn't start the hive remote, so it isn't installed: Bootstrap failed: 5: Input/output error", ({ plist }) => [`bootstrap ${DOMAIN} ${plist}`]],
  ["watch", "a folder after a good one is in no checkout", withRepo, ["repo", "launchd"], "launchd is in no git checkout", () => []],
  ["watch", "a folder doesn't exist", withRepo, ["repo", "gone"], "gone is in no git checkout", () => []],
  ["watch", "a repo's main folder is bare", ({ home }, t) => void git(clonedRepo(t).origin, "worktree", "add", "--quiet", "--detach", path.join(home, "tree")), ["tree"], "origin.git, is no checkout", () => []],
  ["watch", "a login shell finds no node, though this terminal does", (mini) => (withRepo(mini), noNode(mini)), ["repo"], "node isn't installed, or isn't on the PATH of a login shell", () => []],
  ["watch", "a login shell finds node but no claude", (mini) => (withRepo(mini), noClaude(mini)), ["repo"], "Nothing is installed, since claude isn't installed, or isn't on the PATH of a login shell, which on a Mac is set in ~/.zprofile.\n", () => []],
  ["watch", "a login shell has claude only as a function of its own, which no other program can start", (mini) => (withRepo(mini), noClaude(mini, "claude() { :; }")), ["repo"], "Nothing is installed, since claude isn't installed, or isn't on the PATH of a login shell, which on a Mac is set in ~/.zprofile.\n", () => []],
  ["watch", "a login shell has claude only as a function that it exports", (mini) => (withRepo(mini), noClaude(mini, EXPORTS)), ["repo"], "Nothing is installed, since claude isn't installed, or isn't on the PATH of a login shell, which on a Mac is set in ~/.zprofile.\n", () => []],
  ["watch", "a login shell finds node and then hangs when it is asked for claude", (mini) => (withRepo(mini), hangsOnClaude(mini)), ["repo"], ({ login }) => `Nothing is installed, since the login shell ${login} didn't say in 30 seconds whether it finds claude.\n`, () => []],
  ["watch", "the login shell isn't there", (mini) => (withRepo(mini), rmSync(mini.login)), ["repo"], ({ login }) => `Nothing is installed, since the login shell ${login} can't be run: spawnSync ${login} ENOENT.\n`, () => []],
  ["watch", "there is no launchctl", (mini) => (withRepo(mini), noLaunchctl(mini)), ["repo"], "there is no launchctl here", () => []],
  ["watch", "a space after a good folder has no repo", (mini) => (withRepo(mini), withSpace(mini, {})), ["repo", ".hive/spaces/acme"], noRepoIn, () => []],
  ["watch", "a space's only link leads to no checkout", (mini) => (withRepo(mini), withSpace(mini, { web: path.join(mini.home, "launchd") })), ["repo", ".hive/spaces/acme"], noRepoIn, () => []],
  ["watch", "a folder among the spaces doesn't exist", (mini) => (withRepo(mini), withSpace(mini, {})), ["repo", ".hive/spaces/gone"], "gone is in no git checkout", () => []],
  ["watch", "the repos of a space can't be read", (mini) => (withRepo(mini), shut(path.join(withSpace(mini, {}), "repos"))), ["repo", ".hive/spaces/acme"], unreadIn(".hive/spaces/acme"), () => []],
  ["watch", "a space's folder can't be looked at", (mini) => (withRepo(mini), shut(path.dirname(withSpace(mini, {})))), ["repo", ".hive/spaces/acme"], unreadIn(".hive/spaces/acme"), () => []],
  ["watch", "a folder is in no checkout, and hive can't look for the spaces", (mini) => (withRepo(mini), withSpace(mini, {}), shut(path.join(mini.home, ".hive"))), ["repo", "launchd"], unreadIn("launchd"), () => []],
];

for (const [kind, why, set, args, says, changes] of REFUSED) {
  test(`hive install ${kind} says why and installs nothing when ${why}`, async (t) => {
    const mini = mac(t, kind === "watch" ? "worker" : kind);
    const undo = set(mini, t);
    const { status, stdout, stderr } = mini.hive("install", kind, ...args);
    if (typeof undo === "function") undo();
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.includes(typeof says === "string" ? says : says(mini)) && !stderr.includes("    at "), stderr);
    assert.deepEqual(installedOn(mini), []);
    assert.deepEqual(mini.changes(), changes(mini));
  });
}

/** Each row is what is installed where a login shell finds no claude, on which computer, and what it is given. */
const NEEDS_NO_CLAUDE: [kind: Kind, on: "a Mac" | "Linux", args: string[]][] = [
  ["worker", "a Mac", ["100.64.0.1", "mini"]],
  ["dispatcher", "a Mac", []],
  ["notifier", "a Mac", []],
  ["remote", "a Mac", []],
  ["worker", "Linux", ["100.64.0.1", "box"]],
];

for (const [kind, on, args] of NEEDS_NO_CLAUDE) {
  test(`on ${on}, hive install ${kind} installs it also when a login shell finds no claude`, async (t) => {
    const computer = on === "Linux" ? linux(t) : mac(t, kind);
    noClaude(computer);
    const { status, stderr } = computer.hive("install", kind, ...args);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.ok(existsSync("unit" in computer ? computer.unit : computer.plist));
  });
}

/** Checks that a watch is installed for each of `repos`, given by their main folders, and for no other, each with a log that only the user can read. Gives back all that hive install watch says of them, in their order. */
function saysOfWatches(mini: Mac, repos: string[]): string {
  const files = installedOn(mini);
  assert.equal(files.length, repos.length, files.join(", "));
  const logs = new Map(files.map((file) => {
    const name = /^hive\.(watch\.repo-[0-9a-f]+)\.plist$/.exec(file)![1]!;
    const text = readFileSync(path.join(path.dirname(mini.plist), file), "utf8");
    const repo = repos.find((one) => text.includes(`<string>${one}</string>`)) ?? "none of the repos";
    assert.equal(text, watchPlistOf(mini, name, repo));
    const log = path.join(mini.home, `.hive/${name}.log`);
    assert.equal(statSync(log).mode & 0o777, 0o600);
    return [repo, log];
  }));
  return `From the next login on, a watch starts at each login for each of these repos. What it says goes to the file after it:
${repos.map((repo) => `  ${repo}: ${logs.get(repo)}\n`).join("")}None was started now. To start one before that, run node ${CLI} watch in the repo. To have them start at login no more:
  node ${CLI} uninstall watch ${repos.map((repo) => `"${repo}"`).join(" ")}
`;
}

test("hive install watch has launchd start a watch at login in the main folder of each repo, also of two with the same name, and starts none now", async (t) => {
  const [one, two] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  const inside = path.join(one, "docs");
  mkdirSync(inside);
  const { folder: card } = makeWorktree(one, "A card");
  const mini = mac(t);
  const { status, stdout, stderr } = mini.hive("install", "watch", inside, card, two);
  assert.deepEqual([status, stderr], [0, ""]);

  assert.equal(stdout, saysOfWatches(mini, [one, two]));
  assert.deepEqual(mini.changes(), []);

  const files = installedOn(mini);
  assert.equal(mini.hive("install", "watch", one).status, 0);
  assert.deepEqual([installedOn(mini), mini.changes()], [files, []], "installing one again takes the place of its own only");
});

test("hive install watch with a space's folder installs a watch for each of the space's repos, one for a repo that is named too, and says that a repo added later gets none", async (t) => {
  const [web, api] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = mac(t);
  const space = withSpace(mini, { web, api });
  const later = "A repo that is added to the space acme later gets no watch by this. Run this again then.\n";
  const alone = mini.hive("install", "watch", space);
  assert.deepEqual([alone.status, alone.stderr], [0, ""]);
  assert.equal(alone.stdout, saysOfWatches(mini, [api, web]) + later); // In the order of the links' names.

  const mixed = mini.hive("install", "watch", web, space, space);
  assert.deepEqual([mixed.status, mixed.stderr], [0, ""]);
  assert.equal(mixed.stdout, saysOfWatches(mini, [web, api]) + later);
});

test("hive uninstall watch removes it for the repos named, or for all, leaves what runs and the worker alone, and says when there is none", async (t) => {
  const [one, two, three] = [clonedRepo(t).checkout, clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = mac(t);
  assert.equal(mini.hive("install", "worker", "100.64.0.2", "mini").status, 0);
  const before = mini.changes();
  assert.equal(mini.hive("install", "watch", one, two, three).status, 0);
  const all = installedOn(mini);
  const repos = () => installedOn(mini).flatMap((file) => [one, two, three].filter((repo) => readFileSync(path.join(path.dirname(mini.plist), file), "utf8").includes(`<string>${repo}</string>`))).sort();

  const removed = mini.hive("uninstall", "watch", one);
  assert.deepEqual([removed.status, removed.stderr], [0, ""]);
  assert.deepEqual(repos(), [two, three].sort());
  const none = mini.hive("uninstall", "watch", two, one);
  assert.deepEqual([none.status, none.stdout, none.stderr], [1, "", `No watch is installed for ${one}, so nothing is removed.\n`]);
  assert.deepEqual(repos(), [two, three].sort());

  rmSync(two, { recursive: true });
  assert.equal(mini.hive("uninstall", "watch", two).status, 0, "its folder has gone since");
  assert.deepEqual(repos(), [three]);
  assert.equal(mini.hive("install", "watch", one).status, 0);
  const rest = mini.hive("uninstall", "watch");
  assert.deepEqual([rest.status, rest.stderr], [0, ""]);
  assert.ok(all.includes("hive.worker.plist"));
  assert.deepEqual(installedOn(mini), ["hive.worker.plist"]);
  const again = mini.hive("uninstall", "watch");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No watch is installed on this computer, so there is none to remove.\n"]);
  assert.deepEqual(mini.changes(), before);
});

test("hive uninstall watch with a space's folder removes the watch of each of the space's repos that has one, and leaves that of a repo outside it, which goes by its old folder also when the spaces can't be read", async (t) => {
  const [web, api, added, outside] = [clonedRepo(t).checkout, clonedRepo(t).checkout, clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = mac(t);
  const space = withSpace(mini, { web, api });
  assert.equal(mini.hive("install", "watch", space, outside).status, 0);
  withSpace(mini, { added });

  const removed = mini.hive("uninstall", "watch", space);
  assert.deepEqual([removed.status, removed.stderr], [0, ""]);
  assert.equal(removed.stdout, `No watch starts at login any more for:\n  ${api}\n  ${web}\nOne that runs now goes on until you stop it.\n`); // In the order of the links' names.
  saysOfWatches(mini, [outside]);

  rmSync(outside, { recursive: true });
  const undo = shut(path.join(mini.home, ".hive"));
  const gone = mini.hive("uninstall", "watch", outside);
  undo();
  assert.deepEqual([gone.status, gone.stderr], [0, ""]);
  assert.deepEqual(installedOn(mini), []);
});

test("hive install watch and hive uninstall watch with a space's folder say which of its repos they pass over, since hive runs no git there, and why", async (t) => {
  const [web, api] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = mac(t);
  const space = withSpace(mini, { web, api });
  const worktree = makeWorktree(web, "A card").folder;
  const commondir = path.join(web, ".git/commondir");
  writeFileSync(commondir, "");
  const why = whyRefused(web);
  const added = mini.hive("install", "watch", space, space);
  assert.deepEqual([added.status, added.stderr], [0, ""]);
  assert.equal(added.stdout, `${saysOfWatches(mini, [api])}A repo that is added to the space acme later gets no watch by this. Run this again then.\nrepos/web of the space acme is passed over, since hive can't use that link: ${why} Run this again after that, unless its repo has a watch by then.\n`);

  rmSync(commondir);
  assert.equal(mini.hive("install", "watch", web).status, 0);
  writeFileSync(commondir, "");
  const kept = `repos/web of the space acme is passed over, since hive can't use that link: ${why} If its repo still has a watch then, run this again.\n`;
  const removed = mini.hive("uninstall", "watch", space);
  assert.deepEqual([removed.status, removed.stderr], [0, ""]);
  assert.equal(removed.stdout, `No watch starts at login any more for:\n  ${api}\nOne that runs now goes on until you stop it.\n${kept}`);
  const none = mini.hive("uninstall", "watch", space);
  assert.deepEqual([none.status, none.stdout, none.stderr], [1, "", `No watch is installed for any other repo of the space ${space}, so nothing is removed. ${kept}`]);
  saysOfWatches(mini, [web]);

  assert.equal(mini.hive("install", "watch", api).status, 0);
  const both = mini.hive("uninstall", "watch", space, worktree); // git works in the worktree, so by it the watch of web goes.
  assert.deepEqual([both.status, both.stderr], [0, ""]);
  assert.equal(both.stdout, `No watch starts at login any more for:\n  ${api}\n  ${web}\nOne that runs now goes on until you stop it.\n${kept}`);
  assert.deepEqual(installedOn(mini), []);
});

/** Each row is why hive removes no watch for the space that withSpace makes, what makes it so, which may give back a function that undoes it, and how what it says starts. */
const KEPT: [why: string, set: (mini: Mac, t: TestContext) => unknown, says: (space: string) => string][] = [
  ["the space has no repo", (mini) => withSpace(mini, {}), (space) => `Nothing is removed, since the space ${space} has no repo.\n`],
  ["no repo of the space has a watch", (mini, t) => withSpace(mini, { web: clonedRepo(t).checkout }), (space) => `No watch is installed for any repo of the space ${space}, so nothing is removed.\n`],
  ["the repos of the space can't be read", (mini) => shut(path.join(withSpace(mini, {}), "repos")), (space) => `Nothing is removed, since hive can't tell which repos ${space} stands for: EACCES: permission denied, `],
];

for (const [why, set, says] of KEPT) {
  test(`hive uninstall watch says why and removes no watch, also of a repo named beside the space, when ${why}`, async (t) => {
    const [beside, other] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
    const mini = mac(t);
    assert.equal(mini.hive("install", "watch", beside, other).status, 0);
    const undo = set(mini, t);
    const space = path.join(mini.home, ".hive/spaces/acme");
    const alone = mini.hive("uninstall", "watch", space);
    const mixed = mini.hive("uninstall", "watch", beside, space);
    if (typeof undo === "function") undo();
    for (const { status, stdout, stderr } of [alone, mixed]) {
      assert.deepEqual([status, stdout], [1, ""]);
      assert.ok(stderr.startsWith(says(space)) && stderr.trim().split("\n").length === 1, stderr);
    }
    saysOfWatches(mini, [beside, other]);
  });
}

for (const [how, stop] of STOPS) {
  test(`a watch that launchd started from its plist is stopped with its session by ${how}`, async (t) => {
    const claude = workingClaude(t);
    fakeGh(t).set({ "card/a-card": ghPull({ mergeable: "CONFLICTING" }) });
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, "A card");
    saveRun({ ...newRun("A card", folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
    const mini = mac(t);
    assert.equal(mini.hive("install", "watch", checkout).status, 0);

    const watch = startAsLaunchd(mini, path.join(path.dirname(mini.plist), installedOn(mini)[0]!));
    const ended = once(watch, "close");
    await until("the session is at work", () => existsSync(claude.started), 30);
    assert.equal(watchOf(checkout)?.pid, watch.pid);
    remember();
    stop(watch.pid!);
    assert.deepEqual(await ended, [130, null]);
    assert.deepEqual([existsSync(claude.ended), isLocked(folder), watchOf(checkout)], [true, false, null]);
  });
}

test("hive uninstall worker stops the worker that launchd started from the plist, whose run goes back, and then there is none to remove", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = startNamed(t, "a");
  await until("a runs", () => hasBegun(home, "a"), 30);
  const mini = mac(t, "worker", tokenOf(home));
  const name = "it's\\a&b<c\\\\";
  assert.equal(mini.hive("install", "worker", `127.0.0.1:${portOf(home)}`, name).status, 0);

  const { pid, ended } = launch(mini);
  mini.note("loaded", String(pid));
  await until("it takes runs", () => said().includes(`${name}: takes runs.\n`), 30);
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"), 30);

  remember();
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The worker has stopped, and doesn't start by itself any more.\n", stderr: "" });
  assert.deepEqual(await ended, [130, null], "the signal reached hive itself, and not a shell around it");
  assert.ok(!isGoing(startedBy(mini.home, "b")));
  assert.ok(!existsSync(mini.plist));
  await until("b goes back", () => b.said().endsWith(`${runsOn(name)}The worker on ${name} was stopped, so the run goes back in the queue.\n`));
  for (const run of [a, b]) {
    letEnd(home, run.name);
    assert.equal(await run.ended, 0, run.said());
  }
  assert.deepEqual(rowsIn(home).map(([, how]) => how), ["passed", "passed"]);

  const again = mini.hive("uninstall", "worker");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No worker is installed on this computer, so there is none to remove.\n"]);
});

test("hive install dispatcher has launchd start the dispatcher now, at login and when it ends with an error", async (t) => {
  const mini = mac(t, "dispatcher");
  const { status, stdout, stderr } = mini.hive("install", "dispatcher");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^The dispatcher has started, /);
  assert.ok(stdout.includes(path.join(mini.home, ".hive/dispatcher.log")), stdout);
  assert.equal(readFileSync(mini.plist, "utf8"), dispatcherPlistOf(mini));
  assert.deepEqual(mini.changes(), [`bootstrap ${DOMAIN} ${mini.plist}`]);
});

test("a dispatcher that runs already goes on after hive install dispatcher and hive uninstall dispatcher, which say so, and the one that launchd starts ends well", async (t) => {
  const mini = dispatcherMac(t, "exit 0");
  const own = await dispatcherIn(mini.home);
  const installed = mini.hive("install", "dispatcher");
  assert.deepEqual([installed.status, installed.stderr], [0, ""]);
  assert.match(installed.stdout, /^A dispatcher runs already on this computer, so that one goes on\. /);
  assert.deepEqual(await launch(mini).ended, [0, null]);
  assert.equal(dispatcherOf()?.pid, own.process.pid);
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The dispatcher doesn't start by itself any more. One that launchd didn't start still runs, and goes on.\n", stderr: "" });
  assert.equal(dispatcherOf()?.pid, own.process.pid);
});

test("hive install notifier has launchd start the notifier now, at login and when it ends with an error, and hive uninstall notifier removes it", async (t) => {
  const mini = mac(t, "notifier");
  const { status, stdout, stderr } = mini.hive("install", "notifier");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^The notifier has started, /);
  assert.ok(stdout.includes(path.join(mini.home, ".hive/notifier.log")), stdout);
  assert.equal(readFileSync(mini.plist, "utf8"), agentOf(mini, "notifier", "notifier", mini.home, AFTER_ERROR));
  assert.deepEqual(mini.changes(), [`bootstrap ${DOMAIN} ${mini.plist}`]);
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The notifier has stopped, and doesn't start by itself any more.\n", stderr: "" });
  assert.ok(!existsSync(mini.plist));
  assert.deepEqual(mini.changes(), [`bootstrap ${DOMAIN} ${mini.plist}`, `bootout ${serviceOf("notifier")}`]);
  const again = mini.hive("uninstall", "notifier");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No notifier is installed on this computer, so there is none to remove.\n"]);
});

test("a notifier that runs already goes on after hive install notifier and hive uninstall notifier, which say so, and the one that launchd starts ends with 0", async (t) => {
  const mini = mac(t, "notifier");
  const telegram = fakeTelegram(t);
  const own = spawn(process.execPath, [CLI, "notifier"], { cwd: mini.home, env: { ...mini.env, ...telegram.env }, stdio: ["ignore", "pipe", "pipe"] });
  const { said, has } = heard("hive notifier", own);
  t.after(() => void own.kill("SIGKILL"));
  await has("Ctrl-C", 10);
  assert.equal(own.exitCode, null, said());

  const installed = mini.hive("install", "notifier");
  assert.deepEqual([installed.status, installed.stderr], [0, ""]);
  assert.match(installed.stdout, /^A notifier runs already on this computer, so that one goes on\. /);
  assert.deepEqual(await launch(mini).ended, [0, null]);
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The notifier doesn't start by itself any more. One that launchd didn't start still runs, and goes on.\n", stderr: "" });
  assert.equal(own.exitCode, null);
  own.kill("SIGTERM");
  assert.deepEqual(await once(own, "close"), [130, null]);
});

test("hive install remote has launchd start hive remote now, at login and when it ends with an error, and says where its output goes and how to take it out", async (t) => {
  const mini = mac(t, "remote");
  const { status, stdout, stderr } = mini.hive("install", "remote");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.equal(stdout, `The hive remote has started, and starts again at each login and each time that it crashes or ends with an error. What it says goes to ${mini.home}/.hive/remote.log. To stop it and have it start no more:\n  node ${CLI} uninstall remote\n`);
  assert.equal(readFileSync(mini.plist, "utf8"), agentOf(mini, "remote", "remote", mini.home, AFTER_ERROR));
  assert.deepEqual(mini.changes(), [`bootstrap ${DOMAIN} ${mini.plist}`]);
});

/** What launchd's own hive remote couldn't start with if no other ran, which is no reason for launchd to start it again while one does. */
const CANT_START: ((mini: Mac) => void)[] = [
  (mini) => setRemotePort(mini, 70000),
  (mini) => {
    setRemotePort(mini, 0);
    writeFileSync(path.join(mini.home, ".hive/address"), "mac.local\n");
  },
  ({ home }) => {
    rmSync(path.join(home, ".hive/address"));
    mkdirSync(path.join(home, ".hive/address"));
  },
];

test("a hive remote that runs already goes on after hive install remote and hive uninstall remote, which say so, and the one that launchd starts ends with 0, also when its port or address can't be used", async (t) => {
  const mini = mac(t, "remote");
  const own = spawn(process.execPath, [CLI, "remote"], { cwd: mini.home, env: { ...mini.env, HIVE_REMOTE_PORT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  const { said, has } = heard("hive remote", own);
  t.after(() => void own.kill("SIGKILL"));
  await has("Ctrl-C", 30);

  const installed = mini.hive("install", "remote");
  assert.deepEqual([installed.status, installed.stderr], [0, ""]);
  assert.match(installed.stdout, /^A hive remote runs already on this computer, so that one goes on\. From the next login, hive remote starts by itself, /);
  assert.deepEqual(await launch(mini).ended, [0, null]);
  for (const set of CANT_START) {
    set(mini);
    assert.deepEqual(await launch(mini).ended, [0, null], logOfRemote(mini));
  }
  assert.equal(logOfRemote(mini), "A hive remote is running already on this computer. To run it here instead, stop that one first.\n".repeat(1 + CANT_START.length));
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The hive remote doesn't start by itself any more. One that launchd didn't start still runs, and goes on.\n", stderr: "" });
  assert.equal(own.exitCode, null, said());
  own.kill("SIGTERM");
  assert.deepEqual(await once(own, "close"), [130, null]);
});

/** Has the login shell set the port of hive remote too, as its profile does. */
const setRemotePort = ({ put, env }: Mac, port: number) => put("login", `HIVE_REMOTE_PORT=${port} PATH='${path.dirname(process.execPath)}:${env.PATH}' exec sh -c "$2"`);

/** A server on a port of this computer that was free. */
async function portTaken(t: TestContext): Promise<{ port: number; free: () => Promise<unknown> }> {
  const server = createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => void server.close());
  return { port: (server.address() as AddressInfo).port, free: () => once(server.close(), "close") };
}

/** What hive remote said in the log that its plist names. */
const logOfRemote = ({ home }: Mac) => readFileSync(path.join(home, ".hive/remote.log"), "utf8");

/** Each row is why a hive remote that launchd started can't start while no other runs, what its address file has, or null for none, and how what it says starts. Its port is taken only when it has no address. */
const STARTS_AGAIN: [why: string, address: string | null, says: (mini: Mac, port: number) => string][] = [
  ["something else listens on its port", null, (_, port) => `hive remote can't listen on port ${port}, since something else does. `],
  ["its computer doesn't have its address, as while Tailscale is off", "192.0.2.1", ({ home }) => `hive remote can't listen on 192.0.2.1, which is in ${home}/.hive/address, since this computer doesn't have that address now. `],
  ["its address is a name", "mac.local", ({ home }) => `hive remote can't listen on mac.local, which is in ${home}/.hive/address, since that is no IP address. `],
];

for (const [why, address, says] of STARTS_AGAIN) {
  test(`a hive remote that launchd started says so in its log and ends with 1 when ${why}, so that launchd starts it again`, async (t) => {
    const mini = mac(t, "remote");
    const { port } = await portTaken(t);
    setRemotePort(mini, address === null ? port : 0);
    assert.equal(mini.hive("install", "remote").status, 0);
    if (address !== null) writeFileSync(path.join(mini.home, ".hive/address"), `${address}\n`);
    assert.deepEqual(await launch(mini).ended, [1, null]);
    assert.ok(logOfRemote(mini).startsWith(says(mini, port)), logOfRemote(mini));
  });
}

test("a hive remote that launchd started warns in its log of an address whose network may not encrypt, and names hive install remote to take up another", async (t) => {
  const network = (await ownAddresses()).find(mayNotEncrypt) ?? assert.fail("this computer is on no network besides Tailscale's");
  const mini = mac(t, "remote");
  setRemotePort(mini, 0);
  assert.equal(mini.hive("install", "remote").status, 0);
  writeFileSync(path.join(mini.home, ".hive/address"), `${network}\n`);
  const { pid, ended } = launch(mini);
  await until("it says how to stop it", () => logOfRemote(mini).endsWith(" uninstall remote.\n"), 30);
  remember();
  process.kill(pid, "SIGTERM");
  assert.deepEqual(await ended, [0, null]);
  const [warning, serving] = logOfRemote(mini).split("\n");
  assert.equal(warning, `Warning: hive remote's tokens and what it says of your cards, rented machines and AWS bill cross the network of ${network} unencrypted, unless something else encrypts it, such as a VPN. Others on that network may read them. Put this computer's Tailscale address in ${mini.home}/.hive/address instead, and run node ${CLI} install remote again.`);
  assert.match(serving!, /^Serving how your cards stand and what your rented machines cost, for AI apps, at .*, and at no other address\. /);
});

/** Has the stand-in's bootstrap start a hive remote, as launchd does, note its pid in `loaded`, and return once that one has its lock. It has a process group of its own, as what the bootout leaves waiting has. */
const STARTS_REMOTE = `HIVE_FROM_LAUNCHD=1 HIVE_REMOTE_PORT=0 bash -c 'set -m; "$0" "$1" remote < /dev/null > /dev/null 2>&1 & echo $! > loaded' '${process.execPath}' '${CLI}'
until [ -e ../.hive/remote/lock ]; do kill -0 "$(cat loaded)" || exit 1; sleep 0.05; done
`;

test("another hive install remote stops the hive remote that launchd started and has a new one start, and doesn't say that one goes on", async (t) => {
  const mini = mac(t, "remote");
  setRemotePort(mini, 0);
  const first = mini.hive("install", "remote");
  assert.equal(first.status, 0, first.stderr);
  const { pid, ended } = launch(mini);
  mini.note("loaded", String(pid));
  await until("it has its lock, by which the install tells that it runs", () => existsSync(path.join(mini.home, ".hive/remote/lock")), 30);

  remember();
  mini.note("starts", STARTS_REMOTE);
  const second = await whileItRuns(mini, "install");
  const next = Number(readFileSync(path.join(mini.home, "launchd/loaded"), "utf8"));
  remember(next); // What started it has ended.
  assert.match(first.stdout, /^The hive remote has started, /);
  assert.deepEqual(second, { status: 0, stdout: first.stdout, stderr: "" });
  assert.deepEqual(await ended, [0, null]);
  assert.notEqual(next, pid);
  assert.equal(parseInt(readFileSync(path.join(mini.home, ".hive/remote/lock"), "utf8")), next, "the new one runs");
  const load = `bootstrap ${DOMAIN} ${mini.plist}`;
  assert.deepEqual(mini.changes(), [load, `bootout ${serviceOf("remote")}`, load]);
});

test("hive uninstall remote stops the hive remote that launchd started, which answers on the port that the login shell sets and ends with 0, and then there is none to remove", async (t) => {
  const mini = mac(t, "remote");
  const { port, free } = await portTaken(t);
  await free();
  setRemotePort(mini, port);
  assert.equal(mini.hive("install", "remote").status, 0);
  const { pid, ended } = launch(mini);
  mini.note("loaded", String(pid));
  const answers = () => fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", signal: AbortSignal.timeout(10_000) }).then(({ status }) => status, () => null); // It refuses the connection until it listens.
  await until("it answers", async () => (await answers()) === 401, 30);

  remember();
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The hive remote has stopped, and doesn't start by itself any more.\n", stderr: "" });
  assert.deepEqual(await ended, [0, null]);
  assert.equal(logOfRemote(mini), `Serving how your cards stand and what your rented machines cost, for AI apps on this computer alone, at http://127.0.0.1:${port}/mcp. Each request needs the token in ${mini.home}/.hive/remote/token. One that is to stop, answer or resume a card, or to ask to approve or start one, needs the one in ${mini.home}/.hive/remote/act-token instead. For AI apps on other computers too, put an IP address of this one, such as its Tailscale address, in ${mini.home}/.hive/address, and run node ${CLI} install remote again. To stop it and have it start no more, run node ${CLI} uninstall remote.\n`, "it names no Ctrl-C, since it has no terminal");
  assert.ok(!existsSync(mini.plist));
  const again = mini.hive("uninstall", "remote");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No hive remote is installed on this computer, so there is none to remove.\n"]);
});

const stopInPanel = (pid: number) => assert.equal(spawnSync(process.execPath, [STOP, String(pid)]).status, 0);

/** Each row is how a dispatcher that launchd started ends, what makes it so before it starts and once it runs the tests, and its exit code and signal. launchd starts it again unless the code is 0. */
const ENDS: [how: string, before: (mini: Mac) => void, end: ((pid: number, mini: Mac) => Promise<void> | void) | null, ended: [code: number | null, signal: string | null]][] = [
  ["with 0 when Stop in Herdr stops it", () => {}, stopInPanel, [0, null]],
  ["with 0 when it is stopped again while its tests still stop", () => {}, async (pid, { home }) => {
    stopInPanel(pid);
    await until("it stops", () => !existsSync(path.join(home, ".hive/dispatcher/port")));
    stopInPanel(pid);
  }, [0, null]],
  ["by the signal that kills it", () => {}, (pid) => void process.kill(pid, "SIGKILL"), [null, "SIGKILL"]],
  ["with 1 when it can't start", ({ home }) => writeFileSync(path.join(home, ".hive/address"), "mac.local\n"), null, [1, null]],
];

for (const [how, before, end, expected] of ENDS) {
  test(`a dispatcher that launchd started ends ${how}`, async (t) => {
    const mini = dispatcherMac(t, `trap 'sleep 3; exit 1' TERM\n${NAMED}`);
    assert.equal(mini.hive("install", "dispatcher").status, 0);
    before(mini);
    if (end === null) return assert.deepEqual(await launch(mini).ended, expected);
    const { pid, ended } = await launchDispatcher(mini);
    startNamed(t, "a");
    await until("a runs", () => hasBegun(mini.home, "a"), 30);
    remember();
    await end(pid, mini);
    assert.deepEqual(await ended, expected);
  });
}

test("hive uninstall dispatcher stops the dispatcher that launchd started, whose runs go on with the next one, and then there is none to remove", async (t) => {
  const mini = dispatcherMac(t, `echo "\${HIVE_FROM_LAUNCHD-none}" > "$HOME/variable"\n${NAMED}`);
  assert.equal(mini.hive("install", "dispatcher").status, 0);
  const { pid, ended } = await launchDispatcher(mini);
  assert.notEqual(portOf(mini.home), 4483, "it has the port that the login shell sets");
  mini.note("loaded", String(pid));
  const a = startNamed(t, "a");
  await until("a runs", () => hasBegun(mini.home, "a"), 30);
  assert.equal(readFileSync(path.join(mini.home, "variable"), "utf8"), "none\n", "the tests don't pass for what launchd started");
  const b = startNamed(t, "b");
  await until("b waits", () => b.said() === WAITS);

  remember();
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The dispatcher has stopped, and doesn't start by itself any more.\n", stderr: "" });
  assert.deepEqual(await ended, [0, null]);
  assert.ok(!existsSync(mini.plist));
  for (const { said } of [a, b]) await until("it waits for the next one", () => said().endsWith(LOST));

  await dispatcherIn(mini.home);
  for (const run of [a, b]) {
    letEnd(mini.home, run.name);
    assert.equal(await run.ended, 0, run.said());
  }
  assert.deepEqual(rowsIn(mini.home).map(([, how]) => how), ["passed", "passed"]);

  const again = mini.hive("uninstall", "dispatcher");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No dispatcher is installed on this computer, so there is none to remove.\n"]);
});

/** The service of the agent that hive install web made, before hive web was removed. */
const OLD_WEB = `${DOMAIN}/hive.web`;

/** The repo's watch in the folder that launchd reads at login. */
const WATCH_FILE = /^hive\.watch\.repo-[0-9a-f]+\.plist$/;

/**
 * Each row is a command and what it is given, the Mac it runs on, what it needs
 * done before the old agent is there, what then shows that it did its own work,
 * and the calls that change something, the first of which, with nothing before it,
 * is for the old agent.
 */
const OLD_WEB_GOES: [command: string, kind: Kind, before: (mini: Mac, repo: string) => void, args: (repo: string) => string[], own: (mini: Mac, stdout: string, repo: string) => void, changes: (mini: Mac) => string[]][] = [
  ["install worker", "worker", () => {}, () => ["100.64.0.1", "mini"], (mini, stdout) => {
    assert.match(stdout, /^The worker mini has started, /);
    assert.deepEqual([installedOn(mini), readFileSync(mini.plist, "utf8")], [["hive.worker.plist"], plistOf(mini, "'100.64.0.1' 'mini'")]);
  }, ({ plist }) => [`bootout ${OLD_WEB}`, `bootstrap ${DOMAIN} ${plist}`]],
  ["install dispatcher", "dispatcher", () => {}, () => [], (mini, stdout) => {
    assert.match(stdout, /^The dispatcher has started, /);
    assert.deepEqual([installedOn(mini), readFileSync(mini.plist, "utf8")], [["hive.dispatcher.plist"], dispatcherPlistOf(mini)]);
  }, ({ plist }) => [`bootout ${OLD_WEB}`, `bootstrap ${DOMAIN} ${plist}`]],
  ["install watch", "worker", () => {}, (repo) => [repo], (mini, stdout, repo) => {
    assert.ok(stdout.includes(`${repo}: `), stdout);
    const files = installedOn(mini);
    assert.ok(files.length === 1 && WATCH_FILE.test(files[0]!), files.join(", "));
  }, () => [`bootout ${OLD_WEB}`]],
  ["uninstall worker", "worker", (mini) => assert.equal(mini.hive("install", "worker", "100.64.0.1", "mini").status, 0), () => [], (mini, stdout) => {
    assert.equal(stdout, "The worker has stopped, and doesn't start by itself any more.\n");
    assert.deepEqual(installedOn(mini), []);
  }, ({ plist }) => [`bootstrap ${DOMAIN} ${plist}`, `bootout ${OLD_WEB}`, `bootout ${serviceOf("worker")}`]],
  ["uninstall watch", "worker", (mini, repo) => assert.equal(mini.hive("install", "watch", repo).status, 0), () => [], (mini, stdout) => {
    assert.match(stdout, /^No watch starts at login any more\.\n/);
    assert.deepEqual(installedOn(mini), []);
  }, () => [`bootout ${OLD_WEB}`]],
];

for (const [command, kind, before, args, own, changes] of OLD_WEB_GOES) {
  test(`hive ${command} removes the agent left from hive web, which launchd had loaded, and does its own work as before`, async (t) => {
    const { checkout } = clonedRepo(t);
    const mini = mac(t, kind);
    before(mini, checkout);
    const old = path.join(path.dirname(mini.plist), "hive.web.plist");
    mkdirSync(path.dirname(old), { recursive: true });
    writeFileSync(old, "hive web\n");
    mini.note("web-loaded");

    const { status, stdout, stderr } = mini.hive(...command.split(" "), ...args(checkout));
    assert.deepEqual([status, stderr], [0, ""]);
    assert.deepEqual([existsSync(old), existsSync(path.join(mini.home, "launchd/web-loaded"))], [false, false]);
    own(mini, stdout, checkout);
    assert.deepEqual(mini.changes(), changes(mini));
  });
}

test("what the stand-in for launchctl leaves waiting for an agent isn't stopped with the process group that called it, also where sh makes no group without a terminal", async (t) => {
  const { home, env, note } = mac(t, "worker");
  const agent = spawn("sh", ["-c", 'trap "" TERM; echo runs; exec sleep 1000'], { stdio: ["ignore", "pipe", "ignore"] });
  await once(agent.stdout, "data");
  note("loaded", String(agent.pid));
  // dash is the sh of CI. With detached it has no terminal, and a group of its own.
  const calling = spawn("dash", [path.join(home, "bin/launchctl"), "bootout", serviceOf("worker")], { env, stdio: "ignore", detached: true });
  assert.deepEqual(await once(calling, "close"), [36, null]);
  try {
    process.kill(-calling.pid!, "SIGTERM"); // As hive stops what it takes for an overdue run's.
  } catch (error) {
    assert.equal((error as NodeJS.ErrnoException).code, "ESRCH"); // Nothing is left in it.
  }
  const loaded = path.join(home, "launchd/loaded");
  assert.ok(existsSync(loaded), "the agent still runs");
  agent.kill("SIGKILL");
  await until("the agent is gone", () => !existsSync(loaded));
});

for (const [kind, called, ...args] of [["worker", "worker", "100.64.0.2", "mini"], ["remote", "hive remote"]] as const) {
  test(`a ${called} that launchctl can't stop stays installed, and why is told`, async (t) => {
    const mini = mac(t, kind);
    assert.equal(mini.hive("install", kind, ...args).status, 0);
    mini.note("stuck");
    for (const name of ["HOME", "PATH"]) setEnv(t, name, mini.env[name]);
    await assert.rejects(uninstallKind(kind, 300), new HiveError(`launchd couldn't stop the ${called} that is installed, so that one is still there: Boot-out failed: 1: Operation not permitted`));
    assert.ok(existsSync(mini.plist));
  });
}

/** The whole unit of a worker whose arguments, as the shell reads them, are `args`. */
const unitOf = ({ login, log }: Linux, args: string) => `[Unit]
Description=hive worker

[Service]
ExecStart=":${login}" "-lc" "exec node '${CLI}' worker ${args}"
Environment="SHELL=${login}"
Restart=always
RestartSec=10
KillMode=mixed
KillSignal=SIGINT
TimeoutStopSec=30
SuccessExitStatus=130
StandardOutput=append:${log}
StandardError=append:${log}

[Install]
WantedBy=default.target
`;

/** How all that hive install worker says on Linux ends. */
const endOnLinux = ({ log }: Linux) => `What it says goes to ${log}. To stop it and have it start no more:
  node ${CLI} uninstall worker
`;

/** All that hive install worker says on Linux once the worker `name` has started, and starts at boot too. */
const startedOnLinux = (box: Linux, name: string) => `The worker ${name} has started, and starts again at each boot and each time that it ends. ${endOnLinux(box)}`;

/** The files of the worker that are there: those in the folder of its unit, and its log. */
const leftOn = ({ unit, log }: Linux) => [...(existsSync(path.dirname(unit)) ? readdirSync(path.dirname(unit)) : []), ...(existsSync(log) ? ["worker.log"] : [])];

test("on Linux, hive install worker has systemd start the worker now, at boot and each time that it ends, one with another address and name takes its place, and one that systemd refuses leaves only the log from before", async (t) => {
  const box = linux(t);
  mkdirSync(path.dirname(box.log), { recursive: true });
  writeFileSync(box.log, "from before\n", { mode: 0o644 });
  const first = box.hive("install", "worker", "100.64.0.1", "box");
  assert.deepEqual([first.status, first.stdout, first.stderr], [0, startedOnLinux(box, "box"), ""]);
  assert.equal(readFileSync(box.unit, "utf8"), unitOf(box, "'100.64.0.1' 'box'"));
  assert.deepEqual([box.calls(), box.lingers()], [[ASKS, RELOAD, ENABLE], [LINGERS]]);
  assert.deepEqual([statSync(box.log).mode & 0o777, readFileSync(box.log, "utf8")], [0o600, "from before\n"]);

  const second = box.hive("install", "worker", "100.64.0.2:5000"); // It goes by its hostname.
  assert.deepEqual([second.status, second.stdout, second.stderr], [0, startedOnLinux(box, hostname()), ""]);
  assert.equal(readFileSync(box.unit, "utf8"), unitOf(box, "'100.64.0.2:5000'"));
  assert.deepEqual([box.calls().slice(3), box.lingers()], [[ASKS, DISABLE, RELOAD, ENABLE], [LINGERS, LINGERS]]);
  assert.deepEqual(leftOn(box), ["hive.worker.service", "worker.log"]);

  box.note("broken");
  const third = box.hive("install", "worker", "100.64.0.2");
  assert.deepEqual([third.status, third.stdout, third.stderr], [1, "", "systemd couldn't start the worker, so it isn't installed: Failed to enable unit: Unit is masked.\nThe one that was installed before was stopped, and doesn't start by itself any more.\n"]);
  assert.deepEqual([leftOn(box), readFileSync(box.log, "utf8")], [["worker.log"], "from before\n"]);
});

/** Each row is whether systemd can start the timer that ends a rented machine, and what hive install worker says and calls then. */
const RENTED: [canTime: boolean, status: number, stdout: (box: Linux) => string, stderr: string, calls: string[], left: string[]][] = [
  [true, 0, (box) => startedOnLinux(box, "ubuntu@rent-7"), "", [RELOAD, TIMES, ASKS, RELOAD, ENABLE], ["hive.worker.service", "worker.log"]],
  [false, 1, () => "", "Nothing is installed, since this rented machine can't be set up to end itself: Failed to enable unit: The timer is masked.\n", [RELOAD, TIMES], []],
];

for (const [canTime, status, stdout, stderr, calls, left] of RENTED) {
  test(`on a rented machine from an image, hive install worker ${canTime ? "first has a timer end the machine" : "installs none when no timer can end the machine, and says why"}`, async (t) => {
    const box = linux(t);
    if (!canTime) box.note("untimed");
    const units = path.dirname(box.unit);
    mkdirSync(units, { recursive: true });
    writeFileSync(path.join(units, "hive.rent-boot.service"), ""); // As rent/image.sh leaves it.
    const installed = box.hive("install", "worker", "100.64.0.1", "ubuntu@rent-7");
    assert.deepEqual([installed.status, installed.stdout, installed.stderr], [status, stdout(box), stderr]);
    assert.deepEqual(box.calls(), calls);
    assert.deepEqual(leftOn(box), ["hive.rent-boot.service", "hive.rent-end.service", "hive.rent-end.timer", ...left]);
    const checkout = path.join(import.meta.dirname, "..");
    assert.ok(readFileSync(path.join(units, "hive.rent-end.service"), "utf8").includes(`\nExecStart=":${checkout}/rent/end.sh"\n`));
  });
}

/** Each row is why the worker can't be made to start at boot, what makes it so, and what loginctl is called with. */
const ONLY_SIGNED_IN: [why: string, set: (box: Linux) => void, lingers: string[]][] = [
  ["loginctl fails", ({ note }) => note("refused"), [LINGERS]],
  ["there is no loginctl", (box) => without("loginctl", box), []],
];

for (const [why, set, lingers] of ONLY_SIGNED_IN) {
  test(`on Linux, hive install worker still installs the worker when ${why}, and says what to run for it to start at boot`, async (t) => {
    const box = linux(t);
    set(box);
    const { status, stdout, stderr } = box.hive("install", "worker", "100.64.0.2", "box");
    assert.deepEqual([status, stdout, stderr], [0, `The worker box has started, and starts again each time that it ends, but only while you are signed in. For it to start at boot, run: sudo loginctl enable-linger ${userInfo().username}\n${endOnLinux(box)}`, ""]);
    assert.equal(readFileSync(box.unit, "utf8"), unitOf(box, "'100.64.0.2' 'box'"));
    assert.deepEqual([leftOn(box), box.calls(), box.lingers()], [["hive.worker.service", "worker.log"], [ASKS, RELOAD, ENABLE], lingers]);
  });
}

/** States in which systemd runs a worker or is about to, such as activating for the 10 seconds before it starts one again that crashed. */
for (const state of ["active", "activating"]) {
  test(`on Linux, a worker that systemd has as ${state} though its unit is gone is stopped by another hive install worker, which takes its place, and by hive uninstall worker`, async (t) => {
    const box = linux(t);
    assert.equal(box.hive("install", "worker", "100.64.0.2", "box").status, 0);
    for (const [args, changes] of [[["install", "worker", "100.64.0.2", "other"], [RELOAD, ENABLE]], [["uninstall", "worker"], [RELOAD]]] as const) {
      rmSync(box.unit);
      box.note("state", state);
      const before = box.calls().length;
      const { status, stderr } = box.hive(...args);
      assert.deepEqual([status, stderr], [0, ""]);
      assert.deepEqual(box.calls().slice(before), [ASKS, STOPS_IT, ...changes]);
    }
  });
}

for (const state of ["inactive", "failed"]) {
  test(`on Linux, a worker that systemd has as ${state} and whose unit is gone is none for hive uninstall worker to remove, nor for hive install worker to stop`, async (t) => {
    const box = linux(t);
    box.note("state", state);
    const removed = box.hive("uninstall", "worker");
    assert.deepEqual([removed.status, removed.stdout, removed.stderr], [1, "", "No worker is installed on this computer, so there is none to remove.\n"]);
    const { status, stderr } = box.hive("install", "worker", "100.64.0.2", "box");
    assert.deepEqual([status, stderr], [0, ""]);
    assert.deepEqual(box.calls(), [ASKS, ASKS, RELOAD, ENABLE]);
  });
}

/** What hive says of a worker on Linux that systemctl can't stop. */
const STUCK = "systemd couldn't stop the worker that is installed, so that one is still there, though it may not start at login or at boot any more: Failed to stop hive.worker.service: Access denied\n";

/** What hive says on Linux when systemctl can't start a worker, and the one before was stopped for it. */
const REPLACED = "systemd couldn't start the worker, so it isn't installed: Failed to enable unit: Unit is masked.\nThe one that was installed before was stopped, and doesn't start by itself any more.\n";

/** Each row is what systemctl can't do with a worker that runs though its unit is gone, the file that makes it so, the command, what that says, and what systemctl is called with. */
const GONE_ON_LINUX: [what: string, fault: "stuck" | "broken", args: string[], says: string, calls: string[]][] = [
  ["stop it", "stuck", ["uninstall", "worker"], STUCK, [ASKS, STOPS_IT]],
  ["stop it", "stuck", ["install", "worker", "100.64.0.2", "other"], STUCK, [ASKS, STOPS_IT]],
  ["start the new one", "broken", ["install", "worker", "100.64.0.2", "other"], REPLACED, [ASKS, STOPS_IT, RELOAD, ENABLE, DISABLE, RELOAD]],
];

for (const [what, fault, args, says, calls] of GONE_ON_LINUX) {
  test(`on Linux, with a worker that runs though its unit is gone, hive ${args[0]} worker says what becomes of it when systemctl can't ${what}`, async (t) => {
    const box = linux(t);
    assert.equal(box.hive("install", "worker", "100.64.0.2", "box").status, 0);
    rmSync(box.unit);
    box.note("loaded");
    box.note(fault);
    const before = box.calls().length;
    const { status, stdout, stderr } = box.hive(...args);
    assert.deepEqual([status, stdout, stderr], [1, "", says]);
    assert.deepEqual([leftOn(box), box.calls().slice(before)], [["worker.log"], calls]);
  });
}

/**
 * Each row is why a worker that is installed on Linux stays as it is, what makes it
 * so, which gives back what undoes it, the command, what that says, and what
 * systemctl is called with.
 */
const STAYS_ON_LINUX: [why: string, set: (box: Linux) => (() => void) | void, args: string[], says: string, calls: string[]][] = [
  ...(["install", "uninstall"] as const).flatMap((command): typeof STAYS_ON_LINUX => {
    const args = [command, "worker", ...(command === "install" ? ["100.64.0.2", "other"] : [])];
    const unknown = `Nothing is ${command === "install" ? "installed" : "removed"}, since hive can't tell whether a worker is installed: EACCES: permission denied, `;
    return [
      ["the folder of its unit can't be entered", ({ unit }) => shut(path.dirname(unit)), args, unknown, [ASKS]],
      ["a folder above that of its unit can't be entered", ({ home }) => shut(path.join(home, ".config")), args, unknown, [ASKS]],
      ["there is no systemctl any more", (box) => without("systemctl", box), args, "there is no systemctl here", []],
      ["systemctl can't reach the user's systemd", ({ note }) => note("nobus"), args, "since hive can't reach your systemd: Failed to connect to bus: No medium found", [ASKS]],
    ];
  }),
  ["the folder of its unit can't be written", ({ unit }) => shut(path.dirname(unit), 0o555), ["install", "worker", "100.64.0.2", "other"], "Nothing is installed, since hive can't write what the worker needs: EACCES: permission denied, ", [ASKS]],
  ["its log can't be written", ({ log }) => shut(log, 0o444), ["install", "worker", "100.64.0.2", "other"], "Nothing is installed, since hive can't write what the worker needs: EACCES: permission denied, ", [ASKS]],
  ["the folder of its log can't be entered", ({ log }) => shut(path.dirname(log)), ["install", "worker", "100.64.0.2", "other"], "Nothing is installed, since hive can't tell whether the worker has a log: EACCES: permission denied, ", [ASKS]],
  ["the folder of its unit can't be written, though it was stopped", ({ unit }) => shut(path.dirname(unit), 0o555), ["uninstall", "worker"], "The worker has stopped, and doesn't start by itself any more, but hive can't remove its unit: EACCES", [ASKS, DISABLE]],
];

for (const [why, set, args, says, calls] of STAYS_ON_LINUX) {
  test(`on Linux, hive ${args[0]} worker says why and leaves the unit from before when ${why}`, async (t) => {
    const box = linux(t);
    assert.equal(box.hive("install", "worker", "100.64.0.2", "box").status, 0);
    const before = box.calls().length;
    const undo = set(box);
    const { status, stdout, stderr } = box.hive(...args);
    undo?.();
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.includes(says) && !stderr.includes("    at "), stderr);
    assert.deepEqual(leftOn(box), ["hive.worker.service", "worker.log"]);
    assert.equal(readFileSync(box.unit, "utf8"), unitOf(box, "'100.64.0.2' 'box'"));
    assert.deepEqual(box.calls().slice(before), calls);
  });
}

test("on Linux, a hive install worker that systemd refuses says so also when it can't remove the unit again, and removes the rest", async (t) => {
  const box = linux(t);
  box.note("broken");
  box.note("shuts");
  const { status, stdout, stderr } = box.hive("install", "worker", "100.64.0.2", "box");
  chmodSync(path.dirname(box.unit), 0o755);
  assert.deepEqual([status, stdout], [1, ""]);
  assert.ok(stderr.startsWith("systemd couldn't start the worker, so it isn't installed: Failed to enable unit: Unit is masked.\nhive can't remove one of its files: EACCES") && !stderr.includes("    at "), stderr);
  assert.deepEqual([leftOn(box), box.calls()], [["hive.worker.service"], [ASKS, RELOAD, ENABLE, DISABLE, RELOAD]]);
});

test("on Linux, a hive install worker that can't put its unit in place of the one before says that it stopped that one, and which files stay", async (t) => {
  const box = linux(t);
  assert.equal(box.hive("install", "worker", "100.64.0.2", "box").status, 0);
  box.note("shuts");
  const { status, stdout, stderr } = box.hive("install", "worker", "100.64.0.2", "other");
  chmodSync(path.dirname(box.unit), 0o755);
  assert.deepEqual([status, stdout], [1, ""]);
  const [why, before, ...left] = stderr.trimEnd().split("\n");
  assert.ok(why!.startsWith("The worker isn't installed, since hive can't write its unit: EACCES: permission denied, rename "), stderr);
  assert.equal(before, "The one that was installed before was stopped, and doesn't start by itself any more.");
  assert.equal(left.length, 2, stderr);
  for (const [i, file] of [box.unit, `${box.unit}.new`].entries()) assert.ok(left[i]!.startsWith("hive can't remove one of its files: EACCES") && left[i]!.includes(`'${file}'`), stderr);
  assert.deepEqual(leftOn(box), ["hive.worker.service", "hive.worker.service.new", "worker.log"]);
  assert.equal(readFileSync(box.unit, "utf8"), unitOf(box, "'100.64.0.2' 'box'"));
  assert.deepEqual(box.calls().slice(3), [ASKS, DISABLE, DISABLE, RELOAD]);
});

/** Each row is why hive installs no worker on Linux, what makes it so, which may give back what undoes it, what it is given, what it says, and what systemctl is called with. */
const REFUSED_ON_LINUX: [why: string, set: (box: Linux) => unknown, args: string[], says: string, calls: string[]][] = [
  ["a login shell finds no node, though this terminal does", noNode, ["100.64.0.2", "box"], "node isn't installed, or isn't on the PATH of a login shell, which for bash is set in ~/.profile, or in ~/.bash_profile or ~/.bash_login when one of those is there.", []],
  ["there is no systemctl", (box) => without("systemctl", box), ["100.64.0.2", "box"], "there is no systemctl here", []],
  ["systemctl can't reach the user's systemd", ({ note }) => note("nobus"), ["100.64.0.2", "box"], "Failed to connect to bus: No medium found", [ASKS]],
  ["the folder of its unit can't be made", ({ home }) => {
    mkdirSync(path.join(home, ".config"));
    return shut(path.join(home, ".config"), 0o555);
  }, ["100.64.0.2", "box"], "Nothing is installed, since hive can't write what the worker needs: EACCES: permission denied, ", [ASKS]],
  ["systemd can't read its units again", ({ note }) => note("unread"), ["100.64.0.2", "box"], "Failed to reload daemon: Connection timed out", [ASKS, RELOAD, DISABLE, RELOAD]],
  ["systemd can't start it", ({ note }) => note("broken"), ["100.64.0.2", "box"], "Failed to enable unit: Unit is masked.", [ASKS, RELOAD, ENABLE, DISABLE, RELOAD]],
];

for (const [why, set, args, says, calls] of REFUSED_ON_LINUX) {
  test(`on Linux, hive install worker says why and leaves nothing behind when ${why}`, async (t) => {
    const box = linux(t);
    const undo = set(box);
    const { status, stdout, stderr } = box.hive("install", "worker", ...args);
    if (typeof undo === "function") undo();
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.includes(says) && !stderr.includes("    at "), stderr);
    assert.deepEqual([leftOn(box), box.calls(), box.lingers()], [[], calls, []]);
  });
}

/** The words of a line of a unit, as systemd reads them: each in double quotes, in which a \ goes before a " or another \, and %% is a %. */
function wordsOf(unit: string, key: string): string[] {
  const line = unit.split("\n").find((one) => one.startsWith(`${key}=`))!.slice(key.length + 1);
  assert.match(line, /^"([^"\\]|\\.)*"( "([^"\\]|\\.)*")*$/);
  return [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, word]) => word!.replace(/\\(.)|%(.?)/g, (mark, after?: string, specifier?: string) => {
    assert.ok(after === undefined ? specifier === "%" : /["\\]/.test(after), `systemd would read ${mark} as something else`);
    return after ?? "%";
  }));
}

/** Starts what the worker's unit says as systemd does: in a process group of its own, with nothing of this environment but the mark of hive's sandbox. */
function startAsSystemd({ home, unit }: Linux): Launched {
  const text = readFileSync(unit, "utf8");
  const [first, ...args] = wordsOf(text, "ExecStart");
  assert.ok(first!.startsWith(":"), "or systemd would put variables in place of what follows a $");
  const own = Object.fromEntries(wordsOf(text, "Environment").map((word) => [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)]));
  const { username } = userInfo();
  const started = spawn(first!.slice(1), args, { cwd: home, env: { HOME: home, USER: username, LOGNAME: username, PATH: BARE, ...sandboxMark(), ...own }, stdio: "ignore", detached: true });
  return { pid: started.pid!, ended: once(started, "close") };
}

test("on Linux, hive uninstall worker stops the worker that systemd started from the unit, whose run goes back, and then there is none to remove", async (t) => {
  const { home, said } = await startDispatcher(t, NAMED);
  const a = startNamed(t, "a");
  await until("a runs", () => hasBegun(home, "a"), 30);
  const box = linux(t, tokenOf(home));
  const name = "it's\\a\"b%h$HOME${HOME}%%\\\\";
  assert.equal(box.hive("install", "worker", `127.0.0.1:${portOf(home)}`, name).status, 0);

  const { pid, ended } = startAsSystemd(box);
  box.note("loaded", String(pid));
  await until("it takes runs", () => said().includes(`${name}: takes runs.\n`), 30);
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(box.home, "b"), 30);

  remember();
  assert.deepEqual(await remove(box), { status: 0, stdout: "The worker has stopped, and doesn't start by itself any more.\n", stderr: "" });
  assert.deepEqual(await ended, [130, null], "the signal reached hive itself, and not a shell around it");
  assert.ok(!isGoing(startedBy(box.home, "b")));
  assert.ok(!existsSync(box.unit));
  assert.deepEqual([box.calls(), box.lingers()], [[ASKS, RELOAD, ENABLE, ASKS, DISABLE, RELOAD], [LINGERS]], "the uninstall leaves lingering on");
  await until("b goes back", () => b.said().endsWith(`${runsOn(name)}The worker on ${name} was stopped, so the run goes back in the queue.\n`));
  for (const run of [a, b]) {
    letEnd(home, run.name);
    assert.equal(await run.ended, 0, run.said());
  }

  const again = box.hive("uninstall", "worker");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No worker is installed on this computer, so there is none to remove.\n"]);
});

test("on Linux, a worker that systemctl can't stop stays installed after hive uninstall worker and another hive install worker, which say why", async (t) => {
  const box = linux(t);
  assert.equal(box.hive("install", "worker", "100.64.0.2", "box").status, 0);
  box.note("stuck");
  for (const args of [["uninstall", "worker"], ["install", "worker", "100.64.0.2", "other"]]) {
    const { status, stdout, stderr } = box.hive(...args);
    assert.deepEqual([status, stdout, stderr], [1, "", STUCK]);
    assert.equal(readFileSync(box.unit, "utf8"), unitOf(box, "'100.64.0.2' 'box'"));
    assert.deepEqual(leftOn(box), ["hive.worker.service", "worker.log"]);
  }
  assert.deepEqual(box.calls().slice(3), [ASKS, DISABLE, ASKS, DISABLE]);
});

for (const [kind, ...args] of [["dispatcher"], ["notifier"], ["remote"], ["watch", "repo"]] as const) {
  test(`on Linux, hive install ${kind} still asks for launchctl, and doesn't call systemctl`, async (t) => {
    const box = linux(t);
    withRepo(box);
    noLaunchctl(box);
    const { status, stdout, stderr } = box.hive("install", kind, ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.includes("there is no launchctl here"), stderr);
    assert.deepEqual([leftOn(box), box.calls()], [[], []]);
  });
}

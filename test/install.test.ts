import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { text } from "node:stream/consumers";
import { uninstall } from "../src/launchd.ts";
import type { Kind } from "../src/launchd.ts";
import { dispatcherOf } from "../src/reach.ts";
import { CLI, LIMIT, LOST, NAMED, WAITS, dispatcherIn, hasBegun, isGoing, letEnd, otherComputer, portOf, rowsIn, runsOn, startDispatcher, startNamed, startedBy, tokenOf } from "./dispatching.ts";
import type { Computer } from "./dispatching.ts";
import { TAKES_AREAS, setEnv, until } from "./fake-claude.ts";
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
 * would take it for its own and stop it (see tests-wont-end.test.ts).
 */
const launchctlOf = (kind: Kind) => `cd "$HOME/launchd" || exit
echo "$*" >> calls
case "$1 $2" in
  "print ${DOMAIN}") [ ! -e nobody ] ;;
  "print ${serviceOf(kind)}") [ -e loaded ] ;;
  "bootstrap ${DOMAIN}")
    [ ! -e nobody ] || { echo "Bootstrap failed: 125: Domain does not support specified action" >&2; exit 125; }
    [ ! -e broken ] && [ ! -e loaded ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; }
    : > loaded ;;
  "bootout ${serviceOf(kind)}")
    [ ! -e stuck ] || { echo "Boot-out failed: 1: Operation not permitted" >&2; exit 1; }
    pid=$(cat loaded)
    [ -z "$pid" ] || kill -TERM "$pid"
    set -m
    { { sleep 0.3; while [ -n "$pid" ] && kill -0 "$pid"; do sleep 0.05; done; rm loaded; } > /dev/null 2>&1 & } 2> /dev/null
    echo "Boot-out failed: 36: Operation now in progress" >&2
    exit 36 ;;
  *) exit 64 ;;
esac`;

interface Mac extends Computer {
  /** What its launchctl knows of. */
  kind: Kind;
  hive: (...args: string[]) => { status: number | null; stdout: string; stderr: string };
  /** Makes a file that the stand-in for launchctl goes by. */
  note: (name: "nobody" | "broken" | "stuck" | "loaded", text?: string) => void;
  /** What launchctl was called with so far, without the calls that only ask. */
  changes: () => string[];
  plist: string;
  login: string;
}

/** A Mac with a launchctl, and a login shell that alone sets the PATH on which node is, and a port for the dispatcher, which is any that is free. */
function mac(t: TestContext, kind: Kind, token?: string): Mac {
  const computer = otherComputer(t, token);
  const { home, env, put } = computer;
  const folder = path.join(home, "launchd");
  mkdirSync(folder);
  put("launchctl", launchctlOf(kind));
  put("login", `HIVE_DISPATCHER_PORT=0 PATH='${path.dirname(process.execPath)}:${env.PATH}' exec sh -c "$2"`);
  const login = path.join(home, "bin/login");
  env.SHELL = login;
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

/** A Mac for the dispatcher, where each run does `just`. This process has its home folder too, as hive test there does. */
function dispatcherMac(t: TestContext, just: string): Mac {
  const mini = mac(t, "dispatcher");
  mini.put("just", TAKES_AREAS + just);
  setEnv(t, "HOME", mini.home);
  setEnv(t, "SHELL", mini.login);
  return mini;
}

interface Launched {
  pid: number;
  ended: Promise<unknown[]>;
}

/** Starts what the plist has, as launchd does: with nothing of this environment, and in a process group of its own. */
function launch(mini: Mac): Launched {
  const plist = readFileSync(mini.plist, "utf8");
  const plain = (text: string) => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  const [shell, ...args] = [.../<array>(.*?)<\/array>/s.exec(plist)![1]!.matchAll(/<string>(.*?)<\/string>/gs)].map(([, text]) => plain(text!));
  const own = /<key>EnvironmentVariables<\/key>\n<dict>(.*?)<\/dict>/s.exec(plist)![1]!.matchAll(/<key>(.*?)<\/key>\n<string>(.*?)<\/string>/gs);
  const { username } = userInfo();
  const env = { HOME: mini.home, USER: username, LOGNAME: username, PATH: BARE, ...Object.fromEntries([...own].map(([, name, value]) => [name!, plain(value!)])) };
  const launched = spawn(shell!, args, { cwd: mini.home, env, stdio: "ignore", detached: true });
  return { pid: launched.pid!, ended: once(launched, "close") };
}

/** Starts the dispatcher from the plist, and waits until it can take runs. */
async function launchDispatcher(mini: Mac): Promise<Launched> {
  const launched = launch(mini);
  await until("the dispatcher can take runs", () => existsSync(path.join(mini.home, ".hive/dispatcher/port")), 30);
  return launched;
}

/** Runs hive uninstall. It isn't mini.hive, which holds up this process. What launchd started is this one's child here, and would count as running until it is asked how that ended. */
async function remove({ home, env, kind }: Mac): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const removing = spawn(process.execPath, [CLI, "uninstall", kind], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, [status]] = await Promise.all([text(removing.stdout), text(removing.stderr), once(removing, "close")]);
  return { status: status as number | null, stdout, stderr };
}

/** The plist of a process that hive starts with `command`. Only a dispatcher's has launchd leave it off when it ends well, and tell it who started it. */
const plistOf = ({ home, login, kind }: Mac, command: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>Label</key>
<string>hive.${kind}</string>
<key>ProgramArguments</key>
<array>
<string>${login}</string>
<string>-lc</string>
<string>exec node '${CLI}' ${command}</string>
</array>
<key>EnvironmentVariables</key>
<dict>
<key>SHELL</key>
<string>${login}</string>${kind === "dispatcher" ? "\n<key>HIVE_FROM_LAUNCHD</key>\n<string>1</string>" : ""}
</dict>
<key>WorkingDirectory</key>
<string>${home}</string>
<key>StandardOutPath</key>
<string>${home}/.hive/${kind}.log</string>
<key>StandardErrorPath</key>
<string>${home}/.hive/${kind}.log</string>
<key>RunAtLoad</key>
<true/>
<key>KeepAlive</key>
${kind === "dispatcher" ? "<dict>\n<key>SuccessfulExit</key>\n<false/>\n</dict>" : "<true/>"}
<key>ProcessType</key>
<string>Interactive</string>
<key>ExitTimeOut</key>
<integer>30</integer>
</dict>
</plist>
`;

test("hive install worker has launchd start the worker now, at login and each time that it ends, and one with another address and name takes its place", async (t) => {
  const mini = mac(t, "worker");
  const log = path.join(mini.home, ".hive/worker.log");
  mkdirSync(path.dirname(log));
  writeFileSync(log, "from before\n", { mode: 0o644 });
  const first = mini.hive("install", "worker", "100.64.0.1", "mini");
  assert.deepEqual([first.status, first.stderr], [0, ""]);
  assert.match(first.stdout, /^The worker mini has started, /);
  assert.ok(first.stdout.includes(log), first.stdout);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "worker '100.64.0.1' 'mini'"));
  const load = `bootstrap ${DOMAIN} ${mini.plist}`;
  assert.deepEqual(mini.changes(), [load]);
  assert.deepEqual([statSync(log).mode & 0o777, readFileSync(log, "utf8")], [0o600, "from before\n"]);

  const second = mini.hive("install", "worker", "mac.local:5000"); // It goes by its hostname.
  assert.deepEqual([second.status, second.stderr], [0, ""]);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "worker 'mac.local:5000'"));
  assert.deepEqual(mini.changes(), [load, `bootout ${serviceOf("worker")}`, load]);
  assert.deepEqual(readdirSync(path.dirname(mini.plist)), ["hive.worker.plist"]);
});

test("with nobody signed in on the screen, hive install worker says that the worker starts at the next login, and hive uninstall worker removes it all the same", async (t) => {
  const mini = mac(t, "worker");
  mini.note("nobody");
  const { status, stdout, stderr } = mini.hive("install", "worker", "100.64.0.1", "mini");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^Nobody is signed in on this computer's screen, so the worker mini starts at the next login/);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "worker '100.64.0.1' 'mini'"));
  assert.equal(mini.hive("uninstall", "worker").status, 0);
  assert.ok(!existsSync(mini.plist));
});

/** Each row is why hive installs no worker, what makes it so, the address and name, what it says, and the calls that change something. */
const REFUSED: [why: string, set: (mini: Mac) => void, args: [address: string, name: string], says: string, changes: (mini: Mac) => string[]][] = [
  ["the address is none", () => {}, ["http://mac.local", "mini"], "http://mac.local is no address of a dispatcher.", () => []],
  ["no worker can have the name", () => {}, ["mac.local", "my mini"], "A worker can't be called my mini.", () => []],
  ["a login shell finds no node, though this terminal does", ({ put }) => put("login", 'PATH=/nowhere; eval "$2"'), ["mac.local", "mini"], "node isn't installed, or isn't on the PATH of a login shell", () => []],
  ["there is no launchctl", ({ home, env }) => (rmSync(path.join(home, "bin/launchctl")), (env.PATH = "/nowhere")), ["mac.local", "mini"], "there is no launchctl here", () => []],
  ["launchctl can't load it", ({ note }) => note("broken"), ["mac.local", "mini"], "Bootstrap failed: 5: Input/output error", ({ plist }) => [`bootstrap ${DOMAIN} ${plist}`]],
];

for (const [why, set, args, says, changes] of REFUSED) {
  test(`hive install worker says why and installs nothing when ${why}`, async (t) => {
    const mini = mac(t, "worker");
    set(mini);
    const { status, stdout, stderr } = mini.hive("install", "worker", ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.includes(says) && !stderr.includes("    at "), stderr);
    assert.ok(!existsSync(mini.plist));
    assert.deepEqual(mini.changes(), changes(mini));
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
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "dispatcher"));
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

test("an agent that launchctl can't stop stays installed, and why is told", async (t) => {
  const mini = mac(t, "worker");
  assert.equal(mini.hive("install", "worker", "mac.local", "mini").status, 0);
  mini.note("stuck");
  for (const name of ["HOME", "PATH"]) setEnv(t, name, mini.env[name]);
  await assert.rejects(uninstall("worker", 300), /Boot-out failed: 1: Operation not permitted/);
  assert.ok(existsSync(mini.plist));
});

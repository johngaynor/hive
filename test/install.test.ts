import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { userInfo } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { text } from "node:stream/consumers";
import { END } from "../src/factory.ts";
import { uninstallKind } from "../src/launchd.ts";
import type { Kind } from "../src/launchd.ts";
import { HOST, dispatcherOf } from "../src/reach.ts";
import type { Shows } from "../src/shows.ts";
import { git, isLocked, saveRun, watchOf } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, LIMIT, LOST, NAMED, WAITS, answerAt, dispatcherIn, hasBegun, isGoing, letEnd, otherComputer, portOf, rowsIn, runsOn, sandboxMark, startDispatcher, startNamed, startedBy, tokenOf } from "./dispatching.ts";
import type { Computer } from "./dispatching.ts";
import { TAKES_AREAS, clonedRepo, fakeGh, ghPull, newRun, setEnv, until } from "./fake-claude.ts";
import { STOPS, workingClaude } from "./fake-cli.ts";
import { fakeTelegram } from "./fake-telegram.ts";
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
 * that group, since sh can't on every system without a terminal.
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
    bash -c 'set -m; { sleep 0.3; while [ -n "$1" ] && kill -0 "$1"; do sleep 0.05; done; rm loaded; } &' launchctl "$pid" > /dev/null 2>&1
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

/** A Mac with a launchctl, and a login shell that alone sets the PATH on which node is, and does `sets`, such as a port for the dispatcher, which is any that is free. */
function mac(t: TestContext, kind: Kind = "worker", token?: string, sets = "HIVE_DISPATCHER_PORT=0"): Mac {
  const computer = otherComputer(t, token);
  const { home, env, put } = computer;
  const folder = path.join(home, "launchd");
  mkdirSync(folder);
  put("launchctl", launchctlOf(kind));
  put("login", `${sets} PATH='${path.dirname(process.execPath)}:${env.PATH}' exec sh -c "$2"`);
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

/** Starts the dispatcher from the plist, and waits until it can take runs. */
async function launchDispatcher(mini: Mac): Promise<Launched> {
  const launched = launch(mini);
  await until("the dispatcher can take runs", () => existsSync(path.join(mini.home, ".hive/dispatcher/port")), 30);
  return launched;
}

/** A Mac for hive web, whose login shell says something and sets `port`, which is free, where this terminal has another. */
async function webMac(t: TestContext): Promise<Mac & { port: number }> {
  const server = createServer();
  await once(server.listen(0, HOST), "listening");
  const { port } = server.address() as AddressInfo;
  await once(server.close(), "close");
  const mini = mac(t, "web", undefined, `echo Welcome; HIVE_WEB_PORT=${port}`);
  mini.env.HIVE_WEB_PORT = "1";
  return { ...mini, port };
}

/** Waits until hive web answers on that port, and gives the folder of each repo that it shows, with why it can't be read, if so. */
async function reposAt(port: number): Promise<[folder: string, problem?: string][]> {
  await until("hive web answers", async () => (await answerAt(HOST, port, "/page.json")) === 200, 30);
  const { sections } = (await (await fetch(`http://${HOST}:${port}/page.json`)).json()) as Shows;
  return sections.flatMap(({ folder, rows }) => {
    if (folder === undefined) return [];
    const [, problem] = /^Can't be read: (.+)$/.exec(rows[0]!.lines[0]![0].text) ?? [];
    return [problem === undefined ? [folder] : [folder, problem]];
  });
}

/** Runs hive uninstall. It isn't mini.hive, which holds up this process. What launchd started is this one's child here, and would count as running until it is asked how that ended. */
async function remove({ home, env, kind }: Mac): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const removing = spawn(process.execPath, [CLI, "uninstall", kind], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, [status]] = await Promise.all([text(removing.stdout), text(removing.stderr), once(removing, "close")]);
  return { status: status as number | null, stdout, stderr };
}

/** The whole plist of an agent called `name`, that runs `command` in `folder`. Only the dispatcher's, hive web's and the notifier's are told by a variable that launchd started it. */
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
<string>${login}</string>${name === "dispatcher" || name === "web" || name === "notifier" ?"\n<key>HIVE_FROM_LAUNCHD</key>\n<string>1</string>" : ""}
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
const webPlistOf = (mini: Mac, repos: string[]) => agentOf(mini, "web", `web ${repos.map((repo) => `'${repo}'`).join(" ")}`, mini.home, AFTER_ERROR);
const watchPlistOf = (mini: Mac, name: string, repo: string) => agentOf(mini, name, "watch", repo, "");

/** The files in the folder that launchd reads at login. */
const installedOn = ({ plist }: Mac) => (existsSync(path.dirname(plist)) ? readdirSync(path.dirname(plist)).sort() : []);

/** Starts what the plist says as launchd does: in a process group of its own, with nothing of this environment but the mark of hive's sandbox, which the tests may be in. */
function startAsLaunchd({ home, login }: Mac, plist: string) {
  const text = readFileSync(plist, "utf8");
  const plain = (xml: string) => xml.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  const strings = /<array>(.*?)<\/array>/s.exec(text)![1]!.matchAll(/<string>(.*?)<\/string>/gs);
  const [shell, ...args] = [...strings].map(([, text]) => plain(text!));
  const cwd = plain(/<key>WorkingDirectory<\/key>\n<string>(.*?)<\/string>/s.exec(text)![1]!);
  const own = /<key>EnvironmentVariables<\/key>\n<dict>(.*?)<\/dict>/s.exec(text)![1]!.matchAll(/<key>(.*?)<\/key>\n<string>(.*?)<\/string>/gs);
  const { username } = userInfo();
  return spawn(shell!, args, { cwd, env: { HOME: home, USER: username, LOGNAME: username, SHELL: login, PATH: BARE, ...sandboxMark(), ...Object.fromEntries([...own].map(([, name, value]) => [name!, plain(value!)])) }, stdio: "ignore", detached: true });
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
  mkdirSync(path.dirname(log));
  writeFileSync(log, "from before\n", { mode: 0o644 });
  const first = mini.hive("install", "worker", "100.64.0.1", "mini");
  assert.deepEqual([first.status, first.stderr], [0, ""]);
  assert.match(first.stdout, /^The worker mini has started, /);
  assert.ok(first.stdout.includes(log), first.stdout);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "'100.64.0.1' 'mini'"));
  const load = `bootstrap ${DOMAIN} ${mini.plist}`;
  assert.deepEqual(mini.changes(), [load]);
  assert.deepEqual([statSync(log).mode & 0o777, readFileSync(log, "utf8")], [0o600, "from before\n"]);

  const second = mini.hive("install", "worker", "mac.local:5000"); // It goes by its hostname.
  assert.deepEqual([second.status, second.stderr], [0, ""]);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "'mac.local:5000'"));
  assert.deepEqual(mini.changes(), [load, `bootout ${serviceOf("worker")}`, load]);
  assert.deepEqual(readdirSync(path.dirname(mini.plist)), ["hive.worker.plist"]);
});

test("with nobody signed in on the screen, hive install worker says that the worker starts at the next login, and hive uninstall worker removes it all the same", async (t) => {
  const mini = mac(t, "worker");
  mini.note("nobody");
  const { status, stdout, stderr } = mini.hive("install", "worker", "100.64.0.1", "mini");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.match(stdout, /^Nobody is signed in on this computer's screen, so the worker mini starts at the next login/);
  assert.equal(readFileSync(mini.plist, "utf8"), plistOf(mini, "'100.64.0.1' 'mini'"));
  assert.equal(mini.hive("uninstall", "worker").status, 0);
  assert.ok(!existsSync(mini.plist));
});

/** Makes a repo in the home folder, where the tests run hive. */
const withRepo = ({ home }: Mac) => void git(home, "init", "--quiet", "repo");

const noNode = ({ put }: Mac) => put("login", 'PATH=/nowhere; eval "$2"');

/** Has no launchctl on the PATH, only git. */
function noLaunchctl({ home, env, put }: Mac): void {
  rmSync(path.join(home, "bin/launchctl"));
  put("git", `PATH='${process.env.PATH}' exec git "$@"`);
  env.PATH = path.join(home, "bin");
}

/** Each row is what hive doesn't install, why, what makes it so, what it is given, what it says, and the calls that change something. */
const REFUSED: [kind: "worker" | "watch" | "web",why: string, set: (mini: Mac, t: TestContext) => void, args: string[], says: string, changes: (mini: Mac) => string[]][] = [
  ["worker", "the address is none", () => {}, ["http://mac.local", "mini"], "http://mac.local is no address of a dispatcher.", () => []],
  ["worker", "no worker can have the name", () => {}, ["mac.local", "my mini"], "A worker can't be called my mini.", () => []],
  ["worker", "a login shell finds no node, though this terminal does", noNode, ["mac.local", "mini"], "node isn't installed, or isn't on the PATH of a login shell", () => []],
  ["worker", "there is no launchctl", noLaunchctl, ["mac.local", "mini"], "there is no launchctl here", () => []],
  ["worker", "launchctl can't load it", ({ note }) => note("broken"), ["mac.local", "mini"], "Bootstrap failed: 5: Input/output error", ({ plist }) => [`bootstrap ${DOMAIN} ${plist}`]],
  ["watch", "a folder after a good one is in no checkout", withRepo, ["repo", "launchd"], "launchd is in no git checkout", () => []],
  ["watch", "a folder doesn't exist", withRepo, ["repo", "gone"], "gone is in no git checkout", () => []],
  ["watch", "a repo's main folder is bare", ({ home }, t) => void git(clonedRepo(t).origin, "worktree", "add", "--quiet", "--detach", path.join(home, "tree")), ["tree"], "origin.git, is no checkout", () => []],
  ["watch", "a login shell finds no node, though this terminal does", (mini) => (withRepo(mini), noNode(mini)), ["repo"], "node isn't installed, or isn't on the PATH of a login shell", () => []],
  ["watch", "there is no launchctl", (mini) => (withRepo(mini), noLaunchctl(mini)), ["repo"], "there is no launchctl here", () => []],
  ["web", "a folder after a good one is in no checkout", withRepo, ["repo", "launchd"], "launchd is in no git checkout", () => []],
  ["web", "it is given no folder and run in no checkout", () => {}, [], "is in no git checkout", () => []],
  ["web", "a login shell sets a port that is none", (mini) => (withRepo(mini), mini.put("login", `HIVE_WEB_PORT=70000 PATH='${mini.env.PATH}' exec sh -c "$2"`)), ["repo"], "HIVE_WEB_PORT is to be a port, from 0 to 65535, and not 70000.", () => []],
  ["web", "a login shell finds no node, though this terminal does", (mini) => (withRepo(mini), noNode(mini)), ["repo"], "node isn't installed, or isn't on the PATH of a login shell", () => []],
];

for (const [kind, why, set, args, says, changes] of REFUSED) {
  test(`hive install ${kind} says why and installs nothing when ${why}`, async (t) => {
    const mini = mac(t);
    set(mini, t);
    const { status, stdout, stderr } = mini.hive("install", kind, ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.includes(says) && !stderr.includes("    at "), stderr);
    assert.deepEqual(installedOn(mini), []);
    assert.deepEqual(mini.changes(), changes(mini));
  });
}

test("hive install watch has launchd start a watch at login in the main folder of each repo, also of two with the same name, and starts none now", async (t) => {
  const [one, two] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  const inside = path.join(one, "docs");
  mkdirSync(inside);
  const { folder: card } = makeWorktree(one, "A card");
  const mini = mac(t);
  const { status, stdout, stderr } = mini.hive("install", "watch", inside, card, two);
  assert.deepEqual([status, stderr], [0, ""]);

  const files = installedOn(mini);
  assert.equal(files.length, 2, files.join(", "));
  const found = files.map((file) => {
    const name = /^hive\.(watch\.repo-[0-9a-f]+)\.plist$/.exec(file)![1]!;
    const text = readFileSync(path.join(path.dirname(mini.plist), file), "utf8");
    const repo = text.includes(`<string>${one}</string>`) ? one : two;
    assert.equal(text, watchPlistOf(mini, name, repo));
    const log = path.join(mini.home, `.hive/${name}.log`);
    assert.equal(statSync(log).mode & 0o777, 0o600);
    assert.ok(stdout.includes(`${repo}: ${log}\n`), stdout);
    return repo;
  });
  assert.deepEqual(found.sort(), [one, two].sort());
  assert.deepEqual(mini.changes(), []);

  assert.equal(mini.hive("install", "watch", one).status, 0);
  assert.deepEqual([installedOn(mini), mini.changes()], [files, []], "installing one again takes the place of its own only");
});

test("hive uninstall watch removes it for the repos named, or for all, leaves what runs and the worker alone, and says when there is none", async (t) => {
  const [one, two, three] = [clonedRepo(t).checkout, clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = mac(t);
  assert.equal(mini.hive("install", "worker", "mac.local", "mini").status, 0);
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
  t.after(() => void own.kill("SIGKILL"));
  let said = "";
  for (const output of [own.stdout, own.stderr]) output.on("data", (chunk: Buffer) => (said += chunk));
  await until("the notifier reads the updates", () => said.includes("Ctrl-C") || own.exitCode !== null);
  assert.equal(own.exitCode, null, said);

  const installed = mini.hive("install", "notifier");
  assert.deepEqual([installed.status, installed.stderr], [0, ""]);
  assert.match(installed.stdout, /^A notifier runs already on this computer, so that one goes on\. /);
  assert.deepEqual(await launch(mini).ended, [0, null]);
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The notifier doesn't start by itself any more. One that launchd didn't start still runs, and goes on.\n", stderr: "" });
  assert.equal(own.exitCode, null);
  own.kill("SIGTERM");
  assert.deepEqual(await once(own, "close"), [130, null]);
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

/** Each row is what hive install web is given, where it runs, and the repos that it is for, where `card` is a worktree of `a`. */
const WEB_FOLDERS: [what: string, given: (card: string, b: string) => string[], cwd: (mini: Mac, card: string) => string, repos: (a: string, b: string) => string[]][] = [
  ["no folder, for the repo it is run in", () => [], (_, card) => card, (a) => [a]],
  ["folders of two repos", (card, b) => [path.join(b, "docs"), card], ({ home }) => home, (a, b) => [b, a]],
];
for (const [what, given, cwd, repos] of WEB_FOLDERS) {
  test(`hive install web, given ${what}, has launchd start it now, at login and when it ends with an error, and one with other repos takes its place`, async (t) => {
    const [a, b, c] = [clonedRepo(t).checkout, clonedRepo(t).checkout, clonedRepo(t).checkout];
    mkdirSync(path.join(b, "docs"));
    const { folder: card } = makeWorktree(a, "A card");
    const mini = await webMac(t);
    const first = spawnSync(process.execPath, [CLI, "install", "web", ...given(card, b)], { cwd: cwd(mini, card), env: mini.env, encoding: "utf8", timeout: LIMIT });
    assert.deepEqual([first.status, first.stderr], [0, ""]);
    assert.match(first.stdout, /^hive web has started, /);
    for (const words of [`http://127.0.0.1:${mini.port} `, path.join(mini.home, ".hive/web.log"), " uninstall web\n", ...repos(a, b).map((repo) => `\n  ${repo}\n`)]) assert.ok(first.stdout.includes(words), `${words} in ${first.stdout}`);
    assert.equal(readFileSync(mini.plist, "utf8"), webPlistOf(mini, repos(a, b)));
    const load = `bootstrap ${DOMAIN} ${mini.plist}`;
    assert.deepEqual(mini.changes(), [load]);

    const more = [...repos(a, b), c];
    assert.equal(mini.hive("install", "web", ...more).status, 0);
    const bad = mini.hive("install", "web", a, "launchd");
    assert.deepEqual([bad.status, bad.stdout, bad.stderr], [1, "", `Nothing is installed, since ${mini.home}/launchd is in no git checkout.\n`]);
    assert.equal(readFileSync(mini.plist, "utf8"), webPlistOf(mini, more));
    assert.deepEqual(mini.changes(), [load, `bootout ${serviceOf("web")}`, load], "the one that can't be leaves the one before");
    assert.deepEqual(installedOn(mini), ["hive.web.plist"]);
  });
}

test("when launchd starts hive web after a repo's folder has gone, the page says so in its place and shows the others", async (t) => {
  const [gone, good] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = await webMac(t);
  assert.equal(mini.hive("install", "web", gone, good).status, 0);
  rmSync(gone, { recursive: true });
  launch(mini);
  assert.deepEqual(await reposAt(mini.port), [[gone, "it is no git checkout any more"], [good]]);
});

test("a hive web that runs already goes on after hive install web and hive uninstall web, which say so, and the one that launchd starts ends well", async (t) => {
  const [own, other] = [clonedRepo(t).checkout, clonedRepo(t).checkout];
  const mini = await webMac(t);
  const env = { ...mini.env, HIVE_WEB_PORT: String(mini.port) };
  spawn(process.execPath, [CLI, "web", own], { cwd: mini.home, env, stdio: "ignore" });
  assert.deepEqual(await reposAt(mini.port), [[own]]);
  const installed = mini.hive("install", "web", other);
  assert.deepEqual([installed.status, installed.stderr], [0, ""]);
  assert.match(installed.stdout, /^A hive web runs already on this port, so that one goes on, with the repos that it has\. /);
  assert.deepEqual(await launch(mini).ended, [0, null]);

  const second = spawnSync(process.execPath, [CLI, "web", other], { cwd: mini.home, env, encoding: "utf8", timeout: LIMIT });
  assert.deepEqual([second.status, second.stderr], [1, `A hive web is running already on port ${mini.port} of this computer. To run it here instead, stop that one first, or set HIVE_WEB_PORT to another port.\n`], "in a terminal that is an error");
  assert.match((await remove(mini)).stdout, /One that you started yourself goes on\.\n$/);
  assert.deepEqual(await reposAt(mini.port), [[own]]);
});

test("a hive web that launchd started ends with 1 while something else has its port, so that launchd tries again", async (t) => {
  const mini = await webMac(t);
  assert.equal(mini.hive("install", "web", clonedRepo(t).checkout).status, 0);
  const other = createServer();
  t.after(() => void other.close());
  await once(other.listen(mini.port, HOST), "listening");
  assert.deepEqual(await launch(mini).ended, [1, null]);
});

test("hive uninstall web stops the one that launchd started, which ends with 0, leaves the worker, the dispatcher and the watches alone, and then there is none to remove", async (t) => {
  const { checkout } = clonedRepo(t);
  const mini = await webMac(t);
  assert.equal(mini.hive("install", "watch", checkout).status, 0);
  for (const kind of ["worker", "dispatcher"]) writeFileSync(path.join(path.dirname(mini.plist), `hive.${kind}.plist`), kind);
  const all = () => installedOn(mini).map((file) => [file, readFileSync(path.join(path.dirname(mini.plist), file), "utf8")]);
  const others = all();
  assert.equal(others.length, 3);
  assert.equal(mini.hive("install", "web", checkout).status, 0);
  const { pid, ended } = launch(mini);
  mini.note("loaded", String(pid));
  assert.deepEqual(await reposAt(mini.port), [[checkout]]);

  remember();
  assert.deepEqual(await remove(mini), { status: 0, stdout: "The hive web that launchd started has stopped, and doesn't start by itself any more. One that you started yourself goes on.\n", stderr: "" });
  assert.deepEqual(await ended, [0, null]);
  assert.equal(await answerAt(HOST, mini.port), "ECONNREFUSED");
  assert.deepEqual(all(), others);
  assert.deepEqual(mini.changes(), [`bootstrap ${DOMAIN} ${mini.plist}`, `bootout ${serviceOf("web")}`]);

  const again = mini.hive("uninstall", "web");
  assert.deepEqual([again.status, again.stdout, again.stderr], [1, "", "No hive web is installed on this computer, so there is none to remove.\n"]);
});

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

test("an agent that launchctl can't stop stays installed, and why is told", async (t) => {
  const mini = mac(t, "worker");
  assert.equal(mini.hive("install", "worker", "mac.local", "mini").status, 0);
  mini.note("stuck");
  for (const name of ["HOME", "PATH"]) setEnv(t, name, mini.env[name]);
  await assert.rejects(uninstallKind("worker", 300), /Boot-out failed: 1: Operation not permitted/);
  assert.ok(existsSync(mini.plist));
});

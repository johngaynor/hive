import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { test as anyTest } from "node:test";
import type { TestContext } from "node:test";
import { text } from "node:stream/consumers";
import { END } from "../src/factory.ts";
import { uninstallWorker } from "../src/launchd.ts";
import { git, isLocked, saveRun, watchOf } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { CLI, LIMIT, NAMED, hasBegun, isGoing, letEnd, otherComputer, portOf, rowsIn, runsOn, startDispatcher, startNamed, startedBy, tokenOf } from "./dispatching.ts";
import type { Computer } from "./dispatching.ts";
import { clonedRepo, fakeGh, ghPull, newRun, setEnv, until } from "./fake-claude.ts";
import { STOPS, workingClaude } from "./fake-cli.ts";
import { remember } from "./leftovers.ts";

/** A test that fails when it isn't done in time, as in dispatcher.test.ts. */
const test = (name: string, work: (t: TestContext) => Promise<void>) => anyTest(name, { timeout: LIMIT }, work);

const DOMAIN = `gui/${process.getuid!()}`;
const SERVICE = `${DOMAIN}/hive.worker`;

/** The PATH that launchd gives what it starts. */
const BARE = "/usr/bin:/bin:/usr/sbin:/sbin";

/**
 * A launchctl that notes its calls. An agent is loaded while the file `loaded` is
 * there. Its bootout sends SIGTERM to the process that the file names, if any, and
 * returns before the agent is gone, as the real one can.
 */
const LAUNCHCTL = `cd "$HOME/launchd" || exit
echo "$*" >> calls
case "$1 $2" in
  "print ${DOMAIN}") [ ! -e nobody ] ;;
  "print ${SERVICE}") [ -e loaded ] ;;
  "bootstrap ${DOMAIN}")
    [ ! -e nobody ] || { echo "Bootstrap failed: 125: Domain does not support specified action" >&2; exit 125; }
    [ ! -e broken ] && [ ! -e loaded ] || { echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; }
    : > loaded ;;
  "bootout ${SERVICE}")
    [ ! -e stuck ] || { echo "Boot-out failed: 1: Operation not permitted" >&2; exit 1; }
    pid=$(cat loaded)
    [ -z "$pid" ] || kill -TERM "$pid"
    { sleep 0.3; while [ -n "$pid" ] && kill -0 "$pid"; do sleep 0.05; done; rm loaded; } > /dev/null 2>&1 &
    echo "Boot-out failed: 36: Operation now in progress" >&2
    exit 36 ;;
  *) exit 64 ;;
esac`;

interface Mac extends Computer {
  hive: (...args: string[]) => { status: number | null; stdout: string; stderr: string };
  /** Makes a file that the stand-in for launchctl goes by. */
  note: (name: "nobody" | "broken" | "stuck" | "loaded", text?: string) => void;
  /** What launchctl was called with so far, without the calls that only ask. */
  changes: () => string[];
  plist: string;
  login: string;
}

/** A Mac with a launchctl, and a login shell that alone sets the PATH on which node is. */
function mac(t: TestContext, token?: string): Mac {
  const computer = otherComputer(t, token);
  const { home, env, put } = computer;
  const folder = path.join(home, "launchd");
  mkdirSync(folder);
  put("launchctl", LAUNCHCTL);
  put("login", `PATH='${path.dirname(process.execPath)}:${env.PATH}' exec sh -c "$2"`);
  const login = path.join(home, "bin/login");
  env.SHELL = login;
  const calls = path.join(folder, "calls");
  return {
    ...computer,
    login,
    hive: (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: "utf8", timeout: LIMIT }),
    note: (name, text = "") => writeFileSync(path.join(folder, name), text),
    changes: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter((call) => !call.startsWith("print ")) : []),
    plist: path.join(home, "Library/LaunchAgents/hive.worker.plist"),
  };
}

/** The whole plist of an agent called `name`, that runs `command` in `folder`. */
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
<string>${login}</string>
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
const watchPlistOf = (mini: Mac, name: string, repo: string) => agentOf(mini, name, "watch", repo, "");

/** The files in the folder that launchd reads at login. */
const installedOn = ({ plist }: Mac) => (existsSync(path.dirname(plist)) ? readdirSync(path.dirname(plist)).sort() : []);

/** Starts what the plist says as launchd does: in a process group of its own, with nothing of this environment. */
function startAsLaunchd({ home, login }: Mac, plist: string) {
  const text = readFileSync(plist, "utf8");
  const plain = (xml: string) => xml.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  const strings = /<array>(.*?)<\/array>/s.exec(text)![1]!.matchAll(/<string>(.*?)<\/string>/gs);
  const [shell, ...args] = [...strings].map(([, text]) => plain(text!));
  const cwd = plain(/<key>WorkingDirectory<\/key>\n<string>(.*?)<\/string>/s.exec(text)![1]!);
  const { username } = userInfo();
  return spawn(shell!, args, { cwd, env: { HOME: home, USER: username, LOGNAME: username, SHELL: login, PATH: BARE }, stdio: "ignore", detached: true });
}

test("hive install worker has launchd start the worker now, at login and each time that it ends, and one with another address and name takes its place", async (t) => {
  const mini = mac(t);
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
  assert.deepEqual(mini.changes(), [load, `bootout ${SERVICE}`, load]);
  assert.deepEqual(readdirSync(path.dirname(mini.plist)), ["hive.worker.plist"]);
});

test("with nobody signed in on the screen, hive install worker says that the worker starts at the next login, and hive uninstall worker removes it all the same", async (t) => {
  const mini = mac(t);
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
const REFUSED: [kind: "worker" | "watch", why: string, set: (mini: Mac, t: TestContext) => void, args: string[], says: string, changes: (mini: Mac) => string[]][] = [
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
  const mini = mac(t, tokenOf(home));
  const name = "it's\\a&b<c\\\\";
  assert.equal(mini.hive("install", "worker", `127.0.0.1:${portOf(home)}`, name).status, 0);

  const worker = startAsLaunchd(mini, mini.plist);
  const ended = once(worker, "close");
  mini.note("loaded", String(worker.pid));
  await until("it takes runs", () => said().includes(`${name}: takes runs.\n`), 30);
  const b = startNamed(t, "b");
  await until("b runs there", () => hasBegun(mini.home, "b"), 30);

  remember();
  // Not with mini.hive, which holds up this process. The worker is this one's child, and would count as running until it is asked how that ended.
  const removing = spawn(process.execPath, [CLI, "uninstall", "worker"], { cwd: mini.home, env: mini.env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, [status]] = await Promise.all([text(removing.stdout), text(removing.stderr), once(removing, "close")]);
  assert.deepEqual([status, stdout, stderr], [0, "The worker has stopped, and doesn't start by itself any more.\n", ""]);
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

test("an agent that launchctl can't stop stays installed, and why is told", async (t) => {
  const mini = mac(t);
  assert.equal(mini.hive("install", "worker", "mac.local", "mini").status, 0);
  mini.note("stuck");
  for (const name of ["HOME", "PATH"]) setEnv(t, name, mini.env[name]);
  await assert.rejects(uninstallWorker(300), /Boot-out failed: 1: Operation not permitted/);
  assert.ok(existsSync(mini.plist));
});

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { claim, hiveTabs, isTabOf, replaced, tabName, toClose } from "../../herdr/mods/hive/closing.js";
import { idleOf } from "../../herdr/mods/hive/idle.ts";
import "../leftovers.ts";

const GONE = "/code/api-worktrees/export";
const HERE = "/code/api-worktrees/sort";
/** The worktree of a card named export in another repo of the space. */
const TWIN = "/code/web-worktrees/export";

/** A `hive: export` tab with one pane in the folder, whose foreground process is `pid`. */
const tab = (id: string, more: object = {}) => ({ id, name: tabName("export"), folders: [GONE], pids: [100], ...more });
/** The same of a tab that Follow opened. */
const follow = (id: string, more: object = {}) => tab(id, { name: "hive follow: export", ...more });
/** And of one that Take over opened. */
const take = (id: string, more: object = {}) => tab(id, { name: "hive take: export", ...more });
/** The main folder of the repo that the panel shows, whose worktree GONE is. */
const MAIN = "/code/api";
/** A card as cards.ts gives it. */
const card = (more: object = {}) => ({ name: "export", folder: HERE, status: "Asking", pid: null, asks: { key: "q2" }, ...more });
const ANSWER = { folder: HERE, key: "q1" };

/** Each row is the tabs, the pids of the idle shells, the folders that are gone, the card as read, and the tabs that answered, which tabs close, and the main folders of the repos that the panel shows when not only MAIN. */
const CLOSES: [what: string, tabs: object[], idle: number[], gone: string[], cards: object[], answers: object, closes: string[], mains?: string[]][] = [
  ["a tab in a folder that is gone, where nothing runs", [tab("t1")], [100], [GONE], [], {}, ["t1"]],
  ["a tab in a folder that is still there", [tab("t1")], [100], [], [], {}, []],
  ["a tab in a folder that is gone, where something runs", [tab("t1")], [], [GONE], [], {}, []],
  ["a tab with two panes, of which one runs something", [tab("t1", { folders: [GONE, GONE], pids: [100, 101] })], [100], [GONE], [], {}, []],
  ["a tab with two panes, of which one is in a folder that is there", [tab("t1", { folders: [GONE, HERE], pids: [100, 101] })], [100, 101], [GONE], [], {}, []],
  ["a tab whose foreground process isn't known", [tab("t1", { pids: [null] })], [100], [GONE], [], {}, []],
  ["a tab with no pane", [tab("t1", { folders: [], pids: [] })], [100], [GONE], [], {}, []],
  ["a tab with a pane whose folder isn't known", [tab("t1", { folders: [undefined] })], [100], [GONE], [], {}, []],
  ["the hive watch tab", [tab("t1", { name: "hive watch" })], [100], [GONE], [], {}, []],
  ["a tab of another name", [tab("t1", { name: "zsh" })], [100], [GONE], [], {}, []],
  ["a tab whose name has no space after the colon", [tab("t1", { name: "hive:export" })], [100], [GONE], [], {}, []],
  ["an answer's tab, once the card asks something else", [tab("t1", { folders: [HERE] })], [100], [], [card()], { t1: ANSWER }, ["t1"]],
  ["an answer's tab, once the card is on its pull request", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "On PR", asks: null })], { t1: ANSWER }, ["t1"]],
  ["an answer's tab, once the card needs you on its pull request", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "See PR", asks: null })], { t1: ANSWER }, ["t1"]],
  ["an answer's tab, while the card still asks the same", [tab("t1", { folders: [HERE] })], [100], [], [card({ asks: { key: "q1" } })], { t1: ANSWER }, []],
  ["an answer's tab, once the card is stuck", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "Stuck", asks: null })], { t1: ANSWER }, []],
  ["an answer's tab, while a hive runs the card", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "Working", pid: 7, asks: null })], { t1: ANSWER }, []],
  ["an answer's tab, where something runs", [tab("t1", { folders: [HERE] })], [], [], [card({ status: "On PR", asks: null })], { t1: ANSWER }, []],
  ["an answer's tab, once its card is no card of the repo", [tab("t1", { folders: [HERE] })], [100], [], [], { t1: ANSWER }, []],
  ["a tab that no answer opened, once its card has ended", [tab("t1", { folders: [HERE] })], [100], [], [card({ status: "On PR", asks: null })], {}, []],
  ["two tabs of the card, of which one is idle", [tab("t1"), tab("t2", { pids: [101] })], [100], [GONE], [], {}, ["t1"]],
  ["a follow tab in a folder that is gone, where a shell is idle", [follow("t1")], [100], [GONE], [], {}, ["t1"]],
  ["a follow tab in a folder that is gone, whose process isn't known", [follow("t1", { pids: [null] })], [], [GONE], [], {}, ["t1"]],
  ["a follow tab in a folder that is gone, where something runs", [follow("t1")], [], [GONE], [], {}, []],
  ["a follow tab in a folder that is gone, where something runs beside an idle shell and a process that isn't known", [follow("t1", { folders: [GONE, GONE, GONE], pids: [100, null, 101] })], [100], [GONE], [], {}, []],
  ["a follow tab with no pane", [follow("t1", { folders: [], pids: [] })], [100], [GONE], [], {}, []],
  ["a follow tab with a pane whose folder isn't known", [follow("t1", { folders: [undefined] })], [100], [GONE], [], {}, []],
  ["a follow tab in the card's folder, once the card has ended", [follow("t1")], [100], [], [card({ folder: GONE, status: "On PR", asks: null })], {}, []],
  ["a follow tab in the repo's main folder, once the card's own is gone", [follow("t1", { folders: [MAIN] })], [100], [GONE], [], {}, ["t1"]],
  ["a follow tab in the repo's main folder, while the card's own is there", [follow("t1", { folders: [MAIN] })], [100], [], [], {}, []],
  ["a follow tab in the repo's main folder, while the card is in the folder that its worktree was moved to", [follow("t1", { folders: [MAIN] })], [100], [GONE], [card({ folder: "/code/moved/export" })], {}, []],
  ["a follow tab in the repo's main folder, once the card's own is gone, while another card is in the folder that its worktree was moved to", [follow("t1", { folders: [MAIN] })], [100], [GONE], [card({ name: "sort", folder: "/code/moved/sort" })], {}, ["t1"]],
  ["a follow tab in the repo's main folder, once the card's own is gone, while another repo that the panel shows has a card of the same name", [follow("t1", { folders: [MAIN] })], [100], [GONE], [card({ folder: TWIN })], {}, ["t1"], [MAIN, "/code/web"]],
  ["a follow tab in the main folder of a repo that the panel doesn't show", [follow("t1", { folders: ["/code/web"] })], [100], [GONE, TWIN], [], {}, []],
  ["an answer's tab in the repo's main folder, once the card's own is gone", [tab("t1", { folders: [MAIN] })], [100], [GONE], [], {}, []],
  ["a tab of Take over in a folder that is gone, where a shell is idle", [take("t1")], [100], [GONE], [], {}, ["t1"]],
  ["a tab of Take over in a folder that is gone, whose process isn't known", [take("t1", { pids: [null] })], [], [GONE], [], {}, []],
  ["a tab of Take over in a folder that is gone, where something runs", [take("t1")], [], [GONE], [], {}, []],
  ["a tab of Take over in a folder that is gone, where a shell is idle beside a process that isn't known", [take("t1", { folders: [GONE, GONE], pids: [100, null] })], [100], [GONE], [], {}, []],
  ["a tab of Take over with no pane", [take("t1", { folders: [], pids: [] })], [100], [GONE], [], {}, []],
  ["a tab of Take over in the card's folder, where a shell is idle, while the card is stuck", [take("t1")], [100], [], [card({ folder: GONE, status: "Stuck", asks: null })], {}, []],
  ["a tab of Take over in the repo's main folder, once the card's own is gone", [take("t1", { folders: [MAIN] })], [100], [GONE], [], {}, ["t1"]],
  ["a tab of Take over in the repo's main folder, while the card is in the folder that its worktree was moved to", [take("t1", { folders: [MAIN] })], [100], [GONE], [card({ folder: "/code/moved/export" })], {}, []],
];
for (const [what, tabs, idle, gone, cards, answers, closes, mains = [MAIN]] of CLOSES) {
  test(`${closes.length > 0 ? "closes" : "keeps"} ${what}`, () => {
    assert.deepEqual(toClose({ tabs, cards, idle: new Set(idle), gone: new Set(gone), answers, mains }), closes);
  });
}

/** Each row is the tabs, the pids of the idle shells, and which tabs a new answer to the card replaces. */
const REPLACED: [what: string, tabs: object[], idle: number[], replaces: string[]][] = [
  ["an idle tab in its folder", [tab("t1", { folders: [HERE] })], [100], ["t1"]],
  ["two idle tabs in its folder", [tab("t1", { folders: [HERE] }), tab("t2", { folders: [HERE], pids: [101] })], [100, 101], ["t1", "t2"]],
  ["a tab where something runs", [tab("t1", { folders: [HERE] })], [], []],
  ["the idle tab of another card", [tab("t1", { folders: [HERE], name: tabName("sort") })], [100], []],
  ["an idle tab that a cd took to another folder", [tab("t1", { folders: [GONE] })], [100], ["t1"]],
  ["an idle tab in the worktree of the same name of another repo", [tab("t1", { folders: [TWIN] })], [100], []],
  ["an idle tab that a cd took to a folder in that worktree", [tab("t1", { folders: [`${TWIN}/src`] })], [100], []],
  ["the card's idle follow tab", [follow("t1", { folders: [HERE] })], [100], []],
];
for (const [what, tabs, idle, replaces] of REPLACED) {
  test(`a new answer ${replaces.length > 0 ? "replaces" : "leaves"} ${what}`, () => {
    assert.deepEqual(replaced({ tabs, card: card(), idle: new Set(idle), cards: [card()], answers: {} }), replaces);
  });
}

/** Each row is a tab, the tabs that answered, and whether it is the tab of the card in HERE, when a card in TWIN has the same name. */
const TWINS: [what: string, tab: object, answers: object, isIts: boolean][] = [
  ["in its own folder", tab("t1", { folders: [HERE] }), {}, true],
  ["in a folder in its own", tab("t1", { folders: [`${HERE}/src`] }), {}, true],
  ["in the other's folder", tab("t1", { folders: [TWIN] }), {}, false],
  ["in neither's folder, with nothing to say whose,", tab("t1", { folders: ["/home"] }), {}, false],
  ["in no folder that is known", tab("t1", { folders: [undefined] }), {}, false],
  ["in neither's folder, which an answer to it opened", tab("t1", { folders: ["/home"] }), { t1: ANSWER }, true],
  ["in neither's folder, which an answer to the other opened", tab("t1", { folders: ["/home"] }), { t1: { folder: TWIN, key: "q9" } }, false],
  ["in the other's folder, which an answer to it opened", tab("t1", { folders: [TWIN] }), { t1: ANSWER }, true],
  ["in its own folder, which an answer to the other opened", tab("t1", { folders: [HERE] }), { t1: { folder: TWIN, key: "q9" } }, false],
];
for (const [what, one, answers, isIts] of TWINS) {
  test(`with a card of the same name in another repo, a tab ${what} is ${isIts ? "" : "not "}the card's`, () => {
    const cards = [card(), card({ folder: TWIN })];
    assert.equal(isTabOf(one, card(), { cards, answers }), isIts);
    assert.deepEqual(replaced({ tabs: [one], card: card(), idle: new Set([100]), cards, answers }), isIts ? ["t1"] : [], "a new answer goes by the same");
  });
}

test("the tabs of a space are those whose names start with hive:, hive follow: or hive take:, with the folder and the process of each pane", () => {
  const space = { tabs: [{ id: "t1", name: "hive: export" }, { id: "t2", name: "hive watch" }, { id: "t3", name: "zsh" }, { id: "t4", name: "hive: sort" }, { id: "t5" }, { id: "t6", name: "hive follow: sort" }, { id: "t7", name: "hive follow" }, { id: "t8", name: "hive take: sort" }, { id: "t9", name: "hive take" }] };
  const panes = [
    { tab: "t1", terminal: "a", cwd: "/x" },
    { tab: "t1", terminal: "b", cwd: "/y" },
    { tab: "t2", terminal: "c", cwd: "/x" },
    { tab: "t4", terminal: "mini/d", cwd: "/z" },
    { tab: "t4", terminal: "e", cwd: "/z" },
    { tab: "t6", terminal: "a", cwd: "/z" },
    { tab: "t8", terminal: "b", cwd: "/z" },
  ];
  const terminals = [{ address: "a", foreground: { pid: 5 } }, { address: "b" }, { address: "mini/d", foreground: { pid: 6 } }, { address: "d", foreground: { pid: 8 } }];
  assert.deepEqual(hiveTabs(space, panes, terminals), [
    { id: "t1", name: "hive: export", folders: ["/x", "/y"], pids: [5, null] },
    { id: "t4", name: "hive: sort", folders: ["/z", "/z"], pids: [null, null] },
    { id: "t6", name: "hive follow: sort", folders: ["/z"], pids: [5] },
    { id: "t8", name: "hive take: sort", folders: ["/z"], pids: [null] },
  ]);
});

test("the tab that an answer opened is the new one of its name, once it shows, and is forgotten once it is gone", () => {
  const wait = { space: "s1", name: tabName("export"), folder: HERE, key: "q1", before: ["t1"], at: 1000 };
  const tabs = [tab("t1"), tab("t2")];
  /** What a look at the space with the id finds, with all that there is in Herdr. */
  const look = (answers: object, tabs: object[], more: object = {}) => claim(answers as never, { space: "s1", tabs, now: 2000, live: ["t1", "t2"], spaces: ["s1", "s2"], cards: [], ...more });
  assert.deepEqual(look({ pending: [wait], tabs: {} }, tabs), { pending: [], tabs: { t2: ANSWER } });
  assert.deepEqual(look({ pending: [wait], tabs: {} }, [tab("t1")]), { pending: [wait], tabs: {} }, "it doesn't show yet");
  assert.deepEqual(look({ pending: [wait], tabs: {} }, [tab("t1")], { now: 100_000 }), { pending: [], tabs: {} }, "it never does");
  assert.deepEqual(look({ pending: [], tabs: { t2: ANSWER, t9: ANSWER } }, tabs), { pending: [], tabs: { t2: ANSWER } });
  assert.deepEqual(look({ pending: [wait], tabs: { t2: ANSWER } }, tabs), { pending: [wait], tabs: { t2: ANSWER } }, "a tab that is taken is not taken twice");
  // You answered in s1 and went to s2, which has a tab of that name of its own, and stayed there a while.
  const elsewhere = { space: "s2", now: 100_000 };
  assert.deepEqual(look({ pending: [wait], tabs: {} }, [tab("t1"), tab("t5")], elsewhere), { pending: [wait], tabs: {} }, "a look at another space neither takes its tabs nor gives the answer up");
  assert.deepEqual(look({ pending: [wait], tabs: {} }, tabs, { ...elsewhere, spaces: ["s2"] }), { pending: [], tabs: {} }, "but the answer of a space that is gone is");
});

test("two answers on their way to cards of the same name in two repos each get their own tab, whichever shows first", () => {
  const wait = { space: "s1", name: tabName("export"), folder: HERE, key: "q1", before: [], at: 1000 };
  const twin = { ...wait, folder: TWIN, key: "q9" };
  const [its, others] = [tab("t2", { folders: [HERE] }), tab("t1", { folders: [TWIN] })];
  const look = (pending: object[], tabs: object[], cards: object[] = []) => claim({ pending, tabs: {} } as never, { space: "s1", tabs, now: 2000, live: ["t1", "t2"], spaces: ["s1"], cards });
  const both = { t1: { folder: TWIN, key: "q9" }, t2: ANSWER };
  assert.deepEqual(look([wait, twin], [others, its]), { pending: [], tabs: both });
  assert.deepEqual(look([twin, wait], [others, its]), { pending: [], tabs: both });
  assert.deepEqual(look([wait, twin], [others]), { pending: [wait], tabs: { t1: both.t1 } }, "the first one's doesn't show yet");
  const unknown = tab("t1", { folders: [undefined] });
  assert.deepEqual(look([wait, twin], [unknown]), { pending: [wait, twin], tabs: {} }, "a tab whose folder isn't known yet is nobody's");
  assert.deepEqual(look([wait], [unknown], [card(), card({ folder: TWIN })]), { pending: [wait], tabs: {} }, "nor is it with one answer on its way, as the other card's tab may have been opened by a click");
});

/** Each row is a process, started as `file` with `args`, and whether it is a shell with nothing under it. */
const SCRIPTS = mkdtempSync(path.join(tmpdir(), "hive-"));
after(() => rmSync(SCRIPTS, { recursive: true }));
const SCRIPT = path.join(SCRIPTS, "deploy.sh");
writeFileSync(SCRIPT, "#!/bin/sh\nread answer\n");

/** Each row is what a shell is started as, what is typed to it, and whether it is at its prompt. */
const PROCESSES: [what: string, file: string, args: string[], idle: boolean, typed?: string][] = [
  ["a shell waiting for input", "sh", [], true],
  ["an interactive shell", "sh", ["-i"], true],
  ["a shell at which a command was typed, which runs under it", "sh", [], false, "sleep 5\n"],
  ["a shell that was given a command, which waits at a read", "sh", ["-c", "read answer"], false],
  ["an interactive shell that was given a command, which waits at a read, as the shell of a chat that hive starts,", "sh", ["-ic", "read answer"], false],
  ["a shell that runs a script, which waits at a read", "sh", [SCRIPT], false],
  ["a command that is no shell", "sleep", ["30"], false],
];
for (const [what, file, args, idle, typed] of PROCESSES) {
  test(`${what} is ${idle ? "" : "not "}an idle shell`, async () => {
    const process = spawn(file, args, { stdio: ["pipe", "ignore", "ignore"] });
    if (typed !== undefined) process.stdin.write(typed);
    await new Promise((resolve) => setTimeout(resolve, 200)); // For a shell to start its command.
    assert.deepEqual(idleOf([process.pid!], []).idle, idle ? [process.pid] : []);
  });
}

/** The first line of what the sh of a chat runs, and what it was in two older versions of hive, since a chat goes on when the panel is updated: before a chat told Herdr how to bring it back, and when hive first had chats. */
const CHAT = 'if [ -n "$OSC7577_TOKEN" ]; then (';
const OLDER_CHAT = 'HIVE_CHAT_PROMPT="$1" HIVE_CHAT_ABOUT="$2" HIVE_CHAT_FIRST="$3" HIVE_CHAT_ACCOUNT="$4" "${SHELL:-/bin/zsh}" -lic "exec /bin/sh -c \'';
const FIRST_CHAT = '"${SHELL:-/bin/zsh}" -lic "exec claude --permission-mode=auto"';
/** Each row is the processes that there are, as ps lists them, of which 9 is a shell at its prompt, and whether that shell is bare: whether it has a terminal, in which nothing runs but such shells and the login that started one. */
const BARE: [what: string, processes: string[], bare: boolean][] = [
  ["that Herdr opened on a Mac", ["    1     0 ??       /sbin/launchd", "    5     1 ??       /Applications/Herdr.app/herdr-core", "    9     5 ttys003  -zsh"], true],
  ["that Herdr opened on Linux", ["    1     0 ?        /sbin/init", "    5     1 ?        herdr-core", "    9     5 pts/3    /bin/bash -l"], true],
  ["that login started", ["5 1 ?? herdr-core", "7 5 ttys003 /usr/bin/login -fp jo", "9 7 ttys003 -zsh"], true],
  ["in another at its prompt", ["5 1 ?? herdr-core", "7 5 ttys003 -zsh", "8 7 ttys003 bash", "9 8 ttys003 sh"], true],
  ["while something runs in another terminal", ["5 1 ?? herdr-core", "8 5 ttys004 vim notes.md", "9 5 ttys003 -zsh"], true],
  ["in another at which something runs in the background", ["5 1 ?? herdr-core", "7 5 ttys003 -zsh", "8 7 ttys003 npm run dev", "9 7 ttys003 bash"], false],
  ["beside what a subshell that has ended put in the background", ["1 0 ?? /sbin/launchd", "5 1 ?? herdr-core", "8 1 ttys003 npm run dev", "9 5 ttys003 -zsh"], false],
  ["in another that runs a command", ["5 1 ?? herdr-core", "7 5 ttys003 zsh -lic make; zsh", "9 7 ttys003 zsh"], false],
  ["in an editor that was started at another", ["5 1 ?? herdr-core", "6 5 ttys003 -zsh", "7 6 ttys003 vim notes.md", "9 7 ttys003 /bin/zsh"], false],
  ...[["", CHAT], [" that an older hive started", OLDER_CHAT], [" that the first hive with chats started", FIRST_CHAT]].map(([whose, starts]): [string, string[], boolean] => [
    `in the editor of your message in a chat${whose}`, ["5 1 ?? herdr-core", `6 5 ttys003 /bin/sh -ic ${starts}`, "7 6 ttys003 claude --permission-mode=auto", "8 7 ttys003 vim /tmp/prompt.md", "9 8 ttys003 /bin/zsh"], false,
  ]),
  ["in a terminal of its own that a chat's Claude Code opened", ["5 1 ?? herdr-core", `6 5 ttys003 /bin/sh -ic ${CHAT}`, "7 6 ttys003 claude --permission-mode=auto", "9 7 ttys004 /bin/zsh"], true],
  ["with no terminal on a Mac", ["7 1 ttys003 node server.js", "9 7 ?? sh"], false],
  ["with no terminal on Linux", ["7 1 pts/3 node server.js", "9 7 ? sh"], false],
];
for (const [what, processes, bare] of BARE) {
  test(`an idle shell ${what} is ${bare ? "" : "not "}bare`, () => {
    assert.deepEqual(idleOf([9], [], processes.join("\n")), { idle: [9], bare: bare ? [9] : [], shells: [9], gone: [], ended: [] });
  });
}

test("a shell with something under it is neither idle nor bare", () => {
  assert.deepEqual(idleOf([8, 9, 10], [], "5 1 ?? herdr-core\n8 5 ttys003 login -fp me\n9 8 ttys003 -zsh\n10 9 ttys003 make"), { idle: [], bare: [], shells: [8, 9], gone: [], ended: [] });
});

test("a process that has ended is not an idle shell, and nor is anything that is no pid", async () => {
  const ended = spawn("true");
  await once(ended, "close");
  assert.deepEqual(idleOf([ended.pid!, 0.5, -3], []).idle, []);
});

test("the processes that have ended are the ones that idle.ts says so of, as it prints them, and not one that runs", async () => {
  const ended = spawn("true");
  await once(ended, "close");
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/idle.ts"), JSON.stringify({ pids: [process.pid, ended.pid], folders: [] })], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out).ended, [ended.pid]);
});

test("a shell at its prompt is idle also when the list of all processes is longer than the 1 MB that Node allows by default", (t) => {
  const bin = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(bin, { recursive: true }));
  writeFileSync(path.join(bin, "list"), `  7     1 ??       node ${"x".repeat(2_000_000)}\n  8     1 ttys003  -zsh\n`);
  writeFileSync(path.join(bin, "ps"), `#!/bin/sh\nexec cat '${path.join(bin, "list")}'\n`, { mode: 0o755 });
  const before = process.env.PATH;
  t.after(() => void (process.env.PATH = before));
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  assert.deepEqual(idleOf([7, 8], []).idle, [8]);
});

test("the folders that don't exist are the ones that idle.ts says are gone, as it prints them", (t) => {
  const here = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(here, { recursive: true }));
  const folders = [here, path.join(here, "removed"), "relative"];
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/idle.ts"), JSON.stringify({ pids: [], folders })], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), { idle: [], bare: [], shells: [], gone: [path.join(here, "removed")], ended: [] });
});

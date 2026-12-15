import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { claim, hiveTabs, replaced, shellOf, tabName, toClose } from "../herdr/mods/hive/closing.js";
import { idleOf } from "../herdr/mods/hive/idle.ts";

const GONE = "/code/api-worktrees/export";
const HERE = "/code/api-worktrees/sort";

/** A `hive: export` tab with one pane in the folder, whose foreground process is `pid`. */
const tab = (id: string, more: object = {}) => ({ id, name: tabName("export"), folders: [GONE], pids: [100], ...more });
/** A card as cards.ts gives it. */
const card = (more: object = {}) => ({ name: "export", folder: HERE, status: "Asking", pid: null, asks: { key: "q2" }, ...more });
const ANSWER = { folder: HERE, key: "q1" };

/** Each row is the tabs, the pids of the idle shells, the folders that are gone, the card as read, and the tabs that answered, and which tabs close. */
const CLOSES: [what: string, tabs: object[], idle: number[], gone: string[], cards: object[], answers: object, closes: string[]][] = [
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
];
for (const [what, tabs, idle, gone, cards, answers, closes] of CLOSES) {
  test(`${closes.length > 0 ? "closes" : "keeps"} ${what}`, () => {
    assert.deepEqual(toClose({ tabs, cards, idle: new Set(idle), gone: new Set(gone), answers }), closes);
  });
}

/** Each row is the tabs, the pids of the idle shells, and which tabs a new answer to the card replaces. */
const REPLACED: [what: string, tabs: object[], idle: number[], replaces: string[]][] = [
  ["an idle tab in its folder", [tab("t1", { folders: [HERE] })], [100], ["t1"]],
  ["two idle tabs in its folder", [tab("t1", { folders: [HERE] }), tab("t2", { folders: [HERE], pids: [101] })], [100, 101], ["t1", "t2"]],
  ["a tab where something runs", [tab("t1", { folders: [HERE] })], [], []],
  ["the idle tab of another card", [tab("t1", { folders: [HERE], name: tabName("sort") })], [100], []],
  ["an idle tab that a cd took to another folder", [tab("t1", { folders: [GONE] })], [100], ["t1"]],
];
for (const [what, tabs, idle, replaces] of REPLACED) {
  test(`a new answer ${replaces.length > 0 ? "replaces" : "leaves"} ${what}`, () => {
    assert.deepEqual(replaced({ tabs, card: card(), idle: new Set(idle) }), replaces);
  });
}

/** Each row is the tabs, the pids of the idle shells, and the tab that Open a terminal goes to on a stuck card, or null when it opens a new one. */
const SHELLS: [what: string, tabs: object[], idle: number[], goesTo: string | null][] = [
  ["an idle shell in its folder", [tab("t1", { folders: [HERE], pids: [99] }), tab("t2", { folders: [HERE] })], [100], "t2"],
  ["a tab whose command has ended, so that its process isn't known", [tab("t1", { folders: [HERE], pids: [null] })], [100], null],
  ["a tab with no pane", [tab("t1", { folders: [], pids: [] })], [100], null],
  ["a tab where something runs", [tab("t1", { folders: [HERE] })], [], null],
  ["an idle shell that a cd took to another folder", [tab("t1", { folders: [GONE] })], [100], null],
  ["another card's idle shell", [tab("t1", { folders: [HERE], name: tabName("sort") })], [100], null],
  ["no tab", [], [], null],
];
for (const [what, tabs, idle, goesTo] of SHELLS) {
  test(`a terminal for a stuck card with ${what} is ${goesTo === null ? "a new tab" : "that one"}`, () => {
    assert.equal(shellOf({ tabs, card: card(), idle: new Set(idle) }), goesTo);
  });
}

test("the tabs of a space are those whose names start with hive:, with the folder and the process of each pane", () => {
  const space = { tabs: [{ id: "t1", name: "hive: export" }, { id: "t2", name: "hive watch" }, { id: "t3", name: "zsh" }, { id: "t4", name: "hive: sort" }, { id: "t5" }] };
  const panes = [
    { tab: "t1", terminal: "a", cwd: "/x" },
    { tab: "t1", terminal: "b", cwd: "/y" },
    { tab: "t2", terminal: "c", cwd: "/x" },
    { tab: "t4", terminal: "mini/d", cwd: "/z" },
    { tab: "t4", terminal: "e", cwd: "/z" },
  ];
  const terminals = [{ address: "a", foreground: { pid: 5 } }, { address: "b" }, { address: "mini/d", foreground: { pid: 6 } }, { address: "d", foreground: { pid: 8 } }];
  assert.deepEqual(hiveTabs(space, panes, terminals), [
    { id: "t1", name: "hive: export", folders: ["/x", "/y"], pids: [5, null] },
    { id: "t4", name: "hive: sort", folders: ["/z", "/z"], pids: [null, null] },
  ]);
});

test("the tab that an answer opened is the new one of its name, once it shows, and is forgotten once it is gone", () => {
  const wait = { space: "s1", name: tabName("export"), folder: HERE, key: "q1", before: ["t1"], at: 1000 };
  const tabs = [tab("t1"), tab("t2")];
  /** What a look at the space with the id finds, with all that there is in Herdr. */
  const look = (answers: object, tabs: object[], more: object = {}) => claim(answers as never, { space: "s1", tabs, now: 2000, live: ["t1", "t2"], spaces: ["s1", "s2"], ...more });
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
  ["a shell that runs a script, which waits at a read", "sh", [SCRIPT], false],
  ["a command that is no shell", "sleep", ["30"], false],
];
for (const [what, file, args, idle, typed] of PROCESSES) {
  test(`${what} is ${idle ? "" : "not "}an idle shell`, async (t) => {
    const process = spawn(file, args, { stdio: ["pipe", "ignore", "ignore"] });
    t.after(() => process.kill("SIGKILL"));
    if (typed !== undefined) process.stdin.write(typed);
    await new Promise((resolve) => setTimeout(resolve, 200)); // For a shell to start its command.
    assert.deepEqual(idleOf([process.pid!], []).idle, idle ? [process.pid] : []);
  });
}

test("a process that has ended is not an idle shell, and nor is anything that is no pid", async () => {
  const ended = spawn("true");
  await once(ended, "close");
  assert.deepEqual(idleOf([ended.pid!, 0.5, -3], []).idle, []);
});

test("the folders that don't exist are the ones that idle.ts says are gone, as it prints them", (t) => {
  const here = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(here, { recursive: true }));
  const folders = [here, path.join(here, "removed"), "relative"];
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/idle.ts"), JSON.stringify({ pids: [], folders })], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), { idle: [], gone: [path.join(here, "removed")] });
});

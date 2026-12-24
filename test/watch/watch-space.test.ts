// hive watch in the folder of a space with two repos, which starts a watch for
// each, as a process of its own.
// Starts hive: watch, carry-on
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { saidBy } from "../../src/error.ts";
import { git } from "../../src/git/git.ts";
import { cardName, worktreesOf } from "../../src/git/worktree.ts";
import { lockWatch, watchOf } from "../../src/watch/file.ts";
import { KEY, ME, STATES, clonedRepo, commands, fakeClaude, fakeGh, inSpace, linearIssue, linkLost, setEnv, until, whyRefused } from "../fake-claude.ts";
import type { Told } from "../fake-claude.ts";
import { CLI, asks, hive } from "../fake-cli.ts";
import { folderOf } from "../fake-watch.ts";
import { remember } from "../leftovers.ts";

interface Repo {
  /** The name of its link in the space. */
  name: string;
  checkout: string;
  /** Its issue in Todo, which has its label, and the folder that the card of that is to have in this repo. */
  issue: Told;
  folder: string;
}

/** The space acme with two repos, in the order of their names, each with an issue in Todo when `todo` is true. A stand-in for Linear answers each hive that the test starts. The watch of the repo in `breaks` ends as it starts, with an error of two lines. */
function twoRepos(t: TestContext, { todo = false, breaks = false }: { todo?: boolean; breaks?: boolean } = {}): { space: string; repos: [Repo, Repo] } {
  fakeGh(t);
  let space = "";
  const repos = [5, 6]
    .map((number) => {
      const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
      commitToOrigin("hive.yaml", "issues: LAB\n");
      space = inSpace(t, checkout);
      const name = path.basename(path.dirname(checkout)); // As inSpace calls the link.
      const title = `Card ${number}`;
      const issue: Told = { number, title, state: "unstarted", labels: [{ name: "acme", group: "Space" }, { name, group: "Repo" }] };
      return { name, checkout, issue, folder: folderOf(checkout, cardName(`LAB-${number} ${title}`)) };
    })
    .sort((one, other) => (one.name < other.name ? -1 : 1)) as [Repo, Repo];
  const module = path.join(path.dirname(repos[0].checkout), "linear.mjs");
  writeFileSync(module, linear(todo ? repos.map(({ issue }) => issue) : [], breaks ? repos[1].checkout : null));
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  setEnv(t, "LINEAR_API_KEY", KEY);
  return { space, repos };
}

/** A module that stands in for Linear with `issues` in Todo, whichever hive asks and in whatever order. It has every label that is asked for, in the groups Space and Repo. A hive that watches `breaks` ends at once. */
function linear(issues: Told[], breaks: string | null): string {
  const full = Object.fromEntries(issues.map((told) => [`LAB-${told.number}`, linearIssue(told)]));
  return `const [full, breaks, states, me] = ${JSON.stringify([full, breaks, STATES, ME])};
if (process.argv[2] === "watch" && process.cwd() === breaks) {
  console.error("It can't go on.\\nIt is broken.");
  process.exit(1);
}
const list = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
const label = (name, group) => ({ id: group + "-" + name, name, isGroup: false, parent: { name: group }, team: null });
const answer = (query, { id, name, type, filter }) => {
  if (query.includes('"unstarted"') && query.includes("$team")) return { issues: list(Object.values(full).map((issue) => ({ ...issue, updatedAt: "2026-01-01T00:00:00.000Z" }))) };
  if (filter !== undefined) return { issues: list(Object.values(full).map(({ url }) => ({ url, state: { type: "started" } }))) };
  if (query.includes("teams(")) return { teams: { nodes: [{ id: "team-lab", key: "LAB", name: "Lab" }] } };
  if (query.includes("issueLabels(")) return { issueLabels: { nodes: [label(name, "Space"), label(name, "Repo")] } };
  if (query.includes("completedAt")) return { issues: list([]) };
  if (query.startsWith("mutation")) return { issueUpdate: { success: true } };
  if (query.includes("team(")) return { team: { states: { nodes: states[type] } } };
  return { viewer: { id: me }, issue: full[id] };
};
globalThis.fetch = async (_, { body }) => {
  const { query, variables } = JSON.parse(body);
  return new Response(JSON.stringify({ data: answer(query, variables) }));
};
`;
}

/** Runs hive watch in the space's folder, in a process group of its own, as a shell does. */
function watchIn(space: string) {
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: space, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const printed = { stdout: "", stderr: "" };
  for (const to of ["stdout", "stderr"] as const) watching[to].setEncoding("utf8").on("data", (text) => (printed[to] += text));
  const closed = once(watching, "close") as Promise<[number | null, NodeJS.Signals | null]>;
  /** How it ended, which it has to within 20 seconds. */
  const ended = async () => {
    await until("hive watch has ended", () => watching.exitCode !== null || watching.signalCode !== null, 20);
    return closed;
  };
  const isGoing = () => watching.exitCode === null && watching.signalCode === null;
  return { pid: watching.pid!, printed, ended, isGoing, all: () => printed.stdout + printed.stderr };
}

/** Waits until each of `repos` has its watch. */
const untilWatched = (repos: Repo[]) => until("each repo has its watch", () => repos.every(({ checkout }) => watchOf(checkout) !== null), 20);
const noneLeft = (repos: Repo[]) => assert.deepEqual(repos.map(({ checkout }) => watchOf(checkout)), repos.map(() => null), "no watch is left");

test("hive watch in the folder of a space with two repos starts each issue in the repo of its label, and each line says which repo it is of", async (t) => {
  fakeClaude(t, [asks]);
  const { space, repos } = twoRepos(t, { todo: true });
  symlinkSync(repos[0].checkout, path.join(space, "repos/zz-again")); // A second link to a repo makes no second watch.
  symlinkSync(path.join(space, "gone"), path.join(space, "repos/zz-gone")); // Nor does a link that leads nowhere, or to a folder that is no checkout, keep the others from theirs.
  symlinkSync(path.dirname(repos[0].checkout), path.join(space, "repos/zz-plain"));
  writeFileSync(path.join(space, "repos/.DS_Store"), ""); // Nor does a stray file, or a link that leads to a file.
  symlinkSync(path.join(space, "hive.yaml"), path.join(space, "repos/zz-file"));
  const { pid, printed, ended, all } = watchIn(space);
  await until("both cards ask", () => repos.every(({ name }) => printed.stdout.includes(`${name}: plan needs you.`)), 40);
  remember();
  process.kill(pid, "SIGINT");
  assert.deepEqual(await ended(), [130, null], all());

  assert.equal(printed.stderr, "");
  const lines = printed.stdout.split("\n").slice(0, -1);
  assert.deepEqual(lines.filter((line) => !repos.some(({ name }) => line === `${name}:` || line.startsWith(`${name}: `))), []);
  for (const { name, checkout, issue, folder } of repos) {
    assert.equal(lines.filter((line) => line.startsWith(`${name}: Watching every card of ${checkout}, `)).length, 1);
    assert.ok(lines.some((line) => line.startsWith(`${name}: LAB-${issue.number} has started, since it is in Todo`)), printed.stdout);
    assert.ok(lines.includes(`${name}:`), "an empty line has the name too");
    assert.deepEqual(worktreesOf(checkout).worktrees.map((one) => one.folder), [folder], "the repo has its own card alone");
  }
});

test("while the watch of a space runs, hive watch in one repo's main folder says that one is running already", async (t) => {
  const { space, repos } = twoRepos(t);
  const { pid, ended, all } = watchIn(space);
  await untilWatched(repos);
  const { status, stdout, stderr } = hive(repos[1].checkout, "watch");
  assert.deepEqual([status, stdout], [1, ""]);
  assert.ok(stderr.startsWith(`A hive watch is running already for ${repos[1].checkout}, `), stderr);
  remember();
  process.kill(pid, "SIGINT");
  assert.deepEqual(await ended(), [130, null], all());
});

test("hive watch in a space's folder starts none when a watch runs already for one of the repos, and names that", (t) => {
  const { space, repos } = twoRepos(t);
  t.after(lockWatch(repos[1].checkout)!);
  const { status, stdout, stderr } = hive(space, "watch");
  assert.equal(stderr, `A hive watch runs already for these repos of the space acme, so stop them first:\n  ${repos[1].name} (pid ${process.pid})\n`);
  assert.deepEqual([status, stdout], [1, ""], "no watch has said that it started");
  assert.equal(watchOf(repos[0].checkout), null);
});

/** The lock that the watch of a repo holds. */
const lockOf = ({ checkout }: Repo) => path.join(checkout, ".git/hive-watch.lock");

/** Has git do `instead` when it is asked for the checkout in the main folder of `repo`. */
function gitIn(t: TestContext, { checkout }: Repo, instead: string): void {
  const { PATH } = process.env;
  commands(t, { git: `case "$(pwd -P) $*" in "${checkout} "*--show-toplevel*) ${instead} ;; esac\nPATH="${PATH}" exec git "$@"` });
}

/** What git itself says when it finds no checkout in the main folder of `repo`. */
function whyNoCheckout({ checkout }: Repo): string {
  try {
    return assert.fail(`git finds the checkout ${git(checkout, "rev-parse", "--show-toplevel")}`);
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    return saidBy(error);
  }
}

/** Each row is what keeps hive from telling whether it may start a watch for each repo, what makes it so, which may give back a function that undoes it, what hive says, and its exit code. */
const UNTOLD: [why: string, set: (t: TestContext, space: string, repos: Repo[]) => (() => void) | void, says: (space: string, repos: Repo[]) => string, code: number][] = [
  [
    "ps can't say whether one runs already",
    (t, _, [, one]) => {
      t.after(lockWatch(one!.checkout)!); // hive asks ps only about the process that a lock names.
      commands(t, { ps: "echo 'It is broken.' >&2; exit 1" });
    },
    (_, [, one]) => `hive can't tell whether a watch runs already for ${one!.name}, so it starts none for the space acme:\nCouldn't tell whether a hive watch is running for this repo, since ps failed: It is broken.\n`,
    1,
  ],
  [
    "Ctrl-C ends the ps that is to say whether one runs already",
    (t, _, [, one]) => {
      t.after(lockWatch(one!.checkout)!);
      commands(t, { ps: "kill -INT 0; exit 1" }); // It interrupts the whole process group, as Ctrl-C in a terminal does.
    },
    () => "",
    130,
  ],
  [
    "the lock of one repo's watch can't be read",
    (t, _, [, one]) => {
      t.after(lockWatch(one!.checkout)!);
      chmodSync(lockOf(one!), 0o000);
    },
    (_, [, one]) => `hive can't tell whether a watch runs already for ${one!.name}, so it starts none for the space acme:\nEACCES: permission denied, open '${lockOf(one!)}'\n`,
    1,
  ],
  [
    "git can't say where the lock of a repo's watch is",
    (t) => {
      const { PATH } = process.env;
      commands(t, { git: `case "$*" in *--git-common-dir*) echo 'fatal: It is broken.' >&2; exit 128 ;; esac\nPATH="${PATH}" exec git "$@"` });
    },
    (_, [first]) => `hive can't tell whether a watch runs already for ${first!.name}, so it starts none for the space acme:\nfatal: It is broken.\n`,
    1,
  ],
  [
    "the main folder of one repo can't be opened",
    (_, __, [, one]) => {
      chmodSync(one!.checkout, 0o000);
      return () => chmodSync(one!.checkout, 0o755);
    },
    (_, [, one]) => `hive can't open these repos of the space acme, so it starts a watch for none:\n  ${one!.name}: EACCES: permission denied, lstat '${one!.checkout}/.git'\n`,
    1,
  ],
  [
    "git refuses one repo, as for its owner",
    (t, _, [, one]) => gitIn(t, one!, "echo 'fatal: detected dubious ownership' >&2; exit 128"),
    (_, [, one]) => `hive can't open these repos of the space acme, so it starts a watch for none:\n  ${one!.name}: fatal: detected dubious ownership\n`,
    1,
  ],
  [
    "git refuses one repo, whose link has a name that starts with a dot",
    (t, space, [, one]) => {
      renameSync(path.join(space, "repos", one!.name), path.join(space, "repos/.dotfiles"));
      gitIn(t, one!, "echo 'fatal: detected dubious ownership' >&2; exit 128");
    },
    () => "hive can't open these repos of the space acme, so it starts a watch for none:\n  .dotfiles: fatal: detected dubious ownership\n",
    1,
  ],
  [
    "the git folder of one repo has a commondir",
    (_, __, [, one]) => writeFileSync(path.join(one!.checkout, ".git/commondir"), ""),
    (_, [, one]) => `hive can't open these repos of the space acme, so it starts a watch for none:\n  ${one!.name}: hive runs no git in ${one!.checkout}, since the git folder of its repo, ${one!.checkout}/.git, has a commondir, and git would obey the settings of the folder that this names. Only the git folder of a worktree is to have one. Look at what made it, and then remove ${one!.checkout}/.git/commondir.\n`,
    1,
  ],
  [
    "core.bare is on in the config of one repo, which has files",
    (_, __, [, one]) => void git(one!.checkout, "config", "core.bare", "true"),
    (_, [, one]) => `hive can't open these repos of the space acme, so it starts a watch for none:\n  ${one!.name}: ${whyNoCheckout(one!)}\n`,
    1,
  ],
  [
    "a third link of the space leads to a worktree whose .git is gone",
    (t, space) => linkLost(t, path.join(space, "repos/web")),
    (space) => `hive can't open these repos of the space acme, so it starts a watch for none:\n  web: ${whyRefused(path.join(space, "repos/web"))}\n`,
    1,
  ],
  [
    "Ctrl-C ends the git that looks at one repo",
    (t, _, [, one]) => gitIn(t, one!, "kill -INT 0; exit 1"),
    () => "",
    130,
  ],
  [
    "a third link of the space leads to itself",
    (_, space) => symlinkSync("loop", path.join(space, "repos/loop")),
    (space) => `hive can't read your spaces, so it can't tell which factory this repo's cards go through: ELOOP: too many symbolic links encountered, realpath '${space}/repos/loop'\n`,
    1,
  ],
  [
    "the space's repos can't be read",
    (_, space) => {
      chmodSync(path.join(space, "repos"), 0o000);
      return () => chmodSync(path.join(space, "repos"), 0o755);
    },
    (space) => `hive can't read your spaces, so it can't tell which factory this repo's cards go through: EACCES: permission denied, scandir '${space}/repos'\n`,
    1,
  ],
];
for (const [why, set, says, code] of UNTOLD) {
  test(`hive watch in a space's folder starts none, and exits with ${code}, when ${why}`, async (t) => {
    const { space, repos } = twoRepos(t);
    const undo = set(t, space, repos);
    const { pid, printed, ended, isGoing } = watchIn(space);
    try {
      assert.deepEqual(await ended(), [code, null]);
      assert.deepEqual(printed, { stdout: "", stderr: says(space, repos) });
    } finally {
      if (isGoing()) process.kill(pid, "SIGINT"); // It started a watch after all, which is not to outlive the test.
      undo?.();
    }
  });
}

/** Each row is how the steps take an interrupt, and how many times Ctrl-C is pressed. */
const CTRL_C: [what: string, trap: string, presses: number][] = [
  ["one Ctrl-C ends the watch of a space, with each step that its watches started", "exit 1", 1],
  ["a second Ctrl-C ends the watch of a space at once, though its steps go on", ":", 2],
];
for (const [what, trap, presses] of CTRL_C) {
  test(what, async (t) => {
    // It notes in its folder that it runs and that it was interrupted, by the name of its card's worktree.
    const claude = commands(t, { claude: `here=$(dirname "$0"); card=$(basename "$(pwd -P)")\ntrap 'touch "$here/$card.stopped"; ${trap}' INT\necho $$ > "$here/$card.new"; mv "$here/$card.new" "$here/$card.runs"\nwhile [ -d "$here" ]; do sleep 0.05; done` });
    const { space, repos } = twoRepos(t, { todo: true });
    const noted = (what: string) => repos.every(({ folder }) => existsSync(path.join(claude, `${path.basename(folder)}.${what}`)));
    const { pid, printed, ended, isGoing, all } = watchIn(space);
    await until("a step runs in each repo", () => noted("runs"), 40);
    remember();
    process.kill(pid, "SIGINT"); // As from a terminal, where the watches have process groups of their own.
    await until("each step was interrupted", () => noted("stopped"), 20);
    if (presses === 2) {
      assert.ok(isGoing(), "it waits for the steps");
      process.kill(pid, "SIGINT");
    }
    assert.deepEqual(await ended(), [130, null], all());
    noneLeft(repos);
    assert.doesNotMatch(all(), /its watch has/, "stopping them all is no news of one");
    assert.equal(printed.stderr, "");
  });
}

test("a closed terminal leaves no watch of a space behind", async (t) => {
  const { space, repos } = twoRepos(t);
  const { pid, ended } = watchIn(space);
  await untilWatched(repos);
  remember();
  process.kill(pid, "SIGHUP");
  assert.deepEqual(await ended(), [null, "SIGHUP"]);
  await until("both watches have ended", () => repos.every(({ checkout }) => watchOf(checkout) === null));
});

const CTRL_C_THEN = (pid: number) => process.kill(pid, "SIGINT");

/** Each row is how the watch of the second repo ends while the other goes on, what does that, what is then said of it and where, what ends the rest, and the exit code. */
const ENDS: [how: string, end: ((repo: Repo) => void) | null, to: "stdout" | "stderr", says: string[], last: (pid: number, other: Repo) => void, code: number][] = [
  ["with an error", null, "stderr", ["its watch has ended:", "It can't go on.", "It is broken."], CTRL_C_THEN, 1],
  ["by a signal, with nothing said", ({ checkout }) => process.kill(watchOf(checkout)!.pid, "SIGKILL"), "stderr", ["its watch has ended:", "SIGKILL ended it."], CTRL_C_THEN, 1],
  ["as it is stopped alone, and then the other one", stopAlone, "stdout", ["its watch has stopped."], (_, other) => stopAlone(other), 130],
];

/** Stops the watch of one repo as Herdr does, which interrupts all of its process group. */
function stopAlone({ checkout }: Repo): void {
  process.kill(-watchOf(checkout)!.pid, "SIGINT");
}

for (const [how, end, to, says, last, code] of ENDS) {
  test(`when one repo's watch ends ${how}, hive watch says so, the other goes on, and it exits with ${code} at the end`, async (t) => {
    const { space, repos } = twoRepos(t, { breaks: end === null });
    const [other, one] = repos;
    const { pid, printed, ended, isGoing, all } = watchIn(space);
    await untilWatched(end === null ? [other] : repos);
    remember();
    end?.(one);
    const said = says.map((line) => `${one.name}: ${line}\n`).join("");
    await until("it says how the one ended", () => printed[to].includes(said), 20);
    assert.ok(isGoing());
    assert.deepEqual([watchOf(one.checkout), watchOf(other.checkout) !== null], [null, true], "only that one has ended");
    last(pid, other);
    assert.deepEqual(await ended(), [code, null], all());
    noneLeft(repos);
    assert.equal(printed.stderr, to === "stderr" ? said : "");
  });
}

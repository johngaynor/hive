import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { cardsOf } from "../herdr/mods/hive/cards.ts";
import { END } from "../src/factory.ts";
import { git, isLocked, readLook, saveRun, watchOf } from "../src/store.ts";
import { makeWorktree } from "../src/worktree.ts";
import { answered, clonedHive, clonedRepo, didOf, fakeClaude, fakeGh, ghPull, newRun, setEnv, until } from "./fake-claude.ts";
import { CLI, hive } from "./fake-cli.ts";
import { remember } from "./leftovers.ts";

/** Starts the watch of the hive that is in `checkout`, over that same repo. `printed` is all that it has printed so far, and `complained` what went to its stderr. */
function watchItself(checkout: string) {
  const watching = spawn(process.execPath, [path.join(checkout, "src/cli.ts"), "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let [printed, complained] = ["", ""];
  watching.stdout.setEncoding("utf8").on("data", (text) => (printed += text));
  watching.stderr.setEncoding("utf8").on("data", (text) => (complained += text));
  /** The exit code, once it has ended and all it printed is here. */
  const ended = async () => (await once(watching, "close", { signal: AbortSignal.timeout(10_000) }))[0] as number | null;
  return { pid: watching.pid!, printed: () => printed, complained: () => complained, ended };
}

const STARTS = "Watching every card of ";

test("a watch over hive's own repo starts itself again when a merge changes hive, and reads what only the new code can", async (t) => {
  fakeGh(t).set({ "card/a-card": ghPull() });
  const { checkout, commitToOrigin } = clonedHive(t);
  const { folder } = makeWorktree(checkout, "A card");
  const factory = path.join(checkout, "factories/default");
  saveRun({ ...newRun("A card", folder), factory, handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  const [schema, spec] = ["schemas/ofs-0.1/factory.schema.json", "factories/default/factory.yaml"];
  commitToOrigin(schema, readFileSync(path.join(checkout, schema), "utf8").replace('"properties": {', '"properties": { "color": {},'));
  commitToOrigin(spec, `color: blue\n${readFileSync(path.join(checkout, spec), "utf8")}`);

  const { pid, printed, ended } = watchItself(checkout);
  const again = () => printed().split(STARTS)[2] ?? "";
  await until("the watch has started again and looked at the card", () => again().includes("- a-card: "));
  assert.match(again(), /\n- a-card: ready to merge, /);
  assert.ok(printed().includes("\nhive itself has changed, so the watch starts again.\n"), printed());
  assert.equal(watchOf(checkout)?.pid, pid);
  assert.deepEqual(didOf(checkout), ["The watch started", "Has the latest main", "hive itself has changed, so the watch starts again", "The watch stopped", "The watch started"].map((text) => `repo: ${text}`));
  remember();
  process.kill(pid, "SIGINT");
  assert.equal(await ended(), 130);
});

/** A watch over hive's own repo, which has its cards merge by themselves, that waits for the sessions of `cards`, since a merge has changed hive. The session of the card called `name` goes on until `finish`. */
async function waitsToStart(t: TestContext, ...cards: string[]) {
  const claude = fakeClaude(t, [answered("main", { status: "done", handoff: "Fixed.", next: END })]);
  const answers = path.join(claude.folder, "answers");
  renameSync(path.join(claude.folder, "claude"), answers);
  // When they are interrupted, a-card ends at once and any other takes a moment, so that a second message that is wrong would show.
  writeFileSync(path.join(claude.folder, "claude"), `#!/bin/sh\ncard=$(basename "$PWD")\ntrap '[ $card = a-card ] || sleep 0.5; exit 1' INT\nwhile [ ! -e "${claude.folder}/$card.done" ]; do sleep 0.1; done\nexec "${answers}" "$@"\n`, { mode: 0o755 });
  // A machine that is off, so that the look has something that needs you, which the names must leave as it is.
  writeFileSync(path.join(claude.folder, "ssh"), "#!/bin/sh\necho It is off. >&2\nexit 255\n", { mode: 0o755 });
  setEnv(t, "HIVE_TESTS_ON", "mini");
  const { checkout, commitToOrigin } = clonedHive(t);
  const made = cards.map((card) => makeWorktree(checkout, card));
  const pulls = Object.fromEntries(made.map(({ branch }, i) => [branch, ghPull({ mergeable: "CONFLICTING", url: `https://gh.test/${i + 1}` })]));
  const gh = fakeGh(t);
  gh.set(pulls);
  for (const [i, { folder }] of made.entries()) saveRun({ ...newRun(cards[i]!, folder), handoffs: [{ step: "pr", text: "The link.", next: END, session: "main", answers: [] }] });
  commitToOrigin("hive.yaml", "automerge: true");
  commitToOrigin("src/new.ts", "");
  const watching = watchItself(checkout);
  /** Whom the watch has said that it waits for, each time that it said so, as it names them. */
  const waits = () => [...watching.printed().matchAll(/\nhive itself has changed, so the watch is restarting, and waits for (.+)\.\n/g)].map(([, names]) => names!);
  await until("the watch says what it waits for", () => waits().length > 0);
  for (const { folder } of made) assert.ok(isLocked(folder), "the session is still at work");
  return { ...watching, checkout, commitToOrigin, gh, pulls, waits, folders: made.map(({ folder }) => folder), finish: (name: string) => writeFileSync(path.join(claude.folder, `${name}.done`), "") };
}

/** What a watch has done by the time that it waits for the session of a-card. */
const WAITED = ["repo: The watch started", "a-card: Sent back to pr, since #1 conflicts with main", "repo: Has the latest main", "mini: Can't run the tests", "repo: hive itself has changed, so the watch starts again"];

test("a watch whose own code has changed starts again only once its sessions have ended", async (t) => {
  const { pid, checkout, finish, printed, waits, ended } = await waitsToStart(t, "A card");
  assert.deepEqual(didOf(checkout), WAITED);
  assert.deepEqual(waits(), ["a-card"]);
  finish("a-card");
  await until("the watch has started again", () => didOf(checkout).filter((did) => did === WAITED[0]).length === 2);
  assert.deepEqual(didOf(checkout), [...WAITED, "a-card: pr is done", "repo: The watch stopped", "repo: The watch started"]);
  assert.ok(printed().includes("## a-card: pr\n\nFixed.\n"), "what the session said is still printed");
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

/** One card is from the issue LAB-7, and the other from none. */
const FROM_ISSUE = "LAB-7 Fix it\n\nLink: https://linear.app/acme/issue/LAB-7";

test("a watch that waits to start again says which cards it waits for by their issue or name, and again with those left as one ends", async (t) => {
  const { pid, checkout, finish, printed, waits, ended } = await waitsToStart(t, FROM_ISSUE, "A card");
  assert.deepEqual(waits().map((names) => names.split(" and ").sort()), [["LAB-7", "a-card"]]);
  const look = readLook(checkout)!;
  assert.deepEqual([...look.waitsFor].sort(), ["LAB-7", "a-card"]);
  assert.deepEqual(look.needs, [{ kind: "machine", name: "mini", text: "It is off." }], "what the look found is kept");
  assert.deepEqual(cardsOf([checkout]).watch!.waitsFor.sort(), ["LAB-7", "a-card"]);
  finish("lab-7-fix-it");
  await until("the watch says which card is left", () => waits().length === 2);
  assert.equal(waits()[1], "a-card");
  await until("the look names the card that is left", () => readLook(checkout)!.waitsFor.join() === "a-card");
  assert.deepEqual(readLook(checkout)!.needs, look.needs);
  finish("a-card");
  await until("the watch has started again", () => didOf(checkout).filter((did) => did === "repo: The watch started").length === 2);
  assert.equal(waits().length, 2, "with none left there is nothing to say");
  assert.deepEqual(readLook(checkout)!.waitsFor, []);
  assert.ok(printed().includes("## a-card: pr\n\nFixed.\n"));
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

test("a watch that waits to start again looks at the cards as soon as one session ends, and starts again once the last has", async (t) => {
  const { pid, checkout, commitToOrigin, gh, pulls, folders, finish, printed, ended } = await waitsToStart(t, "A card", "Other");
  const commit = git(folders[0]!, "rev-parse", "HEAD");
  gh.set({ ...pulls, "card/a-card": ghPull({ headRefOid: commit }) });
  const latest = commitToOrigin("a.txt");
  finish("a-card");
  await until("it lists the card whose session ended", () => printed().includes("\n- a-card: GitHub merges it once its required checks pass, https://gh.test/1\n"));
  assert.deepEqual(gh.merges().map(({ asked }) => asked), [`https://gh.test/1 --auto --squash --match-head-commit ${commit}`]);
  assert.equal(git(checkout, "rev-parse", "main"), latest);
  assert.ok(isLocked(folders[1]!), "the other session is still at work");
  const times = (did: string) => didOf(checkout).filter((line) => line === did).length;
  assert.equal(times("repo: The watch started"), 1);

  finish("other");
  await until("the watch has started again", () => times("repo: The watch started") === 2);
  assert.equal(times("repo: hive itself has changed, so the watch starts again"), 1);
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
});

test("a watch that is stopped while it waits to start again ends, and no longer says that it restarts", async (t) => {
  const { pid, checkout, waits, printed, ended } = await waitsToStart(t, "A card", "Other");
  remember();
  process.kill(-pid, "SIGINT");
  assert.equal(await ended(), 130);
  assert.deepEqual(didOf(checkout).slice(-2), ["repo: hive itself has changed, so the watch starts again", "repo: The watch stopped"]);
  assert.equal(waits().length, 1, "a-card ends first, and the stop is no cause to say so");
  assert.equal(printed().split(STARTS).length, 2, "it started once");
  assert.equal(watchOf(checkout), null);
});

test("a watch that can't start again, since the new hive is broken, ends with the reason and leaves no lock", async (t) => {
  fakeGh(t);
  const { checkout, commitToOrigin } = clonedHive(t);
  commitToOrigin("src/cli.ts", "const = 1;\n");
  const { complained, ended } = watchItself(checkout);
  assert.notEqual(await ended(), 0);
  assert.match(complained(), /SyntaxError/);
  assert.equal(watchOf(checkout), null);
  assert.equal(existsSync(path.join(checkout, ".git/hive-watch.lock")), false);
});

test("a second watch on the same repo says that one is running already, until that one stops", async (t) => {
  fakeGh(t);
  const { checkout } = clonedRepo(t);
  const { folder } = makeWorktree(checkout, "A card");
  const watching = spawn(process.execPath, [CLI, "watch"], { cwd: checkout, stdio: ["ignore", "pipe", "inherit"] });
  await once(watching.stdout, "data");
  assert.equal(watchOf(checkout)?.pid, watching.pid);

  const { status, stdout, stderr } = hive(folder, "watch");
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.equal(stderr, `A hive watch is running already for ${checkout}, and one sees to every card. To run it here instead, stop that one first.\n`);

  watching.kill("SIGINT");
  await once(watching, "exit");
  assert.equal(watchOf(checkout), null);
  assert.equal(existsSync(path.join(checkout, ".git/hive-watch.lock")), false);
});

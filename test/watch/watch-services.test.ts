// Starts hive: carry-on
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileOf, git, ignoreFile } from "../../src/git/git.ts";
import { lockRun, readRun, saveRun } from "../../src/card/run-file.ts";
import type { CaseCard, Handoff } from "../../src/card/run-types.ts";
import { END } from "../../src/factory/factory.ts";
import { pass } from "../../src/watch/watch.ts";
import { sharedDefault, strict } from "../factory/imports-shared.ts";
import { SERVICES_YAML,copyOfFactory, didOf, fakeDocker, ghPull, swap } from "../fake-claude.ts";
import { BRANCH, SLICE, handoff, opened, watched } from "../fake-watch.ts";

/** The note in git's folder of where a card's app is on the tailnet, for the Herdr panel. */
const APP_NOTE = "hive-services-app.txt";

/** A card at its pull request in a repo whose hive.yaml names services, with its services file as a hive that brought them up leaves it. */
function withServices(t: TestContext) {
  const card = watched(t, [opened]);
  card.commitToOrigin("hive.yaml", SERVICES_YAML);
  ignoreFile(card.folder, ".hive-services.env");
  writeFileSync(path.join(card.folder, ".hive-services.env"), "DB_HOST=localhost\nDB_PORT=55001\n");
  writeFileSync(fileOf(card.folder, APP_NOTE), "web http://100.64.0.1:56009\n");
  return card;
}

/** Has the card's run, which ended after pr of the test factory, which keeps its services up, have GitHub give `pulls`. */
function keeping({ folder, gh }: ReturnType<typeof withServices>, pulls: Record<string, object | string>) {
  gh.set(pulls);
  return { project: "hive-a-card", worktree: folder };
}

/** Has the card's run, which ended after pr, go through a copy of the test factory whose pr doesn't keep its services up. */
function notKeeping({ folder }: ReturnType<typeof withServices>, t: TestContext) {
  const factory = copyOfFactory(t);
  swap(factory, "factory.yaml", "x-keep-services: true", "x-keep-services: false");
  saveRun({ ...readRun(folder)!, factory });
  return { project: "hive-a-card", worktree: folder };
}

/** Has the card's run have `last` as its one hand-off, and go through a factory that has come to extend an import whose commit isn't there. */
function unexpandable({ folder }: ReturnType<typeof withServices>, t: TestContext, last: Handoff) {
  sharedDefault(t, () => {}, { ownHome: false }); // So that git looks for the commit on disk.
  saveRun({ ...readRun(folder)!, factory: strict(copyOfFactory(t), "0".repeat(40)), handoffs: [last] });
  return { project: "hive-a-card", worktree: folder };
}

/** What the log says when such a factory keeps the watch from telling whether a stack is kept. */
const CANT_EXPAND = /^\S+: Couldn't bring down every stack of services that no card needs: \/\S+ can't be used: imports\/base\.yaml: git couldn't fetch 0{40} of acme\/parts: [^/]*not our ref 0{40}$/;

const NO_RUN = "a-card: Brought down its services, hive-a-card, since no run of it goes on";

/** A failed case that the pr step gave a card for, which hive put in an issue. */
const CASE: CaseCard = {
  title: "Fix the timer test",
  text: "It timed out on CI.",
  case: "test/timer.test.ts > the timer ends",
  put: { issue: { id: "id-21", name: "LAB-21", title: "Fix the timer test", link: "https://linear.app/acme/issue/LAB-21" }, how: "made", labelled: true, readsLabels: true, start: { started: "research" } },
};

/** What docker was asked to do to the stacks, besides listing them. */
const downs = (calls: string[]) => calls.filter((call) => call.startsWith("compose "));

/** Each row is how a card's stack comes to be, the stack that docker lists for it, and what the watch's log says of it, or null when the watch leaves it up, and what the log says went wrong, if anything did. */
const STACKS: [what: string, make: (card: ReturnType<typeof withServices>, t: TestContext) => { project: string; worktree: string }, said: string | null, wrong?: RegExp][] = [
  ["whose worktree is gone", ({ folder }) => ({ project: "hive-gone-card", worktree: path.join(path.dirname(folder), "gone-card") }), "gone-card: Brought down its services, hive-gone-card, since its worktree or run is gone"],
  [
    "whose card merged",
    ({ folder, gh }) => {
      gh.set({ [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(folder, "rev-parse", "HEAD") }) });
      return { project: "hive-a-card", worktree: folder };
    },
    "a-card: Brought down its services, hive-a-card, since its worktree or run is gone",
  ],
  ["whose card no hive runs, as once it ended or was killed", notKeeping, NO_RUN],
  ["whose card ended after a step that keeps them, while its pull request is open", (card) => keeping(card, { [BRANCH]: ghPull({ headRefOid: git(card.folder, "rev-parse", "HEAD") }) }), null],
  ["whose card ended after a step that keeps them, while GitHub can't say how its pull request stands", (card) => keeping(card, { [BRANCH]: "HTTP 502: Bad Gateway" }), null],
  [
    "whose card ended after a step that keeps them, once its pull request is closed",
    (card) => keeping(card, { [BRANCH]: ghPull({ state: "CLOSED", headRefOid: git(card.folder, "rev-parse", "HEAD") }) }),
    "a-card: Brought down its services, hive-a-card, since its pull request is closed",
  ],
  ["whose card ended after a step that keeps them, and has no pull request", (card) => keeping(card, {}), "a-card: Brought down its services, hive-a-card, since it has no pull request"],
  [
    "whose card ended after a step that keeps them, and merged",
    (card) => keeping(card, { [BRANCH]: ghPull({ state: "MERGED", headRefOid: git(card.folder, "rev-parse", "HEAD") }) }),
    "a-card: Brought down its services, hive-a-card, since its worktree or run is gone",
  ],
  [
    "whose card ended after a step that keeps them, while its factory can't be expanded",
    (card, t) => unexpandable(card, t, opened),
    null,
    CANT_EXPAND,
  ],
  ["whose hive was killed at a step, while its factory can't be expanded", (card, t) => unexpandable(card, t, handoff("plan", "build")), NO_RUN],
  [
    "whose card was sent back from its end, and its hive killed at that step, while its factory can't be expanded",
    (card, t) => unexpandable(card, t, handoff("pr", END, { note: { problem: "has a failed check", commit: "c0", text: "" } })),
    NO_RUN,
  ],
  ["whose card you had change something at its end, and its hive killed at that step, while its factory can't be expanded", (card, t) => unexpandable(card, t, handoff("pr", END, { answers: ["Use a table."] })), NO_RUN],
  ["whose card was broken down, while its factory can't be expanded", (card, t) => unexpandable(card, t, handoff("pr", END, { slices: [{ ...SLICE, linked: true }] })), NO_RUN],
  [
    "whose card you approved at its end, after a step that keeps them, while its factory can't be expanded",
    (card, t) => unexpandable(card, t, handoff("pr", END, { answers: ["Approved"] })),
    null,
    CANT_EXPAND,
  ],
  ["whose card waits for the issues of its failed cases, while its factory can't be expanded", (card, t) => unexpandable(card, t, handoff("pr", null, { needsHuman: true, cards: [CASE], blocking: {} })), NO_RUN],
  [
    "whose card ended after a step that keeps them, once its factory has lost an earlier step of it",
    ({ folder }) => {
      saveRun({ ...readRun(folder)!, handoffs: [handoff("gone", "pr"), opened] });
      return { project: "hive-a-card", worktree: folder };
    },
    NO_RUN,
  ],
  [
    "whose card ended after a step that keeps them, once its factory can't be read",
    ({ folder }, t) => {
      const factory = copyOfFactory(t);
      rmSync(path.join(factory, "factory.yaml"));
      saveRun({ ...readRun(folder)!, factory });
      return { project: "hive-a-card", worktree: folder };
    },
    NO_RUN,
  ],
  [
    "whose card a hive runs, in a step that needs them",
    ({ folder }, t) => {
      t.after(lockRun(folder)!);
      return { project: "hive-a-card", worktree: folder };
    },
    null,
  ],
];

for (const [what, make, said, wrong] of STACKS) {
  test(`the watch ${said === null ? "leaves up" : "brings down, with its volumes,"} a stack of services ${what}`, async (t) => {
    const card = withServices(t);
    const { checkout, folder, gh, watch } = card;
    gh.set({ [BRANCH]: ghPull({ headRefOid: git(folder, "rev-parse", "HEAD") }) });
    const stack = make(card, t);
    const docker = fakeDocker(t, undefined, [stack]);
    await pass(watch);
    assert.deepEqual(downs(docker.calls()), said === null ? [] : [`compose -p ${stack.project} down -v`]);
    const brought = didOf(checkout).filter((line) => line.includes("Brought down"));
    assert.deepEqual(brought, said === null ? [] : [said]);
    const failed = didOf(checkout).filter((line) => line.includes("Couldn't"));
    assert.equal(failed.length, wrong === undefined ? 0 : 1, failed.join("\n"));
    if (wrong !== undefined) assert.match(failed[0]!, wrong);
    if (existsSync(folder)) {
      const kept = said === null || stack.worktree !== folder;
      assert.equal(existsSync(path.join(folder, ".hive-services.env")), kept, "the file goes with the stack of its own worktree");
      assert.equal(existsSync(fileOf(folder, APP_NOTE)), kept, "and so does the note of its app, and so Open app in Herdr");
    }
    else assert.equal(said?.includes("worktree or run is gone"), true, "only a merged card's worktree goes");
  });
}

test("with Docker not running, the watch goes on with its cards, and says once that it couldn't look for stacks", async (t) => {
  const { checkout, folder, gh, watch } = withServices(t);
  gh.set({ [BRANCH]: ghPull({ headRefOid: git(folder, "rev-parse", "HEAD") }) });
  const says = "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?";
  const docker = fakeDocker(t, { when: "ps", says }, [{ project: "hive-a-card", worktree: folder }]);
  for (let round = 0; round < 2; round++) assert.deepEqual((await pass(watch)).map(({ card }) => card), ["a-card"]);
  assert.deepEqual(downs(docker.calls()), []);
  assert.deepEqual(
    didOf(checkout).filter((line) => line.includes("Docker")),
    [`${path.basename(checkout)}: Couldn't look for services that no card needs, since Docker couldn't be asked: ${says}`],
  );
});

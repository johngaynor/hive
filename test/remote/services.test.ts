// Starts hive: remote
// Each test here has spaces in the tests' own home folder, which go when it ends,
// and starts a hive remote there. The test's own process holds the locks of the
// services that are to run.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { hiveFolder } from "../../src/files.ts";
import { lock } from "../../src/lock.ts";
import { DISPATCHING, NOTIFYING, dispatcherFile, notifierFile } from "../../src/runner/reach.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { test } from "../dispatching.ts";
import { inSpace, linkLost, linkSecondRepo } from "../fake-claude.ts";
import { aRepo, listServices, listSpaces, remoteFileIn, startRemote } from "./remote-shared.ts";

/** When the lock in `file` was taken, as the tool is to give it. */
const since = (file: string) => statSync(file).mtime.toISOString();

const watchLockOf = (checkout: string) => path.join(checkout, ".git/hive-watch.lock");

/** Has this process hold the watch of the repo in `checkout` until the test ends. */
const watches = (t: TestContext, checkout: string) => t.after(lockWatch(checkout) ?? assert.fail("it is locked already"));

const OFF = { runs: false, since: null };

test("list_services says that no dispatcher and no notifier runs, and has a line for each repo of each space, in the order of list_spaces", async (t) => {
  const { checkout, link } = aRepo(t);
  const [api] = linkSecondRepo(t, inSpace(t, checkout, { name: "acme" }), checkout);
  inSpace(t, checkout, { name: "beta" });
  watches(t, checkout);
  const remote = await startRemote(t);

  const { isError, found } = await listServices(remote);
  assert.equal(isError, false);
  const on = { runs: true, since: since(watchLockOf(checkout)) };
  assert.deepEqual(found, {
    dispatcher: OFF,
    notifier: { ...OFF, paired: false },
    remote: { runs: true, since: since(remoteFileIn(homedir(), "lock")) },
    watches: [
      { space: "acme", repo: "api", ...OFF },
      { space: "acme", repo: link, ...on },
      { space: "beta", repo: link, ...on },
    ],
    unread: [],
  });
  const { spaces } = (await listSpaces(remote)).found!;
  assert.deepEqual(found!.watches.map(({ space, repo }) => [space, repo]), spaces.flatMap(({ name, repos }) => repos.map((repo) => [name, repo.name])));
  for (const file of [dispatcherFile("lock"), notifierFile("lock"), watchLockOf(api!)]) assert.equal(existsSync(file), false, `${file} is there`);
});

test("list_services says since when the dispatcher and the notifier run, and whether a chat is paired, and names no process, chat, token or path", async (t) => {
  const { checkout, link } = aRepo(t);
  inSpace(t, checkout, { name: "acme" });
  watches(t, checkout);
  for (const name of ["dispatcher", "notifier"]) hiveFolder(name);
  const chat = "-1009876543210";
  t.after(() => rmSync(notifierFile("chat")));
  writeFileSync(notifierFile("chat"), `${chat}\n`);
  t.after(lock(dispatcherFile("lock"), DISPATCHING) ?? assert.fail("it is locked already"));
  const freeNotifier = lock(notifierFile("lock"), NOTIFYING) ?? assert.fail("it is locked already");
  t.after(freeNotifier);
  const files = [dispatcherFile("lock"), notifierFile("lock"), watchLockOf(checkout)];
  const held = () => files.map((file) => [readFileSync(file, "utf8"), since(file)]);
  const before = held();
  const remote = await startRemote(t);

  const { isError, text, found } = await listServices(remote);
  assert.equal(isError, false);
  const all = {
    dispatcher: { runs: true, since: since(files[0]!) },
    notifier: { runs: true, since: since(files[1]!), paired: true },
    remote: { runs: true, since: since(remoteFileIn(homedir(), "lock")) },
    watches: [{ space: "acme", repo: link, runs: true, since: since(files[2]!) }],
    unread: [],
  };
  assert.deepEqual(found, all);
  const rest = text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "").replaceAll(link, ""); // Either could have the digits of a process id by chance.
  for (const hidden of [homedir(), remote.token, remote.act, chat, String(process.pid), String(remote.process.pid), "127.0.0.1"]) assert.ok(!rest.includes(hidden), `${hidden} is in ${text}`);
  assert.deepEqual(held(), before, "it leaves the locks as they are");

  freeNotifier();
  assert.deepEqual((await listServices(remote)).found, { ...all, notifier: { ...OFF, paired: true } });
});

/** Each row is what of the computer's own services can't be read, and its file. */
const UNTOLD: [what: string, file: () => string][] = [
  ["the dispatcher's lock", () => dispatcherFile("lock")],
  ["the notifier's lock", () => notifierFile("lock")],
  ["hive remote's own lock", () => remoteFileIn(homedir(), "lock")],
  ["the file of the paired chat", () => notifierFile("chat")],
];
for (const [what, file] of UNTOLD) {
  test(`list_services fails, and names no path, when ${what} can't be read`, async (t) => {
    const remote = await startRemote(t);
    rmSync(file(), { force: true }); // hive remote has its own by now.
    mkdirSync(file(), { recursive: true }); // No file, so it can't be read.
    t.after(() => rmSync(file(), { recursive: true }));
    assert.deepEqual(await listServices(remote), { isError: true, text: "hive couldn't list the services. What hive remote prints says why.", found: null });
  });
}

interface Missed {
  repo: string | null;
  why: string | RegExp;
  /** The repo of the same space that can be read, whose line is still given. */
  beside?: string;
}

/** Each row is what of the space beta can't be read, what makes it so, and how it is in `unread`. */
const UNREAD: [what: string, spoil: (t: TestContext) => Missed][] = [
  [
    "a repo that git can't open",
    (t) => {
      const { checkout, link } = aRepo(t);
      inSpace(t, checkout, { name: "beta" });
      rmSync(path.join(checkout, ".git/HEAD"));
      return { repo: link, why: /^fatal: not a git repository/ };
    },
  ],
  [
    "a repo whose watch's lock can't be read, beside one that can",
    (t) => {
      const { checkout, link } = aRepo(t);
      const [api] = linkSecondRepo(t, inSpace(t, checkout, { name: "beta" }), checkout);
      mkdirSync(watchLockOf(api!)); // No file, so it can't be read.
      return { repo: "api", why: /^EISDIR: /, beside: link };
    },
  ],
  [
    "a link to a card's worktree whose .git is gone, of which hive says why in several sentences",
    (t) => {
      const { checkout, link } = aRepo(t);
      linkLost(t, path.join(inSpace(t, checkout, { name: "beta" }), "repos/web"));
      return { repo: "web", why: "hive runs no git in the worktree <path>, since its .git leads to no git folder, and should lead to <path>.", beside: link };
    },
  ],
  [
    "a space that is a link to where nothing is",
    (t) => {
      const space = path.join(homedir(), ".hive/spaces/beta");
      symlinkSync("/Volumes/No such/beta", space);
      t.after(() => rmSync(space));
      return { repo: null, why: "It leads to <path>, which isn't there" };
    },
  ],
  [
    "a space whose repos can't be listed",
    (t) => {
      const repos = path.join(inSpace(t, aRepo(t).checkout, { name: "beta" }), "repos");
      rmSync(repos, { recursive: true });
      symlinkSync("repos", repos);
      return { repo: null, why: /^ELOOP: .*'<path>'$/ };
    },
  ],
  [
    "a space with no repo",
    (t) => {
      const { checkout, link } = aRepo(t);
      rmSync(path.join(inSpace(t, checkout, { name: "beta" }), "repos", link));
      return { repo: null, why: "The space <path> has no repo, so hive can't tell which one this is for." };
    },
  ],
];
for (const [what, spoil] of UNREAD) {
  test(`list_services names ${what}, with why, and still gives the rest`, async (t) => {
    const { checkout, link } = aRepo(t);
    inSpace(t, checkout, { name: "acme" });
    const { repo, why, beside } = spoil(t);
    const { isError, found } = await listServices(await startRemote(t));
    assert.equal(isError, false);
    assert.deepEqual(found!.watches, [{ space: "acme", repo: link, ...OFF }, ...(beside === undefined ? [] : [{ space: "beta", repo: beside, ...OFF }])]);
    assert.equal(found!.unread.length, 1, JSON.stringify(found!.unread));
    const { why: said, ...listed } = found!.unread[0]!;
    assert.deepEqual(listed, { space: "beta", repo });
    if (typeof why === "string") assert.equal(said, why);
    else assert.match(said, why);
    assert.ok(!said.includes("\n") && !said.includes(homedir()), said);
  });
}

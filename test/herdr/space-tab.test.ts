// Starts hive: none
// The Space tile of V3's Settings view: what its script, herdr/mods/hive/space.ts,
// prints of the hive space that you are in, how settings-space-tile.js and space.js
// draw that, when they read it, and how the tile
// adds a repo to the space and takes one out through repo.ts, and sets its
// factory and sets or takes out a design's link through space-set.ts, whose own tests are
// in space-set.test.ts.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import type { TestContext } from "node:test";
import path from "node:path";
import { test } from "node:test";
import type { ShownSpace } from "../../herdr/mods/hive/space.ts";
import { saidBy } from "../../src/error.ts";
import { readForCards } from "../../src/factory/expand.ts";
import { graphOf } from "../../src/factory/factory.ts";
import { git } from "../../src/git/git.ts";
import { parseHiveFile } from "../../src/repo/commands.ts";
import { DESIGN_KINDS, recordSaved, spaceNamed, whenSaved } from "../../src/repo/design.ts";
import { lockWatch, watchOf } from "../../src/watch/file.ts";
import { sharedRepos } from "../../src/space/shared.ts";
import { listSpaces } from "../../src/space/space.ts";
import { KEPT_NEWEST, behindSpace, sharedDefault, strict } from "../factory/imports-shared.ts";
import { clonedRepo, commands, inSpace, linkLost, swap, whyRefused } from "../fake-claude.ts";
import { heldFolder, holdFactory } from "../held-factory.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

/** What space.ts prints for the name of a space, or "", and the folder of the Herdr space. */
const printed = (name: string, folder: string) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/space.ts"), name, folder], { encoding: "utf8" }));

/** The graph of the factory in `folder` as space.ts prints it. */
const graphIn = (folder: string) => JSON.parse(JSON.stringify(graphOf(readForCards(folder).factory)));
/** What space.ts prints of hive's factories, of which the one called `used` is in use. */
const HIVES = (used: string | null) => ["default", "docs"].map((name) => {
  const folder = path.join(import.meta.dirname, "../../factories", name);
  return { name, whose: "hive", folder, called: `hive's factory ${name}`, used: name === used, graph: graphIn(folder) };
});
/** The hive.yaml of a space that goes through hive's default, since it has none of its own by that name, as inSpace gives it one unless it is given a file. */
const HIVES_DEFAULT = "factory: default\n";
/** What it prints of the factory small of the space acme in `space`, which is in use, without its graph or its problems. */
const smallOf = (space: string) => ({ name: "small", whose: "space", folder: path.join(space, "factories/small"), called: "the space acme's factory small", used: true });
/** What space.ts prints of the designs of a space that names none. */
const UNNAMED = [{ kind: "system" }, { kind: "prototypes" }];
/** What space.ts prints of the link to a clonedRepo in `main`, which names no team and has no watch, with what `more` changes. The link is named as inSpace names it, unless `name` says otherwise. */
const repoAt = (main: string, more: object = {}, name = path.basename(path.dirname(main))) => ({ name, main, team: null, watch: { name, running: false, process: null, why: null }, ...more });
/** What space.ts prints of the space acme in `folder`, which has the `repos` and no CLAUDE.md, names no design, and uses hive's default. */
const plain = (folder: string, repos: object[] = [], more: object = {}) => ({ space: { name: "acme", folder, label: "Space/acme", claudeMd: false, uses: "hive's factory default", factories: HIVES("default"), repos, designs: UNNAMED, ...more } });
/** The repo's watch as space.ts prints it while this process has its lock. */
const watchedBy = (main: string, name: string) => ({ name, running: true, process: { pid: process.pid, since: watchOf(main)!.since.getTime() }, why: null });
/** Has origin's hive.yaml say `text`, as last fetched. */
function onOrigin({ checkout, commitToOrigin }: ReturnType<typeof clonedRepo>, text: string): void {
  commitToOrigin("hive.yaml", text);
  git(checkout, "fetch", "--quiet", "origin");
}
/** Why `fails` fails, as hive says it. */
function whyOf(fails: () => unknown): string {
  try {
    fails();
  } catch (error) {
    return saidBy(error);
  }
  throw new Error("It doesn't fail");
}

const LINK = "https://claude.ai/code/artifact/0f0cfd93-655a-4ed9-a7d8-177e44aa120e";
const EARLIER = "https://claude.ai/code/artifact/591e02ce-ffe1-4c8f-8117-9aeee370588e";
const MOVED = "https://claude.ai/code/artifact/00000000-0000-4000-8000-000000000000";
/** A hive.yaml that names hive's default factory, and `link` as the system design. */
const naming = (link: string) => `factory: default\ndesign:\n  system: ${link}\n`;
/** Saves a file of the system design of `space` and records it as saved from `link`, and gives when, in hive's words, and the folder of its files. */
function saveSystem(space: string, link: string): { when: string; folder: string } {
  const one = spaceNamed(space, { system: link }, {}).system!;
  mkdirSync(one.folder, { recursive: true });
  writeFileSync(path.join(one.folder, "README.md"), "# The design\n");
  return { when: whenSaved(recordSaved("system", one).at), folder: one.folder };
}

/** Has `link` lead to itself, which the file system refuses to follow. */
const loop = (link: string) => symlinkSync(link, link);
/** What space.ts prints when the file system refused to `call` on the loop in `link`. */
const unread = (call: string, link: string) => ({ problem: `hive can't read your spaces, so it can't tell which factory this repo's cards go through: ELOOP: too many symbolic links encountered, ${call} '${link}'` });
/** The space acme with no link in its repos/, and the folder of a repo that is in no space. */
function unlinked(t: TestContext): { space: string; checkout: string } {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: HIVES_DEFAULT });
  rmSync(path.join(space, "repos"), { recursive: true });
  mkdirSync(path.join(space, "repos"));
  return { space, checkout };
}

/** Each row is where you are, what makes it so, which gives the name and the folder that space.ts is given, and what it then prints. */
const PRINTS: [what: string, make: (t: TestContext) => [name: string, folder: string, says: object]][] = [
  ["the space of the name, with two repos, a CLAUDE.md and a factory of its own", (t) => {
    const [web, api] = [clonedRepo(t, { space: false }), clonedRepo(t, { space: false })];
    const space = inSpace(t, web.checkout, { file: "factory: small\n", factories: ["small"] });
    symlinkSync(api.checkout, path.join(space, "repos/api"));
    onOrigin(web, "issues: github\n");
    onOrigin(api, "issues: LAB\n");
    t.after(lockWatch(api.checkout)!);
    writeFileSync(path.join(space, "CLAUDE.md"), "The api serves web.\n");
    const repos = [
      repoAt(api.checkout, { team: "LAB", watch: watchedBy(api.checkout, "api"), label: "Repo/api" }, "api"),
      repoAt(web.checkout, { label: `Repo/${path.basename(path.dirname(web.checkout))}` }),
    ];
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: true, uses: "the space acme's factory small", factories: [{ ...smallOf(space), graph: graphIn(path.join(space, "factories/small")) }, ...HIVES(null)], repos, designs: UNNAMED } }];
  }],
  ["the link of a design that is saved, and when it was saved", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: naming(LINK) });
    const { when } = saveSystem(space, LINK);
    return ["acme", "/", plain(space, [repoAt(checkout)], { designs: [{ kind: "system", link: LINK, saved: when }, { kind: "prototypes" }] })];
  }],
  ["why the files of a design can't be read, with the rest of the space and the other design, which was saved a while ago", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: `${naming(LINK)}  prototypes: ${EARLIER}\n` });
    mkdirSync(path.join(space, "design/prototypes"), { recursive: true });
    writeFileSync(path.join(space, "design/prototypes/README.md"), "# The prototypes\n");
    const system = path.join(space, "design/system");
    writeFileSync(system, "Not a folder.\n"); // Refused on every machine, also for a user that may read every folder.
    writeFileSync(path.join(space, "design/saved.json"), JSON.stringify({ system: { link: LINK, at: "2026-12-18T09:05:59.000Z" }, prototypes: { link: EARLIER, at: "2026-12-19T16:46:30.000Z" } }));
    return ["acme", "/", plain(space, [repoAt(checkout)], { designs: [{ kind: "system", link: LINK, problem: `ENOTDIR: not a directory, scandir '${system}'` }, { kind: "prototypes", link: EARLIER, saved: "2026-12-19 16:46 UTC" }] })];
  }],
  ["that the hive.yaml can't be read, under the designs in words of their own", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: null });
    const file = path.join(space, "hive.yaml");
    loop(file);
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, ...unread("open", file), factories: HIVES(null), repos: [repoAt(checkout)], designsProblem: `${file} can't be read, so hive can't tell which designs it names: ELOOP: too many symbolic links encountered, open '${file}'` } }];
  }],
  ["the space of the name, with one repo and no CLAUDE.md, and not the one that the folder is in", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    return ["acme", clonedRepo(t).checkout, plain(inSpace(t, checkout, { file: HIVES_DEFAULT }), [repoAt(checkout)])];
  }],
  ["that there is none, for a folder in no checkout", (t) => ["", path.dirname(clonedRepo(t).checkout), { space: null }]],
  ["that there is none, for a checkout that no space links", (t) => ["", clonedRepo(t, { space: false }).checkout, { space: null }]],
  ["that there is none, for no folder", () => ["", "", { space: null }]],
  ["the space whose own folder it is, also with no repo", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: HIVES_DEFAULT });
    rmSync(path.join(space, "repos"), { recursive: true });
    return ["", space, plain(space)];
  }],
  ["the space whose own folder it is, also when its one link leads to a worktree whose .git is gone", (t) => {
    const { space } = unlinked(t);
    const link = path.join(space, "repos/lost");
    linkLost(t, link);
    const main = realpathSync(link);
    return ["", space, plain(space, [{ name: "lost", main, problem: whyRefused(main) }])];
  }],
  ["the space whose own folder it is, also when a link in its repos/ leads to itself", (t) => {
    const { space } = unlinked(t);
    const link = path.join(space, "repos/loop");
    loop(link);
    return ["", space, plain(space, [{ name: "loop", problem: `ELOOP: too many symbolic links encountered, realpath '${link}'` }])];
  }],
  ["the space whose own folder it is, also when its repos/ can't be read", (t) => {
    const { space } = unlinked(t);
    rmSync(path.join(space, "repos"), { recursive: true });
    const repos = path.join(space, "repos");
    loop(repos);
    return ["", space, plain(space, [], { reposProblem: `ELOOP: too many symbolic links encountered, scandir '${repos}'` })];
  }],
  ["why it can't tell, when the spaces can't be read", (t) => {
    const spaces = path.join(homedir(), ".hive/spaces"); // In the tests' own home folder, where each test removes the spaces that it made.
    rmSync(spaces, { recursive: true, force: true });
    mkdirSync(path.dirname(spaces), { recursive: true });
    loop(spaces);
    t.after(() => rmSync(spaces));
    return ["acme", "/", unread("scandir", spaces)];
  }],
  ["why it can't tell, for a checkout, when a link of a space can't be followed", (t) => {
    const { space, checkout } = unlinked(t);
    const link = path.join(space, "repos/loop");
    loop(link);
    return ["", checkout, unread("realpath", link)];
  }],
  ["why it can't tell, for a folder in a worktree whose .git is gone", (t) => {
    const link = path.join(path.dirname(clonedRepo(t, { space: false }).checkout), "lost");
    linkLost(t, link);
    const folder = path.join(realpathSync(link), "src");
    mkdirSync(folder);
    return ["", folder, { problem: whyRefused(folder) }];
  }],
  ["the space that links the repo of the checkout, for a name that no space has", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    return ["gone", checkout, plain(inSpace(t, checkout, { file: HIVES_DEFAULT }), [repoAt(checkout)])];
  }],
  ["why it can't tell, for a checkout that two spaces link", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const [one, two] = [inSpace(t, checkout), inSpace(t, checkout, { name: "shop" })];
    return ["", checkout, { problem: `${checkout} is in more than one space, so hive can't tell which factory its cards go through:\n  ${one}\n  ${two}\nRemove the link to it from the folder repos of all but one.` }];
  }],
  ["why no card starts and what is wrong with a factory, for a space whose own factory can't be used", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: small\n", factories: ["small"] });
    const file = path.join(space, "factories/small/factory.yaml");
    writeFileSync(file, "[]\n");
    const { space: said } = printed("acme", "/") as { space: ShownSpace };
    assert.match(said.problem!, /^The factory small that the space names is the space's own, and hive uses none of its own in its place\./);
    assert.ok(said.factories[0]!.problems!.length > 0);
    // The reasons are hive's own, which the tests of the spaces and the factories check.
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, uses: "the space acme's factory small", problem: said.problem, factories: [{ ...smallOf(space), problems: said.factories[0]!.problems }, ...HIVES(null)], repos: [repoAt(checkout)], designs: UNNAMED } }];
  }],
  ["the factory that each of two repos holds itself as the one in use, and with a problem in one, why none of its cards starts", (t) => {
    const [api, web] = [clonedRepo(t, { space: false }).checkout, clonedRepo(t, { space: false }).checkout];
    const space = inSpace(t, api, { file: "factory: repo:small\n" });
    renameSync(path.join(space, "repos", path.basename(path.dirname(api))), path.join(space, "repos/api"));
    symlinkSync(web, path.join(space, "repos/web"));
    for (const checkout of [api, web]) {
      holdFactory(checkout, "small");
      git(checkout, "fetch", "--quiet", "origin");
    }
    const repos = [repoAt(api, { label: "Repo/api" }, "api"), repoAt(web, { label: "Repo/web" }, "web")];
    const ofRepo = (repo: string, checkout: string) => {
      const folder = heldFolder(checkout, repo, "small");
      return { name: "small", whose: "repo", repo, folder, called: `the repo ${repo}'s factory small`, used: true, graph: graphIn(folder) };
    };
    const uses = "the repo api's factory small, the repo web's factory small";
    assert.deepEqual(printed("acme", "/"), plain(space, repos, { uses, factories: [ofRepo("api", api), ofRepo("web", web), ...HIVES(null)] }));

    holdFactory(web, "small", (folder) => writeFileSync(path.join(folder, "factory.yaml"), "[]\n"));
    git(web, "fetch", "--quiet", "origin");
    const { space: said } = printed("acme", "/") as { space: ShownSpace };
    assert.match(said.problem!, /^The factory small that the space names is the repo web's own, and hive uses none of another place in its stead\./);
    const { graph: _graph, ...broken } = { ...ofRepo("api", api), repo: "web", folder: heldFolder(web, "web", "small"), called: "the repo web's factory small" };
    return ["acme", "/", plain(space, repos, { uses, problem: said.problem, factories: [ofRepo("api", api), { ...broken, problems: said.factories[1]!.problems }, ...HIVES(null)] })];
  }],
  ["a sign for each control character, in a graph and in why a link can't be used", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: small\n", factories: ["small"] });
    const file = path.join(space, "factories/small/factory.yaml");
    writeFileSync(file, readFileSync(file, "utf8").replace("Nothing must be fixed.", '"Nothing must be fixed.\\e[2K"'));
    const gone = path.join(path.dirname(checkout), "gone\u001b[2K");
    symlinkSync(gone, path.join(space, "repos/api"));
    const graph = graphIn(path.join(space, "factories/small"));
    const edge = graph.edges.find(({ when }: { when?: string }) => when === "Nothing must be fixed.\u001b[2K");
    edge.when = "Nothing must be fixed.␛[2K";
    const repos = [{ name: "api", problem: `It leads to ${path.dirname(gone)}/gone␛[2K, which isn't there` }, repoAt(checkout)];
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, uses: "the space acme's factory small", factories: [{ ...smallOf(space), graph }, ...HIVES(null)], repos, designs: UNNAMED } }];
  }],
  ["each name, folder and link that a script is given back as it is, and beside it with a sign for each control character", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const name = "ac\u001bme";
    const link = `${LINK}\u001bx`;
    const space = inSpace(t, checkout, { name, file: `factory: default\ndesign:\n  system: "${LINK}\\ex"\n`, factories: ["sm\u001ball"] });
    symlinkSync(path.join(checkout, "gone"), path.join(space, "repos/a\u001bb"));
    const small = path.join(space, "factories/sm\u001ball");
    return [name, "/", { space: {
      name, shownName: "ac␛me", folder: space, shownFolder: space.replace("\u001b", "␛"), label: "Space/ac␛me", claudeMd: false, uses: "hive's factory default",
      factories: [{ name: "sm\u001ball", shownName: "sm␛all", whose: "space", folder: small, called: "the space ac␛me's factory sm␛all", used: false, graph: graphIn(small) }, ...HIVES("default")],
      repos: [{ name: "a\u001bb", shownName: "a␛b", problem: `It leads to ${path.join(checkout, "gone")}, which isn't there` }, repoAt(checkout)],
      designs: [{ kind: "system", link, shownLink: `${LINK}␛x` }, { kind: "prototypes" }],
    } }];
  }],
  ["which of its repos its factory isn't for, with a sign for the control character in the reason", (t) => {
    const [api, web] = [clonedRepo(t, { space: false }), clonedRepo(t, { space: false })];
    const called = "ac\u001bme";
    const space = inSpace(t, api.checkout, { name: called, file: "factory: small\n", factories: ["small"] });
    symlinkSync(web.checkout, path.join(space, "repos/web"));
    git(api.checkout, "remote", "add", "upstream", "https://github.com/acme/api.git");
    git(web.checkout, "remote", "add", "upstream", "https://github.com/acme/web.git");
    const small = path.join(space, "factories/small");
    swap(small, "factory.yaml", "repositories: []", "repositories: [{ owner: acme, name: api }]");
    const name = path.basename(path.dirname(api.checkout));
    const repos = [repoAt(api.checkout, { label: `Repo/${name}` }), repoAt(web.checkout, { label: "Repo/web" }, "web")].sort((a, b) => (a.name < b.name ? -1 : 1));
    const shown = { name: called, shownName: "ac␛me", shownFolder: space.replace("\u001b", "␛"), label: "Space/ac␛me", uses: "the space ac␛me's factory small" };
    const factories = [{ ...smallOf(space), called: shown.uses, graph: graphIn(small) }, ...HIVES(null)];
    return [called, "/", plain(space, repos, { ...shown, factories, notFor: [{ name: "web", why: `${small.replace("\u001b", "␛")} is for acme/api, not for acme/web` }] })];
  }],
  ["why no card starts, for a space that names a factory that isn't there", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: nosuch\n" });
    const { problem } = (printed("acme", "/") as { space: ShownSpace }).space;
    assert.ok(problem!.startsWith(`${space}/hive.yaml names the factory nosuch, which neither the space nor hive has.`), problem);
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, problem, factories: HIVES(null), repos: [repoAt(checkout)], designs: UNNAMED } }];
  }],
];
for (const [what, make] of PRINTS) {
  test(`space.ts prints ${what}`, (t) => {
    const [name, folder, says] = make(t);
    assert.deepEqual(printed(name, folder), says);
  });
}

/** The factories of the space acme that space.ts says are behind, each as <whose>:<name>. */
const behind = () => (printed("acme", "/") as { space: ShownSpace }).space.factories.flatMap((each) => (each.behind === true ? [`${each.whose}:${each.name}`] : []));

test("space.ts says behind of each factory of the space's own that it or one of its repos uses, once hive factories found a newer commit, and of no other", (t) => {
  const { sha: older, commit } = sharedDefault(t, () => {}, { ownHome: false, named: "johngaynor/hive-factories" });
  const newer = commit((work) => writeFileSync(path.join(work, "newer"), ""));
  const names = ["api", "docs", "web"];
  const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: "factory: space:ours\nrepo-factories: { api: space:forapi, docs: hive:default, web: space:newest }\n" });
  for (const name of names) symlinkSync(clonedRepo(t, { space: false }).checkout, path.join(space, "repos", name));
  for (const [name, sha] of [["ours", older], ["forapi", older], ["unused", older], ["newest", newer]] as const) {
    swap(strict(path.join(space, "factories", name), sha), "imports/base.yaml", "acme/parts", "johngaynor/hive-factories");
  }
  assert.deepEqual(behind(), [], "before hive factories asked");

  t.after(() => rmSync(KEPT_NEWEST, { force: true }));
  sharedRepos(listSpaces()); // What hive factories runs.
  const inHives = listSpaces()[0]!.shared!.find(({ factory }) => factory === HIVES(null)[0]!.folder)!;
  assert.equal(inHives.newest, newer);
  assert.notEqual(inHives.commit, newer, "hive's factory is behind too");
  assert.deepEqual(behind(), ["space:forapi", "space:ours"]);
});

test("space.ts never asks GitHub, and says behind only by a kept answer that it can read", (t) => {
  const { space, newer } = behindSpace(t);
  const asked = path.join(space, "asked");
  commands(t, { git: `for one in "$@"; do [ "$one" = ls-remote ] && echo "$*" >> "${asked}"; done\nPATH="${process.env.PATH}" exec git "$@"` });
  const entry = { commit: newer, asked: "2027-01-01T10:00:00.000Z" };
  const kept: [text: string | null, says: string[]][] = [
    [null, []],
    ["{ half", []],
    ["[]", []],
    [JSON.stringify({ "acme/parts": { ...entry, commit: "main" } }), []],
    [JSON.stringify({ "acme/parts": { ...entry, asked: 7 } }), []],
    [JSON.stringify({ "acme/other": entry }), []],
    [JSON.stringify({ "acme/other": null, "acme/parts": entry }), ["space:ours"]],
  ];
  for (const [text, says] of kept) {
    if (text !== null) writeFileSync(KEPT_NEWEST, text);
    assert.deepEqual(behind(), says, `${text}`);
  }
  assert.ok(!existsSync(asked), "GitHub isn't asked");
  sharedRepos(listSpaces());
  assert.ok(existsSync(asked), "the stand-in notes when it is");
});

for (const movedOn of [false, true]) {
  test(`once Update was applied, space.ts doesn't say behind any more${movedOn ? ", also when GitHub had moved on since hive factories" : ""}`, (t) => {
    const { older, commit } = behindSpace(t);
    sharedRepos(listSpaces());
    assert.deepEqual(behind(), ["space:ours"]);
    if (movedOn) commit((work) => writeFileSync(path.join(work, "newest"), ""));
    const set = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/space-set.ts"), ...args], { encoding: "utf8" }));
    const { imports } = set("look", "update", "acme");
    assert.equal(imports[0].from, older);
    assert.deepEqual(behind(), ["space:ours"], "a look writes nothing in the space");
    assert.equal(set("apply", "update", "acme", JSON.stringify(imports)).written, true);
    assert.deepEqual(behind(), []);
  });
}

/** Each row is what else is in the repos/ of a space beside a repo that can be used, how it gets there, given the path that the link is to have and that repo's main folder, which gives what space.ts prints of it, or null for nothing, and whether the space then has several repos, each with a label. */
const LINKS: [what: string, make: (t: TestContext, link: string, good: string) => object | null, several?: true][] = [
  ["a link that leads nowhere", (_, link, good) => {
    symlinkSync(path.join(good, "gone"), link);
    return { problem: `It leads to ${path.join(good, "gone")}, which isn't there` };
  }],
  ["a link to another link, which leads nowhere", (_, link, good) => {
    const [next, gone] = ["next", "gone"].map((name) => path.join(path.dirname(good), name)) as [string, string];
    symlinkSync(gone, next);
    symlinkSync(next, link);
    return { problem: `It leads to ${gone}, which isn't there` };
  }],
  ["a link through a folder that is a link, which leads nowhere", (_, link, good) => {
    const [next, gone] = ["next", "gone"].map((name) => path.join(path.dirname(good), name)) as [string, string];
    symlinkSync(gone, next);
    symlinkSync(path.join(next, "web"), link);
    return { problem: `It leads to ${path.join(gone, "web")}, which isn't there` };
  }],
  ["a relative link that leads nowhere, in a repos/ that is a link itself", (_, link, good) => {
    const [repos, real] = [path.dirname(link), path.join(path.dirname(good), "elsewhere/repos")];
    mkdirSync(path.dirname(real));
    renameSync(repos, real);
    symlinkSync(real, repos);
    symlinkSync("../gone", link);
    return { problem: `It leads to ${path.join(path.dirname(good), "elsewhere/gone")}, which isn't there` };
  }],
  ["a link that leads through a file", (_, link, good) => {
    const through = path.join(good, ".git/HEAD/web");
    symlinkSync(through, link);
    return { problem: `It leads to ${through}, which isn't there` };
  }],
  ["a link that leads to itself", (_, link) => {
    loop(link);
    return { problem: `ELOOP: too many symbolic links encountered, realpath '${link}'` };
  }],
  ["a link to a folder in no git checkout", (_, link, good) => {
    const main = path.dirname(good);
    symlinkSync(main, link);
    return { main, problem: `It leads to ${main}, which is no git checkout` };
  }],
  ["a link to a repo that git can't open", (t, link) => {
    const main = clonedRepo(t, { space: false }).checkout;
    rmSync(path.join(main, ".git/HEAD"));
    symlinkSync(main, link);
    return { main, problem: whyOf(() => git(main, "rev-parse", "--show-toplevel")) };
  }],
  ["a link to a worktree whose .git is gone", (t, link) => {
    linkLost(t, link);
    const main = realpathSync(link);
    return { main, problem: whyRefused(main) };
  }],
  ["a repo whose team can't be read", (t, link) => {
    const repo = clonedRepo(t, { space: false });
    onOrigin(repo, "issues: nope\n");
    symlinkSync(repo.checkout, link);
    return repoAt(repo.checkout, { teamProblem: whyOf(() => parseHiveFile("issues: nope\n")) }, "other");
  }, true],
  ["a repo whose newest commit from origin git can't read", (t, link) => {
    const { checkout } = clonedRepo(t, { space: false });
    const commit = git(checkout, "rev-parse", "refs/remotes/origin/HEAD");
    rmSync(path.join(checkout, ".git/objects", commit.slice(0, 2), commit.slice(2)));
    symlinkSync(checkout, link);
    return repoAt(checkout, { teamProblem: whyOf(() => git(checkout, "ls-tree", "--full-tree", "refs/remotes/origin/HEAD", "--", "hive.yaml")) }, "other");
  }, true],
  ["a repo whose watch can't be read", (t, link) => {
    const repo = clonedRepo(t, { space: false });
    onOrigin(repo, "issues: LAB\n");
    mkdirSync(path.join(repo.checkout, ".git/hive-watch.lock"));
    symlinkSync(repo.checkout, link);
    return repoAt(repo.checkout, { team: "LAB", watch: { name: "other", running: null, process: null, why: whyOf(() => watchOf(repo.checkout)) } }, "other");
  }, true],
  ["a second link to that repo", (_, link, good) => {
    symlinkSync(good, link);
    return repoAt(good, {}, "other");
  }],
  ["a stray .DS_Store", (_, link) => {
    writeFileSync(path.join(path.dirname(link), ".DS_Store"), "");
    return null;
  }],
  ["a repo whose link's name starts with a dot", (t, link) => {
    const { checkout } = clonedRepo(t, { space: false });
    symlinkSync(checkout, path.join(path.dirname(link), ".dotfiles"));
    return repoAt(checkout, {}, ".dotfiles");
  }, true],
  ["a link whose name starts with a dot, to a repo that git can't open", (t, link) => {
    const main = clonedRepo(t, { space: false }).checkout;
    rmSync(path.join(main, ".git/HEAD"));
    symlinkSync(main, path.join(path.dirname(link), ".dotfiles"));
    return { name: ".dotfiles", main, problem: whyOf(() => git(main, "rev-parse", "--show-toplevel")) };
  }],
  ["a link whose name starts with a dot, which leads nowhere", (_, link, good) => {
    symlinkSync(path.join(good, "gone"), path.join(path.dirname(link), ".dotfiles"));
    return null;
  }],
];
for (const [what, make, several = false] of LINKS) {
  test(`space.ts prints a repo in full beside ${what}`, (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout);
    const other = make(t, path.join(space, "repos/other"), checkout);
    const rows = [repoAt(checkout), ...(other === null ? [] : [{ name: "other", ...other }])].sort((a, b) => (a.name < b.name ? -1 : 1));
    const { repos, reposProblem } = (printed("acme", "/") as { space: ShownSpace }).space;
    assert.deepEqual(repos, rows.map((row) => (several ? { ...row, label: `Repo/${row.name}` } : row)));
    assert.equal(reposProblem, undefined);
  });
}

const SCRIPT = "/home/herdr/mods/hive/space.ts";
const says = (said: object) => ({ code: 0, stdout: JSON.stringify(said), stderr: "" });
const FAILS = { code: 1, stdout: "", stderr: "node:fs:1\n\nHiveError: EACCES: permission denied\n    at listSpaces" };
const FAILED = "Couldn't read the space: EACCES: permission denied";
const REASON = "/spaces/acme/hive.yaml names the factory nosuch, which neither the space nor hive has.\nThe factories that hive ships: default, docs";
const FACTORIES = [
  { name: "small", whose: "space", folder: "/spaces/acme/factories/small", used: false, problems: ["factory.yaml: isn't YAML", "steps: has none"] },
  { name: "default", whose: "hive", folder: "/hive/factories/default", used: true },
];
const watchIs =(name: string, running: boolean | null, why: string | null = null) => ({ name, running, process: running ? { pid: 7, since: 0 } : null, why });
const ONE_REPO = [{ name: "api", main: "/code/api", team: "LAB", watch: watchIs("api", true) }];
const ACME = { space: { name: "acme", folder: "/spaces/acme", label: "Space/acme", claudeMd: true, uses: "hive's factory default", factories: FACTORIES, repos: ONE_REPO, designs: [{ kind: "system", link: LINK, saved: "2026-12-19 16:46 UTC" }, { kind: "prototypes", link: EARLIER }] } };
const BROKEN = { space: { name: "acme", folder: "/spaces/acme", label: "Space/acme", claudeMd: false, problem: REASON, factories: [{ name: "default", whose: "hive", used: false }], repos: [], designs: UNNAMED } };
const UNREADABLE = { space: { ...BROKEN.space, designs: [{ kind: "system", link: LINK, problem: "EACCES: permission denied, scandir '/spaces/acme/design/system'" }, { kind: "prototypes" }] } };
/** What the tile says of ACME before its repos, then of its one repo, and then of its designs. */
const ABOVE = ["Space", "Change…", "acme", "Space/acme", "/spaces/acme", "Has a CLAUDE.md, which each step of its cards is given", "Factory", "hive's factory default", "small", "the space's", "can't be used", "- factory.yaml: isn't YAML", "- steps: has none", "●", "default", "hive's", "in use", "Repos"];
const API_SAYS = ["api", "LAB", "watch on", "Remove", "/code/api"];
const BELOW = ["Add", "Designs", "system", "Set", "Saved 2026-12-19 16:46 UTC", "Remove", "prototypes", "Set", "Not saved", "Remove"];
const ACME_SAYS = [...ABOVE, ...API_SAYS, ...BELOW];
const ACME_RED = ["can't be used", "- factory.yaml: isn't YAML", "- steps: has none"];
/** Why no card starts in two repos of ACME, as hive says it. */
const [NOT_FOR_APP, NOT_FOR_WEB] = ["app", "web"].map((repo) => `/spaces/acme/factories/small is for acme/api, not for acme/${repo}`) as [string, string];
/** ACME with these repos instead. */
const having = (repos: object[], more: object = {}) => [says({ space: { ...ACME.space, repos, ...more } })];

const herdrSpace = (id: string, more: object = {}) => ({ id, name: id, active: true, folder: `/code/${id}`, tabs: [{ id: `${id}-t`, active: true }], ...more });
/** What main.js tells of the Herdr space `space`, whose repo's space has `label`. */
const told = (space: string, label: string | null, more: object = {}) => ({ "hive-seen": { space, label, cards: [], ...more } });

const layoutOf = () => JSON.parse(readFileSync(path.join(import.meta.dirname, "../..", "herdr/layouts/hive-v3.json"), "utf8"));
/** Has V3 show a view, as a click on it in the switch does. It is there once `tile` was called. */
let showView: (view: string) => void;
/** Chooses ALL in the space selector, and ends it. They are there once `tile` was called too. */
let chooseAll: () => void;
let endAll: () => void;
/** The node `id` in `node`, or undefined. */
const find = (node: any, id: string): any => (node.id === id ? node : (node.children ?? []).map((kid: any) => find(kid, id)).find(Boolean));
/** Does what Herdr is asked to do, which is to show another view of V3. */
const herdrDoes = (what: string, asked: { child: string }) => {
  if (what === "layout.select") find(world.layout, "v3-views").active = asked.child;
};

/** The tile in V3's Settings, in Herdr's space s1, with what `more` changes of the world. What it says is without its title. */
async function tile(more: object = {}) {
  fakeHerdr();
  newWorld({ layout: layoutOf(), spaces: [herdrSpace("s1")], kept: told("s1", "Space/acme"), ...more });
  world.answer = herdrDoes;
  const { SettingsSpaceTile }: any = await import("../../herdr/mods/hive/settings-space-tile.js");
  ({ pickV3View: showView } = (await import("../../herdr/mods/hive/v3-view.js")) as any);
  ({ chooseAll, endAll } = await import("../../herdr/mods/hive/all-spaces.js"));
  showView("settings");
  world.runs = [];
  const start = context();
  const whole = new SettingsSpaceTile(start);
  const { view } = whole;
  const see = () => drawn(drawn(whole.draw(THEME, false, 300, 600, context())).ids.get("space"));
  const texts = () => see().texts.map(({ text }) => text);
  const settle = () => new Promise(setImmediate);
  /** Ends the read that waits with `said`. */
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await settle();
  };
  const tick = () => start.timers[0]!.tick(context());
  return { see, texts, answer, tick, start, view, whole };
}

/** What the boxes of the tile's designs hold, that of system first. */
const boxes = (view: any): string[] => [view.linkBoxes.system.value(), view.linkBoxes.prototypes.value()];

/** Each row is what differs in the world, how the reads end one after the other, what the tile then says, and which of that is in red. */
const DRAWS: [what: string, more: object, reads: object[], texts: string[], red: string[]][] = [
  ["a space whose cards start", {}, [says(ACME)], ACME_SAYS, ACME_RED],
  ["a space that starts no card", {}, [says(BROKEN)], ["Space", "Fix in chat", "acme", "Space/acme", "/spaces/acme", "Has no CLAUDE.md", "Factory", REASON, "default", "hive's", "Use", "Repos", "No repos.", "Add", "Designs", "system", "Set", "None named", "prototypes", "Set", "None named"], [REASON]],
  ["the repos that a factory isn't for, one of them linked twice", {}, having(ONE_REPO, { notFor: [{ name: "app", why: NOT_FOR_APP }, { name: "web", why: NOT_FOR_WEB }, { name: "zz", why: NOT_FOR_WEB }] }), [...ACME_SAYS.toSpliced(ACME_SAYS.indexOf("hive's factory default") + 1, 0, NOT_FOR_APP, NOT_FOR_WEB)], [NOT_FOR_APP, NOT_FOR_WEB, ...ACME_RED]],
  ["a space that starts no card, with a repo that a factory isn't for", {}, [says({ space: { ...BROKEN.space, notFor: [{ name: "web", why: NOT_FOR_WEB }] } })], ["Space", "Fix in chat", "acme", "Space/acme", "/spaces/acme", "Has no CLAUDE.md", "Factory", REASON, NOT_FOR_WEB, "default", "hive's", "Use", "Repos", "No repos.", "Add", "Designs", "system", "Set", "None named", "prototypes", "Set", "None named"], [REASON, NOT_FOR_WEB]],
  ["a space with several repos, each with its label", {}, having([{ ...ONE_REPO[0], label: "Repo/api" }, { name: "web", main: "/code/web", team: null, watch: watchIs("web", false), label: "Repo/web" }]), [...ABOVE, "api", "Repo/api", "LAB", "watch on", "Remove", "/code/api", "web", "Repo/web", "no team", "watch off", "Remove", "/code/web", ...BELOW], ACME_RED],
  ["links that can't be used beside a repo", {}, having([...ONE_REPO, { name: "gone", problem: "It leads to /code/gone, which isn't there" }, { name: "web", main: "/code/web", problem: "fatal: not a git repository" }]), [...ABOVE, ...API_SAYS, "gone", "Remove", "It leads to /code/gone, which isn't there", "web", "Remove", "/code/web", "fatal: not a git repository", ...BELOW], [...ACME_RED, "gone", "It leads to /code/gone, which isn't there", "web", "fatal: not a git repository"]],
  ["a repo whose team can't be read", {}, having([{ ...ONE_REPO[0], team: null, teamProblem: "issues is wrong" }]), [...ABOVE, "api", "watch on", "Remove", "/code/api", "Couldn't read the team: issues is wrong", ...BELOW], [...ACME_RED, "Couldn't read the team: issues is wrong"]],
  ["a repo whose watch can't be read", {}, having([{ ...ONE_REPO[0], watch: watchIs("api", null, "EISDIR") }]), [...ABOVE, "api", "LAB", "Remove", "/code/api", "Couldn't read the watch of api: EISDIR", ...BELOW], [...ACME_RED, "Couldn't read the watch of api: EISDIR"]],
  ["a space whose repos/ can't be read", {}, having([], { reposProblem: "EACCES" }), [...ABOVE, "Couldn't read the repos: EACCES", ...BELOW], [...ACME_RED, "Couldn't read the repos: EACCES"]],
  ["a design whose files can't be read", {}, [says(UNREADABLE)], ["Space", "Fix in chat", "acme", "Space/acme", "/spaces/acme", "Has no CLAUDE.md", "Factory", REASON, "default", "hive's", "Use", "Repos", "No repos.", "Add", "Designs", "system", "Set", "Can't be read", "Remove", "- EACCES: permission denied, scandir '/spaces/acme/design/system'", "prototypes", "Set", "None named"], [REASON, "Can't be read", "- EACCES: permission denied, scandir '/spaces/acme/design/system'"]],
  ["a folder in no space", { kept: told("s1", null) }, [says({ space: null })], ["This folder is in no hive space.", "New space…"], []],
  ["a read that hasn't ended", {}, [], ["Looking…"], []],
  ["a failed read with nothing shown before", {}, [FAILS], [FAILED], [FAILED]],
  ["a failed read after one that worked", {}, [says(ACME), FAILS], [FAILED, ...ACME_SAYS], [FAILED, ...ACME_RED]],
  ["two failed reads after one that worked", {}, [says(ACME), FAILS, FAILS], [FAILED, ...ACME_SAYS], [FAILED, ...ACME_RED]],
  ["a read that works after a failed one", {}, [FAILS, says(ACME)], ACME_SAYS, ACME_RED],
  ["a repo in two spaces", { kept: told("s1", null) }, [says({ problem: "/code/s1 is in more than one space" })], ["Couldn't read the space: /code/s1 is in more than one space"], ["Couldn't read the space: /code/s1 is in more than one space"]],
];
for (const [what, more, reads, texts, red] of DRAWS) {
  test(`the Space tile draws ${what}`, async () => {
    const { see, texts: now, answer, tick } = await tile(more);
    assert.deepEqual(now(), ["Looking…"]);
    for (const [i, said] of reads.entries()) {
      if (i > 0) tick();
      await answer(said);
    }
    const shown = see().texts;
    assert.deepEqual(shown.map(({ text }) => text), texts);
    assert.deepEqual(shown.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
    const name = "hive-seen" in ((more as any).kept ?? {}) ? "" : "acme";
    assert.deepEqual(world.asked, Array.from({ length: Math.max(1, reads.length) }, () => ["node", [SCRIPT, name, "/code/s1"]]), "it only reads the space");
  });
}

/** Each row is how the system design stands in the space, what its hive.yaml says, what was saved, and what the design's row in the tile then says before its Remove, which it has when it has a link. */
const NOT_SAVED: [what: string, file: string, save: (space: string) => void, texts: string[]][] = [
  ["named and never saved", naming(LINK), () => {}, ["system", "Set", "Not saved"]],
  ["saved from an earlier link, with its files still there", naming(LINK), (space) => saveSystem(space, EARLIER), ["system", "Set", "Not saved"]],
  ["recorded as saved from its link, with its files gone", naming(LINK), (space) => rmSync(saveSystem(space, LINK).folder, { recursive: true }), ["system", "Set", "Not saved"]],
  ["saved, with a record that can't be read", naming(LINK), (space) => {
    saveSystem(space, LINK);
    const record = path.join(space, "design/saved.json");
    rmSync(record);
    loop(record);
  }, ["system", "Set", "Not saved"]],
  ["not named, while the other kind is", `factory: default\ndesign:\n  prototypes: ${LINK}\n`, () => {}, ["system", "Set", "None named"]],
];
for (const [what, file, save, texts] of NOT_SAVED) {
  test(`the Space tile says ${texts.at(-1)} of a design that is ${what}`, async (t) => {
    save(inSpace(t, clonedRepo(t, { space: false }).checkout, { file }));
    const { see, answer } = await tile();
    see();
    await answer(says(printed("acme", "/")));
    assert.deepEqual(drawn(see().ids.get("space-design-system")).texts.map(({ text }) => text), texts.includes("None named") ? texts : [...texts, "Remove"]);
  });
}

test("when the design of the space's hive.yaml can't be used, the Space tile says why in red under Designs, and the other sections still show", async (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: naming("https://example.com/design") });
  const said = printed("acme", "/") as { space: ShownSpace };
  const { designsProblem, ...rest } = said.space;
  assert.ok(designsProblem?.startsWith(`${space}/hive.yaml can't be used:\n- design system has to be one https://claude.ai/ link with artifact in its path, not "https://example.com/design"`), designsProblem);
  const { designs: _, ...others } = plain(space, [repoAt(checkout)]).space;
  assert.deepEqual(rest, others);

  const { see, answer } = await tile();
  see();
  await answer(says(said));
  const { texts } = see();
  assert.deepEqual(texts.map(({ text }) => text), ["Space", "Change…", "acme", "Space/acme", space, "Has no CLAUDE.md", "Factory", "hive's factory default", "●", "default", "hive's", "in use", "docs", "hive's", "Use", "Repos", path.basename(path.dirname(checkout)), "no team", "watch off", "Remove", checkout, "Add", "Designs", designsProblem]);
  assert.deepEqual(texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), [designsProblem]);
});

test("a design's link in the Space tile is in its box and whole when that is hovered, also once something else is typed, and a box with no link is empty and says nothing then", async () => {
  const { see, answer, view } = await tile();
  see();
  await answer(says({ space: { ...ACME.space, designs: [ACME.space.designs[0], { kind: "prototypes" }] } }));
  assert.deepEqual(boxes(view), [LINK, ""]);
  view.linkBoxes.system.set_value(EARLIER);
  const { ids } = see();
  assert.equal(ids.get("space-design-system-box").tip, LINK);
  assert.ok(!("tip" in ids.get("space-design-prototypes-box")));
  const row = ids.get("space-design-system");
  assert.deepEqual(["click" in row, "hover" in row], [false, false]);
});

/** Each row is how a design stands, what space.ts prints of it, and what the last line of its row says. */
const LAST_LINES:[what: string, design: object, texts: string[]][] = [
  ["saved", { link: LINK, saved: "2026-12-19 16:46 UTC" }, ["Saved 2026-12-19 16:46 UTC", "Remove"]],
  ["not saved", { link: LINK }, ["Not saved", "Remove"]],
  ["not named", {}, ["None named"]],
  ["not readable", { link: LINK, problem: "EACCES" }, ["Can't be read", "Remove"]],
];
for (const [what, design, texts] of LAST_LINES) {
  test(`the row of a design that is ${what} has its kind over two lines, each as wide as the row and with one part that gives way, so that the box has room and no button is cut off in a tile about 220 pixels wide`, async () => {
    const { see, answer } = await tile();
    see();
    await answer(says({ space: { ...ACME.space, designs: [{ kind: "system", ...design }, { kind: "prototypes" }] } }));
    const { ids } = see();
    const [kind, ...lines] = ids.get("space-design-system").kids.slice(0, 3);
    assert.deepEqual([kind, ...lines].map((line: any) => drawn(line).texts.map(({ text }) => text)), [["system"], ["Set"], texts]);
    assert.deepEqual(lines.map((line: any) => [line.spans, "padLeft" in line]), [[true, false], [true, false]]);
    const givesWay = lines.map((line: any) => line.kids.filter((part: any) => "grows" in part && part.leastWide === 0));
    assert.deepEqual(givesWay.map((parts: any[]) => parts.map(({ elementId }) => elementId)), [["space-design-system-box"], [what === "not readable" ? "space-design-system-unreadable" : "space-design-system-state"]]);
    assert.ok(!("cut" in givesWay[1][0]), "the state wraps, so all of it can be read");
  });
}

test("in a tile about 220 pixels wide, a repo's tags are cut before Remove beside them is, with the whole of each in its tooltip, and Apply and Cancel of a look wrap", async () => {
  const { see, answer } = await tile();
  see();
  await answer(says({ space: { ...ACME.space, repos: [{ ...ONE_REPO[0], label: "Repo/a-long-name" }] } }));
  const { ids } = see();
  assert.deepEqual(ids.get("space-repo-0-tags").kids.map(({ cut, tip }: any) => [cut, tip]), [[true, "Repo/a-long-name"], [true, "LAB"], [true, "watch on"]]);
  ids.get("space-repo-0-remove").click({}, context());
  await answer(says({ hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [{ link: "repos/api", to: "/code/api" }] } }));
  const buttons = see().ids.get("space-look").kids.at(-1);
  assert.deepEqual([drawn(buttons).texts.map(({ text }) => text), buttons.wraps], [["Apply", "Cancel"], true]);
});

/** What space.ts prints of the space `name` with these links, or of one whose designs can't be used. */
const linking = (system: string | undefined, prototypes: string | undefined, name = "acme") => says({ space: { ...ACME.space, name, designs: [{ kind: "system", link: system }, { kind: "prototypes", link: prototypes }] } });
const unusable = (name = "acme") => says({ space: { ...ACME.space, name, designs: undefined, designsProblem: "hive.yaml can't be used" } });
/** Goes to the Herdr space s2, whose repo is in the space of `label`. */
const goTo = (label: string) => () => ((world.spaces = [herdrSpace("s2")]), (world.kept = told("s2", label)));
const TYPING = "https://cl";
/** Each row is what the reads say after one of ACME, once TYPING is typed in the box of system and that of prototypes holds EARLIER, untouched, what both boxes hold then, and how you go elsewhere before those reads, if you do. */
const FILLS: [what: string, reads: object[], holds: [system: string, prototypes: string], go?: () => void][] = [
  ["new links", [linking(EARLIER, MOVED)], [TYPING, MOVED]],
  ["a link that is gone", [linking(LINK, undefined)], [TYPING, ""]],
  ["designs that can't be used", [unusable()], [TYPING, EARLIER]],
  ["designs that can be used again, with a new link", [unusable(), linking(LINK, MOVED)], [TYPING, MOVED]],
  ["a read that failed", [FAILS], [TYPING, EARLIER]],
  ["a read that works after one that failed, with a new link", [FAILS, linking(LINK, MOVED)], [TYPING, MOVED]],
  ["no space", [says({ space: null })], ["", ""]],
  ["the space again after none", [says({ space: null }), says(ACME)], [LINK, EARLIER]],
  ["another hive space", [linking(LINK, undefined, "shop")], [LINK, ""]],
  ["another hive space whose designs can't be used", [unusable("shop")], ["", ""]],
  ["another hive space whose designs can be used again", [unusable("shop"), linking(MOVED, undefined, "shop")], [MOVED, ""]],
  ["the hive space of another Herdr space", [linking(undefined, MOVED, "shop")], ["", MOVED], goTo("Space/shop")],
  ["the same hive space in another Herdr space", [says(ACME)], [LINK, EARLIER], goTo("Space/acme")],
  ["the same hive space in another Herdr space, with designs that can't be used", [unusable()], ["", ""], goTo("Space/acme")],
  ["another Herdr space, after a read there that failed", [FAILS, says(ACME)], [LINK, EARLIER], goTo("Space/acme")],
];
for (const [what, reads, holds, go] of FILLS) {
  test(`what a read does to the designs' boxes in the Space tile, one typed in and one not, for ${what}`, async () => {
    const { see, answer, tick, view } = await tile();
    assert.deepEqual(Object.keys(view.linkBoxes), DESIGN_KINDS, "a box for each kind that hive knows");
    see();
    await answer(says(ACME));
    assert.deepEqual(boxes(view), [LINK, EARLIER]);
    view.linkBoxes.system.set_value(TYPING);
    go?.();
    for (const said of reads) {
      tick();
      await answer(said);
    }
    assert.deepEqual(boxes(view), holds);
  });
}

test("what is typed in a design's box draws the Space tile again, for whether Set takes a click", async () => {
  const { see, answer, view } = await tile();
  see();
  await answer(says(ACME));
  for (const [kind, box] of Object.entries<any>(view.linkBoxes)) {
    const takes = () => "click" in see().ids.get(`space-design-${kind}-set`);
    assert.equal(takes(), false);
    box.set_value(MOVED);
    const cx = context();
    box.handlers.change({}, cx);
    assert.equal(cx.notified, 1);
    assert.equal(takes(), true);
  }
});

/** Each row is what is in a design's box, the link that is set, if any, and the link that Set takes the box for, or null when it does nothing. */
const LINKS_TYPED: [typed: string, link: string | undefined, to: string | null][] = [
  ["", LINK, null],
  ["", undefined, null],
  [" \t ", LINK, null],
  [LINK, LINK, null],
  [`  ${LINK}\n`, LINK, null],
  [` ${EARLIER} `, LINK, EARLIER],
  [LINK, undefined, LINK],
];
test("Set takes the link in the box without the blanks around it, and nothing when that is blank or the link that is set", async () => {
  fakeHerdr();
  const { linkIn }: any = await import("../../herdr/mods/hive/space.js");
  for (const [typed, link, to] of LINKS_TYPED) assert.equal(linkIn(typed, link), to, JSON.stringify([typed, link]));
});

/** Each row is what is known of the space before space.ts can be asked, and what the tile says, in red but for Looking…. */
const UNASKED: [what: string, more: object, text: string][] = [
  ["before the first look at the repo", { kept: {} }, "Looking…"],
  ["while the last look is of the Herdr space before", { kept: told("s0", "Space/other") }, "Looking…"],
  ["with the Herdr space on another computer", { spaces: [herdrSpace("s1", { machine: "you@mini-1" })] }, "Couldn't read the space: it is on another computer"],
  ["with a look that failed and no label", { kept: told("s1", null, { problem: "node ended with 1" }) }, "Couldn't read the space: node ended with 1"],
];
for (const [what, more, text] of UNASKED) {
  test(`the Space tile says ${text} ${what}, and doesn't ask for a space`, async () => {
    const { see, tick } = await tile(more);
    see();
    tick();
    assert.deepEqual(see().texts, [{ text, color: text === "Looking…" ? "muted" : "ansi1" }]);
    assert.deepEqual(world.asked, []);
  });
}

test("a look that failed keeps the label before it, so the Space tile still reads that space", async () => {
  const { texts, answer } = await tile({ kept: told("s1", "Space/acme", { problem: "node ended with 1" }) });
  texts();
  await answer(says(ACME));
  assert.deepEqual(texts(), ACME_SAYS);
});

test("in another Herdr space, the Space tile says Looking… until the first read there, and then only why when that fails", async () => {
  const { texts, answer } = await tile();
  texts();
  await answer(says(ACME));
  assert.deepEqual(texts(), ACME_SAYS);

  world.spaces = [herdrSpace("s2")];
  assert.deepEqual(texts(), ["Looking…"], "the last look is still of the space before");
  assert.equal(world.asked.length, 1);
  world.kept = told("s2", "Space/shop");
  assert.deepEqual(texts(), ["Looking…"]);
  assert.deepEqual(world.asked.at(-1), ["node", [SCRIPT, "shop", "/code/s2"]], "it reads at once, with no wait for the timer");
  await answer(FAILS);
  assert.deepEqual(texts(), [FAILED]);
  assert.deepEqual(world.runs, [], "and it stays in Settings");
});

test("an answer that comes after you went to another Herdr space isn't shown there, and that space is read at once", async () => {
  const { texts, answer } = await tile();
  texts();
  world.spaces = [herdrSpace("s2")];
  world.kept = told("s2", null);
  assert.deepEqual(texts(), ["Looking…"]);
  assert.equal(world.asked.length, 1, "one read at a time");
  await answer(says(ACME));
  assert.deepEqual(texts(), ["Looking…"]);
  assert.deepEqual(world.asked.slice(1), [["node", [SCRIPT, "", "/code/s2"]]]);
  await answer(says({ space: null }));
  assert.deepEqual(texts(), ["This folder is in no hive space.", "New space…"]);
});

test("the Space tile reads every 5 seconds, but not while the window can't be seen", async () => {
  const { texts, answer, tick, start } = await tile();
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [5000, 440], "the second is for the square of a button at work");
  texts();
  await answer(says(ACME));
  texts();
  assert.equal(world.asked.length, 1, "a redraw reads nothing");
  tick();
  await answer(says(ACME));
  assert.equal(world.asked.length, 2);
  world.visible = false;
  tick();
  assert.equal(world.asked.length, 2);
  world.visible = true;
  tick();
  assert.equal(world.asked.length, 3);
});

/** The views that show in place of Settings. */
const ELSEWHERE = ["overview", "compute"];
for (const view of ELSEWHERE) {
  for (const drawnThere of [true, false]) {
    test(`the Space tile stops reading once ${view} shows in place of Settings, ${drawnThere ? "also when Herdr draws it there" : "with no draw of it there"}, and reads at once when Settings shows again`, async () => {
      const it = await choosing();
      it.tick();
      assert.equal(it.reads(), 2, "Settings shows");
      await it.endLast(using("default"));
      showView(view);
      if (drawnThere) it.see();
      it.tick();
      it.tick();
      assert.equal(it.reads(), 2);
      showView("settings");
      it.see();
      assert.equal(it.reads(), 3);
    });
  }
}

test("the Space tile reads at once when Settings shows, also when it was drawn after the click on Settings and before Herdr had switched to it", async () => {
  const it = await choosing();
  showView("compute");
  it.see();
  world.answer = null; // Herdr hasn't switched yet.
  showView("settings");
  const [what, asked] = world.runs.at(-1);
  it.see();
  assert.equal(it.reads(), 1);
  herdrDoes(what, asked);
  it.see();
  assert.equal(it.reads(), 2);
});

test("the Space tile reads once at once each time Settings comes to show, also when you were away only between two looks at it, which closes an open look too", async () => {
  const it = await choosing();
  showView("compute");
  it.see();
  assert.equal(it.reads(), 1);
  showView("settings");
  it.see();
  it.see();
  assert.equal(it.reads(), 2);
  await it.endLast(using("default"));

  await it.lookAtDocs();
  assert.ok(it.see().ids.has("space-look"));
  showView("overview");
  showView("settings");
  assert.ok(!it.see().ids.has("space-look"));
  it.see();
  assert.equal(it.reads(), 3);
  await it.endLast(using("default"));
  it.see();
  assert.equal(it.reads(), 3);
});

/** ACME with a second repo, whose link can't be used. */
const WITH_BROKEN = having([...ONE_REPO, { name: "web", main: "/code/web", problem: "fatal: not a git repository" }]);

test("a click on a repo in the Space tile does nothing, and its row doesn't look as if it did", async () => {
  const { see, texts, answer } = await tile();
  see();
  await answer(WITH_BROKEN[0]!);
  const before = texts();
  const { ids } = see();
  for (const id of ["space-repo-0", "space-repo-1"]) {
    const row = ids.get(id);
    assert.ok(row !== undefined, id);
    assert.deepEqual(["click" in row, "hovered" in row, "tip" in row], [false, false, false], id);
  }
  assert.deepEqual(texts(), before);
});

/** The space's own default, which is in use, one of its own that can't be used, and hive's default. */
const TWO_DEFAULTS = [
  { name: "default", whose: "space", folder: "/spaces/acme/factories/default", used: true },
  { name: "broken", whose: "space", folder: "/spaces/acme/factories/broken", used: false, problems: ["steps: has none"] },
  { name: "default", whose: "hive", folder: "/hive/factories/default", used: false },
];
/** Each row is the factories whose rows are clicked, one after the other, and the one whose row is then lit. */
const LIT: [what: string, clicked: number[], lit: number][] = [
  ["the one in use, with none clicked", [], 0],
  ["hive's default once it is clicked, and not the space's own of that name", [2], 2],
  ["one that can't be used once it is clicked", [1], 1],
  ["the one in use once it is clicked after another", [2, 0], 0],
];
for (const [what, clicked, lit] of LIT) {
  test(`the row of the factory drawn is lit in the Space tile: ${what}, and a click changes and reads nothing`, async () => {
    const { see, texts, answer } = await tile();
    see();
    await answer(says({ space: { ...ACME.space, factories: TWO_DEFAULTS } }));
    const before = texts();
    const rows = () => TWO_DEFAULTS.map((_, i) => see().ids.get(`space-factory-${i}`));
    for (const i of clicked) {
      const cx = context();
      rows()[i].click({}, cx);
      assert.equal(cx.notified, 1);
    }
    assert.deepEqual(rows().map((row) => row.fill === "selected"), TWO_DEFAULTS.map((_, i) => i === lit));
    assert.deepEqual(rows().map((row) => "hovered" in row), TWO_DEFAULTS.map((_, i) => i !== lit));
    assert.deepEqual(rows().map((row) => [row.tip, row.pointer]), TWO_DEFAULTS.map(() => ["Draw it", true]));
    assert.deepEqual(texts(), before);
    assert.equal(world.asked.length, 1);
    assert.deepEqual(world.runs, []);
  });
}

test("a click on Use and on what is in a look in the Space tile stays off the factory's row, also while Use takes none, so that another factory isn't drawn", async () => {
  const it = await choosing();
  /** Whether the box with that id keeps a click from the row, and has what has the id `inside` in it. */
  const keeps = (box: string, inside: string) => {
    const cx = context();
    const kept = it.see().ids.get(`space-factory-1-${box}`);
    kept.click({}, cx);
    return [cx.stopped, drawn(kept).ids.has(`space-${inside}`)];
  };
  assert.deepEqual(keeps("use-box", "factory-1-use"), [true, true]);
  it.click("factory-1-use");
  assert.deepEqual(keeps("look-box", "look-close"), [true, true], "before the look has its lines");
  await it.endLast(change("hive:docs"));
  assert.deepEqual(keeps("look-box", "look-apply"), [true, true]);
  it.click("look-apply");
  assert.ok(!("click" in it.see().ids.get("space-factory-1-use")));
  assert.deepEqual(keeps("use-box", "factory-1-use"), [true, true]);
  assert.equal(it.see().ids.get("space-factory-0").fill, "selected", "the one in use is still the one drawn");
});

test("a factory's row in the Space tile has the type and the colours that the design system has for a row that opens, and a repo's those of one that doesn't", async () => {
  const { see, answer } = await tile();
  see();
  await answer(WITH_BROKEN[0]!);
  const { ids } = see();
  const look = (id: string) => {
    const { textSize, color, kids } = ids.get(id);
    return { textSize, color, bold: "bold" in ids.get(id), text: kids[0] };
  };
  assert.deepEqual(look("space-factory-0-name"), { textSize: 13, color: "foreground", bold: false, text: "small" });
  assert.deepEqual(look("space-factory-1-name"), { textSize: 13, color: "foreground", bold: false, text: "default" }, "also the one in use");
  assert.deepEqual(look("space-factory-0-unusable"), { textSize: 12, color: "ansi1", bold: true, text: "can't be used" });
  assert.deepEqual(look("space-factory-1-word"), { textSize: 12, color: "accent", bold: true, text: "in use" });
  assert.deepEqual(look("space-factory-0-problem-0"), { textSize: 11, color: "ansi1", bold: false, text: "- factory.yaml: isn't YAML" });
  assert.deepEqual(look("space-repo-0-name"), { textSize: 13, color: "muted", bold: false, text: "api" });
  assert.deepEqual(look("space-repo-0-main"), { textSize: 11, color: "dim", bold: false, text: "/code/api" });
  assert.deepEqual(look("space-repo-1-name"), { textSize: 13, color: "ansi1", bold: false, text: "web" });
  assert.deepEqual(look("space-repo-1-problem-0"), { textSize: 11, color: "ansi1", bold: false, text: "fatal: not a git repository" });
  assert.equal(ids.get("space-repo-0-main").tip, "/code/api", "the whole folder, which the row may cut");
});

test("only a factory that isn't in use and can be used has Use in the Space tile, also when the space names one that isn't there", async () => {
  const { see, answer, tick } = await tile();
  see();
  const factories = [
    { name: "used", whose: "space", used: true },
    { name: "usable", whose: "space", used: false },
    { name: "broken", whose: "space", used: false, problems: ["steps: has none"] },
    { name: "usedbroken", whose: "hive", used: true, problems: ["steps: has none"] },
  ];
  const withUse = () => {
    const { ids } = see();
    return factories.filter((_, i) => ids.has(`space-factory-${i}-use`)).map(({ name }) => name);
  };
  await answer(says({ space: { ...ACME.space, factories } }));
  assert.deepEqual(withUse(), ["usable"]);
  tick();
  await answer(says({ space: { ...BROKEN.space, factories: factories.map((each) => ({ ...each, used: false })) } }));
  assert.deepEqual(withUse(), ["used", "usable"]);
});

const SETS = "/home/herdr/mods/hive/space-set.ts";
const KEEP = "Cards under way keep the factory that they started with.";
const NOTHING = "Nothing was changed.";
const DOCS = ["docs", "hive's", "Use"];
const SMALL = ["small", "the space's", "Use"];
/** ACME with three factories that can be used, of which the one called `used` is in use. */
const using = (used: string) => says({ space: { ...ACME.space, factories: [["default", "hive"], ["docs", "hive"], ["small", "space"]].map(([name, whose]) => ({ name, whose, folder: `/${whose}/factories/${name}`, used: name === used })) } });
/** What space-set.ts prints of a change to `factory`. */
const change = (factory: string, written = false) => says({ space: "acme", folder: "/spaces/acme", written, hiveYaml: { removed: ["factory: default"], added: [`factory: ${factory}`] }, links: { made: [], removed: [] }, untouched: [] });
const LINES = ["- factory: default", "+ factory: hive:docs"];
const NO_DOCS = "The factory of the space acme can't be set, since hive:docs is no factory that it can name";

/** The tile with those factories, in rows 0 to 2. */
async function choosing() {
  const it = await tile();
  it.see();
  await it.answer(using("default"));
  const row = (i: number) => drawn(it.see().ids.get(`space-factory-${i}`)).texts.map(({ text }) => text);
  const red = (i: number) => drawn(it.see().ids.get(`space-factory-${i}`)).texts.filter(({ color }) => color === "ansi1").map(({ text }) => text);
  /** A click on what has that id in the tile, as in factory-1-use. */
  const click = (id: string) => {
    const cx = context();
    it.see().ids.get(`space-${id}`).click({}, cx);
    cx.open = false; // The call has returned, as it does before space-set.ts ends.
  };
  /** What space-set.ts was given, each time. */
  const sets = () => world.asked.filter(([, [script]]: [string, string[]]) => script === SETS).map(([, [, ...args]]: [string, string[]]) => args.join(" "));
  /** How often the space was read. */
  const reads = () => world.asked.filter(([, [script]]: [string, string[]]) => script === SCRIPT).length;
  /** Ends what was started last. */
  const endLast = async (said: object) => {
    world.reads.pop()(said);
    await new Promise(setImmediate);
  };
  /** Opens the look at docs. */
  const lookAtDocs = async () => {
    click("factory-1-use");
    await endLast(change("hive:docs"));
  };
  return { ...it, row, red, click, sets, reads, endLast, lookAtDocs };
}

test("Use in the Space tile shows the lines that would go and come under the row, Apply makes the change, and the tile then reads the space again at once", async () => {
  const it = await choosing();
  assert.deepEqual([it.row(1), it.row(2)], [DOCS, SMALL]);
  it.click("factory-1-use");
  assert.deepEqual(it.row(1), [...DOCS, "Looking…", "Cancel"]);
  await it.endLast(change("hive:docs"));
  assert.deepEqual(it.row(1), [...DOCS, ...LINES, "Apply", "Cancel"]);
  assert.deepEqual(it.sets(), ["look factory acme hive:docs"]);

  it.click("look-apply");
  assert.deepEqual(it.row(1), [...DOCS, ...LINES, "Applying…", "Cancel"]);
  assert.deepEqual(it.sets(), ["look factory acme hive:docs", "apply factory acme hive:docs"]);
  assert.deepEqual(world.asked.filter(([, [script]]: [string, string[]]) => script === SETS).map(([, , options]: any[]) => options), [{ timeout: 120_000 }, { timeout: 120_000 }]);
  assert.equal(it.reads(), 1);
  await it.endLast(change("hive:docs", true));
  assert.equal(it.reads(), 2, "it reads at once");
  await it.endLast(using("docs"));
  assert.deepEqual([it.row(0), it.row(1)], [["default", "hive's", "Use"], ["●", "docs", "hive's", "in use", KEEP]]);
});

test("one of the space's own factories is named as the space's to space-set.ts", async () => {
  const it = await choosing();
  it.click("factory-2-use");
  assert.deepEqual(it.sets(), ["look factory acme space:small"]);
});

test("a factory that a repo holds itself has that repo in its tag in the Space tile, is named as the repo's to space-set.ts, and with one of that name in two repos, the look is under the first", async () => {
  const it = await tile();
  it.see();
  const held = ["api", "web"].map((repo) => ({ name: "small", whose: "repo", repo, folder: `/${repo}/small`, used: false }));
  await it.answer(says({ space: { ...ACME.space, factories: [...held, { name: "default", whose: "hive", folder: "/hive/factories/default", used: true }] } }));
  const row = (i: number) => drawn(it.see().ids.get(`space-factory-${i}`)).texts.map(({ text }) => text);
  const rows = [["small", "the repo api's", "Use"], ["small", "the repo web's", "Use"]];
  assert.deepEqual([row(0), row(1)], rows);
  for (const i of [0, 1]) {
    it.see().ids.get(`space-factory-${i}-use`).click({}, context());
    assert.deepEqual([row(0), row(1)], [[...rows[0]!, "Looking…", "Cancel"], rows[1]]);
    assert.deepEqual(world.asked.at(-1)[1], [SETS, "look", "factory", "acme", "repo:small"]);
    world.reads.pop()(change("repo:small"));
    await new Promise(setImmediate);
    assert.deepEqual([row(0), row(1)], [[...rows[0]!, "- factory: default", "+ factory: repo:small", "Apply", "Cancel"], rows[1]]);
    it.see().ids.get("space-look-close").click({}, context());
  }
});

test("Cancel closes the look in the Space tile with nothing written, also before its lines are there, and a late answer doesn't open it again", async () => {
  const it = await choosing();
  await it.lookAtDocs();
  it.click("look-close");
  assert.deepEqual(it.row(1), DOCS);
  it.click("factory-1-use");
  it.click("look-close");
  await it.endLast(change("hive:docs"));
  assert.deepEqual(it.row(1), DOCS);
  assert.ok(it.sets().every((args: string) => args.startsWith("look ")), "nothing was applied");
});

test("opening another look in the Space tile closes the first, whose late answer is dropped", async () => {
  const it = await choosing();
  await it.lookAtDocs();
  const stale = it.see().ids.get("space-look-apply");
  it.click("factory-2-use");
  assert.deepEqual([it.row(1), it.row(2)], [DOCS, [...SMALL, "Looking…", "Cancel"]]);
  stale.click({}, context());
  assert.equal(it.sets().length, 2, "Apply as it was drawn before does nothing");
  it.click("factory-1-use");
  await it.answer(change("space:small"));
  assert.deepEqual([it.row(1), it.row(2)], [[...DOCS, "Looking…", "Cancel"], SMALL]);
  await it.answer(change("hive:docs"));
  assert.deepEqual(it.row(1), [...DOCS, ...LINES, "Apply", "Cancel"]);
});

test("a look at a factory closes one at a repo in the Space tile and the other way round, also before it has its lines, but waits for one at a repo that is being read", async () => {
  const it = await choosing();
  const under = (id: string) => it.see().ids.has(`space-${id}`);
  const removed = ["repos/web → /code/web, removed", ONLY_LINK, "Apply", "Cancel"];
  const look = () => drawn(it.see().ids.get("space-look")).texts.map(({ text }) => text);
  await it.lookAtDocs();
  it.click("repo-0-remove");
  assert.deepEqual([it.row(1), under("look")], [DOCS, false]);
  assert.ok(!("click" in it.see().ids.get("space-factory-1-use")), "it waits for repo.ts");
  await it.endLast(says(GOES));
  assert.deepEqual(look(), removed);

  it.click("factory-1-use");
  assert.deepEqual([it.row(1), look()], [[...DOCS, "Looking…", "Cancel"], ["Looking…", "Cancel"]]);
  it.click("repo-0-remove");
  assert.deepEqual([it.row(1), under("look")], [DOCS, false]);
  await it.answer(change("hive:docs")); // The look at docs was started first.
  assert.deepEqual([it.row(1), under("look")], [DOCS, false], "its late answer is dropped");
  await it.answer(says(GOES));
  assert.deepEqual([it.row(1), look()], [DOCS, removed]);

  it.view.box.set_value("/code/web");
  await it.lookAtDocs();
  it.click("add");
  await it.endLast(says(WOULD));
  assert.deepEqual([it.row(1), look()], [DOCS, [...LOOK_SAYS, "Apply", "Cancel"]]);
  it.click("look-apply");
  assert.ok(!("click" in it.see().ids.get("space-factory-1-use")), "it waits for the change");
});

test("why a factory can't be used shows under its row, and under all of them once that row is gone", async () => {
  const it = await choosing();
  it.click("factory-1-use");
  await it.endLast(says({ refused: NO_DOCS }));
  assert.deepEqual(it.row(1), [...DOCS, NO_DOCS, NOTHING, "Close"]);
  it.tick();
  await it.endLast(says({ space: { ...ACME.space, factories: [{ name: "default", whose: "hive", used: true }] } }));
  const section = () => drawn(it.see().ids.get("space-factories")).texts.map(({ text }) => text);
  const rows = ["Factory", "hive's factory default", "●", "default", "hive's", "in use"];
  assert.deepEqual(section(), [...rows, NO_DOCS, NOTHING, "Close"]);
  it.click("look-close");
  assert.deepEqual(section(), rows);
});

/** ACME with four factories, of which those in rows 1 to 3 are the space's own, and the one in row 1 is in use. Those in `late` are behind. */
const withOwn = (...late: string[]) => says({ space: { ...ACME.space, uses: "the space acme's factory ours", factories: [
  { name: "default", whose: "hive", folder: "/hive/factories/default", used: false },
  ...["ours", "forapi", "broken"].map((name) => ({ name, whose: "space", folder: `/space/factories/${name}`, used: name === "ours", ...(name === "broken" ? { problems: ["steps: has none"] } : {}), ...(late.includes(name) ? { behind: true } : {}) })),
] } });
const [OLD, NEW] = ["a".repeat(40), "b".repeat(40)];
/** What space-set.ts prints of an update that moves two import files of one repo, and one of another. */
const updates = (written = false) => says({ space: "acme", folder: "/spaces/acme", written, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [] }, untouched: [], imports: [
  ["ours", "acme/parts"], ["forapi", "acme/parts"], ["forapi", "acme/more"],
].map(([name, repo], i) => ({ file: `factories/${name}/imports/${i}.yaml`, repo, from: OLD, to: NEW, removed: [`source: ${repo}@${OLD}`], added: [`source: ${repo}@${NEW}`, "automations: { include: [audit] }"], differs: true })) });
const UPDATE_LINES = [["ours", "acme/parts"], ["forapi", "acme/parts"], ["forapi", "acme/more"]].flatMap(([name, repo], i) => [`factories/${name}/imports/${i}.yaml:`, `- source: ${repo}@${OLD}`, `+ source: ${repo}@${NEW}`, "+ automations: { include: [audit] }"]);
const OURS = ["●", "ours", "the space's", "in use"];

/** The tile with those factories, of which `late` are behind. */
async function updating(...late: string[]) {
  const it = await choosing();
  it.tick();
  await it.endLast(withOwn(...late));
  return it;
}

test("a factory that is behind says so in the Space tile and has Update, beside Use when it isn't in use, also when it can't be used, and no other row has either", async () => {
  const it = await updating("ours", "forapi", "broken");
  const rows = () => [0, 1, 2, 3].map((i) => it.row(i));
  const problem = "- steps: has none";
  assert.deepEqual(rows(), [["default", "hive's", "Use"], [...OURS, "behind", "Update"], ["forapi", "the space's", "behind", "Update", "Use"], ["broken", "the space's", "can't be used", "behind", "Update", problem]]);
  const word = it.see().ids.get("space-factory-1-behind");
  assert.deepEqual([word.color, word.tip], ["ansi3", "A shared repo that it imports had another newest commit when hive last asked GitHub"]);
  it.tick();
  await it.endLast(withOwn());
  assert.deepEqual(rows(), [["default", "hive's", "Use"], OURS, ["forapi", "the space's", "Use"], ["broken", "the space's", "can't be used", problem]]);
});

test("Update in the Space tile shows the lines of each import file under the row, Apply moves them to the commits that were shown, and the tile then reads the space again at once", async () => {
  const it = await updating("ours");
  const late = [...OURS, "behind", "Update"];
  const reads = it.reads();
  it.click("factory-1-update");
  assert.deepEqual(it.row(1), [...late, "Looking…", "Cancel"]);
  await it.endLast(updates());
  assert.deepEqual(it.row(1), [...late, ...UPDATE_LINES, "Apply", "Cancel"]);
  assert.ok(!it.texts().slice(it.texts().indexOf("Repos")).includes("Apply"), "the look is only under the row");
  assert.deepEqual(it.sets(), ["look update acme"]);

  it.click("look-apply");
  assert.deepEqual(it.row(1), [...late, ...UPDATE_LINES, "Applying…", "Cancel"]);
  assert.ok(!("click" in it.see().ids.get("space-factory-1-update")), "it waits for the change");
  assert.deepEqual(it.sets(), ["look update acme", `apply update acme ${JSON.stringify(JSON.parse(updates().stdout).imports)}`]);
  await it.endLast(updates(true));
  assert.equal(it.reads(), reads + 1, "it reads at once");
  await it.endLast(withOwn());
  assert.deepEqual(it.row(1), [...OURS, KEEP]);
});

test("a look of Update in the Space tile can be cancelled or replaced before it has its lines, and its late answer is dropped", async () => {
  const it = await updating("ours");
  const late = [...OURS, "behind", "Update"];
  it.click("factory-1-update");
  it.click("look-close");
  await it.endLast(updates());
  assert.deepEqual(it.row(1), late);
  it.click("factory-1-update");
  it.click("factory-0-use");
  assert.deepEqual([it.row(0), it.row(1)], [["default", "hive's", "Use", "Looking…", "Cancel"], late]);
  await it.answer(updates());
  assert.deepEqual(it.row(1), late);
});

test("why hive refuses an update shows in red under the row in the Space tile, and under all of them once that row is gone", async () => {
  const it = await updating("ours");
  const why = "The space acme can't be updated, since GitHub couldn't be asked";
  it.click("factory-1-update");
  await it.endLast(says({ refused: why }));
  assert.deepEqual(it.row(1), [...OURS, "behind", "Update", why, NOTHING, "Close"]);
  assert.deepEqual(it.red(1), [why]);
  it.tick();
  await it.endLast(using("default"));
  assert.deepEqual(textsOf(it, "factories").slice(-3), [why, NOTHING, "Close"]);
  assert.equal(it.texts().filter((text: string) => text === why).length, 1, "it isn't under the repos too");
});

test("an update that was written only in part says why in red in the Space tile, and not that nothing was changed", async () => {
  const it = await updating("ours");
  it.click("factory-1-update");
  await it.endLast(updates());
  it.click("look-apply");
  const problem = "The space acme can't be updated, since hive can't write its import files";
  await it.endLast(says({ problem }));
  await it.endLast(withOwn("ours"));
  assert.deepEqual([it.row(1), it.red(1)], [[...OURS, "behind", "Update", problem, "Close"], [problem]]);
});

const KEEP_COPY = "Cards under way keep their copy.";
const SAVE_AGAIN = "Cards under way keep their copy. New worktrees get no copy until the design is saved again.";
const SYSTEM_ROW = ["system", "Set", "Saved 2026-12-19 16:46 UTC", "Remove"];
const PROTOTYPES_ROW = ["prototypes", "Set", "Not saved", "Remove"];
/** What space-set.ts prints of a design's `link` that goes. */
const goes = (kind: string, link: string, written = false) => says({ space: "acme", folder: "/spaces/acme", written, hiveYaml: { removed: [`  ${kind}: ${link}`], added: [] }, links: { made: [], removed: [] }, untouched: [] });
/** What the tile says in what has that id. */
const textsOf = (it: { see: () => any }, id: string): string[] => drawn(it.see().ids.get(`space-${id}`)).texts.map(({ text }) => text);

test("Remove on a design in the Space tile shows the line that would go under the row, Apply takes the link out and reads the space again at once, and the row then says that cards keep their copy until the tile is left", async () => {
  const it = await choosing();
  const rows = () => [textsOf(it, "design-system"), textsOf(it, "design-prototypes")];
  const repos = textsOf(it, "repos");
  it.click("design-system-remove");
  assert.deepEqual(rows(), [[...SYSTEM_ROW, "Looking…", "Cancel"], PROTOTYPES_ROW]);
  assert.deepEqual(textsOf(it, "repos"), repos);
  await it.endLast(goes("system", LINK));
  const look = [`-   system: ${LINK}`, "Apply", "Cancel"];
  assert.deepEqual(rows(), [[...SYSTEM_ROW, ...look], PROTOTYPES_ROW]);
  assert.deepEqual(textsOf(it, "repos"), repos, "the look is only under its own row");
  assert.deepEqual(it.sets(), ["look design acme system remove"]);

  it.click("look-apply");
  assert.deepEqual(rows()[0], [...SYSTEM_ROW, look[0], "Applying…", "Cancel"]);
  assert.deepEqual(it.sets(), ["look design acme system remove", "apply design acme system remove"]);
  assert.equal(it.reads(), 1);
  await it.endLast(goes("system", LINK, true));
  assert.equal(it.reads(), 2, "it reads at once");
  const without = says({ space: { ...ACME.space, designs: [{ kind: "system" }, ACME.space.designs[1]] } });
  await it.endLast(without);
  const gone = ["system", "Set", "None named", KEEP_COPY];
  assert.deepEqual(rows(), [gone, PROTOTYPES_ROW]);
  assert.deepEqual(boxes(it.view), ["", EARLIER]);
  assert.deepEqual(textsOf(it, "repos"), repos, "with no line on the watch");
  it.tick();
  await it.endLast(without);
  assert.deepEqual(rows(), [gone, PROTOTYPES_ROW], "another read leaves the line");

  it.click("design-prototypes-remove");
  await it.endLast(goes("prototypes", EARLIER));
  assert.deepEqual(rows()[0], gone, "another look leaves the line");
  it.click("look-apply");
  await it.endLast(goes("prototypes", EARLIER, true));
  await it.endLast(says({ space: { ...ACME.space, designs: UNNAMED } }));
  assert.deepEqual(rows(), [gone, ["prototypes", "Set", "None named", KEEP_COPY]]);

  showView("overview");
  it.see();
  showView("settings");
  assert.deepEqual(rows(), [["system", "Set", "None named"], ["prototypes", "Set", "None named"]]);
});

/** What space-set.ts prints of a system design whose link goes from `from`, if any, to `to`. */
const moves = (from: string | null, to: string, written = false) => says({ space: "acme", folder: "/spaces/acme", written, hiveYaml: { removed: from === null ? [] : [`  system: ${from}`], added: [`  system: ${to}`] }, links: { made: [], removed: [] }, untouched: [] });
/** The space ACME with `link` as its system design, never saved, or with none. */
const withSystem = (link?: string) => says({ space: { ...ACME.space, designs: [{ kind: "system", link }, ACME.space.designs[1]] } });

test("Set on a design in the Space tile shows the lines that would go and come under the row, Apply sets the link that was looked at, and the row then says that the design has to be saved again until the tile is left", async () => {
  const it = await choosing();
  const rows = () => [textsOf(it, "design-system"), textsOf(it, "design-prototypes")];
  const box = it.view.linkBoxes.system;
  const repos = textsOf(it, "repos");
  box.set_value(` ${MOVED} `);
  const { ids: before } = it.see(); // As drawn while Set took a click.
  box.set_value("  ");
  before.get("space-design-system-set").click({}, context());
  assert.deepEqual(it.sets(), [], "it goes by what is in the box at the click");
  box.set_value(` ${MOVED} `);
  it.click("design-system-set");
  assert.deepEqual(rows(), [[...SYSTEM_ROW, "Looking…", "Cancel"], PROTOTYPES_ROW]);
  await it.endLast(moves(LINK, MOVED));
  const look = [`-   system: ${LINK}`, `+   system: ${MOVED}`];
  assert.deepEqual(rows(), [[...SYSTEM_ROW, ...look, "Apply", "Cancel"], PROTOTYPES_ROW]);
  assert.deepEqual(textsOf(it, "repos"), repos, "the look is only under its own row");
  assert.deepEqual(it.sets(), [`look design acme system set ${MOVED}`]);

  box.set_value(EARLIER);
  it.click("look-apply");
  assert.deepEqual(rows()[0], [...SYSTEM_ROW, ...look, "Applying…", "Cancel"]);
  assert.deepEqual(it.sets().slice(1), [`apply design acme system set ${MOVED}`], "what was looked at, and not what is in the box by then");
  await it.endLast(moves(LINK, MOVED, true));
  assert.equal(it.reads(), 2, "it reads at once");
  await it.endLast(withSystem(MOVED));
  const set = ["system", "Set", "Not saved", "Remove", SAVE_AGAIN];
  assert.deepEqual(rows(), [set, PROTOTYPES_ROW]);
  assert.equal(box.value(), EARLIER, "what was typed meanwhile stays");
  it.tick();
  await it.endLast(withSystem(MOVED));
  assert.deepEqual(rows(), [set, PROTOTYPES_ROW], "another read leaves the line");

  it.click("design-system-remove");
  await it.endLast(goes("system", MOVED));
  it.click("look-apply");
  await it.endLast(goes("system", MOVED, true));
  await it.endLast(withSystem());
  assert.deepEqual(rows()[0], ["system", "Set", "None named", KEEP_COPY], "the line is of the last change");

  box.set_value(` ${MOVED} `);
  it.click("design-system-set");
  await it.endLast(moves(null, MOVED));
  it.click("look-apply");
  await it.endLast(moves(null, MOVED, true));
  await it.endLast(withSystem(MOVED));
  assert.deepEqual(rows(), [set, PROTOTYPES_ROW]);
  assert.equal(box.value(), MOVED, "with no blanks around it");
  assert.ok(!("click" in it.see().ids.get("space-design-system-set")), "that link is set now");
  it.tick();
  await it.endLast(withSystem(LINK));
  assert.equal(box.value(), LINK, "a later change elsewhere still gets there");

  showView("overview");
  it.see();
  showView("settings");
  assert.deepEqual(rows()[0], ["system", "Set", "Not saved", "Remove"]);
});

/** Each row is how space-set.ts ends when it doesn't set a link, what the row then says after the lines of the row itself for a look, and what it says for a change. */
const NOT_SET: [what: string, ends: object, look: string[], apply: string[]][] = [
  ["hive refuses it", says({ refused: "The system design of the space acme can't be set" }), ["The system design of the space acme can't be set", NOTHING, "Close"], ["The system design of the space acme can't be set", NOTHING, "Close"]],
  ["space-set.ts fails", { code: 137, stdout: "", stderr: "" }, ["node ended with 137", NOTHING, "Close"], ["node ended with 137", "Close"]],
];
for (const [what, ends, look, apply] of NOT_SET) {
  test(`when ${what}, the Space tile says why a design's link isn't set, and its box keeps what was typed, also over the read after Apply`, async () => {
    const it = await choosing();
    it.view.linkBoxes.system.set_value(MOVED);
    it.click("design-system-set");
    await it.endLast(ends);
    assert.deepEqual([textsOf(it, "design-system"), boxes(it.view)], [[...SYSTEM_ROW, ...look], [MOVED, EARLIER]]);

    it.click("design-system-set");
    await it.endLast(moves(LINK, MOVED));
    it.click("look-apply");
    await it.endLast(ends);
    assert.equal(it.reads(), 2, "it reads the space again");
    await it.endLast(says(ACME));
    assert.deepEqual([textsOf(it, "design-system"), boxes(it.view)], [[...SYSTEM_ROW, ...apply], [MOVED, EARLIER]]);
  });
}

test("a look at a design closes one at a factory in the Space tile and the other way round, also before it has its lines", async () => {
  const it = await choosing();
  await it.lookAtDocs();
  it.click("design-system-remove");
  assert.deepEqual([it.row(1), textsOf(it, "design-system")], [DOCS, [...SYSTEM_ROW, "Looking…", "Cancel"]]);
  it.click("factory-1-use");
  assert.deepEqual([it.row(1), textsOf(it, "design-system")], [[...DOCS, "Looking…", "Cancel"], SYSTEM_ROW]);
  await it.answer(goes("system", LINK));
  assert.deepEqual([it.row(1), textsOf(it, "design-system")], [[...DOCS, "Looking…", "Cancel"], SYSTEM_ROW], "its late answer is dropped");
});

test("why a design's link can't be taken out shows in red under its row, and under the section once the rows are gone", async () => {
  const it = await choosing();
  const why = "The space acme names no system design, so nothing was written.";
  it.click("design-system-remove");
  await it.endLast(says({ refused: why }));
  assert.deepEqual(textsOf(it, "design-system"), [...SYSTEM_ROW, why, NOTHING, "Close"]);
  assert.deepEqual(drawn(it.see().ids.get("space-design-system")).texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), [why]);
  it.tick();
  const { designs: _, ...space } = ACME.space;
  await it.endLast(says({ space: { ...space, designsProblem: "hive.yaml can't be used" } }));
  assert.deepEqual(textsOf(it, "designs"), ["Designs", "hive.yaml can't be used", why, NOTHING, "Close"]);
  it.click("look-close");
  assert.deepEqual(textsOf(it, "designs"), ["Designs", "hive.yaml can't be used"]);
});

test("while a change is applied in the Space tile, no button of the factories, the repos and the designs takes a click, also not as it was drawn before, and the square blinks", async () => {
  const it = await choosing();
  it.view.linkBoxes.system.set_value(MOVED);
  await it.lookAtDocs();
  const { ids: before } = it.see();
  it.click("look-apply");
  const { ids } = it.see();
  const buttons = ["factory-1-use", "factory-2-use", "look-apply", "look-close", "add", "repo-0-remove", "design-system-set", "design-system-remove"].map((id) => `space-${id}`);
  assert.deepEqual(buttons.filter((id) => "click" in ids.get(id)), []);
  assert.deepEqual(buttons.map((id) => ("alpha" in ids.get(id) ? ids.get(id).alpha : 1)), [0.45, 0.45, 1, 0.45, 0.45, 0.45, 0.45, 0.45], "the others wait");
  it.view.box.set_value("/code/web");
  const asked = world.asked.length;
  for (const id of buttons) before.get(id).click({}, context());
  assert.equal(world.asked.length, asked);
  assert.deepEqual(it.row(1), [...DOCS, ...LINES, "Applying…", "Cancel"]);

  const blink = () => {
    const cx = context();
    it.start.timers[1]!.tick(cx);
    return cx.notified;
  };
  assert.equal(blink(), 1);
  world.visible = false;
  assert.equal(blink(), 0);
  world.visible = true;
  for (const view of ELSEWHERE) {
    showView(view);
    assert.equal(blink(), 0, view);
    showView("settings");
    assert.equal(blink(), 1, `back from ${view}`);
  }
  await it.endLast(change("hive:docs", true));
  assert.equal(blink(), 0);
});

/** Each row is how space-set.ts ends, what the row then says in red, and what it says after that at Apply. A look always says there that nothing was changed. */
const FAILS_TO_SET: [what: string, ends: object, why: string, apply: string[]][] = [
  ["hive refuses it", says({ refused: NO_DOCS }), NO_DOCS, [NOTHING]],
  ["space-set.ts fails", { code: 1, stdout: "", stderr: "node:fs:1\n\nError: no such file\n    at open" }, "no such file", []],
  ["space-set.ts is ended", { code: 137, stdout: "", stderr: "" }, "node ended with 137", []],
  ["node can't be started", Promise.reject(new Error("No such program: node")), "No such program: node", []],
];
for (const [what, ends, why, apply] of FAILS_TO_SET) {
  if (ends instanceof Promise) ends.catch(() => {}); // It is only awaited once its test runs.
  test(`when ${what}, the Space tile says why in red under the row, with Close, and that nothing was changed where that is known`, async () => {
    const it = await choosing();
    it.click("factory-1-use");
    await it.endLast(ends);
    assert.deepEqual([it.row(1), it.red(1)], [[...DOCS, why, NOTHING, "Close"], [why]]);
    it.click("look-close");
    assert.deepEqual(it.row(1), DOCS);

    await it.lookAtDocs();
    it.click("look-apply");
    await it.endLast(ends);
    assert.equal(it.reads(), 2, "it reads the space again");
    await it.endLast(using("default"));
    assert.deepEqual([it.row(1), it.red(1)], [[...DOCS, why, ...apply, "Close"], [why]]);
    it.click("look-close");
    assert.deepEqual(it.row(1), DOCS);
  });
}

test("a read of the space that began before the change was made is dropped", async () => {
  const it = await choosing();
  await it.lookAtDocs();
  it.click("look-apply");
  it.tick();
  assert.equal(it.reads(), 2);
  await it.answer(change("hive:docs", true)); // Apply was started first.
  assert.equal(it.reads(), 3, "it doesn't wait for the read that goes on");
  await it.answer(using("default"));
  await it.answer(using("docs"));
  assert.deepEqual(it.row(1), ["●", "docs", "hive's", "in use", KEEP]);

  it.click("factory-2-use");
  await it.endLast(change("space:small"));
  assert.deepEqual(it.row(1).at(-1), KEEP, "another look leaves the line");
});

/** Each row is how you leave the tile and come back to it. */
const AWAY: [what: string, leave: () => void, back: () => void][] = [
  ["Settings was left", () => showView("overview"), () => showView("settings")],
  ["you went to another Herdr space", () => ((world.spaces = [herdrSpace("s2")]), (world.kept = told("s2", "Space/shop"))), () => ((world.spaces = [herdrSpace("s1")]), (world.kept = told("s1", "Space/acme")))],
  ["you chose ALL", () => chooseAll(), () => endAll()],
];
for (const [what, leave, back] of AWAY) {
  test(`once ${what}, the Space tile has forgotten the look, its late answer and the line after a change`, async () => {
    const it = await choosing();
    /** Leaves with what `during` ends meanwhile, and comes back, with each read of the space answered. */
    const away = async (during = async () => {}) => {
      leave();
      it.see();
      await during();
      back();
      it.see();
      while (world.reads.length > 0) await it.answer(using("default"));
    };
    await it.lookAtDocs();
    await away();
    assert.deepEqual(it.row(1), DOCS);

    it.click("factory-1-use");
    await away(() => it.answer(change("hive:docs")));
    assert.deepEqual(it.row(1), DOCS);

    await it.lookAtDocs();
    it.click("look-apply");
    await it.answer(change("hive:docs", true));
    while (world.reads.length > 0) await it.answer(using("default"));
    assert.deepEqual(it.row(1), [...DOCS, KEEP]);
    await away();
    assert.deepEqual(it.row(1), DOCS);

    await it.lookAtDocs();
    it.click("look-apply");
    await away(async () => {
      assert.ok(!it.see().ids.has("space-look"), "the look is closed, also while its change is made");
      await it.answer(says({ refused: NO_DOCS }));
    });
    assert.deepEqual(it.row(1), DOCS, "a change that ended meanwhile says nothing");
    assert.equal(it.sets().at(-1), "apply factory acme hive:docs", "in the space that was looked at");
  });
}

/** Checks that the whole tile has only its title and the line that says to choose a space, with nothing to click or to type in. */
function saysToChoose(whole: any): void {
  const { texts, ids } = drawn(whole.draw(THEME, false, 300, 600, context()));
  assert.deepEqual([texts.map(({ text }) => text), [...ids.keys()].filter((id) => typeof id === "string")], [["Space", "Choose a space in the selector to see its settings."], ["tile", "space"]]);
  assert.ok([...ids.values()].every((element) => !("click" in element) && !("box" in element)));
}

test("with ALL chosen, the Space tile has only its title and the line that says to choose a space, and reads and changes nothing, until a space is chosen", async () => {
  const it = await choosing();
  const before = it.texts();
  it.view.box.set_value("~/code/web");
  await it.lookAtDocs();
  const { ids } = it.see(); // As drawn before ALL was chosen.
  const asked = world.asked.length;
  chooseAll();
  for (const id of ["look-apply", "factory-2-use", "add"]) ids.get(`space-${id}`).click({}, context());
  saysToChoose(it.whole);
  it.tick();
  saysToChoose(it.whole);
  assert.equal(world.asked.length, asked);

  endAll();
  assert.deepEqual(it.texts(), before);
  assert.deepEqual(world.asked.slice(asked), [["node", [SCRIPT, "acme", "/code/s1"]]], "it is read at once");
  await it.answer(using("default"));

  await it.lookAtDocs();
  it.click("look-apply");
  const applied = world.asked.length;
  chooseAll();
  saysToChoose(it.whole);
  const cx = context();
  it.start.timers[1]!.tick(cx);
  assert.equal(cx.notified, 0, "no square blinks where none shows");
  await it.answer(change("hive:docs", true));
  it.tick();
  saysToChoose(it.whole);
  assert.equal(world.asked.length, applied, "the read after the change waits");
  endAll();
  it.see();
  assert.equal(world.asked.length, applied + 1);
  await it.answer(using("docs"));
  assert.deepEqual(it.row(1), ["●", "docs", "hive's", "in use"]);

  chooseAll();
  saysToChoose(it.whole);
  world.spaces = [herdrSpace("s2")];
  Object.assign(world.kept, told("s2", "Space/shop"));
  assert.deepEqual(it.texts(), ["Looking…"]);
  assert.deepEqual(world.asked.at(-1), ["node", [SCRIPT, "shop", "/code/s2"]]);
});

test("the Space tile reads nothing when Herdr loads the panel with ALL chosen", async () => {
  const it = await tile({ kept: { ...told("s1", "Space/acme"), "hive-all-spaces": { space: "s1", choice: 1 } } });
  saysToChoose(it.whole);
  it.tick();
  saysToChoose(it.whole);
  assert.deepEqual(world.asked, []);
  endAll();
  it.see();
  assert.equal(world.asked.length, 1);
});

const FIRST_NEW ="I want to make a new hive space.";
/** Each row is a button, its id, what was read, the folder that its chat starts in, and the chat's first message, if any. */
const BUTTONS: [button: string, id: string, said: object, folder: string, first: string][] = [
  ["Change…", "space-change", ACME, "/spaces/acme", ""],
  ["Fix in chat", "space-fix", BROKEN, "/spaces/acme", `Look into what hive finds wrong with this space: ${REASON}`],
  ["New space…", "space-new-space", { space: null }, "/code/s1", FIRST_NEW],
];
for (const [button, id, said, folder, first] of BUTTONS) {
  test(`a click on ${button} in the Space tile starts a chat in ${folder} and leaves Settings showing, and one that can't start says why in red`, async () => {
    const { see, answer } = await tile({ hcEnds: { code: 1, stdout: "", stderr: "no room\n" } });
    see();
    await answer(says(said));
    const press = async () => {
      showView("settings");
      world.runs = [];
      const { ids } = see();
      while (world.reads.length > 0) await answer(says(said)); // The read as Settings came to show again.
      ids.get(id).click({}, context());
      assert.deepEqual(world.runs, [], "Chat is beside it");
      ids.get(id).click({}, context()); // While the first one starts, so it starts no other.
      await answer({ code: 1, stdout: "", stderr: "" }); // What the chat is told of the space.
      await answer({ code: 0, stdout: "null\n", stderr: "" }); // The folder of the account that it runs on, which is claude's own.
      await new Promise(setImmediate);
      assert.deepEqual(world.runs, [], "nor is another view asked for once the chat has started or failed");
    };
    await press();
    assert.equal(world.hcs.length, 1);
    assert.deepEqual(see().texts.at(-1), { text: "Couldn't start a chat: no room", color: "ansi1" });

    world.hcEnds = null;
    await press();
    assert.equal(world.hcs.length, 2);
    const [args] = world.hcs[1];
    assert.deepEqual(args.slice(4, 8), ["--cwd", folder, "--label", "hive.chat=/code/s1"], "in the Chat section of the Herdr space you are in");
    assert.deepEqual(args.slice(-3), [folder, first, ""], "the folder that it comes back in after a restart, its first message, and no account's folder");
    assert.ok(!see().texts.some(({ text }) => text.startsWith("Couldn't start a chat")));
    assert.deepEqual(world.written, [], "the tile writes nothing");
  });
}

/** What each of those buttons says when pointed at, while a click on it starts a chat. */
const TIPS: Record<string, string> = {
  "space-change": "Claude Code in this space's folder, to change it with hive space",
  "space-fix": "Claude Code in this space's folder, told what hive finds wrong with it, to fix it with hive space",
  "space-new-space": "Claude Code in this Herdr space's folder, to make a hive space for its repo with hive space new",
};
/** Each row is why no chat can start, which Herdr spaces there are then, the Herdr space that main.js looked at, and what a button says when pointed at. */
const NO_CHAT: [what: string, spaces: object[], looked: string | null, tip: string][] = [
  ["with no Herdr space open", [herdrSpace("s1", { active: false })], null, "Open a space to chat in it."],
  ["once the Herdr space is on another computer", [herdrSpace("s1", { machine: "you@mini-1" })], "s1", "Chats run only on this computer, and this space is on another one."],
];
for (const [button, id, said] of BUTTONS) {
  for (const [what, spaces, looked, tip] of NO_CHAT) {
    test(`${button} in the Space tile is dimmed ${what}, says why when pointed at, and a click on it starts nothing and stays in Settings`, async () => {
      const { see, answer } = await tile(looked === null ? { spaces, kept: { "hive-seen": { space: null, label: "Space/acme", cards: [] } } } : {});
      see();
      await answer(says(said));
      if (looked !== null) {
        const { tip, color } = see().ids.get(id);
        assert.deepEqual([tip, color], [TIPS[id], "foreground"], "before that, a click starts a chat");
      }
      world.spaces = spaces;
      const shown = see().ids.get(id);
      assert.deepEqual([shown.tip, shown.color, "click" in shown, "pointer" in shown], [tip, "dim", false, false]);
      assert.deepEqual([world.hcs, world.runs, world.asked.length], [[], [], 1]);
    });
  }
}

/** What repo.ts prints when it is given `args`. */
const added = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/repo.ts"), ...args], { encoding: "utf8" }));
/** Each link in the repos/ of `space`, with where it leads. */
const linksIn = (space: string) => Object.fromEntries(readdirSync(path.join(space, "repos")).sort().map((name) => [name, readlinkSync(path.join(space, "repos", name))]));

for (const inHome of [false, true]) {
  test(`repo.ts says what adding a repo would change and makes no link, and with --apply makes it beside the others, for a folder given ${inHome ? "from ~" : "whole"}`, (t) => {
    const had = clonedRepo(t, { space: false }).checkout;
    const space = inSpace(t, had);
    let main = clonedRepo(t, { space: false }).checkout;
    if (inHome) {
      const from = main;
      main = path.join(realpathSync(homedir()), "zebra");
      renameSync(from, main);
      t.after(() => rmSync(main, { recursive: true }));
    }
    const [name, other] = [path.basename(main), path.basename(path.dirname(had))];
    const change = (written: boolean) => ({
      space: "acme",
      folder: space,
      written,
      hiveYaml: { removed: [], added: [] },
      links: { made: [{ link: `repos/${name}`, to: main }], removed: [] },
      untouched: [`The space acme now has several repos, so each of its issues needs the label of its repo to start: Repo/${other} for ${had}, Repo/${name} for ${main}`],
      repoLabels: [`Repo/${other}`, `Repo/${name}`],
    });
    const given = inHome ? "~/zebra" : main;
    assert.deepEqual(added("acme", given), change(false));
    assert.deepEqual(linksIn(space), { [other]: had });
    assert.deepEqual(added("acme", given, "--apply"), change(true));
    assert.deepEqual(linksIn(space), { [other]: had, [name]: main });
  });
}

test("repo.ts --remove says what taking a repo out would change and removes nothing, and with --apply removes only that link", (t) => {
  const [kept, goes] = [clonedRepo(t, { space: false }).checkout, clonedRepo(t, { space: false }).checkout];
  const space = inSpace(t, kept);
  symlinkSync(goes, path.join(space, "repos/web"));
  const name = path.basename(path.dirname(kept));
  const change = (written: boolean) => ({ space: "acme", folder: space, written, hiveYaml: { removed: [], added: [] }, links: { made: [], removed: [{ link: "repos/web", to: goes }] }, untouched: [] });
  assert.deepEqual(added("acme", "--remove", "web"), change(false));
  assert.deepEqual(linksIn(space), { [name]: kept, web: goes });
  assert.deepEqual(added("acme", "--remove", "web", "--apply"), change(true));
  assert.deepEqual(linksIn(space), { [name]: kept });
  assert.ok(existsSync(path.join(goes, ".git")), "the repo itself stays");
});

const TAKES = "Give a space and the main folder of a repo to add, or --remove and the name of a repo to take out, and then --apply to make that change, or nothing to see what it would change.";
/** How hive ends its reason for a name that is no link in the repos of acme, which has the repo `had`. */
const noLink = (name: string) => (had: string) => `since "${name}" is the name of no link in its repos.\nThe links in it:\n  repos/${path.basename(path.dirname(had))} → ${had}`;
/** Each row is what repo.ts is given that it refuses, from the repo that the space acme has and one that it hasn't, and how the reason that it gives ends. */
const REFUSED: [what: string, args: (t: TestContext, had: string, other: string) => string[], why: string | ((had: string, other: string) => string)][] = [
  ["a folder that isn't there, with a control character in its name", (_, had) => ["acme", `${had}/go\u001bne`, "--apply"], (had) => `since ${had}/go␛ne, which hive space repo names, isn't there.`],
  ["a folder in no checkout", (_, had) => ["acme", path.dirname(had), "--apply"], (had) => `since ${path.dirname(had)} is in no git checkout, and hive space repo has to name the main folder of a git checkout.`],
  ["the home folder, which is no repo", () => ["acme", "~", "--apply"], () => `since ${homedir()} is in no git checkout, and hive space repo has to name the main folder of a git checkout.`],
  ["a repo that the space has", (_, had) => ["acme", had, "--apply"], (had) => `since the space acme has the repo ${had} already, as repos/${path.basename(path.dirname(had))}`],
  ["a repo that another space has", (t, _, other) => {
    inSpace(t, other, { name: "shop" });
    return ["acme", other, "--apply"];
  }, (_, other) => `since the repo ${other} is in the space shop already, and no card starts in a repo that is in more than one:\n  ${path.join(homedir(), ".hive/spaces/shop")}`],
  ["a repo whose name a link has", (t, _, other) => {
    symlinkSync(clonedRepo(t, { space: false }).checkout, path.join(homedir(), ".hive/spaces/acme/repos/repo"));
    return ["acme", other, "--apply"];
  }, "A repo is named after its folder, so rename one of the two folders."],
  ["a space that isn't there", (_t, _, other) => ["nosuch", other, "--apply"], "hive factories lists the spaces there are."],
  ["an empty folder", () => ["acme", "", "--apply"], "since it names no folder."],
  ["a folder that isn't a whole path", () => ["acme", "code/web", "--apply"], "Give the whole path of the repo's main folder, or one that starts with ~/, and not code/web."],
  ["another user's home folder", () => ["acme", "~you/web", "--apply"], "Give the whole path of the repo's main folder, or one that starts with ~/, and not ~you/web."],
  ["no arguments", () => [], TAKES],
  ["no folder", () => ["acme"], TAKES],
  ["--remove", (_t, _, other) => ["acme", other, "--remove"], TAKES],
  ["a flag that it doesn't know", (_t, _, other) => ["acme", other, "--replace"], TAKES],
  ["one argument too many", (_t, _, other) => ["acme", other, "--apply", other], TAKES],
  ["--remove with no name", () => ["acme", "--remove"], TAKES],
  ["--remove with an empty name", () => ["acme", "--remove", ""], TAKES],
  ["--remove with an empty name and --apply", () => ["acme", "--remove", "", "--apply"], TAKES],
  ["--remove with --apply where the name goes", () => ["acme", "--remove", "--apply"], noLink("--apply")],
  ["--remove with a name that is no link", () => ["acme", "--remove", "nosuch", "--apply"], noLink("nosuch")],
  ["--remove with a flag that it doesn't know", (_, had) => ["acme", "--remove", path.basename(path.dirname(had)), "--all"], TAKES],
  ["--remove with one argument too many", (_, had) => ["acme", "--remove", path.basename(path.dirname(had)), "--apply", "web"], TAKES],
];
for (const [what, args, why] of REFUSED) {
  test(`repo.ts refuses ${what}, says why, and leaves the space's repos as they were`, (t) => {
    const [had, other] = [clonedRepo(t, { space: false }).checkout, clonedRepo(t, { space: false }).checkout];
    const space = inSpace(t, had);
    const given = args(t, had, other);
    const before = linksIn(space);
    const { refused, ...rest } = added(...given);
    const end = typeof why === "string" ? why : why(had, other);
    assert.ok(refused.endsWith(end), `${refused}\ndoesn't end with\n${end}`);
    assert.deepEqual(rest, {});
    assert.deepEqual(linksIn(space), before);
  });
}

for (const flags of [[], ["--apply"]]) {
  test(`repo.ts ${["acme", "<folder>", ...flags].join(" ")} fails on an error that isn't hive's own with its line for the tile, control characters as signs, and makes no link`, (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout);
    const { checkout } = clonedRepo(t, { space: false });
    const main = path.join(path.dirname(checkout), "go\u001bne");
    renameSync(checkout, main);
    const lock = path.join(main, ".git/hive-watch.lock");
    loop(lock); // So whether a watch runs can't be read, and the error quotes the path.
    const before = linksIn(space);
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/repo.ts"), "acme", main, ...flags], { encoding: "utf8" });
    assert.deepEqual({ status, stdout, stderr }, { status: 1, stdout: "", stderr: `Error: ELOOP: too many symbolic links encountered, stat '${lock.replace("\u001b", "␛")}'\n` });
    assert.deepEqual(linksIn(space), before);
  });
}

/** Each row is what is typed in the box, and the folder that Add takes it for, or null when it does nothing. */
const TYPED: [typed: string, folder: string | null][] = [["", null], ["   ", null], ["\t ", null], [" ~/code/web ", "~/code/web"], ["/code/my web", "/code/my web"]];
test("Add takes what is typed without the spaces around it, and nothing when it is blank", async () => {
  fakeHerdr();
  const { folderIn }: any = await import("../../herdr/mods/hive/space.js");
  for (const [typed, folder] of TYPED) assert.equal(folderIn(typed), folder, JSON.stringify(typed));
});

const REPO_SCRIPT = "/home/herdr/mods/hive/repo.ts";
const AGAIN = "A running hive watch of these repos has to be started again.";
const WOULD = { space: "acme", folder: "/spaces/acme", written: false, hiveYaml: { removed: [], added: [] }, links: { made: [{ link: "repos/web", to: "/code/web" }], removed: [] }, untouched: [], repoLabels: ["Repo/api", "Repo/web"] };
const DONE = says({ ...WOULD, written: true });
const LABELS_SAY = "Each Linear issue then needs the label of its repo to start from Todo: Repo/api, Repo/web";
const LOOK_SAYS = ["repos/web → /code/web", LABELS_SAY];
const REFUSES = "The repo of the space acme can't be changed, since /code/web is in no git checkout.";
const WITH_WEB = { space: { ...ACME.space, repos: [...ONE_REPO, { ...ONE_REPO[0], name: "web", main: "/code/web" }] } };

/** What repo.ts says of taking out web, one of the two repos of WITH_WEB, and the lines of its look. */
const GOES = { ...WOULD, links: { made: [], removed: [{ link: "repos/web", to: "/code/web" }] }, repoLabels: undefined };
const ONLY_LINK = "Only the link goes, never the repo itself. Its cards under way go on.";
const GOES_SAYS = ["repos/web → /code/web, removed", ONLY_LINK];

/** The open tile once it has read the space, which is ACME unless `read` is another, with ~/code/web typed in its box. */
async function adding(read: object = says(ACME)) {
  const it = await tile();
  it.see();
  await it.answer(read);
  it.view.box.set_value("~/code/web");
  const section = () => drawn(it.see().ids.get("space-repos"));
  /** What the section Repos says beside its label and the row of api. */
  const under = () => section().texts.map(({ text }) => text).filter((text) => text !== "Repos" && !API_SAYS.includes(text));
  /** Which elements of the section take a click. */
  const clicks = () => [...section().ids].filter(([, element]) => "click" in element).map(([id]) => id);
  const click = (id: string, ids = it.see().ids) => {
    const cx = context();
    ids.get(id).click({}, cx);
    cx.open = false; // The call has returned, as it does before repo.ts ends.
    return cx;
  };
  /** What repo.ts was given, each time. */
  const runs = () => world.asked.filter(([, [script]]: [string, string[]]) => script === REPO_SCRIPT).map(([, [, ...args]]: [string, string[]]) => args);
  return { ...it, under, clicks, click, runs };
}

/** The same with the look open at what adding ~/code/web would change. */
async function opened() {
  const it = await adding();
  it.click("space-add");
  await it.answer(says(WOULD));
  return it;
}

test("Add asks repo.ts what would change, and Apply has it make that change once and reads the space again at once", async () => {
  const it = await adding();
  const { ids: first } = it.see(); // As drawn before the click.
  const looked = it.click("space-add");
  assert.equal(looked.notified, 1, "it is drawn again");
  assert.deepEqual([it.under(), it.clicks()], [["Looking…"], []]);
  it.click("space-add", first);
  assert.deepEqual(it.runs(), [["acme", "~/code/web"]], "one at a time");
  await it.answer(says(WOULD));
  assert.equal(looked.later.notified, 1);
  assert.deepEqual([it.under(), it.clicks()], [["Add", ...LOOK_SAYS, "Apply", "Cancel"], ["space-repo-0-remove", "space-add", "space-look-apply", "space-look-close"]]);
  assert.equal(world.asked.length, 2, "the space isn't read again");

  it.view.box.set_value(" /code/other ");
  const { ids: before } = it.see();
  it.click("space-look-apply");
  assert.deepEqual([it.under(), it.clicks()], [["Add", ...LOOK_SAYS, "Applying…", "Cancel"], []]);
  for (const id of ["space-add", "space-look-apply", "space-look-close"]) it.click(id, before);
  assert.deepEqual(it.under(), ["Add", ...LOOK_SAYS, "Applying…", "Cancel"]);
  assert.deepEqual(it.runs(), [["acme", "~/code/web"], ["acme", "~/code/web", "--apply"]], "what the look was of, and not what is typed by then");
  await it.answer(DONE);
  assert.deepEqual(it.under(), ["Add", AGAIN]);
  assert.equal(it.view.box.value(), " /code/other ", "what was typed meanwhile stays");
  assert.deepEqual(world.asked.at(-1), ["node", [SCRIPT, "acme", "/code/s1"]], "it reads at once");
  await it.answer(says(WITH_WEB));
  const texts = it.texts();
  assert.ok(texts.includes("/code/web") && texts.includes(AGAIN), "the repo has a row, and the line stays");
});

test("the box is empty after a change when nothing else was typed, and Add then does nothing", async () => {
  const it = await opened();
  it.click("space-look-apply");
  await it.answer(DONE);
  assert.equal(it.view.box.value(), "");
  it.click("space-add");
  assert.equal(it.runs().length, 2);
});

test("Cancel closes the look and asks for nothing, and Add closes an open look for its own", async () => {
  const it = await opened();
  const asked = world.asked.length;
  it.click("space-look-close");
  assert.deepEqual(it.under(), ["Add"]);
  assert.equal(world.asked.length, asked);

  it.click("space-add");
  await it.answer(says(WOULD));
  it.view.box.set_value("/code/gone");
  it.click("space-add");
  assert.deepEqual(it.under(), ["Looking…"]);
  await it.answer(says({ refused: REFUSES }));
  assert.deepEqual(it.under(), ["Add", REFUSES, "Nothing was changed.", "Close"]);
});

test("Remove asks repo.ts what would change, under its row, and Apply has it take that repo out once and reads the space again at once", async () => {
  const it = await adding(says(WITH_WEB));
  const { ids: first } = it.see();
  it.click("space-repo-1-remove");
  assert.deepEqual([it.under(), it.clicks()], [["web", "Looking…", "/code/web", "Add"], []]);
  for (const id of ["space-repo-0-remove", "space-repo-1-remove", "space-add"]) it.click(id, first);
  assert.deepEqual(it.runs(), [["acme", "--remove", "web"]], "one at a time");
  await it.answer(says(GOES));
  assert.deepEqual([it.under(), it.clicks()], [["web", "/code/web", ...GOES_SAYS, "Apply", "Cancel", "Add"], ["space-repo-0-remove", "space-repo-1-remove", "space-look-apply", "space-look-close", "space-add"]]);

  const { ids: before } = it.see();
  it.click("space-look-apply");
  const applying = ["web", "/code/web", ...GOES_SAYS, "Applying…", "Cancel", "Add"];
  assert.deepEqual([it.under(), it.clicks()], [applying, []]);
  for (const id of ["space-repo-0-remove", "space-repo-1-remove", "space-look-apply", "space-look-close", "space-add"]) it.click(id, before);
  assert.deepEqual(it.under(), applying);
  assert.deepEqual(it.runs(), [["acme", "--remove", "web"], ["acme", "--remove", "web", "--apply"]]);
  await it.answer(says({ ...GOES, written: true }));
  assert.deepEqual(world.asked.at(-1), ["node", [SCRIPT, "acme", "/code/s1"]], "it reads at once");
  await it.answer(says(ACME));
  assert.deepEqual(it.under(), ["Add", AGAIN], "the row is gone");
  assert.equal(it.view.box.value(), "~/code/web", "the box is for Add alone");
});

test("a name, a folder and a design's link with a control character show its sign in the Space tile, while Remove, Use, Change… and the link's box have the real one", async () => {
  const [name, folder, small, old, link] = ["ac\u001bme", "/spaces/ac\u001bme", "sm\u001ball", "old\u001bx", `${LINK}\u001bx`];
  const it = await adding(says({ space: {
    ...ACME.space, name, shownName: "ac␛me", folder, shownFolder: "/spaces/ac␛me",
    factories: [{ name: small, shownName: "sm␛all", whose: "space", folder: `${folder}/factories/${small}`, used: false }],
    repos: [{ ...ONE_REPO[0], name: old, shownName: "old␛x" }],
    designs: [{ kind: "system", link, shownLink: `${LINK}␛x` }, { kind: "prototypes" }],
  } }));
  const { ids } = it.see();
  const texts = it.texts();
  assert.deepEqual(texts.filter((text) => text.includes("\u001b")), []);
  assert.deepEqual(["ac␛me", "/spaces/ac␛me", "sm␛all", "old␛x"].filter((text) => !texts.includes(text)), []);
  assert.deepEqual([ids.get("space-folder").tip, ids.get("space-design-system-box").tip], ["/spaces/ac␛me", `${LINK}␛x`]);

  assert.equal(boxes(it.view)[0], link);
  assert.ok(!("click" in ids.get("space-design-system-set")), "the link in the box is the one that is set");
  it.click("space-repo-0-remove");
  assert.deepEqual(it.runs(), [[name, "--remove", old]]);
  await it.answer(says(GOES));
  it.click("space-factory-0-use");
  assert.deepEqual(world.asked.at(-1)[1], [SETS, "look", "factory", name, `space:${small}`]);
  await it.answer(change(`space:${small}`));
  it.click("space-change");
  await it.answer({ code: 1, stdout: "", stderr: "" }); // What the chat is told of the space.
  await it.answer({ code: 0, stdout: "null\n", stderr: "" }); // The folder of the account that it runs on, which is claude's own.
  assert.deepEqual(world.hcs[0][0].slice(4, 6), ["--cwd", folder]);
  assert.equal(world.hcs[0][0].at(-3), folder, "the folder that it comes back in after a restart");
});

test("only one look is open at a time, of Add or of a row, also of one whose link can't be used", async () => {
  const it = await adding(WITH_BROKEN[0]);
  const web = ["web", "/code/web", "fatal: not a git repository"];
  it.click("space-add");
  await it.answer(says(WOULD));
  assert.deepEqual(it.under(), [...web, "Add", ...LOOK_SAYS, "Apply", "Cancel"]);
  it.click("space-repo-1-remove");
  assert.deepEqual(it.under(), ["web", "Looking…", "/code/web", "fatal: not a git repository", "Add"]);
  await it.answer(says(GOES));
  assert.deepEqual(it.under(), [...web, ...GOES_SAYS, "Apply", "Cancel", "Add"]);
  it.click("space-repo-0-remove");
  assert.deepEqual(it.under(), ["Looking…", ...web, "Add"]);
  await it.answer(says({ ...GOES, links: { made: [], removed: [{ link: "repos/api", to: "/code/api" }] } }));
  assert.deepEqual(it.under(), ["repos/api → /code/api, removed", ONLY_LINK, "Apply", "Cancel", ...web, "Add"]);
  it.click("space-add");
  assert.deepEqual(it.under(), [...web, "Looking…"]);
  await it.answer(says(WOULD));
  it.click("space-look-close");
  assert.deepEqual(it.under(), [...web, "Add"]);
  assert.deepEqual(it.runs(), [["acme", "~/code/web"], ["acme", "--remove", "web"], ["acme", "--remove", "api"], ["acme", "~/code/web"]]);
});

test("why a repo can't be taken out shows under its row, and under all of them once that row is gone", async () => {
  const it = await adding(says(WITH_WEB));
  const why = 'The repo of the space acme can\'t be taken out, since "web" is the name of no link in its repos.';
  it.click("space-repo-1-remove");
  await it.answer(says({ refused: why }));
  assert.deepEqual(it.under(), ["web", "/code/web", why, "Nothing was changed.", "Close", "Add"]);
  it.tick();
  await it.answer(says(ACME));
  assert.deepEqual(it.under(), ["Add", why, "Nothing was changed.", "Close"]);
  it.click("space-look-close");
  assert.deepEqual(it.under(), ["Add"]);
});

/** Each row is what else repo.ts can say would change, the lines of the look, and whether a click on Remove opened it, in place of one on Add. */
const LOOKS: [what: string, change: object, lines: string[], goes?: true][] = [
  ["the last repo that goes", { ...GOES, noRepoLeft: true }, [...GOES_SAYS, "No card of the space starts until it has a repo again."], true],
  ["a repo that goes from a space that then still has several", { ...GOES, repoLabels: WOULD.repoLabels }, [...GOES_SAYS, LABELS_SAY], true],
  ["a space that then has one repo, with no word of labels", { repoLabels: undefined }, ["repos/web → /code/web"]],
  ["a link that goes and lines of hive.yaml", { links: { made: WOULD.links.made, removed: [{ link: "repos/old", to: "/code/old" }] }, hiveYaml: { removed: ["factory: a"], added: ["factory: b"] } }, ["repos/web → /code/web", "repos/old → /code/old, removed", "- factory: a", "+ factory: b", LABELS_SAY]],
];
for (const [what, change, lines, goes = false] of LOOKS) {
  test(`a look in the Space tile says what would change for ${what}`, async () => {
    const it = await adding();
    it.click(goes ? "space-repo-0-remove" : "space-add");
    await it.answer(says({ ...WOULD, ...change }));
    const look = [...lines, "Apply", "Cancel"];
    assert.deepEqual(it.under(), goes ? [...look, "Add"] : ["Add", ...look]);
  });
}

const CRASHED = { code: 1, stdout: "", stderr: "node:fs:1\n\nError: EIO: i/o error\n    at symlinkSync" };
/** Each row is what ends repo.ts, whether that is at Apply, why nothing came of it, in red, and what the look says after that. */
const FAILURES: [what: string, end: object, apply: boolean, why: string, after: string[]][] = [
  ["hive refuses it", says({ refused: REFUSES }), false, REFUSES, ["Nothing was changed."]],
  ["hive refuses it at Apply", says({ refused: REFUSES }), true, REFUSES, ["Nothing was changed."]],
  ["repo.ts fails", CRASHED, false, "EIO: i/o error", ["Nothing was changed."]],
  ["repo.ts fails at Apply, which leaves open whether the link was made", CRASHED, true, "EIO: i/o error", []],
];
for (const [what, end, apply, why, after] of FAILURES) {
  test(`the Space tile says why in red when ${what}, with Close`, async () => {
    const it = apply ? await opened() : await adding();
    it.click(apply ? "space-look-apply" : "space-add");
    await it.answer(end);
    assert.deepEqual(it.under(), ["Add", why, ...after, "Close"]);
    assert.deepEqual(drawn(it.see().ids.get("space-look")).texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), [why]);
    assert.equal(world.asked.at(-1)[1][0], apply ? SCRIPT : REPO_SCRIPT, "it reads the space again after Apply");
    assert.equal(it.view.box.value(), "~/code/web", "to put right");
    it.click("space-look-close");
    assert.deepEqual(it.under(), ["Add"]);
  });
}

test("a read of the space that began before the change is dropped, and the one after it shows", async () => {
  const it = await opened();
  it.tick();
  it.click("space-look-apply");
  const [stale, apply] = world.reads.splice(0);
  apply(DONE);
  await new Promise(setImmediate);
  assert.equal(world.reads.length, 1, "it reads at once, also while the other read runs");
  stale(says({ space: { ...ACME.space, folder: "/stale" } }));
  await new Promise(setImmediate);
  assert.ok(!it.texts().includes("/stale"));
  await it.answer(says(WITH_WEB));
  assert.ok(it.texts().includes("/code/web"));
});

/** Each row is a way to leave the tile as it is, and the way back. */
const LEAVES: [what: string, leave: () => void, back: () => void][] = [
  ["Settings is left", () => showView("overview"), () => showView("settings")],
  ["you go to another Herdr space", () => Object.assign(world, { spaces: [herdrSpace("s2")], kept: told("s2", "Space/shop") }), () => Object.assign(world, { spaces: [herdrSpace("s1")], kept: told("s1", "Space/acme") })],
  ["you choose ALL", () => chooseAll(), () => endAll()],
];
for (const [what, leave, back] of LEAVES) {
  /** Leaves and comes back, with each read of the space answered. */
  const away = async (it: Awaited<ReturnType<typeof adding>>) => {
    leave();
    it.texts();
    back();
    it.texts();
    while (world.reads.length > 0) {
      await it.answer(says(ACME));
      it.texts();
    }
  };

  test(`a look and the line after a change are gone once ${what}`, async () => {
    const it = await opened();
    await away(it);
    assert.deepEqual(it.under(), ["Add"]);
    it.click("space-add");
    await it.answer(says(WOULD));
    it.click("space-look-apply");
    await it.answer(DONE);
    await it.answer(says(ACME));
    assert.deepEqual(it.under(), ["Add", AGAIN]);
    await away(it);
    assert.deepEqual(it.under(), ["Add"]);
  });

  test(`what repo.ts says isn't shown when ${what} meanwhile, and Add waits until it has ended`, async () => {
    const it = await opened();
    it.click("space-look-apply");
    const [end] = world.reads.splice(0);
    await away(it);
    assert.deepEqual([it.under(), it.clicks()], [["Add"], []]);
    end(DONE);
    await new Promise(setImmediate);
    await it.answer(says(ACME));
    assert.deepEqual([it.under(), it.clicks()], [["Add"], ["space-repo-0-remove", "space-add"]]);
    assert.equal(it.runs().length, 2);
  });
}

test("a look closes when the tile comes to show another hive space, since its change is of the one before", async () => {
  const it = await opened();
  it.tick();
  await it.answer(says({ space: { ...ACME.space, name: "shop" } }));
  assert.deepEqual(it.under(), ["Add"]);
});

test("the square of a button at work blinks only while repo.ts runs and the tile can be seen", async () => {
  const it = await adding();
  const blink = () => {
    const cx = context();
    it.start.timers[1]!.tick(cx);
    return cx.notified;
  };
  assert.equal(blink(), 0);
  it.click("space-add");
  assert.equal(blink(), 1);
  world.visible = false;
  assert.equal(blink(), 0);
  world.visible = true;
  for (const view of ELSEWHERE) {
    showView(view);
    assert.equal(blink(), 0, view);
    showView("settings");
    assert.equal(blink(), 1, `back from ${view}`);
  }
  await it.answer(says(WOULD));
  assert.equal(blink(), 0);
});

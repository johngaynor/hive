import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryOf } from "../src/space.ts";
import { git, lockWatch, readRun } from "../src/store.ts";
import { clonedRepo, fakeClaude, inSpace, ownSpaceFolder, setEnv } from "./fake-claude.ts";
import { FACTORY, asks, hive } from "./fake-cli.ts";
import "./leftovers.ts";

const SPACES = path.join(homedir(), ".hive/spaces");

/** What hive says of the repo in `checkout` when it is in no space. */
const noSpace = (checkout: string) => [
  `${checkout} is in no space`,
  `\n  mkdir -p "${SPACES}/<name>/repos"\n`,
  `\n  echo "factory: <factory>" > "${SPACES}/<name>/hive.yaml"\n`,
  `\n  ln -s "${checkout}" "${SPACES}/<name>/repos/"\n`,
  "\nThe factories there are: default\n",
  "\nThe space gets the label Space/<name> in the Linear team that the repo's hive.yaml names in issues, as the watch makes it. A card in Todo needs that label to start.",
];

/** What hive says of the hive.yaml of the space acme, with what is wrong with it. */
const unusable = (why: string) => () => [`${SPACES}/acme/hive.yaml`, why, "\nThe factories there are: default\n"];

/** Each row is a way that a repo has no space that can be used, how it comes to that, what hive then says, and whether no card starts with a factory that is given either. */
const UNUSABLE: [what: string, make: (t: TestContext, checkout: string) => void, says: (checkout: string) => string[], givenToo?: true][] = [
  ["there are no spaces", () => {}, noSpace, true],
  ["the only space is another repo's", (t) => void clonedRepo(t), noSpace, true],
  [
    "the repo is in two spaces",
    (t, checkout) => ["acme", "other"].forEach((name) => inSpace(t, checkout, { name })),
    (checkout) => [`${checkout} is in more than one space`, `\n  ${SPACES}/acme\n  ${SPACES}/other\n`],
    true,
  ],
  ["the space has no hive.yaml", (t, checkout) => void inSpace(t, checkout, { file: null }), unusable("isn't there")],
  ["its hive.yaml isn't YAML", (t, checkout) => void inSpace(t, checkout, { file: "factory: [default" }), unusable("isn't YAML")],
  ["its hive.yaml is empty", (t, checkout) => void inSpace(t, checkout, { file: "" }), unusable("names no factory")],
  ["its hive.yaml has no factory", (t, checkout) => void inSpace(t, checkout, { file: "issues: LAB\n" }), unusable("names no factory")],
  ["its factory is a list", (t, checkout) => void inSpace(t, checkout, { file: "factory: [default]\n" }), unusable("names no factory")],
  ["hive has no factory of that name", (t, checkout) => void inSpace(t, checkout, { file: "factory: defualt\n" }), unusable("names the factory defualt, which hive doesn't have")],
  ["its factory is a path", (t, checkout) => void inSpace(t, checkout, { file: "factory: ../factories/default\n" }), unusable("names the factory ../factories/default, which hive doesn't have")],
];

for (const [what, make, says, givenToo] of UNUSABLE) {
  test(`when ${what}, hive run with no factory${givenToo ? ", or with one," : ""} says what to do, reads no card and makes nothing`, (t) => {
    setEnv(t, "LINEAR_API_KEY", undefined); // With no key, a card that is read before the space gives another error.
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t, { space: false });
    make(t, checkout);
    for (const factory of givenToo ? [[], [FACTORY]] : [[]]) {
      const { status, stdout, stderr } = hive(checkout, "run", ...factory, "LAB-123");
      assert.equal(status, 1, stderr);
      assert.equal(stdout, "");
      for (const part of says(checkout)) assert.ok(stderr.includes(part), `${part} is in ${stderr}`);
      assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
      assert.ok(!existsSync(`${checkout}-worktrees`));
      assert.deepEqual(claude.calls(), []);
    }
  });
}

test("hive run from the folder of a space with one repo starts the card in that repo, as from its main folder", (t) => {
  const claude = fakeClaude(t, [asks]);
  const { checkout } = clonedRepo(t);
  const folder = path.join(`${checkout}-worktrees`, "a-card");
  const { status, stdout, stderr } = hive(ownSpaceFolder(checkout), "run", "A card");
  assert.equal(status, 0, stderr);
  assert.ok(stdout.startsWith(`The card runs in ${folder}, on the branch card/a-card.\nRunning plan`), stdout);
  assert.ok(stdout.includes(`\n  cd "${folder}"\n`), stdout);
  assert.equal(git(folder, "branch", "--show-current"), "card/a-card");
  assert.deepEqual(claude.calls().map(({ cwd }) => cwd), [folder]);
  assert.equal(readRun(folder)!.factory, FACTORY);
});

for (const runs of [false, true]) {
  test(`hive watching says the same from the folder of a space with one repo as from its main folder, when ${runs ? "a" : "no"} watch runs`, (t) => {
    const { checkout } = clonedRepo(t);
    if (runs) t.after(lockWatch(checkout)!);
    const said = (cwd: string) => {
      const { status, stdout, stderr } = hive(cwd, "watching");
      return { status, stdout, stderr };
    };
    const there = said(checkout);
    assert.equal(there.status, 0, there.stderr);
    assert.ok(there.stdout.includes(checkout), there.stdout);
    assert.deepEqual(said(ownSpaceFolder(checkout)), there);
  });
}

/** Each row is a space that hive can't act on from its folder, how it comes to that, and what hive then says, given the space's folder and its repo's main folder. */
const NO_ONE_REPO: [what: string, make: (t: TestContext, space: string, checkout: string) => void, says: (space: string, checkout: string) => string[]][] = [
  [
    "two repos",
    (t, space) => symlinkSync(clonedRepo(t, { space: false }).checkout, path.join(space, "repos/api")),
    (space, checkout) => [
      `The space ${space} has more than one repo`,
      `\n  api → `,
      `\n  ${path.basename(path.dirname(checkout))} → ${checkout}\n`,
      "Run this from the main folder of the repo that you mean.",
    ],
  ],
  [
    "no links",
    (_, space) => rmSync(path.join(space, "repos"), { recursive: true }),
    (space) => [`The space ${space} has no repo`, `\n  ln -s "<repo's main folder>" "${space}/repos/"\n`.trimEnd()],
  ],
  [
    "an only link that leads nowhere",
    (_, space, checkout) => {
      const link = path.join(space, "repos", path.basename(path.dirname(checkout)));
      rmSync(link);
      symlinkSync(path.join(checkout, "gone"), link);
    },
    (space, checkout) => [
      `The space ${space} has no repo`,
      `\n  ${path.join(space, "repos", path.basename(path.dirname(checkout)))}\n`,
      `\n  ln -s "<repo's main folder>" "${space}/repos/"`,
    ],
  ],
];

for (const [what, make, says] of NO_ONE_REPO) {
  test(`from the folder of a space with ${what}, hive run, watching, watch and do say what to do and make nothing`, (t) => {
    const claude = fakeClaude(t, [asks]);
    const { checkout } = clonedRepo(t);
    const space = ownSpaceFolder(checkout);
    make(t, space, checkout);
    for (const args of [["run", "A card"], ["watching"], ["watch"], ["do", "flaky-tests"]]) {
      const { status, stdout, stderr } = hive(space, ...args);
      assert.equal(status, 1, `${args.join(" ")}: ${stderr}`);
      assert.equal(stdout, "");
      for (const part of says(space, checkout)) assert.ok(stderr.includes(part), `${part} is in ${stderr}`);
    }
    assert.equal(git(checkout, "branch", "--format=%(refname:short)"), "main");
    assert.ok(!existsSync(`${checkout}-worktrees`));
    assert.deepEqual(claude.calls(), []);
  });
}

test("a space's other keys, a second link to the repo, and what else is among the spaces change nothing", (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: "factory: default\nrepos: [api]\nissues: not a team\nanything: else\n" });
  symlinkSync(checkout, path.join(space, "repos/again"));
  symlinkSync(path.join(checkout, "gone"), path.join(space, "repos/gone"));
  symlinkSync(path.join(checkout, "gone"), path.join(inSpace(t, clonedRepo(t).checkout, { name: "another", file: null }), "repos/gone"));
  const [empty, stray] = [path.join(SPACES, "empty"), path.join(SPACES, ".DS_Store")];
  t.after(() => [empty, stray].forEach((one) => rmSync(one, { recursive: true, force: true })));
  mkdirSync(empty);
  writeFileSync(stray, "");
  assert.equal(factoryOf(checkout), FACTORY);
});

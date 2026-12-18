import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { factoryOf } from "../src/space.ts";
import { git } from "../src/store.ts";
import { clonedRepo, fakeClaude, inSpace, setEnv } from "./fake-claude.ts";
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

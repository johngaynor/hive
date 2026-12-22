// Starts hive: none
// The script herdr/mods/hive/space-set.ts, with which Herdr's Space tab looks at
// a change of a space's hive.yaml and then makes it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { clonedRepo, inSpace } from "../fake-claude.ts";

const SCRIPT = path.join(import.meta.dirname, "../../herdr/mods/hive/space-set.ts");
const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

/** What space-set.ts prints, once it has ended well. */
function printed(...args: string[]): any {
  const { status, stdout, stderr } = run(...args);
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

/** The space acme, whose hive.yaml says `file`, with its own factories. */
const acme = (t: TestContext, file: string | null, factories: string[] = []) => inSpace(t, clonedRepo(t, { space: false }).checkout, { file, factories });

/** Each row is what is named, the space's own factories, and the factory as space-set.ts is given it. */
const SETS: [what: string, own: string[], factory: string][] = [
  ["one of the space's own", ["small"], "space:small"],
  ["one of hive's that the space has its own of by that name", ["docs"], "hive:docs"],
];
for (const [what, own, factory] of SETS) {
  test(`space-set.ts looks at a change to ${what} and writes nothing, and then makes it, and keeps the comments and other keys`, (t) => {
    const space = acme(t, "# our space\nfactory: default # for now\nissues: LAB # the team\n", own);
    const yaml = () => readFileSync(path.join(space, "hive.yaml"), "utf8");
    const before = yaml();
    const hiveYaml = { removed: ["factory: default # for now"], added: [`factory: ${factory} # for now`] };

    const look = printed("look", "factory", "acme", factory);
    assert.deepEqual([look.space, look.written, look.hiveYaml], ["acme", false, hiveYaml]);
    assert.equal(yaml(), before);

    const applied = printed("apply", "factory", "acme", factory);
    assert.deepEqual([applied.space, applied.written, applied.hiveYaml], ["acme", true, hiveYaml]);
    assert.equal(yaml(), `# our space\nfactory: ${factory} # for now\nissues: LAB # the team\n`);
  });
}

/** Each row is why the change is refused, how the space comes to be so, and what is said. */
const REFUSES: [what: string, make: (t: TestContext) => string, says: RegExp][] = [
  ["the factory isn't there", (t) => acme(t, "factory: default\n"), /^The factory of the space acme can't be set, since hive:nosuch is no factory that it can name: .*hive ships no factory nosuch/],
  ["the file system can't read the hive.yaml", (t) => {
    const space = acme(t, null);
    mkdirSync(path.join(space, "hive.yaml")); // Refused on every machine, also for a user that may read every file.
    return space;
  }, /^EISDIR: /],
];
for (const [what, make, says] of REFUSES) {
  test(`when ${what}, space-set.ts prints why as refused, for a look and for a change, and leaves the space as it was`, (t) => {
    const space = make(t);
    const holds = () => readdirSync(space, { withFileTypes: true }).map((entry) => [entry.name, entry.isFile() ? readFileSync(path.join(space, entry.name), "utf8") : null]);
    const before = holds();
    for (const verb of ["look", "apply"]) {
      const { refused, ...rest } = printed(verb, "factory", "acme", "hive:nosuch");
      assert.match(refused, says);
      assert.deepEqual(rest, {});
      assert.deepEqual(holds(), before);
    }
  });
}

test("space-set.ts fails with how to call it, and changes nothing, when it is called in another way", (t) => {
  const space = acme(t, "factory: default\n");
  for (const args of [["set", "factory", "acme", "hive:docs"], ["apply", "logo", "acme", "hive:docs"], ["apply", "factory", "acme"], ["apply", "factory", "acme", "hive:docs", "more"]]) {
    const { status, stdout, stderr } = run(...args);
    assert.deepEqual([status, stdout], [1, ""], args.join(" "));
    assert.match(stderr, /Error: Give look or apply, factory, the space's name and the factory/);
  }
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), "factory: default\n");
});

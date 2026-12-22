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

/** Each row is what is named, the space's own factories, the factory as space-set.ts is given it, and the comment on the factory's line, in the file and as space-set.ts prints it. */
const SETS: [what: string, own: string[], factory: string, comment: string, shown: string][] = [
  ["one of the space's own", ["small"], "space:small", "for now", "for now"],
  ["one of hive's that the space has its own of by that name", ["docs"], "hive:docs", "for now", "for now"],
  ["one on a line with a control character, which it prints as a sign", ["small"], "space:small", "for\u001b[2K now", "for␛[2K now"],
];
for (const [what, own, factory, comment, shown] of SETS) {
  test(`space-set.ts looks at a change to ${what} and writes nothing, and then makes it, and keeps the comments and other keys`, (t) => {
    const space = acme(t, `# our space\nfactory: default # ${comment}\nissues: LAB # the team\n`, own);
    const yaml = () => readFileSync(path.join(space, "hive.yaml"), "utf8");
    const before = yaml();
    const hiveYaml = { removed: [`factory: default # ${shown}`], added: [`factory: ${factory} # ${shown}`] };

    const look = printed("look", "factory", "acme", factory);
    assert.deepEqual([look.space, look.written, look.hiveYaml], ["acme", false, hiveYaml]);
    assert.equal(yaml(), before);

    const applied = printed("apply", "factory", "acme", factory);
    assert.deepEqual([applied.space, applied.written, applied.hiveYaml], ["acme", true, hiveYaml]);
    assert.equal(yaml(), `# our space\nfactory: ${factory} # ${comment}\nissues: LAB # the team\n`);
  });
}

/** Each row is why the change is refused, how the space comes to be so, what is said, and the factory that is named, when it isn't hive:nosuch. */
const REFUSES: [what: string, make: (t: TestContext) => string, says: RegExp, factory?: string][] = [
  ["the factory isn't there and has a control character in its name", (t) => acme(t, "factory: default\n"), /^The factory of the space acme can't be set, since hive:no␛such is no factory that it can name: [^\u001b]*$/, "hive:no\u001bsuch"],
  ["the factory isn't there", (t) => acme(t, "factory: default\n"), /^The factory of the space acme can't be set, since hive:nosuch is no factory that it can name: .*hive ships no factory nosuch/],
  ["the file system can't read the hive.yaml", (t) => {
    const space = acme(t, null);
    mkdirSync(path.join(space, "hive.yaml")); // Refused on every machine, also for a user that may read every file.
    return space;
  }, /^EISDIR: /],
];
for (const [what, make, says, factory = "hive:nosuch"] of REFUSES) {
  test(`when ${what}, space-set.ts prints why as refused, for a look and for a change, and leaves the space as it was`, (t) => {
    const space = make(t);
    const holds = () => readdirSync(space, { withFileTypes: true }).map((entry) => [entry.name, entry.isFile() ? readFileSync(path.join(space, entry.name), "utf8") : null]);
    const before = holds();
    for (const verb of ["look", "apply"]) {
      const { refused, ...rest } = printed(verb, "factory", "acme", factory);
      assert.match(refused, says);
      assert.deepEqual(rest, {});
      assert.deepEqual(holds(), before);
    }
  });
}

for (const verb of ["look", "apply"]) {
  test(`space-set.ts ${verb} fails on an error that is neither hive's nor the file system's with its line for the tab, control characters as signs, and leaves the hive.yaml as it was`, (t) => {
    const file = "factory: default\nissues: *a\u001bb\n"; // An alias to nothing, which the yaml package only finds as it writes the file, and quotes.
    const space = acme(t, file);
    const { status, stdout, stderr } = run(verb, "factory", "acme", "hive:docs");
    assert.deepEqual({ status, stdout, stderr }, { status: 1, stdout: "", stderr: "Error: Unresolved alias (the anchor must be set before the alias): a␛b\n" });
    assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), file);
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

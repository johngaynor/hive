// Starts hive: none
// The script herdr/mods/hive/space-set.ts, with which the Space tile of V3's
// Settings view looks at a change of a space's hive.yaml and then makes it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { behindSpace, strict } from "../factory/imports-shared.ts";
import { clonedRepo, inSpace, setEnv } from "../fake-claude.ts";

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
  ["one of hive's that the space has its own of by that name", ["default"], "hive:default", "for now", "for now"],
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

const [SYSTEM, PROTOTYPES] = ["https://claude.ai/code/artifact/0f0cfd93-655a-4ed9-a7d8-177e44aa120e", "https://claude.ai/code/artifact/591e02ce-ffe1-4c8f-8117-9aeee370588e"];
const MOVED = "https://claude.ai/code/artifact/00000000-0000-4000-8000-000000000000";

test("space-set.ts looks at taking a design's link out and writes nothing, and then takes it out with the comment beside it, and keeps the other comments, the other keys and the other design", (t) => {
  const file = (system: string) => `# our space\nfactory: default # for now\n# on claude.ai\ndesign:\n${system}  prototypes: ${PROTOTYPES} # the screens\nissues: LAB # the team\n`;
  const before = file(`  system: ${SYSTEM} # the look\n`);
  const space = acme(t, before);
  const yaml = () => readFileSync(path.join(space, "hive.yaml"), "utf8");
  const hiveYaml = { removed: [`  system: ${SYSTEM} # the look`], added: [] };

  const look = printed("look", "design", "acme", "system", "remove");
  assert.deepEqual([look.space, look.written, look.hiveYaml], ["acme", false, hiveYaml]);
  assert.equal(yaml(), before);

  const applied = printed("apply", "design", "acme", "system", "remove");
  assert.deepEqual([applied.space, applied.written, applied.hiveYaml], ["acme", true, hiveYaml]);
  assert.equal(yaml(), file(""));
});

/** Each row is what the link is set over, the hive.yaml before and after it, and the lines that go and come. */
const LINKED: [what: string, before: string, after: string, hiveYaml: { removed: string[]; added: string[] }][] = [
  ["one that is there, with the comments, the other keys and the other design kept",
    `# our space\nfactory: default # for now\ndesign:\n  system: ${SYSTEM} # the look\n  prototypes: ${PROTOTYPES} # the screens\nissues: LAB # the team\n`,
    `# our space\nfactory: default # for now\ndesign:\n  system: ${MOVED} # the look\n  prototypes: ${PROTOTYPES} # the screens\nissues: LAB # the team\n`,
    { removed: [`  system: ${SYSTEM} # the look`], added: [`  system: ${MOVED} # the look`] }],
  ["none, in a space that names no design yet",
    "# our space\nfactory: default # for now\n",
    `# our space\nfactory: default # for now\ndesign:\n  system: ${MOVED}\n`,
    { removed: [], added: ["design:", `  system: ${MOVED}`] }],
];
for (const [what, before, after, hiveYaml] of LINKED) {
  test(`space-set.ts looks at setting a design's link over ${what}, and writes nothing, and then sets it`, (t) => {
    const space = acme(t, before);
    const yaml = () => readFileSync(path.join(space, "hive.yaml"), "utf8");

    const look = printed("look", "design", "acme", "system", "set", MOVED);
    assert.deepEqual([look.space, look.written, look.hiveYaml], ["acme", false, hiveYaml]);
    assert.equal(yaml(), before);

    const applied = printed("apply", "design", "acme", "system", "set", MOVED);
    assert.deepEqual([applied.space, applied.written, applied.hiveYaml], ["acme", true, hiveYaml]);
    assert.equal(yaml(), after);
  });
}

/** Each row is why the change is refused, how the space comes to be so, what is said, and what space-set.ts is given after look or apply, when it isn't the factory hive:nosuch. */
const REFUSES: [what: string, make: (t: TestContext) => string, says: RegExp, args?: string[]][] = [
  ["hive doesn't know the kind of design", (t) => acme(t, `design:\n  system: ${SYSTEM}\n`), /^The logo design of the space acme can't be taken out, since hive doesn't know the design logo, only system and prototypes\.$/, ["design", "acme", "logo", "remove"]],
  ["the space names no such design any more", (t) => acme(t, `design:\n  system: ${SYSTEM}\n`), /^The space acme names no prototypes design, so nothing was written\.$/, ["design", "acme", "prototypes", "remove"]],
  ["the design's link isn't one on claude.ai", (t) => acme(t, `design:\n  system: ${SYSTEM} # the look\n`), /^The system design of the space acme can't be set, since design system has to be one https:\/\/claude\.ai\/ link with artifact in its path, not "https:\/\/example\.com\/artifact\/1"\.$/, ["design", "acme", "system", "set", "https://example.com/artifact/1"]],
  ["the design's link on claude.ai has no artifact in its path", (t) => acme(t, "factory: default\n"), /^The system design of the space acme can't be set, since design system has to be one https:\/\/claude\.ai\/ link with artifact in its path, not "https:\/\/claude\.ai\/chat\/1"\.$/, ["design", "acme", "system", "set", "https://claude.ai/chat/1"]],
  ["the space names that link for the design already", (t) => acme(t, `design:\n  system: ${SYSTEM}\n`), /^The space acme names that link for its system design already, so nothing was written\.$/, ["design", "acme", "system", "set", SYSTEM]],
  ["the factory isn't there and has a control character in its name", (t) => acme(t, "factory: default\n"), /^The factory of the space acme can't be set, since hive:no␛such is no factory that it can name: [^\u001b]*$/, ["factory", "acme", "hive:no\u001bsuch"]],
  ["the factory isn't there", (t) => acme(t, "factory: default\n"), /^The factory of the space acme can't be set, since hive:nosuch is no factory that it can name: .*hive ships no factory nosuch/],
  ["the file system can't read the hive.yaml", (t) => {
    const space = acme(t, null);
    mkdirSync(path.join(space, "hive.yaml")); // Refused on every machine, also for a user that may read every file.
    return space;
  }, /^EISDIR: /],
];
for (const [what, make, says, args = ["factory", "acme", "hive:nosuch"]] of REFUSES) {
  test(`when ${what}, space-set.ts prints why as refused, for a look and for a change, and leaves the space as it was`, (t) => {
    const space = make(t);
    const holds = () => readdirSync(space, { withFileTypes: true }).map((entry) => [entry.name, entry.isFile() ? readFileSync(path.join(space, entry.name), "utf8") : null]);
    const before = holds();
    for (const verb of ["look", "apply"]) {
      const { refused, ...rest } = printed(verb, ...args);
      assert.match(refused, says);
      assert.deepEqual(rest, {});
      assert.deepEqual(holds(), before);
    }
  });
}

test("space-set.ts looks at an update and writes nothing in the space, and then moves only the import file of the look, to the commit of the look, also when GitHub has a newer one by then", (t) => {
  const { space, older, newer, commit, file } = behindSpace(t);
  const text = () => readFileSync(file, "utf8");
  const before = text();

  const look = printed("look", "update", "acme");
  assert.equal(look.written, false);
  const [moved, ...more] = look.imports;
  assert.deepEqual([moved.file, moved.repo, moved.to, moved.removed, moved.added, more], ["factories/ours/imports/base.yaml", "acme/parts", newer, [`source: acme/parts@${older}`], [`source: acme/parts@${newer}`], []]);
  assert.equal(text(), before);

  commit((work) => writeFileSync(path.join(work, "newest"), ""));
  const other = withOther(space, older); // Named since the look, which didn't show it.
  const applied = printed("apply", "update", "acme", JSON.stringify(look.imports));
  assert.deepEqual([applied.written, applied.imports], [true, look.imports]);
  assert.equal(text(), before.replace(older, newer));
  assert.equal(readFileSync(other, "utf8"), before);
});

/** Has the space's hive.yaml name a second factory of its own, at the commit `sha`, and gives its import file. */
function withOther(space: string, sha: string): string {
  writeFileSync(path.join(space, "hive.yaml"), "factory: space:ours\nrepo-factories: { api: space:other }\n");
  return path.join(strict(path.join(space, "factories/other"), sha), "imports/base.yaml");
}

/** The arguments that apply an update as a look shows it now. */
const asShown = () => ["apply", "update", "acme", JSON.stringify(printed("look", "update", "acme").imports)];

test("when an update can't be written whole, nor what it wrote be put back, space-set.ts doesn't say that it was refused, but which lines to put back", (t) => {
  const { space, older } = behindSpace(t);
  const other = withOther(space, older);
  const args = asShown();
  const module = path.join(space, "renames.mjs");
  writeFileSync(module, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const real = fs.renameSync;
let moved = 0;
fs.renameSync = (from, to) => {
  if (String(to).endsWith("base.yaml") && ++moved > 1) throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO", syscall: "rename" });
  return real(from, to);
};
syncBuiltinESMExports();
`);
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  const { problem, ...rest } = printed(...args);
  assert.deepEqual(rest, {});
  assert.match(problem, /hive can't write its import files: EIO/);
  assert.ok(problem.includes(`${path.join(space, "factories/ours/imports/base.yaml")} was changed already, and couldn't be put back. Put these lines there again:\n  source: acme/parts@${older}`), problem);
  assert.ok(readFileSync(other, "utf8").includes(older));
});

const CHANGED = /^The space acme can't be updated, since its hive\.yaml or its import files aren't as they were when these lines were shown\. Look at the update again\.$/;
/** Each row is why an update is refused, how the space comes to be so, given what behindSpace gives, which gives what space-set.ts is given, and what it says. */
const NOT_UPDATED: [what: string, make: (behind: ReturnType<typeof behindSpace>) => string[], says: RegExp][] = [
  ["a look finds nothing to move", ({ newer, file }) => (strict(path.join(path.dirname(file), ".."), newer), ["look", "update", "acme"]), /^Its factory ours is at the newest commit of all that it imports\.$/],
  ["GitHub can't be asked at a look", ({ repo }) => (rmSync(repo, { recursive: true }), ["look", "update", "acme"]), /^The space acme can't be updated, since GitHub couldn't be asked for the newest commit of acme\/parts: /],
  ["the import file names the commit of the look already", ({ newer, file }) => after(asShown(), () => strict(path.join(path.dirname(file), ".."), newer)), CHANGED],
  ["the import file moved on to a newer commit than that of the look", ({ commit, file }) => after(asShown(), () => strict(path.join(path.dirname(file), ".."), commit((work) => writeFileSync(path.join(work, "newest"), "")))), CHANGED],
  ["the space names the factory of the look no more", ({ space }) => after(asShown(), () => writeFileSync(path.join(space, "hive.yaml"), "factory: hive:default\n")), CHANGED],
];
/** `args`, which were made before `does` ran. */
function after(args: string[], does: () => unknown): string[] {
  does();
  return args;
}
for (const [what, make, says] of NOT_UPDATED) {
  test(`when ${what}, space-set.ts prints why as refused, and leaves the import file as it was`, (t) => {
    const behind = behindSpace(t);
    const args = make(behind);
    const before = readFileSync(behind.file, "utf8");
    const { refused, ...rest } = printed(...args);
    assert.match(refused, says);
    assert.deepEqual(rest, {});
    assert.equal(readFileSync(behind.file, "utf8"), before);
  });
}

for (const verb of ["look", "apply"]) {
  test(`space-set.ts ${verb} fails on an error that is neither hive's nor the file system's with its line for the tile, control characters as signs, and leaves the hive.yaml as it was`, (t) => {
    const file = "factory: default\nissues: *a\u001bb\n"; // An alias to nothing, which the yaml package only finds as it writes the file, and quotes.
    const space = acme(t, file);
    const { status, stdout, stderr } = run(verb, "factory", "acme", "hive:default");
    assert.deepEqual({ status, stdout, stderr }, { status: 1, stdout: "", stderr: "Error: Unresolved alias (the anchor must be set before the alias): a␛b\n" });
    assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), file);
  });
}

/** An import file as a look gives it, as far as apply checks its form. */
const SHOWN = JSON.stringify([{ file: "factories/ours/imports/base.yaml", to: "a".repeat(40) }]);

test("space-set.ts fails with how to call it, and changes nothing, when it is called in another way", (t) => {
  const file = `factory: default\ndesign:\n  system: ${SYSTEM}\n`;
  const space = acme(t, file);
  const design = ["apply", "design", "acme", "system"];
  for (const args of [["set", "factory", "acme", "hive:default"], ["apply", "logo", "acme", "hive:default"], ["apply", "factory", "acme"], ["apply", "factory", "acme", "hive:default", "more"], design, [...design, ""], [...design, PROTOTYPES], [...design, "remove", "more"], [...design, "set"], [...design, "set", PROTOTYPES, "more"], ["look", "update"], ["look", "update", "acme", SHOWN], ["apply", "update", "acme"], ["apply", "update", "acme", "[half"], ["apply", "update", "acme", "[]"], ["apply", "update", "acme", "{}"], ["apply", "update", "acme", "[null]"], ["apply", "update", "acme", SHOWN.replace(/a{40}/, "main")], ["apply", "update", "acme", SHOWN, "more"]]) {
    const { status, stdout, stderr } = run(...args);
    assert.deepEqual([status, stdout], [1, ""], args.join(" "));
    assert.match(stderr, /Error: Give look or apply, and then factory, the space's name and the factory, .* or design, the space's name, the kind of design and either set and its link or remove, as in look design acme system remove, or update and the space's name, and with apply the imports that the look gave, as JSON\.$/m);
  }
  assert.equal(readFileSync(path.join(space, "hive.yaml"), "utf8"), file);
});

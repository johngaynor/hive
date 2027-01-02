// Starts hive: none
// The dev instances that a repo names in its hive.yaml, and why they can't be read.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseDev, readDev } from "../../src/repo/dev.ts";

type Instance = [name: string | null, url: string | null];

/** Each row is a hive.yaml, and the instances that it names. */
const NAMED: [what: string, text: string, instances: Instance[]][] = [
  ["one with only a url", "dev:\n  - url: http://localhost:5173\n", [[null, "http://localhost:5173"]]],
  ["two with names, in the file's order", "dev:\n  - name: mobile\n  - name: athlete\n    url: https://my.physiq.localhost\n", [["mobile", null], ["athlete", "https://my.physiq.localhost"]]],
  ["one with neither", "dev: [{}]", [[null, null]]],
  ["one with no name beside one called dev", "dev: [{}, {name: dev}]", [[null, null], ["dev", null]]],
  ["names that YAML would take for something else than text", "dev: [{name: 3}, {name: 007}, {name: true}, {name: null}, {name: web-2}]", [["3", null], ["007", null], ["true", null], ["null", null], ["web-2", null]]],
  ["one beside keys that hive can't use", "automerge: perhaps\nnonsense: 1\ndev: [{name: web}]", [["web", null]]],
  ["an empty list", "dev: []", []],
  ["no dev key", "commands: [just lint]", []],
  ["a list in place of the keys", "[dev]", []],
  ["nothing", "", []],
];
for (const [what, text, instances] of NAMED) {
  test(`a hive.yaml with ${what} names ${instances.length} dev instances`, () => {
    assert.deepEqual(parseDev(text), { instances: instances.map(([name, url]) => ({ name, url })), problem: null });
  });
}

const LIST = "it has to be a list, not ";
const MAP = (n: number, what: string) => `entry ${n} has to be a map with a name, a url, both or neither, not ${what}`;
const NAME = (name: string) => `the name ${name} can have only the letters a to z, digits and -`;
const URL = (url: string) => `the url ${url} has to start with http:// or https://`;
/** Each row is what `dev` holds, and why it can't be used. */
const WRONG: [dev: string, problem: string][] = [
  ["", `${LIST}""`],
  ["web", `${LIST}"web"`],
  ["{name: web}", `${LIST}{"name":"web"}`],
  ["&a {b: *a}", `${LIST}a value that holds itself`],
  ["&a [*a]", MAP(1, "a value that holds itself")],
  ["[{name: &a [*a]}]", NAME("a value that holds itself")],
  ["[{url: &a [*a]}]", URL("a value that holds itself")],
  ["[{name: web}, api]", MAP(2, '"api"')],
  ["[[web]]", MAP(1, '["web"]')],
  ["[{name: web, port: 3000}]", "entry 1 has the key port, which hive doesn't know"],
  ['[{"po\\e[2Jrt": 3000}]', "entry 1 has the key po␛[2Jrt, which hive doesn't know"],
  ["[{name: Web}]", NAME('"Web"')],
  ["[{name: my app}]", NAME('"my app"')],
  ["[{name: web;ls}]", NAME('"web;ls"')],
  ['[{name: "web\\n"}]', NAME('"web\\n"')],
  ['[{name: "é"}]', NAME('"é"')],
  ['[{name: "\\x9b"}]', NAME('"�"')],
  ["[{name: }]", NAME('""')],
  ["[{name: [web]}]", NAME('["web"]')],
  ["[{url: localhost:5173}]", URL('"localhost:5173"')],
  ["[{url: file:///etc/hosts}]", URL('"file:///etc/hosts"')],
  ["[{url: }]", URL('""')],
  ["[{url: {port: 1}}]", URL('{"port":"1"}')],
  ["[{url: http://}]", 'the url "http://" isn\'t a valid URL'],
  ["[{url: http://localhost:99999}]", 'the url "http://localhost:99999" isn\'t a valid URL'],
  ["[{}, {url: http://localhost:1}]","two entries have no name"],
  ["[{name: web}, {name: api}, {name: web}]", "two entries have the name web"],
  ["[{name: Web}, {url: nowhere}]", NAME('"Web"')],
];
for (const [dev, problem] of WRONG) {
  test(`with ${JSON.stringify(dev)} as dev in hive.yaml, there are no instances, since ${JSON.stringify(problem)}`, () => {
    assert.deepEqual(parseDev(`commands: [just lint]\ndev: ${dev}\n`), { instances: [], problem });
  });
}

test("a hive.yaml that isn't YAML names no dev instances, and says so in one line", () => {
  for (const text of ["dev: [", "dev:\n  - url: http://a\n    url: http://b\n", "dev: [{url: *.localhost}]"]) {
    const { instances, problem } = parseDev(text);
    assert.deepEqual(instances, []);
    assert.match(problem!, /^it isn't YAML: .+$/);
  }
});

test("the dev instances are those of the hive.yaml in the folder, none when there is no such file, and why when it can't be read", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path.join(folder, "hive.yaml");
  assert.deepEqual(readDev(folder), { instances: [], problem: null });
  writeFileSync(file, "dev: [{name: web}]");
  assert.deepEqual(readDev(folder), { instances: [{ name: "web", url: null }], problem: null });
  rmSync(file);
  symlinkSync(path.join(folder, "gone.yaml"), file);
  assert.deepEqual(readDev(folder), { instances: [], problem: "the file is a link that leads nowhere" });
  rmSync(file);
  mkdirSync(file);
  const { instances, problem } = readDev(folder);
  assert.deepEqual(instances, []);
  assert.match(problem!, /^EISDIR/);
});

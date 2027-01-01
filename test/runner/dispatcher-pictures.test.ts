// Starts hive: dispatcher, test, worker
// The pictures that the tests of a run through the dispatcher make, on their way
// into .hive-screens/ of the checkout. What worker.sh does with them where the
// tests have a user of their own is in worker-user.test.ts.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { git } from "../../src/git/git.ts";
import { asText } from "../../src/runner/reach.ts";
import type { Line } from "../../src/runner/reach.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { PINNED_AREA, TAKES, countedBefore, dispatcherIn, hiveTest, otherComputer, ownHome, portOf, repoWithFile, startDispatcher, startTest, startWorker, test, tokenOf, until } from "../dispatching.ts";
import { SAYS_VERSION, commands, setEnv } from "../fake-claude.ts";
import { ofRoutine, standIn, switchOff } from "./dispatcher-shared.ts";

/** The 8 bytes that each PNG starts with, as bytes and as the sh of the tests prints them. */
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SIGN = "printf '\\211PNG\\r\\n\\032\\n'";
const MB = 1024 * 1024;

/** A small PNG, as far as hive looks, with a text in it that tells it from others. */
const png = (text: string) => Buffer.concat([SIGNATURE, Buffer.from(text)]);

const screensOf = (checkout: string) => path.join(checkout, ".hive-screens");

/** What hive test says of pictures, one line after another. */
const saidOf = (said: string) => said.split("\n").filter((line) => /picture|^And \d+ more file/.test(line));

/** Has the dispatcher's own computer take no runs, and waits until the dispatcher goes by that. */
async function leaveToMini(home: string): Promise<void> {
  switchOff(home);
  await until("only mini takes runs", async () => {
    const { machines } = (await standsHere())!;
    return machines.every(({ isOwn, isOff, state }) => (isOwn ? isOff === true : state === "idle"));
  });
}

/** Each row is where the tests run, the pictures that they make, how many bytes of noise are in each, how they end, and whether the checkout has a file that git doesn't follow. */
const MADE: [where: "this Mac" | "mini", names: string[], noise: number, code: number, isChanged: boolean][] = [
  ["this Mac", ["hello.png"], 200_001, 0, false],
  ["mini", ["_Home-page.2.PNG", "sign-in.png"], 50, 3, true],
];

for (const [where, names, noise, code, isChanged] of MADE) {
  test(`${names.length === 1 ? "1 picture" : `${names.length} pictures`} made by tests that ${code === 0 ? "pass" : "fail"} on ${where} are in .hive-screens/ byte for byte, with a run.json that says of which code${isChanged ? ", with changes," : ""} and on which machine`, async (t) => {
    const just = `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
for name in ${names.join(" ")}; do { ${SIGN}; head -c ${noise} /dev/urandom; } > "$name"; cp "$name" "$HOME/made-$name"; done
printf 'failed one\\n' >> "$HIVE_TESTS_REPORT"
exit ${code}`;
    const { home, said } = await startDispatcher(t, where === "this Mac" ? just : "exit 9");
    let madeIn = home;
    if (where === "mini") {
      const mini = otherComputer(t, tokenOf(home));
      mini.put("just", `${SAYS_VERSION}${just}`); // Or it would make pictures, and report, when its worker asks for the version.
      startWorker(mini, portOf(home), "mini");
      await until("mini takes runs", () => said().includes(TAKES));
      await leaveToMini(home);
      madeIn = mini.home;
    }
    const { checkout } = repoWithFile(t);
    if (isChanged) writeFileSync(path.join(checkout, "new"), "");
    const before = git(checkout, "status", "--porcelain");
    const began = Date.now();
    const { status, stdout, stderr } = hiveTest(checkout);
    assert.equal(status, code, stdout + stderr);
    const screens = screensOf(checkout);
    assert.deepEqual(readdirSync(screens).sort(), [...names, "run.json"].sort());
    for (const name of names) assert.ok(readFileSync(path.join(screens, name)).equals(readFileSync(path.join(madeIn, `made-${name}`))), name);
    const { made, ...run } = JSON.parse(readFileSync(path.join(screens, "run.json"), "utf8")) as { made: string };
    assert.deepEqual(run, { commit: git(checkout, "rev-parse", "HEAD"), uncommitted: isChanged, machines: [where] });
    assert.equal(new Date(made).toISOString(), made);
    assert.ok(Date.parse(made) >= began && Date.parse(made) <= Date.now(), made);
    assert.deepEqual(saidOf(stderr), [names.length === 1 ? "The tests made 1 picture, which is in .hive-screens/." : "The tests made 2 pictures, which are in .hive-screens/."]);
    assert.deepEqual(saidOf(stdout), []);
    assert.equal(git(checkout, "status", "--porcelain"), before);
  });
}

test("big pictures come back whole, and none of their bytes show, while something that the tests left running goes on printing", async (t) => {
  const { home } = await startDispatcher(
    t,
    `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
for name in a b c; do { ${SIGN}; head -c ${5 * MB - SIGNATURE.length} /dev/urandom; } > $name.png; cp $name.png "$HOME/made-$name.png"; done
while echo "GET /"; do sleep 0.002; done 2> /dev/null &
exit 0`,
  );
  const { checkout } = repoWithFile(t);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.equal(status, 0, stderr);
  assert.deepEqual(saidOf(stderr), ["The tests made 3 pictures, which are in .hive-screens/."]);
  for (const name of ["a.png", "b.png", "c.png"]) assert.ok(readFileSync(path.join(screensOf(checkout), name)).equals(readFileSync(path.join(home, `made-${name}`))), name);
  const printed = stdout.split("\n").filter((line) => line !== "" && line !== "GET /");
  assert.ok(stdout.includes("GET /\n") && printed.length === 0, printed.join("\n").slice(0, 300));
});

/** What a run of the stand-in dispatcher is told by its worker. */
const out = (bytes: string | Buffer): Line => ({ out: Buffer.from(bytes).toString("base64") });
const base64 = (text: string | Buffer) => Buffer.from(text).toString("base64");

/** A picture as worker.sh sends it, with the size that it has unless another is given. */
function sent(name: string, bytes: Buffer, size = bytes.length): Line[] {
  const pieces = Array.from({ length: Math.ceil(bytes.length / 2250) }, (_, i) => bytes.subarray(i * 2250, (i + 1) * 2250));
  const marks = pieces.map((piece) => `\x1epiece\n${base64(name)}\n${base64(piece)}\n\x1e`);
  const lines = Array.from({ length: Math.ceil(marks.length / 20) }, (_, i) => out(marks.slice(i * 20, (i + 1) * 20).join("")));
  return [out(`\x1epicture\n${base64(name)} ${size}\n\x1e`), ...lines];
}

interface Sent {
  /** The lines after the one that the run runs. */
  lines: Line[];
  /** Whether the dispatcher says that it knows pictures, as it does unless this is false. */
  knows?: boolean;
  /** Whether the run hasn't ended after those lines. */
  goesOn?: boolean;
}

/** Has this process pass for a dispatcher that tells each run these lines, and says that it knows pictures unless `knows` is false. */
async function tells(t: TestContext, { lines, knows = true, goesOn = false }: Sent): Promise<void> {
  const answers = (answer: ServerResponse, { method }: IncomingMessage) => void (goesOn && method === "POST" ? undefined : answer.end());
  await standIn(t, [{ running: true } as Line, ...lines].map(asText).join(""), answers, () => ({ "x-run": "7", ...(knows ? { "x-pictures": "yes" } : {}) }));
}

/** A checkout that has pictures of an earlier run. */
function withOlder(t: TestContext): string {
  const { checkout } = repoWithFile(t);
  mkdirSync(screensOf(checkout));
  for (const name of ["old.png", "run.json"]) writeFileSync(path.join(screensOf(checkout), name), "old");
  return checkout;
}

const NEW = sent("new.png", png("new"));
const OLDER = ["old.png", "run.json"];
const ONE = "The tests made 1 picture, which is in .hive-screens/.";

/** Each row is what comes of a run, the lines that tell it, the code that hive test exits with, what is in .hive-screens/ after it, and what is said of pictures. */
const AFTER: [what: string, run: Sent, code: number, there: string[], says: string[]][] = [
  ["brings back one", { lines: [...NEW, { code: 0 }] }, 0, ["new.png", "run.json"], [ONE]],
  ["brings back none", { lines: [out("all of it\n"), { code: 0 }] }, 0, OLDER, []],
  ["brings back none and leaves one out", { lines: [out(`\x1eleft-out\n${base64("a.txt")} name\n\x1e`), { code: 3 }] }, 3, OLDER, ["Left out of the pictures: a.txt, since its name can't be one of a picture"]],
  ["hive ended for taking too long", { lines: [...NEW, { code: 1, overdue: true }] }, 1, OLDER, []],
  ["was cancelled", { lines: [...NEW, { failed: "It was cancelled." }] }, 1, OLDER, []],
  ["went back in the queue, and made none the second time,", { lines: [...NEW, { back: "It goes back." }, { running: true }, { code: 0 }] }, 0, OLDER, []],
  ["came from a dispatcher of an older hive, which isn't refused,", { lines: [...NEW, { code: 0 }], knows: false }, 0, OLDER, []],
];

for (const [what, run, code, there, says] of AFTER) {
  test(`a run that ${what} leaves ${there.join(" and ")} in .hive-screens/`, async (t) => {
    await tells(t, run);
    const checkout = withOlder(t);
    const { said, ended } = startTest(t, checkout);
    assert.equal(await ended, code, said());
    assert.deepEqual(readdirSync(screensOf(checkout)).sort(), there);
    if (there === OLDER) for (const name of OLDER) assert.equal(readFileSync(path.join(screensOf(checkout), name), "utf8"), "old");
    assert.deepEqual(saidOf(said()), says);
    assert.doesNotMatch(said(), /\x1e|older hive/);
  });
}

test("a run that is stopped once its pictures have come leaves those of the run before", async (t) => {
  await tells(t, { lines: [...NEW, out("all have come\n")], goesOn: true });
  const checkout = withOlder(t);
  const { process: running, said, ended } = startTest(t, checkout);
  await until("the pictures have come", () => said().includes("all have come"));
  running.kill("SIGINT");
  assert.equal(await ended, 1, said());
  assert.deepEqual(readdirSync(screensOf(checkout)).sort(), OLDER);
  assert.deepEqual(saidOf(said()), []);
});

test("the pictures of a repo with no commit have null as their commit", async (t) => {
  await tells(t, { lines: [...NEW, { code: 0 }] });
  const checkout = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(checkout, { recursive: true }));
  git(checkout, "init", "--quiet");
  writeFileSync(path.join(checkout, "justfile"), "");
  const { said, ended } = startTest(t, checkout);
  assert.equal(await ended, 0, said());
  const { commit, uncommitted } = JSON.parse(readFileSync(path.join(screensOf(checkout), "run.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual([commit, uncommitted], [null, true]);
});

const leftOut = (name: string, why: string) => `Left out of the pictures: ${name}, since ${why}`;

test("each file that can't be a picture is left out with why, and those after it still come", async (t) => {
  const small = Array.from({ length: 45 }, (_, i) => `t${i + 10}.png`);
  const sized = (name: string, size: number) => `{ ${SIGN}; head -c ${size - SIGNATURE.length} /dev/zero; } > ${name}`;
  const { home } = await startDispatcher(
    t,
    `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
${SIGN} > SAME.png; ${SIGN} > same.png
[ "$(ls | wc -l)" -eq 1 ] || touch "$HOME/tells-capitals"
for n in 1 2 3; do ${sized("a$n.png", 5 * MB)}; done
${sized("a4.png", 5 * MB - 100_000)}
${SIGN} > "bad name.png"
${sized("big.png", 5 * MB + 1)}
mkdir folder.png; ${SIGN} > folder.png/inner.png
${SIGN} > hard.png; ln hard.png "$HOME/hard.png"
${SIGN} > "$HOME/secret.png"; ln -s "$HOME/secret.png" link.png
${sized("more.png", 200_000)}
echo no picture at all > not.png
${SIGN} > shut.png; chmod 000 shut.png
for name in ${small.join(" ")}; do ${SIGN} > $name; done
${SIGN} > u.png`,
  );
  const { checkout } = repoWithFile(t);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.equal(status, 0, stdout + stderr);
  const taken = ["SAME.png", "a1.png", "a2.png", "a3.png", "a4.png", ...small];
  assert.deepEqual(readdirSync(screensOf(checkout)).sort(), [...taken, "run.json"].sort());
  assert.deepEqual(["a1.png", "a4.png"].map((name) => statSync(path.join(screensOf(checkout), name)).size), [5 * MB, 5 * MB - 100_000]);
  const tellsCapitals = existsSync(path.join(home, "tells-capitals")); // A Mac's usual disk takes both names for one file.
  const lines = [
    leftOut("bad name.png", "its name can't be one of a picture"),
    leftOut("big.png", "it is over 5 MB"),
    leftOut("folder.png", "it is a folder"),
    leftOut("hard.png", "it is a link or no regular file"),
    leftOut("link.png", "it is a link or no regular file"),
    leftOut("more.png", "all pictures together would be over 20 MB"),
    leftOut("not.png", "it isn't a PNG"),
    ...(tellsCapitals ? [leftOut("same.png", "another picture has the same name")] : []),
    leftOut("shut.png", "it isn't a PNG"),
    leftOut("u.png", "there are 50 pictures already"),
  ];
  assert.deepEqual(saidOf(stderr), ["The tests made 50 pictures, which are in .hive-screens/.", ...lines]);
});

test("of 22 files left out hive test names 10, with no control character, and an agent still gets the tests that failed last, and all of it within 10,000 characters", async (t) => {
  const long = "b".repeat(200);
  await startDispatcher(
    t,
    `cd "\${HIVE_TESTS_PICTURES:?}" || exit 9
${SIGN} > "$(printf 'a\\033[2J\\nb.png')"; ${SIGN} > ${long}.png
n=10; while [ $n -lt 30 ]; do echo no > n$n.txt; n=$((n + 1)); done
printf 'failed one\\n  a.test.ts:1\\n  no\\n' >> "$HIVE_TESTS_REPORT"
n=0; while [ $n -lt 400 ]; do echo "line $n -----------------------------------------"; n=$((n + 1)); done
exit 1`,
  );
  setEnv(t, "HIVE_FOR_AGENT", "yes");
  const { checkout } = repoWithFile(t);
  const { status, stdout, stderr } = hiveTest(checkout);
  assert.equal(status, 1);
  const why = "its name can't be one of a picture";
  const lines = [leftOut("a␛[2J␊b.png", why), leftOut(`${"b".repeat(99)}…`, why), ...Array.from({ length: 8 }, (_, i) => leftOut(`n${i + 10}.txt`, why)), "And 12 more files."];
  assert.deepEqual(saidOf(stderr), lines);
  assert.equal(existsSync(screensOf(checkout)), false);
  assert.ok(stdout.endsWith("\nThe tests that failed:\n  one\n    a.test.ts:1\n    no\n"), stdout);
  assert.match(stdout, /hive left out \d+ characters here/);
  // FOR_AGENT leaves 2,000 of the 10,000 for what else hive says, and these lines aren't to come out of that.
  assert.ok(stdout.length + lines.join("\n").length + 1 <= 8000, `${stdout.length} and ${lines.join("\n").length}`);
});

const FULL = png("x".repeat(5 * MB - SIGNATURE.length));

/** Each row is what an output says that worker.sh wouldn't, the lines with it, the pictures that are kept, and what is said of the others. */
const FORGED: [what: string, lines: Line[], kept: string[], says: string[]][] = [
  ["a name that leads elsewhere", sent("../out.png", png("a")), [], [leftOut("../out.png", "its name can't be one of a picture")]],
  ["a file that is no PNG", sent("a.png", Buffer.from("no picture")), [], [leftOut("a.png", "it isn't a PNG")]],
  ["two names that differ in capitals", [...sent("b.png", png("first")), ...sent("B.png", png("second"))], ["b.png"], [leftOut("B.png", "another picture has the same name")]],
  ["a picture over 5 MB", sent("a.png", Buffer.concat([FULL, FULL.subarray(0, 1)])), [], [leftOut("a.png", "it is over 5 MB")]],
  ["a 51st picture", Array.from({ length: 51 }, (_, i) => sent(`a${i + 10}.png`, png("a"))).flat(), Array.from({ length: 50 }, (_, i) => `a${i + 10}.png`), [leftOut("a60.png", "there are 50 pictures already")]],
  ["more than 20 MB", ["a", "b", "c", "d", "e"].flatMap((name) => sent(`${name}.png`, name === "e" ? png("") : FULL)), ["a.png", "b.png", "c.png", "d.png"], [leftOut("e.png", "all pictures together would be over 20 MB")]],
  ["a picture with a piece missing", [...sent("a.png", png("x".repeat(100_000))).filter((_, i) => i !== 2), ...sent("b.png", png("b"))], ["b.png"], [leftOut("a.png", "it didn't come back whole")]],
  ["a picture with no piece", sent("a.png", Buffer.alloc(0), 20), [], [leftOut("a.png", "it didn't come back whole")]],
  ["a picture that is longer than its size", sent("a.png", png("longer"), 9), [], [leftOut("a.png", "it didn't come back whole")]],
  ["why none could be kept, with a control character", [...sent("a.png", png("a")), out(`\x1eno-pictures\n${base64("it is\x1b[2J full")}\n\x1e`)], [], ["The pictures of the tests couldn't be kept: it is␛[2J full."]],
];

for (const [what, lines, kept, says] of FORGED) {
  test(`hive test checks again what comes back, and keeps ${kept.length} when the output has ${what}`, async (t) => {
    await tells(t, { lines: [...lines, { code: 0 }] });
    const { checkout } = repoWithFile(t);
    const { said, ended } = startTest(t, checkout);
    assert.equal(await ended, 0, said());
    assert.deepEqual(existsSync(screensOf(checkout)) ? readdirSync(screensOf(checkout)).sort() : [], kept.length === 0 ? [] : [...kept, "run.json"].sort());
    assert.equal(existsSync(path.join(checkout, "out.png")), false);
    assert.deepEqual(saidOf(said()).filter((line) => !line.startsWith("The tests made ")), says);
  });
}

test("when .hive-screens is a link, only the link goes, and what it leads to stays", async (t) => {
  await tells(t, { lines: [...NEW, { code: 0 }] });
  const { checkout } = repoWithFile(t);
  const elsewhere = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-")));
  t.after(() => rmSync(elsewhere, { recursive: true }));
  writeFileSync(path.join(elsewhere, "mine.png"), "mine");
  symlinkSync(elsewhere, screensOf(checkout));
  const { said, ended } = startTest(t, checkout);
  assert.equal(await ended, 0, said());
  assert.deepEqual([readdirSync(elsewhere), readFileSync(path.join(elsewhere, "mine.png"), "utf8")], [["mine.png"], "mine"]);
  assert.equal(realpathSync(screensOf(checkout)), screensOf(checkout));
  assert.ok(readFileSync(path.join(screensOf(checkout), "new.png")).equals(png("new")));
});

test("a run ends as its tests did when its pictures can't be saved, and hive test says why", async (t) => {
  await tells(t, { lines: [...NEW, { code: 3 }] });
  const { checkout } = repoWithFile(t);
  assert.notEqual(process.getuid!(), 0, "root could write it all the same");
  chmodSync(checkout, 0o555);
  try {
    const { said, ended } = startTest(t, checkout);
    assert.equal(await ended, 3, said());
    assert.equal(saidOf(said()).length, 1, said());
    assert.match(saidOf(said())[0]!, /^The pictures of the tests couldn't be kept: EACCES: permission denied, /);
    assert.equal(existsSync(screensOf(checkout)), false);
  } finally {
    chmodSync(checkout, 0o755);
  }
});

/** Each row is a run that goes another way than as one through the dispatcher, and how many times its tests start. */
const NO_FOLDER: [how: "with no dispatcher" | "of a routine" | "in 2 shards" | "with a pinned area beside the rest", starts: number][] = [
  ["with no dispatcher", 1],
  ["of a routine", 1],
  ["in 2 shards", 2],
  ["with a pinned area beside the rest", 2],
];

for (const [how, starts] of NO_FOLDER) {
  test(`the tests of a run ${how} get no folder for pictures, also when hive's environment and the shell's profile name one`, async (t) => {
    const just = 'echo "${HIVE_TESTS_PICTURES-none}" >> given; cat given; mkdir -p "$HOME/given"; cp given "$HOME/given/$$"';
    setEnv(t, "HIVE_TESTS_PICTURES", "/from/hive");
    const homes: string[] = [];
    if (how === "with no dispatcher") homes.push(ownHome(t, just));
    else {
      const home = ownHome(t, just);
      setEnv(t, "SHELL", path.join(commands(t, { shell: 'export HIVE_TESTS_PICTURES=/from/a/profile; exec sh -c "$2"' }), "shell"));
      const { said } = await dispatcherIn(home);
      homes.push(home);
      if (how === "in 2 shards") {
        const mini = otherComputer(t, tokenOf(home));
        startWorker(mini, portOf(home), "mini");
        await until("mini takes runs", () => said().includes(TAKES));
        homes.push(mini.home);
        countedBefore(600);
      }
    }
    const { checkout } = repoWithFile(t, how === "in 2 shards" ? true : undefined, how === "with a pinned area beside the rest" ? "this Mac" : undefined);
    if (how === "of a routine") ofRoutine(homes[0]!, checkout);
    const { said, ended } = startTest(t, checkout);
    assert.equal(await ended, 0, said());
    if (how.startsWith("with a pinned")) assert.ok(said().includes(`${PINNED_AREA} passed`), said());
    const given = homes.flatMap((home) => (existsSync(path.join(home, "given")) ? readdirSync(path.join(home, "given")).map((name) => readFileSync(path.join(home, "given", name), "utf8")) : []));
    assert.deepEqual(given, Array(starts).fill("none\n"), said());
    assert.equal(existsSync(screensOf(checkout)), false);
  });
}

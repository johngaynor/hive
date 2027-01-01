// The tests of which files of the tests' folder for pictures hive test leaves out,
// and what it says of them. They are the same for each place where tests run, and
// a file for each place runs them. What those files share is here too.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hiveTest, repoWithFile, test } from "./dispatching.ts";
import { setEnv } from "./fake-claude.ts";
import type { Where } from "./fake-machines.ts";

/** The 8 bytes that each PNG starts with, as bytes and as the sh of the tests prints them. */
export const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const SIGN = "printf '\\211PNG\\r\\n\\032\\n'";
export const MB = 1024 * 1024;

/** A small PNG, as far as hive looks, with a text in it that tells it from others. */
export const png = (text: string) => Buffer.concat([SIGNATURE, Buffer.from(text)]);

/** Where the pictures of the tests are in a checkout. */
export const screensOf = (checkout: string) => path.join(checkout, ".hive-screens");

/** What hive test says of pictures, one line after another. */
export const saidOf = (said: string) => said.split("\n").filter((line) => /picture|^And \d+ more file|^Nor could those of/.test(line));

export const ONE = "The tests made 1 picture, which is in .hive-screens/.";
export const leftOut = (name: string, why: string) => `Left out of the pictures: ${name}, since ${why}`;

/** The files of an earlier run that withOlder puts in the checkout, each with the text old. */
export const OLDER = ["old.png", "run.json"];

/** Puts pictures of an earlier run in the checkout, and gives that back. */
export function withOlder(checkout: string): string {
  mkdirSync(screensOf(checkout));
  for (const name of OLDER) writeFileSync(path.join(screensOf(checkout), name), "old");
  return checkout;
}

/** Fails when the checkout of withOlder has anything but the pictures of that earlier run. */
export function hasOlder(checkout: string): void {
  assert.deepEqual(readdirSync(screensOf(checkout)).sort(), OLDER);
  for (const name of OLDER) assert.equal(readFileSync(path.join(screensOf(checkout), name), "utf8"), "old");
}

/** Tests that hive test leaves out each file that can't be a picture after a run in that place, and says why. */
export function leavesOut([where, set]: Where): void {
  test(`each file that can't be a picture is left out with why, and those after it still come, after a run ${where}`, async (t) => {
    const small = Array.from({ length: 45 }, (_, i) => `t${i + 10}.png`);
    const sized = (name: string, size: number) => `{ ${SIGN}; head -c ${size - SIGNATURE.length} /dev/zero; } > ${name}`;
    const home = await set(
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
}

/** Tests how many of the files that are left out hive test names after a run in that place, and that an agent's output still fits. */
export function namesTen([where, set]: Where): void {
  test(`of 22 files left out hive test names 10, with no control character, and an agent still gets the tests that failed last, and all of it within 10,000 characters, after a run ${where}`, async (t) => {
    const long = "b".repeat(200);
    await set(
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
}

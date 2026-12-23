// Starts hive: test
// What tests print through the dispatcher comes out of hive test with its colours,
// and with no other sequence that starts with an escape character, since a
// terminal would act on it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { ServerResponse } from "node:http";
import type { TestContext } from "node:test";
import type { Line } from "../../src/runner/reach.ts";
import { CLI, repoWithFile, test, until } from "../dispatching.ts";
import { setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import "../leftovers.ts";

type Stream = "out" | "err";

/** The text in UTF-8, with a character for each byte, as this file compares all of it. */
const bytes = (text: string) => Buffer.from(text).toString("latin1");

/** What a worker tells of tests that print `text`, a character for each byte. */
const printed = (stream: Stream, text: string) => {
  const sent = Buffer.from(text, "latin1").toString("base64");
  return stream === "out" ? { out: sent } : { err: sent };
};

const tell = (to: ServerResponse, ...lines: Line[]) => to.write(lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

/** Runs hive test with a dispatcher that answers so. */
async function hiveTestWith(t: TestContext, answer: (to: ServerResponse) => void) {
  await fakeDispatcher(t, answer);
  const { checkout } = repoWithFile(t);
  const running = spawn(process.execPath, [CLI, "test"], { cwd: checkout, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => running.kill("SIGKILL"));
  const said = { out: "", err: "" };
  running.stdout.on("data", (chunk: Buffer) => (said.out += chunk.toString("latin1")));
  running.stderr.on("data", (chunk: Buffer) => (said.err += chunk.toString("latin1")));
  return { said, ended: once(running, "close").then(([code]) => code as number | null) };
}

/** Each row is what tests print, and what hive test shows of it. */
const KINDS: [what: string, prints: string, shows: string][] = [
  ["OSC that sets the clipboard, ended by BEL", "a\x1b]52;c;aGFja2Vk\x07b", "ab"],
  ["OSC ended by ST", "a\x1b]8;;https://a.test\x1b\\b", "ab"],
  ["OSC with text in UTF-8", bytes("a\x1b]0;é 🎉\x07b"), "ab"],
  ["DCS", "a\x1bP$q\x07m\x1b\\b", "ab"],
  ["APC", "a\x1b_Gf=24;AAAA\x1b\\b", "ab"],
  ["PM", "a\x1b^hidden\x1b\\b", "ab"],
  ["SOS", "a\x1bXhidden\x1b\\b", "ab"],
  ["CSI that clears the line", "a\x1b[2Kb", "ab"],
  ["CSI that clears the screen", "a\x1b[2Jb", "ab"],
  ["CSI that moves the cursor", "a\x1b[1;1Hb", "ab"],
  ["CSI that hides the cursor", "a\x1b[?25lb", "ab"],
  ["CSI with a byte before its last", "a\x1b[2 qb", "ab"],
  ["CSI that ends as a colour does, but is none", "a\x1b[>4;1mb", "ab"],
  ["CSI that a line break breaks off", "a\x1b[2\nKb", "a\nKb"],
  ["CSI that a character breaks off", bytes("a\x1b[2éb"), bytes("aéb")],
  ["an escape that resets the terminal", "a\x1bcb", "ab"],
  ["an escape that saves the cursor", "a\x1b7b", "ab"],
  ["an escape that sets the character set", "a\x1b(0b", "ab"],
  ["an escape before a line break", "a\x1b\nb", "a\nb"],
  ["a sequence inside another", "a\x1b\x1b[2K]52;c;aGk=\x07b", "a]52;c;aGk=\x07b"],
  ["OSC that a colour breaks off", "a\x1b]0;b\x1b[32mc", "a0;b\x1b[32mc"],
  ["DCS that CAN breaks off", "a\x1bPb\x18c", "ab\x18c"],
  ["OSC that SUB breaks off", "a\x1b]0;b\x1ac", "a0;b\x1ac"],
  ...["\x1b[32m", "\x1b[0m", "\x1b[m", "\x1b[1;4;31m", "\x1b[38;5;8m", "\x1b[38:2::1:2:3m"].map((colour): [string, string, string] => [`the colour ${JSON.stringify(colour)}`, `a${colour}b`, `a${colour}b`]),
  ...["é", "🎉", "👩‍💻", "\u06db", "\u06dd", "日本語"].map((text): [string, string, string] => [`${text} in UTF-8`, bytes(text), bytes(text)]), // The last byte of the 4th is 0x9b, and that of the 5th 0x9d.
  ["a byte that isn't UTF-8", "a\xffb", "a\xffb"],
  ["tabs, line breaks and carriage returns", "a\tb\r\nc\rd", "a\tb\r\nc\rd"],
];

/** Comes between two of the texts that the tests print. */
const BETWEEN = "\n=====\n";

/** The text whole, and in two chunks, once for each place where it can be split. */
const chunked = (text: string) => [[text], ...Array.from({ length: text.length - 1 }, (_, i) => [text.slice(0, i + 1), text.slice(i + 1)])];

/** The different ways in which each of KINDS shows in `said`, which has them all, `times` times over. */
function shownIn(said: string, times: number): Record<string, string[]> {
  const parts = said.split(BETWEEN);
  const shown: Record<string, string[]> = {};
  for (let i = 0; i < times; i++) {
    for (const [what, prints] of KINDS) shown[what] = [...new Set([...(shown[what] ?? []), ...parts.splice(0, chunked(prints).length)])];
  }
  assert.deepEqual(parts, [""], "nothing else was printed");
  return shown;
}

/** Each row is who runs the tests, and where the two streams show. */
const RUNS: [what: string, forAgent: boolean][] = [
  ["as it comes", false],
  ["for an agent, from the file that keeps it until the run ends", true],
];

for (const [what, forAgent] of RUNS) {
  test(`hive test shows what tests print through the dispatcher with its colours and text, and no other escape sequence, ${what}`, async (t) => {
    setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
    const lines = (stream: Stream) => KINDS.flatMap(([, prints]) => chunked(prints).flatMap((chunks) => [...chunks, BETWEEN].map((chunk) => printed(stream, chunk))));
    const { said, ended } = await hiveTestWith(t, (to) => {
      tell(to, ...lines("out"), ...lines("err"), { code: 0 });
      to.end();
    });
    assert.equal(await ended, 0, said.err);
    const expected = Object.fromEntries(KINDS.map(([kind, , shows]) => [kind, [shows]]));
    if (forAgent) {
      assert.deepEqual(shownIn(said.out, 2), expected);
      assert.equal(said.err, "");
    } else {
      assert.deepEqual(shownIn(said.out, 1), expected, "on stdout");
      assert.deepEqual(shownIn(said.err, 1), expected, "on stderr");
    }
  });
}

const LONG = "x".repeat(5000);

/** Each row is a sequence that never ends with the text after it, and what shows of them while the tests still run. */
const ENDLESS: [what: string, prints: string, shows: string][] = [
  ["an OSC", `\x1b]52;${LONG}\n`, `52;${LONG}\n`],
  ["a CSI", `\x1b[${"1".repeat(5000)}${LONG}\n`, `${"1".repeat(5000 - 4094)}${LONG}\n`], // The first 4096 bytes go, with its start.
];

for (const stream of ["out", "err"] as const) {
  for (const [what, prints, shows] of ENDLESS) {
    test(`${what} on std${stream} that never ends doesn't hold back what the tests print after it`, async (t) => {
      let to: ServerResponse | undefined;
      const { said, ended } = await hiveTestWith(t, (answer) => {
        to = answer;
        for (let at = 0; at < prints.length; at += 1000) tell(to, printed(stream, prints.slice(at, at + 1000)));
      });
      await until("the text shows while the tests run", () => said[stream] === shows);
      tell(to!, { code: 0 });
      to!.end();
      assert.equal(await ended, 0);
      assert.equal(said[stream], shows);
    });
  }

  test(`the text of a sequence on std${stream} that is still open shows once the tests start again elsewhere, and once they end`, async (t) => {
    const { said, ended } = await hiveTestWith(t, (to) => {
      tell(to, printed(stream, "\x1b]0;one\n"), { back: "They start again." }, printed(stream, "two\n\x1b]0;three\n"), { code: 0 });
      to.end();
    });
    assert.equal(await ended, 0);
    assert.deepEqual(said, stream === "out" ? { out: "0;one\ntwo\n0;three\n", err: "They start again.\n" } : { out: "", err: "0;one\nThey start again.\ntwo\n0;three\n" });
  });
}

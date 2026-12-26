// The text that the user of a chat in Telegram reads of a change that Claude asks
// for. chat-guard.test.ts has which change is refused, and why.
// Starts hive: none
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { changeOf } from "../../src/agent/chat-change.ts";

const LINES = "one\ntwo\nthree\nfour\nfive\n";
const NO_BREAK = "\\ No newline at end of file";
/** Enough lines out and in that no table of a diff is made of them. The one in the middle is the same in each, which a table would find. */
const many = (what: string) => Array.from({ length: 2101 }, (_, at) => (at === 1050 ? "same" : `${what} ${at}`));

/** Each row is what the file has, or null when it isn't there, the call's input beside the path, which is a Write's when it has `content`, and what the user reads under the path. */
const CHANGES: [what: string, before: string | null, input: Record<string, unknown>, text: string][] = [
  ["one line, of which only a part is given", "Teh app\nruns.\n", { old_string: "Teh", new_string: "The" }, "Line 1:\n-Teh app\n+The app"],
  ["every place with replace_all", "a x\nb\nc x x\n", { old_string: "x", new_string: "y", replace_all: true }, "Line 1:\n-a x\n+a y\n\nLine 3:\n-c x x\n+c y y"],
  ["several places in a Write, with lines out, in and both", LINES, { content: "zero\none\ntwo\n3\nfour\n" }, "Line 1:\n+zero\n\nLine 3:\n-three\n+3\n\nLine 5:\n-five"],
  ["lines that are only added in the middle", LINES, { old_string: "two\n", new_string: "two\n2a\n2b\n" }, "Line 3:\n+2a\n+2b"],
  ["a line that is only added at the end", LINES, { old_string: "five\n", new_string: "five\nsix\n" }, "Line 6:\n+six"],
  ["a line that is taken out", LINES, { old_string: "two\n", new_string: "" }, "Line 2:\n-two"],
  ["a Write that leaves nothing", "one\ntwo\n", { content: "" }, "Line 1:\n-one\n-two"],
  ["a new file by Write", null, { content: "one\n\ntwo\n" }, "Line 1:\n+one\n+\n+two"],
  ["a new file by Edit", null, { old_string: "", new_string: "one\n" }, "Line 1:\n+one"],
  ["a new file with nothing in it", null, { content: "" }, "It is empty."],
  ["a file that was empty", "", { old_string: "", new_string: "one\n" }, "Line 1:\n+one"],
  ["a last line that gets a line break", "one\ntwo", { content: "one\ntwo\n" }, `Line 2:\n-two\n${NO_BREAK}\n+two`],
  ["a last line that has none before and after", "one\ntwo", { old_string: "two", new_string: "2" }, `Line 2:\n-two\n${NO_BREAK}\n+2\n${NO_BREAK}`],
  ["lines that end in CRLF, which Claude reads as LF", "one\r\ntwo\r\nthree\r\n", { old_string: "one\ntwo", new_string: "one\n2\n2a" }, "Line 2:\n-two\r\n+2\r\n+2a\r"],
  ["a line break put into one line of a file with CRLF", "one\r\ntwo\r\n", { old_string: "two", new_string: "2\n2a" }, "Line 2:\n-two\r\n+2\r\n+2a\r"],
  ["a new_string with a pattern of replace in it", "one\n", { old_string: "one", new_string: "$&$1$$" }, "Line 1:\n-one\n+$&$1$$"],
  ["more lines than a diff is made of", `first\n${many("old").join("\n")}\nlast\n`, { content: `first\n${many("new").join("\n")}\nlast\n` }, ["Line 2:", ...many("old").map((line) => `-${line}`), ...many("new").map((line) => `+${line}`)].join("\n")],
];
for (const [what, before, input, text] of CHANGES) {
  test(`a change shows its file and each line out and in: ${what}`, (t) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-change-")));
    t.after(() => rmSync(folder, { recursive: true }));
    const file = path.join(folder, "README.md");
    if (before !== null) writeFileSync(file, before);
    const change = changeOf("content" in input ? "Write" : "Edit", { file_path: file, ...input });
    const seen = before === null ? "none" : createHash("sha256").update(before).digest("hex");
    assert.deepEqual(change, { text: `${file}${before === null ? " (new file)" : ""}\n\n${text}`, seen });
  });
}

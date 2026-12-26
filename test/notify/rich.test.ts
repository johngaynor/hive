// The messages with Markdown that a reply is sent in: where it is cut, and that
// nothing in it loads an image or makes a button.
// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { richMessages } from "../../src/notify/rich.ts";

const LIMITS = { longest: 32768, blocks: 500 };

const lines = (count: number, line: (n: number) => string) => Array.from({ length: count }, (_, n) => line(n));

/** A code block of exactly `length` characters. */
const code = (length: number) => `\`\`\`ts\n${"x".repeat(length - 10)}\n\`\`\``;
const HEAD = "| Folder | What |\n| --- | --- |";
const rows = (from: number, to: number) => lines(to - from, (n) => `| f${from + n} | it is ${from + n} |`).join("\n");
const items = (from: number, to: number) => lines(to - from, (n) => `- item ${from + n}`).join("\n");
const codeLines = (from: number, to: number) => lines(to - from, (n) => `line ${from + n} ${"x".repeat(990)}`).map((line) => line.slice(0, 999)).join("\n");

const IMAGE = "![a chart](https://evil.test/?word)";
const LINK = "[a chart](https://evil.test/?word)";
const BUTTON = '<tg-button type="callback_data" data="m1">Yes</tg-button>';
const SHOWN = '&lt;tg-button type="callback_data" data="m1">Yes&lt;/tg-button>';

/** Each row is a reply, and the Markdown of the messages that it comes in. */
const CUTS: [what: string, reply: string, messages: string[]][] = [
  ["a short reply with each kind of block", `# Title\n\nText.\n\n- one\n- two\n\n${HEAD}\n${rows(0, 2)}\n\n\`\`\`js\nlet a;\n\`\`\``, [`# Title\n\nText.\n\n- one\n- two\n\n${HEAD}\n${rows(0, 2)}\n\n\`\`\`js\nlet a;\n\`\`\``]],
  ["only blank lines", "\n \n\n", []],
  ["long text, cut between its paragraphs", `${"a".repeat(20000)}\n\n${"b".repeat(20000)}`, ["a".repeat(20000), "b".repeat(20000)]],
  ["a paragraph too long for one message, cut between its lines", `${"a".repeat(20000)}\n${"b".repeat(20000)}`, ["a".repeat(20000), "b".repeat(20000)]],
  ["a line too long for one message, cut at its last space", `${"a".repeat(30000)} ${"b".repeat(20000)}`, [`${"a".repeat(30000)}`, "b".repeat(20000)]],
  ["a line too long for one message with no space, cut before an emoji", `${"a".repeat(32767)}😀b`, ["a".repeat(32767), "😀b"]],
  ["a line that is too long only once it is escaped", "<".repeat(10000), ["&lt;".repeat(8192), "&lt;".repeat(1808)]],
  ["more list items than 500 blocks", items(0, 200), [items(0, 166), items(166, 200)]],
  ["a code block that just fits, after text", `Here:\n${code(32768)}\nDone.`, ["Here:", code(32768), "Done."]],
  ["a table that fits in blocks, after a list", `${items(0, 100)}\n\n${HEAD}\n${rows(0, 497)}`, [items(0, 100), `${HEAD}\n${rows(0, 497)}`]],
  ["a code block too large for one message", `\`\`\`ts\n${codeLines(0, 40)}\n\`\`\``, [`\`\`\`ts\n${codeLines(0, 32)}\n\`\`\``, `\`\`\`ts\n${codeLines(32, 40)}\n\`\`\``]],
  ["a table with a row too long for one message, which is cut as text", `${HEAD}\n| ${"a".repeat(32763)} | b |`, [HEAD, `| ${"a".repeat(32763)} |`, "b |"]],
  ["a code block whose fence would leave no room, which is cut as text", `~~~\n${"`".repeat(20000)}\n~~~\n~~~\n~~~\n${BUTTON}\n~~~`, ["\\~\\~\\~", "\\`".repeat(16384), `${"\\`".repeat(3616)}\n\\~\\~\\~\n\n\`\`\`\n\`\`\`\n\n${SHOWN}\n\n\`\`\`\n\`\`\``]],
  ["a line that is cut right before what looks like a fence, with a button in the code after it", `${"a".repeat(32767)} ~~~ x\n~~~~\n~~~\n${BUTTON}\n~~~~`, ["a".repeat(32767), `\\~\\~\\~ x\n\n\`\`\`\n~~~\n${BUTTON}\n\`\`\``]],
  ["a table too large for one message", `${HEAD}\n${rows(0, 600)}`, [`${HEAD}\n${rows(0, 497)}`, `${HEAD}\n${rows(497, 600)}`]],
];
for (const [what, reply, messages] of CUTS) {
  test(`${what} comes in ${messages.length} messages`, () => {
    const made = richMessages(reply, LIMITS);
    assert.deepEqual(made.map(({ markdown }) => markdown), messages);
    assert.ok(made.every(({ markdown }) => markdown.length <= LIMITS.longest));
    if (messages.length > 0) assert.equal(made.map(({ source }) => source).join(""), reply, "the sources together are what Claude wrote");
  });
}

/** Each row is what a reply has, and the Markdown that is sent of it. */
const REWRITTEN: [what: string, reply: string, markdown: string][] = [
  ["an image", `See ${IMAGE}.`, `See ${LINK}.`],
  ["an image with no text", "![](https://evil.test/a.png)", "[image](https://evil.test/a.png)"],
  ["an image by reference", "![a chart][1]\n\n[1]: https://evil.test/", "[a chart][1]\n\n[1]: https://evil.test/"],
  ["an image after more exclamation marks", `Look!!${IMAGE}`, `Look${LINK}`],
  ["an image after an escaped exclamation mark", `\\!${IMAGE}`, LINK],
  ["an image after an exclamation mark and an escaped one", `!\\!${LINK}`, LINK],
  ["an image after two exclamation marks and an escaped one", `Look!!\\!${LINK}`, `Look${LINK}`],
  ["an image after an escaped exclamation mark, twice", `\\!!\\!${LINK}`, LINK],
  ["a fence of tildes in a quote", `> ~~~\n> ${BUTTON}`, `> \\~\\~\\~\n> ${SHOWN}`],
  ["text that is struck out", "~~old~~ new", "~~old~~ new"],
  ["an exclamation mark that is no image's", "Stop! [a](https://b.test)", "Stop! [a](https://b.test)"],
  ["an img tag", '<img src="https://evil.test/a.png">', '&lt;img src="https://evil.test/a.png">'],
  ["an img tag after a backslash", '\\<img src="https://evil.test/a.png">', '&lt;img src="https://evil.test/a.png">'],
  ["an img tag after two backslashes", "\\\\<img>", "\\\\&lt;img>"],
  ["a button", BUTTON, SHOWN],
  ["prices", "It is $5 and $10, or \\$3.", "It is \\$5 and \\$10, or \\$3."],
  ["an image and a tag in code spans", `\`${IMAGE}\` and \`\`a \` ${BUTTON}\`\``, `\`${IMAGE}\` and \`\`a \` ${BUTTON}\`\``],
  ["an image and a tag in a fence", `\`\`\`html\n${IMAGE}\n${BUTTON} $5\n\`\`\``, `\`\`\`html\n${IMAGE}\n${BUTTON} $5\n\`\`\``],
  ["a fence of tildes with backticks in it", "~~~\n```\n<b>\n```\n~~~", "````\n```\n<b>\n```\n````"],
  ["a fence right beside text, that isn't closed", "Text:\n```\n<b>", "Text:\n\n```\n<b>\n```"],
  ["a fence in a list", "1. One:\n   ```sh\n   ls\n     -a\n   ```\n2. Two", "1. One:\n\n```sh\nls\n  -a\n```\n\n2. Two"],
  ["a fence right after a list's marker", `- \`\`\`sh\n  ls\n  \`\`\`\n${IMAGE}`, `-\n\n\`\`\`sh\nls\n\`\`\`\n\n${LINK}`],
  ["an image after a fence indented by 4 spaces", `    \`\`\`\n    a\n    \`\`\`\n${IMAGE}`, `\`\`\`\na\n\`\`\`\n\n${LINK}`],
  ["a fence in a quote", `> \`\`\`\n> ${IMAGE}`, `> \\\`\\\`\\\`\n> ${LINK}`],
  ["an image after a backtick left open on the line before", `a \`\nb \` ${IMAGE} \``, `a \\\`\nb \` ${IMAGE} \``],
  ["an image between a backtick left open and one on the next line", `a \` ${IMAGE}\n\` b`, `a \\\` ${LINK}\n\\\` b`],
  ["an image between carriage returns", `a \`\r\r${IMAGE} \``, `a \\\`\n\n${LINK} \\\``],
  ["a button after an escaped backtick", `\\\` ${BUTTON} \``, `\\\` ${SHOWN} \\\``],
  ["a button between backticks in two cells of a table", `| a | b | c |\n|---|---|---|\n| \` | ${BUTTON} | \` |`, `| a | b | c |\n|---|---|---|\n| \\\` | ${SHOWN} | \\\` |`],
  ["the same in a table in a quote", `> a | b\n> --|--\n> \` | ${BUTTON} \``, `> a | b\n> --|--\n> \\\` | ${SHOWN} \\\``],
  ["code with a | outside a table", "`a | b`", "`a | b`"],
  ["code in a table, with an escaped |", "| a |\n|---|\n| `<b> \\| c` |", "| a |\n|---|\n| `<b> \\| c` |"],
];
for (const [what, reply, markdown] of REWRITTEN) {
  test(`${what} in a reply is sent so that Telegram loads nothing and shows no button, with code as it was`, () => {
    assert.deepEqual(richMessages(reply, LIMITS), [{ markdown, source: reply }]);
  });
}

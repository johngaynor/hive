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
/** The image and the button as they are sent in code. */
const IMAGE_CODE = "&#33;&#91;a chart&#93;&#40;https&#58;&#47;&#47;evil&#46;test&#47;&#63;word&#41;";
const BUTTON_CODE = "&#60;tg&#45;button type&#61;&#34;callback&#95;data&#34; data&#61;&#34;m1&#34;&#62;Yes&#60;&#47;tg&#45;button&#62;";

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
  ["a nested list cut in its middle, which goes on with no indentation, as it would be code with it", `- top\n${items(0, 200).replace(/^/gm, "    ")}`, [`- top\n${items(0, 165).replace(/^/gm, "    ")}`, items(165, 200)]],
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
  ["an image and a tag in code spans", `\`${IMAGE}\` and \`\`a \` ${BUTTON}\`\``, `<code>${IMAGE_CODE}</code> and <code>a &#96; ${BUTTON_CODE}</code>`],
  ["code with nothing in it that could do something", "`a_b *c*` and `` ` ``", "`a_b *c*` and `` ` ``"],
  ["a price in code", "`$5`", "<code>&#36;5</code>"],
  ["a button after a backtick in a link's address", `[diff](https://b.test/\`)${BUTTON}\``, `[diff](https://b.test/<code>&#41;${BUTTON_CODE}</code>`],
  ["an image after a backtick in a link's title", `[a](/u "\`")${IMAGE}\``, `[a](/u "<code>&#34;&#41;${IMAGE_CODE}</code>`],
  ["a button after a backtick in a link's title that began on the line before", `[a](/u "b\n\`")${BUTTON}\``, `[a](/u "b\n<code>&#34;&#41;${BUTTON_CODE}</code>`],
  ["a button after a backtick in a reference's label", `[\`]: /u\n[\`] ${BUTTON}\``, `[\\\`]: /u\n[<code>&#93; ${BUTTON_CODE}</code>`],
  ["an image after a backtick in a footnote's label", `[^\`]: ${IMAGE}\``, `[^<code>&#93;&#58; ${IMAGE_CODE}</code>`],
  ["a button after a backtick in an address", `https://b.test/\`${BUTTON}\``, `https://b.test/<code>${BUTTON_CODE}</code>`],
  ["an image and a tag in a fence", `\`\`\`html\n${IMAGE}\n${BUTTON} $5\n\`\`\``, `\`\`\`html\n${IMAGE}\n${BUTTON} $5\n\`\`\``],
  ["a fence of tildes with backticks in it", "~~~\n```\n<b>\n```\n~~~", "````\n```\n<b>\n```\n````"],
  ["a fence right beside text, that isn't closed", "Text:\n```\n<b>", "Text:\n\n```\n<b>\n```"],
  ["a fence in a list", "1. One:\n   ```sh\n   ls\n     -a\n   ```\n2. Two", "1. One:\n\n```sh\nls\n  -a\n```\n\n2. Two"],
  ["what is after a fence in a list", "1. Install:\n    ```sh\n    ls\n    ```\n    Then run **build** for $5.\n    - one\n      - two\n2. Next", "1. Install:\n\n```sh\nls\n```\n\nThen run **build** for \\$5.\n- one\n  - two\n\n2. Next"],
  ["what is after a fence in a list, between blank lines and with tabs", "- a\n\n\t```\n\tb\n\t```\n\n\tThen this.\n\n\t| c |\n\t|---|\n\t| d |\n\n- e", "- a\n\n```\nb\n```\n\nThen this.\n\n| c |\n|---|\n| d |\n\n- e"],
  ["a fence right after a list's marker", `- \`\`\`sh\n  ls\n  \`\`\`\n${IMAGE}`, `-\n\n\`\`\`sh\nls\n\`\`\`\n\n${LINK}`],
  ["an image after a fence indented by 4 spaces", `    \`\`\`\n    a\n    \`\`\`\n${IMAGE}`, `\`\`\`\na\n\`\`\`\n\n${LINK}`],
  ["a fence in a quote", `> \`\`\`\n> ${IMAGE}`, `> \\\`\\\`\\\`\n> ${LINK}`],
  ["an image after a backtick left open on the line before", `a \`\nb \` ${IMAGE} \``, `a \\\`\nb <code>${IMAGE_CODE}</code>`],
  ["an image between a backtick left open and one on the next line", `a \` ${IMAGE}\n\` b`, `a \\\` ${LINK}\n\\\` b`],
  ["an image between carriage returns", `a \`\r\r${IMAGE} \``, `a \\\`\n\n${LINK} \\\``],
  ["a button after an escaped backtick", `\\\` ${BUTTON} \``, `\\\` ${SHOWN} \\\``],
  ["a button between backticks in two cells of a table", `| a | b | c |\n|---|---|---|\n| \` | ${BUTTON} | \` |`, `| a | b | c |\n|---|---|---|\n| \\\` | ${SHOWN} | \\\` |`],
  ["the same in a table with a form feed and a vertical tab under its header", `| a | b | c |\n|\f---|---\v|---|\n| \` | ${BUTTON} | \` |`, `| a | b | c |\n|\f---|---\v|---|\n| \\\` | ${SHOWN} | \\\` |`],
  ["the same in a table in a quote", `> a | b\n> --|--\n> \` | ${BUTTON} \``, `> a | b\n> --|--\n> \\\` | ${SHOWN} \\\``],
  ["code with a | outside a table", "`a | b`", "`a | b`"],
  ["code with a | right above a line", "Use `a | b`:\n---", "Use `a | b`:\n---"],
  ["code with an escaped | and a $ right above a table", `Run \`a\\|b$\`:\n${HEAD}\n| \`c\\|d$\` | e |`, `Run <code>a&#92;&#124;b&#36;</code>:\n${HEAD}\n| <code>c&#124;d&#36;</code> | e |`],
  ["indented code with a tag between backticks, which counts as text", "Do this:\n\n    a `<b>`", "Do this:\n\n    a <code>&#60;b&#62;</code>"],
  ["code in a table, with an escaped |", "| a |\n|---|\n| `<b> \\| c` |", "| a |\n|---|\n| <code>&#60;b&#62; &#124; c</code> |"],
];
for (const [what, reply, markdown] of REWRITTEN) {
  test(`${what} in a reply is sent so that Telegram loads nothing and shows no button, with code as it was`, () => {
    assert.deepEqual(richMessages(reply, LIMITS), [{ markdown, source: reply }]);
    const outside = markdown.replace(/^(`{3,}).*\n[^]*?^\1$/gm, ""); // Whatever Telegram takes for inline code, nothing outside a code block can do anything.
    assert.doesNotMatch(outside, /<(?!\/?code>)|!\[/);
  });
}

// Starts hive: none
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { readFactory } from "../../src/factory/factory.ts";
import { copyOfFactory } from "../fake-claude.ts";

const EXTRA = '<slot name="extra" description="More, such as a > b."/>';
const HOW = '<slot name="how">\n<default>\nWrite it\n  well.\n</default>\n</slot>';
const LINK = '<choice name="link" default="alone">\n<when value="alone" description="Alone.">\nPut nothing before it.\n</when>\n<when value="closes">\nPut `Closes` before it.\n</when>\n</choice>';

/** Each row is the text of a step's prompt file, and what the step's prompt then is. */
const READ: [what: string, text: string, gives: string][] = [
  ["no parameter", "One.  \n\n\n\tTwo\r\n<b>\n", "One.  \n\n\n\tTwo\r\n<b>"],
  ["what looks like a tag and is text", "A `<slot>` or <slot name=\"a\"/>.\n<default branch>\n- <slot name=\"b\"/>\n<slots>\n<when it fails>\n</default-branch>", "A `<slot>` or <slot name=\"a\"/>.\n<default branch>\n- <slot name=\"b\"/>\n<slots>\n<when it fails>\n</default-branch>"],
  ["a placeholder of a tag's name and other words", "<slot name>\n<choice of colour>\n<default branch> = main, a/>b\n<Slot name=\"a\"/>", "<slot name>\n<choice of colour>\n<default branch> = main, a/>b\n<Slot name=\"a\"/>"],
  ["a slot with a default", `One. \n${HOW}\nTwo.\n\n\nThree.`, "One. \nWrite it\n  well.\nTwo.\n\n\nThree."],
  ["a choice", `One.\n\n${LINK}\n\nTwo.`, "One.\n\nPut nothing before it.\n\nTwo."],
  ["a choice of another arm", `One.\n${LINK.replace("alone", "closes")}\nTwo.`, "One.\nPut `Closes` before it.\nTwo."],
  ["line ends of Windows", `One.\n\n${EXTRA}\n\n${HOW}\nTwo.`.replaceAll("\n", "\r\n"), "One.\n\nWrite it\n  well.\nTwo.".replaceAll("\n", "\r\n")],
  ["tags indented under a list item", `- One.\n${HOW.replace(/^/gm, "  ")}\n- Two.`, "- One.\n  Write it\n    well.\n- Two."],
  ["tags in a code block", `\`\`\`\n${HOW}\n\`\`\``, "```\nWrite it\n  well.\n```"],
  ["values in single quotes", `One.\n${LINK.replaceAll('"', "'")}\nTwo.`, "One.\nPut nothing before it.\nTwo."],
  ["an attribute that hive doesn't know", 'One.\n<slot name="a" kind="text"/>\nTwo.', "One.\nTwo."],
  ["an empty arm", 'One.\n\n<choice name="a" default="none">\n<when value="none"/>\n<when value="some">\nSome.\n</when>\n</choice>\n\nTwo.', "One.\n\nTwo."],
  ["an empty default", 'One.\n\n<slot name="a">\n<default>\n</default>\n</slot>\n\nTwo.', "One.\n\nTwo."],
  ["nothing given, with a blank line on each side", `One.\n\n${EXTRA}\n\nTwo.`, "One.\n\nTwo."],
  ["nothing given, with a blank line before", `One.\n\n${EXTRA}\nTwo.`, "One.\n\nTwo."],
  ["nothing given, with a blank line after", `One.\n${EXTRA}\n\nTwo.`, "One.\n\nTwo."],
  ["nothing given, with no blank line", `One.\n${EXTRA}\nTwo.`, "One.\nTwo."],
  ["nothing given twice in a row", `One.\n\n${EXTRA}\n\n<slot name="more"/>\n\nTwo.`, "One.\n\nTwo."],
  ["nothing given at its start and its end", `${EXTRA}\n\nOne.\n\n<slot name="more"/>\n`, "One."],
];

for (const [what, text, gives] of READ) {
  test(`a prompt with ${what} is read with its defaults, and all else as it is`, (t) => {
    const folder = copyOfFactory(t);
    writeFileSync(path.join(folder, "stages/pr.md"), text);
    assert.equal(readFactory(folder).steps.pr!.prompt, gives);
  });
}

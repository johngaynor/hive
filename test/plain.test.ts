import assert from "node:assert/strict";
import { test } from "node:test";
import { plain as drawnPlain } from "../herdr/mods/hive/plain.js";
import { plain } from "../src/plain.ts";

const ORDINARY = "Café, naïve\n\t👩‍💻 🎉\n日本語\nمرحبا";

const TEXTS: [what: string, text: string, shown: string][] = [
  ["NUL", "a\u0000b", "a␀b"],
  ["a bell", "a\u0007b", "a␇b"],
  ["a backspace", "a\bb", "a␈b"],
  ["an escape", "a\u001b[2Kb", "a␛[2Kb"],
  ["the last that has a picture in order", "a\u001fb", "a␟b"],
  ["delete", "a\u007fb", "a␡b"],
  ["the first of those with no picture", "a\u0080b", "a�b"],
  ["an escape code in one character", "a\u009b2Kb", "a�2Kb"],
  ["the last of those with no picture", "a\u009fb", "a�b"],
  ["a lone carriage return", "a\rb", "a␍b"],
  ["a line break of two characters", "a\r\nb", "a\nb"],
  ["a carriage return before such a line break", "a\r\r\nb", "a␍\nb"],
  ["accents, emoji, tabs, line breaks and other languages", ORDINARY, ORDINARY],
];
for (const [what, text, shown] of TEXTS) {
  test(`plain text shows ${what} as it should`, () => assert.equal(plain(text), shown));
}

test("the panel's signs for control characters are those that hive prints", () => {
  const all = Array.from({ length: 0x100 }, (_, code) => `a${String.fromCharCode(code)}b`).join("") + "\r\n␛é🐝";
  assert.equal(drawnPlain(all), plain(all));
});

// Makes text that others wrote safe to print, since a terminal acts on the
// control characters in it, and some of those hide what was printed before.
// Also has inOneLine, which does the same for line breaks and tabs, nth, which
// words a place in line the same way wherever hive says one, and quoted, which
// makes text one word of a shell line.

/** The text with a visible sign in place of each control character but line breaks and tabs, such as `␛` for escape. */
export function plain(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(/[^\P{Cc}\n\t]/gu, (character) => {
    const code = character.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code); // Unicode has a picture of each, in the same order.
    return code === 0x7f ? "␡" : "�"; // Those after delete have no picture.
  });
}

/** The text with a visible sign in place of each line break and tab, which plain leaves, and of a carriage return at its end, which plain would take for part of the line break that hive puts after it. It is for a line of hive's with text in it that others wrote, such as a name in a shared repo, since what follows a line break there would pass for a line of hive's own. */
export function inOneLine(text: string): string {
  return text.replaceAll("\n", "␊").replaceAll("\t", "␉").replace(/\r$/, "␍");
}

/** Such as 2nd. */
export function nth(n: number): string {
  const ending = { one: "st", two: "nd", few: "rd" }[new Intl.PluralRules("en", { type: "ordinal" }).select(n) as string] ?? "th";
  return `${n}${ending}`;
}

/** Quotes it for any shell that a machine may have. A \ goes outside the quotes too, since fish gives it a meaning inside them. */
export function quoted(text: string): string {
  return `'${text.replace(/['\\]/g, (mark) => `'\\${mark}'`)}'`;
}

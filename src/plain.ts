// Makes text that others wrote safe to print, since a terminal acts on the
// control characters in it, and some of those hide what was printed before.
// Also has nth, which words a place in line the same way wherever hive says one.

/** The text with a visible sign in place of each control character but line breaks and tabs, such as `␛` for escape. */
export function plain(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(/[^\P{Cc}\n\t]/gu, (character) => {
    const code = character.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code); // Unicode has a picture of each, in the same order.
    return code === 0x7f ? "␡" : "�"; // Those after delete have no picture.
  });
}

/** Such as 2nd. */
export function nth(n: number): string {
  const ending = { one: "st", two: "nd", few: "rd" }[new Intl.PluralRules("en", { type: "ordinal" }).select(n) as string] ?? "th";
  return `${n}${ending}`;
}

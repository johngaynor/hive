// Signs for the control characters in text that others wrote, for a part of the panel
// that draws a name which it also goes by as it is, so that its reader can't print the
// signs in its place. It is `plain` of src/plain.ts, which Herdr can't load, and
// test/plain.test.ts holds the two to the same. It imports nothing of Herdr's.

/**
 * The text with a visible sign in place of each control character but line breaks and tabs, such as `␛` for escape.
 * @param {string} text
 */
export function plain(text) {
  return text.replaceAll("\r\n", "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (character) => {
    const code = character.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code);
    return code === 0x7f ? "␡" : "�";
  });
}

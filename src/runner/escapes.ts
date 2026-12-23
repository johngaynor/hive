// Takes the control sequences that start with an escape character out of what
// tests print through the dispatcher, but for colours, since a terminal acts on
// them: some hide what was printed before, and one sets the clipboard. Those that
// start with a control character of their own, such as U+009B, still come through.
// plain in src/plain.ts, which shows each control character as a sign, would lose
// the colours too.

/** How many bytes of a sequence are read, at most, before it counts as one that never ends. docs/tests.md names it too. */
const LONGEST = 4096;

/** What a string sequence starts with: DCS, SOS, OSC, PM and APC. */
const OPENS = /^\x1b[PX\]^_]/;

/** What each kind of sequence has between its start and its end. In a string sequence, CAN, SUB and escape end it too, as in a terminal, and BEL ends only an OSC. */
const [OSC_BODY, STRING_BODY, CSI_BODY, OTHER_BODY] = [/[^\x07\x18\x1a\x1b]*/y, /[^\x18\x1a\x1b]*/y, /[ -?]*/y, /[ -/]*/y];

const COLOUR = /^\x1b\[[\d;:]*m$/;

/** Reads one stream of what one start of the tests prints, a chunk at a time. Each character of the text is a byte, as in latin1. */
export interface EscapeReader {
  /** The text with no sequence in it that starts with an escape character, but for colours. One that has come only in part is kept for the next text. */
  read: (text: string) => string;
  /** What is to show of a sequence that is still kept, when nothing more comes. */
  rest: () => string;
}

/**
 * Only a whole colour keeps its escape character, so what is around something that
 * was taken out never makes a new sequence. A string sequence that doesn't end as
 * it should loses only its start, and the rest of it shows as text, so that it
 * can't hide what the tests print after it.
 */
export function escapeReader(): EscapeReader {
  let part = "";
  return {
    read: (chunk) => {
      const text = part + chunk;
      part = "";
      let shown = "";
      let at = 0;
      for (;;) {
        const start = text.indexOf("\x1b", at);
        if (start === -1) return shown + text.slice(at);
        shown += text.slice(at, start);
        const end = endOf(text, start);
        if (end === null) {
          part = text.slice(start);
          return shown;
        }
        const sequence = text.slice(start, end);
        if (COLOUR.test(sequence)) shown += sequence;
        at = end;
      }
    },
    rest: () => {
      const left = OPENS.test(part) ? part.slice(2).replace("\x1b", "") : ""; // An escape can only be its last character.
      part = "";
      return left;
    },
  };
}

/** Where what is to be taken out at `start`, where an escape character is, ends in `text`, or null when more has to come to tell. */
function endOf(text: string, start: number): number | null {
  const second = text[start + 1];
  if (second === undefined) return null;
  const from = start + 2;
  if (OPENS.test(text.slice(start, from))) {
    const end = after(second === "]" ? OSC_BODY : STRING_BODY, text, from);
    if (end - start >= LONGEST) return from;
    if (end === text.length) return null;
    if (text[end] === "\x07") return end + 1;
    if (text[end] !== "\x1b") return from;
    if (end + 1 === text.length) return null;
    return text[end + 1] === "\\" ? end + 2 : from;
  }
  const end = second === "[" ? after(CSI_BODY, text, from) : after(OTHER_BODY, text, start + 1);
  if (end - start >= LONGEST) return start + LONGEST;
  if (end === text.length) return null;
  return /[0-~]/.test(text[end]!) ? end + 1 : end; // Any other character isn't part of it.
}

/** Where what `body` takes from `at` on ends. */
function after(body: RegExp, text: string, at: number): number {
  body.lastIndex = at;
  body.test(text);
  return body.lastIndex;
}

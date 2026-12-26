// Makes the messages with Markdown that a reply of Claude is sent in. Telegram also
// takes images, buttons and other HTML in Markdown. It would load an image from its
// address, which can carry what Claude read, and a button could act as one of hive's
// own. So nothing of these is left but in a code block. Code between backticks with
// one of these in it is sent so that it does nothing also where Telegram doesn't
// take it for code.

import { cutTo } from "./notifier.ts";

/** The most that one message can have. */
export interface Limits {
  /** In characters, as a string's `length` counts them. */
  longest: number;
  blocks: number;
}

/** A message of a reply: its Markdown for the service, and the part of what Claude wrote that it is made of. */
export interface RichMessage {
  markdown: string;
  source: string;
}

interface Line {
  /** As Claude wrote it, with its line break. */
  raw: string;
  /** As it is sent, with none. */
  body: string;
  /** How many blocks it counts as. */
  blocks: number;
}

/** What is cut only when it doesn't fit in a message: a code block, a table, or a run of other lines. */
interface Unit {
  lines: Line[];
  /** What it begins and ends with in each message that has a part of it, such as the fence. */
  open: string[];
  close: string[];
  /** What Claude wrote of these. */
  rawOpen: string;
  rawClose: string;
  /** The blocks that it counts as beside those of its lines. */
  blocks: number;
  /** Whether it stands between blank lines. */
  isApart: boolean;
  /** Makes what is sent of a part of a line. */
  sent: (text: string) => string;
}

/** Each line, with its line break. A carriage return alone ends one too, as in Markdown. */
const LINE = /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g;

/** The start of a code block: its indentation, a list's marker if it comes right after one, the fence and the rest, where a fence of backticks can have none. */
const FENCE = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})(.*)$/;

/** The line under the header of a table. As in GitHub's Markdown, a vertical tab and a form feed count as spaces there. */
const DELIMITER = /^[ \t\v\f]*\|?[ \t\v\f]*:?-+:?[ \t\v\f]*(?:\|[ \t\v\f]*:?-+:?[ \t\v\f]*)*\|?[ \t\v\f]*$/;

/** A line that may be that one, also of a table in a list or a quote. */
const MAY_DELIMIT = /^(?=.*-)[ \t\v\f>|:\-*+\d.)]*$/;

/** What would do something in code between backticks if Telegram didn't take it for code. */
const RISKY = /<|!\[|\$/;

/** The messages that `text` is sent in, each within `limits` as far as hive can count. A blank one is left out. */
export function richMessages(text: string, limits: Limits): RichMessage[] {
  const messages: RichMessage[] = [];
  let [markdown, source, blocks, isApart] = ["", "", 0, false];
  /** The least indentation of the lines since the message began, or since its last code block, or null before the first. A list that they are in is broken off there, and with their indentation they would be code. */
  let base: number | null = null;
  const end = () => {
    if (markdown.trim() !== "") messages.push({ markdown: markdown.trimEnd(), source });
    else if (messages.length > 0) messages.at(-1)!.source += source;
    [markdown, source, blocks, isApart, base] = ["", "", 0, false, null];
  };
  /** The line without that indentation. It is never longer than before with the lines before it, since a blank line is added only once one of these has lost some. */
  const outdented = (line: string, nth: number) => {
    if (isBlank(line)) return line;
    const indent = widthOf(/^[ \t]*/.exec(line)![0]);
    // A numbered item right after text would go on with that text.
    const isNext = base !== null && indent < base && /^[ \t]*\d{1,9}[.)]/.test(line) && (nth > 0 || !markdown.endsWith("\n"));
    base = Math.min(base ?? indent, indent);
    return `${isNext ? "\n" : ""}${withoutIndent(line, base)}`;
  };
  const add = (unit: Unit, lines: Line[], raw: string) => {
    source += raw;
    const body = unit.isApart ? bodyOf(unit, lines) : bodyOf(unit, lines).split("\n").map(outdented).join("\n");
    if (unit.isApart) base = null;
    if (body === "" && isApart) return; // The blank line after a code block comes with what is next.
    markdown = markdown === "" ? body : unit.isApart || isApart ? `${markdown.replace(/\n+$/, "")}\n\n${body}` : `${markdown}\n${body}`;
    blocks += blocksOf(unit, lines);
    isApart = unit.isApart;
  };
  for (const unit of unitsOf(text)) {
    const raw = unit.rawOpen + unit.lines.map((line) => line.raw).join("") + unit.rawClose;
    const [length, more] = [bodyOf(unit, unit.lines).length, blocksOf(unit, unit.lines)];
    if (markdown.length + 2 + length > limits.longest || blocks + more > limits.blocks) if (markdown !== "") end();
    if (length <= limits.longest && more <= limits.blocks) {
      add(unit, unit.lines, raw);
      continue;
    }
    const large = canRepeat(unit, limits) ? unit : textOf(raw.match(LINE)!, (part) => escaped(part, !unit.isApart));
    const parts = cut(large, limits);
    parts.forEach((lines, nth) => {
      if (nth > 0) end();
      add(large, lines, `${nth === 0 ? large.rawOpen : ""}${lines.map((line) => line.raw).join("")}${nth === parts.length - 1 ? large.rawClose : ""}`);
    });
  }
  end();
  return messages;
}

const bodyOf = ({ open, close }: Unit, lines: Line[]): string => [...open, ...lines.map(({ body }) => body), ...close].join("\n");
const blocksOf = (unit: Unit, lines: Line[]): number => lines.reduce((sum, line) => sum + line.blocks, unit.blocks);

/** How many characters a message has left for the lines of `unit`. */
const roomIn = ({ open, close }: Unit, longest: number): number => longest - [...open, ...close].reduce((sum, line) => sum + line.length + 1, 0);

/** Whether each message can repeat what `unit` begins and ends with, and still has room for its lines. A table with a row that doesn't fit isn't one any more, and is cut as text. */
function canRepeat(unit: Unit, { longest }: Limits): boolean {
  const room = roomIn(unit, longest);
  return room > longest / 2 && (unit.isApart || unit.open.length === 0 || (unit.lines.length > 0 && unit.lines.every(({ body }) => body.length <= room)));
}

/** The lines of `unit` for each message that it needs, with a line that is too long by itself in several. */
function cut(unit: Unit, { longest, blocks }: Limits): Line[][] {
  const room = roomIn(unit, longest);
  const parts: Line[][] = [[]];
  let [length, count] = [0, unit.blocks];
  for (const line of unit.lines) {
    const pieces = line.body.length <= room ? [line] : piecesOf(line, room, unit.sent);
    pieces.forEach((piece, nth) => {
      const isFull = length + piece.body.length > room || count + piece.blocks > blocks;
      if (nth > 0 || (isFull && parts.at(-1)!.length > 0)) {
        parts.push([]);
        [length, count] = [0, unit.blocks];
      }
      parts.at(-1)!.push(piece);
      length += piece.body.length + 1;
      count += piece.blocks;
    });
  }
  return parts;
}

/** `line` in pieces of at most `room` characters as they are sent. Each ends at the last space in its second half, or else where it is full. */
function piecesOf(line: Line, room: number, sent: Unit["sent"]): Line[] {
  const pieces: Line[] = [];
  let rest = line.raw;
  while (sent(withoutBreak(rest)).length > room) {
    let full = cutTo(rest, room);
    // What is sent is at most 6 times as long, so a piece always has some of it.
    for (let length = sent(full).length; length > room; length = sent(full).length) full = cutTo(full, Math.max(1, Math.min(full.length - 1, Math.floor((full.length * room) / length))));
    const space = full.lastIndexOf(" ") + 1;
    const raw = space > full.length / 2 ? full.slice(0, space) : full;
    pieces.push({ raw, body: sent(raw).trimEnd(), blocks: line.blocks });
    rest = rest.slice(raw.length);
  }
  return [...pieces, { raw: rest, body: sent(withoutBreak(rest)), blocks: line.blocks }];
}

const withoutBreak = (raw: string): string => raw.replace(/[\r\n]+$/, "");
const isBlank = (body: string): boolean => /^[ \t]*$/.test(body);

/** How many columns the spaces and tabs `indent` take, with a tab stop at each fourth. */
const widthOf = (indent: string): number => [...indent].reduce((width, one) => width + (one === "\t" ? 4 - (width % 4) : 1), 0);

/** `line` without the first `columns` of its indentation, which has at least as many. */
function withoutIndent(line: string, columns: number): string {
  let at = 0;
  for (let width = 0; width < columns; at++) width += line[at] === "\t" ? 4 - (width % 4) : 1;
  return line.slice(at);
}

function unitsOf(text: string): Unit[] {
  const all = text.match(LINE) ?? [];
  const units: Unit[] = [];
  for (let at = 0; at < all.length; ) {
    const line = withoutBreak(all[at]!);
    if (isBlank(line)) {
      units.push(textOf([all[at]!], () => ""));
      at++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null) {
      const [, indent, marker = "", mark, info] = fence as unknown as [string, string, string | undefined, string, string];
      const lead = indent + marker;
      if (marker !== "") units.push(textOf([lead], () => marker.trim()));
      const closes = new RegExp(`^[ \\t]*${mark[0]}{${mark.length},}[ \\t]*$`);
      const found = all.findIndex((one, index) => index > at && closes.test(withoutBreak(one)));
      const end = found === -1 ? all.length : found;
      units.push(codeOf(all[at]!.slice(marker === "" ? 0 : lead.length), all.slice(at + 1, end), all[end] ?? "", lead.length, info));
      at = end + 1;
      continue;
    }
    let end = at + 1;
    while (end < all.length && !isBlank(withoutBreak(all[end]!)) && !FENCE.test(withoutBreak(all[end]!))) end++;
    units.push(...runOf(all.slice(at, end)));
    at = end;
  }
  return units;
}

/** The code block of `lines`, whose fence was indented by `indent` characters, and that begins with the line `rawOpen` and ends with `rawClose`. */
function codeOf(rawOpen: string, lines: string[], rawClose: string, indent: number, info: string): Unit {
  const bodies = lines.map((raw) => ({ raw, body: withoutBreak(raw).replace(new RegExp(`^[ \\t]{0,${indent}}`), ""), blocks: 0 }));
  const longest = bodies.reduce((most, { body }) => (body.match(/`+/g) ?? []).reduce((sum, run) => Math.max(sum, run.length), most), 2);
  const fence = "`".repeat(longest + 1);
  const language = /^[\w+#.-]{1,40}/.exec(info.trim())?.[0] ?? "";
  return { lines: bodies, open: [fence + language], close: [fence], rawOpen, rawClose, blocks: 1, isApart: true, sent: (text) => text };
}

/** The units of the lines `run`, none of which is blank: each table in it, and what is between these. */
function runOf(run: string[]): Unit[] {
  // A table goes on until a blank line, also over a line with no `|`, so all from the first header on may be in one.
  const table = run.findIndex((raw, at) => raw.includes("|") && run[at + 1]?.includes("|") === true && MAY_DELIMIT.test(withoutBreak(run[at + 1]!)));
  const units: Unit[] = [];
  let from = 0;
  const upTo = (to: number) => {
    const mayBeInTable = table !== -1 && from >= table;
    if (to > from) units.push(textOf(run.slice(from, to), (text) => escaped(text, mayBeInTable)));
    from = to;
  };
  if (table !== -1) upTo(table);
  const sent = (text: string) => escaped(text, true);
  for (let at = 0; at + 1 < run.length; at++) {
    if (at < from || !run[at]!.includes("|") || !run[at + 1]!.includes("|") || !DELIMITER.test(withoutBreak(run[at + 1]!))) continue;
    upTo(at);
    let to = at + 2;
    while (to < run.length && run[to]!.includes("|")) to++;
    units.push(tableOf(run.slice(at, at + 2), run.slice(at + 2, to), sent));
    from = to;
  }
  upTo(run.length);
  return units;
}

const tableOf = (head: string[], rows: string[], sent: Unit["sent"]): Unit => ({
  lines: rows.map((raw) => ({ raw, body: sent(withoutBreak(raw)), blocks: 1 })),
  open: head.map((raw) => sent(withoutBreak(raw))),
  close: [],
  rawOpen: head.join(""),
  rawClose: "",
  blocks: 1 + head.length,
  isApart: false,
  sent,
});

function textOf(lines: string[], sent: Unit["sent"]): Unit {
  return { lines: lines.map((raw) => ({ raw, body: sent(withoutBreak(raw)), blocks: blocksIn(withoutBreak(raw)) })), open: [], close: [], rawOpen: "", rawClose: "", blocks: 0, isApart: false, sent };
}

/** How many blocks a line of text may be: itself, each quote that it is in, and for each list item that it begins that item and its list. */
function blocksIn(line: string): number {
  if (isBlank(line)) return 0;
  let blocks = 1;
  for (let rest = line; ; ) {
    const [mark] = /^[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t\v\f]|$))/.exec(rest) ?? [];
    if (mark === undefined) return blocks;
    blocks += mark.endsWith(">") ? 1 : 2;
    rest = rest.slice(mark.length);
  }
}

/**
 * `line` with no image, no HTML and no formula left but in code. Code counts only
 * between backticks of this line, and in a table only within one cell. Every other
 * backtick is escaped, so that Telegram pairs none with one that hive didn't, and
 * so are three tildes or more, which would begin or end a code block when the line
 * is cut right before them, or is in a quote. Telegram may still take a backtick
 * that begins code here for a part of a link's address, its title or a label, so
 * codeSent sees to what is in the code.
 */
function escaped(line: string, mayBeInTable: boolean): string {
  let made = "";
  for (let at = 0; at < line.length; ) {
    const rest = line.slice(at, at + 2);
    const image = /^\\?!+(?=\[)/.exec(line[at] === "!" || rest === "\\!" ? line.slice(at) : "")?.[0];
    const tildes = /^~{3,}/.exec(line[at] === "~" ? line.slice(at) : "")?.[0];
    if (tildes !== undefined) {
      made += "\\~".repeat(tildes.length);
      at += tildes.length;
    } else if (image !== undefined) {
      made = made.replace(/(?:\\?!)+$/, ""); // Else one that is right before it would make an image of the link, as in `!\![`.
      at += image.length;
      if (line.startsWith("[]", at)) {
        made += "[image]";
        at += 2;
      }
    } else if (line[at] === "\\") {
      made += rest === "\\<" ? "&lt;" : rest;
      at += 2;
    } else if (line[at] === "`") {
      const run = /^`+/.exec(line.slice(at))![0];
      const span = spanAt(line, at, run.length, mayBeInTable);
      made += span === null ? "\\`".repeat(run.length) : codeSent(span, run.length, mayBeInTable);
      at += (span ?? run).length;
    } else {
      made += line[at] === "<" ? "&lt;" : line[at] === "$" ? "\\$" : line[at];
      at++;
    }
  }
  return made;
}

/**
 * The code `span`, which is between runs of `count` backticks, as it is sent: as it
 * is, or with something risky in it between `<code>` tags, with each sign as an
 * entity. It then shows the same, and can't be anything but text also where
 * Telegram takes no code to begin there.
 */
function codeSent(span: string, count: number, mayBeInTable: boolean): string {
  if (!RISKY.test(span)) return span;
  let inside = span.slice(count, -count);
  if (inside.startsWith(" ") && inside.endsWith(" ")) inside = inside.slice(1, -1); // As Markdown does, so that code can begin or end with a backtick.
  if (mayBeInTable) inside = inside.replaceAll("\\|", "|"); // A table takes the backslash off, in code too.
  return `<code>${inside.replace(/[!-/:-@[-`{-~]/g, (sign) => `&#${sign.charCodeAt(0)};`)}</code>`;
}

/** The code at `at` in `line`, with the runs of `count` backticks that it is between, or null when there is none. */
function spanAt(line: string, at: number, count: number, mayBeInTable: boolean): string | null {
  const start = at + count;
  for (const { 0: run, index } of line.slice(start).matchAll(/`+/g)) {
    if (run.length !== count) continue;
    const inside = line.slice(start, start + index);
    return mayBeInTable && /(?<!\\)\|/.test(inside) ? null : line.slice(at, start + index + count);
  }
  return null;
}

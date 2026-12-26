// What a chat in Telegram may change with the Edit and Write tools, and the text
// that the user reads of such a change before they approve it. The chat's hook
// decides by this, and hive shows the change by it, so both go by the same reading
// of the file.

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { gitFoldersOf } from "../git/place.ts";
import { inOneLine } from "../plain.ts";
import { SHIELDED, isIn } from "./claude.ts";

/** The tools that a chat asks for a change with. */
export const CHANGE_TOOLS = ["Edit", "Write"];

/** The folders that a chat goes by: that of its space, which are two when it is a link, and the main folders of the space's repos, as their real paths. */
export interface Folders {
  space: string[];
  repos: string[];
}

/** Why something can't be asked for, in words for Claude. */
interface Refusal {
  refused: string;
}

/** A change as the user is to see it, and which file it was worked out from, as seenOf gives that. */
interface Change {
  text: string;
  seen: string;
}

const NOT_TEXT = "hive can't show a change to this file, since it isn't plain text, so the user isn't asked.";
/** What Claude is told of a folder, a named pipe, and a file that hive may not read, also after a tap. */
export const NOT_READ = "hive can't read this as a file, so it can't show the change, and it isn't made.";
const MIXED = "Some lines of this file end in CRLF and others don't. An Edit could change more of them than hive can show, so the user isn't asked.";
const UNSAID = "This call doesn't say what to change.";
const HALF = "This call has half of a character in it, which no file of text can hold.";
const NO_FILE = "This file isn't there, so nothing in it can be replaced.";
const HAS_TEXT = "This file has text in it, so old_string can't be empty.";
const NOT_THERE ="old_string isn't in the file. Read the file again.";
const TOO_OFTEN = "old_string is in the file more than once. Give more of the text around it, or set replace_all.";

/** Why no chat may change the file `file_path` of a call, wherever the user taps, or null when one may. The file is taken by its real path alone, so that no link leads elsewhere than what the user reads. */
export function whyKept(file: unknown, { space, repos }: Folders): string | null {
  if (typeof file !== "string" || !path.isAbsolute(file)) return "This call has no full path of a file.";
  const { real, folder } = placeOf(file);
  const lost = lostIn(real); // Not of `file`, which can have a `..` or a slash at its end that hides the link.
  if (lost !== null) return `hive can't tell where ${lost} leads, so it can't show which file would change, and the change isn't made.`;
  if (real !== file) return `Name the file by its real path, which is ${real}.`;
  const hives = path.join(homedir(), ".hive");
  if ([...space, hives, placeOf(hives).real].some((one) => isIn(file, one))) return "No chat may change a file of the space's own folder or of hive's, so the user isn't asked.";
  const within = repos.filter((repo) => isIn(file, repo)).map((repo) => path.relative(repo, file));
  if (within.length === 0) return "This file is in no main folder of the space's repos, so it isn't changed and the user isn't asked.";
  if (within.some((one) => one.toLowerCase().split(path.sep).includes(".git")) || gitFoldersOf(folder).some((gitDir) => isIn(file, gitDir))) return "This file is in a git folder, which no chat may change, so the user isn't asked.";
  if (within.some((one) => KEPT.some((pattern) => pattern.test(one)))) return "This file can have keys in it, so no chat may change it and the user isn't asked.";
  return null;
}

/** SHIELDED as patterns of a path in a repo, at any depth. A folder with such a name has all in it kept too, as Claude Code's own rules do. Capitals don't count, since a Mac's disk takes `.ENV` for `.env`. */
const KEPT = SHIELDED.map((glob) => new RegExp(`(^|/)${glob.replace(/\/\*\*$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*")}(/|$)`, "i"));

/** The link that `file` is, or that is above it, that can't be followed, as one that leads to nothing or to itself, or null when there is none. placeOf would take its own path for the real one. */
function lostIn(file: string): string | null {
  try {
    realpathSync.native(file);
    return null;
  } catch {
    try {
      lstatSync(file);
      return file;
    } catch {
      return lostIn(path.dirname(file)); // The root can always be followed, so this ends.
    }
  }
}

/** The real path of `file`, and the nearest folder above it that is there. For what isn't there, the real path goes by that folder. */
function placeOf(file: string): { real: string; folder: string } {
  const above = path.dirname(file);
  try {
    const real = realpathSync.native(file);
    return { real, folder: path.dirname(real) };
  } catch {
    if (above === file) return { real: file, folder: file };
    try {
      const folder = realpathSync.native(above);
      return { real: path.join(folder, path.basename(file)), folder };
    } catch {
      const { real, folder } = placeOf(above);
      return { real: path.join(real, path.basename(file)), folder };
    }
  }
}

/** What the file has, or null when it isn't there, or "odd" when it is no regular file or can't be read. It is looked at before it is opened, since a read of a pipe may never end. */
function bytesOf(file: string): Buffer | null | "odd" {
  try {
    return lstatSync(file).isFile() ? readFileSync(file) : "odd";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "odd";
  }
}

const hashOf = (bytes: Buffer | null): string => (bytes === null ? "none" : createHash("sha256").update(bytes).digest("hex"));

/** What tells the file from another version of it, which is `none` when it isn't there, or null when it can't be read. */
export function seenOf(file: string): string | null {
  const bytes = bytesOf(file);
  return bytes === "odd" ? null : hashOf(bytes);
}

/** The change that a call of `tool`, one of CHANGE_TOOLS, with `input` makes of its file as that is now, or why that can't be shown just as it would be made. */
export function changeOf(tool: string, input: Record<string, unknown>): Change | Refusal {
  const file = String(input.file_path);
  const bytes = bytesOf(file);
  if (bytes === "odd") return { refused: NOT_READ };
  const before = bytes === null ? null : textIn(bytes);
  if (before === undefined) return { refused: NOT_TEXT };
  const after = tool === "Write" ? written(input) : edited(before, input);
  if (typeof after !== "string") return after;
  if (after === before) return { refused: "This change changes nothing." };
  return { text: textOf(file, before, after), seen: hashOf(bytes) };
}

/** The bytes as text, or undefined when they aren't UTF-8 or have a NUL in them. */
function textIn(bytes: Buffer): string | undefined {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

/** What a Write makes of its file. */
function written({ content }: Record<string, unknown>): string | Refusal {
  if (typeof content !== "string") return { refused: UNSAID };
  return content.isWellFormed() ? content : { refused: HALF };
}

/** What an Edit makes of a file that has `before`, or that isn't there with null. */
function edited(before: string | null, { old_string: from, new_string: to, replace_all: all }: Record<string, unknown>): string | Refusal {
  if (typeof from !== "string" || typeof to !== "string") return { refused: UNSAID };
  if (!from.isWellFormed() || !to.isWellFormed()) return { refused: HALF };
  if (from === "") return before === null || before === "" ? to : { refused: HAS_TEXT };
  if (before === null) return { refused: NO_FILE };
  // Claude reads each line break as \n, and Claude Code writes a file whose lines all end in CRLF back with those. One with both kinds it may write back with a single kind.
  const isCrlf = before.includes("\r\n");
  if (isCrlf && /(?<!\r)\n/.test(before)) return { refused: MIXED };
  const [out, put] = isCrlf ? [from, to].map((text) => text.replace(/\r?\n/g, "\r\n")) as [string, string] : [from, to];
  const parts = before.split(out);
  if (parts.length === 1) return { refused: NOT_THERE };
  if (parts.length > 2 && all !== true) return { refused: TOO_OFTEN };
  // Claude Code can take the line break after it out too, which the user wouldn't have seen.
  if (put === "" && !out.endsWith("\n") && parts.slice(1).some((part) => /^\r?\n/.test(part))) return { refused: "Keep some of the text beside it in both old_string and new_string." };
  return parts.join(put);
}

/** A place that changes: how many lines are before it in the file as it is and as it will be, and its lines out and in, each with its line break. */
interface Place {
  before: number;
  after: number;
  out: string[];
  in: string[];
}

/** What the user reads of a change of `file`: its path, and each place that changes, with the lines out and in. */
function textOf(file: string, before: string | null, after: string): string {
  const places = placesIn(linesOf(before ?? ""), linesOf(after)).map((place) => {
    const line = place.out.length > 0 ? place.before + 1 : place.after + 1;
    return [`Line ${line}:`, ...place.out.map((one) => signed("-", one)), ...place.in.map((one) => signed("+", one))].join("\n");
  });
  return [`${inOneLine(file)}${before === null ? " (new file)" : ""}`, ...(places.length === 0 ? ["It is empty."] : places)].join("\n\n");
}

/** The line with `sign` before it, and what git says under one that has no line break. */
const signed = (sign: string, line: string): string => sign + (line.endsWith("\n") ? line.slice(0, -1) : `${line}\n\\ No newline at end of file`);

/** The lines of `text`, each with its line break. */
const linesOf = (text: string): string[] => (text === "" ? [] : text.split(/(?<=\n)/));

/** The most cells that the table of a diff may have. A larger one would take too long, so all the lines go out and then in. */
const MOST = 4_000_000;

/** The places where the lines `before` differ from `after`, in order. */
function placesIn(before: string[], after: string[]): Place[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const [out, put] = [before.slice(start, before.length - end), after.slice(start, after.length - end)];
  if (out.length === 0 && put.length === 0) return [];
  if ((out.length + 1) * (put.length + 1) > MOST) return [{ before: start, after: start, out, in: put }];

  /** In row `i` and column `j`, how many lines the rest of `out` from `i` and that of `put` from `j` have in common, in order. */
  const width = put.length + 1;
  const common = new Uint32Array((out.length + 1) * width);
  for (let i = out.length - 1; i >= 0; i--) {
    for (let j = put.length - 1; j >= 0; j--) {
      common[i * width + j] = out[i] === put[j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const places: Place[] = [];
  let open: Place | null = null;
  for (let [i, j] = [0, 0]; i < out.length || j < put.length; ) {
    if (i < out.length && j < put.length && out[i] === put[j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (open === null) places.push((open = { before: start + i, after: start + j, out: [], in: [] }));
    if (j === put.length || (i < out.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) open.out.push(out[i++]!);
    else open.in.push(put[j++]!);
  }
  return places;
}

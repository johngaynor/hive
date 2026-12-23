// A hook that Claude Code runs before each of an agent's commands. The agent's
// commands run in Claude Code's sandbox, but for a few that can't: the tests,
// and the git and gh commands that need a sign-in. Those run with the user's
// full rights, so this takes each of them only in a form that it knows to be
// safe, and refuses any other spelling of them. It also refuses what reaches
// the keychain, and a command that asks to run outside the sandbox. And it
// refuses a git command, in or out of the sandbox, that could read a file
// outside the card's folder, such as by `--pathspec-from-file`, `-F` or `-O`, or
// write what it prints to a file, by `--output`.
//
// It is given the session's folder, the git folder that the folder had as the
// session began, and the card's branch when it may push one, as `--folder=`,
// `--git-dir=` and `--push=`. It prints nothing for a command that it has no
// word on. Otherwise it prints a refusal, or, for gh with its body on stdin or
// with a body of many lines, the same command on one line, with that body in a
// file of its own in ~/.hive/bodies. Claude Code keeps a command of many lines
// in the sandbox, where gh can't sign in, and asks before it runs one with a
// line that starts with `#` inside quotes, which no one can answer in a run.
// Nothing in the sandbox can read or write ~/.hive, and the guard refuses any
// file for a body that the agent names, so only the guard's own reaches gh.

import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hiveFolder } from "../files.ts";
import { leadsAstray } from "../git/place.ts";
import type { GitPlace } from "../git/place.ts";

/** Where a session works, with its git folders as the session began, and what it may push. */
export interface Place extends GitPlace {
  /** The card's branch, the one branch that the session may push. */
  push?: string | undefined;
}

/** What the guard says of a command: refuse it with why, run a gh command in its place with these words and the body in a file, or nothing. */
export type Verdict = { deny: string } | { gh: string[]; body: string } | null;

const TEST_FORM = "`hive test`, with only `--changed`, names of areas or nothing after it";
const FETCH_FORM = "`git fetch origin`, exactly";
const pushForm = (branch: string | undefined) => (branch === undefined ? "no push, since this session may push no branch" : `\`git push -u origin ${branch}\`, never forced and to no other branch`);
const GH_FORM = "`gh` with `pr create`, `pr edit`, `pr view`, `pr list`, `pr checks`, `pr diff`, `run view`, `run list`, `issue view` or `issue list`, with its body only as text or on stdin, as in `--body-file - <<'EOF'`";
const ON_ITS_OWN = "on its own, by its plain name, with no variable set before it, no redirection and nothing else in the command";

/** A gh flag: its long name, its short one or "", and whether it takes a value. */
type Flag = [long: string, short: string, value: boolean];

/** The flags that each gh command that may run takes, and how many words it takes that aren't flags. None of the flags names a file, opens an editor or a browser, pushes or picks another repo, but for `--head` and `--search`, which could pick one by their value: `ghArgs` refuses a `--head` with a `:` in it and a `--search` with `repo:`, `org:`, `user:` or `owner:` in it, or with a `)` that closes no `(` of its own, or may close none. Nor does the word that isn't a flag, which `ghArgs` takes only as a number, or for a `pr` command a branch, and never as a URL. */
const GH: Record<string, { flags: Flag[]; args: number }> = {
  "pr create": {
    args: 0,
    flags: [
      ["assignee", "a", true],
      ["base", "B", true],
      ["body", "b", true],
      ["body-file", "F", true],
      ["draft", "d", false],
      ["fill", "f", false],
      ["fill-first", "", false],
      ["fill-verbose", "", false],
      ["head", "H", true],
      ["label", "l", true],
      ["milestone", "m", true],
      ["no-maintainer-edit", "", false],
      ["project", "p", true],
      ["reviewer", "r", true],
      ["title", "t", true],
    ],
  },
  "pr edit": {
    args: 1,
    flags: [
      ["add-assignee", "", true],
      ["add-label", "", true],
      ["add-project", "", true],
      ["add-reviewer", "", true],
      ["base", "B", true],
      ["body", "b", true],
      ["body-file", "F", true],
      ["milestone", "m", true],
      ["remove-assignee", "", true],
      ["remove-label", "", true],
      ["remove-milestone", "", false],
      ["remove-project", "", true],
      ["remove-reviewer", "", true],
      ["title", "t", true],
    ],
  },
  "pr view": { args: 1, flags: [["comments", "c", false], ["jq", "q", true], ["json", "", true], ["template", "t", true]] },
  "pr list": {
    args: 0,
    flags: [
      ["app", "", true],
      ["assignee", "a", true],
      ["author", "A", true],
      ["base", "B", true],
      ["draft", "d", false],
      ["head", "H", true],
      ["jq", "q", true],
      ["json", "", true],
      ["label", "l", true],
      ["limit", "L", true],
      ["search", "S", true],
      ["state", "s", true],
      ["template", "t", true],
    ],
  },
  "pr checks": {
    args: 1,
    flags: [
      ["fail-fast", "", false],
      ["interval", "i", true],
      ["jq", "q", true],
      ["json", "", true],
      ["required", "", false],
      ["template", "t", true],
      ["watch", "", false],
    ],
  },
  "pr diff": { args: 1, flags: [["color", "", true], ["exclude", "e", true], ["name-only", "", false], ["patch", "", false]] },
  "run view": {
    args: 1,
    flags: [
      ["attempt", "a", true],
      ["exit-status", "", false],
      ["job", "j", true],
      ["jq", "q", true],
      ["json", "", true],
      ["log", "", false],
      ["log-failed", "", false],
      ["template", "t", true],
      ["verbose", "v", false],
    ],
  },
  "run list": {
    args: 0,
    flags: [
      ["all", "a", false],
      ["branch", "b", true],
      ["commit", "c", true],
      ["created", "", true],
      ["event", "e", true],
      ["jq", "q", true],
      ["json", "", true],
      ["limit", "L", true],
      ["status", "s", true],
      ["template", "t", true],
      ["user", "u", true],
      ["workflow", "w", true],
    ],
  },
  "issue view": { args: 1, flags: [["comments", "c", false], ["jq", "q", true], ["json", "", true], ["template", "t", true]] },
  "issue list": {
    args: 0,
    flags: [
      ["app", "", true],
      ["assignee", "a", true],
      ["author", "A", true],
      ["jq", "q", true],
      ["json", "", true],
      ["label", "l", true],
      ["limit", "L", true],
      ["mention", "", true],
      ["milestone", "m", true],
      ["search", "S", true],
      ["state", "s", true],
      ["template", "t", true],
      ["type", "", true],
    ],
  },
};

/** The gh commands that an agent may run. claude.ts allows them, and they run outside the sandbox. */
export const GH_COMMANDS = Object.keys(GH);

/** A word of a command, as far as it can be told without running anything. */
interface Word {
  kind: "word";
  /** Its text with the quotes and escapes taken off. A substitution or a variable is left as it is written. */
  text: string;
  /** As it is written. */
  raw: string;
  /** Whether it has a quote or an escape in it. */
  quoted: boolean;
  /** Whether the shell would change it: a variable, a substitution, `$'…'`, a glob, a brace or a tilde. */
  expands: boolean;
  /** Whether the shell could make several words of it: by a variable or a substitution outside quotes, or by a list such as `"$@"` or `"${X[@]}"`, or zsh's `"${=X}"`, inside them too. */
  splits: boolean;
  /** Whether it has a glob outside quotes, which the shell could make the names of several files. */
  globs: boolean;
  /** Whether it has zsh's `<1-9>` in it, unquoted, which matches the numbers in a file's name. */
  range: boolean;
  /** Whether the shell would make several words of it by a brace expansion, as of `src/{a,b}.ts`, or could. */
  braces: boolean;
  /** The commands that its substitutions run. */
  inner: string[];
}

/** What the shell puts between commands, such as `;`, `&&`, `|`, `(`, a newline or a comment. */
interface Op {
  kind: "op";
  text: string;
}

/** A redirection, with the word after it, as the file it names or the text of a `<<<`. A heredoc has its text in place of that, once the line after it has been read. */
interface Redir {
  kind: "redir";
  text: string;
  /** The word right before it, when the shell takes that for a part of it, as the `2` of `2>`. */
  descriptor?: Word;
  target?: Word;
  heredoc?: { delimiter: string; body: string; quoted: boolean };
}

type Token = Word | Op | Redir;

/** How a shell reads a redirection, where shells differ. */
interface Shell {
  /** Its redirections, each before any that it starts with. */
  redirs: string[];
  /** The word right before a redirection that is a part of it: the number of a file descriptor, or the variable that gets it. */
  descriptor: RegExp;
  /** Whether that word can be before a `&>` too, which other shells leave to the command. */
  describesBoth: boolean;
  /** Whether a `>&-` or `<&-` ends at its `-`, so that a word right after it is one of the command's, as `git` is in `2>&-git push`. */
  endsAtDash: boolean;
  /** Whether `<1-9>` matches the numbers in a file's name, as `*` matches any text, and is no redirection. */
  ranges: boolean;
  /** Whether a number is a descriptor also when a line ends and goes on between it and the redirection, as in `1\⏎>x`. */
  joinsNumber: boolean;
}

/** The redirections of every shell. dash has no `<<<`, and runs no command with one. */
const REDIRS = ["<<<", "<<-", "<<", "<>", "<&", "<", ">>", ">&", ">|", ">"];

/** The shells that an agent's own command could run in. A redirection that the guard takes for a word, or a word for a redirection, hides a word of git's from it, so it reads a command as each of them does. */
const SHELLS: Shell[] = [
  // bash, which takes `{fd}`, and from 4.1 on an element of an array, as `{fds[0]}`
  { redirs: ["&>>", "&>", ...REDIRS], descriptor: /^(\d+|\{[A-Za-z_]\w*(\[.*\])?\})$/s, describesBoth: false, endsAtDash: true, ranges: false, joinsNumber: true },
  // The Mac's own bash, 3.2
  { redirs: ["&>>", "&>", ...REDIRS], descriptor: /^\d+$/, describesBoth: false, endsAtDash: true, ranges: false, joinsNumber: true },
  // zsh, which takes a `|` or a `!` after each that writes, and `{fd}`, with letters of any alphabet, but no element of an array
  { redirs: [...["&>>", "&>", ">>&", ">>", ">&", ">"].flatMap((write) => [`${write}|`, `${write}!`]), "&>>", "&>", ">>&", ...REDIRS], descriptor: /^(\d|\{[\p{L}_][\p{L}\p{N}_]*\})$/u, describesBoth: true, endsAtDash: false, ranges: true, joinsNumber: false },
  // dash
  { redirs: REDIRS, descriptor: /^\d$/, describesBoth: false, endsAtDash: false, ranges: false, joinsNumber: true },
];

/** The shells that read a redirection in ways of their own, such as ksh's `>;` and fish's `>?`. The guard doesn't know them all, so a command given to one of them may have none. It knows such a shell by its name alone: there is no end to the ways to run one by another, as in `env /bin/tcs? -c '…'`, or through the `SHELL` that script reads, so it looks for none of them. */
const OTHER_SHELLS = ["ksh", "fish", "csh", "tcsh"];

/** Whether the program is one of OTHER_SHELLS, also in capitals, which a Mac takes for the same file. */
const isOtherShell = (program: Word) => OTHER_SHELLS.includes(path.basename(program.text).toLowerCase());

/** Those of the shells that could each read the command in a way of its own: one stands for them all when it has no redirection. */
const shellsFor = (command: string) => (/[<>]/.test(command) ? SHELLS : SHELLS.slice(0, 1));

/** The command as each shell reads it, with null for one that can't read it, as each is judged by itself: another may still run it. A heredoc with no end gives null beside its reading: the shell runs what is beside it, but the guard may have missed its end, as when its word has a space in quotes, and taken a command after it for its text. `piece` is as in `lex`. It throws Refused for a command that is refused whatever it runs. */
const readingsOf = (command: string, piece = false) =>
  shellsFor(command).flatMap((shell) => {
    try {
      const { tokens, endless, others } = lex(command, shell, piece);
      return [tokens, ...(endless ? [null] : []), ...others.flatMap((quotes) => (command.includes("#") ? [true, false] : [true]).flatMap((comments) => followed(command, shell, piece, { ...quotes, comments })))];
    } catch (error) {
      if (error instanceof Unreadable) return [null];
      throw error;
    }
  });

/** The command in one more reading, as `readingsOf` gives it, for a shell that could see the end of a `${…}` elsewhere. With no way to be sure of what it runs, the command is refused, and a `piece` counts as one that can't be read. */
function followed(command: string, shell: Shell, piece: boolean, reading: Followed): (Token[] | null)[] {
  budget -= command.length;
  try {
    const { tokens, endless } = lex(command, shell, piece, reading);
    return endless ? [tokens, null] : [tokens];
  } catch (error) {
    if (error instanceof Unfinished) return error.tokens.length > 0 ? [error.tokens] : [];
    if (!(error instanceof Unreadable)) throw error;
    if (piece) return [null];
    throw new Refused(CANT_READ);
  }
}

/** A command that a shell can't read, as one with a quote that isn't closed. */
class Unreadable extends Error {}

/** A command that surely has no end for the shell that reads it so. The shell runs only the lines before it, whose `tokens` these are when they aren't the same in every reading. */
class Unfinished extends Error {
  readonly tokens: Token[];
  constructor(tokens: Token[]) {
    super();
    this.tokens = tokens;
  }
}

/** A command that is refused whatever it runs, and `why`: one with a line that goes on right after a `$`, as BROKEN finds it, or with a `${…}` whose end can't be told. A shell may run it, so unlike an Unreadable one it isn't let through when it has no name of a program in it. */
class Refused extends Error {
  readonly why: string;
  constructor(why: string) {
    super();
    this.why = why;
  }
}

const NO_BROKEN_LINE = "hive can't tell where the words of this command end, since a line in it ends with a `\\` in a variable or a substitution. Write what follows the `$` on the same line.";
const CANT_READ = "hive can't read this command. Write it plainly, with each quote closed and each heredoc ended.";

/** Where the bracket is that closes one just before `start`, with what is quoted in between skipped over. */
function closing(text: string, start: number, open: string, close: string): number {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\") i++;
    else if (char === "'") {
      i = text.indexOf("'", i + 1);
      if (i < 0) break;
    } else if (char === '"' || char === "`") {
      for (i++; i < text.length && text[i] !== char; i++) if (text[i] === "\\") i++;
    } else if (char === open) depth++;
    else if (char === close && --depth === 0) return i;
  }
  throw new Unreadable();
}

/** The character before `at`, as the shell reads it once it has joined the lines that a backslash cuts. */
function before(command: string, at: number): string {
  let from = at;
  while (from >= 2 && command.startsWith("\\\n", from - 2)) from -= 2; // `startsWith` takes a place before the start for the start.
  return command[from - 1] ?? "";
}

/** Whether what is inside `$(…)` is a sum, as in `$((1<<2))`: its first bracket is closed only at its end, and it has no substitution, nor two words side by side, as a command with an argument has. `signs` is what it may be made of. */
function isSum(inside: string, signs = /^\([\w\s$+*/%<>&|^~!=?:,()-]*\)$/): boolean {
  if (!signs.test(inside) || inside.includes("$(") || /\w\s+\$?\w/.test(inside)) return false;
  return closing(inside, 1, "(", ")") === inside.length - 1;
}

/** Where the backtick is that closes the one at `at`, or -1. */
function closingTick(text: string, at: number): number {
  let end = at + 1;
  while (end < text.length && text[end] !== "`") end += text[end] === "\\" ? 2 : 1;
  return end < text.length ? end : -1;
}

/** Where the `$(…)` or the backticks that start at `at` end, and the command that they run, or none for a sum. `closer` is where the sign is that closes them, for one who knows it better than `closing` does. */
function substitutionAt(text: string, at: number, closer?: number): { to: number; inner: string[] } {
  if (text[at] === "`") {
    const end = closingTick(text, at);
    if (end < 0) throw new Unreadable();
    return { to: end + 1, inner: [text.slice(at + 1, end)] };
  }
  const end = closer ?? closing(text, at + 2, "(", ")");
  const inside = text.slice(at + 2, end);
  if (isSum(inside)) return { to: end + 1, inner: [] };
  return { to: end + 1, inner: [inside.startsWith("(") && inside.endsWith(")") ? inside.slice(1, -1) : inside] };
}

/** Where the `'` is that closes the `$'` at `at`, or -1. */
function closingAnsi(text: string, at: number): number {
  let end = at + 2;
  while (end < text.length && text[end] !== "'") end += text[end] === "\\" ? 2 : 1;
  return end < text.length ? end : -1;
}

/**
 * A part of a `${…}`, which decides whether a `'` in it is a quote: its `name`,
 * a `word`, as after `:-`, a `pattern`, as after `#` or `/`, the `index` of an
 * array, or a `sum`, as the offset after a `:`. What the guard doesn't know, as
 * some forms of zsh, counts as a `sum`, which is read both ways.
 */
type Part = "name" | "word" | "pattern" | "index" | "sum";

/** Whether a `'` is plain text where shells differ: in a pattern inside double quotes, where bash takes it for a quote, and in a sum or an index, where bash takes it for plain text. */
interface Reading {
  pattern: boolean;
  sum: boolean;
}

/** Each way to read a `'`, with bash's first. */
const READINGS: Reading[] = [
  { pattern: false, sum: true },
  { pattern: true, sum: true },
  { pattern: false, sum: false },
  { pattern: true, sum: false },
];

/** A reading that `lex` follows through the whole command, also where a `${…}` ends after the `}` that `closing` finds. `comments` is whether a `#` starts a comment inside a substitution, which old versions of bash don't always see. */
interface Followed extends Reading {
  comments: boolean;
}

/** The start of a `${…}`, up to the end of the variable's name: zsh's flags, signs such as the `#` of `${#X}`, and the name. A `#` or a `!` can be the name itself, as in `${#:-x}`. */
const HEAD = /(?:\([^)$`'"]*\))?(?:[=^~]|\+(?=\w)|[!#](?=\w|[@*#?$!-]\}))*(?:\w+|[@*#?!-]|\$(?![{(]))?/y;

/** The part that starts at `at`, after the name or the index of a `${…}`. */
function partAt(text: string, at: number): Part {
  const char = text[at]!;
  if ('"\\`$}'.includes(char)) return "name";
  if (char === "[") return "index";
  if ("-=?+".includes(char)) return "word";
  if (char === ":") return /[-=?+]/.test(text[at + 1] ?? "") ? "word" : "sum";
  return "#%/^,".includes(char) ? "pattern" : "sum";
}

/** A `${…}` that `scan` is in: the part it is at, whether double quotes are `around` the `${…}` and whether some are `open` in it, how many brackets of an index are open, and whether it is between two `'` of an index, where a bracket counts for none also when the `'` is plain text. */
interface Level {
  part: Part;
  around: boolean;
  open: boolean;
  depth: number;
  single: boolean;
}

/** What shells can read in ways that `commandEnd` doesn't know: a line that goes on, `$$`, zsh's and old bash's `$[`, and a sum. */
const UNKNOWN = /\\\n|\$[$[]|\$\(\(/y;
/** The same outside double quotes: `$'…'`, which dash doesn't have, and a sum. */
const UNKNOWN_BARE = /\$'|\(\(/y;
/** A `${…}` with nothing in it that a shell could take for a quote, an escape or a substitution. */
const PLAIN_VARIABLE = /\$\{[^\\'"`$(){}]*\}/y;

/** Whether the pattern, which is a sticky one, matches at `at`. */
function matchesAt(pattern: RegExp, text: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(text);
}

/**
 * Where the `)` is of the `$(…)` whose command starts at `from`. -1 is for one
 * that surely has none for any shell, as after the `$(` of `"${X#'$('}"`, and
 * null for one that this isn't sure of, as with something in it that is UNKNOWN,
 * a `case` or a heredoc, unless no `)` that could close it comes after that.
 * Unlike `closing`, it takes no quote in a comment for one when there are
 * `comments`.
 */
function commandEnd(text: string, from: number, comments: boolean): number | null {
  const open = ["("]; // The brackets and double quotes that are open here.
  let unsure = text[from] === "("; // Whether the end can be later than where this finds it.
  let escaped = -1; // Where the character is that comes right after an escaped one.
  let i = from;
  const doubt = (at: number) => (text.includes(")", at) ? null : -1);
  while (i < text.length) {
    const inQuotes = open.at(-1) === '"';
    const char = text[i]!;
    if (matchesAt(UNKNOWN, text, i) || (!inQuotes && matchesAt(UNKNOWN_BARE, text, i))) return doubt(i);
    if (char === "\\") {
      i += 2;
      escaped = i;
    } else if (char === "`") {
      const end = closingTick(text, i);
      if (end < 0) return -1;
      i = end + 1;
    } else if (text.startsWith("$(", i)) {
      open.push("(");
      i += 2;
    } else if (text.startsWith("${", i)) {
      if (!matchesAt(PLAIN_VARIABLE, text, i)) return doubt(i);
      i = PLAIN_VARIABLE.lastIndex;
    } else if (char === '"') {
      if (inQuotes) open.pop();
      else open.push('"');
      i++;
    } else if (inQuotes) i++;
    else if (char === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return -1;
      i = end + 1;
    } else if (char === "(") {
      open.push("(");
      i++;
    } else if (char === ")") {
      open.pop();
      if (open.length === 0) return unsure ? null : i;
      i++;
    } else if (char === "#" || (text.startsWith("<<", i) && !text.startsWith("<<<", i))) {
      const next = text.indexOf("\n", i);
      const isComment = char === "#" && (i === from || (i !== escaped && " \t\n;&|".includes(text[i - 1]!)));
      if (isComment && comments) {
        if (next < 0) return -1;
        i = next;
        continue;
      }
      if (!isComment) {
        if (next >= 0 && text.includes(")", next)) return null; // What it hides, as a comment or a heredoc's text, ends at a line's end.
        unsure = true;
      }
      i += char === "#" ? 1 : 2;
    } else if (text.startsWith("<<<", i)) i += 3;
    else {
      if (text.startsWith("case", i)) unsure = true; // The `)` of a pattern closes nothing.
      i++;
    }
  }
  return -1;
}

/** Where the name ends of the `${…}` whose text starts at `from`. */
function afterName(text: string, from: number): number {
  HEAD.lastIndex = from;
  return from + (HEAD.exec(text)?.[0].length ?? 0);
}

/**
 * Reads what is between the braces of a `${…}`, or a sum in it, by the `part`
 * that it starts with. `around` is whether double quotes are around it. An inner
 * `"` ends no such quotes, as bash has it. It gives the commands that the
 * substitutions run, and what is `left` with a `1` in place of each substitution
 * and each `${…}`.
 *
 * Its `end` is `seen` when the text is all of it. Where `closing` finds no end of
 * a substitution in the text, a shell can still find one, also after the `}` that
 * the guard sees. The end is `open` then, unless `follow` is given, with what the
 * whole command has `after` the text, from its `}` on. With that, it goes by
 * `commandEnd` from there, and gives the place in the text and `after` that
 * comes right after the `}` that the shell sees. That is `none` when the shell
 * surely finds none, and `unsure` when this can't tell.
 */
function scan(text: string, part: "name" | "sum", around: boolean, reading: Reading, follow?: { after: string; comments: boolean }): { found: string[]; left: string; end: "seen" | "open" | "none" | "unsure" | number } {
  const found: string[] = [];
  let past = false; // Whether it came to a substitution that `closing` finds no end of.
  let left = "";
  const levels: Level[] = [{ part, around, open: false, depth: 0, single: false }]; // Each `${…}` open here, as a loop, since a command can have more of them in each other than the stack has room for.
  let i = part === "name" ? afterName(text, 0) : 0;
  while (i < text.length) {
    const level = levels.at(-1)!;
    if (level.part === "name" && !level.open) level.part = partAt(text, i);
    const char = text[i]!;
    const start = i;
    const quoted = level.open || (level.part === "index" || level.part === "sum" ? reading.sum : level.around && (level.part !== "pattern" || reading.pattern));
    if (char === "\\") i += 2;
    else if (char === "`" || text.startsWith("$(", i)) {
      let substitution: { to: number; inner: string[] } | undefined;
      if (!past) {
        try {
          substitution = substitutionAt(text, i);
        } catch (error) {
          if (!(error instanceof Unreadable)) throw error;
          if (follow === undefined) return { found, left, end: "open" };
          past = true;
          text += follow.after;
        }
      }
      if (substitution === undefined) {
        const closer = char === "`" ? closingTick(text, i) : commandEnd(text, i + 2, follow!.comments);
        if (closer !== null && closer < 0) return { found, left, end: "none" };
        if (closer === null || part === "sum") return { found, left, end: "unsure" }; // Where the sum ends then isn't known.
        substitution = substitutionAt(text, i, closer);
      }
      const { to, inner } = substitution;
      const inside = text.slice(i + 2, to - 1);
      let isCommand = true;
      if (char === "$" && !past && inner.length > 0 && inside.startsWith("(") && closing(inside, 1, "(", ")") === inside.length - 1) { // `commandEnd` is never sure of a sum.
        budget -= inside.length; // It is read again at each level that it is in. Past the budget, the command is refused.
        if (budget >= 0) {
          const sum = scan(inside, "sum", false, reading, follow && { ...follow, after: text.slice(to - 1) + follow.after });
          found.push(...sum.found);
          if (sum.end !== "seen") return { found, left, end: sum.end };
          isCommand = !isSum(sum.left.replace(/"([^"()]*)"/g, "$1"), /^\([\w\s$+*/%<>&|^~!=?:,()[\]#.-]*\)$/);
        }
      }
      if (isCommand) found.push(...inner);
      if (levels.length === 1) left += "1";
      i = to;
      continue;
    } else if (text.startsWith("${", i)) {
      if (levels.length === 1) left += "1";
      levels.push({ part: "name", around: quoted, open: false, depth: 0, single: false });
      i = afterName(text, i + 2);
      continue;
    } else if (char === "}" && levels.length > 1 && !level.open) {
      levels.pop();
      i++;
      continue;
    } else if (char === "}" && past && !level.open) return { found, left, end: i + 1 };
    else if (past && ((char === '"' && level.around) || (!quoted && text.startsWith("$'", i)))) return { found, left, end: "unsure" }; // Shells differ on both.
    else {
      const end = quoted ? -1 : char === "'" ? text.indexOf("'", i + 1) : text.startsWith("$'", i) ? closingAnsi(text, i) : -1; // One with no end hides nothing.
      if (char === '"') level.open = !level.open;
      else if (level.part === "index" && !level.open && end < 0) {
        if (char === "'") level.single = !level.single;
        else if (char === "[" && !level.single) level.depth++;
        else if (char === "]" && !level.single && --level.depth === 0) level.part = "name";
      }
      i = end < 0 ? i + 1 : end + 1;
    }
    if (levels.length === 1) left += text.slice(start, i);
  }
  return { found, left, end: past ? "none" : "seen" };
}

/**
 * The commands that the substitutions run in what is between the braces of a
 * `${…}`, also in a `${…}` within it, in each of the READINGS, and those of the
 * READINGS that are `open`, as `scan` has it. `inQuotes` is whether the `${…}` is
 * in double quotes, and `quotes` whether the command has a `'` in it or after it.
 */
function substitutionsIn(text: string, inQuotes: boolean, quotes: boolean): { inner: string[]; open: Reading[] } {
  if (!/`|\$\(/.test(text)) return { inner: [], open: [] };
  const scans = (quotes ? READINGS : READINGS.slice(0, 1)).map((reading) => ({ reading, ...scan(text, "name", inQuotes, reading) }));
  return { inner: [...new Set(scans.flatMap(({ found }) => found))], open: scans.flatMap(({ reading, end }) => (end === "open" ? [reading] : [])) };
}

/** A `$…` that the shell can make several words of inside double quotes too: `$@`, `$X[@]` of zsh, `$=X`, `$^X` and `$~X` of zsh, and a `${…}` with an `@`, with one of zsh's flags or with `!`, which names another variable, maybe a list. */
const LISTS = /^(?:@|\w+\[\s*[@(]|[=^~]+[\w@*{]|\{[=^~(!])/;

/** A `$` with the end of a line that goes on where it decides what the `$` is: right after it, after the `{` of a `${`, after zsh's `=`, `^` or `~`, or before a `[`. bash joins the lines first and zsh doesn't always, as in `"$\⏎{x"`, so where the word ends can't be told. */
const BROKEN = /\$(?:[{=^~]*\\\n|\w+(?:\\\n)+\[)/;
const BROKEN_HERE = new RegExp(`^${BROKEN.source}`);

/** The command in words, operators and redirections, as the shell reads it, and whether it is `endless`: it has a heredoc with no line that ends it, which goes on to the end of the command. `piece` is whether it is only a piece of text, which may be no command, so that a `#` that zsh could read differently in one doesn't make it unreadable. Each `${…}` ends where `closing` says, and `others` are the READINGS in which one could end elsewhere. Given one of them as `followed`, it ends each `${…}` where that reading does, and throws Unfinished when that surely has no end. */
function lex(command: string, shell: Shell, piece: boolean, followed?: Followed): { tokens: Token[]; endless: boolean; others: Reading[] } {
  const tokens: Token[] = [];
  const waiting: Redir[] = []; // Heredocs, whose text starts on the next line.
  const others = new Set<Reading>();
  let elsewhere = false; // Whether a `${…}` before this ended elsewhere than `closing` says.
  let endless = false;
  let targetless: Redir | null = null; // The redirection that the next word is the target of.
  let word: Word | null = null;
  let i = 0;
  const brackets: boolean[] = []; // Those open here, each with whether it is in a sum, as in `((…))`, or a glob, as in `a(…)`.
  let open: boolean[] = []; // The unquoted braces open in the word, each with whether it has had a `,` or `..`.
  let dotAt = -1; // How long the word's `raw` was after its last unquoted dot.
  const current = (): Word => {
    if (word === null) {
      word = { kind: "word", text: "", raw: "", quoted: false, expands: false, splits: false, globs: false, range: false, braces: false, inner: [] };
      open = [];
      dotAt = -1;
    }
    return word;
  };
  /** Marks the word when an unquoted character, which isn't added to it yet, ends a brace expansion. */
  const brace = (w: Word, char: string) => {
    if (char === "{") open.push(false);
    else if (char === "," || (char === "." && dotAt === w.raw.length)) {
      if (open.length > 0) open[open.length - 1] = true;
    } else if (char === "}") {
      if (open.at(-1) === true) w.braces = true;
      else if (open.length > 1) open.pop(); // The last one stays open, since bash passes over the first `}` of `{a},b}`.
    }
    if (char === ".") dotAt = w.raw.length + 1;
  };
  const end = () => {
    if (word !== null && targetless !== null) {
      targetless.target = word;
      targetless = null;
    } else if (word !== null) tokens.push(word);
    word = null;
  };
  const operator = (text: string) => {
    targetless = null;
    tokens.push({ kind: "op", text });
  };
  /** Where `text` ends when it is at `i`, also with a line that goes on inside it, or -1. */
  const past = (text: string): number => {
    let at = i;
    for (const char of text) {
      while (command.startsWith("\\\n", at)) at += 2;
      if (command[at++] !== char) return -1;
    }
    return at;
  };
  /** Adds the text from `i` to `to` to the word as it is, as something that the shell changes. */
  const expansion = (w: Word, to: number, inner: string[] = []) => {
    w.text += command.slice(i, to);
    w.raw += command.slice(i, to);
    w.expands = true;
    w.inner.push(...inner);
    i = to;
  };
  /** Where the `${…}` at `i` ends, whose `}` is at `at` as `closing` has it, and the commands that its substitutions run. */
  const variable = (at: number, inQuotes: boolean): { to: number; inner: string[] } => {
    const text = command.slice(i + 2, at);
    if (followed === undefined) {
      const { inner, open } = substitutionsIn(text, inQuotes, command.includes("'", i));
      for (const reading of open) others.add(reading);
      return { to: at + 1, inner };
    }
    const { found, end } = scan(text, "name", inQuotes, followed, { after: command.slice(at), comments: followed.comments });
    if (end === "unsure") throw new Unreadable();
    const to = typeof end === "number" ? i + 2 + end : at + 1;
    // Without a `"` after it, the double quotes that it is in have no end either.
    if (end === "none" || (to !== at + 1 && inQuotes && !command.includes('"', to))) throw new Unfinished(elsewhere ? tokens.slice(0, tokens.findLastIndex((token) => token.kind === "op" && token.text === "\n") + 1) : []);
    if (typeof end === "number") elsewhere = true;
    return { to, inner: found };
  };
  /** Reads a `$…` at `i` into the word, inside double quotes or outside any. */
  const dollar = (w: Word, inQuotes: boolean) => {
    const next = command[i + 1];
    const after = command.slice(i + 1);
    if (BROKEN_HERE.test(command.slice(i))) throw new Refused(NO_BROKEN_LINE);
    const lists = LISTS.test(after);
    if (lists || (!inQuotes && next !== undefined && /[\w@*#?$!({-]/.test(next))) w.splits = true;
    if (next === "(") {
      const { to, inner } = substitutionAt(command, i);
      return expansion(w, to, inner);
    }
    if (next === "{") {
      const at = closing(command, i + 2, "{", "}");
      const { to, inner } = variable(at, inQuotes);
      if (BROKEN.test(command.slice(i + 2, to - 1))) throw new Refused(NO_BROKEN_LINE); // `closing` could have taken a `{` after it for one that opens.
      if (/@|\$[=^~]|\$\{[=^~(!]/.test(command.slice(i + 1, to - 1).replaceAll("\\\n", ""))) w.splits = true;
      return expansion(w, to, inner);
    }
    if (next === "'" && !inQuotes) {
      const at = closingAnsi(command, i);
      if (at < 0) throw new Unreadable();
      return expansion(w, at + 1);
    }
    // Bash drops the `$` of `$"…"`, so the word isn't what its text says.
    if (lists || (next !== undefined && /[\w@*#?$!-]/.test(next)) || (next === '"' && !inQuotes)) w.expands = true;
    w.text += "$";
    w.raw += "$";
    i++;
  };
  /** Reads a backtick substitution at `i` into the word. */
  const backtick = (w: Word) => {
    const { to, inner } = substitutionAt(command, i);
    expansion(w, to, inner);
  };
  while (i < command.length) {
    const char = command[i]!;
    const direct = "<>&".includes(char) ? shell.redirs.find((text) => past(text) > 0) : undefined;
    const range = shell.ranges && char === "<" ? /^<\d*-\d*>/.exec(command.slice(i, command.indexOf(">", i) + 1)) : null;
    const substitution = char === "<" || char === ">" ? past(`${char}(`) : -1; // Where what a `<(` or `>(` runs starts.
    if (char === "\\" && command[i + 1] === "\n") {
      i += 2;
    } else if (char === " " || char === "\t") {
      end();
      i++;
    } else if (char === "\n") {
      end();
      i++;
      for (const { text, heredoc } of waiting.splice(0)) {
        const written = command.slice(i).split("\n");
        // The shell takes the tabs, and only tabs, off each line of a `<<-`, its last one too.
        const lines = text === "<<-" ? written.map((line) => line.replace(/^\t+/, "")) : written;
        const found = lines.indexOf(heredoc!.delimiter);
        if (found < 0) endless = true;
        const last = found < 0 ? lines.length : found;
        heredoc!.body = lines.slice(0, last).join("\n");
        i += written.slice(0, last + 1).join("\n").length + 1;
      }
      operator("\n");
    } else if (char === "#" && word === null) {
      const next = command.indexOf("\n", i);
      const at = next < 0 ? command.length : next;
      // In a sum, as in `((#a))`, or a glob, as in `a(#b|)` or `a(b|)#`, zsh takes it for no comment, and reads what is after it.
      const last = before(command, i);
      if (!piece && (last === ")" || ((last === "(" || brackets.at(-1) === true) && command.slice(i, at).includes(")")))) throw new Unreadable();
      operator("#");
      i = at;
    } else if (";&|()".includes(char) && direct === undefined) {
      const attached = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      end();
      const text = [";;&", "&&", "||", ";;", ";&", "|&"].find((op) => command.startsWith(op, i)) ?? char;
      operator(text);
      if (text === "(") brackets.push(brackets.at(-1) === true || before(command, i) === "(" || (attached !== null && !attached.raw.endsWith("="))); // `x=(…)` is an array, whose lines can have comments.
      else if (text === ")") brackets.pop(); // The `)` of a pattern in a `case` closes none.
      i += text.length;
    } else if (substitution > 0) {
      const at = closing(command, substitution, "(", ")");
      expansion(current(), at + 1, [command.slice(substitution, at)]);
    } else if (range !== null) {
      const w = current();
      expansion(w, i + range[0].length);
      w.range = true;
      w.globs = true;
    } else if (direct !== undefined) {
      const redir: Redir = { kind: "redir", text: direct };
      const before = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      const apart = !shell.joinsNumber && command[i - 1] === "\n" && /^\d/.test(before?.raw ?? "");
      if ((char !== "&" || shell.describesBoth) && before !== null && shell.descriptor.test(before.raw) && !apart) {
        redir.descriptor = before;
        word = null;
      }
      end();
      i = past(direct);
      tokens.push(redir);
      const heredoc = direct === "<<" || direct === "<<-";
      targetless = heredoc ? null : redir;
      if (shell.endsAtDash && (direct === ">&" || direct === "<&")) {
        let at = i;
        while (command[at] === " " || command[at] === "\t" || command.startsWith("\\\n", at)) at += command[at] === "\\" ? 2 : 1;
        if (command[at] === "-") {
          i = at + 1;
          targetless = null;
        }
      }
      if (heredoc) {
        while (command[i] === " " || command[i] === "\t") i++;
        const start = i;
        while (i < command.length && !" \t\n;&|()<>".includes(command[i]!)) i++;
        const raw = command.slice(start, i);
        const delimiter = raw.replace(/['"\\]/g, "");
        // An empty word in quotes has the heredoc end at an empty line. One that a line break cuts goes on in the next line.
        if ((delimiter === "" && !/^(''|"")+$/.test(raw)) || (raw.endsWith("\\") && command[i] === "\n")) throw new Unreadable();
        redir.heredoc = { delimiter, body: "", quoted: delimiter !== raw };
        waiting.push(redir);
      }
    } else if (char === "'") {
      const at = command.indexOf("'", i + 1);
      if (at < 0) throw new Unreadable();
      const w = current();
      w.text += command.slice(i + 1, at);
      w.raw += command.slice(i, at + 1);
      w.quoted = true;
      i = at + 1;
    } else if (char === '"') {
      const w = current();
      w.quoted = true;
      w.raw += '"';
      i++;
      while (command[i] !== '"') {
        if (i >= command.length) throw new Unreadable();
        const inside = command[i]!;
        if (inside === "\\" && i + 1 < command.length) {
          const next = command[i + 1]!;
          w.text += next === "\n" ? "" : '$`"\\'.includes(next) ? next : `\\${next}`;
          w.raw += command.slice(i, i + 2);
          i += 2;
        } else if (inside === "$") dollar(w, true);
        else if (inside === "`") backtick(w);
        else {
          w.text += inside;
          w.raw += inside;
          i++;
        }
      }
      w.raw += '"';
      i++;
    } else if (char === "\\") {
      const w = current();
      w.text += command[i + 1] ?? "";
      w.raw += command.slice(i, i + 2);
      w.quoted = true;
      i += 2;
    } else if (char === "$") {
      dollar(current(), false);
    } else if (char === "`") {
      const w = current();
      w.splits = true;
      backtick(w);
    } else {
      const w = current();
      if ("*?[{~".includes(char)) w.expands = true;
      if ("*?[".includes(char)) w.globs = true;
      brace(w, char);
      w.text += char;
      w.raw += char;
      i++;
    }
  }
  end();
  while (tokens.length > 0 && tokens.at(-1)!.kind === "op" && (tokens.at(-1) as Op).text === "\n") tokens.pop();
  return { tokens, endless: endless || waiting.length > 0, others: [...others] };
}

/** The commands among the tokens, each with the words and redirections between two operators. */
function commandsIn(tokens: Token[]): Token[][] {
  const commands: Token[][] = [[]];
  for (const token of tokens) {
    if (token.kind === "op") commands.push([]);
    else commands.at(-1)!.push(token);
  }
  return commands.filter((command) => command.length > 0);
}

/** The words of the shell that open a group of commands that `heldIn` follows, each with the one that closes it. */
const CLOSED_BY = new Map([["{", "}"], ["if", "fi"], ["while", "done"], ["until", "done"], ["for", "done"], ["select", "done"]]);
const CLOSERS = new Set(CLOSED_BY.values());

/** The words of the shell inside a group, each with the closer of the group that it stands in, whether that group could be closed before it, and whether it could be after it. */
const INSIDE = new Map([["do", { closer: "done", before: false, after: true }], ["then", { closer: "fi", before: false, after: true }], ["elif", { closer: "fi", before: true, after: false }], ["else", { closer: "fi", before: true, after: true }]]);

/** The words of the shell that `heldIn` doesn't follow: the patterns of a `case`, up to its `esac`, can be any word, bash and zsh read what is after a `coproc` differently, and the others are zsh's own. */
const UNFOLLOWED = new Set(["case", "esac", "foreach", "end", "always", "repeat", "coproc"]);

/** Every word that bash or zsh takes for the shell's, where it can be one. */
const RESERVED = new Set([...CLOSED_BY.keys(), ...CLOSERS, ...INSIDE.keys(), ...UNFOLLOWED, "function", "time", "!", "[["]);

/** The words that zsh has before a command to change how it is run. */
const MODIFIERS = new Set(["noglob", "nocorrect", "-"]);

/** The words of the shell with a command right after them. */
const SHELL_WORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{"]);

/** Words of the shell, and of zsh alone, that a command can come after and that RUNS_ANOTHER doesn't have. `kindOf` doesn't look behind them. */
const COMES_BEFORE = new Set([...CLOSERS, "esac", "end", "always", "for", "foreach", "repeat"]);

/** The word as zsh reads it where a command can start: without a `{` that it starts with, which opens a group there also with no space after it, as in `{git log; }`. A `{` of its own stays. */
function unbraced(word: Word): Word {
  let braces = 0;
  while (word.raw[braces] === "{" && word.raw.length > braces + 1) braces++;
  return braces === 0 ? word : { ...word, raw: word.raw.slice(braces), text: word.text.slice(braces) };
}

/** Where the `do` or the `{` is of the loop at `at`, as in `for x do git log`, or the end of the words when they are only what it goes through. */
function bodyAt(words: Word[], at: number): number {
  let body = at + 1;
  while (body < words.length && words[body]!.raw !== "do" && !words[body]!.raw.startsWith("{")) body++;
  return Math.min(body, words.length);
}

/** Where the words start after the first `]]` from `at` on, or the end of the words when there is none. */
function afterTest(words: Word[], at: number): number {
  let end = at;
  while (end < words.length && words[end]!.raw !== "]]") end++;
  return Math.min(end + 1, words.length);
}

/** Where the command starts in the words of a part, after words of the shell, variables and a test in `[[ … ]]`: as at `git` in `do git log`, `} then git log`, `for x do git log`, `repeat 2 git log` or `if [[ -n x ]] then git log`. */
function commandAt(words: Word[]): number {
  let at = 0;
  while (at < words.length) {
    const word = unbraced(words[at]!);
    if (["for", "foreach", "select"].includes(word.raw)) at = bodyAt(words, at);
    else if (word.raw === "[[") at = afterTest(words, at);
    else if (word.raw === "repeat") at += 2;
    else if (isAssignment(word) || SHELL_WORDS.has(word.raw) || COMES_BEFORE.has(word.raw)) at++;
    else return at;
  }
  return words.length;
}

/** Whether the redirection gives stdin from a file, and not from a heredoc. */
const isFromFile = (token: Token) => token.kind === "redir" && token.text.startsWith("<") && !token.text.startsWith("<<");

/** A group that is open: the word or bracket that closes it, its first command, and whether its closer can come now, as after the `do` of a loop. Only a `group` can be given a file. A `(` can also be of a `function`, as in `f()`, of a `test`, as in `[[ (a) ]]`, or `plain`, among a command's words, as in `x=(a)` or `+(a)`. */
interface Group {
  closer: string;
  from: number;
  ready: boolean;
  kind: "group" | "function" | "test" | "plain";
}

/**
 * What the word before lets the next one be: at the `start` of a command, one
 * of the shell's; after a group has `closed`, only one that can follow it; and
 * in `doubt`, as after a redirection or an assignment, one that bash and zsh
 * can read differently. A `name` is a command's first word, which could be a
 * function's, and `plain` any after it. The `header` of a loop is right after
 * its `for`, and its `list` the words after that. `function` is right after
 * that word, and `named` after the name that follows it.
 */
type State = "start" | "closed" | "doubt" | "name" | "plain" | "header" | "list" | "function" | "named";

/** A plain word that can be a function's name. */
const NAME = /^[\w.:-]+$/;

/**
 * For each command among the tokens, by how many more groups with stdin from a
 * file it is held than the one before it, so that nested groups cost no more
 * than one pass. A group is one in brackets or braces, a loop or an `if`. Null
 * when that isn't sure: it follows only the forms that bash and zsh read alike,
 * and gives up at any other, such as a `case`, a loop or an `if` in one of
 * zsh's short forms, a word of the shell after an assignment, a redirection, a
 * test or `function`, or a file for a command with a bracket among its words.
 */
function heldIn(tokens: Token[]): number[] | null {
  const change: number[] = [];
  const open: Group[] = [];
  let at = 0; // The command here, by how many operators are before it.
  let state: State = "start";
  let ended: Group | null = null; // The group that the next redirection is for.
  let odd = false; // Whether a bracket among this command's words came before, after which zsh can take any of them for the shell's.
  let testing = false; // Whether this is inside `[[ … ]]`, where no word is one of the shell's.
  for (const [i, token] of tokens.entries()) {
    if (token.kind === "op") {
      const { text } = token;
      at++;
      if (testing) {
        if (text === "(") open.push({ closer: ")", from: at, ready: true, kind: "test" });
        else if (text === ")") {
          if (open.pop()?.kind !== "test") return null;
        } else if (!["&&", "||", "|", "\n", "#"].includes(text)) return null;
        continue;
      }
      if (text === "(") {
        const kind = odd ? "plain" : state === "start" || state === "header" ? "group" : state === "name" || state === "named" ? "function" : "plain";
        open.push({ closer: ")", from: at, ready: true, kind });
      } else if (state === "header" || state === "function" || (state === "named" && text !== "\n" && text !== "#") || [";;", ";&", ";;&"].includes(text)) return null;
      state = "start";
      odd = false;
      ended = null;
      if (text !== ")") continue;
      const group = open.pop();
      if (group?.closer !== ")") return null;
      const before = tokens[i - 1]!;
      if (group.kind === "group") {
        state = "closed";
        ended = group;
      } else if (group.kind !== "function" || before.kind !== "op" || before.text !== "(") {
        state = "doubt";
        odd = true;
      }
      continue;
    }
    if (token.kind === "redir") {
      if (token.target === undefined && token.heredoc === undefined && !token.text.endsWith("&")) return null; // Only one such as `2>&-` has no word after it.
      if (testing) continue;
      if (["header", "list", "function", "named"].includes(state) || (odd && isFromFile(token))) return null;
      if (ended !== null && isFromFile(token)) {
        change[ended.from] = (change[ended.from] ?? 0) + 1;
        change[at] = (change[at] ?? 0) - 1;
      }
      state = ["name", "plain"].includes(state) ? "plain" : "doubt";
      continue;
    }
    const { raw } = token;
    if (testing) {
      if (raw !== "]]") continue;
      if (open.at(-1)?.kind === "test") return null;
      testing = false;
      state = "doubt";
      continue;
    }
    const isReserved = RESERVED.has(raw);
    if (raw === "}" ? state !== "start" && state !== "closed" : /^\{[^}]+$/.test(raw)) return null; // zsh ends a group at any `}`, and opens one at a `{` with no space after it.
    if (state === "function") {
      if (isReserved || !NAME.test(raw)) return null;
      state = "named";
    } else if (["name", "plain", "header", "list"].includes(state)) {
      const isLoop: boolean = state === "header" || state === "list";
      if (raw === "{" || (isReserved && (odd || isLoop))) return null;
      state = isLoop ? "list" : "plain";
    } else if (isReserved) {
      if (state === "doubt" || odd || UNFOLLOWED.has(raw) || (state === "named" && raw !== "{")) return null;
      const group = open.at(-1);
      const inside = INSIDE.get(raw);
      const closer = CLOSED_BY.get(raw);
      if (CLOSERS.has(raw)) {
        if (group?.closer !== raw || !group.ready) return null;
        ended = open.pop()!;
        state = "closed";
      } else if (inside !== undefined) {
        if (group?.closer !== inside.closer || group.ready !== inside.before) return null;
        group.ready = inside.after;
        ended = null;
        state = "start";
      } else {
        if (state === "closed") return null;
        if (closer !== undefined) open.push({ closer, from: at, ready: closer === "}", kind: "group" });
        testing = raw === "[[";
        state = raw === "for" || raw === "select" ? "header" : raw === "function" ? "function" : "start";
      }
    } else {
      if (state === "closed" || state === "named" || raw === "]]" || raw.startsWith("{")) return null;
      if (raw.includes("=") || MODIFIERS.has(raw)) state = "doubt";
      else state = state === "start" && NAME.test(raw) ? "name" : "plain";
    }
  }
  return open.length > 0 || testing ? null : change;
}

/** The commands among the tokens, as `commandsIn` cuts them, each with whether a group around it gets its stdin from a file, and whether `heldIn` was `unsure` of that. */
function partsIn(tokens: Token[]): { parts: { part: Token[]; fed: boolean }[]; unsure: boolean } {
  const change = tokens.some(isFromFile) ? heldIn(tokens) : [];
  const parts: { part: Token[]; fed: boolean }[] = [];
  let at = 0;
  let held = change?.[0] ?? 0;
  let part: Token[] = [];
  const cut = () => {
    if (part.length > 0) parts.push({ part, fed: change === null || held > 0 });
    part = [];
  };
  for (const token of tokens) {
    if (token.kind === "op") {
      cut();
      held += change?.[++at] ?? 0;
    } else part.push(token);
  }
  cut();
  return { parts, unsure: change === null };
}

const wordsOf = (tokens: Token[]) => tokens.filter((token): token is Word => token.kind === "word");

const redirsOf = (tokens: Token[]) => tokens.filter((token): token is Redir => token.kind === "redir");

/** The commands that the substitutions run, in the words, and in the descriptors and the targets of the redirections. */
const innerOf = (tokens: Token[]) => tokens.flatMap((token) => (token.kind === "word" ? token.inner : token.kind === "redir" ? [...(token.descriptor?.inner ?? []), ...(token.target?.inner ?? [])] : []));

/** The texts that a `<<<` gives a command on stdin, which a shell or xargs runs as it does its words. */
const hereStrings = (tokens: Token[]) => redirsOf(tokens).flatMap(({ text, target }) => (text === "<<<" && target !== undefined ? [target] : []));

/** Programs that run a command that their words name, and words of the shell that come before a command. zsh's `-` isn't one of them, since `kindOf` reads the lines of a message too, where it starts an item of a list. */
const RUNS_ANOTHER = new Set(["noglob", "nocorrect", "env", "command", "exec", "builtin", "eval", "source", ".", "xargs", "sudo", "doas", "nohup", "nice", "time", "timeout", "gtimeout", "stdbuf", "caffeinate", "script", "watch", "parallel", "find", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "osascript", "if", "then", "else", "elif", "do", "while", "until", "!", "{", "coproc", "select", "function"]);

/** Those of them that read a word after `-c` as a command. */
const TAKES_C = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "script"]);

/** Those that join their words, without their quotes, and read that as a command. */
const JOINS_WORDS = new Set(["eval", "watch", "parallel"]);

/** The word that a program in TAKES_C reads as a command, among those after it, as in `sh -c '…'` or `bash -euo pipefail -c '…'`. */
function textOf(program: string, rest: Word[]): string | undefined {
  if (!TAKES_C.has(program)) return undefined;
  let at = rest.findIndex(({ text }) => /^-\w+$/.test(text) && text.includes("c"));
  if (at < 0) return undefined;
  while (at < rest.length && /^[-+]/.test(rest[at]!.text)) at += /^[-+]\w*[oO]/.test(rest[at]!.text) ? 2 : 1; // `-o` and `-O` take the next word, as in `-ceuo pipefail`.
  return rest[at]?.text;
}

/** Whether one of the words is a program that reads its stdin as commands: a shell, or `source`, with nothing after it but options or a file such as `/dev/stdin`. So it isn't one in `bash check.sh`. */
function runsStdin(words: Word[]): boolean {
  return words.some((word, at) => {
    const name = path.basename(unbraced(word).text);
    if (!TAKES_C.has(name) && name !== "source" && name !== ".") return false;
    const next = words[at + 1];
    if (next === undefined) return true;
    if (!/^([-+]|\/(dev|proc)\/)/.test(next.text)) return false;
    budget -= words.length - at; // So that many of them cost no more than the budget.
    return budget < 0 || textOf(name, words.slice(at + 1)) === undefined;
  });
}

/** The command that `env` splits out of the value of its `-S`, with the words after that as they are written, since the shell can change them first, or null when none of its own options is one. */
function splitByEnv(rest: Word[]): string | null {
  for (let i = 0; i < rest.length; i++) {
    const { text } = rest[i]!;
    if (/^[A-Za-z_]\w*\+?=/.test(text)) continue;
    if (text === "--" || !text.startsWith("-")) return null;
    const long = /^--([a-z][a-z-]*)(=)?/.exec(text);
    let value: string | undefined;
    if (long !== null) {
      const [start, name, equals] = long;
      if (!"split-string".startsWith(name!)) {
        if (equals === undefined && ["unset", "chdir", "argv0"].some((one) => one.startsWith(name!))) i++; // Its value.
        continue;
      }
      value = equals === undefined ? rest[++i]?.text : text.slice(start.length);
    } else {
      const at = text.search(/[SuCPa]/); // Those that take the rest of the word, or else the next one.
      if (at < 0) continue;
      const attached = text.slice(at + 1);
      const given = attached === "" ? rest[++i]?.text : attached;
      if (text[at] !== "S") continue;
      value = given;
    }
    return value === undefined ? null : ["env", value, ...rest.slice(i + 1).map((word) => word.raw)].join(" ");
  }
  return null;
}

/** The programs that the guard has a word on. */
const GUARDED = ["git", "gh", "hive", "security"];

/** Whether the text has one of the programs in it as a word, also one that quotes, backslashes or a line break cut up, as in `g''it`. */
const mentions = (text: string, programs: string[]) =>
  [text, text.replace(/\\\n|\$(?=['"])|['"\\]/g, "")].some((one) => programs.some((name) => new RegExp(`(^|[^\\w.-])${name}([^\\w.-]|$)`).test(one)));

/** Whether a command that can't be read could run one of the programs: when it mentions one, or when a variable, a substitution or a glob is where a program could be, as in `g${x}it`. The shell runs some of these, as one whose heredoc has no end. */
const couldRun = (command: string, programs: string[]) =>
  mentions(command, programs) ||
  command.split(/[;&|(){}\n]/).some((part) => {
    const words = part.split(/\s+/).filter((word) => word !== "" && !/^[A-Za-z_]\w*\+?=/.test(word));
    const first = path.basename(words[0] ?? "");
    const places = RUNS_ANOTHER.has(first) || COMES_BEFORE.has(first) ? words : words.slice(0, 1);
    return places.some((word) => /[$`*?[]/.test(word));
  });

/** What a command is, of those that the guard has a word on. `hidden` is one whose name the guard can't be sure of, or one that another program runs. */
type Kind = "fetch" | "push" | "git" | "gh" | "test" | "security" | "hidden";

/** Whether the word sets a variable for the command after it. */
const isAssignment = (word: Word) => /^[A-Za-z_]\w*\+?=/.test(word.raw);

/** Whether a word that the shell changes, by a glob or a brace, could become one of `names`. One with a variable or a substitution could become anything. */
function couldBe(raw: string, names: string[]): boolean {
  if (/[$`]/.test(raw)) return true;
  let pattern = "";
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i]!;
    const close = char === "[" ? raw.indexOf("]", i + 2) : char === "{" ? raw.indexOf("}", i + 1) : -1;
    if (char === "*") pattern += ".*";
    else if (char === "?") pattern += ".";
    else if (close > 0) {
      pattern += ".*";
      i = close;
    } else if (/[\w-]/.test(char)) pattern += char;
    else if (char === "/" || char === "~") pattern = "";
    else pattern += `\\${char}`;
  }
  return names.some((name) => new RegExp(`^${pattern}$`, "i").test(name));
}

/** What the command in the tokens is, or null when it is none that the guard has a word on. `from` is where it comes from: the agent's `own` command, a `command` within it, or a `piece` of text, as `isGuarded` has it. */
function kindOf(part: Token[], from: "own" | "command" | "piece"): Kind | null {
  const words = wordsOf(part);
  // A `{` of its own opens a group, whose first command is the words after it, as after a `(`. It isn't left to `RUNS_ANOTHER`, which would take each argument for a command too, and so refuse `{ echo "$HOME"; }`.
  let start = 0;
  while (words[start]?.raw === "{") start++;
  const first = words.findIndex((word, at) => at >= start && !isAssignment(word));
  if (first < 0) return null;
  const program = words[first]!;
  // The agent's own shell leaves a `{fd}` as it is, where it takes none for a descriptor. In a command within, csh would make `{git}` into `git`, and xargs or find put a name in place of it.
  if (from === "own" && /^\{[A-Za-z_]\w*(\[\w*\])?\}$/.test(program.raw)) return null;
  if (program.expands) return couldBe(program.raw, GUARDED) ? "hidden" : null;
  const name = path.basename(program.text);
  const rest = words.slice(first + 1);
  if (RUNS_ANOTHER.has(name)) {
    const piece = from === "piece";
    const here = hereStrings(part);
    if (here.length > 0 && runsStdin(words) && here.some(({ text }) => isGuarded(text, piece))) return "hidden";
    const given = textOf(name, rest);
    for (const text of runBy([...rest, ...here])) if (isGuarded(text, piece || !(JOINS_WORDS.has(name) || text === given))) return "hidden";
    return null;
  }
  if (name === "security") return "security";
  if (name === "gh") return "gh";
  if (name === "hive") return rest[0]?.text === "test" ? "test" : null;
  if (name !== "git") return null;
  if (rest.some((word) => /^--(upload-pack|receive-pack|exec)/.test(word.text))) return "git";
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) at += ["-C", "-c", "--git-dir", "--work-tree", "--config-env", ...TAKES_NEXT].includes(rest[at]!.text) ? 2 : 1;
  const sub = rest[at];
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub.raw, ["fetch", "push"]) ? "git" : null;
  return sub.text === "fetch" || sub.text === "push" ? sub.text : null;
}

/** What `isGuarded` said of each command, so that each is judged once. A command that runs another has every run of its words judged, and each of those has its own judged again, which without this grows twice as long with each word, as in `nice nice … nice`, and the guard would answer too late. */
const judged = new Map<string, boolean>();

/** What `gitReadsOf` said of each command, by whether a command before it may have moved and whether its stdin is a file, so that each is read once. */
const readsSaid = new Map<string, string | null>();

/** What `outside` said of each path, by the folder that it is taken from, since asking the disk is slow and a command can name one many times. */
const outsideSaid = new Map<string, boolean>();

/** How many characters `isGuarded` and `gitReadsOf` may still be given for the command that `judge()` is given, which it sets. A command can name commands within commands, as a wrapper of quoted words, which the guard reads again at each level, so no shape of its words could take more of the guard's time than this. Past it, `isGuarded` says yes to all, `gitReadsOf` refuses, and `judge()` refuses the command, and says why. A guard that answers too late can't say why, and before Claude Code v2.1.295 it refuses nothing. */
let budget = Infinity;

/** What `judge()` lets the guard read again of a command of this length: a few times the command itself, and enough for every command that an agent writes. */
const budgetFor = (length: number) => 1_000_000 + 20 * length;

/** Why a command that spent the budget is refused. */
const TOO_MANY = "This command names too many commands within others for hive to read in time. Write it plainly, with fewer wrappers and quoted commands.";

/**
 * The options of git that read a file's content, by the commands that take
 * them: the long ones, each with whether it takes a value, which may only be
 * `-` for stdin, and the short ones. Beside them, the options that take a
 * value that isn't a file, so that it isn't taken for an option or a path:
 * the short ones that take the rest of their word or else the next word, the
 * short ones that take only the rest of their word, as in `-Skey`, and the
 * long ones that take the next word when they have no `=`. `paths` are the
 * options whose value is a file that git may read when it is in the card's
 * folder. `ends` is whether `--` ends the options for sure. It isn't set for
 * `blame`, which also takes options of `git log`, such as `--since`, that would
 * take the `--` as their value. For the same reason, `-L` of `blame` isn't in
 * `next`, and the word after its `--contents` is read as an option too: such an
 * option before it could have taken the `-L` or the `--contents` as its value.
 * `ls-files`, `config` and `hash-object` are read the same way, so that no
 * option of theirs that isn't here can hide the one after it. `exact` are the
 * options that read no file outside, and whose whole name is the start of one
 * that does: git takes such a name for the option itself.
 *
 * `output`, of the commands in WRITES, writes a file rather than reads one. It
 * has no value here, so that not even `-` is let through, which git takes as
 * the name of a file. Those commands name no options that take the next word:
 * one skipped wrongly, as the `-S` of `--author -S`, would let an `--output`, an
 * `-O` or a path through. Those that do are among the ones that take only the
 * rest of their word, so that an `O` in it isn't taken for `-O`. `-O` itself
 * isn't here, since its file may be one in the card's folder.
 */
const READS: Record<string, { long: [name: string, value: boolean][]; short: string; next: string; attached: string; longValues: string[]; paths?: { long: string[]; short: string }; exact?: string[]; ends?: boolean }> = {
  add: { long: [["pathspec-from-file", true]], short: "", next: "", attached: "", longValues: [] },
  checkout: { long: [["pathspec-from-file", true]], short: "", next: "bB", attached: "", longValues: [] },
  restore: { long: [["pathspec-from-file", true]], short: "", next: "s", attached: "", longValues: ["source"] },
  rm: { long: [["pathspec-from-file", true]], short: "", next: "", attached: "", longValues: [] },
  commit: {
    long: [
      ["pathspec-from-file", true],
      ["file", true],
      ["template", true],
    ],
    short: "Ft",
    next: "mcCU",
    attached: "Su",
    longValues: ["message", "author", "date", "reuse-message", "reedit-message", "fixup", "squash", "trailer", "cleanup"],
  },
  merge: { long: [["file", true]], short: "F", next: "sXm", attached: "S", longValues: ["message", "strategy", "strategy-option"] },
  blame: { long: [], short: "", next: "", attached: "L", longValues: [], paths: { long: ["contents"], short: "" } },
  grep: { long: [["no-index", false]], short: "", next: "eABCm", attached: "O", longValues: [], paths: { long: [], short: "f" }, ends: true },
  "ls-files": { long: [], short: "", next: "", attached: "x", longValues: [], paths: { long: ["exclude-from", "exclude-per-directory"], short: "X" }, exact: ["exclude"] },
  config: { long: [], short: "", next: "", attached: "", longValues: [], paths: { long: ["file"], short: "f" } },
  "hash-object": { long: [["stdin-paths", false]], short: "", next: "", attached: "t", longValues: [], paths: { long: [], short: "" }, exact: ["stdin"] },
  diff: {
    long: [
      ["no-index", false],
      ["output", false],
    ],
    short: "",
    next: "",
    attached: "SGIUMCBXl",
    longValues: [],
  },
  log: { long: [["output", false]], short: "", next: "", attached: "SGIUMCBXlLn", longValues: [] },
  show: { long: [["output", false]], short: "", next: "", attached: "SGIUMCBXlLn", longValues: [] },
};

/** The commands of git that write what they print to a file with `--output`, and that read a file for the order of a diff with `-O`. */
const WRITES = ["diff", "log", "show"];

/** The commands of git with `paths` in READS that take a `-` as the name of a file, and not as stdin. */
const DASH_IS_A_FILE = new Set(["ls-files", "hash-object"]);

/** git's options before its command that point it at other folders or settings, or at other programs: each refused as a word of its own, with `=`, or attached. */
const ELSEWHERE = ["-C", "-c", "--git-dir", "--work-tree", "--config-env", "--exec-path"];

/** Those of git's options before its command that take the next word as their value. */
const TAKES_NEXT = ["--namespace", "--super-prefix", "--attr-source", "--shallow-file"];

/** Programs that run a command with words that they take from stdin or from files, which the guard can't see. */
const WORDS_FROM_ELSEWHERE = new Set(["xargs", "parallel", "find"]);

const NO_FILE = "git reads no message from a file here: give it with `-m 'a message'`, or on stdin, as in `-F - <<'EOF'`";
const NO_STDIN_FILE = "git takes no stdin from a file: give it as a heredoc, as in `-F - <<'EOF'`.";
const NO_BRACES = "Write each word out, with no braces for the shell to expand, as in `git add src/a.ts src/b.ts`";
const NO_PATHSPEC_FILE = "git reads no paths from a file here: name them as words, as in `git restore src/a.ts`, or give them on stdin, as in `--pathspec-from-file=- <<'EOF'`";
const IN_WORKTREE = "git diff compares only what is in the card's folder: name paths inside it, as in `git diff HEAD~1 -- src`";
const GREP_IN_WORKTREE = "git grep searches only the card's worktree here: search it with plain `git grep`, without `--no-index`, or other files with `grep -r`";
const FILE_IN_WORKTREE = "git reads only a file in the card's folder here: name one inside it, as in `git grep -f patterns.txt`, with no `cd` before it in the command, or give it on stdin, as in `git grep -f - <<'EOF'`";
const NO_STDIN_PATHS = "hive can't see the paths that `--stdin-paths` takes: name them as words, as in `git hash-object src/a.ts`";
const SPELLED_OUT = "Write each option of git out, with no variable, substitution or glob in its name, since the shell could make another option of it. Put a value with one in quotes and right after its option, as in `git commit -m\"$MESSAGE\"`, `git grep -e\"$WORD\"` or `git blame -L\"$FROM,$TO\"`, and start a path with `./`, as in `./\"$FILE\"`. A list, such as `\"$@\"` or `\"${LIST[@]}\"`, isn't taken in quotes either, since the shell makes several words of it";
const NO_OUTPUT = "git writes its output to no file here: leave out `--output`, and read what git prints";
const ORDER_IN_WORKTREE = "git reads a file for the order of a diff only in the card's folder: give `-O` a relative path inside it, as in `git diff -Oorder.txt`, with no `cd` before it in the command";
const WRITTEN_OUT = "Write each word out where git could take it as an option: a path with a folder or a name first, as in `./*.ts` or `src/*.ts`, a commit by its name or hash, and an option by its full name, with no variable or substitution in its place";
const HASHED = "git hash-object reads only a file in the card's folder here: name each one as it is, as in `git hash-object src/a.ts`, with no variable, substitution, wildcard or braces in it, in quotes too, and no `cd` before it in the command, or give its text on stdin, as in `git hash-object --stdin <<'EOF'`. Put the value of an option right after it, in quotes, as in `git hash-object --path=\"$FILE\" src/a.ts`";
/** What to do in place of FILE_IN_WORKTREE, and of SPELLED_OUT and WRITTEN_OUT, for the commands that wouldn't take what those advise. */
const ADVICE: Record<string, { file?: string; word?: string }> = {
  "ls-files": {
    file: "git ls-files reads only a file in the card's folder here: name one inside it, as in `git ls-files -o -X patterns.txt`, with no variable, substitution, wildcard or braces in its name, in quotes too, and no `cd` before it in the command, or give each pattern by itself, as in `git ls-files -o -x'*.log'`",
  },
  config: {
    word: "Write each option of git config out, and start each other word with a plain letter, in quotes where it has a variable, a substitution or a wildcard, as in `git config --get user.\"$KEY\"`, since the shell could make an option of it. Put the value of an option right after it, as in `--default=\"$VALUE\"`. A list, such as `\"$@\"`, isn't taken in quotes either",
  },
  "hash-object": { file: HASHED, word: HASHED },
};
const PLAIN_GIT = "Run git in the card's own folder, as plain `git <command>`, with no `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env` or `--exec-path`, and no variable set before it";

/** The real path of a file, following each link along it, as far as the path is there, and the rest of it as it is written. Null for a path through a link that leads nowhere, which could lead anywhere once its target is made. */
function realPath(from: string, written: string): string | null {
  let at = realpathSync(from);
  for (const part of written.split("/")) {
    if (part === "" || part === ".") continue;
    const next = path.join(at, part);
    try {
      at = realpathSync(next);
    } catch {
      if (lstatSync(next, { throwIfNoEntry: false }) !== undefined) return null;
      at = next;
    }
  }
  return at;
}

/** Whether a word that git takes as a path to read, as git diff does or as the file of an option such as `-O`, names something outside the card's folder, or could. */
function outside(word: Word, place: Place, cwd: string): boolean {
  if (/[$`]/.test(word.raw) || word.inner.length > 0 || word.range || /[*?[]/.test(word.raw) || /\{[^}]*(,|\.\.)[^}]*\}/.test(word.raw)) return true;
  if (word.text.startsWith("/") || word.text.startsWith("~")) return true;
  const key = `${cwd}\0${word.text}`;
  let said = outsideSaid.get(key);
  if (said === undefined) {
    try {
      const root = realpathSync(place.folder);
      const real = realPath(cwd, word.text);
      said = real === null || (real !== root && !real.startsWith(`${root}${path.sep}`));
    } catch {
      said = true;
    }
    outsideSaid.set(key, said);
  }
  return said;
}

/** git's commands whose only option in READS writes a file. Their `-O` reads one, but only an option can hold it, and `gitReadsIn` refuses a brace expansion in one. */
const WRITES_ONLY = new Set(["log", "show"]);

/** Whether git, whose words start at `from`, has a brace expansion that could make an option that reads a file: in any word of a command that READS has such an option for, or else up to git's command, where it could make another word the command. `last` is where the last word with one is. A brace can make `--output` or `-O` only in a word that starts with one, or in an option, by its name or among its letters, which `gitReadsIn` refuses for `log` and `show`. */
function bracesFrom(words: Word[], from: number, last: number): boolean {
  let at = from;
  while (at < words.length && words[at]!.text.startsWith("-")) at += TAKES_NEXT.includes(words[at]!.text) ? 2 : 1;
  const sub = words[at];
  if (sub !== undefined && READS[sub.text] !== undefined && !WRITES_ONLY.has(sub.text)) return last >= from;
  return words.slice(from, at + 1).some((word) => word.braces);
}

/** Programs that take a command as text, which can name git in ways that only another reading shows, as in `eval '"git"' …` or `sh -c 'true;git …'`. env does so only with `-S`, but its options aren't told apart, since one can be a value of another or be made by a brace expansion. */
const TAKES_TEXT = new Set(["eval", "env", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "script", "osascript", "watch", "parallel"]);

/**
 * Whether a git behind a program in RUNS_ANOTHER, which the words start with,
 * has such a brace expansion. It goes by the words as they were written, since
 * `runBy` joins them without their quotes, which can hide one, as in
 * `--{file=x,date='a b'}`. Behind a program that takes a command as text, any
 * brace expansion counts once `git` is anywhere in the words, whatever is
 * around it. That refuses some commands that run no git, since telling them
 * apart would take reading the text as that program does.
 */
function bracesBehind(words: Word[]): boolean {
  const last = words.findLastIndex((word) => word.braces);
  if (last < 0) return false;
  if (words.some((word, at) => path.basename(word.text) === "git" && bracesFrom(words, at + 1, last))) return true;
  const program = words.findIndex((word) => TAKES_TEXT.has(path.basename(word.text).toLowerCase())); // A Mac's disk usually ignores case.
  return program >= 0 && last >= program && words.some((word) => /git/i.test(word.text.replace(/\\\n|['"\\]/g, "")));
}

/** Why a git command, in its words after `git`, could read a file outside the card's folder or write what it prints to a file, or null when nothing in it, as it is written, does either. What a variable or a substitution puts later in a word isn't seen. `fed` is whether its stdin is a file. */
function gitReadsIn(rest: Word[], place: Place, cwd: string, moved: boolean, fed: boolean): string | null {
  if (fed) return NO_STDIN_FILE;
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) {
    const text = rest[at]!.text;
    if (ELSEWHERE.some((option) => text.startsWith(option))) return `${PLAIN_GIT}.`;
    at += TAKES_NEXT.includes(text) ? 2 : 1;
  }
  const sub = rest[at];
  const reads = sub === undefined || sub.expands ? undefined : READS[sub.text];
  // Before the loop below, which passes over values. With `ends`, a brace expansion counts only before the `--`, which that loop finds.
  if (reads?.ends ? rest.slice(0, at).some((word) => word.braces) : bracesFrom(rest, 0, rest.findLastIndex((word) => word.braces))) return `${NO_BRACES}.`;
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub.raw, Object.keys(READS)) ? `${PLAIN_GIT}, with its command by its plain name.` : null;
  if (reads === undefined) return null;
  const why = (long: string) => (long === "pathspec-from-file" ? `${NO_PATHSPEC_FILE}.` : long === "no-index" ? (sub.text === "grep" ? `${GREP_IN_WORKTREE}.` : `${IN_WORKTREE}, without \`--no-index\`.`) : long === "output" ? `${NO_OUTPUT}.` : long === "stdin-paths" ? `${NO_STDIN_PATHS}.` : `${NO_FILE}.`);
  const args = rest.slice(at + 1);
  /** Whether the value of an option in `paths`, or a path of `hash-object`, is a file that git may not read. Without a value, git itself refuses the option. `ls-files` takes its files from the top of the worktree, wherever it runs, so there they are judged from both. */
  const barred = (value: Word | undefined) =>
    value !== undefined && (value.text !== "-" || DASH_IS_A_FILE.has(sub.text)) && (moved || outside(value, place, cwd) || (sub.text === "ls-files" && outside(value, place, place.folder)));
  /** Whether the shell could change this part of a word, which is an option's name. */
  const changes = (word: Word, part: string) => word.expands && /[*?[$`]/.test(part);
  const { file: badFile = FILE_IN_WORKTREE, word: badWord } = ADVICE[sub.text] ?? {};
  let i = 0;
  let dashed = false; // Whether a `--` or an `--end-of-options` came before, after which any word can be a path, another `--` too.
  for (; i < args.length; i++) {
    const { text, expands, splits, braces } = args[i]!;
    if (text === "--" && reads.ends) break;
    if (reads.paths !== undefined && splits) return `${badWord ?? SPELLED_OUT}.`;
    // A word that the shell could make into an option, as a glob that a file named `-F…` matches.
    if (reads.paths !== undefined && expands && /^[$`]/.test(text)) return `${badWord ?? SPELLED_OUT}.`;
    if (expands && /^[*?[{$`<>]/.test(text)) return `${badWord ?? WRITTEN_OUT}.`;
    // An option whose name the shell makes up, which could be `--output`, as `--out{put,}=x` is.
    if (WRITES.includes(sub.text) && expands && /^-(-[^=]*)?[*?[{$`]/.test(text)) return `${WRITTEN_OUT}.`;
    // Each path of `hash-object`, which reads it whatever it is.
    if (sub.text === "hash-object" && (dashed || text === "-" || !text.startsWith("-")) && barred(args[i])) return `${badFile}.`;
    if (text === "--" || text === "--end-of-options") dashed = true;
    if (text.startsWith("--") && text.length > 2) {
      const eq = text.indexOf("=");
      const name = eq < 0 ? text.slice(2) : text.slice(2, eq);
      if (changes(args[i]!, name)) return `${badWord ?? SPELLED_OUT}.`;
      if (reads.exact?.includes(name)) continue;
      if (reads.paths?.long.some((long) => long.startsWith(name))) {
        // The next word isn't skipped, since it is an option when this one is the value of the option before it.
        if (barred(eq < 0 ? args[i + 1] : { ...args[i]!, text: text.slice(eq + 1) })) return `${badFile}.`;
        continue;
      }
      const option = reads.long.find(([long]) => long.startsWith(name));
      if (option === undefined) {
        if (eq < 0 && reads.longValues.some((long) => long.startsWith(name))) i++; // Its value, which is no option or path.
        continue;
      }
      const [long, value] = option;
      if (value && (eq < 0 ? args[i + 1]?.text : text.slice(eq + 1)) === "-") continue;
      return why(long);
    }
    if (/^-[^-]/.test(text)) {
      if (braces) return `${NO_BRACES}.`; // It could make an `-O`, as `-p{S,Ox}` does.
      for (let j = 1; j < text.length; j++) {
        const letter = text[j]!;
        // Right after the `-` it could become any option, and later in the word only a short one.
        if (changes(args[i]!, letter) && (j === 1 || reads.short !== "" || reads.paths?.short)) return `${badWord ?? SPELLED_OUT}.`;
        if (reads.paths?.short.includes(letter)) {
          const attached = j < text.length - 1;
          if (barred(attached ? { ...args[i]!, text: text.slice(j + 1) } : args[i + 1])) return `${badFile}.`;
          if (!attached && reads.ends) i++; // Without `ends`, this option could be the value of the one before it, and the next word an option.
          break;
        }
        if (letter === "O" && WRITES.includes(sub.text)) {
          // Its file is the rest of the word, or else the next word, which is still read as any other: this `-O` could be the value of the option before it.
          const file = j === text.length - 1 ? args[i + 1] : { ...args[i]!, text: text.slice(j + 1) };
          if (moved || (file !== undefined && outside(file, place, cwd))) return `${ORDER_IN_WORKTREE}.`;
          break;
        }
        if (reads.short.includes(letter)) {
          const value = text.slice(j + 1) === "" ? args[i + 1]?.text : text.slice(j + 1);
          if (value === "-") break;
          return why(letter === "t" ? "template" : "file");
        }
        if (reads.next.includes(letter)) {
          if (j < text.length - 1) break;
          const value = args[++i]; // The next word, which is no option or path, unless the shell makes more words of it.
          // A glob makes options only of names that start with a `-`, which the glob, a variable or a quote with `$` at its start could be too.
          if (reads.paths !== undefined && value !== undefined && (value.splits || (value.globs && /^[-*?[$`]/.test(value.text)))) return `${SPELLED_OUT}.`;
          break;
        }
        if (reads.attached.includes(letter)) break;
      }
      continue;
    }
    if (sub.text === "diff" && text !== "--") {
      if (moved) return `${IN_WORKTREE}, from the card's folder, with no \`cd\` before it in the command.`;
      if (outside(args[i]!, place, cwd)) return `${IN_WORKTREE}.`;
    }
  }
  // The words up to the `--` that ends the options, with the values that the loop passed over: one could become more words, with an option among them.
  return reads.ends && args.slice(0, i).some((word) => word.braces) ? `${NO_BRACES}.` : null;
}

/**
 * The commands that a program in RUNS_ANOTHER could run, from the words after
 * it, for `kindOf`, and for `readsBehind` when the program joins them: those
 * that start at a word that could start one, so that the one after its own
 * options and their values is among them, as in `timeout 10 git …` or
 * `env -i git …`, and each word alone, as for `sh -c '…'`. A word could start
 * one when it names a program that the guard has a word on, when the shell
 * would read it again as more than a plain word, when it sets a variable for
 * the command after it, as `GIT_DIR=…` does for git, quoted or not, since the
 * suffix is joined from the words' texts and so read again unquoted, or when it names a
 * program that the guard reads on its own account: one that gives git words
 * from elsewhere, one that moves to another folder, or one of the shells that
 * may be given no redirection. A suffix with quotes in
 * it is given as it is written too, since most of these programs pass their
 * words on as they are, where a quoted `>`, `;` or `#` is only text, and only
 * some, such as `eval`, read them again. With its quotes off, a quoted `'`
 * would also hide the words after it. A plain word of any other name starts
 * nothing that a later word doesn't, so it is passed over: taking each word
 * as a start would make the work grow with the square of the words at each
 * wrapper. Each is made only as it is read, so that once the guard has
 * spent its budget on the command, no more are made.
 */
function* runBy(words: Word[]): Generator<string> {
  const texts = words.map((word) => word.text);
  for (let at = 0; at < texts.length; at++) {
    const text = texts[at]!;
    const name = path.basename(text);
    if (GUARDED.includes(name) || !/^[\w@%+=:,./-]+$/.test(text) || isAssignment(words[at]!) || /^[A-Za-z_]\w*\+?=/.test(text) || WORDS_FROM_ELSEWHERE.has(name) || MOVES.has(name) || isOtherShell(words[at]!)) {
      const unquoted = texts.slice(at).join(" ");
      yield unquoted;
      const written = words.slice(at).map((word) => word.raw).join(" ");
      if (written !== unquoted) yield written;
    }
  }
  yield* texts;
}

/** The programs that change the folder that the commands after them run in. */
const MOVES = new Set(["cd", "pushd", "popd"]);

/** Whether a text that a shell could read as commands has one of MOVES in it. */
const couldMove = ({ text }: Word) => /\b(cd|pushd|popd)\b/.test(text);

/**
 * What gitReads says of words of which each could start a command that a word
 * of the shell or a program before it runs, as after `then` or `timeout 10`,
 * and whether a command among them may have moved. The words are judged as they
 * stand, with their quotes, since such a command is given them so. The text
 * that a program reads as a command itself, as `sh -c` and `eval` do, is read
 * again. With `pieces`, so is each word after the first and before a git, as a
 * piece of text, since a program there could run it too, as `trap '…' EXIT`
 * does. The words after git are its own, such as a commit's message, but for
 * osascript, whose every word can be a script. A piece isn't taken for given
 * the file that `stdin` is about, since most are only arguments, as in
 * `grep 'git log' < x`. `here` is the text of a `<<<` that they are given, which
 * is read elsewhere, but for a `<` or a `>` in it for one of OTHER_SHELLS, and
 * for a git in it that xargs or the like could give to another program.
 */
function readsBehind(words: Word[], here: Word[], pieces: boolean, place: Place, cwd: string, start: boolean, stdin: boolean): { why: string | null; moved: boolean } {
  let moved = start;
  const hasSign = ({ text }: Word) => /[<>]/.test(text);
  const lastSign = here.some(hasSign) ? words.length : words.findLastIndex(hasSign);
  const gits = words.map((word) => path.basename(word.text) === "git");
  const lastGit = gits.lastIndexOf(true);
  if (pieces) {
    const git = words.findIndex(({ text }, at) => gits[at] && !/\s/.test(text)); // A text such as `git log -- src/git` only ends as git's path does.
    const all = git < 0 || words.some((word) => path.basename(word.text) === "osascript");
    for (const { text } of words.slice(1, all ? words.length : git)) {
      const why = gitReadsOf(text, place, cwd, moved, false, true);
      if (why !== null) return { why, moved };
    }
  }
  let isRead = false; // Whether each word from here on was read as a piece of text for a shell before it.
  for (let at = 0; at < words.length; at++) {
    const word = unbraced(words[at]!);
    const program = path.basename(word.text);
    if (lastSign > at && isOtherShell(word)) return { why: `hive can't tell how ${program} reads a \`<\` or a \`>\`. Run the command in bash, or give it to ${program} with neither in it.`, moved };
    const after = () => {
      budget -= words.length - at; // So that many of them cost no more than the budget.
      return words.slice(at + 1);
    };
    if (WORDS_FROM_ELSEWHERE.has(program) && (lastGit > at || here.some(({ text }) => mentions(text, ["git"])))) return { why: `Run git on its own, not through ${program}, which gives it words that hive can't see.`, moved };
    if (program === "git") {
      if (at > 0 && /^[A-Za-z_]\w*\+?=/.test(unbraced(words[at - 1]!).text)) return { why: `${PLAIN_GIT}.`, moved };
      const why = gitReadsIn(after(), place, cwd, moved, stdin);
      if (why !== null) return { why, moved };
    } else if (TAKES_C.has(program) || JOINS_WORDS.has(program) || program === "env") {
      const rest = after();
      const given = program === "env" ? splitByEnv(rest) : textOf(program, rest);
      const texts = JOINS_WORDS.has(program) ? runBy(rest) : given === null || given === undefined ? [] : [given];
      for (const text of texts) {
        const why = gitReadsOf(text, place, cwd, moved, stdin);
        if (why !== null) return { why, moved };
      }
      if (TAKES_C.has(program) && !isRead) {
        const fed = stdin && given === undefined && /^[-+]/.test(rest[0]?.text ?? ""); // Else its text was read above, or its first word is a script, and the others are only arguments.
        for (const { text } of rest) {
          const why = gitReadsOf(text, place, cwd, moved, fed, true);
          if (why !== null) return { why, moved };
        }
        isRead = true;
      }
      if (program === "eval" && rest.some(couldMove)) moved = true;
    }
    if (budget < 0) return { why: TOO_MANY, moved };
    if (MOVES.has(program)) moved = true;
  }
  return { why: null, moved };
}

/**
 * Why the command, or one that it runs, has git read a file outside the card's
 * folder or write what it prints to a file, or could, or null when the guard
 * sees nothing in it that does. `moved` is whether a command before it may have
 * left the folder that the hook was told of, so that a path of git diff, or the
 * file of `-O`, can't be judged from there. `fed` is whether the command gets
 * its stdin from a file, by a redirection of what is around it. `piece` is
 * whether it is only a piece of text, which may be no command: a `<` that this
 * is unsure of counts for nothing in one, as in an address.
 */
function gitReads(tokens: Token[], place: Place, cwd: string, moved = false, fed = false, piece = false): string | null {
  const { parts, unsure } = partsIn(tokens);
  const targets = redirsOf(tokens).flatMap(({ target }) => target ?? []);
  if (unsure && !piece && [...wordsOf(tokens), ...targets].some((word) => mentions(word.text, ["git"]))) return NO_STDIN_FILE;
  let testing = false; // Whether a `[[` before this part is still open, as in `[[ a && b ]]`, which `commandsIn` cuts at the `&&`.
  for (const { part, fed: held } of parts) {
    const around = fed || (held && !(unsure && piece));
    for (const inner of innerOf(part)) {
      const why = gitReadsOf(inner, place, cwd, moved, around, piece); // The shell runs it before it redirects the command that it is in.
      if (why !== null) return why;
    }
    const here = hereStrings(part); // Each can be a command, so it is read on its own below.
    const all = wordsOf(part);
    // The words after a test are judged as well as the whole, and not in its place, so that a `[[` that is none, as in `echo [[`, hides nothing.
    const isAfterTest = testing || (all.length > 0 && unbraced(all[0]!).raw === "[[");
    for (const word of all) testing = word.raw !== "]]" && (testing || unbraced(word).raw === "[[");
    for (const words of isAfterTest ? [all, all.slice(afterTest(all, 0))] : [all]) {
      const first = words.findIndex((word) => !isAssignment(unbraced(word)));
      if (first < 0) continue;
      const { raw, text } = unbraced(words[first]!);
      const name = path.basename(text);
      // A redirection after words of the shell, as in `do wc -l < a`, is for the program after them.
      const program = words[commandAt(words)];
      const runs = program === undefined ? "" : path.basename(unbraced(program).text);
      const stdin = (runs === "git" || runs === "-" || RUNS_ANOTHER.has(runs)) && (around || part.some(isFromFile)); // A git after any other program is taken for its argument, as in `do grep git "$f"`.
      if (stdin && runs === "git") return NO_STDIN_FILE;
      if (name === "git") {
        if (first > 0) return `${PLAIN_GIT}.`;
        const why = gitReadsIn(words.slice(1), place, cwd, moved, stdin);
        if (why !== null) return why;
      } else if (name === "-" || RUNS_ANOTHER.has(name) || COMES_BEFORE.has(raw) || isOtherShell(unbraced(words[first]!))) {
        const from = raw === "for" || raw === "foreach" ? bodyAt(words, first) : first; // The words before that are only what the loop goes through.
        const pieces = RUNS_ANOTHER.has(name) && program !== undefined; // With no program there, the text after a `<<<` is run by none, as in `done <<< '…'`.
        const isRun = here.length > 0 && runsStdin(words);
        const texts = isRun || pieces ? here : [];
        if (bracesBehind([...words.slice(from), ...texts])) return `${NO_BRACES}.`;
        for (const word of texts) {
          const why = gitReadsOf(word.text, place, cwd, moved, isRun && part.some(isFromFile), !isRun); // zsh gives a program both, the text and the file.
          if (why !== null) return why;
        }
        const behind = readsBehind(words.slice(from), here, pieces, place, cwd, moved, stdin);
        if (behind.why !== null) return behind.why;
        moved = behind.moved || texts.some(couldMove); // As `. /dev/stdin <<< 'cd ..'` does.
      }
      if (MOVES.has(name)) moved = true;
    }
  }
  return null;
}

/** gitReads of a command given as text, as one that a substitution or another program runs, or of a `piece` of text, which counts only for a git that it names when it can't be read. */
function gitReadsOf(command: string, place: Place, cwd: string, moved: boolean, fed: boolean, piece = false): string | null {
  budget -= command.length;
  if (budget < 0) return TOO_MANY;
  const key = `${moved ? "moved" : "here"} ${fed ? "fed" : "unfed"} ${piece ? "piece" : "command"}\n${command}`;
  if (readsSaid.has(key)) return readsSaid.get(key)!;
  budget -= command.length * (shellsFor(command).length - 1);
  let said: string | null = null;
  try {
    for (const tokens of readingsOf(command, piece)) said ??= tokens !== null ? gitReads(tokens, place, cwd, moved, fed, piece) : (piece ? mentions : couldRun)(command, ["git"]) ? CANT_READ : null;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    said = error.why;
  }
  readsSaid.set(key, said);
  return said;
}

/** Whether the command, or one that it runs, is one that the guard has a word on. `piece` is whether it is only a piece of text, as `runBy` cuts it, which may be no command: when it can't be read, it counts only for a program that it names. */
function isGuarded(command: string, piece = false): boolean {
  budget -= command.length;
  if (budget < 0) return true;
  const key = `${piece ? "piece" : "command"}\n${command}`;
  let said = judged.get(key);
  if (said === undefined) {
    budget -= command.length * (shellsFor(command).length - 1);
    said = guards(command, piece);
    judged.set(key, said);
  }
  return said;
}

/** What `isGuarded` says of a command that it hasn't judged yet. */
function guards(command: string, piece: boolean): boolean {
  try {
    return readingsOf(command, piece).some((tokens) => {
      if (tokens === null) return (piece ? mentions : couldRun)(command, GUARDED);
      return innerOf(tokens).some((inner) => isGuarded(inner, piece)) || commandsIn(tokens).some((part) => kindOf(part, piece ? "piece" : "command") !== null);
    });
  } catch (error) {
    if (error instanceof Refused) return true;
    throw error;
  }
}

/** The word, quoted for the shell where it needs to be. */
export function quote(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/** Whether the command runs in the session's own folder, and that still has the git folders that it began with, its own and the shared one. An agent that pointed it at others could have git run the hooks and settings there. */
function inPlace(place: Place, cwd: string): boolean {
  try {
    realpathSync(place.gitDir); // One that is gone isn't astray to leadsAstray, but no command is to run without it.
    return realpathSync(cwd) === realpathSync(place.folder) && leadsAstray(place) === null;
  } catch {
    return false;
  }
}

/** Whether the search has a `)` that closes no `(` of its own, and so could close the one that gh puts before the search. A bracket in quotes may be only text or not, so the search is read with its quoted phrases and without them, and one such reading is enough. A phrase is one only when its quotes stand around whole words. Any other `"`, and any `\`, leaves open which brackets count, so a `)` beside one could always close gh's. */
function closesBracket(search: string): boolean {
  if (!search.includes(")")) return false;
  const unquoted = search.replace(/(?<=^|[\s(:-])"[^"\\]*"(?=[\s)]|$)/g, " ");
  if (/["\\]/.test(unquoted)) return true;
  return [search, unquoted].some((text) => {
    let open = 0;
    for (const char of text) {
      if (char === "(") open++;
      else if (char === ")" && --open < 0) return true;
    }
    return false;
  });
}

/** The words of a gh command after `gh <command> <sub>`, without a body that it gives on stdin or on many lines, and that body, or what is wrong with them. */
function ghArgs(sub: string, args: string[], stdin: string | null): { out: string[]; body: string | null } | string {
  const { flags, args: most } = GH[sub]!;
  const out: string[] = [];
  let positional = 0;
  let onStdin = false;
  let body: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    let flag: Flag | undefined;
    let value: string | undefined;
    if (/^--[^=]/.test(arg)) {
      const at = arg.indexOf("=");
      const name = at < 0 ? arg.slice(2) : arg.slice(2, at);
      if (at >= 0) value = arg.slice(at + 1);
      flag = flags.find(([long]) => long === name);
    } else if (/^-[A-Za-z]$/.test(arg)) {
      flag = flags.find(([, short]) => short === arg[1]);
    } else if (arg.startsWith("-")) {
      return `\`${arg}\` isn't taken: give each flag on its own, as \`-x value\` or \`--name value\``;
    } else {
      if (++positional > most) return `\`gh ${sub}\` takes ${most === 0 ? "no word" : "one word"} that isn't a flag`;
      // gh takes a URL, or `owner:branch`, here too, which picks another repo as `--repo` does. A branch can't hold a `:`, and every URL does.
      const pr = sub.startsWith("pr ");
      if (!/^#?\d+$/.test(arg) && !(pr && !arg.includes(":") && !arg.startsWith("-"))) return `\`${arg}\` could pick another repo: give \`gh ${sub}\` ${pr ? "the number of a pull request, as `12` or `#12`, or its branch" : "a number, as `12`"}`;
      out.push(arg);
      continue;
    }
    if (flag === undefined) return `\`gh ${sub}\` doesn't take \`${arg.split("=")[0]}\` here: it names a file, opens an editor or a browser, pushes, picks another repo, or isn't one that hive knows`;
    const [long, , takes] = flag;
    if (!takes) {
      if (value !== undefined && value !== "true" && value !== "false") return `\`--${long}\` is true or false`;
      out.push(arg);
      continue;
    }
    if (value === undefined) {
      if (i + 1 >= args.length) return `\`${arg}\` needs a value`;
      value = args[++i]!;
    }
    // gh reads `owner:branch` here as a branch of another owner's repo. In a search, `repo:` is a repo to look in, and `org:`, `user:` and `owner:` are all the repos of an owner, which an older gh or GitHub Enterprise adds to the `repo:` that gh puts in.
    if (long === "head" && value.includes(":")) return `\`${value}\` could pick another repo: give \`--head\` the name of a branch of this repo`;
    if (long === "search" && /(repo|org|user|owner):/i.test(value)) return `\`${value}\` could pick another repo: give \`--search\` no \`repo:\`, \`org:\`, \`user:\` or \`owner:\`, since gh searches this repo by itself`;
    if (long === "search" && closesBracket(value)) return `\`${value}\` could pick another repo: in \`--search\`, give each \`)\` a \`(\` of its own before it, and use no \`\\\` and only quotes around whole words, since gh puts brackets around the search`;
    if (long === "body-file") {
      if (value !== "-") return "a body is never read from a file: give it on stdin, as in `--body-file - <<'EOF'`, or as text with `--body`";
      if (onStdin) return "a body is given once";
      onStdin = true;
      if (stdin === null) out.push("--body-file", "-");
      else body = stdin;
      continue;
    }
    if (long === "body" && value.includes("\n")) {
      if (body !== null) return "a body is given once";
      body = value;
      continue;
    }
    out.push(`--${long}`, value);
  }
  if (stdin !== null && !onStdin) return "a heredoc is only for the body, with `--body-file -`";
  return { out, body };
}

/** How long a file with a body is kept. gh has read it long before then. */
const BODY_KEPT = 24 * 60 * 60 * 1000;

/** The gh command, on one line, that the guard hands Claude Code in place of one with a body on stdin or on many lines, with that body in a new file of hive's. Files of bodies that are more than a day old are deleted. */
function withBodyFile({ gh, body }: { gh: string[]; body: string }): string {
  const folder = hiveFolder("bodies");
  for (const name of readdirSync(folder)) {
    const file = path.join(folder, name);
    try {
      if (statSync(file).mtimeMs < Date.now() - BODY_KEPT) rmSync(file, { force: true });
    } catch {
      // Another session's guard deleted it first.
    }
  }
  const file = path.join(folder, `${randomUUID()}.md`);
  writeFileSync(file, body, { mode: 0o600, flag: "wx" });
  return [...gh, "--body-file", file].map(quote).join(" ");
}

/**
 * What the guard says of a Bash command, in the session at `place`, run from
 * `cwd`. First, wherever git sits in the command, after `&&`, `;` or `|`, or in
 * `sh -c`, `env` or a substitution, also a `$(…)` or backticks inside a `${…}`,
 * it refuses a git that could read a file outside the card's folder: by
 * `--pathspec-from-file`, `-F`/`--file`,
 * `-t`/`--template` or `--no-index`, in any spelling but with `-` for stdin; by
 * a `git diff`, `git blame --contents` or `git grep -f` of a path outside the
 * folder, or of any path after a `cd`; by the `-X`, `--exclude-from` or
 * `--exclude-per-directory` of `git ls-files`, the `-f`/`--file` of
 * `git config` or a `git hash-object` with such a path; by the
 * `--stdin-paths` of `git hash-object`; by the `-O` of `git log`, `git show` or
 * `git diff` with such a path; by a brace expansion, which could make any of
 * these; with stdin from a file, also when a group, a loop or a program around
 * it is given that; or with `-C`, `-c`, `--git-dir`, `--work-tree`,
 * `--config-env`, `--exec-path` or a variable before it. It also
 * refuses a `git log`, `git show` or `git diff` that writes what it prints to a
 * file, by `--output` in any spelling, with `-` too, or by an option whose name
 * the shell makes up. It doesn't see all that: not an option that a variable, a
 * substitution or an odd form of the shell hides, nor a git that is run by a
 * program that isn't in RUNS_ANOTHER, such as `flock` or `trap`, nor one that a
 * redirection hides in what one of OTHER_SHELLS is given under another name, nor
 * a change of folder but by one of MOVES before the git. There, the sandbox is what keeps hive's own files
 * in git's folders, but it keeps few other files from being read. Every other git
 * runs in the sandbox as it is. Then it takes the commands that run outside the
 * sandbox only on their own, in the forms that it knows. Where shells read the
 * command in different ways, it is refused when any of those readings is.
 */
export function judge(input: { command?: unknown; dangerouslyDisableSandbox?: unknown }, place: Place, cwd: string): Verdict {
  if (input.dangerouslyDisableSandbox === true) return { deny: "Every command runs in the sandbox. Run it without dangerouslyDisableSandbox." };
  const { command } = input;
  if (typeof command !== "string") return null;
  judged.clear();
  readsSaid.clear();
  outsideSaid.clear();
  budget = budgetFor(command.length);
  let readings: (Token[] | null)[];
  try {
    readings = readingsOf(command);
  } catch (error) {
    if (error instanceof Refused) return { deny: error.why };
    throw error;
  }
  const verdicts = readings.map((tokens) => (tokens !== null ? judgeReading(tokens, place, cwd) : couldRun(command, GUARDED) ? { deny: CANT_READ } : null));
  return verdicts.find((verdict) => verdict !== null && "deny" in verdict) ?? verdicts[0]!;
}

/** What `judge()` says of the command as one shell reads it. */
function judgeReading(tokens: Token[], place: Place, cwd: string): Verdict {
  const reads = gitReads(tokens, place, cwd);
  if (reads !== null) return { deny: reads };
  const parts = commandsIn(tokens);
  const nested = innerOf(tokens).some((inner) => isGuarded(inner));
  const found = parts.map((part) => kindOf(part, "own")).find((kind) => kind !== null);
  if (budget < 0) return { deny: TOO_MANY };
  if (found === undefined && !nested) return null;
  if (found === "security") return { deny: "The keychain is out of an agent's reach." };
  const forms = `These run outside the sandbox only ${ON_ITS_OWN}: ${TEST_FORM}; ${FETCH_FORM}; ${pushForm(place.push)}; and ${GH_FORM}.`;
  const alone = { deny: `Run this ${ON_ITS_OWN}. ${forms}` };
  if (nested || found === "hidden" || parts.length !== 1 || tokens.some((token) => token.kind === "op")) return alone;
  const part = parts[0]!;
  const words = wordsOf(part);
  const redirs = redirsOf(part);
  const program = words[0]!;
  if (words.some((word) => word.expands || isAssignment(word)) || program.quoted || program.text.includes("/")) return alone;
  const texts = words.map((word) => word.text);
  if (found === "gh") {
    const heredoc = redirs.length === 1 && redirs[0]!.text === "<<" ? (redirs[0]!.heredoc ?? null) : null;
    if (redirs.length > (heredoc === null ? 0 : 1)) return { deny: `A gh command takes no redirection but a heredoc for its body, as in \`--body-file - <<'EOF'\`. ${forms}` };
    if (heredoc !== null && !heredoc.quoted) return { deny: "Quote the word that ends the heredoc, as in `<<'EOF'`, so that its text is taken as it is." };
    const sub = texts.slice(1, 3).join(" ");
    if (!(sub in GH)) return { deny: `This gh command isn't one that an agent may run. ${forms}` };
    const args = ghArgs(sub, texts.slice(3), heredoc === null ? null : heredoc.body);
    if (typeof args === "string") return { deny: `${args[0]!.toUpperCase()}${args.slice(1)}.` };
    if (!inPlace(place, cwd)) return { deny: "gh runs only in the card's own folder, with the git folder that it began with." };
    return args.body === null ? null : { gh: ["gh", ...sub.split(" "), ...args.out], body: args.body };
  }
  if (redirs.length > 0 || words.some((word) => word.quoted)) return alone;
  if (found === "test") {
    const isForm = texts.slice(2).join(" ") === "--changed" || texts.slice(2).every((area) => /^\w[\w.-]*(\/\w[\w.-]*)*$/.test(area));
    if (!isForm) return { deny: `Run the tests as ${TEST_FORM}.` };
    return inPlace(place, cwd) ? null : { deny: `hive test runs only in the card's own folder, not in one below it, and with the git folder that it began with. The folder is ${place.folder}.` };
  }
  const line = texts.join(" ");
  if (found === "fetch" && line !== "git fetch origin") return { deny: `Fetch only with ${FETCH_FORM}.` };
  const pushes = place.push === undefined ? [] : ["git push origin", "git push -u origin", "git push --set-upstream origin"].map((start) => `${start} ${place.push}`);
  if (found === "push" && !pushes.includes(line)) return { deny: `Push only with ${pushForm(place.push)}.` };
  if (found === "git") return { deny: `This git command isn't taken. ${forms}` };
  if (!inPlace(place, cwd)) return { deny: "git fetches and pushes only in the card's own folder, with the git folder that it began with." };
  return null;
}

/** The place, from the hook's arguments. */
function placeFrom(args: string[]): Place {
  const given = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  return { folder: given("folder") ?? "", gitDir: given("git-dir") ?? "", commonDir: given("common-dir") ?? "", push: given("push") };
}

/** Whether this file is what node was asked to run, as by Claude Code, and not one that is imported. */
function isRun(): boolean {
  try {
    return realpathSync(process.argv[1]!) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
}

if (isRun()) {
  const { tool_input: input = {}, cwd = "" } = JSON.parse(readFileSync(0, "utf8")) as { tool_input?: Record<string, unknown>; cwd?: string };
  const verdict = judge(input, placeFrom(process.argv.slice(2)), cwd);
  if (verdict !== null) {
    const said = "deny" in verdict ? { permissionDecision: "deny", permissionDecisionReason: verdict.deny } : { updatedInput: { ...input, command: withBodyFile(verdict) } };
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...said } }));
  }
}

// A hook that Claude Code runs before each of an agent's commands. The agent's
// commands run in Claude Code's sandbox, but for a few that can't: the tests,
// and the git and gh commands that need a sign-in. Those run with the user's
// full rights, so this takes each of them only in a form that it knows to be
// safe, and refuses any other spelling of them. It also refuses what reaches
// the keychain, and a command that asks to run outside the sandbox. And it
// refuses a git command, in or out of the sandbox, that could read a file
// outside the card's folder, such as by `--pathspec-from-file`, `-F` or `-O`, or
// write what it prints to a file, by `--output`, and a `git commit` that skips
// the repo's commit hooks, by `--no-verify` or `-n`.
//
// It is given the session's folder, the git folder that the folder had as the
// session began, and the card's branch when it may push one, as `--folder=`,
// `--git-dir=` and `--push=`. With `--no-pull-requests`, as in a benchmark's
// trial, it refuses `gh pr create` and `gh pr edit` in every form, also when the
// repo's own list allows one. It prints nothing for a command that it has no
// word on. Otherwise it prints a refusal, or the command to run in its place.
// For a push of the card's branch by its plain name, that is the push with its
// full name on both sides, since git follows a plain name that an agent made a
// symbolic ref, and would push to the branch that it leads to. For gh with its
// body on stdin or with a body of many lines, it is the same command on one
// line, with that body in a file of its own in ~/.hive/bodies. Claude Code
// keeps a command of many lines in the sandbox, where gh can't sign in, and asks
// before it runs one with a line that starts with `#` inside quotes, which no
// one can answer in a run. Nothing in the sandbox can read or write ~/.hive, and
// the guard refuses any file for a body that the agent names, so only the
// guard's own reaches gh.

import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hiveFolder } from "../files.ts";
import { leadsAstray } from "../git/place.ts";
import type { GitPlace } from "../git/place.ts";
import { GH } from "./gh-commands.ts";
import type { Flag } from "./gh-commands.ts";

/** Where a session works, with its git folders as the session began, and what it may push. */
interface Place extends GitPlace {
  /** The card's branch, the one branch that the session may push. */
  push?: string | undefined;
  /** Whether it may open and edit no pull request, as in a benchmark's trial. */
  noPulls: boolean;
}

/** What the guard says of a command: refuse it with why, run another in its place, run a gh command in its place with these words and the body in a file, or nothing. */
type Verdict = { deny: string } | { run: string } | { gh: string[]; body: string } | null;

const TEST_FORM = "`hive test`, with only `--changed`, names of areas or nothing after it";
const FETCH_FORM = "`git fetch origin`, exactly";
/** The branch by its full name on both sides of a push, so that git pushes to that one, even where it is a symbolic ref to another here. */
const fullRef = (branch: string) => `refs/heads/${branch}:refs/heads/${branch}`;
const pushForm = (branch: string | undefined) => (branch === undefined ? "no push, since this session may push no branch" : `\`git push -u origin ${fullRef(branch)}\`, or \`git push -u origin ${branch}\`, which runs as that one, never forced and to no other branch`);
const GH_READS_FORM = "`pr view`, `pr list`, `pr checks`, `pr diff`, `run view`, `run list`, `issue view` or `issue list`";
const ghForm = (noPulls: boolean) => (noPulls ? `\`gh\` with ${GH_READS_FORM}` : `\`gh\` with \`pr create\`, \`pr edit\`, ${GH_READS_FORM}, with its body only as text or on stdin, as in \`--body-file - <<'EOF'\``);
const ON_ITS_OWN = "on its own, by its plain name, with no variable set before it, no redirection and nothing else in the command";
const FOR_HUMANS = "No agent may run hive mcp or hive secret, since only the human approves an MCP server and keeps a secret, and only Claude Code itself runs hive mcp serve and hive mcp headers. Ask the human to run any of the others.";

/** A word of a command, as far as it can be told without running anything. */
interface Word {
  kind: "word";
  /** Its text with the quotes and escapes taken off. A variable is left as it is written, and in the place of an expansion that runs a command is OUTPUT, since a program that gets the word sees what the command printed, and never the command. */
  text: string;
  /** As it is written. */
  raw: string;
  /** Whether it has a quote or an escape in it. */
  quoted: boolean;
  /** Whether the shell would change it: a variable, a substitution, `$'…'`, a glob, a brace, a tilde, or a `=` at its start, as in `=git`, which zsh makes into the full path of the program `git`. */
  expands: boolean;
  /** Whether the shell puts other text in it for a variable, a substitution, zsh's `<1-9>`, `$'…'` or `$"…"`, also one inside double quotes, and not for a sign of one that a quote or a `\` makes plain text. */
  fills: boolean;
  /** Whether the shell could make several words of it: by a variable or a substitution outside quotes, or by a list such as `"$@"` or `"${X[@]}"`, or zsh's `"${=X}"`, inside them too. */
  splits: boolean;
  /** Whether it has a glob outside quotes, which the shell could make the names of several files. */
  globs: boolean;
  /** Whether it has a character outside quotes that a shell can read as part of a glob or a brace expansion, also one that zsh reads so only with EXTENDED_GLOB or BRACE_CCL, as in `x#` or `{ab}`. The shell could make several words of it then, or none. */
  patterned: boolean;
  /** Whether it has zsh's `<1-9>` in it, unquoted, which matches the numbers in a file's name. */
  range: boolean;
  /** Whether the shell would make several words of it by a brace expansion, as of `src/{a,b}.ts`, or could. */
  braces: boolean;
  /** Whether it has an unquoted `}` that no `{` in it opens, at which zsh ends a group, as in `{ mv a b}`. */
  closes: boolean;
  /** Whether it is the last word before a `(` in the same command, which bash takes only after a function's name, an array's or a pattern, and with which zsh can run code for a glob, as in `*(e:'mv a b':)`. */
  cut: boolean;
  /** The commands that its substitutions run. */
  inner: string[];
  /** Whether its text has a `\` right before something that the shell puts other text in the place of, as in `"\\$(a)"`. A shell that is given the text takes that `\` with the first character put there, or with the one after it when nothing is, so the text doesn't say how it is read. */
  slashed: boolean;
}

/** What the shell puts between commands, such as `;`, `&&`, `|`, `(`, a newline or a comment. */
interface Op {
  kind: "op";
  text: string;
}

/** A redirection. A heredoc has its text, once the line after it has been read, and any other the word after it, such as its file. */
interface Redir {
  kind: "redir";
  text: string;
  /** The file descriptor before it, as the `3` of `3<`, when it has one. */
  fd?: string | undefined;
  /** `body` is its text as it is written, and `seen` is as a program gets it, as the text of a word is. */
  heredoc?: { delimiter: string; body: string; seen: string; quoted: boolean };
  target?: Word;
  /** The commands that the substitutions in its word or its text run. */
  inner: string[];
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
  /** Whether a word can start with a `=(…)`, which runs what is in it, as zsh has it. */
  runsEquals: boolean;
}

/** The redirections of every shell. dash has no `<<<`, and runs no command with one. */
const REDIRS = ["<<<", "<<-", "<<", "<>", "<&", "<", ">>", ">&", ">|", ">"];

/** The shells that an agent's own command could run in. A redirection that the guard takes for a word, or a word for a redirection, hides a word of git's from it, so it reads a command as each of them does. */
const READERS: Shell[] = [
  // bash, which takes `{fd}`, and from 4.1 on an element of an array, as `{fds[0]}`
  { redirs: ["&>>", "&>", ...REDIRS], descriptor: /^(\d+|\{[A-Za-z_]\w*(\[.*\])?\})$/s, describesBoth: false, endsAtDash: true, ranges: false, joinsNumber: true, runsEquals: false },
  // The Mac's own bash, 3.2
  { redirs: ["&>>", "&>", ...REDIRS], descriptor: /^\d+$/, describesBoth: false, endsAtDash: true, ranges: false, joinsNumber: true, runsEquals: false },
  // zsh, which takes a `|` or a `!` after each that writes, and `{fd}`, with letters of any alphabet, but no element of an array
  { redirs: [...["&>>", "&>", ">>&", ">>", ">&", ">"].flatMap((write) => [`${write}|`, `${write}!`]), "&>>", "&>", ">>&", ...REDIRS], descriptor: /^(\d|\{[\p{L}_][\p{L}\p{N}_]*\})$/u, describesBoth: true, endsAtDash: false, ranges: true, joinsNumber: false, runsEquals: true },
  // dash
  { redirs: REDIRS, descriptor: /^\d$/, describesBoth: false, endsAtDash: false, ranges: false, joinsNumber: true, runsEquals: false },
];

/** zsh's range of numbers, where its `lastIndex` is. */
const RANGE = /<\d*-\d*>/y;

/** The shell that `lex` reads a command as, which it sets. All that `read` calls goes by it. */
let shell: Shell = READERS[0]!;

/** Whether what `lex` reads is only a piece of text, which it sets. */
let piece = false;

/** A command that a shell can't read, as one with a quote that isn't closed. */
class Unreadable extends Error {}

/** A command with a line that goes on right after a `$`, as BROKEN finds it. A shell runs it, so unlike an Unreadable one it isn't let through when it has no name of a program in it. */
class BrokenLine extends Error {}

const NO_BROKEN_LINE = "hive can't tell where the words of this command end, since a line in it ends with a `\\` in a variable or a substitution. Write what follows the `$` on the same line.";
const NO_SLASH = "hive can't tell how a shell reads a text with git in it that has a `\\` right before a variable or a substitution. Leave out that `\\`, or run git on its own.";

/** A `$…` that the shell can make several words of inside double quotes too: `$@`, `$X[@]` of zsh, `$=X`, `$^X` and `$~X` of zsh, and a `${…}` with an `@`, with one of zsh's flags or with `!`, which names another variable, maybe a list. */
const LISTS = /^(?:@|\w+\[\s*[@(]|[=^~]+[\w@*{]|\{[=^~(!])/;

/** A `$` with the end of a line that goes on where it decides what the `$` is: right after it, after the `{` of a `${`, after zsh's `=`, `^` or `~`, or before a `[`. bash joins the lines first and zsh doesn't always, as in `"$\⏎{x"`, so where the word ends can't be told. */
const BROKEN = /^\$(?:[{=^~]*\\\n|\w+(?:\\\n)+\[)/;

/** Where `find` is in the text from `start` on, past each character that a backslash escapes. */
function unescaped(text: string, start: number, find: string): number {
  for (let i = start; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === find) return i;
  }
  throw new Unreadable();
}

/** What an expansion is in, where a `'` starts no quote: double quotes, the text of a heredoc, arithmetic, or the offset, length or index of a `${…}` with none of these around it. */
type Quoted = false | "quotes" | "heredoc" | "arithmetic" | "offset";

/** Whether zsh expands the text that is read once more, as in a `${(e)…}`, so that a quote keeps nothing in it from running. */
let again = false;

/** Where a `$(…)` or `<(…)` ends whose text starts at `start`, just after its `)`. Its command, which is added to `inner`, is read as one that is expanded only once. */
function substitutionEnd(text: string, start: number, inner: string[]): number {
  const before = again;
  again = false;
  const { end } = read(text, start, true);
  again = before;
  inner.push(text.slice(start, end - 1));
  return end;
}

/** A backtick, or a `$` that isn't clearly a variable, so that it could start a substitution with what comes after it. */
const LOOSE = /`|\$(?!\w|[@*#?!-]|\{[^\s|])/;

/** Whether such a sign at `at` counts, since the text is expanded once more. */
const runsAgain = (text: string, at: number) => again && LOOSE.exec(text.slice(at, at + 3))?.index === 0;

/** What stands in a text for the output of a command that an expansion runs, which can't be told: a variable, so that it could be anything. */
const OUTPUT = "${_}";

/**
 * Where the expansion ends that starts at `at`, with a `$` or a backtick, or
 * `at` itself when none does. The commands that it runs are added to `inner`.
 * `nested` is whether it is in a `${…}`. A rare form that the shells read in
 * more than one way is Unreadable, so that a command with it is refused, and
 * one that BROKEN finds is a BrokenLine.
 */
function expansionEnd(text: string, at: number, quoted: Quoted, inner: string[], nested = false): number {
  if (text[at] === "`") {
    const end = unescaped(text, at + 1, "`");
    const command = text.slice(at + 1, end).replace(quoted === "quotes" ? /\\([\\`$"])/g : /\\([\\`$])/g, "$1");
    if (quoted === "arithmetic" && command.includes('\\"')) throw new Unreadable(); // Some shells take the escape off there, and others keep it.
    inner.push(command);
    if ((quoted === "heredoc" || quoted === "offset") && command.includes('\\"')) inner.push(command.replaceAll('\\"', '"')); // Some shells take these off there too.
    return end + 1;
  }
  if (BROKEN.test(text.slice(at))) throw new BrokenLine();
  const next = text[at + 1];
  if (next === "$") {
    // The shell's process ID. A bracket or a `'` right after it is text or a plain quote to bash, and zsh can read it with the second `$`. In a heredoc it is only text, and what is in it is read as such.
    if (quoted !== "heredoc" && (quoted ? /^\$\$(\\\n)*[({[]/ : /^\$\$(\\\n)*[({[']/).test(text.slice(at))) throw new Unreadable();
    return at + 2;
  }
  if (next === "(") {
    if (text[at + 2] === "(") return arithmeticEnd(text, at + 3, false, inner);
    return substitutionEnd(text, at + 2, inner);
  }
  if (next === "[") throw new Unreadable(); // Arithmetic to bash and zsh, and plain text to others.
  if (next === "{") return braceEnd(text, at + 2, quoted, inner, nested);
  if (next === "'" && !quoted) return unescaped(text, at + 2, "'") + 1;
  return at;
}

/** Where the text in double quotes ends that starts at `start`, just after its closing quote. It is Unreadable with a character of `never` in it, but for one in an expansion. */
function quotedEnd(text: string, start: number, never: string, inner: string[], nested = false): number {
  let i = start;
  while (i < text.length) {
    const char = text[i]!;
    if (char === '"') return i + 1;
    if (never.includes(char)) break;
    if (char === "\\") {
      if (runsAgain(text, i + 1)) break;
      i += 2;
      continue;
    }
    const end = char === "$" || char === "`" ? expansionEnd(text, i, "quotes", inner, nested) : i;
    if (end === i && runsAgain(text, i)) break;
    i = Math.max(i + 1, end);
  }
  throw new Unreadable();
}

/**
 * Where arithmetic ends whose text starts at `start`, a `$((…))`, or with
 * `command` a `((…))`. In it, a `#` starts no comment and a `<<` no heredoc.
 * It is Unreadable when it is really a `(` with a `(…)` first, and with an
 * escape or a substitution in single quotes, since bash expands a subscript
 * again. A `((…))` is two subshells to a shell such as dash, so one that could
 * be a command there is Unreadable too: with two words side by side, a word
 * that is put together, a path, or the name of a guarded program. What is in a
 * `$((…))` with two words side by side is no sum, so it is added to `inner`.
 */
function arithmeticEnd(text: string, start: number, command: boolean, inner: string[]): number {
  let depth = 2;
  let i = start;
  let plain = ""; // The text, with `§` for each expansion and each quoted part.
  while (i < text.length) {
    const char = text[i]!;
    if (char === "\\" && text[i + 1] !== "\n") break;
    if (char === "\\") i += 2;
    else if (char === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0 || /[\\$`"()[\]]/.test(text.slice(i + 1, end))) break;
      plain += "§";
      i = end + 1;
    } else if (char === '"') {
      plain += "§";
      i = quotedEnd(text, i + 1, "\\()[]", inner);
    } else if (char === "$" || char === "`") {
      plain += "§";
      const end = expansionEnd(text, i, "arithmetic", inner);
      i = end > i ? end : i + (/^\$(\w+|[@*#?$!-])?/.exec(text.slice(i, i + 200))?.[0].length ?? 1);
    } else {
      i++;
      if (char === "(") depth++;
      else if (char === ")") depth--;
      if (depth === 0) {
        const pairs = /[\w§)\]]\s+[\w§]/.test(plain); // Two words side by side, as a command with an argument has.
        if (command && (pairs || /§[\w§]|\w§|(^|[^\w§)\]\s])\s*\//.test(plain) || NAMES_GUARDED.test(plain))) break;
        if (pairs) inner.push(text.slice(start, i - 2));
        return i;
      }
      if (char === ")" && depth === 1 && text[i] !== ")") break;
      plain += char;
    }
  }
  throw new Unreadable();
}

/**
 * Where zsh's flags end that a `${…}` can have at `start`, as the `(f)` of
 * `${(f)X}`, and whether an `e` is among them. The text that a flag takes, as
 * the `:` of `(s:::)`, is none. The end is `start` itself when there are none,
 * and when a quote, a brace or a substitution is in them, so that these are read
 * as in the rest of the `${…}`. Flags that can't be read count as an `e`, as do
 * those with a line that goes on in them, and those of 200 characters or more.
 */
function flagsAt(text: string, start: number): { end: number; expands: boolean } {
  if (text[start] !== "(") return { end: start, expands: false };
  const unread = { end: start, expands: true };
  const flags = text.slice(start, start + 200);
  let expands = false;
  let i = 1;
  while (flags[i] !== ")") {
    const flag = flags[i++];
    if (flag === undefined) return unread;
    if (flag === "e") expands = true;
    if (!"gjlrsIZ_".includes(flag)) continue;
    const open = flags[i];
    if (open === undefined) return unread;
    const close = ")]}>"["([{<".indexOf(open)] ?? open;
    // `l` and `r` take up to three texts.
    for (let taken = 0; taken < ("lr".includes(flag) ? 3 : 1) && flags[i] === open; taken++) {
      const end = flags.indexOf(close, i + 1);
      if (end < 0) return unread;
      i = end + 1;
    }
  }
  const seen = flags.slice(0, i);
  if (seen.includes("\\\n")) return unread;
  return { end: /['"`{}]|\$\(/.test(seen) ? start : start + i + 1, expands };
}

/**
 * The head of a `${…}`, as `braceEnd` keeps it, after which a `'` quotes when
 * no double quotes are around it: one that ends before the variable's name, or
 * has an operator with a word after it, as `:-`, or with a pattern, as `#`,
 * which is the match's first group. In `${!#:…}`, bash takes the `#` for the
 * name, unless the `:` starts a `:-`.
 */
const QUOTES_AFTER = /^(?![=^~+!#]*[!#][#?$!-]:(?![-=?+]))[=^~+!#]*(?:$|:[-=+]|(?:\w+|[§@*#?$!-])(?:\[\])*(?::?[-=?+]|([#%/^,])))/;

/** The start of a substitution, also with a line that goes on inside it, and as `${ command; }`, which newer shells run. */
const RUNS = /`|\$(?:\\\n)*(?:\(|\{(?:\\\n)*[\s|])/;

/** The text of a `$'…'` with the character that each of its escapes stands for, where that could be a sign of a substitution. */
function decoded(text: string): string {
  return text.replace(/\\(?:([0-7]{1,3})|x\{([\da-fA-F]*)\}?|x([\da-fA-F]{1,2})|(?:u([\da-fA-F]{1,4})|U([\da-fA-F]{1,8}))|([\s\S]))/g, (_all, octal?: string, braced?: string, byte?: string, short?: string, long?: string, other?: string) => {
    if (other !== undefined) return other === "\n" ? "" : other;
    if (octal !== undefined) return String.fromCharCode(parseInt(octal, 8) & 0xff);
    const code = parseInt(braced?.slice(-2) ?? byte ?? short ?? long ?? "", 16) || 0;
    return code > 0x10ffff ? "" : String.fromCodePoint(code);
  });
}

/** `next` where the pattern's `lastIndex` is, also past quotes that the shell drops. With 16 of those there it matches whatever comes next, so that the time for many of them doesn't grow with their square. */
const pastQuotes = (next: RegExp) => new RegExp(`(?:["']|\\$"|\\\\\\n){16}|(?:["']|\\$"|\\\\\\n){0,15}(?:${next.source})`, "y");

/**
 * What makes a substitution with a `$`, with a `${` or with a backslash before
 * it. A `$` also does so by taking the `$` of a real one for its second, as the
 * shell's process ID, so that the rest is only text, where a `'` hides nothing.
 * A backslash does so when it takes the escape off a sign, or the sign's own
 * meaning. Either also pairs with the first `$` of a `$$`, which frees the second.
 */
const AFTER: Record<string, RegExp> = {
  $: pastQuotes(/[({]|\$(?:[$'(]|\{(?!\w+\}))/),
  "${": pastQuotes(/[\s|]|\$'/),
  "\\": pastQuotes(/[\\`]|\$[$({']/),
};

/** The text as the shell leaves it, without the double quotes in it that aren't escaped and with the lines joined that a backslash cuts. */
const unquoted = (text: string) => text.replace(/(\\[^\n])|\\\n|"/g, "$1");

/** The `$`, `${` or backslash that the text ends with. It counts also after a sign that could escape it or pair with it, since that turns on what comes before the text, and on how often the shell expands it. */
const tailOf = (text: string) => /(?:\$\{|[$\\])$/.exec(unquoted(text).slice(-2))?.[0] ?? "";

/** Whether such a `tail` could be part of a substitution with the text from `at` on. */
function joins(tail: string, text: string, at: number): boolean {
  const after = AFTER[tail];
  if (after === undefined) return false;
  after.lastIndex = at;
  return after.test(text);
}

/** Whether the text, once the shell has dropped the double quotes in it, has the start of a substitution. */
const runs = (text: string) => RUNS.test(text.replaceAll('"', ""));

/**
 * Where a `${…}` ends whose text starts at `start`. When it is itself in double
 * quotes, a `'` in it quotes in some shells and after some operators, as in
 * `"${X//$'\n'/ }"`, and is a plain character in others, as in `"${X:-it's}"`.
 * There it is read only where both come to the same, with nothing between two
 * of them that would count without them. In an offset, a length or an index, as
 * in `${X:'$(…)'}`, a `'` is a plain character to bash also with no double quotes
 * around, also in another `${…}` there, so one with a substitution between two of
 * them is Unreadable too. So is a `$'…'` that could make one there, or in double
 * quotes in the word after an operator such as `:-`, by itself or with what comes
 * after it, since bash reads its escapes before it looks for a substitution. So is
 * a `$` in either place that makes one once the shell drops a `"` after it. With an
 * `e` among zsh's flags, so is any quoted or escaped sign of one.
 */
function braceEnd(text: string, start: number, quoted: Quoted, inner: string[], nested: boolean): number {
  if (/[\s|]/.test(text[start] ?? "")) throw new Unreadable(); // `${ command; }`, which newer shells run.
  const flags = flagsAt(text, start);
  const before = again;
  if (flags.expands) again = true;
  const strict = quoted !== false && quoted !== "offset";
  let i = flags.end;
  let head = ""; // The text so far after the flags, with `§` for each expansion and each quoted part, and without what is in an index.
  let depth = 0; // Of the brackets of an index.
  const add = (part: string) => {
    if (depth === 0) head += part;
  };
  /** Whether bash looks for a substitution in what a `$'…'` makes here, and in what is left once it drops a `"`. */
  const counts = () => {
    const operator = QUOTES_AFTER.exec(head);
    return !operator || quoted === "arithmetic" || quoted === "offset" || (quoted !== false && operator[1] === undefined);
  };
  while (i < text.length) {
    const char = text[i]!;
    if (char === "}") {
      again = before;
      return i + 1;
    }
    if (char === "{") {
      if (nested || !text.startsWith("{}}", i)) break;
      again = before;
      return i + 3; // As in `${X:-{}}`: whether a shell ends it at the first `}` or the second, the word goes on after both. In another `${…}`, the second could end that one.
    }
    const ansi = char === "$" && text[i + 1] === "'";
    if (char === "\\") {
      if (runsAgain(text, i + 1)) break;
      if (text[i + 1] !== "\n") add(char);
      i += 2;
    } else if (char === "'" || ansi) {
      const from = i + (ansi ? 2 : 1);
      const end = ansi ? unescaped(text, from, "'") : text.indexOf("'", from);
      if (end < 0) break;
      const hidden = text.slice(from, end);
      if ((strict && /["{}]/.test(hidden)) || ((quoted || !QUOTES_AFTER.test(head)) && runs(hidden))) break;
      const made = ansi ? decoded(hidden) : hidden;
      if (again && LOOSE.test(made)) break;
      if (ansi && counts() && (runs(made) || joins(tailOf(made), text, end + 1))) break;
      add("§");
      i = end + 1;
    } else if (char === "$" || char === "`") {
      const end = expansionEnd(text, i, quoted || (QUOTES_AFTER.test(head) ? false : "offset"), inner, true);
      if (end === i && (runsAgain(text, i) || (joins(char, text, i + 1) && counts()))) break;
      add(end > i ? "§" : char);
      i = Math.max(i + 1, end);
    } else if (char === '"') {
      const end = quotedEnd(text, i + 1, strict ? "}'" : "", inner, true);
      if (tailOf(text.slice(i + 1, end - 1)) === "$" && joins("$", text, end) && counts()) break;
      add("§");
      i = end;
    } else if (!strict && (char === "<" || char === ">") && text[i + 1] === "(") {
      i = substitutionEnd(text, i + 2, inner);
      add("§");
    } else {
      if (char === "]" && depth > 0) depth--;
      add(char);
      if (char === "[") depth++;
      i++;
    }
  }
  throw new Unreadable();
}

/** The text of a heredoc whose delimiter isn't quoted, as a program gets it: without the escapes that the shell takes off, and with OUTPUT for each expansion that runs a command, where a quote doesn't keep the shell from running it. Those commands are added to `inner`. */
function heredocSeen(text: string, inner: string[]): string {
  let seen = "";
  for (let i = 0; i < text.length; ) {
    const char = text[i]!;
    if (char === "\\") {
      const next = text[i + 1] ?? "";
      seen += next === "\n" ? "" : "\\$`".includes(next) ? next || char : char + next;
      i += 2;
      continue;
    }
    const before = inner.length;
    const end = Math.max(i + 1, char === "$" || char === "`" ? expansionEnd(text, i, "heredoc", inner) : 0);
    seen += inner.length > before ? OUTPUT : text.slice(i, end);
    i = end;
  }
  return seen;
}

/** Whether what `lex` read has a heredoc with no line that ends it, which it sets. */
let endless = false;

/**
 * The text of a heredoc that starts at `start`, and where the command goes on
 * after it. In a substitution, its last line may end with the `)` that closes
 * that. With an empty word, some shells end it there at the first line with any
 * `)` in it, so one with a `)` in its text is Unreadable. Outside of one, a
 * heredoc with no end goes on to the end of the command. `joined` is its text
 * with the lines joined that a backslash cuts, unless its word is quoted. The
 * shell does that before it takes the tabs off, so the tabs of a line that
 * another goes on in stay.
 */
function heredocAt(command: string, start: number, { text, heredoc }: Redir, inSubstitution: boolean): { body: string; joined: string; next: number } {
  const { delimiter, quoted } = heredoc!;
  const lines = command.slice(start).split("\n");
  const strip = (line: string) => (text === "<<-" ? line.replace(/^\t+/, "") : line); // The shell takes the tabs, and only tabs, off each line of a `<<-`, its last one too.
  const join = (some: string[]) => (quoted ? some : some.join("\n").replace(/\\([\s\S])/g, (all, char) => (char === "\n" ? "" : all)).split("\n")).map(strip);
  const last = lines.findIndex((line) => strip(line) === delimiter);
  const closed = inSubstitution ? lines.findIndex((line) => strip(line).startsWith(`${delimiter})`)) : -1;
  if (inSubstitution && delimiter === "" && lines.slice(0, Math.max(last, closed)).some((line) => line.includes(")"))) throw new Unreadable();
  if (closed >= 0 && (last < 0 || closed < last)) {
    if (last >= 0) throw new Unreadable();
    const line = lines[closed]!;
    const joined = join(lines.slice(0, closed + 1));
    if (joined.findIndex((one) => one === delimiter || one.startsWith(`${delimiter})`)) !== joined.length - 1) throw new Unreadable();
    return { body: lines.slice(0, closed).map(strip).join("\n"), joined: joined.slice(0, -1).join("\n"), next: start + lines.slice(0, closed + 1).join("\n").length - line.length + line.indexOf(")", line.indexOf(delimiter) + delimiter.length) };
  }
  if (last < 0) {
    if (inSubstitution) throw new Unreadable();
    endless = true;
    return { body: lines.map(strip).join("\n"), joined: join(lines).join("\n"), next: command.length };
  }
  const whole = lines.slice(0, last + 1);
  const joined = join(whole);
  if (joined.indexOf(delimiter) !== joined.length - 1) throw new Unreadable(); // The shell joins the lines before it looks for the end.
  return { body: whole.slice(0, -1).map(strip).join("\n"), joined: joined.slice(0, -1).join("\n"), next: start + whole.join("\n").length + 1 };
}

/** The character before `at`, as the shell reads it once it has joined the lines that a backslash cuts. */
function before(command: string, at: number): string {
  let from = at;
  while (from >= 2 && command.startsWith("\\\n", from - 2)) from -= 2; // `startsWith` takes a place before the start for the start.
  return command[from - 1] ?? "";
}

/** The command in words, operators and redirections, as the shell reads it. `isPiece` is whether it is only a piece of text, which may be no command, so that a `#` that zsh could read differently in one doesn't make it unreadable. */
function lex(command: string, reader: Shell, isPiece = false): Token[] {
  shell = reader;
  piece = isPiece;
  endless = false;
  again = false;
  return read(command, 0, false).tokens;
}

/** Those of the shells that could each read the command in a way of its own: one stands for them all when it has no redirection and no `=(`. */
const shellsFor = (command: string) => (/[<>]|=(?:\\\n)*\(/.test(command) ? READERS : READERS.slice(0, 1));

/** The command as each shell reads it, with null for one that can't read it, as each is judged by itself: another may still run it. A heredoc with no end gives null beside its reading: the shell runs what is beside it, but the guard may have missed its end. Shells that read it alike count once. It throws BrokenLine for a command that is refused whatever it runs. */
function readingsOf(command: string, isPiece = false): (Token[] | null)[] {
  const shells = shellsFor(command);
  const readings = new Map<string, Token[] | null>();
  for (const reader of shells) {
    try {
      const tokens = lex(command, reader, isPiece);
      if (shells.length === 1) return [tokens];
      readings.set(JSON.stringify(tokens), tokens);
      if (endless) readings.set("", null);
    } catch (error) {
      if (error instanceof BrokenLine) throw error;
      readings.set("", null); // Unreadable, or nested too deep to read.
    }
  }
  return [...readings.values()];
}

/** The words of the shell after which a command starts, when they are themselves where one could. */
const BEFORE_COMMAND = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "time", "coproc"]);

/** The words of a shell, zsh's among them, after which one may take a later word for its own. */
const TAKES_WORDS = new Set([...BEFORE_COMMAND, "for", "foreach", "select", "function", "repeat", "noglob", "nocorrect"]);

/** Whether a command that starts with this word clearly takes the words after it as arguments, so that a `case` among them isn't the shell's own. That isn't so after a word of any shell, as in zsh's `repeat 1 case …`, or just after a variable. */
const takesArguments = (first: string | null) => first !== null && /^([\w./][\w./-]*|\[)$/.test(first) && !TAKES_WORDS.has(first);

/**
 * What a `)` in a substitution belongs to: a `(`, the `(` of a list as in
 * `a=(…)`, whose words start no command, or a `case`, by where the reader is in
 * it. That is at its subject, at its `in`, in a pattern, whose `)` closes
 * nothing, or in the commands after one.
 */
type Open = "(" | "list" | "subject" | "in" | "pattern" | "commands";

/** Whether the token is a word that is written so. */
const isWord = (token: Token | null | undefined, raw: string | RegExp) => token?.kind === "word" && (typeof raw === "string" ? token.raw === raw : raw.test(token.raw));

/** A word that is its text, with nothing in it that the shell changes. */
const plainWord = (text: string): Word => ({ kind: "word", text, raw: text, quoted: false, expands: false, fills: false, splits: false, globs: false, patterned: false, range: false, braces: false, closes: false, cut: false, inner: [], slashed: false });

/** The tokens of the text from `start` on, and where they end: at the end of the text, or in a substitution, just after the `)` that closes it. */
function read(command: string, start: number, inSubstitution: boolean): { tokens: Token[]; end: number } {
  const tokens: Token[] = [];
  const waiting: Redir[] = []; // Heredocs, whose text starts on the next line.
  const open: Open[] = [];
  let begins = true; // Whether a command starts at the next word, so that a word of the shell counts as one.
  let first: string | null = null; // The word that the command started with, after its variables once there is one.
  let word: Word | null = null;
  let i = start;
  const brackets: boolean[] = []; // Those open here, each with whether it is in a sum, as in `((…))`, or a glob, as in `a(…)`.
  let braced: boolean[] = []; // The unquoted braces open in the word, each with whether it has had a `,` or `..`.
  let depth = 0; // How many of the word's unquoted braces are open, without those that a `}` closed.
  let dotAt = -1; // How long the word's `raw` was after its last unquoted dot.
  const current = (): Word => {
    if (word === null) {
      word = plainWord("");
      braced = [];
      depth = 0;
      dotAt = -1;
    }
    return word;
  };
  /** Marks the word when an unquoted character, which isn't added to it yet, ends a brace expansion or a group. */
  const brace = (w: Word, char: string) => {
    if (char === "{") depth++;
    else if (char === "}" && --depth < 0) w.closes = true;
    if (char === "{") braced.push(false);
    else if (char === "," || (char === "." && dotAt === w.raw.length)) {
      if (braced.length > 0) braced[braced.length - 1] = true;
    } else if (char === "}") {
      if (braced.at(-1) === true) w.braces = true;
      else if (braced.length > 1) braced.pop(); // The last one stays open, since bash passes over the first `}` of `{a},b}`.
    }
    if (char === ".") dotAt = w.raw.length + 1;
  };
  const end = () => {
    if (word === null) return;
    const last = tokens.at(-1);
    if (last?.kind === "redir" && last.heredoc === undefined && last.target === undefined) {
      last.target = word;
      last.inner.push(...word.inner);
      begins = false;
    } else {
      if (inSubstitution) keyword(word.raw);
      begins = begins && BEFORE_COMMAND.has(word.raw);
      if (begins) first = null;
      else if (first === null || SETS.test(first) || CLOSES.has(word.raw)) first = word.raw; // After one that closes, a shell may take a word for its own again.
      tokens.push(word);
    }
    word = null;
  };
  /** Follows a `case` in a substitution, by a word that isn't read into `tokens` yet. */
  const keyword = (raw: string) => {
    const top = open.at(-1);
    if (top === "subject") open.splice(-1, 1, "in");
    else if (top === "in") {
      if (raw !== "in") throw new Unreadable();
      open.splice(-1, 1, "pattern");
    } else if (top === "pattern") {
      if (raw === "esac") open.pop();
    } else if (top !== "list" && (raw === "case" || (raw === "esac" && top === "commands"))) {
      if (begins) raw === "case" ? open.push("subject") : open.pop();
      else if (!takesArguments(first)) throw new Unreadable();
    }
  };
  /** Marks the word before a `(` that isn't read yet, as one that the bracket cuts from the words after it. Not in a piece, which can be plain text, as in `see git log (all)`. */
  const cut = () => {
    const last = tokens.findLast((token) => token.kind !== "redir");
    if (!piece && last?.kind === "word") last.cut = true;
  };
  /** Marks the word when what the shell puts in it next comes after a `\` that no other `\` escapes. */
  const slash = (w: Word) => {
    let from = w.text.length;
    while (w.text[from - 1] === "\\") from--;
    if ((w.text.length - from) % 2 === 1) w.slashed = true;
  };
  /** Adds the text from `i` to `to` to the word, as something that the shell changes, and that runs a command when `runs` says so. */
  const expansion = (w: Word, to: number, runs: boolean) => {
    slash(w);
    w.text += runs ? OUTPUT : command.slice(i, to);
    w.raw += command.slice(i, to);
    w.expands = true;
    w.fills = true;
    i = to;
  };
  /** Reads a `$…` or a backtick substitution at `i` into the word. */
  const dollar = (w: Word, quoted: Quoted) => {
    const before = w.inner.length;
    const next = command[i + 1];
    const isVariable = command[i] === "$";
    const lists = isVariable && LISTS.test(command.slice(i + 1));
    if (lists || (!quoted && (!isVariable || (next !== undefined && /[\w@*#?$!({-]/.test(next))))) w.splits = true;
    const to = expansionEnd(command, i, quoted, w.inner);
    if (isVariable && next === "{" && /@|\$[=^~]|\$\{[=^~(!]/.test(command.slice(i + 1, to).replaceAll("\\\n", ""))) w.splits = true;
    if (to > i) return expansion(w, to, w.inner.length > before);
    // Bash drops the `$` of `$"…"`, so the word isn't what its text says.
    if (lists || (next !== undefined && /[\w@*#?$!-]/.test(next)) || (next === '"' && !quoted)) {
      slash(w);
      w.expands = true;
      w.fills = true;
    }
    w.text += "$";
    w.raw += "$";
    i++;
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
  while (i < command.length) {
    const char = command[i]!;
    const direct = "<>&".includes(char) ? shell.redirs.find((text) => past(text) > 0) : undefined;
    RANGE.lastIndex = i;
    const range = shell.ranges && char === "<" ? RANGE.exec(command)?.[0] : undefined;
    const substitution = char === "<" || char === ">" || (char === "=" && word === null && shell.runsEquals) ? past(`${char}(`) : -1; // Where what a `<(`, a `>(` or zsh's `=(` runs starts. An array's `x=(` isn't one.
    if (char === "\\" && command[i + 1] === "\n") {
      i += 2;
    } else if (char === " " || char === "\t") {
      end();
      i++;
    } else if (char === "\n") {
      end();
      i++;
      for (const redir of waiting.splice(0)) {
        const { body, joined, next } = heredocAt(command, i, redir, inSubstitution);
        redir.heredoc!.body = body;
        redir.heredoc!.seen = redir.heredoc!.quoted ? body : heredocSeen(body, redir.inner);
        if (joined !== body) heredocSeen(joined, redir.inner); // For its commands, where a joined line makes others, as in `$('g\⏎it' push)`.
        i = next;
      }
      tokens.push({ kind: "op", text: "\n" });
      if (open.at(-1) !== "list") {
        begins = true;
        first = null;
      }
    } else if (char === "#" && word === null) {
      const next = command.indexOf("\n", i);
      const at = next < 0 ? command.length : next;
      // In a sum, as in `((#a))`, or a glob, as in `a(#b|)` or `a(b|)#`, zsh takes it for no comment, and reads what is after it.
      const last = before(command, i);
      if (!piece && (last === ")" || ((last === "(" || brackets.at(-1) === true) && command.slice(i, at).includes(")")))) throw new Unreadable();
      tokens.push({ kind: "op", text: "#" });
      i = at;
    } else if (command.startsWith("((", i) && word === null && open.at(-1) !== "pattern" && (begins || isWord(tokens.findLast((token) => token.kind !== "redir"), /^(for|if|while|until|then|do|else|elif|\{|\}|\]\])$/))) {
      cut(); // The word before can be an argument, as in `git log --grep do ((R|x))*`, where zsh reads a glob.
      const w = plainWord(":"); // Arithmetic runs nothing but its substitutions.
      i = arithmeticEnd(command, i + 2, true, w.inner);
      tokens.push(w, { kind: "op", text: ";" }); // A command can follow it with nothing between them, as in `for ((…)) do`.
      begins = true;
      first = null;
    } else if (";&|()".includes(char) && direct === undefined) {
      const list = isWord(word, /^[A-Za-z_]\w*(\[.*\])?\+?=$/);
      const last = tokens.at(-1);
      const leads = word === null && !(last?.kind === "op" && last.text === "("); // Whether a `(` in a pattern of `case` is the one that may come before it.
      const attached = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      end();
      const text = [";;&", "&&", "||", ";;", ";&", ";|", "|&"].find((op) => command.startsWith(op, i)) ?? char;
      if (text === "(") cut();
      if (inSubstitution) {
        const top = open.at(-1);
        if (char === "(") {
          if (top !== "pattern" || !leads) open.push(list ? "list" : "(");
        } else if (char === ")") {
          if (top === undefined) {
            if (waiting.length > 0) throw new Unreadable();
            return { tokens, end: i + 1 };
          }
          if (top === "pattern") open.splice(-1, 1, "commands");
          else if (top === "(" || top === "list") open.pop();
          else throw new Unreadable();
        } else if (top === "commands" && [";;", ";&", ";;&", ";|"].includes(text)) open.splice(-1, 1, "pattern");
        // In a list, and after the `)` that ends one, the command that the list is a part of goes on.
        begins = open.at(-1) !== "list" && !(char === ")" && top === "list");
      } else begins = true;
      if (begins) first = null;
      tokens.push({ kind: "op", text });
      // `x=(…)` is an array, whose lines can have comments. The `)` of a pattern in a `case` closes none.
      if (text === "(") brackets.push(brackets.at(-1) === true || before(command, i) === "(" || (attached !== null && !attached.raw.endsWith("=")));
      else if (text === ")") brackets.pop();
      i += text.length;
    } else if (substitution > 0) {
      const w = current();
      const { end: to } = read(command, substitution, true);
      w.inner.push(command.slice(substitution, to - 1));
      expansion(w, to, true);
    } else if (range !== undefined) {
      const w = current();
      expansion(w, i + range.length, false);
      w.range = true;
      w.globs = true;
      w.patterned = true;
    } else if (direct !== undefined) {
      const before = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      const apart = !shell.joinsNumber && command[i - 1] === "\n" && /^\d/.test(before?.raw ?? "");
      const describes = (char !== "&" || shell.describesBoth) && before !== null && shell.descriptor.test(before.raw) && !apart ? before : undefined;
      if (describes !== undefined) word = null;
      end();
      i = past(direct);
      const redir: Redir = { kind: "redir", text: direct, fd: describes?.raw, inner: [...(describes?.inner ?? [])] };
      tokens.push(redir);
      if (shell.endsAtDash && (direct === ">&" || direct === "<&")) {
        let at = i;
        while (command[at] === " " || command[at] === "\t" || command.startsWith("\\\n", at)) at += command[at] === "\\" ? 2 : 1;
        if (command[at] === "-") {
          i = at + 1;
          redir.target = plainWord("-");
          begins = false;
        }
      }
      if (direct === "<<" || direct === "<<-") {
        while (command[i] === " " || command[i] === "\t") i++;
        const from = i;
        while (i < command.length && !" \t\n;&|()<>".includes(command[i]!)) i++;
        const raw = command.slice(from, i);
        const delimiter = raw.replace(/['"\\]/g, "");
        if (!/^(?:[^'"\\$`]|\\.|'[^'\\]*'|"[^"\\$`]*")+$/.test(raw)) throw new Unreadable(); // As one with a space in its quotes, or one that a line break cuts. An empty word in quotes has the heredoc end at an empty line.
        redir.heredoc = { delimiter, body: "", seen: "", quoted: delimiter !== raw };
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
        } else if (inside === "$" || inside === "`") dollar(w, "quotes");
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
    } else if (char === "$" || char === "`") {
      dollar(current(), false);
    } else {
      const w = current();
      if ("*?[{~".includes(char) || (char === "=" && w.text === "")) w.expands = true;
      if ("*?[".includes(char)) w.globs = true;
      if ("*?[{}~^#".includes(char)) w.patterned = true;
      brace(w, char);
      w.text += char;
      w.raw += char;
      i++;
    }
  }
  end();
  if (inSubstitution) throw new Unreadable();
  if (waiting.length > 0) endless = true;
  while (tokens.length > 0 && tokens.at(-1)!.kind === "op" && (tokens.at(-1) as Op).text === "\n") tokens.pop();
  return { tokens, end: i };
}

/** The words that close a condition or a group, after which zsh takes a command with nothing between them, as in `if [[ … ]] then` or `if { … } then`. */
const CLOSES = new Set(["]]", "}"]);

/**
 * The commands among the tokens, each with the words and redirections between
 * two operators. What follows each word of CLOSES is given as a command too, up
 * to the end of the whole, with the redirections between them. The whole stays,
 * and none ends at a later such word, since that can also be only an argument,
 * as in `git commit -m ]] -n`, which cut in two would hide its option. What
 * follows one spends the budget, since many of them would make the work grow
 * with the square of the words.
 */
function commandsIn(tokens: Token[]): Token[][] {
  const commands: Token[][] = [[]];
  for (const token of tokens) {
    if (token.kind === "op") commands.push([]);
    else commands.at(-1)!.push(token);
  }
  const closes = (token: Token) => token.kind === "word" && CLOSES.has(token.raw);
  return commands.flatMap((command) => {
    if (command.length === 0) return [];
    const given = [command];
    let next: Token | undefined; // The first word after `at`.
    let size = 0; // How long all that is after `at` is.
    for (let at = command.length - 1; at >= 0; at--) {
      const token = command[at]!;
      if (closes(token) && next !== undefined && !closes(next)) {
        budget -= size;
        if (budget < 0) break; // judge() refuses the command then.
        given.push(command.slice(at + 1));
      }
      if (token.kind === "word") next = token;
      size += 1 + (token.kind === "word" ? token.raw.length : token.kind === "redir" ? (token.target?.raw.length ?? 0) + (token.heredoc?.body.length ?? 0) : 0);
    }
    return given;
  });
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

/** Words of the shell, and of zsh alone, that a command can come after and that RUNS_ANOTHER doesn't have. Of these, `kindOf` looks only behind a `repeat`. */
const COMES_BEFORE = new Set([...CLOSERS, "esac", "end", "always", "for", "foreach", "repeat"]);

/** The word as zsh reads it where a command can start: without a `{` that it starts with, which opens a group there also with no space after it, as in `{git log; }`. A `{` of its own stays. */
function unbraced(word: Word): Word {
  let braces = 0;
  while (word.raw[braces] === "{" && word.raw.length > braces + 1) braces++;
  return braces === 0 ? word : { ...word, raw: word.raw.slice(braces), text: word.text.slice(braces) };
}

/** An unquoted `=` at the start of a word as it is written, also behind empty quotes, as in `""=git`, which zsh drops first. */
const EQUALS = /^(?:''|"(?:\\\n)*")*=/;

/** Whether the word starts with an unquoted `=`, with more after it, as `=git` does, which zsh makes into the full path of the program `git`. */
const hasEquals = (word: Pick<Word, "raw" | "text">) => word.text.length > 1 && EQUALS.test(word.raw);

/** The word as the name of the program that zsh runs for it: without the `=` of `=git` or `="git"`. Any other word stays as it is. */
const unequaled = (word: Word): Word => (hasEquals(word) ? { ...word, raw: word.raw.replace(EQUALS, ""), text: word.text.slice(1) } : word);

/** Whether the text has the letters of the name in it, in their order, in capitals or not. */
function spells(text: string, name: string): boolean {
  let at = 0;
  for (const char of text.toLowerCase()) if (char === name[at]) at++;
  return at === name.length;
}

/**
 * Whether the word starts with an unquoted `=`, and what is after that could
 * name one of `programs`, as `couldBe` has it. It goes by the text, since zsh
 * takes the quotes off, as in `="g"{i..i}t`, before it looks for the program.
 * Most words that start with a `=` are only arguments, such as the `==$f` of
 * `echo "==$f"` or the `=[0-9]` of a grep, so the letters of the name have to
 * be there, and one with a variable or a substitution counts for nothing here.
 */
const couldRunByEquals = (word: Pick<Word, "raw" | "text">, programs: string[]) =>
  hasEquals(word) && !/[$`]/.test(word.text) && programs.some((name) => spells(word.text, name) && couldBe(word.text.slice(1), [name]));

/** The name of the program that the word is, where a command can start, without its folder, and without what `unbraced` and `unequaled` take off. */
const programOf = (word: Word) => path.basename(unequaled(unbraced(word)).text);

/** The same, but for a `{` that it starts with, which stays. */
const nameOf = (word: Word) => path.basename(unequaled(word).text);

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

/** Where the command starts in the words of a part, after words of the shell, variables and a test in `[[ … ]]`: as at `git` in `do git log`, `} then git log`, `for x do git log`, `repeat 2 git log` or `if [[ -n x ]] then git log`. It looks from `from` on, and adds where each variable that it passes is to `set`. */
function commandAt(words: Word[], set: number[] = [], from = 0): number {
  let at = from;
  while (at < words.length) {
    const word = unbraced(words[at]!);
    if (["for", "foreach", "select"].includes(word.raw)) at = bodyAt(words, at);
    else if (word.raw === "[[") at = afterTest(words, at);
    else if (word.raw === "repeat") at += 2;
    else if (isAssignment(word)) set.push(at++);
    else if (SHELL_WORDS.has(word.raw) || COMES_BEFORE.has(word.raw)) at++;
    else return at;
  }
  return words.length;
}

/** Where the command starts after zsh's `-` or `repeat` at `at`, past any more of them, the number of each `repeat`, variables, a `{` and what a `for` goes through. */
function afterZshWords(words: Word[], at: number): number {
  while (at < words.length) {
    const { raw } = words[at]!;
    const name = nameOf(words[at]!); // As kindOf reads it.
    if (name === "repeat") at += 2;
    else if (raw === "for" || raw === "foreach") {
      at = bodyAt(words, at);
      break; // At its `do` or `{`, which is judged with what follows it.
    } else if (name === "-" || raw === "{" || isAssignment(words[at]!)) at++;
    else break;
  }
  return at;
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

/** The words that a command is given, without the files of redirections, which can sit anywhere among them, as in `git 2>x log`, and are kept with those. */
const wordsOf = (tokens: Token[]) => tokens.filter((token): token is Word => token.kind === "word");

const redirsOf = (tokens: Token[]) => tokens.filter((token): token is Redir => token.kind === "redir");

/** The word's text with the commands that its substitutions run, for which the text has only OUTPUT. */
const wholeText = ({ text, inner }: Word) => [text, ...inner].join("\n");

/** The commands that the substitutions among the tokens run, also those in a redirection. */
const innerOf = (tokens: Token[]) => tokens.flatMap((token) => (token.kind === "op" ? [] : token.inner));

/** Programs that run a command that their words name, and words of the shell that come before a command. */
const RUNS_ANOTHER = new Set(["env", "command", "exec", "builtin", "eval", "source", ".", "xargs", "sudo", "doas", "nohup", "nice", "time", "timeout", "gtimeout", "stdbuf", "caffeinate", "script", "watch", "parallel", "find", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "osascript", "if", "then", "else", "elif", "do", "while", "until", "!", "{", "coproc", "select", "function", "noglob", "nocorrect"]);

/** zsh's `-` and `repeat`, which a command can come after too. They aren't in RUNS_ANOTHER, since a `-` starts many a line of a message, and what follows them is judged as a command of its own. */
const ZSH_BEFORE = new Set(["-", "repeat"]);

/** Whether a command can come after the word, by its name. */
const runsAnother = (name: string) => RUNS_ANOTHER.has(name) || ZSH_BEFORE.has(name);

/** Those of RUNS_ANOTHER and ZSH_BEFORE that run the words after their own options as a command, as they are, each with its short options that take a value. */
const TAKES_VALUE: Record<string, string> = {
  ...Object.fromEntries(["command", "builtin", "eval", "nohup", "if", "then", "else", "elif", "do", "while", "until", "!", "{", "noglob", "nocorrect", "-", "repeat"].map((name) => [name, ""])),
  env: "uCPa",
  exec: "a",
  sudo: "aCcDghpRrTtUu",
  doas: "aCu",
  nice: "n",
  time: "fo",
  timeout: "ks",
  gtimeout: "ks",
  stdbuf: "ioe",
  caffeinate: "tw",
};

/** The shells, which run a command that they are given as one word or on stdin. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh"]);

/** The shells that read a redirection in ways of their own, such as ksh's `>;` and fish's `>?`. The guard doesn't know them all, so a command given to one of them may have none. It knows such a shell by its name alone: there is no end to the ways to run one by another, as in `env /bin/tcs? -c '…'`, or through the `SHELL` that script reads, so it looks for none of them. */
const OTHER_SHELLS = ["ksh", "fish", "csh", "tcsh"];

/** Whether the program is one of OTHER_SHELLS, also in capitals, which a Mac takes for the same file. */
const isOtherShell = (name: string) => OTHER_SHELLS.includes(name.toLowerCase());

/** The programs that read a word that they are given as a command again, with the variables that were set for them. */
const READS_AGAIN = new Set([...SHELLS, "eval", "script", "watch", "parallel", "osascript"]);

/** An option of `script` whose next word is the command that it runs. */
const ATTACHED_NEXT = /^(-[a-zA-Z]*c|--c[a-z]*)$/;

/** The programs whose option `-c` takes a command that can be attached to it, after other letters too, as in `script -qc'…'`. */
const ATTACHES = new Set(["script", "fish"]);

/** The long options of the shells that take no value and leave open where the commands come from. */
const PLAIN_OPTIONS = new Set(["--login", "--norc", "--noprofile", "--posix", "--restricted", "--verbose", "--noediting", "--interactive", "--no-config"]);

/** The long options of the shells that take the next word as their value. */
const VALUE_OPTIONS = new Set(["--rcfile", "--init-file", "--emulate"]);

/** A substitution that gives what is on stdin, as `$(cat)`. */
const GIVES_STDIN = /^\s*(cat(\s+(-|\/dev\/stdin))?|<\s*\/dev\/stdin)\s*$/;

/** A word that sets a variable, by its text, as one that `env` is given, which may be quoted. */
const SETS = /^[A-Za-z_]\w*\+?=/;

/** One of those that a program could hand on to git, which has no use for `SHELL`. */
const SETS_FOR_GIT = /^(?!SHELL=)[A-Za-z_]\w*\+?=/;

/** Those of RUNS_ANOTHER that read a word after `-c` as a command. */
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
    const name = programOf(word);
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

/** Whether a text names one of the programs, also with quotes or escapes in the name. */
const names = (programs: string[]) => {
  const named = new RegExp(`(^|[^\\w.-])(${programs.join("|")})([^\\w.-]|$)`);
  return { test: (text: string) => named.test(text) || named.test(text.replace(/['"\\]/g, "")) };
};
const NAMES_GIT = names(["git"]);
const NAMES_GUARDED = names(GUARDED);

/** Whether the text has one of the programs in it as a word, also one that quotes, backslashes or a line break cut up, as in `g''it`, or one that `couldRunByEquals` knows, as `=GIT`. */
const mentions = (text: string, programs: string[]) =>
  [text, text.replace(/\\\n|\$(?=['"])|['"\\]/g, "")].some((one) => programs.some((name) => new RegExp(`(^|[^\\w.-])${name}([^\\w.-]|$)`).test(one))) ||
  text
    .replaceAll("\\\n", "")
    .split(/[\s;&|()]+/)
    .map((word) => word.replace(/^\{+/, ""))
    .some((raw) => couldRunByEquals({ raw, text: raw.replace(/['"\\]/g, "") }, programs));

/** Whether one of the words is `slashed` and names git, so that a program given it as a command could run a git that can't be read. The words from a plain git on are that git's own, but for osascript, whose every word can be a script, and for one of JOINS_WORDS, which reads them all as one text. */
function hasSlashedGit(words: Word[]): boolean {
  if (!words.some((word) => word.slashed)) return false;
  const programs = words.map(programOf);
  if (programs.some((name) => JOINS_WORDS.has(name))) return mentions(words.map((word) => word.text).join(" "), ["git"]);
  const git = programs.includes("osascript") ? -1 : words.findIndex(({ text }, at) => programs[at] === "git" && !/\s/.test(text));
  return (git < 0 ? words : words.slice(0, git)).some((word) => word.slashed && mentions(word.text, ["git"]));
}

/** Whether a command that can't be read could run one of the programs: when it mentions one, or when a variable, a substitution or a glob is where a program could be, as in `g${x}it`. The shell runs some of these, as one whose heredoc has no end. */
const couldRun = (command: string, programs: string[]) =>
  mentions(command, programs) ||
  command.split(/[;&|(){}\n]/).some((part) => {
    const words = part.split(/\s+/).filter((word) => word !== "" && !/^[A-Za-z_]\w*\+?=/.test(word));
    const first = path.basename((words[0] ?? "").replace(EQUALS, ""));
    const places = RUNS_ANOTHER.has(first) || COMES_BEFORE.has(first) ? words : words.slice(0, 1);
    return places.some((word) => /[$`*?[]/.test(word));
  });

/** What a command is, of those that the guard has a word on. `hidden` is one whose name the guard can't be sure of, or one that another program runs. */
type Kind = "fetch" | "push" | "git" | "gh" | "test" | "only humans" | "security" | "hidden";

/** Whether the word sets a variable for the command after it. */
const isAssignment = (word: Word) => /^[A-Za-z_]\w*\+?=/.test(word.raw);

/** Whether the program is hive, also in capitals, since a Mac's disk usually ignores case. */
const isHive = (name: string) => name.toLowerCase() === "hive";

/** The word as the shell reads its globs and braces, without its quotes, as in `g'i'*`. What they or a `\` keep as it is is no glob or brace, so there each character that no program's name has is a `\0`. */
const globText = (raw: string) =>
  raw.replace(/'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g, (_all, single?: string, double?: string, escaped?: string) => (single ?? double ?? escaped!).replace(/\\\n/g, "").replace(/[^\w/-]/g, "\0"));

/** A brace that the shell makes several words of, or several of them that end at the same `}`. `end` is where that is, once one has come. */
interface List {
  end?: number;
}

/**
 * The braces of a `globText`. `alone` has each `{` that has no `,` or `..` of its
 * own before its `}`, by where it is: where that `}` is, and whether it only
 * stands `around` other braces, as in `{a:{b:.c}}`, so that bash and zsh leave
 * it there. `group` is whether that `{` starts the word and has a list right in
 * it. zsh opens a group there where a command can start, and then the list is
 * read on its own, as in `{""{a,b}}`. `lists` has the list of each `{` that has
 * one, and of each `,` and last `}` of a list. `gone` is whether the shell surely
 * takes the signs of `lists` out of the word.
 */
interface Braces {
  alone: Map<number, { end: number; around: boolean; group: boolean }>;
  lists: Map<number, List>;
  gone: boolean;
}

/** A key, and what is between it and its value, as in the JSON `{"a":{}}` and `{"a":[{}]}`. It starts with no `-`, and has no `/`, `=` or sign of a glob in it, so that no shell makes an option, a path, a variable or a glob of it. */
const KEY = /(?!-)[\w\0.-]*:\[*/y;

/** Whether the brace at this place is the value of a key that the brace around it, which is at `open`, starts with. */
function isValue(text: string, open: number, at: number): boolean {
  KEY.lastIndex = open + 1;
  return KEY.test(text) && KEY.lastIndex === at;
}

/**
 * The braces as bash and zsh read them. bash passes over a `}` with no `,` or
 * `..` before it, and goes on to a later one that has, as in `{A=1},git}`, which
 * gives `git` too. So such a `{` is both `alone` and in `lists`.
 *
 * One around a `{}` isn't only `around` that, when the command could fill it: with
 * a name that has a `,` in it, that makes a list of the brace around it, as in
 * `{{}}` and `{nice{}}`. But a `{}` that is the value of a key, or all that a
 * bracket has in it, as in `[^{}]`, is taken for what a program reads itself.
 */
function bracesOf(text: string): Braces {
  const alone: Braces["alone"] = new Map();
  const lists: Braces["lists"] = new Map();
  // The braces that are open, in the word itself, which is the first here, each with its list once it has a `,` or `..`. `passed` are those next to it that a `}` has closed with none before it, nor any since. `value` is whether it is the value of a key, and `filled` whether there is a `{}` in it that the command could fill.
  const inWord = (at: number, value = false) => ({ at, value, holds: false, filled: false, group: false, list: undefined as List | undefined, passed: [] as number[] });
  const open = [inWord(-1)];
  for (let i = 0; i < text.length; i++) {
    const last = open.at(-1)!;
    if (text[i] === "{") {
      open.push(inWord(i, !last.holds && isValue(text, last.at, i))); // Only the first in a brace, so that each key is read once.
      last.holds = true;
    } else if (text[i] === "," || text.startsWith("..", i)) {
      last.list ??= {};
      for (const at of last.passed) lists.set(at, last.list);
      last.passed = [];
      if (text[i] === ",") lists.set(i, last.list);
    } else if (text[i] === "}") {
      const { list } = last;
      if (list !== undefined) {
        list.end = i;
        lists.set(i, list);
      }
      if (open.length === 1) {
        last.list = undefined;
        continue;
      }
      open.pop();
      if (list !== undefined) lists.set(last.at, list);
      else {
        alone.set(last.at, { end: i, around: last.holds && !last.filled && !namesCcl, group: last.group });
        last.passed.push(last.at);
      }
      const next = open.at(-1)!;
      if (!last.value) {
        const bracket = text[i + 1] === "]" && /\[[!^]?$/.test(text.slice(Math.max(0, last.at - 2), last.at));
        next.filled ||= last.filled || (last.at === i - 1 && fillsMarks && !bracket);
        next.group ||= next.at === 0 && list !== undefined;
      }
      const [more, fewer] = last.passed.length > next.passed.length ? [last.passed, next.passed] : [next.passed, last.passed]; // So that the work doesn't grow with the square of the braces.
      for (const at of fewer) more.push(at);
      next.passed = more;
    }
  }
  return { alone, lists, gone: false };
}

/** The braces as csh and tcsh read them, which take off one without a `,` too, so that each is in `lists`, also the `{}` of `{git{}}`. From a `{` on, they look past each `[…]` for its `}` and its commas. A `{` within such a bracket isn't read here, though they can come to it once the brace around it is off, as in `{a[{b]c}d}`. */
function cshBracesOf(text: string): Braces {
  const lists: Braces["lists"] = new Map();
  const open: List[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      open.push({});
      lists.set(i, open.at(-1)!);
    } else if (open.length === 0) continue;
    else if (text[i] === ",") lists.set(i, open.at(-1)!);
    else if (text[i] === "}") {
      open.at(-1)!.end = i;
      lists.set(i, open.pop()!);
    } else if (text[i] === "[") {
      i = text.indexOf("]", i);
      if (i < 0) break; // They run no command with such a word.
    }
  }
  return { alone: new Map(), lists, gone: true };
}

/** How the ways to read a word stand at one place in it: those that are `out` of any bracket there, those at the `start` of one, where a `]` doesn't end it, and those further `inside` one. Each is a set of bits: the lowest is there when there is such a way at all, and bit n + 1 when one has given the first n characters of a name so far. */
interface Ways {
  out: number;
  start: number;
  inside: number;
}

/** Adds the ways to those that are there. */
function addWays(to: Ways, { out, start, inside }: Ways): void {
  to.out |= out;
  to.start |= start;
  to.inside |= inside;
}

/**
 * Whether a `globText` could give the name, which has no capitals, with its
 * braces read as they are given here. Shells differ on where a brace or a
 * bracket ends, so there are many ways to read one word. These are followed at
 * once, in one pass, whose work grows only with the word:
 *
 * - A `[…]` could be any text, since a glob's signs can come after it. In
 *   bash, a class in it can hold a `]`, as `[=]=]`. zsh knows only `[:name:]`,
 *   and tcsh no class at all, so its first `]` ends it there. From a character
 *   that fits on, the bash of a Mac takes each `[:`, `[.` and `[=` for one more
 *   that a `]` has to end, as in `[g[:]:]it`. And bash reads each folder of a
 *   path by itself, so to it a `/` leaves none open.
 * - A `{…}` could be any text too, since `xargs` or `find` can put a name in its
 *   place, but for one that only stands `around` others, as in `{a:{b:.c}}`. The
 *   two signs of a `group` can go. csh's signs are `gone`, so there only the texts
 *   in the braces count, and any text for a `{}`.
 * - A shell opens a brace with a list before it reads a bracket, so each text of
 *   the list is also read as it is, with what is before the `{` and after the
 *   `}`, as in `s[{e]curity,x]y}`. In a bracket, the list can also make a class,
 *   or part one, as in `[[:alpha{:,x}]]`, so any `]` after it could end that.
 */
function couldGive(text: string, { alone, lists, gone }: Braces, name: string, folder: boolean): boolean {
  const whole = 2 << name.length; // The bit of a way that has given all of the name.
  const next = new Map([["?", whole - 2]]); // The bits of the ways that can go on with a character.
  for (const [i, char] of [...name].entries()) next.set(char, (next.get(char) ?? 0) | (2 << i));
  /** The ways, once any text can have come after them. */
  const withAny = (bits: number) => {
    const given = bits & ~1;
    return given === 0 ? bits : bits | (2 * whole - (given & -given));
  };
  const ways = Array.from({ length: text.length + 1 }, (): Ways => ({ out: 0, start: 0, inside: 0 }));
  ways[0]!.out = 3;
  const inLists = new Map<List, { before: Ways; after: Ways }>(); // The ways at the `{` of a list, from which each of its texts goes on, and those at the end of its texts so far.
  let withList = 0; // The ways inside a bracket that has a sign of a list in it.
  const classEnds = new Map<string, number>(); // Where the next `:]`, `.]` or `=]` is, by its sign.
  let depth = 0; // How many more `[:`, `[.` and `[=` there have been than `]`.
  const nested = new Map<number, number>(); // The ways inside a bracket that a `]` ends once there are as many of both since, by the depth that they were at.
  const lastBracket = text.lastIndexOf("]");
  const group = alone.get(0);
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const here = ways[i]!;
    const then = ways[i + 1]!;
    const { out, start, inside } = here;
    const bracket = start | inside;
    const list = lists.get(i);
    if (list?.end !== undefined) {
      const known = inLists.get(list) ?? { before: { out: 0, start: 0, inside: 0 }, after: { out: 0, start: 0, inside: 0 } };
      inLists.set(list, known);
      if (char === "{") {
        addWays(known.before, here);
        addWays(then, here);
        if (!gone || list.end === i + 1) ways[list.end + 1]!.out |= withAny(out);
      } else if ((known.before.out | known.before.start | known.before.inside) !== 0) { // Not a `,` before the first `{` of the list.
        addWays(known.after, here);
        addWays(then, char === "," ? known.before : known.after);
      }
      if (gone) continue;
      withList |= bracket;
    }
    const isFolder = char === "/" && folder;
    const opens = char === "[" && /[:.=]/.test(text[i + 1] ?? "");
    if (inside !== 0) nested.set(depth, (nested.get(depth) ?? 0) | inside);
    if (char === "]") {
      then.out |= withAny((nested.get(depth) ?? 0) | withList); // Also those that are inside here.
      nested.delete(depth--);
    } else if (opens) depth++;
    if (out !== 0) {
      if (isFolder || char === "~") then.out |= 3;
      else if (char === "[" && lastBracket > i + 1) then.start |= out;
      else if (char === "*") then.out |= withAny(out);
      else then.out |= 1 | ((out & (next.get(char.toLowerCase()) ?? 0)) << 1);
    }
    if (bracket !== 0) {
      then.inside |= char === "]" ? start : bracket;
      if (char === "!" || char === "^") then.start |= start;
      if (isFolder) then.out |= 3;
      if (opens) {
        const sign = text[i + 1]!;
        let end = classEnds.get(sign) ?? 0;
        if (end >= 0 && end < i + 2) end = text.indexOf(`${sign}]`, i + 2);
        classEnds.set(sign, end);
        if (end >= 0) ways[end + 2]!.inside |= bracket;
      }
    }
    const single = alone.get(i);
    if (single !== undefined && !single.around) ways[single.end + 1]!.out |= withAny(out);
    if (group?.group && (i === 0 || i === group.end)) then.out |= out;
  }
  return (ways[text.length]!.out & whole) !== 0;
}

/** Whether a word that the shell changes, by a glob or a brace, could become one of `names`, with or without a folder before it, or only without one when `folder` is false. One with a variable or a substitution could become anything. */
function couldBe(written: string, names: string[], folder = true): boolean {
  if (/[$`]/.test(written)) return true;
  const text = globText(written);
  const readings = namesCsh ? [bracesOf(text), cshBracesOf(text)] : [bracesOf(text)];
  return readings.some((braces) => names.some((name) => couldGive(text, braces, name, folder)));
}

/** The texts that a `<<<` gives a command on stdin. A program in RUNS_ANOTHER may hand them on to one that runs them, as `osascript` or a shell behind another program does. */
const hereStrings = (part: Token[]) => part.flatMap((token) => (token.kind === "redir" && token.text === "<<<" && token.target !== undefined ? [token.target] : []));

/** How many braces at the start of a word, as it is written, zsh takes off it where a command can start, each to open a group, as in `{hive mcp f; }` or `{h{i..i}ve mcp f; }`. One that is closed in the word isn't among them, since that can be a brace expansion, as in `{a,b}`. */
function groupsOf(raw: string): number {
  if (!raw.startsWith("{")) return 0;
  const text = globText(raw);
  const { alone, lists } = bracesOf(text);
  let at = 0;
  while (text[at] === "{" && !alone.has(at) && lists.get(at)?.end === undefined) at++;
  return at;
}

/** The word without those braces, but for one that is all there is of it. */
function ungrouped(word: Word): Word {
  const groups = Math.min(groupsOf(word.raw), word.raw.length - 1);
  if (groups === 0) return word;
  const bare = { ...word, raw: word.raw.slice(groups), text: word.text.slice(groups) };
  return { ...bare, expands: /[$`*?[{~]/.test(bare.raw) || hasEquals(bare) }; // Those braces alone made it one that expands.
}

/** The words, each `ungrouped`. The `2` that this leaves of `{2>x hive mcp f; }` is only a descriptor. */
const allUngrouped = (words: Word[]) =>
  words.flatMap((word) => {
    const bare = ungrouped(word);
    return bare !== word && /^\d+$/.test(bare.raw) ? [] : [bare];
  });

/** The words as they are, and all `ungrouped` too where that differs, since zsh opens a group after a word of the shell as well, as in `time {hive mcp f; }`. It counts beside the words as they are, and not in their place, since another program can be given such a word, as in `xargs -I {5 hive {5 f`. */
const bothWays = (words: Word[]) => (words.some((word) => ungrouped(word) !== word) ? [words, allUngrouped(words)] : [words]);

/** Programs that take the word after them for the program, or for the file, that they run, and the others as they are, and whose name a variable of awk's can have. */
const VARIABLES_OF_AWK = new Set(["time", "command", "nice", "source"]);

/** The words of a command with the first `ungrouped`. In a `piece` that is a program of awk's it stays as it is, as in `{time += $2}`, since no program is called `+=`. But a `*=` is a glob too, which can leave no word, so it counts as awk's only when no program that the guard has a word on comes after it. */
function opened(words: Word[], piece: boolean): Word[] {
  const [first, ...rest] = words;
  if (first === undefined || ungrouped(first) === first) return words;
  const operator = rest[0]?.raw ?? "";
  if (piece && /^(\*\*|[-+*/%^])?=$/.test(operator) && VARIABLES_OF_AWK.has(nameOf(ungrouped(first)))) {
    const guarded = ({ text, raw, globs }: Word) => mentions(text.toLowerCase(), sought.programs) || (globs && couldBe(raw, sought.programs));
    if (!operator.startsWith("*") || !rest.some(guarded)) return words;
  }
  return [...allUngrouped([first]), ...rest];
}

/** The commands of hive's that only the human runs: the first word of each. */
const ONLY_HUMANS = ["mcp", "secret"];

/** What a command is searched for: the programs, and the first words after hive that only the human may give it. */
interface Sought {
  programs: string[];
  onlyHumans: string[];
}

/** What `judge()` searches the command of a card's agent for. */
const FOR_AGENTS: Sought = { programs: GUARDED, onlyHumans: ONLY_HUMANS };

/** What `couldRunNotifier()` searches the command of a chat for. */
const NOTIFIER: Sought = { programs: ["hive"], onlyHumans: ["notifier"] };

/** What the command that is read now is searched for, which `begin()` sets. */
let sought = FOR_AGENTS;

/** Whether what the shell makes of the words after a hive could start with one that only the human may give it, as `sought` has them. */
function couldBeOnlyHumans(rest: Word[], piece: boolean): boolean {
  const { onlyHumans } = sought;
  for (const word of rest) {
    if (onlyHumans.includes(word.text) || (word.expands && couldBe(word.raw, onlyHumans, false))) return true;
    if (word.text.includes("{}") && couldBe(word.text, onlyHumans, false)) return true; // The mark of `find`, which fills it in also where it is quoted, as in `find mcp -exec sh -c 'hive "{}" f' \;`.
    // Two kinds of glob that the guard doesn't read: one that a `(` follows, as `m(c)p` or `zz*(N)`, and one by the signs that zsh has after `setopt extendedglob`, as `m*~zz`, `mc#p` or `^x`. In a piece, a word with only such a sign can be another program's.
    if (word.cut || ((word.expands || !piece) && /.~|[#^]/.test(word.raw))) return true;
    if (!word.globs) return false;
    // A glob that matches no file can leave no word, as after `shopt -s nullglob`, and then the next one is the first.
  }
  return false;
}

/** The programs that add words which they read to those of a command, at its end or in the place of a mark that can be any text. `find` isn't one, since its mark is always a `{}`, which `couldBeOnlyHumans` knows. */
const ADDS_WORDS = new Set(["xargs", "parallel"]);

/** Whether the text has a hive in it, also with quotes or a `\` in the name. */
const hasHive = (text: string) => /hive/i.test(bare(text));

/** Whether the words of a command run a hive, themselves, by a shell or another program that reads a text, or by one of ADDS_WORDS. In `grep hive` or `bash check.sh hive` it is only an argument. What is read again for that spends the budget. */
function runsHive(run: Word[]): boolean {
  const found = programsIn(run, (name) => isHive(name) || SHELLS.has(name) || ADDS_WORDS.has(name));
  if (found.some((at) => isHive(nameOf(run[at]!)))) return true;
  const adding = found.filter((at) => ADDS_WORDS.has(nameOf(run[at]!)));
  const added = argumentsOf(run, adding); // These are judged last, from each place where the command among them could start. Only there does it show that the `eval` of `xargs grep eval ../hive` is no program.
  const own = run.filter((_word, at) => !added.has(at));
  if (givenIn(own).some(({ text }) => textRunsHive(text))) return true;
  const watch = programsIn(own, (name) => name === "watch")[0] ?? own.length;
  if (own.slice(watch + 1).some(({ text }) => textRunsHive(text))) return true;
  const apple = programsIn(own, (name) => name === "osascript")[0] ?? own.length; // Its script can have a command anywhere in it, as in `do shell script "hive mcp f"`.
  if (own.slice(apple + 1).some(({ text }) => mentions(text.toLowerCase(), ["hive"]))) return true;
  return adding.some((at) => {
    for (const start of commandStarts(run, at + 1)) {
      const command = run.slice(start);
      const text = command.map((word) => word.text).join(" ");
      budget -= text.length;
      if (budget < 0) return true; // judge() refuses the command then.
      if (nameOf(run[at]!) === "parallel" ? textRunsHive(text) : runsHive(command)) return true; // parallel joins its words, as JOINS_WORDS says.
    }
    return false;
  });
}

/** Whether a command in the text runs a hive, as `runsHive` has it, also one in a substitution, or in what a shell in the text gets on its stdin. */
function textRunsHive(text: string): boolean {
  if (!hasHive(text)) return false;
  budget -= text.length * shellsFor(text).length;
  if (budget < 0) return true; // judge() refuses the command then.
  return readingsOf(text).some((tokens) => {
    if (tokens === null) return false;
    if ([...innerOf(tokens), ...onStdin(tokens).map((given) => given.text)].some(textRunsHive)) return true;
    return commandsIn(tokens).some((part) => bothWays(opened(wordsOf(part), true)).some(runsHive));
  });
}

/** Whether the shell, `.` or `source` at this place in the words runs a file, so that the words after that are only its arguments, as in `bash run.sh xargs hive`. */
function runsFile(words: Word[], at: number): boolean {
  if (!SHELLS.has(nameOf(words[at]!))) return !dotReadsStdin(words, at);
  const { command, stdin } = shellAt(words, at);
  return command === undefined && !stdin;
}

/** Whether a program of ADDS_WORDS that the words run itself runs a hive, which could so get one of ONLY_HUMANS. */
function addsToHive(words: Word[]): boolean {
  if (!words.some(({ text }) => hasHive(text))) return false;
  const args = argumentsOf(words, programsIn(words, (name) => SHELLS.has(name) || name === "." || name === "source", true).filter((at) => runsFile(words, at)));
  return programsIn(words, (name) => ADDS_WORDS.has(name)).some((at) => {
    if (args.has(at)) return false;
    budget -= words.length; // So that many of them cost no more than the budget.
    return budget < 0 || runsHive(words.slice(at));
  });
}

/**
 * Where a command within the agent's own comes from. A `command` is one that is
 * run. The others are pieces, which a program that is given them could run, or
 * take for something else. Of these, `words` are those of a command from a
 * plain word on. An `xargs` that they start with is often only an argument, as
 * in `time rg xargs ../hive`, and the command that they are cut from tells
 * whether it is run. `arguments` are given to a program in RUNS_NONE, as those of
 * `time grep hive m*`, so nothing that the shell could make of them is run.
 */
type Within = "command" | "piece" | "words" | "arguments";

/** What the command in the tokens is, or null when it is none that the guard has a word on. `from` is where it comes from: it is the agent's `own`, or one within that. */
function kindOf(part: Token[], from: "own" | Within): Kind | null {
  const piece = from !== "own" && from !== "command";
  const behind = from === "own" ? "command" : from;
  const written = wordsOf(part);
  // A `{` of its own opens a group, whose first command is the words after it, as after a `(`. It isn't left to `RUNS_ANOTHER`, which would take each argument for a command too, and so refuse `{ echo "$HOME"; }`.
  let start = 0;
  while (/^\{+$/.test(written[start]?.raw ?? "")) start++;
  const words = opened(written.slice(start), piece);
  const first = words.findIndex((word) => !isAssignment(word));
  if (first < 0) return null;
  const program = words[first]!;
  // The agent's own shell leaves a `{fd}` as it is, where it takes none for a descriptor. In a command within, csh would make `{git}` into `git`, and xargs or find put a name in place of it.
  if (from === "own" && /^\{[A-Za-z_]\w*(\[\w*\])?\}$/.test(program.raw)) return null;
  const name = nameOf(program);
  if (program.expands && (!hasEquals(program) || /[$`]/.test(program.text))) {
    if (couldBe(program.raw, sought.programs)) return "hidden";
    // A glob that matches no file can leave no word, as after `shopt -s nullglob`, and then the next one is the program. The `[` of a test is no glob.
    const next = words.findIndex((word, at) => at >= first && (!word.globs || /^\[\[?$/.test(word.raw) || couldBe(word.raw, sought.programs)));
    return next > first && kindOf(words.slice(next), from) !== null ? "hidden" : null;
  }
  if (piece && program.text.endsWith("/")) return null; // A folder, which is no program, as a pattern of awk's looks in `/hive/ {n++}`.
  // One such as `=GIT`, which a Mac's disk usually takes for git. `=git` itself, or `=env`, is judged below by its name.
  if (!sought.programs.includes(name) && couldRunByEquals(program, sought.programs)) return "hidden";
  if (RUNS_ANOTHER.has(name)) {
    if (hereStrings(part).some(({ text }) => isGuarded(text, !piece && runsStdin(words) ? "command" : "piece"))) return "hidden";
    for (const run of bothWays(words.slice(first)).map(withSplit)) {
      const given = textOf(name, run.slice(1));
      const args = argumentsOf(run, programsIn(run, (one) => RUNS_NONE.has(one)));
      // Of those that aren't plain words, only what no program reads again, as in `time eval ls '; hive $X'`.
      const quotedArgs = run.some((word) => READS_AGAIN.has(nameOf(word))) ? new Set<number>() : argumentsOf(run, programsIn(run, (one) => RUNS_NONE.has(one), true));
      const byOthers = argumentsOf(run, programsIn(run, runsTheRest));
      for (const { text, at, plain } of runBy(run)) {
        const isArgument = from === "arguments" || (at !== undefined && (plain ? args : quotedArgs).has(at));
        const as = isArgument ? "arguments" : plain && !byOthers.has(at) ? "words" : "piece";
        if (isGuarded(text, !piece && (JOINS_WORDS.has(name) || text === given) ? "command" : as)) return "hidden";
      }
      if (gitsIn(run).some((at) => kindOf(run.slice(at), behind) !== null)) return "hidden";
      // A hive too, which runBy passes over in capitals, and whose text doesn't say that a `(` follows it.
      for (const at of programsIn(run, isHive)) {
        budget -= run.length - at; // So that many of them cost no more than the budget.
        if (budget < 0 || kindOf(run.slice(at), behind) !== null) return "hidden";
      }
      if (from !== "words" && from !== "arguments" && addsToHive(run)) return "hidden";
      // What a shell behind the program is given to run is a command, and no piece, as in `nice zsh -c '- git push'`.
      if (!piece && givenIn(run).some(({ text }) => isGuarded(text))) return "hidden";
    }
    return null;
  }
  if (name === "repeat" || (name === "-" && !piece)) { // In a piece, a `-` can be only the start of a line of a message.
    // With every redirection, which can sit before the command too.
    const command = [...redirsOf(part), ...words.slice(afterZshWords(words, first))];
    return kindOf(command, behind) !== null ? "hidden" : null;
  }
  const rest = words.slice(first + 1);
  if (name === "for") { // Its command can come right after its variable, as in `for x do hive mcp f; done` or `for x {hive mcp f; }`.
    const list = rest.findIndex(({ raw }) => raw === "in");
    // With no `in` before it, any brace after the variable opens a group, also one that is closed in the word, as in `for x {""{a,b}}`.
    const body = rest.findIndex(({ raw }, at) => raw === "do" || groupsOf(raw) > 0 || (at > 0 && (list < 0 || at < list) && raw.startsWith("{")));
    if (body < 0) return null;
    budget -= rest.length; // So that many loops in one another cost no more than the budget.
    return budget < 0 || kindOf(rest.slice(rest[body]!.raw === "do" ? body + 1 : body), from) !== null ? "hidden" : null;
  }
  if (!isHive(name) && !sought.programs.includes(name)) return null;
  if (name === "security") return "security";
  if (name === "gh") return "gh";
  if (isHive(name)) {
    if (sought === FOR_AGENTS && name === "hive" && rest[0]?.text === "test") return "test";
    if (rest[0] !== undefined && sought.onlyHumans.includes(rest[0].text)) return "only humans";
    if (from === "arguments") return null; // As in `time grep hive m*`.
    // A `(` right after it can be a glob that matches a file called `mcp`, as in `hive (mcp)`.
    return program.cut || couldBeOnlyHumans(rest, piece) ? "hidden" : null;
  }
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

/** What `gitReadsOf` said of each command, by whether a command before it may have moved, whether any command came before it, whether its stdin is a file and whether a variable was set for it, so that each is read once. */
const readsSaid = new Map<string, string | null>();

/** What `commandReadsStdin` said of each command, so that each is read once. */
const stdinSaid = new Map<string, boolean>();

/** What `outside` said of each path, by the folder that it is taken from, since asking the disk is slow and a command can name one many times. */
const outsideSaid = new Map<string, boolean>();

/** What `leadsOut` said of each word, in the same way. */
const leadsOutSaid = new Map<string, boolean>();

/** How many characters `isGuarded` and `gitReadsOf` may still be given, and `commandsIn`, `xargsRuns` and `withWords` may still give, for the command that `judge()` is given, which it sets. A command can name commands within commands, as a wrapper of quoted words, which the guard reads again at each level, so no shape of its words could take more of the guard's time than this. Past it, `isGuarded` says yes to all, `gitReadsOf` refuses, and `judge()` refuses the command, and says why. A guard that answers too late can't say why, and before Claude Code v2.1.295 it refuses nothing. */
let budget = Infinity;

/** Whether the command that `judge()` is given, which sets this, has the name of csh or tcsh in it. Only then are braces read as those two read them, since that would take many a regular expression for a guarded program, as `[^{]*}`. As OTHER_SHELLS says, one that runs under another name isn't known. */
let namesCsh = false;

/** Whether that command has the name of a program in it that puts names in the place of a `{}`. Only then is a brace around one read as a list that this could make, since a pattern or a program's text has one too, as in `{return{}}`. */
let fillsMarks = false;

/** Whether that command has the name of zsh's option BRACE_CCL in it, which zsh takes in either case and with any `_`. With it, a brace with no `,` in it gives a word for each of its characters, also one around another. */
let namesCcl = false;

/** What `judge()` lets the guard read again of a command of this length: a few times the command itself, and enough for every command that an agent writes. */
const budgetFor = (length: number) => 1_000_000 + 20 * length;

/** Why a command that spent the budget is refused. */
const TOO_MANY = "This command names too many commands within others for hive to read in time. Write it plainly, with fewer wrappers and quoted commands.";

/** What READS holds for a command of git. */
type Reads = { long: [name: string, value: boolean][]; short: string; bare?: string; next: string; attached: string; longValues: string[]; unsplit?: string[]; paths?: { long: string[]; short: string }; exact?: string[]; ends?: boolean };

/** What READS holds for `blame`, and for `annotate`, which is another name for it. */
const BLAME: Reads = { long: [], short: "", next: "", attached: "L", longValues: [], paths: { long: ["contents", "ignore-revs-file"], short: "S" }, exact: ["ignore-rev"] };

/**
 * The options of git that the guard refuses, by the commands that take them:
 * those that read a file's content, and the one of `commit` that skips the
 * repo's commit hooks. They are the long ones, each with whether it takes a
 * value, which may only be `-` for stdin, the short ones that take such a
 * value, and in `bare` the short ones that take none. Beside them, the options
 * that take a value that isn't a file, so that it isn't taken for an option or
 * a path: the short ones that take the rest of their word or else the next
 * word, the short ones that take only the rest of their word, as in `-Skey`,
 * and the long ones that take the next word when they have no `=`. `unsplit` are
 * those of the long ones whose next word is refused when the shell could make
 * several words of it, or none, as of `$X` or `x*`. A long option that isn't
 * here could take the next word too, so for the commands with neither `paths`
 * nor a place in WRITES, a value that is passed over after one is also read as
 * an option that reads a file. `paths` are the options whose value is a file
 * that git may read when it is in the card's folder. `ends` is whether `--`
 * ends the options for sure. It isn't set for `blame`, which also takes options
 * of `git log`, such as `--since`, that would take the `--` as their value. For
 * the same reason, `-L` of `blame` isn't in `next`, and the word after its
 * `--contents`, `--ignore-revs-file` or `-S` is
 * read as an option too: such an option before it could have taken the `-L`, the
 * `--contents` or the like as its value.
 * `annotate` is another name for `blame`. `ls-files`, `config`, `hash-object`,
 * `interpret-trailers`, `format-patch` and `fmt-merge-msg` are read the same
 * way, so that no option of theirs that isn't here can hide the one after it.
 * `exact` are the options that read no file outside, and whose whole name is
 * the start of one that does, as `--ignore-rev` is of `--ignore-revs-file`: git
 * takes such a name for the option itself.
 *
 * `output`, of the commands in WRITES, writes a file rather than reads one. It
 * has no value here, so that not even `-` is let through, which git takes as
 * the name of a file. Those commands name no options that take the next word:
 * one skipped wrongly, as the `-S` of `--author -S`, would let an `--output`, an
 * `-O` or a path through. Those that do are among the ones that take only the
 * rest of their word, so that an `O` in it isn't taken for `-O`. `-O` itself
 * isn't here, since its file may be one in the card's folder.
 */
const READS: Record<string, Reads> = {
  add: { long: [["pathspec-from-file", true]], short: "", next: "", attached: "", longValues: [] },
  checkout: { long: [["pathspec-from-file", true]], short: "", next: "bB", attached: "", longValues: ["orphan", "conflict"], unsplit: ["orphan", "conflict"] },
  restore: { long: [["pathspec-from-file", true]], short: "", next: "s", attached: "", longValues: ["source", "orphan", "conflict"], unsplit: ["orphan", "conflict"] },
  rm: { long: [["pathspec-from-file", true]], short: "", next: "", attached: "", longValues: [] },
  commit: {
    long: [
      ["pathspec-from-file", true],
      ["file", true],
      ["template", true],
      ["no-verify", false],
    ],
    short: "Ft",
    bare: "n",
    next: "mcCU",
    attached: "Su",
    longValues: ["message", "author", "date", "reuse-message", "reedit-message", "fixup", "squash", "trailer", "cleanup"],
  },
  merge: { long: [["file", true]], short: "F", next: "sXm", attached: "S", longValues: ["message", "strategy", "strategy-option", "into-name", "cleanup"], unsplit: ["into-name", "cleanup"] },
  blame: BLAME,
  annotate: BLAME,
  grep: { long: [["no-index", false]], short: "", next: "eABCm", attached: "O", longValues: [], paths: { long: [], short: "f" }, ends: true },
  "ls-files": { long: [], short: "", next: "", attached: "x", longValues: [], paths: { long: ["exclude-from", "exclude-per-directory"], short: "X" }, exact: ["exclude"] },
  config: { long: [], short: "", next: "", attached: "", longValues: [], paths: { long: ["file"], short: "f" } },
  "hash-object": { long: [["stdin-paths", false]], short: "", next: "", attached: "t", longValues: [], paths: { long: [], short: "" }, exact: ["stdin"] },
  "interpret-trailers": { long: [], short: "", next: "", attached: "", longValues: [], paths: { long: [], short: "" } },
  "format-patch": { long: [], short: "", next: "", attached: "", longValues: [], paths: { long: ["signature-file"], short: "" }, exact: ["signature"] },
  "fmt-merge-msg": { long: [], short: "", next: "", attached: "m", longValues: [], paths: { long: ["file"], short: "F" } },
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

/** The commands of git, beside those with `paths` in READS and those in WRITES, that are refused with an unquoted `(` after one of their words. zsh reads a glob there, of which it could make an option, as of `(+m|-F)`, and the words from the `(` on aren't seen as git's here. That goes for `add` and `rm` too, but they aren't in the list, so `git add --chmod (+x|--pathspec-from-file) ../outside.txt` and `git rm gone(N) --pathspec-from-file=../outside.txt` aren't refused. */
const NO_BRACKET_IN = ["checkout", "restore", "commit", "merge"];

/** The commands of git with `paths` in READS that take a `-` as the name of a file, and not as stdin, and the options of other commands that do, each after its command. */
const DASH_IS_A_FILE = new Set(["ls-files", "hash-object", "interpret-trailers", "format-patch", "blame ignore-revs-file", "blame S", "annotate ignore-revs-file", "annotate S"]);

/** The commands of git with `paths` in READS that take such a file from the top of the worktree, wherever they run, or can, by the option and the version of git. */
const FROM_TOP = new Set(["ls-files", "interpret-trailers", "blame", "annotate", "grep"]);

/** What a newer git takes before the path of some options, such as `--signature-file` of `format-patch`, and not as a part of the path. An older one takes it as a part of it. */
const OPTIONAL = ":(optional)";

/** git's options before its command that point it at other folders or settings, or at other programs: each refused as a word of its own, with `=`, or attached. */
const ELSEWHERE = ["-C", "-c", "--git-dir", "--work-tree", "--config-env", "--exec-path"];

/** Those of git's options before its command that take the next word as their value. */
const TAKES_NEXT = ["--namespace", "--super-prefix", "--attr-source", "--shallow-file"];

/** Programs that run a command with words that they take from stdin or from files, which the guard can't see. */
const WORDS_FROM_ELSEWHERE = new Set(["xargs", "parallel", "find"]);

const NO_FILE = "git reads no message from a file here: give it with `-m 'a message'`, or on stdin, as in `-F - <<'EOF'`";
/** What the refusal of an option that reads a file also says for the commands that take a message, since one that starts as such an option does is refused as the option is after a long option that isn't in READS. */
const DASHED_MESSAGE = "Put a message that itself starts with a `-` right after its option, as in `git commit --amend --message='-F is gone'`";
const NO_STDIN_FILE = "git takes no stdin from a file: give it as a heredoc, as in `-F - <<'EOF'`.";
const NO_BRACES = "Write each word out, with no braces for the shell to expand, as in `git add src/a.ts src/b.ts`";
const NO_PATHSPEC_FILE = "git reads no paths from a file here: name them as words, as in `git restore src/a.ts`, or give them on stdin, as in `--pathspec-from-file=- <<'EOF'`";
const NO_SKIPPED_HOOKS = "Commit without `--no-verify` or `-n`, so that the repo's commit hooks run, and fix what a hook names";
const IN_WORKTREE = "git diff compares only what is in the card's folder: name paths inside it, as in `git diff HEAD~1 -- src`";
const ALONE = "Run that git on its own, with no other command before it, which could move to another folder or put a link in the file's place";
const GREP_IN_WORKTREE = "git grep searches only the card's worktree here: search it with plain `git grep`, without `--no-index`, or other files with `grep -r`";
const NO_WAY_OUT = "git blame and git grep read only what is in the card's folder here, and a link leads this path out of it, or hive can't tell where it leads: name a path inside the folder, as in `git blame src/a.ts` or `git grep foo -- src`, and give a pattern of `git grep` with `-e`, as in `git grep -e src/a.ts`";
const FILE_IN_WORKTREE = `git reads only a file in the card's folder here: name one inside it, with no \`../\`, as in \`git grep -f patterns.txt\`, or give it on stdin, as in \`git grep -f - <<'EOF'\`. ${ALONE}, unless the file is on stdin`;
const NO_STDIN_PATHS = "hive can't see the paths that `--stdin-paths` takes: name them as words, as in `git hash-object src/a.ts`";
const SPELLED_OUT = "Write each option of git out, with no variable, substitution or glob in its name or alone as its value, since the shell could make other words of it, such as another option or command. Put a value with one in quotes and right after its option, with a `=` between them for a long option, as in `git commit -m\"$MESSAGE\"`, `git commit --message=\"$MESSAGE\"`, `git grep -e\"$WORD\"` or `git blame -L\"$FROM,$TO\"`, and start a path with `./`, as in `./\"$FILE\"`. Give no list, such as `\"$@\"` or `\"${LIST[@]}\"`, in quotes either, since the shell can make several words of it there too";
const ONE_WORD = "Put the value of this git's `--into-name`, `--cleanup`, `--orphan` or `--conflict` in quotes, as in `git merge --into-name \"$NAME\"`, since the shell could make several words of it, or none, for a variable, a substitution or one of `*?[{}~^#` outside quotes. Give no list, such as `\"$@\"`, in quotes either";
const NO_OUTPUT = "git writes its output to no file here: leave out `--output`, and read what git prints";
const ORDER_IN_WORKTREE = `git reads a file for the order of a diff only in the card's folder: give \`-O\` a relative path inside it, as in \`git diff -Oorder.txt\`. ${ALONE}`;
const WRITTEN_OUT = "Write each word out where git could take it as an option: a path with a folder or a name first, as in `./*.ts` or `src/*.ts`, a commit by its name or hash, and an option by its full name, with no variable or substitution in its place";
const NO_BRACKET = "Write each word of this git out, with no `(` right after one, since zsh reads a glob there, and can run a command for it or make other words of it, such as an option or git's command. Put a `(` that is only text in quotes";
const HASHED = `git hash-object reads only a file in the card's folder here: name each one as it is, as in \`git hash-object src/a.ts\`, with no variable, substitution, wildcard or braces in it, in quotes too, or give its text on stdin, as in \`git hash-object --stdin <<'EOF'\`. ${ALONE}, unless the text is on stdin. Put the value of an option right after it, in quotes, as in \`git hash-object --path="$FILE" src/a.ts\``;
const TRAILERS = `git interpret-trailers reads only a file in the card's folder here: name each one as it is, from the top of that folder, as in \`git interpret-trailers message.txt\`, with no variable, substitution, wildcard or braces in it, in quotes too, or give the message on stdin, as in \`git interpret-trailers --parse <<'EOF'\`. ${ALONE}, unless the message is on stdin. Put the value of an option right after it, as in \`git interpret-trailers --trailer='Acked-by: x' message.txt\`, since a value that is a word of its own is taken for a file`;
const SIGNED = `git format-patch reads its signature only from a file in the card's folder here: name one inside it, as in \`git format-patch --stdout --signature-file=signature.txt -1\`, with no variable, substitution, wildcard or braces in its name, in quotes too. ${ALONE}, unless it names no such file. Name a commit by its name or hash, and put the value of an option right after it, in quotes, as in \`-o"$DIR"\``;
const MERGED = `git fmt-merge-msg reads only a file in the card's folder here: name one inside it, as in \`git fmt-merge-msg -F merges.txt\`, with no variable, substitution, wildcard or braces in its name, in quotes too, or give it on stdin, as in \`git fmt-merge-msg -F - <<'EOF'\`. ${ALONE}, unless the file is on stdin. Put the value of an option right after it, in quotes, as in \`-m"$MESSAGE"\``;
const NO_SHALLOW_FILE = "Leave out `--shallow-file`, as in `git log -5`: git reads the file that it names, which may only be one in the card's folder here, by a relative path that stays inside it from the top of that folder too, and with no other command before that git";
/** What to do in place of FILE_IN_WORKTREE, and of SPELLED_OUT and WRITTEN_OUT, for the commands that wouldn't take what those advise. */
const ADVICE: Record<string, { file?: string; word?: string }> = {
  "ls-files": {
    file: `git ls-files reads only a file in the card's folder here: name one inside it, as in \`git ls-files -o -X patterns.txt\`, with no variable, substitution, wildcard or braces in its name, in quotes too, or give each pattern by itself, as in \`git ls-files -o -x'*.log'\`. Give \`--exclude-per-directory\` only a plain name, with no \`/\` in it, as in \`git ls-files -o --exclude-per-directory=.gitignore\`. ${ALONE}, unless it names no file`,
  },
  config: {
    word: "Write each option of git config out, and start each other word with a plain letter, in quotes where it has a variable, a substitution or a wildcard, as in `git config --get user.\"$KEY\"`, since the shell could make an option of it. Put the value of an option right after it, as in `--default=\"$VALUE\"`. A list, such as `\"$@\"`, isn't taken in quotes either",
  },
  "hash-object": { file: HASHED, word: HASHED },
  "interpret-trailers": { file: TRAILERS, word: TRAILERS },
  "format-patch": { file: SIGNED, word: SIGNED },
  "fmt-merge-msg": { file: MERGED, word: MERGED },
};
const PLAIN_GIT = "Run git in the card's own folder, as plain `git <command>`, with no `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env` or `--exec-path`, and no variable set before it";
const UNSTEERED = "Set no variable that steers git before it in the command: not `HOME`, `XDG_CONFIG_HOME` or one whose name starts with `GIT_`. Run git in a command of its own, with none of them set";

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
  if (word.text.startsWith("/") || word.text.startsWith("~") || word.text.startsWith(OPTIONAL)) return true;
  if (EQUALS.test(word.raw)) return true; // zsh makes `=hive` into the path of the program `hive`. In quotes it is a file's name.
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

/** Whether the shell makes something else of a word. `expands` doesn't tell, since it is also set for a `~` or a `{` that the shell leaves as it is, as in `notes.txt~`. */
const isMadeUp = (word: Word) => word.fills || word.globs || word.braces || word.raw.startsWith("~") || EQUALS.test(word.raw);

/**
 * Whether a plain word of `git blame` or `git grep`, taken as a path, is one in
 * the card's folder that a link leads out of it, or could. Unlike `outside`, it
 * lets through a word that the shell makes up, and a path that isn't in the
 * folder by its name: git refuses that one itself, or it is a pattern, as in
 * `git grep /api/foo`.
 */
function leadsOut(word: Word, place: Place, cwd: string): boolean {
  if (word.text === "-" || isMadeUp(word)) return false;
  const key = `${cwd}\0${word.text}`;
  let said = leadsOutSaid.get(key);
  if (said === undefined) {
    try {
      const inFolder = pathInFolder(path.resolve(realpathSync.native(cwd), word.text), place.folder);
      if (inFolder === null) said = false;
      else {
        const root = realpathSync(place.folder);
        const real = realPath(root, inFolder);
        said = real === null || (real !== root && !real.startsWith(`${root}${path.sep}`));
      }
    } catch (error) {
      said = (error as NodeJS.ErrnoException).code !== "ENAMETOOLONG"; // git can't open a file with such a name either.
    }
    leadsOutSaid.set(key, said);
  }
  return said;
}

/** What is left of a full path after the first of its leading parts that is the folder itself, also by a link or in other capitals, as git finds it. Null when none is. */
function pathInFolder(full: string, folder: string): string | null {
  const real = realpathSync.native(folder);
  const parts = full.split(path.sep);
  for (let count = 1; count <= parts.length; count++) {
    try {
      if (realpathSync.native(parts.slice(0, count).join(path.sep) || path.sep) === real) return parts.slice(count).join(path.sep);
    } catch {
      return null; // Nor can any longer part be the folder.
    }
  }
  return null;
}

/** git's commands whose only option in READS writes a file. Their `-O` reads one, but only an option can hold it, and `gitReadsIn` refuses a brace expansion in one. */
const WRITES_ONLY = new Set(["log", "show"]);

/** Whether git, whose words start at `from`, has a brace expansion that could make an option that reads a file or skips the repo's commit hooks: in any word of a command that READS has such an option for, or else up to git's command, where it could make another word the command. `last` is where the last word with one is. A brace can make `--output` or `-O` only in a word that starts with one, or in an option, by its name or among its letters, which `gitReadsIn` refuses for `log` and `show`. */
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
  if (words.some((word, at) => nameOf(word) === "git" && bracesFrom(words, at + 1, last))) return true;
  const program = words.findIndex((word) => TAKES_TEXT.has(nameOf(word).toLowerCase())); // A Mac's disk usually ignores case.
  return program >= 0 && last >= program && words.some((word) => /git/i.test(word.raw.replace(/\\\n|['"\\]/g, "")));
}

/** Whether the word after an option, which is the option's value, has a glob that the shell could make several words of, with an option among them. A glob makes options only of names that start with a `-`, which the glob, a variable or a quote with `$` at its start could be too. */
const globsOptions = (value: Word | undefined) => value !== undefined && value.globs && /^[-*?[$`]/.test(value.text);

/** Why a git command, in its words after `git`, could read a file outside the card's folder, write what it prints to a file or skip the repo's commit hooks, or null when nothing in it, as it is written, does any of these. What a variable or a substitution puts later in a word isn't seen. `moved` and `preceded` are as `gitReads` has them, and `fed` is whether its stdin is a file. */
function gitReadsIn(rest: Word[], place: Place, cwd: string, moved: boolean, preceded: boolean, fed: boolean): string | null {
  if (fed) return NO_STDIN_FILE;
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) {
    const text = rest[at]!.text;
    if (ELSEWHERE.some((option) => text.startsWith(option))) return `${PLAIN_GIT}.`;
    const takesNext = TAKES_NEXT.includes(text);
    // git takes this file from the top of the worktree, wherever it runs, so it is judged from both.
    const shallow = text === "--shallow-file" ? rest[at + 1] : undefined;
    if (shallow !== undefined && (moved || preceded || outside(shallow, place, cwd) || outside(shallow, place, place.folder))) return `${NO_SHALLOW_FILE}.`;
    if (takesNext && rest[at + 1]?.globs) return `${SPELLED_OUT}.`; // Whatever the command is and the glob starts with, since git's command could be among the words that the shell makes of it, as of `commi*` with files named `commi` and `commit`.
    at += takesNext ? 2 : 1;
  }
  const sub = rest[at];
  const reads = sub === undefined || sub.expands ? undefined : READS[sub.text];
  // Before the loop below, which passes over values. With `ends`, a brace expansion counts only before the `--`, which that loop finds.
  if (reads?.ends ? rest.slice(0, at).some((word) => word.braces) : bracesFrom(rest, 0, rest.findLastIndex((word) => word.braces))) return `${NO_BRACES}.`;
  if (sub === undefined) return rest.some((word) => word.cut) ? `${NO_BRACKET}.` : null; // Whatever the command is, which comes after the brackets or out of them.
  if (sub.expands) return couldBe(sub.raw, Object.keys(READS)) ? `${PLAIN_GIT}, with its command by its plain name.` : null;
  if (reads === undefined) return null;
  // The words after the brackets are git's too, and would be taken for another command's.
  if ((reads.paths !== undefined || WRITES.includes(sub.text) || NO_BRACKET_IN.includes(sub.text)) && rest.some((word) => word.cut)) return `${NO_BRACKET}.`;
  const why = (long: string) => {
    if (long === "pathspec-from-file") return sub.text === "commit" ? `${NO_PATHSPEC_FILE}. ${DASHED_MESSAGE}.` : `${NO_PATHSPEC_FILE}.`;
    if (long === "no-index") return sub.text === "grep" ? `${GREP_IN_WORKTREE}.` : `${IN_WORKTREE}, without \`--no-index\`.`;
    if (long === "output") return `${NO_OUTPUT}.`;
    if (long === "stdin-paths") return `${NO_STDIN_PATHS}.`;
    if (long === "no-verify") return `${NO_SKIPPED_HOOKS}.`;
    return `${NO_FILE}. ${DASHED_MESSAGE}.`;
  };
  const args = rest.slice(at + 1);
  /** Whether the value of an option in `paths`, or a path of `hash-object` or `interpret-trailers`, is a file that git may not read. Without a value, git itself refuses the option. A file of a command in FROM_TOP, and a `-`, which git can look for at the top of the worktree where it takes any other file from the folder that it runs in, are judged from both. `ls-files` looks for that of `--exclude-per-directory` in each folder that it goes through, where a folder in the path could be a link, so that one may only be a plain name. */
  const barred = (value: Word | undefined, option?: string) =>
    value !== undefined &&
    (value.text !== "-" || DASH_IS_A_FILE.has(sub.text) || DASH_IS_A_FILE.has(`${sub.text} ${option}`)) &&
    (moved ||
      preceded ||
      outside(value, place, cwd) ||
      ((FROM_TOP.has(sub.text) || value.text === "-") && outside(value, place, place.folder)) ||
      (option === "exclude-per-directory" && value.text.includes("/")));
  /** Whether the shell could change this part of a word, which is an option's name. */
  const changes = (word: Word, part: string) => word.expands && /[*?[$`]/.test(part);
  const { file: badFile = FILE_IN_WORKTREE, word: badWord } = ADVICE[sub.text] ?? {};
  const barsLinks = !moved && (reads === BLAME || sub.text === "grep"); // After a `cd`, the folder that a path is taken from isn't known.
  /** What a word that the loop below passes over is when git reads it as an option after all: the long name of the one that reads a file, if it is one, and whether the word after it is in doubt in turn. */
  const passedOver = (at: number): { file?: string; doubt: boolean } => {
    const text = args[at]?.text ?? "";
    const next = args[at + 1]?.text;
    if (text.startsWith("--") && text.length > 2) {
      const eq = text.indexOf("=");
      const name = eq < 0 ? text.slice(2) : text.slice(2, eq);
      const file = reads.long.find(([long, value]) => value && long.startsWith(name));
      if (file !== undefined) return (eq < 0 ? next : text.slice(eq + 1)) === "-" ? { doubt: false } : { file: file[0], doubt: false };
      return { doubt: eq < 0 && !reads.long.some(([long]) => long.startsWith(name)) };
    }
    if (!/^-[^-]/.test(text)) return { doubt: false };
    for (let j = 1; j < text.length; j++) {
      const letter = text[j]!;
      if (!/[a-zA-Z0-9]/.test(letter)) break; // No option of git, so the word is text, as `- Fix foo` is.
      const attached = text.slice(j + 1);
      if (reads.short.includes(letter)) return (attached || next) === "-" ? { doubt: false } : { file: letter === "t" ? "template" : "file", doubt: false };
      if (reads.next.includes(letter)) return { doubt: attached === "" };
      if (reads.attached.includes(letter)) break;
    }
    return { doubt: false };
  };
  let i = 0;
  let doubt = false; // Whether the next word could be the value of the option before it, a long one that isn't known here. If that word takes the next one, the one that it takes could be an option.
  let dashed = false; // Whether a `--` or an `--end-of-options` came before, after which any word can be a path, another `--` too.
  let ended = args.length; // Where the first `--end-of-options` is.
  for (; i < args.length; i++) {
    const { text, expands, splits, braces } = args[i]!;
    const inDoubt = doubt;
    doubt = false;
    if (text === "--" && reads.ends) break;
    if (reads.paths !== undefined && splits) return `${badWord ?? SPELLED_OUT}.`;
    // A word that the shell could make into an option, as a glob that a file named `-F…` matches.
    if (reads.paths !== undefined && expands && /^[$`]/.test(text)) return `${badWord ?? SPELLED_OUT}.`;
    if (expands && /^[*?[{$`<>]/.test(text)) return `${badWord ?? WRITTEN_OUT}.`;
    // An option whose name the shell makes up, which could be `--output`, as `--out{put,}=x` is.
    if (WRITES.includes(sub.text) && expands && /^-(-[^=]*)?[*?[{$`]/.test(text)) return `${WRITTEN_OUT}.`;
    // A word that can be a path. After a `--`, one that starts with a `-` is still read as an option below too, so that `--output=x` is refused there without the guard having to tell whether that `--` ends git's options.
    if (dashed || text === "-" || !text.startsWith("-")) {
      // Each path of `hash-object` and `interpret-trailers`, which read it whatever it is.
      if ((sub.text === "hash-object" || sub.text === "interpret-trailers") && barred(args[i])) return `${badFile}.`;
      if (sub.text === "diff") {
        if (moved) return `${IN_WORKTREE}, from the card's folder, with no \`cd\` before it in the command.`;
        if (outside(args[i]!, place, cwd)) return `${IN_WORKTREE}.`;
      }
      if (barsLinks && leadsOut(args[i]!, place, cwd)) return `${NO_WAY_OUT}.`;
    }
    if (text === "--" || text === "--end-of-options") dashed = true;
    if (text === "--end-of-options") ended = Math.min(ended, i);
    if (text.startsWith("--") && text.length > 2) {
      const eq = text.indexOf("=");
      const name = eq < 0 ? text.slice(2) : text.slice(2, eq);
      if (changes(args[i]!, name)) return `${badWord ?? SPELLED_OUT}.`;
      if (reads.exact?.includes(name)) continue;
      const file = reads.paths?.long.find((long) => long.startsWith(name));
      if (file !== undefined) {
        // The next word isn't skipped, since it is an option when this one is the value of the option before it.
        if (barred(eq < 0 ? args[i + 1] : { ...args[i]!, text: text.slice(eq + 1) }, file)) return `${badFile}.`;
        continue;
      }
      const option = reads.long.find(([long]) => long.startsWith(name));
      if (option === undefined) {
        if (eq < 0 && reads.longValues.some((long) => long.startsWith(name))) {
          const value = args[++i]; // The next word, as for a short option below.
          if (value !== undefined && (value.splits || value.patterned) && reads.unsplit?.some((long) => long.startsWith(name))) return `${ONE_WORD}.`;
          if (globsOptions(value)) return `${SPELLED_OUT}.`;
          if (inDoubt) {
            const passed = passedOver(i);
            if (passed.file !== undefined) return why(passed.file);
            doubt = passed.doubt;
          }
        } else doubt = eq < 0 && reads.paths === undefined && !WRITES.includes(sub.text);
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
        if (reads.bare?.includes(letter)) return why("no-verify");
        // Right after the `-` it could become any option, and later in the word only a short one.
        if (changes(args[i]!, letter) && (j === 1 || reads.short !== "" || reads.paths?.short)) return `${badWord ?? SPELLED_OUT}.`;
        if (reads.paths?.short.includes(letter)) {
          const attached = j < text.length - 1;
          if (barred(attached ? { ...args[i]!, text: text.slice(j + 1) } : args[i + 1], letter)) return `${badFile}.`;
          if (!attached && reads.ends) i++; // Without `ends`, this option could be the value of the one before it, and the next word an option.
          break;
        }
        if (letter === "O" && WRITES.includes(sub.text)) {
          // Its file is the rest of the word, or else the next word, which is still read as any other: this `-O` could be the value of the option before it.
          const file = j === text.length - 1 ? args[i + 1] : { ...args[i]!, text: text.slice(j + 1) };
          if (moved || preceded || (file !== undefined && outside(file, place, cwd))) return `${ORDER_IN_WORKTREE}.`;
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
          if (globsOptions(value) || (reads.paths !== undefined && value?.splits)) return `${SPELLED_OUT}.`;
          if (inDoubt) {
            const passed = passedOver(i);
            if (passed.file !== undefined) return why(passed.file);
            doubt = passed.doubt;
          }
          break;
        }
        if (reads.attached.includes(letter)) break;
      }
    }
  }
  // The words after an `--end-of-options`, where the loop took one for an option's value that git takes for a path, as in `git grep --end-of-options -e a.ts`, and the paths of `git grep` after its `--`, where the loop stopped.
  if (barsLinks && [...args.slice(ended + 1, i), ...args.slice(i + 1)].some((word) => leadsOut(word, place, cwd))) return `${NO_WAY_OUT}.`;
  // The words up to the `--` that ends the options, with the values that the loop passed over: one could become more words, with an option among them.
  return reads.ends && args.slice(0, i).some((word) => word.braces) ? `${NO_BRACES}.` : null;
}

/** The commands of more than one word that are attached to an option of a program in RUNS_ANOTHER, as in `script -c'git …'`. An option after another program's name, as in `env git log -S'a b'`, is that one's. */
function attachedIn(run: Word[]): string[] {
  const found: string[] = [];
  let own = true;
  let attaches = false; // Whether a program in ATTACHES was named, whose options can come after the value of another, as in `script -O log -c'…'`.
  for (const word of run) {
    const { text } = word;
    if (!text.startsWith("-")) {
      const name = nameOf(word);
      own = RUNS_ANOTHER.has(name);
      if (own || GUARDED.includes(name)) attaches = ATTACHES.has(name);
      continue;
    }
    const option = attaches ? /^-(?:-[\w-]+=|[a-zA-Z]*?c)([\s\S]+)$/ : own ? /^-(?:-[\w-]+=|\w)([\s\S]+)$/ : null;
    const value = option?.exec(text)?.[1];
    if (value !== undefined && /\s/.test(value)) found.push(value);
  }
  return found;
}

/**
 * The commands that the words of a program in RUNS_ANOTHER could run, from those
 * after its name: those that start at a word that could start one, so that the one after
 * its own options and their values is among them, as in `timeout 10 git …` or
 * `env -i git …`, and each word alone, as for `sh -c '…'`. A word could start
 * one when it names a program that the guard has a word on, when the shell
 * would read it again as more than a plain word, when it sets a variable for
 * the command after it, as `GIT_DIR=…` does for git, quoted or not, since the
 * suffix is joined from the words' texts and so read again unquoted, or when it names a
 * program that the guard reads on its own account, one that gives git words
 * from elsewhere, one that moves to another folder or one of the shells that
 * may be given no redirection. A suffix with quotes in it is given as it is
 * written too, since most of these programs pass their words on as they are,
 * where a quoted `>`, `;` or `#` is only text, and only some, such as `eval`,
 * read them again. With its quotes off, a quoted `'` would also hide the words
 * after it. A plain word of any other name starts nothing that a later word
 * doesn't, so it is passed over: taking each word as a start would make the
 * work grow with the square of the words at each wrapper. Those of `attachedIn`
 * are among them too. Each is made only as it is read, so that once the guard
 * has spent its budget on the command, no more are made. `at` is where among
 * `run` it starts, but for those of `attachedIn`, and `plain` whether it is a
 * suffix whose first word is a plain one.
 */
function* runBy(run: Word[]): Generator<{ text: string } & ({ at: number; plain: boolean } | { at?: undefined; plain: false })> {
  for (const text of attachedIn(run)) yield { text, plain: false };
  const words = run.slice(1);
  const texts = words.map((word) => word.text);
  for (let at = 0; at < texts.length; at++) {
    const text = texts[at]!;
    const name = path.basename(text.replace(/^=/, "")); // Quoted or not, since it is read again unquoted.
    const plain = /^[\w@%+=:,./-]+$/.test(text);
    if (GUARDED.includes(name) || !plain || isAssignment(words[at]!) || SETS.test(text) || WORDS_FROM_ELSEWHERE.has(name) || MOVES.has(name) || isOtherShell(name)) {
      const joined = texts.slice(at).join(" ");
      yield { text: joined, at: at + 1, plain };
      const written = words.slice(at).map((word) => word.raw).join(" ");
      if (written !== joined) yield { text: written, at: at + 1, plain };
    }
  }
  for (const [at, text] of texts.entries()) yield { text, at: at + 1, plain: false };
}

/**
 * The words with the value of each `-S` or `--split-string` of `env` in its
 * place, split into words, whether the value is attached to the option or the
 * next word. `env` splits it by rules of its own, where a `;` is a plain
 * character and `\_` a space, so only a value that it splits as the shell does
 * is split here. Any other becomes a word that can't be read and names git, so
 * that it is refused.
 */
function withSplit(words: Word[]): Word[] {
  const left = words.toReversed(); // The next word is the last here, since taking the first of a long array moves all the others, and the work would grow with the square of the words.
  const out: Word[] = [];
  let env = false; // Whether the next word is one that env reads itself.
  while (left.length > 0) {
    const word = left.pop()!;
    const { text } = word;
    if (!env || !text.startsWith("-")) {
      out.push(word);
      if (!env || !SETS.test(text)) env = nameOf(word) === "env";
      continue;
    }
    const split = /^-[iv0]*S([\s\S]*)$/.exec(text) ?? /^--s[a-z-]*(?:=([\s\S]*))?$/.exec(text);
    if (split === null) {
      out.push(word);
      if (/^(-[iv0]*[uCPa]|--[uca][a-z0-9]*)$/.test(text) && left.length > 0) out.push(left.pop()!); // Its value.
      continue;
    }
    const value = split[1] || left.pop()?.text;
    if (value === undefined) break;
    let tokens: Token[] = [];
    let plain = !/[\\$`#]/.test(value);
    try {
      if (plain) tokens = lex(value, READERS[0]!);
    } catch {
      plain = false;
    }
    if (plain && tokens.every((token) => token.kind === "word")) for (const token of tokens.toReversed()) left.push(token);
    else out.push({ ...word, text: "' git" }); // The quote that isn't closed makes it unreadable.
  }
  return out;
}

/**
 * Where git is the program that is run, among the words of a command whose
 * first is a program in RUNS_ANOTHER. runBy gives a command as text without its
 * quotes, which a program that hands its words on as they are, such as `env`,
 * doesn't read again. In that text, a message with a `;`, a `(` or a `#`, or an
 * empty one, hides the options after it. So git is judged from its words
 * themselves too, once every text of runBy has been, since those spend the
 * budget, which bounds this work as well. A `git` after another program, as in
 * `if grep git …`, is only a word that it is given. Where the guard can't tell,
 * as after a program that isn't in TAKES_VALUE, each `git` counts.
 */
const gitsIn = (words: Word[]) => programsIn(words, (name) => name === "git");

/** The words of the shell that can follow the end of a condition with nothing between them in zsh, as in `if { … } then`. */
const AFTER_CONDITION = new Set(["then", "do", "else", "elif", "{"]);

/** Where a program that `wanted` takes is the one that is run, among the words of a command. One that `command -v` only looks up isn't, nor is a name that `find` looks for. With `sure`, one where the guard can't tell isn't among them: after a program that isn't in TAKES_VALUE, or where it may be the value of a long option, as in `env --chdir bash`, or the count of a `repeat`, which can be a variable's name, as in `repeat sh`. */
function programsIn(words: Word[], wanted: (name: string) => boolean, sure = false): number[] {
  const found: number[] = [];
  let program = "";
  let finding = false; // Whether these are words that `find -exec` runs, after which more of its own can come.
  let takes: string | undefined = "";
  let skip = 0; // How many words that aren't options the program takes before the command.
  let maybe = false; // Whether the word may be the value of a long option before it.
  const enter = (name: string) => {
    program = name;
    takes = TAKES_VALUE[name];
    skip = name === "timeout" || name === "gtimeout" || name === "repeat" ? 1 : 0;
    maybe = false;
  };
  let at = 0;
  /** Goes past the arguments of the program at `at`, to where another command could start, also after a word whose `}` ends a group, as in `if { ls x} git log`. */
  const pass = () => {
    if (finding) return enter("find");
    while (!words[at]!.closes && ++at < words.length && !AFTER_CONDITION.has(words[at]!.raw));
    enter("then");
  };
  for (; at < words.length; at++) {
    const { text } = words[at]!;
    const sets = SETS.test(text) || (program === "env" && /^[^=]+=/.test(text));
    const name = sets ? "" : nameOf(words[at]!); // One that sets a variable can end as a program's name does, as `SHELL=/bin/zsh`.
    if (finding && (text === ";" || text === "+")) enter("find");
    else if (program === "find") {
      if (!/^-(exec|ok)(dir)?$/.test(text)) continue;
      enter("");
      takes = "";
      finding = true;
    } else if (takes === undefined) {
      if (wanted(name) && !sure) found.push(at);
    } else if (text.startsWith("-") || (program === "nice" && /^\+\d/.test(text))) { // csh's own `nice` takes a `+5`.
      if (program === "command" && /^-\w*[vV]/.test(text)) {
        pass();
        continue;
      }
      maybe = /^--[^=]+$/.test(text);
      const letter = text.startsWith("--") ? -1 : [...text].findIndex((char) => takes!.includes(char));
      if (letter > 0 && letter === text.length - 1) at++; // Its value is the next word.
    } else if (wanted(name)) {
      if (!sure || !(maybe || (program === "repeat" && skip > 0))) found.push(at);
      if (maybe) maybe = false;
      else pass();
    } else if (runsAnother(name)) enter(name);
    else if (sets || text.startsWith("$") || (program === "env" && text.includes("="))) continue;
    else if (maybe) maybe = false;
    else if (skip > 0) skip--;
    else pass();
  }
  return found;
}

/** Programs that take each of their words for an option, a pattern or a file, and run none of them. */
const RUNS_NONE = new Set(["grep", "egrep", "fgrep", "ls", "cat", "head", "tail", "wc", "cp", "mv", "rm", "mkdir", "touch"]);

/** The usual programs that run the words after their own options as a command, and that `programsIn` doesn't follow. */
const RUNS_THE_REST = new Set(["arch", "busybox", "chroot", "flock", "ionice", "setsid", "strace", "taskset", "unbuffer"]);

/** Whether the program is one of those, or one that `programsIn` follows only by its usual name: here in capitals, which a Mac takes for the same file, or with the `g` that Homebrew puts before the name of a GNU one, as in `gnice`. */
function runsTheRest(name: string): boolean {
  const lower = name.toLowerCase();
  return RUNS_THE_REST.has(lower) || (!runsAnother(name) && (runsAnother(lower) || runsAnother(lower.replace(/^g/, ""))));
}

/** Where the arguments are, among the words of a command, of the programs at these places in it: all that follow each, up to where `programsIn` could find another command. */
function argumentsOf(words: Word[], programs: number[]): Set<number> {
  const found = new Set<number>();
  for (const program of programs) {
    if (found.has(program)) continue; // Those of this one are among them.
    let at = program;
    while (!words[at]!.closes && ++at < words.length && !AFTER_CONDITION.has(words[at]!.raw) && !/^[;+]$/.test(words[at]!.text)) found.add(at); // A `;` or a `+` ends what `find -exec` runs.
  }
  return found;
}

/** Whether the shell may expand the word to nothing, so that it is no script's name: a variable or a substitution alone, without quotes, or `"$@"`. */
function mayVanish({ raw, quoted, expands }: Word): boolean {
  if (!expands || (quoted && !raw.includes("@"))) return false;
  const text = raw.replaceAll('"', "");
  try {
    for (let i = 0; i < text.length; ) {
      const end = expansionEnd(text, i, false, []);
      const next = end > i ? end : i + (/^\$(\w+|[@*#?$!-])/.exec(text.slice(i))?.[0].length ?? 0);
      if (next === i) return false;
      i = next;
    }
  } catch {
    // What can't be told may be nothing.
  }
  return true;
}

/** Whether the word names a command's own stdin, or what another descriptor has, in any spelling, or could by a glob or a variable, or is what a `<(cat)` gives. A folder of another name, as in `~/dev/x.sh`, isn't `/dev`. A lone `stdin` or `fd/0` is one after `cd /dev`. */
function namesStdin({ text, expands, inner }: Word): boolean {
  const file = path.posix.normalize(text);
  const could = expands && (/^\/(dev|proc|[^/]*[$*?[{][^/]*)\//.test(file) || /\/(stdin|fd\/[^/]*)$/.test(file) || (/(^|\/)dev\/[^/]*[*?[{][^/]*$/.test(file) && couldBe(path.posix.basename(file), ["stdin"])));
  return could || /(^|\/)(dev\/(stdin|fd\/)|proc\/[^/]+\/fd\/)|^(stdin|fd\/\d+)$/.test(file) || inner.some((command) => GIVES_STDIN.test(command));
}

/** Whether the `.` or `source` at this place in the words could run what is on its stdin. Its file can come after a `--`. Behind bash's `-p`, as in `. -p /dev stdin`, the guard doesn't tell which file it is. No other option counts, since the `.` of `xargs find . -path x` can come here too. */
function dotReadsStdin(words: Word[], at: number): boolean {
  const file = words[words[at + 1]?.text === "--" ? at + 2 : at + 1];
  return file !== undefined && (/^-p($|\W)/.test(file.text) || mayVanish(file) || namesStdin(file));
}

/** The command that the shell at `at` is given by `-c`, if any, and whether it takes commands from its stdin, or, with only marks for its command, as the `{}` or `%` of `xargs`, from what fills those in. It does unless it clearly has a script or a command that doesn't, or is only asked its version. An option that isn't known here could take the word after it, so then it does too. */
function shellAt(words: Word[], at: number): { command?: Word | undefined; stdin: boolean } {
  const fish = nameOf(words[at]!) === "fish";
  let command = false;
  let stdin = false;
  let i = at + 1;
  for (; i < words.length; i++) {
    const word = words[i]!;
    const { text } = word;
    if (text === "-" || text === "--") {
      i++;
      break;
    }
    if (!/^[-+]./.test(text) || (command && /\s\S/.test(text))) break; // No option has a space in it, so after `-c` that is the command, as in `zsh -c '- git log'`.
    if (/^--(version|help)$/.test(text)) return { stdin }; // Unless it is the value of an option before it.
    const attached = fish ? /^(?:-[ilnP]*c|--command=)([\s\S]+)$/.exec(text)?.[1] : undefined;
    if (attached !== undefined) return { command: { ...word, text: attached }, stdin: commandReadsStdin(attached) };
    if (text.startsWith("--")) {
      if (VALUE_OPTIONS.has(text)) i++;
      else if (fish && text === "--command") command = true;
      else if (!PLAIN_OPTIONS.has(text)) stdin = true;
      continue;
    }
    if (text.startsWith("-") && text.includes("c")) command = true;
    if (!(fish ? /^-[cilnP]+$/ : /^[-+][abcefhiklmnoprtuvxBCDEHOPT]+$/).test(text)) stdin = true; // As one with an `s`.
    if (/csh$/.test(nameOf(words[at]!)) && /[it]/.test(text)) stdin = true; // With these, csh opens no script.
    const values = text.replace(/[^oO]/g, "").length; // Each takes a value of its own.
    if (words.slice(i + 1, i + 1 + values).some((value) => value.expands || /stdin/i.test(value.text.replaceAll("_", "")))) stdin = true; // The name of `-s`: `stdin` in dash, and `shinstdin` in zsh, which passes over case and each `_`.
    i += values;
  }
  const next = words[i]?.text === ";" ? undefined : words[i]; // The end of what `find -exec` runs.
  if (command) return { command: next, stdin: next === undefined || /^[^\w\s/:]+$/.test(next.text) || next.inner.some((inner) => GIVES_STDIN.test(inner)) || commandReadsStdin(next.text) };
  return { stdin: stdin || next === undefined || mayVanish(next) || namesStdin(next) };
}

/** The long options that take no value: those of `xargs`, which `parallel` has too but for a few, and then those that only `parallel` has. */
const TAKE_NONE = new Set(
  [
    "null no-run-if-empty verbose interactive exit open-tty show-limits",
    "bar bg cat compress csv ctag dry-run dryrun eta fg fifo files gnu group keep-order latest-line line-buffer linebuffer lb link ll nonall onall pipe pipe-part pipepart plain plus progress quote regexp remove-rec-sep resume resume-failed retry-failed rrs semaphore shell-quote shellquote shuf silent skip-first-line spreadstdin tag tee tmux tmuxpane transfer ungroup wait will-cite xapply xargs",
  ].flatMap((list) => list.split(" ").map((option) => `--${option}`)),
);

/** Where the command of an `xargs` or a `parallel` whose words start at `from` could start. A long option that isn't known to take no value could have it in the next word, so both readings count. A short one has it there only when no other that takes one is before it in the word, as in `-0n 4`, and not in `-Eend`. */
function* commandStarts(words: Word[], from: number): Generator<number> {
  const starts = new Set([from]); // Where a word is that could be an option or the command, in no order but never before the one that adds it.
  for (const i of starts) {
    if (i >= words.length) continue;
    const { text } = words[i]!;
    if (text.startsWith("-")) {
      const takesNext = /^-[^-EIJLRSPadnsjNC]*[EIJLRSPadnsjNC]$/.test(text); // The last three are parallel's.
      if (!takesNext || text.length > 2) starts.add(i + 1);
      if (takesNext || (/^--[^=]+$/.test(text) && !TAKE_NONE.has(text))) starts.add(i + 2);
    } else yield i;
  }
}

/**
 * The commands of an `xargs` whose words start at `from`, each as text, that run
 * the words that they are given last as a command, as `env` and `timeout` do, or
 * a shell that has no script or command yet. `find` is among them, which does
 * with an `-exec`. Each spends the budget.
 */
function xargsRuns(words: Word[], from: number): string[] {
  const found: string[] = [];
  for (const i of commandStarts(words, from)) {
    const name = nameOf(words[i]!);
    if (!RUNS_ANOTHER.has(name) || (SHELLS.has(name) && !shellAt(words, i).stdin)) continue;
    const command = [unequaled(words[i]!), ...words.slice(i + 1)].map((word) => word.text).join(" ");
    budget -= command.length;
    if (budget < 0) break; // judge() refuses the command then.
    found.push(command);
  }
  return found;
}

/** A `find` that runs a command, in a text that starts with it. */
const FIND_RUNS = /^\S*\s([\s\S]*\s)?-(exec|ok)(dir)?(\s|$)/;

/** The commands that `xargs` makes of one that it is given, as xargsRuns says it, and of the words of a text: with all of them on one line, and with those of each line, which spends the budget. */
function withWords(command: string, text: string): string[] {
  const lines = text.split("\n");
  budget -= command.length * lines.length + text.length;
  if (budget < 0) return []; // judge() refuses the command then.
  const made = [...new Set([`${command} ${lines.join(" ")}`, lines.map((line) => `${command} ${line}`).join("\n")])];
  return path.basename(command.split(" ", 1)[0]!) === "find" ? made.filter((one) => FIND_RUNS.test(one)) : made;
}

/** The command that the `script` at `at` is given by `-c`, if any, and whether it takes commands from its stdin. It starts a shell that does when it is given none, by `-c` or after the name of its file. */
function scriptAt(run: Word[], at: number): { command?: string; stdin: boolean } {
  let words = 0;
  let stdin = false; // Whether a `-c` may be the value of an option before it, as of a Mac's `-t`, so that no command is given.
  for (let i = at + 1; i < run.length; i++) {
    const { text } = run[i]!;
    const command = ATTACHED_NEXT.test(text) ? (run[i + 1]?.text ?? "") : /^(?:-[a-zA-Z]*?c|--c[a-z]*=)([\s\S]+)$/.exec(text)?.[1];
    if (command !== undefined) return { command, stdin: stdin || commandReadsStdin(command) };
    if (/^-[a-zA-Z]*[tTIOBmoE]$/.test(text)) {
      if (run[i + 1]?.text.startsWith("-")) stdin = true;
      else i++; // Its value.
    } else if (!text.startsWith("-") && ++words === 2) return { stdin };
  }
  return { stdin: true };
}

/** Whether a variable is set for the program at a place in the words, by a word before it. */
function setIn(run: Word[]): (at: number) => boolean {
  const first = run.findIndex((word) => SETS_FOR_GIT.test(word.text));
  return (at) => first >= 0 && first < at;
}

/**
 * What takes commands from its stdin: whether a variable is set for it, and
 * whether what it reads may be only arguments. `words` are the commands that
 * `xargs` gives the words that it reads, on one line or on many, as in `xargs
 * env`. With `finds`, each of those is a `find` that has no `-exec` yet, so that
 * the words are a command only together with it. After an `-exec`, as in `find .
 * -exec env`, they can be one of their own.
 */
interface Reader {
  set: boolean;
  data?: boolean;
  words: string[];
  finds?: boolean;
}

/** The program in the words of a command that takes commands from its stdin, or null when none does. */
function readerOfStdin(run: Word[]): Reader | null {
  const split = withSplit(run);
  // Each `xargs` but one among the words of another, which is only an argument, or is in the command that the other one gives.
  const each = programsIn(split, (name) => name === "xargs").filter((at, i, all) => i === 0 || split.slice(all[i - 1], at).some(({ text }) => text === ";" || text === "+"));
  const words = each.flatMap((at) => (budget < 0 ? [] : xargsRuns(split, at + 1)));
  const reader = readerIn(split);
  const set = words.length > 0 && setIn(split)(split.length); // Anywhere, as `env` can set one after `xargs`.
  if (reader !== null) return { ...reader, set: reader.set || set, words };
  return words.length === 0 ? null : { set, data: true, words, finds: words.every((command) => path.basename(command.split(" ", 1)[0]!) === "find" && !FIND_RUNS.test(command)) };
}

/** Whether a command in a text sets a variable, which it could do for a program in it that reads stdin. */
const setsIn = (text: string) => /(^|[^\w$])[A-Za-z_]\w*\+?=/.test(text);

/**
 * Those programs together, but for an `xargs` that gives its words to another.
 * There can be more than one, as in `find -exec sh \; -exec sh \;`, and any of
 * them could get the text. So `set` is whether a variable is set for one of
 * them, and `data` whether what each reads may be only arguments.
 */
function readerIn(run: Word[]): Omit<Reader, "words"> | null {
  const setBefore = setIn(run);
  const found: { set: boolean; data: boolean }[] = [];
  for (const at of programsIn(run, (name) => SHELLS.has(name) || name === "." || name === "source")) {
    if (SHELLS.has(nameOf(run[at]!))) {
      const { command, stdin } = shellAt(run, at);
      if (stdin) found.push({ set: setBefore(at) || (command !== undefined && setsIn(command.text)), data: false });
    } else if (dotReadsStdin(run, at)) found.push({ set: setBefore(at), data: false });
  }
  for (const at of programsIn(run, (name) => name === "script")) {
    const { command, stdin } = scriptAt(run, at);
    if (stdin) found.push({ set: setBefore(at) || (command !== undefined && setsIn(command)), data: false });
  }
  const listed = run.findLastIndex((word) => /^:::\+?$/.test(word.text));
  const lastWord = run.findLastIndex((word) => !word.text.startsWith("-"));
  for (const at of programsIn(run, (name) => name === "parallel")) {
    // With a plain command right after it, as in `parallel echo`, it takes only arguments there. Any later word could be the value of an option.
    const next = run[at + 1]?.text ?? "";
    const plain = /^[A-Za-z./][\w./-]*$/.test(next) && !RUNS_ANOTHER.has(path.basename(next));
    if (!plain && listed < at) found.push({ set: setBefore(run.length), data: lastWord > at }); // It puts what it reads after its own words, where `env` can set one.
  }
  // The programs that read a word again, by the last word in which a command reads stdin.
  const again = (word: Word) => READS_AGAIN.has(nameOf(word)) && !SHELLS.has(nameOf(word));
  const first = run.findIndex(again);
  if (first >= 0) {
    const reads = (text: string) => /\s/.test(text) && commandReadsStdin(text);
    const attached = attachedIn(run).filter(reads);
    const texts = run.map(({ text, inner }, at) => at > first && (inner.some((command) => GIVES_STDIN.test(command)) || reads(text)));
    const last = attached.length > 0 ? run.length : texts.lastIndexOf(true);
    if (last >= 0) {
      const at = run.findLastIndex((word, i) => i < last && again(word));
      found.push({ set: setBefore(at) || attached.some(setsIn) || run.some((word, i) => texts[i] && setsIn(word.text)), data: false });
    }
  }
  return found.length === 0 ? null : { set: found.some((one) => one.set), data: found.every((one) => one.data) };
}

/** Whether the command is given a stdin of its own: whether its last redirection of descriptor 0, which is the one that counts, is a text with no substitution in it, which could pass on the stdin that it had, or a plain file that isn't that stdin. */
function hasOwnStdin(part: Token[]): boolean {
  const last = part.findLast((token): token is Redir => token.kind === "redir" && token.text.startsWith("<") && (token.fd ?? "0") === "0");
  if (last === undefined || last.inner.length > 0) return false;
  return last.heredoc !== undefined || last.text === "<<<" || (last.text === "<" && last.target !== undefined && !last.target.expands && !namesStdin(last.target));
}

/** Whether a command in a text, as in one that a shell is given by `-c` or that a substitution runs, takes commands from the stdin that all of it is given. */
function commandReadsStdin(text: string): boolean {
  budget -= text.length;
  if (budget < 0) return true;
  let said = stdinSaid.get(text);
  if (said === undefined) {
    said = readingsOf(text).some((tokens) => // One that can't be read is refused as it is.
      commandsIn(tokens ?? []).some((part) => {
        const reader = hasOwnStdin(part) ? null : readerOfStdin(wordsOf(part));
        return (reader !== null && !reader.finds) || innerOf(part).some(commandReadsStdin);
      }),
    );
    stdinSaid.set(text, said);
  }
  return said;
}

/** The texts that the command is given, by a heredoc or a `<<<`, on any descriptor. */
function textsOf(part: Token[]): string[] {
  return part.flatMap((token) => {
    if (token.kind !== "redir") return [];
    if (token.heredoc !== undefined) return [token.heredoc.seen];
    return token.text === "<<<" && token.target !== undefined ? [token.target.text] : [];
  });
}

/** A text that a shell could take as commands. `sure` is whether it is that shell's own, so that it is refused when it can't be read. */
interface Given {
  text: string;
  set: boolean;
  sure: boolean;
}

/**
 * The texts that a shell among the tokens could take as commands on its stdin,
 * and whether a variable is set for it. One that is given no stdin of its own
 * could get any text in the command but one that git or gh is given: that of
 * its group, as in `{ sh; } <<'EOF'`, or what `cat` passes on to it by a pipe.
 * Those are given once for all such shells, so that the work doesn't grow with
 * the shells times the texts. Each `xargs` gets them with its own command, which
 * spends the budget.
 */
function onStdin(tokens: Token[]): Given[] {
  const parts = commandsIn(tokens);
  if (parts.every((part) => textsOf(part).length === 0)) return [];
  const others = parts.flatMap((part) => (["git", "gh"].includes(wordsOf(part).find((word) => !isAssignment(word))?.text ?? "") ? [] : textsOf(part)));
  const given: Given[] = [];
  const shared = new Set<boolean>(); // Whether a variable is set, for each kind of shell that gets the others.
  let words = false;
  for (const part of parts) {
    const reader = readerOfStdin(wordsOf(part));
    const own = hasOwnStdin(part);
    if (reader !== null) {
      if (reader.words.length > 0 && !reader.finds) words = true;
      if (!reader.finds) for (const text of textsOf(part)) given.push({ text, set: reader.set, sure: !reader.data });
      for (const command of reader.words) {
        for (const text of own ? textsOf(part) : [...textsOf(part), ...others]) {
          if (budget < 0) break;
          for (const made of withWords(command, text)) given.push({ text: made, set: reader.set, sure: false });
        }
      }
    }
    if (reader !== null && !reader.finds && !own) shared.add(reader.set);
    for (const inner of innerOf(part)) if (commandReadsStdin(inner)) shared.add(reader?.set === true || setsIn(inner)); // What it prints can be the command of the program around it.
  }
  for (const set of shared) for (const text of others) given.push({ text, set, sure: false });
  // xargs makes one command of the words of many lines.
  return words ? [...given, ...given.map((one) => ({ ...one, text: one.text.replaceAll("\n", " "), sure: false }))] : given;
}

/** The words of the command that a shell, `eval`, `script` or `fish` among the words reads again, as one text for each, and whether a variable is set for it. */
function givenIn(run: Word[]): Given[] {
  const found: Given[] = [];
  const setBefore = setIn(run);
  const add = (at: number, text: string) => found.push({ text, set: setBefore(at), sure: true });
  for (const at of programsIn(run, (name) => SHELLS.has(name))) {
    const { command } = shellAt(run, at);
    if (command !== undefined) add(at, command.text);
  }
  // The text of the first `eval` holds that of any other, so that the work stays in the budget.
  const again = programsIn(run, (name) => name === "eval")[0];
  if (again !== undefined) add(again, run.slice(again + 1).map((word) => word.text).join(" "));
  for (const at of programsIn(run, (name) => name === "script")) {
    const { command } = scriptAt(run, at);
    if (command !== undefined) add(at, command);
  }
  return found;
}

/** The programs that change the folder that the commands after them run in. */
const MOVES = new Set(["cd", "pushd", "popd"]);

/** Whether a text that a shell could read as commands has one of MOVES in it. */
const couldMove = (word: Word) => /\b(cd|pushd|popd)\b/.test(wholeText(word));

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
 * `start` is what `moved` of gitReads is as the words start, and `preceded` is
 * as there. A program that only runs another isn't a command before it.
 */
function readsBehind(words: Word[], here: Word[], pieces: boolean, place: Place, cwd: string, start: boolean, preceded: boolean, stdin: boolean): { why: string | null; moved: boolean } {
  let moved = start;
  const hasSign = (word: Word) => /[<>]/.test(wholeText(word));
  const lastSign = here.some(hasSign) ? words.length : words.findLastIndex(hasSign);
  const gits = words.map((word) => path.basename(unequaled(word).text) === "git");
  const lastGit = gits.lastIndexOf(true);
  if (pieces) {
    const git = words.findIndex(({ text }, at) => gits[at] && !/\s/.test(text)); // A text such as `git log -- src/git` only ends as git's path does.
    const all = git < 0 || words.some((word) => path.basename(unequaled(word).text) === "osascript");
    for (const { text } of words.slice(1, all ? words.length : git)) {
      const why = gitReadsOf(text, place, cwd, moved, preceded, false, true);
      if (why !== null) return { why, moved };
    }
  }
  let isRead = false; // Whether each word from here on was read as a piece of text for a shell before it.
  for (let at = 0; at < words.length; at++) {
    const word = unbraced(words[at]!);
    const program = programOf(word);
    if (lastSign > at && isOtherShell(program)) return { why: `hive can't tell how ${program} reads a \`<\` or a \`>\`. Run the command in bash, or give it to ${program} with neither in it.`, moved };
    const after = () => {
      budget -= words.length - at; // So that many of them cost no more than the budget.
      return words.slice(at + 1);
    };
    if (WORDS_FROM_ELSEWHERE.has(program) && (lastGit > at || here.some((word) => mentions(wholeText(word), ["git"])))) return { why: `Run git on its own, not through ${program}, which gives it words that hive can't see.`, moved };
    if (couldRunByEquals(word, ["git"])) return { why: `${PLAIN_GIT}.`, moved };
    if (program === "git") {
      if (at > 0 && /^[A-Za-z_]\w*\+?=/.test(unbraced(words[at - 1]!).text)) return { why: `${PLAIN_GIT}.`, moved };
      const why = gitReadsIn(after(), place, cwd, moved, preceded, stdin);
      if (why !== null) return { why, moved };
    } else if (TAKES_C.has(program) || JOINS_WORDS.has(program) || program === "env") {
      const rest = after();
      const given = program === "env" ? splitByEnv(rest) : textOf(program, rest);
      const joins = JOINS_WORDS.has(program);
      if (joins) {
        // All of the words, since runBy passes over a plain one such as the `mv` of `eval mv a b \; git …`, which is a command before that git.
        const why = gitReadsOf(rest.map((one) => one.text).join(" "), place, cwd, moved, preceded, stdin);
        if (why !== null) return { why, moved };
      }
      const texts = joins ? runBy(words.slice(at)) : given === null || given === undefined ? [] : [{ text: given }];
      for (const { text } of texts) {
        const why = gitReadsOf(text, place, cwd, moved, preceded, stdin);
        if (why !== null) return { why, moved };
      }
      if (TAKES_C.has(program) && !isRead) {
        const fed = stdin && given === undefined && /^[-+]/.test(rest[0]?.text ?? ""); // Else its text was read above, or its first word is a script, and the others are only arguments.
        for (const { text } of rest) {
          const why = gitReadsOf(text, place, cwd, moved, preceded, fed, true);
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

/** What can run a git that it is given only after other commands: programs that take several commands, and run them one after another or at once, and words of the shell whose command runs later, where a function is called or a trap goes off. */
const RUNS_LATER = new Set([...WORDS_FROM_ELSEWHERE, "osascript", "function", "trap"]);

/** Whether zsh could end a group in the part with words after it, which can hold another command, as in `{ mv a b } always { git … }`, `{ mv a b} always …` or `{mv} always …`. */
function endsGroup(part: Token[]): boolean {
  const ends = (word: Word) => word.closes || (/^\{.+\}$/s.test(word.raw) && !word.braces);
  const last = part.findLastIndex((token) => token.kind === "word");
  return part.slice(0, Math.max(last, 0)).some((token) => (token.kind === "word" ? ends(token) : token.kind === "redir" && token.target !== undefined && ends(token.target)));
}

/**
 * Whether a command in the part could run before a git in it, so that each git
 * there is judged as one after another command, wherever it is: in a word, a
 * substitution or a `<<<`. That is so with one of RUNS_LATER before the first
 * git, and where a group ends. A part that starts with git itself can end one
 * only when that started in an earlier part, or not at all.
 */
function hasEarlier(part: Token[]): boolean {
  const names = wordsOf(part).flatMap((word) => (isAssignment(unbraced(word)) ? [] : [programOf(word)]));
  if (names[0] === "git") return false;
  const git = names.indexOf("git");
  return names.slice(0, git < 0 ? names.length : git).some((name) => RUNS_LATER.has(name)) || endsGroup(part);
}

/**
 * Why the command, or one that it runs, has git read a file outside the card's
 * folder, write what it prints to a file or skip the repo's commit hooks, or
 * could, or null when the guard sees nothing in it that does. `moved` is whether
 * a command before it may have left the folder that the hook was told of, so
 * that a path of git diff, or the file of `-O`, can't be judged from there.
 * `preceded` is whether any command runs before it, also a substitution among
 * its own words, which could put a link in the place of the file of an option
 * such as `-O`, `--contents` or `-f` once the guard has looked at the disk.
 * `fed` is whether the command gets its stdin from a file, by a redirection of
 * what is around it. `piece` is whether it is only a piece of text, which may be
 * no command: a `<` that this is unsure of counts for nothing in one, as in an
 * address. `set` is whether a variable was set for the shell that runs the
 * command, which hands it on to git.
 *
 * It looks at the texts that a shell is given on its stdin, then at the files
 * that git could get as its stdin, and then at each command.
 */
function gitReads(tokens: Token[], place: Place, cwd: string, moved = false, preceded = false, fed = false, piece = false, set = false): string | null {
  const texts = onStdin(tokens);
  if (texts.length > 0) {
    const left = moved || wordsOf(tokens).some((word) => MOVES.has(path.basename(word.text)));
    // Any command beside the shell that gets a text counts as one before it, since which shell gets which text isn't followed.
    const { parts } = partsIn(tokens);
    const later = preceded || parts.length > 1 || textsOf(tokens).length > 1 || innerOf(tokens).length > 0 || parts.some(({ part }) => hasEarlier(part));
    for (const given of texts) {
      const why = gitReadsOf(given.text, place, cwd, left, later, false, piece, set || given.set, given.sure);
      if (why !== null) return why;
    }
  }
  return readsAround(tokens, place, cwd, moved, preceded, fed, piece, set) ?? readsRun(tokens, place, cwd, moved, preceded, piece, set);
}

/** What `gitReads` says of each command, by what it is run by and what is around it. */
function readsRun(tokens: Token[], place: Place, cwd: string, moved: boolean, preceded: boolean, piece: boolean, set: boolean): string | null {
  let last: Token | undefined; // The last token of the command before, which one that commandsIn gives again from a later word on ends with too.
  let start = preceded; // What `preceded` was as the whole command started.
  for (const part of commandsIn(tokens)) {
    const words = wordsOf(part);
    if (part.at(-1) !== last) {
      if (last !== undefined || hasEarlier(part)) preceded = true;
      last = part.at(-1);
      start = preceded;
    }
    let before = start;
    for (const inner of innerOf(part)) {
      const why = gitReadsOf(inner, place, cwd, moved, before, false, piece, set, !piece);
      if (why !== null) return why;
      before = true;
      preceded = true;
    }
    if (words.some((word) => word.cut)) preceded = true; // zsh runs what is in the brackets of a glob before the command that it is a word of.
    const first = words.findIndex((word) => !isAssignment(word));
    if (first < 0) continue;
    const name = nameOf(words[first]!);
    const run = runsAnother(name) ? withSplit(words.slice(first)) : words.slice(first);
    const rest = run.slice(1);
    const fed = part.some(isFromFile);
    const strings = hereStrings(part);
    // Any word with the name counts, and a heredoc only when it is surely the program, since it can be the data of another.
    const other = isOtherShell(name) || runsAnother(name) ? run.findIndex((word) => isOtherShell(nameOf(word))) : -1;
    const given = other < 0 ? [] : [...[...run.slice(other + 1), ...strings].map(wholeText), ...(programsIn(run, isOtherShell).length > 0 ? textsOf(part) : [])];
    if (given.some((text) => /[<>]/.test(text))) {
      const known = nameOf(run[other]!);
      return `hive can't tell how ${known} reads a \`<\` or a \`>\`. Run the command in bash, or give it to ${known} with neither in it.`;
    }
    /** Whether a variable is set for the program at `at` in `run`. */
    const setBefore = (at: number) => set || [...words.slice(0, first), ...run.slice(0, at)].some((word) => SETS_FOR_GIT.test(word.text));
    if (couldRunByEquals(words[first]!, ["git"])) return `${PLAIN_GIT}.`; // As readsAround does, which doesn't see one after a `}` among the words, as in `if { true; echo a } =git status`.
    if (name === "git") {
      if (set || first > 0) return `${PLAIN_GIT}.`;
      const why = gitReadsIn(rest, place, cwd, moved, preceded, fed);
      if (why !== null) return why;
    } else if (runsAnother(name)) {
      const giver = programsIn(run, (one) => WORDS_FROM_ELSEWHERE.has(one))[0];
      if (giver !== undefined && [...run.slice(giver + 1), ...strings].some((word) => nameOf(word) === "git")) return `Run git on its own, not through ${nameOf(run[giver]!)}, which gives it words that hive can't see.`;
      if (bracesBehind([...words.slice(first), ...strings])) return `${NO_BRACES}.`;
      // With no program there, the text after a `<<<` is run by none.
      for (const text of [...(words[commandAt(words)] === undefined ? [] : strings.map((word) => word.text)), ...attachedIn(run)]) {
        const why = gitReadsOf(text, place, cwd, moved, preceded, false, true);
        if (why !== null) return why;
      }
      for (const at of gitsIn(run)) {
        if (setBefore(at) || hasEquals(run[at]!)) return `${PLAIN_GIT}.`;
        const why = gitReadsIn(run.slice(at + 1), place, cwd, moved, preceded, fed);
        if (why !== null) return why;
      }
      for (const given of givenIn(run)) {
        const why = gitReadsOf(given.text, place, cwd, moved, preceded, false, false, setBefore(0) || given.set, true);
        if (why !== null) return why;
      }
      // The words of a program that reads them again were judged above, but for a variable that it hands on.
      const [setForAll, setInRun] = [setBefore(0), setIn(run)];
      const again = run.findIndex((word, at) => (setForAll || setInRun(at)) && READS_AGAIN.has(nameOf(word)));
      if (again >= 0) {
        // The language of osascript isn't the shell's, so there any mention of git counts.
        const apple = run.findIndex((word, at) => at >= again && nameOf(word) === "osascript");
        if (apple >= 0 && [...run.slice(apple + 1), ...strings].some((word) => NAMES_GIT.test(wholeText(word)))) return `${PLAIN_GIT}.`;
        for (const text of [...attachedIn(run), ...run.slice(again + 1).map((word) => word.text)].filter((text) => /\s/.test(text))) {
          const why = gitReadsOf(text, place, cwd, moved, preceded, false, true, true);
          if (why !== null) return why;
        }
      }
    }
    if (MOVES.has(name) || (runsAnother(name) && rest.some((word) => MOVES.has(path.basename(word.text))))) moved = true;
  }
  return null;
}

/** What `gitReads` says of the files that git could get as its stdin from what is around it, and of the commands behind words of the shell. */
function readsAround(tokens: Token[], place: Place, cwd: string, moved: boolean, preceded: boolean, fed: boolean, piece: boolean, set: boolean): string | null {
  const { parts, unsure } = partsIn(tokens);
  const targets = redirsOf(tokens).flatMap(({ target }) => target ?? []);
  if (unsure && !piece && [...wordsOf(tokens), ...targets].some((word) => mentions(wholeText(word), ["git"]))) return NO_STDIN_FILE;
  let testing = false; // Whether a `[[` before this part is still open, as in `[[ a && b ]]`, which `commandsIn` cuts at the `&&`.
  for (const { part, fed: held } of parts) {
    const around = fed || (held && !(unsure && piece));
    if (hasEarlier(part)) preceded = true;
    for (const inner of innerOf(part)) {
      const why = gitReadsOf(inner, place, cwd, moved, preceded, around, piece, set); // The shell runs it before it redirects the command that it is in.
      if (why !== null) return why;
      preceded = true;
    }
    const here = hereStrings(part); // Each can be a command, so it is read on its own below.
    const all = wordsOf(part);
    if (all.some((word) => word.cut)) preceded = true; // zsh runs what is in the brackets of a glob before the command that it is a word of.
    // The words after a test are judged as well as the whole, and not in its place, so that a `[[` that is none, as in `echo [[`, hides nothing.
    const isAfterTest = testing || (all.length > 0 && unbraced(all[0]!).raw === "[[");
    for (const word of all) testing = word.raw !== "]]" && (testing || unbraced(word).raw === "[[");
    for (const words of isAfterTest ? [all, all.slice(afterTest(all, 0))] : [all]) {
      const first = words.findIndex((word) => !isAssignment(unbraced(word)));
      if (first < 0) continue;
      const { raw } = unbraced(words[first]!);
      const name = programOf(words[first]!);
      // A redirection after words of the shell, as in `do wc -l < a`, is for the program after them.
      const program = words[commandAt(words)];
      const runs = program === undefined ? "" : programOf(program);
      const stdin = (runs === "git" || runs === "-" || RUNS_ANOTHER.has(runs)) && (around || part.some(isFromFile)); // A git after any other program is taken for its argument, as in `do grep git "$f"`.
      if (stdin && runs === "git") return NO_STDIN_FILE;
      if (couldRunByEquals(unbraced(words[first]!), ["git"])) return `${PLAIN_GIT}.`; // Only zsh runs `=git`, and plain `git` does the same.
      if (name === "git") {
        if (set || first > 0) return `${PLAIN_GIT}.`;
        const why = gitReadsIn(words.slice(1), place, cwd, moved, preceded, stdin);
        if (why !== null) return why;
      }
      if (name === "-" || RUNS_ANOTHER.has(name) || COMES_BEFORE.has(raw) || isOtherShell(name) || endsGroup(part)) {
        const from = raw === "for" || raw === "foreach" ? bodyAt(words, first) : first; // The words before that are only what the loop goes through.
        const pieces = RUNS_ANOTHER.has(name) && program !== undefined; // With no program there, the text after a `<<<` is run by none, as in `done <<< '…'`.
        const isRun = here.length > 0 && runsStdin(words);
        const texts = isRun || pieces ? here : [];
        if (bracesBehind([...words.slice(from), ...texts])) return `${NO_BRACES}.`;
        if (hasSlashedGit(words.slice(from)) || hasSlashedGit(texts)) return NO_SLASH;
        for (const word of texts) {
          const why = gitReadsOf(word.text, place, cwd, moved, preceded, isRun && part.some(isFromFile), !isRun); // zsh gives a program both, the text and the file.
          if (why !== null) return why;
          if (isRun) preceded = true; // zsh gives a shell each of several such texts, one after another.
        }
        const behind = readsBehind(words.slice(from), here, pieces, place, cwd, moved, preceded, stdin);
        if (behind.why !== null) return behind.why;
        moved = behind.moved || texts.some(couldMove); // As `. /dev/stdin <<< 'cd ..'` does.
      }
      if (MOVES.has(name)) moved = true;
    }
    preceded = true;
  }
  return null;
}

/** Why a command that hive can't read is refused. */
const CANT_READ = "hive can't read this command. Write it plainly, with each quote closed and each heredoc ended. The shell runs each `$(…)` in the text of a heredoc too, unless its end word is quoted, as in `<<'EOF'`.";

/**
 * gitReads of a command given as text, as one that a substitution or another
 * program runs. Its flags are as in `gitReads`, and `set` is whether a
 * variable was set for the shell that runs it. `sure` is whether a shell surely
 * runs the text as it is, so that it is refused when it can't be read. Else a
 * `piece` is refused then only when it names git, and any other text when it
 * could run git.
 */
function gitReadsOf(command: string, place: Place, cwd: string, moved: boolean, preceded: boolean, fed: boolean, piece = false, set = false, sure = false): string | null {
  budget -= command.length;
  if (budget < 0) return TOO_MANY;
  const key = `${moved ? "moved" : "here"} ${preceded ? "preceded" : "first"} ${fed ? "fed" : "unfed"} ${piece ? "piece" : "command"}${set ? " set" : ""}${sure ? " sure" : ""}\n${command}`;
  if (readsSaid.has(key)) return readsSaid.get(key)!;
  budget -= command.length * (shellsFor(command).length - 1);
  const unread = sure || (piece ? mentions : couldRun)(command, ["git"]) ? CANT_READ : null;
  let said: string | null = null;
  try {
    for (const tokens of readingsOf(command, piece)) said ??= tokens === null ? unread : gitReads(tokens, place, cwd, moved, preceded, fed, piece, set);
  } catch (error) {
    said = error instanceof BrokenLine ? NO_BROKEN_LINE : (said ?? unread);
  }
  readsSaid.set(key, said);
  return said;
}

/** The names of the variables that have git take its settings, or what it works on, from elsewhere, with the `=` that sets one. */
const STEERING = "(HOME|XDG_CONFIG_HOME|GIT_\\w*)\\+?=";
const STEERS = new RegExp(`^${STEERING}`);
const STEERS_PART = /^(HOME|XDG_CONFIG_HOME|GIT_\w*)\[/; // zsh sets a part of its value so, as in `HOME[1,-1]=x`.
const NAMES_STEERING = new RegExp(`(^|\\W)${STEERING}`);

/** The letters after a backslash that stand for a character in `$'…'`. */
const ESCAPED: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v" };

/** What stands between the quotes of a `$'…'`, as the shell reads it, with a `\x48` or bash's `\x{48}` as the character that it is. bash ends the text at a NUL, as at `\0`, and zsh doesn't: with `whole`, it is given as zsh has it. A rarer escape, as zsh's `\C-@`, isn't read, and stays as it is written. */
function ansi(text: string, whole = false): string {
  const read = text.replace(/\\(?:x\{([\da-fA-F]+)\}?|x([\da-fA-F]{1,2})|u([\da-fA-F]{1,4})|U([\da-fA-F]{1,8})|([0-7]{1,3})|(c@)|([\s\S]))/g, (all, braced, x, u, U, octal, nul, char) => {
    if (char !== undefined) return ESCAPED[char] ?? (/[\\'"?]/.test(char) ? char : all);
    const code = nul !== undefined ? 0 : octal !== undefined ? parseInt(octal, 8) & 255 : parseInt(braced?.slice(-2) ?? x ?? u ?? U, 16);
    return code > 0x10ffff ? all : String.fromCodePoint(code);
  });
  return whole ? read : read.split("\0", 1)[0]!;
}

/** The text with each `$'…'` in it as `ansi` reads it. */
const withAnsi = (text: string, whole = false) => text.replace(/\$'((?:[^'\\]|\\[\s\S])*)'/g, (_, inside) => ansi(inside, whole));

/** The word with its text as a program gets it, also where it has quotes that start with a `$`, as `$'HOME=x'`, which `lex` leaves as they are written. `whole` is as `ansi` has it. */
function asGiven(word: Word, whole: boolean): Word {
  if (!/\$['"]/.test(word.raw)) return word;
  if (word.inner.length > 0) return { ...word, text: withAnsi(word.text, whole) }; // Its quotes can hold a substitution with quotes of its own.
  const text = word.raw.replace(/\$'((?:[^'\\]|\\[\s\S])*)'|'([^']*)'|\$?"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g, (_, dollar, single, double, char) =>
    dollar !== undefined ? ansi(dollar, whole) : (single ?? double?.replace(/\\([$`"\\\n])/g, (_all: string, one: string) => (one === "\n" ? "" : one)) ?? char),
  );
  return { ...word, text };
}

/** The text without its quotes and backslashes, a `$` before one of these and the lines that a backslash joins, so that `HO$''ME` is `HOME`. */
const bare = (text: string) => text.replace(/\\\n|\$(?=[\\'"])|['"\\]/g, "");

/** The text as it is, and as a shell could have it that reads it again: with each `$'…'` in it read as bash does and as zsh does, and with and without its quotes. */
const readAgain = (text: string) => [text, ...[withAnsi(text), withAnsi(text, true)].flatMap((one) => [one, bare(one)])];

/** Whether a text has a word in it that looks as if it set such a variable, for what the guard can't read more closely, also with quotes or escapes in its name. */
const couldSteer = (text: string) => readAgain(text).some((one) => NAMES_STEERING.test(one));

/** Whether bash and zsh have different texts for the word, or the one after the redirection, since a `$'…'` in it has a NUL. */
function hasNul(token: Token): boolean {
  const raw = token.kind === "word" ? token.raw : token.kind === "redir" ? (token.target?.raw ?? "") : "";
  return raw.includes("$'") && withAnsi(raw, true).includes("\0");
}

/** Whether a command could spell any word by an escape for a character, as `$'\x61'`, also in a text in it. One that quotes there cut up, as `\\""x61`, isn't known. */
const couldSpell = (command: string) => /\$[\\'"]*'/.test(command) && /\\[xuU0-7c]/.test(command);

/** Whether a command could set such a variable at all. One without any of the names in it, whatever quotes cut them up, and without an escape for a character, sets none, so that nothing more is read for it. */
const mentionsSteering = (command: string) => /HOME|GIT_/.test(bare(command).replaceAll("\n", "")) || couldSpell(command);

/** Where the words go on after one that sets an element of a list, as `a[1]=1`, or null when the word at `at` doesn't. Its subscript can have spaces in it, as `a[1 + 2]=1`, and a bracket in it ends the word here, as in `a[(1)]=1`, so that only its end is seen. */
function afterElement(words: Word[], at: number): number | null {
  const { raw } = unbraced(words[at]!);
  if (/^[^\s=]*\]\+?=/.test(raw) || /^[A-Za-z_]\w*\[[^]*\]\+?=/.test(raw)) return at + 1;
  if (!/^[A-Za-z_]\w*\[/.test(raw)) return null;
  for (let end = at + 1; end < words.length; end++) if (/\]\+?=/.test(words[end]!.raw)) return end + 1;
  return null;
}

/** What comes before the command of a part: where the command starts, where the `time`, `command` and the like start that are right before it, where the variables before it are that steer git, and whether the part starts a function by `function`. */
interface Lead {
  at: number;
  from: number;
  steering: number[];
  defines: boolean;
}

/** The Lead of a part. The command starts where commandAt has it, but also after an element of a list, after `time`, `coproc` and `function f`, and after `builtin`, `command` and zsh's modifiers, each with its options. The value of an option isn't passed over, as in `time -o f git log`, so what these run is also judged from where they start. After `command -v`, no command follows. A word after the command, as in `grep HOME= x`, is only its argument. */
function leadOf(words: Word[]): Lead {
  const opens = (word: Word | undefined) => word !== undefined && (RESERVED.has(word.raw) || word.raw.startsWith("{"));
  const set: number[] = [];
  const elements: number[] = [];
  let defines = false;
  let from: number | undefined;
  let at = commandAt(words, set);
  while (at < words.length) {
    const { raw, text } = unbraced(words[at]!);
    if (raw === "function") {
      defines = true;
      from = undefined;
      at++;
      while (at < words.length && !opens(words[at])) at++; // Its names. Its body can be any group, as in `function f if …`.
    } else if (raw === "coproc") {
      from = undefined;
      at++;
      if (at < words.length && NAME.test(words[at]!.raw) && !opens(words[at]) && opens(words[at + 1])) at++; // Its name, which it has only before a group.
    } else if (raw === "time" || text === "builtin" || text === "command" || MODIFIERS.has(text)) {
      from ??= at;
      let next = at + 1;
      while (next < words.length && /^-./.test(words[next]!.text)) next++;
      if (text === "command" && words.slice(at + 1, next).some((word) => /^-\w*[vV]/.test(word.text))) break;
      at = next;
    } else {
      const next = afterElement(words, at);
      if (next === null) break;
      elements.push(at);
      at = next;
    }
    at = commandAt(words, set, at);
  }
  const steering = [...set.filter((one) => STEERS.test(unbraced(words[one]!).text)), ...elements.filter((one) => STEERS_PART.test(unbraced(words[one]!).raw))].sort((a, b) => a - b);
  return { at, from: from ?? at, steering, defines };
}

/** Where the words and the brackets of a command stand: the words of a list, as in `x=(…)` or zsh's `for x (…)`, those of a pattern of `case`, those where a command can start, and the brackets of neither a list nor a pattern. With `sure` off, that can't be told, and the others are empty. */
interface Layout {
  sure: boolean;
  lists: Set<Token>;
  patterns: Set<Token>;
  begins: Set<Token>;
  brackets: Set<Token>;
}

/** The Layout of a command. Only what every shell reads so is sure. */
function layoutOf(tokens: Token[]): Layout {
  const layout: Layout = { sure: true, lists: new Set(), patterns: new Set(), begins: new Set(), brackets: new Set() };
  const unsure: Layout = { sure: false, lists: new Set(), patterns: new Set(), begins: new Set(), brackets: new Set() };
  const open: Open[] = [];
  let begins = true; // Whether a command can start at the next word.
  let first: string | null = null; // The word that the command started with.
  let fresh = false; // Whether nothing of a pattern has come yet, so that an `esac` or a `(` can.
  let names = false; // Whether only the names of a `for` have come after it, so that a `(` starts its list.
  let loops = false; // Whether the list is that of a `for`, after which a command can start.
  let before: Token | undefined;
  for (const token of tokens) {
    const top = open.at(-1);
    const last = before;
    before = token;
    if (token.kind === "redir") {
      if (top !== undefined && top !== "(" && top !== "commands") return unsure;
      begins = names = false;
    } else if (token.kind === "word") {
      const { raw } = token;
      if (top === "list") layout.lists.add(token);
      else if (top === "subject") open.splice(-1, 1, "in");
      else if (top === "in") {
        if (raw !== "in") return unsure;
        open.splice(-1, 1, "pattern");
        fresh = true;
      } else if (top === "pattern" && !(fresh && raw === "esac")) {
        layout.patterns.add(token);
        fresh = false;
      } else if (top === "pattern" || begins) {
        layout.begins.add(token);
        if (raw === "case") open.push("subject");
        else if (raw === "esac") {
          if (top !== "pattern" && top !== "commands") return unsure;
          open.pop();
        }
        begins = SHELL_WORDS.has(raw) || CLOSERS.has(raw) || raw === "esac" || raw === "time";
        first = begins ? null : raw;
        names = ["for", "foreach", "select"].includes(raw);
      } else {
        if ((raw === "case" || raw === "esac") && !takesArguments(first)) return unsure;
        names &&= /^\w+$/.test(raw) && raw !== "in" && raw !== "do";
      }
    } else if (token.text === "#") before = last;
    else if (token.text === "\n" && top !== undefined && top !== "(" && top !== "commands") continue;
    else if (top === "subject" || top === "in" || (top === "list" && token.text !== ")")) return unsure;
    else if (top === "pattern") {
      if (token.text === ")" && !fresh) {
        open.splice(-1, 1, "commands");
        begins = true;
        first = null;
      } else if (token.text !== "|" && !(token.text === "(" && fresh)) return unsure;
      fresh = false;
    } else {
      begins = true;
      if (token.text === "(") {
        loops = names && last?.kind === "word";
        const list = loops || isWord(last, /^[A-Za-z_]\w*(\[.*\])?\+?=$/);
        open.push(list ? "list" : "(");
        if (!list) layout.brackets.add(token);
      } else if (token.text === ")") {
        if (top !== "(" && top !== "list") return unsure;
        open.pop();
        if (top === "(") layout.brackets.add(token);
        else begins = loops;
      } else if ([";;", ";&", ";;&", ";|"].includes(token.text)) {
        if (top !== "commands") return unsure;
        open.splice(-1, 1, "pattern");
        fresh = true;
      }
      if (begins) first = null;
      names = false;
    }
  }
  return open.length > 0 ? unsure : layout;
}

/**
 * Where the shell surely ends that an `exec` at `at` is in, or Infinity when
 * that isn't sure. A shell ends with the program that `exec` runs in its place,
 * but goes on when there is no such program, up to there: the end of its
 * subshell, the `&` that has its list run apart, or the `|` after it or its
 * group. A word that opens a group counts anywhere, and one that closes it only
 * where a command can start, so that what isn't sure has the shell end later.
 */
function endOfShell(tokens: Token[], layout: Layout, at: number): number {
  if (!layout.sure) return Infinity;
  let brackets = 0;
  let groups = 0;
  let listed = true; // Whether an `&` here would have the `exec` run apart.
  let piped = true; // And whether a `|` would.
  let joined = false; // Whether an operator goes on after a line break.
  for (let i = at + 1; i < tokens.length; i++) {
    if (--budget < 0) break;
    const token = tokens[i]!;
    if (token.kind === "op" && layout.brackets.has(token)) {
      if (token.text === "(") brackets++;
      else if (brackets-- === 0) return i;
    }
    if (brackets > 0) continue;
    if (token.kind !== "op") {
      joined = false;
      if (token.kind === "redir" || layout.lists.has(token) || layout.patterns.has(token)) continue;
      if (layout.begins.has(token) && (CLOSERS.has(token.raw) || token.raw === "esac")) {
        if (groups > 0) groups--;
        else listed = piped = true; // It ends a group that the `exec` is in.
      } else if (CLOSED_BY.has(token.raw) || ["case", "foreach", "repeat"].includes(token.raw) || token.raw.startsWith("{")) groups++;
    } else if (groups === 0 && !["#", "(", ")"].includes(token.text)) {
      const pipe = token.text === "|" || token.text === "|&";
      if ((pipe && piped) || (token.text === "&" && listed)) return i;
      if (pipe || token.text === "&&" || token.text === "||") {
        joined = true;
        piped = false;
      } else if (token.text !== "\n" || !joined) listed = piped = false;
    }
  }
  return Infinity;
}

/** Programs that take variables among their own words for the command that they run, each with its options that take the next word. */
const TAKES_VARIABLES: Record<string, RegExp> = {
  env: /^-\w*[uCPa]$|^--(unset|chdir|argv0)$/,
  genv: /^-\w*[uCPa]$|^--(unset|chdir|argv0)$/,
  sudo: /^-\w*[aCcDghpRrTtUu]$|^--(auth-type|close-from|login-class|chdir|group|host|prompt|chroot|role|command-timeout|type|other-user|user)$/,
  doas: /^-\w*[aCu]$/,
  arch: /^-(arch|d|e)$/,
};

/** The command that one of TAKES_VARIABLES among the words sets a variable that steers git for, as `sh -c '…'` in `env HOME=x sh -c '…'`, or null when none does. */
function setAmong(run: Word[]): Word[] | null {
  let rest = run;
  while (budget >= 0) {
    budget -= rest.length;
    const [program] = programsIn(rest, (name) => Object.hasOwn(TAKES_VARIABLES, name.toLowerCase())); // A Mac's disk usually ignores case.
    if (program === undefined) return null;
    const takes = TAKES_VARIABLES[nameOf(rest[program]!).toLowerCase()]!;
    let steered = false;
    let at = program + 1;
    for (; at < rest.length; at++) {
      const { text } = rest[at]!;
      if (SETS.test(text)) steered ||= STEERS.test(text);
      else if (!text.startsWith("-")) break;
      else if (takes.test(text) && !STEERS.test(rest[at + 1]?.text ?? "")) at++; // Its value, which for `arch -e` is a variable.
    }
    rest = rest.slice(at);
    if (steered) return rest;
  }
  return null;
}

/** The builtins after which a shell can keep a variable that was set before them, as in `HOME=x export HOME`: those that POSIX calls special, which `sh` keeps it after, and those that give a variable to the commands after them. */
const KEEPS = new Set([":", ".", "source", "eval", "exec", "export", "readonly", "declare", "typeset", "local", "set", "unset", "shift", "times", "trap", "break", "continue", "return"]);

/** The file with a `$` and a NUL for each `${…}` in it, so that the text after it isn't taken for more of its name, or a backtick for one that has a `/` in it, and so could be a folder and a name, as `${X:-/dev/stdin}`. */
function withoutDefaults(file: string): string {
  let out = "";
  let open = 0;
  let folders = false;
  for (let i = 0; i < file.length; i++) {
    const char = file[i]!;
    if (open === 0) {
      if (file.startsWith("${", i)) {
        open = 1;
        folders = false;
        i++;
      } else out += char;
    } else if (char === "{") open++;
    else if (char === "/") folders = true;
    else if (char === "}" && --open === 0) out += folders ? "`" : "$\0";
  }
  return open > 0 ? `${out}\`` : out;
}

/** Whether the text has a `/` between braces, so that a brace expansion can change its folders too. */
function splitsFolders(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === "{") depth++;
    else if (char === "}") depth = Math.max(0, depth - 1);
    else if (char === "/" && depth > 0) return true;
  }
  return false;
}

/**
 * Whether the file, as it is written, could be stdin, stdout or another
 * descriptor, as `/dev/stdin` and `/dev/fd/3` are: also by a part of its path,
 * as `./0` after `cd /dev/fd`, or by a name that the shell makes up. All from
 * the first bracket or brace of a name to the last one counts as any text, since
 * these can hold others, as in `[[:digit:]]`. A file in a folder that can't be
 * `/dev` or `/dev/fd`, as `steps/1`, is none. A `..` after a variable can lead
 * out of a folder in its value, as in `/$X/../stdout`, so then any folder could be
 * one of these. A variable in the name itself can have folders in its value too:
 * right below the root, as in `/$X`, any, and elsewhere only one with a `..`, so
 * that `notes/$X` counts only when the command `climbs` somewhere, or could spell
 * a `..` by `escapes`. That reading only adds to what counts in `/dev` and
 * `/dev/fd`, where any name with a variable does, as `/dev/fd/$X:h`. A link to one
 * isn't known, as `l/0` after `ln -s /dev/fd l`, or `l/stdout` after `ln -s /dev l`,
 * nor a value whose `..` other variables make of single dots, as `Y=$X$X/…` after
 * `X=.`, nor, right below the root or in another folder than these two, one with
 * the name of stdin that a NUL in it, or a modifier of zsh's, ends, as `/${X}x`
 * after `X=$'dev/stdin\0'`.
 */
function couldBeDescriptor(file: string): boolean {
  budget -= file.length;
  const plain = withoutDefaults(file);
  if (splitsFolders(plain)) return true;
  const [end = "", above] = path.posix.normalize(plain).split("/").reverse();
  const globbed = (part: string) => {
    const from = part.search(/[[{]/);
    const to = Math.max(part.lastIndexOf("]"), part.lastIndexOf("}"));
    return (from >= 0 && to > from ? `${part.slice(0, from)}*${part.slice(to + 1)}` : part).replace(/<\d*-\d*>/g, "*").replace(/\*+/g, "*");
  };
  const folder = above === undefined ? undefined : globbed(above);
  const mark = plain.search(/[$`]/);
  // With `hasFolders`, a variable in the name has folders in its value, so that the name starts anywhere after that.
  const isOne = (hasFolders: boolean) => {
    const last = globbed(hasFolders ? end.replace(/\$(\0|[=~^+#]*(\w+|[@*#?$!-])?)/g, "`") : end);
    const name = hasFolders ? `*${last.slice(Math.max(last.lastIndexOf("`"), last.lastIndexOf("*")) + 1)}` : last;
    if (`${folder}${name}`.replace(/[^*?]/g, "").length > 8) return true; // It would take long to tell.
    const anywhere = hasFolders || (mark >= 0 && /\/\.\.(\/|$)/.test(plain.slice(mark)));
    const isIn = (one: string) => anywhere || folder === undefined || folder === ".." || folder.startsWith("~") || couldBe(folder, [one]);
    return (couldBe(name, ["stdin", "stdout", "stderr"]) && isIn("dev")) || (/^[\d*?]+$|[$`]/.test(name) && isIn("fd"));
  };
  if (end.includes("`") || (end.includes("$") && folder === "")) return isOne(true);
  if (!end.includes("$") || folder === undefined) return isOne(false);
  if ((climbs || escapes) && isOne(true)) return true;
  // With a `..` in the command, a name such as `../$X.md` or `$D/$X.md` is judged by its end alone, as above, and not taken for any name.
  return (!climbs || (!/[$`]/.test(folder) && couldBe(folder, ["dev", "fd"]))) && isOne(false);
}

/** Whether `.`, `source` or a shell, with these words after it, could read its stdin or another descriptor. A glob of zsh's that a bracket cuts, as `/dev/std(in|x)`, can be any file. A lone `=` is what withFiles left, or bash's reading of a `=(…)`, which bash doesn't run. */
function sourcesStdin(rest: Word[]): boolean {
  const file = rest.find(({ text }) => !text.startsWith("-"));
  return file === undefined || (file.cut && file.raw !== "=") || couldBeDescriptor(file.text);
}

/** Whether no command in the text can pass on the stdin that the text gets: only those known here count, as `echo`, `node` with a script, whose own use of it isn't known, and `cat` with files that can't be that stdin. Each name is taken for the program that it usually is, also in a command that gives it another meaning, as by `alias cat=tee`. None counts in a command that could spell a word by an escape, which could hide the name of stdin, as in `cat $'/dev/stdin\0x'`. */
function leavesStdin(text: string): boolean {
  budget -= text.length * shellsFor(text).length;
  if (budget < 0) return false;
  let readings: (Token[] | null)[] = [null];
  try {
    readings = readingsOf(text);
  } catch (error) {
    if (!(error instanceof BrokenLine)) throw error;
  }
  return readings.every((tokens) => tokens !== null && commandsIn(tokens).every((part) => innerOf(part).every(leavesStdin) && partLeavesStdin(part)));
}

/** What leavesStdin says of one command of the text, without its substitutions. */
function partLeavesStdin(part: Token[]): boolean {
  if (redirsOf(part).some(({ text }) => text.startsWith("<"))) return false;
  const words = wordsOf(part).map((word) => asGiven(word, true));
  const at = words.findIndex((word) => !isAssignment(word));
  if (at < 0) return true;
  const name = nameOf(words[at]!);
  const rest = words.slice(at + 1);
  if (escapes || !["echo", "printf", "ls", "pwd", "date", "true", ":", "node", "cat"].includes(name)) return false;
  if (name === "node") return rest.length > 0 && !rest[0]!.expands && !rest[0]!.text.startsWith("-") && !couldBeDescriptor(rest[0]!.text);
  return name !== "cat" || (rest.length > 0 && rest.every(({ text, cut }) => !cut && !text.startsWith("-") && !couldBeDescriptor(text)));
}

/** The words of a part, with a plain `=` for each `=(…)` of zsh's, which is a new file with what a command prints, and none that the part or what is around it is given. One stays as it is unless that command surely leaves its stdin alone, or when the part has a text of its own, which the command could read. */
const withFiles = (part: Token[], words: Word[]) =>
  textsOf(part).length > 0 ? words : words.map((word) => (word.raw.startsWith("=(") && word.inner.every(leavesStdin) ? { ...word, raw: "=", text: "=" } : word));

/** Whether a command, by its words, could read a text that it is given on another descriptor than stdin, as in `exec 3<<< x; . /dev/fd/3`. */
function readsOther(run: Word[]): boolean {
  if (run[0]!.text === "." || run[0]!.text === "source") return !/(^|\/)(stdin|0)$/.test(run.slice(1).find(({ text }) => !text.startsWith("-"))?.text ?? "");
  return run.some(({ text }) => /(^|\W)fd\/(?!0(\D|$))|(^|\s)\.\/[1-9]/.test(text));
}

/** Whether a text has a program in it that could read the text's stdin as commands: a shell, `.`, `source`, `script`, `parallel` or `xargs`. */
const couldReadStdin = (text: string) => readAgain(text).some((one) => /(^|[^\w/-])(\.|source)(\s|$)|sh\b|script|parallel|xargs/i.test(one));

/** What a command does with the variables that steer git: whether it runs a `git`, whether it `refuses` one, since such a variable is set before it, whether it sets one at all, if only for a command in it, whether one is set for what follows it in the same shell, and whether it defines a function that is there for that. */
interface Steering {
  git: boolean;
  refuses: boolean;
  sets: boolean;
  later: boolean;
  defines: boolean;
}

/** What `steeringIn` said of each text, so that each is read once. */
const steeringSaid = new Map<string, Steering>();

/** steeringOf for a command given as text, by all the shells that could read it. `piece` is whether it is only a piece of text, which may be no command. In one that can't be read, whatever looks like a git, a variable or a function counts. */
function steeringIn(text: string, steered: boolean, given: string[], piece = false): Steering {
  const stdin = couldReadStdin(text) ? given : [];
  const said: Steering = { git: false, refuses: false, sets: false, later: false, defines: false };
  const key = `${steered ? "steered" : "unsteered"} ${piece ? "piece" : "command"}\n${JSON.stringify([text, ...stdin])}`;
  budget -= key.length;
  if (budget < 0) return said; // judge() refuses the command then.
  const known = steeringSaid.get(key);
  if (known !== undefined) return known;
  budget -= text.length * (shellsFor(text).length - 1);
  let readings: (Token[] | null)[] = [null];
  try {
    readings = readingsOf(text, piece);
  } catch (error) {
    if (!(error instanceof BrokenLine)) throw error;
  }
  for (const tokens of readings) {
    if (tokens !== null) add(said, steeringOf(tokens, steered, stdin), true);
    else {
      const git = readAgain(text).some((one) => (piece ? mentions : couldRun)(one, ["git"]));
      const sets = couldSteer(text);
      add(said, { git, refuses: git && steered, sets, later: sets, defines: /\(\s*\)|\bfunction\b/.test(text) }, true);
    }
  }
  steeringSaid.set(key, said);
  return said;
}

/** Adds what a command does to what the one that it is in does. What it sets or defines is there for what follows it only when the `same` shell runs both. */
function add(to: Steering, one: Steering, same: boolean): void {
  to.git ||= one.git;
  to.refuses ||= one.refuses;
  to.sets ||= one.sets;
  to.later ||= same && one.later;
  to.defines ||= same && one.defines;
}

/**
 * What a command does with the variables that steer git, by its parts in the
 * order that they stand in. `steered` is whether one is set before the command,
 * and `given` are the texts that its stdin could have. A variable is set for
 * what follows by a part of only variables, as `HOME=x`, by `export`, before a
 * builtin in KEEPS, or in a text that the shell runs itself, as that of `eval`.
 * One before any other command is only for that command, and one before an
 * `exec` only up to where its shell ends. A function runs where it is called,
 * and so does what `alias` and `trap` keep, so in a command that has such a one,
 * every git is refused once a variable is set anywhere in it. commandsIn gives
 * the end of a part as one too, so whether a variable is set before a part goes
 * by where both stand. The words of a list set nothing. Where bash and zsh have
 * different texts for a word, by a NUL in it, what either does counts.
 */
function steeringOf(read: Token[], steered: boolean, given: string[]): Steering {
  const said = steeringBy(read, steered, given, (word) => asGiven(word, false));
  if (read.some(hasNul)) add(said, steeringBy(read, steered, given, (word) => asGiven(word, true)), true);
  return said;
}

/** steeringOf with each word as `decode` gives it. */
function steeringBy(read: Token[], steered: boolean, given: string[], decode: (word: Word) => Word): Steering {
  const said: Steering = { git: false, refuses: false, sets: false, later: false, defines: hasFunction(read) };
  const layout = layoutOf(read);
  const tokens = read.map((token): Token => {
    if (token.kind === "redir") return token.target === undefined ? { ...token } : { ...token, target: decode(token.target) };
    if (token.kind === "op") return token;
    return layout.patterns.has(token) ? { ...token, raw: "_", text: "_" } : decode(token);
  });
  const position = new Map(tokens.map((token, at) => [token, at]));
  const placeOf = (token: Token) => position.get(token)!;
  const after = (part: Token[]) => tokens[placeOf(part.at(-1)!) + 1];
  const parts = commandsIn(tokens).sort((a, b) => placeOf(a[0]!) - placeOf(b[0]!));
  const texts = [...new Set([...given, ...parts.flatMap((part) => (keepsText(part, after(part)) ? [] : textsOf(part)))])];
  let setAt = steered ? -1 : Infinity; // Where the first one is set for what follows.
  let held: { from: number; to: number }[] = []; // Where one before an `exec` is.
  for (const part of parts) {
    const start = placeOf(part[0]!);
    held = held.filter(({ to }) => to > start);
    budget -= texts.length + held.length; // Each part could read them all.
    if (budget < 0) break; // judge() refuses the command then.
    const isBefore = start > setAt || held.some(({ from }) => from < start);
    const inList = layout.lists.has(read[start]!);
    const one: Steering = { git: false, refuses: false, sets: false, later: false, defines: false };
    const words = wordsOf(part);
    const { at: first, from, steering, defines } = leadOf(words);
    const sets = steering.length > 0;
    one.sets = sets;
    one.defines = defines;
    let place = start; // Where the part sets one for what follows, if it does.
    let at = 0; // Where the next word is.
    for (const token of part) {
      // The shell runs what is in the command's own words before it sets the variables before it, and what is in a later variable, as in `HOME=x Y=$(…)`, or a redirection after that.
      const isSet = sets && (token.kind !== "word" || (steering[0]! < at && at < first));
      for (const inner of innerOf([token])) add(one, steeringIn(inner, isBefore || isSet, texts), false);
      if (token.kind === "word") at++;
    }
    if (first === words.length) {
      one.later ||= sets;
      if (sets) place = placeOf(words[steering[0]!]!);
    } else {
      place = placeOf(words[first]!);
      const isSet = isBefore || sets; // Also by a variable that is only for this part.
      const last = words.length - 1;
      const runFrom = (args: Word[], start: number) => withSplit([unbraced(args[start]!), ...args.slice(start + 1)]);
      const run = runFrom(words, first);
      const readings = [withFiles(part, words)];
      // A glob of zsh's, as in `/dev/std(in|x)`, whose bracket ends the word here, can be any file. The bracket can also start a word of its own. That of zsh's `=(…)`, as bash reads it, starts none.
      if (first < last && part.at(-1) === words[last] && words[last]!.raw !== "=" && isOp(after(part), "(")) readings.push([...words.slice(0, -1), { ...words[last]!, raw: "$_", text: "$_", quoted: false, expands: true, fills: true }]);
      for (const args of readings) {
        const each = runFrom(args, first);
        const stdin = hasOwnStdin(part) && !readsOther(each) ? textsOf(part) : [...new Set([...textsOf(part), ...texts])];
        add(one, steeringBehind(each, isSet, stdin), false);
        if (from < first) add(one, steeringBehind(runFrom(args, from), isSet, stdin), false);
        add(one, changeOf(each, part, isSet, stdin), true);
      }
      if (sets && KEEPS.has(run[0]!.text)) {
        const to = run[0]!.text === "exec" && run.length > 1 ? endOfShell(read, layout, place) : Infinity;
        if (to === Infinity) one.later = true;
        else if (!inList) held.push({ from: place, to });
      }
    }
    if (inList) add(said, { ...one, sets: false }, false);
    else {
      add(said, one, true);
      if (one.later) setAt = Math.min(setAt, place);
    }
  }
  said.sets ||= said.later;
  said.refuses ||= said.defines && said.sets && said.git;
  return said;
}

/** Whether the redirection writes to a file, and not to another descriptor. */
const toFile = ({ text, target }: Redir) => [">", ">>", ">|"].includes(text) && target !== undefined && !couldBeDescriptor(target.text);

/** Whether the texts that the part is given are for no shell: those of git and gh, and those that `cat` writes only to files. With a `|` as the token `after` the part, zsh has it write to the pipe too, and with a `(`, the file's name goes on there. */
function keepsText(part: Token[], after: Token | undefined): boolean {
  const program = wordsOf(part).find((word) => !isAssignment(word))?.text ?? "";
  if (program !== "cat") return ["git", "gh"].includes(program);
  const out = redirsOf(part).filter(({ text, fd }) => /^&?>/.test(text) && (fd ?? "1") === "1");
  return out.length > 0 && out.every(toFile) && !["|", "|&", "("].some((op) => isOp(after, op));
}

/** What couldSpell says of the command that `judge()` is given, which sets this. */
let escapes = false;

/** Whether that command has a `..` anywhere, which a variable could hold. One that `escapes` could spell, as `$'\x2e\x2e'`, isn't in it. */
let climbs = false;

/** What the programs do that the words run in a shell or a process of their own, whose variables end with it. The words after the text of a shell's `-c`, which that text can use as `$1`, aren't followed, but one that is only `git` counts. */
function steeringBehind(run: Word[], steered: boolean, stdin: string[]): Steering {
  const git = gitsIn(run).length > 0;
  const said: Steering = { git, refuses: git && steered, sets: false, later: false, defines: false };
  const command = setAmong(run);
  if (command !== null) add(said, { ...steeringBy(command, true, stdin, (word) => word), sets: true }, false); // Its words are decoded already.
  for (const { text } of givenIn(run)) add(said, steeringIn(text, steered, stdin), false);
  let reads = false; // Whether a shell reads its stdin under a name that readerOfStdin doesn't know, as in `cd /dev/fd; sh ./0`.
  let filled = false; // Whether the text of a shell is only a mark, as the `%` of `xargs -I% sh -c %`, which each line of the stdin is put in the place of.
  for (const at of programsIn(run, (name) => SHELLS.has(name))) {
    budget -= run.length - at;
    if (budget < 0) break; // judge() refuses the command then.
    const shell = shellAt(run, at);
    if (shell.command === undefined) reads ||= sourcesStdin(run.slice(at + 1));
    if (!("command" in shell)) continue;
    filled ||= shell.command !== undefined && /^[^\w\s/:]+$/.test(shell.command.text);
    // An option with its value attached, as `-opipefail`, can make the text a word before the one that shellAt found, or before the end when it found none.
    const others = run.slice(at + 1, shell.command === undefined ? run.length : Math.max(at + 1, run.indexOf(shell.command))).filter(({ text }) => /\s/.test(text));
    for (const { text } of others) budget -= text.length; // Each shell among the words could have them all read.
    if (budget < 0) break;
    for (const { text } of others) add(said, steeringIn(text, steered, stdin, true), false);
  }
  const reader = stdin.length === 0 ? null : readerOfStdin(run);
  for (const text of reader !== null || reads ? stdin : []) {
    if (budget < 0) break;
    if (!reader?.finds) add(said, steeringIn(text, steered, [], reader?.data), false);
    if (filled) for (const line of text.split("\n")) if (/['"\\]/.test(line)) add(said, steeringIn(bare(line), steered, [], true), false); // `xargs` takes the quotes off.
    for (const each of reader?.words ?? []) for (const made of withWords(each, text)) add(said, steeringIn(made, steered, []), false);
  }
  const again = programsIn(run, (name) => ["script", "watch", "parallel", "osascript"].includes(name))[0];
  if (again === undefined) return said;
  for (const text of [...attachedIn(run), ...run.slice(again + 1).map((word) => word.text)]) if (/\s/.test(text)) add(said, steeringIn(text, steered, stdin, true), false);
  // The language of osascript isn't the shell's, so there any mention of git counts.
  if (nameOf(run[again]!) === "osascript" && [...run.slice(again + 1).map(wholeText), ...stdin].some((text) => NAMES_GIT.test(text))) add(said, { ...said, git: true, refuses: steered }, false);
  return said;
}

/** What a builtin does in the shell that runs it, by its words in `run`: `export`, or one that has that shell run a text, then or later. */
function changeOf(run: Word[], part: Token[], steered: boolean, stdin: string[]): Steering {
  const said: Steering = { git: false, refuses: false, sets: false, later: false, defines: false };
  const { raw, text: name } = run[0]!;
  const rest = run.slice(1);
  const texts = rest.map(({ text }) => text);
  if (name === "export") said.later = texts.some((text) => STEERS.test(text));
  else if (name === "eval") {
    const text = texts.slice(texts[0] === "--" ? 1 : 0).join(" ");
    add(said, steeringIn(text, steered, stdin), true);
    if (text.trimStart().startsWith(OUTPUT)) said.later ||= innerOf(rest).some(couldSteer);
  } else if (name === "." || name === "source") {
    if (sourcesStdin(rest) || dotReadsStdin(run, 0)) for (const text of stdin) add(said, steeringIn(text, steered, []), true);
    said.later ||= innerOf(part).some(couldSteer); // What `. <(…)` reads is only known once it runs.
  } else if (name === "trap" || name === "alias" || name === "emulate") {
    for (const text of texts) {
      const kept = steeringIn(name === "alias" ? text.replace(/^[^=\s]*=/, "") : text, steered, stdin);
      add(said, name === "emulate" ? kept : { ...kept, defines: kept.defines || kept.git }, true);
    }
    const signals = texts.filter((text) => text !== "--").slice(1);
    if (name === "trap" && signals.length > 0 && signals.every((text) => /^(EXIT|0)$/i.test(text))) said.later = false; // Nothing follows it then.
  } else if (/[$`]/.test(raw)) said.later = texts.some(couldSteer); // A program that a variable names could be `export`.
  return said;
}

/** Whether the token is this operator. */
const isOp = (token: Token | undefined, text: string) => token?.kind === "op" && token.text === text;

/** Whether the command defines a function as `f() { …; }` does. `x=()` is an empty array. One by `function` is in its part's Lead. */
const hasFunction = (tokens: Token[]) =>
  tokens.some((token, at) => {
    const before = tokens[at - 1];
    return isOp(token, "(") && isOp(tokens[at + 1], ")") && !(before?.kind === "word" && before.raw.endsWith("="));
  });

/** Whether the command, or one that it runs, is one that the guard has a word on. `as` is where it comes from. A piece may be no command: when it can't be read, it counts only for a program that it names. */
function isGuarded(command: string, as: Within = "command"): boolean {
  budget -= command.length;
  if (budget < 0) return true;
  const key = `${as}\n${command}`;
  let said = judged.get(key);
  if (said === undefined) {
    budget -= command.length * (shellsFor(command).length - 1);
    said = guards(command, as);
    judged.set(key, said);
  }
  return said;
}

/** What `isGuarded` says of a command that it hasn't judged yet. */
function guards(command: string, as: Within): boolean {
  const piece = as !== "command";
  try {
    return readingsOf(command, piece).some((tokens) => {
      if (tokens === null) return (piece ? mentions : couldRun)(command, sought.programs);
      if ([...innerOf(tokens), ...onStdin(tokens).map(({ text }) => text)].some((inner) => isGuarded(inner, piece ? "piece" : "command"))) return true;
      return commandsIn(tokens).some((part) => kindOf(part, as) !== null);
    });
  } catch (error) {
    if (error instanceof BrokenLine) return true;
    throw error;
  }
}

/** The word, quoted for the shell where it needs to be. */
function quote(text: string): string {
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
 * `sh -c`, `env` or a substitution, it refuses a git that could read a file
 * outside the card's folder: by `--pathspec-from-file`, `-F`/`--file`,
 * `-t`/`--template` or `--no-index`, in any spelling but with `-` for stdin; by
 * a `git diff` of a path outside the folder, or of any path after a `cd`; by a
 * `git blame` or a `git grep` of a path that is written out and that a link in
 * the folder leads out of it, but not after a `cd`; by a `git blame` with
 * `--contents`, `--ignore-revs-file` or `-S`, all of this also as
 * `git annotate`, `git grep -f`, the `-O` of
 * `git log`, `git show` or `git diff`, the `-X`, `--exclude-from` or
 * `--exclude-per-directory` of `git ls-files`, the `-f`/`--file` of
 * `git config`, the `--signature-file` of `git format-patch`, the `-F`/`--file`
 * of `git fmt-merge-msg`, the `--shallow-file` of any git, or a
 * `git hash-object` or `git interpret-trailers` with a path outside the folder, or with
 * any path after another command, which could put a link in its place; by an
 * `--exclude-per-directory` with a `/` in its value; by the
 * `--stdin-paths` of `git hash-object`; by a brace expansion, or a glob as the
 * value of an option, which could make any of these; with stdin from a file,
 * also when a group, a loop or a program around it is given that; or with
 * `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env`, `--exec-path` or a
 * variable before it. It refuses any git
 * after a variable that steers git was set, anywhere before it in the command,
 * or anywhere at all in one that defines a function, as `steeringOf` finds it. It
 * misses one that is set but by an assignment or `export`, as by `read` or
 * `declare`, one that a script sets, one that a loop sets after the git in its
 * body, and one, or a git, that a shell is given in a word after the text of its
 * `-c`, as in `sh -c 'trap "$1" EXIT' _ 'git log'`, but for a word that is only
 * `git`, or that a program in zsh's `=(…)` passes on from its stdin only since
 * the command gives a name in there another meaning, as by `alias cat=tee`
 * before `. =(cat vars.sh)`. It also misses one that an escape in a `$'…'` hides
 * which `ansi` doesn't read, or which shells read in different ways, as zsh's
 * `\C-@`, or that quotes cut up in a text.
 *
 * It also refuses a `git log`, `git show` or `git diff` that writes what it
 * prints to a file, by `--output` in any spelling, with `-` too, or by an option whose name
 * the shell makes up, and a `git commit` that skips the repo's commit hooks, by
 * `--no-verify` or `-n` in any spelling. It doesn't see all that: not an option
 * that a variable, a substitution or an odd form of the shell hides, nor a git
 * that is run by a program that isn't in RUNS_ANOTHER, such as `flock` or `trap`,
 * nor one that a redirection hides in what one of OTHER_SHELLS is given under
 * another name, nor a change of folder but by one of MOVES before the git. There,
 * the sandbox is what keeps hive's own files in git's folders, but it keeps few
 * other files from being read. Every other git runs in the sandbox as it is. Then
 * it takes the commands that run outside the sandbox only on their own, in the
 * forms that it knows, and has the full form of a push run in place of the short
 * one. Where shells read the command in different ways, it is
 * refused when any of those readings is.
 */
function judge(input: { command?: unknown; dangerouslyDisableSandbox?: unknown }, place: Place, cwd: string): Verdict {
  if (input.dangerouslyDisableSandbox === true) return { deny: "Every command runs in the sandbox. Run it without dangerouslyDisableSandbox." };
  const { command } = input;
  if (typeof command !== "string") return null;
  begin(command, FOR_AGENTS);
  let verdicts: Verdict[];
  try {
    // The text of one that a shell can't read can hide the name of a program that another would still run.
    const couldSet = mentionsSteering(command);
    verdicts = readingsOf(command).map((tokens) => (tokens === null ? { deny: CANT_READ } : judgeReading(tokens, place, cwd, couldSet)));
  } catch (error) {
    if (error instanceof BrokenLine) return { deny: NO_BROKEN_LINE };
    throw error;
  }
  return verdicts.find((verdict) => verdict !== null && "deny" in verdict) ?? verdicts[0]!;
}

/** Has the guard read `command` next, to search it for `what`: forgets what was said of the parts of the one before, and sets what goes by the whole command. */
function begin(command: string, what: Sought): void {
  sought = what;
  judged.clear();
  readsSaid.clear();
  stdinSaid.clear();
  outsideSaid.clear();
  steeringSaid.clear();
  escapes = couldSpell(command);
  climbs = bare(command).includes("..");
  namesCsh = /csh/i.test(bare(command));
  fillsMarks = /find|xargs|parallel/i.test(bare(command));
  namesCcl = /braceccl/i.test(bare(command).replaceAll("_", ""));
  budget = budgetFor(command.length);
}

/** Whether the command runs `hive notifier`, itself or by a program that it runs, or could, as far as the guard can tell. For the hook of a chat in Telegram, which has the human tap for every other command but those that chat-looks.ts knows. One that names too many commands within others to read in time counts as one that could. */
export function couldRunNotifier(command: string): boolean {
  begin(command, NOTIFIER);
  return isGuarded(command) || budget < 0;
}

/** A command with nothing in it that the shell changes. */
export interface PlainCommand {
  /** The words' texts, without their quotes. */
  words: string[];
  /** Whether each of the words has a quote or an escape in it. */
  quoted: boolean[];
  /** Whether its output goes to /dev/null, by a `>` after all of its words. */
  silent: boolean;
}

/** The commands that `&&` joins in `command`, or null when anything else is in it, such as another operator or redirection or a word that the shell changes, or when a shell can't read it or reads it otherwise than the others. A variable that is set before one of them is its first word. */
export function plainCommands(command: string): PlainCommand[] | null {
  if (command.includes("\0")) return null;
  let readings: (Token[] | null)[];
  try {
    readings = readingsOf(command);
  } catch (error) {
    if (error instanceof BrokenLine) return null;
    throw error;
  }
  const [tokens] = readings;
  if (readings.length !== 1 || !tokens) return null;
  const parts: PlainCommand[] = [{ words: [], quoted: [], silent: false }];
  for (const token of tokens) {
    const part = parts.at(-1)!;
    if (token.kind === "op") {
      if (token.text !== "&&") return null;
      parts.push({ words: [], quoted: [], silent: false });
    } else if (part.silent) return null; // Only an operator may come after its redirection.
    else if (token.kind === "redir") {
      if (token.text !== ">" || token.fd !== undefined || token.target?.raw !== "/dev/null") return null;
      part.silent = true;
    } else {
      if (token.expands || token.inner.length > 0 || token.cut || token.closes) return null;
      part.words.push(token.text);
      part.quoted.push(token.quoted);
    }
  }
  return parts.every(({ words }) => words.length > 0) ? parts : null;
}

/** Whether the words after `gh` are `pr view` or `pr checks`, with only the flags, number or branch that an agent may give them, and with no `env` in a `--jq`: gh's jq has the whole environment in `env` and `$ENV`, and with it any key there. */
export function isGhPullLook(words: string[]): boolean {
  const sub = words.slice(0, 2).join(" ");
  if (sub !== "pr view" && sub !== "pr checks") return false;
  const args = ghArgs(sub, words.slice(2), null);
  return typeof args !== "string" && !args.out.some((arg, at) => args.out[at - 1] === "--jq" && /env/i.test(arg));
}

/** What `judge()` says of the command as one shell reads it. `couldSet` is whether it could set a variable that steers git. */
function judgeReading(tokens: Token[], place: Place, cwd: string, couldSet: boolean): Verdict {
  const reads = gitReads(tokens, place, cwd);
  if (reads !== null) return { deny: reads };
  if (couldSet) {
    const { refuses } = steeringOf(tokens, false, []);
    if (budget < 0) return { deny: TOO_MANY };
    if (refuses) return { deny: `${UNSTEERED}.` };
  }
  const parts = commandsIn(tokens);
  const nested = [...innerOf(tokens), ...onStdin(tokens).map(({ text }) => text)].some((inner) => isGuarded(inner));
  const found = parts.map((part) => kindOf(part, "own")).find((kind) => kind !== null);
  if (budget < 0) return { deny: TOO_MANY };
  if (found === undefined && !nested) return null;
  if (found === "security") return { deny: "The keychain is out of an agent's reach." };
  if (found === "only humans") return { deny: FOR_HUMANS };
  const forms = `These run outside the sandbox only ${ON_ITS_OWN}: ${TEST_FORM}; ${FETCH_FORM}; ${pushForm(place.push)}; and ${ghForm(place.noPulls)}.`;
  const alone = { deny: `Run this ${ON_ITS_OWN}. ${forms} ${FOR_HUMANS}` }; // It may be a hive mcp or a hive secret that is hidden in another command, which is refused on its own too.
  if (nested || found === "hidden" || parts.length !== 1 || tokens.some((token) => token.kind === "op")) return alone;
  const part = parts[0]!;
  const words = wordsOf(part);
  const redirs = part.filter((token): token is Redir => token.kind === "redir");
  const program = words[0]!;
  if (words.some((word) => word.expands || isAssignment(word)) || program.quoted || program.text.includes("/")) return alone;
  const texts = words.map((word) => word.text);
  if (found === "gh") {
    const sub = texts.slice(1, 3).join(" ");
    if (place.noPulls && (sub === "pr create" || sub === "pr edit")) return { deny: "This session may open and edit no pull request. Say in your answer what a pull request would." };
    if (place.noPulls && redirs.length > 0) return { deny: `A gh command takes no redirection. ${forms}` }; // None of the others takes a body.
    const heredoc = redirs.length === 1 && redirs[0]!.text === "<<" ? (redirs[0]!.heredoc ?? null) : null;
    if (redirs.length > (heredoc === null ? 0 : 1)) return { deny: `A gh command takes no redirection but a heredoc for its body, as in \`--body-file - <<'EOF'\`. ${forms}` };
    if (heredoc !== null && !heredoc.quoted) return { deny: "Quote the word that ends the heredoc, as in `<<'EOF'`, so that its text is taken as it is." };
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
  const { push } = place;
  const pushes = push === undefined ? [] : ["git push origin", "git push -u origin", "git push --set-upstream origin"].map((start) => ({ short: `${start} ${push}`, full: `${start} ${fullRef(push)}` }));
  const taken = pushes.find(({ short, full }) => line === short || line === full);
  if (found === "push" && taken === undefined) return { deny: `Push only with ${pushForm(push)}.` };
  if (found === "git") return { deny: `This git command isn't taken. ${forms}` };
  if (!inPlace(place, cwd)) return { deny: "git fetches and pushes only in the card's own folder, with the git folder that it began with." };
  return taken !== undefined && line === taken.short ? { run: taken.full } : null; // Its words have no quotes and nothing that a shell changes, so the full one needs none.
}

/** The place, from the hook's arguments. */
function placeFrom(args: string[]): Place {
  const given = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  return { folder: given("folder") ?? "", gitDir: given("git-dir") ?? "", commonDir: given("common-dir") ?? "", push: given("push"), noPulls: args.includes("--no-pull-requests") };
}

/** Whether `file` is what node was asked to run, as by Claude Code, and not one that is imported. */
export function isRun(file: string): boolean {
  try {
    return realpathSync(process.argv[1]!) === realpathSync(file);
  } catch {
    return false;
  }
}

if (isRun(import.meta.filename)) {
  const { tool_input: input = {}, cwd = "" } = JSON.parse(readFileSync(0, "utf8")) as { tool_input?: Record<string, unknown>; cwd?: string };
  const verdict = judge(input, placeFrom(process.argv.slice(2)), cwd);
  if (verdict !== null) {
    const said = "deny" in verdict ? { permissionDecision: "deny", permissionDecisionReason: verdict.deny } : { updatedInput: { ...input, command: "run" in verdict ? verdict.run : withBodyFile(verdict) } };
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...said } }));
  }
}

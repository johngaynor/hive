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

/** The flags that each gh command that may run takes, and how many words it takes that aren't flags. None of the flags names a file, opens an editor or a browser, pushes or picks another repo, but for `--head` and `--search`, which could pick one by their value: `ghArgs` refuses a `--head` with a `:` in it and a `--search` with `repo:` in it. Nor does the word that isn't a flag, which `ghArgs` takes only as a number, or for a `pr` command a branch, and never as a URL. */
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
  /** What it is to a redirection, when it is the target of one and so no word of the command: its file, as the `x` of `2>x`, or the text after a `<<<`, which a shell runs as a command. */
  target: "file" | "text" | null;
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

/** A redirection. A heredoc has its text, once the line after it has been read. */
interface Redir {
  kind: "redir";
  text: string;
  /** Whether bash and zsh take different words after it for its target, so that a word after it may be its target or not. Only `lex` that is told to guess gives one. */
  unsure: boolean;
  heredoc?: { delimiter: string; body: string; quoted: boolean };
}

type Token = Word | Op | Redir;

/** A command that this can't read, as one with a quote that isn't closed. */
class Unreadable extends Error {}

/** A command with a redirection that bash and zsh, or two versions of one, read differently, so that which words the command gets can't be told. Unlike another one that this can't read, the shell runs it. */
class Ambiguous extends Unreadable {}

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

/** A `$…` that the shell can make several words of inside double quotes too: `$@`, `$X[@]` of zsh, `$=X`, `$^X` and `$~X` of zsh, and a `${…}` with an `@`, with one of zsh's flags or with `!`, which names another variable, maybe a list. */
const LISTS = /^(?:@|\w+\[\s*[@(]|[=^~]+[\w@*{]|\{[=^~(!])/;

/** A `&` and a `>` with only the ends of lines that go on between them: a `&>` in bash, and in zsh the end of a command and a `>`. */
const JOINED = /&(?:\\\n)+>/y;

/** The end of a line that goes on, and a character that could still be one of the redirection's own just before it: `>\⏎&` is a `>&` in bash. */
const GOES_ON = /^(?:\\\n)+[<>&|!(]/;

/** What follows a `$` when a line ends and goes on where it decides what the `$` is: right after it, after the `{` of a `${`, after zsh's `=`, `^` or `~`, or before a `[`. bash joins the lines first and zsh doesn't always, as in `"$\⏎{x"`, so where the word ends can't be told. */
const BROKEN = /^(?:[{=^~]*\\\n|\w+(?:\\\n)+\[)/;

/** Whether the target at `i` of a `>&` or a `<&` starts with a `-` that has more after it, as in `2>&--f`. bash takes the `-` alone, as in `2>&-`, and the rest as a word of the command, and zsh takes all of it as the target. */
function closesEarly(command: string, i: number): boolean {
  while (command[i] === " " || command[i] === "\t" || command.startsWith("\\\n", i)) i += command[i] === "\\" ? 2 : 1;
  return command[i] === "-" && i + 1 < command.length && !" \t\n;&|()<>".includes(command[i + 1]!);
}

/** The command in words, operators and redirections, as bash reads it, and where zsh reads one in a way that lets git take more options, as zsh does. It throws Ambiguous for a redirection that they read differently, unless it is told to `guess`. It then reads on, and marks the redirection as unsure when they take different words for its target: `couldStart` gives the words after it that could be the program. For the few that split the rest of the command differently, which nobody writes, it throws even then. */
export function lex(command: string, guess = false): Token[] {
  let doubted = false; // Whether the shells take different words for the target of the redirection that is being read.
  const unsure = (targets: "same target" | "other target") => {
    if (!guess) throw new Ambiguous();
    if (targets === "other target") doubted = true;
  };
  const tokens: Token[] = [];
  const waiting: Redir[] = []; // Heredocs, whose text starts on the next line.
  let word: Word | null = null;
  let i = 0;
  let aimed: Word["target"] = null; // What the next word is to a redirection just before it.
  let open: boolean[] = []; // The unquoted braces open in the word, each with whether it has had a `,` or `..`.
  let dotAt = -1; // How long the word's `raw` was after its last unquoted dot.
  const current = (): Word => {
    if (word === null) {
      word = { kind: "word", text: "", raw: "", quoted: false, expands: false, splits: false, globs: false, target: aimed, braces: false, inner: [] };
      aimed = null;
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
    if (word !== null) tokens.push(word);
    word = null;
  };
  const op = (text: string) => {
    tokens.push({ kind: "op", text });
    aimed = null;
  };
  /**
   * Adds the redirection whose own characters, `text`, are at `i`, and moves
   * past them, to its target. It is unsure of one that bash and zsh read
   * differently, since the words that they take for its number and its target
   * aren't the same, and so not the words that are left for the command.
   */
  const redirect = (text: string): Redir => {
    const before = word;
    doubted = false;
    if (before !== null && /^\d+$/.test(before.raw)) {
      // The number of a file descriptor. zsh takes only one digit, right before the `<` or `>`, and before a `&>` too, where bash takes none.
      if (before.raw.length > 1 || command[i - 1] !== before.raw || text.startsWith("&")) unsure("same target");
      word = null;
    }
    if (before !== null && /^\{[^{},]+\}$/.test(before.raw)) unsure("same target"); // `{fd}>x`, whose `{fd}` is a part of the redirection, but not in the bash of a Mac.
    end();
    i += text.length;
    if (GOES_ON.test(command.slice(i))) throw new Ambiguous();
    const after = command.slice(i, i + 3);
    if (after.startsWith("\\\n")) unsure("same target");
    if (/^!\\\n/.test(after) || (text.includes(">") && /^!(\s|$)/.test(after))) unsure("other target"); // `>! file`, which writes to `file` in zsh and to `!` in bash.
    if (text.startsWith(">>&")) unsure("same target"); // Only zsh has it, with a `|` or a `!` after it too. bash runs no command with it.
    const early = /^[<>]&$/.test(text) && closesEarly(command, i);
    if (early) unsure("other target");
    aimed = text === "<<<" ? "text" : "file";
    const redir: Redir = { kind: "redir", text, unsure: doubted };
    tokens.push(redir);
    if (early) {
      // As bash reads it: the `-` is all of the target, and what follows is a word.
      const dash = current();
      dash.text = dash.raw = "-";
      end();
      i = command.indexOf("-", i) + 1;
      if (/^(?:\\\n)*#/.test(command.slice(i))) throw new Ambiguous(); // bash takes the rest of the line for a comment, and zsh runs it.
    }
    return redir;
  };
  /** Adds the text from `i` to `to` to the word as it is, as something that the shell changes. */
  const expansion = (w: Word, to: number, inner?: string) => {
    w.text += command.slice(i, to);
    w.raw += command.slice(i, to);
    w.expands = true;
    if (inner !== undefined) w.inner.push(inner);
    i = to;
  };
  /** Reads a `$…` at `i` into the word, inside double quotes or outside any. */
  const dollar = (w: Word, inQuotes: boolean) => {
    i++;
    if (BROKEN.test(command.slice(i))) throw new Ambiguous();
    w.text += "$";
    w.raw += "$";
    const next = command[i];
    const lists = LISTS.test(command.slice(i));
    if (lists || (!inQuotes && next !== undefined && /[\w@*#?$!({-]/.test(next))) w.splits = true;
    if (next === "(") {
      const at = closing(command, i + 1, "(", ")");
      const inside = command.slice(i + 1, at);
      return expansion(w, at + 1, inside.startsWith("(") && inside.endsWith(")") ? inside.slice(1, -1) : inside);
    }
    if (next === "{") {
      const at = closing(command, i + 1, "{", "}");
      if (/@|\$[=^~]|\$\{[=^~(!]/.test(command.slice(i, at).replaceAll("\\\n", ""))) w.splits = true;
      return expansion(w, at + 1);
    }
    if (next === "'" && !inQuotes) {
      let at = i + 1;
      while (at < command.length && command[at] !== "'") at += command[at] === "\\" ? 2 : 1;
      if (at >= command.length) throw new Unreadable();
      return expansion(w, at + 1);
    }
    // Bash drops the `$` of `$"…"`, so the word isn't what its text says.
    if (lists || (next !== undefined && /[\w@*#?$!-]/.test(next)) || (next === '"' && !inQuotes)) w.expands = true;
  };
  /** Reads a backtick substitution at `i` into the word. */
  const backtick = (w: Word) => {
    let at = i + 1;
    while (at < command.length && command[at] !== "`") at += command[at] === "\\" ? 2 : 1;
    if (at >= command.length) throw new Unreadable();
    expansion(w, at + 1, command.slice(i + 1, at));
  };
  /** Reads a heredoc's delimiter at `i`, and whether any of it is quoted. It throws Ambiguous for one that nobody writes: on two lines, or with a `$'…'` or a `$"…"`. */
  const delimiterAt = (): { delimiter: string; quoted: boolean } => {
    let delimiter = "";
    let quoted = false;
    let inDouble = false;
    for (; i < command.length; i++) {
      const char = command[i]!;
      const next = command[i + 1];
      if (char === "\\" && next === "\n") {
        if (inDouble || (delimiter === "" && !quoted) || !/^(?:\\\n)+(?:[ \t\n;&|()<>]|$)/.test(command.slice(i))) throw new Ambiguous();
        i++; // Only the command goes on, after the delimiter.
      } else if (!inDouble && char === "$" && (next === "'" || next === '"')) throw new Ambiguous();
      else if (char === '"') {
        inDouble = !inDouble;
        quoted = true;
      } else if (char === "\\" && next !== undefined && (!inDouble || '$`"\\'.includes(next))) {
        delimiter += next;
        quoted = true;
        i++;
      } else if (inDouble) delimiter += char;
      else if (char === "'") {
        const at = command.indexOf("'", i + 1);
        if (at < 0) throw new Unreadable();
        delimiter += command.slice(i + 1, at);
        quoted = true;
        i = at;
      } else if (" \t".includes(char) && delimiter === "" && !quoted) continue;
      else if (" \t\n;&|()<>".includes(char)) break;
      else delimiter += char;
    }
    if (inDouble || (delimiter === "" && !quoted)) throw new Unreadable();
    return { delimiter, quoted };
  };
  while (i < command.length) {
    const char = command[i]!;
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
        const lines = text === "<<-" ? written.map((line) => line.replace(/^\t+/, "")) : written; // The shell takes the tabs, and only tabs, off each line of a `<<-`, its last one too.
        const last = lines.indexOf(heredoc!.delimiter);
        if (last < 0) throw new Unreadable();
        heredoc!.body = lines.slice(0, last).join("\n");
        i += written.slice(0, last + 1).join("\n").length + 1;
      }
      op("\n");
    } else if (char === "#" && word === null) {
      const at = command.indexOf("\n", i);
      op("#");
      i = at < 0 ? command.length : at;
    } else if (char === "&" && command[i + 1] === ">") {
      redirect(["&>>|", "&>>", "&>|"].find((known) => command.startsWith(known, i)) ?? "&>");
    } else if (";&|()".includes(char)) {
      JOINED.lastIndex = i;
      if (JOINED.test(command)) throw new Ambiguous();
      end();
      const text = [";;&", "&&", "||", ";;", ";&", "|&"].find((known) => command.startsWith(known, i)) ?? char;
      op(text);
      i += text.length;
    } else if ((char === "<" || char === ">") && command[i + 1] === "(") {
      const at = closing(command, i + 2, "(", ")");
      expansion(current(), at + 1, command.slice(i + 2, at));
    } else if (char === "<" || char === ">") {
      const text = ["<<<", "<<-", "<<", "<>", "<&", ">>&|", ">>&!", ">>&", ">>|", ">>", ">&|", ">&", ">|"].find((known) => command.startsWith(known, i)) ?? char;
      const redir = redirect(text);
      if (text === "<<" || text === "<<-") {
        aimed = null; // Its delimiter, which is read here and is no word.
        redir.heredoc = { ...delimiterAt(), body: "" };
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
  if (waiting.length > 0) throw new Unreadable();
  while (tokens.length > 0 && tokens.at(-1)!.kind === "op" && (tokens.at(-1) as Op).text === "\n") tokens.pop();
  return tokens;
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

const wordsOf = (tokens: Token[]) => tokens.filter((token): token is Word => token.kind === "word");

/** The words that the program is given, without the files of redirections, which can sit anywhere among them, as in `git 2>x log`. The text after a `<<<` is still among them, since a shell runs it as a command. */
const givenIn = (command: Token[]) => wordsOf(command).filter((word) => word.target !== "file");

/** The words without the text after a `<<<` too, for a program that doesn't run it, as git doesn't. */
const withoutTargets = (words: Word[]) => words.filter((word) => word.target === null);

/** Programs that run a command that their words name, and words of the shell that come before a command. */
const RUNS_ANOTHER = new Set(["env", "command", "exec", "builtin", "eval", "source", ".", "xargs", "sudo", "doas", "nohup", "nice", "time", "timeout", "gtimeout", "stdbuf", "caffeinate", "script", "watch", "parallel", "find", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "osascript", "if", "then", "else", "elif", "do", "while", "until", "!", "{", "coproc", "select", "function", "trap"]);

/** Those of RUNS_ANOTHER that are words of the shell, by which the command after them starts, as after a `(`. */
const SHELL_WORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{"]);

/** How many words of the shell come before a command. */
function shellWordsBefore(words: Word[]): number {
  let count = 0;
  while (count < words.length && SHELL_WORDS.has(words[count]!.raw)) count++;
  return count;
}

/**
 * Whether the words are a `git blame` or a `git grep` and nothing else, so that
 * no later word can start another command, as one can after a word that opens or
 * closes a group. After a word of the shell, such a command is judged only from
 * its words as they are written. RUNS_ANOTHER would read them again without
 * their quotes, and so refuse `do git grep "a$f"`. The words are to be without
 * the targets of redirections, one of which could be called `git`.
 */
function onlySearches(words: Word[]): boolean {
  if (words[0] === undefined || path.basename(words[0].text) !== "git") return false;
  const rest = words.slice(1);
  const sub = rest[commandAt(rest)];
  return sub !== undefined && !sub.expands && (sub.text === "blame" || sub.text === "grep") && !words.some((word) => word.raw === "{" || word.raw === "}");
}

/** The programs that the guard has a word on. */
const GUARDED = ["git", "gh", "hive", "security"];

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

/** What the command in the words is, or null when it is none that the guard has a word on. */
function kindOf(written: Word[]): Kind | null {
  const after = withoutTargets(written.slice(shellWordsBefore(written)));
  const words = onlySearches(after) ? after : written;
  // A `{` of its own opens a group, whose first command is the words after it, as after a `(`. It isn't left to `RUNS_ANOTHER`, which would take each argument for a command too, and so refuse `{ echo "$HOME"; }`.
  let start = 0;
  while (words[start]?.raw === "{") start++;
  const first = words.findIndex((word, at) => at >= start && !isAssignment(word));
  if (first < 0) return null;
  const program = words[first]!;
  if (program.expands) return couldBe(program.raw, GUARDED) ? "hidden" : null;
  const name = path.basename(program.text);
  const rest = words.slice(first + 1);
  if (RUNS_ANOTHER.has(name)) {
    for (const text of runBy(rest)) if (isGuarded(text)) return "hidden";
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

/**
 * The words after an unsure redirection that comes before the command's
 * program, any of which could be that program, as the `x` and the `$GIT` of
 * `>! x $GIT push`. None when the program comes first, as in `echo >! x "$HOME"`,
 * since the words after it are its arguments in each shell. None either after a
 * redirection such as `12>x`, whose target is the same in each: the program is
 * the first word after it, which `kindOf` looks at.
 */
function couldStart(command: Token[]): Word[] {
  const at = command.findIndex((token) => token.kind === "redir" && token.unsure);
  if (at < 0) return [];
  const starts = (word: Word) => SHELL_WORDS.has(word.raw) || isAssignment(word);
  return givenIn(command.slice(0, at)).every(starts) ? givenIn(command.slice(at + 1)) : [];
}

/** What `isGuarded` said of each command, so that each is judged once. A command that runs another has every run of its words judged, and each of those has its own judged again, which without this grows twice as long with each word, as in `nice nice … nice`, and the guard would answer too late. */
const judged = new Map<string, boolean>();

/** What `gitReadsOf` said of each command, by whether a command before it may have moved, so that each is read once. */
const readsSaid = new Map<string, string | null>();

/** What `outside` said of each path, since asking the disk is slow and a command can name one many times. */
const outsideSaid = new Map<string, boolean>();

/** How many characters `isGuarded`, `gitReadsOf` and `gitReadsAfter` may still be given for the command that `judge()` is given, which it sets. A command can name commands within commands, as a wrapper of quoted words, which the guard reads again at each level, so no shape of its words could take more of the guard's time than this. Past it, `isGuarded` says yes to all, the other two refuse, and `judge()` refuses the command, and says why. A guard that answers too late can't say why, and before Claude Code v2.1.295 it refuses nothing. */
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
 *
 * `output`, of the commands in WRITES, writes a file rather than reads one. It
 * has no value here, so that not even `-` is let through, which git takes as
 * the name of a file. Those commands name no options that take the next word:
 * one skipped wrongly, as the `-S` of `--author -S`, would let an `--output`, an
 * `-O` or a path through. Those that do are among the ones that take only the
 * rest of their word, so that an `O` in it isn't taken for `-O`. `-O` itself
 * isn't here, since its file may be one in the card's folder.
 */
const READS: Record<string, { long: [name: string, value: boolean][]; short: string; next: string; attached: string; longValues: string[]; paths?: { long: string[]; short: string }; ends?: boolean }> = {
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
  grep: { long: [], short: "", next: "eABCm", attached: "O", longValues: [], paths: { long: [], short: "f" }, ends: true },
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

/** git's options before its command that point it at other folders or settings, or at other programs: each refused as a word of its own, with `=`, or attached. */
const ELSEWHERE = ["-C", "-c", "--git-dir", "--work-tree", "--config-env", "--exec-path"];

/** Those of git's options before its command that take the next word as their value. */
const TAKES_NEXT = ["--namespace", "--super-prefix", "--attr-source", "--shallow-file"];

/** Where git's command is in the words after `git`, past git's own options. */
function commandAt(rest: Word[]): number {
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) at += TAKES_NEXT.includes(rest[at]!.text) ? 2 : 1;
  return at;
}

/** git's own options in the words after `git`, up to its command at `at`, without the words that they take as their value. */
function optionsBefore(rest: Word[], at: number): Word[] {
  const options: Word[] = [];
  for (let i = 0; i < at && i < rest.length; i += TAKES_NEXT.includes(rest[i]!.text) ? 2 : 1) options.push(rest[i]!);
  return options;
}

/** Programs that run a command with words that they take from stdin or from files, which the guard can't see. */
const WORDS_FROM_ELSEWHERE = new Set(["xargs", "parallel", "find"]);

const NO_FILE = "git reads no message from a file here: give it with `-m 'a message'`, or on stdin, as in `-F - <<'EOF'`";
const NO_BRACES = "Write each word out, with no braces for the shell to expand, as in `git add src/a.ts src/b.ts`";
const NO_PATHSPEC_FILE = "git reads no paths from a file here: name them as words, as in `git restore src/a.ts`, or give them on stdin, as in `--pathspec-from-file=- <<'EOF'`";
const IN_WORKTREE = "git diff compares only what is in the card's folder: name paths inside it, as in `git diff HEAD~1 -- src`";
const FILE_IN_WORKTREE = "git reads only a file in the card's folder here: name one inside it, as in `git grep -f patterns.txt`, with no `cd` before it in the command, or give it on stdin, as in `git grep -f - <<'EOF'`";
const SPELLED_OUT = "Write each option of git out, with no variable, substitution or glob in its name, since the shell could make another option of it. Put a value with one in quotes and right after its option, as in `git commit -m\"$MESSAGE\"`, `git grep -e\"$WORD\"` or `git blame -L\"$FROM,$TO\"`, and start a path with `./`, as in `./\"$FILE\"`. A list, such as `\"$@\"` or `\"${LIST[@]}\"`, isn't taken in quotes either, since the shell makes several words of it";
const NO_OUTPUT = "git writes its output to no file here: leave out `--output`, and read what git prints";
const ORDER_IN_WORKTREE = "git reads a file for the order of a diff only in the card's folder: give `-O` a relative path inside it, as in `git diff -Oorder.txt`, with no `cd` before it in the command";
const WRITTEN_OUT = "Write each word out where git could take it as an option: a path with a folder or a name first, as in `./*.ts` or `src/*.ts`, a commit by its name or hash, and an option by its full name, with no variable or substitution in its place";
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
  if (/[$`]/.test(word.raw) || word.inner.length > 0 || /[*?[]/.test(word.raw) || /\{[^}]*(,|\.\.)[^}]*\}/.test(word.raw)) return true;
  if (word.text.startsWith("/") || word.text.startsWith("~")) return true;
  let said = outsideSaid.get(word.text);
  if (said === undefined) {
    try {
      const root = realpathSync(place.folder);
      const real = realPath(cwd, word.text);
      said = real === null || (real !== root && !real.startsWith(`${root}${path.sep}`));
    } catch {
      said = true;
    }
    outsideSaid.set(word.text, said);
  }
  return said;
}

/** How a command is read. */
interface Reading {
  /** Whether a command before it may have left the folder that the hook was told of, so that a path that git reads can't be judged from there. */
  moved: boolean;
  /**
   * Whether its words come from after a word of the shell and have lost their
   * quotes, though the shell doesn't read them again. That finds a git that
   * isn't seen from the words as they are written. But `git blame` and `git
   * grep`, and an option that a variable could complete, are judged only from
   * those, since a variable in quotes looks here as one without.
   */
  unquoted: boolean;
}

/** git's commands whose only option in READS writes a file. Their `-O` reads one, but only an option can hold it, and `gitReadsIn` refuses a brace expansion in one. */
const WRITES_ONLY = new Set(["log", "show"]);

/** Whether git, whose words start at `from`, has a brace expansion that could make an option that reads a file: in any word of a command that READS has such an option for, or else up to git's command, where it could make another word the command. `last` is where the last word with one is. A brace can make `--output` or `-O` only in a word that starts with one, or in an option, by its name or among its letters, which `gitReadsIn` refuses for `log` and `show`. */
function bracesFrom(words: Word[], from: number, last: number): boolean {
  let at = from;
  while (at < words.length && words[at]!.text.startsWith("-")) at += TAKES_NEXT.includes(words[at]!.text) ? 2 : 1; // As commandAt does, without a copy of the words for each git among them.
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

/** Why a git command, in its words after `git` and its redirections, could read a file outside the card's folder or write what it prints to a file, or null when nothing in it, as it is written, does either. What a variable or a substitution puts later in a word isn't seen. */
function gitReadsIn(words: Word[], redirs: Redir[], place: Place, cwd: string, { moved, unquoted }: Reading): string | null {
  if (redirs.some((redir) => redir.text.startsWith("<") && !redir.text.startsWith("<<"))) return "git takes no stdin from a file: give it as a heredoc, as in `-F - <<'EOF'`.";
  const rest = withoutTargets(words);
  const at = commandAt(rest);
  if (optionsBefore(rest, at).some(({ text }) => ELSEWHERE.some((option) => text.startsWith(option)))) return `${PLAIN_GIT}.`;
  const sub = rest[at];
  const reads = sub === undefined || sub.expands ? undefined : READS[sub.text];
  if (unquoted && reads?.paths !== undefined) return null;
  // Before the loop below, which passes over values. With `ends`, a brace expansion counts only before the `--`, which that loop finds.
  if (reads?.ends ? rest.slice(0, at).some((word) => word.braces) : bracesFrom(rest, 0, rest.findLastIndex((word) => word.braces))) return `${NO_BRACES}.`;
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub.raw, Object.keys(READS)) ? `${PLAIN_GIT}, with its command by its plain name.` : null;
  if (reads === undefined) return null;
  const why = (long: string) => (long === "pathspec-from-file" ? `${NO_PATHSPEC_FILE}.` : long === "no-index" ? `${IN_WORKTREE}, without \`--no-index\`.` : long === "output" ? `${NO_OUTPUT}.` : `${NO_FILE}.`);
  const args = rest.slice(at + 1);
  /** Whether the value of an option in `paths` is a file that git may not read. Without a value, git itself refuses the option. */
  const barred = (value: Word | undefined) => value !== undefined && value.text !== "-" && (moved || outside(value, place, cwd));
  /** Whether the shell could change this part of a word, which is an option's name. */
  const changes = (word: Word, part: string) => !unquoted && word.expands && /[*?[$`]/.test(part);
  let i = 0;
  for (; i < args.length; i++) {
    const { text, expands, splits, braces } = args[i]!;
    if (text === "--" && reads.ends) break;
    if (reads.paths !== undefined && splits) return `${SPELLED_OUT}.`;
    // A word that the shell could make into an option, as a glob that a file named `-F…` matches.
    if (reads.paths !== undefined && expands && /^[$`]/.test(text)) return `${SPELLED_OUT}.`;
    if (expands && /^[*?[{$`<>]/.test(text)) return `${WRITTEN_OUT}.`;
    // An option whose name the shell makes up, which could be `--output`, as `--out{put,}=x` is.
    if (WRITES.includes(sub.text) && expands && /^-(-[^=]*)?[*?[{$`]/.test(text)) return `${WRITTEN_OUT}.`;
    if (text.startsWith("--") && text.length > 2) {
      const eq = text.indexOf("=");
      const name = eq < 0 ? text.slice(2) : text.slice(2, eq);
      if (changes(args[i]!, name)) return `${SPELLED_OUT}.`;
      if (reads.paths?.long.some((long) => long.startsWith(name))) {
        // The next word isn't skipped, since it is an option when this one is the value of the option before it.
        if (barred(eq < 0 ? args[i + 1] : { ...args[i]!, text: text.slice(eq + 1) })) return `${FILE_IN_WORKTREE}.`;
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
        if (changes(args[i]!, letter) && (j === 1 || reads.short !== "" || reads.paths?.short)) return `${SPELLED_OUT}.`;
        if (reads.paths?.short.includes(letter)) {
          if (barred(j === text.length - 1 ? args[++i] : { ...args[i]!, text: text.slice(j + 1) })) return `${FILE_IN_WORKTREE}.`;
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
 * it: those that start at a word that could start one, so that the one after
 * its own options and their values is among them, as in `timeout 10 git …` or
 * `env -i git …`, and each word alone, as for `sh -c '…'`. A word could start
 * one when it names a program that the guard has a word on, when the shell
 * would read it again as more than a plain word, when it sets a variable for
 * the command after it, as `GIT_DIR=…` does for git, quoted or not, since the
 * suffix is joined from the words' texts and so read again unquoted, or when it names a
 * program that the guard reads on its own account, one that gives git words
 * from elsewhere or one that moves to another folder. A plain word of any other
 * name starts nothing that a later word doesn't, so it is passed over: taking
 * each word as a start would make the work grow with the square of the words
 * at each wrapper. Each is also given as it is written, for the programs that
 * don't read their words once more, such as `nice`: with its quotes off, a
 * quoted `'` would hide the words after it. Each is made only as it is read, so
 * that once the guard has spent its budget on the command, no more are made.
 */
function* runBy(words: Word[]): Generator<string> {
  const texts = words.map((word) => word.text);
  const raws = words.map((word) => word.raw);
  for (let at = 0; at < texts.length; at++) {
    const text = texts[at]!;
    const name = path.basename(text);
    if (GUARDED.includes(name) || !/^[\w@%+=:,./-]+$/.test(text) || isAssignment(words[at]!) || /^[A-Za-z_]\w*\+?=/.test(text) || WORDS_FROM_ELSEWHERE.has(name) || MOVES.has(name)) {
      const [asRead, asWritten] = [texts.slice(at).join(" "), raws.slice(at).join(" ")];
      yield asRead;
      if (asWritten !== asRead) yield asWritten;
    }
  }
  yield* texts;
}

/** The programs that change the folder that the commands after them run in. */
const MOVES = new Set(["cd", "pushd", "popd"]);

/** Whether the word names a program that changes the folder. */
const moves = (word: Word) => MOVES.has(path.basename(word.text));

/**
 * Why the command, or one that it runs, has git read a file outside the card's
 * folder or write what it prints to a file, or could, or null when the guard
 * sees nothing in it that does.
 */
function gitReads(tokens: Token[], place: Place, cwd: string, { moved, unquoted }: Reading = { moved: false, unquoted: false }): string | null {
  for (const part of commandsIn(tokens)) {
    const words = givenIn(part);
    const redirs = part.filter((token): token is Redir => token.kind === "redir");
    for (const word of wordsOf(part)) {
      for (const inner of word.inner) {
        const why = gitReadsOf(inner, place, cwd, { moved, unquoted });
        if (why !== null) return why;
      }
    }
    const start = shellWordsBefore(words);
    if (start > 0) {
      const why = gitReadsAfter(words.slice(start), redirs, place, cwd, { moved, unquoted });
      if (why !== null) return why;
      if (onlySearches(withoutTargets(words.slice(start)))) continue;
    }
    const why = gitReadsBy(words, redirs, place, cwd, { moved, unquoted: unquoted || start > 0 });
    if (why !== null) return why;
    const first = words.findIndex((word) => !isAssignment(word));
    if (first >= 0 && (moves(words[first]!) || (RUNS_ANOTHER.has(path.basename(words[first]!.text)) && words.slice(first + 1).some(moves)))) moved = true;
  }
  return null;
}

/**
 * gitReads of the words after a word of the shell, as they are written. The
 * command may not start at the first of them: a redirection can come before it,
 * or in zsh a condition and a group, as in `if [[ -n x ]] { git … }`, or a word
 * such as `noglob`. So each git among them is read, and each program that runs
 * another, but not the target of a redirection, which is no program. Each of
 * them has all of the words after it read, which spends the budget.
 */
function gitReadsAfter(words: Word[], redirs: Redir[], place: Place, cwd: string, { moved, unquoted }: Reading): string | null {
  const start = words.findIndex((word) => !word.target);
  let left = words.reduce((sum, word) => sum + word.raw.length + 1, 0);
  for (const [at, word] of words.entries()) {
    const length = left;
    left -= word.raw.length + 1;
    if (word.target) continue;
    const name = path.basename(word.text);
    if (name === "git" || (RUNS_ANOTHER.has(name) && !SHELL_WORDS.has(name))) {
      budget -= length;
      if (budget < 0) return TOO_MANY;
      const from = words.slice(at);
      const why = gitReadsBy(from, at === start || readsByName(from) ? redirs : [], place, cwd, { moved, unquoted });
      if (why !== null) return why;
      if (at === start && onlySearches(withoutTargets(from))) return null;
    }
    if (moves(word)) moved = true;
  }
  return null;
}

/** Whether a later `git` has one of the commands in READS right after it, but for git's own options. Another may be no command but a word, as in `grep -e git -e merge < README.md`, whose `-e` is no option of git. */
function readsByName(words: Word[]): boolean {
  const rest = withoutTargets(words).slice(1);
  const at = commandAt(rest);
  return rest[at] !== undefined && Object.hasOwn(READS, rest[at].text) && !optionsBefore(rest, at).some((word) => /^-[^-pP]/.test(word.text));
}

/** gitReads of the words and redirections of one command. */
function gitReadsBy(words: Word[], redirs: Redir[], place: Place, cwd: string, reading: Reading): string | null {
  const first = words.findIndex((word) => !isAssignment(word));
  if (first < 0) return null;
  const name = path.basename(words[first]!.text);
  const rest = words.slice(first + 1);
  if (name === "git") return first > 0 ? `${PLAIN_GIT}.` : gitReadsIn(rest, redirs, place, cwd, reading);
  if (!RUNS_ANOTHER.has(name)) return null;
  if (WORDS_FROM_ELSEWHERE.has(name) && rest.some((word) => path.basename(word.text) === "git")) return `Run git on its own, not through ${name}, which gives it words that hive can't see.`;
  if (bracesBehind(withoutTargets(words.slice(first)))) return `${NO_BRACES}.`; // The shell expands no brace in the text after a `<<<`.
  // Read with the text after a `<<<`, since a shell runs it, as in `sh <<< 'git …'`, and without it, since it is none of the words that another program runs.
  const plain = withoutTargets(rest);
  for (const each of plain.length < rest.length ? [rest, plain] : [rest]) {
    for (const text of runBy(each)) {
      const why = gitReadsOf(text, place, cwd, reading);
      if (why !== null) return why;
    }
  }
  return null;
}

/** gitReads of a command given as text, as one that a substitution or another program runs. */
function gitReadsOf(command: string, place: Place, cwd: string, reading: Reading): string | null {
  budget -= command.length;
  if (budget < 0) return TOO_MANY;
  const key = `${reading.moved ? "moved" : "here"} ${reading.unquoted ? "unquoted" : "written"}\n${command}`;
  if (readsSaid.has(key)) return readsSaid.get(key)!;
  let said: string | null;
  try {
    said = gitReads(lex(command), place, cwd, reading);
  } catch {
    said = names(command, ["git"]) ? UNREAD : null;
  }
  readsSaid.set(key, said);
  return said;
}

/** Whether the command, or one that it runs, is one that the guard has a word on. */
function isGuarded(command: string): boolean {
  budget -= command.length;
  if (budget < 0) return true;
  let said = judged.get(command);
  if (said === undefined) {
    said = guards(command);
    judged.set(command, said);
  }
  return said;
}

/** Why a command that `lex` can't read is refused. */
const UNREAD = "hive can't read this command. Write it plainly, with each quote closed and each redirection in a common form, as in `> file`, `>> file`, `2>/dev/null` or `2>&1`, and break no line right after a `$` or in the word that ends a heredoc.";

/** Whether a command that `lex` can't read has the name of one of the programs in it, also with quotes or escapes in the name, or right after a `>&-`, as in `2>&-git`, which bash reads as `2>&- git`. */
function names(command: string, programs: string[]): boolean {
  const bare = command.replace(/\\\n|['"\\]/g, "").replace(/[<>]&[ \t]*-/g, "$& ");
  return programs.some((name) => {
    const named = new RegExp(`(^|[^\\w.-])${name}([^\\w.-]|$)`);
    return named.test(command) || named.test(bare);
  });
}

/** What `isGuarded` says of a command that it hasn't judged yet. */
function guards(command: string): boolean {
  let tokens: Token[];
  try {
    tokens = lex(command);
  } catch (error) {
    if (names(command, GUARDED)) return true;
    if (!(error instanceof Ambiguous)) return false;
    // The shell runs it, and a variable could name one of the programs, as in `$GIT push origin main 12>x`, so it is read once more with a guess. One that can't be guessed at is refused. One that can't be read for another reason, such as a quote that isn't closed, isn't: it is mostly no command, but text that `runBy` took out of its quotes.
    try {
      tokens = lex(command, true);
    } catch (again) {
      return again instanceof Ambiguous;
    }
    for (const part of commandsIn(tokens)) for (const text of runBy(couldStart(part))) if (isGuarded(text)) return true;
  }
  if (wordsOf(tokens).some((word) => word.inner.some(isGuarded))) return true;
  return commandsIn(tokens).some((part) => kindOf(givenIn(part)) !== null);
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
    // gh reads `owner:branch` here as a branch of another owner's repo, and `repo:` in a search as the repo to look in.
    if (long === "head" && value.includes(":")) return `\`${value}\` could pick another repo: give \`--head\` the name of a branch of this repo`;
    if (long === "search" && /repo:/i.test(value)) return `\`${value}\` could pick another repo: give \`--search\` no \`repo:\`, since gh searches this repo by itself`;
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
 * a `git diff`, `git blame --contents` or `git grep -f` of a path outside the
 * folder, or of any path after a `cd`; by the `-O` of `git log`, `git show` or
 * `git diff` with such a path; by a brace expansion, which could make any of
 * these; with stdin from a file; or with `-C`, `-c`, `--git-dir`, `--work-tree`,
 * `--config-env`, `--exec-path` or a variable before it. It also
 * refuses a `git log`, `git show` or `git diff` that writes what it prints to a
 * file, by `--output` in any spelling, with `-` too, or by an option whose name
 * the shell makes up. It doesn't see all that: not an option that a variable, a
 * substitution or an odd form of the shell hides, nor a git that is run by a
 * program or a word of the shell that isn't in RUNS_ANOTHER, such as `flock`
 * or a `for x do` with no `;`, nor a change of folder but by one of MOVES
 * before the git. There, the sandbox is what keeps hive's own files in git's
 * folders, but it keeps few other files from being read. Every other git runs in
 * the sandbox as it is. Then it takes the commands that run outside the sandbox
 * only on their own, in the forms that it knows.
 */
export function judge(input: { command?: unknown; dangerouslyDisableSandbox?: unknown }, place: Place, cwd: string): Verdict {
  if (input.dangerouslyDisableSandbox === true) return { deny: "Every command runs in the sandbox. Run it without dangerouslyDisableSandbox." };
  const { command } = input;
  if (typeof command !== "string") return null;
  judged.clear();
  readsSaid.clear();
  outsideSaid.clear();
  budget = budgetFor(command.length);
  let tokens: Token[];
  try {
    tokens = lex(command);
  } catch {
    return isGuarded(command) ? { deny: UNREAD } : null;
  }
  const reads = gitReads(tokens, place, cwd);
  if (reads !== null) return { deny: reads };
  const parts = commandsIn(tokens);
  const nested = wordsOf(tokens).some((word) => word.inner.some(isGuarded));
  const found = parts.map((part) => kindOf(givenIn(part))).find((kind) => kind !== null);
  if (budget < 0) return { deny: TOO_MANY };
  if (found === undefined && !nested) return null;
  if (found === "security") return { deny: "The keychain is out of an agent's reach." };
  const forms = `These run outside the sandbox only ${ON_ITS_OWN}: ${TEST_FORM}; ${FETCH_FORM}; ${pushForm(place.push)}; and ${GH_FORM}.`;
  const alone = { deny: `Run this ${ON_ITS_OWN}. ${forms}` };
  if (nested || found === "hidden" || parts.length !== 1 || tokens.some((token) => token.kind === "op")) return alone;
  const part = parts[0]!;
  const words = givenIn(part);
  const redirs = part.filter((token): token is Redir => token.kind === "redir");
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

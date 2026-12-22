// A hook that Claude Code runs before each of an agent's commands. The agent's
// commands run in Claude Code's sandbox, but for a few that can't: the tests,
// and the git and gh commands that need a sign-in. Those run with the user's
// full rights, so this takes each of them only in a form that it knows to be
// safe, and refuses any other spelling of them. It also refuses what reaches
// the keychain, and a command that asks to run outside the sandbox. And it
// refuses a git command, in or out of the sandbox, that could read a file
// outside the card's folder, such as by `--pathspec-from-file` or `-F`, or write
// its output to a file, by `--output`.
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

/** Where a session works, and what it may push. */
export interface Place {
  folder: string;
  /** The git folder of `folder` as the session began. */
  gitDir: string;
  /** The git folder that all the repo's worktrees share, where git finds their settings and hooks, as the session began. */
  commonDir: string;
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
  /** Whether the shell would change it: a variable, a substitution, `$'…'`, `$"…"`, a glob, a brace or a tilde. */
  expands: boolean;
  /** Whether the shell could make more words of it: by a variable or a substitution outside double quotes, or one such as `"$@"`, which gives several words in them too. */
  splits: boolean;
  /** The commands that its substitutions run. */
  inner: string[];
}

/** What the shell puts between commands, such as `;`, `&&`, `|`, `(`, a newline or a comment. */
interface Op {
  kind: "op";
  text: string;
}

/** A redirection, with the word that it leads to or from, which is no word of the command. A heredoc has its text instead, once the line after it has been read, and the commands that substitutions in it run, when its delimiter isn't quoted. */
interface Redir {
  kind: "redir";
  text: string;
  target?: Word;
  heredoc?: { delimiter: string; body: string; quoted: boolean; inner: string[] };
}

type Token = Word | Op | Redir;

/**
 * A part of a command that this doesn't know, or can't be sure to read as each
 * shell does, which its message names. bash and zsh have far more shapes than
 * an agent needs, and read some of them differently, so this knows only the
 * common ones, and any other part throws. `unsure` then says whether the
 * command is refused, from its text alone.
 */
class Unreadable extends Error {}

const NOT_CLOSED = "a quote that isn't closed";
const BACKTICK = "a backtick, which is `$(…)` for a substitution, or goes in single quotes";

/** A sum after its `$`, as `((a + (b * 2)))`, whose `<<` starts no heredoc. It has no substitution, and so runs nothing. */
const SUM = /\(\((?:[^()'"`\\$<>]|\$(?![('"`\\])|[<>](?!\()|\((?:[^()'"`\\$<>]|\$(?![('"`\\])|[<>](?!\())*\))*\)\)/;

/** The rest of a `${…}` after its `${`: a variable, with an index, how long it is, or a change to it, of plain text only. */
const VARIABLE = /(?:[#!]?(?:\w+|[@*])(?:\[[\w@*,-]+\])?(?:(?::?[-+=?]|:(?=[\d ])|%%?|##?|\/\/?|\^\^?|,,?)[^$`'"\\{}<>()]*)?|[?#$!-])\}/;

/** Where `pattern` ends in the text when it is there at `at`, or -1. */
function endOf(pattern: RegExp, text: string, at: number): number {
  const here = new RegExp(pattern.source, "y");
  here.lastIndex = at;
  return here.test(text) ? here.lastIndex : -1;
}

/** The command in words, operators and redirections, as each shell reads it. It throws an Unreadable for one that it can't be sure of. */
const lex = (command: string): Token[] => read(command, 0, "command").tokens;

/** The tokens from `start` on, and where they end: of a whole command, of a substitution, up to the `)` that closes it, or of the text of a heredoc, which is one word, read as in double quotes. */
function read(command: string, start: number, what: "command" | "substitution" | "text"): { tokens: Token[]; end: number } {
  const tokens: Token[] = [];
  const waiting: Redir[] = []; // Heredocs, whose text starts on the next line.
  let word: Word | null = null;
  let redirected: Redir | null = null; // A redirection whose target comes next.
  let i = start;
  let depth = 0; // How many `(` are open.
  const current = (): Word => {
    word ??= { kind: "word", text: "", raw: "", quoted: false, expands: false, splits: false, inner: [] };
    return word;
  };
  const end = () => {
    if (word === null) return;
    if (waiting.length > 0 && word.raw.includes("\n")) throw new Unreadable("a word of many lines after a `<<`");
    if (redirected === null) tokens.push(word);
    else redirected.target = word;
    redirected = null;
    word = null;
  };
  /** Ends the word before what can't come between a redirection and its target. */
  const endTarget = () => {
    end();
    if (redirected !== null) throw new Unreadable("a redirection with no file after it");
  };
  /** The words since the last operator. */
  const sinceOp = () => wordsOf(tokens.slice(tokens.findLastIndex((token) => token.kind === "op") + 1));
  /** Adds the text from `i` to `to` to the word as it is, as something that the shell changes. */
  const expansion = (w: Word, to: number, inner?: string) => {
    w.text += command.slice(i, to);
    w.raw += command.slice(i, to);
    w.expands = true;
    if (inner !== undefined) w.inner.push(inner);
    i = to;
  };
  /** Reads a `$…` at `i` into the word, inside double quotes or not. */
  const dollar = (w: Word, inQuotes: boolean) => {
    const next = command[i + 1];
    if (endOf(/\$(?:\w+|[*#?!$-])?\\\n/, command, i) >= 0) throw new Unreadable("a line that goes on after a `$`");
    if (next === "[") throw new Unreadable("a `$[…]`");
    if (!inQuotes && next === '"') throw new Unreadable('a `$"…"`');
    if (!inQuotes && next !== undefined && /[\w@*#?$!({=~^+-]/.test(next)) w.splits = true;
    // In quotes, `$@`, `$more[@]` and `$=more`, the last two of zsh, still give several words, as `${more[@]}` does, and `${!more}` when `more` is one of them.
    if (inQuotes && endOf(/\$(?:[@=~^+]|(?:\w+|[*#?!$-])\[[^\]"]*[@$`]|\{(?:[!@]|\w+\[@))/, command, i) >= 0) w.splits = true;
    if (next === "(") {
      const sum = endOf(SUM, command, i + 1);
      if (sum >= 0) return expansion(w, sum);
      if (command[i + 2] === "(") throw new Unreadable("a `$((` that isn't a plain sum");
      return substitution(w);
    }
    if (next === "{") {
      const at = endOf(VARIABLE, command, i + 2);
      if (at < 0) throw new Unreadable("a `${…}` with more in it than a name and plain text");
      return expansion(w, at);
    }
    if (!inQuotes && next === "'") {
      let at = i + 2;
      while (at < command.length && command[at] !== "'") at += command[at] === "\\" ? 2 : 1;
      if (at >= command.length) throw new Unreadable(NOT_CLOSED);
      return expansion(w, at + 1);
    }
    if (next !== undefined && /[\w@*#?$!=~^+-]/.test(next)) w.expands = true;
    w.text += "$";
    w.raw += "$";
    i++;
  };
  /** Reads a `$(…)`, `<(…)` or `>(…)` at `i` into the word: the commands in it are read as any others, with quotes, comments and heredocs of their own. */
  const substitution = (w: Word) => {
    const at = read(command, i + 2, "substitution").end;
    expansion(w, at + 1, command.slice(i + 2, at));
  };
  /** Reads what is in double quotes into the word, from `i` to the quote that ends it, or for the text of a heredoc, where a `"` is plain, to the end. */
  const doubleQuoted = (w: Word) => {
    while (what === "text" ? i < command.length : command[i] !== '"') {
      if (i >= command.length) throw new Unreadable(NOT_CLOSED);
      const inside = command[i]!;
      if (inside === "\\" && i + 1 < command.length) {
        const next = command[i + 1]!;
        w.text += next === "\n" ? "" : '$`"\\'.includes(next) ? next : `\\${next}`;
        w.raw += command.slice(i, i + 2);
        i += 2;
      } else if (inside === "$") dollar(w, true);
      else if (inside === "`") throw new Unreadable(BACKTICK);
      else {
        w.text += inside;
        w.raw += inside;
        i++;
      }
    }
  };
  if (what === "text") {
    doubleQuoted(current());
    end();
    return { tokens, end: i };
  }
  while (i < command.length) {
    const char = command[i]!;
    if (char === "\\" && command[i + 1] === "\n") {
      i += 2;
    } else if (char === " " || char === "\t") {
      end();
      i++;
    } else if (char === "\n") {
      endTarget();
      i++;
      for (const { text, heredoc } of waiting.splice(0)) {
        const written = command.slice(i).split("\n");
        const lines = text === "<<-" ? written.map((line) => line.replace(/^\t+/, "")) : written; // The shell takes the tabs, and only tabs, off each line of a `<<-`, its last one too.
        const last = lines.indexOf(heredoc!.delimiter);
        if (last < 0) throw new Unreadable("a heredoc whose last word isn't on a line of its own");
        heredoc!.body = lines.slice(0, last).join("\n");
        if (!heredoc!.quoted) {
          // The shell joins such lines before it looks for the last one.
          if (lines.slice(0, last).some((line) => line.endsWith("\\"))) throw new Unreadable("a line that ends in a backslash in a heredoc whose word isn't quoted");
          heredoc!.inner = innerOf(read(heredoc!.body, 0, "text").tokens);
        }
        i += written.slice(0, last + 1).join("\n").length + 1;
      }
      tokens.push({ kind: "op", text: "\n" });
    } else if (char === "#" && word === null) {
      const at = command.indexOf("\n", i);
      tokens.push({ kind: "op", text: "#" });
      i = at < 0 ? command.length : at;
    } else if (char === "&" && command[i + 1] === ">") {
      endTarget();
      const text = command.startsWith("&>>", i) ? "&>>" : "&>";
      redirected = { kind: "redir", text };
      tokens.push(redirected);
      i += text.length;
    } else if (";&|()".includes(char)) {
      endTarget();
      if (char === ")" && depth-- === 0) {
        if (what !== "substitution") throw new Unreadable("a `)` with no `(` before it, as in a `case`");
        // The `)` after a pattern of a `case` closes nothing.
        const words = wordsOf(tokens).map((token) => token.raw);
        const from = words.indexOf("case");
        if (from >= 0 && words.slice(from).some((raw) => raw === "in" || raw === "{")) throw new Unreadable("a `case` in a `$(…)`");
        if (waiting.length > 0) throw new Unreadable("a heredoc that starts on the last line of a `$(…)`");
        checkWords(tokens);
        return { tokens, end: i };
      }
      if (char === "(") {
        depth++;
        const before = sinceOp();
        const isFunction = before.length === 1 && command[i + 1] === ")" && /^[\w-]+$/.test(before[0]!.raw);
        if (command[i + 1] === "(") throw new Unreadable("a `((`");
        if (!isFunction && (plainly(before).length > 0 || tokens.at(-1)?.kind === "redir")) throw new Unreadable("a `(` after a word, which zsh takes for a pattern: put it in quotes");
      }
      const text = [";;&", "&&", "||", ";;", ";&", "|&"].find((op) => command.startsWith(op, i)) ?? char;
      tokens.push({ kind: "op", text });
      i += text.length;
    } else if ((char === "<" || char === ">") && command[i + 1] === "(") {
      substitution(current());
    } else if (char === "<" || char === ">") {
      const before = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      if (before !== null && /^\d+$/.test(before.raw)) word = null; // The number of a file descriptor.
      endTarget();
      const text = ["<<<", "<<-", "<<", "<>", "<&", ">>", ">&", ">|"].find((op) => command.startsWith(op, i)) ?? char;
      i += text.length;
      const redir: Redir = { kind: "redir", text };
      tokens.push(redir);
      if (text === "<<" || text === "<<-") {
        while (command[i] === " " || command[i] === "\t") i++;
        const start = i;
        while (i < command.length && !" \t\n;&|()<>".includes(command[i]!)) i++;
        const raw = command.slice(start, i);
        const delimiter = raw.replace(/['"\\]/g, "");
        if (!/^(\\?[\w.-]+|'[\w.-]+'|"[\w.-]+")$/.test(raw)) throw new Unreadable("a heredoc whose word isn't a plain one, as in `<<'EOF'`");
        redir.heredoc = { delimiter, body: "", quoted: delimiter !== raw, inner: [] };
        waiting.push(redir);
      } else redirected = redir;
    } else if (char === "'") {
      const at = command.indexOf("'", i + 1);
      if (at < 0) throw new Unreadable(NOT_CLOSED);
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
      doubleQuoted(w);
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
      throw new Unreadable(BACKTICK);
    } else {
      const w = current();
      if ("*?[{~".includes(char) && !command.startsWith("{}", i)) w.expands = true;
      w.text += char;
      w.raw += char;
      i++;
    }
  }
  endTarget();
  if (waiting.length > 0) throw new Unreadable("a heredoc with no text");
  if (what === "substitution" || depth > 0) throw new Unreadable("a `(` that isn't closed");
  while (tokens.length > 0 && tokens.at(-1)!.kind === "op" && (tokens.at(-1) as Op).text === "\n") tokens.pop();
  checkWords(tokens);
  return { tokens, end: i };
}

/** Throws an Unreadable for a word of the shell that, after others, starts one more command in zsh and is plain text in bash, as in `if [[ -n $a ]] { git … }`. */
function checkWords(tokens: Token[]) {
  for (const part of commandsIn(tokens)) {
    const words = plainly(wordsOf(part));
    if (words.some(({ raw }) => raw === "{" || raw === "}")) throw new Unreadable("a `{` or `}` after other words, which needs a `;` or a new line before it");
    if (words.some(({ raw }, at) => raw === "]]" && at < words.length - 1)) throw new Unreadable("a command right after a `]]`");
  }
}

/** The commands that the substitutions in the tokens run, in their words, their heredocs and the targets of their redirections. */
const innerOf = (tokens: Token[]) => tokens.flatMap((token) => (token.kind === "word" ? token.inner : token.kind === "redir" ? [...(token.target?.inner ?? []), ...(token.heredoc?.inner ?? [])] : []));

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

/** Those of the programs that run another which read their words once more as a command, each word or all of them joined, as `sh -c` and `eval` do. */
const READS_AGAIN = new Set(["eval", "source", ".", "script", "watch", "parallel", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "osascript"]);

/** Programs that run a command that their words name. Those that aren't in READS_AGAIN run the words after their own options just as the shell gives them. */
const RUNS_ANOTHER = new Set([...READS_AGAIN, "env", "command", "exec", "builtin", "noglob", "nocorrect", "-", "repeat", "xargs", "sudo", "doas", "nohup", "nice", "time", "timeout", "gtimeout", "stdbuf", "caffeinate", "find", "coproc", "select", "function"]);

/** Programs that run none of their words, though an agent may well give them text that names a git command. */
const RUNS_NONE = new Set(["echo", "printf", "cat", "head", "tail", "wc", "ls", "grep", "egrep", "fgrep", "rg", "sed", "awk", "jq", "test", "[", "[[", "for", "export"]);

/** The words of the shell that only come before a command, which is all the words after them. */
const BEFORE = new Set(["{", "}", "always", "if", "then", "else", "elif", "do", "while", "until", "!", "time"]);

/** The words of a command without those of BEFORE that it starts with. A `time` with options stays, since it is a program. */
function plainly(words: Word[]): Word[] {
  let at = 0;
  while (at < words.length && BEFORE.has(words[at]!.raw) && !(words[at]!.raw === "time" && words[at + 1]?.text.startsWith("-"))) at++;
  return words.slice(at);
}

/** The name of the program that a word runs: with no folder, with no `=` before it, by which zsh looks up its path, and in small letters, since a Mac finds `GIT` too. */
const nameOf = (text: string) => path.basename(text.replace(/^=/, "")).toLowerCase();

/** The programs that the guard has a word on. */
const GUARDED = ["git", "gh", "hive", "security"];

/** Whether the text names one of `names` as a word that could be run, with or without a folder before it. */
const mentions = (text: string, names: string[]) => new RegExp(`(^|[^\\w.-])(${names.join("|")})(?![\\w./-])`, "i").test(text);

/** Whether a command that `lex` can't read could run one of `names`, from its text alone, however it writes the name: with quotes, backslashes, joined lines or a pattern in it, or by a variable or a glob in a program's place. */
function unsure(command: string, names: string[]): boolean {
  const bare = command.replace(/\\\n|['"\\]/g, "");
  if ([command, command.replace(/\\[^]/g, " "), bare, bare.replace(/[()]/g, "")].some((text) => mentions(text, names))) return true;
  const program = /(?:^|[;&|(\n`]|[{}!]\s|\b(?:then|do|else|elif|if|while|until|time|always)\s)\s*(?:[A-Za-z_]\w*\+?=\S*\s+)*(?![A-Za-z_]\w*\+?=|\[\[?\s)(?:[^\s;&|()]*[$*?[{~`]|[^\s;&|()]*\/[^\s;&|()]*\()/;
  return program.test(bare.replace(new RegExp(`\\$${SUM.source}`, "g"), "0"));
}

/** Why a command that `lex` can't read is refused, from what it threw. */
const unreadable = (error: unknown) => `hive can't be sure how the shell reads ${error instanceof Unreadable ? error.message : "so many commands within others"}. Leave it out of a command that could run git, gh, hive or security, or run that one on its own.`;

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
function kindOf(all: Word[]): Kind | null {
  const words = plainly(all);
  const first = words.findIndex((word) => !isAssignment(word));
  if (first < 0) return null;
  const program = words[first]!;
  if (program.expands) return couldBe(program.raw, [...GUARDED, ...RUNS_ANOTHER]) ? "hidden" : null;
  const name = nameOf(program.text);
  const rest = words.slice(first + 1);
  if (RUNS_ANOTHER.has(name)) {
    if (name === "env" && splitsText(rest)) return "hidden";
    for (const text of runBy(name, rest)) if (isGuarded(text)) return "hidden";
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

/** What `gitReadsOf` said of each command, by whether a command before it may have moved, so that each is read once. */
const readsSaid = new Map<string, string | null>();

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
 * long ones that take the next word when they have no `=`.
 *
 * `output`, of the commands in WRITES, writes a file rather than reads one. It
 * has no value here, so that not even `-` is let through, which git takes as
 * the name of a file. `log` and `show` name no options that take the next word:
 * one skipped wrongly would let an `--output` through.
 */
const READS: Record<string, { long: [name: string, value: boolean][]; short: string; next: string; attached: string; longValues: string[] }> = {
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
  diff: {
    long: [
      ["no-index", false],
      ["output", false],
    ],
    short: "",
    next: "",
    attached: "",
    longValues: [],
  },
  log: { long: [["output", false]], short: "", next: "", attached: "", longValues: [] },
  show: { long: [["output", false]], short: "", next: "", attached: "", longValues: [] },
};

/** The commands of git that write what they print to a file with `--output`. */
const WRITES = ["diff", "log", "show"];

/** git's options before its command that point it at other folders or settings, or at other programs: each refused as a word of its own, with `=`, or attached. */
const ELSEWHERE = ["-C", "-c", "--git-dir", "--work-tree", "--config-env", "--exec-path"];

/** Those of git's options before its command that take the next word as their value. */
const TAKES_NEXT = ["--namespace", "--super-prefix", "--attr-source", "--shallow-file"];

/** Programs that run a command with words that they take from stdin or from files, which the guard can't see. */
const WORDS_FROM_ELSEWHERE = new Set(["xargs", "parallel", "find"]);

const NO_FILE = "git reads no message from a file here: give it with `-m 'a message'`, or on stdin, as in `-F - <<'EOF'`";
const NO_PATHSPEC_FILE = "git reads no paths from a file here: name them as words, as in `git restore src/a.ts`, or give them on stdin, as in `--pathspec-from-file=- <<'EOF'`";
const IN_WORKTREE = "git diff compares only what is in the card's folder: name paths inside it, as in `git diff HEAD~1 -- src`";
const NO_OUTPUT = "git writes its output to no file here: leave out `--output`, and read what git prints";
const WRITTEN_OUT = "Write each word out where git could take it as an option: a path with a folder or a name first, as in `./*.ts` or `src/*.ts`, a commit by its name or hash, and an option by its full name, with no variable or substitution in its place. Put one that comes later in a word in double quotes, as in `--since=\"$day\"`";
const WRITTEN_DIFF = "Write each commit and path of `git diff` out, by its name or hash, with no variable or substitution in it, not in double quotes either";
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

/** Whether a word that git diff takes as a path names something outside the card's folder, or could. */
function outside(word: Word, place: Place, cwd: string): boolean {
  if (/[$`]/.test(word.raw) || word.inner.length > 0 || /[*?[]/.test(word.raw) || /\{[^}]*(,|\.\.)[^}]*\}/.test(word.raw)) return true;
  if (word.text.startsWith("/") || word.text.startsWith("~")) return true;
  try {
    const root = realpathSync(place.folder);
    const real = realPath(cwd, word.text);
    return real === null || (real !== root && !real.startsWith(`${root}${path.sep}`));
  } catch {
    return true;
  }
}

/** Why a git command, in its words after `git` and its redirections, could read a file outside the card's folder, or write its output to a file, or null when it can do neither. */
function gitReadsIn(rest: Word[], redirs: Redir[], place: Place, cwd: string, moved: boolean): string | null {
  if (redirs.some((redir) => redir.text.startsWith("<") && !redir.text.startsWith("<<"))) return "git takes no stdin from a file: give it as a heredoc, as in `-F - <<'EOF'`.";
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) {
    const text = rest[at]!.text;
    if (ELSEWHERE.some((option) => text.startsWith(option))) return `${PLAIN_GIT}.`;
    at += TAKES_NEXT.includes(text) ? 2 : 1;
  }
  const sub = rest[at];
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub.raw, Object.keys(READS)) ? `${PLAIN_GIT}, with its command by its plain name.` : null;
  const reads = READS[sub.text];
  if (reads === undefined) return null;
  const why = (long: string) => (long === "pathspec-from-file" ? `${NO_PATHSPEC_FILE}.` : long === "no-index" ? `${IN_WORKTREE}, without \`--no-index\`.` : long === "output" ? `${NO_OUTPUT}.` : `${NO_FILE}.`);
  const args = rest.slice(at + 1);
  for (let i = 0; i < args.length; i++) {
    const { text, raw, expands, splits } = args[i]!;
    // git diff takes such a word as a path too, which `outside` refuses in double quotes as well, so advice to quote it would be of no use.
    if (sub.text === "diff" && !text.startsWith("-") && expands && /[$`]/.test(raw)) return `${WRITTEN_DIFF}.`;
    // A word that the shell could make into an option, as a glob that a file named `-F…` matches, or a `~` when HOME is set to one.
    if (expands && /^[*?[{$`<>~]/.test(text)) return `${WRITTEN_OUT}.`;
    // An option whose name the shell makes up, which could be `--output`, as `--out{put,}=x` is, or a word that it could split into more, of which one could be that, as in `HEAD$more`.
    if (WRITES.includes(sub.text) && (splits || (expands && /^-(-[^=]*)?[*?[{$`]/.test(text)))) return `${WRITTEN_OUT}.`;
    if (text.startsWith("--") && text.length > 2) {
      const eq = text.indexOf("=");
      const name = eq < 0 ? text.slice(2) : text.slice(2, eq);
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
      for (let j = 1; j < text.length; j++) {
        const letter = text[j]!;
        if (reads.short.includes(letter)) {
          const value = text.slice(j + 1) === "" ? args[i + 1]?.text : text.slice(j + 1);
          if (value === "-") break;
          return why(letter === "t" ? "template" : "file");
        }
        if (reads.next.includes(letter)) {
          if (j === text.length - 1) i++; // Its value is the next word, which is no option or path.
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
  return null;
}

/** Whether env has an option before its command, `-S`, that has it take the command from one word. */
function splitsText(words: Word[]): boolean {
  for (let at = 0; at < words.length; at++) {
    const { text } = words[at]!;
    if (/^(-[^-]*S|--s)/.test(text)) return true;
    if (!text.startsWith("-") && !/^\w+=/.test(text) && !words[at - 1]?.text.startsWith("-")) return false;
  }
  return false;
}

/**
 * The commands that a program in RUNS_ANOTHER could run, from the words after
 * it. For one in READS_AGAIN, those are all its words joined, and each alone,
 * without their quotes. Any other runs the words from its command's name on, as
 * they are written, with their quotes. That name is the first word that is no
 * option, number or variable set for the command. After an option it could be
 * the option's value, as in `exec -a git …`, so one there counts only when it
 * names a program that this reads, and the next is read too. After the name,
 * each git, or other program that the guard has a word on, is read as well,
 * since a program that isn't known here could run it, but for one in RUNS_NONE.
 *
 * Each is made only as it is read, so that once the guard has spent its budget
 * on the command, no more are made.
 */
function* runBy(program: string, words: Word[]): Generator<string> {
  const from = (at: number) => words.slice(at).map((word) => word.raw).join(" ");
  if (READS_AGAIN.has(program)) {
    yield words.map((word) => word.text).join(" ");
    for (const { text } of words) yield text;
    return;
  }
  if (program === "find") {
    for (let at = 0; at < words.length; at++) if (/^-(exec|ok)(dir)?$/.test(words[at]!.text)) yield from(at + 1);
    return;
  }
  let set = ""; // A variable that is set for the command, which is refused before git.
  let named = false;
  for (let at = 0; at < words.length; at++) {
    const { text, expands } = words[at]!;
    const name = nameOf(text);
    const guarded = GUARDED.includes(name);
    if (named) {
      if (guarded) yield from(at);
    } else if (/^[A-Za-z_]\w*\+?=/.test(text)) set = "SET=1 ";
    else if ((text === "-" || !text.startsWith("-")) && !/^[\d.]+[smhd]?$/.test(text)) {
      const value = words[at - 1]?.text.startsWith("-") === true;
      if (value && !guarded && !expands && !RUNS_ANOTHER.has(name)) continue;
      yield set + from(at);
      if (value) continue;
      if (RUNS_NONE.has(name)) return;
      named = true;
    }
  }
}

/** The commands with git in them that a program that isn't known here could run, as `flock lock git …` or `trap 'git …' EXIT`. */
function* gitIn(words: Word[]): Generator<string> {
  for (let at = 0; at < words.length; at++) {
    const { text } = words[at]!;
    if (nameOf(text) === "git") yield words.slice(at).map((word) => word.raw).join(" ");
    else if (/\s/.test(text) && mentions(text, ["git"])) yield text;
  }
}

/** The programs that change the folder that the commands after them run in. */
const MOVES = new Set(["cd", "pushd", "popd"]);

/**
 * Why the command, or one that it runs, has git read a file outside the
 * card's folder, or could, or null when nothing in it can. `moved` is whether
 * a command before it may have left the folder that the hook was told of, so
 * that a path of git diff can't be judged from there.
 */
function gitReads(tokens: Token[], place: Place, cwd: string, moved = false): string | null {
  for (const part of commandsIn(tokens)) {
    const words = plainly(wordsOf(part));
    for (const inner of innerOf(part)) {
      const why = gitReadsOf(inner, place, cwd, moved);
      if (why !== null) return why;
    }
    const first = words.findIndex((word) => !isAssignment(word));
    if (first < 0) continue;
    const name = nameOf(words[first]!.text);
    const rest = words.slice(first + 1);
    if (name === "git") {
      if (first > 0) return `${PLAIN_GIT}.`;
      const why = gitReadsIn(rest, part.filter((token): token is Redir => token.kind === "redir"), place, cwd, moved);
      if (why !== null) return why;
    } else if (!RUNS_NONE.has(name)) {
      const runs = RUNS_ANOTHER.has(name);
      if (WORDS_FROM_ELSEWHERE.has(name) && rest.some((word) => nameOf(word.text) === "git")) return `Run git on its own, not through ${name}, which gives it words that hive can't see.`;
      if (runs && rest.some((word) => MOVES.has(nameOf(word.text)))) moved = true;
      for (const text of runs ? runBy(name, rest) : gitIn(rest)) {
        const why = gitReadsOf(text, place, cwd, moved);
        if (why !== null) return why;
      }
    }
    if (MOVES.has(name)) moved = true;
  }
  return null;
}

/** gitReads of a command given as text, as one that a substitution or another program runs. */
function gitReadsOf(command: string, place: Place, cwd: string, moved: boolean): string | null {
  budget -= command.length;
  if (budget < 0) return TOO_MANY;
  const key = `${moved ? "moved" : "here"}\n${command}`;
  if (readsSaid.has(key)) return readsSaid.get(key)!;
  let said: string | null;
  try {
    said = gitReads(lex(command), place, cwd, moved);
  } catch (error) {
    said = unsure(command, ["git"]) ? unreadable(error) : null;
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

/** What `isGuarded` says of a command that it hasn't judged yet. */
function guards(command: string): boolean {
  let tokens: Token[];
  try {
    tokens = lex(command);
  } catch {
    return unsure(command, GUARDED);
  }
  if (innerOf(tokens).some(isGuarded)) return true;
  return commandsIn(tokens).some((part) => kindOf(wordsOf(part)) !== null);
}

/** The word, quoted for the shell where it needs to be. */
export function quote(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/** Whether the command runs in the session's own folder, and that still has the git folders that it began with, its own and the shared one. An agent that pointed it at others could have git run the hooks and settings there. */
function inPlace({ folder, gitDir, commonDir }: Place, cwd: string): boolean {
  try {
    if (realpathSync(cwd) !== realpathSync(folder)) return false;
    const dotGit = path.join(folder, ".git");
    const named = statSync(dotGit).isDirectory() ? dotGit : path.resolve(folder, /^gitdir: (.*)$/m.exec(readFileSync(dotGit, "utf8"))![1]!.trim());
    if (realpathSync(named) !== realpathSync(gitDir)) return false;
    // A worktree's git folder names the shared one, where git finds the settings and hooks. A repo's own git folder is that.
    const commondir = path.join(named, "commondir");
    const common = statSync(commondir, { throwIfNoEntry: false }) === undefined ? named : path.resolve(named, readFileSync(commondir, "utf8").trim());
    return realpathSync(common) === realpathSync(commonDir);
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
 * a `git diff` of a path outside the folder; with stdin from a file; or with
 * `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env`, `--exec-path` or a
 * variable before it. It also refuses a `git log`, `git show` or `git diff` that
 * could write what it prints to a file, by `--output` in any spelling, with `-`
 * too, or by a word that the shell could make into that, as `HEAD$more` with no
 * quotes. A command with a part that `lex` doesn't know is refused too when it
 * could run git or another program of GUARDED, by `unsure`. Every other git runs
 * in the sandbox as it is. Then it takes the commands that run outside the
 * sandbox only on their own, in the forms that it knows.
 */
export function judge(input: { command?: unknown; dangerouslyDisableSandbox?: unknown }, place: Place, cwd: string): Verdict {
  if (input.dangerouslyDisableSandbox === true) return { deny: "Every command runs in the sandbox. Run it without dangerouslyDisableSandbox." };
  const { command } = input;
  if (typeof command !== "string") return null;
  judged.clear();
  readsSaid.clear();
  budget = budgetFor(command.length);
  let tokens: Token[];
  try {
    tokens = lex(command);
  } catch (error) {
    return unsure(command, GUARDED) ? { deny: unreadable(error) } : null;
  }
  const reads = gitReads(tokens, place, cwd);
  if (reads !== null) return { deny: reads };
  const parts = commandsIn(tokens);
  const nested = innerOf(tokens).some(isGuarded);
  const found = parts.map((part) => kindOf(wordsOf(part))).find((kind) => kind !== null);
  if (budget < 0) return { deny: TOO_MANY };
  if (found === undefined && !nested) return null;
  if (found === "security") return { deny: "The keychain is out of an agent's reach." };
  const forms = `These run outside the sandbox only ${ON_ITS_OWN}: ${TEST_FORM}; ${FETCH_FORM}; ${pushForm(place.push)}; and ${GH_FORM}.`;
  const alone = { deny: `Run this ${ON_ITS_OWN}. ${forms}` };
  if (nested || found === "hidden" || parts.length !== 1 || tokens.some((token) => token.kind === "op")) return alone;
  const part = parts[0]!;
  const words = wordsOf(part);
  const redirs = part.filter((token): token is Redir => token.kind === "redir");
  const program = words[0]!;
  if (plainly(words).length !== words.length || words.some((word) => word.expands || isAssignment(word)) || program.quoted || program.text !== nameOf(program.text)) return alone;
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
  if (found === "test") return texts.slice(2).join(" ") === "--changed" || texts.slice(2).every((area) => /^\w[\w.-]*(\/\w[\w.-]*)*$/.test(area)) ? null : { deny: `Run the tests as ${TEST_FORM}.` };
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

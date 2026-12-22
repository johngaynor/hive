// A hook that Claude Code runs before each of an agent's commands. The agent's
// commands run in Claude Code's sandbox, but for a few that can't: the tests,
// and the git and gh commands that need a sign-in. Those run with the user's
// full rights, so this takes each of them only in a form that it knows to be
// safe, and refuses any other spelling of them. It also refuses what reaches
// the keychain, and a command that asks to run outside the sandbox. And it
// refuses a git command, in or out of the sandbox, that could read a file
// outside the card's folder, such as by `--pathspec-from-file`, `-F` or `-O`,
// or write one there by `--output`.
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
  /** Whether a `(` stands after it, which zsh takes for a part of it when it is a glob, as in `gi?(N)`. */
  group: boolean;
  /** The redirection that it is the target of, such as `>`, or "" for a word of the command. */
  target: string;
  /** Whether it has a quote or an escape in it. */
  quoted: boolean;
  /** Whether the shell would change it: a variable, a substitution, `$'…'`, `$"…"`, a glob, a brace or a tilde. */
  expands: boolean;
  /** Whether the shell could make more words of it: by a variable or a substitution outside double quotes, by one inside them that isn't in a form known to give one word, or by a `(` after it, which zsh takes for a part of a glob. */
  splits: boolean;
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
  heredoc?: { delimiter: string; body: string; quoted: boolean };
}

type Token = Word | Op | Redir;

/** A command that this can't read, as one with a quote that isn't closed. */
class Unreadable extends Error {}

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

/** A `$` outside double quotes that splits nothing: `$'…'`, `$"…"`, or one that stands for itself at the end of a word. */
const ONE_WORD = /\$(?=['"\s;&|)]|$)/y;

/** A `$` inside double quotes that surely gives one word: `$NAME`, `$1`, `${NAME}`, `$(…)`, or one that stands for itself. Any other form could give more, as `$@`, `${a[@]}`, `${!a}` and zsh's `$a[@]`, `$=a` and `${(f)a}` do. */
const ONE_WORD_QUOTED = /\$(?:[A-Za-z_]\w*(?![\w[]|\\\n)|\d(?!\[|\\\n)|\{(?:[A-Za-z_]\w*|\d+)\}(?!\[|\\\n)|\(|(?=["\s|)/.,\\]))/y;

/** Signs that mean something else together with what comes after them, with a line's end between that the shell takes out: a backslash and a newline. No operator is longer than three, and with no such bound a long run of them would be read again at each. */
const CONTINUED = /([$<>&|;]{1,3})(?:\\\n)+/y;

/** Whether the pattern, one of the two above, matches the command at `at`. */
function matchesAt(pattern: RegExp, command: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(command);
}

/** The word that ends a heredoc, as it is written: up to a space or an operator that isn't quoted. */
const DELIMITER = /(?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s;&|()<>'"\\])*/y;

/** The command in words, operators and redirections, as bash reads it. */
export function lex(command: string): Token[] {
  const tokens: Token[] = [];
  const waiting: Redir[] = []; // Heredocs, whose text starts on the next line.
  let word: Word | null = null;
  let target = ""; // The redirection whose target is still to come.
  let i = 0;
  const current = (): Word => {
    if (word === null) {
      word = { kind: "word", text: "", raw: "", group: false, target, quoted: false, expands: false, splits: false, inner: [] };
      target = "";
    }
    return word;
  };
  const end = () => {
    if (word !== null) tokens.push(word);
    word = null;
  };
  /** Adds the text from `i` to `to` to the word as it is, as something that the shell changes. */
  const expansion = (w: Word, to: number, inner?: string) => {
    w.text += command.slice(i, to);
    w.raw += command.slice(i, to);
    w.expands = true;
    if (inner !== undefined) w.inner.push(inner);
    i = to;
  };
  /** Reads a `$…` at `i` into the word. */
  const dollar = (w: Word) => {
    const next = command[i + 1];
    if (next === "(") {
      const at = closing(command, i + 2, "(", ")");
      const inside = command.slice(i + 2, at);
      return expansion(w, at + 1, inside.startsWith("(") && inside.endsWith(")") ? inside.slice(1, -1) : inside);
    }
    if (next === "{") return expansion(w, closing(command, i + 2, "{", "}") + 1);
    if (next === "'") {
      let at = i + 2;
      while (at < command.length && command[at] !== "'") at += command[at] === "\\" ? 2 : 1;
      if (at >= command.length) throw new Unreadable();
      return expansion(w, at + 1);
    }
    if (next !== undefined && /[\w@*#?$!-]/.test(next)) w.expands = true;
    w.text += "$";
    w.raw += "$";
    i++;
  };
  /** Reads a backtick substitution at `i` into the word. */
  const backtick = (w: Word) => {
    let at = i + 1;
    while (at < command.length && command[at] !== "`") at += command[at] === "\\" ? 2 : 1;
    if (at >= command.length) throw new Unreadable();
    expansion(w, at + 1, command.slice(i + 1, at));
  };
  /** Takes the lines' ends of CONTINUED at `i` out of the command, as the shell does before it reads on. Each has the command copied, which counts in the budget. */
  const join = () => {
    for (;;) {
      CONTINUED.lastIndex = i;
      const found = CONTINUED.exec(command);
      if (found === null) return;
      budget -= command.length;
      if (budget < 0) throw new Unreadable();
      command = command.slice(0, i) + found[1]! + command.slice(i + found[0].length);
    }
  };
  while (i < command.length) {
    join();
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
      tokens.push({ kind: "op", text: "\n" });
    } else if (char === "#" && word === null) {
      const at = command.indexOf("\n", i);
      tokens.push({ kind: "op", text: "#" });
      i = at < 0 ? command.length : at;
    } else if (char === "&" && command[i + 1] === ">") {
      end();
      const text = command.startsWith("&>>", i) ? "&>>" : "&>";
      tokens.push({ kind: "redir", text });
      target = text;
      i += text.length;
    } else if (";&|()".includes(char)) {
      end();
      target = "";
      if (char === "(" && tokens.at(-1)?.kind !== "op") {
        const before = tokens.findLast((token): token is Word => token.kind === "word");
        if (before !== undefined) {
          before.splits = true;
          before.group = true;
        }
      }
      const text = [";;&", "&&", "||", ";;", ";&", "|&"].find((op) => command.startsWith(op, i)) ?? char;
      tokens.push({ kind: "op", text });
      i += text.length;
    } else if ((char === "<" || char === ">") && command[i + 1] === "(") {
      const at = closing(command, i + 2, "(", ")");
      expansion(current(), at + 1, command.slice(i + 2, at));
    } else if (char === "<" || char === ">") {
      const before = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      if (before !== null && /^\d+$/.test(before.raw)) word = null; // The number of a file descriptor.
      end();
      const text = ["<<<", "<<-", "<<", "<>", "<&", ">>", ">&", ">|"].find((op) => command.startsWith(op, i)) ?? char;
      i += text.length;
      const redir: Redir = { kind: "redir", text };
      tokens.push(redir);
      if (text === "<<" || text === "<<-") {
        while (command[i] === " " || command[i] === "\t") i++;
        DELIMITER.lastIndex = i;
        const written = DELIMITER.exec(command)![0];
        i += written.length;
        const raw = written.replace(/\\\n/g, ""); // The shell takes a line's end out here too.
        const delimiter = raw.replace(/['"\\]/g, "");
        if (delimiter === "") throw new Unreadable();
        redir.heredoc = { delimiter, body: "", quoted: delimiter !== raw };
        waiting.push(redir);
      } else target = text;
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
        } else if (inside === "$") {
          join();
          if (!matchesAt(ONE_WORD_QUOTED, command, i)) w.splits = true;
          dollar(w);
        } else if (inside === "`") backtick(w);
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
      if (command[i + 1] === '"') current().expands = true; // `$"…"`, of which bash drops the `$`.
      if (!matchesAt(ONE_WORD, command, i)) current().splits = true;
      dollar(current());
    } else if (char === "`") {
      current().splits = true;
      backtick(current());
    } else {
      const w = current();
      if ("*?[{~".includes(char)) w.expands = true;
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

/** Programs that run a command that their words name, and words of the shell that come before a command. */
const RUNS_ANOTHER = new Set(["env", "command", "exec", "builtin", "eval", "source", ".", "xargs", "sudo", "doas", "nohup", "nice", "time", "timeout", "gtimeout", "stdbuf", "caffeinate", "script", "watch", "parallel", "find", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "osascript", "if", "then", "else", "elif", "do", "while", "until", "!", "{", "coproc", "select", "function"]);

/** Those of RUNS_ANOTHER that are words of the shell, with the command itself after them and no text of one. */
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{"]);

/** Those of RUNS_ANOTHER that join the words after them into one text, which a shell reads again. */
const JOINS_WORDS = new Set(["eval", "watch", "parallel"]);

/** The shells, which run the text that they are given. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh"]);

/** The programs that the guard has a word on. */
const GUARDED = ["git", "gh", "hive", "security"];

/** What a command is, of those that the guard has a word on. `hidden` is one whose name the guard can't be sure of, or one that another program runs. */
type Kind = "fetch" | "push" | "git" | "gh" | "test" | "security" | "hidden";

/** Whether the word sets a variable for the command after it. */
const isAssignment = (word: Word) => /^[A-Za-z_]\w*\+?=/.test(word.raw);

/** Whether a word that the shell changes, by a glob or a brace, could become one of `names`. One with a variable, a substitution or a group after it could become anything. */
function couldBe({ raw, group }: Word, names: string[]): boolean {
  if (group || /[$`]/.test(raw)) return true;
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

/** The text with the escapes that env's `-S` takes for a space or for its end, such as `\_`, as a space. */
const spaced = (text: string) => text.replace(/\\[_tnrfvc]/g, " ");

/** Whether a text has one of `programs` in it, at any depth, also attached to an option, as in `-S'git …'`. It is read with no quotes, escapes or lines' ends that the shell takes out, which could stand anywhere in the name. */
function names(text: string, programs: Iterable<string>): boolean {
  const pattern = new RegExp(`(^|[^\\w.-]|(^|\\s)-\\w+)(${[...programs].join("|")})([^\\w.-]|$)`);
  return [text, spaced(text)].some((written) => pattern.test(written.replace(/\\\n|['"\\]/g, "")));
}

/** The text that the program with that name puts together from the words after it and has read again, or null for any other: all of them for one of JOINS_WORDS, and those from its `-S` on for env. The guard doesn't read it as they do, but refuses one with a name in it that it has a word on. */
function readAgain(name: string, words: Word[]): string | null {
  const given = words.filter((word) => word.target === "").map((word) => word.text);
  if (JOINS_WORDS.has(name)) return given.join(" ");
  if (name !== "env") return null;
  for (let at = 0; at < given.length; at++) {
    const text = given[at]!;
    if (/^--./.test(text)) {
      const option = text.split("=")[0]!;
      if ("--split-string".startsWith(option)) return given.slice(at).join(" ");
      if (option === text && ["--unset", "--chdir", "--argv0"].some((long) => long.startsWith(option))) at++; // Its value.
    } else if (/^-./.test(text) && text !== "--") {
      const [, letter, value] = /^-[^SuCPaLU]*([SuCPaLU])([\s\S]*)$/.exec(text) ?? [];
      if (letter === "S") return given.slice(at).join(" ");
      if (value === "") at++;
    } else if (text !== "-") return null; // The command, or a variable or the `--` before it, after which no option is env's.
  }
  return null;
}

/** What the command in the words is, or null when it is none that the guard has a word on. */
function kindOf(words: Word[]): Kind | null {
  // A `{` of its own opens a group, whose first command is the words after it, as after a `(`. It isn't left to `RUNS_ANOTHER`, which would take each argument for a command too, and so refuse `{ echo "$HOME"; }`.
  let start = 0;
  while (words[start]?.raw === "{") start++;
  const first = words.findIndex((word, at) => at >= start && !isAssignment(word));
  if (first < 0) return null;
  const program = words[first]!;
  if (program.expands) return couldBe(program, GUARDED) ? "hidden" : null;
  const name = path.basename(program.text);
  const rest = words.slice(first + 1);
  if (RUNS_ANOTHER.has(name)) {
    const again = readAgain(name, rest);
    if (again !== null && (names(again, GUARDED) || (name === "env" && again.includes("$")))) return "hidden"; // env puts variables in too.
    for (const text of runBy(name, rest)) if (isGuarded(text)) return "hidden";
    return null;
  }
  if (name === "security") return "security";
  if (name === "gh") return "gh";
  if (name === "hive") return rest[0]?.text === "test" ? "test" : null;
  if (name !== "git") return null;
  if (rest.some((word) => /^--(upload-pack|receive-pack|exec)/.test(word.text))) return "git";
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) at += ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"].includes(rest[at]!.text) ? 2 : 1;
  const sub = rest[at];
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub, ["fetch", "push"]) ? "git" : null;
  return sub.text === "fetch" || sub.text === "push" ? sub.text : null;
}

/** What `isGuarded` said of each command, so that each is judged once. A command that runs another has every run of its words judged, and each of those has its own judged again, which without this grows twice as long with each word, as in `nice nice … nice`, and the guard would answer too late. */
const judged = new Map<string, boolean>();

/** What `gitReadsOf` said of each command, by whether it may run in another folder, so that each is read once. */
const readsSaid = new Map<string, string | null>();

/** What `moves` said of each command, so that each is read once. */
const movesSaid = new Map<string, boolean>();

/** How many characters `isGuarded` and `gitReadsOf`, and before them `moves`, may still be given for the command that `judge()` is given, which it sets. A command can name commands within commands, as a wrapper of quoted words, which the guard reads again at each level, so no shape of its words could take more of the guard's time than this. Past it, `isGuarded` and `moves` say yes to all, `gitReadsOf` refuses, and `judge()` refuses the command, and says why. A guard that answers too late can't say why, and before Claude Code v2.1.295 it refuses nothing. */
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
 * long ones that take the next word when they have no `=`. Last, the options
 * whose value is the path of a file that git reads or writes, which may only
 * be in the card's folder, and only in a git that is all of the command: the
 * long ones and the short ones, each with its value in its own word or in the
 * next. A command with those has nothing in
 * `next` or `longValues`, so that each of its words is read: what looks like
 * an option can be the value of one that isn't listed here, as `-S` is in
 * `--src-prefix -S`, and the word after it is then no value.
 */
const READS: Record<string, { long: [name: string, value: boolean][]; short: string; next: string; attached: string; longValues: string[]; paths?: { long: string[]; short: string } }> = {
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
  diff: { long: [["no-index", false]], short: "", next: "", attached: "SGIUMCBXl", longValues: [], paths: { long: ["output"], short: "O" } },
  log: { long: [], short: "", next: "", attached: "SGIUMCBXlLn", longValues: [], paths: { long: ["output"], short: "O" } },
  show: { long: [], short: "", next: "", attached: "SGIUMCBXlLn", longValues: [], paths: { long: ["output"], short: "O" } },
};

/** What the shell changes, in the name of an option: a variable, a substitution, `$'…'`, `$"…"` or a glob. The name could become any other. */
const CHANGES = /[$`*?[]/;

/** git's options before its command that point it at other folders or settings, or at other programs: each refused as a word of its own, with `=`, or attached. */
const ELSEWHERE = ["-C", "-c", "--git-dir", "--work-tree", "--config-env", "--exec-path"];

/** Those of git's options before its command that take the next word as their value. */
const TAKES_NEXT = ["--namespace", "--super-prefix"];

/** Programs that run a command with words that they take from stdin or from files, which the guard can't see. */
const WORDS_FROM_ELSEWHERE = new Set(["xargs", "parallel", "find"]);

const NO_FILE = "git reads no message from a file here: give it with `-m 'a message'`, or on stdin, as in `-F - <<'EOF'`";
const NO_PATHSPEC_FILE = "git reads no paths from a file here: name them as words, as in `git restore src/a.ts`, or give them on stdin, as in `--pathspec-from-file=- <<'EOF'`";
const IN_WORKTREE = "git diff compares only what is in the card's folder: name paths inside it, as in `git diff HEAD~1 -- src`";
const NO_VARIABLE = "git diff takes no variable or substitution in a revision or a path here, since it could name a file outside the card's folder: write it out, as in `git diff HEAD~1 -- src`.";
const FILE_IN_WORKTREE = "git reads and writes a file by `-O` and `--output` only in the card's folder, and only as a command of its own: give a relative path inside the folder, written out and attached to the option, as in `git log -1 --output=log.txt`, with nothing else in the command.";
const QUOTED = "Put each variable and substitution in double quotes here, in a plain form, as in `--author=\"$NAME\"`, `\"${NAME}\"` or `\"$(…)\"`, and no `(` after a word, since the shell could make more words of any other form, and git an option of one of those.";
const PLAIN_NAME = "Write the name of each of git's options out, with no variable, substitution or glob in it, as in `--author=\"$NAME\"`.";
const PLAIN_GIT = "Run git in the card's own folder, as plain `git <command>`, with no `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env` or `--exec-path`, no variable set before it, and no variable or substitution before its command";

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

/** Whether a word that git takes as a path, as git diff does or as the value of `-O` or `--output`, names something outside the card's folder, or could. */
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

/** Why a git command, in its words after `git` and its redirections, could read a file outside the card's folder, or write one there by `--output`, or null when it can't. `moved` and `alone` are as `gitReads` has them. */
function gitReadsIn(rest: Word[], redirs: Redir[], place: Place, cwd: string, moved: boolean, alone: boolean): string | null {
  if (redirs.some((redir) => redir.text.startsWith("<") && !redir.text.startsWith("<<"))) return "git takes no stdin from a file: give it as a heredoc, as in `-F - <<'EOF'`.";
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) {
    const { text, splits } = rest[at]!;
    if (splits || CHANGES.test(text.split("=")[0]!) || ELSEWHERE.some((option) => text.startsWith(option))) return `${PLAIN_GIT}.`;
    const takesNext = TAKES_NEXT.includes(text);
    if (takesNext && rest[at + 1]?.splits) return `${PLAIN_GIT}.`;
    at += takesNext ? 2 : 1;
  }
  const sub = rest[at];
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub, Object.keys(READS)) ? `${PLAIN_GIT}, with its command by its plain name.` : null;
  if (sub.splits) return QUOTED;
  const reads = READS[sub.text];
  if (reads === undefined) return null;
  const why = (long: string) => (long === "pathspec-from-file" ? `${NO_PATHSPEC_FILE}.` : long === "no-index" ? `${IN_WORKTREE}, without \`--no-index\`.` : `${NO_FILE}.`);
  const args = rest.slice(at + 1);
  let lastOutside: number | undefined;
  /** Whether the path that the option in the word at `i` names, attached to it or as a word of its own, could be outside the card's folder. The words have the targets of redirections among them, as the `1` of `--output 2>&1 x`, so a path of its own could be any word after the option, and none of them may be outside. */
  const refusedPath = (i: number, attached: string | null) => {
    if (!alone) return true;
    if (attached !== null) return outside({ ...args[i]!, text: attached }, place, cwd);
    lastOutside ??= args.findLastIndex((word) => outside(word, place, cwd));
    return lastOutside > i;
  };
  for (let i = 0; i < args.length; i++) {
    const { text, raw, expands } = args[i]!;
    const splits = args[i]!.splits && reads.paths !== undefined;
    // A word that the shell could make into an option, as a glob that a file named `-F…` matches.
    if (expands && /^[*?[{$`<>]/.test(text)) return "Start each path with a folder or a name, as in `./*.ts` or `src/*.ts`, and give no variable or substitution where git could take it as an option.";
    if (text.startsWith("--") && text.length > 2) {
      const eq = text.indexOf("=");
      const name = eq < 0 ? text.slice(2) : text.slice(2, eq);
      if (CHANGES.test(name)) return PLAIN_NAME;
      if (reads.paths?.long.some((long) => long.startsWith(name))) {
        if (splits || refusedPath(i, eq < 0 ? null : text.slice(eq + 1))) return FILE_IN_WORKTREE;
        continue;
      }
      if (splits) return QUOTED;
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
        if (CHANGES.test(letter)) return PLAIN_NAME;
        if (reads.short.includes(letter)) {
          const value = text.slice(j + 1) === "" ? args[i + 1]?.text : text.slice(j + 1);
          if (value === "-") break;
          return why(letter === "t" ? "template" : "file");
        }
        if (reads.paths?.short.includes(letter)) {
          if (splits || refusedPath(i, text.slice(j + 1) || null)) return FILE_IN_WORKTREE;
          break;
        }
        if (reads.next.includes(letter)) {
          if (j === text.length - 1) i++; // Its value is the next word, which is no option or path.
          break;
        }
        if (reads.attached.includes(letter)) break;
      }
      if (splits) return QUOTED;
      continue;
    }
    if (sub.text === "diff" && text !== "--") {
      if (moved) return `${IN_WORKTREE}, from the card's folder, with no \`cd\`, \`env -C\` or what could run a \`cd\`, such as \`eval\` or \`source\`, anywhere in the command.`;
      if (/[$`]/.test(raw)) return NO_VARIABLE;
      if (outside(args[i]!, place, cwd)) return `${IN_WORKTREE}.`;
    }
    if (splits) return QUOTED;
  }
  return null;
}

/**
 * The commands that a program in RUNS_ANOTHER could run, from the words after
 * it: those that start at a word that could start one, so that the one after
 * its own options and their values is among them, as in `timeout 10 git …` or
 * `env -i git …`, and each word alone, as for `sh -c '…'`. A word could start
 * one when it names a program that the guard has a word on, when it isn't a
 * plain word, when it sets a variable for the command after it, as `GIT_DIR=…`
 * does for git, quoted or not, or when it names a program that the guard reads
 * on its own account: env, one that gives git words from elsewhere, one that
 * moves to another folder, or one that joins its words, which counts only where
 * the command itself could be, by `commandAt`. A plain word of any other
 * name starts nothing that a later word doesn't, so it is passed over: taking
 * each word as a start would make the work grow with the square of the words
 * at each wrapper. Each is made only as it is read, so that once the guard has
 * spent its budget on the command, no more are made.
 *
 * The words of a command keep their quotes, since the program is given each as
 * one word, whatever signs of the shell's are in it, and a word that is the
 * target of a redirection isn't given to it, but for the text of a `<<<`. Only
 * a program of JOINS_WORDS, the one with that `name`, has its words read again
 * without quotes. A word of KEYWORDS reads no text at all, so for one, no word
 * is a command by itself.
 *
 * A command can also be attached to an option, as in `script -c'git …'`, so
 * what each option could have attached is among them.
 */
function* runBy(name: string, words: Word[]): Generator<string> {
  const keyword = KEYWORDS.has(name);
  const given = words.filter((word) => word.target === "" || word.target === "<<<");
  const texts = given.map((word) => word.text);
  const raws = given.map((word) => (word.group ? `${word.raw}(` : word.raw)); // So that `lex` reads the same word from it again.
  const command = commandAt(texts);
  for (let at = 0; at < texts.length; at++) {
    const text = texts[at]!;
    if (!keyword) yield* attachedIn(text);
    const own = path.basename(text);
    const variable = /^[A-Za-z_]\w*\+?=/.exec(text)?.[0];
    const starts = JOINS_WORDS.has(own) ? at <= command : own === "env" || MOVES.has(own) || (keyword && RUNS_ANOTHER.has(own));
    if (variable !== undefined) yield [variable, ...raws.slice(at + 1)].join(" "); // Without its value, whose substitutions are read where the word is.
    else if (starts || GUARDED.includes(own) || !PLAIN_WORD.test(text) || WORDS_FROM_ELSEWHERE.has(own)) yield raws.slice(at).join(" ");
  }
  if (JOINS_WORDS.has(name)) yield texts.join(" ");
  if (!keyword) yield* words.map((word) => word.text);
}

/** The last place where the command that a program of RUNS_ANOTHER runs could start: the first word after it that is no option of its own, no value of one, no number and no variable. A word after an option could be its value or the command. */
function commandAt(texts: string[]): number {
  let value = false; // Whether the word before was an option.
  for (const [at, text] of texts.entries()) {
    if (text.startsWith("-")) value = true;
    else if (value || /^\d|^[A-Za-z_]\w*=/.test(text) || text === "{" || BEFORE_COMMAND.has(text)) value = false;
    else return at;
  }
  return texts.length;
}

/** A word that the shell reads again as it is. */
const PLAIN_WORD = /^[\w@%+=:,./-]+$/;

/** Each text that an option could have attached as a command: the value after `=`, or what is after any of its letters, since programs differ in which take one. A value of one word is none, such as the `{}` of `-I{}` or the `*` of `--include='*'`, since it runs nothing with an option or a path. */
function* attachedIn(option: string): Generator<string> {
  if (!option.startsWith("-")) return;
  const values: string[] = [];
  if (option.startsWith("--")) {
    const eq = option.indexOf("=");
    if (eq > 0) values.push(option.slice(eq + 1));
  } else {
    const letters = /^-[A-Za-z0-9]+/.exec(option)?.[0] ?? "";
    if (MANY_WORDS.test(option)) for (let at = 1; at < letters.length; at++) values.push(option.slice(at + 1));
  }
  for (const value of values) if (MANY_WORDS.test(value)) yield value;
}

/** What makes a text more than one word for a shell: a space, an operator, an expansion, or braces with a comma. */
const MANY_WORDS = /[\s;&|<>()$`]|\{[^}]*,/;

/** The programs that change the folder that the commands after them run in. `chdir` is zsh's other name for `cd`. */
const MOVES = new Set(["cd", "chdir", "pushd", "popd"]);

/** The programs that, given a word, have the shell itself run what the guard can't see or doesn't read there: a text or a file, a command under another name, or one for later or for many times. A folder's own name, which some shells take for a `cd` to it, isn't one: the shell of an agent's command doesn't, and `runsElsewhere` counts those that could. */
const COULD_MOVE = new Set(["eval", "source", ".", "alias", "trap", "emulate", "autoload", "zmodload", "mapfile", "readarray", "repeat"]);

/** A variable that names a file, or the folder of one, that a shell runs as it starts, and that could hold a `cd`. */
const STARTS_SHELL = /^(BASH_ENV|ENV|ZDOTDIR|HOME)\+?=/;

/** Words that the shell takes before a command that it runs itself, each with its options. */
const BEFORE_COMMAND = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "time", "command", "builtin", "exec", "coproc", "noglob", "nocorrect"]);

/**
 * Whether anything in the command, at any depth, could change the folder that
 * the shell is in. It counts for all of the command, whatever stands before it:
 * in a loop or a function, what is written later can run first. A word that is
 * only the name of one of MOVES counts wherever it stands, since a redirection
 * or a word of the shell can come before the program.
 */
function moves(command: string): boolean {
  budget -= command.length;
  if (budget < 0) return true;
  let said = movesSaid.get(command);
  if (said === undefined) {
    try {
      said = commandsIn(lex(command)).some((part) => partMoves(wordsOf(part)));
    } catch {
      said = names(command, MOVES);
    }
    movesSaid.set(command, said);
  }
  return said;
}

/** `moves` of one command among those that operators part. */
function partMoves(words: Word[]): boolean {
  if (words.some((word) => MOVES.has(path.basename(word.text)) || STARTS_SHELL.test(word.text) || word.inner.some(moves))) return true;
  let starts = true; // Whether a command could start at the word.
  for (const [at, word] of words.entries()) {
    if (word.raw === "{") starts = true; // Also after the name of a function.
    else if (starts && !isAssignment(word) && !BEFORE_COMMAND.has(word.text) && !(at > 0 && word.text.startsWith("-"))) {
      if (movesItself(word, words.slice(at + 1))) return true;
      starts = false;
    }
  }
  // `.` is left out as a program of RUNS_ANOTHER, since it is a folder in `git add .`, and so are the words before a command of the shell's own, which was read above.
  const runner = words.findIndex((word) => RUNS_ANOTHER.has(path.basename(word.text)) && !BEFORE_COMMAND.has(word.text) && word.text !== "." && word.raw !== "{");
  if (runner < 0) return false;
  for (const text of runBy(path.basename(words[runner]!.text), words.slice(runner + 1))) if (moves(text)) return true;
  return false;
}

/** Whether the shell itself could move by the program with these words after it: one of COULD_MOVE, or one whose name could become any. */
function movesItself(program: Word, args: Word[]): boolean {
  if (program.expands && couldBe(program, [...MOVES])) return true;
  return COULD_MOVE.has(path.basename(program.text)) && args.length > 0;
}

/** The options by which a program runs its command in another folder: the letters, and the long ones, which it also takes shortened. */
const RUNS_ELSEWHERE: Record<string, { short: RegExp; long: string[] }> = {
  env: { short: /^-\w*C/, long: ["--chdir"] },
  sudo: { short: /^-\w*[DRi]/, long: ["--chdir", "--chroot", "--login"] },
};

/** Whether a shell with these words after it could take a folder's name for a `cd` to it, as `/etc/` on a line of its own: fish and csh do, bash does with `-i`, and zsh when it is interactive or reads its stdin, by a letter or by the option's name, in which it takes a `_` anywhere. */
function takesFolders(shell: string, words: Word[]): boolean {
  if (["fish", "csh", "tcsh"].includes(shell)) return true;
  return words.some(({ text }) => /^-[A-Za-z]*[is][A-Za-z]*$/.test(text) || /^(-[A-Za-z]*o)?(interactive|shinstdin)$/i.test(text.replaceAll("_", "")));
}

/** Whether the words have a program that could run its command in another folder. Every option counts as the program's, since nothing here tells where the command starts, but for those after a word that is git, when no word after it names git again: they are git's own. */
function runsElsewhere(words: Word[]): boolean {
  const last = words.findLastIndex((word) => names(word.text, ["git"]));
  const before = last >= 0 && path.basename(words[last]!.text) === "git" ? words.slice(0, last) : words;
  const shell = before.findIndex((word) => SHELLS.has(path.basename(word.text)));
  if (shell >= 0 && takesFolders(path.basename(before[shell]!.text), before.slice(shell + 1))) return true;
  return Object.entries(RUNS_ELSEWHERE).some(([program, { short, long }]) => {
    const at = before.findIndex((word) => path.basename(word.text) === program);
    if (at < 0) return false;
    return before.slice(at + 1).some(({ text, expands }) => {
      if (expands && /^[*?[{$`]/.test(text)) return true;
      const name = text.split("=")[0]!;
      return short.test(text) || (/^--./.test(name) && long.some((option) => option.startsWith(name))) || (text.startsWith("-") && CHANGES.test(name));
    });
  });
}

/** Whether a program of WORDS_FROM_ELSEWHERE, called `name`, runs git: as a word of its own, or in a word that it gives to a shell. parallel is a shell for its words itself. A word that only names git otherwise, as in `xargs grep 'git log'`, is no command. */
function givesGitWords(name: string, rest: Word[]): boolean {
  if (rest.some((word) => path.basename(word.text) === "git")) return true;
  const shell = name === "parallel" || rest.some((word) => RUNS_ANOTHER.has(path.basename(word.text)) && ![".", "!", "{"].includes(word.text));
  return shell && rest.some((word) => names(word.text, ["git"]));
}

/**
 * Why the command, or one that it runs, has git read a file outside the
 * card's folder, or write one there by `--output`, or could, or null when
 * nothing in it can. `moved` is whether the shell, by what `moves` says of the
 * whole command, or the program that runs it, as `env -C`, may have left the
 * folder that the hook was told of, so that a path of git diff can't be judged
 * from there. `alone` is whether these tokens are all that the agent runs, with
 * no operator among them, and no substitution or heredoc, which could hold more
 * commands. Only in a git that is so does a path of `-O` or
 * `--output` count as in the folder, since nothing else in the command could
 * then move it or change what it leads to.
 */
function gitReads(tokens: Token[], place: Place, cwd: string, moved: boolean, alone: boolean): string | null {
  for (const part of commandsIn(tokens)) {
    const words = wordsOf(part);
    for (const word of words) {
      for (const inner of word.inner) {
        const why = gitReadsOf(inner, place, cwd, moved);
        if (why !== null) return why;
      }
    }
    const first = words.findIndex((word) => !isAssignment(word));
    if (first < 0) continue;
    const name = path.basename(words[first]!.text);
    const rest = words.slice(first + 1);
    if (name === "git") {
      if (first > 0) return `${PLAIN_GIT}.`;
      if (words[first]!.splits) return QUOTED;
      const why = gitReadsIn(rest, part.filter((token): token is Redir => token.kind === "redir"), place, cwd, moved, alone);
      if (why !== null) return why;
    } else if (RUNS_ANOTHER.has(name)) {
      if (WORDS_FROM_ELSEWHERE.has(name) && givesGitWords(name, rest)) return `Run git on its own, not through ${name}, which gives it words that hive can't see.`;
      const again = readAgain(name, rest);
      if (again !== null && names(again, ["git"])) return `Run git on its own, not in the text of ${name === "env" ? "env's -S" : name}, which is read again in a way that hive doesn't follow.`;
      const movedThere = moved || runsElsewhere(words);
      for (const text of runBy(name, rest)) {
        const why = gitReadsOf(text, place, cwd, movedThere);
        if (why !== null) return why;
      }
    }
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
    said = gitReads(lex(command), place, cwd, moved, false);
  } catch {
    said = names(command, ["git"]) ? "hive can't read this command. Write it plainly, with each quote closed." : null;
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
    return budget < 0 || names(command, GUARDED);
  }
  if (wordsOf(tokens).some((word) => word.inner.some(isGuarded))) return true;
  return commandsIn(tokens).some((part) => kindOf(wordsOf(part)) !== null);
}

/** The word, quoted for the shell where it needs to be. */
export function quote(text: string): string {
  return PLAIN_WORD.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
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
 * a `git diff` of a path outside the folder; by `-O` or `--output` of `diff`,
 * `log` or `show` with such a path, or with any in a command that has more than
 * that git, the second of which has git write the file; with stdin from a file;
 * or with `-C`, `-c`, `--git-dir`, `--work-tree`, `--config-env`, `--exec-path` or a
 * variable before it. Every other git runs in the sandbox as it is. Then it
 * takes the commands that run outside the sandbox only on their own, in the
 * forms that it knows.
 */
export function judge(input: { command?: unknown; dangerouslyDisableSandbox?: unknown }, place: Place, cwd: string): Verdict {
  if (input.dangerouslyDisableSandbox === true) return { deny: "Every command runs in the sandbox. Run it without dangerouslyDisableSandbox." };
  const { command } = input;
  if (typeof command !== "string") return null;
  judged.clear();
  readsSaid.clear();
  movesSaid.clear();
  budget = budgetFor(command.length);
  const moved = moves(command);
  budget = budgetFor(command.length); // What `moves` spent doesn't count for the rest, which refuses a command that spends it all.
  let tokens: Token[];
  try {
    tokens = lex(command);
  } catch {
    return isGuarded(command) ? { deny: "hive can't read this command. Write it plainly, with each quote closed." } : null;
  }
  const single = !tokens.some((token) => token.kind === "op" || (token.kind === "word" ? token.inner.length > 0 : token.heredoc !== undefined));
  const reads = gitReads(tokens, place, cwd, moved, single);
  if (reads !== null) return { deny: reads };
  const parts = commandsIn(tokens);
  const nested = wordsOf(tokens).some((word) => word.inner.some(isGuarded));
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

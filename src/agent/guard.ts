// A hook that Claude Code runs before each of an agent's commands. The agent's
// commands run in Claude Code's sandbox, but for a few that can't: the tests,
// and the git and gh commands that need a sign-in. Those run with the user's
// full rights, so this takes each of them only in a form that it knows to be
// safe, and refuses any other spelling of them. It also refuses what reaches
// the keychain, and a command that asks to run outside the sandbox. And it
// refuses a git command, in or out of the sandbox, that could read a file
// outside the card's folder, such as by `--pathspec-from-file` or `-F`, or write
// what it prints to a file, by `--output`.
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
  /** Whether the shell would change it: a variable, a substitution, `$'…'`, a glob, a brace or a tilde. */
  expands: boolean;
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
  /** Whether a heredoc with no line that ends it goes on to the end of the command. Else the guard can't read the command as this shell. */
  openHeredocs: boolean;
  /** Whether a heredoc ends at its word as it is written, with its quotes, as at a line `"E"` for `<<"E"`. */
  quotedEnds?: boolean;
}

/** The redirections of every shell. dash has no `<<<`, and runs no command with one. */
const REDIRS = ["<<<", "<<-", "<<", "<>", "<&", "<", ">>", ">&", ">|", ">"];

/** The shells that an agent's own command could run in. A redirection that the guard takes for a word, or a word for a redirection, hides a word of git's from it, so it reads a command as each of them does. */
const SHELLS: Shell[] = [
  // bash, which takes `{fd}`, and from 4.1 on an element of an array, as `{fds[0]}`
  { redirs: ["&>>", "&>", ...REDIRS], descriptor: /^(\d+|\{[A-Za-z_]\w*(\[.*\])?\})$/s, describesBoth: false, endsAtDash: true, ranges: false, openHeredocs: false },
  // The Mac's own bash, 3.2
  { redirs: ["&>>", "&>", ...REDIRS], descriptor: /^\d+$/, describesBoth: false, endsAtDash: true, ranges: false, openHeredocs: false },
  // zsh, which takes a `|` or a `!` after each that writes, and `{fd}`, with letters of any alphabet, but no element of an array
  { redirs: [...["&>>", "&>", ">>&", ">>", ">&", ">"].flatMap((write) => [`${write}|`, `${write}!`]), "&>>", "&>", ">>&", ...REDIRS], descriptor: /^(\d|\{[\p{L}_][\p{L}\p{N}_]*\})$/u, describesBoth: true, endsAtDash: false, ranges: true, openHeredocs: false },
  // dash
  { redirs: REDIRS, descriptor: /^\d$/, describesBoth: false, endsAtDash: false, ranges: false, openHeredocs: false },
];

/** csh, which has no descriptors and no `<<-`. It looks for the end of a `<<-EOF` in a line `-EOF`, which a command written for the others doesn't have. */
const CSH: Shell = { redirs: [">>&!", ">>&", ">>!", ">&!", ">!", ...REDIRS.filter((redir) => redir !== "<<-")], descriptor: /^(?!)/, describesBoth: false, endsAtDash: false, ranges: false, openHeredocs: true };

/** Those that a text could run in when it is given to a program that doesn't plainly run it in one of SHELLS: csh, ksh and fish too, with those of their own redirections that the guard knows. The program could be one of these by another name, as in `env /bin/tcs? -c '…'`, or run it, as script runs the shell that `SHELL` names. There is no end to the ways to do either, so the guard looks for none of them. */
const ANY_SHELLS: Shell[] = [
  ...SHELLS,
  // csh ends a heredoc at its word with its quotes, and is read as ending it without them too, in case one does that
  { ...CSH, quotedEnds: true },
  CSH,
  // ksh, which also moves to a place in a file with `<#` and `>#`
  { redirs: ["<>;", ">;", "<<#", "<##", "<#", ">#", ...REDIRS], descriptor: /^(\d|\{[A-Za-z_]\w*\})$/, describesBoth: false, endsAtDash: false, ranges: false, openHeredocs: false },
  // fish, which has redirections with a `?`, and whose `>|` is a pipe
  { redirs: ["&>>?", "&>>", "&>?", "&>", ">>?", ">?", "<?", ...REDIRS.filter((redir) => redir !== ">|")], descriptor: /^\d+$/, describesBoth: false, endsAtDash: false, ranges: false, openHeredocs: false },
];

/** Whether the program is plainly one of SHELLS, by its name alone or in a folder of the system. */
const isPlainShell = (program: Word) => /^(\/bin\/|\/usr\/bin\/)?(sh|bash|zsh|dash)$/.test(program.text);

/** The text that a program runs itself as one of SHELLS, among its words and the texts that a `<<<` gives it, or null when that isn't plain: the word right after its `-c`, or the text on stdin when it has only options. That text has one line, since a program that the first line runs could read the others from stdin. Anything else that the shell is given, its text could hand to any shell, as in `bash -c './x -c "$0"' '…'`. */
function ranBy(program: Word, words: Word[], onStdin: Word[]): Word | null {
  if (!isPlainShell(program)) return null;
  // The options that take the next word as their value, as in `-euo pipefail` or bash's `-O extglob`. To zsh, `-O` takes none.
  const takesNext = path.basename(program.text) === "zsh" ? /^[-+][A-Za-z]*o$/ : /^([-+][A-Za-z]*[oO]|--(rcfile|init-file))$/;
  for (let at = 0; at < words.length; at++) {
    const { text } = words[at]!;
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(text)) return words[at + 1] ?? null;
    if (!/^[-+]./.test(text) || text === "--") return null;
    if (takesNext.test(text)) at++;
  }
  return onStdin.length === 1 && !onStdin[0]!.text.includes("\n") ? onStdin[0]! : null;
}

/** The shells that read a redirection in ways of their own, such as ksh's `>;` and fish's `>?`. The guard doesn't know them all, so a command given to one of them may have none. */
const OTHER_SHELLS = ["ksh", "fish", "csh", "tcsh"];

/** Whether the program is one of OTHER_SHELLS, also in capitals, which a Mac takes for the same file. */
const isOtherShell = (program: Word) => OTHER_SHELLS.includes(path.basename(program.text).toLowerCase());

/** Those of the shells that could each read the command in a way of its own: one stands for them all when it has no redirection. `any` is whether it could run in any of ANY_SHELLS, and not only in those of the agent's own command. */
const shellsFor = (command: string, any: boolean) => (!/[<>]/.test(command) ? SHELLS.slice(0, 1) : any ? ANY_SHELLS : SHELLS);

/** The command as each shell reads it, with null for one that can't read it, as each is judged by itself: another may still run it. */
const readingsOf = (command: string, any: boolean) =>
  shellsFor(command, any).map((shell) => {
    try {
      return lex(command, shell);
    } catch (error) {
      if (error instanceof Unreadable) return null;
      throw error;
    }
  });

/** A command that a shell can't read, as one with a quote that isn't closed. */
class Unreadable extends Error {}

const CANT_READ = "hive can't read this command. Write it plainly, with each quote closed.";

/** Whether the command has one of the names in it, which is all that can be told of one that can't be read. */
const hasName = (command: string, names: string[]) => names.some((name) => new RegExp(`(^|[^\\w.-])${name}([^\\w.-]|$)`).test(command));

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

/** The command in words, operators and redirections, as the shell reads it. */
function lex(command: string, shell: Shell): Token[] {
  const tokens: Token[] = [];
  const waiting: Redir[] = []; // Heredocs, whose text starts on the next line.
  let targetless: Redir | null = null; // The redirection that the next word is the target of.
  let word: Word | null = null;
  let i = 0;
  let open: boolean[] = []; // The unquoted braces open in the word, each with whether it has had a `,` or `..`.
  let dotAt = -1; // How long the word's `raw` was after its last unquoted dot.
  const current = (): Word => {
    if (word === null) {
      word = { kind: "word", text: "", raw: "", quoted: false, expands: false, range: false, braces: false, inner: [] };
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
  while (i < command.length) {
    const char = command[i]!;
    const direct = "<>&".includes(char) ? shell.redirs.find((text) => past(text) > 0) : undefined;
    const range = shell.ranges && char === "<" ? /^<\d*-\d*>/.exec(command.slice(i, command.indexOf(">", i) + 1)) : null;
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
        // The shell takes the tabs, and only tabs, off each line of a `<<-`, its last one too. ksh takes tabs and spaces off those of a `<<#`, but no more than its first line has.
        const indent = text === "<<-" ? /^\t+/ : text === "<<#" ? new RegExp(`^[ \\t]{0,${/^[ \t]*/.exec(written[0]!)![0].length}}`) : null;
        const lines = indent !== null ? written.map((line) => line.replace(indent, "")) : written;
        const found = lines.indexOf(heredoc!.delimiter);
        if (found < 0 && !shell.openHeredocs) throw new Unreadable();
        const last = found < 0 ? lines.length : found;
        heredoc!.body = lines.slice(0, last).join("\n");
        i += written.slice(0, last + 1).join("\n").length + 1;
      }
      operator("\n");
    } else if (char === "#" && word === null) {
      const at = command.indexOf("\n", i);
      operator("#");
      i = at < 0 ? command.length : at;
    } else if (";&|()".includes(char) && direct === undefined) {
      end();
      const text = [";;&", "&&", "||", ";;", ";&", "|&"].find((op) => command.startsWith(op, i)) ?? char;
      operator(text);
      i += text.length;
    } else if ((char === "<" || char === ">") && command[i + 1] === "(") {
      const at = closing(command, i + 2, "(", ")");
      expansion(current(), at + 1, command.slice(i + 2, at));
    } else if (range !== null) {
      const w = current();
      expansion(w, i + range[0].length);
      w.range = true;
    } else if (direct !== undefined) {
      const redir: Redir = { kind: "redir", text: direct };
      const before = word as Word | null; // The functions above change it, which TypeScript doesn't see.
      if ((char !== "&" || shell.describesBoth) && before !== null && shell.descriptor.test(before.raw)) {
        redir.descriptor = before;
        word = null;
      }
      end();
      i = past(direct);
      tokens.push(redir);
      const heredoc = direct.startsWith("<<") && direct !== "<<<";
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
        const unquoted = raw.replace(/['"\\]/g, "");
        if (unquoted === "") throw new Unreadable();
        redir.heredoc = { delimiter: shell.quotedEnds ? raw : unquoted, body: "", quoted: unquoted !== raw };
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
        } else if (inside === "$") dollar(w);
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
      dollar(current());
    } else if (char === "`") {
      backtick(current());
    } else {
      const w = current();
      if ("*?[{~".includes(char)) w.expands = true;
      brace(w, char);
      w.text += char;
      w.raw += char;
      i++;
    }
  }
  end();
  if (waiting.length > 0 && !shell.openHeredocs) throw new Unreadable();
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

const redirsOf = (tokens: Token[]) => tokens.filter((token): token is Redir => token.kind === "redir");

/** The commands that the substitutions run, in the words, and in the descriptors and the targets of the redirections. */
const innerOf = (tokens: Token[]) => tokens.flatMap((token) => (token.kind === "word" ? token.inner : token.kind === "redir" ? [...(token.descriptor?.inner ?? []), ...(token.target?.inner ?? [])] : []));

/** The texts that a `<<<` gives a command on stdin, which a shell or xargs runs as it does its words. */
const hereStrings = (tokens: Token[]) => redirsOf(tokens).flatMap(({ text, target }) => (text === "<<<" && target !== undefined ? [target] : []));

/** Programs that run a command that their words name, and words of the shell that come before a command. */
const RUNS_ANOTHER = new Set(["env", "command", "exec", "builtin", "eval", "source", ".", "xargs", "sudo", "doas", "nohup", "nice", "time", "timeout", "gtimeout", "stdbuf", "caffeinate", "script", "watch", "parallel", "find", "sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh", "osascript", "if", "then", "else", "elif", "do", "while", "until", "!", "{", "coproc", "select", "function"]);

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

/** What the command in the tokens is, or null when it is none that the guard has a word on. `own` is whether it is of the agent's own command, and not one within it. */
function kindOf(part: Token[], own = false): Kind | null {
  const words = wordsOf(part);
  // A `{` of its own opens a group, whose first command is the words after it, as after a `(`. It isn't left to `RUNS_ANOTHER`, which would take each argument for a command too, and so refuse `{ echo "$HOME"; }`.
  let start = 0;
  while (words[start]?.raw === "{") start++;
  const first = words.findIndex((word, at) => at >= start && !isAssignment(word));
  if (first < 0) return null;
  const program = words[first]!;
  // The agent's own shell leaves a `{fd}` as it is, where it takes none for a descriptor. In a command within, csh would make `{git}` into `git`, and xargs or find put a name in place of it.
  if (own && /^\{[A-Za-z_]\w*(\[\w*\])?\}$/.test(program.raw)) return null;
  if (program.expands) return couldBe(program.raw, GUARDED) ? "hidden" : null;
  const name = path.basename(program.text);
  const rest = words.slice(first + 1);
  if (RUNS_ANOTHER.has(name)) {
    const onStdin = hereStrings(part);
    const ran = ranBy(program, rest, onStdin);
    for (const text of runBy([...rest, ...onStdin])) if (isGuarded(text, text !== ran?.text)) return "hidden";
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

/** What `isGuarded` said of each command, by whether it could run in any shell, so that each is judged once. A command that runs another has every run of its words judged, and each of those has its own judged again, which without this grows twice as long with each word, as in `nice nice … nice`, and the guard would answer too late. */
const judged = new Map<string, boolean>();

/** What `gitReadsOf` said of each command, by whether a command before it may have moved and whether it could run in any shell, so that each is read once. */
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
const NO_BRACES = "Write each word out, with no braces for the shell to expand, as in `git add src/a.ts src/b.ts`";
const NO_PATHSPEC_FILE = "git reads no paths from a file here: name them as words, as in `git restore src/a.ts`, or give them on stdin, as in `--pathspec-from-file=- <<'EOF'`";
const IN_WORKTREE = "git diff compares only what is in the card's folder: name paths inside it, as in `git diff HEAD~1 -- src`";
const NO_OUTPUT = "git writes its output to no file here: leave out `--output`, and read what git prints";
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

/** Whether a word that git diff takes as a path names something outside the card's folder, or could. */
function outside(word: Word, place: Place, cwd: string): boolean {
  if (/[$`]/.test(word.raw) || word.inner.length > 0 || word.range || /[*?[]/.test(word.raw) || /\{[^}]*(,|\.\.)[^}]*\}/.test(word.raw)) return true;
  if (word.text.startsWith("/") || word.text.startsWith("~")) return true;
  try {
    const root = realpathSync(place.folder);
    const real = realPath(cwd, word.text);
    return real === null || (real !== root && !real.startsWith(`${root}${path.sep}`));
  } catch {
    return true;
  }
}

/** git's commands whose only option in READS writes a file. */
const WRITES_ONLY = new Set(["log", "show"]);

/** Whether git, whose words start at `from`, has a brace expansion that could make an option that reads a file: in any word of a command that READS has such an option for, or else up to git's command, where it could make another word the command. `last` is where the last word with one is. A brace can make `--output` only in a word that starts with one or has one in an option's name, which `gitReadsIn` refuses for `log` and `show`. */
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

/** Why a git command, in its words after `git` and its redirections, could read a file outside the card's folder or write what it prints to a file, or null when nothing in it, as it is written, does either. What a variable or a substitution puts later in a word isn't seen. */
function gitReadsIn(rest: Word[], redirs: Redir[], place: Place, cwd: string, moved: boolean): string | null {
  if (redirs.some((redir) => redir.text.startsWith("<") && !redir.text.startsWith("<<"))) return "git takes no stdin from a file: give it as a heredoc, as in `-F - <<'EOF'`.";
  let at = 0;
  while (at < rest.length && rest[at]!.text.startsWith("-")) {
    const text = rest[at]!.text;
    if (ELSEWHERE.some((option) => text.startsWith(option))) return `${PLAIN_GIT}.`;
    at += TAKES_NEXT.includes(text) ? 2 : 1;
  }
  if (bracesFrom(rest, 0, rest.findLastIndex((word) => word.braces))) return `${NO_BRACES}.`; // Before the loop below, which passes over values.
  const sub = rest[at];
  if (sub === undefined) return null;
  if (sub.expands) return couldBe(sub.raw, Object.keys(READS)) ? `${PLAIN_GIT}, with its command by its plain name.` : null;
  const reads = READS[sub.text];
  if (reads === undefined) return null;
  const why = (long: string) => (long === "pathspec-from-file" ? `${NO_PATHSPEC_FILE}.` : long === "no-index" ? `${IN_WORKTREE}, without \`--no-index\`.` : long === "output" ? `${NO_OUTPUT}.` : `${NO_FILE}.`);
  const args = rest.slice(at + 1);
  for (let i = 0; i < args.length; i++) {
    const { text, expands } = args[i]!;
    // A word that the shell could make into an option, as a glob that a file named `-F…` matches.
    if (expands && /^[*?[{$`<>]/.test(text)) return `${WRITTEN_OUT}.`;
    // An option whose name the shell makes up, which could be `--output`, as `--out{put,}=x` is.
    if (WRITES.includes(sub.text) && expands && /^-(-[^=]*)?[*?[{$`]/.test(text)) return `${WRITTEN_OUT}.`;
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

/**
 * The commands that a program in RUNS_ANOTHER could run, from the words after
 * it: those that start at a word that could start one, so that the one after
 * its own options and their values is among them, as in `timeout 10 git …` or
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

/**
 * Why the command, or one that it runs, has git read a file outside the card's
 * folder or write what it prints to a file, or could, or null when the guard
 * sees nothing in it that does. `moved` is whether a command before it may have
 * left the folder that the hook was told of, so that a path of git diff can't
 * be judged from there. `any` is whether the command could run in any shell,
 * and so its substitutions too.
 */
function gitReads(tokens: Token[], place: Place, cwd: string, moved = false, any = false): string | null {
  for (const part of commandsIn(tokens)) {
    const words = wordsOf(part);
    for (const inner of innerOf(part)) {
      const why = gitReadsOf(inner, place, cwd, moved, any);
      if (why !== null) return why;
    }
    const first = words.findIndex((word) => !isAssignment(word));
    if (first < 0) continue;
    const name = path.basename(words[first]!.text);
    const rest = words.slice(first + 1);
    const onStdin = hereStrings(part);
    const ran = ranBy(words[first]!, rest, onStdin);
    const otherShell = isOtherShell(words[first]!);
    if (RUNS_ANOTHER.has(name) || otherShell) rest.push(...onStdin);
    if (otherShell && rest.some((word) => /[<>]/.test(word.text))) return `hive can't tell how ${name} reads a \`<\` or a \`>\`. Run the command in bash, or give it to ${name} with neither in it.`;
    if (name === "git") {
      if (first > 0) return `${PLAIN_GIT}.`;
      const why = gitReadsIn(rest, redirsOf(part), place, cwd, moved);
      if (why !== null) return why;
    } else if (RUNS_ANOTHER.has(name)) {
      if (WORDS_FROM_ELSEWHERE.has(name) && rest.some((word) => path.basename(word.text) === "git")) return `Run git on its own, not through ${name}, which gives it words that hive can't see.`;
      if (bracesBehind([words[first]!, ...rest])) return `${NO_BRACES}.`;
      for (const text of runBy(rest)) {
        const why = gitReadsOf(text, place, cwd, moved, text !== ran?.text);
        if (why !== null) return why;
      }
    }
    if (MOVES.has(name) || (RUNS_ANOTHER.has(name) && rest.some((word) => MOVES.has(path.basename(word.text))))) moved = true;
  }
  return null;
}

/** gitReads of a command given as text, as one that a substitution or another program runs. */
function gitReadsOf(command: string, place: Place, cwd: string, moved: boolean, any: boolean): string | null {
  budget -= command.length;
  if (budget < 0) return TOO_MANY;
  const key = `${moved ? "moved" : "here"} ${any ? "any" : "own"}\n${command}`;
  if (readsSaid.has(key)) return readsSaid.get(key)!;
  budget -= command.length * (shellsFor(command, any).length - 1);
  let said: string | null = null;
  for (const tokens of readingsOf(command, any)) said ??= tokens !== null ? gitReads(tokens, place, cwd, moved, any) : hasName(command, ["git"]) ? CANT_READ : null;
  readsSaid.set(key, said);
  return said;
}

/** Whether the command, or one that it runs, is one that the guard has a word on. */
function isGuarded(command: string, any: boolean): boolean {
  budget -= command.length;
  if (budget < 0) return true;
  const key = `${any ? "any" : "own"}\n${command}`;
  let said = judged.get(key);
  if (said === undefined) {
    budget -= command.length * (shellsFor(command, any).length - 1);
    said = guards(command, any);
    judged.set(key, said);
  }
  return said;
}

/** What `isGuarded` says of a command that it hasn't judged yet. */
function guards(command: string, any: boolean): boolean {
  return readingsOf(command, any).some((tokens) => (tokens === null ? hasName(command, GUARDED) : innerOf(tokens).some((inner) => isGuarded(inner, any)) || commandsIn(tokens).some((part) => kindOf(part) !== null)));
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
 * a `git diff` of a path outside the folder; by a brace expansion, which could
 * make any of these; with stdin from a file; or with `-C`, `-c`, `--git-dir`,
 * `--work-tree`, `--config-env`, `--exec-path` or a variable before it. It also
 * refuses a `git log`, `git show` or `git diff` that writes what it prints to a
 * file, by `--output` in any spelling, with `-` too, or by an option whose name
 * the shell makes up. It doesn't see all that: not an option that a variable, a
 * substitution or an odd form of the shell hides, nor a git that is run by a
 * program or a word of the shell that isn't in RUNS_ANOTHER, such as `flock`,
 * `trap` or a `for x do` with no `;`. There, the sandbox is what keeps hive's
 * own files in git's folders. Every other git runs in the sandbox as it is. Then
 * it takes the commands that run outside the sandbox only on their own, in the
 * forms that it knows. Where shells read the command in different ways, it is
 * refused when any of those readings is.
 */
export function judge(input: { command?: unknown; dangerouslyDisableSandbox?: unknown }, place: Place, cwd: string): Verdict {
  if (input.dangerouslyDisableSandbox === true) return { deny: "Every command runs in the sandbox. Run it without dangerouslyDisableSandbox." };
  const { command } = input;
  if (typeof command !== "string") return null;
  judged.clear();
  readsSaid.clear();
  budget = budgetFor(command.length);
  const verdicts = readingsOf(command, false).map((tokens) => (tokens !== null ? judgeReading(tokens, place, cwd) : hasName(command, GUARDED) ? { deny: CANT_READ } : null));
  return verdicts.find((verdict) => verdict !== null && "deny" in verdict) ?? verdicts[0]!;
}

/** What `judge()` says of the command as one shell reads it. */
function judgeReading(tokens: Token[], place: Place, cwd: string): Verdict {
  const reads = gitReads(tokens, place, cwd);
  if (reads !== null) return { deny: reads };
  const parts = commandsIn(tokens);
  const nested = innerOf(tokens).some((inner) => isGuarded(inner, false));
  const found = parts.map((part) => kindOf(part, true)).find((kind) => kind !== null);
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

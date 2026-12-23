// Where the user's keys, sign-ins and what they typed are, which neither the
// agents' commands, in Claude Code's sandbox, nor the tests, in hive's, may read.

import path from "node:path";
import { ownClaudeFolder } from "./billing.ts";

/** The value of a variable that names a folder, without a trailing `/`, or undefined when it is unset, empty or not an absolute path, which gh, git and Claude Code don't go by either. */
function folderIn(value: string | undefined): string | undefined {
  return value !== undefined && path.isAbsolute(value) ? value.replace(/(?<=.)\/+$/, "") : undefined;
}

/** Where the user has moved gh's folder, git's stored passwords and Claude Code's folder, by GH_CONFIG_DIR, XDG_CONFIG_HOME and their own CLAUDE_CONFIG_DIR in hive's environment, each where that is set. */
export function movedIn(env: NodeJS.ProcessEnv): { gh?: string; gitCredentials?: string; claude?: string } {
  const xdg = folderIn(env.XDG_CONFIG_HOME);
  return {
    gh: folderIn(env.GH_CONFIG_DIR) ?? (xdg && path.join(xdg, "gh")),
    gitCredentials: xdg && path.join(xdg, "git", "credentials"),
    claude: folderIn(ownClaudeFolder(env)),
  };
}

/**
 * Where keys, sign-ins and what the user typed are, which no command in the
 * agents' sandbox may read, nor the tests in theirs on a Mac: hive's own; those of ssh
 * and gh; git's stored passwords (`~/.netrc`, `~/.git-credentials`,
 * `~/.config/git/credentials`); the tokens of npm, Docker and Kubernetes; the
 * sign-ins of AWS, Google Cloud, Azure, Okta, Vault and Terraform; the keys of
 * GnuPG; the passwords of PostgreSQL and PyPI; Claude Code's own sign-in, history
 * and transcripts; and the shell's history. Git in the sandbox could otherwise
 * read them by an option that names a file, which the guard also refuses. The
 * sandbox covers only commands, so SECRETS keeps the Read tool from the keys.
 * Where the user has moved them, as the environment says, they are hidden
 * there too: gh's folder at `GH_CONFIG_DIR`, or else `$XDG_CONFIG_HOME/gh`;
 * git's `$XDG_CONFIG_HOME/git/credentials`; and the sign-in, `.claude.json`,
 * history and transcripts in the user's own `CLAUDE_CONFIG_DIR`, also when
 * hive runs in a chat on an account, which hands it on. The folder of an
 * account that a chat or a session gets is in `~/.hive`. A path starts with
 * `~/` at its default place, and one that ends in `*` stands for every path
 * that starts with the rest.
 */
export function hidden(env: NodeJS.ProcessEnv = process.env): string[] {
  const { gh, gitCredentials, claude } = movedIn(env);
  const own = claude === undefined ? [] : [".credentials.json*", ".claude.json", "history.jsonl", "projects"].map((file) => path.join(claude, file));
  return [...HIDDEN, ...(gh === undefined ? [] : [gh]), ...(gitCredentials === undefined ? [] : [gitCredentials]), ...own];
}

/** Those of hidden at their default places. */
const HIDDEN = [
  "~/.hive",
  "~/.ssh",
  "~/.config/gh",
  "~/.netrc",
  "~/.git-credentials",
  "~/.config/git/credentials",
  "~/.npmrc",
  "~/.docker/config.json",
  "~/.kube/config",
  "~/.aws",
  "~/.config/gcloud",
  "~/.azure",
  "~/.okta",
  "~/.vault-token",
  "~/.terraform.d",
  "~/.terraformrc",
  "~/.gnupg",
  "~/.pgpass",
  "~/.pypirc",
  "~/.claude.json",
  "~/.claude/.credentials.json*",
  "~/.claude/history.jsonl",
  "~/.claude/projects",
  "~/.zsh_history",
  "~/.bash_history",
  "~/.zsh_sessions",
];

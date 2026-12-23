// Where the user's keys, sign-ins and what they typed are, which neither the
// agents' commands, in Claude Code's sandbox, nor the tests, in hive's, may read.

import path from "node:path";
import { ownClaudeFolder } from "./billing.ts";

/** The value of a variable that names a folder, without a trailing `/`, or undefined when it is unset, empty or not an absolute path, which gh, git and Claude Code don't go by either. */
function folderIn(value: string | undefined): string | undefined {
  return value !== undefined && path.isAbsolute(value) ? value.replace(/(?<=.)\/+$/, "") : undefined;
}

/** Where GH_CONFIG_DIR, XDG_CONFIG_HOME and CLAUDE_CONFIG_DIR in hive's environment have moved gh's folder, git's stored passwords and Claude Code's folder, each where that is set. In a chat on an account, Claude Code has two: the account's, which can be a link out of `~/.hive`, and the user's own, if any. */
export function movedIn(env: NodeJS.ProcessEnv): { gh?: string; gitCredentials?: string; claude: string[] } {
  const xdg = folderIn(env.XDG_CONFIG_HOME);
  const claude = [env.CLAUDE_CONFIG_DIR, ownClaudeFolder(env)].map(folderIn).filter((folder) => folder !== undefined);
  return {
    gh: folderIn(env.GH_CONFIG_DIR) ?? (xdg && path.join(xdg, "gh")),
    gitCredentials: xdg && path.join(xdg, "git", "credentials"),
    claude: [...new Set(claude)],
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
 * history and transcripts in `CLAUDE_CONFIG_DIR`. In a chat on an account that
 * is the account's folder in `~/.hive`, whose files are named too, since it can
 * be a link to somewhere else, and so are those in the user's own, which the
 * chat hands on. A path starts with `~/` at its default place, and one that
 * ends in `*` stands for every path that starts with the rest.
 */
export function hidden(env: NodeJS.ProcessEnv = process.env): string[] {
  const { gh, gitCredentials, claude } = movedIn(env);
  const claudes = claude.flatMap((folder) => [".credentials.json*", ".claude.json", "history.jsonl", "projects"].map((file) => path.join(folder, file)));
  return [...HIDDEN, ...(gh === undefined ? [] : [gh]), ...(gitCredentials === undefined ? [] : [gitCredentials]), ...claudes];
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

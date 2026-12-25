// Which chats a space has, what each is called, and the command that each runs.
// It imports nothing of Herdr's, so that the tests can run it.

/** The label on a chat's terminal. Its value is the folder of the space that the chat is in. */
export const LABEL = "hive.chat";
/** The title that a chat's terminal takes once Claude Code has ended in it, for the second that it is still there. */
export const ENDED = "hive: chat ended";
/**
 * The command of a chat that starts with what the file at `prompt` holds by
 * then, added to Claude Code's own prompt. With no such file, or nothing in it,
 * the chat starts without.
 *
 * By way of your shell, since an app opened from the Dock has none of what the
 * shell's own files set.
 *
 * Only after those files is the keychain asked for your Linear key, since they
 * may have set one. That is in an sh, as your shell may be one with another
 * syntax, such as fish. The key goes in the environment and nowhere else: what
 * a command is given as arguments, any program can read.
 *
 * That sh also reads the prompt, so that no shell takes what it says for part
 * of a command. The file's path gets there in the environment, since not every
 * shell has a $1.
 *
 * `about`, if any, is what the chat is told of the space whose folder it is in,
 * as `aboutSpace` gives it. It comes after the file's text, with a blank line
 * between, or is the whole prompt when the file has none. It gets there in the
 * environment too, and never in a command, for the same reason as the file's.
 *
 * `first`, if any, is the chat's first message, which Claude Code gets as its
 * last argument, just as it was given. It gets there in the environment too.
 * With none, claude gets no argument for it, not even an empty one.
 *
 * `account`, if any, is the folder of the Claude account that the chat runs on,
 * whatever sign-in the shell's own files set, so it is set only after those. It
 * gets there in the environment too. With none, what those files set stays. A
 * CLAUDE_CONFIG_DIR of your own is handed on as HIVE_OWN_CLAUDE_CONFIG_DIR, so
 * that a hive that the chat runs still knows where your own sign-in is. One that
 * is an account's folder comes from another chat, and what that handed on stays.
 *
 * HIVE_CHAT tells a hive that the chat runs to have its card outlive the chat,
 * since all that the chat started is killed when it is closed.
 *
 * The chat gets no secret for agents, which is a variable whose name starts with
 * HIVE_SECRET_, whatever the shell's own files set. What comes after that can be
 * any text, which unset doesn't take, so awk lists the names with a = after each,
 * which no name has, and env takes each out. awk is in /usr/bin on every Mac, also
 * when those files leave that out of the PATH. With none, no chat starts.
 *
 * There is no shell to type `fg` in after a Ctrl-Z, so the loop brings Claude
 * straight back. Only an interactive sh, hence -i, sees that it stopped.
 *
 * The terminal outlives Claude for a second, so that the block is off it before
 * it ends: Herdr would have the block show some other agent, and as you were
 * typing there, take you to that agent's space.
 */
export const claudeWith = (prompt, about, first, account) =>["/bin/sh", "-ic", `HIVE_CHAT_PROMPT="$1" HIVE_CHAT_ABOUT="$2" HIVE_CHAT_FIRST="$3" HIVE_CHAT_ACCOUNT="$4" "\${SHELL:-/bin/zsh}" -lic "exec /bin/sh -c '
  if [ -z \\"\\$LINEAR_API_KEY\\" ]; then
    key=\\$(security find-generic-password -s hive-linear -w 2> /dev/null)
    [ -z \\"\\$key\\" ] || export LINEAR_API_KEY=\\"\\$key\\"
  fi
  prompt=\\$(/bin/cat \\"\\$HIVE_CHAT_PROMPT\\" 2> /dev/null)
  if [ -z \\"\\$prompt\\" ]; then
    prompt=\\$HIVE_CHAT_ABOUT
  elif [ -n \\"\\$HIVE_CHAT_ABOUT\\" ]; then
    prompt=\\"\\$prompt

\\$HIVE_CHAT_ABOUT\\"
  fi
  first=\\$HIVE_CHAT_FIRST
  if [ -n \\"\\$HIVE_CHAT_ACCOUNT\\" ]; then
    case \\"\\$CLAUDE_CONFIG_DIR\\" in
      \\"\\" | \\"\\$HOME/.hive/accounts/\\"*) ;;
      *) export HIVE_OWN_CLAUDE_CONFIG_DIR=\\"\\$CLAUDE_CONFIG_DIR\\" ;;
    esac
    export CLAUDE_CONFIG_DIR=\\"\\$HIVE_CHAT_ACCOUNT\\"
    unset CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN
  fi
  unset HIVE_CHAT_PROMPT HIVE_CHAT_ABOUT HIVE_CHAT_FIRST HIVE_CHAT_ACCOUNT HIVE_TELEGRAM_TOKEN
  export HIVE_CHAT=1
  [ -z \\"\\$prompt\\" ] || set -- \\"--append-system-prompt=\\$prompt\\"
  [ -z \\"\\$first\\" ] || set -- \\"\\$@\\" \\"\\$first\\"
  set -- claude --permission-mode=auto \\"\\$@\\"
  names=\\$(PATH=\\$PATH:/usr/bin awk -v ORS== \\"BEGIN { for (name in ENVIRON) if (name ~ /^HIVE_SECRET_/) print name }\\") || exit
  IFS==
  set -f
  for name in \\$names; do set -- -u \\"\\$name\\" \\"\\$@\\"; done
  exec /usr/bin/env \\"\\$@\\"'"
while ended=$?; [ $ended = 145 ] || [ $ended = 146 ]; do fg > /dev/null; done
printf '\\033]0;%s\\007' '${ENDED}'
sleep 1`, "sh", prompt, about ?? "", first ?? "", account ?? ""];

/** The last part of a folder's path, which is its name. */
const nameOfFolder = (folder) => folder.split("/").filter(Boolean).at(-1) ?? folder;

/**
 * What a chat in `folder` is told of the hive space whose folder that is, from
 * what `cards.ts` gave for it: the space's one repo and where its code is, or
 * each of its several repos and where its code is, or hive's message of why the
 * space can't be used. Null when the folder is no space's, or `cards.ts` didn't
 * say. An older `cards.ts` gives no `repos`.
 *
 * @param {{ repo?: string | null, space?: string | null, noRepo?: string | null, repos?: { name: string, folder: string }[] | null }} read
 */
export function aboutSpace({ repo, space, noRepo, repos }) {
  if (!space) return null;
  const named = `This chat is in the folder of the hive space ${nameOfFolder(space)}, ${space}.`;
  if (repo) return `${named} Its one repo is ${nameOfFolder(repo)}, whose main folder is ${repo}: the code is there. \`hive\` commands that you run in the space's folder act on that repo.`;
  if (repos) return `${named} It has several repos, each here with its name and its main folder, where its code is:\n\n${repos.map(({ name, folder }) => `- ${name}: ${folder}`).join("\n")}`;
  if (noRepo) return `${named} hive can't work from there, and says why:\n\n${noRepo}`;
  return null;
}

/** The running chats of the space in `folder`, among Herdr's terminals, the oldest first. */
export function chatsOf(terminals, folder) {
  // Another computer's terminals have its name and a / in their address. The same folder is another one there.
  return terminals
    .filter(({ address, state, labels, title }) => !address.includes("/") && state === "live" && title !== ENDED && labels?.[LABEL] === folder)
    .sort((a, b) => a.created_ms - b.created_ms);
}

/** What a chat is about, which Claude Code gives its terminal as a title, behind a mark for how it is doing. */
export function nameOf({ title }) {
  const name = (title ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").trim();
  return name === "" || name === "Claude Code" ? "New chat" : name;
}

/** The chat to show once this one is closed: the one to its right, or else to its left, or none. */
export function besideOf(chats, { address }) {
  const i = chats.findIndex((chat) => chat.address === address);
  return chats[i + 1] ?? chats[i - 1];
}

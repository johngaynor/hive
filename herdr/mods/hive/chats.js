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
 * HIVE_CHAT tells a hive that the chat runs to have its card outlive the chat,
 * since all that the chat started is killed when it is closed.
 *
 * There is no shell to type `fg` in after a Ctrl-Z, so the loop brings Claude
 * straight back. Only an interactive sh, hence -i, sees that it stopped.
 *
 * The terminal outlives Claude for a second, so that the block is off it before
 * it ends: Herdr would have the block show some other agent, and as you were
 * typing there, take you to that agent's space.
 */
export const claudeWith = (prompt) => ["/bin/sh", "-ic", `HIVE_CHAT_PROMPT="$1" "\${SHELL:-/bin/zsh}" -lic "exec /bin/sh -c '
  if [ -z \\"\\$LINEAR_API_KEY\\" ]; then
    key=\\$(security find-generic-password -s hive-linear -w 2> /dev/null)
    [ -z \\"\\$key\\" ] || export LINEAR_API_KEY=\\"\\$key\\"
  fi
  prompt=\\$(/bin/cat \\"\\$HIVE_CHAT_PROMPT\\" 2> /dev/null)
  unset HIVE_CHAT_PROMPT
  export HIVE_CHAT=1
  [ -z \\"\\$prompt\\" ] || set -- \\"--append-system-prompt=\\$prompt\\"
  exec claude --permission-mode=auto \\"\\$@\\"'"
while ended=$?; [ $ended = 145 ] || [ $ended = 146 ]; do fg > /dev/null; done
printf '\\033]0;%s\\007' '${ENDED}'
sleep 1`, "sh", prompt];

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

// Which chats a space has, what each is called, and the command that each runs.
// It imports nothing of Herdr's, so that the tests can run it.

/** The label on a chat's terminal. Its value is the folder of the space that the chat is in. */
export const LABEL = "hive.chat";
/** The title that a chat's terminal takes once Claude Code has ended in it, for the second that it is still there. */
export const ENDED = "hive: chat ended";

/** How the program of a chat's terminal ends, in sh: with that title, and then with 0, which is final for Herdr. */
const END = `printf '\\033]0;%s\\007' '${ENDED}'
sleep 1`;
/** What sh runs to bring a chat back, given the path of chat-again.ts, the id of the chat's session, its folder and that of its account, if any: the command that the script prints. With none, or once that has failed, the chat ends as any other does. */
const AGAIN = `eval "$(node "$0" "$@")"
${END}`;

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
 * as `aboutSpace` in src/agent/chat-prompt.ts gives it and `cards.ts` prints it.
 * It comes after the file's text, with a blank line between, or is the whole
 * prompt when the file has none. It gets there in the environment too, and never
 * in a command, for the same reason as the file's.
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
 * which no name has, and env takes each out. The = comes to awk by -F, since the
 * awk of a Mac, by its source, refuses a value after -v that starts with one. awk
 * is in /usr/bin on every Mac, also when those files leave that out of the PATH.
 * With none, or when it fails, no chat starts.
 *
 * There is no shell to type `fg` in after a Ctrl-Z, so the loop brings Claude
 * straight back. Only an interactive sh, hence -i, sees that it stopped.
 *
 * The terminal outlives Claude for a second, so that the block is off it before
 * it ends: Herdr would have the block show some other agent, and as you were
 * typing there, take you to that agent's space.
 *
 * `id` is that of the chat's session of Claude Code, as newSession gives it. The
 * chat starts that session, or goes on with it when `resumes` is true.
 *
 * Herdr can bring the chat back when it is lost, as by a restart of the computer.
 * It never runs this command again, but one that a program in the terminal told
 * it, by printing OSC 7577. Claude Code tells it none, so this does, before
 * Claude starts. What it tells is the program's pid, the time, the words of the
 * command, each in base64, and a hash of those and of OSC7577_TOKEN. That token
 * goes only through a pipe, for the reason that the Linear key does. A terminal
 * that has set none is told nothing.
 *
 * A terminal need take no more than 2048 bytes of that, which this whole command
 * is longer than. So the one that it is told is short. `againFile`, the path of
 * chat-again.ts, makes this command from it again, for the session `id` in
 * `folder` on the same account. Herdr isn't told the folder by itself, as it
 * would leave a shell there when the folder is gone.
 *
 * Herdr takes a program that exits for one that has ended for good, and one that
 * dies of a signal for lost. The sh outlives Claude, so when a SIGHUP or SIGTERM
 * ended that, as when the computer shuts down, it has itself die of one too.
 */
export const claudeWith = (prompt, about, first, account, { id, folder, againFile, resumes }) => ["/bin/sh", "-ic", `if [ -n "$OSC7577_TOKEN" ]; then (
  PATH="$PATH:/usr/bin:/bin"
  word() { printf %s "$1" | base64 | tr -d '\\n'; }
  if command -v shasum > /dev/null; then sha() { shasum -a 256; }; else sha() { sha256sum; }; fi
  body="pid=$$:time=$(date +%s):argv=$(word /bin/sh),$(word -c),$(word "$4"),$(word "$5"),$(word "$6"),$(word "$7")"
  [ -z "$9" ] || body="$body,$(word "$9")"
  mac=$(printf %s "$body:$OSC7577_TOKEN" | sha | cut -c 1-64)
  [ -z "$mac" ] || printf '\\033]7577;%s:mac=%s\\033\\\\' "$body" "$mac"
) 2> /dev/null; fi
HIVE_CHAT_PROMPT="$1" HIVE_CHAT_ABOUT="$2" HIVE_CHAT_SESSION="$3" HIVE_CHAT_FIRST="$8" HIVE_CHAT_ACCOUNT="$9" "\${SHELL:-/bin/zsh}" -lic "exec /bin/sh -c '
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
  set -- \\"\\$HIVE_CHAT_SESSION\\"
  unset HIVE_CHAT_PROMPT HIVE_CHAT_ABOUT HIVE_CHAT_SESSION HIVE_CHAT_FIRST HIVE_CHAT_ACCOUNT HIVE_TELEGRAM_TOKEN
  export HIVE_CHAT=1
  [ -z \\"\\$prompt\\" ] || set -- \\"\\$@\\" \\"--append-system-prompt=\\$prompt\\"
  [ -z \\"\\$first\\" ] || set -- \\"\\$@\\" \\"\\$first\\"
  set -- claude --permission-mode=auto \\"\\$@\\"
  names=\\$(PATH=\\$PATH:/usr/bin awk -F= \\"BEGIN { ORS = FS; for (name in ENVIRON) if (name ~ /^HIVE_SECRET_/) print name }\\") || exit
  IFS==
  set -f
  for name in \\$names; do set -- -u \\"\\$name\\" \\"\\$@\\"; done
  exec /usr/bin/env \\"\\$@\\"'"
while ended=$?; [ $ended = 145 ] || [ $ended = 146 ]; do fg > /dev/null; done
case $ended in 129 | 143) kill -HUP $$ ;; esac
${END}`, "sh", prompt, about ?? "", `--${resumes ? "resume" : "session-id"}=${id}`, AGAIN, againFile, id, folder, first ?? "", account ?? ""];

/** A new id for a session of Claude Code, which takes only a UUID. It is from Math.random, as nothing says that Herdr has the crypto of a browser or of Node. */
export const newSession = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (digit) => (digit === "x" ? Math.floor(Math.random() * 16) : 8 + Math.floor(Math.random() * 4)).toString(16));

/** The first herdr-core that brings a terminal back with the command that it was told. One before it brings back a bare shell. */
const BRINGS_BACK = [0, 1, 23];

/** Whether the herdr-core can bring a chat back, from what `hc -V` printed. One whose version can't be told can't. */
export function canResume(said) {
  const version = /(\d+)\.(\d+)\.(\d+)/.exec(said)?.slice(1).map(Number);
  if (version === undefined) return false;
  const at = version.findIndex((part, i) => part !== BRINGS_BACK[i]);
  return at === -1 || version[at] > BRINGS_BACK[at];
}

/** The terminals of the chats of every space on this computer, with the pid of the process that each has in front. One with none isn't there. */
export function inFront(terminals) {
  return terminals
    .filter(({ address, state, labels, foreground }) => !address.includes("/") && state === "live" && labels?.[LABEL] !== undefined && foreground?.pid)
    .map(({ address, foreground }) => ({ address, pid: foreground.pid }));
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

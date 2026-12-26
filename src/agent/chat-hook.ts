// How the hook of a chat in Telegram, which is chat-guard.ts, is started: its entry
// in the settings of the chat's session, with the user's tap in its arguments. It is
// here and not in chat-guard.ts, so that nothing that hive itself loads imports that
// hook or the guard that it imports. Claude Code starts the hook by its path.

import path from "node:path";
import type { Folders } from "./chat-change.ts";

/** What the user answered to a call that Claude asked for: the id of that call, and whether it may go on. */
export interface Tap {
  call: string;
  approved: boolean;
  /** Of a change, what told its file from another version of it as the user was shown the change, as seenOf gives that. */
  seen?: string | undefined;
}

/** The entry of the hook in the settings of a chat in `folders`, for a session that starts with `tap`, if any. When the hook crashes, can't start or takes too long, `onFailure` has Claude Code refuse the call, from v2.1.295. An older one goes on with it, with no tap. */
export function chatGuard({ space, repos }: Folders, tap: Tap | undefined): object {
  const where = [...space.map((folder) => `--space=${folder}`), ...repos.map((folder) => `--repo=${folder}`)];
  const answer = tap === undefined ? [] : [`--${tap.approved ? "approved" : "denied"}=${tap.call}`, ...(tap.seen === undefined ? [] : [`--seen=${tap.seen}`])];
  const command = [process.execPath, path.join(import.meta.dirname, "chat-guard.ts"), ...where, ...answer].map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
  return { matcher: "Bash|Monitor|Edit|Write", hooks: [{ type: "command", command, onFailure: "block" }] };
}

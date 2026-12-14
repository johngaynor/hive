// Which chats a space has, and what each is called. It imports nothing of
// Herdr's, so that the tests can run it.

/** The label on a chat's terminal. Its value is the folder of the space that the chat is in. */
export const LABEL = "hive.chat";
/** The title that a chat's terminal takes once Claude Code has ended in it, for the second that it is still there. */
export const ENDED = "hive: chat ended";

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

// Prints the command that brings a chat back, as one line of sh or more: it goes
// to the chat's folder, and then goes on with its session, as claudeWith in
// chats.js has it. A chat tells Herdr to run this once its terminal was lost, as
// by a restart of the computer. It is given the id of the session, the chat's
// folder, and that of its account, if it runs on one.
//
// When one of those folders isn't there or can't be read, it prints none, and says
// why in the terminal. The chat then ends.

import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { inOneLine, plain } from "../../../src/plain.ts";
import { claudeWith } from "./chats.js";
import { quoted } from "./starting.js";

/** How long the read of what the chat is told of its space may take, as in chat.js. */
const READ_MS = 10_000;

/** By the path that it was run with, which goes through the link to the panel, and is the one to tell Herdr again. */
const [, againFile, id, folder, account] = process.argv as [string, string, string, string, string?];

/** What the chat is told of the hive space whose folder it is in, as that is now, or null. A read that fails or is stuck only means that the chat isn't told. */
function aboutFolder(): string | null {
  try {
    const read = execFileSync(process.execPath, [path.join(path.dirname(againFile), "cards.ts"), folder], { encoding: "utf8", timeout: READ_MS, maxBuffer: Infinity, stdio: ["ignore", "pipe", "ignore"] });
    return JSON.parse(read).about;
  } catch {
    return null;
  }
}

/** Why the chat can't go on with the folder at `at`, which `what` says what it is of, or null when it can. */
function whyNot(what: string, at: string): string | null {
  const says = (how: string) => `${what} ${how}: ${inOneLine(plain(at))}`;
  try {
    return statSync(at).isDirectory() ? null : says("is no folder any more");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return says(code === "ENOENT" ? "is gone" : `can't be read, with ${code}`);
  }
}

const why = whyNot("its folder", folder) ?? (account === undefined ? null : whyNot("the folder of its account", account));
if (why === null) {
  const prompt = path.join(import.meta.dirname, "../../../src/agent/chat-prompt.md");
  const command = claudeWith(prompt, aboutFolder(), null, account, { id, folder, againFile, resumes: true });
  console.log(`cd ${quoted(folder)} && exec ${command.map(quoted).join(" ")}`);
} else {
  console.error(`This chat can't go on: ${why}`);
}

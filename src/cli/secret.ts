// The hive secret commands: they say whether a secret for agents is there, put
// one in the macOS keychain and take it out. No value is an argument of any, and
// none is printed.

import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { checkSecretName, hasKeychain, isInEnvironment, keepSecret, placeOf, removeSecret, secretItem, secretVariable } from "../agent/secrets.ts";
import { HiveError } from "../error.ts";
import { asWord } from "../plain.ts";
import { HIVE, complain, fail, say } from "./out.ts";

/** How long the terminal stays as it is after Enter, in milliseconds, so that the next line of a value that was pasted comes to hive, and not to the shell, which would show it and run it. */
const PASTE = 100;

/** Says whether the secret `name` is there, and where. */
export async function secretStands(name: string): Promise<void> {
  checkSecretName(name);
  const place = await placeOf(name);
  if (place === "environment") say(`${name} is there, in the environment variable ${secretVariable(name)}.`);
  else if (place === "keychain") say(`${name} is there, in the keychain item ${secretItem(name)}.`);
  else if (place === "nowhere") say(`${name} isn't there. To keep it in the keychain:\n  ${HIVE} secret set ${asWord(name)}`);
  else say(`${name} isn't there. ${onlyPlace(name)}`);
}

/** Keeps the value that comes on stdin, or that is typed or pasted when that is a terminal, as the secret `name`. */
export async function secretSet(name: string): Promise<void> {
  checkSecretName(name);
  if (!(await hasKeychain(name))) return fail(`${name} isn't kept. ${onlyPlace(name)}`); // Before it asks for a value that has no place.
  const value = process.stdin.isTTY ? await typed(name) : await piped();
  if (value === null) return fail("Nothing is kept.", 130);
  await keepSecret(name, value);
  say([`Kept ${name} in the keychain item ${secretItem(name)}.`, ...(isInEnvironment(name) ? [`The environment variable ${secretVariable(name)} is set too, and goes before it, but not for an MCP server in a session.`] : [])].join("\n"));
}

/** Takes the secret `name` out of the keychain. */
export async function secretRemove(name: string): Promise<void> {
  checkSecretName(name);
  const had = await removeSecret(name);
  const still = isInEnvironment(name) ? [`hive still has it from the environment variable ${secretVariable(name)}, but no MCP server in a session gets that.`] : [];
  if (had === null) fail([`${NO_KEYCHAIN}, so there is none to take ${name} out of.`, ...still].join("\n"));
  else say([had ? `Took ${name} out of the keychain.` : `${name} wasn't in the keychain.`, ...still].join("\n"));
}

const NO_KEYCHAIN = "There is no macOS keychain here, since hive finds no security command";

/** Says that the variable of the secret `name` is the only place for it, and how to set that. */
function onlyPlace(name: string): string {
  const variable = secretVariable(name);
  const how = /^\w+$/.test(name)
    ? `Set the variable in the terminal that you run hive in, and not in your shell's profile, which an agent's commands load too. In bash or zsh:\n  read -rs ${variable} && export ${variable}`
    : "A shell can't set a variable of that name, so give the secret a name that has only letters, digits and _.";
  return `${NO_KEYCHAIN}, so the only place for it is the environment variable ${variable}${isInEnvironment(name) ? ", which is set now" : ""}. No MCP server in a session gets a secret from there yet. ${how}`;
}

/** All that comes on stdin. */
async function piped(): Promise<string> {
  try {
    return await text(process.stdin);
  } catch (error) {
    throw new HiveError(`hive can't read the value from its stdin: ${(error as Error).message}`);
  }
}

/** What is typed or pasted at the terminal until Enter, none of which it shows: every line of it when more come at once, or "" when the terminal ends first, as by Ctrl-D. It is null after Ctrl-C. */
function typed(name: string): Promise<string | null> {
  return new Promise((resolve) => {
    // readline has the terminal show nothing itself, and would show each key on this instead.
    const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
    const reader = createInterface({ input: process.stdin, output: nowhere, terminal: true, historySize: 0 });
    const lines: string[] = [];
    let quiet: NodeJS.Timeout | undefined;
    const end = (value: string | null) => {
      clearTimeout(quiet);
      resolve(value); // Before the close, which would give "".
      reader.close();
      process.stdin.unref(); // A close as readline handles a key, as by Ctrl-D, leaves stdin reading, and hive would never end.
    };
    reader.on("line", (line) => lines.push(line));
    reader.on("SIGINT", () => end(null));
    reader.on("close", () => end(""));
    // After readline's own listener, so that the line which a key ends is there.
    process.stdin.on("keypress", () => {
      if (lines.length === 0) return;
      clearTimeout(quiet);
      quiet = setTimeout(() => end([...lines, reader.line].join("\n")), PASTE);
    });
    complain(`Type or paste the value of ${name}, and press Enter. It isn't shown.`); // Only now that the terminal shows no key.
  });
}

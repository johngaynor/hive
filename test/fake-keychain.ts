// A stand-in for the macOS keychain that keeps what hive puts in it, for the
// tests of what writes there. fakeKeychain of fake-claude.ts is for those of
// what only reads.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { setEnv } from "./fake-claude.ts";

/** An item of the keychain: the service it is of, the account it is under, and its key. */
export type Item = [service: string, account: string, key: string];

/** The account that hive puts an item under. */
export const ME = userInfo().username;

/** How much `security -i` reads of a line, in bytes, by its source. It takes the rest for another command. */
export const LINE = 4095;

/** A `spoil` with which `security` can't add an item, and quotes the command that it was given, with the key in it. */
export const QUOTES = `if (args[0] === "-i") { console.log(stdin, Buffer.from(stdin.trim().split(" ").at(-1), "hex").toString()); console.error(stdin); process.exit(1); }`;

/** Puts a keychain first on the PATH that holds `items`, finds and deletes the first that fits, and adds at the end. It reads no more than LINE of a command on its stdin. `spoil` is JavaScript that runs before it does what it is asked, which is in `args` and `stdin`. `asked` is each call to it, with what it was given on stdin. */
export function holding(t: TestContext, items: Item[], spoil = ""): { items: () => Item[]; asked: () => { args: string[]; stdin: string }[] } {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [kept, log] = [path.join(folder, "items.json"), path.join(folder, "asked.jsonl")];
  writeFileSync(kept, JSON.stringify(items));
  writeFileSync(log, "");
  writeFileSync(
    path.join(folder, "security"),
    `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const given = args[0] === "-i" ? fs.readFileSync(0) : Buffer.alloc(0);
const stdin = given.toString();
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin }) + "\\n");
${spoil}
let items = JSON.parse(fs.readFileSync(${JSON.stringify(kept)}, "utf8"));
const end = (code, text = "") => {
  fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(items));
  process.stdout.write(text);
  process.exit(code);
};
if (args[0] === "-i") {
  const line = given.subarray(0, ${LINE}).toString();
  const [, ...words] = /^add-generic-password -U -s "((?:[^"\\\\]|\\\\.)+)" -a "((?:[^"\\\\]|\\\\.)+)" -X ([0-9a-f]+)\\n$/.exec(line) ?? end(2);
  const [service, account, hex] = words.map((word) => word.replace(/\\\\(.)/g, "$1"));
  const key = Buffer.from(hex, "hex").toString();
  const same = items.find((item) => item[0] === service && item[1] === account);
  if (same === undefined) items.push([service, account, key]);
  else same[2] = key;
  end(0);
}
const [command, , service, ...more] = args;
const account = more[0] === "-a" ? more[1] : undefined;
const at = items.findIndex((item) => item[0] === service && (account === undefined || item[1] === account));
if (at === -1) end(44);
if (command === "delete-generic-password") items.splice(at, 1);
end(0, command === "find-generic-password" && more.includes("-w") ? items[at][2] + "\\n" : "");
`,
    { mode: 0o755 },
  );
  setEnv(t, "PATH", `${folder}${path.delimiter}${process.env.PATH}`);
  return {
    items: () => JSON.parse(readFileSync(kept, "utf8")),
    asked: () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
  };
}

// What hive's servers share, which are the dispatcher and hive remote: the token
// that a request has to have, the port from the environment, and listening on this
// computer's own HOST and on the address that the user names. Each gives its own
// names for what is said when that can't be done.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { HiveError } from "../error.ts";
import { HOST, addressFile } from "./reach.ts";

/** What a server is called in what it says. */
export interface Called {
  /** Within a sentence, such as `the dispatcher`. */
  name: string;
  /** At the start of one. */
  first: string;
  /** The variable that has its port. */
  variable: string;
}

/** The port that the server's variable has in `env`, where 0 is any that is free, or `usual` when it isn't set. */
export function portFrom(env: NodeJS.ProcessEnv, { variable }: Called, usual: number): number {
  const said = env[variable] ?? String(usual);
  const port = /^\d+$/.test(said) ? Number(said) : Infinity;
  if (port > 65535) throw new HiveError(`${variable} is to be a port, from 0 to 65535, and not ${said || "empty"}.`);
  return port;
}

/** The token in `file`. It is made on the first start, and only the user can read it. */
export function madeToken(file: string, { name }: Called): string {
  if (!existsSync(file)) {
    const made = `${file}.new`;
    rmSync(made, { force: true }); // Or one that is left would keep the mode it has.
    writeFileSync(made, randomBytes(32).toString("hex"), { mode: 0o600 });
    renameSync(made, file); // Whole or not at all.
  }
  chmodSync(file, 0o600);
  const token = readFileSync(file, "utf8").trim();
  if (token === "") throw new HiveError(`There is no token in ${file}. Remove that file, and ${name} makes a new one.`); // Or a request with none would do.
  return token;
}

/** Whether the request has that token, as `Authorization: Bearer <token>`. */
export function hasToken({ headers }: IncomingMessage, token: string): boolean {
  const [given, expected] = [headers.authorization ?? "", `Bearer ${token}`].map((text) => Buffer.from(text)) as [Buffer, Buffer];
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The addresses of this computer that a server listens on: the one that ownAddress gave, and HOST. With null, no other computer reaches it. */
export function hostsFor(address: string | null): string[] {
  return [...new Set([address ?? HOST, HOST])];
}

/** Has each server listen on its own host, all on one port, and gives that back, which is another one when `port` is 0. When one can't, those before it still listen, so the caller closes them all. */
export async function listenOnEach(servers: { host: string; server: Server }[], port: number, called: Called): Promise<number> {
  let own = port;
  for (const { host, server } of servers) own = await listen(server, own, host, called);
  return own;
}

/** Listens on that address of this computer. Gives back the port, which is another one when `port` is 0. */
async function listen(server: Server, port: number, host: string, { first, variable }: Called): Promise<number> {
  server.listen(port, host);
  try {
    await once(server, "listening");
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "EADDRINUSE") throw new HiveError(`${first} can't listen on port ${port}, since something else does. Set ${variable} to another port.`);
    if (code === "EADDRNOTAVAIL" && host !== HOST) throw new HiveError(`${first} can't listen on ${host}, which is in ${addressFile()}, since this computer doesn't have that address now. If it is a Tailscale address, see that Tailscale is on.`);
    throw new HiveError(`${first} can't listen on ${host}: ${message}`);
  }
  return (server.address() as AddressInfo).port;
}

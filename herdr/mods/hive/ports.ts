// Whether the ports of dev instances answer, for the tile Dev, which dev-tile.js draws.
// Run as a script with their URLs, it prints as JSON the list of those that answer. A
// port answers when a TCP connection to it opens within 1 second. Nothing is sent over
// the connection, which is closed at once. Who answers isn't looked at.

import net from "node:net";

type Place = { host: string; port: number };

/** How long a port has to answer, with the time that it takes to look up the name of its host. */
const LIMIT_MS = 1000;

/** The host and the port that a URL with http:// or https:// means, or null for one that can't be used, such as one with no host. */
export function placeOf(url: string): Place | null {
  if (!URL.canParse(url)) return null;
  const { protocol, hostname, port } = new URL(url);
  const host = hostname.replace(/^\[(.*)\]$/, "$1"); // An IPv6 address has brackets only in a URL.
  return { host, port: port === "" ? (protocol === "https:" ? 443 : 80) : Number(port) }; // It is also "" when the URL names the usual one.
}

/** Whether the port of the URL answers within `limit` ms. `connect` opens the connection. For a name with several addresses, such as localhost, Node tries one after another. */
export function answers(url: string, { connect = (place: Place): net.Socket => net.connect(place), limit = LIMIT_MS } = {}): Promise<boolean> {
  const place = placeOf(url);
  if (place === null) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = connect(place);
    const end = (is: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(is);
    };
    const timer = setTimeout(() => end(false), limit);
    socket.on("connect", () => end(true));
    socket.on("error", () => end(false));
  });
}

if (import.meta.main) {
  const urls = process.argv.slice(2);
  const up = await Promise.all(urls.map((url) => answers(url)));
  process.stdout.write(`${JSON.stringify(urls.filter((_url, i) => up[i]))}\n`, () => {
    // With nothing left to do, this ends by itself before the timer. But the lookup of a name goes on after its
    // second is up, for as long as no one answers it, and process.exit() waits for it too. Only a signal doesn't.
    setTimeout(() => process.kill(process.pid, "SIGKILL"), 100).unref();
  });
}

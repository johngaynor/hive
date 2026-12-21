// Notes, in a file inside git's own folder, the tailnet URL of each command
// service that is up for a card, such as its app, for the Herdr panel to open.
// hive removes it as it brings the services down, and it goes when the card's
// worktree does.

import { rmSync } from "node:fs";
import { read, save } from "../files.ts";
import { fileOf } from "../git/git.ts";

const SERVICES_APP = "hive-services-app.txt";

/** A command service that is up, and its URL on the tailnet address. */
export interface AppUrl {
  name: string;
  url: string;
}

/** Notes the tailnet URL of each of `apps` for the card in `checkout`, or takes the note away when there are none. */
export function noteApp(checkout: string, apps: AppUrl[]): void {
  if (apps.length === 0) clearApp(checkout);
  else save(fileOf(checkout, SERVICES_APP), apps.map(({ name, url }) => `${name} ${url}\n`).join(""));
}

/** Takes away the note of noteApp, once the services are down. */
export function clearApp(checkout: string): void {
  rmSync(fileOf(checkout, SERVICES_APP), { force: true });
}

/**
 * The first command service that the note of the card in `checkout` names, with
 * its URL, or null when there is none. Only a URL that is http:// counts, since
 * the agent can write in git's folder too, and the panel opens it in the browser.
 */
export function readApp(checkout: string): AppUrl | null {
  const text = read(fileOf(checkout, SERVICES_APP));
  if (text === null) return null;
  for (const line of text.split("\n")) {
    const [name = "", url = "", ...rest] = line.trim().split(/\s+/);
    if (name === "" || rest.length > 0 || !isHttp(url)) continue;
    return { name, url };
  }
  return null;
}

function isHttp(text: string): boolean {
  if (!text.startsWith("http://")) return false;
  try {
    return new URL(text).protocol === "http:";
  } catch {
    return false;
  }
}

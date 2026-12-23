// Gives rented machines back to AWS from hive-v3, through give-back.ts, as hive rent
// down does, and keeps which are on their way and which couldn't be given back. The
// tile Fleet shows that on their rows, and in its pane for the picked machine.
//
// It is kept only here, by the name that the dispatcher has for the machine, so it
// lasts while Herdr runs, also while the tile isn't there, as in Vibe. With setShared,
// Herdr would keep it over a restart, and a machine would be on its way for good.
import { appHome, exec } from "herdr";
import { short } from "./cells.js";
import { machines, standing } from "./tests.js";

/** How long Herdr leaves the command, in milliseconds, where its own limit is 30 seconds: a run that began just before the click may take an hour, and the machine is terminated only after that. */
const TAKES_MS = 2 * 60 * 60_000;

/** Each machine that is on its way back, with null, or that couldn't be given back, with why. */
const whys = new Map();

/** Whether the machine is on its way back, as `busy`, and why it couldn't be given back the last time, or null. */
export function givingOf(name) {
  return { busy: whys.get(name) === null, why: whys.get(name) ?? null };
}

/** All of that as a text, which is another one once any of it changes. */
export function givingNow() {
  return JSON.stringify([...whys]);
}

/** Forgets why a machine couldn't be given back once the dispatcher no longer has it. While that can't say, or none runs, no one knows whether it is gone. */
export function forgetGone() {
  if (standing()?.dispatcher !== true) return;
  const names = new Set(machines().map(({ name }) => name));
  for (const [name, why] of whys) if (why !== null && !names.has(name)) whys.delete(name);
}

/** Gives the machine back, once at a time. It looks here too whether it is on its way, since a click can come before the button is drawn anew. */
export function giveBack(name, cx) {
  if (givingOf(name).busy) return;
  whys.set(name, null);
  cx.notify();
  const ended = run(name); // Not in the spawn, which may go with the tile that was clicked, and it would then be on its way for good.
  cx.spawn(async (cx) => {
    await ended;
    cx.notify();
  });
}

/** Runs give-back.ts for the machine by the name that AWS has, which is without the account, and notes how it ended. */
async function run(name) {
  let why = null;
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/give-back.ts`, short(name)], { timeout: TAKES_MS });
    if (code !== 0) why = stderr.trim() || `Couldn't give it back: node ended with ${code}`;
  } catch (error) {
    why = `Couldn't give it back: ${error.message}`; // Herdr couldn't start it, or ended it for taking too long.
  }
  if (why === null) whys.delete(name);
  else whys.set(name, why);
}

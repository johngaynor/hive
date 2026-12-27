// The hive rent commands, for the machines that are rented at AWS.

import { idleText, setIdle } from "../runner/idle.ts";
import { giveBack, rentMachines, rentedText } from "../runner/instances.ts";
import { figuresText, levelText, rentedByHand, resetFigure, setFigure, setLevel } from "../runner/level.ts";
import { makeProfile } from "../runner/make-profile.ts";
import { profileText, removeProfile, setProfile } from "../runner/profile.ts";
import { rentShardsText, setRentShards } from "../runner/rent-shards-text.ts";
import { usageText } from "../runner/rent-usage.ts";
import { askForSpike } from "../runner/spike.ts";
import { fail, say } from "./out.ts";
import { USAGE } from "./usage.ts";

/** hive rent: lists the machines that are rented now. */
export async function rent(): Promise<void> {
  say(await rentedText());
}

/** hive rent up: rents as many machines as `count` says, and says so of each as soon as it is launched. After the last it says when the dispatcher gives them back at once. */
export async function rentUp(count = "1"): Promise<void> {
  let hasRented = false;
  try {
    await rentMachines(count, say, undefined, () => (hasRented = true));
  } finally {
    const note = hasRented ? rentedByHand() : null;
    if (note !== null) say(note);
  }
}

/** hive rent down: gives the machine called `which` back, or every one for --all. A machine that still has its instance when hive is stopped is kept, and a second stop doesn't wait for that. */
export async function rentDown(which: string): Promise<void> {
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => stop.abort());
  await giveBack(which === "--all" ? null : which, { say, stop: stop.signal });
}

/** hive rent level: sets the level at which the dispatcher rents by itself, for that `time` when there is one, or with no `level` says which it is, until when, and how many machines are rented. */
export async function rentLevel(level?: string, time?: string): Promise<void> {
  say(level === undefined ? await levelText() : await setLevel(level, time));
}

/** hive rent set: sets one figure of a level to `value`, such as for how long a run waits there before a machine is rented for it, or how long one has no run before it is given back. With no `level` it lists every figure that can be set, and marks those that are. */
export async function rentSet(level?: string, figure?: string, value?: string): Promise<void> {
  say(level === undefined ? figuresText() : await setFigure(level, figure!, value!));
}

/** hive rent reset: puts one figure of a level back to hive's default, or with no `figure` all of them. */
export async function rentReset(level: string, figure?: string): Promise<void> {
  say(await resetFigure(level, figure));
}

/** hive rent idle: sets how long a rented machine has no run before the dispatcher gives it back, at the three levels that have such a time, or with no `time` says how long that is. */
export async function rentIdle(time?: string): Promise<void> {
  say(time === undefined ? idleText() : await setIdle(time));
}

/** hive rent spike: asks the dispatcher to rent machines once, until as many are rented as max holds, and leaves the level as it is. */
export async function rentSpike(): Promise<void> {
  say(await askForSpike());
}

/** hive rent shards, with what follows `shards`: sets into how many shards a long run of all the tests goes, or one that hive has counted no passing run of, each of which rents a machine when none is there for it, for a while with --for, and from how long a run is long with --over, or has runs go by how long their tests took and how many machines could take them for `auto`, or never as shards for `off`, or with nothing says which of the three holds, and until when. A set of arguments that it can't take is the usage, with exit 2. */
export async function rentShards([word, ...rest]: string[]): Promise<void> {
  const given = flagsIn(rest);
  if (given === null || isShardsFlag(word) || ((word === "auto" || word === "off") && rest.length > 0)) return fail(USAGE, 2);
  say(word === undefined ? await rentShardsText() : await setRentShards(word, given["--for"], given["--over"]));
}

type ShardsFlag = "--for" | "--over";

const isShardsFlag = (word?: string): word is ShardsFlag => word === "--for" || word === "--over";

/** What each flag of hive rent shards is given, in either order, or null when a word is no such flag, or a flag has nothing after it or is there twice. parseArgs isn't for this: it would take a number such as -8 for a flag, and allow the flags before the number. */
function flagsIn(words: string[]): Partial<Record<ShardsFlag, string>> | null {
  const given: Partial<Record<ShardsFlag, string>> = {};
  for (let i = 0; i < words.length; i += 2) {
    const [flag, value] = [words[i], words[i + 1]];
    if (!isShardsFlag(flag) || value === undefined || given[flag] !== undefined) return null;
    given[flag] = value;
  }
  return given;
}

/** hive rent profile: has hive ask AWS with the profile called `name` from now on, once AWS has answered with it, or with this computer's own sign-in for --none. With no `name` it says with which of them hive asks. */
export async function rentProfile(name?: string): Promise<void> {
  if (name === undefined) say(profileText());
  else say(name === "--none" ? removeProfile() : await setProfile(name));
}

/** hive rent profile --make: makes the AWS user, key and profile that hive then asks AWS with, or says what it would make unless `isSure`, which --yes is for. When the profile hive-rent works already, it has hive ask AWS with that either way. */
export async function rentProfileMake(isSure: boolean): Promise<void> {
  await makeProfile(isSure, say);
}

/** hive rent usage: says how much of their time the rented machines had a run, and what the time with none cost. */
export function rentUsage(): void {
  say(usageText());
}

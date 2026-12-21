// Prints the cards of every space in ~/.hive/spaces, as JSON, for the All spaces
// tab to draw: first the line of Agents that /brief starts with, counted over
// them all, and then each space by name, as `hive factories` lists them, with the
// factory that its cards go through in the words of the Factories tab, whether a
// watch runs for its repo, and its cards as the Dashboard reads them, or why they
// can't be read. One space that can't be read leaves the others as they are. When
// the spaces can't be read at all, it prints why in their place. It changes
// nothing and asks no network, so the tab can run it all the time.
// all-spaces.js draws it.

import path from "node:path";
import { agentsLine } from "../../../src/notify/brief.ts";
import { listSpaces } from "../../../src/space/space.ts";
import type { SpaceListing } from "../../../src/space/space.ts";
import { cardsOf } from "./cards.ts";
import type { Card } from "./cards.ts";

/** A card as the tab shows it, with no command to run. */
export interface CardRow {
  id: string | null;
  name: string;
  title: string;
  status: Card["status"];
  steps: string[];
  at: number;
  /** The base name of the folder of the factory that its run started with, or null when it has no run. */
  factory: string | null;
  model: string;
  since: number;
  link: string | null;
}

export interface SpaceCards {
  name: string;
  /** The factory that its cards go through, as the Factories tab says it, such as "hive's factory default", or null when it names none that can be found. */
  factory: string | null;
  /** Why no card of it starts, when one doesn't, as the Factories tab says it. */
  factoryProblem?: string;
  /** Whether a hive watch runs for its repo, or null when it has no one repo. */
  watch: boolean | null;
  /** Its repo's cards, in the Dashboard's order, or null when they can't be read, and then why. */
  cards: CardRow[] | null;
  why?: string;
}

export type AllSpaces = { agents: string; spaces: SpaceCards[] } | { problem: string };

/** What the tab draws, from the spaces that `list` gives and the cards of each that `read` gives of its folder. */
export function allSpaces(read: (folders: string[]) => Pick<ReturnType<typeof cardsOf>, "cards" | "watch" | "noRepo" | "repo"> = cardsOf, list: () => Pick<SpaceListing, "name" | "folder" | "uses" | "problem">[] = listSpaces): AllSpaces {
  let listed;
  try {
    listed = list();
  } catch (error) {
    return { problem: messageOf(error) };
  }
  const all: Card["status"][] = [];
  const spaces = listed.map(({ name, folder, uses, problem }): SpaceCards => {
    const space: SpaceCards = { name, factory: uses?.called ?? null, ...(problem === undefined ? {} : { factoryProblem: problem }), watch: null, cards: null };
    try {
      const { repo, cards, watch, noRepo } = read([folder]);
      if (repo === null) return { ...space, why: noRepo ?? `hive can't tell which repo the space ${name} is for.` };
      all.push(...cards.map(({ status }) => status));
      return { ...space, watch: watch?.running != null, cards: cards.map(rowOf) };
    } catch (error) {
      // Any error, as one from git, which isn't a HiveError: one space that can't be read leaves the others as they are.
      return { ...space, why: messageOf(error) };
    }
  });
  return { agents: agentsLine(all.map((status) => ({ status }))), spaces };
}

function rowOf({ id, name, title, status, steps, at, factory, model, since, link }: Card): CardRow {
  return { id, name, title, status, steps, at, factory: factory === null ? null : path.basename(factory), model, since, link };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.trim() : String(error);
}

if (import.meta.main) console.log(JSON.stringify(allSpaces()));

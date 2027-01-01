// What the tool list_services of hive remote gives: whether the dispatcher, the
// notifier, hive remote itself and the watch of each repo of each space run, and since
// when. It only looks at their locks, and starts and stops none. Each field is picked
// by itself, since what tells of a lock also has the process id, and what tells of the
// pairing is the chat's own id.
//
// Unlike list_cards, it reads a repo that is in two spaces for each of them, so that
// each space's answer is whole.

import { oneRepoOf } from "../card/overview.ts";
import { saidBy } from "../error.ts";
import { dispatcherOf, notifierOf, pairedChat } from "../runner/reach.ts";
import { watchOf } from "../watch/file.ts";
import { remoteOf } from "./files.ts";
import { foldersAt, foldersOf, linksOf, spacesOrFail } from "./spaces.ts";
import { hiding, ownTokens, reason, shown } from "./texts.ts";

/** Whether a service runs, and when it took its lock, in UTC, or null when it doesn't run. One that starts again with new code of hive takes it anew, in the same process. */
interface Runs {
  runs: boolean;
  since: string | null;
}

/** The watch of a repo of a space, by their names. */
interface Watch extends Runs {
  space: string;
  repo: string;
}

/** A space that can't be read, or a repo of it, by the names down to it. */
interface Unread {
  space: string;
  repo: string | null;
  why: string;
}

/** Which of hive's services run on this computer, and the spaces and repos that couldn't be read, of which it doesn't say whether a watch runs. Throws a ToolFailed when hive can't read the spaces, or what is to be kept out of the answer, and another error when it can't tell whether a service that the computer has one of runs, or whether a chat is paired. */
export function listServices(): { dispatcher: Runs; notifier: Runs & { paired: boolean }; remote: Runs; watches: Watch[]; unread: Unread[] } {
  const tokens = ownTokens();
  const spaces = spacesOrFail(tokens);
  /** Those that are to be kept out of the texts. */
  const folders = spaces.flatMap(({ folder }) => foldersAt(folder));
  const watches: Watch[] = [];
  const unread: Unread[] = [];
  for (const { name: space, folder, why } of spaces) {
    const miss = (why: string, repo: string | null = null) => unread.push({ space, repo, why });
    if (why !== null) {
      miss(why);
      continue;
    }
    const { links, unread: unlisted } = linksOf(folder);
    if (unlisted !== null) miss(unlisted);
    else if (links.length === 0) miss(oneRepoOf(folder)?.noRepo ?? "it isn't there any more");
    for (const link of links) {
      folders.push(...foldersOf(folder, link));
      if (link.why !== null) {
        miss(link.why, link.name);
        continue;
      }
      try {
        watches.push({ space, repo: link.name, ...runsOf(watchOf(link.main)) });
      } catch (error) {
        miss(saidBy(error), link.name); // Any error, as one from git, which isn't a HiveError.
      }
    }
  }
  const hidden = hiding(tokens, folders); // Only here are all of them known.
  return {
    dispatcher: runsOf(dispatcherOf()),
    notifier: { ...runsOf(notifierOf()), paired: pairedChat() !== null },
    remote: runsOf(remoteOf()),
    watches: watches.map(({ space, repo, runs, since }) => ({ space: shown(space, hidden), repo: shown(repo, hidden), runs, since })),
    unread: unread.map(({ space, repo, why }) => ({ space: shown(space, hidden), repo: repo === null ? null : shown(repo, hidden), why: reason(why, hidden) })),
  };
}

/** What is given of the process that holds a service's lock, or of none. */
function runsOf(process: { since: Date } | null): Runs {
  return { runs: process !== null, since: process?.since.toISOString() ?? null };
}

// Prints the cards that merged in the last 24 hours, as JSON, for the comb of the tile Needs
// you and the strip of hours under it: for each its repo, when hive saw that it had merged,
// and the card's worktree, which an event may lack. merge-reads.js reads it.
//
// It is given the main folders of the repos. It takes the merges from the events file as
// the tile Pipeline does, each once, as of its first line there, so a later line on a merge
// of more than 24 hours ago doesn't bring that back. It fails when the events file is there
// and can't be read, and changes nothing.

import { mergesOf } from "./pipeline-reads.ts";

const DAY = 24 * 60 * 60 * 1000;

if (import.meta.main) {
  const since = Date.now() - DAY;
  console.log(JSON.stringify(mergesOf(process.argv.slice(2)).filter(({ time }) => Date.parse(time) > since).map(({ repo, time, worktree }) => ({ repo, time, worktree }))));
}

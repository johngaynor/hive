// The hive bench commands: add makes a task of a benchmark suite from a past card.

import path from "node:path";
import { DONE_WHEN, addTask } from "../bench/add.ts";
import { checkout } from "./out.ts";

/** Makes the task, and says where it is and what to check in it by hand. `folder` is the suite's, from where hive is run. */
export async function benchAdd(folder: string, issue: string): Promise<string> {
  const { file, suite, card, run, start, branch, hasList, noKind } = await addTask(checkout(), path.resolve(folder), issue);
  return [
    `Made the task ${file}, and added it to ${suite}.`,
    ...(hasList ? [] : [`${card} has no list under ${DONE_WHEN}, so successCriteria is its whole text.`]),
    ...(noKind === null ? [] : [`It has no tag for the kind of change, since the subject of its merged commit starts with none of feat, fix and chore: ${noKind}`]),
    "",
    "Check by hand:",
    `- The text of ${card} is as it is now, and may have changed since its run began at ${run}.`,
    `- A trial starts from ${start.hash}, the newest commit on ${branch} before that run: ${start.subject}`,
  ].join("\n");
}

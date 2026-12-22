// Stands in for the aws command, for the tests of what hive asks AWS.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { commands } from "./fake-claude.ts";

/** What aws does: print `prints`, as JSON unless it is text already, fail with `says` on stderr, or never answer. */
export type AwsAnswer = { prints: object | string } | { says: string } | "never";

/** A call of aws: its arguments, and the profile and the region that its environment names, each empty when it names none. */
export interface AwsCall {
  args: string;
  profile: string;
  region: string;
}

/**
 * Puts an aws first on the PATH that does what `answer` says each time, and gives back
 * each call so far. It fails when AWS_PAGER isn't set to empty, since the real one could
 * then wait in a pager.
 */
export function fakeAws(t: TestContext, answer: AwsAnswer): () => AwsCall[] {
  const does = answer === "never" ? "exec sleep 60" : "says" in answer ? 'cat "$0-answer" >&2; exit 255' : 'cat "$0-answer"';
  const notes = `printf '%s\\t%s\\t%s\\n' "$*" "\${AWS_PROFILE-}" "\${AWS_REGION-}" >> "$0-calls"`;
  const aws = path.join(commands(t, { aws: `${notes}\n[ -z "\${AWS_PAGER-unset}" ] || { echo "aws may page" >&2; exit 1; }\n${does}` }), "aws");
  if (answer !== "never") writeFileSync(`${aws}-answer`, "says" in answer ? answer.says : typeof answer.prints === "string" ? answer.prints : JSON.stringify(answer.prints));
  return () => (existsSync(`${aws}-calls`) ? readFileSync(`${aws}-calls`, "utf8").split("\n").slice(0, -1) : []).map((line) => {
    const [args = "", profile = "", region = ""] = line.split("\t");
    return { args, profile, region };
  });
}

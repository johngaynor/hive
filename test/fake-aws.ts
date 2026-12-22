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

/** The part of an instance, as aws gives it, that the filters of a call go by. */
interface Filtered {
  State: { Name: string };
  Tags: { Key: string; Value: string }[];
}

const isTagged = ({ Tags }: Filtered) => Tags.some(({ Key, Value }) => Key === "hive-rent" && Value === "yes");
const isUp = ({ State }: Filtered) => ["pending", "running"].includes(State.Name);

/** What aws prints for `prints`, without the instances that the filters by tag and by state leave out, when it is asked with them. */
function printed(prints: object | string, byTag: boolean, byState: boolean): string {
  if (typeof prints === "string") return prints;
  if (!("Reservations" in prints)) return JSON.stringify(prints);
  const all = prints.Reservations as { Instances: Filtered[] }[];
  return JSON.stringify({ Reservations: all.map(({ Instances }) => ({ Instances: Instances.filter((one) => (!byTag || isTagged(one)) && (!byState || isUp(one))) })) });
}

/**
 * Puts an aws first on the PATH that does what `answer` says each time, but what
 * `terminate` says when it is to terminate instances, and gives back each call so
 * far. It fails when AWS_PAGER isn't set to empty, since the real one could then
 * wait in a pager.
 */
export function fakeAws(t: TestContext, answer: AwsAnswer, terminate: AwsAnswer = { prints: { TerminatingInstances: [] } }): () => AwsCall[] {
  const does = (one: AwsAnswer, file: string) => (one === "never" ? "exec sleep 60" : "says" in one ? `cat "$0-${file}" >&2; exit 255` : `cat "$0-${file}"`);
  const notes = `printf '%s\\t%s\\t%s\\n' "$*" "\${AWS_PROFILE-}" "\${AWS_REGION-}" >> "$0-calls"`;
  const filters = 'tag=; state=\ncase "$*" in *"Name=tag:hive-rent,Values=yes"*) tag=-tag;; esac\ncase "$*" in *"Name=instance-state-name,Values=pending,running"*) state=-state;; esac';
  const script = `${notes}\n[ -z "\${AWS_PAGER-unset}" ] || { echo "aws may page" >&2; exit 1; }\nif [ "$2" = terminate-instances ]; then ${does(terminate, "terminate")}; exit; fi\n${filters}\n${does(answer, "answer$tag$state")}`;
  const aws = path.join(commands(t, { aws: script }), "aws");
  for (const [file, one] of [["answer", answer], ["terminate", terminate]] as const) {
    if (one === "never") continue;
    for (const [end, byTag, byState] of [["", false, false], ["-tag", true, false], ["-state", false, true], ["-tag-state", true, true]] as const) {
      writeFileSync(`${aws}-${file}${end}`, "says" in one ? one.says : printed(one.prints, byTag, byState));
    }
  }
  return () => (existsSync(`${aws}-calls`) ? readFileSync(`${aws}-calls`, "utf8").split("\n").slice(0, -1) : []).map((line) => {
    const [args = "", profile = "", region = ""] = line.split("\t");
    return { args, profile, region };
  });
}

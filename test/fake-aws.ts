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

/** What an AWS that launches machines has and does. */
export interface Launching {
  /** The names of the machines that are rented before the test. */
  rented?: string[];
  /** What aws says on stderr for each template that launches nothing, by its name, or `never` for one that it gives no answer for. */
  refuses?: Record<string, string>;
  /** How many times AWS lists the machines after a launch without the one that was launched. */
  lag?: number;
  /** What aws prints for a machine that it launched, when that isn't what AWS answers. */
  prints?: string;
  /** What aws says on stderr when it is to list the machines after a try to launch one, or `never` for no answer. Without it, it lists them. */
  listing?: string;
  /** The dispatcher's file that is a folder from the first try to launch a machine on, so that it can't be read or written. With `prices.new`, the prices can be read but not saved. */
  breaks?: "tiers" | "prices" | "prices.new";
}

/** A try to launch a machine: the arguments of aws, and the dispatcher's tiers and prices as they were then. */
export interface Launch {
  args: string;
  tiers: string;
  prices: string;
}

/** Puts an aws first on the PATH that launches a machine from each template but those in `refuses`, and lists the machines that it launched. Gives back each try to launch one so far. */
export function launchingAws(t: TestContext, { rented = [], refuses = {}, lag = 0, prints = '{"Instances":[{}]}', listing, breaks }: Launching): () => Launch[] {
  const script = `[ -z "\${AWS_PAGER-unset}" ] || { echo "aws may page" >&2; exit 1; }
fails() {
  [ "$(cat "$1")" != never ] || exec sleep 60
  cat "$1" >&2
  exit 254
}
kept() { cat "$HOME/.hive/dispatcher/$1" 2> /dev/null | tr '\\n' ','; }
lists() { wc -l < "$0-lists" | tr -d ' '; }
case "$1 $2" in
  "ec2 describe-instances")
    [ ! -e "$0-launches" ] || [ ! -e "$0-listing" ] || fails "$0-listing"
    echo >> "$0-lists"
    now=$(lists)
    printf '{"Reservations":[{"Instances":['
    comma=
    while read -r at name; do
      [ $((now - at)) -gt ${lag} ] || continue
      printf '%s{"InstanceId":"i-%s","InstanceType":"c8g.2xlarge","LaunchTime":"2026-12-22T14:02:00+00:00","Tags":[{"Key":"Name","Value":"%s"}]}' "$comma" "$name" "$name"
      comma=,
    done < "$0-machines"
    printf ']}]}'
    ;;
  "ec2 run-instances")
    printf '%s\\t%s\\t%s\\n' "$*" "$(kept tiers)" "$(kept prices)" >> "$0-launches"
    ${breaks === undefined ? ":" : `rm -rf "$HOME/.hive/dispatcher/${breaks}" && mkdir "$HOME/.hive/dispatcher/${breaks}"`}
    refusal="$0-\${4#LaunchTemplateName=}"
    [ ! -e "$refusal" ] || fails "$refusal"
    name=\${6#*Key=Name,Value=}
    echo "$(lists) \${name%%\\}*}" >> "$0-machines"
    cat "$0-prints"
    ;;
  *) exit 2 ;;
esac`;
  const aws = path.join(commands(t, { aws: script }), "aws");
  writeFileSync(`${aws}-lists`, "");
  writeFileSync(`${aws}-prints`, prints);
  if (listing !== undefined) writeFileSync(`${aws}-listing`, listing);
  writeFileSync(`${aws}-machines`, rented.map((name) => `-${lag + 1} ${name}\n`).join(""));
  for (const [template, says] of Object.entries(refuses)) writeFileSync(`${aws}-${template}`, says);
  return () => (existsSync(`${aws}-launches`) ? readFileSync(`${aws}-launches`, "utf8").split("\n").slice(0, -1) : []).map((line) => {
    const [args = "", tiers = "", prices = ""] = line.split("\t");
    return { args, tiers: tiers.replaceAll(",", "\n"), prices: prices.replaceAll(",", "\n") };
  });
}

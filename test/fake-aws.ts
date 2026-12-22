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

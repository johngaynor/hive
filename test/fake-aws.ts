// Stands in for the aws command, for the tests of what hive asks AWS.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

/** The requests that the bill is read with: the state of the tag, the costs by service, and those of the rented machines. */
export type BillRequest = "tags" | "services" | "rented";

/** A day of a bill: what each service cost, in the order in which AWS gives them, and the rented machines, each as AWS writes an amount. */
export interface BillDay {
  services: [service: string, amount: string][];
  rented: string;
  isEstimated: boolean;
}

/** What AWS has of the bill. */
export interface Bill {
  /** The state of the tag hive-rent, or null when AWS doesn't list it. */
  tag: "Active" | "Inactive" | null;
  /** One for each day that is asked for, the oldest first. */
  days: BillDay[];
  /** Whether AWS gives the costs in two pages, the first of which ends after the first service of the 16th day. */
  isPaged?: boolean;
  /** What aws does at a request in place of answering with the above, where `interrupted` is to end as by a Ctrl-C. */
  instead?: Partial<Record<BillRequest, AwsAnswer | "interrupted">>;
}

/** What the aws of billAws does, in Node. */
const BILL = `import { appendFileSync, readFileSync } from "node:fs";
const [folder, ...args] = process.argv.slice(2);
appendFileSync(folder + "/calls", JSON.stringify({ args, profile: process.env.AWS_PROFILE ?? "" }) + "\\n");
if (process.env.AWS_PAGER !== "") throw new Error("aws may page");
const { tag, days, isPaged, instead = {} } = JSON.parse(readFileSync(folder + "/bill", "utf8"));
const after = (name) => args[args.indexOf(name) + 1];
const which = args[1] === "list-cost-allocation-tags" ? "tags" : args.includes("--filter") ? "rented" : "services";
const gives = (answer) => console.log(typeof answer === "string" ? answer : JSON.stringify(answer));
const cost = (Amount) => ({ UnblendedCost: { Amount, Unit: "USD" } });
if (args[0] !== "ce" || !["list-cost-allocation-tags", "get-cost-and-usage"].includes(args[1])) process.exit(2);
else if (instead[which] === "never") setTimeout(() => {}, 60_000);
else if (instead[which] === "interrupted") process.exitCode = 130;
else if (instead[which]?.says !== undefined) {
  console.error(instead[which].says);
  process.exitCode = 254;
} else if (instead[which] !== undefined) gives(instead[which].prints);
else if (which === "tags") gives({ CostAllocationTags: tag === null ? [] : [{ TagKey: after("--tag-keys"), Type: "UserDefined", Status: tag }] });
else {
  const start = Date.parse(/Start=([\\d-]+),/.exec(after("--time-period"))[1]);
  const on = (i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10);
  const all = days.map(({ services, rented, isEstimated }, i) => ({
    TimePeriod: { Start: on(i), End: on(i + 1) },
    Total: which === "rented" ? cost(rented) : {},
    Groups: which === "rented" ? [] : services.map(([name, amount]) => ({ Keys: [name], Metrics: cost(amount) })),
    Estimated: isEstimated,
  }));
  const split = (from, to) => ({ ...all[15], Groups: all[15].Groups.slice(from, to) });
  if (!isPaged) gives({ ResultsByTime: all });
  else if (!args.includes("--next-page-token")) gives({ NextPageToken: "page/2==", ResultsByTime: [...all.slice(0, 15), ...(which === "rented" ? [] : [split(0, 1)])] });
  else if (after("--next-page-token") === "page/2==") gives({ ResultsByTime: [which === "rented" ? all[15] : split(1), ...all.slice(16)] });
  else process.exit(2);
}
`;

/** Puts an aws first on the PATH that answers what the bill is read with, by `bill`. `calls` gives each call so far, with the profile that its environment names, and `change` changes the bill. */
export function billAws(t: TestContext, bill: Bill): { calls: () => { args: string[]; profile: string }[]; change: (to: Partial<Bill>) => void } {
  const folder = commands(t, { aws: `exec "${process.execPath}" "$(dirname "$0")/bill.mjs" "$(dirname "$0")" "$@"` });
  writeFileSync(path.join(folder, "bill.mjs"), BILL);
  writeFileSync(path.join(folder, "calls"), "");
  const change = (to: Partial<Bill>) => {
    bill = { ...bill, ...to };
    writeFileSync(path.join(folder, "bill"), JSON.stringify(bill));
  };
  change({});
  return { calls: () => readFileSync(path.join(folder, "calls"), "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)), change };
}

/** An AWS whose machines come and go, by a clock that the test moves. */
export interface Cloud {
  /** Has AWS take it for that moment, in milliseconds since 1970. */
  setTime: (now: number) => void;
  /** Has a machine there that was launched now, by hand, with the tag hive-rent=yes or without it. */
  add: (name: string, isTagged?: boolean) => void;
  /** Has each call fail with that on stderr, or only those that do `what`, such as run-instances. For null, they work again. */
  fails: (says: string | null, what?: string) => void;
  /** Has each launch from the template of that name, or of the machine of that name, fail with that on stderr. For null, they work again. */
  refuses: (which: string, says: string | null) => void;
  /** Has the machine of that name launched with an answer that isn't JSON. */
  garbles: (name: string) => void;
  /** Takes the machine of that name back, as AWS may one on spot. */
  takesBack: (name: string) => void;
  /** Has each launch give no answer. */
  hangsLaunches: () => void;
  /** Has each launch wait until what this gives back is called. */
  holdsLaunches: () => () => void;
  /** Has AWS list no machine, as it may for some time after a launch. */
  hides: () => void;
  /** Has each list of the machines but the next one wait until what this gives back is called. */
  holdsLists: () => () => void;
  /** How many lists of the machines have got to that wait. What `fails` says from then on doesn't reach them any more. */
  heldLists: () => number;
  /** How many calls there were in all, or that did `what`. */
  calls: (what?: string) => number;
  /** The profile that the environment of each call names, in order, empty when it names none. */
  profiles: () => string[];
  /** How many launches hive has an answer to, as the call of another kind that it made next shows. */
  answeredLaunches: () => number;
  /** Each try to launch a machine, also one that `refuses` has fail, but none that `fails` does, as the template and the machine's name with a space between. */
  tries: () => string[];
  /** The names of the machines that hive launched and terminated, in order. A launch that gives no answer is one of them. */
  launched: () => string[];
  terminated: () => string[];
  /** How many calls that terminate machines hive has an answer to, as each whose process has gone. The process is a child of the test's own, so it goes only once the test's process has seen it end. */
  answeredTerminations: () => number;
}

/** What the aws of cloudAws does, in Node. Each machine is a file, so that two calls at once don't undo each other. */
const CLOUD = `import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
const [folder, , what, ...args] = process.argv.slice(2);
const of = (name) => folder + "/" + name;
appendFileSync(of("calls"), what + "\\n");
appendFileSync(of("profiles"), (process.env.AWS_PROFILE ?? "") + "\\n");
if (process.env.AWS_PAGER !== "") throw new Error("aws may page");
for (const file of ["fails", "fails-" + what]) {
  if (!existsSync(of(file))) continue;
  console.error(readFileSync(of(file), "utf8"));
  process.exit(255);
}
if (what === "describe-instances") {
  if (!args.includes("Name=tag:hive-rent,Values=yes") || !args.includes("Name=instance-state-name,Values=pending,running")) throw new Error("it lists more than what hive rented");
  const nth = readFileSync(of("calls"), "utf8").split("\\n").filter((call) => call === what).length;
  const isHeld = () => existsSync(of("holds")) && nth > Number(readFileSync(of("holds"), "utf8"));
  if (isHeld()) appendFileSync(of("held"), nth + "\\n");
  while (isHeld()) await new Promise((resolve) => setTimeout(resolve, 20));
  const all = existsSync(of("hides")) ? [] : readdirSync(of("machines")).flatMap((id) => {
    try {
      return [JSON.parse(readFileSync(of("machines/" + id), "utf8"))];
    } catch {
      return []; // Another aws is launching or terminating it just then.
    }
  });
  const Instances = all.filter(({ isTagged }) => isTagged).map(({ id, name, at }) => ({ InstanceId: id, InstanceType: "c8g.2xlarge", LaunchTime: new Date(at).toISOString(), Tags: [{ Key: "Name", Value: name }] }));
  console.log(JSON.stringify({ Reservations: [{ Instances }] }));
} else if (what === "run-instances") {
  const tags = args[args.indexOf("--tag-specifications") + 1];
  const name = /Key=Name,Value=([^}]+)/.exec(tags)[1];
  const template = args[args.indexOf("--launch-template") + 1].replace("LaunchTemplateName=", "");
  appendFileSync(of("tries"), template + " " + name + "\\n");
  for (const file of ["refuses-" + template, "refuses-" + name]) {
    if (!existsSync(of(file))) continue;
    console.error(readFileSync(of(file), "utf8"));
    process.exit(255);
  }
  appendFileSync(of("launched"), name + "\\n");
  while (existsSync(of("holds-launches"))) await new Promise((resolve) => setTimeout(resolve, 20));
  if (existsSync(of("hangs"))) setTimeout(() => {}, 60_000);
  else {
    const id = "i-" + name;
    writeFileSync(of("machines/" + id), JSON.stringify({ id, name, at: Number(readFileSync(of("now"), "utf8")), isTagged: tags.includes("{Key=hive-rent,Value=yes}") }));
    console.log(existsSync(of("garbles-" + name)) ? "Hello" : '{"Instances":[{}]}');
  }
} else if (what === "terminate-instances") {
  appendFileSync(of("terminating"), process.pid + "\\n");
  for (const id of args.slice(1, args.indexOf("--output"))) {
    rmSync(of("machines/" + id));
    appendFileSync(of("terminated"), id.slice(2) + "\\n");
  }
  console.log("{}");
} else process.exit(2);
`;

/** Puts an aws first on the PATH that launches, lists and terminates machines, of which it has none at first. */
export function cloudAws(t: TestContext, now: number): Cloud {
  const folder = commands(t, { aws: `exec "${process.execPath}" "$(dirname "$0")/cloud.mjs" "$(dirname "$0")" "$@"` });
  const of = (name: string) => path.join(folder, name);
  const linesOf = (name: string) => (existsSync(of(name)) ? readFileSync(of(name), "utf8").split("\n").slice(0, -1) : []);
  mkdirSync(of("machines"));
  writeFileSync(of("cloud.mjs"), CLOUD);
  const setTime = (to: number) => {
    now = to;
    writeFileSync(of("now.new"), String(to));
    renameSync(of("now.new"), of("now")); // An aws may be reading it just then.
  };
  setTime(now);
  const calls = (what?: string) => linesOf("calls").filter((call) => what === undefined || call === what).length;
  return {
    setTime,
    add: (name, isTagged = true) => writeFileSync(of(`machines/i-${name}`), JSON.stringify({ id: `i-${name}`, name, at: now, isTagged })),
    fails: (says, what) => {
      const file = of(what === undefined ? "fails" : `fails-${what}`);
      if (says === null) rmSync(file);
      else writeFileSync(file, says);
    },
    refuses: (which, says) => (says === null ? rmSync(of(`refuses-${which}`)) : writeFileSync(of(`refuses-${which}`), says)),
    garbles: (name) => writeFileSync(of(`garbles-${name}`), ""),
    takesBack: (name) => rmSync(of(`machines/i-${name}`)),
    hangsLaunches: () => writeFileSync(of("hangs"), ""),
    holdsLaunches: () => {
      writeFileSync(of("holds-launches"), "");
      return () => rmSync(of("holds-launches"));
    },
    hides: () => writeFileSync(of("hides"), ""),
    holdsLists: () => {
      writeFileSync(of("holds"), String(calls("describe-instances") + 1));
      return () => writeFileSync(of("holds"), "Infinity"); // An aws may be reading it just then.
    },
    heldLists: () => linesOf("held").length,
    calls,
    profiles: () => linesOf("profiles"),
    answeredLaunches: () => linesOf("calls").filter((call, i, all) => call === "run-instances" && (all[i + 1] ?? call) !== call).length,
    tries: () => linesOf("tries"),
    launched: () => linesOf("launched"),
    terminated: () => linesOf("terminated"),
    answeredTerminations: () => linesOf("terminating").filter((pid) => !isThere(Number(pid))).length,
  };
}

/** Whether there is a process with that ID, also one that has ended and that its parent hasn't seen end yet. */
function isThere(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** The access key that the aws of accountAws makes. */
export const KEY = { id: "KEY-MADE-1", secret: "fake/secret+of-hive-rent" };

/** An AWS account and the settings of aws on this computer, as accountAws has them. */
export interface Account {
  /** The region of this computer's own sign-in, or null for none. */
  region: string | null;
  /** Whether the IAM user hive-rent is there. */
  hasUser: boolean;
  /** The user's policy, or null for none. */
  policy: string | null;
  /** The IDs of the user's access keys. */
  keys: string[];
  /** What the profile hive-rent has on this computer. */
  saved: Record<string, string>;
  /** How many times AWS still refuses the user's key. */
  lag: number;
  /** Whether aws never answers with the profile hive-rent once AWS takes its key. */
  hangs: boolean;
  /** What aws says on stderr, which can be nothing, when it fails at a command, by how that starts, such as "iam create-user". */
  fails: Record<string, string>;
}

/** An account where the profile hive-rent works. */
export const MADE: Partial<Account> = { hasUser: true, policy: "{}", keys: [KEY.id], saved: { aws_access_key_id: KEY.id, aws_secret_access_key: KEY.secret, region: "eu-west-1" } };

/** What the aws of accountAws does, in Node. */
const ACCOUNT = `import { appendFileSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
const [folder, ...args] = process.argv.slice(2);
const profile = process.env.AWS_PROFILE ?? "";
const key = process.env.AWS_ACCESS_KEY_ID;
appendFileSync(folder + "/calls", JSON.stringify({ args, profile, key }) + "\\n");
if (process.env.AWS_PAGER !== "") throw new Error("aws may page");
const account = JSON.parse(readFileSync(folder + "/account", "utf8"));
const save = () => {
  writeFileSync(folder + "/account.new", JSON.stringify(account));
  renameSync(folder + "/account.new", folder + "/account"); // hive may stop this aws at its limit just then, and the test reads the account after that.
};
const fail = (says, code = 255) => {
  save();
  if (says !== "") console.error(says);
  process.exit(code);
};
const refuse = (code, what) => fail("\\nAn error occurred (" + code + ") when calling the " + what);
const print = (what) => console.log(JSON.stringify(what));
const after = (option) => args[args.indexOf(option) + 1];
const command = args.slice(0, 2).join(" ");
let csv = "";
if (command === "configure import") {
  if (!after("--csv").startsWith("file://")) throw new Error("the key is in an argument");
  const file = after("--csv").slice("file://".length);
  csv = readFileSync(file, "utf8");
  appendFileSync(folder + "/imports", JSON.stringify({ file, mode: statSync(file).mode & 0o777, text: csv }) + "\\n");
}
for (const [start, says] of Object.entries(account.fails)) if (args.join(" ").startsWith(start)) fail(says);
if (command === "iam create-user") {
  if (account.hasUser) refuse("EntityAlreadyExists", "CreateUser operation: User with name hive-rent already exists.");
  account.hasUser = true;
  print({ User: { UserName: after("--user-name") } });
} else if (command === "iam put-user-policy") account.policy = after("--policy-document"); // It prints nothing.
else if (command === "iam list-access-keys") print({ AccessKeyMetadata: (after("--user-name") === "hive-rent" ? account.keys : ["KEY-OF-ADMIN"]).map((AccessKeyId) => ({ AccessKeyId })) }); // With no user, AWS takes the one who asks.
else if (command === "iam create-access-key") {
  account.keys.push("${KEY.id}");
  print({ AccessKey: { AccessKeyId: "${KEY.id}", SecretAccessKey: "${KEY.secret}" } });
} else if (command === "sts get-caller-identity") print({ Account: "123456789012", Arn: "arn:aws:iam::123456789012:user/admin" });
else if (command === "configure get") {
  const isOwn = !args.includes("--profile");
  if (!isOwn && Object.keys(account.saved).length === 0) fail("\\nThe config profile (" + after("--profile") + ") could not be found");
  const value = (isOwn ? { region: account.region ?? undefined } : account.saved)[args[2]];
  value === undefined ? fail("", 1) : console.log(value);
} else if (command === "configure set" && after("--profile") === "hive-rent") account.saved[args[2]] = args[3];
else if (command === "configure import") {
  const [, id, secret] = csv.split("\\n").map((line) => line.split(",")).find(([user]) => user === "hive-rent");
  Object.assign(account.saved, { aws_access_key_id: id, aws_secret_access_key: secret });
  console.log("Successfully imported 1 profile(s)");
} else if (command === "ec2 describe-instances") {
  const { aws_access_key_id: id, aws_secret_access_key: secret, region } = account.saved;
  if (profile !== "hive-rent" || Object.keys(account.saved).length === 0) fail("\\nThe config profile (" + profile + ") could not be found");
  if (key === undefined) { // Else aws takes that key, and not the profile's.
    if (secret === undefined) fail("\\nPartial credentials found in shared-credentials-file, missing: aws_secret_access_key");
    if (region === undefined) fail("\\nYou must specify a region.");
    if (!account.keys.includes(id) || secret !== "${KEY.secret}") refuse("AuthFailure", "DescribeInstances operation: AWS was not able to validate the provided access credentials");
    if (account.policy === null || account.lag-- > 0) refuse("UnauthorizedOperation", "DescribeInstances operation: You are not authorized to perform this operation.");
    if (account.hangs) {
      save();
      await new Promise((resolve) => setTimeout(resolve, 60_000));
    }
  }
  print({ Reservations: [] });
} else fail("unknown command", 2);
save();
`;

/** Puts an aws first on the PATH that makes users, policies and access keys, and saves them in the profile hive-rent. It begins with an account that has none, but for what `has` says. `calls` gives each call so far, with the `key` of its environment when that has one, `imports` each file that aws was given to import a key from, also when it then failed, with its mode and its text as aws found them, `now` how the account is, and `change` changes it. */
export function accountAws(t: TestContext, has: Partial<Account> = {}): { calls: () => { args: string[]; profile: string; key?: string }[]; imports: () => { file: string; mode: number; text: string }[]; now: () => Account; change: (to: Partial<Account>) => void } {
  const folder = commands(t, { aws: `exec "${process.execPath}" "$(dirname "$0")/account.mjs" "$(dirname "$0")" "$@"` });
  const file = path.join(folder, "account");
  writeFileSync(path.join(folder, "account.mjs"), ACCOUNT);
  for (const name of ["calls", "imports"]) writeFileSync(path.join(folder, name), "");
  const noted = (name: string) => readFileSync(path.join(folder, name), "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line));
  const now = (): Account => JSON.parse(readFileSync(file, "utf8"));
  const save = (account: Account) => writeFileSync(file, JSON.stringify(account));
  save({ region: "eu-west-1", hasUser: false, policy: null, keys: [], saved: {}, lag: 0, hangs: false, fails: {}, ...has });
  return {
    calls: () => noted("calls"),
    imports: () => noted("imports"),
    now,
    change: (to) => save({ ...now(), ...to }),
  };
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

/** A try to launch a machine: the arguments of aws, and the dispatcher's tiers, its prices and the machines that are switched off and held as they were then. */
interface Launch {
  args: string;
  tiers: string;
  prices: string;
  off: string;
  held: string;
}

/** Puts an aws first on the PATH that launches a machine from each template but those in `refuses`, and lists the machines that it launched. Gives back each try to launch one so far, and as its `profiles` the profile that the environment of each call names, also of one that lists them, empty when it names none. */
export function launchingAws(t: TestContext, { rented = [], refuses = {}, lag = 0, prints = '{"Instances":[{}]}', listing, breaks }: Launching): (() => Launch[]) & { profiles: () => string[] } {
  const script = `printf '%s\\n' "\${AWS_PROFILE-}" >> "$0-profiles"
[ -z "\${AWS_PAGER-unset}" ] || { echo "aws may page" >&2; exit 1; }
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
    printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "$*" "$(kept tiers)" "$(kept prices)" "$(kept off)" "$(kept held)" >> "$0-launches"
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
  const linesOf = (what: string) => (existsSync(`${aws}-${what}`) ? readFileSync(`${aws}-${what}`, "utf8").split("\n").slice(0, -1) : []);
  const launches = () => linesOf("launches").map((line) => {
    const [args = "", ...files] = line.split("\t");
    const [tiers = "", prices = "", off = "", held = ""] = files.map((text) => text.replaceAll(",", "\n"));
    return { args, tiers, prices, off, held };
  });
  return Object.assign(launches, { profiles: () => linesOf("profiles") });
}

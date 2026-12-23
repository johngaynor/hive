// Starts hive: rent
// hive rent lists the machines that are rented at AWS, as the aws command has
// them, and says why when it can't.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { HiveError } from "../../src/error.ts";
import { aws } from "../../src/runner/aws.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";
import type { AwsAnswer } from "../fake-aws.ts";
import { commands, setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** Runs hive rent. It doesn't block this process, in which fakeDispatcher answers. */
function rent(): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent"], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout, stderr });
    });
  });
}

const ASKED = "ec2 describe-instances --filters Name=tag:hive-rent,Values=yes Name=instance-state-name,Values=pending,running --output json";

/** An instance as aws gives it, with the fields that a list of them needs. One on demand has no InstanceLifecycle. */
const instance = (id: string, name: string | null, kind: string, day: number, state: string, more: object = {}) => ({
  InstanceId: id,
  InstanceType: kind,
  LaunchTime: `2026-12-${day}T14:02:00+00:00`,
  State: { Name: state },
  Tags: [{ Key: "hive-rent", Value: "yes" }, ...(name === null ? [] : [{ Key: "Name", Value: name }])],
  ...more,
});

const SPOT = { InstanceLifecycle: "spot" };
/** Two of them have no name, one with no Name tag and one with an empty one, and the name of another has a line break. */
const SOME = {
  Reservations: [
    { Instances: [instance("i-07", "rent-48213", "c8g.2xlarge", 23, "running", SPOT), instance("i-08", "rent-10001", "c8g.2xlarge", 24, "running", SPOT)] },
    { Instances: [instance("i-0a", "rent-10", "c7i.2xlarge", 22, "pending", SPOT), instance("i-0b", "rent-2", "c7i.2xlarge", 21, "running")] },
    { Instances: [instance("i-0c", "rent-1", "c8g.2xlarge", 20, "running", SPOT), instance("i-0d", null, "c8g.2xlarge", 19, "running", SPOT)] },
    { Instances: [instance("i-0e", "", "c8g.2xlarge", 18, "running", SPOT), instance("i-0f", "rent-3\nrent-4", "c8g.2xlarge", 17, "running", SPOT)] },
  ],
};

/** What hive rent prints for them in India, where it is 5 and a half hours later than AWS says, with how the worker of rent-1 stands. */
const lines = (first: string) => [
  "i-0d            c8g.2xlarge   spot        since 19 Dec 19:32   not connected",
  "i-0e            c8g.2xlarge   spot        since 18 Dec 19:32   not connected",
  `rent-1          c8g.2xlarge   spot        since 20 Dec 19:32   ${first}`,
  "rent-2          c7i.2xlarge   on demand   since 21 Dec 19:32   not connected",
  "rent-3 rent-4   c8g.2xlarge   spot        since 17 Dec 19:32   not connected",
  "rent-10         c7i.2xlarge   spot        since 22 Dec 19:32   not connected",
  "rent-10001      c8g.2xlarge   spot        since 24 Dec 19:32   not connected",
  "rent-48213      c8g.2xlarge   spot        since 23 Dec 19:32   not connected",
  "",
].join("\n");

const worker = { state: "idle", why: null, isOff: false, tier: 4, since: 5, checkout: null };
const GONE = { ...worker, isConnected: false, state: "unreachable", why: "it has gone" };
/** rent-1 is connected, though another user's worker there has gone, and the worker of rent-2 has gone. */
const WORKERS = [
  { ...worker, name: "this Mac", isConnected: true },
  { ...GONE, name: "a@rent-1" },
  { ...worker, name: "ubuntu@rent-1", isConnected: true },
  { ...GONE, name: "ubuntu@rent-2" },
];

/** Each row is what aws answers, the dispatcher's workers, or null when none runs, and what the command prints. */
const LISTS: [what: string, answer: object, workers: object[] | null, stdout: string][] = [
  ["each machine, with a dispatcher that has the worker of one", SOME, WORKERS, lines("connected")],
  ["each machine as not connected, with no dispatcher", SOME, null, lines("not connected")],
  ["none", { Reservations: [] }, null, "No machine is rented.\n"],
];

for (const [what, prints, workers, stdout] of LISTS) {
  test(`hive rent lists ${what}, and names no profile, key or region to aws, which has those of the environment`, async (t) => {
    if (workers === null) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers, waiting: [] })));
    setEnv(t, "TZ", "Asia/Kolkata");
    setEnv(t, "AWS_PROFILE", "a-profile");
    setEnv(t, "AWS_REGION", "a-region");
    const calls = fakeAws(t, { prints });
    assert.deepEqual(await rent(), { status: 0, stdout, stderr: "" });
    assert.deepEqual(calls(), [{ args: ASKED, profile: "a-profile", region: "a-region" }]);
  });
}

const cantReach = (why: string) => `hive can't reach AWS with this computer's sign-in: ${why}. Sign in, such as with aws sso login or aws configure, and run this again.\n`;

/** Each row is what aws answers, or null when there is none, and what the command says. */
const REFUSALS: [what: string, answer: AwsAnswer | null, stderr: string][] = [
  ["there is no aws", null, "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.\n"],
  ["there is no sign-in", { says: '\nUnable to locate credentials. You can configure credentials by running "aws login"\n' }, cantReach('Unable to locate credentials. You can configure credentials by running "aws login"')],
  ["the sign-in has ended", { says: "\nError when retrieving token from sso:\n  Token has expired and refresh failed.\n" }, cantReach("Error when retrieving token from sso: Token has expired and refresh failed")],
  ["aws answers with something else than JSON", { prints: "Hello" }, "hive can't read what aws answered, since it isn't JSON.\n"],
];

for (const [what, answer, stderr] of REFUSALS) {
  test(`hive rent says so when ${what}, with exit 1`, async (t) => {
    ownHome(t, "exit 0");
    if (answer === null) setEnv(t, "PATH", commands(t, {}));
    else fakeAws(t, answer);
    assert.deepEqual(await rent(), { status: 1, stdout: "", stderr });
  });
}

/** Each row is how a dispatcher that runs can't say who is connected, the status and the workers that it answers with, and what the command says. */
const UNSAID: [what: string, status: number, workers: object[], stderr: string][] = [
  ["is of an older hive", 200, [{ ...worker, name: "ubuntu@rent-1" }], "The dispatcher is of an older hive, so it can't say whether ubuntu@rent-1 is connected. Stop it, then start it again.\n"],
  ["answers with an error", 401, [], "The dispatcher didn't say how its machines stand. It answered with 401.\n"],
];

for (const [what, status, workers, stderr] of UNSAID) {
  test(`hive rent says why when a dispatcher runs that ${what}, so that it can't say whether a worker is connected, with exit 1`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(status).end(JSON.stringify({ workers, waiting: [] })));
    fakeAws(t, { prints: SOME });
    assert.deepEqual(await rent(), { status: 1, stdout: "", stderr });
  });
}

test("an aws that gives no answer is stopped at the limit, and hive says so", async (t) => {
  fakeAws(t, "never");
  await assert.rejects(aws(["ec2", "describe-instances"], 500), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(`${error.message}\n`, cantReach("aws gave no answer in 0.5 seconds"));
    return true;
  });
});

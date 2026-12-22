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
const FOUR = {
  Reservations: [
    { Instances: [instance("i-0a", "rent-10", "c7i.2xlarge", 22, "pending", SPOT), instance("i-0b", "rent-2", "c7i.2xlarge", 21, "running")] },
    { Instances: [instance("i-0c", "rent-1", "c8g.2xlarge", 20, "running", SPOT), instance("i-0d", null, "c8g.2xlarge", 19, "running", SPOT)] },
  ],
};

/** What hive rent prints for them, with how the worker of rent-1 stands. */
const lines = (first: string) => [
  "i-0d      c8g.2xlarge   spot        since 19 Dec 14:02   not connected",
  `rent-1    c8g.2xlarge   spot        since 20 Dec 14:02   ${first}`,
  "rent-2    c7i.2xlarge   on demand   since 21 Dec 14:02   not connected",
  "rent-10   c7i.2xlarge   spot        since 22 Dec 14:02   not connected",
  "",
].join("\n");

const worker = { state: "idle", why: null, isOff: false, tier: 4, since: 5, checkout: null };
/** rent-1 is connected, and the worker of rent-2 has gone. */
const WORKERS = [
  { ...worker, name: "this Mac", isConnected: true },
  { ...worker, name: "ubuntu@rent-1", isConnected: true },
  { ...worker, name: "ubuntu@rent-2", isConnected: false, state: "unreachable", why: "it has gone" },
];

/** Each row is what aws answers, the dispatcher's workers, or null when none runs, and what the command prints. */
const LISTS: [what: string, answer: object, workers: object[] | null, stdout: string][] = [
  ["each machine, with a dispatcher that has the worker of one", FOUR, WORKERS, lines("connected")],
  ["each machine as not connected, with no dispatcher", FOUR, null, lines("not connected")],
  ["none", { Reservations: [] }, null, "No machine is rented.\n"],
];

for (const [what, prints, workers, stdout] of LISTS) {
  test(`hive rent lists ${what}, and names no profile, key or region to aws`, async (t) => {
    if (workers === null) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers, waiting: [] })));
    setEnv(t, "TZ", "UTC");
    const calls = fakeAws(t, { prints });
    assert.deepEqual(await rent(), { status: 0, stdout, stderr: "" });
    assert.deepEqual(calls(), [ASKED]);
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

test("hive rent says why when a dispatcher runs that can't say whether a worker is connected, with exit 1", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...worker, name: "ubuntu@rent-1" }], waiting: [] })));
  fakeAws(t, { prints: FOUR });
  assert.deepEqual(await rent(), { status: 1, stdout: "", stderr: "The dispatcher is of an older hive, so it can't say whether ubuntu@rent-1 is connected. Stop it, then start it again.\n" });
});

test("an aws that gives no answer is stopped at the limit, and hive says so", async (t) => {
  fakeAws(t, "never");
  await assert.rejects(aws(["ec2", "describe-instances"], 500), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(`${error.message}\n`, cantReach("aws gave no answer in 0.5 seconds"));
    return true;
  });
});

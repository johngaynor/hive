// Starts hive: rent
// hive rent profile --make makes an IAM user, its policy and its access key at
// AWS, and saves the key in the profile hive-rent, which it then names. These
// are what it says and which calls of aws it makes, in which order and with
// which sign-in, also when something is there already or fails. The policy is
// the one in docs/rented-machines.md. rent-profile.test.ts has the arguments
// that it refuses.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { WAITS, makeProfile } from "../../src/runner/make-profile.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { KEY, MADE, accountAws } from "../fake-aws.ts";
import type { Account } from "../fake-aws.ts";
import { setEnv } from "../fake-claude.ts";

interface Ended {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Runs hive rent with those arguments. */
function rent(...args: string[]): Promise<Ended> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout, stderr });
    });
  });
}

const make = () => rent("profile", "--make", "--yes");

/** Gives the test a home folder of its own where hive asks AWS with the profile older, with another profile and no region in the environment, and an account that has `has`. */
function begin(t: TestContext, has: Partial<Account> = {}) {
  ownHome(t, "exit 0");
  setEnv(t, "AWS_PROFILE", "of-the-environment");
  setEnv(t, "AWS_REGION", undefined);
  setEnv(t, "AWS_DEFAULT_REGION", undefined);
  mkdirSync(path.dirname(dispatcherFile("aws-profile")), { recursive: true });
  writeFileSync(dispatcherFile("aws-profile"), "older\n");
  return accountAws(t, has);
}

const saved = () => readFileSync(dispatcherFile("aws-profile"), "utf8");

type Calls = ReturnType<typeof accountAws>["calls"];

/** Each call of aws as its first two words and its profile. */
const inShort = (calls: Calls) => calls().map(({ args, profile }) => `${args.slice(0, 2).join(" ")}, ${profile}`);

const CHECK = "ec2 describe-instances, hive-rent";
const own = (...commands: string[]) => commands.map((command) => `${command}, of-the-environment`);
const LOOKS = [CHECK, ...own("configure get", "sts get-caller-identity")];
const SAVES = own("configure set", "configure set", "configure set");

const USER = "Made the IAM user hive-rent.\n";
const THERE = "The IAM user hive-rent is there already.\n";
const POLICY = "Gave it the policy hive-rent.\n";
const madeKey = (region: string) => `Made an access key and saved it in the profile hive-rent, with the region ${region}.\n`;
const ASKS = "hive asks AWS with the profile hive-rent.\n";
const ALL = USER + POLICY + madeKey("eu-west-1") + ASKS;

/** The text of each file under that folder. */
const textsIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => path.join(folder, name)).filter((file) => statSync(file).isFile()).map((file) => readFileSync(file, "utf8"));

test("hive rent profile --make says what it would make, and makes and changes nothing", async (t) => {
  const { calls, now } = begin(t);
  const before = now();
  assert.deepEqual(await rent("profile", "--make"), {
    status: 0,
    stdout: "This would make the IAM user hive-rent in the AWS account 123456789012, as arn:aws:iam::123456789012:user/admin, with an access key that doesn't expire, and save the key in the profile hive-rent on this computer, with the region eu-west-1. To make them, run hive rent profile --make --yes.\n",
    stderr: "",
  });
  assert.deepEqual(inShort(calls), LOOKS);
  assert.deepEqual([now(), saved()], [before, "older\n"]);
});

for (const args of [["--make", "--yes"], ["--yes", "--make"]]) {
  test(`hive rent profile ${args.join(" ")} makes the user, its policy and its key with this computer's own sign-in, and the next hive rent asks AWS with the profile`, async (t) => {
    const { calls } = begin(t);
    const ended = await rent("profile", ...args);
    assert.deepEqual(ended, { status: 0, stdout: ALL, stderr: "" });
    assert.equal(saved(), "hive-rent\n");

    const doc = readFileSync(path.join(import.meta.dirname, "../../docs/rented-machines.md"), "utf8");
    const section = doc.slice(doc.indexOf("\n## Rent and give back with hive\n"), doc.indexOf("\n## Let hive rent by itself\n"));
    const [, policy] = /```json\n([^`]+)\n```\n$/.exec(section)!;
    const user = ["--user-name", "hive-rent"];
    const profile = ["--profile", "hive-rent"];
    assert.deepEqual(calls().slice(3, -1), [
      ["iam", "create-user", ...user],
      ["iam", "put-user-policy", ...user, "--policy-name", "hive-rent", "--policy-document", policy],
      ["iam", "create-access-key", ...user, "--output", "json"],
      ["configure", "set", "aws_access_key_id", KEY.id, ...profile],
      ["configure", "set", "aws_secret_access_key", KEY.secret, ...profile],
      ["configure", "set", "region", "eu-west-1", ...profile],
    ].map((args) => ({ args, profile: "of-the-environment" })));
    assert.deepEqual([...inShort(calls).slice(0, 3), ...inShort(calls).slice(-1)], [...LOOKS, CHECK]);

    assert.deepEqual(await rent(), { status: 0, stdout: "No machine is rented.\n", stderr: "" });
    assert.equal(calls().at(-1)!.profile, "hive-rent");
    const texts = textsIn(path.join(process.env.HOME!, ".hive"));
    assert.ok(texts.includes("hive-rent\n"));
    assert.deepEqual([ended.stdout, ended.stderr, ...texts].filter((text) => text.includes(KEY.secret)), []);
  });
}

/** Each row is what aws says on stderr when it can't save the secret key, and what hive says of that. */
const UNSAVED: [what: string, says: string, said: string][] = [
  ["says why", "\n[Errno 13] Permission denied:\n  '~/.aws/credentials'\n", "[Errno 13] Permission denied: '~/.aws/credentials'"],
  ["says nothing", "", "aws failed and said nothing"],
  ["repeats the key", `Unknown options: ${KEY.secret}`, "Unknown options: <the secret key>"],
];

for (const [what, says, said] of UNSAVED) {
  test(`when aws can't save the secret key and ${what}, hive says so without the key`, async (t) => {
    begin(t, { fails: { "configure set aws_secret_access_key": says } });
    assert.deepEqual(await make(), { status: 1, stdout: USER + POLICY, stderr: `hive couldn't save the access key in the profile hive-rent: ${said}.\n` });
    assert.equal(saved(), "older\n");
  });
}

test("a new key that AWS refuses at first is tried again", async (t) => {
  const { calls } = begin(t, { lag: 1 });
  assert.deepEqual(await make(), { status: 0, stdout: ALL, stderr: "" });
  assert.deepEqual(inShort(calls).slice(-2), [CHECK, CHECK]);
});

test("a new key that AWS goes on refusing for 30 seconds is kept, and hive says how to go on", async (t) => {
  const { calls, now } = begin(t, { lag: 10_000 });
  assert.deepEqual(WAITS, { works: 30_000, look: 2000 });
  const said: string[] = [];
  await assert.rejects(makeProfile(true, (line) => said.push(line), { works: 4000, look: 100 }), {
    message: "hive can't reach AWS with the profile hive-rent: An error occurred (AuthFailure) when calling the DescribeInstances operation: AWS was not able to validate the provided access credentials. Check it with aws configure list --profile hive-rent, and run this again.\nThe user and its key were made and saved. Run hive rent profile hive-rent in a minute.",
  });
  assert.equal(`${said.join("\n")}\n`, USER + POLICY + madeKey("eu-west-1"));
  assert.ok(inShort(calls).slice(-2).every((call) => call === CHECK), "it was tried again");
  assert.deepEqual([saved(), now().keys], ["older\n", [KEY.id]]);
});

/** Each row is what is there before, the arguments, how the command ends, and the calls of aws. */
const THERE_ALREADY: [what: string, has: Partial<Account>, args: string[], ends: Ended, calls: string[], after: string][] = [
  ...[["--make"], ["--make", "--yes"]].map((args): [string, Partial<Account>, string[], Ended, string[], string] => [
    "a profile that works", MADE, args, { status: 0, stdout: `The profile hive-rent works already, so nothing was made.\n${ASKS}`, stderr: "" }, [CHECK], "hive-rent\n",
  ]),
  [
    "a user with no key", { hasUser: true }, ["--make", "--yes"], { status: 0, stdout: THERE + POLICY + madeKey("eu-west-1") + ASKS, stderr: "" },
    [...LOOKS, ...own("iam create-user", "iam put-user-policy", "iam list-access-keys", "iam create-access-key"), ...SAVES, CHECK], "hive-rent\n",
  ],
  [
    "a user with a key that isn't here", { hasUser: true, keys: ["KEY-OLD-1", "KEY-OLD-2"] }, ["--make", "--yes"],
    { status: 1, stdout: THERE + POLICY, stderr: "The IAM user hive-rent has the access key KEY-OLD-1 already, and the profile hive-rent on this computer doesn't work with it. Delete it with aws iam delete-access-key --user-name hive-rent --access-key-id KEY-OLD-1, and run this again.\n" },
    [...LOOKS, ...own("iam create-user", "iam put-user-policy", "iam list-access-keys")], "older\n",
  ],
];

for (const [what, has, args, ends, does, after] of THERE_ALREADY) {
  test(`with ${what}, hive rent profile ${args.join(" ")} makes only what is missing and ends with ${ends.status}`, async (t) => {
    const { calls } = begin(t, has);
    assert.deepEqual(await rent("profile", ...args), ends);
    assert.deepEqual(inShort(calls), does);
    assert.equal(saved(), after);
  });
}

/** Each row is the two regions of the environment, the one that aws has, and the one that the profile gets, or null when there is none. */
const REGIONS: [region: string, byDefault: string, ofAws: string | null, gets: string | null][] = [
  ["us-east-1", "us-east-2", "eu-west-1", "us-east-1"],
  ["", "us-east-2", "eu-west-1", "us-east-2"],
  ["", "", null, null],
];

for (const [region, byDefault, ofAws, gets] of REGIONS) {
  test(`with AWS_REGION as "${region}", AWS_DEFAULT_REGION as "${byDefault}" and ${ofAws ?? "no region"} in aws, ${gets === null ? "nothing is made" : `the profile gets ${gets}`}`, async (t) => {
    const { calls, now } = begin(t, { region: ofAws });
    setEnv(t, "AWS_REGION", region);
    setEnv(t, "AWS_DEFAULT_REGION", byDefault);
    const ended = await make();
    if (gets !== null) {
      assert.deepEqual(ended, { status: 0, stdout: USER + POLICY + madeKey(gets) + ASKS, stderr: "" });
      return assert.equal(now().saved.region, gets);
    }
    assert.deepEqual(ended, { status: 1, stdout: "", stderr: "This computer's sign-in at AWS has no region. Set the one that has your launch templates with aws configure set region <region>, and run this again.\n" });
    assert.deepEqual(inShort(calls), [CHECK, ...own("configure get")]);
  });
}

const signIn = (said: string) => `hive can't reach AWS with this computer's sign-in: ${said}. Sign in, such as with aws sso login or aws configure, and run this again.\n`;
const DENIED = "\nAn error occurred (AccessDenied) when calling it:\n  Not authorized.\n";
const SAID = "An error occurred (AccessDenied) when calling it: Not authorized";

/** Each row is the call that fails, what was said by then, what hive says of it, and what a second run says once that call works. */
const FAILS: [call: string, stdout: string, stderr: string, second: string][] = [
  ["configure get", "", signIn(SAID), ALL],
  ["sts get-caller-identity", "", signIn(SAID), ALL],
  ["iam create-user", "", `hive couldn't make the IAM user hive-rent: ${SAID}.\n`, ALL],
  ["iam put-user-policy", USER, `hive couldn't make the policy hive-rent: ${SAID}.\n`, THERE + POLICY + madeKey("eu-west-1") + ASKS],
  ["iam create-access-key", USER + POLICY, `hive couldn't make the access key of hive-rent: ${SAID}.\n`, THERE + POLICY + madeKey("eu-west-1") + ASKS],
];

for (const [call, stdout, stderr, second] of FAILS) {
  test(`when aws ${call} fails, hive says why and makes no more, and a second run goes on from there`, async (t) => {
    const { calls, change } = begin(t, { fails: { [call]: DENIED } });
    assert.deepEqual(await make(), { status: 1, stdout, stderr });
    assert.deepEqual([inShort(calls).at(-1), saved()], [own(call)[0], "older\n"]);
    change({ fails: {} });
    assert.deepEqual(await make(), { status: 0, stdout: second, stderr: "" });
  });
}

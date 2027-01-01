// Starts hive: rent
// hive rent profile --make makes an IAM user, its policy and its access key at
// AWS, and saves the key in the profile hive-rent, which it then names. These
// are what it says and which calls of aws it makes, in which order and with
// which sign-in, also when something is there already or fails. The policy is
// the one in docs/rented-machines.md. rent-profile.test.ts has the arguments
// that it refuses.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { WAITS, makeProfile } from "../../src/runner/make-profile.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { KEY, MADE, accountAws } from "../fake-aws.ts";
import type { Account } from "../fake-aws.ts";
import { commands, setEnv } from "../fake-claude.ts";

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

/** Gives the test a home folder of its own where hive asks AWS with the profile older, with another profile and no region or key in the environment, and an account that has `has`. */
function begin(t: TestContext, has: Partial<Account> = {}) {
  ownHome(t, "exit 0");
  setEnv(t, "AWS_PROFILE", "of-the-environment");
  for (const name of ["AWS_REGION", "AWS_DEFAULT_REGION", "AWS_ACCESS_KEY_ID"]) setEnv(t, name, undefined);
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
const SAVES = own("configure import", "configure set");

/** The policy that the user is to have. */
const RIGHTS = `{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": "ec2:DescribeInstances", "Resource": "*"},
    {"Effect": "Allow", "Action": "ec2:RunInstances", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"aws:RequestTag/hive-rent": "yes"}}},
    {"Effect": "Allow", "Action": "ec2:RunInstances", "Resource": ["arn:aws:ec2:*:*:launch-template/*", "arn:aws:ec2:*::image/*", "arn:aws:ec2:*:*:subnet/*", "arn:aws:ec2:*:*:network-interface/*", "arn:aws:ec2:*:*:security-group/*", "arn:aws:ec2:*:*:volume/*", "arn:aws:ec2:*:*:key-pair/*", "arn:aws:ec2:*:*:spot-instances-request/*"]},
    {"Effect": "Allow", "Action": "ec2:CreateTags", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"ec2:CreateAction": "RunInstances"}}},
    {"Effect": "Allow", "Action": "ec2:TerminateInstances", "Resource": "arn:aws:ec2:*:*:instance/*", "Condition": {"StringEquals": {"aws:ResourceTag/hive-rent": "yes"}}},
    {"Effect": "Allow", "Action": "iam:PassRole", "Resource": "arn:aws:iam::*:role/hive-rent"},
    {"Effect": "Allow", "Action": ["ce:GetCostAndUsage", "ce:ListCostAllocationTags"], "Resource": "*"}
  ]
}`;
const PUTS = ["iam", "put-user-policy", "--user-name", "hive-rent", "--policy-name", "hive-rent", "--policy-document", RIGHTS];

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
    const { calls, imports } = begin(t);
    const ended = await rent("profile", ...args);
    assert.deepEqual(ended, { status: 0, stdout: ALL, stderr: "" });
    assert.equal(saved(), "hive-rent\n");

    const doc = readFileSync(path.join(import.meta.dirname, "../../docs/rented-machines.md"), "utf8");
    const section = doc.slice(doc.indexOf("\n## Rent and give back with hive\n"), doc.indexOf("\n## Let hive rent by itself\n"));
    const [, policy] = /```json\n([^`]+)\n```\n$/.exec(section)!;
    assert.equal(policy, RIGHTS);
    assert.deepEqual(calls().filter(({ args }) => args.join(" ").includes(KEY.secret)), []);
    const file = imports()[0]?.file ?? "";
    assert.deepEqual(imports(), [{ file, mode: 0o600, text: `User Name,Access key ID,Secret access key\nhive-rent,${KEY.id},${KEY.secret}\n` }]);
    assert.ok(!existsSync(path.dirname(file)), "the folder of the key is gone");
    const user = ["--user-name", "hive-rent"];
    assert.deepEqual(calls().slice(3, -1), [
      ["iam", "create-user", ...user],
      PUTS,
      ["iam", "create-access-key", ...user, "--output", "json"],
      ["configure", "import", "--csv", `file://${file}`],
      ["configure", "set", "region", "eu-west-1", "--profile", "hive-rent"],
    ].map((args) => ({ args, profile: "of-the-environment" })));
    assert.deepEqual([...inShort(calls).slice(0, 3), ...inShort(calls).slice(-1)], [...LOOKS, CHECK]);

    assert.deepEqual(await rent(), { status: 0, stdout: "No machine is rented.\n", stderr: "" });
    assert.equal(calls().at(-1)!.profile, "hive-rent");
    const texts = textsIn(path.join(process.env.HOME!, ".hive"));
    assert.ok(texts.includes("hive-rent\n"));
    assert.deepEqual([ended.stdout, ended.stderr, ...texts].filter((text) => text.includes(KEY.secret)), []);
  });
}

const cantReach = (said: string) => `hive can't reach AWS with the profile hive-rent: ${said}. Check it with aws configure list --profile hive-rent, and run this again.`;
const hasKey = (id: string) => `The IAM user hive-rent has the access key ${id} already, and the profile hive-rent on this computer doesn't work with it. Delete it with aws iam delete-access-key --user-name hive-rent --access-key-id ${id}, and run this again.`;
const OPERATION = "when calling the DescribeInstances operation";
const REFUSED = `An error occurred (UnauthorizedOperation) ${OPERATION}: You are not authorized to perform this operation`;

const DISK = "\n[Errno 13] Permission denied:\n  '~/.aws/credentials'\n";
const DISK_SAID = "[Errno 13] Permission denied: '~/.aws/credentials'";
const NO_SECRET = `${cantReach("Partial credentials found in shared-credentials-file, missing: aws_secret_access_key")}\n${hasKey(KEY.id)}\n`;

/** Each row is what aws can't save, the call that does, what it says on stderr, what hive says of that, and what hive says in a second run, on stderr when that fails too. */
const UNSAVED: [saves: string, call: string, what: string, says: string, said: string, second: Partial<Ended>][] = [
  ["the key", "configure import", "says why", DISK, `the access key in the profile hive-rent: ${DISK_SAID}`, { stderr: `${hasKey(KEY.id)}\n` }],
  ["the key", "configure import", "says nothing", "", "the access key in the profile hive-rent: aws failed and said nothing", { stderr: `${hasKey(KEY.id)}\n` }],
  ["the key", "configure import", "repeats the key", `Unknown options: ${KEY.secret}`, "the access key in the profile hive-rent: Unknown options: <the secret key>", { stderr: `${hasKey(KEY.id)}\n` }],
  ["the region", "configure set region", "says why", DISK, `the region in the profile hive-rent: ${DISK_SAID}`, { status: 0, stdout: THERE + POLICY + ASKS }],
];

for (const [saves, call, what, says, said, second] of UNSAVED) {
  test(`when aws can't save ${saves} and ${what}, hive says so without the secret key and leaves no file with it, and a second run ${second.status === 0 ? "saves it" : "names the key to delete"}`, async (t) => {
    const { change, imports, now } = begin(t, { fails: { [call]: says } });
    assert.deepEqual(await make(), { status: 1, stdout: USER + POLICY, stderr: `hive couldn't save ${said}.\n` });
    assert.equal(saved(), "older\n");
    assert.deepEqual(imports().map(({ file }) => existsSync(path.dirname(file))), [false]);
    change({ fails: {} });
    assert.deepEqual(await make(), { status: 1, stdout: THERE + POLICY, stderr: "", ...second });
    assert.deepEqual(now().keys, [KEY.id]);
    if (second.status === 0) assert.deepEqual(now().saved, MADE.saved);
  });
}

test("when there is no folder for temporary files, hive says that it couldn't save the key", async (t) => {
  const { imports } = begin(t);
  setEnv(t, "TMPDIR", path.join(process.env.HOME!, "none"));
  const { status, stdout, stderr } = await make();
  assert.deepEqual([status, stdout, imports()], [1, USER + POLICY, []]);
  assert.match(stderr, /^hive couldn't save the access key in the profile hive-rent: ENOENT: .+\.\n$/);
});

test("a new key that AWS refuses at first is tried again", async (t) => {
  const { calls } = begin(t, { lag: 1 });
  assert.deepEqual(await make(), { status: 0, stdout: ALL, stderr: "" });
  assert.deepEqual(inShort(calls).slice(-2), [CHECK, CHECK]);
});

test("a key in the environment, which aws would take before the profile's, is left out of each check of the profile alone", async (t) => {
  const { calls, now } = begin(t, { saved: { ...MADE.saved, aws_access_key_id: "KEY-DELETED" }, lag: 1 });
  setEnv(t, "AWS_ACCESS_KEY_ID", "KEY-OF-ADMIN");
  assert.deepEqual(await make(), { status: 0, stdout: ALL, stderr: "" });
  assert.equal(now().saved.aws_access_key_id, KEY.id);
  assert.deepEqual(calls().map(({ args, key }) => [args[0] === "ec2", key]), [
    [true, undefined], ...Array.from({ length: 7 }, () => [false, "KEY-OF-ADMIN"]), [true, undefined], [true, undefined],
  ]);
});

const KEPT = "The user and its key were made and saved. Run hive rent profile hive-rent in a minute.";

/** Room for a machine that stalls: `answers` for a first check that is to be answered, and `works` for a refusal and one more try. */
const ROOM = { answers: WAITS.answers, works: 10_000 };

/** Each row is an account whose key goes on not working, how long AWS has, which is short only for a limit that the row is to reach with no answer, what hive says by then and at the end, and how often AWS is sure to have been asked with the profile. An aws that is stopped at its limit may not have got as far as to note its call. */
const NEVER: [what: string, has: Partial<Account>, limits: typeof ROOM, said: string, message: string, checks: number][] = [
  ["a new key that AWS goes on refusing", { lag: 10_000 }, ROOM, USER + POLICY + madeKey("eu-west-1"), `${cantReach(REFUSED)}\n${KEPT}`, 3],
  ["a new key that AWS refuses and then gives no answer for", { lag: 1, hangs: true }, ROOM, USER + POLICY + madeKey("eu-west-1"), `${cantReach(REFUSED)}\n${KEPT}`, 3],
  ["the profile's own key, whose policy was gone and that AWS goes on refusing", { ...MADE, policy: null, lag: 10_000 }, ROOM, THERE + POLICY, `${cantReach(REFUSED)}\n${hasKey(KEY.id)}`, 3],
  ["the profile's own key, whose policy was gone and that AWS then gives no answer for", { ...MADE, policy: null, hangs: true }, { ...ROOM, works: 3000 }, THERE + POLICY, cantReach("aws gave no answer in 3 seconds"), 1],
  ["a profile that AWS gives no answer for at the first check", { ...MADE, hangs: true }, { ...ROOM, answers: 3000 }, "", cantReach("aws gave no answer in 3 seconds"), 0],
];

for (const [what, has, limits, says, message, checks] of NEVER) {
  test(`${what} is kept, and hive ends in time and says the real reason`, async (t) => {
    const { calls, now } = begin(t, has);
    assert.deepEqual(WAITS, { answers: 30_000, works: 30_000, look: 2000 });
    const said: string[] = [];
    const began = Date.now();
    await assert.rejects(makeProfile(true, (line) => said.push(line), { ...limits, look: 100 }), { message });
    assert.ok(Date.now() - began < 29_000, "no try goes on for its own 30 seconds");
    assert.equal(said.map((line) => `${line}\n`).join(""), says);
    assert.ok(inShort(calls).filter((call) => call === CHECK).length >= checks);
    assert.deepEqual([saved(), now().keys, now().saved], ["older\n", [KEY.id], MADE.saved]);
  });
}

/** Each row is what is wrong on this computer though the profile works, how the test has it so, what hive says on stdout and how what it says on stderr starts, and the calls of aws. */
const BROKEN: [what: string, breaks: (t: TestContext) => void, stdout: string, stderr: string, calls: string[]][] = [
  ["a folder in place of ~/.hive/dispatcher/aws-profile", () => {
    rmSync(dispatcherFile("aws-profile"));
    mkdirSync(dispatcherFile("aws-profile"));
  }, POLICY, "The AWS profile can't be saved to ~/.hive/dispatcher/aws-profile: EISDIR", [CHECK, ...own("iam put-user-policy")]],
  ["no aws", (t) => setEnv(t, "PATH", commands(t, {})), "", "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.\n", []],
];

for (const [what, breaks, out, says, does] of BROKEN) {
  test(`with ${what}, hive says so and makes no user or key`, async (t) => {
    const { calls } = begin(t, MADE);
    breaks(t);
    const { status, stdout, stderr } = await make();
    assert.deepEqual([status, stdout], [1, out]);
    assert.ok(stderr.replaceAll(process.env.HOME!, "~").startsWith(says), stderr);
    assert.deepEqual(inShort(calls), does);
  });
}

const DENIED = "\nAn error occurred (AccessDenied) when calling it:\n  Not authorized.\n";
const SAID = "An error occurred (AccessDenied) when calling it: Not authorized";

/** Each row is what is there before, the arguments, how the command ends, the calls of aws, and the profile that hive asks AWS with after. */
const THERE_ALREADY: [what: string, has: Partial<Account>, args: string[], ends: Ended, calls: string[], after: string][] = [
  [
    "a profile that works", MADE, ["--make"],
    { status: 0, stdout: "The profile hive-rent works already, so no user or key would be made. This would give the IAM user hive-rent the policy hive-rent again. To give it, run hive rent profile --make --yes.\n", stderr: "" },
    [CHECK], "older\n",
  ],
  [
    "a profile that works", MADE, ["--make", "--yes"], { status: 0, stdout: `${POLICY}The profile hive-rent works already, so no user or key was made.\n${ASKS}`, stderr: "" },
    [CHECK, ...own("iam put-user-policy")], "hive-rent\n",
  ],
  [
    "a profile that works and a sign-in that may not give the policy", { ...MADE, fails: { "iam put-user-policy": DENIED } }, ["--make", "--yes"],
    { status: 1, stdout: "", stderr: `hive couldn't make the policy hive-rent: ${SAID}.\n` }, [CHECK, ...own("iam put-user-policy")], "older\n",
  ],
  [
    "a profile that has the user's key with no secret", { ...MADE, saved: { aws_access_key_id: KEY.id, region: "eu-west-1" } }, ["--make", "--yes"],
    { status: 1, stdout: THERE + POLICY, stderr: NO_SECRET },
    [...LOOKS, ...own("iam create-user", "iam put-user-policy", "iam list-access-keys", "configure get", "configure get"), CHECK], "older\n",
  ],
  [
    "a user with no key", { hasUser: true }, ["--make", "--yes"], { status: 0, stdout: THERE + POLICY + madeKey("eu-west-1") + ASKS, stderr: "" },
    [...LOOKS, ...own("iam create-user", "iam put-user-policy", "iam list-access-keys", "iam create-access-key"), ...SAVES, CHECK], "hive-rent\n",
  ],
  [
    "a user with a key that isn't here", { hasUser: true, keys: ["KEY-OLD-1", "KEY-OLD-2"] }, ["--make", "--yes"],
    { status: 1, stdout: THERE + POLICY, stderr: `${hasKey("KEY-OLD-1")}\n` },
    [...LOOKS, ...own("iam create-user", "iam put-user-policy", "iam list-access-keys", "configure get")], "older\n",
  ],
  [
    "a profile that works again some seconds after its policy is back", { ...MADE, policy: null, keys: ["KEY-OLD-1", KEY.id], lag: 1 }, ["--make", "--yes"],
    { status: 0, stdout: THERE + POLICY + ASKS, stderr: "" },
    [...LOOKS, ...own("iam create-user", "iam put-user-policy", "iam list-access-keys", "configure get", "configure get"), CHECK, CHECK], "hive-rent\n",
  ],
];

for (const [what, has, args, ends, does, after] of THERE_ALREADY) {
  test(`with ${what}, hive rent profile ${args.join(" ")} makes only what is missing and ends with ${ends.status}`, async (t) => {
    const { calls, now } = begin(t, has);
    assert.deepEqual(await rent("profile", ...args), ends);
    assert.deepEqual(inShort(calls), does);
    for (const call of calls()) if (call.args[1] === "put-user-policy") assert.deepEqual(call.args, PUTS);
    assert.equal(saved(), after);
    if (has.saved !== undefined) assert.deepEqual(now().saved, has.saved);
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

/** Each row is the call that fails, what was said by then, what hive says of it, what a second run says once that call works, and what is there before when that isn't nothing. */
const FAILS: [call: string, stdout: string, stderr: string, second: string, has?: Partial<Account>][] = [
  ["configure get", "", signIn(SAID), ALL],
  ["sts get-caller-identity", "", signIn(SAID), ALL],
  ["iam create-user", "", `hive couldn't make the IAM user hive-rent: ${SAID}.\n`, ALL],
  ["iam put-user-policy", USER, `hive couldn't make the policy hive-rent: ${SAID}.\n`, THERE + POLICY + madeKey("eu-west-1") + ASKS],
  ["iam list-access-keys", THERE + POLICY, `hive couldn't make the access key of hive-rent: ${SAID}.\n`, THERE + POLICY + madeKey("eu-west-1") + ASKS, { hasUser: true }],
  ["iam create-access-key", USER + POLICY, `hive couldn't make the access key of hive-rent: ${SAID}.\n`, THERE + POLICY + madeKey("eu-west-1") + ASKS],
];

for (const [call, stdout, stderr, second, has = {}] of FAILS) {
  test(`when aws ${call} fails, hive says why and makes no more, and a second run goes on from there`, async (t) => {
    const { calls, change } = begin(t, { ...has, fails: { [call]: DENIED } });
    assert.deepEqual(await make(), { status: 1, stdout, stderr });
    assert.deepEqual([inShort(calls).at(-1), saved()], [own(call)[0], "older\n"]);
    change({ fails: {} });
    assert.deepEqual(await make(), { status: 0, stdout: second, stderr: "" });
  });
}

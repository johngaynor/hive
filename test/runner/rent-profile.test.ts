// Starts hive: rent
// hive rent profile names the AWS profile that hive runs aws with: what it checks
// before it saves the name, and which profile each hive rent command then gives
// aws. With no name it says which profile holds, and with --none it removes it.
// scaler-log.test.ts has the dispatcher with one.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { AwsError, aws } from "../../src/runner/aws.ts";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeAws, launchingAws } from "../fake-aws.ts";
import type { AwsAnswer } from "../fake-aws.ts";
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

/** Gives the test a home folder of its own with that text in the file of the profile, or with no file for null, and another profile in the environment. */
function begin(t: TestContext, text: string | null): void {
  ownHome(t, "exit 0");
  setEnv(t, "AWS_PROFILE", "of-the-environment");
  if (text === null) return;
  mkdirSync(path.dirname(dispatcherFile("aws-profile")), { recursive: true });
  writeFileSync(dispatcherFile("aws-profile"), text);
}

/** What the file of the profile has, or null when there is none. */
const saved = () => (existsSync(dispatcherFile("aws-profile")) ? readFileSync(dispatcherFile("aws-profile"), "utf8") : null);

const ONE: AwsAnswer = { prints: { Reservations: [{ Instances: [{ InstanceId: "i-01", InstanceType: "c8g.2xlarge", LaunchTime: "2026-12-22T14:02:00+00:00", State: { Name: "running" }, Tags: [{ Key: "hive-rent", Value: "yes" }, { Key: "Name", Value: "rent-1" }] }] }] } };

const cantReach = (profile: string, why: string) => `hive can't reach AWS with the profile ${profile}: ${why}. Check it with aws configure list --profile ${profile}, and run this again.\n`;

for (const before of [null, "older\n"]) {
  test(`hive rent profile hive-rent asks AWS with that profile and saves its name, ${before === null ? "with none set before" : "over another"}, and the next hive rent lists the machines with it`, async (t) => {
    begin(t, before);
    const calls = fakeAws(t, ONE);
    assert.deepEqual(await rent("profile", "hive-rent"), { status: 0, stdout: "hive asks AWS with the profile hive-rent.\n", stderr: "" });
    assert.equal(saved(), "hive-rent\n");
    const listed = await rent();
    assert.deepEqual([listed.status, listed.stderr], [0, ""]);
    assert.match(listed.stdout, /^rent-1 +c8g\.2xlarge .*\n$/);
    assert.deepEqual(calls().map(({ args, profile }) => [args.split(" ")[1], profile]), [["describe-instances", "hive-rent"], ["describe-instances", "hive-rent"]]);
  });
}

const OWN = "hive asks AWS with this computer's own sign-in.\n";

/** Each row is the text of the file before, or null for none, and what hive rent profile alone then says. */
const HOLDS: [before: string | null, says: string][] = [
  [null, OWN],
  ["hive-rent\n", "hive asks AWS with the profile hive-rent.\n"],
  ["a b\n", OWN], // It counts as none.
];

for (const [before, holds] of HOLDS) {
  for (const [args, says, after] of [[[], holds, before], [["--none"], OWN, null]] as [string[], string, string | null][]) {
    test(`with ${before === null ? "no file" : `a file that has ${JSON.stringify(before)}`}, ${["hive rent profile", ...args].join(" ")} says with what hive asks AWS, asks it nothing and ${after === null ? "leaves no file" : "leaves the file"}`, async (t) => {
      begin(t, before);
      const calls = fakeAws(t, ONE);
      assert.deepEqual(await rent("profile", ...args), { status: 0, stdout: says, stderr: "" });
      assert.equal(saved(), after);
      assert.deepEqual(await rent("profile"), { status: 0, stdout: says, stderr: "" }, "it says the same from then on");
      assert.deepEqual(calls(), []);
    });
  }
}

/** Each row is what aws answers, or null when there is none, what the command says, and the name that it is given when that isn't hive-rent. */
const FAILURES: [what: string, answer: AwsAnswer | null, stderr: string, name?: string][] = [
  ["aws fails", { says: "\nThe config profile (hive-rent)\n  could not be found.\n" }, cantReach("hive-rent", "The config profile (hive-rent) could not be found")],
  ["aws fails with a name that a shell would split", { says: "No such profile" }, "hive can't reach AWS with the profile r&d: No such profile. Check it with aws configure list --profile 'r&d', and run this again.\n", "r&d"],
  ["there is no aws", null, "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.\n"],
  ["aws answers with something else than JSON", { prints: "Hello" }, "hive can't read what aws answered, since it isn't JSON.\n"],
];

for (const [what, answer, stderr, name = "hive-rent"] of FAILURES) {
  for (const before of [null, "older\n"]) {
    test(`when ${what}, hive rent profile says so with exit 1, and ${before === null ? "saves no name" : "the one from before stays"}`, async (t) => {
      begin(t, before);
      if (answer === null) setEnv(t, "PATH", commands(t, {}));
      else fakeAws(t, answer);
      assert.deepEqual(await rent("profile", name), { status: 1, stdout: "", stderr });
      assert.equal(saved(), before);
    });
  }
}

/** Each row is how aws ends with no answer, how long it has and what stops it, and what it then says. */
const UNANSWERED: [what: string, limit: number, stop: AbortSignal | undefined, said: string][] = [
  ["reaches its limit", 500, undefined, "aws gave no answer in 0.5 seconds"],
  ["is stopped", LIMIT, AbortSignal.abort(), "aws was stopped before it answered"],
];

for (const [what, limit, stop, said] of UNANSWERED) {
  test(`an aws with the profile that is set names it when it ${what}`, async (t) => {
    begin(t, "hive-rent\n");
    fakeAws(t, "never");
    await assert.rejects(aws(["ec2", "describe-instances"], limit, stop), (error) => {
      assert.ok(error instanceof AwsError);
      assert.equal(`${error.message}\n`, cantReach("hive-rent", said));
      return true;
    });
  });
}

const UNREAD = "The AWS profile that hive rents with can't be read from ~/.hive/dispatcher/aws-profile: EISDIR: illegal operation on a directory, read.\n";

/** Each row is a command that needs the file, its exit code, what it says of the file, with ~ for the test's home folder, and the profile of each aws that it runs. */
const UNUSABLE: [args: string[], status: number, says: string, profiles: string[]][] = [
  [["profile", "hive-rent"], 1, "The AWS profile can't be saved to ~/.hive/dispatcher/aws-profile: EISDIR", ["hive-rent"]],
  [["profile"], 1, UNREAD, []],
  [["profile", "--none"], 1, "The AWS profile can't be removed from ~/.hive/dispatcher/aws-profile: Path is a directory", []],
  [[], 1, UNREAD, []],
  [["level"], 0, `How many machines are rented can't be told.\n${UNREAD}`, []],
];

for (const [args, status, says, profiles] of UNUSABLE) {
  test(`with a folder in place of the file, ${["hive rent", ...args].join(" ")} names it and says why, with exit ${status}`, async (t) => {
    begin(t, null);
    mkdirSync(dispatcherFile("aws-profile"), { recursive: true });
    writeFileSync(dispatcherFile("rent-level"), "low\n"); // At off, hive rent level may ask AWS nothing.
    const calls = fakeAws(t, ONE);
    const ended = await rent(...args);
    const [stdout, stderr] = [ended.stdout, ended.stderr].map((text) => text.replaceAll(process.env.HOME!, "~")) as [string, string];
    assert.deepEqual([ended.status, status === 0 ? stderr : stdout], [status, ""]);
    assert.ok((status === 0 ? stdout : stderr).includes(says), stdout + stderr);
    assert.deepEqual(calls().map(({ profile }) => profile), profiles, "it never asks with the other sign-in");
  });
}

/** Each row is a command, how it ends, with ~ for the test's home folder, what the file has after it, and the profile of each aws that it runs. */
const NO_PERMISSION: [args: string[], ends: Ended, after: string | null, profiles: string[]][] = [
  [[], { status: 1, stdout: "", stderr: "The AWS profile that hive rents with can't be read from ~/.hive/dispatcher/aws-profile: EACCES: permission denied, open '~/.hive/dispatcher/aws-profile'.\n" }, "older\n", []],
  [["--none"], { status: 0, stdout: OWN, stderr: "" }, null, []],
  [["hive-rent"], { status: 0, stdout: "hive asks AWS with the profile hive-rent.\n", stderr: "" }, "hive-rent\n", ["hive-rent"]],
];

for (const [args, ends, after, profiles] of NO_PERMISSION) {
  test(`with a file that the user has no permission to read, ${["hive rent profile", ...args].join(" ")} ${after === null ? "removes it" : after === "older\n" ? "says why and leaves it" : "puts a new one in its place"}, with exit ${ends.status}`, async (t) => {
    begin(t, "older\n");
    const file = dispatcherFile("aws-profile");
    chmodSync(file, 0o000);
    const calls = fakeAws(t, ONE);
    const { status, stdout, stderr } = await rent("profile", ...args);
    assert.deepEqual({ status, stdout, stderr: stderr.replaceAll(process.env.HOME!, "~") }, ends);
    if (existsSync(file)) chmodSync(file, 0o600); // So that the test can read it.
    assert.equal(saved(), after);
    assert.deepEqual(calls().map(({ profile }) => profile), profiles);
  });
}

for (const name of ["", " ", "a b", "a\tb", "hive-rent\n", "a\u0007b", "a\u007f"]) {
  test(`hive rent profile refuses the name ${JSON.stringify(name)}, asks AWS nothing and changes nothing`, async (t) => {
    begin(t, "older\n");
    const calls = fakeAws(t, ONE);
    assert.deepEqual(await rent("profile", name), { status: 1, stdout: "", stderr: "An AWS profile's name has no spaces.\n" });
    assert.deepEqual([calls(), saved()], [[], "older\n"]);
  });
}

for (const text of ["", "\n", "a b\n", " hive-rent\n", "hive-rent\n\n", "one\ntwo\n", "a\u0007b\n"]) {
  test(`a file with ${JSON.stringify(text)} counts as no profile`, async (t) => {
    begin(t, text);
    const calls = fakeAws(t, { says: "Unable to locate credentials" });
    assert.deepEqual(await rent(), { status: 1, stdout: "", stderr: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\n" });
    assert.deepEqual(calls().map(({ profile }) => profile), ["of-the-environment"]);
  });
}

/** An aws that has rent-1, and the profile of each call so far. */
const listing = (t: TestContext) => {
  const calls = fakeAws(t, ONE);
  return () => calls().map(({ profile }) => profile);
};

/** Each row is a command, the aws that it needs, how often it calls that, and the text of the file when that isn't the one that hive writes. */
const COMMANDS: [args: string[], awsOf: (t: TestContext) => () => string[], calls: number, text?: string][] = [
  [[], listing, 1, "hive-rent"], // With no line break, as a file that someone wrote by hand may have it.
  [["up"], (t) => launchingAws(t, {}).profiles, 3], // It lists the machines before the launch and after it.
  [["down", "rent-1"], listing, 2],
  [["level"], listing, 1],
];

for (const [args, awsOf, calls, text = "hive-rent\n"] of COMMANDS) {
  test(`${["hive rent", ...args].join(" ")} gives each aws the profile that is set, in place of the environment's, when the file has ${JSON.stringify(text)}`, async (t) => {
    begin(t, text);
    writeFileSync(dispatcherFile("rent-level"), "low\n"); // At off, hive rent level may ask AWS nothing.
    const profiles = awsOf(t);
    const { status, stderr } = await rent(...args);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.deepEqual(profiles(), Array.from({ length: calls }, () => "hive-rent"));
  });
}

for (const args of [["hive-rent", "more"], ["--none", "more"], ["--make", "more"], ["more", "--make"], ["--yes"], ["--make", "--yes", "more"], ["--make", "--make"], ["--make", ""]]) {
  test(`hive rent profile with ${JSON.stringify(args)} prints the usage, which has each form of the command, and changes nothing`, async (t) => {
    begin(t, "older\n");
    const calls = fakeAws(t, ONE);
    assert.deepEqual(await rent("profile", ...args), { status: 2, stdout: "", stderr: `${USAGE}\n` });
    for (const form of [/\n  hive rent profile <name> +\S/, /\n  hive rent profile {2,}\S/, /\n  hive rent profile --none +\S/, /\n  hive rent profile --make +\S/, /\n  hive rent profile --make --yes\n +\S/]) assert.match(USAGE, form);
    assert.deepEqual([calls(), saved()], [[], "older\n"]);
  });
}

// Starts hive: rent up
// hive rent up rents machines at AWS from the launch templates: which names it
// chooses, which templates it tries, and when it rents none.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { HiveError } from "../../src/error.ts";
import { rentMachines } from "../../src/runner/instances.ts";
import { CLI, LIMIT, ownHome, test } from "../dispatching.ts";
import { fakeAws, launchingAws } from "../fake-aws.ts";
import type { Launching } from "../fake-aws.ts";
import { commands, setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

/** Runs hive rent up. It doesn't block this process, in which fakeDispatcher answers. */
function rentUp(...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, "rent", "up", ...args], { timeout: LIMIT, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      resolve({ status: error === null ? 0 : typeof error.code === "number" ? error.code : null, stdout, stderr });
    });
  });
}

const [ARM, X86, ON_DEMAND] = ["hive-rent-arm64", "hive-rent-x86_64", "hive-rent-x86_64-on-demand"];

/** The arguments with which a machine of that name is launched from that template. */
const launch = (template: string, name: string) => `ec2 run-instances --launch-template LaunchTemplateName=${template} --tag-specifications ResourceType=instance,Tags=[{Key=Name,Value=${name}},{Key=hive-rent,Value=yes}] --output json`;

const rented = (name: string, what = "c8g.2xlarge on spot at $0.16") => `Rented ${name}, a ${what} an hour. It takes runs in a minute or two.\n`;

/** One of the dispatcher's files in the test's home folder, or null when there is none. */
function kept(name: "tiers" | "prices"): string | null {
  const file = path.join(process.env.HOME!, ".hive/dispatcher", name);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/** Gives a machine that isn't rented a tier and a price before the test, so that it shows that both are kept. */
function keepBefore(): void {
  const folder = path.join(process.env.HOME!, ".hive/dispatcher");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "tiers"), "2 mini\n");
  writeFileSync(path.join(folder, "prices"), "0.5 mini\n");
}

const worker = { state: "idle", why: null, isOff: false, tier: 4, since: 5, checkout: null };

test("hive rent up 2 gives each machine the lowest name that no instance and no connected worker has, and sets its tier and price before its launch", async (t) => {
  const workers = [
    { ...worker, name: "this Mac", isConnected: true },
    { ...worker, name: "ubuntu@rent-2", isConnected: true },
    { ...worker, name: "ubuntu@rent-3", isConnected: false, state: "unreachable", why: "it has gone" },
  ];
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers, waiting: [] })));
  const launches = launchingAws(t, { rented: ["rent-1"] });
  assert.deepEqual(await rentUp("2"), { status: 0, stdout: rented("rent-3") + rented("rent-4"), stderr: "" });
  assert.deepEqual(launches(), [
    { args: launch(ARM, "rent-3"), tiers: "4 ubuntu@rent-3\n", prices: "0.16 ubuntu@rent-3\n" },
    { args: launch(ARM, "rent-4"), tiers: "4 ubuntu@rent-3\n4 ubuntu@rent-4\n", prices: "0.16 ubuntu@rent-3\n0.16 ubuntu@rent-4\n" },
  ]);
});

test("two hives that rent at once choose two names, also when AWS lists a machine only some time after its launch", async (t) => {
  ownHome(t, "exit 0");
  const launches = launchingAws(t, { lag: 1 });
  const ended = await Promise.all([rentUp(), rentUp()]);
  assert.deepEqual(ended.map(({ status, stderr }) => [status, stderr]), [[0, ""], [0, ""]]);
  const said = ended.map(({ stdout }) => stdout.replace("Another hive is renting machines, so this one waits until it is done.\n", ""));
  assert.deepEqual(said.sort(), [rented("rent-1"), rented("rent-2")]);
  assert.deepEqual(launches().map(({ args }) => args), [launch(ARM, "rent-1"), launch(ARM, "rent-2")]);
});

/** What aws says when AWS refuses a launch with that code. */
const refusal = (code: string, why: string) => `An error occurred (${code}) when calling the RunInstances operation: ${why}`;
const NO_ROOM = refusal("InsufficientInstanceCapacity", "There is no Spot capacity available that matches your request");
const NO_QUOTA = refusal("MaxSpotInstanceCountExceeded", "Max spot instance count exceeded");
const NOT_THERE = refusal("InvalidLaunchTemplateName.NotFoundException", "The specified launch template does not exist");
const NOT_ALLOWED = refusal("UnauthorizedOperation", "You are not authorized to perform this operation");
const skipped = (template: string) => `There is no launch template called ${template} at AWS, so it is skipped.\n`;

/** Each row is what AWS answers for a template that doesn't launch, the arguments, the launches tried, each with the template, the name and the price at that moment, and how the command ends. */
const TRIES: [what: string, answers: Launching["refuses"], args: string[], tried: [template: string, name: string, price: string][], ends: { status: number; stdout: string; stderr: string }, prices: string][] = [
  [
    "goes on when there is no room for the first template and the second isn't there",
    { [ARM]: NO_ROOM, [X86]: NOT_THERE },
    [],
    [[ARM, "rent-1", "0.16"], [X86, "rent-1", "0.19"], [ON_DEMAND, "rent-1", "0.357"]],
    { status: 0, stdout: skipped(X86) + rented("rent-1", "c7i.2xlarge on demand at $0.357"), stderr: "" },
    "0.357 ubuntu@rent-1\n",
  ],
  [
    "goes on when the spot quota is used up",
    { [ARM]: NO_QUOTA },
    [],
    [[ARM, "rent-1", "0.16"], [X86, "rent-1", "0.19"]],
    { status: 0, stdout: rented("rent-1", "c7i.2xlarge on spot at $0.19"), stderr: "" },
    "0.19 ubuntu@rent-1\n",
  ],
  [
    "tries a template that isn't there only for the first machine",
    { [ARM]: NOT_THERE },
    ["2"],
    [[ARM, "rent-1", "0.16"], [X86, "rent-1", "0.19"], [X86, "rent-2", "0.19"]],
    { status: 0, stdout: skipped(ARM) + rented("rent-1", "c7i.2xlarge on spot at $0.19") + rented("rent-2", "c7i.2xlarge on spot at $0.19"), stderr: "" },
    "0.19 ubuntu@rent-1\n0.19 ubuntu@rent-2\n",
  ],
  [
    "launches no second machine when no template could launch the first, and says what AWS said to each",
    { [ARM]: NO_ROOM, [X86]: NOT_THERE, [ON_DEMAND]: NO_ROOM },
    ["2"],
    [[ARM, "rent-1", "0.16"], [X86, "rent-1", "0.19"], [ON_DEMAND, "rent-1", "0.357"]],
    { status: 1, stdout: skipped(X86), stderr: `No machine was rented as rent-1. AWS said:\n  ${ARM}: ${NO_ROOM}\n  ${X86}: ${NOT_THERE}\n  ${ON_DEMAND}: ${NO_ROOM}\n` },
    "",
  ],
  [
    "goes on to no other template when AWS refuses for another reason",
    { [ARM]: NOT_ALLOWED },
    [],
    [[ARM, "rent-1", "0.16"]],
    { status: 1, stdout: "", stderr: `No machine was rented as rent-1. AWS said:\n  ${ARM}: ${NOT_ALLOWED}\n` },
    "",
  ],
  [
    "goes on to no other template when the sign-in ends before the launch",
    { [ARM]: "Unable to locate credentials" },
    [],
    [[ARM, "rent-1", "0.16"]],
    { status: 1, stdout: "", stderr: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\n" },
    "",
  ],
];

for (const [what, refuses, args, tried, ends, prices] of TRIES) {
  test(`hive rent up ${what}`, async (t) => {
    ownHome(t, "exit 0");
    const launches = launchingAws(t, { refuses });
    assert.deepEqual(await rentUp(...args), ends);
    const calls = launches();
    assert.deepEqual(calls.map((call) => call.args), tried.map(([template, name]) => launch(template, name)));
    for (const [i, [, name, price]] of tried.entries()) {
      assert.ok(calls[i]!.tiers.includes(`4 ubuntu@${name}\n`), `the tier at try ${i + 1}`);
      assert.ok(calls[i]!.prices.endsWith(`${price} ubuntu@${name}\n`), `the price at try ${i + 1}`);
    }
    assert.equal(kept("prices"), prices);
  });
}

test("a launch that aws never answers may have worked, so hive tries nothing else, keeps the price and says so", async (t) => {
  ownHome(t, "exit 0");
  const launches = launchingAws(t, { refuses: { [ARM]: "never" } });
  const said: string[] = [];
  await assert.rejects(rentMachines("1", (line) => said.push(line), { launch: 1000, listed: 0, look: 10 }), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(error.message, "aws gave no answer in 1 seconds, so hive can't tell whether rent-1 was launched from hive-rent-arm64. See whether hive rent lists it before you rent again.");
    return true;
  });
  assert.deepEqual([said, launches().length, kept("prices")], [[], 1, "0.16 ubuntu@rent-1\n"]);
});

const names = (count: number) => Array.from({ length: count }, (_, i) => `rent-${i + 1}`);
const full = (count: number) => `hive rents 32 machines at most, rent-1 to rent-32, and ${count} are rented now.\n`;
const noCount = (count: string) => `hive rent up takes a whole number from 1 up, such as 2, and ${count} is none.\n`;

/** Each row is the arguments, the stand-in for aws, which gives back the launches that were tried, and what the command says. */
const REFUSED: [what: string, args: string[], aws: (t: TestContext) => () => unknown[], stderr: string][] = [
  ["2 more than 31", ["2"], (t) => launchingAws(t, { rented: names(31) }), full(31)],
  ["1 more than 32", [], (t) => launchingAws(t, { rented: names(32) }), full(32)],
  ["33", ["33"], (t) => launchingAws(t, {}), full(0)],
  ...["0", "1.5", "-1", "two"].map((count): [string, string[], (t: TestContext) => () => unknown[], string] => [`${count} machines`, [count], (t) => launchingAws(t, {}), noCount(count)]),
  [
    "a machine with no aws",
    [],
    (t) => {
      setEnv(t, "PATH", commands(t, { ps: 'exec /bin/ps "$@"' })); // Which the lock needs.
      return () => [];
    },
    "hive rents machines with the aws command, and there is none here. Install the AWS CLI and sign in.\n",
  ],
  [
    "a machine with no sign-in",
    [],
    (t) => {
      const calls = fakeAws(t, { says: "\nUnable to locate credentials\n" });
      return () => calls().filter(({ args }) => args.includes("run-instances"));
    },
    "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\n",
  ],
];

for (const [what, args, aws, stderr] of REFUSED) {
  test(`hive rent up refuses ${what} with exit 1, and leaves the tiers and prices as they were`, async (t) => {
    ownHome(t, "exit 0");
    keepBefore();
    const launches = aws(t);
    assert.deepEqual(await rentUp(...args), { status: 1, stdout: "", stderr });
    assert.deepEqual([launches(), kept("tiers"), kept("prices")], [[], "2 mini\n", "0.5 mini\n"]);
  });
}

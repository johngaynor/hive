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
import { drawing, fakeRandom } from "../fake-random.ts";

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

/** What hive says after the last machine when no level is set, at which the dispatcher keeps none that no run waits for. */
const AT_OFF = "The level is off, so the dispatcher gives each machine back once it has no run and no run waits for it. To have it keep them for longer, set another with hive rent level.\n";

/** One of the dispatcher's files in the test's home folder, or null when there is none. */
function kept(name: "tiers" | "prices" | "off" | "held"): string | null {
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

test("hive rent up 2 gives each machine a name of its own with a random number of 5 digits, and sets its tier and price before its launch", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...worker, name: "this Mac", isConnected: true }], waiting: [] })));
  setEnv(t, "NODE_OPTIONS", drawing(48213, 48213, 99999));
  const launches = launchingAws(t, {});
  assert.deepEqual(await rentUp("2"), { status: 0, stdout: rented("rent-48213") + rented("rent-99999") + AT_OFF, stderr: "" });
  assert.deepEqual(launches(), [
    { args: launch(ARM, "rent-48213"), tiers: "4 ubuntu@rent-48213\n", prices: "0.16 ubuntu@rent-48213\n", off: "", held: "" },
    { args: launch(ARM, "rent-99999"), tiers: "4 ubuntu@rent-48213\n4 ubuntu@rent-99999\n", prices: "0.16 ubuntu@rent-48213\n0.16 ubuntu@rent-99999\n", off: "", held: "" },
  ]);
});

/** Each row is what has the name rent-48213 already: an instance, a worker that the dispatcher lists, or a price. */
const TAKEN: [what: string, instances: string[], workers: object[], prices: string][] = [
  ["a rented machine", ["rent-48213"], [], ""],
  ["a worker that has gone and that the dispatcher still lists", [], [{ ...worker, name: "ubuntu@rent-48213", isConnected: false, state: "unreachable", why: "it has gone" }], ""],
  ["a price", [], [], "0.5 ubuntu@rent-48213\n"],
];

for (const [what, instances, workers, prices] of TAKEN) {
  test(`hive rent up draws another name when the first is that of ${what}`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...worker, name: "this Mac", isConnected: true }, ...workers], waiting: [] })));
    writeFileSync(path.join(process.env.HOME!, ".hive/dispatcher/prices"), prices);
    setEnv(t, "NODE_OPTIONS", drawing(48213, 10000));
    const launches = launchingAws(t, { rented: instances });
    assert.deepEqual(await rentUp(), { status: 0, stdout: rented("rent-10000") + AT_OFF, stderr: "" });
    assert.deepEqual(launches().map(({ args }) => args), [launch(ARM, "rent-10000")]);
    assert.equal(kept("prices"), `${prices}0.16 ubuntu@rent-10000\n`);
  });
}

test("two hives that rent at once choose two names, also when AWS lists a machine only some time after its launch", async (t) => {
  ownHome(t, "exit 0");
  setEnv(t, "NODE_OPTIONS", drawing()); // Both draw 10001 first.
  const launches = launchingAws(t, { lag: 1 });
  const ended = await Promise.all([rentUp(), rentUp()]);
  assert.deepEqual(ended.map(({ status, stderr }) => [status, stderr]), [[0, ""], [0, ""]]);
  const said = ended.map(({ stdout }) => stdout.replace("Another hive is renting machines, so this one waits until it is done.\n", ""));
  assert.deepEqual(said.sort(), [rented("rent-10001") + AT_OFF, rented("rent-10002") + AT_OFF]);
  assert.deepEqual(launches().map(({ args }) => args), [launch(ARM, "rent-10001"), launch(ARM, "rent-10002")]);
});

/** What aws says when AWS refuses a launch with that code. */
const refusal = (code: string, why: string) => `An error occurred (${code}) when calling the RunInstances operation: ${why}`;
const NO_ROOM = refusal("InsufficientInstanceCapacity", "There is no Spot capacity available that matches your request");
const NO_QUOTA = refusal("MaxSpotInstanceCountExceeded", "Max spot instance count exceeded");
const NOT_THERE = refusal("InvalidLaunchTemplateName.NotFoundException", "The specified launch template does not exist");
const NOT_ALLOWED = refusal("UnauthorizedOperation", "You are not authorized to perform this operation");
const skipped = (template: string) => `There is no launch template called ${template} at AWS, so it is skipped.\n`;

/** What hive says of a dispatcher that answers with an error. */
const NO_STANDS = "The dispatcher didn't say how its machines stand. It answered with 500.\n";

/** Each row is what AWS answers for a template that doesn't launch, the arguments, the launches tried, each with the template, the name and the price at that moment, how the command ends, and the prices then. Last come the question from which on a dispatcher that runs answers with an error, what aws prints for a launch, the dispatcher's file that can't be used from the first launch on, and the word in the file with the level at which the dispatcher rents, where the row needs them. The test's home folder is ~ in what the command says. */
const TRIES: [what: string, answers: Launching["refuses"], args: string[], tried: [template: string, name: string, price: string][], ends: { status: number; stdout: string; stderr: string }, prices: string, more?: { fails?: number; level?: string } & Pick<Launching, "prints" | "breaks">][] = [
  [
    "goes on when there is no room for the first template and the second isn't there",
    { [ARM]: NO_ROOM, [X86]: NOT_THERE },
    [],
    [[ARM, "rent-10001", "0.16"], [X86, "rent-10001", "0.19"], [ON_DEMAND, "rent-10001", "0.357"]],
    { status: 0, stdout: skipped(X86) + rented("rent-10001", "c7i.2xlarge on demand at $0.357") + AT_OFF, stderr: "" },
    "0.357 ubuntu@rent-10001\n",
  ],
  [
    "goes on when the spot quota is used up",
    { [ARM]: NO_QUOTA },
    [],
    [[ARM, "rent-10001", "0.16"], [X86, "rent-10001", "0.19"]],
    { status: 0, stdout: rented("rent-10001", "c7i.2xlarge on spot at $0.19") + AT_OFF, stderr: "" },
    "0.19 ubuntu@rent-10001\n",
  ],
  [
    "doesn't say that the machine is given back at once when the level is low",
    {},
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 0, stdout: rented("rent-10001"), stderr: "" },
    "0.16 ubuntu@rent-10001\n",
    { level: "low" },
  ],
  [
    "says that it can't tell when the machine is given back when the file with the level has none",
    {},
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 0, stdout: `${rented("rent-10001")}When the dispatcher gives it back can't be told. ~/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>.\n`, stderr: "" },
    "0.16 ubuntu@rent-10001\n",
    { level: "fast" },
  ],
  [
    "tries a template that isn't there only for the first machine",
    { [ARM]: NOT_THERE },
    ["2"],
    [[ARM, "rent-10001", "0.16"], [X86, "rent-10001", "0.19"], [X86, "rent-10002", "0.19"]],
    { status: 0, stdout: skipped(ARM) + rented("rent-10001", "c7i.2xlarge on spot at $0.19") + rented("rent-10002", "c7i.2xlarge on spot at $0.19") + AT_OFF, stderr: "" },
    "0.19 ubuntu@rent-10001\n0.19 ubuntu@rent-10002\n",
  ],
  [
    "launches no second machine when no template could launch the first, and says what AWS said to each",
    { [ARM]: NO_ROOM, [X86]: NOT_THERE, [ON_DEMAND]: NO_ROOM },
    ["2"],
    [[ARM, "rent-10001", "0.16"], [X86, "rent-10001", "0.19"], [ON_DEMAND, "rent-10001", "0.357"]],
    { status: 1, stdout: skipped(X86), stderr: `No machine was rented as rent-10001. AWS said:\n  ${ARM}: ${NO_ROOM}\n  ${X86}: ${NOT_THERE}\n  ${ON_DEMAND}: ${NO_ROOM}\n` },
    "",
  ],
  [
    "goes on to no other template when AWS refuses for another reason",
    { [ARM]: NOT_ALLOWED },
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 1, stdout: "", stderr: `No machine was rented as rent-10001. AWS said:\n  ${ARM}: ${NOT_ALLOWED}\n` },
    "",
  ],
  [
    "goes on to no other template when the sign-in ends before the launch",
    { [ARM]: "Unable to locate credentials" },
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 1, stdout: "", stderr: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\n" },
    "",
  ],
  [
    "still says what AWS said to the first template when the sign-in ends before the second",
    { [ARM]: NO_ROOM, [X86]: "Unable to locate credentials" },
    [],
    [[ARM, "rent-10001", "0.16"], [X86, "rent-10001", "0.19"]],
    { status: 1, stdout: "", stderr: `No machine was rented as rent-10001. AWS said:\n  ${ARM}: ${NO_ROOM}\nhive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again.\n` },
    "",
  ],
  ...([["tier", 4], ["price", 5]] as const).map(([what, fails]): (typeof TRIES)[number] => [
    `says what AWS said, and leaves no price, when the dispatcher fails as the ${what} for the second template is set`,
    { [ARM]: NO_ROOM },
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 1, stdout: "", stderr: `No machine was rented as rent-10001. AWS said:\n  ${ARM}: ${NO_ROOM}\n${NO_STANDS}` },
    "",
    { fails },
  ]),
  [
    "says what AWS said, and leaves no price, when the tiers can't be read as the second template is set",
    { [ARM]: NO_ROOM },
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 1, stdout: "", stderr: `No machine was rented as rent-10001. AWS said:\n  ${ARM}: ${NO_ROOM}\nThe tiers of the machines can't be read from ~/.hive/dispatcher/tiers: EISDIR: illegal operation on a directory, read\n` },
    "",
    { breaks: "tiers" },
  ],
  [
    "says what AWS said, and that the price may still be there, when the prices can't be saved as the second template is set",
    { [ARM]: NO_ROOM },
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 1, stdout: "", stderr: `No machine was rented as rent-10001. AWS said:\n  ${ARM}: ${NO_ROOM}\nThe prices of the rented machines can't be saved to ~/.hive/dispatcher/prices: EISDIR: illegal operation on a directory, open '~/.hive/dispatcher/prices.new'\nIts price may still be there.\n` },
    "0.16 ubuntu@rent-10001\n",
    { breaks: "prices.new" },
  ],
  [
    "tries no other template and keeps the price when aws launches a machine but its answer can't be read",
    {},
    [],
    [[ARM, "rent-10001", "0.16"]],
    { status: 1, stdout: "", stderr: "hive can't read what aws answered, since it isn't JSON. So hive can't tell whether rent-10001 was launched from hive-rent-arm64. See whether hive rent lists it before you rent again.\n" },
    "0.16 ubuntu@rent-10001\n",
    { prints: "Hello" },
  ],
];

for (const [what, refuses, args, tried, ends, prices, { fails, level, ...more } = {}] of TRIES) {
  test(`hive rent up ${what}`, async (t) => {
    let asked = 0;
    if (fails === undefined) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(++asked < fails ? 200 : 500).end(JSON.stringify({ workers: [], waiting: [] })));
    if (level !== undefined) {
      const folder = path.join(process.env.HOME!, ".hive/dispatcher");
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, "rent-level"), `${level}\n`);
    }
    setEnv(t, "NODE_OPTIONS", drawing());
    const launches = launchingAws(t, { refuses, ...more });
    const { status, ...said } = await rentUp(...args);
    const [stdout, stderr] = [said.stdout, said.stderr].map((text) => text.replaceAll(process.env.HOME!, "~"));
    assert.deepEqual({ status, stdout, stderr }, ends);
    const calls = launches();
    assert.deepEqual(calls.map((call) => call.args), tried.map(([template, name]) => launch(template, name)));
    for (const [i, [, name, price]] of tried.entries()) {
      assert.ok(calls[i]!.tiers.includes(`4 ubuntu@${name}\n`), `the tier at try ${i + 1}`);
      assert.ok(calls[i]!.prices.endsWith(`${price} ubuntu@${name}\n`), `the price at try ${i + 1}`);
    }
    assert.equal(kept("prices"), prices);
    if (more.breaks !== "tiers") assert.equal(kept("tiers"), more.breaks === "prices.new" ? "" : prices.replace(/^\S+/gm, "4"), "only a machine that is or may be there has a tier");
  });
}

test("hive rent up leaves the files of the machines that are switched off and held as they are, and says nothing of them", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [] })));
  setEnv(t, "NODE_OPTIONS", drawing());
  const [off, held] = ["ubuntu@rent-10001\nthis Mac\n", "a@rent-10001\nubuntu@rent-10001\n"];
  for (const [file, text] of [["off", off], ["held", held]] as const) writeFileSync(path.join(process.env.HOME!, ".hive/dispatcher", file), text);
  const launches = launchingAws(t, {});
  assert.deepEqual(await rentUp(), { status: 0, stdout: rented("rent-10001") + AT_OFF, stderr: "" });
  assert.deepEqual(launches().map((one) => [one.off, one.held]), [[off, held]]);
  assert.deepEqual([kept("off"), kept("held")], [off, held]);
});

test("a launch that aws never answers may have worked, so hive tries nothing else, keeps the price and says so", async (t) => {
  ownHome(t, "exit 0");
  fakeRandom(t);
  const launches = launchingAws(t, { refuses: { [ARM]: "never" } });
  const said: string[] = [];
  await assert.rejects(rentMachines("1", (line) => said.push(line), { launch: 1000, listed: 0, look: 10 }), (error) => {
    assert.ok(error instanceof HiveError);
    assert.equal(error.message, "aws gave no answer in 1 seconds, so hive can't tell whether rent-10001 was launched from hive-rent-arm64. See whether hive rent lists it before you rent again.");
    return true;
  });
  assert.deepEqual([said, launches().length, kept("prices")], [[], 1, "0.16 ubuntu@rent-10001\n"]);
});

test("hive rent up still says what AWS said when the price can't be taken away, and that it may still be there", async (t) => {
  const home = ownHome(t, "exit 0");
  setEnv(t, "NODE_OPTIONS", drawing());
  launchingAws(t, { refuses: { [ARM]: NOT_ALLOWED }, breaks: "prices" });
  const { status, stdout, stderr } = await rentUp();
  assert.deepEqual([status, stdout], [1, ""]);
  const [first, second, third] = stderr.split("\n");
  assert.deepEqual([first, second], ["No machine was rented as rent-10001. AWS said:", `  ${ARM}: ${NOT_ALLOWED}`]);
  assert.ok(third!.startsWith(`Its price may still be there. The prices of the rented machines can't be read from ${home}/.hive/dispatcher/prices: EISDIR`), third);
});

const IS_FOLDER = "EISDIR: illegal operation on a directory, read\n";

/** Each row is a file of the dispatcher that is a folder from the start, so that it can't be read, or can't be saved when its name ends in .new, and what the command says, with the test's home folder as ~. */
const UNUSABLE: [file: string, stderr: string][] = [
  ["renting", `hive can't take the lock ~/.hive/dispatcher/renting, which has one hive rent at a time: ${IS_FOLDER}`],
  ["own-token", `The dispatcher can't be reached, since one of its files in ~/.hive/dispatcher can't be read: ${IS_FOLDER}`],
  ["tiers", `The tiers of the machines can't be read from ~/.hive/dispatcher/tiers: ${IS_FOLDER}`],
  ["prices", `The prices of the rented machines can't be read from ~/.hive/dispatcher/prices: ${IS_FOLDER}`],
  ["prices.new", "The prices of the rented machines can't be saved to ~/.hive/dispatcher/prices: EISDIR: illegal operation on a directory, open '~/.hive/dispatcher/prices.new'\n"],
];

for (const [file, stderr] of UNUSABLE) {
  test(`hive rent up says why and launches nothing when ~/.hive/dispatcher/${file.replace(".new", "")} can't be ${file.endsWith(".new") ? "saved" : "read"}, with exit 1, leaves the price of another machine, and gives no tier`, async (t) => {
    await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [] })));
    const folder = path.join(process.env.HOME!, ".hive/dispatcher");
    if (file !== "prices") writeFileSync(path.join(folder, "prices"), "0.5 ubuntu@rent-7\n");
    mkdirSync(path.join(folder, file));
    const launches = launchingAws(t, {});
    const ended = await rentUp();
    assert.deepEqual({ ...ended, stderr: ended.stderr.replaceAll(process.env.HOME!, "~") }, { status: 1, stdout: "", stderr });
    assert.deepEqual(launches(), []);
    if (file !== "prices") assert.equal(kept("prices"), "0.5 ubuntu@rent-7\n");
    if (file !== "tiers") assert.ok(!kept("tiers"), "no tier is left");
  });
}

test("hive rent up doesn't say that a price may still be there when the prices can't be read any more as it sets the first one", async (t) => {
  let asked = 0;
  await fakeDispatcher(t, (to) => {
    if (++asked === 2) mkdirSync(path.join(process.env.HOME!, ".hive/dispatcher/prices")); // It asks for the names first, then for the tier, then for the price.
    to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [] }));
  });
  const launches = launchingAws(t, {});
  const ended = await rentUp();
  assert.deepEqual({ ...ended, stderr: ended.stderr.replaceAll(process.env.HOME!, "~") }, { status: 1, stdout: "", stderr: `The prices of the rented machines can't be read from ~/.hive/dispatcher/prices: ${IS_FOLDER}` });
  assert.deepEqual([launches(), asked], [[], 3]);
  assert.equal(kept("tiers"), "", "the tier was set, and is taken away");
});

/** Each row is how aws fails to list the machines after a launch. */
for (const [what, listing] of [["fails", "Unable to locate credentials"], ["never answers", "never"]] as const) {
  test(`a machine that was launched stays rented when aws ${what} as hive waits for it to be listed, and hive waits no longer than its limit`, async (t) => {
    ownHome(t, "exit 0");
    fakeRandom(t);
    launchingAws(t, { listing });
    const said: string[] = [];
    const start = Date.now();
    await rentMachines("1", (line) => said.push(`${line}\n`), { launch: 10_000, listed: 1000, look: 10 });
    const took = Date.now() - start;
    assert.deepEqual([said, kept("prices")], [[rented("rent-10001")], "0.16 ubuntu@rent-10001\n"]);
    assert.ok(took >= 1000 && took < 15_000, `it took ${took} ms`); // One look alone may take 30 seconds elsewhere.
  });
}

/** So many machines, every other one with a name from before hive drew them. */
const names = (count: number) => Array.from({ length: count }, (_, i) => `rent-${i % 2 === 0 ? i + 1 : 48213 + i}`);
const full = (count: number) => `hive rents 32 machines at most, and ${count} are rented now.\n`;
const noCount = (count: string) => `hive rent up takes a whole number from 1 up, such as 2, and ${count} is none.\n`;

test("hive rent up rents the 32nd machine, since a worker and a price of a machine that AWS doesn't list don't count", async (t) => {
  await fakeDispatcher(t, (to) => to.writeHead(200).end(JSON.stringify({ workers: [{ ...worker, name: "this Mac", isConnected: true }, { ...worker, name: "ubuntu@rent-50", isConnected: true }], waiting: [] })));
  writeFileSync(path.join(process.env.HOME!, ".hive/dispatcher/prices"), "0.5 ubuntu@rent-60\n");
  setEnv(t, "NODE_OPTIONS", drawing());
  const launches = launchingAws(t, { rented: names(31) });
  assert.deepEqual(await rentUp(), { status: 0, stdout: rented("rent-10001") + AT_OFF, stderr: "" });
  assert.deepEqual(launches().map(({ args }) => args), [launch(ARM, "rent-10001")]);
});

/** Each row is the arguments, the stand-in for aws, which gives back the launches that were tried, what the command says, and the status and the workers that a dispatcher answers with, where one runs. */
const REFUSED: [what: string, args: string[], aws: (t: TestContext) => () => unknown[], stderr: string, dispatcher?: [status: number, workers: object[]]][] = [
  [
    "a machine when the dispatcher is of an older hive, which can't say who is connected,",
    [],
    (t) => launchingAws(t, {}),
    "The dispatcher is of an older hive, so it can't say whether ubuntu@rent-10001 is connected. Stop it, then start it again.\n",
    [200, [{ ...worker, name: "ubuntu@rent-10001" }]],
  ],
  ["a machine when the dispatcher answers with an error,", [], (t) => launchingAws(t, {}), NO_STANDS, [500, []]],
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

for (const [what, args, aws, stderr, dispatcher] of REFUSED) {
  test(`hive rent up refuses ${what} with exit 1, and leaves the tiers and prices as they were`, async (t) => {
    if (dispatcher === undefined) ownHome(t, "exit 0");
    else await fakeDispatcher(t, (to) => to.writeHead(dispatcher[0]).end(JSON.stringify({ workers: dispatcher[1], waiting: [] })));
    keepBefore();
    const launches = aws(t);
    assert.deepEqual(await rentUp(...args), { status: 1, stdout: "", stderr });
    assert.deepEqual([launches(), kept("tiers"), kept("prices")], [[], "2 mini\n", "0.5 mini\n"]);
  });
}

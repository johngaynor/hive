// Starts hive: remote
// What get_fleet of hive remote gives of the machines that run the tests and of how
// the dispatcher rents: once through the real dispatcher that rent-level-shared.ts
// has, and else with one that says what the test wants.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import { HELD, OWN, dispatcherFile } from "../../src/runner/reach.ts";
import type { State, WorkerState } from "../../src/runner/reach.ts";
import { addLine } from "../../src/runner/scaler-log.ts";
import { standsHere } from "../../src/runner/stands.ts";
import { test, until } from "../dispatching.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { commands } from "../fake-claude.ts";
import { MINUTE } from "../runner/dispatcher-shared.ts";
import { cantReach, drawn, sceneOf, standOf } from "../runner/rent-level-shared.ts";
import { getFleet, startRemote } from "./remote-shared.ts";

const NOT_ALLOWED = "An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized to perform this operation.";

test("get_fleet gives the machines of a dispatcher that runs, with a rented one that has a run and one that is lost, and the newest 20 lines of what it did, the oldest first", async (t) => {
  const { cloud, look, works, connects, handsIn } = await sceneOf(t, "moderate");
  const setPrices = (...lines: string[]) => writeFileSync(dispatcherFile("prices"), lines.map((line) => `${line}\n`).join(""));
  cloud.add("rent-1");
  setPrices("0.16 ubuntu@rent-1");
  const now = Date.now();
  const at = (ago: number) => new Date(now - ago).toISOString();
  const rented = (i: number) => ({ time: at(i * MINUTE), did: "rented" as const, machines: [`rent-${100 + i}`], why: `${i} runs waited, with 1 of 8 rented` });
  for (const first of [2, 1]) for (let i = first; i <= 24; i += 2) addLine(rented(i)); // Not in the order of their times.
  addLine({ time: at(30_000), did: "level", from: "low", to: "moderate", why: "you set it, from now on" });
  writeFileSync(dispatcherFile("scaler.jsonl"), `${JSON.stringify({ time: at(20_000), did: "rented", why: "it has no machines" })}\n`, { flag: "a" });

  const busy = await works("ubuntu@rent-1");
  await handsIn("a");
  await until("rent-1 has a run", () => busy.has() !== null);
  await handsIn("b"); // For which the dispatcher rents one once it has waited for 5 minutes.
  cloud.fails(`${NOT_ALLOWED} Encoded authorization failure message: abc_123`, "run-instances");
  await look(5 * MINUTE);
  await until("the rent is refused", async () => typeof (await standsHere())!.renting?.why === "string");
  cloud.add("rent-2"); // Only now, or the run would wait for it.
  setPrices("0.16 ubuntu@rent-1", "0.17 ubuntu@rent-2");
  await connects("ubuntu@rent-2", "just isn't installed. Install it.");
  await until("rent-2 is lost", async () => (await standOf("ubuntu@rent-2"))?.state === "unreachable");

  const { isError, found } = await getFleet(await startRemote(t));
  const run = (await standOf("ubuntu@rent-1"))!.run;
  assert.equal(typeof run, "number");
  const { time, ...refused } = found.did.at(-1);
  assert.ok(Date.parse(time) >= now, time);
  assert.deepEqual([isError, { ...found, did: [...found.did.slice(0, -1), refused] }], [false, {
    dispatcher_runs: true,
    machines: [
      { name: OWN, rented: false, price: null, tier: 1, state: "off", why: null, run: null },
      { name: "ubuntu@rent-1", rented: true, price: 0.16, tier: 1, state: "busy", why: null, run },
      { name: "ubuntu@rent-2", rented: true, price: 0.17, tier: 1, state: "lost", why: "just isn't installed.", run: null },
    ],
    level: "moderate",
    level_until: null,
    refused: `hive-rent-arm64: ${NOT_ALLOWED}`,
    did: [
      ...Array.from({ length: 19 }, (_, i) => rented(19 - i)),
      { did: "refused", machines: drawn(1), why: `No machine was rented as ${drawn(1)[0]}. AWS said:\n  hive-rent-arm64: ${NOT_ALLOWED} Encoded authorization failure message: <account>` },
    ],
  }]);
});

const worker = (name: string, state: WorkerState["state"], more: Partial<WorkerState> = {}): WorkerState => ({ name, state, why: null, isOff: false, tier: 1, since: 5, checkout: null, ...more });
const says = (to: ServerResponse, state: Partial<State>) => void to.writeHead(200).end(JSON.stringify({ workers: [], waiting: [], renting: { rented: 0, why: null }, ...state }));

test("get_fleet gives only its own fields of a machine in each state, this computer first as this Mac, also when that has a name", async (t) => {
  const workers = [
    worker("ubuntu@rent-6", "busy", { isOff: true, checkout: "/code/a", areas: ["card"], shard: "1/2", run: 12, rented: { price: 0.16, since: 5, cost: 2 } }),
    worker("ubuntu@rent-5", "unreachable", { why: "it has gone. Look at it." }),
    worker("mini-4", "idle", { tier: undefined }),
    worker("mini-3", "unreachable", { why: HELD, isConnected: true }),
    worker("mini-2", "off", { isOff: true, tier: 3 }),
    worker("mini-1", "idle", { tier: 2, isKept: true }),
    worker(OWN, "busy", { checkout: "/code/b", run: 7 }),
  ];
  await fakeDispatcher(t, (to) => says(to, { workers }));
  writeFileSync(path.join(process.env.HOME!, ".hive/name"), "john\n");
  writeFileSync(dispatcherFile("prices"), "9 john\n0.16 ubuntu@rent-6\n0.17 ubuntu@rent-5\n");
  const { found } = await getFleet(await startRemote(t));
  const mine = { rented: false, price: null, why: null, run: null };
  assert.deepEqual([found.dispatcher_runs, found.machines], [true, [
    { ...mine, name: OWN, tier: 1, state: "busy", run: 7 },
    { ...mine, name: "mini-1", tier: 2, state: "free" },
    { ...mine, name: "mini-2", tier: 3, state: "off" },
    { ...mine, name: "mini-3", tier: 1, state: "held", why: HELD },
    { ...mine, name: "mini-4", tier: 1, state: "free" },
    { name: "ubuntu@rent-5", rented: true, price: 0.17, tier: 1, state: "lost", why: "it has gone.", run: null },
    { name: "ubuntu@rent-6", rented: true, price: 0.16, tier: 1, state: "busy", why: null, run: 12 },
  ]]);
});

const REFUSED = `No machine was rented as rent-5. AWS said:\n  hive-rent-arm64: ${NOT_ALLOWED}\n  hive-rent-x86: no`;
/** Each row is the file with the level, or null for none, why the dispatcher says that it can't rent, and what get_fleet gives of both. */
const LEVELS: [what: string, file: string | null, why: string | null, given: { level: string; level_until: string | null; refused: string | null }][] = [
  ["no level was ever set", null, null, { level: "off", level_until: null, refused: null }],
  ["a level has no end", "aggressive\n", null, { level: "aggressive", level_until: null, refused: null }],
  ["a level holds for a while", "max 2099-12-22T10:32:00.000Z\nlow\n", null, { level: "max", level_until: "2099-12-22T10:32:00.000Z", refused: null }],
  ["the time of a level is over", "max 2020-12-22T10:32:00.000Z\nlow\n", null, { level: "low", level_until: null, refused: null }],
  ["AWS refused a launch", "low\n", REFUSED, { level: "low", level_until: null, refused: `hive-rent-arm64: ${NOT_ALLOWED}` }],
  ["AWS can't be reached", "low\n", cantReach("Unable to locate credentials"), { level: "low", level_until: null, refused: "hive can't reach AWS with this computer's sign-in: Unable to locate credentials." }],
];

test("get_fleet gives the level that holds now, until when in UTC, and why a rent was refused while the dispatcher says so", async (t) => {
  let why: string | null = null;
  await fakeDispatcher(t, (to) => says(to, { renting: { rented: 1, why } }));
  const remote = await startRemote(t);
  for (const [what, file, refusal, given] of LEVELS) {
    if (file === null) rmSync(dispatcherFile("rent-level"), { force: true });
    else writeFileSync(dispatcherFile("rent-level"), file);
    why = refusal;
    const { level, level_until, refused } = (await getFleet(remote)).found;
    assert.deepEqual({ level, level_until, refused }, given, what);
  }
});

/** The names of the files in the dispatcher's folder, each with its text. */
const filesNow = () => {
  const folder = path.dirname(dispatcherFile("port"));
  return readdirSync(folder).sort().map((name) => [name, statSync(path.join(folder, name)).isFile() ? readFileSync(path.join(folder, name), "utf8") : null]);
};

test("get_fleet hides each path, token, address and AWS account in its texts, runs no aws and no ssh, and changes no file", async (t) => {
  const notes = 'echo "$*" >> "$0-calls"';
  const bin = commands(t, { aws: notes, ssh: notes });
  const [workers, own] = ["1".repeat(64), "2".repeat(64)];
  let state: Partial<State> = {};
  await fakeDispatcher(t, (to) => says(to, state));
  writeFileSync(dispatcherFile("token"), workers);
  writeFileSync(dispatcherFile("own-token"), own);
  writeFileSync(dispatcherFile("rent-level"), "low\n");
  const remote = await startRemote(t);
  state = {
    workers: [
      worker("/srv/a/mini", "unreachable", { why: `it looked in /srv/10.0.0.5/123456789012/f with ${own} at fd7a:115c:a1e0::1. Look there` }),
      worker("you@10.0.0.5", "idle"),
    ],
    renting: { rented: 1, why: `No machine was rented as rent-9. AWS said:\n  hive-rent-arm64: User: arn:aws:iam::123456789012:user/admin of 123456789012, by http://100.101.102.103:4483/a and ${remote.token}. No` },
  };
  const time = "2026-12-22T14:21:02.000Z";
  addLine({ time, did: "gave-back", machines: ["rent-1", "10.0.0.8"], why: `${remote.act} ${workers} at [fd7a::1]:4483, ::ffff:10.0.0.6 and mini:fd7a:115c:a1e0:0:0:0:0:1:4483, not 10.0.0.7... Encoded authorization failure message: AbC-123_x for ${process.env.HOME}/b, at 14:21:02 by v1.2.3 of 1234567890123` });
  const before = filesNow();
  const { isError, found } = await getFleet(remote);
  const other = { rented: false, price: null, tier: 1, run: null };
  assert.deepEqual([isError, found], [false, {
    dispatcher_runs: true,
    machines: [
      { ...other, name: OWN, state: "free", why: null },
      { ...other, name: "<path>", state: "lost", why: "it looked in <path> with <token> at <address>." },
      { ...other, name: "you@<address>", state: "free", why: null },
    ],
    level: "low",
    level_until: null,
    refused: "hive-rent-arm64: User: <account> of <account>, by http://<address>:4483/a and <token>.",
    did: [{ time, did: "gave-back", machines: ["rent-1", "<address>"], why: "<token> <token> at [<address>]:4483, <address> and mini:<address>:4483, not <address>... Encoded authorization failure message: <account> for <path>, at 14:21:02 by v1.2.3 of 1234567890123" }],
  }]);
  assert.deepEqual(["aws", "ssh"].filter((name) => existsSync(path.join(bin, `${name}-calls`))), []);
  assert.deepEqual(filesNow(), before);
});

const folderAt = (name: "rent-level" | "prices" | "scaler.jsonl") => () => mkdirSync(dispatcherFile(name));
const IS_FOLDER = "EISDIR: illegal operation on a directory, read";

/** Each row is what is wrong, what makes it so, what the dispatcher answers, and what get_fleet says. */
const FAILS: [what: string, spoil: () => void, answer: (to: ServerResponse) => void, says: string][] = [
  ["the file of the level has none that hive knows", () => writeFileSync(dispatcherFile("rent-level"), "fast\n"), (to) => says(to, {}), "<path> has no level that hive knows."],
  ["the file of the level can't be read", folderAt("rent-level"), (to) => says(to, {}), `The level at which the dispatcher rents can't be read from <path>: ${IS_FOLDER}`],
  ["the prices can't be read", folderAt("prices"), (to) => says(to, {}), `The prices of the rented machines can't be read from <path>: ${IS_FOLDER}`],
  ["what the dispatcher did can't be read", folderAt("scaler.jsonl"), (to) => says(to, {}), `hive can't read what the dispatcher did: ${IS_FOLDER}`],
  ["the dispatcher refuses to say", () => {}, (to) => void to.writeHead(401).end(), "The dispatcher didn't say how its machines stand."],
  ["the dispatcher is of an older hive", () => {}, (to) => void to.writeHead(404).end(), "The dispatcher is of an older hive, so it can't say which machines run the tests."],
  ["the dispatcher is of an older hive that doesn't rent by the level", () => writeFileSync(dispatcherFile("rent-level"), "aggressive\n"), (to) => says(to, { workers: [worker(OWN, "idle")], renting: undefined }), "The dispatcher is of an older hive, so it doesn't go by the level."],
  ["nothing listens on the dispatcher's port", () => writeFileSync(dispatcherFile("port"), "1"), () => {}, "The dispatcher can't be reached: connect ECONNREFUSED <address>:1"],
];
for (const [what, spoil, answer, text] of FAILS) {
  test(`get_fleet fails and says why in one sentence when ${what}`, async (t) => {
    await fakeDispatcher(t, answer);
    spoil();
    assert.deepEqual(await getFleet(await startRemote(t)), { isError: true, text, found: null });
  });
}

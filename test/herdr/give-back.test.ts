// Starts hive: none
// give-back.ts, which the button Give back of the tile Fleet runs. How a machine is
// given back is in test/runner/rent-down.test.ts, and the button in fleet-tile.test.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { dispatcherFile } from "../../src/runner/reach.ts";
import { test, until } from "../dispatching.ts";
import { fakeAws } from "../fake-aws.ts";
import type { AwsAnswer, AwsCall } from "../fake-aws.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";

const instance = (id: string, name: string) => ({ InstanceId: id, InstanceType: "c8g.2xlarge", LaunchTime: "2026-12-21T14:02:00+00:00", State: { Name: "running" }, Tags: [{ Key: "hive-rent", Value: "yes" }, { Key: "Name", Value: name }] });
const TWO = { Reservations: [{ Instances: [instance("i-01", "rent-1"), instance("i-02", "rent-2")] }] };
const terminated = (calls: AwsCall[]) => calls.flatMap(({ args }) => /^ec2 terminate-instances --instance-ids (.+) --output json$/.exec(args)?.[1] ?? []);
const offNow = () => (existsSync(dispatcherFile("off")) ? readFileSync(dispatcherFile("off"), "utf8").split("\n").filter(Boolean) : []);

/** Has a dispatcher with the workers of rent-1 and rent-2, where rent-2 has a run or none, and is gone once its instance is terminated, and an aws that says that to a termination. */
async function rentedTwo(t: TestContext, isBusy: boolean, terminate?: AwsAnswer): Promise<() => AwsCall[]> {
  let calls = (): AwsCall[] => [];
  await fakeDispatcher(t, (to) => {
    const isGone = terminate === undefined && terminated(calls()).length > 0;
    const workers = ["ubuntu@rent-1", "ubuntu@rent-2"].filter((name) => !(isGone && name.endsWith("2"))).map((name) => {
      const isOff = offNow().includes(name);
      return { name, state: isBusy ? "busy" : isOff ? "off" : "idle", why: null, isOff, tier: 4, isConnected: true, since: 5, checkout: null };
    });
    to.writeHead(200).end(JSON.stringify({ workers, waiting: [] }));
  });
  calls = fakeAws(t, { prints: TWO }, terminate);
  return calls;
}

/** Starts give-back.ts. It doesn't block this process, in which the dispatcher answers. */
function start(t: TestContext, ...args: string[]) {
  const running = spawn(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/give-back.ts"), ...args], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => running.kill("SIGKILL"));
  let [stdout, stderr] = ["", ""];
  running.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
  running.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
  return { running, said: () => stdout, ended: once(running, "close").then(([status]) => ({ status: status as number | null, stdout, stderr })) };
}

const NO_NAME = "Give the name of one rented machine, as in rent-2.\n";
/** Each row is what give-back.ts is given, what AWS says to a termination, how it ends, and the IDs that aws was to terminate. */
const GIVEN: [what: string, args: string[], terminate: AwsAnswer | undefined, ends: { status: number; stdout: string; stderr: string }, ids: string[]][] = [
  ["gives back that machine alone", ["rent-2"], undefined, { status: 0, stdout: "Gave rent-2 back.\n", stderr: "" }, ["i-02"]],
  ["says why when AWS refuses", ["rent-2"], { says: "\n\u001b[31mYou are not authorized.\n" }, { status: 1, stdout: "", stderr: "hive can't reach AWS with this computer's sign-in: ␛[31mYou are not authorized. Sign in, such as with aws sso login or aws configure, and run this again.\nrent-2 wasn't given back. It gets test runs again.\n" }, ["i-02"]],
  ["takes --all for a name", ["--all"], undefined, { status: 1, stdout: "", stderr: "No rented machine is called --all.\n" }, []],
  ["refuses no name", [], undefined, { status: 1, stdout: "", stderr: NO_NAME }, []],
  ["refuses two names", ["rent-1", "rent-2"], undefined, { status: 1, stdout: "", stderr: NO_NAME }, []],
];
for (const [what, args, terminate, ends, ids] of GIVEN) {
  test(`give-back.ts ${what}, and leaves no machine switched off`, async (t) => {
    const calls = await rentedTwo(t, false, terminate);
    assert.deepEqual(await start(t, ...args).ended, ends);
    assert.deepEqual([terminated(calls()), offNow()], [ids, []]);
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  test(`${signal} while give-back.ts waits for the machine's run keeps the machine, which gets test runs again`, async (t) => {
    const calls = await rentedTwo(t, true);
    const { running, said, ended } = start(t, "rent-2");
    await until("it waits", () => said() !== "");
    assert.deepEqual(offNow(), ["ubuntu@rent-2"]);
    running.kill(signal);
    assert.deepEqual(await ended, { status: 1, stdout: "Waiting for the run on rent-2 to end.\n", stderr: "hive was stopped.\nrent-2 wasn't given back. It gets test runs again.\n" });
    assert.deepEqual([terminated(calls()), offNow()], [[], []]);
  });
}

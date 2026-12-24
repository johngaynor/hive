// Starts hive: dispatcher, worker, test
// A worker on another computer: how it takes runs, how the panel says that it
// can't be reached, and the address that it is given. The other tests of the
// workers are in the other worker-*.test.ts files.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { cardsOf } from "../../herdr/mods/hive/cards.ts";
import { lineNow } from "../../herdr/mods/hive/tests.ts";
import { addressIn, unsafeAddressOf } from "../../src/runner/reach.ts";
import { lockWatch } from "../../src/watch/file.ts";
import { newWatch, pass } from "../../src/watch/watch.ts";
import { HERE, NAMED, TAKES, WAITS, dispatchHere, finish, hasBegun, leadNames, logOf, network, otherComputer, ownHome, portOf, repoWithFile, runsOn, startDispatcher, startNamed, startWorker, statuses, test, tokenOf, until, uses } from "../dispatching.ts";
import type { Computer } from "../dispatching.ts";
import { didOf, fakeGh } from "../fake-claude.ts";

test("a worker on another computer takes runs from the same queues, hive test says which machine has its run and shows its output as it comes, the log and the count name it, and each run has only the areas it was given", async (t) => {
  const { home, said } = await startDispatcher(t, `echo "$(cat name) begins: $*"; ${NAMED}`);
  const a = startNamed(t, "a", "tests", "step");
  await until("a runs", () => hasBegun(home, "a"));
  const mini = otherComputer(t, tokenOf(home));
  const worker = startWorker(mini, portOf(home), "mini");
  await until("it takes runs", () => said().includes(TAKES));
  const b = startNamed(t, "b", "check"); // Also what worker.sh is given when it is to run none.
  await until("b runs there", () => hasBegun(mini.home, "b"));
  await until("its output shows while it runs", () => b.said().endsWith("b begins: test check\n"));
  assert.equal(b.said().replace(WAITS, ""), `${runsOn("mini")}b begins: test check\n`);
  assert.equal(b.doing(), "running the tests on mini");
  assert.equal(a.said().replace(WAITS, ""), `${HERE}a begins: test tests step\n`);

  const second = startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini");
  const why = "another worker has this name. Give one of them another, after the address.";
  await until("a second one is told that the name is taken", () => second.said().includes(why) && said().includes(`mini: can't run the tests: ${why}\n`));

  // While both are free, the one that has waited longest is next, and that is the other computer's.
  await finish(b, mini.home);
  await setTimeout(1000); // It has asked for another.
  await finish(a, home);
  await until("this Mac has its turn after mini", () => uses().length === 2);
  const c = startNamed(t, "c");
  await until("c runs there", () => hasBegun(mini.home, "c"));
  await finish(c, mini.home);
  assert.match(c.said(), /^c begins: test$/m, "with no areas, all of them run");

  assert.deepEqual(statuses(home), ["passed", "passed", "passed"]);
  assert.deepEqual(uses().map(({ on, areas }) => [on, areas]), [["mini", ["check"]], [undefined, ["tests", "step"]], ["mini", undefined]]);
  for (const [run, on] of [[a, undefined], [b, "mini"]] as const) assert.deepEqual(logOf(run.repo).map(({ event, on }) => [event, on]), [["started", undefined], ["passed", on]]);
  for (const text of [said(), worker.said(), b.said()]) assert.ok(!text.includes(tokenOf(home)));
  assert.match(worker.said(), /^Taking runs of the tests, as mini\. .*\n$/);
});

/** The folder's file that says that just is there, for a login shell that looks for it. */
const hasJust = ({ home }: Computer) => path.join(home, "has-just");

/** Each row is how a worker is lost, why that is, and how it is back. */
const LOST: [how: string, lose: (mini: Computer, cut: () => void) => void, why: string, find: (mini: Computer, mend: () => void) => void][] = [
  ["is off the network", (_, cut) => cut(), "its worker hasn't been heard from for 4 seconds", (_, mend) => mend()],
  ["has no just", (mini) => rmSync(hasJust(mini)), "just isn't installed, or isn't on the PATH of a login shell", (mini) => writeFileSync(hasJust(mini), "")],
];

for (const [how, lose, why, find] of LOST) {
  test(`the panel's machines, the watch and the panel's Needs you say why a machine that ${how} can't be reached, until it is back`, async (t) => {
    const home = ownHome(t, NAMED);
    const { said } = await dispatchHere(t, { lease: 4000, hold: 500 });
    fakeGh(t);
    const { checkout } = repoWithFile(t);
    t.after(lockWatch(checkout)!);
    const watch = newWatch(checkout);
    const shows = async () => {
      const { rows } = await lineNow();
      const stands = (await pass(watch)).map(({ card, text, needsYou }) => [card, text, needsYou]);
      return [rows.map(({ name, state, more }) => [name, state, more]), stands, cardsOf([checkout]).watch!.needs];
    };
    const net = await network(t, portOf(home));
    const mini = otherComputer(t, tokenOf(home));
    mini.put("login", `[ -e "$HOME/has-just" ] || exit 1; exec sh -c "$2"`);
    mini.env.SHELL = path.join(mini.home, "bin/login");
    writeFileSync(hasJust(mini), "");
    const isFine = how.includes("network"); // A worker that is fine looks for just again only once a run couldn't start.
    if (!isFine) lose(mini, net.cut);
    startWorker(mini, net.port, "mini");
    await until("the dispatcher knows it", () => said().includes(isFine ? TAKES : `mini: can't run the tests: ${why}`));
    const fine = [[["this Mac", "idle", null], ["mini", "idle", null]], [], []];
    if (isFine) {
      assert.deepEqual(await shows(), fine);
      lose(mini, net.cut);
    }

    const text = `can't run the tests: ${why}`;
    await until("its row says so", async () => (await lineNow()).rows[1]!.state === "unreachable");
    const down = [[["this Mac", "idle", null], ["mini", "unreachable", text]], [["mini", text, true]], [{ kind: "machine", name: "mini", text: why }]];
    assert.deepEqual([await shows(), await shows()], [down, down]);
    find(mini, net.mend);
    await until("it is back", async () => (await lineNow()).rows[1]!.state === "idle");
    assert.deepEqual(await shows(), fine);
    assert.deepEqual(didOf(checkout), ["mini: Can't run the tests", "mini: Can run the tests again"]);
  });
}

/** Each row is an address for hive worker, and how what it says begins, or null when it warns of nothing. Nothing listens on port 1, and the worker has no token, so none is asked for work in earnest. The first three may not answer, for which a worker waits 10 seconds. */
const WARNED: [address: string, says: string | null][] = [
  ["192.168.1.5:1", "Warning: the workers' token and your code cross the network of 192.168.1.5 unencrypted, "],
  ["100.64.0.1:1", null],
  ["[fd7a:115c:a1e0::1]:1", null],
  ["gone.invalid:1", "Warning: hive can't tell whether the network of gone.invalid encrypts what crosses it, since the name can't be looked up: "],
  ["127.0.0.1:1", null],
  ["[::1]:1", null],
  ["localhost:1", null],
];

/** How many workers of WARNED start at once, so that they don't hold each other up. */
const AT_ONCE = 3;

for (let first = 0; first < WARNED.length; first += AT_ONCE) {
  const rows = WARNED.slice(first, first + AT_ONCE);
  test(`hive worker warns of an address whose network may not encrypt or can't be told, and of no other, and then goes on to the dispatcher: ${rows.map(([address]) => address).join(", ")}`, async (t) => {
    const workers = rows.map(([address, says]) => {
      const mini = otherComputer(t);
      leadNames(mini);
      return { address, says, said: startWorker(mini, address, "mini").said };
    });
    for (const { address, says, said } of workers) {
      await until(`the one for ${address} has tried the dispatcher`, () => said().includes("The dispatcher can't be reached: "), 50);
      if (says === null) assert.ok(!said().includes("Warning"), said());
      else assert.ok(said().startsWith(says), said());
    }
  });
}

/** Each row is what a name leads to, how its lookup goes, and what unsafeAddressOf gives back. */
const LEADS: [to: string, look: () => Promise<{ address: string }[]>, is: Awaited<ReturnType<typeof unsafeAddressOf>>][] = [
  ["Tailscale's addresses alone", async () => [{ address: "fd7a:115c:a1e0::1" }, { address: "100.64.0.1" }], { address: null }],
  ["a local address and one of Tailscale's", async () => [{ address: "192.168.1.5" }, { address: "100.64.0.1" }], { address: "192.168.1.5" }],
  ["one of Tailscale's and a local one", async () => [{ address: "100.64.0.1" }, { address: "192.168.1.5" }], { address: "192.168.1.5" }],
  ["nothing", () => Promise.reject(new Error("getaddrinfo ENOTFOUND mac.local")), { why: "getaddrinfo ENOTFOUND mac.local" }],
  ["no answer in time", () => new Promise(() => {}), { why: "there was no answer in 0.05 seconds" }],
];

test("a dispatcher's name is judged by all the addresses that it leads to, and why is told when it can't be looked up in time", async () => {
  for (const [to, look, is] of LEADS) assert.deepEqual(await unsafeAddressOf("mac.local", { look, limit: 50 }), is, to);
});

/** Each row is an address for hive worker, and the host and port that it is, or null when it is none. */
const ADDRESSES: [text: string, is: [host: string, port: number] | null][] = [
  ["mac.local", ["mac.local", 4483]],
  ["10.0.0.5:80", ["10.0.0.5", 80]],
  ["[fe80::1]:5000", ["fe80::1", 5000]],
  ["[fe80::1]", ["fe80::1", 4483]],
  ["fe80::1", null],
  ["http://mac.local", null],
  ["mac.local:0", null],
  ["mac.local:70000", null],
  ["you@mac.local", null],
];

test("the address of a dispatcher is a host, with a port when it isn't the usual one", async () => {
  for (const [text, is] of ADDRESSES) {
    if (is === null) assert.throws(() => addressIn(text), /is no address of a dispatcher/, text);
    else assert.deepEqual(addressIn(text), { host: is[0], port: is[1] });
  }
});

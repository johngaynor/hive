// Starts hive: test, dispatcher, worker
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { git } from "../../src/git/git.ts";
import { AREAS, OWN, PINNED, SHARDS as TAKES_SHARDS, WITHOUT, asText } from "../../src/runner/reach.ts";
import { HERE, PINNED_AREA, RUNS_HERE, TAKES, WAITS, cardAt, countedBefore, hiveTest, logOf, otherComputer, ownHome, pinsTo, portOf, runsOn, startDispatcher, startTest, startWorker, test, tokenOf, until, uses } from "../dispatching.ts";
import type { Started } from "../dispatching.ts";
import { clonedRepo, letTestsRun, setEnv } from "../fake-claude.ts";
import { fakeDispatcher } from "../fake-dispatcher.ts";
import { DISPATCHED } from "../fake-machines.ts";
import { HEADING, lists, prints } from "../last-part.ts";
import "../leftovers.ts";

lists(DISPATCHED);
prints(DISPATCHED);

/** Tests that print which part of the tests they are: the number of their shard, pinned for PINNED_AREA, or else rest. They report one test that passed, and one that failed too when their part is in the file "fails" of the checkout. */
const PART_FAILS = `n=\${TEST_SHARD%/*}
[ "$2" != ${PINNED_AREA} ] || n=pinned
n=\${n:-rest}
echo "printed by $n"
echo passed >> "$HIVE_TESTS_REPORT"
case " $(cat fails) " in *" $n "*) printf "failed test %s\\n  test/%s.test.ts:1\\n  no\\n" "$n" "$n" >> "$HIVE_TESTS_REPORT"; exit 1 ;; esac`;

/** How hive test names each part: over what it printed, and as it ends. Then what hive compute has of its run. */
const NAMES: Record<string, { heading: string; ends: string; counted: object }> = {
  "1": { heading: "Shard 1 of 2", ends: "Shard 1 of 2", counted: { shard: "1/2" } },
  "2": { heading: "Shard 2 of 2", ends: "Shard 2 of 2", counted: { shard: "2/2" } },
  pinned: { heading: `${PINNED_AREA} on this Mac`, ends: PINNED_AREA, counted: { areas: [PINNED_AREA] } },
  rest: { heading: "The other tests", ends: "The other tests", counted: {} },
};

const SHARDS = ["1", "2"];
const WITH_REST = ["pinned", "rest"];
const WITH_SHARDS = ["pinned", "1", "2"];

/** Each row is the parts that a run of all the tests goes as, in the order that they are printed, which of them fail, and whether an agent runs them. */
const SHARDED: [what: string, parts: string[], fails: string[], forAgent: boolean][] = [
  ["as 2 shards, when both pass", SHARDS, [], false],
  ["as 2 shards, when shard 2 fails", SHARDS, ["2"], false],
  ["as 2 shards, when both fail", SHARDS, ["1", "2"], false],
  ["as 2 shards, when both pass, for an agent", SHARDS, [], true],
  ["as 2 shards, when shard 2 fails, for an agent", SHARDS, ["2"], true],
  ["as 2 shards, when both fail, for an agent", SHARDS, ["1", "2"], true],
  ["as a pinned area and the rest, when both pass", WITH_REST, [], false],
  ["as a pinned area and the rest, when the pinned one fails", WITH_REST, ["pinned"], false],
  ["as a pinned area and the rest, when the rest fails, for an agent", WITH_REST, ["rest"], true],
  ["as a pinned area and 2 shards, when all pass", WITH_SHARDS, [], false],
  ["as a pinned area and 2 shards, when the pinned one fails, for an agent", WITH_SHARDS, ["pinned"], true],
  ["as a pinned area and 2 shards, when shard 2 fails", WITH_SHARDS, ["2"], false],
];

for (const [what, parts, fails, forAgent] of SHARDED) {
  test(`through a dispatcher, hive test of all the tests goes ${what}, passes only when each part did, prints each one's output in turn, then the tests that failed in every one, and logs the sum of their tests`, async (t) => {
    const { home, said } = await startDispatcher(t, PART_FAILS);
    startWorker(otherComputer(t, tokenOf(home)), portOf(home), "mini"); // So that 2 machines could take the 2 shards.
    await until("mini takes runs", () => said().includes(TAKES));
    const [isSplit, isPinned] = [parts.includes("1"), parts.includes("pinned")];
    const { repo, folder } = cardAt(t, "a", isSplit ? 2 : undefined, undefined, undefined, isPinned ? "this Mac" : undefined);
    writeFileSync(path.join(folder, "fails"), fails.join(" "));
    setEnv(t, "HIVE_FOR_AGENT", forAgent ? "yes" : undefined);
    if (isSplit) countedBefore(600, [], isPinned ? [PINNED_AREA] : []);
    const earlier = uses().length;
    const { status, stdout, stderr } = hiveTest(folder);
    const added = uses().slice(earlier);
    const code = fails.length === 0 ? 0 : 1;
    assert.equal(status, code, stdout + stderr);
    const part = fails.length === 0 ? "" : `${HEADING}${fails.map((n) => `  test ${n}\n    test/${n}.test.ts:1\n    no\n`).join("")}`;
    const printed = parts.map((n) => `${NAMES[n]!.heading}:\n${HERE}printed by ${n}\n`).join("");
    assert.equal(stdout.replaceAll(WAITS, "").replaceAll(runsOn("mini"), HERE), `${printed}${part}`, "each part ran on one of the two");
    const says = isSplit ? "The tests run as 2 shards, as the repo's hive.yaml says, and what they print shows once all have ended." : "The tests go as 2 runs, and what they print shows once all have ended.";
    const ended = parts.map((n) => `${NAMES[n]!.ends} ${fails.includes(n) ? "failed" : "passed"} on X.`);
    const first = isPinned ? pinsTo("this Mac") : "";
    assert.ok(stderr.startsWith(first), stderr);
    const [second, ...rest] = stderr.slice(first.length).replaceAll(/ on (this Mac|mini)\.$/gm, " on X.").trimEnd().split("\n");
    assert.deepEqual([second, rest.sort()], [says, ended.sort()], "the parts end in any order");
    if (isPinned) assert.match(stderr, new RegExp(`^${PINNED_AREA} (passed|failed) on this Mac\\.$`, "m"));
    assert.deepEqual(logOf(repo).map(({ event, tests }) => [event, tests]), [["started", undefined], [code === 0 ? "passed" : "failed", parts.length + fails.length]]);
    const counted = parts.map((n) => ({ ...NAMES[n]!.counted, ...(isPinned && n !== "pinned" ? { without: [PINNED_AREA] } : {}), tests: fails.includes(n) ? 2 : 1 }));
    const inOrder = (all: object[]) => all.map((one) => JSON.stringify(Object.entries(one).sort())).sort();
    assert.deepEqual(inOrder(added.map((use) => Object.fromEntries(Object.entries(use).filter(([name]) => ["areas", "shard", "without", "tests"].includes(name))))), inOrder(counted), "each part is counted by itself, in the order they ended");
    const ids = (isShard: boolean) => [...new Set(added.filter(({ shard }) => (shard !== undefined) === isShard).map(({ split }) => typeof split))];
    assert.deepEqual([ids(true), ids(false)], [isSplit ? ["string"] : [], isSplit && !isPinned ? [] : ["undefined"]], "only a shard has the id of a split run");
    if (isSplit) assert.equal(new Set(added.flatMap(({ split }) => split ?? [])).size, 1, "the shards have the same one");
  });
}

/** A second area that a repo can pin. */
const OTHER_AREA = "herdr/other";

/** A part that was handed in: its shard, its areas, or else rest, and the answer that it waits for. */
interface HandedIn {
  part: string;
  to: ServerResponse;
}

/** Starts hive test of `areas`, or of all the tests, in a repo that pins `pins` to this Mac and has 2 shards when `isSplit`. The tests that aren't pinned took 600 seconds before, without the pinned ones. The dispatcher is a fake with 2 idle machines, which notes each part that is handed in, and leaves the answer to the test. */
async function handsIn(t: TestContext, pins: string[], isSplit: boolean, areas: string[]): Promise<{ handedIn: HandedIn[]; run: Started }> {
  ownHome(t, "echo printed"); // For its just. The fake has a home folder of its own.
  const handedIn: HandedIn[] = [];
  await fakeDispatcher(t, (to) => {
    const { method, url } = to.req;
    const { pathname, searchParams } = new URL(url!, "http://dispatcher");
    to.req.resume();
    if (method === "POST" && pathname === "/runs") handedIn.push({ part: searchParams.get("shard") ?? searchParams.get("areas") ?? "rest", to });
    else if (pathname === "/state") to.writeHead(200).end(JSON.stringify({ workers: [OWN, "mini"].map((name) => ({ name, state: "idle", why: null, since: 5, checkout: null })), waiting: [] }));
    else to.writeHead(204).end(); // Any other request, such as one that cancels a run.
  });
  letTestsRun(process.env.HOME!); // For a run that the fake doesn't take, which goes on here.
  const rest = areas.filter((area) => !pins.includes(area));
  countedBefore(600, rest, pins);
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("justfile");
  commitToOrigin("hive.yaml", `${isSplit ? "test-shards: 2\n" : ""}${pins.length === 0 ? "" : `test-on:\n${pins.map((area) => `  ${area}: ${OWN}\n`).join("")}`}`);
  git(checkout, "pull", "--quiet");
  return { handedIn, run: startTest(t, checkout, ...areas) };
}

const partsIn = (handedIn: HandedIn[]) => handedIn.map(({ part }) => part).sort();

/** Answers as the dispatcher does once it has taken the part and a machine has it. Its tests go on. */
const takes = ({ to }: HandedIn, id: number) => void to.writeHead(200, { "x-run": id, [AREAS]: "yes", [TAKES_SHARDS]: "yes", [PINNED]: "yes", [WITHOUT]: "yes" }).write(asText({ running: true }));

/** Each row is the areas that the repo pins, whether it has shards, the areas that are asked for, the parts that are handed in at once, and those that are only once each of the first was taken. */
const ORDER: [what: string, pins: string[], isSplit: boolean, areas: string[], first: string[], then: string[]][] = [
  ["a pinned area before the 2 shards", [PINNED_AREA], true, [], [PINNED_AREA], ["1/2", "2/2"]],
  ["a pinned area before the rest", [PINNED_AREA], false, [], [PINNED_AREA], ["rest"]],
  ["two pinned areas before the rest, which waits for both", [PINNED_AREA, OTHER_AREA], false, [], [PINNED_AREA, OTHER_AREA], ["rest"]],
  ["2 shards with no pinned area at once", [], true, [], ["1/2", "2/2"], []],
  ["two pinned areas that were asked for alone at once", [PINNED_AREA, OTHER_AREA], false, [PINNED_AREA, OTHER_AREA], [PINNED_AREA, OTHER_AREA], []],
  ["two pinned areas that were asked for alone at once, and no shard, in a repo with shards", [PINNED_AREA, OTHER_AREA], true, [PINNED_AREA, OTHER_AREA], [PINNED_AREA, OTHER_AREA], []],
  ["a pinned area before the 2 shards of the other areas that were asked for", [PINNED_AREA], true, [PINNED_AREA, "runner", "card"], [PINNED_AREA], ["1/2", "2/2"]],
];

for (const [what, pins, isSplit, areas, first, then] of ORDER) {
  test(`hive test hands in ${what}`, async (t) => {
    const { handedIn, run } = await handsIn(t, pins, isSplit, areas);
    await until("the first parts are handed in", () => handedIn.length >= first.length);
    for (let taken = 0; taken < first.length; taken++) {
      await setTimeout(1000); // Any other part would have come by then.
      assert.deepEqual(partsIn(handedIn), [...first].sort(), `with ${taken} taken`);
      takes(handedIn[taken]!, taken + 1);
    }
    await until("the others are handed in, while the tests of the first go on", () => handedIn.length === first.length + then.length);
    assert.deepEqual(partsIn(handedIn), [...first, ...then].sort());
    for (const [i, one] of handedIn.entries()) {
      if (i >= first.length) takes(one, i + 1);
      one.to.end(asText({ code: 0 }));
    }
    assert.equal(await run.ended, 0, run.said());
    if (areas.length > 0 && then.length === 0) assert.doesNotMatch(run.said(), /tests run as/, "with only pinned areas, nothing is said of splitting");
  });
}

/** Each row is what comes of a pinned area that is handed in, in place of that the dispatcher takes it, and how hive test ends then: its code, and the last that it says. */
const NOT_TAKEN: [what: string, comes: (to: ServerResponse, run: Started) => void, code: number, says: string][] = [
  ["the dispatcher refuses", (to) => to.writeHead(507).end("The disk is full."), 1, "The dispatcher didn't take the tests. The disk is full.\n"],
  ["the dispatcher ends before it has answered for", (to) => to.destroy(), 0, `${RUNS_HERE}printed\n`],
  ["hive test is stopped before the dispatcher has answered for", (_, run) => run.process.kill("SIGTERM"), 1, "The tests go as 2 runs, and what they print shows once all have ended.\n"],
];

for (const [what, comes, code, says] of NOT_TAKEN) {
  test(`hive test hands in no other part of a run with a pinned area that ${what}`, async (t) => {
    const { handedIn, run } = await handsIn(t, [PINNED_AREA], false, []);
    await until("the pinned area is handed in", () => handedIn.some(({ part }) => part === PINNED_AREA));
    comes(handedIn.find(({ part }) => part === PINNED_AREA)!.to, run);
    assert.equal(await run.ended, code, run.said());
    assert.ok(run.said().endsWith(says), run.said());
    assert.deepEqual(partsIn(handedIn), [PINNED_AREA]);
  });
}

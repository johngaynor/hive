// Starts hive: remote
// get_aws_bill of hive remote, asked over HTTP, with a stand-in for aws on the
// PATH. Each test has a home folder of its own, since hive remote keeps the bill
// there.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { otherComputer, test } from "../dispatching.ts";
import { billAws } from "../fake-aws.ts";
import type { Bill, BillDay, BillRequest } from "../fake-aws.ts";
import { loseClaude, modeOf } from "../fake-claude.ts";
import { getAwsBill, remoteFileIn, startRemote } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

const COMPUTE = "Amazon Elastic Compute Cloud - Compute";

/** A day, with what Service G, EC2 - Other and the rented machines cost on it. Service F and Service E cost the same. */
const aDay = ({ g = "0.07", other = "0.304", rented = "0.504", isEstimated = true } = {}): BillDay => ({
  services: [
    ["AWS Secrets Manager", "0.09060756"],
    ["Amazon CloudFront", "0.000000541"],
    ["EC2 - Other", other],
    [COMPUTE, "1.004"],
    ["Support of /work/123456789012/plan for 123456789012_Me", "0.25"],
    ["Service A", "0.01"],
    ["Service B", "0.02"],
    ["Service C", "0.03"],
    ["Service D", "0.04"],
    ["Service F", "0.05"],
    ["Service E", "0.05"],
    ["Service G", g],
  ],
  rented,
  isEstimated,
});

/** The days of BILL that differ from the others, by how many days ago each was, with what AWS has of it and what its line then gives. The first is in the first of two pages, and the others are in the second. */
const OTHERS: Record<number, { has: Parameters<typeof aDay>[0]; gives: object }> = {
  27: { has: { other: "0.804", rented: "0.25" }, gives: { account: 2.42, ec2: 1.81, rented: 0.25 } },
  5: { has: { other: "0.104", rented: "0" }, gives: { account: 1.72, ec2: 1.11, rented: 0 } },
  3: { has: { other: "1.304", rented: "1.204" }, gives: { account: 2.92, ec2: 2.31, rented: 1.2 } },
  2: { has: { isEstimated: false }, gives: { estimated: false } },
  1: { has: { g: "5" }, gives: { account: 6.85 } },
};

/** 30 days, the oldest first. */
const BILL: Bill = { tag: "Active", days: Array.from({ length: 30 }, (_, i) => aDay(OTHERS[30 - i]?.has)) };

/** The day so many days before the one of `asked`, by UTC. */
const dayBefore = (asked: string, days: number) => new Date(Date.parse(asked.slice(0, 10)) - days * 86_400_000).toISOString().slice(0, 10);

/** The lines of the last `count` days of BILL. */
const linesOf = (asked: string, count: number) =>
  Array.from({ length: count }, (_, i) => count - i).map((ago) => ({ day: dayBefore(asked, ago), account: 1.92, ec2: 1.31, rented: 0.5, estimated: true, ...OTHERS[ago]?.gives }));

const asServices = (all: [service: string, cost: number][]) => all.map(([service, cost]) => ({ service, cost }));

/** What is left of the name of the service that has a path and an account's id in it. */
const SUPPORT = "Support of <path> for <account>_Me";

/** What the sums and the services of BILL are, by how many days are asked for. */
const SUMS: [days: number, sums: object, services: object[]][] = [
  [1, { account: 6.85, ec2: 1.31, rented: 0.5 }, asServices([["Service G", 5], [COMPUTE, 1], ["EC2 - Other", 0.3], [SUPPORT, 0.25], ["AWS Secrets Manager", 0.09], ["Service E", 0.05], ["Service F", 0.05], ["Service D", 0.04], ["Service C", 0.03], ["Service B", 0.02]])],
  [7, { account: 19.16, ec2: 9.96, rented: 3.72 }, asServices([[COMPUTE, 7.03], ["Service G", 5.42], ["EC2 - Other", 2.93], [SUPPORT, 1.75], ["AWS Secrets Manager", 0.63], ["Service E", 0.35], ["Service F", 0.35], ["Service D", 0.28], ["Service C", 0.21], ["Service B", 0.14]])],
  [30, { account: 63.79, ec2: 40.54, rented: 15.06 }, asServices([[COMPUTE, 30.12], ["EC2 - Other", 10.42], [SUPPORT, 7.5],["Service G", 7.03], ["AWS Secrets Manager", 2.72], ["Service E", 1.5], ["Service F", 1.5], ["Service D", 1.2], ["Service C", 0.9], ["Service B", 0.6]])],
];

/** Puts that bill at AWS, and starts a hive remote in a home folder of its own. */
async function begin(t: TestContext, bill: Partial<Bill> = {}) {
  const aws = billAws(t, { ...BILL, ...bill });
  const { home } = otherComputer(t);
  return { aws, remote: await startRemote(t, home), file: remoteFileIn(home, "bill.json") };
}

/** What the tool gives for `days`, or with none, once it is seen to be no error. */
async function given(remote: Remote, args: unknown = {}) {
  const { isError, text, found } = await getAwsBill(remote, args);
  assert.equal(isError, false, text);
  return found;
}

/** The arguments of each request for a bill that was asked for then. */
function requests(asked: string): string[][] {
  const costs = ["ce", "get-cost-and-usage", "--time-period", `Start=${dayBefore(asked, 30)},End=${asked.slice(0, 10)}`, "--granularity", "DAILY", "--metrics", "UnblendedCost"];
  return [
    ["ce", "list-cost-allocation-tags", "--tag-keys", "hive-rent", "--output", "json"],
    [...costs, "--group-by", "Type=DIMENSION,Key=SERVICE", "--output", "json"],
    [...costs, "--filter", '{"Tags":{"Key":"hive-rent","Values":["yes"]}}', "--output", "json"],
  ];
}

test("get_aws_bill gives the days, the sums and the dearest services for the days it is asked for, from three requests with the profile that was set, and keeps them also when hive remote starts again", async (t) => {
  const aws = billAws(t, BILL);
  const { home } = otherComputer(t);
  mkdirSync(path.join(home, ".hive/dispatcher"), { recursive: true });
  writeFileSync(path.join(home, ".hive/dispatcher/aws-profile"), "the-rents\n");
  const remote = await startRemote(t, home);

  const before = Date.now();
  const first = await given(remote);
  const { asked } = first;
  assert.equal(new Date(asked).toISOString(), asked, "it is in UTC");
  assert.ok(Date.parse(asked) >= before && Date.parse(asked) <= Date.now(), asked);
  const all = (days: number) => {
    const [, sums, services] = SUMS.find(([count]) => count === days)!;
    return { asked, tag_active: true, days: linesOf(asked, days), sums, services };
  };
  assert.deepEqual(first, all(7));
  const calls = requests(asked).map((args) => ({ args, profile: "the-rents" }));
  assert.deepEqual(aws.calls(), calls);

  for (const [days] of SUMS) assert.deepEqual(await given(remote, { days }), all(days), String(days));
  assert.equal(modeOf(remoteFileIn(home, "bill.json")), 0o600);
  await remote.stop();
  assert.deepEqual(await given(await startRemote(t, home), { days: 30 }), all(30));
  assert.deepEqual(aws.calls(), calls, "AWS was asked no more");
});

for (const tag of ["Inactive", null] as const) {
  test(`get_aws_bill gives null as rented, and doesn't ask AWS for that, while AWS ${tag === null ? "doesn't list the tag" : `lists the tag as ${tag}`}`, async (t) => {
    const { aws, remote } = await begin(t, { tag });
    const found = await given(remote);
    assert.deepEqual([found.tag_active, found.days], [false, linesOf(found.asked, 7).map((line) => ({ ...line, rented: null }))]);
    assert.deepEqual(found.sums, { account: 19.16, ec2: 9.96, rented: null });
    assert.deepEqual(aws.calls().map(({ args }) => args), requests(found.asked).slice(0, 2));
  });
}

test("get_aws_bill reads each page of a bill that AWS gives in two, which split a day", async (t) => {
  const { aws, remote } = await begin(t, { isPaged: true });
  const found = await given(remote, { days: 30 });
  assert.deepEqual([found.days, found.sums, found.services], [linesOf(found.asked, 30), ...SUMS[2]!.slice(1)]);
  const [tags, services, rented] = requests(found.asked) as [string[], string[], string[]];
  const next = (args: string[]) => [...args.slice(0, -2), "--next-page-token", "page/2==", ...args.slice(-2)];
  assert.deepEqual(aws.calls().map(({ args }) => args), [tags, services, next(services), rented, next(rented)]);
});

test("get_aws_bill refuses any days but a whole number from 1 to 30, and asks AWS nothing", async (t) => {
  const { aws, remote } = await begin(t);
  for (const days of [0, 31, 1.5, "7", null]) {
    assert.deepEqual(await getAwsBill(remote, { days }), { isError: true, text: "get_aws_bill needs days as a whole number from 1 to 30.", found: null }, String(days));
  }
  assert.deepEqual(aws.calls(), []);
});

test("two calls of get_aws_bill at once ask AWS once", async (t) => {
  const { aws, remote } = await begin(t);
  const [one, other] = await Promise.all([given(remote), given(remote)]);
  assert.deepEqual(one, other);
  assert.equal(aws.calls().length, 3);
});

/** A kept bill that was asked for `minutes` ago. */
const askedAgo = (minutes: number) => (kept: string) => JSON.stringify({ ...JSON.parse(kept), asked: new Date(Date.now() - minutes * 60_000).toISOString() });

/** Each row is what the kept bill is, what makes it so of the one that hive kept, and whether a call then asks AWS again. */
const KEPT: [what: string, change: (kept: string) => string, asksAgain: boolean][] = [
  ["was asked for 2 hours and 59 minutes ago", askedAgo(179), false],
  ["was asked for 3 hours and 1 minute ago", askedAgo(181), true],
  ["was asked for an hour from now", askedAgo(-60), true],
  ["isn't JSON", (kept) => kept.slice(0, -10), true],
  ["is null", () => "null", true],
  ["has no days", (kept) => JSON.stringify({ ...JSON.parse(kept), days: undefined }), true],
  ["has days with nothing in them", (kept) => JSON.stringify({ ...JSON.parse(kept), days: Array(30).fill({}) }), true],
  ["has services with no cost", (kept) => JSON.stringify({ ...JSON.parse(kept), days: JSON.parse(kept).days.map((day: object) => ({ ...day, services: [["Service A"]] })) }), true],
];

test("get_aws_bill asks AWS again only once the kept bill is 3 hours old, or when that can't be one", async (t) => {
  const { aws, remote, file } = await begin(t);
  await given(remote);
  for (const [what, change, asksAgain] of KEPT) {
    const changed = change(readFileSync(file, "utf8"));
    writeFileSync(file, changed);
    const [calls, now] = [aws.calls().length, Date.now()];
    const { asked } = await given(remote);
    assert.equal(aws.calls().length - calls, asksAgain ? 3 : 0, what);
    if (asksAgain) assert.ok(Date.parse(asked) >= now && Date.parse(asked) <= Date.now(), what);
    else assert.equal(asked, JSON.parse(changed).asked, what);
  }
});

const FAILED = "hive couldn't read the bill at AWS.";
const NO_BILL = `${FAILED} hive can't read what aws answered, since it isn't the bill that hive asked for.`;
const refusal = (operation: string) =>
  `\nAn error occurred (AccessDeniedException) when calling the ${operation} operation: User: arn:aws:iam::123456789012:user/hive-rent is not authorized to perform: ce:${operation} on resource: arn:aws:ce:us-east-1:123456789012:/${operation} because no identity-based policy allows the ce:${operation} action`;
const KEY_ID = ["AKIA", "IOSFODNN7EXAMPLE"].join("");

/** Each row is why the bill can't be read, what aws does in place of answering, and what the tool says. */
const FAILS: [why: string, instead: (remote: Remote) => NonNullable<Bill["instead"]>, says: string][] = [
  [
    "AWS refuses the first request",
    () => ({ tags: { says: refusal("ListCostAllocationTags") } }),
    `${FAILED} An error occurred (AccessDeniedException) when calling the ListCostAllocationTags operation: User: <arn> is not authorized to perform: ce:ListCostAllocationTags on resource: <arn> because no identity-based policy allows the ce:ListCostAllocationTags action.`,
  ],
  [
    "AWS refuses the third request, with what is to be hidden",
    ({ token }) => ({ rented: { says: `The key ${KEY_ID} of 123456789012 in /Users/me/.aws/credentials is no good for ${token}. Run aws configure.` } }),
    `${FAILED} The key <key> of <account> in <path> is no good for <token>.`,
  ],
  [
    "the profile is gone, and its name has the account's id",
    () => ({ tags: { says: "The config profile (123456789012_AdministratorAccess) could not be found" } }),
    `${FAILED} The config profile (<account>_AdministratorAccess) could not be found.`,
  ],
  [
    "the profile is gone, and its name has a key's id and an ARN",
    () => ({ tags: { says: `The config profile (old_${KEY_ID}_arn:aws:iam::123456789012:user/me) could not be found` } }),
    `${FAILED} The config profile (old_<key>_<arn>) could not be found.`,
  ],
  ["there is no sign-in",() => ({ tags: { says: 'Unable to locate credentials. You can configure credentials by running "aws login".' } }), `${FAILED} Unable to locate credentials.`],
  ["an answer isn't JSON", () => ({ services: { prints: "Hello" } }), `${FAILED} hive can't read what aws answered, since it isn't JSON.`],
  ["a Ctrl-C ends aws", () => ({ tags: "interrupted" }), `${FAILED} aws was stopped before it answered.`],
  ["an answer has no tags", () => ({ tags: { prints: {} } }), NO_BILL],
  ["an answer has null for a tag", () => ({ tags: { prints: { CostAllocationTags: [null] } } }), NO_BILL],
  ["an answer has null for a day", () => ({ services: { prints: { ResultsByTime: [null] } } }), NO_BILL],
  ["an answer is null", () => ({ services: { prints: "null" } }), NO_BILL],
  ["an answer lacks the days", () => ({ services: { prints: { ResultsByTime: [] } } }), NO_BILL],
];

test("get_aws_bill says why it couldn't read the bill, in one sentence that names nothing of the account or the computer, keeps nothing and asks AWS again at the next call", async (t) => {
  const { aws, remote, file } = await begin(t);
  for (const [why, instead, text] of FAILS) {
    aws.change({ instead: instead(remote) });
    assert.deepEqual(await getAwsBill(remote), { isError: true, text, found: null }, why);
    assert.equal(existsSync(file), false, why);
    const calls = aws.calls().length;
    assert.equal((await getAwsBill(remote)).text, text, why);
    assert.ok(aws.calls().length > calls, `${why}: it asks again`);
  }
  for (const service of [["Service A", "much"], [null, "1"]] as BillDay["services"]) {
    aws.change({ instead: {}, days: BILL.days.map((day, i) => (i === 3 ? { ...day, services: [service] } : day)) });
    assert.equal((await getAwsBill(remote)).text, NO_BILL, `a service is ${JSON.stringify(service)}`);
  }
  aws.change(BILL);
  assert.equal((await given(remote)).sums.account, 19.16);
});

test("get_aws_bill gives aws 15 seconds for each of its requests", async (t) => {
  const all: BillRequest[] = ["tags", "services", "rented"];
  const remotes: Remote[] = [];
  for (const which of all) remotes.push((await begin(t, { instead: { [which]: "never" } })).remote); // Each has its own aws, which is first on the PATH as it starts.
  const answers = await Promise.all(remotes.map((remote) => getAwsBill(remote)));
  assert.deepEqual(answers, all.map(() => ({ isError: true, text: `${FAILED} aws gave no answer in 15 seconds.`, found: null })));
  for (const { home } of remotes) assert.equal(existsSync(remoteFileIn(home, "bill.json")), false);
});

test("get_aws_bill says so when there is no aws command, and keeps nothing", async (t) => {
  loseClaude(t); // Which leaves no aws either.
  const remote = await startRemote(t, otherComputer(t).home);
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await getAwsBill(remote), { isError: true, text: `${FAILED} hive rents machines with the aws command, and there is none here.`, found: null });
  assert.equal(existsSync(remoteFileIn(remote.home, "bill.json")), false);
});

/** Each row is a file of hive's that can't be read, since a folder is in its place, and what the tool says. */
const UNREAD: [file: string, says: RegExp][] = [
  ["dispatcher/token", /^hive can't read one of its own tokens, so it can't keep it out of an answer\.$/],
  ["dispatcher/aws-profile", /^hive couldn't read the bill at AWS\. The AWS profile that hive rents with can't be read from <path>: EISDIR: [^/]+\.$/],
  ["remote/bill.json", /^hive couldn't read the bill at AWS\. What hive remote prints says why\.$/],
];
for (const [name, says] of UNREAD) {
  test(`get_aws_bill fails, and asks AWS nothing, when ${name} can't be read`, async (t) => {
    const { aws, remote } = await begin(t);
    mkdirSync(path.join(remote.home, ".hive", name), { recursive: true });
    const { isError, text, found } = await getAwsBill(remote);
    assert.deepEqual([isError, found], [true, null]);
    assert.match(text, says);
    assert.deepEqual(aws.calls(), []);
  });
}

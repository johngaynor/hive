import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { setEnv } from "./fake-claude.ts";
import { periodStart } from "../herdr/mods/hive/spend.ts";

const ADMIN = "sk-ant-admin-secret";

/** Puts a `security` first on the PATH, and nothing else, that does `does` when asked for the Admin key's item. */
function keychain(t: TestContext, does: string): void {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(path.join(folder, "security"), `#!/bin/sh\ncase "$*" in\n"find-generic-password -s hive-anthropic-admin -w") ${does};;\n*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
  setEnv(t, "PATH", folder);
}

/** Stands in for Anthropic in spend.ts, where it answers with `status` and `body`, or can't be reached when the status is 0. Gives back each request that it got. */
function anthropicSays(t: TestContext, status: number, body: string): () => { url: string; headers: Record<string, string> }[] {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [module, log] = [path.join(folder, "anthropic.mjs"), path.join(folder, "asked")];
  writeFileSync(log, "");
  writeFileSync(
    module,
    `import { appendFileSync } from "node:fs";
globalThis.fetch = async (url, { headers }) => {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ url: String(url), headers }) + "\\n");
  if (${status} === 0) throw new TypeError("fetch failed " + headers["x-api-key"]);
  return new Response(${JSON.stringify(body)}, { status: ${status} });
};
`,
  );
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  return () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/spend.ts"), ...args], { encoding: "utf8" });
  return { code: status, stdout, stderr };
}

/** Gives the test a home folder of its own, whose ~/.hive/credit holds `kept`, or isn't there when that is null. Gives back the file. */
function creditKept(t: TestContext, kept: string | null): string {
  const home = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  const file = path.join(home, ".hive", "credit");
  if (kept !== null) {
    mkdirSync(path.dirname(file));
    writeFileSync(file, kept);
  }
  return file;
}

const REFRESHED = "2026-12-18T04:02:11Z";
const COSTS = (amounts: unknown[], refreshed: string | null = REFRESHED) =>
  JSON.stringify({ data: amounts.map((amount) => ({ cost: { amount, currency: "USD", list_amount: "0", requests: 1 }, starting_at: "x", ending_at: "y", group: {} })), data_refreshed_at: refreshed, has_more: false, next_page: null });
const REFUSED = "Anthropic refused the Admin key. Create one in the Claude Console, under Admin keys, and save it here.";
const UNREADABLE = "Anthropic's answer can't be read.";

/** Each row is how Anthropic answers, and what spend.ts prints. */
const ANSWERS: [what: string, status: number, body: string, prints: object][] = [
  ["a total", 200, COSTS(["41280.000000"]), { spend: { cents: 41280, refreshedAt: REFRESHED } }],
  ["no figures for the month yet", 200, COSTS([], null), { spend: { cents: 0, refreshedAt: null } }],
  ["a refusal that quotes the key", 401, JSON.stringify({ type: "error", error: { type: "authentication_error", message: `Bad key ${ADMIN}` } }), { problem: REFUSED }],
  ["no permission", 403, "{}", { problem: REFUSED }],
  ["a failure of its own", 500, `oops ${ADMIN}`, { problem: "Anthropic couldn't give the spend: it answered 500." }],
  ["no connection", 0, "", { problem: "Couldn't reach Anthropic." }],
  ["a body that isn't JSON", 200, `<html>${ADMIN}</html>`, { problem: UNREADABLE }],
  ["an amount that isn't a number", 200, COSTS(["lots"]), { problem: UNREADABLE }],
  ["no data", 200, JSON.stringify({ data_refreshed_at: REFRESHED }), { problem: UNREADABLE }],
];
for (const [what, status, body, prints] of ANSWERS) {
  test(`spend.ts asks for this month's cost with the Admin key, and prints what Anthropic gave with none of the key, for ${what}`, (t) => {
    keychain(t, `echo '${ADMIN}'`);
    const asked = anthropicSays(t, status, body);
    const { code, stdout, stderr } = run();
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    assert.ok(!stdout.includes(ADMIN), "it prints none of the key");

    const [request, ...more] = asked();
    assert.deepEqual(more, []);
    const url = new URL(request!.url);
    assert.equal(`${url.origin}${url.pathname}`, "https://api.anthropic.com/v1/organizations/analytics/cost");
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    assert.deepEqual([...url.searchParams], [["starting_at", `${month}-01T00:00:00Z`]], "one total from the 1st, with no group_by[] and no time_bucket_width");
    assert.deepEqual(request!.headers, { "x-api-key": ADMIN, "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" }, "the key is sent only in its header");
  });
}

/** Each row is what the keychain does for the Admin key's item, and what spend.ts then prints, with nothing asked of Anthropic. */
const KEYCHAINS: [what: string, does: string, prints: object][] = [
  ["there is no Admin key", "echo 'security: The specified item could not be found in the keychain.' >&2; exit 44", { spend: null }],
  ["its item holds what can't be a key", `echo '${ADMIN} ${ADMIN}'`, { problem: "What is in the keychain item hive-anthropic-admin isn't a key, since it has spaces or other characters that no key has. Save the Admin key again." }],
  ["the keychain is locked", "echo 'security: User interaction is not allowed.' >&2; exit 36", { problem: "hive can't read the Admin key: security: User interaction is not allowed." }],
];
for (const [what, does, prints] of KEYCHAINS) {
  test(`spend.ts asks Anthropic nothing when ${what}`, (t) => {
    keychain(t, does);
    const asked = anthropicSays(t, 200, COSTS(["1.0"]));
    const { code, stdout, stderr } = run();
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    assert.ok(!stdout.includes(ADMIN));
    assert.deepEqual(asked(), []);
  });
}

/** Each row is when it is, the credit day, and the start of the period that the spend is counted from. */
const PERIODS: [what: string, now: string, day: number | null, start: string][] = [
  ["with no day", "2026-12-18T10:00:00Z", null, "2026-12-01T00:00:00Z"],
  ["before the day", "2026-12-10T10:00:00Z", 15, "2026-11-15T00:00:00Z"],
  ["at the start of the day", "2026-12-15T00:00:00Z", 15, "2026-12-15T00:00:00Z"],
  ["after the day", "2026-12-20T23:59:59Z", 15, "2026-12-15T00:00:00Z"],
  ["before the day in January", "2027-01-03T10:00:00Z", 15, "2026-12-15T00:00:00Z"],
  ["on the last day of a 30-day month, for day 31", "2026-11-30T08:00:00Z", 31, "2026-11-30T00:00:00Z"],
  ["the day before that", "2026-11-29T08:00:00Z", 31, "2026-10-31T00:00:00Z"],
  ["in March, for day 31", "2026-03-15T08:00:00Z", 31, "2026-02-28T00:00:00Z"],
  ["on March 1st of a leap year, for day 30", "2028-03-01T08:00:00Z", 30, "2028-02-29T00:00:00Z"],
  ["on February 28th, for day 30", "2026-02-28T08:00:00Z", 30, "2026-02-28T00:00:00Z"],
];
for (const [what, now, day, start] of PERIODS) {
  test(`the spend is counted from the last credit day, ${what}`, () => {
    assert.equal(periodStart(new Date(now), day), start);
  });
}

/** Each row is what ~/.hive/credit holds, what spend.ts is given, what Anthropic answers in cents, the credit day that the period starts on, and the rest of what spend.ts prints. */
const CREDITS: [what: string, kept: string, args: string[], amount: string, day: number | null, prints: { spend: object; credit: object }][] = [
  ["spend over the credit", JSON.stringify({ dollars: 200, day: 15 }), [], "41280.000000", 15, { spend: { cents: 41280, refreshedAt: REFRESHED, used: 20000 }, credit: { dollars: 200, day: 15 } }],
  ["spend under the credit", JSON.stringify({ dollars: 200, day: 3 }), [], "1234", 3, { spend: { cents: 1234, refreshedAt: REFRESHED, used: 1234 }, credit: { dollars: 200, day: 3 } }],
  ["a credit that it was given, beside the day that is kept", JSON.stringify({ day: 15 }), ["--credit", "$199.50"], "41280", 15, { spend: { cents: 41280, refreshedAt: REFRESHED, used: 19950 }, credit: { dollars: 199.5, day: 15 } }],
  ["a day that it was given, beside the credit that is kept", JSON.stringify({ dollars: 200 }), ["--day", "31"], "500", 31, { spend: { cents: 500, refreshedAt: REFRESHED, used: 500 }, credit: { dollars: 200, day: 31 } }],
  ["only a credit, and no day", JSON.stringify({ dollars: 200 }), [], "500", null, { spend: { cents: 500, refreshedAt: REFRESHED }, credit: { dollars: 200, day: null } }],
];
for (const [what, kept, args, amount, day, prints] of CREDITS) {
  test(`with a monthly credit, spend.ts counts the spend from the credit day and caps what is used at the credit, for ${what}`, (t) => {
    const file = creditKept(t, kept);
    keychain(t, `echo '${ADMIN}'`);
    const asked = anthropicSays(t, 200, COSTS([amount]));
    const { code, stdout, stderr } = run(...args);
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    const [request, ...more] = asked();
    assert.deepEqual(more, []);
    assert.deepEqual([...new URL(request!.url).searchParams], [["starting_at", periodStart(new Date(), day)]]);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { ...JSON.parse(kept), ...Object.fromEntries(Object.entries(prints.credit).filter(([, value]) => value !== null)) }, "what it was given is kept");
  });
}

const NOT_DOLLARS = "Error: The monthly credit has to be a positive number of dollars, such as 200.\n";
const NOT_DAY = "Error: The credit day has to be a whole number from 1 to 31.\n";
/** Each row is what spend.ts is given, and what it says. */
const REFUSED_VALUES: [args: string[], says: string][] = [
  [["--credit", "0"], NOT_DOLLARS],
  [["--credit", "-5"], NOT_DOLLARS],
  [["--credit", "abc"], NOT_DOLLARS],
  [["--credit", ""], NOT_DOLLARS],
  [["--day", "0"], NOT_DAY],
  [["--day", "32"], NOT_DAY],
  [["--day", "1.5"], NOT_DAY],
];
for (const [args, says] of REFUSED_VALUES) for (const kept of [JSON.stringify({ dollars: 200, day: 15 }), null]) {
  test(`spend.ts refuses ${args.join(" ")} with why, ${kept === null ? "saves no file" : "keeps the credit from before"}, and asks Anthropic nothing`, (t) => {
    const file = creditKept(t, kept);
    keychain(t, `echo '${ADMIN}'`);
    const asked = anthropicSays(t, 200, COSTS(["1.0"]));
    assert.deepEqual(run(...args), { code: 1, stdout: "", stderr: says });
    if (kept === null) assert.equal(existsSync(file), false);
    else assert.equal(readFileSync(file, "utf8"), kept);
    assert.deepEqual(asked(), []);
  });
}

test("spend.ts says why in a problem when ~/.hive/credit can't be read, and asks Anthropic nothing", (t) => {
  const file = creditKept(t, "lots");
  keychain(t, `echo '${ADMIN}'`);
  const asked = anthropicSays(t, 200, COSTS(["1.0"]));
  const { code, stdout } = run();
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(stdout), { problem: `${file} can't be read as a monthly credit and its day. Set them again in the settings, or delete the file.` });
  assert.deepEqual(asked(), []);
});

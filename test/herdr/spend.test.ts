// Starts hive: none
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { setEnv } from "../fake-claude.ts";
import { periodStart } from "../../herdr/mods/hive/spend.ts";

const ADMIN = "sk-ant-admin-secret";

/** Puts a `security` first on the PATH, and nothing else, that does `does` when asked for the Admin key's item, and what `items` has for each other item. Gives back the items that it was asked for. */
function keychain(t: TestContext, does: string, items: Record<string, string> = {}): () => string[] {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const log = path.join(folder, "asked");
  writeFileSync(log, "");
  const others = Object.entries(items).map(([item, what]) => `"find-generic-password -s ${item} -w") ${what};;\n`).join("");
  writeFileSync(path.join(folder, "security"), `#!/bin/sh\necho "$3" >> '${log}'\ncase "$*" in\n"find-generic-password -s hive-anthropic-admin -w") ${does};;\n${others}*) echo "It was asked $*" >&2; exit 2;;\nesac\n`, { mode: 0o755 });
  setEnv(t, "PATH", folder);
  return () => readFileSync(log, "utf8").split("\n").filter(Boolean);
}

type Asked = { url: string; headers: Record<string, string> };
/** Stands in for Anthropic in spend.ts, where its cost endpoint answers with `status` and `body`, or can't be reached when the status is 0. Its list of API keys answers each of `keys` in turn, as status and body. Gives back each request that it got. */
function anthropicSays(t: TestContext, status: number, body: string, keys: [number, string][] = []): () => Asked[] {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const [module, log] = [path.join(folder, "anthropic.mjs"), path.join(folder, "asked")];
  writeFileSync(log, "");
  writeFileSync(
    module,
    `import { appendFileSync } from "node:fs";
const keys = ${JSON.stringify(keys)};
globalThis.fetch = async (url, { headers }) => {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ url: String(url), headers }) + "\\n");
  if (new URL(url).pathname === "/v1/organizations/api_keys") {
    const [status, body] = keys.shift() ?? [500, "no more"];
    return new Response(body, { status });
  }
  if (${status} === 0) throw new TypeError("fetch failed " + headers["x-api-key"]);
  return new Response(${JSON.stringify(body)}, { status: ${status} });
};
`,
  );
  setEnv(t, "NODE_OPTIONS", `--import=${pathToFileURL(module)}`);
  return () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/spend.ts"), ...args], { encoding: "utf8" });
  return { code: status, stdout, stderr };
}

/** Gives the test a home folder of its own, whose ~/.hive/credit holds `kept`, or isn't there when that is null, and whose ~/.hive has each of `files` too. With no billing among them, it says subscription. Gives back the file of the credit. */
function creditKept(t: TestContext, kept: string | null, files: Record<string, string> = {}): string {
  const home = mkdtempSync(path.join(tmpdir(), "hive-"));
  t.after(() => rmSync(home, { recursive: true }));
  setEnv(t, "HOME", home);
  const file = path.join(home, ".hive", "credit");
  mkdirSync(path.dirname(file));
  if (kept !== null) writeFileSync(file, kept);
  for (const [name, text] of Object.entries({ billing: "subscription\n", ...files })) writeFileSync(path.join(home, ".hive", name), text);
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
  test(`with Billing Subscription, spend.ts asks for the organization's cost this month with the Admin key, and prints what Anthropic gave with none of the key, for ${what}`, (t) => {
    creditKept(t, null);
    const items = keychain(t, `echo '${ADMIN}'`);
    const asked = anthropicSays(t, status, body);
    const { code, stdout, stderr } = run();
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    assert.ok(!stdout.includes(ADMIN), "it prints none of the key");
    assert.deepEqual(items(), ["hive-anthropic-admin"], "it reads no API key");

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
    creditKept(t, null, { billing: "api\n" });
    keychain(t, does, { "hive-anthropic": `echo '${API_KEY}'` });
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

/** Keys as long as real ones, which are longer than any name. */
const API_KEY = `sk-ant-api03-WORKsecretKEYvalue${"0123456789".repeat(7)}-xyzQ`;
const OTHER_KEY = `sk-ant-api03-OTHERsecretKEYvalue${"0123456789".repeat(7)}-abcd`;
const DEFAULT_KEY = `sk-ant-api03-DEFAULTsecretKEYvalue${"0123456789".repeat(7)}-dfLT`;
/** A key as the Admin API lists it: its id, and the hint that Anthropic gives for `key`. */
const listed = (id: string, key: string, name = "Some key") => ({ type: "api_key", id, name, partial_key_hint: `${key.slice(0, 16)}...${key.slice(-4)}`, status: "active", scope: { type: "workspace", workspace_id: "wrkspc_01" } });
/** A page of the Admin API's list of keys. */
const KEY_PAGE = (keys: object[], next: string | null = null): [number, string] => [200, JSON.stringify({ data: keys, has_more: next !== null, first_id: (keys[0] as { id?: string } | undefined)?.id ?? null, last_id: next })];
const WORK = listed("apikey_01work", API_KEY, "work");
const OTHER = listed("apikey_01other", OTHER_KEY);
const LIST = "https://api.anthropic.com/v1/organizations/api_keys";
const COST_URL = "https://api.anthropic.com/v1/organizations/analytics/cost";

/** Each row is what ~/.hive has beside `billing` of api, what the keychain has for the API keys' items, what the Admin API lists, the requests that spend.ts then makes, after the period's start, and what it prints. */
const KEYS_SPENT: [what: string, files: Record<string, string>, items: Record<string, string>, pages: [number, string][], requests: (start: string) => string[], prints: object][] = [
  ["a key that the second page of keys has", { "api-key": "work\n" }, { "hive-anthropic/work": `echo '${API_KEY}'` }, [KEY_PAGE([OTHER], "apikey_01other"), KEY_PAGE([WORK])],
    (start) => [`${LIST}?limit=1000`, `${LIST}?limit=1000&after_id=apikey_01other`, `${COST_URL}?starting_at=${encodeURIComponent(start)}&api_key_ids%5B%5D=apikey_01work`],
    { spend: { cents: 1234, refreshedAt: REFRESHED }, key: "work" }],
  ["the default key, with no ~/.hive/api-key", {}, { "hive-anthropic": `echo '${DEFAULT_KEY}'` }, [KEY_PAGE([OTHER, listed("apikey_01default", DEFAULT_KEY)])],
    (start) => [`${LIST}?limit=1000`, `${COST_URL}?starting_at=${encodeURIComponent(start)}&api_key_ids%5B%5D=apikey_01default`],
    { spend: { cents: 1234, refreshedAt: REFRESHED }, key: "default" }],
  ["a monthly credit and its day, which only set the period, since the credit is the organization's", { "api-key": "work\n", credit: JSON.stringify({ dollars: 5, day: 15 }) }, { "hive-anthropic/work": `echo '${API_KEY}'` }, [KEY_PAGE([WORK])],
    (start) => [`${LIST}?limit=1000`, `${COST_URL}?starting_at=${encodeURIComponent(start)}&api_key_ids%5B%5D=apikey_01work`],
    { spend: { cents: 1234, refreshedAt: REFRESHED }, key: "work", credit: { dollars: 5, day: 15 } }],
];
for (const [what, files, items, pages, requests, prints] of KEYS_SPENT) {
  test(`with Billing API, spend.ts finds the picked API key among the organization's by its hint, and prints that key's spend alone, with none of either key, for ${what}`, (t) => {
    creditKept(t, null, { billing: "api\n", ...files });
    keychain(t, `echo '${ADMIN}'`, items);
    const asked = anthropicSays(t, 200, COSTS(["1234"]), pages);
    const { code, stdout, stderr } = run();
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), prints);
    for (const key of [ADMIN, API_KEY, DEFAULT_KEY]) assert.ok(!stdout.includes(key), "it prints none of the keys");
    const credit = files.credit === undefined ? null : JSON.parse(files.credit).day;
    assert.deepEqual(asked().map(({ url }) => url), requests(periodStart(new Date(), credit)));
    for (const { url, headers } of asked()) {
      assert.equal(headers["x-api-key"], ADMIN, "only the Admin key is sent");
      for (const key of [API_KEY, DEFAULT_KEY]) assert.ok(!url.includes(key) && !JSON.stringify(headers).includes(key), "the API key is never sent");
    }
  });
}

const CANT_TELL = "so hive can't tell what the API key work has spent";
/** What ~/.hive has when it picks the key work, with Billing API. */
const WORK_PICKED = { billing: "api\n", "api-key": "work\n" };
/** Each row is what ~/.hive has, what the keychain does for the item of the key work, what the Admin API lists, and the problem that spend.ts prints, with no cost asked for. */
const KEY_PROBLEMS: [what: string, files: Record<string, string>, does: string, pages: [number, string][], problem: (home: string) => string][] = [
  ["no key of the organization matches", WORK_PICKED, `echo '${API_KEY}'`, [KEY_PAGE([OTHER])], () => "No API key in the organization of the Admin key matches the API key work, so hive can't tell what it has spent. Check that it is a key of that organization, in the Claude Console."],
  ["two keys match", WORK_PICKED, `echo '${API_KEY}'`, [KEY_PAGE([WORK, listed("apikey_01twin", API_KEY)])], () => "More than one API key in the organization of the Admin key matches the API key work by the part of it that Anthropic shows, so hive can't tell which one it is."],
  ["the picked key isn't in the keychain", WORK_PICKED, "echo 'security: The specified item could not be found in the keychain.' >&2; exit 44", [], () => `The API key work that ~/.hive/api-key picks isn't in the macOS keychain, in the item hive-anthropic/work, ${CANT_TELL}.`],
  ["the keychain item holds what can't be a key", WORK_PICKED, `echo '${API_KEY} ${API_KEY}'`, [], () => `What is in the keychain item hive-anthropic/work isn't a key, since it has spaces or other characters that no key has, ${CANT_TELL}.`],
  ["the keychain fails and quotes the key", WORK_PICKED, `echo 'security: ${API_KEY}' >&2; exit 36`, [], () => `hive can't read the API key work from the keychain item hive-anthropic/work, ${CANT_TELL}.`],
  ["~/.hive/api-key holds what isn't a name", { ...WORK_PICKED, "api-key": `${API_KEY}\n` }, `echo '${API_KEY}'`, [], (home) => `${home}/.hive/api-key has something other than the name of a key in it, so hive can't tell which API key its agents are billed to. Put the name of a key there, whose key is in the keychain item hive-anthropic/<name>, or remove the file to bill hive's agents to the key in hive-anthropic.`],
  ["~/.hive/billing holds neither api nor subscription", { ...WORK_PICKED, billing: `${API_KEY}\n` }, `echo '${API_KEY}'`, [], (home) => `${home}/.hive/billing has neither api nor subscription in it, so hive can't tell who pays for its agents. Put api there to bill hive's agents to an Anthropic API key, or subscription to bill them to your Claude subscription.`],
  ["the Admin API refuses to list the keys", WORK_PICKED, `echo '${API_KEY}'`, [[403, "{}"]], () => "Anthropic refused the Admin key. Create one in the Claude Console, under Admin keys, and save it here."],
  ["the Admin API fails to list the keys", WORK_PICKED, `echo '${API_KEY}'`, [[500, `oops ${ADMIN}`]], () => "Anthropic couldn't list the organization's API keys: it answered 500."],
  ["the list of keys can't be read", WORK_PICKED, `echo '${API_KEY}'`, [[200, JSON.stringify({ data: "lots" })]], () => "Anthropic's answer can't be read."],
];
for (const [what, files, does, pages, problem] of KEY_PROBLEMS) {
  test(`with Billing API, spend.ts gives no figure and says why, and never the organization's, when ${what}`, (t) => {
    const home = path.dirname(path.dirname(creditKept(t, null, files)));
    keychain(t, `echo '${ADMIN}'`, { "hive-anthropic/work": does });
    const asked = anthropicSays(t, 200, COSTS(["1234"]), pages);
    const { code, stdout, stderr } = run();
    assert.deepEqual([code, stderr], [0, ""]);
    assert.deepEqual(JSON.parse(stdout), { problem: problem(home) });
    for (const key of [ADMIN, API_KEY]) assert.ok(!stdout.includes(key), "it prints none of the keys");
    assert.ok(asked().every(({ url }) => new URL(url).pathname === "/v1/organizations/api_keys"), "no cost is asked for");
    for (const { url, headers } of asked()) assert.ok(!url.includes(API_KEY) && !JSON.stringify(headers).includes(API_KEY), "the API key is never sent");
  });
}

const NOT_DOLLARS = "Error: The monthly credit has to be a positive number of dollars, such as 200.\n";
const NOT_DAY = "Error: The credit day has to be a whole number from 1 to 31.\n";
const CREDIT = JSON.stringify({ dollars: 200, day: 15 });
/** Each row is what spend.ts is given, what it says, and what is kept from before, or null for no file. */
const REFUSED_VALUES: [args: string[], says: string, kept: string | null][] = [
  [["--credit", "0"], NOT_DOLLARS, CREDIT],
  [["--credit", "0"], NOT_DOLLARS, null],
  [["--credit", "-5"], NOT_DOLLARS, CREDIT],
  [["--credit", "abc"], NOT_DOLLARS, CREDIT],
  [["--credit", ""], NOT_DOLLARS, CREDIT],
  [["--day", "0"], NOT_DAY, CREDIT],
  [["--day", "0"], NOT_DAY, null],
  [["--day", "32"], NOT_DAY, CREDIT],
  [["--day", "1.5"], NOT_DAY, CREDIT],
];
for (const [args, says, kept] of REFUSED_VALUES) {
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

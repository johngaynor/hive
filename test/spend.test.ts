import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { setEnv } from "./fake-claude.ts";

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

function run() {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, "../herdr/mods/hive/spend.ts")], { encoding: "utf8" });
  return { code: status, stdout, stderr };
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

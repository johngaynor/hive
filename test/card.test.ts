import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { readCard } from "../src/card.ts";
import { HiveError } from "../src/error.ts";
import { cardName } from "../src/worktree.ts";
import { fakeGhIssue, setEnv } from "./fake-claude.ts";

const KEY = "lin_api_secret";
const GITHUB = "https://github.com/acme/api/issues/12";
const LINEAR = "https://linear.app/acme/issue/LAB-123";

/** What Linear says of the issue that LINEAR leads to. */
const ISSUE = { identifier: "LAB-123", title: "Export orders", description: "As a CSV.", url: `${LINEAR}/export-orders` };

/** Stands in for Linear, which answers each request with `body`. Gives back the requests it got. A `key` of null is none. */
function fakeLinear(t: TestContext, body: unknown, status = 200, key: string | null = KEY): { url: string; init: RequestInit }[] {
  setEnv(t, "LINEAR_API_KEY", key ?? undefined);
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    new Headers(init.headers); // As the real one, it refuses a header that can't be sent, and quotes it.
    requests.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  });
  return requests;
}

/** Each row is a link to a Linear issue, what differs in the issue, and the description its card gets. */
const LINKS: [what: string, link: string, issue: object, description: string][] = [
  ["with the title", `${LINEAR}/export-orders`, {}, "\n\nAs a CSV."],
  ["without the title", LINEAR, {}, "\n\nAs a CSV."],
  ["to a comment", `${LINEAR}/export-orders?from=inbox#comment-1a2b`, {}, "\n\nAs a CSV."],
  ["to an issue with no description", ` ${LINEAR}/\n`, { description: null }, ""],
];

for (const [what, link, differs, description] of LINKS) {
  test(`a Linear link ${what} gives the issue's card`, async (t) => {
    const requests = fakeLinear(t, { data: { issue: { ...ISSUE, ...differs } } });
    const card = await readCard(link);
    assert.equal(card, `LAB-123 Export orders\n\nLink: ${LINEAR}/export-orders${description}`);
    assert.equal(cardName(card), "lab-123-export-orders");

    assert.equal(requests.length, 1);
    const { url, init } = requests[0]!;
    assert.equal(url, "https://api.linear.app/graphql");
    assert.equal(new Headers(init.headers).get("Authorization"), KEY);
    const { query, variables } = JSON.parse(init.body as string);
    assert.deepEqual(variables, { id: "LAB-123" });
    assert.doesNotMatch(query, /comment/);
  });
}

test("typed text is the card as it is, even with a link in it", async (t) => {
  const gh = fakeGhIssue(t, "{}");
  const requests = fakeLinear(t, {}, 200, null);
  for (const text of ["  Add a --json flag\n", `Do what ${GITHUB} says`, `${LINEAR}\n\nOnly the first part.`]) {
    assert.equal(await readCard(text), text);
  }
  assert.deepEqual([gh.calls(), requests], [[], []]);
});

const missing = { errors: [{ message: "Entity not found: Issue" }] };
const refused = { errors: [{ message: "Authentication required", extensions: { code: "AUTHENTICATION_ERROR" } }] };
const pull = JSON.stringify({ number: 12, title: "Export orders", body: "", url: "https://github.com/acme/api/pull/12" });

/** Each row is a card that can't be read: what is wrong, its link, how that comes about, and what hive says. */
const UNREADABLE: [what: string, link: string, spoil: (t: TestContext) => void, reason: RegExp][] = [
  ["gh is missing", GITHUB, (t) => setEnv(t, "PATH", "/nowhere"), /gh isn't installed.*cli\.github\.com/],
  ["gh is signed out", GITHUB, (t) => fakeGhIssue(t, "", 4, "To get started"), /isn't signed in.*gh auth login/],
  ["GitHub has no such issue", GITHUB, (t) => fakeGhIssue(t, "", 1, "Could not resolve to an issue"), /Could not resolve to an issue\nCheck the link.*gh auth status/],
  ["GitHub's issue is a pull request", GITHUB, (t) => fakeGhIssue(t, pull), /is a pull request/],
  ["there is no Linear key", LINEAR, (t) => fakeLinear(t, {}, 200, null), /LINEAR_API_KEY isn't set.*Create a key/],
  ["the Linear key is empty", LINEAR, (t) => fakeLinear(t, {}, 200, " "), /LINEAR_API_KEY isn't set/],
  ["Linear refuses the key", LINEAR, (t) => fakeLinear(t, refused, 400), /refused the key in LINEAR_API_KEY.*Create a new one/],
  ["Linear refuses the key with no reason", LINEAR, (t) => fakeLinear(t, "", 401), /refused the key in LINEAR_API_KEY/],
  ["the Linear key can't be sent", LINEAR, (t) => fakeLinear(t, {}, 200, `${KEY}\n${KEY}`), /LINEAR_API_KEY doesn't hold a key.*Create a new one/],
  ["Linear has no such issue", LINEAR, (t) => fakeLinear(t, missing), /Entity not found: Issue\nCheck the link/],
  ["Linear quotes the key", LINEAR, (t) => fakeLinear(t, { errors: [{ message: `No access for ${KEY}` }] }), /No access for/],
  ["Linear is down", LINEAR, (t) => fakeLinear(t, "<html>", 503), /HTTP 503/],
  [
    "the Linear key is for another workspace",
    LINEAR,
    (t) => fakeLinear(t, { data: { issue: { ...ISSUE, url: "https://linear.app/other/issue/LAB-123/paint" } } }),
    /is for the workspace other, and the link is to acme/,
  ],
  [
    "Linear can't be reached",
    LINEAR,
    (t) => {
      fakeLinear(t, {});
      t.mock.method(globalThis, "fetch", () => Promise.reject(new TypeError(`fetch failed ${KEY}`)));
    },
    /Couldn't reach Linear/,
  ],
  ["the page isn't an issue", "https://github.com/acme/api/pull/12", () => {}, /can't read a card from https:.*\/pull\/12\. .*paste/s],
  ["the link is broken", "https://[", () => {}, /can't read a card from/],
];

for (const [what, link, spoil, reason] of UNREADABLE) {
  test(`when ${what}, hive says why and what to do`, async (t) => {
    spoil(t);
    await assert.rejects(readCard(link), (error) => {
      assert.ok(error instanceof HiveError, String(error));
      assert.match(error.message, reason);
      assert.ok(!error.message.includes(KEY), "the key is never shown");
      return true;
    });
  });
}

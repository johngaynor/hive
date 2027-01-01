import assert from "node:assert/strict";
import { test } from "node:test";
import { found, foundIssues, lineOf } from "../../herdr/mods/hive/find.js";

const CARDS = [
  { id: "LAB-123", title: "Export orders as CSV", status: "Asking", text: "plan asks: Should it have a header line?", model: "fable", repo: "shop-api", spaceName: "acme" },
  { id: null, title: "Sort the orders", status: "Stuck", text: "build failed: There is no orders table.", model: "", repo: null },
];

const SEARCHES: [search: string, titles: string[]][] = [
  ["", ["Export orders as CSV", "Sort the orders"]],
  ["  ", ["Export orders as CSV", "Sort the orders"]],
  ["lab-123", ["Export orders as CSV"]],
  ["ORDERS", ["Export orders as CSV", "Sort the orders"]],
  ["header csv", ["Export orders as CSV"]],
  ["stuck", ["Sort the orders"]],
  ["fable", ["Export orders as CSV"]],
  ["shop-api", ["Export orders as CSV"]],
  ["acme", ["Export orders as CSV"]], // The name of its space, which its row has while ALL is chosen.
  ["orders asking table", []],
  ["null", []],
];
for (const [search, titles] of SEARCHES) {
  test(`a search for "${search}" finds ${titles.length} of the cards`, () => {
    assert.deepEqual(found(CARDS, search).map(({ title }: { title: string }) => title), titles);
  });
}

const ISSUES = [
  { identifier: "LAB-131", title: "Sort the orders by date", url: "https://linear.app/acme/issue/LAB-131", state: { name: "In Progress", type: "started" } },
  { identifier: "LAB-130", title: "Export orders as CSV", url: "https://linear.app/acme/issue/LAB-130", state: { name: "Todo", type: "unstarted" } },
];

const ISSUE_SEARCHES: [search: string, identifiers: string[]][] = [
  ["", ["LAB-131", "LAB-130"]],
  ["lab-131", ["LAB-131"]],
  ["EXPORT", ["LAB-130"]],
  ["in progress", ["LAB-131"]],
  ["  todo  csv ", ["LAB-130"]],
  ["sort todo", []],
  ["acme", []], // It is only in the links, which no row shows.
  ["unstarted", []],
];
for (const [search, identifiers] of ISSUE_SEARCHES) {
  test(`a search for "${search}" finds ${identifiers.length} of the issues`, () => {
    assert.deepEqual(foundIssues(ISSUES, search).map(({ identifier }: { identifier: string }) => identifier), identifiers);
  });
}

test("a card's line starts with the model of its step, when the factory names one", () => {
  assert.deepEqual(CARDS.map(lineOf), ["Fable · plan asks: Should it have a header line?", "build failed: There is no orders table."]);
});

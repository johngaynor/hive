import assert from "node:assert/strict";
import { test } from "node:test";
import { found, lineOf } from "../herdr/mods/hive/find.js";

const CARDS = [
  { id: "LAB-123", title: "Export orders as CSV", status: "Asking", text: "plan asks: Should it have a header line?", model: "fable" },
  { id: null, title: "Sort the orders", status: "Stuck", text: "build failed: There is no orders table.", model: "" },
];

const SEARCHES: [search: string, titles: string[]][] = [
  ["", ["Export orders as CSV", "Sort the orders"]],
  ["  ", ["Export orders as CSV", "Sort the orders"]],
  ["lab-123", ["Export orders as CSV"]],
  ["ORDERS", ["Export orders as CSV", "Sort the orders"]],
  ["header csv", ["Export orders as CSV"]],
  ["stuck", ["Sort the orders"]],
  ["fable", ["Export orders as CSV"]],
  ["orders asking table", []],
  ["null", []],
];
for (const [search, titles] of SEARCHES) {
  test(`a search for "${search}" finds ${titles.length} of the cards`, () => {
    assert.deepEqual(found(CARDS, search).map(({ title }: { title: string }) => title), titles);
  });
}

test("a card's line starts with the model of its step, when the factory names one", () => {
  assert.deepEqual(CARDS.map(lineOf), ["Fable · plan asks: Should it have a header line?", "build failed: There is no orders table."]);
});

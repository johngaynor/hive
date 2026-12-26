import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const here = (file: string) => path.join(import.meta.dirname, "../..", file);

/** Every node of the layout, the root first. */
function nodes(node: any): any[] {
  return [node, ...(node.children ?? []).flatMap(nodes)];
}

const byId = (layout: any, id: string) => nodes(layout).find((node) => node.id === id);

test("just herdr links the layout hive-v3 alone into Herdr's folder, and removes the links to the two before it", () => {
  const recipe = readFileSync(here("justfile"), "utf8").split("\nherdr ")[1]!.split("\n\n")[0]!;
  const linked = [...recipe.matchAll(/ln -sfn "\{\{justfile_directory\(\)\}\}\/herdr\/layouts\/(.+)\.json" "\{\{home\}\}\/layouts\/(.+)\.json"/g)].map(([, from, to]) => [from, to]);
  assert.deepEqual(linked, [["hive-v3", "hive-v3"]]);
  const removed = [...recipe.matchAll(/rm -f "\{\{home\}\}\/layouts\/(.+)\.json"/g)].map(([, name]) => name);
  assert.deepEqual(removed, ["hive", "hive-v2"]);
});

test("in hive-v3, Needs you over Chat is a column of its own at the left, outside the stack of the views, two parts wide to the three of the stack's side, and Flow is 400 wide", () => {
  const v3 = JSON.parse(readFileSync(here("herdr/layouts/hive-v3.json"), "utf8"));
  const [left, right, ...more] = byId(v3, "v3-columns").children;
  assert.deepEqual([left.id, left.size, right.id, right.size, more], ["v3-left", { weight: 2 }, "v3-right", { weight: 3 }, []]);
  assert.equal(byId(v3, "v3-columns").divider.width, 6);
  assert.deepEqual(left.children.map(({ id }: any) => id), ["v3-needs", "chat"]);
  const views = byId(right, "v3-views");
  assert.deepEqual(views.children.map(({ id }: any) => id), ["v3-overview", "v3-cards", "v3-compute", "v3-settings", "v3-routines", "v3-terminal"]);
  const inViews = new Set(nodes(views).map(({ id }) => id));
  assert.deepEqual(nodes(left).map(({ id }) => id).filter((id) => inViews.has(id)), [], "so a switch of view leaves it as it is");
  assert.deepEqual(byId(views, "v3-flow").size, { px: 400 });
});

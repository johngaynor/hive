// What the tests of the tiles with a chat icon, in mac-tile.test.ts,
// needs.test.ts, autoscaler-tile.test.ts and fleet-tile.test.ts, share: how the icon
// is drawn, the Herdr space that its chats start in, and the end of what a chat reads
// before it starts. It calls no test(), since test/count.ts loads it only once.

import { world } from "../fake-herdr.ts";

/** How the chat icon is drawn: its colour, that under the pointer, or null when that is no other, whether it has a hand over it and takes a click, and its tooltip. */
export const lookOf = (icon: any) => [icon.color, "hovered" in icon ? icon.hovered({ text_color: (color: string) => color }) : null, "pointer" in icon, "click" in icon, icon.tip];

/** The Herdr space that the chats of the tests start in. */
export const API = { id: "s1", name: "api", active: true, folder: "/code/api", tabs: [] };

/** Has what a chat reads before it starts end, for each read from the one numbered `from` on: that of its hive space with none, and that of its account with claude's own. */
export async function endReads(from: number) {
  for (const [i, [, [file]]] of world.asked.slice(from).entries()) world.reads[from + i](file.endsWith("/cards.ts") ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: "null\n", stderr: "" });
  await new Promise(setImmediate);
}

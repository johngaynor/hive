// The ranges that the tile Flow of the layout hive-v3 has a choice of, in its order,
// each by its words with how many days it is. flow-log.ts works out the figures of each,
// and flow-tile.js draws those of the one that is picked. It imports nothing.

/** @type {Record<"7d" | "14d" | "30d", number>} */
export const DAYS = { "7d": 7, "14d": 14, "30d": 30 };

// Prints each space in ~/.hive/spaces, with its own factories, its repos', and the
// one that its cards go through, as JSON, for the tile Pipeline of V3's view Cards.
// It is what `hive factories --json` prints, from hive's own code, so the tile works
// out nothing about spaces or factories itself. pipeline-tile.js reads it.

import { listSpaces } from "../../../src/space/space.ts";

console.log(JSON.stringify({ spaces: listSpaces() }));

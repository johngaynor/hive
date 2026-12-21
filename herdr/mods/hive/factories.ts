// Prints each space in ~/.hive/spaces, with its own factories, hive's, and the
// one that its cards go through, as JSON, for the Factories tab to draw. It is
// what `hive factories --json` prints, from hive's own code, so the tab works out
// nothing about spaces or factories itself. factories.js draws it.

import { listSpaces } from "../../../src/space/space.ts";

console.log(JSON.stringify({ spaces: listSpaces() }));

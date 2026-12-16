import { HERE, ON_ANOTHER, counts } from "./fake-machines.ts";
import "./leftovers.ts";

for (const place of [HERE, ON_ANOTHER]) counts(place);

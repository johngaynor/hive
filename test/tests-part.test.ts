import { HERE, ON_ANOTHER } from "./fake-machines.ts";
import { lists, prints } from "./last-part.ts";
import "./leftovers.ts";

for (const place of [HERE, ON_ANOTHER]) {
  lists(place);
  prints(place);
}

// What the head row shows of the cards that work. It imports nothing of Herdr's, so
// that the tests can run it.
import { shownAs } from "./answers.js";

/** How many of `cards` are working, with the cards whose answer or resume is on its way, as they show in the list of card-list.js. `sent` is what seen.js's `sent` gives. */
export function workingCount(cards, sent) {
  const answered = new Map(Object.entries(sent));
  return cards.filter((card) => shownAs(card, answered).status === "Working").length;
}

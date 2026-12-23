// The card that is picked in the layout hive-v3, by a click on it in the tile Pipeline,
// which frames it. Any tile can read it here, and be told when it changes.
//
// It is kept only here, so it lasts while Herdr runs, also when a tile is made anew.
// Herdr would keep it over a restart with setShared.
//
// It ends once the card is no longer under way. main.js has each new read of the cards
// looked at for that, so it ends whichever view shows. A read that can't tell whether the
// card is still there, as one that failed or one of another space or repo, leaves it.
import { isUnderWay } from "./pipeline.js";
import { seen } from "./seen.js";

/** The picked card, or null: its `folder`, which no other card has, the id of the Herdr `space` that it was picked in, and the repo that it was last read in, as `repo`, or in a space with several repos by its name there, as `name`. */
let picked = null;
/** What to call when the pick changes. */
const listeners = new Set();

/** The folder of the picked card, or null with none. */
export const pickedCard = () => picked?.folder ?? null;

/** Has `listener` called whenever another card is picked or the pick ends, with the folder of the picked card, or null, and the `cx` of the call that changed it. Gives what stops that. */
export function onPick(listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Picks the card in that folder, unless it is no longer under way, as when it has ended since the tile was drawn. */
export function pickCard(folder, cx) {
  const at = seen();
  const card = at.cards?.find((one) => one.folder === folder);
  if (card === undefined || !isUnderWay(card) || folder === pickedCard()) return;
  change(pickOf(card, at), cx);
  cx.notify();
}

/** Ends the pick when `at`, what main.js has just read, says that the card is no longer under way. It asks for no redraw, since main.js does after each read that says something new. */
export function lookAtPick(at, cx) {
  if (picked === null || at.problem || at.space !== picked.space) return;
  const card = at.cards?.find(({ folder }) => folder === picked.folder);
  if (card === undefined ? hasReadOf(at, picked) : !isUnderWay(card)) change(null, cx);
  else if (card !== undefined) picked = pickOf(card, at); // The space can have got a second repo meanwhile.
}

const pickOf = (card, at) => ({ folder: card.folder, space: at.space, repo: at.repo ?? null, name: card.repo ?? null });

/** Whether the cards of the repo that the pick is of are among those that were read as `at`. In the same Herdr space, they can be those of another repo, or none, when hive can't use the space. */
function hasReadOf({ repo, repos, unread }, { repo: its, name }) {
  if (repo) return repo === its;
  return Boolean(repos?.some((one) => one.name === name)) && !unread?.some((one) => one.name === name);
}

function change(pick, cx) {
  picked = pick;
  for (const listener of [...listeners]) listener(pickedCard(), cx);
}

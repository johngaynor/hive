// The card that is picked in the layout hive-v3, by a click on it in the tile Pipeline,
// which frames it. Any tile can read it here, and be told when it changes.
//
// It is kept only here, so it lasts while Herdr runs, also when a tile is made anew.
// Herdr would keep it over a restart with setShared.
//
// It ends once a read in the Herdr space that it was picked in says that the card is no
// longer under way. main.js has each new read of the cards looked at for that, so it ends
// whichever view shows. A read of another space leaves it, also when it has the card as
// Finished. So does one that can't tell whether the card is still there: one that failed,
// one without the cards of its repo, and one that couldn't open its worktree.
import { isUnderWay } from "./pipeline.js";
import { seen } from "./seen.js";

/** The picked card, or null: its `folder`, which no other card has, the id of the Herdr `space` that it was picked in, the main folder of its repo, as `repo`, or null when that isn't known, and the repo's `name` in a space with several repos, or null in one with one. The last two are as the card was last read. */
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

function pickOf({ folder, repo: name = null }, { space, repo, repos }) {
  return { folder, space, repo: repo ?? repos?.find((one) => one.name === name)?.folder ?? null, name };
}

/** Whether the read `at`, which hasn't the picked card, had its repo's cards and could open its worktree if that were there. In the same Herdr space, the cards can be those of another repo, or none, when hive can't use the space. */
function hasReadOf({ repo, repos, unread, closed }, { folder, repo: its, name }) {
  if (closed?.includes(folder)) return false;
  if (repo) return repo === its;
  // By its main folder when the card had no name for it, since the space had one repo then.
  const now = repos?.find((one) => (name === null ? one.folder === its : one.name === name));
  return now !== undefined && !unread?.some((one) => one.name === now.name);
}

function change(pick, cx) {
  picked = pick;
  for (const listener of [...listeners]) listener(pickedCard(), cx);
}

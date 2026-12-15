// How high the Watch section is, as the layout has it, and what it says when
// hovered. It imports nothing of Herdr's, so that the tests can run it.
//
// The section is one row in every state, so that it never changes height. What
// would have been a line under the status is the tooltip of the status.

/** One row, with room above and below it for the buttons. */
export const ROW = 36;

/** `at` is what watch.js draws: null before the first look, else the repo, why it couldn't be read, and the watch. */
export function heightOf(_at, _narrow) {
  return ROW;
}

/** What hovering the status says: why there is nothing to watch, or since when it runs, or what waits for it. Empty before the first look. */
export function tipOf(at) {
  if (at === null) return "";
  if (at.problem) return at.problem;
  if (at.repo === null) return "Open a terminal in a repo to watch it.";
  const name = at.repo.split("/").at(-1);
  if (at.running) {
    const since = `${name}, since ${new Date(at.running.since).toTimeString().slice(0, 5)}`;
    return at.tab === null ? `${since}, outside Herdr` : since;
  }
  return `The pull requests of ${name} wait until it runs.`;
}

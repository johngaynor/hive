// How high the Watch section is, as the layout has it. It imports nothing of
// Herdr's, so that the tests can run it.
//
// The section has a line under its status in every state but one: while the
// watch runs, it is the one row. The narrow panel has only a dot, in 64px.

/** One row, with room above and below it for the buttons. */
export const ROW = 36;
/** The status row and the line under it. */
export const TWO_ROWS = 64;

/** `at` is what watch.js draws: null before the first look, else the repo, why it couldn't be read, and the watch. */
export function heightOf(at, narrow) {
  return !narrow && at?.repo && !at.problem && at.running ? ROW : TWO_ROWS;
}

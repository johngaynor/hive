// How a card looks wherever one shows, in the tiles, the lists and the dialogs: the
// colour of its status, its row of steps, what it has cost, and how often its time is
// drawn again.
import { div } from "gpui-kit";

/** How often a card's time is drawn again, which counts in minutes, in issues-section.js and in the tiles Needs you and Pipeline. */
export const AGE_MS = 30_000;

/** The colour of each status. */
export const COLORS = { Stuck: "ansi1", "No PR": "blocked", "Approve?": "blocked", Asking: "blocked", "See PR": "blocked", Working: "working", "On PR": "muted", Finished: "done" };

/** What a card's row of steps says it is on, from its `steps` and `at`, the one it is on. */
export function stepsTip(steps, at) {
  return at < steps.length ? `On ${steps[at]}, step ${at + 1} of ${steps.length}` : `Past all ${steps.length} steps`;
}

/** One small rectangle in `color`, for a step of a card or a sub-issue of a parent. */
export function smallBar(color) {
  return div().flex_none().w(10).h(4).rounded(2).bg(color);
}

/** A small rectangle for each of a card's `steps`: in the dim colour before `at`, the one it is on, in `color` at it, and in the border colour after it. */
export function stepBars(t, steps, at, color) {
  return steps.map((_step, i) => smallBar(i < at ? t.dim : i === at ? color : t.border));
}

/** What a card has cost, as its row and the dialogs of stands-dialog.js and stuck-dialog.js say it. */
export function money(dollars) {
  return `$${dollars.toFixed(dollars < 100 ? 2 : 0)}`;
}

// The samples that `herdr-app check` draws, in groups, by name. The check draws the
// mod once and stops that drawing after about 50 ms, with "interrupted" wherever it
// then is, so all of them together don't fit. test/herdr/mod-check.test.ts checks a
// copy of the mod for each group, with checked.js naming that group, and
// test/herdr/samples-size.test.ts keeps each group to at most 20,000 builder
// calls, and the paths that it paints to at most 10,000 points together. That is no
// promise that a group fits, since some calls take longer than others, and so does what
// the mod works out before it draws. Split a group that is interrupted, or have it draw
// with less. The full combs comb-full, comb-over, comb-needs-full and
// comb-work-full are drawn in parts, each a group.
// A new samples function goes in here, as a group of its own or in one with room.
import { CHECKED } from "./checked.js";
import { samples as askSamples } from "./ask-dialog.js";
import { chatSamples as autoscalerChatSamples, samples as autoscalerTileSamples, setSamples as autoscalerSetSamples } from "./autoscaler-tile.js";
import { samples as balanceSamples, moreSamples as balanceMoreSamples } from "./balance.js";
import { allSamples as barAllSamples, samples as barSamples } from "./bar.js";
import { samples as chatSamples } from "./chat.js";
import { combSamples, mergedSamples } from "./comb-picture.js";
import { samples as combScrollSamples } from "./comb-scroll.js";
import { samples as devTileSamples } from "./dev-tile.js";
import { samples as factoryTileSamples } from "./factory-tile.js";
import { samples as figureMenuSamples } from "./figure-menu.js";
import { samples as fleetTileSamples } from "./fleet-tile.js";
import { samples as levelMenuSamples } from "./level-menu.js";
import { samples as macTileSamples } from "./mac-tile.js";
import { allSamples as needsAllSamples, bigSamples as needsBigSamples, samples as needsSamples } from "./needs.js";
import { samples as rentTableSamples } from "./rent-table.js";
import { acrossSamples as routinesAcrossSamples, allSamples as routinesAllSamples, samples as routinesSamples } from "./routineview.js";
import { samples as runsTileSamples } from "./runs-tile.js";
import { daySamples as scalingDaySamples, monthSamples as scalingMonthSamples, samples as scalingTileSamples } from "./scaling-tile.js";
import { allSamples as servicesTileAllSamples, samples as servicesTileSamples } from "./services-tile.js";
import { samples as settingsSpaceTileSamples } from "./settings-space-tile.js";
import { samples as settingsViewSamples } from "./settings-view.js";
import { samples as spaceMenuSamples } from "./space-menu.js";
import { samples as standsSamples } from "./stands-dialog.js";
import { samples as stuckSamples } from "./stuck-dialog.js";
import { samples as viewsSamples } from "./views.js";

/**
 * Each group's samples, in the order they are drawn, from the theme `t` and the
 * issues and settings sections, what the tile Space holds, as `spaceView`, and the focus
 * of the comb, as `combFocus`, which main.js makes before drawing, since their boxes and
 * the focus can't be made while drawing.
 */
export const GROUPS = {
  issues: (t, { issues }) => issues.samples(t),
  "issues-across": (t, { issues }) => issues.acrossSamples(t),
  "issues-all": (t, { issues }) => issues.allSamples(t),
  "issues-agents": (t, { issues }) => issues.agentsSamples(t),
  "issues-agents-all": (t, { issues }) => issues.allAgentsSamples(t),
  chat: chatSamples,
  "comb-none": () => combSamples(0),
  "comb-few": () => combSamples(7),
  "comb-full-1": () => combSamples(82, 0, [0], false, [1, 2]), // As many as its window has cells.
  "comb-full-2": () => combSamples(82, 0, [0], false, [2, 2]),
  "comb-over-1": () => combSamples(83, 0, [0], false, [1, 2]),
  "comb-over-2": () => combSamples(83, 0, [0], false, [2, 2]),
  "comb-needs": () => combSamples(20, 5, [5, null]), // The biggest ring, and the picture that stands still.
  "comb-needs-full-1": () => combSamples(82, 20, [5], false, [1, 2]),
  "comb-needs-full-2": () => combSamples(82, 20, [5], false, [2, 2]),
  "comb-merged": (t) => mergedSamples(t, 3), // The flash with the rings.
  "comb-rings": (t) => mergedSamples(t, 12), // The rings when they are wide.
  "comb-merged-still": (t) => mergedSamples(t, null),
  "comb-work": () => combSamples(20, 0, [0], true),
  "comb-work-full-1": () => combSamples(82, 0, [0], true, [1, 2]),
  "comb-work-full-2": () => combSamples(82, 0, [0], true, [2, 2]),
  "comb-scroll": (t, { combFocus }) => combScrollSamples(t, combFocus),
  space: (t, { spaceView }) => spaceView.samples(t),
  "space-repos": (t, { spaceView }) => spaceView.repoSamples(t),
  "space-update": (t, { spaceView }) => spaceView.updateSamples(t),
  routines: routinesSamples,
  "routines-across": routinesAcrossSamples,
  "routines-all": routinesAllSamples,
  "services-tile": servicesTileSamples,
  "services-all": (t) => [...servicesTileAllSamples(t), ...barAllSamples(t)],
  "dev-tile": devTileSamples,
  needs: (t) => needsSamples(t, "rows"),
  "needs-none": (t) => needsSamples(t, "none"),
  "needs-notes": (t) => needsSamples(t, "notes"),
  "needs-unread": (t) => needsSamples(t, "unread"),
  "needs-chat": (t) => needsSamples(t, "chat"),
  "needs-narrow": (t) => needsSamples(t, "narrow"),
  "needs-all": needsAllSamples,
  // As much as a real board has, in a wide window.
  "needs-wide": (t, { combFocus }) => needsBigSamples(t, { width: 1371, cards: 60, needy: 6, merges: 60 }, combFocus),
  "needs-widest": (t, { combFocus }) => needsBigSamples(t, { width: 2043, cards: 60, needy: 6, merges: 60 }, combFocus),
  "needs-scrolled": (t, { combFocus }) => needsBigSamples(t, { width: 1371, cards: 150, needy: 10, merges: 100, scrolled: true }, combFocus),
  "needs-most": (t, { combFocus }) => needsBigSamples(t, { width: 2043, cards: 150, needy: 10, merges: 100 }, combFocus), // They just fit its window.
  ask: askSamples,
  stuck: stuckSamples,
  stands: standsSamples,
  "test-runs": runsTileSamples,
  balance: balanceSamples,
  "balance-more": balanceMoreSamples,
  "mac-tile": macTileSamples,
  fleet: fleetTileSamples,
  autoscaler: autoscalerTileSamples,
  "autoscaler-set": autoscalerSetSamples,
  "autoscaler-chat": autoscalerChatSamples,
  "scaling-trends": scalingTileSamples,
  "scaling-trends-day": scalingDaySamples,
  "scaling-trends-month": scalingMonthSamples,
  views: viewsSamples,
  "space-menu": spaceMenuSamples,
  "level-menu": levelMenuSamples,
  "figure-menu": figureMenuSamples,
  bar: barSamples,
  settings: (t, { settings }) => settings.samples(t),
  "settings-all": (t, { settings }) => settings.allSamples(t),
  "rent-table": (t, { settings }) => rentTableSamples(t, settings.figureBoxes),
  "settings-space": settingsSpaceTileSamples,
  "factory-tile": factoryTileSamples,
  "settings-view": settingsViewSamples,
};

/** The samples of the group that checked.js names, or of all of them when it names none. */
export function checkedSamples(t, sections) {
  if (CHECKED === null) return Object.values(GROUPS).flatMap((group) => group(t, sections));
  const group = GROUPS[CHECKED];
  if (group === undefined) throw new Error(`checked.js names ${JSON.stringify(CHECKED)}, which isn't a group of samples.js`);
  return group(t, sections);
}

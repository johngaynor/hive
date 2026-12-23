// The samples that `herdr-app check` draws, in groups, by name. The check draws the
// mod once and stops that drawing after about 50 ms, with "interrupted" wherever it
// then is, so all of them together don't fit. test/herdr/mod-check.test.ts checks a
// copy of the mod for each group, with checked.js naming that group, and
// test/herdr/samples-size.test.ts keeps each group under 20,000 builder calls.
// A new samples function goes in here, as a group of its own or in one with room.
import { CHECKED } from "./checked.js";
import { samples as allSpacesSamples } from "./all-spaces.js";
import { samples as askSamples } from "./ask-dialog.js";
import { samples as autoscalerTileSamples } from "./autoscaler-tile.js";
import { samples as balanceSamples, shortSamples as balanceShortSamples, spikeSamples as balanceSpikeSamples } from "./balance.js";
import { samples as barSamples } from "./bar.js";
import { samples as cardTimelineTileSamples } from "./card-timeline-tile.js";
import { samples as chatSamples } from "./chat.js";
import { samples as dashboardSamples } from "./dashboard.js";
import { samples as factoriesSamples } from "./factories.js";
import { samples as factoryTileSamples } from "./factory-tile.js";
import { samples as fleetTileSamples } from "./fleet-tile.js";
import { samples as flowTileSamples } from "./flow-tile.js";
import { cloudSamples as sceneCloudSamples, moreCloudSamples as sceneMoreCloudSamples, movingCloudSamples as sceneMovingCloudSamples, movingSamples as sceneMovingSamples, samples as sceneSamples } from "./hive-scene.js";
import { samples as levelMenuSamples } from "./level-menu.js";
import { samples as limitsSamples } from "./limits.js";
import { samples as macTileSamples } from "./mac-tile.js";
import { samples as needsSamples } from "./needs.js";
import { samples as pipelineTileSamples } from "./pipeline-tile.js";
import { fullSamples as pixelFullSamples, moreSamples as pixelMoreSamples, samples as pixelSamples } from "./pixel.js";
import { acrossSamples as routinesAcrossSamples, samples as routinesSamples } from "./routineview.js";
import { samples as runsTileSamples } from "./runs-tile.js";
import { daySamples as scalingDaySamples, monthSamples as scalingMonthSamples, samples as scalingTileSamples } from "./scaling-tile.js";
import { samples as servicesSamples } from "./services.js";
import { samples as servicesTileSamples } from "./services-tile.js";
import { samples as settingsSpaceTileSamples } from "./settings-space-tile.js";
import { samples as spaceMenuSamples } from "./space-menu.js";
import { samples as standsSamples } from "./stands-dialog.js";
import { samples as stuckSamples } from "./stuck-dialog.js";
import { samples as testsSamples } from "./tests.js";
import { samples as viewsSamples } from "./views.js";

/**
 * Each group's samples, in the order they are drawn, from the theme `t` and the
 * agents, issues and settings sections and what the tile Space holds, as `spaceView`, which
 * main.js makes before drawing, since their boxes can't be made while drawing.
 */
export const GROUPS = {
  agents: (t, { agents }) => agents.samples(t),
  issues: (t, { issues }) => issues.samples(t),
  "issues-across": (t, { issues }) => issues.acrossSamples(t),
  "issues-agents": (t, { issues }) => issues.agentsSamples(t),
  tests: testsSamples,
  services: servicesSamples,
  limits: limitsSamples,
  chat: chatSamples,
  "pixel-panel": () => pixelSamples("panel"),
  "pixel-panel-full": () => pixelFullSamples("panel"),
  "pixel-panel-more": () => pixelMoreSamples("panel"),
  "pixel-strip": () => pixelSamples("strip"),
  "pixel-strip-full": () => pixelFullSamples("strip"),
  "pixel-strip-more": () => pixelMoreSamples("strip"),
  "pixel-square": () => pixelSamples("square"),
  "pixel-square-full": () => pixelFullSamples("square"),
  "pixel-square-more": () => pixelMoreSamples("square"),
  "hive-scene": () => sceneSamples(),
  "hive-scene-moving": () => sceneMovingSamples(),
  "hive-scene-clouds": () => sceneCloudSamples(),
  "hive-scene-clouds-more": () => sceneMoreCloudSamples(),
  "hive-scene-clouds-moving": () => sceneMovingCloudSamples(),
  dashboard: dashboardSamples,
  space: (t, { spaceView }) => spaceView.samples(t),
  "space-repos": (t, { spaceView }) => spaceView.repoSamples(t),
  "all-spaces": allSpacesSamples,
  routines: routinesSamples,
  "routines-across": routinesAcrossSamples,
  "services-tile": servicesTileSamples,
  factories: factoriesSamples,
  needs: needsSamples,
  ask: askSamples,
  stuck: stuckSamples,
  stands: standsSamples,
  "test-runs": runsTileSamples,
  balance: balanceSamples,
  "balance-short": balanceShortSamples,
  "balance-spike": balanceSpikeSamples,
  "mac-tile": macTileSamples,
  pipeline: pipelineTileSamples,
  "card-timeline": cardTimelineTileSamples,
  flow: flowTileSamples,
  fleet: fleetTileSamples,
  autoscaler: autoscalerTileSamples,
  "scaling-trends": scalingTileSamples,
  "scaling-trends-day": scalingDaySamples,
  "scaling-trends-month": scalingMonthSamples,
  views: viewsSamples,
  "space-menu": spaceMenuSamples,
  "level-menu": levelMenuSamples,
  bar: barSamples,
  settings: (t, { settings }) => settings.samples(t),
  "settings-space": settingsSpaceTileSamples,
  "factory-tile": factoryTileSamples,
};

/** The samples of the group that checked.js names, or of all of them when it names none. */
export function checkedSamples(t, sections) {
  if (CHECKED === null) return Object.values(GROUPS).flatMap((group) => group(t, sections));
  const group = GROUPS[CHECKED];
  if (group === undefined) throw new Error(`checked.js names ${JSON.stringify(CHECKED)}, which isn't a group of samples.js`);
  return group(t, sections);
}

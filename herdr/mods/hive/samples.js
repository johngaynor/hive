// The samples that `herdr-app check` draws, in groups, by name. The check draws the
// mod once and stops that drawing after about 50 ms, with "interrupted" wherever it
// then is, so all of them together don't fit. test/herdr/mod-check.test.ts checks a
// copy of the mod for each group, with checked.js naming that group, and
// test/herdr/samples-size.test.ts keeps each group under 20,000 builder calls. That
// is no promise that a group fits, since some calls take longer than others, such as
// those for the many paths of the hive scene. Split a group that is interrupted.
// A new samples function goes in here, as a group of its own or in one with room.
import { CHECKED } from "./checked.js";
import { samples as askSamples } from "./ask-dialog.js";
import { chatSamples as autoscalerChatSamples, samples as autoscalerTileSamples, setSamples as autoscalerSetSamples } from "./autoscaler-tile.js";
import { samples as balanceSamples, moreSamples as balanceMoreSamples } from "./balance.js";
import { allSamples as barAllSamples, samples as barSamples } from "./bar.js";
import { samples as cardTimelineTileSamples } from "./card-timeline-tile.js";
import { samples as chatSamples } from "./chat.js";
import { samples as devTileSamples } from "./dev-tile.js";
import { samples as factoryTileSamples } from "./factory-tile.js";
import { samples as figureMenuSamples } from "./figure-menu.js";
import { samples as fleetTileSamples } from "./fleet-tile.js";
import { samples as flowTileSamples } from "./flow-tile.js";
import {
  cloudCardsSamples as sceneCloudCardsSamples, cloudMachinesSamples as sceneCloudMachinesSamples, fewSamples as sceneFewSamples, fullSamples as sceneFullSamples,
  moreCloudCardsSamples as sceneMoreCloudCardsSamples, moreCloudMachinesSamples as sceneMoreCloudMachinesSamples, movingCloudSamples as sceneMovingCloudSamples, movingSamples as sceneMovingSamples,
  noneSamples as sceneNoneSamples, overSamples as sceneOverSamples,
} from "./hive-scene.js";
import { samples as levelMenuSamples } from "./level-menu.js";
import { samples as macTileSamples } from "./mac-tile.js";
import { allSamples as needsAllSamples, samples as needsSamples } from "./needs.js";
import { allSamples as pipelineAllSamples, samples as pipelineTileSamples } from "./pipeline-tile.js";
import { samples as rentTableSamples } from "./rent-table.js";
import { acrossSamples as routinesAcrossSamples, allSamples as routinesAllSamples, samples as routinesSamples } from "./routineview.js";
import { samples as runsTileSamples } from "./runs-tile.js";
import { daySamples as scalingDaySamples, monthSamples as scalingMonthSamples, samples as scalingTileSamples } from "./scaling-tile.js";
import { allSamples as servicesTileAllSamples, samples as servicesTileSamples } from "./services-tile.js";
import { samples as settingsSpaceTileSamples } from "./settings-space-tile.js";
import { samples as spaceMenuSamples } from "./space-menu.js";
import { samples as standsSamples } from "./stands-dialog.js";
import { samples as stuckSamples } from "./stuck-dialog.js";
import { samples as viewsSamples } from "./views.js";

/**
 * Each group's samples, in the order they are drawn, from the theme `t` and the
 * issues and settings sections and what the tile Space holds, as `spaceView`, which
 * main.js makes before drawing, since their boxes can't be made while drawing.
 */
export const GROUPS = {
  issues: (t, { issues }) => issues.samples(t),
  "issues-across": (t, { issues }) => issues.acrossSamples(t),
  "issues-all": (t, { issues }) => issues.allSamples(t),
  "issues-agents": (t, { issues }) => issues.agentsSamples(t),
  "issues-agents-all": (t, { issues }) => issues.allAgentsSamples(t),
  chat: chatSamples,
  "hive-scene-none": () => sceneNoneSamples(),
  "hive-scene-few": () => sceneFewSamples(),
  "hive-scene-full": () => sceneFullSamples(),
  "hive-scene-over-1": () => sceneOverSamples(1),
  "hive-scene-over-2": () => sceneOverSamples(2),
  "hive-scene-moving": () => sceneMovingSamples(),
  "hive-scene-clouds-cards": () => sceneCloudCardsSamples(),
  "hive-scene-clouds-machines-1": () => sceneCloudMachinesSamples(1),
  "hive-scene-clouds-machines-2": () => sceneCloudMachinesSamples(2),
  "hive-scene-clouds-more-cards-1": () => sceneMoreCloudCardsSamples(1),
  "hive-scene-clouds-more-cards-2": () => sceneMoreCloudCardsSamples(2),
  "hive-scene-clouds-more-machines-1": () => sceneMoreCloudMachinesSamples(1),
  "hive-scene-clouds-more-machines-2": () => sceneMoreCloudMachinesSamples(2),
  "hive-scene-clouds-moving": () => sceneMovingCloudSamples(),
  space: (t, { spaceView }) => spaceView.samples(t),
  "space-repos": (t, { spaceView }) => spaceView.repoSamples(t),
  "space-update": (t, { spaceView }) => spaceView.updateSamples(t),
  routines: routinesSamples,
  "routines-across": routinesAcrossSamples,
  "routines-all": routinesAllSamples,
  "services-tile": servicesTileSamples,
  "services-all": (t) => [...servicesTileAllSamples(t), ...barAllSamples(t)],
  "dev-tile": devTileSamples,
  needs: needsSamples,
  "needs-all": needsAllSamples,
  ask: askSamples,
  stuck: stuckSamples,
  stands: standsSamples,
  "test-runs": runsTileSamples,
  balance: balanceSamples,
  "balance-more": balanceMoreSamples,
  "mac-tile": macTileSamples,
  pipeline: pipelineTileSamples,
  "pipeline-all": pipelineAllSamples,
  "card-timeline": cardTimelineTileSamples,
  flow: flowTileSamples,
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
};

/** The samples of the group that checked.js names, or of all of them when it names none. */
export function checkedSamples(t, sections) {
  if (CHECKED === null) return Object.values(GROUPS).flatMap((group) => group(t, sections));
  const group = GROUPS[CHECKED];
  if (group === undefined) throw new Error(`checked.js names ${JSON.stringify(CHECKED)}, which isn't a group of samples.js`);
  return group(t, sections);
}

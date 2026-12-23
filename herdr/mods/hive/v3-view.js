// Which view the layout hive-v3 shows under its head row: Overview, with Chat and
// the tiles beside it, Cards, with the tiles Pipeline, Card timeline and Flow,
// Compute, with the tiles Fleet, Autoscaler and Scaling trends, or Settings, with the tile Space, those that settings.js draws and the tile Factory. They are
// a stack in the layout, as Vibe's views are, and the switch in the head row, which
// views.js draws, picks one. The gear of Vibe's row picks Settings too, as it has V3 come on.
//
// The choice is kept only here, so it lasts while Herdr runs, and Overview shows
// when it starts. Herdr would keep it over a restart with setShared. The layout is
// loaded with Overview active when you come back from Vibe, so the head row asks
// for the chosen one again whenever it is drawn and another one shows.
import { layout, run } from "herdr";
import { find } from "./chat.js";

/** The views, and what the switch calls each. */
export const V3_VIEWS = { overview: "Overview", cards: "Cards", compute: "Compute", settings: "Settings" };
const STACK = "v3-views";
/** The part of the stack that has the view. */
const partOf = (view) => `v3-${view}`;
/** How long Herdr has to show a view, before it is asked for the same again. */
const ASK_MS = 200;

let chosen = "overview";
/** The view that Herdr was last asked for, until it shows, and when. */
let asked = null;
let askedAt = 0;
/** How often Herdr was asked for a view, so that one can tell that it came to show again. */
export let asks = 0;

/** The view that shows, or undefined in a layout without the stack. */
export function v3View() {
  const active = find(layout(), STACK)?.active;
  return Object.keys(V3_VIEWS).find((view) => partOf(view) === active);
}

/** Whether `view` shows, and no other is about to take its place. */
export function v3Shows(view) {
  return chosen === view && v3View() === view;
}

function ask(view) {
  asked = view;
  askedAt = Date.now();
  asks += 1;
  run("layout.select", { stack: STACK, child: partOf(view) });
}

/** Chooses `view` for when V3 comes on, whose head row then has Herdr show it. */
export function chooseV3View(view) {
  chosen = view;
}

/** Chooses `view`, and has Herdr show it unless it shows. */
export function pickV3View(view) {
  chooseV3View(view);
  if (v3View() !== view) ask(view);
}

/** Has Herdr show the chosen view when another one shows. Herdr can draw the head row again before it has done what it was asked, so it isn't asked every time. */
export function applyV3View() {
  const view = v3View();
  if (view === chosen) asked = null;
  else if (view !== undefined && !(asked === chosen && Date.now() - askedAt < ASK_MS)) ask(chosen);
}

/** Whether another view has the place of Overview, and so of Chat, or is about to have it. Never in a layout without the stack. */
export function overviewHidden() {
  const view = v3View();
  return view !== undefined && (view !== "overview" || chosen !== "overview");
}

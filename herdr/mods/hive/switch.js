// What the parts of the panel share that start, stop or show something of
// hive's: the notes of what was pressed, the interrupt that Stop sends, the icon
// of the watch, the dispatcher and the notifier, which services.js has in the sidebar, and
// the small button, and the choice in its form that the Services tab's toggle has.
// Also the Tag, for the repo of a card, an issue or a routine and the watch of a space.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec } from "herdr";
import { presses, tellPresses } from "./seen.js";
import { keyOf, spaceWatch } from "./watching.js";

/** Notes that `of` was told to start, for the Services tab: the repo of a watch, `dispatcher` or `notifier`. */
export function noteStart(of) {
  const { starts, stops } = presses();
  tellPresses({ starts: { ...starts, [of]: Date.now() }, stops });
}

/** Interrupts what runs for `of`, as noteStart has that, and notes it for those tabs. It gives back why it couldn't, or null. */
export function stopNoted(of, running) {
  const { starts: { [of]: _started, ...starts }, stops } = presses();
  tellPresses({ starts, stops });
  return stopRunning(running);
}

/** Interrupts the process, as Ctrl-C does, and gives back why it couldn't, or null. */
async function interrupt(pid) {
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/stop.ts`, String(pid)]);
    return code === 0 ? null : stderr.trim() || `Couldn't stop it: node ended with ${code}`;
  } catch (error) {
    return `Couldn't stop it: ${error.message}`;
  }
}

/** Interrupts a watch or a routine, as its pid and since when it runs, and gives back why it couldn't, or null. The press is noted in seen.js, with that reason. */
export async function stopRunning(running) {
  const pressed = { at: Date.now() };
  const note = (press) => tellPresses({ ...presses(), stops: { ...presses().stops, [keyOf(running)]: press } });
  note(pressed);
  const why = await interrupt(running.pid);
  if (why !== null) note({ ...pressed, why });
  return why;
}

/** The colour of a service's icon, and the word for how it stands. */
function look(t, at) {
  if (at === null) return { color: t.dim, word: "Looking…" };
  if (at.problem) return { color: at.away ? t.dim : t.ansi1, word: "Unknown" }; // Nothing is wrong when the space is on another computer.
  if (at.watches) {
    const { color, words } = spaceWatch(at.watches);
    return { color: t[color], word: words };
  }
  if (at.repo === null) return { color: t.dim, word: "No repo" };
  if (at.running) return { color: t.ansi2, word: "Running" };
  if (at.starting) return { color: t.ansi3, word: "Starting…" };
  return { color: t.dim, word: "Off" };
}

/** The icon that stands for a service, in the colour of how it stands, with a tip that says which it is and how it stands. `words` and `at` are as services.js has them. */
export function statusIcon(t, words, at) {
  const { color, word } = look(t, at);
  const tip = words.tip(at);
  const says = at?.watches && tip === "" ? word : `${word}. ${tip}`; // The words for a space's watches say it all.
  return div().id(`${words.title.toLowerCase()}-icon`).flex_none().text_color(color).tooltip(`${words.title}: ${says}`)
    .child(svg(`mods/hive/${words.icon}.svg`).size(16));
}

/** With nothing to do on a click, it is dimmed. `tip` can say why. */
export function small(t, id, label, tip, click) {
  const button = pill(t, id, label).bg(t.raised).when(tip !== undefined, (el) => el.tooltip(tip));
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click);
}

/** One of a few choices, in the form of the small button, drawn lit when it is the chosen one. */
export function choice(t, id, label, lit, click) {
  const button = pill(t, id, label).cursor_pointer().on_click(click);
  if (lit) return button.bg(t.selected).text_color(t.foreground);
  return button.bg(t.raised).text_color(t.muted).hover((s) => s.text_color(t.foreground).bg(t.hover));
}

/** A Tag, as the design system has it: one fact, `ui-xs` in `fg-2` on `surface`, 18px high, with a `border` hairline and square corners. It is no control. `color` is for one whose fact is a warning. */
export function tag(t, id, text, color = t.muted) {
  return h_flex().id(id).flex_none().h(18).px(6).items_center().border_1().border_color(t.border).bg(t.surface).text_size(11).text_color(color).child(text);
}

/** How wide the Tag with a repo's name is at most, so that a long one leaves room for what is beside it. */
const REPO_WIDTH = 160;

/** The Tag with the name of a repo, such as a card's or a routine's. A long one is cut, and hovering it says the whole name. */
export function repoTag(t, id, repo) {
  return tag(t, id, repo).max_w(REPO_WIDTH).truncate().tooltip(repo);
}

/** What the small button and a choice share. */
function pill(t, id, label) {
  return h_flex().id(id).h(18).px(8).items_center().rounded(5).border_1().border_color(t.input).child(label);
}

// What the parts of the panel share that start, stop or show something of
// hive's: the notes of what was pressed, the interrupt that Stop sends, the icon
// of the watch, the dispatcher, the notifier and hive remote, which services.js has, with the tip
// and the click that the bar's lights at Thin have too, and the small button.
// Also the Tag, for the repo of a card, an issue or a routine and the watch of a space.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec } from "herdr";
import { BLINKED, mark } from "./dropdown.js";
import { presses, tellPresses } from "./seen.js";
import { keyOf, spaceWatch } from "./watching.js";

/** Notes that `of` was told to start, for the bar's Services widget, at both sizes, the icons of the tile Services and the settings: the repo of a watch, the folder of a space with several repos, `dispatcher` or `notifier`. */
export function noteStart(of) {
  const { starts, stops } = presses();
  tellPresses({ starts: { ...starts, [of]: Date.now() }, stops });
}

/** Interrupts what runs for `of`, as noteStart has that, and notes it for those too. It gives back why it couldn't, or null. */
export function stopNoted(of, running) {
  forgetStart(of);
  return stopRunning(running);
}

/** The same for several that run for `of`, such as the watches of a space's repos, all at once. It gives back why each that it couldn't interrupt couldn't be, by pid. */
export function stopEachNoted(of, all) {
  forgetStart(of);
  return stopEach(all);
}

/** Has `of` no longer count as told to start. */
function forgetStart(of) {
  const { starts: { [of]: _started, ...starts }, stops } = presses();
  tellPresses({ starts, stops });
}

/** Interrupts the processes, as Ctrl-C does, and gives back why it couldn't, by the pid of each that it couldn't. One stop.ts has them all, since several can share a process group, which is to hear one interrupt. */
async function interrupt(pids) {
  const all = (why) => new Map(pids.map((pid) => [pid, why]));
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/stop.ts`, ...pids.map(String)]);
    if (code === 0) return new Map();
    const said = stderr.trim();
    const named = said.split("\n").flatMap((line) => pids.filter((pid) => line.startsWith(`${pid}: `)).map((pid) => [pid, line.slice(`${pid}: `.length)]));
    return named.length > 0 ? new Map(named) : all(said || `Couldn't stop it: node ended with ${code}`); // It names none for a single one, or when it fails as a whole.
  } catch (error) {
    return all(`Couldn't stop it: ${error.message}`);
  }
}

/** Interrupts a watch, a routine or a dev instance, as its pid and since when it runs, and gives back why it couldn't, or null. The press is noted in seen.js, with that reason. */
export async function stopRunning(running) {
  return (await stopEach([running])).get(running.pid) ?? null;
}

/** Interrupts each of `all`, in the form that stopRunning takes, and notes each press so. It gives back why it couldn't, by pid. */
async function stopEach(all) {
  const pressed = { at: Date.now() };
  const note = (these, pressOf) => tellPresses({ ...presses(), stops: { ...presses().stops, ...Object.fromEntries(these.map((running) => [keyOf(running), pressOf(running)])) } });
  note(all, () => pressed);
  const whys = await interrupt([...new Set(all.map(({ pid }) => pid))]); // Two links to checkouts of one repo have the same watch.
  if (whys.size > 0) note(all.filter(({ pid }) => whys.has(pid)), ({ pid }) => ({ ...pressed, why: whys.get(pid) }));
  return whys;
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
  return { color: t.dim, word: "Off" };
}

/** The icon that stands for a service in the tile Services, in the colour of how it stands, with what `withStatus` adds. */
export function statusIcon(t, service) {
  const { words, at } = service;
  const color = at?.every ? t[at.every.color] : look(t, at).color;
  return withStatus(div().id(`${words.title.toLowerCase()}-icon`).flex_none().text_color(color), t, service)
    .child(svg(`mods/hive/${words.icon}.svg`).size(16));
}

/** The element, which stands for a service, such as its icon in the tile Services or its light in the bar at Thin, with a tip that says which service it is, how it stands and what a click does, and with that click and the pointer, if it takes one. The service is as `icons` of services.js's ServicesSwitch gives it, and has `does` and `click` only when it takes one. For the watches of every space, the tip has only a line for each space. */
export function withStatus(element, t, { words, at, does, click }) {
  const tipped = (tip) => element.tooltip(tip)
    .when(does !== undefined, (el) => el.cursor_pointer().on_click((_event, cx) => click(cx)));
  if (at?.every) return tipped(at.every.tip);
  const { word } = look(t, at);
  const tip = words.tip(at);
  const says = at?.watches && tip === "" ? word : `${word}. ${tip}`; // The words for a space's watches say it all.
  const clicks = does === undefined ? "" : `${says.endsWith(".") ? "" : "."} Click to ${does.toLowerCase()}`;
  return tipped(`${words.title}: ${says}${clicks}`);
}

/** With nothing to do on a click, it is dimmed. `tip` can say why. */
export function small(t, id, label, tip, click) {
  const button = frame(t, id).child(label).bg(t.raised).when(tip !== undefined, (el) => el.tooltip(tip));
  if (click === undefined) return button.text_color(t.muted).opacity(0.6);
  return button.text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(click);
}

/** The small button at work, which takes no click: its label says what is happening, after a square that is `faint` for half of each blink. */
export function smallAtWork(t, id, label, faint) {
  return frame(t, id).gap(6).bg(t.raised).text_color(t.muted).child(mark(t).opacity(faint ? BLINKED : 1)).child(label);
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

/** The box of the small button, also of one at work, with nothing in it yet. */
const frame = (t, id) => h_flex().id(id).h(18).px(8).items_center().rounded(5).border_1().border_color(t.input);

// The tile This Mac of the layout hive-v3: a head row with what this Mac is and
// how it stands, over three cells in one row, CPU, Memory and Disk. machine.ts
// takes the readings, and readings.js says what they mean. The verdict goes by
// those readings alone: it counts those past a limit, also the GPU's, and an update
// that is ready, which the tile has no cell for. It says nothing of test runs, also
// while a dispatcher runs and this Mac can't run its tests.
//
// A verdict that counts something is a chat icon in place of its words. Pointed at,
// it says what is counted, and a click starts a chat in the Herdr space you are in,
// through space-chat.js, whose first message has that and all five readings, so that
// it can look into why. When the chat can't start, the head says why in place of what
// this Mac is, until one does.
//
// The tile reads by itself, whether or not the bottom bar is on. It keeps the bars
// of its two charts itself too: one for each read, every 5 seconds, and the newest 24
// of them, so that a chart is the last 2 minutes.
// A reading that couldn't be taken leaves its place in the chart empty, and so does
// a round that starts no read, since the last one still runs or the window can't be
// seen. The charts start anew after more than a minute with no round, as when the Mac
// slept. It then always reads, whether or not the window can be seen.
//
// It follows its own design, whose text is smaller than elsewhere in the panel and
// whose bars are grey until they are past a limit. The charts depart from it on
// purpose in their 24 bars and 2 minutes, so that they move with the figures.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { ELSEWHERE, NO_SPACE } from "./chat.js";
import { levelOf, lookInto, pastOf, readingsOf, verdictOf } from "./readings.js";
import { ChatStarter } from "./space-chat.js";

/** How often this Mac is read. Each of those rounds has one place in the charts. */
const READ_MS = 5000;
/** How many bars a chart has room for: 2 minutes of them. */
const KEPT = 24;
/** How high a chart is. */
const HIGH = 34;
/** After this long with no round, as when the Mac slept, the bars no longer stand for the last 2 minutes. */
const STALE_MS = 60_000;

const GB = 1024 ** 3;
const DISK_GB = 1e9;
const MONO = "JetBrains Mono";
/** How faint the bars are that aren't the newest. */
const PAST = 0.7;

/** What machine.ts says of this Mac, or `{ problem }` when it couldn't run. An old figure would pass for the one now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/machine.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class MacTile {
  /** What machine.ts last said, and null before it has. */
  data = null;
  /** The bars of both charts, the newest last, each as the shares in percent, or null for one that couldn't be read, or wasn't. */
  bars = [];
  busy = false;
  /** The bar of the read that runs, until it is in the charts, and null otherwise. */
  coming = null;
  /** When the last round was. Before the first one, it is so long ago that the tile starts. */
  at = -Infinity;
  /** How often it has started anew, so that a read from before that counts for nothing. */
  starts = 0;
  /** Starts the chat of a click on the chat icon. */
  chats = new ChatStarter();

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.look(cx, true));
    this.look(cx, true);
  }

  /** Reads when it is time to: on the timer, or at once when the tile has just been made or the Mac has woken. */
  look(cx, timed) {
    const now = Date.now();
    if (now - this.at > STALE_MS) {
      Object.assign(this, { data: null, bars: [], busy: false, coming: null, at: now, starts: this.starts + 1 });
      this.read(cx); // Also while the window can't be seen, so that the tile has figures once it can.
      return;
    }
    if (!timed) return;
    this.at = now;
    const isHidden = window()?.visible === false;
    if (!this.busy && !isHidden) {
      this.read(cx);
      return;
    }
    this.place(); // The read that still runs is of an earlier round, so its place is before this one's.
    this.keep(emptyBar());
    if (!isHidden) cx.notify();
  }

  /** Reads this Mac, and gives the round that asked for it its bar once that is known, so that the newest place isn't empty while a read runs. */
  read(cx) {
    this.busy = true;
    const bar = emptyBar();
    this.coming = bar;
    const { starts } = this;
    cx.spawn(async (cx) => {
      const data = await take();
      if (starts !== this.starts) return;
      this.data = data;
      this.busy = false;
      const { cpu, memory } = rowsOf(data);
      Object.assign(bar, { cpu: shareOf(cpu), memory: shareOf(memory) }); // A later round may have put it in the charts already.
      this.place();
      cx.notify();
    });
  }

  /** Puts the bar of the read that runs, or has just ended, in the charts, unless it is there. */
  place() {
    if (this.coming !== null) this.keep(this.coming);
    this.coming = null;
  }

  keep(bar) {
    this.bars = [...this.bars, bar].slice(-KEPT);
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false);
    return tile(t, "mac-tile", this.data, this.bars, this.chats.here());
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: a Mac at ease with full charts, one past its limits, one with readings that couldn't be taken, and one with an update ready, by itself, with no Herdr space to chat in, and after a chat that couldn't start. */
export function samples(t) {
  const ok = (value) => ({ value });
  const fine = {
    model: "Mac mini", chip: "M4 Pro", cores: 12, cpu: ok(34), gpu: ok({ use: 6, cores: 16 }), mem: ok({ used: 21 * GB, total: 48 * GB, pressure: "normal" }),
    swap: ok({ used: 0, total: 0 }), disk: ok({ total: 994e9, free: 582e9 }), update: ok(null),
  };
  const high = { ...fine, cpu: ok(92), mem: ok({ used: 38 * GB, total: 48 * GB, pressure: "warning" }), disk: ok({ total: 994e9, free: 60e9 }) };
  const broken = { ...fine, cpu: { problem: "no reading" }, disk: { problem: "macOS didn't say how big the disk is" } };
  const bars = Array.from({ length: KEPT }, (_, i) => ({ cpu: 38 + i, memory: 42 - (i % 5) }));
  const chat = { folder: "/code/api", away: false, problem: null, change: () => {} };
  const ready = { ...fine, update: ok("27.2") };
  const cases = [
    [fine, bars, chat], [high, [...bars.slice(0, 4), { cpu: 80, memory: 76 }, { cpu: 92, memory: 79 }], chat], [broken, [...bars.slice(0, 2), { cpu: null, memory: 44 }], chat],
    [ready, bars, chat], [ready, bars, { ...chat, folder: null }], [ready, bars, { ...chat, problem: "Couldn't start a chat: no room" }],
  ];
  return cases.map(([data, bars, chat], i) => div().id(`mac-tile-sample-${i}`).w(420).h(158).flex_none().child(tile(t, `mac-tile-sample-${i}-view`, data, bars, chat)));
}

/** The three readings that the tile has cells for, as readings.js has them. */
function rowsOf(data) {
  const [cpu, , memory, , disk] = readingsOf(data);
  return { cpu, memory, disk };
}

/** A bar that leaves its place empty in both charts. */
const emptyBar = () => ({ cpu: null, memory: null });

/** How much is in use, in percent, or null when that couldn't be read. */
const shareOf = ({ level, share }) => (level === "problem" || level === "pending" ? null : share);

/** Herdr has no name of its own for a warning. The colour of what needs you is the same orange. */
const inkOf = (t, level) => ({ ok: t.foreground, warning: t.blocked, critical: t.ansi1 })[level] ?? t.dim;

/** The tile, where `chat` is what ChatStarter's `here` gives. */
function tile(t, id, data, bars, chat) {
  const { cpu, memory, disk } = rowsOf(data);
  // A reading that couldn't be taken has no value, nor has any before the first read.
  const [use, mem, volume] = [data?.cpu?.value, data?.mem?.value, data?.disk?.value];
  const cores = data?.cores ?? null;
  const chartOf = (key) => chart(t, `${id}-${key}-chart`, bars.map((bar) => bar[key]), KEPT, HIGH);
  return v_flex().id(id).size_full().overflow_hidden().rounded(8).border_1().border_color(t.border).p(10).gap(6).bg(t.background).text_size(12).text_color(t.muted)
    .child(head(t, id, data, chat))
    .child(h_flex().id(`${id}-cells`).flex_1().min_h(0).items_stretch().gap(6)
      .child(cell(t, `${id}-cpu`, "CPU", cpu, use === undefined || cores === null ? "" : `${Math.round((use * cores) / 100)} of ${cores} cores`)
        .child(chartOf("cpu"))
        .child(under(t, "2 min ago", "now")))
      .child(cell(t, `${id}-memory`, "MEMORY", memory, mem === undefined ? "" : `${Math.round(mem.used / GB)}/${Math.round(mem.total / GB)} GB`)
        .child(chartOf("memory"))
        .child(under(t, mem?.pressure === undefined ? "" : `pressure ${mem.pressure}`, "now")))
      .child(cell(t, `${id}-disk`, "DISK", disk, volume === undefined ? "" : `${Math.round(volume.free / DISK_GB)} GB free`)
        .when(volume !== undefined, (el) => el
          .child(parts(t, `${id}-disk-bar`, disk))
          .child(line(10, t.muted).child(div().flex_1().min_w(0).truncate().child(`${Math.round((volume.total - volume.free) / DISK_GB)} GB used`))))));
}

/** What the Mac is, or in red why the last chat couldn't start, and at the right a light and the verdict on its readings in the colour of its level: the chat icon when it counts something, and otherwise the words of readings.js. The light is green when all is fine. */
function head(t, id, data, chat) {
  const rows = readingsOf(data);
  const { count, level, text } = verdictOf(rows, data?.update);
  const ink = level === "ok" ? t.dim : inkOf(t, level);
  const spec = [data?.model, data?.chip, data?.cores ? `${data.cores} cores` : ""].filter(Boolean).join(" · ");
  const says = chat.problem ?? spec;
  return h_flex().id(`${id}-head`).flex_none().h(16).gap(7).items_center()
    .child(svg("mods/hive/mini.svg").flex_none().size(15).text_color(t.foreground))
    .child(div().flex_none().font_semibold().text_color(t.foreground).child("This Mac"))
    .child(div().id(`${id}-spec`).flex_1().min_w(0).truncate().text_size(11)
      .when(chat.problem !== null, (el) => el.text_color(t.ansi1))
      .when(says !== "", (el) => el.tooltip(says).child(says.replaceAll("\n", " "))))
    .child(h_flex().flex_none().gap(5).items_center().text_size(11)
      .child(div().id(`${id}-light`).flex_none().size(7).rounded(3.5).bg(level === "ok" ? t.done : ink))
      .child(count === 0 ? div().id(`${id}-verdict`).text_color(ink).child(text) : chatIcon(t, `${id}-chat`, ink, `${text}: ${pastOf(rows, data.update)}`, chat, lookInto(data, spec))));
}

/** The icon that stands for a verdict that counts something, in its colour, `ink`. A click starts a chat in the Herdr space's folder with `first` as its first message. Pointed at, it says what is counted, `counted`, and what a click does. With no Herdr space here to show the chat in, it is dimmed, says why in place of that, and a click does nothing. A press on it is kept from what is around it. */
function chatIcon(t, id, ink, counted, { folder, away, change }, first) {
  const icon = div().id(id).flex_none()
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .child(svg("mods/hive/chat.svg").flex_none().size(13));
  if (folder === null) return icon.text_color(t.dim).tooltip(`${counted}. ${away ? ELSEWHERE : NO_SPACE}`);
  return icon.text_color(ink).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(`${counted}. Look into it in a chat`).on_click((_event, cx) => change(folder, cx, first));
}

/** A cell, with its name, its figure at the top right and its share. What is put in it after that is at its bottom. One that couldn't be read says why when it is hovered. */
function cell(t, id, name, { level, share, problem }, figure) {
  const isRead = shareOf({ level, share }) !== null;
  return v_flex().id(id).flex_1().min_w(0).min_h(0).overflow_hidden().p(6).rounded(7).border_1().border_color(t.border).bg(t.chrome)
    .when(problem !== null, (el) => el.tooltip(problem))
    // A cell is 114 wide inside. "10 of 12 cores" takes 84 of that and "100/128 GB" 60, which leaves some 5 beside CPU and MEMORY, with one gap.
    .child(h_flex().flex_none().h(14).gap(4).justify_between().items_center().text_size(10)
      .child(div().flex_none().child(name))
      .when(figure !== "", (el) => el.child(div().min_w(0).truncate().font_family(MONO).child(figure))))
    .child(div().id(`${id}-share`).flex_none().font_family(MONO).text_size(20).line_height(1).font_semibold().text_color(inkOf(t, level)).child(isRead ? `${Math.round(share)}%` : "–"))
    .child(div().flex_1());
}

/** The bars of a chart `high` pixels high, each in the colour of its own level, with the newest at the right and brighter. It always has all its places, `kept` of them, so that its left end is as long ago as the label under it says. The tile Fleet draws its own with it too. */
export function chart(t, id, shares, kept, high) {
  const places = [...Array(kept - shares.length).fill(null), ...shares];
  return h_flex().id(id).flex_none().h(high).gap(2).items_end().children(places.map((share, i) => {
    const place = div().flex_1();
    if (share === null) return place;
    const [level, isNewest] = [levelOf(share), i === kept - 1];
    return place.h(`${Math.round(share)}%`).min_h(1).rounded(1.5).bg(level === "ok" && !isNewest ? t.muted : inkOf(t, level)).opacity(isNewest ? 1 : PAST);
  }));
}

/** The disk's one bar, in two parts: what is used, and what is free. */
function parts(t, id, { share, level }) {
  const isFine = level === "ok";
  return h_flex().id(id).flex_none().h(10).gap(2)
    .child(div().h_full().w(`${share}%`).rounded(2).bg(isFine ? t.muted : inkOf(t, level)).opacity(isFine ? PAST : 1))
    .child(div().h_full().flex_1().rounded(2).bg(t.selected));
}

/** The line at the bottom of a cell, for what is said there. */
const line = (size, ink) => h_flex().flex_none().h(13).items_end().text_size(size).line_height(1.1).text_color(ink);

/** The line under a chart, also under those of the tile Fleet. */
export function under(t, left, right) {
  return line(9, t.dim)
    .child(div().flex_1().min_w(0).truncate().when(left !== "", (el) => el.child(left)))
    .child(div().flex_none().child(right));
}

// The Work block, at the bottom of the sidebar while the layout is Work, in
// place of the Tests, Services, Usage and Machines sections. It has one cell,
// for this Mac, at the bottom left: the same that the grid of Machines draws
// for it, with the space beside it empty. The block is as high as the cell,
// and Herdr is asked to resize it when the sidebar's width changes that.
//
// reading.ts reads this computer every two seconds, as the grid does. While
// Work is on, this also reads tests.ts, as the Tests section does in Vibe, so
// that the cell's light, the pixel hive and the Machines tab keep how the
// machines stand. In Vibe it reads nothing.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, window } from "herdr";
import { HERE, KEPT, NARROW_ROW, PAD, SIDE, cellSide, cellsOf } from "./cells.js";
import { ink, square } from "./grid.js";
import { isWork } from "./layout.js";
import { workingCount } from "./pieces.js";
import { seen, sent } from "./seen.js";
import { here, hereName, light, machines, readTests } from "./tests.js";

const READ_MS = 2000;

/** What `herdr-app check` draws: this Mac with no reading yet, one that is calm and idle, and one that runs high while it runs tests. */
const reading = (cpu, memory = 40, pressure = null) => ({ cpu, memory, pressure });
const CALM = [12, 18, 9, 30, 44, 38, 21, 15, 27, 33].map((cpu) => reading(cpu));
const HIGH = [20, 55, 74, 75, 80, 89, 90, 96, 100, 60].map((cpu) => reading(cpu, 92, "critical"));
const SAMPLES = [
  { row: null, history: [], now: null, problem: "macOS didn't say its memory pressure" },
  { row: { name: HERE, state: "idle", text: "idle", since: null }, history: CALM, now: CALM.at(-1) },
  { row: { name: "john-ms-m5m", state: "busy", text: "add-a-json-flag · build", since: -4, id: "LAB-718" }, history: HIGH, now: HIGH.at(-1) },
];

/** How high the block is for this width: the line above it, its padding and one cell. Null while the width isn't known. */
export function workHeight(width, narrow) {
  if (!Number.isFinite(width)) return null;
  return narrow ? 2 * PAD + NARROW_ROW : 1 + 2 * PAD + cellSide(width);
}

export class WorkSection {
  /** This computer's readings, and the last one, or null when it couldn't be read. */
  history = [];
  now = null;
  problem = null;
  busy = false;
  testsBusy = false;
  height = null; // What the layout was last asked for, so that the first draw always asks.

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    this.read(cx);
  }

  read(cx) {
    if (!isWork() || window()?.visible === false) return;
    this.readTests(cx);
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/reading.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        this.now = JSON.parse(stdout);
        this.history = [...this.history, this.now].slice(-KEPT);
        this.problem = null;
      } catch (error) {
        this.now = null; // An old figure would pass for the one now.
        this.problem = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  /** What the Tests section reads in Vibe. The cell shows what it shares. */
  readTests(cx) {
    if (this.testsBusy) return;
    this.testsBusy = true;
    cx.spawn(async (cx) => {
      await readTests();
      this.testsBusy = false;
      cx.notify();
    });
  }

  draw(t, narrow, width) {
    const agents = workingCount(seen().cards ?? [], new Set(Object.keys(sent())));
    const name = hereName() ?? HERE;
    // As the grid has it: this computer as it last stood while the dispatcher can't say.
    const row = machines()[0] ?? (here() === null ? null : { ...here(), name });
    const cell = cellOf(row, { history: this.history, now: this.now }, agents, this.problem, name);
    this.fit(workHeight(width, narrow));
    return block(t, narrow, cell, width);
  }

  fit(height) {
    if (height === null || height === this.height) return;
    this.height = height;
    if (!checking()) run("layout.resize", { id: "hive-work", px: height });
  }
}

/** The cell that the grid draws first, which is this computer's. */
function cellOf(row, gauge, agents, problem, name) {
  const rows = row === null ? [] : [row];
  return cellsOf(rows, { [row?.name ?? name]: gauge }, agents, problem, Date.now(), name)[0];
}

export function samples(t) {
  const sample = ({ row, history, now, problem = null }, narrow, id) => {
    const at = row === null ? null : { ...row, since: row.since === null ? null : Date.now() + row.since * 60_000 };
    const width = narrow ? 44 : 320;
    const cell = cellOf(at, { history, now }, at?.state === "busy" ? 1 : 0, problem, row?.name ?? HERE);
    return div().id(`work-sample-${id}`).w(width).h(workHeight(width, narrow)).flex_none().child(block(t, narrow, cell, width));
  };
  return [...SAMPLES.map((each, i) => sample(each, false, i)), sample(SAMPLES.at(-1), true, "narrow")];
}

function block(t, narrow, cell, width) {
  const box = v_flex().id("work").size_full().overflow_hidden().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) {
    return box.items_center().py(PAD).child(h_flex().id("machine-0").flex_none().h(NARROW_ROW).gap(4).items_center().tooltip(`${cell.name}: ${cell.tip}`)
      .child(light(t, { state: cell.light }))
      .child(div().text_color(ink(t, cell.cpuLevel)).child(cell.cpu)));
  }
  return box.px(SIDE).py(PAD).child(h_flex().flex_none().child(square(t, cell, 0, cellSide(width))));
}

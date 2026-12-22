// The Rented tab, over the side that your terminals are on: at its top the level at
// which the dispatcher rents machines by itself, in the words of hive rent level,
// and then one line with how many rented machines are up, what they cost together
// for an hour, and what all rented machines cost today and in the last 7 days.
// Below it is a card for each one that is up, with what it is doing, its price,
// since when it is up and what it has cost since then. The cards are made of the
// pieces of the Machines tab's, which machines.js draws, and readings.js has the
// words for what a machine is doing.
//
// rented.ts reads that from the dispatcher, and the level from its file, and asks
// AWS where the dispatcher can't say, as the tab is opened and every 15
// seconds while it shows. It isn't in what the Tests section shares, since the
// costs go up all the time, and each change there has all of Herdr drawn again.
// It only shows: nothing in it can be clicked.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { about, box, head, rowsOf } from "./machines.js";
import { otherMac } from "./readings.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 15_000;
/** How long rented.ts gets, in milliseconds. It gives the dispatcher 5 seconds and then AWS 30, and then has to say so. Herdr's own limit would end it at 30. */
const TAKES_MS = 40_000;
const MINUTE = 60_000;
const CANT_SAY = "The dispatcher doesn't say what rented machines cost. Start it, or start it again.";
const NONE_UP = "No rented machine is up.";

const COST = { today: 4.2, week: 11.05 };
/** The moment at which the samples are drawn. */
const SAMPLED = 130 * MINUTE;
const SINCE = SAMPLED - 9 * MINUTE;
/** A machine in each state. */
const SEVERAL = [
  { name: "mini-1", state: "idle", text: "idle", more: null, since: SINCE, rented: { price: 0.357, since: 0, cost: 0.77 } },
  { name: "mini-2", state: "off", text: "off", more: "switched off for test runs", since: SINCE, rented: { price: 2, since: SAMPLED - 10 * MINUTE, cost: 0.33 } },
  { name: "mini-3", state: "unreachable", text: "unreachable", more: "can't run the tests: just isn't installed", since: SINCE, rented: { price: 0.0125, since: SAMPLED - 3005 * MINUTE, cost: 0.63 } },
  { name: "you@mini-4", state: "busy", text: "add-a-json-flag · build", more: "add-a-json-flag · build, in /code/add-a-json-flag", since: SINCE, rented: { price: 0.357, since: 0, cost: 0.77 } },
];
/** The level in the words of hive rent level: at off with no dispatcher, set for a while, and with a reason from AWS. */
const LEVEL_OFF = { level: "off", text: "The level is off: the dispatcher rents no machines, and gives each one that is rented back as soon as it has no run.\nNo machine is rented.\nNo dispatcher is running, so this counts once one runs." };
const LEVEL_FOR_A_WHILE = { level: "low", text: "The level is low until 22 Dec 16:02, and then off: the dispatcher rents a machine for each run that waits, 5 at most, and gives each back after 3 minutes with no run.\n1 machine is rented." };
const LEVEL_NO_AWS = { level: "low", text: "The level is low: the dispatcher rents a machine for each run that waits, 5 at most, and gives each back after 3 minutes with no run.\nHow many machines are rented can't be told.\nhive can't reach AWS with this computer's sign-in: Unable to locate credentials. Sign in, such as with aws sso login or aws configure, and run this again." };
/** What `herdr-app check` draws, so that a mistake in any of the states fails it, each with its width and height: before the first read, with several machines up, with one, with none, and a dispatcher that doesn't say, without a reason and with one. Then with the level: at off, set for a while, also in a narrow tab, and with a reason from AWS. */
const SAMPLES = [
  [null, 1000, 80],
  [{ machines: SEVERAL, cost: COST }, 1000, 440],
  [{ machines: SEVERAL.slice(-1), cost: COST }, 420, 260],
  [{ machines: [], cost: COST }, 1000, 80],
  [{ machines: [], cost: null }, 1000, 80],
  [{ problem: "The dispatcher gave no answer in 5 seconds." }, 1000, 80],
  [{ level: LEVEL_OFF, machines: [], cost: null }, 1000, 180],
  [{ level: LEVEL_FOR_A_WHILE, machines: SEVERAL.slice(-1), cost: COST }, 1000, 340],
  [{ level: LEVEL_FOR_A_WHILE, machines: SEVERAL.slice(-1), cost: COST }, 420, 420],
  [{ level: LEVEL_NO_AWS, machines: [], cost: COST }, 1000, 220],
];

/** What rented.ts says, or `{ problem }` when that couldn't be read. Old figures would pass for those now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/rented.ts`], { timeout: TAKES_MS });
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class RentedView {
  /** What rented.ts last said, and null before it has. */
  data = null;
  busy = false;
  /** Whether the tab showed when last looked. */
  open = false;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      this.open = shown() === "rented";
      this.read(cx);
    });
  }

  read(cx) {
    if (this.busy || !this.open || window()?.visible === false) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      const before = JSON.stringify(this.data);
      this.data = await take();
      this.busy = false;
      if (JSON.stringify(this.data) !== before) cx.notify(); // A redraw draws the whole window again.
    });
  }

  draw(t, _narrow, width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === "rented"; // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "rented", this.data, width, Date.now());
  }
}

export function samples(t) {
  return SAMPLES.map(([data, width, height], i) => div().id(`rented-sample-${i}`).h(height).flex_none().child(page(t, `rented-sample-${i}-view`, data, width, SAMPLED)));
}

/** `data` is what `take` gives, or null before the first read. It has no level when rented.ts couldn't be run. */
function page(t, id, data, width, now) {
  const line = (text) => div().id(`${id}-line`).child(text);
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(12).text_color(t.muted)
    .children(data?.level === undefined ? [] : [div().id(`${id}-level`).child(data.level.text)]) // It has several lines, and wraps.
    .children(data === null ? [line("Looking…")]
      : data.problem !== undefined ? [line(CANT_SAY).tooltip(data.problem)]
      : data.cost === null ? [line(CANT_SAY)]
      : [line(totals(data)), ...(data.machines.length === 0 ? [div().child(NONE_UP)] : rowsOf(data.machines, width, (machine) => card(t, `${id}-${machine.name}`, machine, now)))]);
}

/** One rented machine, as rented.ts has it: its light, its name and what it is doing, as the Machines tab has them, and under a line its price, since when it is up and its cost since then, which is the least it could be. */
function card(t, id, machine, now) {
  const { price, since, cost } = machine.rented;
  const stands = otherMac(machine, undefined, now); // The tab asks no machine for its readings.
  const figure = (which, text) => div().id(`${id}-${which}`).truncate().child(text);
  return box(t, id)
    .child(head(t, id, stands))
    .child(about(t, id, stands))
    .child(v_flex().gap(6).pt(10).border_t(1).border_color(t.border)
      .child(figure("price", `$${price} an hour`))
      .child(figure("since", `since ${new Date(since).toTimeString().slice(0, 5)}, ${lasted(now - since)}`))
      .child(figure("cost", `at least ${dollars(cost)}`).text_color(t.foreground)));
}

/** 10 min, 2 h 10 min, 50 h 5 min. The dispatcher's clock is this computer's, but one that was set back gives 0 min. */
function lasted(ms) {
  const minutes = Math.max(0, Math.floor(ms / MINUTE));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** How many rented machines are up, what they cost together for an hour, and what all cost today and in the last 7 days, which is the least it could be. */
function totals({ machines, cost }) {
  const hour = machines.reduce((sum, { rented }) => sum + rented.price, 0);
  return `${machines.length} up · ${dollars(hour)} an hour · today at least ${dollars(cost.today)} · 7 days at least ${dollars(cost.week)}`;
}

const dollars = (amount) => `$${amount.toFixed(2)}`;

// The Rented tab, over the side that your terminals are on: one line with how many
// rented machines are up, what they cost together for an hour, and what all rented
// machines cost today and in the last 7 days.
//
// rented.ts reads that from the dispatcher, as the tab is opened and every 15
// seconds while it shows. It isn't in what the Tests section shares, since the
// costs go up all the time, and each change there has all of Herdr drawn again.
// It only shows: nothing in it can be clicked.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";

const READ_MS = 15_000;
const CANT_SAY = "The dispatcher doesn't say what rented machines cost. Start it, or start it again.";
const NONE_UP = "No rented machine is up.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, with machines up, with none, and a dispatcher that doesn't say, without a reason and with one. */
const COST = { today: 4.2, week: 11.05 };
const SAMPLES = [
  null,
  { machines: [{ name: "mini-1", price: 0.357, since: 0, cost: 0.77 }, { name: "mini-2", price: 0.357, since: 0, cost: 3.43 }], cost: COST },
  { machines: [], cost: COST },
  { machines: [], cost: null },
  { problem: "The dispatcher gave no answer in 5 seconds." },
];

/** What rented.ts says, or `{ problem }` when that couldn't be read. Old figures would pass for those now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/rented.ts`]);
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

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.open = shown() === "rented"; // It is also drawn while it doesn't show.
    if (this.open && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "rented", this.data);
  }
}

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`rented-sample-${i}`).h(80).flex_none().child(page(t, `rented-sample-${i}-view`, data)));
}

/** `data` is what `take` gives, or null before the first read. */
function page(t, id, data) {
  const line = (text) => div().id(`${id}-line`).child(text);
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(12).text_color(t.muted)
    .children(data === null ? [line("Looking…")]
      : data.problem !== undefined ? [line(CANT_SAY).tooltip(data.problem)]
      : data.cost === null ? [line(CANT_SAY)]
      : [line(totals(data)), ...(data.machines.length === 0 ? [div().child(NONE_UP)] : [])]);
}

/** How many rented machines are up, what they cost together for an hour, and what all cost today and in the last 7 days, which is the least it could be. */
function totals({ machines, cost }) {
  const hour = machines.reduce((sum, { price }) => sum + price, 0);
  return `${machines.length} up · ${dollars(hour)} an hour · today at least ${dollars(cost.today)} · 7 days at least ${dollars(cost.week)}`;
}

const dollars = (amount) => `$${amount.toFixed(2)}`;

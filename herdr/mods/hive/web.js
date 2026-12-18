// The Web tab, over the side that your terminals are on: whether hive web runs on
// this computer and answers. When it does, the tab has its address, and opens the
// page in the browser. When it doesn't, the tab has the command that starts it.
// There is one for the computer, so this is the same in every space.
//
// web.ts finds hive web and asks it, every few seconds while the tab shows. This
// only draws what that says, and forgets it once the tab doesn't show, so that an
// old state never passes for the one now.
import { div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { small } from "./switch.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";

/** As often as the page itself reads. */
const READ_MS = 5000;
/** How long web.ts can take, which is longer than it gives hive web to answer. */
const TAKES_MS = 20_000;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SAMPLES = [
  { state: "on", port: 4484 },
  { state: "off" },
  { state: "silent", port: 4484, pid: 7, why: "it gave no answer in 15 seconds" },
  { problem: "node ended with 1" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`web-sample-${i}`).h(160).flex_none().child(page(t, `web-sample-${i}-view`, data)));
}

/** What web.ts says, or `{ problem }` when it couldn't tell, which is not to pass for a hive web that is off. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/web.ts`], { timeout: TAKES_MS });
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class WebView {
  /** What web.ts last said since the tab was opened, and null before it has. */
  data = null;
  /** Whether the tab showed when last looked, in a window that can be seen. */
  open = false;
  /** How often the tab was closed, and what that was when the read that goes on began, or null when none does. A read from before a close counts for nothing. */
  closes = 0;
  reading = null;
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => {
      const { data } = this;
      this.look();
      if (data !== null && this.data === null) cx.notify();
      this.read(cx);
    });
  }

  /** Sees whether the tab shows, and forgets what was read when it no longer does. */
  look() {
    const { open } = this;
    this.open = shown() === "web" && window()?.visible !== false;
    if (!open || this.open) return;
    this.closes += 1;
    this.data = null;
  }

  read(cx) {
    const { closes } = this;
    if (!this.open || this.reading === closes) return;
    this.reading = closes;
    cx.spawn(async (cx) => {
      const data = await take();
      if (this.closes !== closes) return;
      this.reading = null;
      if (JSON.stringify(data) === JSON.stringify(this.data)) return; // A redraw draws the whole window again.
      this.data = data;
      cx.notify();
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over, open } = this;
    this.over = now;
    this.look(); // It is also drawn while it doesn't show.
    if (shown() === "web" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    else if (!open || over.asked !== asked) this.read(cx);
    return page(t, "web", this.data);
  }
}

function page(t, id, data) {
  return v_flex().id(id).size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.muted)
    .children(partsOf(t, id, data));
}

/** What the tab says, from the top down. */
function partsOf(t, id, data) {
  if (data === null) return [div().child("Looking…")];
  if (data.problem !== undefined) return [div().text_color(t.ansi1).child(`Couldn't tell whether hive web runs: ${data.problem}`)];
  if (data.state === "on") {
    const address = `http://127.0.0.1:${data.port}`;
    return [h_flex().flex_none().w_full().gap(8).items_center()
      .child(div().flex_none().size(8).rounded_full().bg(t.ansi2))
      .child(div().flex_1().min_w(0).truncate().font_family("JetBrains Mono").text_color(t.foreground).child(address))
      .child(small(t, `${id}-open`, "Open in browser", "Open the page in the browser", (_event, cx) => cx.open_url(address)))];
  }
  if (data.state === "off") {
    return [
      div().text_color(t.foreground).child("hive web doesn't run on this computer, so the page for your phone isn't up."),
      div().child("To start it, run this in a terminal, in a checkout of the repo to show:"),
      commands(id, "hive web"),
    ];
  }
  return [
    div().text_color(t.ansi1).child(`hive web runs on port ${data.port}, but doesn't answer: ${data.why}`),
    div().child("To start it again, run this in a terminal, in a checkout of the repo to show. One that starts at login needs only the first line, and is back about 10 seconds after it."),
    commands(id, `kill -9 ${data.pid}`, "hive web"), // One that hangs doesn't hear Ctrl-C, and launchd leaves one off that ended by itself.
  ];
}

/** Commands to select and copy, a line for each. */
function commands(id, ...lines) {
  return div().w_full().child(TextView.markdown(`${id}-commands`, `\`\`\`sh\n${lines.join("\n")}\n\`\`\``).raw_html(false).selectable(true));
}

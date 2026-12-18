// The Web tab, over the side that your terminals are on: what hive web's page
// shows, in a phone, while hive web runs on this computer and answers. Above the
// phone is its address, which opens the page in the browser. When it doesn't
// answer, the tab has the command that starts it in place of the phone. There is
// one for the computer, so this is the same in every space.
//
// web.ts finds hive web and asks it, every few seconds while the tab shows. This
// only draws what that says, and the words of the phone and their order are those
// of src/shows.ts, as on the page. It forgets what it was told once the tab doesn't
// show, and once that is old, so that an old state never passes for the one now.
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
/** From how old what the phone shows is forgotten, which is when the page says that its figures are old. A read that hangs, or a Mac that sleeps, can leave it that old. */
const OLD_MS = 20_000;

/** The theme's colour for each way to stand, which the page has in its dark colours too. Another one, such as of a later hive, shows as plain text. */
const COLORS = new Map([["on", "accent"], ["quiet", "muted"], ["needs", "blocked"], ["stuck", "ansi1"]]);

/** The phone, in pixels: how wide its screen is, how high it is at most, and how wide the frame around it is. */
const SCREEN = 390;
const TALLEST = 844;
const FRAME = 10;

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const SAMPLES = [
  { state: "on", port: 4484, at: 0, page: { note: "Last read at 14:05:10", sections: [
    { heading: "Dispatcher", rows: [{ box: false, lines: [[{ text: "On for 4m", stands: "on" }]] }] },
    { heading: "api", folder: "/code/api", rows: [
      { box: false, lines: [[{ text: "Watch off", stands: "stuck" }]] },
      { box: true, lines: [[{ text: "Asking", title: true, stands: "needs" }, { text: "LAB-12 · 4m", stands: "quiet" }], [{ text: "Add a JSON flag", title: true }], [{ text: "plan asks: Which one?", stands: "quiet" }]], link: "https://linear.app/acme/issue/LAB-12" },
    ] },
  ] } },
  { state: "older", port: 4484 },
  { state: "off" },
  { state: "silent", port: 4484, pid: 7, why: "it gave no answer in 15 seconds" },
  { problem: "node ended with 1" },
];

export function samples(t) {
  return SAMPLES.map((data, i) => div().id(`web-sample-${i}`).h(data.state === "on" ? 600 : 160).flex_none().child(page(t, `web-sample-${i}-view`, data)));
}

/** Whether what web.ts said is too old to pass for how it stands now. Only what the phone shows says when that was. */
const isOld = (data) => data?.state === "on" && Date.now() - data.at > OLD_MS;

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
  /** What web.ts last said since the tab was opened, and null before it has and once that is old. */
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

  /** Sees whether the tab shows, and forgets what was read when it no longer does, or when that is old. */
  look() {
    const { open } = this;
    if (isOld(this.data)) this.data = null;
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
      const said = await take();
      if (this.closes !== closes) return;
      this.reading = null;
      const data = isOld(said) ? null : said;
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
  const box = v_flex().id(id).size_full().bg(t.background).p(16).gap(12).text_size(13).text_color(t.muted);
  // With the phone, only its screen scrolls, so that the address stays above it.
  return data?.state === "on" ? box.child(address(t, id, data)).child(phone(t, id, data.page)) : box.overflow_y_scrollbar().children(partsOf(t, id, data));
}

/** Where the page is, with what opens it. */
function address(t, id, { port }) {
  const url = `http://127.0.0.1:${port}`;
  return h_flex().flex_none().w_full().gap(8).items_center()
    .child(div().flex_none().size(8).rounded_full().bg(t.ansi2))
    .child(div().flex_1().min_w(0).truncate().font_family("JetBrains Mono").text_color(t.foreground).child(url))
    .child(small(t, `${id}-open`, "Open in browser", "Open the page in the browser", (_event, cx) => cx.open_url(url)));
}

/** The phone, with all that the page shows on its screen. It is as high as there is room for, and a tab that is narrower scrolls sideways. The sizes and the gaps are those of page.html. */
function phone(t, id, { note, sections }) {
  const width = SCREEN + 2 * FRAME + 2; // 2 for the border.
  return div().id(`${id}-phone`).w_full().flex_1().min_h(0).overflow_x_scroll()
    .child(h_flex().w_full().min_w(width).h_full().items_start().justify_center()
      .child(div().flex_none().w(width).h_full().max_h(TALLEST).p(FRAME).rounded(44).border_1().border_color(t.input).bg(t.raised)
        .child(div().size_full().overflow_hidden().rounded(34).bg(t.background)
          .child(v_flex().id(`${id}-screen`).size_full().overflow_y_scrollbar().px(16).py(24).text_size(16).line_height(1.4).text_color(t.foreground)
            .child(div().flex_none().w_full().text_size(24).font_semibold().child("hive")) // The page has this one in page.html.
            .child(div().flex_none().w_full().text_size(14).text_color(t.muted).child(note))
            .children(sections.map((section, i) => sectionOf(t, `${id}-section-${i}`, section)))))));
}

function sectionOf(t, id, { heading, folder, rows }) {
  return v_flex().flex_none().w_full().mt(24)
    .child(div().w_full().text_size(18).font_semibold().child(heading))
    .when(folder !== undefined, (el) => el.child(div().w_full().text_size(12).text_color(t.muted).child(folder)))
    .children(rows.map(({ box, lines, link }, i) => v_flex().flex_none().w_full()
      .when(box, (el) => el.mt(10).p(12).rounded(10).border_1().border_color(t.border).bg(t.chrome))
      // As a tap on the page opens it, in a tab of the browser's own.
      .when(typeof link === "string", (el) => el.id(`${id}-row-${i}`).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => cx.open_url(link)))
      .children(lines.map((parts) => lineOf(t, parts)))));
}

/** A line of the phone. A second part is at its right end. */
function lineOf(t, parts) {
  const [first, ...others] = parts.map(({ text, title, stands }) => div().min_w(0)
    .when(title === true, (el) => el.font_semibold())
    .when(COLORS.has(stands), (el) => el.text_color(t[COLORS.get(stands)]))
    .child(text));
  return others.length === 0 ? first.w_full() : h_flex().w_full().gap(12).items_start().justify_between().child(first).children(others);
}

/** What the tab says with no phone to show, from the top down. */
function partsOf(t, id, data) {
  if (data === null) return [div().child("Looking…")];
  if (data.problem !== undefined) return [div().text_color(t.ansi1).child(`Couldn't tell whether hive web runs: ${data.problem}`)];
  if (data.state === "older") {
    return [address(t, id, data), div().child("This hive web is of an older hive, so it can't say what its page shows. It starts again by itself once you update the checkout of hive that it runs from.")];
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

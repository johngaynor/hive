// The Web view, which the globe at the end of the row of tabs shows, over the side
// that your terminals are on: whether hive web runs on
// this computer, and since when, with Start or Stop for it, as the rows of the
// Services tab have, and watching.js has its words and when each can be
// pressed. Under that is what hive web's page shows, in a phone, while it
// answers. Above the phone is its address, which opens the page in the browser.
// When it doesn't answer, the view has the commands that end it in place of the
// phone. There is one for the computer, so this is the same in every space.
//
// web.ts finds hive web and asks it, every few seconds while the view shows. This
// only draws what that says, and the words of the phone and their order are those
// of src/shows.ts, as on the page. It forgets what it was told once the view doesn't
// show, and once that is old, so that an old state never passes for the one now.
import { div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, spaces, window } from "herdr";
import { presses, seen } from "./seen.js";
import { noteStart, small, stopNoted } from "./switch.js";
import { closedHere } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { statusRow } from "./services-tab.js";
import { STARTS_MS, STOPS_MS, keyOf, webLine } from "./watching.js";

const WORDS = { title: "Web", tips: { Start: "Run hive web in a tab of its own", Stop: "Interrupt it, as Ctrl-C does" } };
/** Why Start can't be pressed in a space with no repo, or one on another computer, since hive web shows the cards of the repo that it starts in. */
export const CANT = "Open a terminal in a repo on this computer to start it with that repo's cards.";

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
/** What is free at each side of its screen, the gap between two cells of a grid, and how wide a cell is, two to a row. */
const SIDE = 16;
const GAP = 10;
const CELL = (SCREEN - 2 * SIDE - GAP) / 2;
/** How high a cell's chart is, how wide a bar of it, with a gap of 1 between two, and how many fit in a cell, without its padding and border. All as in page.html. */
const CHART = 40;
const BAR = 3;
const BARS_FIT = Math.floor((CELL - 2 * 12 - 2 + 1) / (BAR + 1));

/** What `herdr-app check` draws, so that a mistake in any of the states fails it: each is what web.ts said, what was pressed and whether Start can't be pressed here. */
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
const START = ["node", "/code/hive/src/cli.ts", "web"];
const RUNS = { port: 4484, pid: 7, since: new Date(2026, 0, 5, 14, 2).getTime(), start: START };
const NONE = { starts: {}, stops: {} };
/** A cell's bars for these shares, in the colours that shows.ts gives them, or all in `stands`. */
const bars = (shares, stands) => shares.map((share) => {
  const own = stands ?? (share >= 90 ? "stuck" : share >= 75 ? "needs" : undefined);
  return own === undefined ? { share } : { share, stands: own };
});
const SAMPLES = [
  [{ state: "on", ...RUNS, at: NOW, page: { note: "Last read at 14:05:10", sections: [
    { heading: "Dispatcher", rows: [{ box: false, lines: [[{ text: "On for 4m", stands: "on" }]] }] },
    { heading: "Machines", cells: [
      { name: { text: "this Mac", title: true }, processors: { text: "–", title: true, stands: "quiet", label: "Processors unknown" }, bars: bars([12, 18, 9, 30]), memory: { text: "–", stands: "quiet", label: "Memory unknown", share: 0 } },
      { name: { text: "mini-1", title: true }, processors: { text: "12%", title: true, label: "Processors 12%" }, bars: bars([12, 18, 9, 30, 44, 38, 21, 15, 27, 12]), memory: { text: "40%", label: "Memory 40%", share: 40.2 } },
      { name: { text: "a-mini-with-a-very-long-name", title: true }, processors: { text: "100%", title: true, stands: "stuck", label: "Processors 100%" }, bars: bars(Array.from({ length: 50 }, (_, i) => (i * 7) % 101)), memory: { text: "80%", stands: "needs", label: "Memory 80%, pressure warning", share: 80 } },
      { name: { text: "mini-3", title: true, stands: "quiet" }, processors: { text: "–", title: true, stands: "quiet", label: "Processors unknown" }, bars: [], memory: { text: "Unreachable", stands: "stuck" } },
      { name: { text: "mini-5", title: true, stands: "quiet" }, processors: { text: "–", title: true, stands: "quiet", label: "Processors unknown" }, bars: bars([30, 80, 95], "quiet"), memory: { text: "75%", stands: "quiet", label: "Memory 75% when last read", share: 75 }, note: { text: "Unreachable", stands: "stuck" } },
      { name: { text: "mini-4", title: true }, processors: { text: "0%", title: true, label: "Processors 0%" }, bars: bars([0]), memory: { text: "100%", stands: "stuck", label: "Memory 100%", share: 100 } },
    ], rows: [{ box: false, lines: [[{ text: "This computer can't be read: macOS didn't say its memory pressure", stands: "stuck" }]] }] },
    { heading: "api", folder: "/code/api", rows: [
      { box: false, lines: [[{ text: "Watch off", stands: "stuck" }]] },
      { box: true, lines: [[{ text: "Asking", title: true, stands: "needs" }, { text: "LAB-12 · 4m", stands: "quiet" }], [{ text: "Add a JSON flag", title: true }], [{ text: "plan asks: Which one?", stands: "quiet" }]], link: "https://linear.app/acme/issue/LAB-12" },
    ] },
  ] } }, NONE],
  [{ state: "older", ...RUNS }, { starts: {}, stops: { [keyOf(RUNS)]: { at: NOW } } }],
  [{ state: "off", start: START }, NONE],
  [{ state: "off", start: START }, { starts: { web: NOW }, stops: {} }],
  [{ state: "off", start: START }, NONE, CANT],
  [{ state: "silent", ...RUNS, why: "it gave no answer in 15 seconds" }, NONE],
  [{ problem: "node ended with 1" }, NONE],
];

export function samples(t) {
  return SAMPLES.map(([data, pressed, cant], i) => div().id(`web-sample-${i}`).h(data.state === "on" ? 600 : 160).flex_none()
    .child(page(t, `web-sample-${i}-view`, data, webLine(data, pressed, NOW, { cant }))));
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
    return page(t, "web", this.data, this.line(), (cx) => this.press(cx));
  }

  line() {
    const space = spaces().find((space) => space.active);
    const cant = !seen().repo || space?.machine ? CANT : undefined; // hive web would run on the other computer.
    return webLine(this.data, presses(), Date.now(), { cant });
  }

  /** Starts hive web in the repo you are in, or stops the one that runs, unless that was pressed a moment ago, since a click can come before the button is drawn as dimmed. */
  press(cx) {
    const { button, can } = this.line();
    if (!can) return;
    const { data } = this;
    if (button === "Start") {
      run("tab.new", { name: "hive web", space: spaces().find((space) => space.active)?.id, folder: seen().repo, argv: data.start, focus: false });
      noteStart("web");
    } else cx.spawn(async (cx) => {
      await stopNoted("web", { pid: data.pid, since: data.since }); // Why it couldn't is among the presses.
      cx.notify();
    });
    cx.notify();
    cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
  }
}

function page(t, id, data, line, click) {
  const box = v_flex().id(id).size_full().bg(t.background).p(16).gap(12).text_size(13).text_color(t.muted)
    .child(statusRow(t, id, WORDS, line, click));
  // With the phone, only its screen scrolls, so that the row and the address stay above it.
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
          .child(v_flex().id(`${id}-screen`).size_full().overflow_y_scrollbar().px(SIDE).py(24).text_size(16).line_height(1.4).text_color(t.foreground)
            .child(div().flex_none().w_full().text_size(24).font_semibold().child("hive")) // The page has this one in page.html.
            .child(div().flex_none().w_full().text_size(14).text_color(t.muted).child(note))
            .children(sections.map((section, i) => sectionOf(t, `${id}-section-${i}`, section)))))));
}

function sectionOf(t, id, { heading, folder, cells = [], rows }) {
  const pairs = Array.from({ length: Math.ceil(cells.length / 2) }, (_, row) => cells.slice(2 * row, 2 * row + 2));
  return v_flex().flex_none().w_full().mt(24)
    .child(div().w_full().text_size(18).font_semibold().child(heading))
    .when(folder !== undefined, (el) => el.child(div().w_full().text_size(12).text_color(t.muted).child(folder)))
    .when(pairs.length > 0, (el) => el.child(v_flex().flex_none().mt(GAP).mb(rows.length > 0 ? GAP : 0).gap(GAP).children(pairs.map((pair) => h_flex().flex_none().gap(GAP).items_stretch().children(pair.map((cell) => cellOf(t, cell)))))))
    .children(rows.map(({ box, lines, link }, i) => v_flex().flex_none().w_full()
      .when(box, (el) => el.mt(10).p(12).rounded(10).border_1().border_color(t.border).bg(t.chrome))
      // As a tap on the page opens it, in a tab of the browser's own.
      .when(typeof link === "string", (el) => el.id(`${id}-row-${i}`).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => cx.open_url(link)))
      .children(lines.map((parts) => lineOf(t, parts)))));
}

/** A machine of the grid: its name and how busy its processors are, under that a chart of how busy they were, and then a meter for its memory, or the words in its place, and a note, if any. */
function cellOf(t, { name, processors, bars = [], memory, note }) {
  return v_flex().flex_none().w(CELL).p(12).gap(6).overflow_hidden().rounded(10).border_1().border_color(t.border).bg(t.chrome)
    .child(h_flex().w_full().gap(12).items_center().child(partOf(t, name).flex_1().truncate()).child(partOf(t, processors).flex_none()))
    // The newest bar is the last, so only as many as fit are drawn, as the page cuts off the others at the left.
    .child(h_flex().flex_none().w_full().h(CHART).overflow_hidden().items_end().justify_end().gap(1).rounded(4).bg(t.border)
      .children(bars.slice(-BARS_FIT).map(({ share, stands }) => div().flex_none().w(BAR).h(`${share}%`).bg(t[COLORS.get(stands) ?? "accent"]))))
    .child(h_flex().w_full().gap(8).items_center().text_size(14)
      .when(memory.share !== undefined, (el) => el.child(div().flex_1().h(6).rounded(3).overflow_hidden().bg(t.border)
        .child(div().h_full().w(`${memory.share}%`).rounded(3).bg(t[COLORS.get(memory.stands) ?? "accent"]))))
      .child(partOf(t, memory).flex_none()))
    .when(note !== undefined, (el) => el.child(partOf(t, note ?? { text: "" }).w_full().text_size(14)));
}

/** Words of the phone, which can be as narrow as there is room for. */
function partOf(t, { text, title, stands }) {
  return div().min_w(0)
    .when(title === true, (el) => el.font_semibold())
    .when(COLORS.has(stands), (el) => el.text_color(t[COLORS.get(stands)]))
    .child(text);
}

/** A line of the phone. A second part is at its right end. */
function lineOf(t, parts) {
  const [first, ...others] = parts.map((part) => partOf(t, part));
  return others.length === 0 ? first.w_full() : h_flex().w_full().gap(12).items_start().justify_between().child(first).children(others);
}

/** What the tab says under its status row with no phone to show, from the top down. The row says it all before the first read, when it can't be read, and while none runs. */
function partsOf(t, id, data) {
  if (data === null || data.problem !== undefined || data.state === "off") return [];
  if (data.state === "older") {
    return [address(t, id, data), div().child("This hive web is of an older hive, so it can't say what its page shows. It starts again by itself once you update the checkout of hive that it runs from.")];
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

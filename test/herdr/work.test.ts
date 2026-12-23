import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

const says = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const READING = says({ cpu: 63, memory: 81, pressure: "warning" });
const WIFI = says({ rate: 866, signal: -52, noise: -94 });
const ETHERNET = says({ ethernet: 2500 });
/** A latency as wifi.ts says it: the average round-trip in ms and the share lost. */
const ping = (ms: number | null, lost = 0) => ({ ms, lost: ms === null ? 100 : lost });
/** What wifi.ts --latency answers: the latency to the internet, and to the router, 3 ms unless said, or null with no gateway. */
const LATENCY = (ms: number | null, lost = 0, router: object | null = ping(3)) => says({ router, internet: ping(ms, lost) });
/** The texts of the cell's latencies, under the rate. */
const PINGS = (internet: string, router = "3 ms") => ["Router", router, "·", "Internet", internet];
const UNPINGED = PINGS("–", "–");
/** The cell's signal line on Wi-Fi, with the noise. */
const SIGNAL = "-52 dBm · noise -94 dBm";
/** What each read of a round answers, in the order the Work block asks them: tests.ts, this computer, its Wi-Fi and the latency. */
const ROUND = [says({ dispatcher: false, waiting: 0, rows: [] }), READING, WIFI, LATENCY(18)];

/** What Herdr is asked to do for each choice: the Vibe blocks, with the chat in the middle and Agents in the side, hidden or shown, and the Work block the other way round. Work then shows the terminals, and Vibe leaves the view that shows as it is. */
const RUNS = (choice: "vibe" | "work") => {
  const [vibe, work] = choice === "work" ? ["layout.hide", "layout.show"] : ["layout.show", "layout.hide"];
  const terminals = choice === "work" ? [["layout.select", { stack: "right-body", child: "work" }]] : [];
  return [...["hive-tests", "hive-services", "hive-limits", "middle", "side"].map((id) => [vibe, { id }]), [work, { id: "hive-work" }], ...terminals];
};
/** What Herdr is asked to do in hive-v2: show Vibe's sidebar, hide the middle, the side and the Work block, and show the terminals. */
const V2_RUNS = [...RUNS("vibe").slice(0, 3), ["layout.hide", { id: "middle" }], ["layout.hide", { id: "side" }], ["layout.hide", { id: "hive-work" }], ["layout.select", { stack: "right-body", child: "work" }]];
/** Those of the bar's block, which bar.test.ts checks, are left out. */
const layoutRuns = () => world.runs.filter(([what, asked]: [string, { id?: string }]) => (what === "layout.hide" || what === "layout.show" || what === "layout.select") && asked?.id !== "hive-bar");
const selects = () => world.runs.filter(([what]: [string]) => what === "layout.select");
const stack = (active: string) => ({ id: "right-body", active, children: [] });

test("in Work, the row of tabs has one tab, Terminal, which looks as a selected tab does in Vibe, and the gear that opens the settings; in Vibe, it has all of today's tabs and icons", async () => {
  await start("vibe");
  world.layout = stack("dashboard");
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const draw = () => drawn(new ViewsHead().draw(THEME));
  const named = (ids: Map<string, any>) => [...ids.keys()].filter((id) => typeof id === "string");
  const vibe = draw().ids;
  assert.deepEqual(named(vibe), ["view-tabs", "view-dashboard", "view-space", "view-all-spaces", "view-services-tab", "view-rented", "view-layout-vibe", "view-layout-work", "view-layout-v2", "view-layout-v3", "view-routines", "view-machines", "view-factories", "view-runs", "view-work", "view-pixel", "view-settings"]);
  assert.deepEqual(lit(vibe), ["view-layout-vibe"]);

  world.kept["hive-layout"] = "work";
  world.layout = stack("work");
  const { ids, texts } = draw();
  assert.deepEqual(named(ids), ["view-terminal", "view-layout-vibe", "view-layout-work", "view-layout-v2", "view-layout-v3", "view-settings"]);
  assert.deepEqual(texts.map(({ text }) => text), ["Terminal", "Vibe", "Work", "V2", "V3"]);
  assert.deepEqual(lit(ids), ["view-layout-work"]);
  assert.deepEqual(BUTTONS.map((id) => ids.get(id).tip), ["Vibe", "Work", "V2", "V3"]);
  const look = (tab: any) => [tab.color, tab.edge];
  assert.deepEqual(look(ids.get("view-terminal")), look(vibe.get("view-dashboard")), "as the Dashboard's tab while it shows");
  assert.deepEqual(look(ids.get("view-terminal")), ["foreground", "foreground"]);
  assert.equal(ids.get("view-settings").tip, "Settings");
  assert.equal(ids.get("view-settings").click, vibe.get("view-settings").click, "the gear opens the settings, as in Vibe");
  world.runs = [];
  ids.get("view-terminal").click();
  assert.deepEqual(selects(), [], "the terminals show already");
});

test("in Vibe, with too little room for the row of tabs, the tabs that are words give it up and scroll, and the layout buttons and the icons keep theirs", async () => {
  await start("vibe");
  world.layout = stack("dashboard");
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const row = new ViewsHead().draw(THEME);
  const inside = (part: any) => [...drawn(part).ids.keys()].filter((id) => typeof id === "string");
  const tabs = drawn(row).ids.get("view-tabs");
  assert.ok(tabs !== undefined, "the words are in a box of their own");
  assert.deepEqual(inside(tabs), ["view-tabs", "view-dashboard", "view-space", "view-all-spaces", "view-services-tab", "view-rented"]);
  assert.deepEqual([tabs.leastWide, tabs.scrollsX, "fixed" in tabs], [0, true, false]);
  const end = row.kids.at(-1);
  assert.deepEqual(inside(end), [...BUTTONS, "view-routines", "view-machines", "view-factories", "view-runs", "view-work", "view-pixel", "view-settings"]);
  assert.equal(end.fixed, true);
});

/** The layout buttons of a row, one for each layout. */
const BUTTONS = ["view-layout-vibe", "view-layout-work", "view-layout-v2", "view-layout-v3"];

/** The layout buttons of a row that are lit, each checked to look as a lit icon does, or as one that isn't. */
function lit(ids: Map<string, any>) {
  return BUTTONS.filter((id) => {
    const button = ids.get(id);
    const isLit = "fill" in button;
    assert.deepEqual([button.color, isLit && button.fill], isLit ? ["foreground", "selected"] : ["muted", false]);
    return isLit;
  });
}

/** Each row is the layout whose button in the row of tabs is clicked, from the other one. */
for (const [choice, from] of [["work", "vibe"], ["vibe", "work"]] as const) {
  test(`a click on ${choice} in the row of tabs keeps it for this computer, hides and shows the sidebar's blocks at once, and lights it`, async () => {
    await start(from);
    world.layout = stack(from === "work" ? "work" : "dashboard");
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    const ids = () => drawn(new ViewsHead().draw(THEME)).ids;
    assert.deepEqual(lit(ids()), [`view-layout-${from}`]);
    ids().get(`view-layout-${choice}`).click({}, context());
    assert.equal(world.kept["hive-layout"], choice);
    assert.deepEqual(layoutRuns(), RUNS(choice));
    assert.deepEqual(lit(ids()), [`view-layout-${choice}`]);

    world.runs = [];
    ids().get(`view-layout-${choice}`).click({}, context());
    assert.deepEqual(layoutRuns(), [], "a click on the one that is on asks Herdr for nothing");
  });
}

/** Each row is the layout of hive on, from which V2 is clicked. */
for (const from of ["vibe", "work"] as const) {
  test(`in ${from}, a click on V2 in the row of tabs has Herdr switch to the layout hive-v2, shows Vibe's sidebar and the terminals there with the middle and the side hidden, and keeps ${from} for the way back`, async () => {
    await start(from);
    world.layout = stack(from === "work" ? "work" : "dashboard");
    world.answer = (what: string) => {
      if (what === "layout.switch") world.layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive-v2.json"), "utf8"));
    };
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    await drawn(new ViewsHead().draw(THEME)).ids.get("view-layout-v2").click({}, context());
    assert.deepEqual(world.runs.filter(([, asked]: [string, { id?: string }]) => asked?.id !== "hive-bar"), [["layout.switch", { name: "hive-v2" }], ...V2_RUNS]);
    assert.equal(world.kept["hive-layout"], from);
  });
}

/** Each row is something that would show another view than the terminals, which Work keeps from doing so. */
const SWITCHES: [what: string, does: () => Promise<void>][] = [
  ["a click on the word hive", async () => (await import("../../herdr/mods/hive/pixel.js")).togglePixel()],
  ["openDashboard", async () => (await import("../../herdr/mods/hive/dashboard.js")).openDashboard("/code/x")],
  ["the Tests icon's view", async () => (await import("../../herdr/mods/hive/views.js")).show("runs")],
];
for (const [what, does] of SWITCHES) {
  test(`in Work, ${what} leaves the terminals showing`, async () => {
    await start("work");
    world.layout = stack("work");
    await does();
    assert.deepEqual(selects(), []);
  });
}

/** A fresh world in which the layout kept is `kept`, or none. */
async function start(kept?: string) {
  newWorld(kept === undefined ? {} : { kept: { "hive-layout": kept } });
  fakeHerdr();
  (globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.
}

/** Each row is what Herdr kept over a restart, and the choice that is then on. */
for (const [kept, on] of [[undefined, "vibe"], ["vibe", "vibe"], ["work", "work"]] as const) {
  test(`as Herdr starts with ${kept ?? "no layout"} kept, the word's view applies ${on}, and the row of tabs lights it`, async () => {
    await start(kept);
    const Hive = (await import("../../herdr/mods/hive/main.js")).default;
    (new Hive() as any).init({}, context());
    assert.deepEqual(layoutRuns(), RUNS(on));
    world.layout = stack(on === "work" ? "work" : "dashboard");
    const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
    assert.deepEqual(lit(drawn(new ViewsHead().draw(THEME)).ids), [`view-layout-${on}`]);
  });
}

/** The scripts that the panel has asked to run, by their file's name, with what they were asked beside it. */
const scripts = () => world.asked.map(([, [file, ...args]]: [string, string[]]) => [path.basename(file!), ...args].join(" "));
const tickAll = (cx: any) => cx.timers.forEach(({ tick }: any) => tick(context()));

test("in Work, the sections it hides read nothing, and the Work block reads tests.ts, this computer, its Wi-Fi and the latency, once a tick and only while the window can be seen; in Vibe, the Work block reads nothing", async () => {
  await start("work");
  // TypeScript takes these for tests.ts and limits.ts, which are beside them.
  const { TestsSection }: any = await import("../../herdr/mods/hive/tests.js");
  const { LimitsSection }: any = await import("../../herdr/mods/hive/limits.js");
  const { WorkSection } = await import("../../herdr/mods/hive/work.js");
  const hidden = [TestsSection, LimitsSection].map((Section: any) => {
    const cx = context();
    new Section(cx);
    return cx;
  });
  hidden.forEach(tickAll);
  assert.deepEqual(scripts(), [], "no tests.ts or limits.ts");

  const cx = context();
  new WorkSection(cx);
  const round = ["tests.ts", "reading.ts", "wifi.ts", "wifi.ts --latency"];
  assert.deepEqual(scripts(), round);
  tickAll(cx);
  assert.deepEqual(scripts(), round, "not while those still run");
  world.reads.forEach((answer: any, i: number) => answer(ROUND[i]));
  await new Promise(setImmediate);
  tickAll(cx);
  hidden.forEach(tickAll);
  assert.deepEqual(scripts(), [...round, ...round]);

  world.reads.forEach((answer: any, i: number) => answer(ROUND[i % 4]));
  await new Promise(setImmediate);
  world.asked = [];
  world.visible = false;
  tickAll(cx);
  assert.deepEqual(scripts(), [], "nothing while the window can't be seen");

  await start("vibe");
  const vibe = context();
  new WorkSection(vibe);
  tickAll(vibe);
  assert.deepEqual(scripts(), [], "no wifi.ts, nor anything else");
});

/** Each row is how reads are paused, and how they start again. */
const PAUSES: [what: string, pause: () => void, resume: () => void][] = [
  ["the window can't be seen", () => (world.visible = false), () => (world.visible = true)],
  ["the layout is Vibe", () => (world.kept["hive-layout"] = "vibe"), () => (world.kept["hive-layout"] = "work")],
];
for (const [what, pause, resume] of PAUSES) {
  test(`after a pause in reading while ${what}, neither cell shows what it read before as the figure now`, async () => {
    await start("work");
    const { WorkSection } = await import("../../herdr/mods/hive/work.js");
    const cx = context();
    const work: any = new WorkSection(cx);
    const answerAll = async () => {
      world.reads.forEach((answer: any, i: number) => answer(ROUND[i % 4]));
      await new Promise(setImmediate);
    };
    const shown = () => {
      const { ids } = drawn(work.draw(THEME, false, 320));
      return { mac: drawn(ids.get("machine-0")).texts.map(({ text }) => text).includes("63%"), wifi: drawn(ids.get("wifi")).texts.map(({ text }) => text) };
    };
    await answerAll();
    assert.deepEqual(shown(), { mac: true, wifi: ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), SIGNAL, "–", "in use", "Click to test speed", "Link with the router"] });

    pause();
    tickAll(cx);
    resume();
    assert.deepEqual(shown(), { mac: false, wifi: ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "Reading"] }, "until the next read ends");
    tickAll(cx);
    const latency = world.asked.findLastIndex(([, args]: [string, string[]]) => args.includes("--latency"));
    world.reads.forEach((answer: any, i: number) => i !== latency && answer(ROUND[i % 4]));
    await new Promise(setImmediate);
    assert.deepEqual(shown(), { mac: true, wifi: ["Wi-Fi", "866 Mbps", ...UNPINGED, SIGNAL, "–", "in use", "Click to test speed", "Link with the router"] }, "no latency read before the pause, until its next read ends");
    await answerAll();
    assert.deepEqual(shown(), { mac: true, wifi: ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), SIGNAL, "–", "in use", "Click to test speed", "Link with the router"] });
  });
}

const FAILS = { code: 1, stdout: "", stderr: "file:///wifi.ts:9\nError: macOS didn't say the Wi-Fi signal\n    at wifiOf\n" };
/** The index in `world.asked` of the last read of the Wi-Fi, or of the latency with `--latency`. */
const lastAsked = (flag: string | null = null) => world.asked.findLastIndex(([, [file, ...args]]: [string, string[]]) => path.basename(file!) === "wifi.ts" && (flag === null ? args.length === 0 : args.includes(flag)));
/** The Work block in Work, with the Wi-Fi's reads answered in turn with `answers`, a tick after each, and then the latency's with `latencies`. */
async function wifiWork(answers: object[], latencies: object[] = []) {
  await start("work");
  const { WorkSection } = await import("../../herdr/mods/hive/work.js");
  const cx = context();
  const work: any = new WorkSection(cx);
  for (const [flag, each] of [[null, answers], ["--latency", latencies]] as const) {
    for (const answer of each) {
      world.reads[lastAsked(flag)](answer);
      await new Promise(setImmediate);
      tickAll(cx);
    }
  }
  // In an object, since the fake kit answers any name, `then` too, which an await would take for a promise's.
  return { cell: drawn(work.draw(THEME, false, 320)).ids.get("wifi") };
}

/** Each row is what wifi.ts answers, read after read, and what the Wi-Fi cell then says, from the top, with the latency's read answered with `latencies`. */
const WIFI_STATES: [what: string, answers: object[], texts: string[], latencies?: object[]][] = [
  ["while the first read runs", [], ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "Reading"]],
  ["connected, while the latency's first read runs", [WIFI], ["Wi-Fi", "866 Mbps", ...UNPINGED, SIGNAL, "–", "in use", "Click to test speed", "Link with the router"]],
  ["connected, 18 ms from the internet", [WIFI], ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), SIGNAL, "–", "in use", "Click to test speed", "Link with the router"], [LATENCY(18.4)]],
  ["connected, macOS giving no noise", [says({ rate: 866, signal: -52 })], ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), "-52 dBm", "–", "in use", "Click to test speed", "Link with the router"], [LATENCY(18.4)]],
  ["on Ethernet, while the latency's first read runs", [ETHERNET], ["Ethernet", "2500 Mbps", ...UNPINGED, "–", "in use", "Click to test speed", "Wired link with the router"]],
  ["on Ethernet, 18 ms from the internet", [ETHERNET], ["Ethernet", "2500 Mbps", ...PINGS("18 ms"), "–", "in use", "Click to test speed", "Wired link with the router"], [LATENCY(18.4)]],
  ["on Ethernet, after Wi-Fi", [WIFI, ETHERNET], ["Ethernet", "2500 Mbps", ...UNPINGED, "–", "in use", "Click to test speed", "Wired link with the router"]],
  ["with Wi-Fi off, after it was connected", [WIFI, says({ off: true })], ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "Wi-Fi is off"], [LATENCY(18.4)]],
  ["with no Wi-Fi interface", [says({ none: true })], ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "No Wi-Fi interface"]],
  ["joined to no network", [says({ problem: "Wi-Fi is on, but joined to no network" })], ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "Wi-Fi is on, but joined to no network"], [LATENCY(null)]],
  ["when a read fails, after it was connected", [WIFI, FAILS], ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "macOS didn't say the Wi-Fi signal"]],
  ["when a read fails without a word", [{ code: 3, stdout: "", stderr: "" }], ["Wi-Fi", "–", "–", "–", "in use", "Click to test speed", "node ended with 3"]],
];
for (const [what, answers, texts, latencies = []] of WIFI_STATES) {
  test(`the Wi-Fi cell ${what} says so, with no old figure`, async () => {
    const { cell } = await wifiWork(answers, latencies);
    assert.deepEqual(drawn(cell).texts.map(({ text }) => text), texts);
    assert.equal(cell.tip, texts.at(-1));
    const signal = drawn(cell).ids.get("wifi-signal");
    if (signal !== undefined) assert.equal(signal.tip, drawn(signal).texts[0]!.text, "the signal line is cut short to fit, so its tooltip has all of it");
  });
}

const PING_FAILS = { code: 1, stdout: "", stderr: "file:///wifi.ts:9\nError: ping gave no answer in 10 seconds\n" };
/** What the latency's read answers with the internet at 18 ms and the router at `ms`, or with no gateway. */
const ROUTED = (ms: number | null, lost = 0) => LATENCY(18, 0, ping(ms, lost));
const NO_GATEWAY = LATENCY(18, 0, null);
/** Each row is what the latency's reads answer, read after read, on Ethernet, and what the cell's router and internet figures then say, each with its colour, or, with no router, why the read failed. */
const LATENCY_STATES: [what: string, latencies: object[], router: [text: string, color: string] | null, internet: [text: string, color: string]][] = [
  ["usual", [LATENCY(18), LATENCY(19), LATENCY(18.4)], ["3 ms", "muted"], ["18 ms", "muted"]],
  ["high, at 2× its usual and 20 ms above it, after 3 answered reads", [LATENCY(18), LATENCY(19), LATENCY(17), LATENCY(64)], ["3 ms", "muted"], ["64 ms", "blocked"]],
  ["high, but with fewer than 3 answered reads", [LATENCY(18), LATENCY(64)], ["3 ms", "muted"], ["64 ms", "muted"]],
  ["losing packets", [LATENCY(18), LATENCY(18.2, 33.3)], ["3 ms", "muted"], ["18 ms · 33% lost", "ansi1"]],
  ["with no answer, after one, while the router answers", [LATENCY(18), LATENCY(null)], ["3 ms", "muted"], ["no answer", "ansi1"]],
  ["when its read fails, after one that answered", [LATENCY(18), PING_FAILS], null, ["ping gave no answer in 10 seconds", "ansi1"]],
  ["when its read fails without a word", [{ code: 3, stdout: "", stderr: "" }], null, ["node ended with 3", "ansi1"]],
  ["usual, with the router high on its own usual", [ROUTED(3), ROUTED(2.8), ROUTED(3.1), ROUTED(48)], ["48 ms", "blocked"], ["18 ms", "muted"]],
  ["usual, with the router high but with fewer than 3 answered reads", [ROUTED(3), ROUTED(48)], ["48 ms", "muted"], ["18 ms", "muted"]],
  ["usual, with the router losing packets", [ROUTED(3), ROUTED(3.2, 33.3)], ["3 ms · 33% lost", "ansi1"], ["18 ms", "muted"]],
  ["usual, with no answer from the router, after one", [ROUTED(3), ROUTED(null)], ["no answer", "ansi1"], ["18 ms", "muted"]],
  ["usual, with no gateway", [NO_GATEWAY], ["no gateway", "ansi1"], ["18 ms", "muted"]],
];
for (const [what, latencies, router, [text, color]] of LATENCY_STATES) {
  const line = router === null ? text : `Router ${router[0]} · Internet ${text}`;
  test(`the Wi-Fi cell's latencies ${what} say "${line}" under the rate, each figure in its own colour, never the figure before it`, async () => {
    const { cell } = await wifiWork([ETHERNET], latencies);
    const pings = router === null ? [text] : PINGS(text, router[0]);
    assert.deepEqual(drawn(cell).texts.map(({ text }) => text), ["Ethernet", "2500 Mbps", ...pings, "–", "in use", "Click to test speed", "Wired link with the router"]);
    const { ids } = drawn(cell);
    assert.equal(ids.get("wifi-latency").color, color);
    assert.equal(ids.get("wifi-router")?.color, router?.[1]);
    assert.equal(ids.get("wifi-pings").tip, line, "the line is cut short to fit, so its tooltip has all of it");
  });
}

/** The indexes in `world.asked` of each measured test that was asked for. */
const testsAsked = () => world.asked.flatMap(([, args]: [string, string[]], i: number) => (path.basename(args[0]!) === "wifi.ts" && args.includes("--test") ? [i] : []));
/** The Work block in Work, with every first read answered, the Wi-Fi's with `wifi`, and the texts of its Wi-Fi cell. */
async function testable(wifi = WIFI) {
  await start("work");
  const { WorkSection } = await import("../../herdr/mods/hive/work.js");
  const cx = context();
  const work: any = new WorkSection(cx);
  world.reads.forEach((answer: any, i: number) => answer([...ROUND.slice(0, 2), wifi, ROUND[3]][i]));
  await new Promise(setImmediate);
  const cell = () => drawn(work.draw(THEME, false, 320)).ids.get("wifi");
  const texts = () => drawn(cell()).texts.map(({ text }) => text);
  const click = () => cell().click({}, context());
  /** Ends the last measured test asked for with `answer`. */
  const answer = async (answer: object) => {
    world.reads[testsAsked().at(-1)!](answer);
    await new Promise(setImmediate);
  };
  return { cx, cell, texts, click, answer };
}
const TESTED = says({ down: 975.66, up: 31.36, idle: 33.17, loaded: 103.5 });

/** Each row is how long after the test the cell is drawn, and how old it says the test is. */
const AGES: [after: number, said: string][] = [[0, "just now"], [59_000, "just now"], [90_000, "1m ago"], [3 * 3600_000, "3h ago"]];
for (const [after, said] of AGES) {
  test(`a click on the Wi-Fi cell runs one measured test, and the cell then shows the download and upload, the idle and loaded latency, and ${said} ${after / 1000}s after it, with the whole line in its tooltip, beside the link and signal, which still update`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
    const { cx, cell, texts, click, answer } = await testable();
    click();
    assert.equal(testsAsked().length, 1);
    await answer(TESTED);
    t.mock.timers.setTime(1_000_000_000_000 + after);
    const line = `↓976 ↑31 Mbps · 33 ms idle · 104 ms loaded · ${said}`;
    assert.deepEqual(texts(), ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), SIGNAL, "–", "in use", line, "Link with the router"]);
    assert.equal(drawn(cell()).ids.get("wifi-test").tip, line, "the line is cut short in the cell, so its tooltip has all of it");
    tickAll(cx);
    world.reads[lastAsked()](says({ rate: 144, signal: -71 }));
    world.reads[lastAsked("--latency")](LATENCY(21));
    await new Promise(setImmediate);
    assert.deepEqual(texts(), ["Wi-Fi", "144 Mbps", ...PINGS("21 ms"), "-71 dBm", "–", "in use", line, "Link with the router"]);
    assert.equal(testsAsked().length, 1, "a read asks for no test");
  });
}

test("on Ethernet, a click on the cell runs one measured test, and the cell then shows the download and upload under Ethernet's rate, and no latency when the test gave none", async () => {
  const { texts, click, answer } = await testable(ETHERNET);
  click();
  assert.equal(testsAsked().length, 1);
  await answer(says({ down: 212.4, up: 48.1 }));
  assert.deepEqual(texts(), ["Ethernet", "2500 Mbps", ...PINGS("18 ms"), "–", "in use", "↓212 ↑48 Mbps · just now", "Wired link with the router"]);
});

test("while a test runs, the Wi-Fi cell says that it is testing, and another click starts no second test", async () => {
  const { texts, click, answer } = await testable();
  click();
  click();
  assert.equal(testsAsked().length, 1);
  assert.ok(world.asked[testsAsked()[0]!][2]?.timeout > 90_000, "Herdr leaves the test longer than wifi.ts's own limit of 90 seconds, which says why");
  assert.deepEqual(texts(), ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), SIGNAL, "–", "in use", "Testing…", "Link with the router"]);
  await answer(TESTED);
  click();
  assert.equal(testsAsked().length, 2, "once it has ended, a click tests again");
});

test("no timer, start or redraw asks for a measured test: only a click does", async () => {
  const { cx, texts } = await testable();
  for (let i = 0; i < 50; i++) {
    tickAll(cx);
    world.reads.forEach((answer: any, at: number) => answer(ROUND[at % 4]));
    await new Promise(setImmediate);
    texts();
  }
  assert.ok(world.asked.length > 3, "it went on reading");
  assert.deepEqual(testsAsked(), []);
});

/** Each row is how a later test ends, and what the cell then says in place of the earlier figures. */
const FAILED_TESTS: [what: string, answer: object, why: string][] = [
  ["gives no figures", says({ problem: "networkQuality gave no figures" }), "networkQuality gave no figures"],
  ["fails", { code: 1, stdout: "", stderr: "file:///wifi.ts:80\nError: networkQuality gave no answer in 90 seconds\n" }, "networkQuality gave no answer in 90 seconds"],
  ["fails without a word", { code: 3, stdout: "", stderr: "" }, "node ended with 3"],
];
for (const [what, failed, why] of FAILED_TESTS) {
  test(`when a later test ${what}, the Wi-Fi cell says why, in red, and drops the earlier test's figures`, async () => {
    const { cell, texts, click, answer } = await testable();
    click();
    await answer(TESTED);
    click();
    await answer(failed);
    assert.deepEqual(texts(), ["Wi-Fi", "866 Mbps", ...PINGS("18 ms"), SIGNAL, "–", "in use", why, "Link with the router"]);
    const line = drawn(cell()).ids.get("wifi-test");
    assert.equal(line.color, "ansi1");
    assert.equal(line.tip, why);
  });
}

/** A read on Ethernet with these byte counters of `name`, as wifi.ts says it. */
const counted = (bytesIn: number, bytesOut: number, name = "en12") => says({ ethernet: 2500, bytes: { interface: name, in: bytesIn, out: bytesOut } });
/** The counters of en12 that netstat printed, and 5 seconds later: 421,246 bytes in and 268,501 out. */
const FIRST = counted(26453328415, 9803489460);
const LATER = counted(26453749661, 9803757961);
const TEST_FAILED = { code: 1, stdout: "", stderr: "file:///wifi.ts:80\nError: networkQuality gave no answer in 90 seconds\n" };
const NO_TRAFFIC = [["–", "muted"], ["in use", "muted"]];
/** What the line says of FIRST and then LATER, with the upload's colour. */
const IN_USE = (up: string) => [["↓0.7", "foreground"], ["↑0.4", up], ["Mbps in use", "muted"]];
/** Each row is the measured tests answered after the first read, the reads answered 5 seconds apart, and then what the cell's line of the traffic in use says. */
const TRAFFIC: [what: string, tests: object[], reads: object[], said: string[][]][] = [
  ["from two reads 5 s apart", [], [FIRST, LATER], IN_USE("foreground")],
  ["before a second read", [], [FIRST], NO_TRAFFIC],
  ["after a read with no counters", [], [FIRST, LATER, ETHERNET], NO_TRAFFIC],
  ["after a read with no counters, and one with them", [], [FIRST, ETHERNET, LATER], NO_TRAFFIC],
  ["after a read that failed", [], [FIRST, LATER, FAILS], NO_TRAFFIC],
  ["after counters lower than the last, as after a reset", [], [LATER, FIRST], NO_TRAFFIC],
  ["after counters of another interface, even higher ones", [], [FIRST, counted(36453749661, 19803757961, "en0")], NO_TRAFFIC],
  ["at 86% of the last test's upload", [says({ down: 212.4, up: 0.5 })], [FIRST, LATER], IN_USE("blocked")],
  ["at 72% of the last test's upload", [says({ down: 212.4, up: 0.6 })], [FIRST, LATER], IN_USE("foreground")],
  ["after only a failed test", [TEST_FAILED], [FIRST, LATER], IN_USE("foreground")],
  ["near the last successful test's upload, after a test that failed", [says({ down: 212.4, up: 0.5 }), TEST_FAILED], [FIRST, LATER], IN_USE("blocked")],
];
for (const [what, tests, reads, said] of TRAFFIC) {
  test(`the Wi-Fi cell shows the traffic in use under the link's rate ${what}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000_000 });
    const { cx, cell, click, answer } = await testable(reads[0] as typeof WIFI);
    for (const tested of tests) {
      click();
      await answer(tested);
    }
    for (const [i, read] of reads.slice(1).entries()) {
      t.mock.timers.setTime(1_000_000_000_000 + (i + 1) * 5000);
      tickAll(cx);
      const at = world.asked.findLastIndex(([, args]: [string, string[]]) => path.basename(args[0]!) === "wifi.ts" && !args.includes("--test") && !args.includes("--latency"));
      world.reads[at](read);
      await new Promise(setImmediate);
    }
    assert.deepEqual(drawn(drawn(cell()).ids.get("wifi-traffic")).texts.map(({ text, color }) => [text, color]), said);
  });
}

test("the Work block has a cell for this Mac at the bottom left, with the Wi-Fi cell beside it, and is as high as that cell", async () => {
  await start("work");
  const { WorkSection, workHeight } = await import("../../herdr/mods/hive/work.js");
  const work: any = new WorkSection(context());
  assert.deepEqual(scripts(), ["tests.ts", "reading.ts", "wifi.ts", "wifi.ts --latency"]);
  world.kept["hive-seen"] = { cards: [] };
  const row = { name: "you@studio", state: "busy", text: "a-card · build", more: null, since: Date.now() - 120_000, tests: null, id: "LAB-1" };
  world.reads[0](says({ name: "you@studio", dispatcher: false, waiting: 0, rows: [row] }));
  world.reads[1](READING);
  await new Promise(setImmediate);

  /** The first cell, with every text and its colour, every fill, and its tooltip. */
  const cell = (tree: unknown) => {
    const { ids } = drawn(tree);
    const first = ids.get("machine-0");
    const { texts, fills } = drawn(first);
    return { texts: texts.map(({ text, color }) => `${text}:${color}`), fills, tip: first.tip, more: ids.has("machine-1") };
  };
  // The fills are the light's, the chart's with its one bar, and the memory meter's with what is in use.
  assert.deepEqual(cell(work.draw(THEME, false, 320)), {
    texts: ["studio:foreground", "63%:foreground", "81%:blocked"], fills: ["accent", "surface", "accent", "surface", "blocked"], tip: "LAB-1 · 2m", more: false,
  });
  assert.deepEqual(cell(work.draw(THEME, true, 44)), { texts: ["63%:foreground"], fills: ["accent"], tip: "studio: LAB-1 · 2m", more: false });
  work.draw(THEME, false, 320);

  const resized = () => world.runs.filter(([what, { id }]: [string, { id: string }]) => what === "layout.resize" && id === "hive-work").map(([, { px }]: [string, { px: number }]) => px);
  assert.deepEqual(resized(), [158, 44, 158]);

  /** The ids of the cells in the row that holds this Mac's. */
  const rowOf = (tree: unknown) => {
    const find = (node: any): any => ((node?.kids ?? []).some((kid: any) => kid?.elementId === "machine-0") ? node : (node?.kids ?? []).map(find).find(Boolean));
    return find(tree).kids.map((kid: any) => kid.elementId);
  };
  assert.deepEqual(rowOf(work.draw(THEME, false, 320)), ["machine-0", "wifi"], "the Wi-Fi cell is beside it");
  assert.deepEqual(resized(), [158, 44, 158], "and leaves the block as high as one cell");
  assert.deepEqual(rowOf(work.draw(THEME, true, 44)), ["machine-0"], "a narrow sidebar has this Mac's row alone");
  assert.equal(drawn(work.draw(THEME, true, 44)).ids.has("wifi"), false);
  const find = (node: any): any => (node.id === "hive-work" ? node : (node.children ?? []).map(find).find(Boolean));
  const block = find(JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8")));
  assert.deepEqual([block.size.px, block.hidden, block.content], [workHeight(320, false), true, { mod: "hive", props: { part: "work" } }]);
});

test("as this Mac gets, changes or loses its name, its Work cell has the new one at the next look, also while the dispatcher can't say, and keeps its readings and agents", async () => {
  await start("work");
  const { WorkSection } = await import("../../herdr/mods/hive/work.js");
  const cx = context();
  const work: any = new WorkSection(cx);
  world.reads[1](READING);
  await new Promise(setImmediate);
  world.kept["hive-seen"] = { cards: [{ name: "a-card", status: "Working", text: "build" }] };
  const problem = "The dispatcher gave no answer in 5 seconds.";
  const rows = (...names: string[]) => ({ waiting: 0, rows: names.map((name) => ({ name, state: "idle", text: "idle", more: null, since: null, tests: null })) });
  /** Each row is what tests.ts says, and the name in the cell. Each comes after the one before it. */
  const LOOKS: [said: object, name: string][] = [
    [{ name: null, problem }, "this Mac"],
    [{ name: "studio", problem }, "studio"],
    [{ name: null, dispatcher: false, ...rows("this Mac") }, "this Mac"],
    [{ name: "john-ms-m5m", dispatcher: true, ...rows("john-ms-m5m", "mini") }, "john-ms-m5m"],
    [{ name: "studio", problem }, "studio"],
    [{ name: null, problem }, "this Mac"],
  ];
  for (const [i, [said, name]] of LOOKS.entries()) {
    if (i > 0) work.readTests(cx);
    world.reads[scripts().lastIndexOf("tests.ts")](says(said));
    await new Promise(setImmediate);
    const cell = drawn(work.draw(THEME, false, 320)).ids.get("machine-0");
    assert.deepEqual([...drawn(cell).texts.map(({ text }) => text), cell.tip], [name, "63%", "81%", "1 agent"]);
  }
});

// The spaces that have had their turn are kept while the panel's modules are, so
// that is across the tests of this file too: each test has spaces of its own.

/** What Herdr was asked to do for the Terminal tab: open it, and split its panes. */
const terminalRuns = () => world.runs.filter(([what]: [string]) => what === "tab.new" || what === "pane.split");
/**
 * Herdr, which answers every `run` with null, as it does in a mod, and says of the new tab and panes only in
 * `spaces()` and `panes()`. A new tab in space `s` is `s-terminal`, and its panes are `s-p1`, `s-p2` and so on, in
 * the order they open. A split with no pane cuts the newest one, which is where Herdr's focus has moved.
 */
const PANES = (what: string, asked: { name?: string; space?: string; pane?: string | null }) => {
  if (what === "tab.new") {
    const tab = `${asked.space}-terminal`;
    world.spaces.find(({ id }: { id: string }) => id === asked.space).tabs.push({ id: tab, name: asked.name, active: true });
    world.panes.push({ pane: `${asked.space}-p1`, tab });
  } else if (what === "pane.split") {
    const { tab } = world.panes.find(({ pane }: { pane: string }) => pane === asked.pane) ?? world.panes.at(-1);
    const space = tab.slice(0, -"-terminal".length);
    world.panes.push({ pane: `${space}-p${world.panes.filter((pane: { tab: string }) => pane.tab === tab).length + 1}`, tab });
  }
  return null;
};
/** What opens the Terminal tab in `space`, in `folder`: the first pane split to the right, then it and the right one each split down. */
const FOUR = (space: string, folder: string) => [
  ["tab.new", { name: "Terminal", space, folder }],
  ["pane.split", { pane: `${space}-p1`, direction: "right" }],
  ["pane.split", { pane: `${space}-p1`, direction: "down" }],
  ["pane.split", { pane: `${space}-p2`, direction: "down" }],
];
const settle = () => new Promise(setImmediate);

/** Starts the panel in `layout`, with `spaces`, of which the first is the active one, and Herdr's answers. */
async function panel(layout: string, spaces: object[]) {
  await start(layout);
  world.answer = PANES;
  world.spaces = spaces.map((space, i) => ({ name: "api", tabs: [], active: i === 0, ...space }));
  const Hive = (await import("../../herdr/mods/hive/main.js")).default;
  const hive: any = new Hive();
  const cx = context();
  hive.init({}, cx);
  await settle();
  return { hive, cx };
}

/** Each row is a space that Work shows, and the folder its Terminal tab opens in. */
for (const [what, space, folder] of [
  ["on this computer", { id: "here", folder: "/code/api" }, "/code/api"],
  ["on another computer", { id: "away", folder: "/code/api", machine: "mini" }, "/code/api"],
  ["with no folder", { id: "nowhere" }, "/home"],
] as const) {
  test(`Work opens a tab named Terminal in a space ${what}, in ${folder}, split two by two into four plain shells`, async () => {
    await panel("work", [space]);
    assert.deepEqual(terminalRuns(), FOUR(space.id, folder));
  });
}

test("the Terminal tab is opened once for a space while Herdr runs: not again after going to another space and back, from Work to Vibe and back, or after its tab is closed", async () => {
  const { hive, cx } = await panel("work", [{ id: "first", folder: "/code/api" }, { id: "second", folder: "/code/web" }]);
  const { setLayout } = await import("../../herdr/mods/hive/layout.js");
  const goTo = async (id: string) => {
    for (const space of world.spaces) space.active = space.id === id;
    hive.look(cx);
    await settle();
  };
  world.spaces[0].tabs = [{ id: "t1", name: "Terminal", active: true }];
  await goTo("second");
  await goTo("first");
  setLayout("vibe");
  setLayout("work");
  await settle();
  world.spaces[0].tabs = []; // You closed the tab.
  await goTo("first");
  tickAll(cx);
  await settle();
  assert.deepEqual(terminalRuns(), [...FOUR("first", "/code/api"), ...FOUR("second", "/code/web")]);
});

/** Each row is how Herdr starts, with nothing then opened. */
for (const [what, layout, tabs] of [
  ["in Vibe", "vibe", []],
  ["in Work, in a space that has a tab named Terminal already", "work", [{ id: "t1", name: "Terminal", active: true }]],
] as const) {
  test(`${what}, no Terminal tab is opened`, async () => {
    const { hive, cx } = await panel(layout, [{ id: `none-${layout}`, folder: "/code/api", tabs }]);
    hive.look(cx);
    tickAll(cx);
    if (layout === "vibe") (await import("../../herdr/mods/hive/layout.js")).setLayout("vibe");
    await settle();
    assert.deepEqual(terminalRuns(), []);
  });
}

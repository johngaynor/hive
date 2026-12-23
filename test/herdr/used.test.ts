import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { usedOf } from "../../herdr/mods/hive/used.js";
import { graphOf, readFactory } from "../../src/factory/factory.ts";
import { AUDITED, nested } from "../factory/nested-shared.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

(globalThis as any).window = { paint_path: () => ({ size_full: () => ({ kids: [] }) }) }; // Herdr's own.

/** What runs.ts prints, for machines that each used 1 vCPU-hour in one run, with `more` on top. */
const machine = (on: string | null, more: object = {}) => ({ on, hours: 1, day: 0, runs: 1, cpu: 3600, ...more });
const lastRun = (on: string | null = null, more: object = {}) => ({ time: new Date(2026, 11, 14, 9, 0).toISOString(), repo: "api", on, waited: null, waitedLong: false, seconds: 60, cpu: 3600, passed: null, tests: null, card: null, ...more });
const usage = (more: object = {}) => ({ since: new Date(2026, 11, 14, 9, 0).toISOString(), hours: 1, runs: 1, waited: 0, rent: 0.04, name: null, machines: [machine(null)], last: [lastRun()], ran: [], ...more });

/** Each row is the vCPU-hours, the runs, how many of them waited and the rent, how the tab has them, and how many runs it says that it lists and that waited. */
const TOTALS: [hours: number, runs: number, waited: number, rent: number, total: string, about: string, count: string][] = [
  [6.051, 170, 6, 0.242, "6.05", "over 170 runs, $0.24 to rent", "the last 15 of 170, 6 waited for a machine"],
  [205.37, 5122, 460, 8.2148, "205.37", "over 5,122 runs, $8.21 to rent", "the last 15 of 5,122, 460 waited for a machine"],
  [1234567.891, 1234567, 12345, 49382.7, "1,234,567.89", "over 1,234,567 runs, $49,382.70 to rent", "the last 15 of 1,234,567, 12,345 waited for a machine"],
  [0.02, 1, 0, 0.0008, "0.02", "over 1 run, <$0.01 to rent", "1 run, 0 waited for a machine"],
  [0.5, 4, 1, 0.02, "0.50", "over 4 runs, $0.02 to rent", "4 runs, 1 waited for a machine"],
  [1, 15, 0, 0.04, "1.00", "over 15 runs, $0.04 to rent", "15 runs, 0 waited for a machine"],
];
for (const [hours, runs, waited, rent, total, about, count] of TOTALS) {
  test(`${runs} runs show as ${total} vCPU-hours ${about}, and the list has ${count}`, () => {
    const used = usedOf(usage({ hours, runs, waited, rent, last: Array.from({ length: Math.min(runs, 15) }, () => lastRun()) }), []);
    assert.deepEqual([used.since, used.total, used.about, used.count], ["since 14 Dec", total, about, count]);
  });
}

test("a run's row has when it ended in local time, its card or else its repo, its machine as in the row above, its wait, its whole seconds, its tests and its result", () => {
  const { rows, last } = usedOf(usage({
    machines: [machine("gone"), machine("you@mini-1")],
    last: [
      lastRun("you@mini-1", { time: new Date(2026, 11, 14, 3, 6).toISOString(), repo: "web", waited: 12, waitedLong: true, seconds: 70, cpu: 125.6, passed: true, tests: 1668, card: { id: "LAB-1", title: "A title" } }),
      lastRun("gone", { waited: 0, passed: false, card: { id: null, title: "A card of my own" } }),
      lastRun("gone", { seconds: 1205, cpu: 2410.2 }),
    ],
  }), ["you@mini-1"]);
  assert.deepEqual(last, [
    { ended: "03:06", id: "LAB-1", title: "A title", name: "mini-1", full: "you@mini-1", color: "#875f00", waited: "12s", waitedLong: true, took: "70s", cpu: "126s", tests: "1,668", result: "passed" },
    { ended: "09:00", id: "", title: "A card of my own", name: "gone", full: "gone", color: "#ffffd7", waited: "0s", waitedLong: false, took: "60s", cpu: "3,600s", tests: "–", result: "failed" },
    { ended: "09:00", id: "", title: "api", name: "gone", full: "gone", color: "#ffffd7", waited: "–", waitedLong: false, took: "1,205s", cpu: "2,410s", tests: "–", result: "–" },
  ]);
  assert.deepEqual(rows.map(({ name, color }) => [name, color]), [["mini-1", "#875f00"], ["gone", "#ffffd7"]]);
});

test("a machine's row has its short name, its figures, and a bar that is full for the highest total", () => {
  const { rows } = usedOf(usage({ machines: [machine("you@mini-1", { hours: 47.08, day: 6.53, runs: 962, cpu: 117.4 }), machine(null, { hours: 94.16, day: 19.21, runs: 2374, cpu: 142.8 })] }), ["you@mini-1"]);
  assert.deepEqual(rows, [
    { name: "This Mac", full: "This Mac", color: "#ffaf00", share: 100, total: "94.16", day: "19.21", runs: "2,374", cpu: "143s" },
    { name: "mini-1", full: "you@mini-1", color: "#875f00", share: 50, total: "47.08", day: "6.53", runs: "962", cpu: "117s" },
  ]);
});

test("the machines are this Mac, the dispatcher's others and any more with runs, and a colour stays when one before it has no run", () => {
  const others = ["mini-1", "mini-2", "mini-3"];
  const ran = ["gone-1", "mini-3", "gone-2", null, "mini-2", "gone-3", "gone-4"];
  const { rows } = usedOf(usage({ machines: ran.map((on) => machine(on)) }), others);
  assert.deepEqual(rows.map(({ name, color }) => [name, color]), [
    ["This Mac", "#ffaf00"],
    ["mini-2", "#ffffd7"],
    ["mini-3", "#949494"],
    ["gone-1", "#d78700"],
    ["gone-2", "#585858"],
    ["gone-3", "#ffd787"],
    ["gone-4", "#ffaf00"], // The eighth, with the colours from the start again.
  ]);
});

const stack = (active: string) => ({ id: "right-body", active, children: [] });

const asksFor = (view: string) => ["layout.select", { stack: "right-body", child: view }];

test("the row has the tabs Dashboard with its count, Space, Services and Rented, and none for All spaces, then the icons of the routines, with no count while routines run and have ended, the machines with their count, the factories, the tests, the terminals, the pixel hive and the settings, and each part of the layout but All spaces has one that asks for it", async () => {
  fakeHerdr();
  const routines = { running: [{ name: "flaky-tests", pid: 7, since: 1, ended: 4, waiting: 2 }], ended: [{ id: "flaky-tests-1", name: "flaky-tests", how: "stopped", runs: 4 }] };
  newWorld({ layout: stack("dashboard"), kept: { "hive-seen": { cards: [{ asks: { key: "q1" } }, { asks: { key: "q2" } }], routines }, "hive-all-machines": { count: 3, level: "critical" } } });
  const { ViewsHead }: any = await import("../../herdr/mods/hive/views.js");
  const draw = () => drawn(new ViewsHead().draw(THEME));
  const { texts, ids } = draw();
  assert.deepEqual(texts.map(({ text }) => text), ["Dashboard", "2", "Space", "Services", "Rented", "Vibe", "V3", "3"]);
  const icons = ["view-routines", "view-machines", "view-factories", "view-runs", "view-work", "view-pixel", "view-settings"];
  assert.deepEqual([...ids.keys()].filter((id) => typeof id === "string"), ["view-tabs", "view-dashboard", "view-space", "view-services-tab", "view-rented", "view-layout-vibe", "view-layout-v3", ...icons]);
  assert.deepEqual(icons.map((id) => ids.get(id).tip), ["Routines", "Machines", "Factories", "Tests", "Terminals", "Hive", "Settings"]);
  for (const [id, file] of [["view-routines", "cycle"], ["view-machines", "machine"], ["view-factories", "factory"], ["view-runs", "report"]]) {
    const [picture] = ids.get(id!).kids;
    assert.equal(picture.file, `mods/hive/${file}.svg`);
    assert.ok(existsSync(path.join(import.meta.dirname, "../../herdr", picture.file)));
  }

  // The number is in the icon's own box, so a click on it is one on the icon.
  for (const [count, level, number] of [[3, "critical", [{ text: "3", color: "ansi1" }]], [1, "warning", [{ text: "1", color: "blocked" }]], [0, "pending", []]] as const) {
    world.kept["hive-all-machines"] = { count, level };
    assert.deepEqual(drawn(draw().ids.get("view-machines")).texts, number, level);
  }

  const { find }: any = await import("../../herdr/mods/hive/chat.js");
  const layout = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../herdr/layouts/hive.json"), "utf8"));
  const { active, children } = find(layout, "right-body");
  const parts = children.map(({ id }: { id: string }) => id);
  assert.equal(active, "dashboard", "Herdr opens on it");
  assert.deepEqual(parts, ["work", "dashboard", "space", "all-spaces", "routines", "services-tab", "pixel", "runs", "machines", "rented", "factories"]);
  for (const part of ["space", "all-spaces", "routines", "services-tab", "runs", "rented", "factories"]) assert.deepEqual(find(layout, part).content, { mod: "hive", props: { part } });
  assert.equal(ids.get("view-all-spaces"), undefined, "the All spaces view is still in the layout, with no tab");
  for (const part of parts.filter((part: string) => part !== active && part !== "all-spaces")) {
    world.runs = [];
    ids.get(`view-${part}`).click();
    assert.deepEqual(world.runs, [asksFor(part)]);
  }

  /** The icons that are lit while the view shows. */
  const lit = (view: string) => {
    world.layout = stack(view);
    const { ids } = draw();
    return icons.filter((id) => {
      const icon = ids.get(id);
      const isLit = "fill" in icon;
      assert.deepEqual([icon.color, isLit && icon.fill], isLit ? ["foreground", "selected"] : ["muted", false]);
      return isLit;
    });
  };
  assert.deepEqual(parts.map(lit), [["view-work"], [], [], [], ["view-routines"], [], ["view-pixel"], ["view-runs"], ["view-machines"], [], ["view-factories"]]);
});

test("Herdr's first draws, before it knows its spaces and tabs, leave the Dashboard, and going to another tab then shows the terminals", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { Dashboard }: any = await import("../../herdr/mods/hive/dashboard.js");
  const view = new Dashboard(context());
  const draw = () => void view.draw(THEME);
  for (const state of [{ spaces: [] }, { spaces: null, tabs: [] }, { tabs: [{ id: "t1", active: true }] }]) {
    Object.assign(world, state);
    draw();
    draw();
    assert.deepEqual(world.runs, [], JSON.stringify(state));
  }
  world.tabs = [{ id: "t2", active: true }];
  draw();
  assert.deepEqual(world.runs, [asksFor("work")]);
});

test("a click on the word hive opens the pixel hive, and the next one puts it away", async () => {
  fakeHerdr();
  newWorld({ layout: stack("dashboard") });
  const { togglePixel }: any = await import("../../herdr/mods/hive/pixel.js");
  togglePixel();
  world.layout = stack("pixel");
  togglePixel();
  assert.deepEqual(world.runs, [asksFor("pixel"), asksFor("work")]);
});

/** The tab, as it is when Herdr starts, over the terminals, and so many pixels wide. `see` draws it, `draw` does too and gives its words, and `tick` is its timer. */
async function tab(width = 800) {
  fakeHerdr();
  newWorld({ layout: stack("work"), tabs: [{ id: "t1", active: true }] });
  const { RunsView }: any = await import("../../herdr/mods/hive/runs.js"); // TypeScript takes it for runs.ts, which is beside it.
  const start = context();
  const view = new RunsView(start);
  const see = (cx = context()) => drawn(view.draw(THEME, false, width, 600, cx));
  const draw = (cx = context()) => see(cx).texts.map(({ text }) => text);
  const answer = async (said: object) => {
    const cx = context();
    draw(cx);
    world.reads.shift()(said);
    await Promise.all(cx.spawned);
    return draw();
  };
  return { see, draw, answer, tick: (cx = context()) => start.timers[0]!.tick(cx) };
}

const says = (data: object) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });

test("the Tests view draws both charts above the vCPU-hours, each with its own scale, with one key and each machine's colour, this Mac at the bottom", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 15, 10, 37) });
  const { see, answer } = await tab();
  world.layout = stack("runs");
  const first = new Date(2026, 11, 15, 9, 30).toISOString();
  const ended = new Date(2026, 11, 15, 10, 36).toISOString();
  const ran = [{ on: null, ended: first, seconds: 60 * 60 }, { on: "you@mini-1", ended, seconds: 9 * 60 }, { on: null, ended, seconds: 19 * 60 }];
  const words = await answer(says(usage({ since: first, machines: [machine("you@mini-1"), machine(null)], ran })));
  assert.deepEqual(words.slice(0, words.indexOf("vCPU-hours used") + 1), [
    "When each machine was running tests", "This Mac", "mini-1",
    "Last 24 hours", "minutes in each half hour",
    "0", "10", "20", "30", "40", "nothing counted before 15 Dec",
    "24h ago", "10:37", "18h ago", "16:37", "12h ago", "22:37", "6h ago", "04:37", "now", "10:37",
    "Last 5 days", "minutes in each 2½ hours",
    "0", "30", "60", "90", "120", "nothing counted before 15 Dec",
    "5d ago", "Thu", "4d ago", "Fri", "3d ago", "Sat", "2d ago", "Sun", "1d ago", "Mon", "now", "Tue",
    "vCPU-hours used",
  ]);
  const { ids } = see();
  for (const [bar, tip] of [["runs-bar", "10:07 to now · 28m · This Mac 19m · mini-1 9m"], ["runs-days-bar", "Tue 08:07 to now · 1h 28m · This Mac 1h 19m · mini-1 9m"]]) {
    assert.equal([...ids.keys()].filter((id) => new RegExp(`^${bar}-\\d+$`).test(id)).length, 48);
    const last = ids.get(`${bar}-47`);
    assert.equal(last.tip, tip);
    assert.deepEqual(drawn(last).fills, ["#ffaf00", "#875f00"], "from the bottom up");
  }
});

test("with a name for this computer, the Tests view has it in place of This Mac in the key, the bars, the machines and the last runs, first and at the bottom", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 15, 10, 37) });
  const { see, answer } = await tab();
  world.layout = stack("runs");
  const ended = new Date(2026, 11, 15, 10, 36).toISOString();
  const ran = [{ on: "you@mini-1", ended, seconds: 9 * 60 }, { on: null, ended, seconds: 19 * 60 }];
  const words = await answer(says(usage({ name: "you@john-ms-m5m", runs: 2, machines: [machine("you@mini-1"), machine(null)], last: [lastRun("you@mini-1"), lastRun()], ran })));
  const names = (from: string, to?: string) => words.slice(words.indexOf(from), to === undefined ? undefined : words.indexOf(to)).filter((word) => /This Mac|john-ms-m5m|mini-1/.test(word));
  assert.deepEqual(names("When each machine was running tests", "Last 24 hours"), ["john-ms-m5m", "mini-1"], "the key");
  assert.deepEqual(names("vCPU-hours used", "Test runs"), ["john-ms-m5m", "mini-1"], "the machines");
  assert.deepEqual(names("Test runs"), ["mini-1", "john-ms-m5m"], "the last runs");
  const { ids } = see();
  for (const [bar, tip] of [["runs-bar", "10:07 to now · 28m · john-ms-m5m 19m · mini-1 9m"], ["runs-days-bar", "Tue 08:07 to now · 28m · john-ms-m5m 19m · mini-1 9m"]]) {
    const last = ids.get(`${bar}-47`);
    assert.equal(last.tip, tip);
    assert.deepEqual(drawn(last).fills, ["#ffaf00", "#875f00"], "from the bottom up");
  }
});

/** Each row is how wide the tab is, and the charts in each row of it. At 724 each chart is 340 wide, beside the gap between them and the tab's sides. */
const ACROSS: [width: number, rows: string[][]][] = [
  [724, [["runs-plot", "runs-days-plot"]]],
  [723, [["runs-plot"], ["runs-days-plot"]]],
];
for (const [width, rows] of ACROSS) {
  test(`in a tab ${width} wide the two charts are ${rows.length === 1 ? "side by side" : "one above the other"}`, async () => {
    const { see, answer } = await tab(width);
    world.layout = stack("runs");
    await answer(says(usage()));
    const { ids } = see();
    const found = [...ids.keys()].filter((id) => /^runs-charts-\d+$/.test(id)).map((id) => [...drawn(ids.get(id)).ids.keys()].filter((id) => /-plot$/.test(id)));
    assert.deepEqual(found, rows);
  });
}

test("the chart goes on to now once a minute has passed, also with no new run, and isn't drawn again before", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 15, 10, 37) });
  const { draw, answer, tick } = await tab();
  world.layout = stack("runs");
  await answer(says(usage()));
  /** The tab's timer, after so many seconds. Gives how often that had it drawn again, and the time at the chart's end. */
  const after = async (seconds: number) => {
    t.mock.timers.tick(seconds * 1000);
    const cx = context();
    tick(cx);
    world.reads.at(-1)(says(usage()));
    await Promise.all(cx.spawned);
    return [cx.later.notified, draw()[draw().indexOf("now") + 1]];
  };
  assert.deepEqual(await after(55), [0, "10:37"]);
  assert.deepEqual(await after(5), [1, "10:38"]);
});

test("the Tests view reads the runs as it is opened and then by its timer, but not while another shows or the window is hidden", async () => {
  const { draw, tick } = await tab();
  draw();
  tick();
  assert.equal(world.reads.length, 0, "the terminals show");
  world.layout = stack("runs");
  assert.ok(draw().includes("Looking…"));
  assert.equal(world.reads.length, 1, "it was opened");
  tick();
  assert.equal(world.reads.length, 1, "it waits for the read that goes on");
  world.reads[0]({ code: 0, stdout: JSON.stringify(usage()), stderr: "" });
  await new Promise(setImmediate);
  assert.ok(draw().includes("over 1 run, $0.04 to rent"));
  assert.equal(world.reads.length, 1, "it only draws again");
  world.visible = false;
  tick();
  assert.equal(world.reads.length, 1, "the window is hidden");
  world.visible = true;
  tick();
  assert.equal(world.reads.length, 2);
});

test("the Tests view lists the last runs below the machines, in the order that runs.ts has them", async () => {
  const { see, answer } = await tab();
  world.layout = stack("runs");
  const last = [
    lastRun(null, { waited: 12, waitedLong: true, seconds: 70, cpu: 126, passed: true, tests: 668, card: { id: "LAB-1", title: "A title" } }),
    lastRun(null, { waited: 2, seconds: 80, cpu: 130, passed: false, tests: 670, card: { id: null, title: "A card of my own" } }),
    lastRun(null, { time: new Date(2026, 11, 14, 3, 6).toISOString(), seconds: 124, cpu: 162 }),
  ];
  const texts = await answer(says(usage({ runs: 170, waited: 6, last })));
  assert.deepEqual(texts.slice(texts.indexOf("Test runs")), [
    "Test runs", "the last 3 of 170, 6 waited for a machine",
    "Ended", "Card", "", "Machine", "Waited", "Took", "CPU", "Tests", "Result",
    "09:00", "LAB-1", "A title", "This Mac", "12s", "70s", "126s", "668", "passed",
    "09:00", "", "A card of my own", "This Mac", "2s", "80s", "130s", "670", "failed",
    "03:06", "", "api", "This Mac", "–", "124s", "162s", "–", "–",
  ]);
  const { ids } = see();
  const waits = [0, 1, 2].map((i) => ids.get(`runs-run-${i}-waited`)).map((cell) => [cell.color, "bold" in cell]);
  assert.deepEqual(waits, [["foreground", true], ["dim", false], ["dim", false]], "bright and bold only when it was long");
  const lights = [0, 1, 2].map((i) => ids.get(`runs-run-${i}-light`)).map((light) => light && drawn(light).fills);
  assert.deepEqual(lights, [["accent"], [], undefined], "filled, empty, and none");
});

/** Each row is how runs.ts ended, what the tab says, and whether it has the chart, which would pass for idle machines when the runs couldn't be read. */
const SAYS: [what: string, said: object, text: string, chart: boolean][] = [
  ["no run has been counted", says(usage({ since: null, hours: 0, runs: 0, rent: 0, machines: [], last: [] })), "No run of the tests has been counted yet. From now on, each hive test is.", true],
  ["the runs can't be read", { code: 1, stdout: "", stderr: "node:fs:1\n\nError: EACCES: permission denied, open 'compute.jsonl'\n    at open" }, "Couldn't read the runs: EACCES: permission denied, open 'compute.jsonl'", false],
];
for (const [what, said, text, chart] of SAYS) {
  test(`the Tests view says so when ${what}`, async () => {
    const { see, answer } = await tab();
    world.layout = stack("runs");
    assert.deepEqual((await answer(said)).slice(-1), [text]);
    assert.equal(see().ids.has("runs-bar-47"), chart);
  });
}

/** Each row is a view, its part of the stack, and the file and the class that draw it. The Dashboard has a case of its own above. */
const VIEWS: [what: string, part: string, file: string, name: string][] = [
  ["the Space tab", "space", "space.js", "SpaceView"],
  ["the Routines tab", "routines", "routineview.js", "RoutinesView"],
  ["the Tests view", "runs", "runs.js", "RunsView"],
  ["the Machines tab", "machines", "machines.js", "MachinesView"],
  ["the Rented tab", "rented", "rented.js", "RentedView"],
  ["the Factories tab", "factories", "factories.js", "FactoriesView"],
  ["the pixel hive", "pixel", "pixel.js", "PixelHive"],
];
for (const [what, part, file, name] of VIEWS) {
  test(`going to another of Herdr's tabs shows the terminals again in place of ${what}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack(part), tabs: [{ id: "t1", active: true }] });
    const view = new (await import(`../../herdr/mods/hive/${file}`))[name](context());
    const draw = () => void view.draw(THEME, false, 800, 600, context());
    draw();
    assert.deepEqual(world.runs, []);
    world.tabs = [{ id: "t2", active: true }];
    draw();
    assert.deepEqual(world.runs, [asksFor("work")]);
  });
}

test("the bees of the pixel hive have more or fewer small bees at the next draw after the cards were read with other numbers of open subagents", async () => {
  fakeHerdr();
  newWorld({ layout: stack("pixel"), tabs: [{ id: "t1", active: true }] });
  const { PixelHive }: any = await import("../../herdr/mods/hive/pixel.js");
  const view = new PixelHive(context());
  /** The pictures of the bees around the hive, each with its place, once the cards were read with these numbers. */
  const bees = (...open: number[]) => {
    world.kept["hive-seen"] = { cards: [{ status: "Stuck", asks: null, resume: null, subagents: 1 }, ...open.map((subagents) => ({ status: "Working", asks: null, subagents }))] };
    const pictures = (node: any): any[] => (node === null || typeof node !== "object" ? [] : "file" in node ? [node.file] : node.kids.flatMap(pictures));
    return pictures(view.draw(THEME, false, 800, 600, context())).filter((file) => /(bee|furious)-\d/.test(file)).map((file) => file.replace("mods/hive/pixel/", ""));
  };
  assert.deepEqual(bees(0, 3), ["furious-1.gif", "bee-2.gif", "bee-3-with-3.gif"]);
  assert.deepEqual(bees(1, 2), ["furious-1.gif", "bee-2-with-1.gif", "bee-3-with-2.gif"]);
  assert.deepEqual(bees(4, 0), ["furious-1.gif", "bee-2-with-3.gif", "bee-3.gif"]);
});

/** A factory's graph of one step, as graphOf gives it, and what its flowchart says below its name. */
const ONE = {
  name: "One",
  steps: [{ name: "build", agent: "foreman", main: true, model: "opus", web: false, may: "change", card: "", gates: [] }],
  starts: [{ step: "build" }],
  edges: [{ from: "build", to: "end" }],
};
const ONE_DRAWN = ["start", "end", "build", "foreman", "main session", "opus"];
/** A graph with a label on an edge between two steps, and on one from a step to itself, which is a chip. */
const BY_LABEL = {
  name: "By label",
  steps: ["triage", "fast", "plan"].map((name) => ({ ...ONE.steps[0]!, name })),
  starts: [{ step: "triage" }],
  edges: [
    { from: "triage", to: "fast", label: "Flow/fast", when: "It is clear." },
    { from: "triage", to: "plan" },
    { from: "fast", to: "end" },
    { from: "plan", to: "plan", label: "Flow/again", when: "It fails." },
    { from: "plan", to: "end", when: "It holds." },
  ],
};
const CLICK = "Click a factory to draw it";
/** The button below the groups that starts a chat to make a space. */
const NEW = "New space…";
/** What factories.ts says of a factory, as `hive factories --json` has it, with `more` on top. */
const factory = (name: string, whose: "space" | "hive", more: object = {}) => ({ name, whose, folder: `/f/${whose}/${name}`, called: `${whose}'s ${name}`, used: false, graph: ONE, ...more });
const space = (name: string, more: object = {}) => ({
  name,
  folder: `/spaces/${name}`,
  uses: { written: "default", name: "default", whose: "hive", folder: "/f/hive/default", called: "hive's factory default" },
  factories: [factory("default", "hive", { used: true })],
  ...more,
});
/** What a space's group says when it uses hive's default and has none of its own. */
const plain = (name: string) => [name, `/spaces/${name}`, "Change…", "Uses hive's factory default", "●", "default", "hive's", "in use"];
const UNREADABLE = "Couldn't read the factories: hive can't read your spaces: EACCES: permission denied";
const NOT_JSON = `Couldn't read the factories: ${(() => {
  try {
    return JSON.parse("not json");
  } catch (error) {
    return (error as Error).message;
  }
})()}`;

/** The graph of a factory with a step that has steps of its own worker inside it. */
const AUDITED_GRAPH = (() => {
  const folder = mkdtempSync(path.join(tmpdir(), "hive-graph-"));
  try {
    return graphOf(readFactory(nested(folder, AUDITED)));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
})();

/** Each row is the label of the space of the repo you are in, how factories.ts ended, what the tab says, and which of that is in red. */
const FACTORIES: [what: string, label: string | null, said: object, texts: string[], red: string[]][] = [
  [
    "spaces are in hive's order, with the current one first, and below them the factory it uses",
    "Space/hive",
    says({ spaces: [space("api"), space("hive"), space("web")] }),
    [...plain("hive"), ...plain("api"), ...plain("web"), NEW, "hive's default", ...ONE_DRAWN],
    [],
  ],
  ["no space is the current one", "Space/gone", says({ spaces: [space("api"), space("hive")] }), [...plain("api"), ...plain("hive"), NEW, CLICK], []],
  [
    "the current space uses hive's default, drawn with each step, badge, way in and when",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: graphOf(readFactory("test/fixture/factory")) })] })] }),
    [
      ...plain("acme"),
      NEW,
      "hive's default",
      "start",
      "end",
      ...["research", "foreman", "main session", "fable", "web", "may: edit"],
      ...["fast", "foreman", "main session", "opus"],
      ...["plan", "foreman", "main session", "opus"],
      ...["build", "foreman", "main session", "opus"],
      ...["review", "reviewer", "fresh session", "opus", "may: read"],
      ...["qa", "foreman", "main session", "opus"],
      ...["pr", "foreman", "main session", "sonnet", "card Flow/fast"],
      "Flow/research",
      "Flow/fast",
      "The human approved something.",
      "The human approved nothing.",
      "Nothing must be fixed.",
      "Every item that shows in the app was seen to work, or there was nothing to try.",
      "The pull request is open and has all of the work.",
      "Something must be fixed.",
      "An item didn't work.",
      "You settled a conflict, fixed a failed check or made the changes of the human's review, and have not pushed it.",
    ],
    [],
  ],
  [
    "a label leads to a step from another step, and from a step back to itself",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: BY_LABEL })] })] }),
    [
      ...plain("acme"),
      NEW,
      "hive's default",
      "start",
      "end",
      ...["triage", "foreman", "main session", "opus"],
      ...["fast", "foreman", "main session", "opus"],
      ...["plan", "foreman", "main session", "opus", "back to plan: Flow/again · It fails."],
      "Flow/fast · It is clear.",
      "It holds.",
    ],
    [],
  ],
  [
    "the factory in use has a step with steps inside it, whose worker shares one session among its own there",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: AUDITED_GRAPH })] })] }),
    [
      ...plain("acme"),
      NEW,
      "hive's default",
      "start",
      "end",
      ...["triage", "lead", "main session", "opus"],
      ...["first", "auditor", "shared session", "opus", "may: read"],
      ...["count", "checker", "fresh session", "opus", "may: read"],
      ...["second", "auditor", "shared session", "opus", "may: read"],
      ...["release", "lead", "main session", "opus"],
      "It is out.",
      "It needs another audit.",
    ],
    [],
  ],
  [
    "the factory that the current space uses can't be used, so its problems are where the chart would be",
    "Space/acme",
    says({ spaces: [space("acme", { factories: [factory("default", "hive", { used: true, graph: undefined, problems: ["factory.yaml: isn't YAML"] })] })] }),
    [...plain("acme"), "can't be used", "- factory.yaml: isn't YAML", NEW, "hive's default", "can't be used", "- factory.yaml: isn't YAML"],
    ["can't be used", "- factory.yaml: isn't YAML", "can't be used", "- factory.yaml: isn't YAML"],
  ],
  [
    "a space uses its own factory, which hides hive's of the same name",
    null,
    says({
      spaces: [
        space("acme", {
          uses: { written: "default", name: "default", whose: "space", folder: "/f/space/default", called: "the space acme's factory default" },
          factories: [factory("default", "space", { used: true, hides: true }), factory("small", "space"), factory("default", "hive")],
        }),
      ],
    }),
    ["acme", "/spaces/acme", "Change…", "Uses the space acme's factory default", "●", "default", "the space's", "in use", "small", "the space's", "default", "hive's", "the space's own default hides it", NEW, CLICK],
    [],
  ],
  [
    "a space can't be used",
    null,
    says({ spaces: [space("acme", { uses: undefined, problem: "/spaces/acme/hive.yaml isn't there", factories: [factory("default", "hive")] }), space("good")] }),
    ["acme", "/spaces/acme", "Fix in chat", "/spaces/acme/hive.yaml isn't there", "default", "hive's", ...plain("good"), NEW, CLICK],
    ["/spaces/acme/hive.yaml isn't there"],
  ],
  [
    "a factory can't be used, and the others still draw",
    null,
    says({
      spaces: [
        space("acme", { factories: [factory("broken", "space", { graph: undefined, problems: ["factory.yaml: isn't YAML", "steps: has none"] }), factory("default", "hive", { used: true })] }),
        space("good"),
      ],
    }),
    ["acme", "/spaces/acme", "Change…", "Uses hive's factory default", "broken", "the space's", "can't be used", "- factory.yaml: isn't YAML", "- steps: has none", "●", "default", "hive's", "in use", ...plain("good"), NEW, CLICK],
    ["can't be used", "- factory.yaml: isn't YAML", "- steps: has none"],
  ],
  ["there are no spaces", null, says({ spaces: [] }), ["There are no spaces in ~/.hive/spaces.", NEW], []],
  ["the spaces can't be read", null, { code: 1, stdout: "", stderr: "node:fs:1\n\nHiveError: hive can't read your spaces: EACCES: permission denied\n    at listSpaces" }, [UNREADABLE, NEW], [UNREADABLE]],
  ["factories.ts prints no JSON", null, { code: 0, stdout: "not json", stderr: "" }, [NOT_JSON, NEW], [NOT_JSON]],
];
for (const [what, label, said, texts, red] of FACTORIES) {
  test(`the Factories tab draws what factories.ts says when ${what}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("factories"), tabs: [{ id: "t1", active: true }], kept: { "hive-seen": { label } } });
    const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js"); // TypeScript takes it for factories.ts, which is beside it.
    const view = new FactoriesView(context());
    const draw = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx)).texts;
    const cx = context();
    assert.deepEqual(draw(cx).map(({ text }) => text), ["Looking…"]);
    assert.deepEqual(world.asked, [["node", ["/home/herdr/mods/hive/factories.ts"]]]);
    world.reads.shift()(said);
    await Promise.all(cx.spawned);
    const shown = draw();
    assert.deepEqual(shown.map(({ text }) => text), texts);
    if (texts.includes("Fix in chat")) {
      const ids = drawn(view.draw(THEME, false, 800, 600, context())).ids;
      assert.ok(ids.has("factories-acme-fix") && !ids.has("factories-acme-change"), "a space that can start no card has Fix in chat in place of Change…");
    }
    if (texts.includes("shared session")) {
      const tips = [...drawn(view.draw(THEME, false, 800, 600, context())).ids].filter(([id]) => String(id).endsWith("-session")).map(([, { tip }]) => tip);
      assert.deepEqual(tips, Array(2).fill("auditor carries on its session within audit"));
    }
    assert.deepEqual(shown.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
  });
}

/** A space's own factory with a graph of its own, unlike ONE's. */
const SMALL = {
  name: "Small",
  steps: [
    { name: "draft", agent: "writer", main: true, model: "sonnet", web: false, may: "change", card: "", gates: [] },
    { name: "check", agent: "checker", main: false, model: "opus", web: false, may: "read", card: "", gates: [] },
  ],
  starts: [{ step: "draft" }],
  edges: [{ from: "draft", to: "check" }, { from: "check", to: "end", when: "It passed." }],
};
const SMALL_DRAWN = ["space's small", "start", "end", "draft", "writer", "main session", "sonnet", "check", "checker", "fresh session", "opus", "may: read", "It passed."];
/** The current space acme, with its own small and broken and hive's default in use, and other, which uses the same default of hive's. */
const CLICKED = (mine = [factory("small", "space", { graph: SMALL }), factory("broken", "space", { graph: undefined, problems: ["factory.yaml: isn't YAML"] })]) =>
  says({ spaces: [space("acme", { factories: [...mine, factory("default", "hive", { used: true })] }), space("other")] });
const IN_USE = ["factories-acme-factory-2", "factories-other-factory-0"];

/** Each row is the factory clicked, what each read after the click says, what the chart then says, which of that is in red, and the rows marked as the one drawn. */
const CLICKS: [what: string, row: string, after: object[], chart: string[], red: string[], marked: string[]][] = [
  ["a space's own factory is drawn with its own steps", "factories-acme-factory-0", [], SMALL_DRAWN, [], ["factories-acme-factory-0"]],
  ["a factory that can't be used shows its problems in place of the chart", "factories-acme-factory-1", [], ["space's broken", "can't be used", "- factory.yaml: isn't YAML"], ["can't be used", "- factory.yaml: isn't YAML"], ["factories-acme-factory-1"]],
  ["a chosen factory stays after another read", "factories-acme-factory-0", [CLICKED()], SMALL_DRAWN, [], ["factories-acme-factory-0"]],
  ["a chosen factory that is gone falls back to the one in use, and isn't drawn again when it comes back", "factories-acme-factory-0", [CLICKED([]), CLICKED()], ["hive's default", ...ONE_DRAWN], [], IN_USE],
];
for (const [what, clicked, after, chart, red, marked] of CLICKS) {
  test(`a click on a factory in the Factories tab: ${what}, and the tab changes nothing`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("factories"), tabs: [{ id: "t1", active: true }], kept: { "hive-seen": { label: "Space/acme" } } });
    const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js");
    const start = context();
    const view = new FactoriesView(start);
    const see = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx)).ids;
    /** The words of each space's group, and the rows marked as the one drawn. */
    const listed = (ids: Map<string, any>) => ["factories-acme", "factories-other"].map((id) => drawn(ids.get(id)).texts.map(({ text }) => text));
    const marks = (ids: Map<string, any>) => [...ids.keys()].filter((id) => /^factories-\w+-factory-\d+$/.test(id) && ids.get(id).fill === "selected");
    const cx = context();
    see(cx);
    world.reads.shift()(CLICKED());
    await Promise.all(cx.spawned);
    const before = see();
    assert.deepEqual(drawn(before.get("factories-chart")).texts.map(({ text }) => text), ["hive's default", ...ONE_DRAWN]);
    assert.deepEqual(marks(before), IN_USE, "the one in use is drawn at first");

    const click = context();
    before.get(clicked).click(undefined, click);
    assert.equal(click.notified, 1);
    for (const said of after) {
      const tick = context();
      start.timers[0]!.tick(tick);
      world.reads.shift()(said);
      await Promise.all(tick.spawned);
    }
    const ids = see();
    if (after.length === 0) assert.deepEqual(listed(ids), listed(before), "the list still draws as it did");
    const texts = drawn(ids.get("factories-chart")).texts;
    assert.deepEqual(texts.map(({ text }) => text), chart);
    assert.deepEqual(texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
    assert.deepEqual(marks(ids), marked);
    assert.deepEqual(world.runs, []);
    assert.deepEqual(world.hcs, [], "it starts no chat");
    assert.deepEqual(world.asked, Array.from({ length: 1 + after.length }, () => ["node", ["/home/herdr/mods/hive/factories.ts"]]), "it only reads the factories");
  });
}

/** The folder of the Herdr space you are in, which is no space's in ~/.hive/spaces. */
const HERDR_FOLDER = "/code/shop";
const herdrSpace = (more: object = {}) => ({ id: "s1", name: "shop", active: true, folder: HERDR_FOLDER, tabs: [{ id: "t1", active: true }], ...more });
const CHANGE = "Claude Code in this space's folder, to change it with hive space";

const FIX = "Claude Code in this space's folder, told why no card of it starts, to fix it with hive space";
/** Why no card of the space other starts, in hive's words, with what a shell would change if it read it as part of a command. */
const REASON = `The space other has no repo: "/spaces/other/repos" is empty. Add one with \`hive space repo other <folder>\`, not $(ln -s).`;
/** As CLICKED, with other a space that can start no card. */
const BROKEN = says({ spaces: [space("acme"), space("other", { uses: undefined, problem: REASON, factories: [factory("default", "hive")] })] });

const NEW_SPACE = "Claude Code in this Herdr space's folder, to make a hive space for its repo with hive space new";
const FIRST_NEW = "I want to make a new hive space.";
const AWAY = "Chats run only on this computer, and this space is on another one.";
const NONE_OPEN = "Open a space to chat in it.";

/** Each row is the Herdr space, the id of the button clicked, what it says when pointed at, which is CHANGE, FIX or NEW_SPACE when a click starts a chat, what was read of the spaces, and the folder that the chat starts in and its first message, when it starts one. */
const CHANGES: [what: string, herdr: object, button: string, tip: string, said: object, folder?: string, first?: string][] = [
  ["Change… of the current space", herdrSpace(), "factories-acme-change", CHANGE, CLICKED(), "/spaces/acme", ""],
  ["Change… of another space", herdrSpace(), "factories-other-change", CHANGE, CLICKED(), "/spaces/other", ""],
  ["Change… of any space, with the Herdr space on another computer", herdrSpace({ machine: "you@mini-1" }), "factories-other-change", AWAY, CLICKED()],
  ["Change… of any space, with no Herdr space open", herdrSpace({ active: false }), "factories-other-change", NONE_OPEN, CLICKED()],
  ["Fix in chat of a space that can start no card", herdrSpace(), "factories-other-fix", FIX, BROKEN, "/spaces/other", REASON],
  ["Fix in chat of any space, with the Herdr space on another computer", herdrSpace({ machine: "you@mini-1" }), "factories-other-fix", AWAY, BROKEN],
  ["Fix in chat of any space, with no Herdr space open", herdrSpace({ active: false }), "factories-other-fix", NONE_OPEN, BROKEN],
  ["New space…, with no spaces yet", herdrSpace(), "factories-new-space", NEW_SPACE, says({ spaces: [] }), HERDR_FOLDER, FIRST_NEW],
  ["New space…, with the Herdr space on another computer", herdrSpace({ machine: "you@mini-1" }), "factories-new-space", AWAY, CLICKED()],
  ["New space…, with no Herdr space open", herdrSpace({ active: false }), "factories-new-space", NONE_OPEN, CLICKED()],
];
for (const [what, herdr, id, tip, said, folder, first] of CHANGES) {
  const starts = folder !== undefined;
  test(`a click on ${what} in the Factories tab ${starts ? "starts a chat in its folder, in the Chat section of the Herdr space you are in" : "is dimmed and starts nothing"}`, async () => {
    fakeHerdr();
    newWorld({ layout: stack("factories"), spaces: [herdr], kept: { "hive-seen": { label: "Space/acme" } } });
    const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js");
    const view = new FactoriesView(context());
    const see = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx)).ids;
    const cx = context();
    see(cx);
    world.reads.shift()(said);
    await Promise.all(cx.spawned);
    const button = see().get(id);
    assert.equal(button.tip, tip);
    const read = ["node", ["/home/herdr/mods/hive/factories.ts"]];
    if (!starts) {
      assert.equal(button.color, "dim");
      const press = context();
      button.click({}, press);
      assert.deepEqual(press.spawned, [], "a click does nothing");
      assert.deepEqual(world.asked, [read]);
      assert.deepEqual(world.hcs, []);
      return;
    }

    const press = context();
    button.click({}, press);
    press.open = false;
    see().get(id).click({}, context());
    assert.deepEqual(world.asked, [read, ["node", ["/home/herdr/mods/hive/cards.ts", folder], { timeout: 10_000 }]], "a second click while it starts reads nothing more");
    world.reads.shift()({ code: 0, stdout: JSON.stringify({ repo: null, label: null, cards: [], watch: null, start: null, space: folder, noRepo: null }), stderr: "" });
    await Promise.all(press.spawned);

    assert.equal(world.hcs.length, 1);
    const [args] = world.hcs[0];
    assert.deepEqual(args.slice(0, 8), ["run", "--bg", "--json", "--no-parent", "--cwd", folder, "--label", `hive.chat=${HERDR_FOLDER}`]);
    assert.equal(args.at(-1), first, "Fix in chat's first message is the reason, just as the group shows it, New space…'s says that a space is wanted, and Change… gives none");
    assert.deepEqual(world.kept["hive-chats"], { [HERDR_FOLDER]: "t1" });
    assert.deepEqual(world.written, [], "the tab writes nothing");
    assert.ok(!drawn(view.draw(THEME, false, 800, 600, context())).texts.some(({ text }) => text.startsWith("Couldn't start a chat")));
  });
}

test("a chat that Change… can't start says why in red below the groups, and the next click tries again", async () => {
  fakeHerdr();
  newWorld({ layout: stack("factories"), spaces: [herdrSpace()], kept: { "hive-seen": { label: "Space/acme" } }, hcEnds: { code: 1, stdout: "", stderr: "no room\n" } });
  const { FactoriesView }: any = await import("../../herdr/mods/hive/factories.js");
  const view = new FactoriesView(context());
  const see = (cx = context()) => drawn(view.draw(THEME, false, 800, 600, cx));
  const cx = context();
  see(cx);
  world.reads.shift()(CLICKED());
  await Promise.all(cx.spawned);
  const press = context();
  see().ids.get("factories-other-change").click({}, press);
  press.open = false;
  world.reads.shift()({ code: 1, stdout: "", stderr: "" });
  await Promise.all(press.spawned);

  const { texts } = see();
  assert.deepEqual(texts.at(-1), { text: "Couldn't start a chat: no room", color: "ansi1" }, "it is in red below the groups and the chart");
  assert.equal(world.kept["hive-chats"], undefined);
  see().ids.get("factories-other-change").click({}, context());
  assert.equal(world.asked.length, 3, "the next click tries again");
});

// The Dev tile of the layout hive-v3, at the bottom right, under Services: a row for each dev
// instance that the repo you are in names under dev in its hive.yaml, with a button that
// starts or stops it, as dev.js does. In the folder of a space with several repos, it has the
// rows of all of them, each with its repo's name. With ALL chosen in the space selector, it
// goes on with the space that you are in.
//
// main.js reads the instances, in the block at the left of the head row, and shares them,
// which has this drawn again. The tile itself looks every 5 seconds whether those that it
// started still run, and only while there are any.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, spaces } from "herdr";
import { commandOf, devLine, isNoted, lookAtDev, startDev, stopDev } from "./dev.js";
import { plain } from "./plain.js";
import { seen } from "./seen.js";
import { small } from "./switch.js";
import { frame } from "./tile.js";
import { STARTS_MS, STOPS_MS } from "./watching.js";

const LOOK_MS = 5000;

/** How high a row is, and how far apart two are. Four fit in the tile. */
const ROW_HIGH = 21;
const ROW_GAP = 2;

const NONE = "No dev instances. Name them under dev in the repo's hive.yaml.";

export class DevTile {
  busy = false;

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOK_MS, (cx) => this.look(cx));
    this.look(cx);
  }

  /** Looks at what was started, also while the window can't be seen, so that an instance is found before anything else runs in its tab. */
  look(cx) {
    if (this.busy || !isNoted()) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        await lookAtDev();
      } finally {
        this.busy = false;
      }
      cx.notify();
    });
  }

  draw(t) {
    const now = Date.now();
    return tile(t, seen(), ({ folder, name }) => devLine(folder, name, now), isHere() ? pressOn : undefined);
  }
}

/** Whether what was read is of the space that you are in. It isn't just after you go to another one. */
const isHere = () => seen().space !== undefined && seen().space === spaces().find(({ active }) => active)?.id;

/** A click on `button` in the row of an instance. It goes by how that stands now, since a click can come before the button is drawn as dimmed or as the other one. */
function pressOn({ folder, name }, button, cx) {
  const line = devLine(folder, name, Date.now());
  if (!isHere() || !line.can || line.button !== button) return;
  const done = button === "Start" ? startDev(folder, name) : stopDev(folder, name); // Not in the spawn, so that it is noted before a second click.
  cx.spawn(async (cx) => {
    await done; // Why it failed is in the row.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

/** What the tile has of what the panel last read: the instances, each with its repo's name, or null, and its folder, `whys`, the reasons why some can't be read, each `calm` or not, and `says`, what stands there with neither, with a `tip` if there is more to say. */
function contentOf({ dev, noRepo, problem, away }) {
  const rows = (dev ?? []).flatMap(({ repo, folder, instances }) => instances.map(({ name }) => ({ repo: repo && plain(repo), folder, name })));
  const whys = [
    ...(problem ? [{ text: `Couldn't read the dev instances: ${problem}`, calm: Boolean(away) }] : []),
    ...(dev ?? []).filter((one) => one.problem !== null).map((one) => ({ text: `Couldn't read dev in hive.yaml: ${one.repo === null ? "" : `${plain(one.repo)}: `}${one.problem}`, calm: false })),
  ];
  if (dev === undefined) return { rows, whys, says: "Looking…" };
  return dev === null ? { rows, whys, says: "No repo.", tip: noRepo ?? undefined } : { rows, whys, says: NONE };
}

/** The tile, for what was read, as `seen` has it. `lineOf` gives how an instance stands, as devLine does, and `press` takes a click, if there can be one. */
function tile(t, read, lineOf, press) {
  const { rows, whys, says, tip } = contentOf(read);
  return frame(t, "dev-tile").gap(7)
    .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Dev"))
    .when(rows.length + whys.length > 0, (el) => el.child(v_flex().id("dev-tile-scroll").flex_1().min_h(0).gap(ROW_GAP).overflow_y_scrollbar()
      .children(whys.map(({ text, calm }, i) => div().id(`dev-tile-why-${i}`).flex_none().w_full().max_h(30).overflow_hidden().text_size(11).line_height(1.35).text_color(calm ? t.dim : t.ansi1).tooltip(text).child(text)))
      .children(rows.map((one, i) => row(t, one, i, lineOf(one), press)))))
    .when(rows.length + whys.length === 0, (el) => el.child(div().id("dev-tile-none").flex_none().text_color(t.dim).when(tip !== undefined, (el) => el.tooltip(tip)).child(says)));
}

/** The row of an instance on one line: its repo's name, when there are several, its own, why the last press failed, which gives way first, and the button. */
function row(t, one, i, { button, can, why }, press) {
  const { repo, name } = one;
  const cut = (part, text) => div().id(`dev-tile-${part}-${i}`).truncate().tooltip(text).child(text);
  const tip = button === "Stop" ? `Interrupt ${commandOf(name)}, as Ctrl-C does` : `Run ${commandOf(name)} in a tab of its own`;
  const takes = can && press !== undefined;
  return h_flex().id(`dev-tile-row-${i}`).flex_none().w_full().h(ROW_HIGH).gap(8).items_center().text_size(11)
    .when(repo !== null, (el) => el.child(cut("repo", repo).flex_none().max_w(110).text_color(t.dim)))
    .child(cut("name", name ?? "dev").flex_none().max_w(140).font_semibold().text_color(t.foreground))
    .child(why === null ? div().flex_1() : cut("failed", why).flex_1().min_w(0).text_color(t.ansi1))
    .child(div().flex_none().child(small(t, `dev-tile-press-${i}`, button, takes ? tip : undefined, takes ? (_event, cx) => press(one, button, cx) : undefined)));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const one = (...names) => ({ repo: null, folder: "/code/api", instances: names.map((name) => ({ name, url: null })), problem: null });
const WRONG = "two entries have the name web";
const SEVERAL = [{ ...one(null, "a-dev-instance-with-a-long-name"), repo: "a-repo-with-a-long-name" }, { repo: "web", folder: "/code/web", instances: [], problem: WRONG }, { repo: "docs", folder: null, instances: [], problem: "fatal: detected dubious ownership" }];
const SAMPLES = [
  {},
  { dev: [one(null, "start", "stop", "starting", "stopping", "failed")] },
  { dev: [one()] },
  { dev: [{ ...one(), problem: WRONG }] },
  { dev: null, noRepo: "The space has no repo." },
  { dev: null },
  { dev: SEVERAL },
  { dev: [one("stop")], problem: "node ended with 1" },
  { problem: "this space is on another computer", away: true },
];
const LINES = {
  stop: { button: "Stop", can: true, why: null },
  starting: { button: "Start", can: false, why: null },
  stopping: { button: "Stop", can: false, why: null },
  failed: { button: "Start", can: true, why: "Couldn't open a tab: the space is gone, and this is long enough to be cut" },
};

export function samples(t) {
  return SAMPLES.map((read, i) => div().id(`dev-tile-sample-${i}`).w(420).h(140).flex_none().child(tile(t, read, ({ name }) => LINES[name] ?? { button: "Start", can: true, why: null }, () => {})));
}

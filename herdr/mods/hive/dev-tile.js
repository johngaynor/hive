// The Dev tile of the layout hive-v3, at the bottom right, under Services: a row for each dev
// instance that the repo you are in names under dev in its hive.yaml, with a button that
// starts or stops it, as dev.js does. In the folder of a space with several repos, it has the
// rows of all of them, each with its repo's name. With ALL chosen in the space selector, it
// goes on with the space that you are in.
//
// main.js reads the instances, in the block at the left of the head row, and shares them,
// which has this drawn again. The tile itself looks every 5 seconds whether those that it
// started still run, and only while there are any.
//
// An instance with a URL also has a light, which is green while the URL's port answers, and
// the URL, which a click opens in the browser. Every 5 seconds, and only while Overview
// shows and the window can be seen, the tile has ports.ts look at those ports. One that
// answers with nothing that runs in a tab of hive's for its row counts as started outside
// hive, and its row then says up in place of a button. That also holds for a server that a
// start left running after it ended, and for a row whose port is another instance's.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces, window } from "herdr";
import { commandOf, devLine, isNoted, lookAtDev, startDev, startedNow, stopDev } from "./dev.js";
import { plain } from "./plain.js";
import { seen } from "./seen.js";
import { small } from "./switch.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";
import { STARTS_MS, STOPS_MS } from "./watching.js";

const LOOK_MS = 5000;

/** How high a row is, and how far apart two are. Four fit in the tile. */
const ROW_HIGH = 21;
const ROW_GAP = 2;

const NONE = "No dev instances. Name them under dev in the repo's hive.yaml.";

const OUTSIDE = "Started outside hive, so stop it where it runs.";

export class DevTile {
  busy = false;
  /** Whether ports.ts runs, and the URLs that it was last asked about, as JSON. */
  asking = false;
  asked = "[]";
  /** Whether Overview showed and the window could be seen when that was last looked at. */
  on = false;
  /** What the last look at the ports gave: the URLs that answered, and what tells which instances were started here as it began. */
  ports = { up: [], wasStarted: () => false };

  constructor(cx) {
    if (checking()) return;
    cx.timer.every(LOOK_MS, (cx) => this.look(cx));
    this.look(cx);
  }

  /** Looks at what was started, also while the window can't be seen, so that an instance is found before anything else runs in its tab, and then at the ports. */
  look(cx) {
    const wasStarted = startedNow(); // Before this look finds that one has ended, since its port can go on answering for a moment.
    if (this.busy || !isNoted()) return this.lookAtPorts(cx, true, wasStarted);
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        await lookAtDev();
      } finally {
        this.busy = false;
      }
      cx.notify();
      this.lookAtPorts(cx, true, wasStarted);
    });
  }

  /** Looks at the ports when it is time to: when `timed`, or at once when Overview has just come to show, or the window, or other URLs. */
  lookAtPorts(cx, timed, wasStarted = startedNow()) {
    const wasOn = this.on;
    this.on = v3View() === "overview" && window()?.visible !== false;
    if (!this.on || this.asking) return;
    const urls = [...new Set(rowsOf(seen()).map(({ url }) => url).filter((url) => url !== null))];
    const asked = JSON.stringify(urls);
    if (!timed && wasOn && asked === this.asked) return;
    this.asked = asked;
    if (urls.length === 0) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      let up = []; // When the look fails, what answered before it doesn't pass for up.
      try {
        up = JSON.parse((await exec("node", [`${appHome()}/mods/hive/ports.ts`, ...urls])).stdout); // Whatever it ended with, since it can end itself by a signal once it has printed.
      } catch {}
      this.asking = false;
      const before = this.drawn();
      this.ports = { up, wasStarted };
      if (this.drawn() !== before) cx.notify(); // It has the whole window drawn again.
      this.lookAtPorts(cx, false); // Other URLs can have come meanwhile.
    });
  }

  /** What the last look at the ports has the rows show, as text. */
  drawn() {
    return JSON.stringify(rowsOf(seen()).map((one) => this.lineOf(one)).map(({ up, outside }) => [up, outside]));
  }

  /** How an instance stands, as devLine gives it, with whether its port is `up`, and whether it is so with nothing started here, as `outside`. Right after one that was started here has ended, it isn't, until the next look. */
  lineOf({ folder, name, url }) {
    const line = devLine(folder, name, Date.now());
    const up = url !== null && this.ports.up.includes(url);
    return { ...line, up, outside: up && !line.started && !this.ports.wasStarted(folder, name) };
  }

  draw(t, _narrow, _width, _height, cx) {
    this.lookAtPorts(cx, false);
    return tile(t, seen(), (one) => this.lineOf(one), isHere() ? (one, button, cx) => pressOn(one, button, this.lineOf(one), cx) : undefined);
  }
}

/** Whether what was read is of the space that you are in. It isn't just after you go to another one. */
const isHere = () => seen().space !== undefined && seen().space === spaces().find(({ active }) => active)?.id;

/** A click on a URL, which opens it in the default browser. */
function openUrl(url, cx) {
  cx.spawn(async () => {
    await exec("open", [url]).catch(() => {});
  });
}

/** A click on `button` in the row of an instance. It goes by how that stands now, as `line`, since a click can come before the button is drawn as dimmed, as the other one or as up. */
function pressOn({ folder, name }, button, line, cx) {
  if (!isHere() || line.outside || !line.can || line.button !== button) return;
  const done = button === "Start" ? startDev(folder, name) : stopDev(folder, name); // Not in the spawn, so that it is noted before a second click.
  cx.spawn(async (cx) => {
    await done; // Why it failed is in the row.
    cx.notify();
  });
  cx.notify();
  cx.timer.after(button === "Start" ? STARTS_MS : STOPS_MS, (cx) => cx.notify());
}

/** The instances of what the panel last read, each with its repo's name, or null, its folder, and its name and its URL, each null for none. */
const rowsOf = ({ dev }) => (dev ?? []).flatMap(({ repo, folder, instances }) => instances.map(({ name, url }) => ({ repo: repo && plain(repo), folder, name, url })));

/** What the tile has of what the panel last read: the instances, as rowsOf gives them, `whys`, the reasons why some can't be read, each `calm` or not, and `says`, what stands there with neither, with a `tip` if there is more to say. */
function contentOf({ dev, noRepo, problem, away }) {
  const rows = rowsOf({ dev });
  const whys = [
    ...(problem ? [{ text: `Couldn't read the dev instances: ${problem}`, calm: Boolean(away) }] : []),
    ...(dev ?? []).filter((one) => one.problem !== null).map((one) => ({ text: `Couldn't read dev in hive.yaml: ${one.repo === null ? "" : `${plain(one.repo)}: `}${one.problem}`, calm: false })),
  ];
  if (dev === undefined) return { rows, whys, says: "Looking…" };
  return dev === null ? { rows, whys, says: "No repo.", tip: noRepo ?? undefined } : { rows, whys, says: NONE };
}

/** The tile, for what was read, as `seen` has it. `lineOf` gives how an instance stands, as the tile's own does, and `press` takes a click, if there can be one. */
function tile(t, read, lineOf, press) {
  const { rows, whys, says, tip } = contentOf(read);
  return frame(t, "dev-tile").gap(7)
    .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Dev"))
    .when(rows.length + whys.length > 0, (el) => el.child(v_flex().id("dev-tile-scroll").flex_1().min_h(0).gap(ROW_GAP).overflow_y_scrollbar()
      .children(whys.map(({ text, calm }, i) => div().id(`dev-tile-why-${i}`).flex_none().w_full().max_h(30).overflow_hidden().text_size(11).line_height(1.35).text_color(calm ? t.dim : t.ansi1).tooltip(text).child(text)))
      .children(rows.map((one, i) => row(t, one, i, lineOf(one), press)))))
    .when(rows.length + whys.length === 0, (el) => el.child(div().id("dev-tile-none").flex_none().text_color(t.dim).when(tip !== undefined, (el) => el.tooltip(tip)).child(says)));
}

/** How wide a URL is at most beside why the last press failed. */
const URL_WIDE = 110;

/** The row of an instance on one line: its light, in a column that stays empty with no URL, its repo's name, when there are several, its own, its URL, why the last press failed, and the button, or that it is up with none. */
function row(t, one, i, { button, can, why: failed, up, outside }, press) {
  const { repo, name, url } = one;
  const why = outside ? null : failed;
  const cut =(part, text) => div().id(`dev-tile-${part}-${i}`).truncate().tooltip(text).child(text);
  const tip = button === "Stop" ? `Interrupt ${commandOf(name)}, as Ctrl-C does` : `Run ${commandOf(name)} in a tab of its own`;
  const takes = can && press !== undefined;
  const link = () => div().id(`dev-tile-url-${i}`).truncate().tooltip(plain(url)).cursor_pointer().text_color(up ? t.foreground : t.dim).on_click((_event, cx) => openUrl(url, cx)).child(plain(url.replace(/^https?:\/\//, "")));
  // With nothing else there, the URL has the room that is left, of which only its text takes a click.
  const rest = url === null ? div().flex_1() : h_flex().flex_1().min_w(0).child(link().min_w(0));
  return h_flex().id(`dev-tile-row-${i}`).flex_none().w_full().h(ROW_HIGH).gap(8).items_center().text_size(11)
    .child(div().flex_none().w(6).when(url !== null, (el) => el.child(div().id(`dev-tile-light-${i}`).size(6).bg(up ? t.ansi2 : t.dim))))
    .when(repo !== null, (el) => el.child(cut("repo", repo).flex_none().max_w(110).text_color(t.dim)))
    .child(cut("name", name ?? "dev").flex_none().max_w(140).font_semibold().text_color(t.foreground))
    .when(why !== null && url !== null, (el) => el.child(link().flex_none().max_w(URL_WIDE)))
    .child(why === null ? rest : cut("failed", why).flex_1().min_w(0).text_color(t.ansi1))
    .child(outside ? div().id(`dev-tile-up-${i}`).flex_none().text_color(t.dim).tooltip(OUTSIDE).child("up") : div().flex_none().child(small(t, `dev-tile-press-${i}`, button, takes ? tip : undefined, takes ? (_event, cx) => press(one, button, cx) : undefined)));
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const one = (...names) => ({ repo: null, folder: "/code/api", instances: names.map((name) => ({ name, url: null })), problem: null });
const WRONG = "two entries have the name web";
const SEVERAL = [{ ...one(null, "a-dev-instance-with-a-long-name"), repo: "a-repo-with-a-long-name" }, { repo: "web", folder: "/code/web", instances: [], problem: WRONG }, { repo: "docs", folder: null, instances: [], problem: "fatal: detected dubious ownership" }];
/** An instance of each name of LINES that has a URL, and one with a long URL. */
const LINKED = { ...one(), instances: [...["ours", "outside", "coming", "down", "refused"].map((name) => ({ name, url: "http://localhost:5173" })), { name: "down", url: "https://a-long-name.of-a-computer.test:8443/and/a/path/that/has/no/room" }] };
const SAMPLES = [
  {},
  { dev: [LINKED] },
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
  ours: { button: "Stop", can: true, why: null, up: true },
  outside: { button: "Start", can: true, why: null, up: true, outside: true },
  coming: { button: "Stop", can: true, why: null },
  down: { button: "Start", can: true, why: null },
  refused: { button: "Start", can: true, why: "Couldn't open a tab: the space is gone, and this is long enough to be cut" },
};

export function samples(t) {
  return SAMPLES.map((read, i) => div().id(`dev-tile-sample-${i}`).w(420).h(140).flex_none().child(tile(t, read, ({ name }) => LINES[name] ?? { button: "Start", can: true, why: null }, () => {})));
}

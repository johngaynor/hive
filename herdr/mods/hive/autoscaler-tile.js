// The tile Autoscaler of the layout hive-v3, at the left of its view Compute, from
// top to bottom, beside Fleet over Scaling trends.
// Its head row has the level at which the dispatcher rents machines by itself, with
// until when it holds, whether a dispatcher runs, and what the rented machines cost
// together for an hour. Under it, the section Level has a row for each level with
// what it does, and that of the level that holds is marked until you click another.
// Under the rows is a dropdown for each figure of the marked level that can be set,
// with its value, in the accent colour when the user set it. A click on one opens the
// menu of figure-menu.js, which hands a pick over through seen.js. This tile, which
// stays, looks for one and has rent-figures.ts save it, as hive rent set does, or put
// hive's default back, as hive rent reset does, and then reads again at once. What went
// wrong with that, such as why hive refused it, shows under the dropdowns until the
// next pick or Set.
//
// Under them is Holds, with a choice of how long, and the button Set, which sets
// what is picked through level.ts, as hive rent level does. The tile then reads again
// at once, and Set and the dropdowns wait for that, since the old level shows until
// then. The dropdowns of a level that is clicked meanwhile don't. Why it was refused
// shows until the next pick or Set. Only one of the two scripts runs at a time,
// and nothing that starts one takes a click meanwhile. Under that, Now has how many
// runs wait, how many of the rented machines have a run and are idle, and why a rent
// was refused. At the bottom is a list of what the scaler did, and why.
//
// The row with why a rent was refused ends in a chat icon, and so does each line of the
// list on a refused rent. A click on one starts a chat in the Herdr space you are in,
// through space-chat.js, whose first message has the whole reason, so that it can look
// into it. That of a line also has when the rent was refused, and the machine if there
// was one. When the chat can't start, a line under the cells of Now says why, until one
// does. A click works also while a level is being set.
//
// autoscaler.ts reads that from the level's file, the dispatcher and scaler.jsonl,
// and never asks AWS. It also puts what each level does in words. The tile reads as
// Compute comes on, every 15 seconds and after each Set and each pick of a figure, only
// while Compute shows and the window can be seen. Between two reads it is drawn again
// every 2 seconds, since Now says how long ago it last read.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, window } from "herdr";
import { BLINK_MS, WAITING, button, control, face } from "./dropdown.js";
import { figuresAt, openFigureMenu, wordOf } from "./figure-menu.js";
import { MONO } from "./issues.js";
import { pickedFigure, tellPickedFigure } from "./seen.js";
import { ChatStarter, chatIcon } from "./space-chat.js";
import { diamond } from "./tests.js";
import { frame } from "./tile.js";
import { v3View } from "./v3-view.js";
import { lookedAgo } from "./watching.js";

const READ_MS = 15_000;
/** How often how long ago it last read is drawn anew. */
const AGE_MS = 2000;
/** How often it looks for what was picked in the menu of a figure. */
const PICK_MS = 300;
/** How high a line of the list is. */
const ROW = 23;
/** The least height of the list with its title, which leaves room for four lines. */
const LEAST = 20 + 4 * ROW;
/** The time that stands for none, so that a level holds from now on, and the choices, each with its key and its word. The key of any other is what level.ts takes. */
const NOW_ON = "now";
const TIMES = [[NOW_ON, "now on"], ["30m", "30m"], ["1h", "1h"], ["2h", "2h"], ["4h", "4h"]];
/** What the chat icon of a refused rent says that a click does. */
const LOOK = "Look into this in a chat";
/** How setting a level stands at first: no level picked, so that the one that holds is marked, and none refused. While level.ts runs it is `busy`, and the square of Set is `faint` for half of each blink. Once a Set has worked, what was read is `stale` until the next read ends. While rent-figures.ts runs it is `saving`, and `refusal` is what went wrong with the last pick of a figure: why nothing was saved, or that it was but the older rent-idle or rent-shards can't be removed. */
const AT_REST = { picked: null, time: NOW_ON, busy: false, faint: false, why: null, stale: false, saving: false, refusal: null };

/** Whether one of the two scripts that change something runs, so that no other may start. */
const waits = ({ busy, saving }) => busy || saving;

/** The level that is marked, or null for none, whether it needs a time and has none, and whether Set has something to do, by what `take` gave and how setting stands. Any time differs from what holds, and so does none from a level that was set for a while. While that is stale, the marked level can be the one from before the last Set, so there is nothing to do and nothing to say of it, and it `isOld` unless it was picked since. */
function toSet({ levels, level }, { picked, time, stale }) {
  const chosen = picked ?? level.level;
  if (stale) return { chosen, isOld: picked === null, lacksTime: false, can: false };
  const lacksTime = time === NOW_ON && levels.some((row) => row.level === chosen && row.needsTime);
  const differs = chosen !== level.level || time !== NOW_ON || level.until !== null;
  return { chosen, isOld: false, lacksTime, can: chosen !== null && !lacksTime && differs };
}

/** Has level.ts set the level, for that time or with none from now on, and gives back why it couldn't, or null. */
async function setTo(level, ...time) {
  try {
    const { code, stderr } = await exec("node", [`${appHome()}/mods/hive/level.ts`, level, ...time]);
    return code === 0 ? null : stderr.trim() || `node ended with ${code}`;
  } catch (error) {
    return error.message;
  }
}

/** Has rent-figures.ts save that figure of that level, or put hive's default back when the value is null, and gives back what went wrong, or null. It says a refusal in what it prints, and ends with another code only when the figures can't be read. */
async function save({ level, figure, value }) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/rent-figures.ts`, ...(value === null ? ["--reset", level, figure] : [level, figure, value])]);
    return code === 0 ? JSON.parse(stdout).problem : stderr.trim() || `node ended with ${code}`;
  } catch (error) {
    return error.message;
  }
}

/** What autoscaler.ts says, or `{ problem }` when it couldn't be run. Old figures would pass for those now. */
async function take() {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/autoscaler.ts`]);
    if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { problem: error.message };
  }
}

export class AutoscalerTile {
  /** What autoscaler.ts last said, and null before it has. */
  data = null;
  /** When the last read ended. */
  looked = 0;
  busy = false;
  /** Whether Compute showed when last looked. */
  open = false;
  /** How setting a level stands, as AT_REST has it. */
  set = AT_REST;
  /** How many Sets and saves of a figure have ended. A read that began before the last of them did may have the old level or figure. */
  sets = 0;
  /** Starts the chat of a click on a chat icon, that of the row of a refused rent or of a refused line in the list. */
  chats = new ChatStarter();

  constructor(cx) {
    if (checking()) return;
    if (pickedFigure() !== null) tellPickedFigure(null); // Herdr keeps it over a restart, when it would save what was picked long ago.
    cx.timer.every(READ_MS, (cx) => this.look(cx, true));
    cx.timer.every(BLINK_MS, (cx) => this.blink(cx));
    cx.timer.every(AGE_MS, (cx) => {
      const saysWhen = this.data?.dispatcher !== undefined; // Not before the first read, nor when the last one failed.
      if (saysWhen && shows() && window()?.visible !== false) cx.notify(); // A redraw draws the whole window again.
    });
    cx.timer.every(PICK_MS, (cx) => this.takePick(cx));
  }

  /** Has the figure saved that was picked in a menu since it last looked, if one was, and then reads again at once if Compute still shows. A pick that comes while a script runs, from a menu that was opened before, is dropped. What is picked for Set stays. */
  takePick(cx) {
    const picked = pickedFigure();
    if (picked === null) return;
    tellPickedFigure(null);
    if (waits(this.set)) return;
    this.set = { ...this.set, saving: true, why: null, refusal: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const refusal = await save(picked);
      this.set = { ...this.set, saving: false, refusal };
      this.sets += 1;
      this.busy = false;
      this.look(cx, true);
      cx.notify();
    });
  }

  /** Opens the menu of that figure of that level, but not while a script runs, nor for a level that isn't marked any more or that can be the one from before the last Set, whose figure would then be changed in place of the new level's. It looks here too, since a click can come before the dropdowns are drawn anew. A pick that it hasn't looked for yet is taken first, or one from this menu could take its place. */
  openMenu(cx, level, figure, holds) {
    this.takePick(cx);
    if (waits(this.set) || this.data?.levels === undefined) return;
    const { chosen, isOld } = toSet(this.data, this.set);
    if (!isOld && chosen === level) openFigureMenu(level, figure, holds);
  }

  /** Turns the square of Set faint or back, only while level.ts runs and the tile can be seen, since a redraw draws the whole window again. */
  blink(cx) {
    if (!this.set.busy || !shows() || window()?.visible === false) return;
    this.set = { ...this.set, faint: !this.set.faint };
    cx.notify();
  }

  /** Reads while Compute shows: on the timer, or else at once when it has just come on. */
  look(cx, timed) {
    const wasOpen = this.open;
    this.open = shows();
    if (this.open && (timed || !wasOpen)) this.read(cx);
  }

  read(cx) {
    if (this.busy || window()?.visible === false) return;
    this.busy = true;
    const { sets } = this;
    cx.spawn(async (cx) => {
      const data = await take();
      if (sets !== this.sets) return; // Another read goes on in its place, or the next one is to come.
      const isNew = this.set.stale || JSON.stringify(data) !== JSON.stringify(this.data);
      this.data = data;
      this.looked = Date.now();
      this.set = { ...this.set, stale: false };
      this.busy = false;
      if (isNew) cx.notify(); // Else the timer has when it read drawn soon enough.
    });
  }

  /** Picks a level or a time, but not while a script runs, since a click can come before they are drawn as dimmed. Why the last Set or the last pick of a figure was refused is over then. */
  pick(more, cx) {
    if (waits(this.set)) return;
    this.set = { ...this.set, ...more, why: null, refusal: null };
    cx.notify();
  }

  /** Sets what is picked, once at a time, and then reads again at once if Compute still shows. It looks here too whether there is something to set, since a click can come before Set is drawn anew. The picks are forgotten, unless it was refused. A figure that was picked and that it hasn't looked for yet is saved in its place, or that pick would be dropped once level.ts runs. */
  apply(cx) {
    this.takePick(cx);
    if (waits(this.set) || this.data?.levels === undefined) return;
    const { chosen, can } = toSet(this.data, this.set);
    if (!can) return;
    const { picked, time } = this.set;
    this.set = { ...AT_REST, picked, time, busy: true };
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await setTo(chosen, ...(time === NOW_ON ? [] : [time]));
      this.set = why === null ? { ...AT_REST, stale: true } : { ...AT_REST, picked, time, why };
      this.sets += 1;
      this.busy = false;
      this.look(cx, true);
      cx.notify();
    });
  }

  draw(t, _narrow, _width, _height, cx) {
    this.look(cx, false); // It is also drawn while it doesn't show.
    return tile(t, this.data, this.set, { pick: (more, cx) => this.pick(more, cx), apply: (cx) => this.apply(cx), open: (...its) => this.openMenu(...its) }, lookedAgo(this.looked, Date.now()), this.chats.here());
  }
}

/** Whether Compute shows. */
const shows = () => v3View() === "compute";

/** `data` is what `take` gives, or null before the first read. `set` is how setting a level stands, `on` what a click on a row or a time, on Set and on a dropdown does, `ago` how long ago the data was read, and `chat` what ChatStarter's `here` gives. */
function tile(t, data, set, on, ago, chat) {
  const box = frame(t).gap(8);
  const title = div().id("autoscaler-title").flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Autoscaler");
  const why = (problem) => div().flex_none().w_full().text_color(t.ansi1).child(problem);
  if (data === null) return box.child(title).child("Looking…");
  if (data.problem !== undefined) return box.child(title).child(why(data.problem));
  const { levels, level, dispatcher, did } = data;
  const its = toSet(data, set);
  return box
    .child(h_flex().id("autoscaler-head").flex_none().w_full().gap(12).items_center()
      .child(title)
      .child(holds(t, level))
      .child(div().flex_1())
      .child(state(t, dispatcher))
      .child(h_flex().flex_none().gap(5).items_baseline()
        .child(figure(16, t.foreground, typeof dispatcher.hour === "number" ? `$${dispatcher.hour.toFixed(2)}` : "–"))
        .child(words(t, "an hour now"))))
    // In a low window this scrolls, since the list keeps its least height.
    .child(v_flex().id("autoscaler-body").flex_1().min_h(0).w_full().gap(8).overflow_y_scrollbar()
      .when(level.level === null, (el) => el.child(why(level.problem)))
      .child(heading(t, "Level"))
      .child(columns("Level", "Rents a machine for", "Most", "Idle for", "Shards").h(16).text_size(10).text_color(t.dim))
      .child(v_flex().flex_none().w_full().gap(1).children(levels.map((row) => choice(t, levelRow(t, row, row.level === its.chosen), row.level === its.chosen, waits(set), (cx) => on.pick({ picked: row.level }, cx)))))
      .child(figuresRow(t, levels.find((row) => row.level === its.chosen), waits(set) || its.isOld, on.open))
      .when(set.refusal !== null, (el) => el.child(why(set.refusal).id("autoscaler-figures-why")))
      .child(setRow(t, its, set, on))
      .when(set.why !== null, (el) => el.child(why(set.why).id("autoscaler-why")))
      .children(standsNow(t, dispatcher, ago, chat, did.lines.some((line) => line.did === "refused")))
      .child(v_flex().id("autoscaler-did").flex_1().min_h(LEAST).w_full().gap(4)
        .child(h_flex().flex_none().w_full().gap(8).items_center()
          .child(div().flex_none().text_size(10).text_color(t.dim).child("What it did, and why"))
          .child(div().flex_1().h(1).bg(t.border)))
        .child(did.problem !== undefined ? why(did.problem)
          : did.lines.length === 0 ? div().flex_none().text_color(t.dim).child("Nothing yet.")
          : v_flex().id("autoscaler-did-rows").flex_1().min_h(0).w_full().pr(8).overflow_y_scrollbar().children(did.lines.map((line, i) => row(t, line, i, chat))))));
}

/** The section Now: its head, its cells, and why a rent was refused when the dispatcher gives a reason. Why the last chat couldn't start is there only with that or when the list `hasRefused` lines, since the chat icon of either can start the next one. */
function standsNow(t, { waiting, busy, idle, why }, ago, chat, hasRefused) {
  return [
    h_flex().id("autoscaler-now").flex_none().w_full().gap(8).items_center().text_size(10).text_color(t.dim)
      .child("Now")
      .child(div().flex_1().h(1).bg(t.border))
      .child(`looked ${ago}`),
    h_flex().id("autoscaler-cells").flex_none().w_full().gap(6)
      .child(cell(t, t.blocked, waiting, "runs wait"))
      .child(cell(t, t.accent, busy, "with a run"))
      .child(cell(t, t.foreground, idle, "idle")),
    ...((why || hasRefused) && chat.problem !== null ? [div().id("autoscaler-chat-why").flex_none().w_full().text_color(t.ansi1).child(chat.problem)] : []),
    ...(why ? [refused(t, why, chat)] : []),
  ];
}

/** A figure over its words. One that isn't known, as with no dispatcher, is a dash. */
function cell(t, color, count, says) {
  return v_flex().flex_1().min_w(0).gap(1).px(10).py(7).rounded(7).border_1().border_color(t.border)
    .child(figure(20, color, typeof count === "number" ? String(count) : "–"))
    .child(words(t, says));
}

/** Why a rent was refused, whole, on as many lines as the width needs and not those of AWS's words. What is before it, and the chat icon after it, stay beside its first line. */
function refused(t, why, chat) {
  const [size, line] = [11, 1.35];
  const reason = onOneLine(why);
  /** What is lower than a line, so centred in one. */
  const inLine = (el) => h_flex().flex_none().h(size * line).items_center().child(el);
  return h_flex().id("autoscaler-refused").relative().flex_none().w_full().gap(8).px(9).py(5).items_start().text_size(size).line_height(line)
    // The tint and the edge are apart from the text, since only they are thinned, each as the design has it.
    .child(div().id("autoscaler-refused-tint").absolute().top(0).left(0).size_full().rounded(6).bg(t.ansi1).opacity(0.05))
    .child(div().id("autoscaler-refused-edge").absolute().top(0).left(0).size_full().rounded(6).border_1().border_color(t.ansi1).opacity(0.4))
    .child(inLine(div().flex_none().size(8).child(diamond(t))))
    .child(div().flex_none().font_semibold().text_color(t.ansi1).child("Rent refused"))
    .child(div().id("autoscaler-refused-why").flex_1().min_w(0).text_color(t.foreground).child(reason))
    .child(inLine(chatIcon(t, "autoscaler-refused-chat", t.ansi1, chat, `Look into the refused rent: ${reason}`, LOOK)));
}

/** A reason without the line breaks and the indents that AWS's words can have. */
const onOneLine = (why) => why.replace(/\s+/g, " ");

/** The moment's time on this computer's clock, such as 14:21:02. */
const clockOf = (at) => at.toTimeString().slice(0, 8);

/** The first message of the chat about a refused line of the list, with its day and time on this computer's clock, such as 2026-12-26 14:21:02, and its machine, if it names one. */
function lookIntoLine({ time, what, why }) {
  const at = new Date(time);
  const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
  return `Look into the refused rent${what === "" ? "" : ` of ${what}`} at ${day} ${clockOf(at)}: ${onOneLine(why)}`;
}

/** What the scaler did, by its name in scaler.jsonl: the word for it, and its colour of the theme. */
const DID = { rented: ["Rented", "accent"], "gave-back": ["Gave back", "foreground"], refused: ["Refused", "ansi1"], level: ["Level", "accent"] };

/** One thing that the scaler did, with only its time, also from an earlier day. A refusal can name no machine, and ends in the chat icon, with `chat` as `tile` has it. */
function row(t, line, i, chat) {
  const { time, did, what, why } = line;
  const [word, color] = DID[did];
  return h_flex().id(`autoscaler-did-${i}`).flex_none().w_full().h(ROW).gap(9).items_center().border_t(1).border_color(t.border)
    // The time is in an element that doesn't shrink, or it could break in two, as in services-tile.js.
    .child(h_flex().flex_none().w(56).font_family(MONO).text_size(11).text_color(t.dim).child(div().flex_none().child(clockOf(new Date(time)))))
    .child(div().flex_none().w(62).text_size(11).font_semibold().text_color(t[color]).child(word))
    .when(what !== "", (el) => el.child(div().id(`autoscaler-did-what-${i}`).flex_none().max_w(170).truncate().font_semibold().text_color(t.foreground).tooltip(what).child(what)))
    // What AWS says can have several lines, for which a row has no room.
    .child(div().id(`autoscaler-did-why-${i}`).flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).tooltip(why).child(onOneLine(why)))
    .when(did === "refused", (el) => el.child(chatIcon(t, `autoscaler-did-chat-${i}`, t.muted, chat, lookIntoLine(line), LOOK)));
}

/** The name of a section, with a thin line after it to the tile's edge. */
const heading = (t, name) => h_flex().flex_none().w_full().gap(8).items_center().text_size(10).text_color(t.dim).child(name).child(div().flex_1().h(1).bg(t.border));

/** A row of the table of the levels, or its heads, with what goes in each of its five columns. */
const columns = (level, rents, most, idle, shards) => h_flex().flex_none().w_full().px(9).gap(10).items_center()
  .child(div().flex_none().w(74).child(level))
  .child(div().flex_1().min_w(0).child(rents))
  .child(h_flex().flex_none().w(26).justify_end().child(most))
  .child(h_flex().flex_none().w(50).justify_end().child(idle))
  .child(h_flex().flex_none().w(38).justify_end().child(shards));

/** The dropdowns of the marked level, whose row is `row`, or undefined for none, each under its word. */
function figuresRow(t, row, busy, open) {
  return h_flex().id("autoscaler-figures").flex_none().w_full().gap(5).children(figuresAt(row?.level ?? null).map(({ figure, word, wide }) =>
    v_flex().flex_none().w(wide).gap(3).child(words(t, word)).child(dropdown(t, figure, row.figures?.find((one) => one.figure === figure), busy, (cx, holds) => open(cx, row.level, figure, holds)))));
}

/** The dropdown of that figure, which is `its` as autoscaler.ts gives it, or undefined for a dash when it can't be told. One that the user set is in the accent colour, with hive's default in the tooltip. While `busy`, as a script runs or the level can be the one from before the last Set, it is dimmed and takes no click. */
function dropdown(t, figure, its, busy, open) {
  const id = `autoscaler-figure-${figure}`;
  const isSet = its?.isSet === true;
  return control(t, id).w_full().text_size(11)
    .when(isSet, (el) => el.tooltip(`Default: ${wordOf(its.byDefault)}`))
    .when(busy, (el) => el.opacity(WAITING))
    .when(!busy, (el) => el.cursor_pointer().on_click((_event, cx) => open(cx, its?.value ?? null)))
    .child(face(id).w_full().px(6).gap(3).when(!busy, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(isSet ? t.accent : t.foreground).child(its === undefined ? "–" : wordOf(its.value)))
      .child(svg("mods/hive/chevron.svg").flex_none().size(10).text_color(t.muted)));
}

/** A level's row or a time, filled when it is `marked`, as a pill of boxes.js is. Only one that isn't takes a click, and none while a script runs, when all are dimmed. */
const choice = (t, el, marked, busy, click) => el
  .when(marked, (el) => el.bg(t.foreground))
  .when(busy, (el) => el.opacity(WAITING))
  .when(!marked && !busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => click(cx)));

/** The row under the dropdowns: for how long, in the segments that scaling-tile.js has too, and Set at the right, with what the picked level lacks before it. */
function setRow(t, { chosen, lacksTime, can }, { time, busy, faint, saving }, { pick, apply }) {
  const segment = ([key, word]) => {
    const marked = key === time;
    const el = h_flex().id(`autoscaler-time-${key}`).flex_none().h(20).px(9).items_center().rounded(5).text_size(11).text_color(marked ? t.background : t.muted).when(marked, (el) => el.font_semibold()).child(word);
    return choice(t, el, marked, busy || saving, (cx) => pick({ time: key }, cx));
  };
  return h_flex().id("autoscaler-holds").flex_none().w_full().gap(8).items_center()
    .child(words(t, "Holds"))
    .child(h_flex().flex_none().p(2).gap(2).rounded(7).border_1().border_color(t.input).children(TIMES.map(segment)))
    .child(div().flex_1())
    .when(lacksTime, (el) => el.child(words(t, `${capital(chosen)} needs a time.`).id("autoscaler-needs-time")))
    .child(button(t, "autoscaler-set", busy ? "Setting…" : "Set", { busy, faint }, can && !saving ? apply : undefined));
}

/** What a level does, as autoscaler.ts puts it, in the colours of a filled row when it is `marked`. */
function levelRow(t, { level, rents, most, idle, shards }, marked) {
  const color = (usual) => (marked ? t.background : usual);
  const small = (usual, text) => div().text_size(11).text_color(color(usual)).child(text);
  return columns(
    div().font_semibold().text_color(color(t.foreground)).child(capital(level)),
    small(t.muted, rents).id(`autoscaler-rents-${level}`).truncate().tooltip(rents),
    small(t.foreground, most).font_family(MONO),
    small(t.muted, idle).font_family(MONO),
    small(t.foreground, shards).font_family(MONO),
  ).id(`autoscaler-level-${level}`).h(30).rounded(6);
}

const capital = (level) => `${level[0].toUpperCase()}${level.slice(1)}`;

const figure = (size, color, text) => div().flex_none().font_family(MONO).text_size(size).line_height(1).font_semibold().text_color(color).child(text);
const words = (t, text) => div().flex_none().text_size(11).text_color(t.muted).child(text);

/** The level in large letters, and until when it holds, as only the time, which is the last word of the moment. The tooltip has the day too. A level that can't be read is a dash. */
function holds(t, { level, until }) {
  return h_flex().flex_none().gap(6).items_baseline()
    .child(figure(18, t.accent, level === null ? "–" : capital(level)).id("autoscaler-level"))
    .when(level !== null, (el) => el.child(until === null
      ? words(t, "from now on")
      : words(t, `until ${until.split(" ").at(-1)}`).id("autoscaler-until").tooltip(`until ${until}`)));
}

/** The dispatcher's light, as the design system's StatusLight, and its word: a filled square while one runs, a hollow one while none does, and a diamond when it can't answer, with why in the tooltip. */
function state(t, { state, problem }) {
  const square = () => div().id("autoscaler-light").flex_none().size(6);
  const [light, word, color] = {
    running: () => [square().bg(t.ansi2), "Running", t.ansi2],
    off: () => [square().border_1().border_color(t.muted), "Not running", t.muted],
    unknown: () => [div().id("autoscaler-light").flex_none().size(8).mx(-1).child(diamond(t)), "Unknown", t.ansi1],
  }[state]();
  return h_flex().id("autoscaler-state").flex_none().gap(6).items_center().text_size(11).font_semibold().text_color(color)
    .when(problem !== undefined, (el) => el.tooltip(problem))
    .child(light)
    .child(word);
}

/** The figures of a level in the samples, as autoscaler.ts prints them, each by its value, with none that the user set. */
const byDefault = (its) => Object.entries(its).map(([figure, value]) => ({ figure, value, byDefault: value, isSet: false }));
/** The rows of the levels in the samples, as autoscaler.ts prints them. */
const ROWS = [
  { level: "off", rents: "nothing", most: "0", idle: "at once", needsTime: false, figures: byDefault({ shards: "auto" }) },
  { level: "low", rents: "each run or shard that waits 10 min", most: "5", idle: "1 min", needsTime: false, figures: byDefault({ wait: "10m", idle: "1m", burst: "never", most: "5", spares: "0", shards: "auto" }) },
  { level: "moderate", rents: "each run or shard that waits 5 min, or at once when 5 runs wait", most: "8", idle: "1 min", needsTime: false, figures: byDefault({ wait: "5m", idle: "1m", burst: "5", most: "8", spares: "0", shards: "auto" }) },
  { level: "aggressive", rents: "each waiting run or shard, plus 1 spare", most: "32", idle: "1 min", needsTime: false, figures: byDefault({ wait: "0m", idle: "1m", burst: "never", most: "32", spares: "1", shards: "auto" }) },
  { level: "max", rents: "nothing: all at once, for a set time", most: "32", idle: "never", needsTime: true, figures: byDefault({ most: "32", shards: "auto" }) },
].map((row) => ({ ...row, shards: "Auto" }));
/** The same with each figure as one that the user set, and with figures that can't be told. */
const ALL_SET = ROWS.map((row) => ({ ...row, figures: row.figures.map((one) => ({ ...one, isSet: true })) }));
const UNTOLD = ROWS.map((row) => ({ ...row, rents: "–", most: "–", idle: "–", shards: "–", figures: null }));
/** What `herdr-app check` draws, so that a mistake in any of the states fails it: before the first read, a level with no end and one for a while, no dispatcher, one of an older hive, one that can't answer, a level that can't be read, a rent that was refused, and a script that failed. The list has a line of each kind, none, 200, or why it can't be read. SET_SAMPLES have how setting a level stands too, where that isn't as at first: with a level and a time picked, with Max and no time, while Set runs, and with a refusal. Then those of the figures: ones that the user set, while one is saved, with a refusal, and ones that can't be told. */
const MODERATE = { level: "moderate", until: null };
const RUNNING = { state: "running", hour: 1.36, waiting: 9, busy: 5, idle: 1, why: null };
const REFUSED = "No machine was rented as rent-52960. AWS said:\n  hive-rent-arm64: An error occurred (UnauthorizedOperation) when calling the RunInstances operation: You are not authorized to perform this operation";
const NOW = new Date(2026, 0, 5, 14, 21, 2).getTime();
const done = (i, did, what, why) => ({ time: new Date(NOW - i * 97_000).toISOString(), did, what, why });
const KINDS = [
  done(0, "rented", "rent-15, rent-16", "2 runs waited, with 6 of 8 rented"),
  done(1, "gave-back", "rent-2", "idle for 1 min, with no run waiting"),
  done(2, "refused", "", "hive can't reach AWS with this computer's sign-in:\n  Unable to locate credentials."),
  done(3, "level", "low → moderate", "you set it, for 2h"),
];
const NONE = { lines: [] };
const USUAL = { level: MODERATE, dispatcher: RUNNING, did: { lines: KINDS } };
const SAMPLES = [
  null,
  USUAL,
  { level: { level: "aggressive", until: "22 Dec 16:02" }, dispatcher: { ...RUNNING, hour: 13.44, why: REFUSED }, did: { lines: Array.from({ length: 200 }, (_, i) => done(i, "rented", "rent-12, rent-13, rent-14, rent-15", "9 runs waited, with 3 of 32 rented")) } },
  { level: MODERATE, dispatcher: { state: "off" }, did: NONE },
  { level: MODERATE, dispatcher: { ...RUNNING, hour: null, busy: null, idle: null }, did: NONE },
  { level: MODERATE, dispatcher: { state: "unknown", problem: "The dispatcher gave no answer in 5 seconds." }, did: { lines: [], problem: "EISDIR: illegal operation on a directory, read" } },
  { level: { level: null, problem: "/Users/you/.hive/dispatcher/rent-level has no level that hive knows. The levels are low, moderate, aggressive, max and off. Set one with hive rent level <level>." }, dispatcher: RUNNING, did: NONE },
  { problem: "node ended with 1" },
];
const SET_SAMPLES = [
  [{ picked: "low", time: "30m" }],
  [{ picked: "max" }],
  [{ picked: "low", time: "30m", busy: true, faint: true }],
  [{ picked: "low", time: "30m", why: "The level can't be saved to /Users/you/.hive/dispatcher/rent-level: EACCES: permission denied, open '/Users/you/.hive/dispatcher/rent-level'" }],
  [{}, ALL_SET],
  [{ saving: true }, ALL_SET],
  [{ picked: "low", refusal: "hive rent set low spares takes a whole number from 0 to 4 while its most is 5, as in 2." }],
  [{}, UNTOLD],
];
/** What ChatStarter's `here` gives in the samples. */
const CHAT = { folder: "/code/api", away: false, problem: null, change: () => {} };
const CHAT_SAMPLES = [
  { ...CHAT, folder: null },
  { ...CHAT, problem: "Couldn't start a chat: no room" },
];

const drawAll = (t, id, all) => all.map(([data, set, chat], i) => div().id(`${id}-${i}`).w(440).h(480).flex_none().child(tile(t, data && { levels: ROWS, ...data }, set, {}, "6s ago", chat)));

export function samples(t) {
  return drawAll(t, "autoscaler-tile-sample", SAMPLES.map((data) => [data, AT_REST, CHAT]));
}

/** Those of setting a level and a figure, apart from the others since a check has no room for them all. */
export function setSamples(t) {
  return drawAll(t, "autoscaler-set-sample", SET_SAMPLES.map(([set, levels = ROWS]) => [{ ...USUAL, levels }, { ...AT_REST, ...set }, CHAT]));
}

/** Those whose chat icon is dimmed or whose chat couldn't start, apart from the others since a check has no room for them all: first with the row of a refused rent alone, and then with a refused line in the list alone. */
export function chatSamples(t) {
  const row = { level: MODERATE, dispatcher: { ...RUNNING, why: REFUSED }, did: NONE };
  return drawAll(t, "autoscaler-chat-sample", [row, USUAL].flatMap((data) => CHAT_SAMPLES.map((chat) => [data, AT_REST, chat])));
}

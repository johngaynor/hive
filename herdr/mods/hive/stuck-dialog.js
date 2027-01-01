// The dialog of the layout hive-v3 that a click on the row of a Stuck card in the
// tile Needs you opens: the card, why it is stuck and for how long, all that its
// last step said when that is more, the step it is on, its model, cost and worktree,
// and what gets it going. That is a button for what `hive resume` does, and a box for
// what its step is to do differently, which `hive answer` takes. A card whose start
// was cut off has the commands that clear it away in their place.
//
// Like the dialog of ask-dialog.js, it goes by the card's folder, so it follows the
// card in what main.js last read, and only takes a click: needs.js sends it, as
// sending.js says, and shows why one wasn't sent too. What the two share is in
// card-dialog.js, and what they share with that of a See PR card in dialog.js.
//
// Take over is the one that it does itself: it has `hive take` open the step's own
// session in a tab, as openTake in tabs.js finds or opens it, then shows the view
// Terminal and closes the dialog. It is dimmed for a step with no such session.
//
// Once that session has ended, and while the card is stuck at that step, the dialog says
// that you had it, and from when to when, and the button for what `hive resume` does is
// called Hand back, until the card's next hand-off.
import { div } from "gpui-kit";
import { InputState, TextView, v_flex } from "gpui-base";
import { checking, closeOverlay, props } from "herdr";
import { shownAs, takeOf } from "./answers.js";
import { AGE_MS, money } from "./card-look.js";
import { BOX_MS, Followed, SIZE, boxRow, close, factLines, failureLines, failuresOf, handOver, noteLine, openDialog, sendButton, sentLine } from "./card-dialog.js";
import { timeOf } from "./chart.js";
import { button, buttonsRow, dialogOf, fact, issueButton, onStep } from "./dialog.js";
import { modelName } from "./find.js";
import { stoodFor } from "./needs.js";
import { sent, takes, tellTakes } from "./seen.js";
import { sharedFailures, takeOn } from "./sending.js";
import { openTake } from "./tabs.js";
import { pickV3View } from "./v3-view.js";

export function openStuck(card) {
  openDialog("stuck", card);
}

/** The key of this stop of the card, which its ways to go on share, or undefined when it has none. */
const keyOf = (card) => (card.resume ?? card.answer)?.key;

/** The card without its ways to go on once a resume or an answer to it is on its way, as shownAs has it, or undefined with no card. */
const asShown = (card) => card && shownAs(card, new Map(Object.entries(sent())));

/** Has the step of `card` taken over in a tab, in the Herdr space with the id `space`, which the card was read in, and then shows the view Terminal and closes the dialog in `overlay`. When Herdr can't, both stay, and the press says why. The dialog can be closed meanwhile, so nothing here goes by it. */
async function takeOver(card, space, overlay) {
  const at = Date.now();
  const tellPress = (press) => tellTakes({ ...takes(), [card.folder]: press });
  tellPress({ at });
  try {
    await openTake(card, space);
  } catch (error) {
    return tellPress({ at, ended: Date.now(), why: error.message });
  }
  const { [card.folder]: _worked, ...others } = takes();
  tellTakes(others);
  pickV3View("terminal");
  closeOverlay(overlay);
}

export class StuckDialog {
  /** The card as it was last read, or null when it was gone before the dialog could read it. */
  last = null;
  /** The box for what to do differently, and the key of the stop that it is for. */
  box = null;
  boxOf = null;

  constructor(cx) {
    this.folder = props()?.folder;
    this.followed = new Followed(this.folder, props()?.space);
    if (checking()) return;
    this.makeBox();
    cx.timer.every(BOX_MS, (cx) => {
      if (this.makeBox()) cx.notify();
    });
    cx.timer.every(AGE_MS, (cx) => cx.notify());
  }

  /** The card as it was last read, or undefined when it wasn't among those. */
  card() {
    const card = this.followed.read();
    if (card !== undefined) this.last = card;
    return card;
  }

  /** Makes the box of a card that takes what to do differently, if it is missing, and says whether it was. */
  makeBox() {
    const key = this.card()?.answer?.key;
    if (key === undefined || key === this.boxOf) return false;
    const box = InputState.new({ placeholder: "Say what to do differently" });
    box.on("change", (_event, cx) => cx.notify());
    box.on("submit", (_event, cx) => this.goOn(key, box.value(), cx));
    this.box = box;
    this.boxOf = key;
    return true;
  }

  /** Resumes the card, or with a `text` tells it that, if it is still at the stop with this key. The tile Needs you sends it. */
  goOn(key, text, cx) {
    const card = this.card();
    if (card === undefined || keyOf(card) !== key) return;
    const taken = takeOn(card, text, sharedFailures);
    if (taken === null) return;
    handOver(taken, this.folder);
    cx.notify();
  }

  /** Takes over the card's step, if the card is still at the stop with this key and no press of Take over is under way. */
  takeOver(key) {
    const card = asShown(this.card());
    if (!card?.take || card.take.key !== key || !takeOf(card, takes()).can) return;
    takeOver(card, this.followed.at().space, props().overlay).catch(() => {});
  }

  draw(t) {
    const card = this.card();
    const key = card && keyOf(card);
    const shown = asShown(card);
    return page(t, {
      card: this.last,
      note: card?.status === "Stuck" ? null : this.stopped(card),
      sent: key === undefined ? undefined : sent()[key],
      take: shown?.take || shown?.noTake ? { ...takeOf(shown, takes()), noTake: shown.noTake } : null,
      box: card?.answer?.key === this.boxOf ? this.box : null,
      failures: failuresOf(this.folder),
    }, { close, goOn: (text, cx) => this.goOn(key, text, cx), takeOver: () => this.takeOver(key) });
  }

  /** Why the card can't be got going here, as `card` is now, which isn't stuck. */
  stopped(card) {
    return card === undefined ? this.followed.whyMissing("got going") : `The card is no longer stuck. It is ${card.status}: ${card.text}`;
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
export function samples(t) {
  const resume = { key: "r1", step: "build" };
  const card = {
    id: "LAB-131", title: "Sort the orders by date", name: "sort-the-orders", folder: "/code/api-worktrees/sort-the-orders", status: "Stuck", text: "build failed: There is no orders table.", steps: ["plan", "build", "review", "pr"], at: 1, since: 0,
    model: "sonnet", cost: 0.4, issue: "https://linear.app/acme/issue/LAB-131/sort-the-orders", resume, answer: { key: "r1" }, said: { step: "build", text: "There is no orders table.\n\n- The migration isn't on main.\n- `orders.ts` expects it." }, clear: null,
  };
  const bare = { ...card, model: "", cost: null, issue: null, said: null };
  const cutOff = { ...bare, id: null, title: "cut-off", name: "cut-off", text: "its start was cut off, and it has no run. Clear it away to start the card again", steps: [], at: 0, resume: null, answer: null, clear: ['cd "/code/api"', 'git worktree remove --force --force "/code/api-worktrees/cut-off"', "git branch -D card/cut-off"] };
  const none = { card, note: null, sent: undefined, take: { can: true, why: null, noTake: null }, box: null, failures: [] };
  const failure = { title: card.title, text: "Sort by date", why: "hive hasn't taken the answer. Its tab, hive: sort-the-orders, says why." };
  return [
    none,
    { ...none, failures: [["r1", failure], ["r0", { ...failure, text: null }]] },
    { ...none, card: { ...card, at: 2, resume: { key: "r1", step: "review" } }, take: { can: false, why: null, noTake: "review would start a new session, so there is none to open" } },
    { ...none, take: { can: true, why: "Couldn't open a tab: the space is gone", noTake: null } },
    { ...none, sent: null, take: null },
    { ...none, card: bare, sent: "Sort by date", take: null },
    { ...none, card: { ...bare, at: 0, text: "broken down, but its worktree is still there", resume: { key: "r1", step: null }, answer: null, issue: "https://github.com/acme/api/issues/12" }, take: null },
    { ...none, card: cutOff, take: null },
    { ...none, card: { ...card, status: "Working", text: "build" }, note: "The card is no longer stuck. It is Working: build", take: null },
    { ...none, card: null, note: "The card is gone.", take: null },
    { ...none, card: { ...card, had: { step: "build", from: 0, to: 720_000 } } },
    { ...none, card: { ...card, had: { step: "build", from: 0, to: null } } },
  ].map((state, i) => div().id(`stuck-sample-${i}`).h(SIZE.height).flex_none().child(page(t, state, { close() {}, goOn() {}, takeOver() {} })));
}

/** `card` is the one to show, or null when it was gone before the dialog could read it, `note` why it can't be got going, or null while it is stuck, `sent` what is on its way, which is null for a resume and undefined for nothing, `take` whether its step can be taken over, as takeOf gives it, with `noTake` when it has no session to open, or null when nothing is said of that, `box` the one to type in, and `failures` what hive didn't get. */
function page(t, { card, note, sent, take, box, failures }, on) {
  const stuck = note === null;
  const canGoOn = stuck && sent === undefined;
  const ways = !canGoOn ? [] : [
    ...(card.resume ? [resumeButton(t, card, on)] : []),
    ...(take ? [button(t, "stuck-take", "Take over", "Go on with the step yourself in its own session, as hive take does", take.can ? () => on.takeOver() : undefined)] : []),
    ...(card.answer ? [sendButton(t, "stuck", box, on.goOn)] : []),
  ];
  return dialogOf(t, "stuck", card, on.close)
    .children(stuck ? why(t, card) : [])
    .children(stuck ? factLines("stuck", facts(t, card, take?.noTake)) : [])
    // The buttons stay at the bottom, also when nothing above them fills the dialog.
    .when(!stuck || !hasMore(card), (el) => el.child(div().flex_1().min_h(0)))
    .children(failureLines(t, "stuck", failures))
    .children(take?.why ? [v_flex().id("stuck-take-failure").flex_none().w_full().max_h(90).overflow_y_scrollbar().child(div().w_full().text_color(t.ansi1).child(take.why))] : [])
    .when(note !== null, (el) => el.child(noteLine(t, "stuck", note)))
    .when(sent !== undefined, (el) => el.child(sentLine(t, "stuck", sent === null ? "hive resume is on its way" : `Your answer is on its way: ${sent}`)))
    .children(canGoOn && card.answer ? [boxRow(t, "stuck", box)] : [])
    .children(buttonsRow(t, ways, issueButton(t, "stuck-issue", "Linear", card?.issue)));
}

/** Whether the last step said more than the reason has, which is so unless that has the whole of it. */
const saidMore = ({ said, text }) => Boolean(said) && !text.includes(said.text);
/** Whether there is more to show than the reason. */
const hasMore = (card) => saidMore(card) || Boolean(card.clear);

/** Why the card is stuck and for how long, and then, in a box that scrolls, all that its last step said, or the commands that clear it away. */
function why(t, card) {
  const { said, clear, text, since } = card;
  const markdown = (id, text) => div().w_full().child(TextView.markdown(id, text).raw_html(false).selectable(true));
  return [
    v_flex().id("stuck-why").flex_none().w_full().max_h(90).gap(2).overflow_y_scrollbar()
      .child(div().flex_none().text_size(11).text_color(t.muted).child(`Stuck for ${stoodFor(since)}`))
      .child(div().w_full().text_color(t.ansi1).child(text)),
    ...(!hasMore(card) ? [] : [v_flex().id("stuck-more").flex_1().min_h(0).w_full().px(12).py(10).gap(5).rounded(6).border_1().border_color(t.border).bg(t.surface).overflow_y_scrollbar()
      .when(saidMore(card), (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(`How ${said.step} ended:`)).child(markdown("stuck-said", said.text)))
      .when(Boolean(clear), (el) => el.child(markdown("stuck-clear", `\`\`\`sh\n${clear.join("\n")}\n\`\`\``)))]),
  ];
}

/** The step that the card is on, that you had it and from when to when, if you did, the model of it, what all its steps cost so far, and its worktree, each when hive knows it, and `noTake`, which is why its step can't be taken over, if there is one. */
function facts(t, card, noTake) {
  const { had, model, cost, name, folder } = card; // Just after an update of the panel, a card can still have no `had`.
  return [
    ...(card.at < card.steps.length ? [onStep(t, card)] : []),
    ...(had ? [fact(t, "You had it", `${had.step}, from ${timeOf(had.from)} ${had.to === null ? "on" : `to ${timeOf(had.to)}`}`)] : []),
    ...(model ? [fact(t, "Agent", modelName(model))] : []),
    ...(cost != null ? [fact(t, "Cost", `${money(cost)} so far, at API prices`)] : []),
    fact(t, "Worktree", div().id("stuck-worktree").w_full().truncate().tooltip(folder).child(name)),
    ...(noTake ? [fact(t, "Take over", div().id("stuck-no-take").w_full().truncate().tooltip(noTake).child(noTake))] : []),
  ];
}

/** The button for `hive resume`, named after the step that it runs, or after what it does for you when you had that step. A card that was broken down has no step left to run, and one that an older panel read doesn't say. */
function resumeButton(t, { resume: { step }, had }, on) {
  const [label, tip] = had
    ? ["Hand back", `Have ${step} run once more on what you did, as hive resume does`]
    : [step ? `Run ${step} again` : "Resume", step === null ? "Finish breaking it down, as hive resume does" : "Go on with it as it was, as hive resume does"];
  return button(t, "stuck-resume", label, tip, (_event, cx) => on.goOn(null, cx), true);
}

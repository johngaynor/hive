// The dialog of the layout hive-v3 that a click on the row of a See PR or No PR
// card in the tile Needs you opens: the card, how it stands and since when, what is
// known of its step, model and cost, and the buttons that open its pull request and
// its issue in the browser.
//
// It goes by the card's folder, so it follows the card in what main.js last read.
// Once the card isn't there any more, as after its pull request has merged and it
// was cleared away, it says so under the card as it last was.
//
// Herdr shows the dialog above everything, as this mod once more, and closes it
// on Esc or a click beside it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props } from "herdr";
import { AGE_MS, money, stepsTip } from "./agents.js";
import { buttonsRow, dialogOf, fact, issueButton, linkButton, onStep } from "./dialog.js";
import { modelName } from "./find.js";
import { stoodFor } from "./needs.js";
import { seen } from "./seen.js";
import { placeOf } from "./sending.js";

const SIZE = { width: 540, height: 260 };

export function openStands({ folder }) {
  openOverlay({ mod: "hive", props: { part: "stands", folder }, kind: "dialog", ...SIZE });
}

export class StandsDialog {
  /** The card as it was last read, or null when it was gone before the dialog could read it. */
  last = null;

  constructor(cx) {
    this.folder = props()?.folder;
    this.place = placeOf(seen());
    if (checking()) return;
    this.card();
    cx.timer.every(AGE_MS, (cx) => cx.notify());
  }

  /** The card, or undefined when it isn't among those that were last read. */
  card() {
    const card = seen().cards?.find(({ folder }) => folder === this.folder);
    if (card !== undefined) this.last = card;
    return card;
  }

  draw(t) {
    const note = this.card() !== undefined ? null
      : placeOf(seen()) === this.place ? "The card is gone."
      : "The panel has the cards of another place now, so how this one stands isn't known here.";
    return page(t, this.last, note, () => closeOverlay(props().overlay));
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
export function samples(t) {
  const card = { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", steps: ["plan", "build", "review", "pr"], at: 4, since: 0, model: "", cost: 6.2, link: "https://github.com/acme/api/pull/31", issue: "https://linear.app/acme/issue/LAB-126/show-a-total" };
  return [
    [card, null],
    [{ ...card, id: null, status: "No PR", text: "ended after pr, with no pull request", cost: null, link: null, issue: null }, null],
    [{ ...card, at: 2, model: "fable", issue: "https://github.com/acme/api/issues/12" }, null],
    [card, "The card is gone."],
    [null, "The card is gone."],
  ].map(([card, note], i) => div().id(`stands-sample-${i}`).h(SIZE.height).flex_none().child(page(t, card, note, () => {})));
}

/** `card` is the one to show, or null when it was gone before the dialog could read it, and `note` why it isn't known how it stands now, or null when it is. */
function page(t, card, note, close) {
  return dialogOf(t, "stands", card, close)
    // The line can be long, and the buttons have to stay in sight.
    .child(v_flex().id("stands-text").flex_1().min_h(0).w_full().gap(4).overflow_y_scrollbar()
      .children(note !== null ? [div().text_color(t.muted).child(note)] : [
        div().w_full().child(card.text),
        div().text_size(11).text_color(t.muted).child(`It has stood so for ${stoodFor(card.since)}`),
      ]))
    .children(note !== null ? [] : facts(t, card))
    .children(card === null ? [] : buttonsRow(t,
      linkButton(t, "stands-pr", "Open PR", "Open its pull request in the browser", card.link, true),
      issueButton(t, "stands-issue", "Linear", card.issue)));
}

/** The step that the card is on, or that it is past all of them, the model of that step when the factory names one, and what the card has cost when that is known. */
function facts(t, card) {
  const { steps, at, model, cost } = card;
  return [
    ...(steps.length === 0 ? [] : [at < steps.length ? onStep(t, card) : fact(t, "Steps", stepsTip(steps, at))]),
    ...(model ? [fact(t, "Agent", modelName(model))] : []),
    ...(cost == null ? [] : [h_flex().id("stands-cost").flex_none().w_full().tooltip("What its steps have cost so far, as Claude Code works it out").child(fact(t, "Cost", money(cost)))]),
  ];
}

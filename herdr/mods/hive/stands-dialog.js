// The dialog of the layout hive-v3 that a click on the row of a See PR or No PR
// card in the tile Needs you opens: the card, how it stands and since when, what is
// known of its step, model and cost, and the buttons that open its pull request and
// its issue in the browser.
//
// It goes by the card's folder, so it follows the card in what main.js last read.
// Once the card isn't there any more, as after its pull request has merged and it
// was cleared away, it says so under the card as it last was. When the cards, or
// those of its repo, can't be read, it says why, in the words of the tile.
//
// Herdr shows the dialog above everything, as this mod once more, and closes it
// on Esc or a click beside it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props } from "herdr";
import { seenIn } from "./all-spaces.js";
import { propsFor } from "./card-dialog.js";
import { AGE_MS, money, stepsTip } from "./card-look.js";
import { noCardsNote, unreadRepos } from "./card-list.js";
import { buttonsRow, dialogOf, fact, issueButton, linkButton, onStep } from "./dialog.js";
import { modelName } from "./find.js";
import { stoodFor } from "./needs.js";
import { placeOf } from "./sending.js";

const SIZE = { width: 540, height: 260 };

export function openStands(card) {
  openOverlay({ mod: "hive", props: propsFor("stands", card), kind: "dialog", ...SIZE });
}

export class StandsDialog {
  /** The card as it was last read, or null when it wasn't since the dialog opened. */
  last = null;

  constructor(cx) {
    this.folder = props()?.folder;
    this.readFor = props()?.space; // The id of the card's Herdr space when it was read for ALL.
    this.place = placeOf(this.at());
    this.space = this.at().space; // The Herdr space. In the same one, the place is another too once its repo can't be used any more.
    if (checking()) return;
    this.card();
    cx.timer.every(AGE_MS, (cx) => cx.notify());
  }

  /** What the panel last read where the card is. */
  at() {
    return seenIn(this.readFor);
  }

  /** The card, or undefined when it isn't among those that were last read. */
  card() {
    const card = this.at().cards?.find(({ folder }) => folder === this.folder);
    if (card !== undefined) this.last = card;
    return card;
  }

  draw(t) {
    const there = this.card() !== undefined;
    return page(t, this.last, there, this.notes(there), () => closeOverlay(props().overlay));
  }

  /** Why it isn't known how the card stands now, or nothing when it is. `there` is whether it is among the cards that the panel has, which are those of an earlier read when the last one failed. Each has whether it is a failure. */
  notes(there) {
    const at = this.at();
    if (there) return at.problem ? [{ text: noCardsNote(at), failed: true }] : [];
    if (at.space === this.space) {
      const note = noCardsNote(at);
      if (note !== null) return [{ text: note, failed: Boolean(at.problem) }];
      // It can be of any of them when it was never read.
      const unread = (at.unread ?? []).filter(({ name }) => this.last === null || name === this.last.repo);
      if (unread.length > 0) return unreadRepos({ unread }).map((text) => ({ text, failed: true }));
    }
    return [{ text: placeOf(at) === this.place ? "The card is gone." : "The panel has the cards of another place now, so how this one stands isn't known here.", failed: false }];
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
export function samples(t) {
  const card = { id: "LAB-126", title: "Show an order's total", name: "show-a-total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", steps: ["plan", "build", "review", "pr"], at: 4, since: 0, model: "", cost: 6.2, link: "https://github.com/acme/api/pull/31", issue: "https://linear.app/acme/issue/LAB-126/show-a-total" };
  const gone = [{ text: "The card is gone.", failed: false }];
  return [
    [card, true, []],
    [{ ...card, id: null, status: "No PR", text: "ended after pr, with no pull request", cost: null, link: null, issue: null }, true, []],
    [{ ...card, at: 2, model: "fable", issue: "https://github.com/acme/api/issues/12" }, true, []],
    [card, true, [{ text: "Couldn't read the cards: node ended with 1", failed: true }]],
    [card, false, gone],
    [null, false, gone],
  ].map(([card, there, notes], i) => div().id(`stands-sample-${i}`).h(SIZE.height).flex_none().child(page(t, card, there, notes, () => {})));
}

/** `card` is the one to show, as it was last read, or null when it never was, `there` whether the panel still has it, and `notes` why it isn't known how it stands now, as `notes` above gives them. */
function page(t, card, there, notes, close) {
  return dialogOf(t, "stands", card, close)
    // The lines can be long, and the buttons have to stay in sight.
    .child(v_flex().id("stands-text").flex_1().min_h(0).w_full().gap(4).overflow_y_scrollbar()
      .children(notes.map(({ text, failed }) => div().w_full().text_color(failed ? t.ansi1 : t.muted).child(text)))
      .children(!there ? [] : [
        div().w_full().child(card.text),
        div().text_size(11).text_color(t.muted).child(notes.length > 0 ? "It stood so when it was last read." : `It has stood so for ${stoodFor(card.since)}`),
      ]))
    .children(there ? facts(t, card) : [])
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

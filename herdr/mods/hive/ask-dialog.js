// The dialog of the layout hive-v3 that a click on the row of an Asking or
// Approve? card in the tile Needs you opens: the card, what it asks and which step
// asked, the step it is on, and the answers. One with a brief starts on that, and
// Show all shows all that it asks.
//
// It goes by the card's folder, so it follows the card in what main.js last read:
// the card's next question shows in it as it comes, and once the card asks nothing
// it says so and takes no answer. An answer is only taken here, since the dialog
// can be closed right after. needs.js sends it, as sending.js says, and shows why
// one wasn't sent too, for when the dialog is closed.
//
// Herdr shows the dialog above everything, as this mod once more, and closes it
// on Esc or a click beside it.
import { div } from "gpui-kit";
import { Input, InputState, TextView, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props } from "herdr";
import { AGE_MS, COLORS, stepBars, stepsTip } from "./agents.js";
import { whyNot } from "./answers.js";
import { modelName } from "./find.js";
import { stoodFor } from "./needs.js";
import { seen, sent, tellToSend, toSend, unsent } from "./seen.js";
import { placeOf, sharedFailures, take, unsentLine } from "./sending.js";
import { small } from "./switch.js";

const SIZE = { width: 540, height: 480 };
/** How often it looks for a new question, which needs a box. One can't be made while drawing. */
const BOX_MS = 300;

export function openAsk({ folder }) {
  openOverlay({ mod: "hive", props: { part: "ask", folder }, kind: "dialog", ...SIZE });
}

export class AskDialog {
  /** The card as it last asked something, or null when it hasn't since the dialog opened. */
  last = null;
  /** The box for the answer, and the key of the question that it is for. */
  box = null;
  boxOf = null;
  /** The key of the question that shows all that it asks, in place of its brief. */
  whole = null;

  constructor(cx) {
    this.folder = props()?.folder;
    this.place = placeOf(seen());
    if (checking()) return;
    this.makeBox();
    cx.timer.every(BOX_MS, (cx) => {
      if (this.makeBox()) cx.notify();
    });
    cx.timer.every(AGE_MS, (cx) => cx.notify());
  }

  /** The card as it was last read, or undefined when it wasn't among those. */
  card() {
    const card = seen().cards?.find(({ folder }) => folder === this.folder);
    if (card?.asks) this.last = card;
    return card;
  }

  /** Makes the box of the question that the card asks, if it is missing, and says whether it was. */
  makeBox() {
    const asks = this.card()?.asks;
    if (!asks || asks.key === this.boxOf) return false;
    const { key, quick } = asks;
    const box = InputState.new({ placeholder: quick === "approve" ? "Or say what to change" : "Answer in your own words" });
    box.on("change", (_event, cx) => cx.notify());
    box.on("submit", (_event, cx) => this.send(key, box.value(), cx));
    this.box = box;
    this.boxOf = key;
    return true;
  }

  /** Answers the question with this key, if the card still asks it. The tile Needs you sends it. */
  send(key, text, cx) {
    const card = this.card();
    if (card?.asks?.key !== key) return;
    const answer = take(card, text, sharedFailures);
    if (answer === null) return;
    for (const [old, { folder }] of Object.entries(unsent())) if (folder === this.folder) sharedFailures.delete(old);
    tellToSend([...toSend(), answer]);
    cx.notify();
  }

  draw(t) {
    const card = this.card();
    const { last } = this;
    const state = {
      card: card ?? last,
      asks: last?.asks ?? null,
      note: card?.asks ? null : this.stopped(card),
      sent: card?.asks ? sent()[card.asks.key] : undefined,
      box: card?.asks?.key === this.boxOf ? this.box : null,
      whole: last !== null && this.whole === last.asks.key,
      failures: Object.entries(unsent()).filter(([, { folder }]) => folder === this.folder),
    };
    return page(t, state, {
      close: () => closeOverlay(props().overlay),
      send: (text, cx) => this.send(last.asks.key, text, cx),
      show: (whole, cx) => {
        this.whole = whole ? last.asks.key : null;
        cx.notify();
      },
    });
  }

  /** Why the card takes no answer, as `card` is now, which asks nothing. */
  stopped(card) {
    if (placeOf(seen()) !== this.place) return "The panel has the cards of another place now, so this one can't be answered here.";
    const answer = this.last === null ? undefined : sent()[this.last.asks.key];
    if (card !== undefined && answer !== undefined) return `The card has your answer: ${answer}. It is ${card.status}.`;
    return whyNot({ cards: card === undefined ? [] : [{ ...card, asks: null }] }, { folder: this.folder });
  }
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
export function samples(t) {
  const asks = { key: "q1", quick: "yes", text: "Should the file have a header line?\n\n- The other exports have one.\n\nI recommend yes.", brief: "Export orders as CSV.\nShould the file have a header line?" };
  const card = { id: "LAB-123", title: "Export orders as CSV", name: "export", status: "Asking", steps: ["plan", "build", "review", "pr"], at: 0, since: 0, model: "fable", issue: "https://linear.app/acme/issue/LAB-123/export-orders", asks };
  const gate = { ...card, id: null, status: "Approve?", at: 2, model: "", issue: "https://github.com/acme/api/issues/12" };
  const none = { card, asks, note: null, sent: undefined, box: null, whole: false, failures: [] };
  const failure = { title: card.title, text: "Name the columns", why: "hive hasn't taken the answer. Its tab, hive: export, says why." };
  return [
    none,
    { ...none, whole: true, failures: [["q1", failure]] },
    { ...none, card: gate, asks: { ...asks, quick: "approve", brief: null } },
    { ...none, sent: "Name the columns" },
    { ...none, card: { ...card, status: "Working", at: 1 }, note: "The card is running already." },
    { ...none, card: null, asks: null, note: "The card is gone." },
  ].map((state, i) => div().id(`ask-sample-${i}`).h(SIZE.height).flex_none().child(page(t, state, { close() {}, send() {}, show() {} })));
}

/** `card` is the one to show, or null when it was gone before the dialog could read it, `asks` what it asks, or last did, `note` why it takes no answer, or null, `sent` the answer that is on its way, `box` the one to type in, `whole` whether all that it asks shows, and `failures` its answers that hive didn't get. */
function page(t, { card, asks, note, sent, box, whole, failures }, on) {
  const color = card === null ? t.muted : t[COLORS[card.status]];
  const close = div().id("ask-close").flex_none().px(4).text_size(16).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Close").on_click(on.close).child("×");
  return v_flex().id("ask").size_full().px(16).py(14).gap(9).bg(t.chrome).text_size(12).text_color(t.foreground)
    .child(h_flex().flex_none().w_full().gap(9).items_center()
      .children(card === null ? [div().flex_1()] : [
        div().id("ask-light").flex_none().size(7).rounded_full().bg(color),
        div().flex_none().text_size(11).font_semibold().text_color(color).child(card.status),
        div().id("ask-name").flex_none().max_w(160).truncate().text_size(14).font_semibold().tooltip(card.id ?? card.name).child(card.id ?? card.name),
        div().id("ask-title").flex_1().min_w(0).truncate().text_size(14).tooltip(card.title).child(card.title),
      ])
      .child(close))
    .when(card !== null && card.steps.length > 0, (el) => el.child(h_flex().flex_none().w_full().gap(10).items_center().text_size(11)
      .child(h_flex().id("ask-steps").flex_none().gap(3).items_center().tooltip(stepsTip(card.steps, card.at)).children(stepBars(t, card.steps, card.at, color)))
      .child(div().flex_1().min_w(0).text_color(t.muted).child(card.steps.join(" · ")))))
    .children(asks === null ? [] : [question(t, card, asks, note, whole, on)])
    .children(card === null || note !== null ? [] : facts(t, card))
    // What you typed can be long, and the buttons have to stay in sight.
    .children(failures.map(([key, failure]) => v_flex().id(`ask-failure-${key}`).flex_none().w_full().max_h(90).gap(2).overflow_y_scrollbar()
      .child(div().text_color(t.ansi1).child(unsentLine(failure)))
      .when(failure.text !== null, (el) => el.child(div().text_color(t.muted).child(`You answered: ${failure.text}`)))))
    .when(note !== null, (el) => el.child(div().flex_none().text_color(t.muted).child(note)))
    .when(sent !== undefined, (el) => el.child(div().id("ask-sent").flex_none().w_full().truncate().text_color(t.muted).tooltip(sent).child(`Your answer is on its way: ${sent}`)))
    .children(foot(t, card, asks, note === null && sent === undefined, box, on));
}

/** What the card asks, on the step's brief or, with `whole` or no brief, all of it. Which step asked and when is left out once it asks no more, as `note` says, since the card then stands elsewhere. */
function question(t, card, { text, brief }, note, whole, on) {
  const all = whole || !brief;
  return v_flex().flex_1().min_h(0).w_full().gap(6)
    .child(v_flex().relative().flex_1().min_h(0).w_full().rounded(6).bg(t.surface)
      // The edge is under the text and apart from it, since only it is thinned, to a third as the design has it.
      .child(div().id("ask-question-edge").absolute().top(0).left(0).size_full().rounded(6).border_1().border_color(note === null ? t.blocked : t.border).opacity(note === null ? 0.33 : 1))
      .child(v_flex().id("ask-question").flex_1().min_h(0).w_full().px(12).py(10).gap(5).overflow_y_scrollbar()
        .when(note === null, (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(`${card.steps[card.at] ?? "It"} asked ${stoodFor(card.since)} ago`)))
        .child(div().w_full().text_size(13).child(TextView.markdown(all ? "ask-text" : "ask-brief", all ? text : brief).raw_html(false).selectable(true)))))
    .when(Boolean(brief), (el) => el.child(h_flex().flex_none().text_size(11).child(all
      ? small(t, "ask-less", "Show less", "Go back to its brief", (_event, cx) => on.show(false, cx))
      : small(t, "ask-all", "Show all", "Show all that its step handed off", (_event, cx) => on.show(true, cx)))));
}

/** The step that the card is on, and the model of it when the factory names one. */
function facts(t, { steps, at, model }) {
  const fact = (name, text) => h_flex().flex_none().h(19).gap(8).items_center().text_size(11)
    .child(div().flex_none().w(74).text_color(t.muted).child(name)).child(div().flex_1().min_w(0).truncate().child(text));
  return [
    ...(at < steps.length ? [fact("On step", `${steps[at]}, ${at + 1} of ${steps.length}`)] : []),
    ...(model ? [fact("Agent", `${modelName(model)} · stopped until you answer`)] : []),
  ];
}

/** The box and the buttons for the answer, when it `takes` one, and the button that opens the card's issue. */
function foot(t, card, asks, takes, box, on) {
  const typed = box?.value() ?? "";
  const answer = (text) => (_event, cx) => on.send(text, cx);
  const answers = !takes ? [] : [
    ...(asks.quick === "approve"
      ? [button(t, "ask-approve", "Approve", "Approve it, and the card goes on", answer("approve"), true)]
      : [button(t, "ask-yes", "Yes", "Say yes to what it recommends", answer("yes"), true), button(t, "ask-no", "No", "Say no to what it recommends", answer("no"))]),
    button(t, "ask-send", "Send", ...(typed.trim() === "" ? [] : ["Send what you typed", answer(typed)])),
  ];
  const issue = card?.issue ?? "";
  // It comes from the card's run, and anything but a web page could open an app.
  const opens = !/^https?:\/\//.test(issue) ? [] : [button(t, "ask-issue", /^https:\/\/linear\.app\//.test(issue) ? "Open in Linear" : "Open issue", "Open its issue in the browser", (_event, cx) => cx.open_url(issue))];
  return [
    ...(takes ? [h_flex().id("ask-box").flex_none().w_full().h(32).items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .when(box !== null, (el) => el.child(Input.new(box).flex_1().min_w(0).h(30).px(8).text_size(12).text_color(t.foreground)))] : []),
    ...(answers.length + opens.length > 0 ? [h_flex().flex_none().w_full().gap(8).pt(9).items_center().border_t(1).border_color(t.border)
      .children(answers).child(div().flex_1()).children(opens)] : []),
  ];
}

/** The design system's large Button, for an answer to a question. The one that is `first` of its group stands out, and one with no `click` waits. `hover` is see-through, so the fill is under the button, which it then lightens. */
function button(t, id, label, tip, click, first = false) {
  const box = h_flex().id(id).flex_none().h(32).px(12).items_center().rounded(6).border_1().text_size(13).font_medium()
    .border_color(first ? t.solid : t.input).text_color(first ? t.solid_foreground : t.foreground).child(label);
  return div().flex_none().rounded(6).bg(first ? t.solid : t.raised).child(click === undefined
    ? box.opacity(0.6)
    : box.cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click));
}

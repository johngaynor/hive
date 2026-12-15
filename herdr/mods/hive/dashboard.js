// The Dashboard, over the side that your terminals are on: all that the cards of
// the repo you are in ask you, each in full, with a button for the answer that
// its step recommends and a box for any other.
//
// An answer is `hive answer`, run in a tab of its own in the card's folder, in
// place of an idle tab of the card's, which it closes first. tabs.js closes that
// tab once the step has ended and the card doesn't stay stuck. The
// panel can't read what that prints, so it looks at the card afresh just before,
// and again a while after. answers.js says what those looks mean.
//
// views.js switches to this. A click on a card that waits, in the Agents
// section, does too, and puts that card first. Going to another tab of the same
// space shows your terminals again. Another space has its own questions here.
import { div } from "gpui-kit";
import { Input, InputState, TextView, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces } from "herdr";
import { COLORS, noteOf } from "./agents.js";
import { maySend, whyNot, whyNotTaken } from "./answers.js";
import { seen, sent, tellSent } from "./seen.js";
import { age, closedHere, goTo, openAnswer } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { small } from "./watch.js";

/** How long hive has to take an answer, before the card can be answered again. */
const TAKES_MS = 20_000;
/** How often it looks for new questions, which each need a box. One can't be made while drawing. */
const BOXES_MS = 300;

/** The key of the question that shows first. */
let first = null;

/** Shows the Dashboard, with this question first. */
export function openDashboard(key) {
  first = key;
  show("dashboard");
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const ask = (key, quick, text) => ({ key, quick, text, command: ["node", "cli.ts", "answer"] });
const CARDS = [
  { id: "LAB-128", title: "Filter the orders", name: "filter", status: "Approve?", asks: ask("q1", "approve", "**Type:** feat\n\n- [ ] It filters.\n\nApprove the plan.") },
  { id: null, title: "Export orders as CSV", name: "export", status: "Asking", asks: ask("q2", "yes", "Should the file have a header line?\n\nI recommend yes.") },
  { id: "LAB-131", title: "Sort the orders", name: "sort", status: "Stuck", asks: null },
].map((card) => ({ text: "", steps: ["plan", "build"], at: 0, since: 0, folder: `/code/${card.name}`, pid: null, cost: null, ...card }));
const API = { repo: "/code/api", cards: CARDS };
const FAILED = { repo: "/code/api", title: "Export orders as CSV", text: "Name the columns", why: "The card is gone." };
const SAMPLES = [
  [API, {}],
  [API, { sent: { q1: "approve", q2: "Name the columns" } }],
  [API, { failures: new Map([["q2", FAILED], ["gone", FAILED]]) }],
  [{ ...API, problem: "node ended with 1" }, {}],
  [{ ...API, cards: [] }, {}],
  [{ ...API, cards: CARDS.slice(2) }, {}],
  [{ repo: null, cards: [] }, {}],
  [{}, {}],
];

export function samples(t) {
  return SAMPLES.map(([at, state], i) => div().id(`dashboard-sample-${i}`).h(400).flex_none().child(page(t, at, { boxes: new Map(), sent: {}, failures: new Map(), ...state })));
}

export class Dashboard {
  /** The box for each question's answer, by its key. They stay while another repo's questions show. */
  boxes = new Map();
  /** The answers that hive didn't get, by the key of their question, and why. */
  failures = new Map();
  /** The space and the tab that this was last drawn over, and how often a view had been asked for by then. */
  over = {};

  constructor(cx) {
    this.cx = cx;
    if (checking()) return;
    this.makeBoxes();
    cx.timer.every(BOXES_MS, (cx) => {
      if (this.makeBoxes()) cx.notify();
    });
  }

  /** Makes the boxes that are missing, and says whether there were any. */
  makeBoxes() {
    const missing = (seen().cards ?? []).filter(({ asks }) => asks && !this.boxes.has(asks.key));
    for (const { folder, asks } of missing) {
      const box = InputState.new({ placeholder: asks.quick === "approve" ? "Or say what to change" : "Or type another answer" });
      box.on("change", (_event, cx) => cx.notify());
      box.on("submit", (_event, cx) => {
        const card = seen().cards?.find((card) => card.folder === folder && card.asks?.key === asks.key);
        if (card !== undefined) this.send(card, box.value(), cx);
      });
      this.boxes.set(asks.key, box);
    }
    return missing.length > 0;
  }

  /** Answers the card, once a fresh look has shown that it still asks the same. */
  send(card, text, cx) {
    if (!maySend(card, new Set(Object.keys(sent())), text)) return;
    const { key, command } = card.asks;
    const { repo } = seen();
    const space = spaces().find((space) => space.active)?.id; // The tab opens there, whichever space you are in by then.
    tellSent({ ...sent(), [key]: text });
    this.failures.delete(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let why = whyNot(await look(card.folder), card);
      try {
        if (why === null) await openAnswer(card, [...command, text], key, space);
      } catch (error) {
        why = `Couldn't open a tab: ${error.message}`;
      }
      if (why !== null) this.fail(card, { repo, text, why }, cx);
      else this.cx.timer.after(TAKES_MS, (cx) => this.check(card, { repo, text }, cx));
    });
  }

  /** Sees whether hive has taken the answer. */
  check(card, answer, cx) {
    cx.spawn(async (cx) => {
      const why = whyNotTaken(await look(card.folder), card);
      if (why !== null) this.fail(card, { ...answer, why }, cx);
    });
  }

  /** Lets the question be answered again, and says why it has to be. The box still has what you typed. */
  fail(card, answer, cx) {
    const { [card.asks.key]: _answer, ...others } = sent();
    tellSent(others);
    this.failures.set(card.asks.key, { title: card.title, ...answer });
    cx.notify();
  }

  dismiss(key, cx) {
    this.failures.delete(key);
    cx.notify();
  }

  draw(t) {
    const space = spaces().find((space) => space.active);
    const now = { space: space?.id, tab: space?.tabs.find((tab) => tab.active)?.id, asked };
    const { over } = this;
    this.over = now;
    if (shown() === "dashboard" && over.asked === asked && over.space === now.space && over.tab !== now.tab && !closedHere(over.tab)) show("work");
    return page(t, seen(), { boxes: this.boxes, sent: sent(), failures: this.failures, send: this.send.bind(this), dismiss: this.dismiss.bind(this) });
  }
}

/** Reads the cards of the repo that `folder` is in afresh, as main.js does. Of those, only the one in `folder` counts here. */
async function look(folder) {
  try {
    const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, folder]);
    if (code !== 0) throw new Error(stderr.trim().split("\n").find((line) => line.includes("Error")) ?? `node ended with ${code}`);
    return JSON.parse(stdout);
  } catch (error) {
    return { cards: [], problem: error.message };
  }
}

/** `on` has how answering stands, and what a click does. */
function page(t, at, on) {
  const cards = (at.cards ?? []).filter(({ asks }) => asks);
  const waiting = [...cards.filter(({ asks }) => asks.key === first), ...cards.filter(({ asks }) => asks.key !== first)];
  const note = noteOf({ ...at, cards: at.cards ?? [] }) ?? (cards.length === 0 ? "Nothing needs an answer from you." : null);
  // An answer to a question that isn't asked any more has no place of its own below.
  const lost = [...on.failures].filter(([key, { repo }]) => repo === at.repo && !cards.some(({ asks }) => asks.key === key));
  return v_flex().id("dashboard").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .when(note !== null, (el) => el.child(div().flex_none().text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .children(lost.map((each) => unsent(t, each, on)))
    .children(waiting.map((card) => question(t, card, on)));
}

const panel = (t, id) => v_flex().id(id).flex_none().w_full().p(14).gap(10).rounded(8).border_1().border_color(t.border).bg(t.chrome);

/** An answer that hive didn't get, with what it said, so that you can use it elsewhere. */
function unsent(t, [key, { title, text, why }], on) {
  return panel(t, `unsent-${key}`)
    .child(h_flex().gap(8).items_start()
      .child(div().flex_1().min_w(0).text_color(t.ansi1).child(`Your answer to ${title} wasn't sent. ${why}`))
      .child(div().id(`unsent-close-${key}`).flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Clear this").on_click((_event, cx) => on.dismiss(key, cx)).child("×")))
    .child(div().text_color(t.muted).child(`You answered: ${text}`));
}

/** A card, all that it asks, and what you can answer. */
function question(t, card, on) {
  const { id, title, status, steps, at, since, asks } = card;
  const { key } = asks;
  const answer = on.sent[key];
  const failure = on.failures.get(key);
  return panel(t, `question-${key}`)
    .child(h_flex().gap(8).items_center().text_size(12)
      .when(id !== null, (el) => el.child(div().flex_none().text_color(t.dim).child(id)))
      .child(div().id(`question-title-${key}`).flex_1().min_w(0).truncate().text_size(14).font_semibold().tooltip(title).child(title))
      .child(div().flex_none().text_color(t.dim).child(`${steps[at] ?? ""} · ${age(since)}`))
      .child(div().flex_none().font_semibold().text_color(t[COLORS[status]]).child(status)))
    .child(div().w_full().child(TextView.markdown(`question-text-${key}`, asks.text).raw_html(false).selectable(true)))
    .when(failure !== undefined, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(failure.why)))
    .child(answer === undefined ? reply(t, card, on) : div().text_color(t.working).child(`Your answer is on its way: ${answer}`));
}

function reply(t, card, on) {
  const { key, quick } = card.asks;
  const box = on.boxes.get(key);
  const text = box?.value() ?? "";
  const [label, tip] = quick === "approve" ? ["Approve", "Approve it, and the card goes on"] : ["Yes", "Say yes to what it recommends"];
  const send = text.trim() === "" ? [] : ["Send what you typed", (_event, cx) => on.send(card, text, cx)];
  return h_flex().w_full().gap(8).items_center()
    .child(small(t, `quick-${key}`, label, tip, (_event, cx) => on.send(card, quick, cx)))
    .child(h_flex().flex_1().min_w(0).h(28).items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .when(box !== undefined, (el) => el.child(Input.new(box).flex_1().min_w(0).h(26).px(8).text_size(12).text_color(t.foreground))))
    .child(small(t, `send-${key}`, "Send", ...send))
    .child(small(t, `terminal-${key}`, "Open a terminal", "Go to its tab, or open one in its folder", () => goTo(card)));
}

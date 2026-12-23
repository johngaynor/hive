// The Dashboard, over the side that your terminals are on: all that the cards of
// the repo you are in ask you. Each question starts closed, on its title and the
// first line of what it asks. A click opens it to its step's brief, with a button
// for the answer that its step recommends and a box for any other, and Show all
// opens it to all that it asks, which Show less takes back to the brief. One with
// no brief opens straight to all of it. A click on its title closes it again.
// How far each is open stays while the Dashboard redraws and while another
// repo's questions show. In the folder of a space with several repos, it has the
// cards of all of them, each with its repo's name.
//
// Below them, Also needs you has the cards that wait for you with no question:
// See PR, No PR and Stuck. A card whose line names a pull request has Open PR,
// which opens it in the browser. A stuck one has all that its last step said, and
// the command that opens that step's session. One that `hive resume` goes on with
// has Resume, and one that `hive answer` does has a box for what its step is to do
// differently. After those it has what the watch that runs says needs you that
// isn't a card: the repo's main folder, when its default branch can't be brought
// up to date, and each machine that can't run the tests.
//
// How the watch stands is in the sidebar's Services section, which services.js
// draws, and what it did in the Services tile of hive-v3, which services-tile.js draws, and
// the routines are in the Routines tab, which routineview.js draws.
//
// An answer is `hive answer`, and a resume `hive resume`, each run in a tab of
// its own in the card's folder, in place of an idle tab of the card's, which it
// closes first. tabs.js closes that tab once the step has ended and the card
// doesn't stay stuck. The panel can't read what that prints, so it looks at the
// card afresh just before, and again a while after. answers.js says what those
// looks mean. The Dashboard's tab counts the questions and all of Also needs
// you, less the cards whose answer or resume is on its way.
//
// Herdr opens on this, and views.js switches to it. A click on a card that asks
// you something or is stuck, in the Agents section, does too, and puts that card
// first. Going to another tab of the same space shows your terminals again.
// Another space has its own questions here.
import { div } from "gpui-kit";
import { Input, InputState, TextView, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, spaces } from "herdr";
import { COLORS, noCardsNote, unreadRepos } from "./agents.js";
import { maySend, mayResume, mayTell, needing, whyNot, whyNotResumed, whyNotResumedYet, whyNotTaken, withFirst } from "./answers.js";
import { lineOf } from "./find.js";
import { seen, sent, tellSent } from "./seen.js";
import { small, tag } from "./switch.js";
import { age, closedHere, goTo, openAnswer, openShell } from "./tabs.js";
import { asked, show, shown } from "./views.js";
import { NO_REPO } from "./watching.js";

/** How long hive has to take an answer, before the card can be answered again. */
const TAKES_MS = 20_000;
/** How often it looks for new questions, which each need a box. One can't be made while drawing. */
const BOXES_MS = 300;

/** The folder of the card that shows first. It is no key, since a card whose run can't be read has none. */
let first = null;

/** Shows the Dashboard, with the card in this folder first. */
export function openDashboard(folder) {
  first = folder;
  show("dashboard");
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const ask = (key, quick, text, brief = null) => ({ key, quick, text, brief, command: ["node", "cli.ts", "answer"] });
const resumes = (key) => ({ key, command: ["node", "cli.ts", "resume"] });
const tells = (key) => ({ key, command: ["node", "cli.ts", "answer"] });
const says = (text, session = "0a1b2c3d") => ({ step: "build", text, session });
const CARDS = [
  { id: "LAB-128", title: "Filter the orders", name: "filter", status: "Approve?", asks: ask("q1", "approve", "**Type:** feat\n\n- [ ] It filters.\n\nApprove the plan.", "The orders page gets a filter by status.\nThe plan has one slice, with a test of each status.\nApprove the plan, or say what to change.") },
  { id: null, title: "Export orders as CSV", name: "export", status: "Asking", asks: ask("q2", "yes", "Should the file have a header line?\n\nI recommend yes.") },
  { id: "LAB-131", title: "Sort the orders", name: "sort", status: "Stuck", text: "build failed: There is no orders table.", resume: resumes("r1"), answer: tells("r1"), said: says("There is no orders table.\n\n- The migration isn't on main.\n- `orders.ts` expects it.") },
].map((card) => ({ text: "", steps: ["plan", "build"], at: 0, since: 0, folder: `/code/${card.name}`, pid: null, cost: null, model: "", asks: null, link: null, resume: null, answer: null, said: null, ...card }));
const OTHERS = [
  { id: "LAB-126", title: "Show an order's total", name: "total", status: "See PR", text: "ready to merge, https://github.com/acme/api/pull/31", link: "https://github.com/acme/api/pull/31" },
  { id: "LAB-125", title: "Page through the orders", name: "page", status: "No PR", text: "ended after review, with no pull request" },
  { id: null, title: "gone", name: "gone", status: "Stuck", text: "Its factory can't be read." },
  { id: "LAB-129", title: "Round the prices", name: "round", status: "On PR", text: "waits for the checks on https://github.com/acme/api/pull/33" },
].map((card) => ({ ...CARDS[2], resume: null, answer: null, said: null, ...card, folder: `/code/${card.name}` }));
/** Other ways to be stuck: with one line and no session, broken down, which can only be resumed, on no branch, and cut off as it started. */
const STUCK = [
  { name: "crashed", text: "build stopped: claude isn't installed", resume: resumes("r2"), answer: tells("r2"), said: says("claude isn't installed", null) },
  { name: "sliced", text: "broken down, but its worktree is still there", resume: resumes("r3"), answer: null, said: says("It is more than one slice.") },
  { name: "off-branch", text: "its worktree is on no branch, and needs to go back to card/off-branch", resume: null, answer: null, said: null },
  {
    id: null,
    title: "cut-off",
    name: "cut-off",
    text: "its start was cut off, and it has no run. Clear it away to start the card again",
    steps: [],
    resume: null,
    answer: null,
    said: null,
    clear: ['cd "/code/api"', 'git worktree remove --force --force "/code/api-worktrees/cut-off"', "git branch -D card/cut-off"],
  },
].map((card) => ({ ...CARDS[2], ...card, folder: `/code/${card.name}` }));
const API = { repo: "/code/api", cards: CARDS };
/** The folder of a space with two repos. */
const SEVERAL = { repo: null, repos: [{ name: "api", folder: "/code/api" }, { name: "web", folder: "/code/web" }], noRepo: NO_REPO };
const FAILED = { place: "/code/api", title: "Export orders as CSV", text: "Name the columns", why: "The card is gone." };
const NOT_RESUMED = { place: "/code/api", title: "Sort the orders", text: null, why: "hive hasn't resumed the card. Its tab, hive: sort, says why." };
const NOT_TOLD = { ...NOT_RESUMED, text: "Sort by date", why: "hive hasn't taken the answer. Its tab, hive: sort, says why." };
const NEEDS = [
  { kind: "repo", name: "api", text: "main isn't up to date, since the checkout is on mine" },
  { kind: "machine", name: "mini-3", text: "ssh: connect to host mini-3 port 22: Operation timed out" },
];
const NOW = new Date(2026, 0, 5, 14, 31).getTime();
const ALSO = { repo: "/code/api", cards: [CARDS[2], ...OTHERS] };
/** Herdr's check gives all the samples together little time, so each state is in one of these, with no more cards around it than it needs. */
const SAMPLES = [
  [{ ...ALSO, watch: { needs: NEEDS } }, {}],
  [API, {}], // Its questions are closed.
  [{ ...API, cards: CARDS.slice(0, 2) }, { opened: new Map([["q1", "brief"], ["q2", "all"]]) }], // One at its brief, and one with none, opened to all of it.
  [{ ...API, cards: CARDS.slice(0, 1) }, { opened: new Map([["q1", "all"]]) }], // One with a brief, opened to all of it.
  [{ ...API, cards: CARDS.slice(0, 2) }, { sent: { q1: "approve", q2: "Name the columns" }, first: "/code/export" }],
  [{ ...API, cards: CARDS.slice(1) }, { failures: new Map([["q2", FAILED], ["gone", FAILED]]), opened: new Map([["q2", "all"]]), first: "/code/sort" }],
  [{ ...API, cards: [], problem: "node ended with 1" }, {}],
  [{ repo: null, cards: [] }, {}],
  [{ ...SEVERAL, cards: [{ ...CARDS[0], repo: "api" }, { ...CARDS[2], repo: "web" }] }, {}],
  [{ ...SEVERAL, cards: [] }, {}],
  [{ ...SEVERAL, cards: [], unread: [{ name: "web", why: "fatal: detected dubious ownership in repository at '/code/web'" }] }, {}],
  [{}, {}],
  [{ ...API, cards: CARDS.slice(2) }, { sent: { r1: null } }],
  [{ ...API, cards: CARDS.slice(2) }, { sent: { r1: "Sort by date" } }],
  [{ ...API, cards: CARDS.slice(2) }, { failures: new Map([["r1", NOT_TOLD], ["r0", NOT_RESUMED]]) }],
  [{ ...API, cards: STUCK }, {}],
];

export function samples(t) {
  return SAMPLES.map(([at, state], i) => div().id(`dashboard-sample-${i}`).h(400).flex_none().child(page(t, at, { boxes: new Map(), sent: {}, failures: new Map(), opened: new Map(), now: NOW, ...state })));
}

export class Dashboard {
  /** The box for the answer to each question, and to each stuck card, by its key. They stay while another repo's questions show. */
  boxes = new Map();
  /** The answers that hive didn't get, by the key of their question, and why. */
  failures = new Map();
  /** How far each question is open, by its key: "brief" when it shows its step's brief, and "all" when it shows all that it asks. One that isn't here is closed, so a card's next question starts closed. They stay while another repo's questions show. */
  opened = new Map();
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
    const keyOf = ({ asks, answer }) => (asks ?? answer)?.key; // A stuck card asks nothing.
    const missing = (seen().cards ?? []).filter((card) => keyOf(card) !== undefined && !this.boxes.has(keyOf(card)));
    for (const { folder, asks, answer } of missing) {
      const { key } = asks ?? answer;
      const box = InputState.new({ placeholder: !asks ? "Say what to do differently" : asks.quick === "approve" ? "Or say what to change" : "Or type another answer" });
      box.on("change", (_event, cx) => cx.notify());
      box.on("submit", (_event, cx) => {
        const card = seen().cards?.find((card) => card.folder === folder && keyOf(card) === key);
        if (card?.asks) this.send(card, box.value(), cx);
        else if (card !== undefined) this.carryOn(card, box.value(), cx);
      });
      this.boxes.set(key, box);
    }
    return missing.length > 0;
  }

  /** Answers the card, once a fresh look has shown that it still asks the same. */
  send(card, text, cx) {
    if (!maySend(card, new Set(Object.keys(sent())), text)) return;
    const { key, command } = card.asks;
    const place = placeOf(seen());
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
      if (why !== null) this.fail(card, card.asks.key, { place, text, why }, cx);
      else this.cx.timer.after(TAKES_MS, (cx) => this.check(card, { place, text }, cx));
    });
  }

  /** Sees whether hive has taken the answer. */
  check(card, answer, cx) {
    cx.spawn(async (cx) => {
      const why = whyNotTaken(await look(card.folder), card);
      if (why !== null) this.fail(card, card.asks.key, { ...answer, why }, cx);
    });
  }

  /** Resumes the stuck card, or with a `text` tells it that, as what to do differently, once a fresh look has shown that it is stuck the same. */
  carryOn(card, text, cx) {
    const keys = new Set(Object.keys(sent()));
    if (text === null ? !mayResume(card, keys) : !mayTell(card, keys, text)) return;
    const of = text === null ? "resume" : "answer";
    const { key, command } = card[of];
    const place = placeOf(seen());
    const space = spaces().find((space) => space.active)?.id; // The tab opens there, whichever space you are in by then.
    tellSent({ ...sent(), [key]: text });
    this.failures.delete(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let why = whyNotResumed(await look(card.folder), card, of);
      try {
        if (why === null) await openAnswer(card, text === null ? command : [...command, text], key, space);
      } catch (error) {
        why = `Couldn't open a tab: ${error.message}`;
      }
      if (why !== null) this.fail(card, key, { place, text, why }, cx);
      else this.cx.timer.after(TAKES_MS, (cx) => this.checkCarriedOn(card, of, { place, text }, cx));
    });
  }

  /** Sees whether hive has gone on with the card. The key is let go whatever it finds, or a card that is stuck again could never be resumed. */
  checkCarriedOn(card, of, how, cx) {
    const { key } = card[of];
    cx.spawn(async (cx) => {
      const why = whyNotResumedYet(await look(card.folder), card, of);
      if (why !== null) this.fail(card, key, { ...how, why }, cx);
      else this.letGo(key, cx);
    });
  }

  /** Lets the key be used again. */
  letGo(key, cx) {
    const { [key]: _sent, ...others } = sent();
    tellSent(others);
    cx.notify();
  }

  /** Lets the question be answered, or the card resumed, again, and says why it has to be. The box still has what you typed. */
  fail(card, key, failure, cx) {
    this.failures.set(key, { title: card.title, ...failure });
    this.letGo(key, cx);
  }

  /** Opens the question with this key as far as `stage` says, "brief" or "all", or closes it with null. */
  open(key, stage, cx) {
    if (stage !== null) this.opened.set(key, stage);
    else this.opened.delete(key);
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
    // Herdr opens on this, and can know the space before the tab. The first tab after none isn't you going to another.
    const wentOn = over.tab !== undefined && over.tab !== now.tab && !closedHere(over.tab);
    if (shown() === "dashboard" && over.asked === asked && over.space === now.space && wentOn) show("work");
    return page(t, seen(), { boxes: this.boxes, sent: sent(), failures: this.failures, opened: this.opened, first, now: Date.now(), open: this.open.bind(this), send: this.send.bind(this), carryOn: this.carryOn.bind(this), dismiss: this.dismiss.bind(this) });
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

/** Whose cards were read as `at`: the repo, or with no one repo, as in the folder of a space with several, the id of the Herdr space. An answer that wasn't sent shows only there. */
const placeOf = ({ repo, space }) => repo ?? space;

/** `on` has how answering stands, the folder of the card that shows first, the time, and what a click does. */
function page(t, at, on) {
  const found = needing(at.cards ?? [], new Set(Object.keys(on.sent)), at.watch?.needs);
  const { first, questions, also, needs } = withFirst(found, on.first);
  const all = [...found.questions, ...found.also];
  const unread = unreadRepos(at);
  const note = noCardsNote(at) ?? (all.length + needs.length + unread.length === 0 ? "Nothing needs you." : null); // A card that couldn't be read may need you.
  // An answer or a resume that isn't asked for any more has no place of its own below.
  const listed = (key) => all.some(({ asks, resume }) => asks?.key === key || resume?.key === key);
  const lost = [...on.failures].filter(([key, { place }]) => place === placeOf(at) && !listed(key));
  return v_flex().id("dashboard").size_full().overflow_y_scrollbar().bg(t.background).p(16).gap(12).text_size(13).text_color(t.foreground)
    .when(note !== null, (el) => el.child(div().flex_none().text_color(at.problem ? t.ansi1 : t.muted).child(note)))
    .children(unread.map((line) => div().flex_none().text_color(t.ansi1).child(line)))
    .children(lost.map((each) => unsent(t, each, on)))
    .when(first !== null, (el) => el.child(first.asks ? question(t, first, on) : other(t, first, on)))
    .children(questions.map((card) => question(t, card, on)))
    .when(also.length + needs.length > 0, (el) => el.child(div().flex_none().font_semibold().text_color(t.muted).child("Also needs you"))
      .children(also.map((card) => other(t, card, on))).children(needs.map((need) => notACard(t, need))));
}

/** A machine that can't run the tests, or the repo's main folder that can't be brought up to date, and why. */
function notACard(t, { kind, name, text }) {
  const [title, status] = kind === "machine" ? ["Can't run the tests", "Unreachable"] : ["Can't be brought up to date", "Stuck"];
  return panel(t, `need-${kind}-${name}`)
    .child(h_flex().gap(8).items_center().text_size(12)
      .child(div().flex_none().text_color(t.dim).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(title))
      .child(div().flex_none().font_semibold().text_color(t[COLORS.Stuck]).child(status)))
    .child(div().id(`need-text-${kind}-${name}`).text_color(t.muted).tooltip(text).child(text));
}

/** A box on the page, also for the Routines and Space tabs and the All spaces view. */
export const panel = (t, id) => v_flex().id(id).flex_none().w_full().p(14).gap(10).rounded(8).border_1().border_color(t.border).bg(t.chrome);

/** An answer that hive didn't get, with what it said, so that you can use it elsewhere. */
function unsent(t, [key, { title, text, why }], on) {
  return panel(t, `unsent-${key}`)
    .child(h_flex().gap(8).items_start()
      .child(div().flex_1().min_w(0).text_color(t.ansi1).child(`Your ${text === null ? "resume of" : "answer to"} ${title} wasn't sent. ${why}`))
      .child(div().id(`unsent-close-${key}`).flex_none().px(5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Clear this").on_click((_event, cx) => on.dismiss(key, cx)).child("×")))
    .when(text !== null, (el) => el.child(div().text_color(t.muted).child(`You answered: ${text}`)));
}

/** A card that needs you with no question, how it stands, and what you can do about it. One of an older panel has no `answer`, `said` or `clear`. */
function other(t, card, on) {
  const { id, title, status, steps, at, since, folder, link, resume, answer, said, clear, repo } = card;
  const failure = resume && on.failures.get(resume.key);
  const way = resume ? on.sent[resume.key] : undefined;
  const waits = way === undefined; // For you, since nothing is on its way.
  const text = lineOf(card);
  const buttons = [
    ...(link ? [small(t, `open-${folder}`, "Open PR", "Open its pull request in the browser", (_event, cx) => cx.open_url(link))] : []),
    ...(status === "Stuck" && waits ? [small(t, `shell-${folder}`, "Open a terminal", "Go to a shell in its folder", (_event, cx) => cx.spawn(() => openShell(card)))] : []),
    ...(resume && waits ? [small(t, `resume-${folder}`, "Resume", "Go on with it as it was, as hive resume does", (_event, cx) => on.carryOn(card, null, cx))] : []),
  ];
  return panel(t, `other-${folder}`)
    .child(h_flex().gap(8).items_center().text_size(12)
      .when(id !== null, (el) => el.child(div().flex_none().text_color(t.dim).child(id)))
      .when(Boolean(repo), (el) => el.child(tag(t, `other-repo-${folder}`, repo)))
      .child(div().id(`other-title-${folder}`).flex_1().min_w(0).truncate().text_size(14).font_semibold().tooltip(title).child(title))
      .child(div().flex_none().text_color(t.dim).child(`${steps[at] ?? ""} · ${age(since)}`))
      .child(div().flex_none().font_semibold().text_color(t[COLORS[status]]).child(status)))
    .child(div().id(`other-text-${folder}`).text_color(t.muted).tooltip(text).child(text))
    .when(Boolean(clear), (el) => el.child(div().w_full().child(TextView.markdown(`other-clear-${folder}`, `\`\`\`sh\n${clear.join("\n")}\n\`\`\``).raw_html(false).selectable(true))))
    // The line above has the whole of it already when it is one line and the card is stuck on that.
    .when(Boolean(said) && !text.includes(said.text), (el) => el
      .child(div().text_size(12).text_color(t.dim).child(`How ${said.step} ended:`))
      .child(div().w_full().child(TextView.markdown(`other-said-${folder}`, said.text).raw_html(false).selectable(true))))
    .when(Boolean(said?.session), (el) => el
      .child(div().w_full().text_size(12).child(TextView.markdown(`other-session-${folder}`, `To see how ${said.step} went: \`claude --resume ${said.session}\``).raw_html(false).selectable(true))))
    .when(failure !== undefined && failure !== null, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(failure.why)))
    .when(!waits, (el) => el.child(div().text_color(t.working).child(way === null ? "hive resume is on its way" : `Your answer is on its way: ${way}`)))
    .when(Boolean(answer) && waits, (el) => el.child(h_flex().w_full().gap(8).items_center().children(typed(t, answer.key, on, (text, cx) => on.carryOn(card, text, cx)))))
    .when(buttons.length > 0, (el) => el.child(h_flex().gap(8).items_center().children(buttons)));
}

/** The box with this key, and Send beside it, which does nothing until something is typed. */
function typed(t, key, on, send) {
  const box = on.boxes.get(key);
  const text = box?.value() ?? "";
  const click = text.trim() === "" ? [] : ["Send what you typed", (_event, cx) => send(text, cx)];
  return [
    h_flex().flex_1().min_w(0).h(28).items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
      .when(box !== undefined, (el) => el.child(Input.new(box).flex_1().min_w(0).h(26).px(8).text_size(12).text_color(t.foreground))),
    small(t, `send-${key}`, "Send", ...click),
  ];
}

/** The first line of what a card asks that has anything on it. */
const firstLine = (text) => text.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

/** A card, what it asks, and what you can answer. It starts closed, on its title and the first line of what it asks. A click opens it to its step's brief, and Show all to all that it asks, which Show less takes back to the brief. A question with no brief opens straight to all of it. A click on its title closes it again. */
function question(t, card, on) {
  const { id, title, status, steps, at, since, asks, repo } = card;
  const { key, brief } = asks;
  const answer = on.sent[key];
  const failure = on.failures.get(key);
  const stage = on.opened.get(key);
  const open = stage !== undefined;
  const all = stage === "all" || (open && !brief);
  const line = firstLine(asks.text);
  return panel(t, `question-${key}`)
    .when(!open, (el) => el.cursor_pointer().tooltip("Open it").on_click((_event, cx) => on.open(key, brief ? "brief" : "all", cx)))
    .child(h_flex().gap(8).items_center().text_size(12)
      .when(open, (el) => el.id(`question-head-${key}`).cursor_pointer().tooltip("Close it").on_click((_event, cx) => on.open(key, null, cx)))
      .when(id !== null, (el) => el.child(div().flex_none().text_color(t.dim).child(id)))
      .when(Boolean(repo), (el) => el.child(tag(t, `question-repo-${key}`, repo)))
      .child(div().id(`question-title-${key}`).flex_1().min_w(0).truncate().text_size(14).font_semibold().tooltip(title).child(title))
      .child(div().flex_none().text_color(t.dim).child(`${steps[at] ?? ""} · ${age(since)}`))
      .child(div().flex_none().font_semibold().text_color(t[COLORS[status]]).child(status)))
    .when(!open, (el) => el.child(div().id(`question-line-${key}`).w_full().truncate().text_color(t.muted).tooltip(line).child(line)))
    .when(open && !all, (el) => el.child(div().w_full().child(TextView.markdown(`question-brief-${key}`, brief).raw_html(false).selectable(true))))
    .when(all, (el) => el.child(div().w_full().child(TextView.markdown(`question-text-${key}`, asks.text).raw_html(false).selectable(true))))
    .when(failure !== undefined, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(failure.why)))
    .when(answer !== undefined, (el) => el.child(div().text_color(t.working).child(`Your answer is on its way: ${answer}`)))
    .when(open && answer === undefined, (el) => el.child(reply(t, card, on)))
    .when(open && Boolean(brief), (el) => el.child(h_flex().child(all
      ? small(t, `question-less-${key}`, "Show less", "Go back to its brief", (_event, cx) => on.open(key, "brief", cx))
      : small(t, `question-all-${key}`, "Show all", "Show all that its step handed off", (_event, cx) => on.open(key, "all", cx)))));
}

function reply(t, card, on) {
  const { key, quick } = card.asks;
  const [label, tip] = quick === "approve" ? ["Approve", "Approve it, and the card goes on"] : ["Yes", "Say yes to what it recommends"];
  return h_flex().w_full().gap(8).items_center()
    .child(small(t, `quick-${key}`, label, tip, (_event, cx) => on.send(card, quick, cx)))
    .children(typed(t, key, on, (text, cx) => on.send(card, text, cx)))
    .child(small(t, `terminal-${key}`, "Open a terminal", "Go to its tab, or open one in its folder", () => goTo(card)));
}

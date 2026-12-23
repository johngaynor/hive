// What the dialogs of a card in the layout hive-v3 share: that of a card that asks,
// which ask-dialog.js draws, and that of a stuck one, which stuck-dialog.js draws.
// A click on the card's row in the tile Needs you opens either. Each piece takes
// the start of its ids, such as `ask`, which is also the dialog's part in main.js.
import { div } from "gpui-kit";
import { Input, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props } from "herdr";
import { COLORS, noCardsNote, stepBars, stepsTip, unreadRepos } from "./agents.js";
import { seen, tellToSend, toSend, unsent } from "./seen.js";
import { sharedFailures, unsentLine } from "./sending.js";

export const SIZE = { width: 540, height: 480 };
/** How often a dialog looks whether its card needs a new box. One can't be made while drawing. */
export const BOX_MS = 300;

/** Opens the dialog that is the `part` of main.js, for the card in `folder`. */
export function openDialog(part, folder) {
  openOverlay({ mod: "hive", props: { part, folder }, kind: "dialog", ...SIZE });
}

/** Closes the dialog that this is drawn in. */
export const close = () => closeOverlay(props().overlay);

/** The failures of the card in `folder`, each with its key. */
export const failuresOf = (folder) => Object.entries(unsent()).filter(([, failure]) => failure.folder === folder);

/** Has the tile Needs you send what `take` or `takeOn` in sending.js gave for the card in `folder`, whose failures so far are cleared. */
export function handOver(taken, folder) {
  for (const [key] of failuresOf(folder)) sharedFailures.delete(key);
  tellToSend([...toSend(), taken]);
}

/** The card in `folder` that a dialog is of, and everywhere that it was read, which tells what a look without it means. What is known of that only grows, since a later look can say less of the same card. */
export class Followed {
  /** Whether it was read at all since the dialog opened. */
  wasRead = false;
  /** The ids of the Herdr spaces that it was read in, and of the one that the dialog opened in. */
  spaces = new Set();
  /** The labels of the hive spaces that it was read in, and of the one that the dialog opened in, each with the name of its repo there, or null while it was only read as of one repo. */
  names = new Map();

  constructor(folder) {
    this.folder = folder;
    const at = seen();
    /** The main folder of its repo, or null when that can't be told. Of a card that was never read, it is the one repo that the panel had, if any. */
    this.home = at.repo ?? null;
    this.note(at, null);
  }

  /** Notes the places of what the panel has read `at` a look, where the card's repo has this `name`. */
  note(at, name) {
    this.spaces.add(at.space);
    // A repo's label names its space, wherever the terminals are, but it has none in several spaces. Only then does the space of a folder stand for it, while no label is known.
    const label = at.label ?? (this.names.size === 0 ? labelOf(at) : null);
    if (label !== null) this.names.set(label, name ?? this.names.get(label) ?? null);
  }

  /** The card as it was last read, or undefined when it wasn't among those. */
  read() {
    const at = seen();
    const card = at.cards?.find(({ folder }) => folder === this.folder);
    if (card === undefined) return undefined;
    this.wasRead = true;
    // Once a repo is the only one of its space that git opens, its cards don't have its name any more, and after a look that failed, no folder is known.
    this.note(at, card.repo ?? null);
    this.home = at.repo ?? at.repos?.find(({ name }) => name === card.repo)?.folder ?? this.home;
    return card;
  }

  /**
   * Why the card isn't among those that were last read, where `done` is what can't be done with it here, as in "answered".
   * A card whose repo or space can't be read may still be there, so that is said, as the tile Needs you does. But why
   * another repo or space can't be read says nothing of this card.
   */
  whyMissing(done) {
    const { folder, spaces, names, home, wasRead } = this;
    const at = seen();
    const elsewhere = `The panel has the cards of another place now, so this one can't be ${done} here.`;
    if (!spaces.has(at.space)) return elsewhere;
    const here = names.has(labelOf(at));
    const listed = at.repos?.find((repo) => repo.folder === home);
    const name = listed?.name ?? names.get(labelOf(at)) ?? null;
    const unread = (at.unread ?? []).filter((repo) => (name === null ? here && (!wasRead || at.repo !== home) : repo.name === name));
    const whys = unreadRepos({ unread });
    const note = noCardsNote(at);
    if (at.repo && at.repo !== home) return whys.length > 0 ? whys.join("\n") : elsewhere;
    if (at.repo || listed) return whys.length > 0 ? whys.join("\n") : (note ?? "The card is gone.");
    const other = at.hiveSpace ? !here : Boolean(at.noGitIn) && at.noGitIn.folder !== folder;
    if (other) return elsewhere;
    // Of a card's own repo, git's reason says it all. Else why there is no repo is said too.
    const all = name !== null && whys.length > 0 ? whys : [...whys, ...(note === null ? [] : [note])];
    if (all.length > 0) return all.join("\n");
    return home === null ? "The card is gone." : elsewhere; // Its repo is no longer in the space.
  }
}

/** The label of the hive space in whose folder a look was, or null when it was in none. */
const labelOf = ({ hiveSpace }) => (hiveSpace ? `Space/${hiveSpace.split("/").filter(Boolean).at(-1)}` : null);

/** The whole of a dialog, for its pieces to go in. */
export const frame = (t, id) => v_flex().id(id).size_full().px(16).py(14).gap(9).bg(t.chrome).text_size(12).text_color(t.foreground);

/** The colour of the card's status, or muted for a card that was gone before the dialog could read it, which is null. */
export const colorOf = (t, card) => (card === null ? t.muted : t[COLORS[card.status]]);

/** The rows at the top: the card's light, status, name and title and the ×, and then its steps, if it has any. */
export function head(t, id, card, close) {
  const color = colorOf(t, card);
  const cross = div().id(`${id}-close`).flex_none().px(4).text_size(16).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Close").on_click(close).child("×");
  return [
    h_flex().flex_none().w_full().gap(9).items_center()
      .children(card === null ? [div().flex_1()] : [
        div().id(`${id}-light`).flex_none().size(7).rounded_full().bg(color),
        div().flex_none().text_size(11).font_semibold().text_color(color).child(card.status),
        div().id(`${id}-name`).flex_none().max_w(160).truncate().text_size(14).font_semibold().tooltip(card.id ?? card.name).child(card.id ?? card.name),
        div().id(`${id}-title`).flex_1().min_w(0).truncate().text_size(14).tooltip(card.title).child(card.title),
      ])
      .child(cross),
    ...(card === null || card.steps.length === 0 ? [] : [h_flex().flex_none().w_full().gap(10).items_center().text_size(11)
      .child(h_flex().id(`${id}-steps`).flex_none().gap(3).items_center().tooltip(stepsTip(card.steps, card.at)).children(stepBars(t, card.steps, card.at, color)))
      .child(div().flex_1().min_w(0).text_color(t.muted).child(card.steps.join(" · ")))]),
  ];
}

/** The `lines` that `fact` gives, one right under the other, or nothing with none. */
export const factLines = (id, lines) => (lines.length === 0 ? [] : [v_flex().id(`${id}-facts`).flex_none().w_full().children(lines)]);

/** A line with the `name` of a fact and what it is, as a text or as an element. */
export function fact(t, name, what) {
  return h_flex().flex_none().h(19).gap(8).items_center().text_size(11)
    .child(div().flex_none().w(74).text_color(t.muted).child(name)).child(div().flex_1().min_w(0).truncate().child(what));
}

/** The line with the step that the card is on, or none when it is past them all. */
export const stepFact = (t, { steps, at }) => (at < steps.length ? [fact(t, "On step", `${steps[at]}, ${at + 1} of ${steps.length}`)] : []);

/** What hive didn't get, as failuresOf gives it, and why. What you typed can be long, and the buttons have to stay in sight, so each scrolls. */
export function failureLines(t, id, failures) {
  return failures.map(([key, failure]) => v_flex().id(`${id}-failure-${key}`).flex_none().w_full().max_h(90).gap(2).overflow_y_scrollbar()
    .child(div().text_color(t.ansi1).child(unsentLine(failure)))
    .when(failure.text !== null, (el) => el.child(div().text_color(t.muted).child(`You answered: ${failure.text}`))));
}

/** The `note` on why nothing can be done with the card here. It scrolls as failures do, since why a space can't be used can be long. */
export const noteLine = (t, id, note) => v_flex().id(`${id}-note`).flex_none().w_full().max_h(90).overflow_y_scrollbar().child(div().w_full().text_color(t.muted).child(note));

/** The line that says that something is on its way. The whole of it is in its tooltip, with `tip` in place of that when it is given. */
export function sentLine(t, id, line, tip = line) {
  return div().id(`${id}-sent`).flex_none().w_full().truncate().text_color(t.muted).tooltip(tip).child(line);
}

/** The frame of the box to type in, with `box` in it once that is made. */
export function boxRow(t, id, box) {
  return h_flex().id(`${id}-box`).flex_none().w_full().h(32).items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
    .when(box !== null, (el) => el.child(Input.new(box).flex_1().min_w(0).h(30).px(8).text_size(12).text_color(t.foreground)));
}

/** The row at the foot: `ways` to get the card going at its left, and the button that opens its issue, whose label is `linear` for one of Linear's, at its right. None with neither. */
export function buttonRow(t, id, ways, card, linear) {
  const issue = card?.issue ?? "";
  // It comes from the card's run, and anything but a web page could open an app.
  const opens = !/^https?:\/\//.test(issue) ? [] : [button(t, `${id}-issue`, /^https:\/\/linear\.app\//.test(issue) ? linear : "Open issue", "Open its issue in the browser", (_event, cx) => cx.open_url(issue))];
  return ways.length + opens.length === 0 ? [] : [h_flex().flex_none().w_full().gap(8).pt(9).items_center().border_t(1).border_color(t.border)
    .children(ways).child(div().flex_1()).children(opens)];
}

/** Send, which sends what is typed in `box` with `send`, and waits while that is blank. */
export function sendButton(t, id, box, send) {
  const typed = box?.value() ?? "";
  return button(t, `${id}-send`, "Send", ...(typed.trim() === "" ? [] : ["Send what you typed", (_event, cx) => send(typed, cx)]));
}

/** The design system's large Button, for an answer to a question. The one that is `first` of its group stands out, and one with no `click` waits. `hover` is see-through, so the fill is under the button, which it then lightens. */
export function button(t, id, label, tip, click, first = false) {
  const box = h_flex().id(id).flex_none().h(32).px(12).items_center().rounded(6).border_1().text_size(13).font_medium()
    .border_color(first ? t.solid : t.input).text_color(first ? t.solid_foreground : t.foreground).child(label);
  return div().flex_none().rounded(6).bg(first ? t.solid : t.raised).child(click === undefined
    ? box.opacity(0.6)
    : box.cursor_pointer().tooltip(tip).hover((s) => s.bg(t.hover)).on_click(click));
}

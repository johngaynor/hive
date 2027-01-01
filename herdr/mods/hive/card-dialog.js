// What the dialogs of the layout hive-v3 that take something for a card share: that of
// a card that asks, which ask-dialog.js draws, and that of a stuck one, which
// stuck-dialog.js draws. A click on the card's row in the tile Needs you opens either.
// Each piece takes the start of its ids, such as `ask`, which is also the dialog's part
// in main.js. The frame, the head and the buttons are in dialog.js, for every dialog there.
import { div } from "gpui-kit";
import { Input, h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, props } from "herdr";
import { seenIn } from "./all-spaces.js";
import { noCardsNote, unreadRepos } from "./card-list.js";
import { button } from "./dialog.js";
import { tellToSend, toSend, unsent } from "./seen.js";
import { sharedFailures, unsentLine } from "./sending.js";

export const SIZE = { width: 540, height: 480 };
/** How often a dialog looks whether its card needs a new box. One can't be made while drawing. */
export const BOX_MS = 300;

/** What the dialog that is the `part` of main.js is given: the card's folder, and for a card that was read for ALL, the id of its Herdr space as `space`, which seenIn of all-spaces.js takes. */
export const propsFor = (part, { folder, herdrSpace }) => ({ part, folder, ...(herdrSpace === undefined ? {} : { space: herdrSpace }) });

/** Opens the dialog that is the `part` of main.js, for the card. */
export function openDialog(part, card) {
  openOverlay({ mod: "hive", props: propsFor(part, card), kind: "dialog", ...SIZE });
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

/**
 * The card in `folder` that a dialog is of, and everywhere that it was read, which tells what a look without it means. A later
 * look can say less of the same card, so what is known of its places is kept until a look tells otherwise. Until it is first
 * read, the place that the dialog opened in stands for it, as a guess, since the row that was clicked was there a moment before.
 */
export class Followed {
  /** Whether it was read at all since the dialog opened. */
  wasRead = false;
  /** The ids of the Herdr spaces that it was read in, and of the one that the dialog opened in. */
  spaces = new Set();
  /** The labels of the hive spaces that it is or may be of, each with the names of its repo there, or null while these aren't known, as when hive couldn't follow every link there. */
  names = new Map();
  /** The main folder of its repo, or null when that can't be told. */
  home = null;

  /** `space` is the id of the card's Herdr space when it was read for ALL. */
  constructor(folder, space) {
    this.folder = folder;
    this.space = space;
    const at = this.at();
    this.home = at.repo ?? null;
    this.note(at, null);
    // With no repo and no cards, only the folder says which space it is.
    if (!at.repo && at.hiveSpace) this.names.set(labelOf(at), null);
  }

  /** What the panel last read where the card is. */
  at() {
    return seenIn(this.space);
  }

  /** Notes the places of what the panel has read `at` a look, where the card's repo has this `name`, or null when it was read as of one repo. */
  note(at, name) {
    this.spaces.add(at.space);
    const labels = at.labels ?? [];
    // The one repo is only the card's once the card was read there.
    const namesIn = (label) => (name !== null ? [name] : this.wasRead ? at.namesIn?.[label] : null);
    for (const label of labels) this.names.set(label, namesIn(label) ?? this.names.get(label) ?? null);
    // Its repo has left the others since.
    if (at.allLabels) for (const label of [...this.names.keys()]) if (!labels.includes(label)) this.names.delete(label);
  }

  /** The card as it was last read, or undefined when it wasn't among those. */
  read() {
    const at = this.at();
    const card = at.cards?.find(({ folder }) => folder === this.folder);
    if (card === undefined) return undefined;
    // The Herdr space stays, since the card may have been there, and only its repo or hive's space tells that it wasn't.
    if (!this.wasRead) {
      this.names.clear();
      this.home = null;
    }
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
    const at = this.at();
    const elsewhere = `The panel has the cards of another place now, so this one can't be ${done} here.`;
    if (!spaces.has(at.space)) return elsewhere;
    const here = names.has(labelOf(at));
    const listed = at.repos?.find((repo) => repo.folder === home);
    const known = listed ? [listed.name] : (names.get(labelOf(at)) ?? null);
    // Where the panel has the card's own repo, another link to that one says nothing of the card.
    const open = wasRead && Boolean(at.repo) && at.repo === home;
    const unread = (at.unread ?? []).filter((repo) => !open && (known === null ? here : known.includes(repo.name)));
    const whys = unreadRepos({ unread });
    const note = noCardsNote(at);
    if (at.repo && at.repo !== home) return whys.length > 0 ? whys.join("\n") : elsewhere;
    if (at.repo || listed) return whys.length > 0 ? whys.join("\n") : (note ?? "The card is gone.");
    const other = at.hiveSpace ? !here : Boolean(at.noGitIn) && !this.mayBeIn(at.noGitIn);
    if (other) return elsewhere;
    // Of a card's own repo, git's reason says it all. Else why there is no repo is said too.
    const all = known !== null && whys.length > 0 ? whys : [...whys, ...(note === null ? [] : [note])];
    if (all.length > 0) return all.join("\n");
    return home === null ? "The card is gone." : elsewhere; // Its repo is no longer in the space.
  }

  /** Whether the folder that hive runs no git in is the card's worktree or, as `main`, may be the main folder of its repo. */
  mayBeIn({ folder, main }) {
    return main ? this.home === null || this.home === folder : this.folder === folder;
  }
}

/** The label of the hive space in whose folder a look was, or null when it was in none. */
const labelOf = ({ hiveSpace }) => (hiveSpace ? `Space/${hiveSpace.split("/").filter(Boolean).at(-1)}` : null);

/** The `lines` that `fact` of dialog.js gives, one right under the other, or nothing with none. */
export const factLines = (id, lines) => (lines.length === 0 ? [] : [v_flex().id(`${id}-facts`).flex_none().w_full().children(lines)]);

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

/** Send, which sends what is typed in `box` with `send`, and waits while that is blank. */
export function sendButton(t, id, box, send) {
  const typed = box?.value() ?? "";
  return button(t, `${id}-send`, "Send", ...(typed.trim() === "" ? [] : ["Send what you typed", (_event, cx) => send(typed, cx)]));
}

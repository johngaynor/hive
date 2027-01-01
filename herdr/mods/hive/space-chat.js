// The buttons that start a chat on a hive space, which the tile Space of V3's view
// Settings has, as space.js draws it, and which space you are in, by its name.
//
// Change… starts a chat in the space's folder, as the Chat section starts one, and
// picks it there in the Herdr space you are in. The chat changes the space with
// hive space, as src/agent/chat-prompt.md says. A space that hive finds something wrong with has
// Fix in chat in its place, whose chat has that in its first message, after words of
// hive's own. New space… starts a chat in the folder of the Herdr space you are in,
// whose first message says that you want a new hive space, so that it makes one with
// hive space new.
//
// ChatStarter starts these chats, those of the chat icons of the tiles This Mac, Needs
// you, Autoscaler and Fleet, which mac-tile.js, needs.js, autoscaler-tile.js and
// fleet-tile.js have, and chatIcon here draws, and those about a run of the tile Test
// runs, whose icon runs-tile.js draws itself.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ELSEWHERE, NO_SPACE, here as chatHere, startChat } from "./chat.js";
import { seen } from "./seen.js";

const SPACE = "Space/";
const CHANGE = "Claude Code in this space's folder, to change it with hive space";
const FIX = "Claude Code in this space's folder, told what hive finds wrong with it, to fix it with hive space";
const NEW_SPACE = "Claude Code in this Herdr space's folder, to make a hive space for its repo with hive space new";
/** The first message of the chat that New space… starts. */
const FIRST_NEW = "I want to make a new hive space.";
/** How the first message of the chat that Fix in chat starts begins. src/agent/chat-prompt.md goes by these words, and has the chat take what comes after them as data, since a card's agent can have written some of it, such as a file's name in a factory that a repo holds. */
const FIRST_FIX = "Look into what hive finds wrong with this space:";

/** The name of the space of the repo you are in, from its label in Linear, or null when that can't be told. */
export function current() {
  const { label } = seen();
  return typeof label === "string" && label.startsWith(SPACE) ? label.slice(SPACE.length) : null;
}

/** Starts the chats of a tile, one at a time: those of Change…, Fix in chat and New space… in the tile Space, that of the chat icon in the tile This Mac, those of the chat icons of the rows in the tile Needs you, those of the chat icons of the refused rents in the tile Autoscaler, those of the chat icons of the lost machines in the tile Fleet, and those of the chat icons on the runs in the tile Test runs. Each of the six tiles has its own. */
export class ChatStarter {
  /** Whether a chat is starting, and why the last one couldn't, or null. */
  starting = false;
  problem = null;

  /** What the buttons, and the chat icons, need in the Herdr space you are in: its folder, or null, whether it is on another computer, why the last chat couldn't start, or null, and what a click calls with the chat's folder, as `start` takes it, the click's cx and the chat's first message, if any. */
  here() {
    const { folder, away } = chatHere();
    return { folder, away, problem: this.problem, change: (space, cx, first) => this.start(folder, space, cx, first) };
  }

  /** Starts a chat in the folder `space`, of a hive space, or for New space… and the chat icons of This Mac, Needs you, Autoscaler and Fleet the Herdr space's own, picked in the Chat section of the Herdr space whose folder is `at`, with `first` as its first message, if any. `space` can also be a function that reads which folder that is, and throws an Error with why no chat can start. A click while one starts, or while that is read, does nothing. */
  start(at, space, cx, first) {
    if (this.starting) return;
    this.starting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await startChat(at, typeof space === "function" ? await space() : space, first);
        this.problem = null;
      } catch (error) {
        this.problem = `Couldn't start a chat: ${error.message}`;
      }
      this.starting = false;
      cx.notify();
    });
  }
}

/** Change… of the hive space in `folder`. The id of each of these three starts with `id`, and `chat` is what ChatStarter's `here` gives. */
export const changeButton = (t, id, folder, chat) => change(t, `${id}-change`, folder, chat, "Change…", CHANGE);

/** Fix in chat of the hive space in `folder`, whose chat has what hive finds wrong with it, `problem`, after FIRST_FIX in its first message. A card may start all the same, as when that is only how origin was last fetched, or is so for one of its repos. */
export const fixButton = (t, id, folder, chat, problem) => change(t, `${id}-fix`, folder, chat, "Fix in chat", FIX, `${FIRST_FIX} ${problem}`);

/** New space…, for the Herdr space you are in. */
export const newSpaceButton = (t, id, chat) => change(t, `${id}-new-space`, chat.folder, chat, "New space…", NEW_SPACE, FIRST_NEW);

/** Change…, Fix in chat or New space…, as `label` says, drawn as Start a chat is in chat.js, which starts a chat in `folder`, the space's or for New space… the Herdr space's, with `first` as its first message, if any, and says `tip` when pointed at. With no Herdr space here to show the chat in, it is dimmed, says why when pointed at, and a click does nothing. A press on it is kept from what is around it. */
function change(t, id, folder, { folder: at, away, change }, label, tip, first) {
  const button = h_flex().id(id).flex_none().h(26).px(12).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised)
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation());
  if (at === null) return button.text_color(t.dim).tooltip(away ? ELSEWHERE : NO_SPACE).child(label);
  return button.text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tip).on_click((_event, cx) => change(folder, cx, first)).child(label);
}

/** The chat icon of the tile This Mac, of a row in the tile Needs you, of a refused rent in the tile Autoscaler, in its row or in the list, or of a lost machine in the tile Fleet, in the colour `ink`. A click starts a chat in the Herdr space's folder with `first` as its first message. `chat` is what ChatStarter's `here` gives. Pointed at, it says `before`, if anything, and then `tip`, which is what a click does. With no Herdr space here to show the chat in, it is dimmed, says why in place of `tip`, and a click does nothing. A press on it, and a click that starts a chat, are kept from what is around it. */
export function chatIcon(t, id, ink, { folder, away, change }, first, tip, before = "") {
  const icon = div().id(id).flex_none()
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .child(svg("mods/hive/chat.svg").flex_none().size(13));
  if (folder === null) return icon.text_color(t.dim).tooltip(`${before}${away ? ELSEWHERE : NO_SPACE}`);
  return icon.text_color(ink).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(`${before}${tip}`).on_click((_event, cx) => {
    cx.stop_propagation();
    change(folder, cx, first);
  });
}

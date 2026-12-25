// The Chat section: Claude Code chats of the space you are in, under the tile Needs
// you, at the left of every view.
// Each chat is plain Claude Code in the space's folder, in auto mode, with a
// short prompt from hive, src/agent/chat-prompt.md, added to its own. It runs on
// the account that is chosen for hive's agents in the settings.
//
// The layout has this twice. The head is the row of chats, with + for another.
// Below it, a stack shows one of two things: Herdr's agent block with the
// picked chat, or, with no chat to show, the page here that starts one.
//
// A chat is a terminal with a label of ours and none of Herdr's, so that it is
// in no tab. Herdr would show the tab of one that is, beside it, in place of what
// you have there. So the label is also all that says which chats there are.
//
// Herdr keeps a chat's terminal when it is lost, as by a restart of the computer, and
// runs in it what the chat told it, which goes on with the chat, as chats.js says.
// When it can't, it opens a shell there, with the chat's label. main.js has endShells
// end those, since a shell is no chat.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec, focused, hc, home, layout, run, setShared, shared, spaces, terminals } from "herdr";
import { LABEL, besideOf, canResume, chatsOf, claudeWith, inFront, nameOf, newSession } from "./chats.js";
import { probe } from "./tabs.js";

const PICKED = "hive-chats"; // The address of the chat that each folder shows.
const LOOK_MS = 1000;
/** How long Herdr has to show a chat, before it is asked for the same again. */
const ASK_MS = 200;
/** How long the block is away for the keyboard to go back. Herdr takes about 60 ms. */
const AWAY_MS = 150;
/** How long Herdr has to end a chat that you closed, before it is in the row again. */
const CLOSE_MS = 3000;
/** How long a chat's terminal has to have the same idle shell before that is ended, so that one that Herdr is still bringing back isn't. It is less than the 5 seconds from one look of main.js to the next, and the looks as you go from space to space can be closer. */
const SHELL_MS = 4000;
/** How long each read before a chat may take: that of what it is told, that of the account it runs on, and that of the folder it starts in, which space-read.js does for the chats about a run. So a stuck one can't keep Start a chat waiting for ever. */
export const READ_MS = 10_000;
export const ELSEWHERE = "Chats run only on this computer, and this space is on another one.";
export const NO_SPACE = "Open a space to chat in it.";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const CHATS = [
  { address: "t1", title: "✳ Export orders as CSV" },
  { address: "t2", title: "⠂ Which cards need me", status: "blocked" },
  { address: "t3", title: "Claude Code" },
];

/** The chats that you closed and Herdr has yet to end. */
const closed = new Set();

/** The chats of the space you are in, and the one that shows. */
export function here() {
  const space = spaces().find((space) => space.active);
  if (space === undefined || space.machine) return { folder: null, away: space !== undefined, chats: [], chat: undefined };
  const folder = space.folder || home();
  const chats = chatsOf(terminals(), folder).filter(({ address }) => !closed.has(address));
  const picked = shared(PICKED)?.[folder];
  return { folder, away: false, chats, chat: chats.find(({ address }) => address === picked) ?? chats.at(-1) };
}

function pick(folder, chat) {
  setShared(PICKED, { ...shared(PICKED), [folder]: chat?.address });
}

/**
 * What a chat in `folder` is told of the hive space whose folder that is, or
 * null. It is read afresh, since what the panel read last can be of the space
 * before. A read that fails or is stuck only means that the chat isn't told.
 */
async function aboutFolder(folder) {
  try {
    const { code, stdout } = await exec("node", [`${appHome()}/mods/hive/cards.ts`, folder], { timeout: READ_MS });
    return code === 0 ? JSON.parse(stdout).about : null;
  } catch {
    return null;
  }
}

/**
 * The folder of the Claude account that a chat which starts now runs on, or null
 * when it stays on claude's own sign-in. Throws an Error that says why when that
 * can't be told, since a chat is never to use up another account than the chosen one.
 */
async function accountFolder() {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/chat-account.ts`], { timeout: READ_MS });
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return JSON.parse(stdout);
}

/**
 * The file with hive's prompt, in the checkout that the panel is linked from. The
 * `..` stay in the path, since only what opens it goes through the link first.
 * Without them, it would lead to a folder beside Herdr's own.
 */
const promptFile = () => `${appHome()}/mods/hive/../../../src/agent/chat-prompt.md`;

/** Whether Herdr can bring a chat back. When that can't be told, it is taken not to, and the chat starts all the same. */
async function resumes() {
  try {
    const { code, stdout } = await hc(["-V"]);
    return code === 0 && canResume(stdout);
  } catch {
    return false;
  }
}

/**
 * Starts a chat in `folder`, told of the hive space whose folder that is, and
 * picks it in the Chat section of the Herdr space whose folder is `labelFolder`.
 * It is labelled with that one, since a chat shows only in the Chat section of
 * the folder of its label. `first`, if any, is its first message, just as it
 * is given. It runs on the account that is chosen for hive's agents by then, and
 * stays on it. Herdr is asked to keep it only when it can bring the chat back,
 * since it would open a shell in its place otherwise. Throws when it can't start
 * one.
 */
export async function startChat(labelFolder, folder, first) {
  const [about, account, keep] = await Promise.all([aboutFolder(folder), accountFolder(), resumes()]);
  const claude = claudeWith(promptFile(), about, first, account, { id: newSession(), folder, againFile: `${appHome()}/mods/hive/chat-again.ts`, resumes: false });
  const { code, stdout, stderr } = await hc(["run", "--bg", "--json", "--no-parent", "--cwd", folder, "--label", `${LABEL}=${labelFolder}`, ...(keep ? ["--keep"] : []), "--", ...claude]);
  if (code !== 0) throw new Error(stderr.trim() || `hc ended with ${code}`);
  const chat = JSON.parse(stdout);
  pick(labelFolder, chat);
}

/** The chats' terminals that had a bare shell when last looked at: the pid of the shell, and when it was first found, by the terminal's address. */
let shells = new Map();
/** Whether the chats' terminals are being looked at. */
let looking = false;

/**
 * Ends each chat that came back as a bare shell, in every space on this computer.
 * That is one whose terminal has a shell at its prompt in front, and nothing else
 * that runs, as idle.ts tells. So a chat that goes on is never one, whichever hive
 * started it, also with a shell in front that Claude Code runs, as from the editor
 * of your message: the chat's own shell was given a command, and is in the
 * terminal too. A shell is ended once a look finds it bare SHELL_MS or more after
 * the first that did, with none between that didn't. Right before that, it still
 * has to be what the terminal has in front, as a program that was started in it
 * since then would be.
 */
export async function endShells() {
  if (looking) return;
  looking = true;
  try {
    const asked = inFront(terminals());
    const { bare } = asked.length === 0 ? { bare: new Set() } : await probe([{ pids: asked.map(({ pid }) => pid), folders: [] }]);
    const now = Date.now();
    /** Whether the terminal still has that shell in front, as Herdr has it by now. */
    const still = (address, pid) => inFront(terminals()).some((each) => each.address === address && each.pid === pid);
    const before = shells;
    shells = new Map(asked.filter(({ address, pid }) => bare.has(pid) && still(address, pid)).map(({ address, pid }) => [address, before.get(address)?.pid === pid ? before.get(address) : { pid, since: now }]));
    for (const [address, { pid, since }] of shells) {
      if (now - since < SHELL_MS || !still(address, pid)) continue; // Something may have been started in it while another was being ended.
      try {
        await run("terminal.kill", { terminal: address });
      } catch {} // It may have ended already. If not, the next look tries again.
    }
  } finally {
    looking = false;
  }
}

/** Starts chats, for the + in the head and the button on the page. */
class Starter {
  busy = false;
  problem = null;

  start(folder, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await startChat(folder, folder);
        this.problem = null;
      } catch (error) {
        this.problem = `Couldn't start a chat: ${error.message}`;
      }
      this.busy = false;
      cx.notify();
    });
  }
}

export class ChatHead {
  starter = new Starter();
  /** The chat that the block showed when last looked, if any, and the pane that was picked beside it. */
  shown = undefined;
  pane = undefined;
  /** Whether the keyboard is to go back to that pane, and whether the block is away for that. */
  givesBack = false;
  away = false;
  /** What was last asked of Herdr, and when. */
  asked = "";
  askedAt = 0;

  constructor(cx) {
    this.cx = cx;
    cx.timer.every(LOOK_MS, () => this.show(here().chat)); // For what Herdr didn't do when first asked.
  }

  draw(t) {
    const at = here();
    this.show(at.chat);
    return head(t, at, this.starter.problem, {
      pick: (chat) => pick(at.folder, chat),
      close: (chat) => {
        if (chat.address === at.chat.address) pick(at.folder, besideOf(at.chats, chat));
        closed.add(chat.address);
        this.cx.timer.after(CLOSE_MS, () => closed.delete(chat.address));
        this.cx.notify();
        run("terminal.kill", { terminal: chat.address });
      },
      add: (cx) => this.starter.start(at.folder, cx),
    });
  }

  /**
   * Has the agent block show this chat, and nothing else.
   *
   * Herdr gives the keyboard to an agent block whenever you go to another tab,
   * pane or space, and may have the block show the agent you went to. So once
   * the block shows the chat again, the page takes its place for a moment,
   * which gives the keyboard back to where you went.
   */
  show(chat) {
    const body = find(layout(), "chat-body");
    if (body === null) return;
    const { agent, pane } = focused() ?? {};
    const shows = chat !== undefined && agent === chat.address;
    const movedOff = !shows && chat !== undefined && this.shown === chat.address;
    // With no chat, the block isn't there to have the keyboard.
    this.givesBack = chat !== undefined && (this.givesBack || movedOff || pane !== this.pane);
    this.shown = shows ? agent : undefined;
    this.pane = pane;
    if (shows && this.givesBack && !this.away) this.giveBack();

    const child = chat === undefined || (shows && this.away) ? "chat-none" : "chat-pane";
    if (body.active !== child) {
      run("layout.select", { stack: "chat-body", child });
      this.asked = "";
    }
    if (chat !== undefined && !shows) this.ask(chat, `${chat.address} ${agent} ${pane}`); // The block only takes a chat while it is there.
  }

  giveBack() {
    this.givesBack = false;
    this.away = true;
    this.cx.timer.after(AWAY_MS, () => {
      this.away = false;
      this.show(here().chat);
    });
  }

  /**
   * Herdr draws this again before it has done what it was asked, so it isn't
   * asked every time. But it is at once when something changed, or the block
   * comes: one that shows an agent of another space takes you to that space.
   */
  ask(chat, state) {
    if (state === this.asked && Date.now() - this.askedAt < ASK_MS) return;
    this.asked = state;
    this.askedAt = Date.now();
    run("agent.focus", { terminal: chat.address });
  }
}

/** What is there while no chat shows. With a chat, that is only for a moment, so it is blank. */
export class NoChat {
  starter = new Starter();

  draw(t) {
    const at = here();
    return page(t, at, this.starter, (cx) => this.starter.start(at.folder, cx));
  }
}

export function samples(t) {
  const at = { folder: "/code/api", away: false, chats: CHATS, chat: CHATS[0] };
  const none = { ...at, chats: [], chat: undefined };
  const away = { ...none, folder: null, away: true };
  const problem = "Couldn't start a chat: no room";
  return [
    ...[[at, null], [at, problem], [none, null], [away, null]].map(([at, problem]) => head(t, at, problem, {})),
    ...[[none, {}], [none, { busy: true }], [none, { problem }], [at, {}], [away, {}], [{ ...away, away: false }, {}]].map(([at, starter]) => page(t, at, starter)),
  ].map((sample, i) => div().id(`chat-sample-${i}`).h(120).flex_none().child(sample));
}

function head(t, { folder, chats, chat }, problem, on) {
  return h_flex().size_full().pl(12).pr(12).gap(14).items_center().bg(t.background).border_b(1).border_color(t.border).text_size(12)
    .child(div().flex_none().px(10).py(3).rounded(6).bg(t.foreground).font_semibold().text_color(t.background).child("Chat"))
    .child(h_flex().id("chats").min_w(0).h_full().gap(16).items_center().overflow_x_scroll().children(chats.map((each) => tab(t, each, each === chat, on))))
    .when(folder !== null && chats.length > 0, (el) => el.child(div().id("chat-add").flex_none().px(4).text_size(16).text_color(t.dim).cursor_pointer()
      .hover((s) => s.text_color(t.foreground)).tooltip("New chat").on_click((_event, cx) => on.add(cx)).child("+")))
    .when(problem !== null && chats.length > 0, (el) => el.child(div().id("chat-problem").flex_1().min_w(0).truncate().text_color(t.ansi1).tooltip(problem).child(problem)));
}

/** A tab with nothing in it yet, as high as its row. The one that shows is underlined and bright. */
function tabBox(t, id, shows) {
  return h_flex().id(id).flex_none().h_full().items_center().cursor_pointer().font_medium()
    .pt(2).border_b(2).border_color(shows ? t.foreground : "#00000000").text_color(shows ? t.foreground : t.muted).hover((s) => s.text_color(t.foreground));
}

function tab(t, chat, shows, on) {
  const name = nameOf(chat);
  return tabBox(t, `chat-${chat.address}`, shows).gap(7)
    .on_click(() => on.pick(chat))
    .when(chat.status === "blocked", (el) => el.child(div().id(`chat-asks-${chat.address}`).flex_none().size(7).rounded_full().bg(t.blocked).tooltip("Needs you")))
    .child(div().max_w(200).truncate().child(name))
    .child(div().id(`chat-close-${chat.address}`).flex_none().px(2).text_color(t.dim).hover((s) => s.text_color(t.foreground)).tooltip("End this chat")
      .on_click((_event, cx) => {
        cx.stop_propagation();
        on.close(chat);
      })
      .child("×"));
}

function page(t, { folder, away, chat }, { busy = false, problem = null }, start) {
  const line = chat !== undefined ? "" : busy ? "Starting…" : away ? ELSEWHERE : folder === null ? NO_SPACE : problem ?? "No chat in this space yet.";
  return v_flex().size_full().items_center().justify_center().gap(10).bg(t.background).text_size(12)
    .child(div().px(16).text_color(line === problem ? t.ansi1 : t.muted).child(line))
    .when(folder !== null && chat === undefined && !busy, (el) => el.child(h_flex().id("chat-start").h(26).px(12).items_center().rounded(6).border_1().border_color(t.input).bg(t.raised)
      .text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Claude Code in auto mode, in this space's folder").on_click((_event, cx) => start(cx)).child("Start a chat")));
}

/** The part of the layout with this id, in `node` or what is in it, or null. */
export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found !== null) return found;
  }
  return null;
}

// The settings dialog, which the gear at the end of the row of tabs opens. It has
// a section for Linear and one for Claude.
//
// Linear's sets the team of the space you are in, by the team's key, such as
// LAB, for the Issues tab. issues.js keeps it. A key that Linear has no team of
// is not kept.
//
// Claude's sets how hive's agents are billed, which is one choice for this
// computer, whatever space you are in. ~/.hive/billing has it, and billing.ts
// reads and writes that. What the dialog marks is always what billing.ts said last.
//
// Each section ends with whether its API key is in the macOS keychain, as keys.ts
// says when the dialog opens. A key that is set has a Remove button, which has
// keys.ts take it out of there. The key itself never gets here.
//
// Herdr shows the dialog above everything, as this mod once more, and closes it
// on Esc or a click beside it.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, openOverlay, props, setShared, shared, spaces } from "herdr";
import { READ_MS, setTeam, teamFor } from "./issues.js";
import { keyOf } from "./teams.js";

const SIZE = { width: 520, height: 640 };
/** How long keys.ts gets, in milliseconds. It gives the keychain 30 seconds, and then has to say so. */
const KEYS_MS = 40_000;
/** The keys, as keys.ts prints them: what the dialog calls each, and its item in the keychain. */
const KEYS = { linear: { name: "Linear", item: "hive-linear" }, anthropic: { name: "Anthropic", item: "hive-anthropic" } };
const BILLING = "hive-billing";
/** The ways to bill, as ~/.hive/billing has them, and what the dialog calls each. */
const MODES = { subscription: "Subscription", api: "API" };

export function openSettings() {
  openOverlay({ mod: "hive", props: { part: "settings" }, kind: "dialog", ...SIZE });
}

/** How hive's agents were billed when the dialog last read or set it, or the Usage section last read it, as api or subscription, or null when that isn't known. ~/.hive/billing is what counts, and can have changed since. */
export function billing() {
  return shared(BILLING) ?? null;
}

export function tellBilling(mode) {
  if (mode !== billing()) setShared(BILLING, mode); // It has every part of Herdr drawn again.
}

/** The billing before it is first read. `mode` is the one that is on, or null while that isn't known. */
const UNREAD = { mode: null, busy: true, say: { text: "Reading how hive's agents are billed…", bad: false } };

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. Each has one of the Linear team, one of the billing and one of the keys, which have nothing to do with each other. `keys` is what keys.ts said, or null before that, and `removals` is as in Settings. */
const STATES = [
  { space: null, say: null, billing: UNREAD, keys: null },
  { space: "api", say: null, billing: { mode: "subscription", busy: false, say: null }, keys: { linear: { set: true }, anthropic: { set: false }, environment: false } },
  { space: "api", say: { text: "Asking Linear for the team LAB…", bad: false }, busy: true, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: false }, anthropic: { set: true }, environment: true } },
  { space: "api", say: { text: "This space's team is Lab (LAB).", bad: false }, billing: { mode: "subscription", busy: true, say: { text: "Setting it to API…", bad: false } }, keys: { linear: { set: true }, anthropic: { set: true }, environment: true }, removals: { linear: removing("linear"), anthropic: refused("anthropic", "security: SecKeychainItemDelete: User interaction is not allowed.") } },
  { space: "api", say: { text: "Linear has no team with the key XYZ.", bad: true }, keys: { linear: { set: false }, anthropic: { problem: "it gave no answer in 30 seconds" }, environment: false }, billing: { mode: "subscription", busy: false, say: { text: "Who pays for hive's agents can't be saved in /Users/you/.hive/billing: EACCES: permission denied, open '/Users/you/.hive/billing.new'", bad: true } } },
  {
    space: "api", say: { text: "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear.", bad: true },
    keys: { ...unknown("security: SecKeychainSearchCopyNext: User interaction is not allowed."), environment: true },
    billing: { mode: null, busy: false, say: { text: "/Users/you/.hive/billing has neither api nor subscription in it, so hive can't tell who pays for its agents. Put api there to bill hive's agents to an Anthropic API key, or subscription to bill them to your Claude subscription.", bad: true } },
  },
];

export class Settings {
  /** What was last said under the box, and the text that it was said of. Once the text differs, it is no longer true. */
  say = null;
  busy = false;
  billing = UNREAD;
  /** What keys.ts said, or null before that. */
  keys = null;
  /** The last removal of each key that failed or still goes on, by the key's name in KEYS: whether it goes on, and what is said of it. */
  removals = {};

  constructor(cx) {
    this.box = InputState.new({ placeholder: "Team key, such as LAB" });
    if (checking()) return;
    // The dialog is of the space that was active when it opened, whichever is active later.
    this.space = space();
    this.box.set_value(teamFor(this.space?.id) ?? "");
    this.box.on("submit", (_event, cx) => this.save(cx));
    this.box.on("change", (_event, cx) => cx.notify()); // What is said under the box goes once its text is another.
    this.askBilling(cx);
    this.askKeys(cx);
  }

  draw(t) {
    const same = this.say?.of === this.box.value();
    const state = { space: this.space?.name ?? null, say: same ? this.say : null, busy: this.busy, billing: this.billing, keys: this.keys, removals: this.removals };
    return page(t, () => closeOverlay(props().overlay), this.box, state, (cx) => this.save(cx), (mode, cx) => this.bill(mode, cx), (key, cx) => this.remove(key, cx));
  }

  samples(t) {
    return STATES.map((state, i) => div().id(`settings-sample-${i}`).h(SIZE.height).flex_none().child(page(t, () => {}, this.box, state, () => {}, () => {}, () => {})));
  }

  /** Sets how hive's agents are billed. The old mode stays marked until the new one is saved. */
  bill(mode, cx) {
    if (this.billing.busy || mode === this.billing.mode) return; // A click can come before the choices are drawn as dimmed.
    this.billing = { mode: this.billing.mode, busy: true, say: { text: `Setting it to ${MODES[mode]}…`, bad: false } };
    cx.notify();
    this.askBilling(cx, mode);
  }

  /** Has billing.ts set `mode`, when there is one, and marks what it then says is on. */
  askBilling(cx, mode) {
    cx.spawn(async (cx) => {
      let on = null;
      let say = null;
      try {
        on = await runBilling(mode);
      } catch (error) {
        say = { text: error.message, bad: true };
        // One that couldn't be set says nothing of which is on.
        if (mode !== undefined) on = await runBilling().catch(() => null);
      }
      this.billing = { mode: on, busy: false, say };
      tellBilling(on);
      cx.notify();
    });
  }

  askKeys(cx) {
    cx.spawn(async (cx) => {
      try {
        this.keys = JSON.parse(await runKeys());
      } catch (error) {
        this.keys = { ...unknown(error.message), environment: false };
      }
      cx.notify();
    });
  }

  /** Takes a key, linear or anthropic, out of the keychain. It shows as set until it is gone. The other key can be removed meanwhile, so this changes nothing of that one. */
  remove(key, cx) {
    if (this.removals[key]?.busy) return; // A click can come before the button is drawn as dimmed.
    this.removals[key] = removing(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let stands = { set: false };
      let removal;
      try {
        await runKeys("remove", KEYS[key].item);
      } catch (error) {
        removal = refused(key, error.message);
        // One that couldn't be removed may be there still, or not.
        stands = await runKeys().then(JSON.parse).catch((error) => unknown(error.message)).then((keys) => keys[key]);
      }
      this.keys = { ...this.keys, [key]: stands };
      this.removals[key] = removal;
      cx.notify();
    });
  }

  save(cx) {
    if (this.busy || this.space === undefined) return;
    const { id } = this.space;
    const sent = this.box.value();
    const typed = keyOf(sent);
    // It only says. Whoever calls it notifies, with the cx that it was given: the one of a click is no good after an await.
    const say = (text, bad, of = sent) => {
      this.say = { of, text, bad };
    };
    if (typed.problem !== undefined) {
      say(typed.problem, true);
      return cx.notify();
    }
    if (typed.key === null) {
      setTeam(null, id);
      say("This space has no Linear team.", false);
      return cx.notify();
    }
    const { key } = typed;
    this.busy = true;
    say(`Asking Linear for the team ${key}…`, false);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/issues.ts`, "--team", key], { timeout: READ_MS });
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        const found = JSON.parse(stdout).team;
        if (found === null) say(`Linear has no team with the key ${key}.`, true);
        else {
          setTeam(found.key, id);
          // Not over what was typed meanwhile.
          const unchanged = this.box.value() === sent;
          if (unchanged) this.box.set_value(found.key);
          say(`This space's team is ${found.name} (${found.key}).`, false, unchanged ? found.key : sent);
        }
      } catch (error) {
        say(error.message, true);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }
}

const space = () => spaces().find((space) => space.active);

/** The mode that billing.ts says is on, once it has set `mode`, when there is one. It throws an Error that says why when it couldn't. */
async function runBilling(mode) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/billing.ts`, ...(mode === undefined ? [] : [mode])]);
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return stdout.trim();
}

/** What keys.ts prints: which keys there are, or nothing once it has done what it was given. It throws an Error that says why when it couldn't. */
async function runKeys(...args) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/keys.ts`, ...args], { timeout: KEYS_MS });
  if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error")) ?? (stderr.trim() || `node ended with ${code}`));
  return stdout;
}

/** A removal that goes on, and one that failed. Functions, so that STATES can use them. */
function removing(key) {
  return { busy: true, say: { text: `Removing the ${KEYS[key].name} key…`, bad: false } };
}

function refused(key, why) {
  return { busy: false, say: { text: `hive can't remove the ${KEYS[key].name} key from the macOS keychain: ${why}`, bad: true } };
}

/** How both keys stand when the same is wrong with each. A function, so that STATES can use it. */
function unknown(problem) {
  return { linear: { problem }, anthropic: { problem } };
}

function page(t, close, box, { space, say, busy, billing, keys, removals }, save, bill, remove) {
  return v_flex().size_full().bg(t.background).text_size(12)
    .child(h_flex().flex_none().h(40).px(16).items_center().justify_between().border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(13).text_color(t.foreground).child("Settings"))
      .child(div().id("settings-close").px(4).text_size(16).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Close").on_click(close).child("×")))
    .child(v_flex().id("settings-body").flex_1().min_h(0).p(16).gap(8).overflow_y_scrollbar()
      .child(heading(t, "Linear"))
      .child(div().text_color(t.foreground).child("Linear team"))
      .child(div().text_color(t.muted).child(space === null
        ? "Open a space to set its Linear team."
        : `The key of the team whose open issues the Issues tab lists for the space ${space}. Leave it empty for none.`))
      .when(space !== null, (el) => el.child(h_flex().flex_none().gap(8).items_center()
        .child(h_flex().id("settings-team").flex_1().min_w(0).h(26).pr(3).items_center().rounded(6).border_1().border_color(t.border)
          .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground)))
        .child(div().id("settings-set").flex_none().px(12).py(4).rounded(6).bg(t.foreground).text_color(t.background).font_semibold().cursor_pointer().opacity(busy ? 0.5 : 1)
          .on_click((_event, cx) => save(cx)).child("Set"))))
      .when(say !== null, (el) => el.child(said(t, say)))
      .children(keyLines(t, "linear", keys, removals, remove))
      .when(keys?.environment === true, (el) => el.child(said(t, { text: "LINEAR_API_KEY is set in the environment that Herdr runs programs with, and goes before the keychain's key.", bad: false })))
      .child(heading(t, "Claude").pt(12))
      .child(div().text_color(t.foreground).child("Billing"))
      .child(div().text_color(t.muted).child("What hive's agents are billed to: your Claude subscription, or the Anthropic API key in your keychain. It covers the agents of cards and routines on this computer, from their next step on, and not chats."))
      .child(h_flex().flex_none().gap(8).items_center().children(Object.keys(MODES).map((mode) => choice(t, mode, billing, bill))))
      .when(billing.say !== null, (el) => el.child(said(t, billing.say)))
      .children(keyLines(t, "anthropic", keys, removals, remove)));
}

const heading = (t, text) => div().font_semibold().text_size(13).text_color(t.foreground).child(text);

const said = (t, { text, bad }) => div().text_color(bad ? t.ansi1 : t.muted).child(text);

/** How a key stands, with a Remove button when it is set, and what is said of its removal. */
function keyLines(t, key, keys, removals, remove) {
  const line = said(t, standing(KEYS[key].name, keys?.[key]));
  const removal = removals?.[key];
  const button = () => div().id(`settings-remove-${key}`).flex_none().px(12).py(4).rounded(6).border_1().border_color(t.border).text_color(t.foreground).cursor_pointer().opacity(removal?.busy ? 0.5 : 1)
    .hover((s) => s.bg(t.hover)).on_click((_event, cx) => remove(key, cx)).child("Remove");
  return [
    keys?.[key].set ? h_flex().flex_none().gap(8).items_center().child(line.flex_1().min_w(0)).child(button()) : line,
    ...(removal === undefined ? [] : [said(t, removal.say)]),
  ];
}

/** What is said of the key of `name`. `key` is how keys.ts says that it stands, or undefined before that. */
function standing(name, key) {
  if (key === undefined) return { text: `Looking for the ${name} key in the macOS keychain…`, bad: false };
  if (key.problem !== undefined) return { text: `hive can't tell whether the ${name} key is in the macOS keychain: ${key.problem}`, bad: true };
  return { text: key.set ? `The ${name} key is set in the macOS keychain.` : `No ${name} key is set in the macOS keychain.`, bad: false };
}

/** One of the ways to bill. The one that is on is filled. */
function choice(t, mode, { mode: on, busy }, bill) {
  const box = div().id(`settings-billing-${mode}`).flex_none().px(12).py(4).rounded(6).border_1().cursor_pointer().opacity(busy ? 0.5 : 1)
    .on_click((_event, cx) => bill(mode, cx)).child(MODES[mode]);
  if (mode === on) return box.bg(t.selected).border_color(t.foreground).text_color(t.foreground).font_semibold();
  return box.border_color(t.border).text_color(t.muted).hover((s) => s.bg(t.hover));
}

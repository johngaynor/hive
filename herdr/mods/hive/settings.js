// The settings dialog, which the gear at the end of the row of tabs opens.
//
// It sets the Linear team of the space you are in, by the team's key, such as
// LAB, for the Issues tab. issues.js keeps it. A key that Linear has no team of
// is not kept. Herdr shows the dialog above everything, as this mod once more,
// and closes it on Esc or a click beside it.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, openOverlay, props, spaces } from "herdr";
import { READ_MS, setTeam, teamFor } from "./issues.js";
import { keyOf } from "./teams.js";

const SIZE = { width: 520, height: 360 };

export function openSettings() {
  openOverlay({ mod: "hive", props: { part: "settings" }, kind: "dialog", ...SIZE });
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. */
const STATES = [
  { space: null, say: null },
  { space: "api", say: null },
  { space: "api", say: { text: "Asking Linear for the team LAB…", bad: false }, busy: true },
  { space: "api", say: { text: "This space's team is Lab (LAB).", bad: false } },
  { space: "api", say: { text: "Linear has no team with the key XYZ.", bad: true } },
  { space: "api", say: { text: "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear.", bad: true } },
];

export class Settings {
  /** What was last said under the box, and the text that it was said of. Once the text differs, it is no longer true. */
  say = null;
  busy = false;

  constructor() {
    this.box = InputState.new({ placeholder: "Team key, such as LAB" });
    if (checking()) return;
    // The dialog is of the space that was active when it opened, whichever is active later.
    this.space = space();
    this.box.set_value(teamFor(this.space?.id) ?? "");
    this.box.on("submit", (_event, cx) => this.save(cx));
    this.box.on("change", (_event, cx) => cx.notify()); // What is said under the box goes once its text is another.
  }

  draw(t) {
    const same = this.say?.of === this.box.value();
    return page(t, () => closeOverlay(props().overlay), this.box, { space: this.space?.name ?? null, say: same ? this.say : null, busy: this.busy }, (cx) => this.save(cx));
  }

  samples(t) {
    return STATES.map((state, i) => div().id(`settings-sample-${i}`).h(SIZE.height).flex_none().child(page(t, () => {}, this.box, state, () => {})));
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

function page(t, close, box, { space, say, busy }, save) {
  return v_flex().size_full().bg(t.background).text_size(12)
    .child(h_flex().flex_none().h(40).px(16).items_center().justify_between().border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(13).text_color(t.foreground).child("Settings"))
      .child(div().id("settings-close").px(4).text_size(16).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Close").on_click(close).child("×")))
    .child(v_flex().flex_1().min_h(0).p(16).gap(8)
      .child(div().font_semibold().text_color(t.foreground).child("Linear team"))
      .child(div().text_color(t.muted).child(space === null
        ? "Open a space to set its Linear team."
        : `The key of the team whose open issues the Issues tab lists for the space ${space}. Leave it empty for none.`))
      .when(space !== null, (el) => el.child(h_flex().flex_none().gap(8).items_center()
        .child(h_flex().id("settings-team").flex_1().min_w(0).h(26).pr(3).items_center().rounded(6).border_1().border_color(t.border)
          .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground)))
        .child(div().id("settings-set").flex_none().px(12).py(4).rounded(6).bg(t.foreground).text_color(t.background).font_semibold().cursor_pointer().opacity(busy ? 0.5 : 1)
          .on_click((_event, cx) => save(cx)).child("Set"))))
      .when(say !== null, (el) => el.child(div().text_color(say.bad ? t.ansi1 : t.muted).child(say.text))));
}

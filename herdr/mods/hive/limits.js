// The Usage section: how much of the Claude subscription's five-hour and
// weekly limits is used, and when each starts again. A bar turns orange, then
// red, as little is left. It is one section high whatever the number of
// accounts, and shows the one picked in the settings, or else the first, the one
// `claude` is signed in to. Every account is in the settings, under Claude, which
// get what this read through usage.js, and the pick goes back through it, so that
// the section shows it at once.
// The section also says how hive's agents are billed, in Subscription mode to
// which account, whichever one the bars are of, and in API mode to which key, by
// its name, in red when the keychain has no such key. settings.js shares the
// billing, the account and the key, so that a choice made in the settings shows
// at once. limits.ts reads all of it. This
// only draws it.
// With Billing API, it shows the API spend this month of the key that pays beside
// the billing, with the settings' whole line in the tooltip, which names the key.
// spend.ts gives no figure when it can't tell which key at Anthropic that is. It has spend.ts read it
// as it starts and then every 15 minutes while it shows, and shares the answer through usage.js,
// as the settings do after a save, so that what either read last shows at once.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, run, window } from "herdr";
import { isWork } from "./layout.js";
import { agentsAccount, billing, keyItem, missing, missingKey, money, pickedKey, readable, runSpend, spendLine, tellAccount, tellApiKey, tellBilling } from "./settings.js";
import { noteOf, row, shown, spend, tellSpend, tellUsage } from "./usage.js";

const MINUTE = 60_000;
const READ_MS = 2 * MINUTE;
/** How often the API spend is read. Anthropic's figures are typically 4 hours behind. */
const SPEND_MS = 15 * MINUTE;
/** How high the section is, as the layout has it. */
const HEIGHT = 64;
/** Figures older than this say how old they are. With no connection, Claude Code gives the last ones it got. */
const OLD_MS = 15 * MINUTE;

/** What the first section says of how hive's agents are billed, by the mode, and what its tooltip does. */
const BILLED = {
  subscription: { text: "Agents: subscription", tip: "hive's agents are billed to your Claude subscription." },
  api: { text: "Agents: API", tip: "hive's agents are billed to your Anthropic API key, not to your Claude subscription." },
};
const NOT_KNOWN = { text: "Billing not known", tip: "It isn't known how hive's agents are billed. The settings, behind the gear, say why.", bad: true };
const ACCOUNT_NOT_KNOWN = { text: "Account not known", tip: "It isn't known which account hive's agents work on. The settings, behind the gear, say why.", bad: true };
const KEY_NOT_KNOWN = { text: "Key not known", tip: "It isn't known which Anthropic API key hive's agents are billed to, since ~/.hive/api-key can't be read, or holds something other than the name of a key. With no such file, they are billed to the key in the keychain item hive-anthropic.", bad: true };

/** What the section says of how hive's agents are billed with the billing `mode`, or null when it says nothing. In Subscription mode, that has the name of the account they work on, which is `chosen` as account.ts gives it, or null when that isn't known. In API mode, it has the name of the key that they are billed to, which is `apiKey` as pickedKey has it, null when that isn't known, and undefined before it is first read. `accounts` are those that the section read, the first undefined before that. `long` says that the text has a name in it, and is cut to fit. `key` is the name of the key that it names when the keychain has it, whose spend alone can show beside it. */
function billedTo(mode, accounts, chosen, apiKey) {
  if (mode === undefined) return null;
  if (mode === "api") {
    if (apiKey === undefined) return BILLED.api;
    if (apiKey === null) return KEY_NOT_KNOWN;
    const { name, missing } = apiKey;
    if (missing) return { text: `Agents: API ${name} missing`, tip: missingKey(name), bad: true, long: true };
    return { text: `Agents: API ${name}`, tip: `hive's agents are billed to the Anthropic API key ${name}, in the keychain item ${keyItem(name)}, not to your Claude subscription.`, long: true, key: name };
  }
  if (mode !== "subscription") return NOT_KNOWN;
  if (accounts[0] === undefined) return BILLED.subscription; // What Herdr kept of the account from its last run may be old.
  if (chosen === null) return ACCOUNT_NOT_KNOWN;
  if (chosen.signIn !== null) return { text: `Agents: ${chosen.folder} missing`, tip: missing(chosen), bad: true, long: true };
  const name = accounts.find(({ folders }) => folders?.includes(chosen.folder))?.name ?? chosen.folder;
  if (name === null) return BILLED.subscription; // Claude Code gives no email for its own account.
  return { text: `Agents: ${name}`, tip: `hive's agents are billed to the Claude subscription of ${name}.`, long: true };
}

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. Each is an account, the billing and the API spend, as `section` takes them, and the agents' account and API key, as `billedTo` does. */
const OWN = { folder: null, signIn: null };
const limit = (used, resets, resetsAt = Infinity) => ({ used, resets, resetsAt });
const account = (limits, problem = null, name = "you@example.com") => ({ name, folders: [null], limits, problem });
const SAMPLES = [
  [account(null, null, null), null],
  [account({ asOf: Infinity, fiveHour: null, weekly: limit(56, "Mon 6am") }), "api"],
  [account({ asOf: Infinity, fiveHour: limit(76, "3:40pm"), weekly: limit(100, "Dec 21 12:30pm") }, null, "someone.with.a.long.name@a-long-company-name.example.com"), "subscription"],
  [account(null, "claude isn't installed, or isn't on your PATH", "second")],
  [account({ asOf: Infinity, fiveHour: limit(12, "4pm"), weekly: limit(30, "Sun 9am") }), "api", { spend: { cents: 123456.5, refreshedAt: "2026-12-18T04:02:11Z" }, key: "default" }],
  [account({ asOf: Infinity, fiveHour: limit(12, "4pm"), weekly: limit(30, "Sun 9am") }), "api", { spend: { cents: 1234, refreshedAt: "2026-12-18T04:02:11Z" }, key: "work" }, OWN, { name: "work", missing: false }],
];
/** Those that a narrow section draws as it does one of the others. The check stops a drawing that takes too long, so they are only drawn wide. */
const WIDE_SAMPLES = [
  [undefined],
  [account({ asOf: 0, fiveHour: limit(40, "3pm", 0), weekly: limit(2, "Sun 9am") }), "subscription", null, { folder: "second", signIn: "CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude auth login" }],
  [account(null), "subscription", null, null],
  [account({ asOf: Infinity, fiveHour: limit(12, "4pm"), weekly: limit(30, "Sun 9am") }), "api", { spend: { cents: 1234, refreshedAt: null }, key: "a-key-with-a-name-that-is-far-too-long-to-fit-beside-the-figures" }, OWN, { name: "a-key-with-a-name-that-is-far-too-long-to-fit-beside-the-figures", missing: false }],
  [account(null), "api", null, OWN, null],
  [account({ asOf: Infinity, fiveHour: limit(12, "4pm"), weekly: limit(30, "Sun 9am") }), "api", null, OWN, { name: "work", missing: true }],
];

export class LimitsSection {
  accounts = [undefined]; // One that isn't known yet.
  /** Whether limits.ts has been read once, before which what Herdr kept of the API key from its last run may be old. */
  keyRead = false;
  /** Whether the layout has been asked for the section's height, which it may have from an older hive that grew it with each account. */
  sized = false;
  busy = false;
  /** Whether a read was left out while the sidebar was in Work. */
  missed = false;
  /** Whether spend.ts is running, whether it has been run once, and whether a read of it was left out while the sidebar was in Work. */
  spendBusy = false;
  spendRead = false;
  spendMissed = false;

  constructor(cx) {
    if (checking()) return;
    tellUsage(null); // Herdr keeps it from its last run, when it would pass for the figures now.
    tellSpend(null); // As the usage.
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(SPEND_MS, (cx) => this.readSpend(cx));
    this.read(cx);
    this.readSpend(cx);
  }

  /** Has spend.ts read the organization's API spend, and shares what it said. With no Admin key, it asks Anthropic nothing, and the section shows no spend. As the usage, it isn't read while Work hides the section, and then is at once when it shows again, nor while the window can't be seen, but for the first read. */
  readSpend(cx) {
    if (isWork()) {
      this.spendMissed = true;
      return;
    }
    if (this.spendBusy || (this.spendRead && window()?.visible === false)) return;
    this.spendBusy = true;
    this.spendRead = true;
    cx.spawn(async (cx) => {
      let answer;
      try {
        answer = readable(await runSpend());
      } catch (error) {
        answer = { problem: error.message };
      }
      this.spendBusy = false;
      tellSpend(answer.spend === null ? null : answer);
      cx.notify();
    });
  }

  read(cx) {
    const first = !this.sized; // The first look is never put off.
    if (isWork()) {
      this.missed = true; // Work hides the section. Once it shows again, it reads at once, and not two minutes on.
      return;
    }
    if (this.busy || (!first && window()?.visible === false)) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      // As with the figures, old ones would pass for those now.
      let mode = null;
      let chosen = null;
      let apiKey = null;
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/limits.ts`]);
        if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`);
        ({ billing: mode, account: chosen, apiKey = null, accounts: this.accounts } = JSON.parse(stdout));
      } catch (error) {
        this.accounts = [{ name: null, limits: null, problem: error.message }]; // Old figures would pass for the ones now.
      }
      // Once the billing has changed in another way than in the settings, or the key that pays has, or whether the keychain has it, the spend is read again, as it is now that of another. When the billing isn't known, no spend shows.
      const was = pickedKey();
      const changed = this.keyRead && mode !== null && (mode !== billing() || (mode === "api" && (apiKey?.name !== was?.name || apiKey?.missing !== was?.missing)));
      this.keyRead = true;
      this.busy = false;
      if (!this.sized) run("layout.resize", { id: "hive-limits", px: HEIGHT });
      this.sized = true;
      tellBilling(mode);
      tellAccount(chosen);
      if (mode !== "subscription") tellApiKey(apiKey); // limits.ts asks the keychain only in API mode, and the settings read whether the key is missing whatever the mode.
      tellUsage(this.accounts);
      if (changed) this.readSpend(cx);
      cx.notify();
    });
  }

  draw(t, narrow, _width, _height, cx) {
    if (this.missed && !isWork() && cx !== undefined) {
      this.missed = false;
      this.read(cx);
    }
    if (this.spendMissed && !isWork() && cx !== undefined) {
      this.spendMissed = false;
      this.readSpend(cx);
    }
    const account = shown(this.accounts);
    // Before the first read, no billing means only that it hasn't been read.
    const mode = billing() ?? (account === undefined ? undefined : null);
    return v_flex().size_full().overflow_hidden().child(section(t, narrow, account, 0, mode, spend(), billedTo(mode, this.accounts, agentsAccount(), this.keyRead ? pickedKey() : undefined)));
  }
}

/** Folded, only one with no figures and one with both are drawn: the check stops a drawing that takes too long. */
export function samples(t) {
  const draw = (narrow, id, [account, mode, spent = null, chosen = OWN, apiKey = { name: "default", missing: false }]) => section(t, narrow, account, id, mode, spent, billedTo(mode, [account], chosen, apiKey));
  const wide = [...SAMPLES, ...WIDE_SAMPLES].map((sample, i) => draw(false, `sample-${i}`, sample));
  // One with both figures and the billing, and one with no figures and a problem.
  const narrow = [2, 3].map((i) => draw(true, `sample-narrow-${i}`, SAMPLES[i]));
  return [...wide, ...narrow];
}

/** `mode` is how hive's agents are billed, null when that isn't known, and undefined for a section that says nothing of it. `spent` is the API spend as usage.js shares it, which shows only with Billing API, only as a figure, and only when it is that of the key that `billed` names. The organization's, or another key's, read before the billing or the key changed, would pass for it. `billed` is what `billedTo` gives. */
function section(t, narrow, account, id, mode, spent, billed) {
  const figure = mode === "api" && spent?.spend && billed?.key !== undefined && spent.key === billed.key ? { short: money(spent.spend.cents), line: spendLine(spent).text } : null;
  const { name = null, limits, problem = null } = account ?? {};
  const rows = [row(t, "5-hour", limits?.fiveHour), row(t, "Weekly", limits?.weekly)];
  const note = noteOf({ limits, problem });
  const box = v_flex().id(`limits-${id}`).flex_none().w_full().h(HEIGHT).overflow_hidden().justify_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11).line_height(1.25).text_color(t.muted);
  if (narrow) {
    const said = note ?? rows.map(({ name, figure, resets }) => `${name}: ${figure}${resets && `, resets ${resets}`}`).join(". ");
    return box.items_center().tooltip(`Usage${name === null ? "" : ` of ${name}`}. ${said}${billed === null ? "" : `${said.endsWith(".") ? "" : "."} ${billed.tip}`}${figure === null ? "" : ` ${figure.line}.`}`)
      .child("Usage").children(rows.map(({ figure, ink }) => div().text_color(ink).child(figure)));
  }
  const age = limits ? Date.now() - limits.asOf : 0;
  return box.px(16).py(6).gap(2)
    .child(h_flex().flex_none().gap(8)
      .child(div().flex_none().child("Usage"))
      // An account's name shares the row evenly with that of the bars' account, so that neither pushes the other out.
      .when(billed !== null, (el) => el.child((billed.long ? div().flex_1().min_w(0).truncate() : div().flex_none()).id(`limits-billing-${id}`).text_color(billed.bad ? t.ansi1 : t.muted).tooltip(billed.tip).child(billed.text)))
      .when(figure !== null, (el) => el.child(div().id(`limits-spend-${id}`).flex_none().text_color(t.muted).tooltip(figure.line).child(figure.short)))
      .child(h_flex().flex_1().min_w(0).justify_end().text_color(t.dim)
        .when(name !== null, (el) => el.child(div().id(`limits-name-${id}`).min_w(0).truncate().tooltip(name).child(name))))
      .when(age > OLD_MS, (el) => el.child(div().flex_none().text_color(t.dim).child(`${ago(age)} ago`))))
    .child(note === null ? meters(t, rows) : div().id(`limits-note-${id}`).h(32).truncate().text_color(problem === null ? t.dim : t.ansi1).tooltip(note).child(note));
}

/** In columns, so that the two bars start and end at the same place. */
function meters(t, rows) {
  const column = (cell) => v_flex().flex_none().gap(2).children(rows.map((row) => h_flex().h(15).items_center().child(cell(row))));
  return h_flex().flex_none().gap(8)
    .child(column(({ name }) => name))
    .child(column(({ figure, ink }) => div().text_size(12).font_semibold().text_color(ink).child(figure)))
    .child(column(({ used, color }) => div().w_full().h(4).rounded(2).overflow_hidden().bg(t.surface).child(div().h_full().w(`${used}%`).rounded(2).bg(color))).flex_1().min_w(0))
    .child(column(({ resets }) => resets));
}

function ago(ms) {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

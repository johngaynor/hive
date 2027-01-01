// The settings, which are the view Settings of the layout hive-v3, beside its tile Space,
// which settings-space-tile.js draws, and over its tile Factory, of factory-tile.js. They are three columns of tiles: Linear over
// Bottom bar, then Claude, then Notifications over Rented machines, each with its
// section.
//
// Each time the view comes to show, it starts anew: it reads all that it shows from
// scripts, and what was typed and said before is gone, but for what still runs. While
// it doesn't show, it starts no read, though Herdr may draw it, but for those that a
// change you made there ends with, such as a save.
//
// Linear's sets the team of the space you are in, by the team's key, such as
// LAB, for the Issues tab. issues.js keeps it. A key that Linear has no team of
// is not kept. Once you go to another space, the box has that one's team. While ALL
// is chosen in the space selector, a line that says to choose a space is in place of
// the box, and no team is set. All else in the settings is of no space, and stays.
//
// Claude's sets how hive's agents are billed, which is one choice for this
// computer, whatever space you are in. ~/.hive/billing has it, and billing.ts
// reads and writes that. What the view marks is always what billing.ts said last.
// Below that is the account that they work on in Subscription mode, which is one
// choice for this computer too. ~/.hive/account has it, and account.ts reads and
// writes that. The choices are the accounts that main.js last read.
// Below that is the Anthropic API key that they are billed to in API mode, by its
// name, one choice for this computer too. ~/.hive/api-key has it, and api-key.ts
// reads and writes that, and says whether the keychain has no item for it. The
// choices are the names of the keys that keys.ts finds in the keychain. No key
// that is there gets here, only names. Each has a Remove button, and below them
// are the boxes for the name and the key of one to add or replace. Neither a save
// nor a removal changes the pick.
// Claude's also shows the usage of every account, with its figures or why it has
// none, as the block at the left of the head row last read it and shared it through
// usage.js. Until the first read in this run of Herdr, it says that the usage is
// being read. With two accounts or more, a click on one has the head row show it at
// once, and the one it shows is marked. usage.js keeps the pick, by the account's
// name.
//
// Linear's also has whether its API key is in the macOS keychain, as keys.ts says
// when the view comes to show, and Claude's has that of the Admin key. A key that is set
// has a Remove button, which has keys.ts take it out of there. No key that is there
// ever gets here. Each can be set too, as an API key can: keys.ts gets the one in
// the box through a file, since all that a program is given shows in the process
// list. It keeps Linear's only when Linear takes it, and doesn't ask Anthropic
// about an API key or the Admin key. The name of an API key is given to it as it
// is, so it is checked here first: it could be a key that was pasted in that box.
//
// The Admin key is another kind of key of Anthropic's, which is only ever used to
// read the organization's API spend this month. Once keys.ts says that it is set,
// as the view comes to show and after it is saved, the view runs spend.ts, which reads
// it, and shows the total, and how old Anthropic's figures are, or why it has none.
// With Billing API, that is the spend of the API key that hive's agents are billed
// to, which the line names. It shares what spend.ts said through usage.js. With no
// Admin key, nothing runs.
//
// With an Admin key, the part below it also has the plan's monthly API credit, in
// dollars, and the day of the month it arrives, each in a box set with Enter or
// Set. spend.ts keeps both in ~/.hive/credit: the view runs it with the value,
// and it saves that, or refuses it with why, and then reads the spend again. Each
// box shows what is kept once spend.ts has said it, unless something else is typed
// there. With both set, the line says how much of the credit is used, from the
// last credit day, and never more than the credit. A key's spend is counted from
// that day too, but says nothing of the credit, which is the organization's.
//
// Bottom bar's has a choice of the size of the bar along the bottom of the
// window, Thin or Regular, then a switch for the bar, which is off until it is
// switched on, and below it one for each of the bar's widgets, with what it
// shows, and how many of them show. bar.js keeps them, for this computer,
// whatever space you are in, and applies them at once. The size and the widgets'
// switches are dimmed while the bar is off, and a click on one then does nothing.
//
// Notifications' has a switch for each event that hive notifier can send, which
// is lit when it is sent. ~/.hive/notify has them, and notify.ts reads and writes
// that, as billing.ts does the billing. A click switches one on or off, and the
// switches are dimmed until notify.ts has said what is on, which is then lit.
// When the file is broken, the section says why in red, and the defaults are lit,
// since the notifier sends those, and a click saves a file that it can follow.
// When a save fails, it says why in red, and what was read before stays lit.
//
// Below the switches, it saves the token of hive's bot as the Linear key is saved, in the
// keychain item hive-telegram, once Telegram's getMe has taken it, and removes it.
// It says whether a token is set, and which chat hive notifier has paired, as
// keys.ts reads them. Pair, Unpair and Test message run `hive notifier pair`,
// `unpair` and `test`, of the hive that keys.ts names, and show what that said,
// which is red when it failed, such as with no token or no chat paired. They
// never get the token, which hive reads from the keychain. While the code that
// Pair showed waits, the view has keys.ts look every 3 seconds whether a chat
// has paired, which asks the keychain nothing, and once one has, says so in place
// of the code. Last, it says whether the notifier runs, in the words and colour that
// watching.js gives, from what the panel last read. While it is off, the line says
// to start it with `hive notifier` in a terminal, since the button of Services
// says Stop once the watch and the dispatcher run.
//
// Rented machines' shows every figure of the rent levels in a table, which rent-table.js
// draws, each that can be set in a box. rent-figures.ts reads them with the code of
// `hive rent set`, each time the view comes to show. Enter in a box has it save what is
// typed there, for that figure of that level alone, and the table then shows the figures
// as it says that they hold. What is typed in another box stays. Enter in a box that has
// the figure that the table shows saves nothing. Beside each figure that is set is a
// Reset, which has rent-figures.ts put hive's default back for that figure alone, with
// the code of `hive rent reset`. That is then in its box, in place of what was typed
// there before the click. The boxes and each Reset are dimmed while a figure is saved or
// put back, and Enter and a click on a Reset then do nothing. A figure that hive refuses
// stays in its box, and so does one that it refuses to put back. Why is said in red
// under the table, until that box has another text or another figure is saved or put
// back. When the figures can't be read, it says why in red in place of the table.
import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, setShared, shared, spaces, writeTextFile } from "herdr";
import { CHOOSE_SPACE, allChosen } from "./all-spaces.js";
import { SIZES, WIDGETS, barOn, barSize, setBar, setBarSize, setWidget, widgetsOff } from "./bar.js";
import { READ_MS, setTeam, teamFor } from "./issues.js";
import { UNREAD_FIGURES, asShown, figureBoxes, figureKey, rentTable } from "./rent-table.js";
import { presses, seen } from "./seen.js";
import { keyOf } from "./teams.js";
import { frame, looseFrame } from "./tile.js";
import { noteOf, pick, picked, row, shown, spend, tellSpend, usage } from "./usage.js";
import { asks, v3Shows } from "./v3-view.js";
import { notifierLine } from "./watching.js";

/** The name of the view among those of v3-view.js. */
const VIEW = "settings";
/** The space around and between the tiles, as the layout has it in the other views. */
const GAP = 6;
/** How high a tile's title is, how far what it holds is below that, and how much of the tile's height those take with the border and the space inside it. */
const TITLE = 20;
const APART = 8;
const AROUND = TITLE + APART + 22;
/** How long keys.ts gets, in milliseconds. It gives the keychain 30 seconds, and then has to say so. */
const KEYS_MS = 40_000;
/** How long it gets to save a key. It gives Linear 30 seconds and the keychain 60, and then has to say so. */
const SAVE_MS = 100_000;
/** How long spend.ts gets. It gives the keychain 30 seconds and Anthropic 30, and then has to say so. */
const SPEND_MS = 70_000;
/** The keys, by the names that keys.ts has for them: what the view calls each, its item in the keychain, the id of its box, what is said above that, and what is said while it is saved. An API key is called by a name of the user's, which its item has too, so `anthropic` has neither. */
const KEYS = {
  linear: {
    name: "Linear", item: "hive-linear", box: "settings-key", saving: "Checking the key with Linear…",
    about: "A personal API key from Linear's settings, under Security & access. hive checks it with Linear, and then keeps it in place of the one before.",
  },
  anthropic: {
    box: "settings-anthropic-key", saving: "Saving the key…",
    about: "An API key from the Claude Console to add, under a name of your own. hive keeps it in place of any key of that name, and doesn't check it with Anthropic. The key called default is billed until you pick another.",
  },
  admin: {
    name: "Admin", item: "hive-anthropic-admin", box: "settings-admin-key", saving: "Saving the key…",
    about: "An Admin API key from the Claude Console, under Admin keys, to show what your organization has spent on the API this month, also outside hive. hive uses it for nothing else, and no agent gets it.",
  },
  telegram: {
    name: "Telegram", called: "Telegram bot's token", item: "hive-telegram", box: "settings-telegram-token", saving: "Checking the token with Telegram…",
    about: "The token of a bot of your own, which @BotFather in Telegram gives when you make one. hive checks it with Telegram, and then keeps it in place of the one before. hive notifier reads what is sent to the bot, and no agent gets the token.",
  },
};
/** How long a run of `hive notifier pair`, `unpair` or `test` gets, in milliseconds. It gives the keychain 30 seconds and Telegram 30, and then has to say so. */
const NOTIFIER_MS = 70_000;
/** How often the view looks whether a chat has paired, while it shows a code, in milliseconds. */
const PAIRED_MS = 3_000;
/** The buttons of the Telegram section that run `hive notifier`, by what each is given, with their label. */
const NOTIFIER_BUTTONS = { pair: "Pair", unpair: "Unpair", test: "Test message" };
/** What is said while `hive notifier` does each of them. */
const NOTIFIER_SAYS = { pair: "Making a code…", unpair: "Unpairing the chat…", test: "Sending the test message…" };
/** The events that the notifier can send, by their names in ~/.hive/notify, in the order of their switches, with what the view calls each. */
const EVENTS = { "needs-human": "Needs human", "failed": "Failed", "waiting-on-you": "Waiting on you", "limit-wait": "Limit wait", "cant-rent": "Can't rent", "cant-start": "Can't start", "started": "Started", "pr-opened": "PR opened", "merged": "Merged", "routine-ended": "Routine ended" };
/** The monthly credit and its day, each by its name here: what the view calls it, what spend.ts is given it with, the id of its box, and what is said above that. */
const CREDITS = {
  credit: {
    name: "Monthly credit", flag: "--credit", box: "settings-credit", placeholder: "Dollars, such as 200",
    about: "Your plan's monthly API credit, in dollars. With it and the credit day, the line above says how much of the credit is used.",
  },
  day: {
    name: "Credit day", flag: "--day", box: "settings-credit-day", placeholder: "1 to 31",
    about: "The day of the month on which the credit arrives. The spend is counted from 00:00 UTC on it, or on the last day of a month too short for it.",
  },
};
const BILLING = "hive-billing";
/** The ways to bill, as ~/.hive/billing has them, and what the view calls each. */
const MODES = { subscription: "Subscription", api: "API" };

/** How hive's agents were billed when the view last read or set it, as api or subscription, or null when that isn't known. ~/.hive/billing is what counts, and can have changed since. */
function billing() {
  return shared(BILLING) ?? null;
}

function tellBilling(mode) {
  if (mode !== billing()) setShared(BILLING, mode); // It has every part of Herdr drawn again.
}

const ACCOUNT = "hive-account";
/** What the view calls the account that claude is signed in to when Claude Code gives no email for it. */
const UNNAMED = "The account claude is signed in to";

/** The account that hive's agents work on in Subscription mode, shared as the billing is, and as account.ts gives it: `folder` is the name of its folder in ~/.hive/accounts, or null for the one that claude is signed in to, and `signIn` the command that signs in to it when that folder is missing, or null. It is null when that isn't known. */
function agentsAccount() {
  return shared(ACCOUNT) ?? null;
}

function tellAccount(account) {
  if (JSON.stringify(account) !== JSON.stringify(agentsAccount())) setShared(ACCOUNT, account); // It has every part of Herdr drawn again.
}

/** What is said of an agents' account whose folder is missing. */
function missing({ folder, signIn }) {
  return `The folder of the agents' account, ${folder}, is missing, so no agent of hive's starts in Subscription mode. Pick another account in the settings, under Claude, or sign in to it again with: ${signIn}`;
}

const API_KEY = "hive-api-key";

/** The Anthropic API key that hive's agents are billed to in API mode, shared as the account is, and as api-key.ts gives it: `name` is its name, default for the one in the keychain item hive-anthropic, and `missing` whether the keychain has no item for it. It is null when that isn't known. */
function pickedKey() {
  return shared(API_KEY) ?? null;
}

function tellApiKey(pick) {
  if (JSON.stringify(pick) !== JSON.stringify(pickedKey())) setShared(API_KEY, pick); // It has every part of Herdr drawn again.
}

/** The keychain item of the API key called `name`. */
const keyItem = (name) => (name === "default" ? "hive-anthropic" : `hive-anthropic/${name}`);

/** Why `name` can't be that of an API key, or null when it can, by the rule of isKeyName in src/agent/billing.ts. It quotes none of `name`, which could be a key. */
function wrongName(name) {
  if (name === "") return "The key needs a name of your own, such as work.";
  if (/^[A-Za-z0-9._-]{1,64}$/.test(name)) return null;
  return "What is in the name box can't be the name of a key: a name has only letters, digits, ., _ and -, up to 64 of them.";
}

/** The command that puts the key called `name` in the keychain, which asks for it. */
const addKey = (name) => `security add-generic-password -U -s ${keyItem(name)} -a "$USER" -w`;

/** What is said of an API key that is picked and missing from the keychain. */
function missingKey(name) {
  return `The API key that hive's agents are billed to, ${name}, isn't in the macOS keychain, so no agent of hive's starts in API mode. Pick another key in the settings, under Claude, or add it with: ${addKey(name)}`;
}

/** The billing before it is first read. `mode` is the one that is on, or null while that isn't known. */
const UNREAD = { mode: null, busy: true, say: { text: "Reading how hive's agents are billed…", bad: false } };
/** The same of the agents' account. `on` is as agentsAccount has it. */
const UNREAD_ACCOUNT = { on: null, busy: true, say: { text: "Reading which account hive's agents work on…", bad: false } };
/** The same of the API key. `on` is as pickedKey has it. */
const UNREAD_API_KEY = { on: null, busy: true, say: { text: "Reading which API key hive's agents are billed to…", bad: false } };
/** The same of the switches of the notifier's events. `on` has the names of those that are on. */
const UNREAD_SWITCHES = { on: [], busy: true, say: { text: "Reading which events are sent…", bad: false } };

/** Accounts as usage.js shares them, for STATES. The folder of each is called as it is. */
const limit = (used, resets) => ({ used, resets, resetsAt: Infinity });
const account = (name, limits, problem = null) => ({ name, folders: [name], limits, problem });
const ONE = [account("you@example.com", { asOf: Infinity, weekly: limit(56, "Mon 6am") })];
const SEVERAL = [
  ...ONE,
  account("someone.with.a.long.name@a-long-company-name.example.com", { asOf: Infinity, weekly: limit(92, "Dec 21 12:30pm") }),
  account("out", null),
  account("broken", null, "Claude Code can't say how much is used: no answer"),
  account(null, null, "claude isn't installed, or isn't on your PATH"),
];

/** The hive that keys.ts names, and what `hive notifier pair` says and what it says with no token, for STATES. */
const HIVE = ["node", "/Users/you/hive/src/cli.ts"];
const PAIRING = "Send this code to the bot in Telegram, from the chat that is to be paired:\n  K7QX3M9P\nThe first chat that sends it is paired, and it works only once. A new node /Users/you/hive/src/cli.ts notifier pair replaces it.";
/** The events that are on with no ~/.hive/notify, what notify.ts says of a broken one and of one it can't save, and when the notifier started, for STATES. */
const DEFAULT_ON = ["needs-human", "failed", "waiting-on-you", "limit-wait", "cant-rent", "cant-start"];
const BROKEN = "/Users/you/.hive/notify has a line that names no event: \"sarted\", so the notifier sends the defaults: needs-human, failed, waiting-on-you, limit-wait, cant-rent, cant-start. Put there the events to send, one on each line, from: started, needs-human, failed, pr-opened, waiting-on-you, limit-wait, cant-rent, cant-start, merged, routine-ended.";
const NOT_SWITCHED = "Which events the notifier sends can't be saved in /Users/you/.hive/notify: EACCES: permission denied, open '/Users/you/.hive/notify.new'";
const NOTIFIER_SINCE = Date.now() - 3 * 3_600_000;
const NO_TOKEN = "HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, in an item called hive-telegram. Make a bot with @BotFather in Telegram, then save its token in the keychain with this, which asks for it:\n  security add-generic-password -U -s hive-telegram -a \"$USER\" -w";

/** What `herdr-app check` draws, so that a mistake in any of the states fails it. Each has one of the Linear team, one of the billing, some have one of the agents' account, which is else the one that claude is signed in to, as Settings has it, one of the keys and one of the usage, which have nothing to do with each other, and some have one of a key that is being saved or wasn't kept. `bar` is as bar.js has it, off when there is none. `saves` has whether a key is being saved, and what is said of the save of each, `keys` is what keys.ts said, or null before that, `removals` is as in Settings, `usage` is as usage.js has it, or null while it is being read, `picked` is the name of the account picked, null when none is, and `spend` is as in Settings, and `credits` has whether the credit or its day is being set, and what is said of each. `notifier` and `switches` are as in Settings, `running` is what the panel last read of the notifier, as seen.js has it, or undefined before that, `presses` is as seen.js has them, and `now` is the time that the notifier's line is said at. */
const STATES = [
  { space: null, say: null, billing: UNREAD, account: UNREAD_ACCOUNT, apiKey: UNREAD_API_KEY, keys: null, usage: null },
  { space: "api", say: null, bar: { on: true, off: [], size: "regular" }, saves: { busy: true, linear: { text: KEYS.linear.saving, bad: false } }, billing: { mode: "subscription", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: false }, environment: false, apiKeys: ["default", "work"], telegram: { set: true }, paired: null, hive: HIVE }, apiKey: { on: { name: "default", missing: false }, busy: false, say: null }, account: { on: { folder: SEVERAL[1].name, signIn: null }, busy: true, say: { text: "Setting it to out…", bad: false } }, usage: SEVERAL, picked: SEVERAL[1].name, notifier: { busy: false, say: { text: PAIRING, bad: false } }, switches: { on: [...DEFAULT_ON, "started"], busy: false, say: null }, running: { running: { pid: 7, since: NOTIFIER_SINCE } }, now: NOTIFIER_SINCE + 3 * 3_600_000 },
  { space: "api", say: { text: "Asking Linear for the team LAB…", bad: false }, busy: true, bar: { on: true, off: ["services"], size: "thin" }, saves: { busy: true, anthropic: { text: KEYS.anthropic.saving, bad: false }, telegram: { text: "Telegram refused the bot's token: Unauthorized. Make a new one with @BotFather, and save it in place of the old one.", bad: true } }, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: false }, admin: { set: true }, environment: true, apiKeys: [], telegram: { set: false }, paired: null, hive: HIVE }, apiKey: { on: { name: "work", missing: true }, busy: false, say: null }, account: { on: { folder: "second", signIn: "CLAUDE_CONFIG_DIR=~/.hive/accounts/second claude auth login" }, busy: false, say: null }, usage: ONE, spend: { reading: true }, notifier: { busy: false, say: { text: NO_TOKEN, bad: true } }, switches: { on: DEFAULT_ON, busy: false, say: { text: BROKEN, bad: true } }, running: { running: null } },
  { space: "api", say: { text: "This space's team is Lab (LAB).", bad: false }, saves: { busy: false, linear: { text: "Linear refused the key in the box. Create a new one in Linear's settings, under Security & access, and put it in the box.", bad: true }, anthropic: { text: "The key isn't kept, since the macOS keychain didn't take it. Check that the keychain is unlocked, and save the key again.", bad: true }, telegram: { text: KEYS.telegram.saving, bad: false } }, billing: { mode: "subscription", busy: true, say: { text: "Setting it to API…", bad: false } }, keys: { linear: { set: true }, admin: { set: true }, environment: true, apiKeys: ["default", "a-key-with-a-name-that-is-far-too-long-to-fit-beside-the-others-here", "work"], telegram: { set: true }, paired: "123456789", hive: HIVE }, apiKey: { on: { name: "default", missing: false }, busy: true, say: { text: "Setting it to work…", bad: false } }, removals: { "hive-linear": removing("Linear key"), "hive-anthropic": removing("API key default"), "hive-anthropic/work": refused("API key work", "security: SecKeychainItemDelete: User interaction is not allowed."), "hive-anthropic-admin": removing("Admin key"), "hive-telegram": removing("Telegram bot's token") }, spend: { spend: { cents: 123456.5, refreshedAt: "2026-12-18T04:02:11Z" } }, notifier: { busy: true, say: { text: NOTIFIER_SAYS.test, bad: false } }, switches: { on: DEFAULT_ON, busy: true, say: { text: "Switching Merged on…", bad: false } }, running: { problem: "EISDIR: illegal operation on a directory, read" } },
  { space: "api", say: null, billing: { mode: "subscription", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: false }, environment: false, telegram: { set: false }, paired: null, hive: HIVE }, switches: { on: [], busy: false, say: { text: NOT_SWITCHED, bad: true } }, running: { running: null }, presses: { starts: { notifier: NOTIFIER_SINCE }, stops: {} }, now: NOTIFIER_SINCE + 1000 },
  { space: "api", say: null, saves: { busy: true, admin: { text: KEYS.admin.saving, bad: false } }, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: true }, environment: false }, account: { on: null, busy: false, say: { text: "/Users/you/.hive/account has something other than the name of a folder in it, so hive can't tell which account its agents run on.", bad: true } }, usage: ONE, spend: { spend: { cents: 0, refreshedAt: null } } },
  { space: "api", say: null, saves: { busy: false, admin: { text: "What is in the box isn't a key: it has spaces or other characters that no key has. Create a new one in the Claude Console, under Admin keys, and put it in the box.", bad: true } }, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: true }, environment: false }, spend: { problem: "Anthropic refused the Admin key. Create one in the Claude Console, under Admin keys, and save it here." } },
  { space: "api", say: null, credits: { busy: true }, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: true }, environment: false }, usage: ONE, spend: { spend: { cents: 1234, refreshedAt: "2026-12-18T04:02:11Z", used: 1234 }, credit: { dollars: 200, day: 15 } } },
  { space: "api", say: null, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: true }, environment: false }, usage: ONE, spend: { spend: { cents: 1234, refreshedAt: "2026-12-18T04:02:11Z" }, key: "work", credit: { dollars: 200, day: 15 } } },
  { space: "api", say: null, credits: { busy: false, credit: { text: "The monthly credit has to be a positive number of dollars, such as 200.", bad: true }, day: { text: "The credit day has to be a whole number from 1 to 31.", bad: true } }, billing: { mode: "api", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: true }, environment: false }, spend: { spend: { cents: 41280, refreshedAt: null, used: 19950 }, credit: { dollars: 199.5, day: 31 } } },
  { space: "api", say: { text: "Linear has no team with the key XYZ.", bad: true }, keys: { linear: { set: false }, admin: { set: false }, environment: false, apiKeys: { problem: "it gave no answer in 30 seconds" } }, apiKey: { on: null, busy: false, say: { text: "Which API key hive's agents are billed to can't be saved in /Users/you/.hive/api-key: EACCES: permission denied, open '/Users/you/.hive/api-key.new'", bad: true } }, billing: { mode: "subscription", busy: false, say: { text: "Who pays for hive's agents can't be saved in /Users/you/.hive/billing: EACCES: permission denied, open '/Users/you/.hive/billing.new'", bad: true } } },
  {
    space: "api", say: { text: "LINEAR_API_KEY isn't set, and hive found no key in the macOS keychain either, in an item called hive-linear.", bad: true },
    keys: { ...unknown("security: SecKeychainSearchCopyNext: User interaction is not allowed."), environment: true },
    billing: { mode: null, busy: false, say: { text: "/Users/you/.hive/billing has neither api nor subscription in it, so hive can't tell who pays for its agents. Put api there to bill hive's agents to an Anthropic API key, or subscription to bill them to your Claude subscription.", bad: true } },
  },
];

/** What is drawn with ALL chosen, as STATES has it. */
const IN_ALL = { space: null, all: true, say: null, billing: { mode: "subscription", busy: false, say: null }, keys: { linear: { set: true }, admin: { set: false }, environment: false } };

export class Settings {
  /** Whether the view last followed ALL, and not a space, as `follow` has it. */
  all = false;
  /** What was last said under the box, and the text that it was said of. Once the text differs, it is no longer true. */
  say = null;
  busy = false;
  billing = UNREAD;
  account = UNREAD_ACCOUNT;
  apiKey = UNREAD_API_KEY;
  /** Which events the notifier sends, as notify.ts last said, whether notify.ts runs, and what is said of it. */
  switches = UNREAD_SWITCHES;
  /** The figures of the rent levels, as rent-figures.ts last said, in the form that rent-table.js draws. */
  figures = UNREAD_FIGURES;
  /** The key of the figure that is being saved or put back, such as `low wait`, or null. Only one is at a time, since each writes the file of the figures whole. */
  savingFigure = null;
  /** What rent-figures.ts said went wrong with the last figure that it was to save or put back, such as why hive refused it, with the key of its box and the text that it was said of, or null once another is saved or put back. Once that box has another text, it is no longer said. */
  figureRefusal = null;
  /** The names of the API keys that were saved or removed since api-key.ts last answered. The name of the picked one is the same then, but the spend is another key's. */
  changedKeys = new Set();
  /** What keys.ts said, or null before that. */
  keys = null;
  /** The same as `say`, for the box of each key, by the key's name in KEYS. */
  keySays = {};
  /** Whether a key is being saved, whichever it is. Only one is at a time, since keys.ts deletes the folder that they go through each time it runs for a save or a read. */
  keyBusy = false;
  /** The last removal of each key that failed or still goes on, by the key's item in the keychain: whether it goes on, and what is said of it. */
  removals = {};
  /** Whether a key came or went while the pick of the API key was being read or saved, so that what is then said of it may be old. */
  pickIsOld = false;
  /** The organization's API spend this month: null while there is no line for it, `{ reading: true }` while spend.ts runs, and else what spend.ts said, as `{ spend }` or `{ problem }`, with `credit` when it said one. */
  spend = null;
  /** How many reads of the spend have started. What an earlier one says is left out once a later one has, since it may be of who paid before. */
  spendReads = 0;
  /** The same as `say`, for the box of the credit and of its day, by its name in CREDITS. */
  creditSays = {};
  /** Whether the credit or its day is being set. Only one is at a time, since each run of spend.ts saves the file whole. */
  creditBusy = false;
  /** What the view last put in each box of CREDITS, which it puts the kept value in place of, but not what was typed. */
  creditFilled = { credit: "", day: "" };
  /** Whether Pair, Unpair or Test message runs, and what the last of them said, or null. Only one runs at a time. */
  notifier = { busy: false, say: null };
  /** Whether the code that Pair showed waits for a chat to send it. */
  pairing = false;
  /** Whether keys.ts is looking whether a chat has paired. */
  lookingPaired = false;
  /** Whether the view showed when last looked, and how often V3 had been asked for a view by then. */
  open = false;
  asks = 0;
  /** Which of billing, account, apiKey, switches, figures and keys are being read or set. */
  running = new Set();
  /** The key in `keyBoxes` that is being saved, and the box of `creditBoxes` whose value is being set, or null. */
  savingKey = null;
  settingCredit = null;
  /** How often a key came or went, or a chat was paired or not, by a button here. A read of the keys that began before the last of them may be old. */
  keyChanges = 0;
  /** Whether the keys are to be read by the save that goes on, and whether the spend is to be read once the credit is set, since the view came to show meanwhile. */
  keysDue = false;
  spendDue = false;
  /** What is said of the team that Linear is being asked about for each space, by its id, as `say`. */
  teamAsks = {};

  constructor(cx) {
    this.box = InputState.new({ placeholder: "Team key, such as LAB" });
    this.keyBoxes = { linear: keyBox(), anthropic: keyBox(), admin: keyBox(), telegram: keyBox("Paste a bot's token to set or replace it") };
    /** The box for the name of the API key in `keyBoxes.anthropic`. */
    this.keyName = InputState.new({ placeholder: "Name, such as work" });
    this.creditBoxes = Object.fromEntries(Object.entries(CREDITS).map(([name, { placeholder }]) => [name, InputState.new({ placeholder })]));
    /** The box of each figure of the rent levels, by its key of rent-table.js, such as `low wait`. */
    this.figureBoxes = figureBoxes();
    /** What the view last put in each of those, which it puts the figure that holds in place of, but not what was typed. */
    this.figureFilled = Object.fromEntries(Object.keys(this.figureBoxes).map((key) => [key, ""]));
    if (checking()) return;
    for (const [key, box] of Object.entries(this.figureBoxes)) {
      box.on("submit", (_event, cx) => this.saveFigure(key, cx));
      box.on("change", (_event, cx) => cx.notify()); // What is said of it under the table goes once its text is another.
    }
    for (const [name, box] of Object.entries(this.creditBoxes)) {
      box.on("submit", (_event, cx) => this.setCredit(name, cx));
      box.on("change", (_event, cx) => cx.notify());
    }
    this.box.on("submit", (_event, cx) => this.save(cx));
    this.box.on("change", (_event, cx) => cx.notify()); // What is said under the box goes once its text is another.
    for (const [key, box] of Object.entries(this.keyBoxes)) {
      box.on("submit", (_event, cx) => this.saveKey(key, cx));
      box.on("change", (_event, cx) => cx.notify());
    }
    this.keyName.on("submit", (_event, cx) => this.saveKey("anthropic", cx));
    this.keyName.on("change", (_event, cx) => cx.notify());
    cx.timer.every(PAIRED_MS, (cx) => {
      this.look(cx);
      this.lookPaired(cx);
    });
    this.open = v3Shows(VIEW);
    this.asks = asks;
    if (this.open) this.start(cx);
    else this.follow(space());
  }

  /** Notes whether the view shows. Once it has come to show, also when it was away only between two looks, it starts anew, and once you are in another space, the Linear team is that one's. Once ALL is chosen, there is none. The boxes can't be changed while drawing, so both come right after. */
  look(cx) {
    const came = !this.open || this.asks !== asks;
    this.open = v3Shows(VIEW);
    if (!this.open) return;
    this.asks = asks;
    const here = space();
    if (!came && here?.id === this.space?.id && allChosen() === this.all) {
      this.space = here; // Its name can be another.
      return;
    }
    cx.spawn(async (cx) => {
      await null;
      if (came) this.start(cx);
      else this.follow(space());
      cx.notify();
    });
  }

  /** Has the Linear team be that of `space`, and its box hold that team, or the one that Linear is still being asked about for it. With ALL chosen, there is no such space, and so no team. */
  follow(space) {
    this.space = space;
    this.all = allChosen();
    this.say = this.teamAsks[space?.id] ?? null;
    this.busy = this.say !== null;
    this.box.set_value(this.say?.of ?? teamFor(space?.id) ?? "");
  }

  /** Empties the boxes, forgets what was said, and reads all that the view shows from scripts. What still runs, such as a save, stays as it is, with its box, and says how it ends. */
  start(cx) {
    this.follow(space());
    for (const [key, box] of Object.entries(this.keyBoxes)) {
      if (key === this.savingKey) continue;
      box.set_value("");
      this.keySays[key] = null;
    }
    if (this.savingKey !== "anthropic") this.keyName.set_value("");
    for (const [name, box] of Object.entries(this.creditBoxes)) {
      if (name === this.settingCredit) continue;
      box.set_value("");
      this.creditFilled[name] = "";
      this.creditSays[name] = null;
    }
    this.removals = Object.fromEntries(Object.entries(this.removals).filter(([, removal]) => removal?.busy));
    if (!this.notifier.busy) this.notifier = { busy: false, say: null };
    this.pairing = false;
    this.keys = null;
    this.spend = null;
    const { running } = this;
    if (!running.has("billing")) {
      this.billing = UNREAD;
      this.askBilling(cx);
    }
    this.askKeys(cx);
    if (!running.has("account")) {
      this.account = UNREAD_ACCOUNT;
      this.askAccount(cx);
    }
    if (!running.has("apiKey")) {
      this.apiKey = UNREAD_API_KEY;
      this.askApiKey(cx);
    }
    if (!running.has("switches")) {
      this.switches = UNREAD_SWITCHES;
      this.askSwitches(cx);
    }
    for (const [key, box] of Object.entries(this.figureBoxes)) if (key !== this.savingFigure) box.set_value(this.figureFilled[key]);
    this.figureRefusal = null;
    if (!running.has("figures")) {
      this.figures = UNREAD_FIGURES;
      this.askFigures(cx);
    }
  }

  draw(t, _narrow, _width, height = Infinity, cx) {
    this.look(cx); // It is also drawn while it doesn't show.
    const of = (say, text) => (say?.of === text ? say : null);
    const saves = { busy: this.keyBusy, ...Object.fromEntries(Object.keys(this.keyBoxes).map((key) => [key, of(this.keySays[key], this.typed(key))])) };
    const credits = { busy: this.creditBusy, ...Object.fromEntries(Object.entries(this.creditBoxes).map(([name, box]) => [name, of(this.creditSays[name], box.value())])) };
    const refusal = this.figureRefusal === null ? null : of(this.figureRefusal, this.figureBoxes[this.figureRefusal.key].value());
    const figures = { ...this.figures, busy: this.savingFigure !== null, refusal: refusal?.text ?? null };
    // ALL can have been chosen or have ended since the view last followed it, and the box is the space's only once it follows that.
    const state = { space: this.space?.name ?? null, all: this.all || allChosen(), say: of(this.say, this.box.value()), busy: this.busy, saves, billing: this.billing, account: this.account, apiKey: this.apiKey, keys: this.keys, removals: this.removals, bar: { on: barOn(), off: widgetsOff(), size: barSize() }, usage: usage(), picked: picked(), spend: this.spend, credits, notifier: this.notifier, switches: this.switches, figures, running: seen().notifier, presses: presses(), now: Date.now() };
    const does = { save: (cx) => this.save(cx), saveKey: (key, cx) => this.saveKey(key, cx), bill: (mode, cx) => this.bill(mode, cx), workOn: (choice, cx) => this.workOn(choice, cx), payWith: (name, cx) => this.payWith(name, cx), remove: (key, cx) => this.remove(key, cx), removeApiKey: (name, cx) => this.removeApiKey(name, cx), switchBar: (cx) => this.switchBar(cx), sizeBar: (size, cx) => this.sizeBar(size, cx), switchWidget: (name, cx) => this.switchWidget(name, cx), pickAccount: (name, cx) => this.pickAccount(name, cx), setCredit: (name, cx) => this.setCredit(name, cx), notify: (command, cx) => this.runNotifier(command, cx), toggle: (event, cx) => this.toggle(event, cx), resetFigure: (key, cx) => this.resetFigure(key, cx) };
    return page(t, height, this.box, this.keyBoxes, this.keyName, this.creditBoxes, this.figureBoxes, state, does);
  }

  /** What is typed for `key`, which is in two boxes for an API key. */
  typed(key) {
    const text = this.keyBoxes[key].value();
    return key === "anthropic" ? `${this.keyName.value()}\n${text}` : text;
  }

  samples(t) {
    return this.drawnOf(t, "settings-sample", STATES);
  }

  /** The settings with ALL chosen, in a group of their own in samples.js. */
  allSamples(t) {
    return this.drawnOf(t, "settings-all-sample", [IN_ALL]);
  }

  /** The settings in each of `states`, with ids that start with `id`. */
  drawnOf(t, id, states) {
    const does = { save() {}, saveKey() {}, bill() {}, workOn() {}, payWith() {}, remove() {}, removeApiKey() {}, switchBar() {}, sizeBar() {}, switchWidget() {}, pickAccount() {}, setCredit() {}, notify() {}, toggle() {}, resetFigure() {} };
    return states.map((state, i) => div().id(`${id}-${i}`).w(1080).h(900).flex_none().child(page(t, 900, this.box, this.keyBoxes, this.keyName, this.creditBoxes, this.figureBoxes, state, does)));
  }

  /** Has spend.ts keep what is in the box of `name` in CREDITS, and shows the spend that it then reads. When spend.ts refuses it, it says why under the box, and the line stays as it was. */
  setCredit(name, cx) {
    if (this.creditBusy) return; // A click can come before the buttons are drawn as dimmed.
    const box = this.creditBoxes[name];
    const sent = box.value();
    this.creditBusy = true;
    this.settingCredit = name;
    this.creditSays[name] = null;
    const read = this.spendReads;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/spend.ts`, CREDITS[name].flag, sent.trim()], { timeout: SPEND_MS });
        if (code !== 0) throw new Error(reason(code, stderr));
        if (box.value() === sent) this.creditFilled[name] = sent; // So that it shows the value as it is kept, but not over what was typed meanwhile.
        if (read === this.spendReads) this.took(readable(stdout)); // A later read says what is kept too.
      } catch (error) {
        this.creditSays[name] = { of: sent, text: error.message, bad: true };
      } finally {
        this.creditBusy = false;
        this.settingCredit = null;
        if (this.spendDue) this.askSpendInTurn(cx);
        cx.notify();
      }
    });
  }

  /** Shows and shares what spend.ts said, and puts the credit that it said in the boxes. */
  took(answer) {
    const said = answer.spend === null ? null : answer;
    this.spend = said;
    tellSpend(said);
    const { dollars = null, day = null } = answer.credit ?? {};
    for (const [name, value] of [["credit", dollars], ["day", day]]) {
      const text = value === null ? "" : String(value);
      const box = this.creditBoxes[name];
      if (box.value() === this.creditFilled[name]) box.set_value(text);
      this.creditFilled[name] = text;
    }
  }

  /** Switches the bar along the bottom on when it is off, and off when it is on, at once. */
  switchBar(cx) {
    setBar(!barOn());
    cx.notify();
  }

  /** Has the bar along the bottom at `size`, thin or regular, at once. While the bar is off, it does nothing. */
  sizeBar(size, cx) {
    if (!barOn()) return;
    setBarSize(size);
    cx.notify();
  }

  /** Switches the bar's widget called `name` on when it is off, and off when it is on, at once. While the bar is off, it does nothing. */
  switchWidget(name, cx) {
    if (!barOn()) return;
    setWidget(name, widgetsOff().includes(name));
    cx.notify();
  }

  /** Has the head row show the account named `name`, at once. */
  pickAccount(name, cx) {
    pick(name);
    cx.notify();
  }

  /** Sets how hive's agents are billed. The old mode stays marked until the new one is saved. */
  bill(mode, cx) {
    if (this.billing.busy || mode === this.billing.mode) return; // A click can come before the choices are drawn as dimmed.
    this.billing = { mode: this.billing.mode, busy: true, say: { text: `Setting it to ${MODES[mode]}…`, bad: false } };
    cx.notify();
    this.askBilling(cx, mode);
  }

  /** Switches the notifier's `event` on when it is off, and off when it is on. What was read stays lit until notify.ts has saved it. */
  toggle(event, cx) {
    const { on, busy } = this.switches;
    if (busy) return; // A click can come before the switches are drawn as dimmed.
    const now = on.includes(event) ? "off" : "on";
    this.switches = { on, busy: true, say: { text: `Switching ${EVENTS[event]} ${now}…`, bad: false } };
    cx.notify();
    this.askSwitches(cx, [now, event]);
  }

  /** Has notify.ts switch an event as `change` says, when there is one, and lights what it then says is on, with why the file can't be followed in red, if it can't. When it fails, what was read before stays lit, with why in red. */
  askSwitches(cx, change = []) {
    this.running.add("switches");
    cx.spawn(async (cx) => {
      try {
        const { on, problem } = await runNotify(change);
        this.switches = { on, busy: false, say: problem === null ? null : { text: problem, bad: true } };
      } catch (error) {
        this.switches = { on: this.switches.on, busy: false, say: { text: error.message, bad: true } };
      }
      this.running.delete("switches");
      cx.notify();
    });
  }

  /** Has rent-figures.ts save what is in the box of the figure `key`, such as `low wait`, unless that is the figure that the table shows, which would mark a default as set by the user. */
  saveFigure(key, cx) {
    if (this.running.has("figures")) return; // Enter does nothing while another is saved or put back.
    const shown = this.figures.list?.find(({ level, figure }) => figureKey(level, figure) === key);
    if (shown === undefined || asShown(shown.figure, this.figureBoxes[key].value()) === shown.value) return;
    this.changeFigure(key, cx);
  }

  /** Has rent-figures.ts put hive's default back for the figure `key`, such as `low wait`, whatever is in its box. */
  resetFigure(key, cx) {
    if (this.running.has("figures")) return; // A click can come before each Reset is drawn as dimmed.
    this.changeFigure(key, cx, true);
  }

  /** Has rent-figures.ts save the figure `key`, or put it back when `isReset`, with the boxes and each Reset dimmed until it has answered, and nothing said of the one before. */
  changeFigure(key, cx, isReset = false) {
    this.savingFigure = key;
    this.figureRefusal = null;
    cx.notify();
    this.askFigures(cx, key, isReset);
  }

  /** Has rent-figures.ts save what is in the box of the figure `key`, when there is one, or put hive's default back for it when `isReset`, and shows the figures that it then says hold. One that it refuses to save stays in its box, and so does what was typed over one that it refuses to put back, with why under the table. What shows stays until it has answered. When it can't read the figures, there are none, with why in red. */
  askFigures(cx, key = null, isReset = false) {
    const box = this.figureBoxes[key];
    const sent = box?.value();
    this.running.add("figures");
    cx.spawn(async (cx) => {
      try {
        const { figures, problem } = await runFigures(key === null ? [] : isReset ? ["--reset", ...key.split(" ")] : [...key.split(" "), sent.trim()]);
        if (key !== null) {
          // A figure can be put back also when there is a problem, which is then that the older rent-idle or rent-shards can't be removed.
          const isDone = isReset ? !figures.find(({ level, figure }) => figureKey(level, figure) === key).isSet : problem === null;
          if (isDone && box.value() === sent) this.figureFilled[key] = sent; // So that the box gets the figure that holds.
          else if (isDone || !isReset) this.figureFilled[key] = null; // Which no box has, so that its text stays, also when the figure from before was typed again meanwhile.
        }
        this.tookFigures(figures);
        if (problem !== null) this.figureRefusal = { key, of: isReset ? box.value() : sent, text: problem }; // Why a figure can't be put back doesn't go by what is in its box.
      } catch (error) {
        this.figures = { list: null, say: { text: error.message, bad: true } };
      }
      this.savingFigure = null;
      this.running.delete("figures");
      cx.notify();
    });
  }

  /** Shows the figures in `list`, which rent-figures.ts said hold, each in its box, but not over what was typed there. */
  tookFigures(list) {
    for (const { level, figure, value } of list) {
      const key = figureKey(level, figure);
      const box = this.figureBoxes[key];
      if (box.value() === this.figureFilled[key]) box.set_value(value);
      this.figureFilled[key] = value;
    }
    this.figures = { list, say: null };
  }

  /** Has billing.ts set `mode`, when there is one, and marks what it then says is on. Once it is set to another mode, the spend is read again, since it is a key's in API mode and the organization's else, and the one from before would pass for the other. */
  askBilling(cx, mode) {
    const was = this.billing.mode;
    this.running.add("billing");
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
      this.running.delete("billing");
      tellBilling(on);
      if (mode !== undefined && on !== was) this.askSpend(cx);
      cx.notify();
    });
  }

  /** Has hive's agents work on the account of `choice`, one that accountChoices gives. The old one stays marked until the new one is saved. */
  workOn({ name, folder }, cx) {
    const { on, busy } = this.account;
    if (busy || (on !== null && on.signIn === null && on.folder === folder)) return; // A click can come before the choices are drawn as dimmed.
    this.account = { on, busy: true, say: { text: `Setting it to ${name}…`, bad: false } };
    cx.notify();
    this.askAccount(cx, folder);
  }

  /** Has account.ts set `folder`, when it isn't undefined, and marks what it then says is on. */
  askAccount(cx, folder) {
    this.running.add("account");
    cx.spawn(async (cx) => {
      let on = null;
      let say = null;
      try {
        on = await runAccount(folder);
      } catch (error) {
        say = { text: error.message, bad: true };
        // One that couldn't be set says nothing of which is on.
        if (folder !== undefined) on = await runAccount().catch(() => null);
      }
      this.account = { on, busy: false, say };
      this.running.delete("account");
      tellAccount(on);
      cx.notify();
    });
  }

  /** Has hive's agents be billed to the API key called `name`. The old one stays marked until the new one is saved. */
  payWith(name, cx) {
    const { on, busy } = this.apiKey;
    if (busy || (on !== null && !on.missing && on.name === name)) return; // A click can come before the choices are drawn as dimmed.
    this.apiKey = { on, busy: true, say: { text: `Setting it to ${name}…`, bad: false } };
    cx.notify();
    this.askApiKey(cx, name);
  }

  /** Has api-key.ts pick the key called `name`, when there is one, and marks what it then says is on. The spend is read again in any mode but Subscription once another key is on than was known before, or it is missing or no longer is, or it was saved or removed, since the one from before is another key's. The first read finds no other key than askKeys has the spend read of. */
  askApiKey(cx, name) {
    const first = this.apiKey === UNREAD_API_KEY;
    const was = this.apiKey.on;
    this.running.add("apiKey");
    cx.spawn(async (cx) => {
      let on = null;
      let say = null;
      try {
        on = await runApiKey(name);
      } catch (error) {
        say = { text: error.message, bad: true };
        // One that couldn't be picked says nothing of which is on.
        if (name !== undefined) on = await runApiKey().catch(() => null);
      }
      while (this.pickIsOld) {
        this.pickIsOld = false;
        on = await runApiKey().catch((error) => {
          say ??= { text: error.message, bad: true };
          return null;
        });
      }
      this.apiKey = { on, busy: false, say };
      this.running.delete("apiKey");
      tellApiKey(on);
      const another = !first && (on?.name !== was?.name || on?.missing !== was?.missing);
      const changed = on === null ? this.changedKeys.size > 0 : this.changedKeys.has(on.name);
      this.changedKeys.clear();
      if (this.billing.mode !== "subscription" && (another || changed)) this.askSpend(cx);
      cx.notify();
    });
  }

  /** Once the API key called `name` was saved or removed, reads again whether the one that is picked is missing, once any read or save of the pick that goes on has ended. The shared figure goes at once when it is that key's, as it may be of the one before, and another view can show before the spend is read again. */
  askAgain(name, cx) {
    this.changedKeys.add(name);
    if (spend()?.key === name) tellSpend(null);
    if (this.apiKey.busy) {
      this.pickIsOld = true;
      return;
    }
    this.apiKey = { ...this.apiKey, busy: true };
    this.askApiKey(cx);
  }

  /** Reads which keys there are, and then the spend. While a key is being saved, the save reads both as it ends, since keys.ts would else delete the folder that the key goes through. */
  askKeys(cx) {
    if (this.keyBusy) this.keysDue = true;
    if (this.keyBusy || this.running.has("keys")) return;
    this.running.add("keys");
    cx.spawn(async (cx) => {
      let changes;
      do {
        changes = this.keyChanges;
        await this.readKeys();
      } while (changes !== this.keyChanges && !this.keyBusy && v3Shows(VIEW));
      this.running.delete("keys");
      this.askSpendInTurn(cx);
      cx.notify();
    });
  }

  /** Reads the spend for the view, once the credit has been set when that goes on, since spend.ts could else say what it was before. When the view no longer shows, it reads nothing, as the view reads all anew once it does. */
  askSpendInTurn(cx) {
    if (!v3Shows(VIEW)) this.spendDue = false;
    else if (this.creditBusy) this.spendDue = true;
    else this.askSpend(cx);
  }

  /** Has spend.ts read the organization's API spend when keys.ts says that there is an Admin key. With none, there is no line for it, and nothing runs. Whoever calls it notifies, and it notifies itself once spend.ts has answered. */
  askSpend(cx) {
    this.spendDue = false;
    const admin = this.keys?.admin;
    if (admin?.set !== true) {
      this.spend = null;
      if (admin?.set === false) tellSpend(null);
      return;
    }
    this.spend = { reading: true };
    const read = ++this.spendReads;
    cx.spawn(async (cx) => {
      let answer;
      try {
        answer = readable(await runSpend());
      } catch (error) {
        answer = { problem: error.message };
      }
      if (read !== this.spendReads) return;
      this.took(answer);
      cx.notify();
    });
  }

  async readKeys() {
    try {
      this.keys = JSON.parse(await runKeys());
    } catch (error) {
      this.keys = { ...unknown(error.message), environment: false };
    }
  }

  /** Has keys.ts keep what is in the box of `key`, linear, anthropic or admin, when it finds nothing wrong with it. One of anthropic is kept under the name in its other box. The boxes are emptied once it is kept, and are else left as they are. */
  saveKey(key, cx) {
    if (this.keyBusy) return; // A click can come before the buttons are drawn as dimmed.
    const boxes = [this.keyBoxes[key], ...(key === "anthropic" ? [this.keyName] : [])];
    const [sent, named] = boxes.map((box) => box.value());
    const name = named?.trim();
    const all = this.typed(key);
    const say = (text, bad) => {
      this.keySays[key] = { of: all, text, bad };
    };
    const wrong = (name === undefined ? null : wrongName(name)) ?? (sent.trim() === "" ? `The box is empty. Paste a ${key === "telegram" ? "token" : "key"} to save it.` : null);
    if (wrong !== null) {
      say(wrong, true);
      return cx.notify();
    }
    this.keyBusy = true;
    this.savingKey = key;
    say(KEYS[key].saving, false);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await handOver(key, sent, name);
        this.keySays[key] = null;
        [sent, named].forEach((text, i) => {
          if (boxes[i]?.value() === text) boxes[i].set_value(""); // Not over what was typed meanwhile.
        });
      } catch (error) {
        say(error.message, true);
      }
      // What was said of the key before may be wrong now, also when the save failed partway. The list of the API keys stays until it is read again.
      if (key !== "anthropic") this.keys = { ...this.keys, [key]: undefined };
      cx.notify();
      await this.readKeys();
      this.keyBusy = false; // Only now, since keys.ts deletes the folder that the next key would go through.
      this.savingKey = null;
      this.keyChanges += 1;
      if (key === "admin") this.askSpend(cx); // The spend of the organization of the new key.
      else if (this.keysDue) this.askSpendInTurn(cx);
      this.keysDue = false;
      if (key === "anthropic") this.askAgain(name, cx); // The picked key may no longer be missing, or be another one.
      cx.notify();
    });
  }

  /** Has `hive notifier` do `command`, pair, unpair or test, and shows what it said, in red when it failed. Then it reads again which chat is paired. After a Pair that worked, the view looks for the chat that sends the code, until one has paired. */
  runNotifier(command, cx) {
    const hive = this.keys?.hive;
    if (this.notifier.busy || !Array.isArray(hive)) return; // A click can come before the buttons are drawn as dimmed.
    this.notifier = { busy: true, say: { text: NOTIFIER_SAYS[command], bad: false } };
    if (command !== "pair") this.pairing = false;
    cx.notify();
    cx.spawn(async (cx) => {
      let say;
      try {
        const { code, stdout, stderr } = await exec(hive[0], [...hive.slice(1), "notifier", command], { timeout: NOTIFIER_MS });
        say = code === 0 ? { text: stdout.trim(), bad: false } : { text: stderr.trim() || `hive notifier ${command} ended with ${code}`, bad: true };
      } catch (error) {
        say = { text: `hive notifier ${command} couldn't run: ${error.message}`, bad: true };
      }
      this.pairing = command === "pair" && !say.bad;
      const paired = await readPaired();
      this.keyChanges += 1;
      if (paired !== undefined) this.keys = { ...this.keys, paired };
      this.notifier = { busy: false, say };
      cx.notify();
    });
  }

  /** While the code that Pair showed waits, has keys.ts say whether a chat has paired. Once one has, the code goes, and the chat shows as paired. */
  lookPaired(cx) {
    if (!this.open || !this.pairing || this.notifier.busy || this.lookingPaired) return;
    this.lookingPaired = true;
    cx.spawn(async (cx) => {
      const paired = await readPaired();
      this.lookingPaired = false;
      if (paired == null || !this.pairing || this.notifier.busy) return; // A button pressed meanwhile says what is so.
      this.pairing = false;
      this.keys = { ...this.keys, paired };
      this.notifier = { busy: false, say: null };
      cx.notify();
    });
  }

  /** Takes a key, linear, admin or telegram, out of the keychain. It shows as set until it is gone. Another key can be removed meanwhile, so this changes nothing of that one. */
  remove(key, cx) {
    const { item } = KEYS[key];
    const called = calledOf(key);
    if (this.removals[item]?.busy) return; // A click can come before the button is drawn as dimmed.
    this.removals[item] = removing(called);
    cx.notify();
    cx.spawn(async (cx) => {
      let stands = { set: false };
      let removal;
      try {
        await runKeys("remove", item);
      } catch (error) {
        removal = refused(called, error.message);
        // One that couldn't be removed may be there still, or not.
        stands = await runKeys().then(JSON.parse).catch((error) => unknown(error.message)).then((keys) => keys[key]);
      }
      this.keyChanges += 1;
      this.keys = { ...this.keys, [key]: stands };
      this.removals[item] = removal;
      if (key === "admin" && stands?.set !== true) this.askSpend(cx); // Which then runs nothing, and the line goes.
      cx.notify();
    });
  }

  /** Takes the API key called `name` out of the keychain, as `remove` does. When it is the one that is picked, it stays picked, and is missing. */
  removeApiKey(name, cx) {
    const item = keyItem(name);
    if (this.removals[item]?.busy) return; // A click can come before the button is drawn as dimmed.
    this.removals[item] = removing(`API key ${name}`);
    cx.notify();
    cx.spawn(async (cx) => {
      let gone = true;
      let removal;
      try {
        await runKeys("remove", item);
      } catch (error) {
        removal = refused(`API key ${name}`, error.message);
        // It may be there still, or not. When that can't be told, it stays in the list, with why it wasn't removed.
        const names = await runKeys().then((text) => JSON.parse(text).apiKeys).catch(() => null);
        gone = Array.isArray(names) && !names.includes(name);
      }
      this.keyChanges += 1;
      this.removals[item] = removal;
      if (gone) {
        const names = this.keys?.apiKeys;
        if (Array.isArray(names)) this.keys = { ...this.keys, apiKeys: names.filter((one) => one !== name) };
        const { on } = this.apiKey;
        if (on?.name === name) this.apiKey = { ...this.apiKey, on: { ...on, missing: true } }; // Else it would be listed as the one that is on.
      }
      this.askAgain(name, cx);
      cx.notify();
    });
  }

  save(cx) {
    if (this.busy || this.space === undefined || allChosen()) return; // A click can come before the view has followed ALL.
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
    this.teamAsks[id] = this.say;
    cx.notify();
    cx.spawn(async (cx) => {
      let found;
      let problem = null;
      try {
        const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/issues.ts`, "--team", key], { timeout: READ_MS });
        if (code !== 0) throw new Error(reason(code, stderr));
        found = JSON.parse(stdout).team;
        if (found === null) problem = `Linear has no team with the key ${key}.`;
      } catch (error) {
        problem = error.message;
      }
      delete this.teamAsks[id];
      if (problem === null) setTeam(found.key, id);
      if (this.space?.id === id) { // Else the box is another space's by now.
        this.busy = false;
        if (problem !== null) say(problem, true);
        else {
          // Not over what was typed meanwhile.
          const unchanged = this.box.value() === sent;
          if (unchanged) this.box.set_value(found.key);
          say(`This space's team is ${found.name} (${found.key}).`, false, unchanged ? found.key : sent);
        }
      }
      cx.notify();
    });
  }
}

/** The space whose team the view sets, or undefined with none active or with ALL chosen. */
const space = () => (allChosen() ? undefined : spaces().find((space) => space.active));

/** The mode that billing.ts says is on, once it has set `mode`, when there is one. It throws an Error that says why when it couldn't. */
async function runBilling(mode) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/billing.ts`, ...(mode === undefined ? [] : [mode])]);
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return stdout.trim();
}

/** What rent-figures.ts says of the figures of the rent levels, as `{ figures, problem }`, once it has saved one as `change` says, such as `["low", "wait", "3"]`, or put one back, as with `["--reset", "low", "wait"]`, when that isn't empty. `figures` are those that hold but the shards, each as listFigures in src/runner/figures.ts has it, but with no `m` after a time, and `problem` is why the one in `change` wasn't saved or put back, or that it was but the older rent-idle or rent-shards can't be removed, or null. It throws an Error that says why when the figures can't be read. */
async function runFigures(change) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/rent-figures.ts`, ...change]);
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return JSON.parse(stdout);
}

/** Which events notify.ts says the notifier sends, as `{ on, problem }`, once it has switched one as `change` says, such as `["on", "started"]`, when that isn't empty. It throws an Error that says why when it couldn't. */
async function runNotify(change) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/notify.ts`, ...change]);
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return JSON.parse(stdout);
}

/** The account that account.ts says is on, as agentsAccount has it, once it has set that of `folder`, null for claude's own, when it isn't undefined. It throws an Error that says why when it couldn't. */
async function runAccount(folder) {
  const set = folder === undefined ? [] : folder === null ? ["--default"] : ["--folder", folder];
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/account.ts`, ...set]);
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return JSON.parse(stdout);
}

/** The accounts to choose from for hive's agents, of those that usage.js shares: what each is called, the folder that a pick of it sets, and whether it is the one that is on. `on` is as agentsAccount has it. */
function accountChoices(accounts, on) {
  const here = on !== null && on.signIn === null; // One whose folder is missing isn't marked, and its folder isn't set again.
  const choices = accounts.filter(({ folders }) => folders !== undefined).map(({ name, folders }) => {
    const marked = here && folders.includes(on.folder);
    // claude's own sign-in goes first. Else the folder that is on stays, when several are signed in to the account.
    const folder = folders.includes(null) ? null : marked ? on.folder : folders.find((folder) => folder !== on?.folder) ?? folders[0];
    return { name: name ?? UNNAMED, folder, marked };
  });
  // The one that is on can be missing from what was read, such as when its folder is newer.
  if (here && !choices.some(({ marked }) => marked)) choices.push({ name: on.folder ?? UNNAMED, folder: on.folder, marked: true });
  return choices;
}

/** The API key that api-key.ts says is picked, as pickedKey has it, once it has picked the one called `name`, when there is one. It throws an Error that says why when it couldn't. */
async function runApiKey(name) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/api-key.ts`, ...(name === undefined ? [] : ["--name", name])], { timeout: KEYS_MS });
  if (code !== 0) throw new Error(stderr.trim() || `node ended with ${code}`);
  return JSON.parse(stdout);
}

/** The API keys to choose from, by the names that keys.ts found: what each is called, and whether it is the one that is on. `on` is as pickedKey has it. */
function keyChoices(names, on) {
  const here = on !== null && !on.missing; // One that is missing isn't marked.
  const choices = names.map((name) => ({ name, marked: here && name === on.name }));
  // The one that is on can be missing from what was read, such as when it was added since.
  if (here && !names.includes(on.name)) choices.push({ name: on.name, marked: true });
  return choices;
}

/** What keys.ts prints: which keys there are, or nothing once it has done what it was given. It throws an Error that says why when it couldn't. */
async function runKeys(...args) {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/keys.ts`, ...args], { timeout: KEYS_MS });
  if (code !== 0) throw new Error(stderr.split("\n").find((line) => line.includes("Error")) ?? (stderr.trim() || `node ended with ${code}`));
  return stdout;
}

/** What spend.ts prints. It throws an Error that says why when it couldn't run. */
async function runSpend() {
  const { code, stdout, stderr } = await exec("node", [`${appHome()}/mods/hive/spend.ts`], { timeout: SPEND_MS });
  if (code !== 0) throw new Error(reason(code, stderr));
  return stdout;
}

/** What spend.ts said in `text`, as `{ spend }` or `{ problem }`, each with `credit` when it said one, or a problem when that can't be read. */
function readable(text) {
  let answer = null;
  try {
    answer = JSON.parse(text);
  } catch {
    // As below.
  }
  const { spend, problem, credit, key } = answer ?? {};
  const unreadable = { problem: "spend.ts gave an answer that can't be read." };
  const either = (value) => value === null || typeof value === "number";
  if (credit !== undefined && !(either(credit?.dollars) && either(credit?.day))) return unreadable;
  const told = credit === undefined ? {} : { credit: { dollars: credit.dollars, day: credit.day } };
  if (typeof problem === "string") return { problem, ...told };
  if (key !== undefined && typeof key !== "string") return unreadable;
  const whose = key === undefined ? {} : { key };
  if (spend === null || (typeof spend?.cents === "number" && (spend.refreshedAt === null || typeof spend.refreshedAt === "string") && (spend.used === undefined || typeof spend.used === "number"))) return { spend, ...whose, ...told };
  return unreadable;
}

/** What the view calls `key` in a removal, such as Linear key. */
const calledOf = (key) => KEYS[key].called ?? `${KEYS[key].name} key`;

/** The chat that keys.ts says is paired, or null, or undefined when it can't say. */
async function readPaired() {
  try {
    const { paired } = JSON.parse(await runKeys("--paired"));
    return typeof paired === "string" || paired === null ? paired : undefined;
  } catch {
    return undefined;
  }
}

/** A removal of `key`, such as `Linear key`, that goes on, and one that failed. Functions, so that STATES can use them. */
function removing(key) {
  return { busy: true, say: { text: `Removing the ${key}…`, bad: false } };
}

function refused(key, why) {
  return { busy: false, say: { text: `hive can't remove the ${key} from the macOS keychain: ${why}`, bad: true } };
}

/** Why a script failed, by its line of stderr that starts with `Error: `. */
const reason = (code, stderr) => stderr.split("\n").find((line) => line.includes("Error: "))?.split("Error: ")[1] ?? `node ended with ${code}`;

/** A box for a key, which hides what is in it. */
function keyBox(placeholder = "Paste a key to set or replace it") {
  const box = InputState.new({ placeholder });
  box.set_masked(true);
  return box;
}

/** Has keys.ts save `text` as `key`, linear, admin, or anthropic and then under `name`, which it gets through a file. It throws an Error that says why when that isn't kept, with none of `text` in it, and the file is then gone too. */
async function handOver(key, text, name) {
  const script = `${appHome()}/mods/hive/keys.ts`;
  const which = name === undefined ? [key] : [key, name];
  const ready = await exec("node", [script, "--ready", ...which]);
  if (ready.code !== 0) throw new Error(reason(ready.code, ready.stderr));
  const file = ready.stdout.trim();
  try {
    await writeTextFile(file, text, null).catch(() => {
      // What Herdr says isn't passed on, since it could quote the key.
      throw new Error(`hive couldn't write the key to the file ${file}, which its script reads it from.`);
    });
    const { code, stderr } = await exec("node", [script, "--save", ...which], { timeout: SAVE_MS });
    if (code !== 0) throw new Error(reason(code, stderr));
  } catch (error) {
    await exec("rm", ["-f", file]).catch(() => {}); // The script deletes it, but may not have started. If this fails too, it goes when the keys are next read.
    throw error;
  }
}

/** How every key stands when the same is wrong with each. A function, so that STATES can use it. */
function unknown(problem) {
  return { linear: { problem }, admin: { problem }, apiKeys: { problem }, telegram: { problem } };
}

/** What is said of the API spend this month, as `spend` is in Settings, or null for no line. That is the spend of the API key that hive's agents are billed to when spend.ts names one, and else the organization's. */
function spendLine(spend) {
  if (spend === null) return null;
  if (spend.reading) return { text: "Reading the API spend this month…", bad: false };
  if (spend.problem !== undefined) return { text: `hive can't show the API spend this month: ${spend.problem}`, bad: true };
  const { cents, refreshedAt, used } = spend.spend;
  const at = refreshedAt === null ? NaN : Date.parse(refreshedAt);
  const hours = Math.floor((Date.now() - at) / 3_600_000);
  const age = Number.isNaN(at) ? "" : `, as of ${hours < 1 ? "under 1h" : `${hours}h`} ago`;
  if (spend.key !== undefined) {
    // The credit is the organization's, so it only says where the period starts.
    const since = spend.credit?.dollars != null && spend.credit?.day != null ? "since the credit day" : "this month";
    return { text: `API spend of ${spend.key} ${since}: about ${money(cents)}${age}`, bad: false };
  }
  const credit = spend.credit?.dollars ?? null;
  if (used === undefined || credit === null) return { text: `API spend this month: about ${money(cents)}${age}`, bad: false };
  const whole = money(Math.round(credit * 100), true);
  // Included credits go before purchased ones, so what is over the credit is from those.
  if (cents > used) return { text: `API credit: ${whole} of ${whole} used${age}. The rest is from purchased credits.`, bad: false };
  return { text: `API credit: about ${money(used)} of ${whole} used${age}`, bad: false };
}

/** `cents` as dollars, such as $1,234.56, and with `short`, as $200 when it is whole dollars. */
function money(cents, short = false) {
  const [whole, part] = (cents / 100).toFixed(2).split(".");
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${short && part === "00" ? "" : `.${part}`}`;
}

/** The three columns of tiles. Each has GAP at its right, so that they are as wide as the layout's first column, Space, which has it too. `height` is how high they are, Infinity before that is known. Linear and Rented machines are as high as they need, but each at most half of that. */
function page(t, height, box, keyBoxes, keyName, creditBoxes, figureBoxes, { space, all = false, say, busy, saves = { busy: false }, billing, account = { on: { folder: null, signIn: null }, busy: false, say: null }, apiKey = { on: { name: "default", missing: false }, busy: false, say: null }, keys, removals = {}, bar ={ on: false, off: [], size: "thin" }, usage = null, picked = null, spend = null, credits = { busy: false }, notifier = { busy: false, say: null }, switches = UNREAD_SWITCHES, figures = UNREAD_FIGURES, running, presses = { starts: {}, stops: {} }, now = 0 }, { save, saveKey, bill, workOn, payWith, remove, removeApiKey, switchBar, sizeBar, switchWidget, pickAccount, setCredit, notify, toggle, resetFigure }) {
  const spent = keys?.admin?.set === true ? spendLine(spend) : null;
  // With one account, there is nothing to pick.
  const on = usage !== null && usage.length > 1 ? shown(usage, picked) : undefined;
  /** The box to save a key with, what is said above it and of its last save, and what goes on lines of its own before it. */
  const savePart = (key, ...before) => [
    div().text_color(t.muted).child(KEYS[key].about),
    ...before,
    entry(t, keyBoxes[key], KEYS[key].box, `${KEYS[key].box}-save`, "Save", saves.busy, (cx) => saveKey(key, cx)),
    ...(saves[key] ? [said(t, saves[key])] : []),
  ];
  /** All there is of a key, linear or admin: its box, what is said of its last save, and how it stands. */
  const keyPart = (key) => [
    div().pt(4).text_color(t.foreground).child(`${KEYS[key].name} key`),
    ...savePart(key),
    ...keyLines(t, key, keys, removals, remove),
  ];
  /** The box of the credit or of its day, with what is said above it, and of its last set. Only with an Admin key. */
  const creditPart = (name) => [
    div().pt(4).text_color(t.foreground).child(CREDITS[name].name),
    div().text_color(t.muted).child(CREDITS[name].about),
    entry(t, creditBoxes[name], CREDITS[name].box, `${CREDITS[name].box}-set`, "Set", credits.busy, (cx) => setCredit(name, cx)),
    ...(credits[name] ? [said(t, credits[name])] : []),
  ];
  /** What fills its tile under the title. */
  const rest = (name) => sectionBody(name).flex_1().min_h(0);
  /** The same for a tile that is as high as it needs, but at most half its column. */
  const atMostHalf = (name) => sectionBody(name).when(Number.isFinite(height), (el) => el.max_h(Math.max(0, Math.floor(height / 2) - AROUND)));
  const linear = atMostHalf("linear")
      .child(div().text_color(t.foreground).child("Linear team"))
      .child(div().text_color(t.muted).child(all ? CHOOSE_SPACE
        : space === null ? "Open a space to set its Linear team."
        : `The key of the team whose open issues the Issues tab lists for the space ${space}. Leave it empty for none.`))
      .when(space !== null && !all, (el) => el.child(entry(t, box, "settings-team", "settings-set", "Set", busy, save)))
      .when(say !== null && !all, (el) => el.child(said(t, say)))
      .children(keyPart("linear"))
      .when(keys?.environment === true, (el) => el.child(said(t, { text: "LINEAR_API_KEY is set in the environment that Herdr runs programs with, and goes before the keychain's key.", bad: false })));
  const claude = rest("claude")
      .child(div().text_color(t.foreground).child("Billing"))
      .child(div().text_color(t.muted).child("What hive's agents are billed to: your Claude subscription, or the Anthropic API key in your keychain. It covers the agents of cards and routines on this computer, from their next step on. A chat never gets the key: one that starts in API mode runs on the account that claude is signed in to."))
      .child(h_flex().flex_none().flex_wrap().gap(8).items_center().children(Object.entries(MODES).map(([mode, label]) => choice(t, `settings-billing-${mode}`, label, mode === billing.mode, billing.busy, (cx) => bill(mode, cx)))))
      .when(billing.say !== null, (el) => el.child(said(t, billing.say)))
      .child(div().pt(4).text_color(t.foreground).child("Agents' account"))
      .child(div().text_color(t.muted).child("The Claude account that hive's agents work on when Billing is Subscription, from the next one that starts. It doesn't change what claude itself is signed in to, or which account the Usage section shows."))
      .child(usage === null
        ? said(t, { text: "Reading your Claude accounts…", bad: false })
        : v_flex().flex_none().gap(6).items_start().children(accountChoices(usage, account.on).map((one, i) =>
          choice(t, `settings-account-${i}`, one.name, one.marked, account.busy, (cx) => workOn(one, cx)).max_w_full().truncate().tooltip(one.name))))
      .when(account.say !== null, (el) => el.child(said(t, account.say)))
      .when((account.on?.signIn ?? null) !== null, (el) => el.child(said(t, { text: missing(account.on), bad: true })))
      .child(div().pt(4).text_color(t.foreground).child("API keys"))
      .child(div().text_color(t.muted).child("The Anthropic API key in your keychain that hive's agents are billed to when Billing is API, from the next one that starts. Only the names of the keys show here."))
      .child(apiKeysPart(t, keys?.apiKeys, apiKey, removals, payWith, removeApiKey))
      .when(apiKey.say !== null, (el) => el.child(said(t, apiKey.say)))
      .when(apiKey.on?.missing === true, (el) => el.child(said(t, { text: missingKey(apiKey.on.name), bad: true })))
      .children(savePart("anthropic", field(t, keyName, `${KEYS.anthropic.box}-name`).flex_none().w_full())) // On a line of its own, since both boxes and Save don't fit on one.
      .child(div().pt(4).text_color(t.foreground).child("Usage"))
      .child(div().text_color(t.muted).child("How much of each Claude account's limits is used, as the Usage section last read it. With more than one, a click on an account has that section show it, and changes nothing for hive's agents."))
      .children(usage === null
        ? [said(t, { text: "Reading the usage of your Claude accounts…", bad: false })]
        : usage.map((account, i) => usageRow(t, account, i, on, pickAccount)))
      .children(keyPart("admin"))
      .when(spent !== null, (el) => el.child(said(t, spent)))
      .when(keys?.admin?.set === true, (el) => el.children([...creditPart("credit"), ...creditPart("day")]));
  const notifications = rest("notifications")
      .child(div().text_color(t.muted).child("The events that hive notifier sends to the chat paired with the bot. ~/.hive/notify keeps them, and the notifier follows a change from its next event, with no restart. A message's buttons work whatever is switched off."))
      .child(h_flex().flex_none().flex_wrap().gap(8).items_center().children(Object.entries(EVENTS).map(([event, label]) => choice(t, `settings-notify-${event}`, label, switches.on.includes(event), switches.busy, (cx) => toggle(event, cx)))))
      .when(switches.say !== null, (el) => el.child(said(t, switches.say)))
      .child(div().pt(4).text_color(t.foreground).child("Telegram bot"))
      .children(savePart("telegram"))
      .children(telegramLines(t, keys, removals, notifier, remove, notify))
      .children(notifierStatus(t, notifierLine(running, presses, now)));
  const rented = atMostHalf("rented")
      .child(rentTable(t, figures, figureBoxes, resetFigure));
  const column = () => v_flex().flex_1().min_w(0).h_full().pr(GAP).gap(GAP);
  return h_flex().id("settings-columns").size_full().items_start().bg(t.chrome)
    .child(column()
      .child(section(t, looseFrame(t, "settings-linear-tile").flex_none().w_full(), "Linear", linear))
      .child(section(t, looseFrame(t, "settings-bar-tile").flex_1().min_h(0).w_full(), "Bottom bar", rest("bar").children(barPart(t, bar, switchBar, sizeBar, switchWidget)))))
    .child(column().child(section(t, frame(t, "settings-claude-tile"), "Claude", claude)))
    .child(column()
      .child(section(t, looseFrame(t, "settings-notifications-tile").flex_1().min_h(0).w_full(), "Notifications", notifications))
      .child(section(t, looseFrame(t, "settings-rented-tile").flex_none().w_full(), "Rented machines", rented)));
}

/** A section in its tile `box`: its name as the title, and under it `body`, which scrolls when what it holds is higher than it. */
const section = (t, box, title, body) => box.gap(APART)
  .child(div().flex_none().h(TITLE).font_semibold().text_size(13).text_color(t.foreground).child(title))
  .child(body);

/** What is under the title of the section `name`. Whoever draws it says how high it is. */
const sectionBody = (name) => v_flex().id(`settings-${name}-body`).w_full().gap(8).overflow_y_scrollbar();

/** The least room that the words of the bar's Size have. Where the two sizes don't fit beside that, they go under the words. With no least width, the words would be squeezed to a sliver before that. */
const SIZE_WORDS = 120;

/** What the Bottom bar section holds:the choice of the bar's size, in a box, then the switch of the bar, and below it one for each of its widgets, with what it shows, in another, as the design has them, and under that how many of the widgets show. `bar` has whether the bar is on, the names of the widgets switched off, and its size. The size and the widgets' switches are dimmed while the bar is off. */
function barPart(t, bar, switchBar, sizeBar, switchWidget) {
  const names = Object.keys(WIDGETS);
  const shown = names.filter((name) => !bar.off.includes(name)).length;
  const line = (id, name, says, on, dimmed, click, first) => h_flex().flex_none().min_h(60).gap(14).items_center()
    .when(!first, (el) => el.border_t(1).border_color(t.border))
    .child(v_flex().flex_1().min_w(0)
      .child(div().font_semibold().text_color(t.foreground).child(name))
      .when(says !== null, (el) => el.child(div().text_size(12).text_color(t.muted).child(says))))
    .child(toggle(t, id, on, dimmed, click));
  return [
    div().text_color(t.muted).child("A bar along the bottom of the window, on this computer, in every space. It changes at once."),
    h_flex().flex_none().flex_wrap().gap(16).px(16).py(14).items_center().rounded(12).bg(t.chrome).border_1().border_color(t.border)
      .child(v_flex().flex_1().min_w(SIZE_WORDS)
        .child(div().font_semibold().text_color(t.foreground).child("Size"))
        .child(div().text_size(12).text_color(t.muted).child("Thin has room for one line. Regular has room for two, and for charts.")))
      .child(h_flex().id("settings-bar-size").max_w_full().p(3).rounded(10).bg(t.background).border_1().border_color(t.border).opacity(bar.on ? 1 : 0.5)
        .children(Object.entries(SIZES).map(([size, { name }]) => sizeChoice(t, `settings-bar-${size}`, name, size === (bar.size ?? "thin"), (cx) => sizeBar(size, cx))))),
    v_flex().flex_none().px(16).py(4).rounded(12).bg(t.chrome).border_1().border_color(t.border)
      .child(line("settings-bar", "Show the bar", null, bar.on, false, switchBar, true))
      .children(names.map((name) => line(`settings-bar-${name}`, WIDGETS[name].name, WIDGETS[name].says, !bar.off.includes(name), !bar.on, (cx) => switchWidget(name, cx), false))),
    div().text_size(12).text_color(t.dim).child(`${shown} of ${names.length} widgets show`),
  ];
}

/** One of the bar's sizes, as the design has them: lit when it is the one chosen, and else plain. It is as wide as the design has it, or narrower where both don't fit, as in a column of a laptop's window. The group that holds them is dimmed while a click can't change it. */
function sizeChoice(t, id, label, on, pick) {
  const box = h_flex().id(id).w(96).min_w(0).h(38).px(8).justify_center().items_center().rounded(8).font_semibold().cursor_pointer()
    .on_click((_event, cx) => pick(cx)).child(label);
  if (on) return box.bg(t.accent).text_color(t.accent_foreground);
  return box.text_color(t.muted).hover((s) => s.text_color(t.foreground));
}

/** A switch, as the design has them: a track, filled while it is on, with its knob at the right then, and at the left else. It is dimmed when a click on it can't change it now. */
function toggle(t, id, on, dimmed, click) {
  return h_flex().id(id).flex_none().w(48).h(28).p(3).rounded(14).items_center().bg(on ? t.accent : "#3a3226")
    .when(on, (el) => el.justify_end())
    .cursor_pointer().opacity(dimmed ? 0.5 : 1)
    .on_click((_event, cx) => click(cx))
    .child(div().flex_none().w(22).h(22).rounded(11).bg(on ? t.accent_foreground : t.muted));
}

/** Whether the notifier runs, in the words and the colour that notifierLine gives, with how to start it while it is off. It has no button of its own. */
function notifierStatus(t, { color, words, button, can, below, fault }) {
  return [
    h_flex().flex_none().gap(8).items_center().pt(4)
      .child(div().id("settings-notifier-status").flex_none().size(8).rounded_full().bg(t[color]))
      .child(div().flex_none().text_color(t.foreground).child("Notifier"))
      .child(div().flex_1().min_w(0).text_color(t.dim).child(words)),
    ...(below === null ? [] : [said(t, { text: below, bad: fault })]),
    ...(button === "Start" && can ? [said(t, { text: "Start it with hive notifier in a terminal", bad: false })] : []),
  ];
}

/** How the bot's token stands, with a Remove token button when it is set, what is said of its removal, which chat is paired, the buttons that run `hive notifier`, and what the last of them said. `keys` is what keys.ts said, or null before that, and `removals` and `notifier` are as in Settings. */
function telegramLines(t, keys, removals, notifier, remove, notify) {
  const token = keys?.telegram;
  const line = said(t, tokenStanding(token));
  const removal = removals[KEYS.telegram.item];
  const can = !notifier.busy && Array.isArray(keys?.hive);
  const paired = keys?.paired;
  return [
    token?.set ? h_flex().flex_none().gap(8).items_center().child(line.flex_1().min_w(0)).child(button(t, "settings-remove-telegram", "Remove token", removal?.busy, (cx) => remove("telegram", cx))) : line,
    ...(removal === undefined ? [] : [said(t, removal.say)]),
    ...(paired === undefined ? [] : [said(t, { text: paired === null ? "No chat is paired with the bot." : `The chat ${paired} is paired with the bot.`, bad: false })]),
    h_flex().flex_none().flex_wrap().gap(8).items_center().children(Object.entries(NOTIFIER_BUTTONS).map(([command, label]) => button(t, `settings-notifier-${command}`, label, !can, (cx) => notify(command, cx)))),
    ...(notifier.say === null ? [] : [said(t, notifier.say)]),
  ];
}

/** What is said of the bot's token. `token` is how keys.ts says that it stands, or undefined before that. */
function tokenStanding(token) {
  if (token === undefined) return { text: "Looking for the bot's token in the keychain…", bad: false };
  if (token.problem !== undefined) return { text: `hive can't tell whether the keychain has the bot's token: ${token.problem}`, bad: true };
  return { text: token.set ? "The bot's token is set, in the keychain item hive-telegram." : "No bot's token is set yet.", bad: false };
}

/** An account in the Usage part: its name, when it has one, and its figures, or why it has none. `on` is the account that the head row shows, which is marked as a choice that is on, or undefined when there is nothing to pick. One with a name can then be picked, with a click. */
function usageRow(t, account, i, on, pickAccount) {
  const { name = null, limits = null, problem = null } = account;
  const note = noteOf({ limits, problem });
  const figures = [row(t, "Weekly", limits?.weekly)];
  const marked = on !== undefined && account === on;
  return v_flex().id(`settings-usage-${i}`).flex_none().gap(2).pl(8).py(2).border_l(2).border_color(marked ? t.foreground : t.border)
    .when(marked, (el) => el.bg(t.selected))
    .when(on !== undefined && name !== null && !marked, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
    .when(on !== undefined && name !== null, (el) => el.on_click((_event, cx) => pickAccount(name, cx)))
    .when(name !== null, (el) => el.child(div().id(`settings-usage-name-${i}`).truncate().text_color(t.foreground).tooltip(name).child(name)))
    .child(note === null
      ? h_flex().flex_none().gap(16).children(figures.map(({ name, figure, ink, resets }) => h_flex().flex_none().gap(6)
        .child(div().text_color(t.muted).child(name))
        .child(div().font_semibold().text_color(ink).child(figure))
        .when(resets !== "", (el) => el.child(div().text_color(t.muted).child(resets)))))
      : div().text_color(problem === null ? t.dim : t.ansi1).child(note));
}

/** The choices of API key, each in a line with its Remove button, and what is said of its removal below that, or what is said in their place. `names` is what keys.ts said of them, undefined before that, and `apiKey` and `removals` are as in Settings. */
function apiKeysPart(t, names, apiKey, removals, payWith, removeApiKey) {
  if (names === undefined) return said(t, { text: "Looking for your API keys…", bad: false });
  if (!Array.isArray(names)) return said(t, { text: `hive can't list your API keys: ${names.problem}`, bad: true });
  const choices = keyChoices(names, apiKey.on);
  if (choices.length === 0) return said(t, { text: "There is no API key yet. Add one below.", bad: false });
  return v_flex().flex_none().gap(6).children(choices.flatMap(({ name, marked }, i) => {
    const item = keyItem(name);
    const removal = removals[item];
    return [
      h_flex().flex_none().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0)
          .child(choice(t, `settings-api-key-${i}`, name, marked, apiKey.busy, (cx) => payWith(name, cx)).max_w_full().truncate().tooltip(`${name}, in the keychain item ${item}`)))
        .child(removeButton(t, `settings-remove-api-key-${i}`, removal, (cx) => removeApiKey(name, cx))),
      ...(removal === undefined ? [] : [said(t, removal.say)]),
    ];
  }));
}

const said = (t, { text, bad }) => div().text_color(bad ? t.ansi1 : t.muted).child(text);

/** A box to type in. Whoever draws it says how wide it is. */
const field = (t, box, id) => h_flex().id(id).h(26).pr(3).items_center().rounded(6).border_1().border_color(t.border)
  .child(Input.new(box).flex_1().min_w(0).h(24).px(8).text_size(12).text_color(t.foreground));

/** A box to type in, and the button that saves what is in it. */
const entry = (t, box, id, button, label, busy, save) => h_flex().flex_none().gap(8).items_center()
  .child(field(t, box, id).flex_1().min_w(0))
  .child(div().id(button).flex_none().px(12).py(4).rounded(6).bg(t.foreground).text_color(t.background).font_semibold().cursor_pointer().opacity(busy ? 0.5 : 1)
    .on_click((_event, cx) => save(cx)).child(label));

/** The button that removes a key, dimmed while that goes on. `removal` is as in Settings. */
const removeButton = (t, id, removal, remove) => button(t, id, "Remove", removal?.busy, remove);

/** A button with a border, dimmed when it can't be pressed now. */
const button = (t, id, label, dimmed, click) => div().id(id).flex_none().px(12).py(4).rounded(6).border_1().border_color(t.border).text_color(t.foreground).cursor_pointer().opacity(dimmed ? 0.5 : 1)
  .hover((s) => s.bg(t.hover)).on_click((_event, cx) => click(cx)).child(label);

/** How a key stands, with a Remove button when it is set, and what is said of its removal. */
function keyLines(t, key, keys, removals, remove) {
  const line = said(t, standing(KEYS[key].name, keys?.[key]));
  const removal = removals[KEYS[key].item];
  return [
    keys?.[key]?.set ? h_flex().flex_none().gap(8).items_center().child(line.flex_1().min_w(0)).child(removeButton(t, `settings-remove-${key}`, removal, (cx) => remove(key, cx))) : line,
    ...(removal === undefined ? [] : [said(t, removal.say)]),
  ];
}

/** What is said of the key of `name`. `key` is how keys.ts says that it stands, or undefined before that. */
function standing(name, key) {
  if (key === undefined) return { text: `Looking for the ${name} key in the macOS keychain…`, bad: false };
  if (key.problem !== undefined) return { text: `hive can't tell whether the ${name} key is in the macOS keychain: ${key.problem}`, bad: true };
  return { text: key.set ? `The ${name} key is set in the macOS keychain.` : `No ${name} key is set in the macOS keychain.`, bad: false };
}

/** One of a section's choices, such as a way to bill. The one that is on is filled. */
function choice(t, id, label, on, busy, pick) {
  const box = div().id(id).flex_none().px(12).py(4).rounded(6).border_1().cursor_pointer().opacity(busy ? 0.5 : 1)
    .on_click((_event, cx) => pick(cx)).child(label);
  if (on) return box.bg(t.selected).border_color(t.foreground).text_color(t.foreground).font_semibold();
  return box.border_color(t.border).text_color(t.muted).hover((s) => s.bg(t.hover));
}

// What the tests of approve_card and start_card share: a hive remote and a fake
// Telegram that begin with nothing asked, the requests that wait, the message of one
// with its two buttons, and why nobody could confirm one.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import type { TestContext } from "node:test";
import { save } from "../../src/files.ts";
import { until } from "../dispatching.ts";
import { inSpace, modeOf } from "../fake-claude.ts";
import type { FakeTelegram } from "../fake-telegram.ts";
import { PAIRED, buttonsOf, fresh, kept, notifierFile, sentOf, textOf } from "../notify/notifier-shared.ts";
import { aRepo, acting, actsIn, approveCard, change, handedOff, newCard, remoteFileIn, standsOf, startRemote } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

/** How long a request waits, in milliseconds. */
export const QUARTER = 15 * 60 * 1000;

/** What hive remote keeps for the notifier, each file by its name. */
export const requests = () => (existsSync(remoteFileIn(homedir(), "approvals")) ? readdirSync(remoteFileIn(homedir(), "approvals")).filter((name) => name.endsWith(".json")) : []);
export const requestFile = (id: string) => remoteFileIn(homedir(), `approvals/${id}.json`);
/** Has the request have been asked so long ago that it has lapsed. */
export const lapse = (id: string) => save(requestFile(id), JSON.stringify({ ...JSON.parse(readFileSync(requestFile(id), "utf8")), lapses: new Date(Date.now() - 1000).toISOString() }));

export const GROUP = -500;

/** A repo in the space acme, as `begin` makes them. */
export interface InAcme {
  checkout: string;
  /** The name of the repo's link in the space. */
  link: string;
  /** The space's folder. */
  space: string;
}

/** A hive remote in a home folder where nothing was asked before, a repo in the space acme, which `acme` says more of, and a fake Telegram, with a chat paired unless `paired` is false. Every event is switched off. `before` is called before hive remote starts. */
export async function begin(t: TestContext, { paired = true, group = false, acme = {}, before = () => {} }: { paired?: boolean; group?: boolean; acme?: { file?: string; factories?: string[] }; before?: (made: InAcme) => void } = {}) {
  const clear = () => ["approvals", "acts.jsonl"].forEach((name) => rmSync(remoteFileIn(homedir(), name), { recursive: true, force: true }));
  clear();
  t.after(clear);
  const { checkout, link } = aRepo(t);
  const space = inSpace(t, checkout, { name: "acme", ...acme });
  const { telegram, saved } = fresh(t, { paired, notify: "", ...(group && { pairing: { chat: GROUP, user: PAIRED } }) });
  before({ checkout, link, space });
  return { checkout, link, space, telegram, saved, remote: await startRemote(t) };
}

/** A card that waits at the gate after its plan, and what the plan says. Gives back its worktree. */
export function gatedCard(checkout: string, name: string, { text = name, plan = "The plan." } = {}): string {
  const folder = newCard(checkout, name, text);
  change(folder, { handoffs: [handedOff("plan", plan, "build")], labels: ["Flow/approve-plan"] });
  return folder;
}

/** The lines of the record, without their times, once each time is seen to be in UTC. */
export const lines = () =>
  actsIn(homedir()).map(({ time, ...line }) => {
    assert.equal(new Date(time).toISOString(), time);
    return line;
  });

/** Asks to approve the card, and gives the id of the request, once it is seen to be asked. */
export async function ask(remote: Remote, card: string): Promise<string> {
  const given = { card, stands: await standsOf(remote, card) };
  assert.deepEqual(await approveCard(acting(remote), given), { isError: false, text: "Asked. The approval waits for you to confirm it in Telegram, for 15 minutes.", found: null });
  return askedFor({ tool: "approve_card", card, given });
}

/** The id of the request that the last line of the record is of, once that is seen to say `what` was asked, and the request to be one that only the user can read. */
export function askedFor(what: { tool: string; card: string; given: object }): string {
  const { request, ...line } = lines().at(-1);
  assert.deepEqual(line, { ...what, did: "asked" });
  assert.equal(modeOf(requestFile(request)), 0o600);
  return request;
}

/** The message with that number, once it was sent and the notifier has kept it. */
export async function message(telegram: FakeTelegram, number = 1) {
  await until("the message is sent", () => sentOf(telegram).length >= number);
  await kept(number);
  const sent = sentOf(telegram)[number - 1]!;
  const data = (name: string) => buttonsOf(sent).find(({ text }) => text === name)?.callback_data ?? assert.fail(`no ${name}`);
  const edits = () => editsOf(telegram).filter(({ body }) => body.chat_id === sent.body.chat_id && body.message_id === number);
  return {
    sent,
    text: textOf(sent),
    tap: (name: string, sender?: number) => telegram.press(sent.body.chat_id as number, number, data(name), sender),
    /** The last edit of this very message, once there are that many. */
    edited: async (count = 1) => {
      await until("the message is edited", () => edits().length >= count);
      return edits().at(-1)!;
    },
    /** Waits until this very message says that under its text. */
    says: (outcome: string) => until(`the message says ${outcome}`, () => edits().length > 0 && textOf(edits().at(-1)!) === `${textOf(sent)}\n\n${outcome}`),
  };
}

export const editsOf = (telegram: FakeTelegram) => telegram.asked().filter(({ method }) => method === "editMessageText");

/** When the first message was sent, in milliseconds since 1970. */
export const sentAt = (telegram: FakeTelegram): number => telegram.times()[telegram.tried().findIndex(({ method }) => method === "sendMessage")]!;

/** Waits until what a process has printed, which comes through a pipe, has that. */
export const prints = ({ said }: { said: () => string }, what: RegExp) => until(`it prints ${what}`, () => what.test(said()));

/** Has each message that the notifier keeps have `more` too, as it was when the notifier was killed. */
export function noteSent(more: object): void {
  const all = JSON.parse(readFileSync(notifierFile("sent"), "utf8"));
  save(notifierFile("sent"), JSON.stringify({ ...all, sent: all.sent.map((one: object) => ({ ...one, ...more })) }));
}

const NO_PERSON = "Not asked: hive doesn't know who paired its Telegram chat, so nobody can confirm it there. Pair the chat again with hive notifier unpair and hive notifier pair.";

/** Each row is why nobody could confirm a request, what makes it so in the notifier's files, whether the notifier runs, and what a tool says that is to `does`, such as "approve the card". */
export const NOBODY: [why: string, make: () => void, runs: boolean, says: (does: string) => string][] = [
  ["no chat is paired", () => rmSync(notifierFile("chat")), true, () => "Not asked: no Telegram chat is paired with hive."],
  ["the notifier doesn't run", () => {}, false, () => "Not asked: hive's notifier doesn't run."],
  ["a group is paired, and hive doesn't know by whom", () => writeFileSync(notifierFile("chat"), `${GROUP}\n`), true, () => NO_PERSON],
  ["who paired the chat can't be read", () => mkdirSync(notifierFile("user")), true, () => NO_PERSON],
  ["who paired the chat is empty", () => writeFileSync(notifierFile("user"), ""), true, () => NO_PERSON],
  ["hive can't read which chat is paired", () => (rmSync(notifierFile("chat")), mkdirSync(notifierFile("chat"))), true, (does) => `hive couldn't ask to ${does}. What hive remote prints says why.`],
];

// Starts hive: notifier
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { USAGE } from "../../src/cli/usage.ts";
import { PAIRED, TEST_MESSAGE } from "../../src/notify/run.ts";
import { CLI, LIMIT, otherComputer, test, until } from "../dispatching.ts";
import { allIn, fakeKeychain } from "../fake-claude.ts";
import { TOKEN, fakeTelegram } from "../fake-telegram.ts";
import type { Fails, FakeTelegram, Sender } from "../fake-telegram.ts";
import { heard } from "../heard.ts";

/** A computer of its own, with no token but what the fake gives, and the fake. */
function computer(t: TestContext, options: Parameters<typeof fakeTelegram>[1] = {}) {
  const { home, env } = otherComputer(t);
  const telegram = fakeTelegram(t, options);
  const all = { ...env, HIVE_TELEGRAM_TOKEN: undefined, NODE_OPTIONS: undefined, ...telegram.env };
  const hive = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env: all, encoding: "utf8", timeout: LIMIT });
  const file = (name: string) => path.join(home, ".hive/notifier", name);
  const saved = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), "utf8").trim() : null);
  return { home, env: all, telegram, hive, saved, file };
}

/** Starts hive notifier, and waits until it reads the updates. */
async function startNotifier(t: TestContext, { home, env }: { home: string; env: NodeJS.ProcessEnv }) {
  const running = spawn(process.execPath, [CLI, "notifier"], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
  const { said, has } = heard("hive notifier", running);
  const ended = once(running, "close").then(([code]) => code as number | null);
  t.after(() => void running.kill("SIGKILL"));
  await has("Ctrl-C", 30);
  assert.equal(running.exitCode, null, said());
  return { running, said, stop: async () => (running.kill("SIGTERM"), await ended) };
}

test("a second hive notifier on the same computer refuses, and the first goes on until it is stopped", async (t) => {
  const mac = computer(t);
  const first = await startNotifier(t, mac);
  assert.match(first.said(), /^Reading what is sent to the bot @hive_test_bot\. /);
  const second = mac.hive("notifier");
  assert.deepEqual([second.status, second.stdout, second.stderr], [1, "", "A notifier is running already on this computer, and only one can read the bot's updates. To run it here instead, stop that one first.\n"]);
  assert.equal(first.running.exitCode, null);
  assert.equal(await first.stop(), 130);
  assert.ok(!existsSync(mac.file("lock")));
});

const SAVE = 'security add-generic-password -U -s hive-telegram -a "$USER" -w';

for (const args of [[], ["pair"], ["unpair"], ["test"], ["threads", "on"]]) {
  test(`${["hive notifier", ...args].join(" ")} with no token in its variable or the keychain says how to save one`, async (t) => {
    const mac = computer(t, { token: null });
    const { status, stdout, stderr } = mac.hive("notifier", ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.ok(stderr.startsWith("HIVE_TELEGRAM_TOKEN isn't set, and hive found no token in the macOS keychain either, in an item called hive-telegram."), stderr);
    assert.ok(stderr.endsWith(`\n  ${SAVE}\n`), stderr);
    assert.deepEqual(mac.telegram.asked(), []);
    assert.equal(mac.saved("code"), null);
  });
}

test("with no token in its variable, hive notifier test takes the one in the keychain item hive-telegram", async (t) => {
  const asked = fakeKeychain(t, { "hive-telegram": "987:from-the-keychain" });
  const mac = computer(t, { token: null });
  mkdirSync(path.dirname(mac.file("chat")), { recursive: true });
  writeFileSync(mac.file("chat"), "111\n");
  const { status, stderr } = mac.hive("notifier", "test");
  assert.deepEqual([status, stderr], [0, ""]);
  assert.deepEqual(asked(), ["find-generic-password -s hive-telegram -w"]);
  assert.deepEqual(mac.telegram.asked().map(({ token, method }) => [token, method]), [["987:from-the-keychain", "sendMessage"]]);
});

const [A, B] = [111, 222];
/** A group, whose ids Telegram makes negative. */
const GROUP = -1001234567890;

/** One thing that is done while the notifier runs: hive notifier pair, which is to refuse with `refused`, hive notifier unpair, or a chat that sends the bot what `text` gives of the codes made so far, sent by `sender`, which is the chat's own id when it is left out. */
type Step = ["pair"] | ["pair refused"] | ["unpair"] | ["send", number, (codes: string[]) => string, Sender?];
const last = (codes: string[]) => codes.at(-1)!;
const paired = (chat: number) => `Paired with chat ${chat}.`;
const ignored = (chat: number) => `Ignored an update from chat ${chat}, which isn't paired.`;
const anonymous = (chat: number) => `Ignored the code from chat ${chat}, since it was sent as a chat, as an anonymous admin's is, and not by one person. Send it as yourself.`;

/** What Telegram is asked for the bot's menu: that `chat` alone has it, and that it has it no more. */
type Menu = [method: string, body: object];
const scope = (chat: number) => ({ type: "chat", chat_id: chat });
const menuIn = (chat: number): Menu => ["setMyCommands", { commands: [{ command: "new", description: "Start a chat with Claude" }, { command: "end", description: "End this chat" }, { command: "brief", description: "How your cards stand" }], scope: scope(chat) }];
const noMenuIn = (chat: number): Menu => ["deleteMyCommands", { scope: scope(chat) }];
const menusOf = (telegram: FakeTelegram): Menu[] => telegram.asked().filter(({ method }) => method.endsWith("MyCommands")).map(({ method, body }) => [method, body]);

/** Each row is what is done, the chat that is paired then and the user who paired it, the messages that the bot sent, the notifier's lines about chats, and what Telegram was asked for the bot's menu. */
const PAIRINGS: [what: string, steps: Step[], chat: number | null, user: number | null, sent: [number, string][], lines: string[], menus: Menu[]][] = [
  ["the right code pairs its chat", [["pair"], ["send", A, last]], A, A, [[A, PAIRED]], [paired(A)], [menuIn(A)]],
  ["/start with the code pairs its chat", [["pair"], ["send", A, (codes) => `/start ${last(codes)}`]], A, A, [[A, PAIRED]], [paired(A)], [menuIn(A)]],
  ["a wrong code pairs nothing and gets no answer", [["pair"], ["send", A, () => "WRONGCOD"]], null, null, [], [ignored(A)], []],
  ["a second chat that sends the same code after pairing gets no answer", [["pair"], ["send", A, last], ["send", B, last]], A, A, [[A, PAIRED]], [paired(A), ignored(B)], [menuIn(A)]],
  ["a stranger after pairing gets no answer, and only its chat is noted", [["pair"], ["send", A, last], ["send", B, () => "my secret words"]], A, A, [[A, PAIRED]], [paired(A), ignored(B)], [menuIn(A)]],
  ["unpair forgets the chat, the old code is spent, and a new code pairs another", [["pair"], ["send", A, last], ["unpair"], ["pair"], ["send", A, (codes) => codes[0]!], ["send", B, last]], B, B, [[A, PAIRED], [B, PAIRED]], [paired(A), ignored(A), paired(B)], [menuIn(A), noMenuIn(A), menuIn(B)]],
  ["pair refuses while a chat is paired", [["pair"], ["send", A, last], ["pair refused"], ["send", B, last]], A, A, [[A, PAIRED]], [paired(A), ignored(B)], [menuIn(A)]],
  ["a member who sends the code in a group pairs it, and is kept as who paired it", [["pair"], ["send", GROUP, last, A]], GROUP, A, [[GROUP, PAIRED]], [paired(GROUP)], []],
  ["the code sent as a group, as an anonymous admin sends it, pairs nothing, and a member can still pair with it", [["pair"], ["send", GROUP, last, "anonymous"], ["send", GROUP, last, A]], GROUP, A, [[GROUP, PAIRED]], [anonymous(GROUP), paired(GROUP)], []],
  ["unpair forgets a group, which never had the bot's menu", [["pair"], ["send", GROUP, last, A], ["unpair"]], null, null, [[GROUP, PAIRED]], [paired(GROUP)], []],
];

for (const [what, steps, chat, user, sent, lines, menus] of PAIRINGS) {
  test(`pairing: ${what}`, async (t) => {
    const mac = computer(t);
    const notifier = await startNotifier(t, mac);
    const codes: string[] = [];
    const texts: string[] = [];
    for (const step of steps) {
      if (step[0] === "pair") {
        const { status, stdout, stderr } = mac.hive("notifier", "pair");
        assert.deepEqual([status, stderr], [0, ""]);
        const [, code] = /^Send this code to the bot in Telegram, from the chat that is to be paired:\n {2}(\S+)\n/.exec(stdout) ?? [];
        assert.match(code ?? "", /^[A-Z0-9]{8}$/, stdout);
        assert.ok(!stdout.includes("No notifier runs"), stdout);
        assert.notEqual(code, codes.at(-1));
        codes.push(code!);
        assert.equal(mac.saved("code"), code);
        assert.equal(statSync(mac.file("code")).mode & 0o777, 0o600);
      } else if (step[0] === "pair refused") {
        const { status, stdout, stderr } = mac.hive("notifier", "pair");
        assert.deepEqual([status, stdout], [1, ""]);
        assert.ok(stderr.startsWith(`The chat ${A} is paired already, and only one can be. To pair another, unpair that one first:`), stderr);
      } else if (step[0] === "unpair") {
        const { status, stdout, stderr } = mac.hive("notifier", "unpair");
        assert.deepEqual([status, stderr], [0, ""]);
        assert.match(stdout, /^The chat -?\d+ is no longer paired\. To pair one again:\n {2}\S.* notifier pair\n$/);
        assert.equal(mac.saved("chat"), null);
        assert.equal(mac.saved("user"), null);
      } else {
        const text = step[2](codes);
        texts.push(text);
        mac.telegram.send(step[1], text, step[3]);
        const offset = String(100 + mac.telegram.count());
        await until("the notifier has taken the update", () => mac.saved("offset") === offset);
      }
    }
    assert.equal(mac.saved("chat"), chat === null ? null : String(chat));
    assert.equal(mac.saved("user"), user === null ? null : String(user));
    assert.deepEqual(mac.telegram.asked().filter(({ method }) => method === "sendMessage").map(({ body }) => [body.chat_id, body.text]), sent);
    assert.deepEqual(menusOf(mac.telegram), menus);
    assert.equal(await notifier.stop(), 130); // Before its lines are read, since the last one can arrive here after the offset is saved. Once it has stopped, all of them have.
    assert.deepEqual(notifier.said().split("\n").filter((line) => /^(Paired|Ignored)/.test(line)), lines);
    for (const text of texts) assert.ok(!notifier.said().includes(text), `${text} is not in what the notifier said`);
  });
}

/** Has `chat` be the one that is paired on `mac`. */
function pairWith(mac: ReturnType<typeof computer>, chat: number): void {
  mkdirSync(path.dirname(mac.file("chat")), { recursive: true });
  writeFileSync(mac.file("chat"), `${chat}\n`);
}

for (const [what, chat, menus] of [["a private chat paired sets the bot's menu there", A, [menuIn(A)]], ["a group paired sets no menu", GROUP, []], ["no chat paired sets no menu", null, []]] as const) {
  test(`a notifier that starts with ${what}`, async (t) => {
    const mac = computer(t);
    if (chat !== null) pairWith(mac, chat);
    const notifier = await startNotifier(t, mac);
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual(menusOf(mac.telegram), menus);
  });
}

/** Each row is what Telegram fails while the chat is unpaired as the notifier sets the bot's menu there, if anything, and what the notifier says of the menu. */
const UNPAIRED_MEANWHILE: [what: string, fails: "setMyCommands" | "deleteMyCommands" | null, says: string[]][] = [
  ["doesn't keep it", null, []],
  ["has it taken away also when Telegram gave no answer to the set, which isn't said to be tried again", "setMyCommands", []],
  ["may keep it when Telegram can't be reached to take it away, which the notifier says", "deleteMyCommands", [`The bot's menu may still be in the chat ${A}, which isn't paired any more: Telegram couldn't be reached for deleteMyCommands. Check that this computer is online.`]],
];
for (const [what, fails, says] of UNPAIRED_MEANWHILE) {
  test(`a chat that is unpaired while the notifier sets the bot's menu there ${what}`, async (t) => {
    const mac = computer(t);
    const menus = () => mac.telegram.tried().filter(({ method }) => method.endsWith("MyCommands")).map(({ method, body }) => [method, body]);
    const notifier = await startNotifier(t, mac);
    mac.hive("notifier", "pair");
    if (fails === "setMyCommands") mac.telegram.fail("throws", fails);
    mac.telegram.hold("setMyCommands");
    mac.telegram.send(A, mac.saved("code")!);
    await until("Telegram is asked to set the menu", () => menus().length === 1);
    assert.equal(mac.hive("notifier", "unpair").status, 0);
    assert.deepEqual(menus(), [menuIn(A), noMenuIn(A)]);
    if (fails === "deleteMyCommands") mac.telegram.fail("throws", fails); // Only for the notifier's own ask.
    mac.telegram.hold(null);
    await until("the notifier has taken the update", () => mac.saved("offset") === "101");
    assert.deepEqual(menus(), [menuIn(A), noMenuIn(A), noMenuIn(A)]);
    assert.equal(await notifier.stop(), 130);
    assert.deepEqual(notifier.said().split("\n").filter((line) => line.includes("menu")), says);
  });
}

test("hive notifier unpair with no chat paired says so, and asks Telegram for nothing", async (t) => {
  const mac = computer(t);
  const { status, stdout, stderr } = mac.hive("notifier", "unpair");
  assert.deepEqual([status, stdout, stderr, mac.telegram.tried()], [0, "No chat is paired, so none was forgotten.\n", "", []]);
});

/** Each row is how Telegram fails to take the bot's menu away, and what hive notifier unpair says of why. */
const LEFT: [fails: "throws" | "rejects", why: string][] = [
  ["throws", "Telegram couldn't be reached for deleteMyCommands. Check that this computer is online."],
  ["rejects", "Telegram couldn't do deleteMyCommands: Bad Request: chat not found."],
];
for (const [fails, why] of LEFT) {
  test(`hive notifier unpair still unpairs when Telegram ${fails === "throws" ? "can't be reached" : "refuses"} for the bot's menu, and says that it may still be there`, async (t) => {
    const mac = computer(t);
    pairWith(mac, A);
    writeFileSync(mac.file("user"), `${A}\n`);
    mac.telegram.fail(fails, "deleteMyCommands");
    const { status, stdout, stderr } = mac.hive("notifier", "unpair");
    assert.deepEqual([status, stderr], [0, ""]);
    const [first, second, ...more] = stdout.split("\n");
    assert.equal(first, `The chat ${A} is no longer paired. To pair one again:`);
    assert.match(second!, /^ {2}\S.* notifier pair$/);
    assert.deepEqual(more, [`Its menu may still list the bot's commands, since hive couldn't take that away: ${why} To try again, pair the chat and unpair it again.`, ""]);
    assert.deepEqual([mac.saved("chat"), mac.saved("user")], [null, null]);
  });
}

test("a notifier that can't set the bot's menu says so, and goes on", async (t) => {
  const mac = computer(t);
  pairWith(mac, A);
  mac.telegram.fail("rejects", "setMyCommands");
  const notifier = await startNotifier(t, mac);
  mac.telegram.send(A, "/end");
  await until("the notifier answers", () => mac.telegram.asked().some(({ method }) => method === "sendMessage"));
  assert.equal(await notifier.stop(), 130);
  assert.ok(notifier.said().startsWith(`The bot's menu couldn't be set in the chat ${A}: Telegram couldn't do setMyCommands: Bad Request: chat not found. The notifier tries again the next time that it starts.\n`), notifier.said());
});

/** Each row is whether a chat is paired, how hive notifier test ends, what it says, and the messages that the bot sent. */
const TESTS: [what: string, chat: string | null, status: number, says: (output: { stdout: string; stderr: string }) => boolean, sent: [number, string][]][] = [
  ["sends the test message to the chat that is paired, with no notifier running", "111", 0, ({ stdout, stderr }) => stdout === "The test message was sent to the chat 111.\n" && stderr === "", [[A, TEST_MESSAGE]]],
  ["says to pair first when no chat is paired, and sends nothing", null, 1, ({ stdout, stderr }) => stdout === "" && stderr.startsWith("No chat is paired, so there is none to send a test message to. Pair one first:"), []],
];
for (const [what, chat, status, says, sent] of TESTS) {
  test(`hive notifier test ${what}`, async (t) => {
    const mac = computer(t);
    if (chat !== null) {
      mkdirSync(path.dirname(mac.file("chat")), { recursive: true });
      writeFileSync(mac.file("chat"), `${chat}\n`);
    }
    const done = mac.hive("notifier", "test");
    assert.equal(done.status, status, done.stderr);
    assert.ok(says(done), JSON.stringify(done));
    assert.deepEqual(mac.telegram.asked().map(({ method, body }) => [method, body.chat_id, body.text]), sent.map(([chat, text]) => ["sendMessage", chat, text]));
  });
}

const THREADS_ON = "Threads are on for the bot, and only hive opens them.";
const [CHANGED, ASKED] = [["setMySettings"], ["setMySettings", "getMe"]];

/** Each row is what Telegram does once hive notifier threads on runs, how that ends, what it says, the methods that the bot is asked for from the change on, and whether a notifier runs meanwhile, with a chat paired. */
const THREADS: [what: string, setUp: (telegram: FakeTelegram) => void, status: number, says: string, methods: string[], inUse?: boolean][] = [
  ["says that both are so, with no notifier running and no chat paired", () => {}, 0, THREADS_ON, ASKED],
  ["says that both are so, with a notifier running and a chat paired", () => {}, 0, THREADS_ON, ASKED, true],
  [
    "says why Telegram refuses the change",
    (telegram) => telegram.fail("rejects", "setMySettings"),
    1,
    "Telegram couldn't do setMySettings: Bad Request: chat not found. So hive could neither switch threads on for the bot nor keep its users from opening any. Change what isn't so yet for the bot in @BotFather: turn on Threaded Mode, and keep users from opening threads.",
    CHANGED,
  ],
  [
    "says that threads aren't on when getMe has them off afterwards",
    (telegram) => telegram.pin({ has_topics_enabled: false }),
    1,
    "Telegram took the change, but its getMe doesn't say afterwards that threads are on (has_topics_enabled is false). Change what isn't so yet for the bot in @BotFather: turn on Threaded Mode.",
    ASKED,
  ],
  [
    "says that users can open threads when getMe has it so afterwards",
    (telegram) => telegram.pin({ allows_users_to_create_topics: true }),
    1,
    "Telegram took the change, but its getMe doesn't say afterwards that only hive opens threads (allows_users_to_create_topics is true). Change what isn't so yet for the bot in @BotFather: keep users from opening threads.",
    ASKED,
  ],
  [
    "says both when getMe has neither changed afterwards",
    (telegram) => telegram.pin({ has_topics_enabled: false, allows_users_to_create_topics: true }),
    1,
    "Telegram took the change, but its getMe doesn't say afterwards that threads are on (has_topics_enabled is false) or that only hive opens threads (allows_users_to_create_topics is true). Change what isn't so yet for the bot in @BotFather: turn on Threaded Mode, and keep users from opening threads.",
    ASKED,
  ],
  [
    "says both when getMe leaves both out afterwards",
    (telegram) => telegram.pin({ has_topics_enabled: null, allows_users_to_create_topics: null }),
    1,
    "Telegram took the change, but its getMe doesn't say afterwards that threads are on (has_topics_enabled is missing) or that only hive opens threads (allows_users_to_create_topics is missing). Change what isn't so yet for the bot in @BotFather: turn on Threaded Mode, and keep users from opening threads.",
    ASKED,
  ],
  [
    "says only that the token is refused, when it is",
    (telegram) => telegram.fail("refuses", "setMySettings"),
    1,
    "Telegram refused the bot's token: Unauthorized: https://api.telegram.org/bot<the token>/setMySettings. Make a new one with @BotFather, and save it in place of the old one.",
    CHANGED,
  ],
  ["says only that Telegram can't be reached for the change, when it can't", (telegram) => telegram.fail("throws", "setMySettings"), 1, "Telegram couldn't be reached for setMySettings. Check that this computer is online.", CHANGED],
  ["doesn't say that both are so when getMe can't be reached afterwards", (telegram) => telegram.fail("throws", "getMe"), 1, "Telegram couldn't be reached for getMe. Check that this computer is online.", ASKED],
  ["says only why when Telegram refuses getMe afterwards", (telegram) => telegram.fail("rejects", "getMe"), 1, "Telegram couldn't do getMe: Bad Request: chat not found", ASKED],
];
for (const [what, setUp, status, says, methods, inUse = false] of THREADS) {
  test(`hive notifier threads on ${what}`, async (t) => {
    const mac = computer(t);
    if (inUse) {
      mkdirSync(path.dirname(mac.file("chat")), { recursive: true });
      writeFileSync(mac.file("chat"), `${A}\n`);
    }
    const notifier = inUse ? await startNotifier(t, mac) : null;
    setUp(mac.telegram);
    const done = mac.hive("notifier", "threads", "on");
    assert.deepEqual([done.status, done.stdout, done.stderr], status === 0 ? [0, `${says}\n`, ""] : [status, "", `${says}\n`]);
    const tried = mac.telegram.tried();
    // From the change on, since a notifier asks for getMe itself as it starts.
    assert.deepEqual(
      tried.slice(tried.findIndex(({ method }) => method === "setMySettings")).map(({ method, body }) => [method, body]),
      methods.map((method) => [method, method === "setMySettings" ? { has_topics_enabled: true, allows_users_to_create_topics: false } : {}]),
    );
    if (notifier !== null) assert.equal(await notifier.stop(), 130, "the notifier ran on until it was stopped");
  });
}

for (const args of [["threads"], ["threads", "off"], ["threads", "on", "more"]]) {
  test(`hive notifier ${args.join(" ")} prints the usage, and asks Telegram for nothing`, async (t) => {
    const mac = computer(t);
    const { status, stdout, stderr } = mac.hive("notifier", ...args);
    assert.deepEqual([status, stdout, stderr, mac.telegram.tried()], [2, "", `${USAGE}\n`, []]);
  });
}

const LEAKS: [fails: Fails, args: string[]][] = [
  ["throws", ["test"]],
  ["refuses", ["test"]],
  ["throws", []],
  ["refuses", []],
];
for (const [fails, args] of LEAKS) {
  test(`when Telegram ${fails === "throws" ? "can't be reached" : "refuses"} with an error that quotes its URL, ${["hive notifier", ...args].join(" ")} says so without the token`, async (t) => {
    const mac = computer(t, { fails });
    mkdirSync(path.dirname(mac.file("chat")), { recursive: true });
    writeFileSync(mac.file("chat"), "111\n");
    const { status, stdout, stderr } = mac.hive("notifier", ...args);
    assert.equal(status, 1, stderr);
    assert.match(stderr, fails === "throws" ? /^Telegram couldn't be reached for / : /^Telegram refused the bot's token: Unauthorized: https:\/\/api\.telegram\.org\/bot<the token>\//);
    const secret = TOKEN.split(":")[1]!;
    for (const [where, text] of [["stdout", stdout], ["stderr", stderr], ["~/.hive", allIn(path.join(mac.home, ".hive"))]]) assert.ok(!text!.includes(secret), `the token is in ${where}: ${text}`);
  });
}

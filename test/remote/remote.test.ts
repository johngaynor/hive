// Starts hive: remote
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { TestContext } from "node:test";
import { remotePortIn } from "../../src/remote/run.ts";
import { HiveError } from "../../src/error.ts";
import { git } from "../../src/git/git.ts";
import { mayNotEncrypt } from "../../src/runner/reach.ts";
import { CLI, LIMIT, otherComputer, ownAddresses, test, until } from "../dispatching.ts";
import { clonedHive, modeOf } from "../fake-claude.ts";
import { NONE, NO_FLEET, acting, callEach, getFleet, getRentUsage, listCards, listRoutines, listServices, listSpaces, listTestRuns, remoteFileIn, send, startRemote } from "./remote-shared.ts";
import type { Remote } from "./remote-shared.ts";

/** A second hive remote in that home folder, which is to end by itself. */
function another(home: string, port = "0") {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, "remote"], { cwd: home, env: { ...process.env, HOME: home, HIVE_REMOTE_PORT: port }, encoding: "utf8", timeout: LIMIT, killSignal: "SIGKILL" });
  return { status, stdout, stderr };
}

const VERSION = (JSON.parse(readFileSync(path.join(import.meta.dirname, "../../package.json"), "utf8")) as { version: string }).version;

const says = (id: string | number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });

test("a client can start a session with hive remote, ping it, list the tools that its token may call and call each that reads hive's own files, and it never prints its tokens", async (t) => {
  const { home } = otherComputer(t);
  const remote = await startRemote(t, home);

  const begun = await send(remote, says(0, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }));
  assert.equal(begun.headers.get("content-type"), "application/json");
  assert.deepEqual([begun.status, begun.json], [200, { jsonrpc: "2.0", id: 0, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "hive", version: VERSION } } }]);
  const headers = { "mcp-protocol-version": "2025-06-18" };
  const noted = await send(remote, { jsonrpc: "2.0", method: "notifications/initialized" }, { headers });
  assert.deepEqual([noted.status, noted.text], [202, ""]);
  assert.deepEqual((await send(remote, says("a", "ping"), { headers })).json, { jsonrpc: "2.0", id: "a", result: {} });

  const { tools } = (await send(remote, says(2, "tools/list"), { headers })).json.result;
  const card = { type: "string", description: "The card's issue, such as LAB-123 or #12, or the name of its worktree, as list_cards gives it." };
  const all = (await send(acting(remote), says(2, "tools/list"), { headers })).json.result.tools;
  assert.deepEqual(all.slice(0, tools.length), tools, "the act token gives the same tools that read");
  const acts = all.slice(tools.length);
  const stands = { type: "string", description: "What get_card gave as stands of the card, which tells whether it still stands as it did then." };
  const text = { type: "string", minLength: 1, maxLength: 4000, description: "The answer, or what to do differently, of 1 to 4,000 characters. The card's agent gets it as the human's own words." };
  assert.deepEqual(acts.map(({ name, annotations, inputSchema }: any) => ({ name, annotations, inputSchema })), [
    { name: "stop_card", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { card, stands }, required: ["card", "stands"], additionalProperties: false } },
    { name: "answer_card", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { card, stands, text }, required: ["card", "stands", "text"], additionalProperties: false } },
    { name: "resume_card", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { card, stands }, required: ["card", "stands"], additionalProperties: false } },
    { name: "approve_card", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { card, stands }, required: ["card", "stands"], additionalProperties: false } },
    {
      name: "start_card",
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: "object",
        properties: { issue: { type: "string", description: "The issue's name, such as LAB-123 or #12." }, space: { type: "string", description: "The name of the space to start it in, as list_spaces gives it." } },
        required: ["issue", "space"],
        additionalProperties: false,
      },
    },
  ]);
  assert.match(acts[0].description, /^Stops one hive card that is working, as hive stop does\. Use it only when the human asks to stop that card\. Call get_card first, /);
  assert.match(acts[1].description, /^Answers what one hive card asks, .* It approves no gate/);
  assert.match(acts[2].description, /^Has one hive card that is stuck go on from where it stopped, .* It approves no gate/);
  assert.match(acts[3].description, /^Asks the human to approve one hive card that waits at a gate, .+ It approves nothing itself: the human confirms or refuses in Telegram, within 15 minutes\. /);
  assert.match(acts[4].description, /^Asks the human to start a hive card for an issue that is there already, .+ It starts nothing itself: the human confirms or refuses in Telegram, within 15 minutes\. .+ It takes no text of a card, /);
  assert.deepEqual(tools.map(({ name, annotations, inputSchema }: any) => ({ name, annotations, inputSchema })), [
    { name: "list_spaces", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    {
      name: "list_cards",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { space: { type: "string", description: "The name of one space, as list_spaces gives it. Without it, the cards of every space are listed." } },
        additionalProperties: false,
      },
    },
    { name: "get_card", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { card }, required: ["card"], additionalProperties: false } },
    {
      name: "get_card_log",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { card, lines: { type: "integer", minimum: 1, maximum: 100, description: "How many lines to give, from 1 to 100. Without it, 20." } },
        required: ["card"],
        additionalProperties: false,
      },
    },
    {
      name: "get_card_handoffs",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { card, last: { type: "integer", minimum: 1, maximum: 20, description: "How many hand-offs to give, from 1 to 20. Without it, 5." } },
        required: ["card"],
        additionalProperties: false,
      },
    },
    { name: "get_fleet", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    {
      name: "list_routines",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { space: { type: "string", description: "The name of one space, as list_spaces gives it. Without it, the routines of every space are listed." } },
        additionalProperties: false,
      },
    },
    { name: "list_services", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    { name: "list_test_runs", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    { name: "get_rent_usage", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {}, additionalProperties: false } },
    {
      name: "get_aws_bill",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: { days: { type: "integer", minimum: 1, maximum: 30, description: "How many days to give, from 1 to 30. Without it, 7." } },
        additionalProperties: false,
      },
    },
  ]);
  assert.match(tools[0].description, /^Lists every hive space with its repos\. /);
  assert.match(tools[1].description, /^Lists the cards of every hive space, or of the one named in space, those that need the human first\. /);
  assert.match(tools[2].description, /^Gives how one hive card stands, .+ It has pull, what hive's watch last said of the card, .+ pull is null when no watch has looked at the card, or when its run has another number of hand-offs now than then\. /);
  assert.match(tools[3].description, /^Gives the last lines of the log of one hive card's current run, the oldest of them first\. /);
  assert.match(tools[4].description, /^Gives the last hand-offs of one hive card's current run, the oldest of them first\. /);
  assert.match(tools[5].description, /^Gives the machines that run the tests of hive's cards, /);
  assert.match(tools[6].description, /^Lists the routines of every hive space, or of the one named in space, those that run first and then the last 10 of each repo that ended, the newest first\. .+ It starts and stops no routine\.$/);
  assert.match(tools[7].description, /^Says which of hive's services run on its computer, and since when: /);
  assert.match(tools[8].description, /^Lists the runs of the tests that hive's dispatcher has waiting or running, those that run first\. /);
  assert.match(tools[8].description, / One on hive's own computer stopped with the dispatcher, though its status is still running\. /);
  assert.match(tools[9].description, / The figures are hive's own, from the hours that each machine was up and its price, and not what AWS bills\. /);
  assert.match(tools[9].description, / A machine that is still up is in up_now and spent, but not yet in periods\. /);
  assert.match(tools[10].description, /^Gives what AWS billed on each of the last days that have ended, .+ rented counts only from the day that the tag was made active\. .+ An answer that isn't kept costs up to 3 cents at AWS, or a cent more for each further page of a long bill\. Nothing is kept of a call that fails, /);
  assert.match(tools[10].description, / rented, what the machines that hive rented cost without their disks, which don't have the tag hive-rent that AWS counts them by, and so are only in ec2 and account; /);
  const nothing = { periods: null, levels: [], before: { stretches: 0, cost: 0 }, up_now: [], spent: { today: 0, "7_days": 0 } };
  for (const one of [remote, acting(remote)]) {
    assert.deepEqual(await callEach(one), NONE);
    assert.deepEqual(await getFleet(one), { isError: false, text: JSON.stringify(NO_FLEET), found: NO_FLEET });
    assert.deepEqual(await getRentUsage(one), { isError: false, text: JSON.stringify(nothing), found: nothing });
  }

  assert.equal(await remote.stop(), 130);
  for (const token of [remote.token, remote.act]) assert.ok(!remote.said().includes(token), "it doesn't print its tokens");
  assert.equal(existsSync(remoteFileIn(home, "lock")), false);
});

test("initialize gives back a version that hive remote knows, and otherwise the newest", async (t) => {
  const remote = await startRemote(t, otherComputer(t).home);
  for (const [asked, given] of [["2025-06-18", "2025-06-18"], ["2025-11-25", "2025-11-25"], ["2024-11-05", "2025-11-25"], [undefined, "2025-11-25"]]) {
    assert.equal((await send(remote, says(1, "initialize", { protocolVersion: asked }))).json.result.protocolVersion, given, String(asked));
  }
});

/** Puts `text` in the file with the address that servers listen on, on the computer that has that home folder. */
function setAddress(home: string, text: string): void {
  mkdirSync(path.join(home, ".hive"), { recursive: true });
  writeFileSync(path.join(home, ".hive/address"), text);
}

const urlAt = (host: string, port: string) => `http://${host.includes(":") ? `[${host}]` : host}:${port}/mcp`;

/** What ownAddresses gave the first test that asked. */
let addresses: Promise<string[]> | undefined;

/** Each row is what ~/.hive/address has, or null when it isn't there, where `<network>` is an address of this computer on a network that may not encrypt. Then come the address besides 127.0.0.1 that hive remote answers on, or null for none, and whether it says how to name one. */
const ANSWERS: [text: string | null, also: string | null, saysHow: boolean][] = [
  [null, null, true],
  ["\n", null, true],
  ["127.0.0.1\n", null, false],
  ["::1\n", "::1", false],
  ["<network>\n", "<network>", false],
];
for (const [text, also, saysHow] of ANSWERS) {
  test(`hive remote answers on 127.0.0.1 ${also === null ? "alone" : `and ${also} alone`}, and says so, when ~/.hive/address ${text === null ? "isn't there" : `has ${JSON.stringify(text)}`}`, async (t) => {
    const all = await (addresses ??= ownAddresses());
    for (const host of ["127.0.0.1", "::1"]) assert.ok(all.includes(host), host);
    assert.ok(all.some((host) => !host.includes(":") && !host.startsWith("127.")), "this computer has an IPv4 address on a network, where a server on 0.0.0.0 would answer");
    const network = all.find(mayNotEncrypt) ?? assert.fail("this computer is on no network besides Tailscale's");
    const { home } = otherComputer(t);
    if (text !== null) setAddress(home, text.replace("<network>", network));
    const other = also?.replace("<network>", network) ?? null;
    const remote = await startRemote(t, home);
    const { port } = new URL(remote.url);

    const statusAt = (host: string, headers: Record<string, string | null>) => send({ url: urlAt(host, port), token: remote.token }, says(1, "ping"), { headers }).then(({ status }) => status, (error: Error) => (error.cause as NodeJS.ErrnoException).code);
    const answers = await Promise.all(all.map(async (host) => [host, await statusAt(host, { authorization: null }), await statusAt(host, {}), await statusAt(host, { origin: "http://127.0.0.1" })]));
    assert.deepEqual(answers, all.map((host) => [host, ...(host === "127.0.0.1" || host === other ? [401, 200, 403] : Array(3).fill("ECONNREFUSED"))]));

    const [file, at] = [`${home}/.hive/address`, urlAt("127.0.0.1", port)];
    const warning = other !== network ? "" : `Warning: hive remote's tokens and what it says of your cards, rented machines and AWS bill cross the network of ${network} unencrypted, unless something else encrypts it, such as a VPN. Others on that network may read them. Put this computer's Tailscale address in ${file} instead, and start hive remote again.\n`;
    const where = other === null ? `for AI apps on this computer alone, at ${at}` : `for AI apps, at ${at} on this computer and at ${urlAt(other, port)}, and at no other address`;
    const how = saysHow ? ` For AI apps on other computers too, put an IP address of this one, such as its Tailscale address, in ${file}, and start hive remote again.` : "";
    assert.equal(remote.said(), `${warning}Serving how your cards stand and what your rented machines cost, ${where}. Each request needs the token in ${home}/.hive/remote/token. One that is to stop, answer or resume a card, or to ask to approve or start one, needs the one in ${home}/.hive/remote/act-token instead.${how} Stop it with Ctrl-C.\n`);
  });
}

test("a second hive remote on the same computer says that one runs already and ends with 1, and the first goes on", async (t) => {
  const remote = await startRemote(t, otherComputer(t).home);
  assert.deepEqual(another(remote.home), { status: 1, stdout: "", stderr: "A hive remote is running already on this computer. To run it here instead, stop that one first.\n" });
  assert.deepEqual((await send(remote, says(1, "ping"))).json.result, {});
});

test("hive remote keeps its two tokens when it starts again, and only the user can read them", async (t) => {
  const { home } = otherComputer(t);
  const first = await startRemote(t, home);
  const tokens = [first.token, first.act];
  const files = ["token", "act-token"].map((name) => remoteFileIn(home, name));
  for (const token of tokens) assert.match(token, /^[\da-f]{64}$/);
  assert.notEqual(first.token, first.act);
  assert.deepEqual([...files, path.dirname(files[0]!)].map(modeOf), [0o600, 0o600, 0o700]);
  await first.stop();
  for (const file of files) chmodSync(file, 0o644);
  const second = await startRemote(t, home);
  assert.deepEqual([second.token, second.act], tokens);
  assert.deepEqual(files.map(modeOf), [0o600, 0o600]);
  for (const token of tokens) assert.equal((await send({ url: second.url, token }, says(1, "ping"))).status, 200);
});

test("an act token that is the same as the first token only reads", async (t) => {
  const { home } = otherComputer(t);
  await (await startRemote(t, home)).stop();
  writeFileSync(remoteFileIn(home, "act-token"), readFileSync(remoteFileIn(home, "token"), "utf8"));
  const { tools } = (await send(acting(await startRemote(t, home)), says(1, "tools/list"))).json.result;
  assert.deepEqual(tools.map(({ name }: { name: string }) => name), ["list_spaces", "list_cards", "get_card", "get_card_log", "get_card_handoffs", "get_fleet", "list_routines", "list_services", "list_test_runs", "get_rent_usage", "get_aws_bill"]);
});

/** Each row is why hive remote can't start, what makes it so in its home folder and gives its port, where `taken` is one in use, and what it says. */
const NO_START: [why: string, set: (home: string, taken: string) => string, says: (home: string, taken: string) => string][] = [
  ["its port is no port", () => "70000", () => "HIVE_REMOTE_PORT is to be a port, from 0 to 65535, and not 70000.\n"],
  ["something else listens on its port", (_, taken) => taken, (_, taken) => `hive remote can't listen on port ${taken}, since something else does. Set HIVE_REMOTE_PORT to another port.\n`],
  ...["token", "act-token"].map((name): (typeof NO_START)[number] => [
    `its file ${name} is empty`,
    (home) => {
      mkdirSync(path.join(home, ".hive/remote"), { recursive: true });
      writeFileSync(remoteFileIn(home, name), "\n");
      return "0";
    },
    (home) => `There is no token in ${home}/.hive/remote/${name}. Remove that file, and hive remote makes a new one.\n`,
  ]),
  ["its address is a name", (home) => (setAddress(home, "mac.local\n"), "0"), (home) => `hive remote can't listen on mac.local, which is in ${home}/.hive/address, since that is no IP address. Put one of this computer's there, such as its Tailscale address, or remove the file to listen only on 127.0.0.1, for this computer alone.\n`],
  ...["0.0.0.0", "::", "::ffff:0.0.0.0"].map((every): (typeof NO_START)[number] => [`its address is ${every}`, (home) => (setAddress(home, `${every}\n`), "0"), (home) => `${every}, which is in ${home}/.hive/address, isn't one address but stands for every network. Put one of this computer's IP addresses there, such as its Tailscale address, or remove the file to listen only on 127.0.0.1, for this computer alone.\n`]),
  ["the file with its address can't be read", (home) => (mkdirSync(path.join(home, ".hive/address"), { recursive: true }), "0"), (home) => `The address to listen on can't be read from ${home}/.hive/address: EISDIR: illegal operation on a directory, read\n`],
  ["its computer doesn't have its address", (home) => (setAddress(home, "192.0.2.1\n"), "0"), (home) => `hive remote can't listen on 192.0.2.1, which is in ${home}/.hive/address, since this computer doesn't have that address now. If it is a Tailscale address, see that Tailscale is on.\n`],
  ["something else listens on its port of 127.0.0.1 alone, and not of its address", (home, taken) => (setAddress(home, "::1\n"), taken), (_, taken) => `hive remote can't listen on port ${taken}, since something else does. Set HIVE_REMOTE_PORT to another port.\n`],
];
for (const [why, set, told] of NO_START) {
  test(`hive remote says so and ends when ${why}`, async (t) => {
    const { home } = otherComputer(t);
    const other = createServer();
    await once(other.listen(0, "127.0.0.1"), "listening");
    t.after(() => void other.close());
    const taken = String((other.address() as AddressInfo).port);
    const port = set(home, taken);
    assert.deepEqual(another(home, port), { status: 1, stdout: "", stderr: told(home, taken) });
    assert.equal(existsSync(remoteFileIn(home, "lock")), false);
  });
}

test("hive remote uses port 4484 unless HIVE_REMOTE_PORT names another", async () => {
  assert.equal(remotePortIn({}), 4484);
  assert.equal(remotePortIn({ HIVE_REMOTE_PORT: "5000" }), 5000);
  assert.throws(() => remotePortIn({ HIVE_REMOTE_PORT: "" }), new HiveError("HIVE_REMOTE_PORT is to be a port, from 0 to 65535, and not empty."));
});

test("hive remote starts again when its checkout comes to new code, at the same URL and with the same token", async (t) => {
  const { checkout, commitToOrigin } = clonedHive(t);
  const { home } = otherComputer(t);
  const remote = await startRemote(t, home, checkout);
  commitToOrigin("src/new.ts", "");
  git(checkout, "pull", "--quiet", "--ff-only");
  const starts = () => remote.said().split("Serving how your cards stand").length - 1;
  await until("it has started again", () => starts() === 2);
  assert.ok(remote.said().includes("\nhive itself has changed, so hive remote starts again.\n"), remote.said());
  assert.equal(remote.said().split(` at ${remote.url}. `).length, 3, remote.said());
  assert.deepEqual((await send(remote, says(1, "ping"))).json.result, {});
  assert.equal(await remote.stop(), 130);
});

/** The tokens of the dispatcher on the computer of the next table. */
const [WORKERS, OWN] = ["1".repeat(64), "2".repeat(64)];
const PING = says(1, "ping");

/** What is refused: the body, how it is sent, the status, and the error of JSON-RPC, by its id, code and message, or null when the answer has no body. */
type Refusal = [what: string, body: unknown, how: (remote: Remote) => Parameters<typeof send>[2] & { path?: string }, status: number, error: [id: unknown, code: number, message: string] | null];
const bearer = (token: string) => () => ({ headers: { authorization: `Bearer ${token}` } });
const plainly = () => ({});
const NO_REQUEST = "The body is to be one request or notification of JSON-RPC 2.0.";
const REFUSED: Refusal[] = [
  ["no token", PING, () => ({ headers: { authorization: null } }), 401, null],
  ["a wrong token", PING, bearer("0".repeat(64)), 401, null],
  ["the token with no Bearer", PING, ({ token }) => ({ headers: { authorization: token } }), 401, null],
  ["the dispatcher's token for workers", PING, bearer(WORKERS), 401, null],
  ["the dispatcher's own token", PING, bearer(OWN), 401, null],
  ["an Origin with the right token", PING, () => ({ headers: { origin: "http://127.0.0.1" } }), 403, null],
  ["an Origin with no token", PING, () => ({ headers: { origin: "null", authorization: null } }), 403, null],
  ["another path with no token", PING, () => ({ path: "/", headers: { authorization: null } }), 401, null],
  ["another path", PING, () => ({ path: "/mcp/x" }), 404, null],
  ["another path and method", PING, () => ({ path: "/", method: "GET" }), 404, null],
  ["a GET", PING, () => ({ method: "GET" }), 405, null],
  ["a DELETE", PING, () => ({ method: "DELETE" }), 405, null],
  ["another version of the protocol", PING, () => ({ headers: { "mcp-protocol-version": "2024-11-05" } }), 400, [null, -32600, "MCP-Protocol-Version is to be 2025-06-18 or 2025-11-25."]],
  ["a body over 1 MB", `"${"x".repeat(1024 * 1024 - 1)}"`, plainly, 413, null],
  ["a body of 1 MB that is no request", `"${"x".repeat(1024 * 1024 - 2)}"`, plainly, 400, [null, -32600, NO_REQUEST]],
  ["a body that isn't JSON", "{", plainly, 400, [null, -32700, "The body isn't JSON."]],
  ["a batch", [PING], plainly, 400, [null, -32600, NO_REQUEST]],
  ["null", null, plainly, 400, [null, -32600, NO_REQUEST]],
  ["a request of another version of JSON-RPC", { ...PING, jsonrpc: "1.0" }, plainly, 400, [1, -32600, NO_REQUEST]],
  ["a request with no method", { jsonrpc: "2.0", id: "b" }, plainly, 400, ["b", -32600, NO_REQUEST]],
  ["a request whose id is null", { ...PING, id: null }, plainly, 400, [null, -32600, NO_REQUEST]],
  ["an unknown method", says(3, "resources/list"), plainly, 200, [3, -32601, "hive remote has no such method."]],
  ["an unknown tool", says(4, "tools/call", { name: "merge_card" }), plainly, 200, [4, -32602, "hive remote has no such tool. Its tools are list_spaces, list_cards, get_card, get_card_log, get_card_handoffs, get_fleet, list_routines, list_services, list_test_runs, get_rent_usage and get_aws_bill."]],
  ["an unknown tool with the act token", says(4, "tools/call", { name: "merge_card" }), ({ act }) => bearer(act)(), 200, [4, -32602, "hive remote has no such tool. Its tools are list_spaces, list_cards, get_card, get_card_log, get_card_handoffs, get_fleet, list_routines, list_services, list_test_runs, get_rent_usage, get_aws_bill, stop_card, answer_card, resume_card, approve_card and start_card."]],
  ["a tool's call with no params", says(5, "tools/call"), plainly, 200, [5, -32602, "hive remote has no such tool. Its tools are list_spaces, list_cards, get_card, get_card_log, get_card_handoffs, get_fleet, list_routines, list_services, list_test_runs, get_rent_usage and get_aws_bill."]],
];

/** Starts hive remote on a computer whose dispatcher has made its tokens. */
async function besideDispatcher(t: TestContext): Promise<Remote> {
  const { home } = otherComputer(t, WORKERS);
  writeFileSync(path.join(home, ".hive/dispatcher/own-token"), OWN);
  return startRemote(t, home);
}

test("hive remote refuses each request that it isn't to answer, and goes on", async (t) => {
  const remote = await besideDispatcher(t);
  for (const [what, body, how, status, error] of REFUSED) {
    const { path: at, ...sent } = how(remote);
    const answer = await send({ ...remote, url: at === undefined ? remote.url : new URL(at, remote.url).href }, body, sent);
    assert.equal(answer.status, status, what);
    if (error === null) assert.equal(answer.text, "", what);
    else assert.deepEqual(answer.json, { jsonrpc: "2.0", id: error[0], error: { code: error[1], message: error[2] } }, what);
    if (status === 405) assert.equal(answer.headers.get("allow"), "POST", what);
  }
  assert.deepEqual((await send({ ...remote, url: `${remote.url}?a=b` }, PING, { headers: { "mcp-protocol-version": "2025-11-25" } })).json.result, {}, "a query and a version that it knows are fine");
});

/** Each row is a tool, what it is given that it can't take on a computer with no spaces, and what it says. */
const ARGUMENTS: [tool: typeof listCards | typeof listRoutines | typeof listSpaces | typeof getFleet | typeof listServices | typeof listTestRuns, given: unknown, says: string][] = [
  [listCards, { space: "acme" }, 'There is no space "acme". There are no spaces.'],
  [listCards, { space: OWN }, 'There is no space "<token>". There are no spaces.'],
  [listCards, { space: "acme", card: 1, [OWN]: 1 }, "list_cards takes only space, and was given card, <token>."],
  [listCards, ["acme"], "list_cards takes only space, and was given some that are no JSON object."],
  [listRoutines, { space: "acme", repo: "api" }, "list_routines takes only space, and was given repo."],
  [listSpaces, { space: "acme" }, "list_spaces takes no arguments, and was given space."],
  [listSpaces, ["acme"], "list_spaces takes no arguments, and was given some that are no JSON object."],
  [getFleet, { machine: "mini" }, "get_fleet takes no arguments, and was given machine."],
  [listServices, { space: "acme" }, "list_services takes no arguments, and was given space."],
  [listTestRuns, { space: "acme" }, "list_test_runs takes no arguments, and was given space."],
];

test("a tool says so as its own failure when it is given an argument that it can't take", async (t) => {
  const remote = await besideDispatcher(t);
  for (const [tool, given, text] of ARGUMENTS) assert.deepEqual(await tool(remote, given), { isError: true, text, found: null });
});

test("a tool gives no answer while hive can't read one of its own tokens, which it could then not keep out", async (t) => {
  const remote = await besideDispatcher(t);
  const file = path.join(remote.home, ".hive/dispatcher/token");
  writeFileSync(file, "");
  assert.deepEqual(await callEach(remote), NONE, "an empty one is as none");
  rmSync(file);
  assert.deepEqual(await callEach(remote), NONE, "none is fine");
  mkdirSync(file); // Which can't be read as a file.
  for (const given of [...(await callEach(remote)), await getFleet(remote), await getRentUsage(remote)]) assert.deepEqual(given, { isError: true, text: "hive can't read one of its own tokens, so it can't keep it out of an answer.", found: null });
});

// Speaks MCP over HTTP for hive remote, by the part of its Streamable HTTP that a
// server with no session and no stream needs: each POST has one message, and the
// answer to a request is one JSON object. Who may ask is checked before anything
// else of a request counts. The tools only read.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { inspect } from "node:util";
import { hiveVersion } from "../card/overview.ts";
import { HOST } from "../runner/reach.ts";
import { hasToken } from "../runner/serving.ts";
import { getCard } from "./card.ts";
import { listCards } from "./cards.ts";
import { getCardLog } from "./log.ts";
import { listSpaces } from "./spaces.ts";
import { ToolFailed, hiding, ownTokens, shown } from "./texts.ts";

/** The path that it answers at. */
export const MCP_PATH = "/mcp";

/** The versions of the protocol that it speaks, the newest last. */
const VERSIONS = ["2025-06-18", "2025-11-25"];

/** How large a message can be, in bytes. */
const LARGEST = 1024 * 1024;

/** A tool: what a client is told of it, what it does, to follow "couldn't" in a text that says that it couldn't, and what gives that by its arguments. */
interface Tool {
  definition: { name: string; description: string; inputSchema: { type: "object"; properties: Record<string, object>; required?: string[]; additionalProperties: false }; annotations: { readOnlyHint: true } };
  does: string;
  call: (given: Record<string, unknown>) => object;
}

/** What a client is told of the argument that names a card. */
const CARD = { type: "string", description: "The card's issue, such as LAB-123 or #12, or the name of its worktree, as list_cards gives it." };

/** The most lines of a card's log that are given. */
const MOST_LINES = 100;

const TOOLS: Tool[] = [
  {
    definition: {
      name: "list_spaces",
      description:
        "Lists every hive space with its repos. Use it to say which spaces there are, and why one can't be used. why is null where hive finds nothing wrong with the space or the repo itself. A space's why holds for each of its repos that has no factory of its own, also where the repo's why is null. No card starts in a repo that is in more than one space, which why doesn't say.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "list the spaces",
    call: listSpaces,
  },
  {
    definition: {
      name: "list_cards",
      description:
        "Lists the cards of every hive space, or of the one named in space, those that need the human first. Use it to say what is stuck, what asks something and what runs. A card's status is Stuck, No PR, Approve?, Asking, See PR, Working, On PR or Finished: the first five need the human. Its line says how it stands. unread has each space, repo or card that couldn't be read, with why, so cards may be missing there.",
      inputSchema: {
        type: "object",
        properties: { space: { type: "string", description: "The name of one space, as list_spaces gives it. Without it, the cards of every space are listed." } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "list the cards",
    call: ({ space }) => listCards(space),
  },
  {
    definition: {
      name: "get_card",
      description:
        "Gives how one hive card stands, with all that it asks the human or why it is stuck. Use it once you know which card is meant, such as from list_cards. It has what list_cards gives of the card, and: step, the step that it stands on; asks, all that it asks when its status is Asking or Approve?; stuck, why it is stuck, when its status is Stuck or No PR, and when it is Stuck at a step that didn't crash, also what its last step said; cost, what it has cost so far in US dollars; issueLink; and pullLink, which is there only while the card waits on its pull request and hive watches the repo, so a card with none can still have a pull request. Each is null when there is none, or when hive can't read what tells it. When several cards have the same issue, the name of its worktree can tell them apart, unless that is the same too.",
      inputSchema: {
        type: "object",
        properties: { card: CARD },
        required: ["card"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the card",
    call: ({ card }) => getCard(cardNamed("get_card", card)),
  },
  {
    definition: {
      name: "get_card_log",
      description:
        "Gives the last lines of the log of one hive card's current run, the oldest of them first. Use it to say what the card did last, such as which steps ran and which tests failed. There is a line as each thing starts, and mostly one as it ends. Each has: time, in UTC; step, the step's name, with /tests after it when the line is about the tests that the step ran, /score when it is about a judge that grades the step or the whole card, and /taken when the human took the step over; and event. A step that started is done, needs-human, failed, crashed or killed as it ends. Tests are passed or failed, a judge scored, crashed or was killed, and what the human took over ended or was killed. What only started may still run, or it ended with no line of that, as when it was stopped, when the tests couldn't be run, or when hive ended with no chance to say so: the log doesn't tell which. A line also has these where the log has them: next, the step that the card goes to once this one is done, or end after its last; seconds, how long it took, which for tests counts their wait in line for a machine too; cost, in US dollars; tests, how many ran; failedTests, the names of those that failed; why, the first sentence of why it crashed; and a judge's label and score, from 0 to 1. A card that has done nothing yet has no lines.",
      inputSchema: {
        type: "object",
        properties: { card: CARD, lines: { type: "integer", minimum: 1, maximum: MOST_LINES, description: `How many lines to give, from 1 to ${MOST_LINES}. Without it, 20.` } },
        required: ["card"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the card's log",
    call: ({ card, lines }) => getCardLog(cardNamed("get_card_log", card), countOf(lines)),
  },
];

/** The codes of JSON-RPC's errors. */
const [NOT_JSON, NO_REQUEST, NO_METHOD, BAD_PARAMS] = [-32700, -32600, -32601, -32602];

/** What a request is answered with: a status, and a JSON object when there is one. */
interface Answer {
  status: number;
  body?: object;
}

const failed = (status: number, id: string | number | null, code: number, message: string): Answer => ({ status, body: { jsonrpc: "2.0", id, error: { code, message } } });

/** The server that answers whoever has `token`. `says` is told what an answer can't say. */
export function serve(token: string, says: (text: string) => void): Server {
  const handle = async (request: IncomingMessage, to: ServerResponse) => {
    const { headers, method } = request;
    if (headers.origin !== undefined) return give(to, { status: 403 }); // Only a browser's page sends it, and none is to reach this.
    if (!hasToken(request, token)) return give(to, { status: 401 }, { "www-authenticate": "Bearer" });
    if (URL.parse(request.url!, `http://${HOST}`)?.pathname !== MCP_PATH) return give(to, { status: 404 });
    if (method !== "POST") return give(to, { status: 405 }, { allow: "POST" });
    const version = headers["mcp-protocol-version"];
    if (version !== undefined && !VERSIONS.includes(String(version))) return give(to, failed(400, null, NO_REQUEST, `MCP-Protocol-Version is to be ${VERSIONS.join(" or ")}.`));
    const text = await bodyOf(request);
    give(to, text === null ? { status: 413 } : answerTo(text, says));
  };
  return createServer((request, to) => {
    to.on("error", () => {}); // Whoever asked has gone.
    handle(request, to).catch((error: unknown) => {
      if (request.complete) throw error;
      to.destroy(); // The connection broke partway.
    });
  });
}

function give(to: ServerResponse, { status, body }: Answer, headers: Record<string, string> = {}): void {
  if (body === undefined) to.writeHead(status, headers).end();
  else to.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
}

/** What the request sends, or null when that is larger than LARGEST. It is read to its end all the same, or the client may never see the answer. */
async function bodyOf(request: IncomingMessage): Promise<string | null> {
  let [chunks, size]: [Buffer[], number] = [[], 0];
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= LARGEST) chunks.push(chunk);
    else chunks = [];
  }
  return size > LARGEST ? null : Buffer.concat(chunks).toString("utf8");
}

/** The answer to a message, as its text. */
function answerTo(text: string, says: (text: string) => void): Answer {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return failed(400, null, NOT_JSON, "The body isn't JSON.");
  }
  const { jsonrpc, id, method, params } = (Array.isArray(message) ? {} : Object(message)) as Record<string, unknown>;
  const known = typeof id === "string" || typeof id === "number" ? id : null;
  if (jsonrpc !== "2.0" || typeof method !== "string" || (id !== undefined && known === null)) return failed(400, known, NO_REQUEST, "The body is to be one request or notification of JSON-RPC 2.0.");
  if (known === null) return { status: 202 }; // A notification, of which none changes anything here.
  const gives = (result: object): Answer => ({ status: 200, body: { jsonrpc: "2.0", id: known, result } });
  const given = Object(params) as Record<string, unknown>;
  if (method === "initialize") {
    const asked = VERSIONS.find((version) => version === given.protocolVersion);
    return gives({ protocolVersion: asked ?? VERSIONS.at(-1), capabilities: { tools: {} }, serverInfo: { name: "hive", version: hiveVersion() } });
  }
  if (method === "ping") return gives({});
  if (method === "tools/list") return gives({ tools: TOOLS.map(({ definition }) => definition) });
  if (method !== "tools/call") return failed(200, known, NO_METHOD, "hive remote has no such method.");
  const tool = TOOLS.find(({ definition }) => definition.name === given.name);
  if (tool === undefined) return failed(200, known, BAD_PARAMS, `hive remote has no such tool. Its tools are ${toolNames()}.`);
  return gives(called(tool, given.arguments, says));
}

/** The names of the tools, as in "a, b and c". */
function toolNames(): string {
  const names = TOOLS.map(({ definition }) => definition.name);
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The result of a call of the tool with those arguments. */
function called(tool: Tool, given: unknown, says: (text: string) => void): object {
  try {
    const found = tool.call(argumentsOf(tool, given));
    return { content: [{ type: "text", text: JSON.stringify(found) }], structuredContent: found };
  } catch (error) {
    if (!(error instanceof ToolFailed)) says(`hive remote couldn't ${tool.does}: ${inspect(error)}`);
    const why = error instanceof ToolFailed ? error.message : `hive couldn't ${tool.does}. What hive remote prints says why.`;
    return { content: [{ type: "text", text: why }], isError: true };
  }
}

/** The arguments of a call, by name. Throws a ToolFailed when there is any that the tool doesn't take. What they hold is for the tool to judge. */
function argumentsOf({ definition: { name, inputSchema } }: Tool, given: unknown): Record<string, unknown> {
  if (given === undefined) return {};
  const taken = Object.keys(inputSchema.properties);
  const takes = `${name} takes ${taken.length === 0 ? "no arguments" : `only ${taken.join(" and ")}`}, and was given`;
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new ToolFailed(`${takes} some that are no JSON object.`);
  const others = Object.keys(given).filter((one) => !taken.includes(one));
  if (others.length > 0) throw new ToolFailed(shown(`${takes} ${others.join(", ")}.`, hiding(ownTokens(), [])));
  return given as Record<string, unknown>;
}

/** The card that `tool` is given. Throws a ToolFailed when that is no text. */
function cardNamed(tool: string, card: unknown): string {
  if (typeof card !== "string") throw new ToolFailed(`${tool} needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.`);
  return card;
}

/** How many lines get_card_log is asked for, or undefined when it isn't said. Throws a ToolFailed when that is no number of lines that it gives. */
function countOf(lines: unknown): number | undefined {
  if (lines === undefined) return undefined;
  if (typeof lines !== "number" || !Number.isInteger(lines) || lines < 1 || lines > MOST_LINES) throw new ToolFailed(`get_card_log needs lines as a whole number from 1 to ${MOST_LINES}.`);
  return lines;
}

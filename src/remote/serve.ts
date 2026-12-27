// Speaks MCP over HTTP for hive remote, by the part of its Streamable HTTP that a
// server with no session and no stream needs: each POST has one message, and the
// answer to a request is one JSON object. Who may ask is checked before anything
// else of a request counts. Its tools only read.

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { inspect } from "node:util";
import { hiveVersion } from "../card/overview.ts";
import { HOST } from "../runner/reach.ts";
import { hasToken } from "../runner/serving.ts";
import { getCard } from "./card.ts";
import { listCards } from "./cards.ts";
import { ToolFailed, hiding, ownTokens, shown } from "./texts.ts";

/** The path that it answers at. */
export const MCP_PATH = "/mcp";

/** The versions of the protocol that it speaks, the newest last. */
const VERSIONS = ["2025-06-18", "2025-11-25"];

/** How large a message can be, in bytes. */
const LARGEST = 1024 * 1024;

/** One of the tools. */
interface Tool {
  /** What a client is told of it. */
  told: { name: string; description: string; inputSchema: object; annotations: { readOnlyHint: true } };
  /** What it does, to follow "couldn't". */
  does: string;
  /** What it gives for those arguments. Throws a ToolFailed that says why when it can't. */
  call: (given: unknown) => object;
}

const TOOLS: Tool[] = [
  {
    told: {
      name: "list_cards",
      description:
        "Lists the cards of every hive space, those that need the human first. Use it to say what is stuck, what asks something and what runs. A card's status is Stuck, No PR, Approve?, Asking, See PR, Working, On PR or Finished: the first five need the human. Its line says how it stands. unread has each space, repo or card that couldn't be read, with why, so cards may be missing there.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    does: "list the cards",
    call: (given) => {
      refuseArguments(given);
      return listCards();
    },
  },
  {
    told: {
      name: "get_card",
      description:
        "Gives how one hive card stands, with all that it asks the human or why it is stuck. Use it once you know which card is meant, such as from list_cards. It has what list_cards gives of the card, and: step, the step that it stands on; asks, all that it asks when its status is Asking or Approve?; stuck, why it is stuck, when its status is Stuck or No PR, and when it is Stuck at a step that didn't crash, also what its last step said; cost, what it has cost so far in US dollars; issueLink; and pullLink, which is there only while the card waits on its pull request and hive watches the repo, so a card with none can still have a pull request. Each is null when there is none, or when hive can't read what tells it. When several cards have the same issue, the name of its worktree can tell them apart, unless that is the same too.",
      inputSchema: {
        type: "object",
        properties: { card: { type: "string", description: "The card's issue, such as LAB-123 or #12, or the name of its worktree, as list_cards gives it." } },
        required: ["card"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
    },
    does: "read the card",
    call: (given) => getCard(cardIn(given)),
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
  if (method === "tools/list") return gives({ tools: TOOLS.map(({ told }) => told) });
  if (method !== "tools/call") return failed(200, known, NO_METHOD, "hive remote has no such method.");
  const tool = TOOLS.find(({ told }) => told.name === given.name);
  if (tool === undefined) return failed(200, known, BAD_PARAMS, `hive remote has no such tool. It has ${TOOLS.map(({ told }) => told.name).join(" and ")}.`);
  return gives(called(tool, given.arguments, says));
}

/** The result of a call of the tool with those arguments. */
function called({ does, call }: Tool, given: unknown, says: (text: string) => void): object {
  try {
    const found = call(given);
    return { content: [{ type: "text", text: JSON.stringify(found) }], structuredContent: found };
  } catch (error) {
    if (!(error instanceof ToolFailed)) says(`hive remote couldn't ${does}: ${inspect(error)}`);
    const why = error instanceof ToolFailed ? error.message : `hive couldn't ${does}. What hive remote prints says why.`;
    return { content: [{ type: "text", text: why }], isError: true };
  }
}

/** Throws a ToolFailed when list_cards is given any argument. */
function refuseArguments(given: unknown): void {
  if (given === undefined) return;
  if (!isObject(given)) throw new ToolFailed("list_cards takes no arguments, and was given some that are no JSON object.");
  const names = Object.keys(given);
  if (names.length > 0) throw new ToolFailed(shown(`list_cards takes no arguments, and was given ${names.join(", ")}.`, hiding(ownTokens(), [])));
}

/** The card that get_card is given. Throws a ToolFailed when that is no text, or it is given anything else. */
function cardIn(given: unknown): string {
  const { card, ...others } = isObject(given) ? given : {};
  const names = Object.keys(others);
  if (names.length > 0) throw new ToolFailed(shown(`get_card takes only card, and was also given ${names.join(", ")}.`, hiding(ownTokens(), [])));
  if (typeof card !== "string") throw new ToolFailed("get_card needs card as text: an issue such as LAB-123 or #12, or the name of a card's worktree.");
  return card;
}

function isObject(given: unknown): given is Record<string, unknown> {
  return typeof given === "object" && given !== null && !Array.isArray(given);
}

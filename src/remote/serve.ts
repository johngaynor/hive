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
import { listCards } from "./cards.ts";
import { listSpaces } from "./spaces.ts";
import { ToolFailed, hiding, ownTokens, shown } from "./texts.ts";

/** The path that it answers at. */
export const MCP_PATH = "/mcp";

/** The versions of the protocol that it speaks, the newest last. */
const VERSIONS = ["2025-06-18", "2025-11-25"];

/** How large a message can be, in bytes. */
const LARGEST = 1024 * 1024;

/** A tool: what a client is told of it, what it lists, for a text that says that it couldn't, and what gives that by its arguments. */
interface Tool {
  definition: { name: string; description: string; inputSchema: { type: "object"; properties: Record<string, object>; additionalProperties: false }; annotations: { readOnlyHint: true } };
  lists: string;
  call: (given: Record<string, unknown>) => object;
}

const TOOLS: Tool[] = [
  {
    definition: {
      name: "list_spaces",
      description:
        "Lists every hive space with its repos. Use it to say which spaces there are, and why one can't be used. why is null where hive finds nothing wrong with the space or the repo itself. A space's why holds for each of its repos that has no factory of its own, also where the repo's why is null. No card starts in a repo that is in more than one space, which why doesn't say.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    lists: "the spaces",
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
    lists: "the cards",
    call: ({ space }) => listCards(space),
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
  if (tool === undefined) return failed(200, known, BAD_PARAMS, `hive remote has no such tool. Its tools are ${TOOLS.map(({ definition }) => definition.name).join(" and ")}.`);
  return gives(called(tool, given.arguments, says));
}

/** The result of a call of the tool with those arguments. */
function called(tool: Tool, given: unknown, says: (text: string) => void): object {
  try {
    const found = tool.call(argumentsOf(tool, given));
    return { content: [{ type: "text", text: JSON.stringify(found) }], structuredContent: found };
  } catch (error) {
    if (!(error instanceof ToolFailed)) says(`hive remote couldn't list ${tool.lists}: ${inspect(error)}`);
    const why = error instanceof ToolFailed ? error.message : `hive couldn't list ${tool.lists}. What hive remote prints says why.`;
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

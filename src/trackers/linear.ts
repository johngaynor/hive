// Linear, read through its GraphQL API with a personal API key. The key is
// taken from the environment for the one request, and no message ever holds it.

import { HiveError } from "../error.ts";
import type { Issue, Tracker } from "./tracker.ts";

const API = "https://api.linear.app/graphql";
const KEY = "LINEAR_API_KEY";
const QUERY = "query ($id: String!) { issue(id: $id) { identifier title description url } }";
/** How long Linear gets to answer, in milliseconds. */
const PATIENCE = 30_000;

const NEW_KEY = `in Linear's settings, under Security & access, and put it in ${KEY}.`;

export const linear: Tracker = {
  example: "https://linear.app/acme/issue/LAB-123/export-orders",
  keys: [KEY],
  read({ hostname, pathname }) {
    const [, workspace, id] = /^\/([^/]+)\/issue\/(\w+-\d+)(?:\/[^/]*)?\/?$/.exec(pathname) ?? [];
    if (hostname !== "linear.app" || workspace === undefined || id === undefined) return null;
    return readIssue(workspace, id);
  },
};

/** The parts of Linear's answer that are read. Any of them can be missing. */
interface Answer {
  data?: { issue?: { identifier: string; title: string; description: string | null; url: string } | null } | null;
  errors?: { message?: string; extensions?: { code?: string } }[];
}

async function readIssue(workspace: string, id: string): Promise<Issue> {
  const key = process.env[KEY]?.trim() ?? "";
  if (key === "") throw new HiveError(`${KEY} isn't set, and hive reads Linear's issues with it. Create a key ${NEW_KEY}`);
  if (!/^[\x21-\x7e]+$/.test(key)) throw new HiveError(`${KEY} doesn't hold a key: it has spaces or other characters that no key has. Create a new one ${NEW_KEY}`);

  const { status, answer } = await ask(key, id);
  const error = answer.errors?.[0];
  if (status === 401 || error?.extensions?.code === "AUTHENTICATION_ERROR") {
    throw new HiveError(`Linear refused the key in ${KEY}. Create a new one ${NEW_KEY}`);
  }
  const issue = answer.data?.issue;
  if (!issue) {
    const reason = (error?.message ?? (status === 200 ? "it gave no issue" : `HTTP ${status}`)).replaceAll(key, "<the key>");
    throw new HiveError(`Linear couldn't give ${id}: ${reason}\nCheck the link, and that the account the key in ${KEY} belongs to can see the issue.`);
  }
  // Another workspace can have an issue of the same name, and a key reads only its own workspace.
  const found = new URL(issue.url).pathname.split("/")[1]!;
  if (found.toLowerCase() !== workspace.toLowerCase()) {
    throw new HiveError(`The key in ${KEY} is for the workspace ${found}, and the link is to ${workspace}. Use a key made in ${workspace}.`);
  }
  return { name: issue.identifier, title: issue.title, description: issue.description ?? "", link: issue.url };
}

async function ask(key: string, id: string): Promise<{ status: number; answer: Answer }> {
  let status: number;
  let text: string;
  try {
    const response = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: key },
      body: JSON.stringify({ query: QUERY, variables: { id } }),
      signal: AbortSignal.timeout(PATIENCE),
    });
    status = response.status;
    text = await response.text();
  } catch {
    // What went wrong isn't passed on, since fetch can quote the key.
    throw new HiveError("Couldn't reach Linear. Check your connection, and try again.");
  }
  try {
    return { status, answer: (JSON.parse(text) as Answer | null) ?? {} };
  } catch {
    return { status, answer: {} }; // Such as a web page that says Linear is down. The status says enough.
  }
}

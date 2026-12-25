// Settles the secrets and the MCP servers that a factory gives each worker, from
// the top of its factory.yaml, its workerDefaults and the worker, and tells what is
// wrong with them that the spec's schemas don't check. It reads no secret's value,
// and starts no server. The settings may have failed their schema, which tells of
// that itself, so what isn't as the schema has it is passed over here.

import { mapping } from "./schema.ts";

/** An MCP server, with the keys that the spec's schema has for one: a `command` with its `args` and `env`, or a `url` with its `headers`. */
export interface McpServer {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

/** The settings that a worker's secrets and MCP servers come from: the top of factory.yaml, its workerDefaults and the worker's own. */
interface Levels {
  top: unknown;
  defaults: unknown;
  worker: unknown;
}

/** One level's settings, and how a problem with them starts, such as `factory.yaml workerDefaults`. */
interface Level {
  where: string;
  settings: unknown;
}

/** The hosts that are this computer, as a URL has them. */
const HERE = ["localhost", "127.0.0.1", "[::1]"];

/** The secrets and the MCP servers that a worker comes to, those of the top first. The spec doesn't say what the top's do, so hive has them as Warp's docs do. */
export function settled(levels: Levels): { secrets: string[]; mcpServers: Record<string, McpServer> } {
  return { secrets: secretsOf(levels), mcpServers: Object.fromEntries(serversOf(levels)) };
}

/** What is wrong with the MCP servers of each level as they are written, first those of `top` and then those of each of `lower`, in its order: a name that the top has too, a secret where others can see it, and one that is sent over plain http. */
export function levelProblems(top: Level, lower: Level[]): string[] {
  const atTop = new Set(serversIn(mapping(top.settings)?.mcpServers).map(([name]) => name));
  return [top, ...lower].flatMap((level) =>
    serversIn(mapping(level.settings)?.mcpServers).flatMap(([name, server]) => {
      const its = `${level.where}: its MCP server ${name}`;
      const { command = "", args = [], url = "", headers = {} } = server;
      const host = plainHost(url);
      return [
        ...(level !== top && atTop.has(name) ? [`${its} is at the top of factory.yaml too, and nothing says which of the two counts`] : []),
        ...Object.entries({ command: [command], args, url: [url] }).flatMap(([key, texts]) => namedIn(texts).map((secret) => `${its} has the secret ${secret} in its ${key}, where ps would show it`)),
        ...(host === undefined ? [] : namedIn(Object.values(headers)).map((secret) => `${its} would send the secret ${secret} over http to ${host}`)),
      ];
    }),
  );
}

/** What is wrong with the secrets and the MCP servers that a worker comes to, whose problems start with `where`: a secret that a server is given and the worker doesn't have, and one that none of its servers uses. One that levelProblems tells of, such as in a `command`, counts as used, so that it has only that problem. */
export function settledProblems(where: string, levels: Levels): string[] {
  const secrets = secretsOf(levels);
  const servers = serversOf(levels); // With both of two that have one name, which levelProblems tells of, or the secret of one would be told as used by none.
  const lacking = servers.flatMap(([name, server]) =>
    secretsGiven(server)
      .filter((secret) => !secrets.includes(secret))
      .map((secret) => `${where}: its MCP server ${name} uses the secret ${secret}, which the worker doesn't have`),
  );
  const used = new Set(servers.flatMap(([, { command = "", args = [], env = {}, url = "", headers = {} }]) => namedIn([command, ...args, ...Object.values(env), url, ...Object.values(headers)])));
  return [...new Set([...lacking, ...secrets.filter((secret) => !used.has(secret)).map((secret) => `${where}: no MCP server of it uses its secret ${secret}`)])];
}

/** The names of the secrets that a server is given, in its `env` or its `headers`, each once. */
export function secretsGiven({ env = {}, headers = {} }: McpServer): string[] {
  return namedIn([...Object.values(env), ...Object.values(headers)]);
}

/** The host that the `url` of a server goes to, with its port unless that is the scheme's own, or null for one that can't be parsed. Nothing of such a url is given, since any part of it could be a password. */
export function hostOf(url: string): string | null {
  return URL.parse(url.trim())?.host ?? null;
}

/** What a worker comes to for `key`: what the top has, and then its own, or else that of workerDefaults. Its own takes the place of that also when it is empty. */
function given({ top, defaults, worker }: Levels, key: "secrets" | "mcpServers"): unknown[] {
  const own = mapping(worker) ?? {};
  return [mapping(top)?.[key], Object.hasOwn(own, key) ? own[key] : mapping(defaults)?.[key]];
}

function secretsOf(levels: Levels): string[] {
  return [...new Set(given(levels, "secrets").flatMap(textsIn))];
}

/** Each MCP server that a worker comes to, by its name, which two of them have when it is at the top and lower. */
function serversOf(levels: Levels): [name: string, server: McpServer][] {
  return given(levels, "mcpServers").flatMap(serversIn);
}

/** The servers in `written`, an `mcpServers`, each by its name and without another tool's `x-` keys. */
function serversIn(written: unknown): [name: string, server: McpServer][] {
  return Object.entries(mapping(written) ?? {}).flatMap(([name, read]): [string, McpServer][] => {
    const server = mapping(read);
    if (server === null) return [];
    const { command, args, env, url, headers } = server;
    return [[name, {
      ...(typeof command === "string" ? { command } : {}),
      ...(Array.isArray(args) ? { args: textsIn(args) } : {}),
      ...(mapping(env) === null ? {} : { env: textsBy(env) }),
      ...(typeof url === "string" ? { url } : {}),
      ...(mapping(headers) === null ? {} : { headers: textsBy(headers) }),
    }]];
  });
}

/** The texts in `written`, a list. */
function textsIn(written: unknown): string[] {
  return Array.isArray(written) ? written.filter((one) => typeof one === "string") : [];
}

/** The texts in `written`, a mapping, by their keys. */
function textsBy(written: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(mapping(written) ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** A `{{NAME}}` in a text, with the name as its group. */
const NAMED = /\{\{(.*?)\}\}/gs;

/** The name of each secret that `texts` have as `{{NAME}}`, once: all that is between the braces, as it is written, unless that is blank. */
function namedIn(texts: string[]): string[] {
  const names = texts.flatMap((text) => [...text.matchAll(NAMED)].map(([, name]) => name!));
  return [...new Set(names)].filter((name) => name.trim() !== "");
}

/** The text with the value of each secret in the place of its `{{NAME}}`, from `values`, which has them by their names. A `{{NAME}}` that isn't there stays, as one with a blank name does, and so does one in a value. */
export function filled(text: string, values: Map<string, string>): string {
  return text.replace(NAMED, (written, name: string) => values.get(name) ?? written);
}

/** The host that `url` goes to over plain http, or undefined for one of HERE and for any other url. One that can't be parsed isn't passed over, and nothing of it is given, as `hostOf` has it. */
function plainHost(url: string): string | undefined {
  if (!/^http:\/\/[^/]/i.test(url.trim())) return undefined;
  const host = URL.parse(url.trim())?.hostname ?? "a url that hive can't parse";
  return HERE.includes(host) ? undefined : host;
}

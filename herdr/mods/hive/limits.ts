// Prints how much of the Claude subscription's usage limits is used, as JSON,
// for the panel to draw. Claude Code asks for them with its own sign-in, as it
// does for /usage. That takes no tokens, and it keeps the answer for a few
// minutes, so asking it often doesn't ask Anthropic each time.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** How much of a limit is used. */
export interface Limit {
  /** In percent. */
  used: number;
  /** When it starts again from nothing, in ms since 1970, and as a person says it. */
  resetsAt: number;
  resets: string;
}

export interface Limits {
  /** When Anthropic gave these figures, in ms since 1970. With no connection, Claude Code gives the last ones it got. */
  asOf: number;
  /** Null when Claude Code gives no figure for it, such as when the subscription has no such limit now. */
  fiveHour: Limit | null;
  weekly: Limit | null;
}

/** What hive reads of Claude Code's answer. */
interface Answer {
  type: string;
  response: {
    subtype: string;
    error?: string;
    response?: {
      rate_limits_available: boolean;
      rate_limits: { five_hour?: Window | null; seven_day?: Window | null; seven_day_breakdown?: { as_of?: string } | null } | null;
    };
  };
}

interface Window {
  utilization: number | null;
  resets_at: string | null;
}

/** Without skip_behaviors, it also reads through all your sessions to say what used the most. */
const ASK = { type: "control_request", request_id: "limits", request: { subtype: "get_usage", skip_behaviors: true } };

/** No settings, tools or connectors, since all it does is answer. */
const ARGS = ["--print", "--input-format=stream-json", "--output-format=stream-json", "--verbose", "--no-session-persistence", "--setting-sources=", "--strict-mcp-config", "--tools="];

/** Reads what Claude Code prints. Gives null when it has no usage limits, as when it is signed out or works on an API key. */
export function limitsIn(output: string, now = new Date()): Limits | null {
  const line = output.split("\n").find((line) => line.includes('"control_response"'));
  if (line === undefined) throw new Error("Claude Code didn't say how much is used");
  const { subtype, error, response } = (JSON.parse(line) as Answer).response;
  if (subtype !== "success" || response === undefined) throw new Error(`Claude Code can't say how much is used: ${error ?? "it gave no reason"}`);
  if (!response.rate_limits_available) return null;
  const limits = response.rate_limits;
  if (limits === null) throw new Error("Claude Code couldn't get how much is used");
  const asOf = limits.seven_day_breakdown?.as_of;
  return {
    asOf: asOf === undefined ? now.getTime() : Date.parse(asOf),
    fiveHour: limitOf(limits.five_hour, now),
    weekly: limitOf(limits.seven_day, now),
  };
}

function limitOf(window: Window | null | undefined, now: Date): Limit | null {
  if (window == null || window.utilization === null || window.resets_at === null) return null;
  const resets = new Date(Math.round(Date.parse(window.resets_at) / 60_000) * 60_000); // It can be a moment before the hour.
  return { used: window.utilization, resetsAt: resets.getTime(), resets: clock(resets, now) };
}

/** Such as 3:40pm, with the weekday when it isn't today, and the date in place of that when it is today's weekday, a week from now. */
function clock(at: Date, now: Date): string {
  const minutes = at.getMinutes() === 0 ? "" : `:${String(at.getMinutes()).padStart(2, "0")}`;
  const time = `${at.getHours() % 12 || 12}${minutes}${at.getHours() < 12 ? "am" : "pm"}`;
  if (at.toDateString() === now.toDateString()) return time;
  const day = at.getDay() === now.getDay() ? ({ month: "short", day: "numeric" } as const) : ({ weekday: "short" } as const);
  return `${at.toLocaleDateString("en-US", day)} ${time}`;
}

async function read(): Promise<Limits | null> {
  const asking = promisify(execFile)("claude", ARGS, { timeout: 60_000 });
  asking.child.stdin!.on("error", () => {}); // It may end without reading this. How it ended says why.
  asking.child.stdin!.end(`${JSON.stringify(ASK)}\n`);
  const { stdout } = await asking.catch((error: NodeJS.ErrnoException & { stderr?: string }) => {
    if (error.code === "ENOENT") throw new Error("claude isn't installed, or isn't on your PATH");
    throw new Error(`Claude Code can't say how much is used: ${error.stderr?.trim().split("\n")[0] || "it gave no reason"}`);
  });
  return limitsIn(stdout);
}

if (import.meta.main) console.log(JSON.stringify(await read()));

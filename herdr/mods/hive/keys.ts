// Prints, as JSON, whether the macOS keychain has the key for Linear and the one
// for Anthropic, each as `{ set }`, or as `{ problem }` when it can't tell, and
// as `environment` whether LINEAR_API_KEY is set. The settings dialog runs this.
//
// It never reads a key from the keychain: it asks only for the item that would
// hold one. Nor does it print any of a key, or pass on what the keychain printed
// of the item.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ANTHROPIC_ITEM } from "../../../src/billing.ts";
import { LINEAR_ITEM, hasKeyInEnvironment } from "../../../src/trackers/linear.ts";

/** How long the keychain gets to answer, in milliseconds. settings.js waits for longer than this. */
const PATIENCE = 30_000;
/** What `security` ends with when there is no such item. */
const NO_ITEM = 44;

type Standing = { set: boolean } | { problem: string };

async function standingOf(item: string): Promise<Standing> {
  try {
    await promisify(execFile)("security", ["find-generic-password", "-s", item], { timeout: PATIENCE });
    return { set: true };
  } catch (error) {
    const { code, killed, stderr } = error as { code?: string | number | null; killed?: boolean; stderr?: string };
    if (code === NO_ITEM) return { set: false };
    if (code === "ENOENT") return { problem: "there is no security command, which only macOS has" };
    if (killed) return { problem: `it gave no answer in ${PATIENCE / 1000} seconds` };
    const said = stderr?.split("\n").map((line) => line.trim()).find(Boolean);
    return { problem: said ?? `security ended with ${code}` };
  }
}

const [linear, anthropic] = await Promise.all([standingOf(LINEAR_ITEM), standingOf(ANTHROPIC_ITEM)]);
console.log(JSON.stringify({ linear, anthropic, environment: hasKeyInEnvironment() }));

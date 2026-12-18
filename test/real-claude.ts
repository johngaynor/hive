// Checks with the real Claude Code what the tests can only check with a
// stand-in: which hooks run in a session, and that its agent follows the repo's
// CLAUDE.md. Run it by hand, with `node test/real-claude.ts`. It starts two short
// sessions in a repo of its own that it then removes, on your Claude sign-in or
// the account that ~/.hive/account names, or on your Anthropic API key when
// ~/.hive/billing says api.
// `hive test` doesn't run it. It can't use fake-claude.ts, which sets another
// home folder, where there is no sign-in.

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { END } from "../src/factory.ts";
import type { Factory, Step } from "../src/factory.ts";
import { runStep } from "../src/step.ts";
import { git } from "../src/store.ts";

const WORD = "MARMALADE";

const agent = (name: string) => ({ name, description: "", prompt: "You do one small step.", model: "" });
const step = (name: string, agent: string): Step => ({ name, agent, model: "sonnet", web: false, push: true, card: "", prompt: "Change nothing. Hand off one short sentence on what color the sky is.", inputs: "", outputs: "", gates: [], next: [{ step: END }] });
const factory: Factory = {
  name: "Real",
  repos: [],
  mainAgent: "main",
  agents: { main: agent("main"), reviewer: agent("reviewer") },
  first: "build",
  labelled: [],
  steps: { build: step("build", "main"), review: step("review", "reviewer") },
};

const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hive-real-")));
try {
  const [origin, checkout] = [path.join(folder, "origin.git"), path.join(folder, "repo")];
  /** The file that the hook of one side makes when it runs. */
  const ran = (side: string) => path.join(folder, `${side}-ran`);
  /** Commits a hook that makes that file, as the repo's only one. */
  const commitHook = (side: string) => {
    mkdirSync(path.join(checkout, ".claude"), { recursive: true });
    const hooks = { SessionStart: [{ hooks: [{ type: "command", command: `touch "${ran(side)}"` }] }] };
    writeFileSync(path.join(checkout, ".claude/settings.json"), JSON.stringify({ hooks }));
    git(checkout, "add", "--all");
    git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", `--message=The hook of ${side}`);
  };
  git(folder, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  git(folder, "init", "--quiet", "--initial-branch=main", checkout);
  git(checkout, "remote", "add", "origin", origin);
  writeFileSync(path.join(checkout, "CLAUDE.md"), `Start the text of every hand-off with the word ${WORD}.\n`);
  commitHook("default");
  git(checkout, "push", "--quiet", "origin", "main");
  git(checkout, "switch", "--quiet", "--create", "card/a-card");
  commitHook("card");

  for (const { name } of Object.values(factory.steps)) {
    for (const side of ["default", "card"]) rmSync(ran(side), { force: true });
    const { text } = await runStep(factory, factory.steps[name]!, { factory: "", card: "Say what color the sky is.", folder: checkout, handoffs: [] });
    const checks: [what: string, passed: boolean][] = [
      ["the hook on the card's branch didn't run", !existsSync(ran("card"))],
      ["the hook on the default branch ran", existsSync(ran("default"))],
      ["the agent followed CLAUDE.md", text.includes(WORD)],
    ];
    for (const [what, passed] of checks) {
      console.log(`${passed ? "pass" : "FAIL"}  ${name}: ${what}`);
      if (!passed) process.exitCode = 1;
    }
  }
} finally {
  rmSync(folder, { recursive: true });
}

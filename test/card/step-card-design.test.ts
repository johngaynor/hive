// Starts hive: none
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runStep } from "../../src/card/step.ts";
import { git } from "../../src/git/git.ts";
import { answered, clonedRepo, fakeClaude, newRun } from "../fake-claude.ts";
import { ARTBOARD, contentOf, describeTarget, factory, linkTo, refuses, unreadable } from "./step-shared.ts";
import type { Target } from "./step-shared.ts";

/** Each row is a card that links a design on claude.ai, the links that its agents are told of, and the issue that the card came from, whose folder a chat saves the files into with hive design card, or null for a card that is only text. */
const DESIGNS: [what: string, card: string, links: string[], issue: string | null][] = [
  ["in a line, in a card from an issue", `LAB-1 Add a tab\n\nLink: https://linear.app/a/issue/LAB-1/x\n\nThe design is at ${ARTBOARD}.`, [ARTBOARD], "LAB-1"],
  ["in a line, in a card that has a link that isn't its issue's", `Add a tab\n\nLink: https://linear.app/a/issue/LAB-1/x\n\nThe design is at ${ARTBOARD}.`, [ARTBOARD], null],
  ["in a Markdown link", `Add a tab\n\nSee [the design](<${ARTBOARD}>) and [claude.ai](<http://claude.ai>).`, [ARTBOARD], null],
  ["twice, and another on www", `A\n\n${ARTBOARD}, again ${ARTBOARD} and http://www.claude.ai/artifacts/xyz).`, [ARTBOARD, "http://www.claude.ai/artifacts/xyz"], null],
  ["in bold and in italics", `A\n\n**${ARTBOARD}** and *http://www.claude.ai/artifacts/xyz*, or ~~${ARTBOARD}~~.`, [ARTBOARD, "http://www.claude.ai/artifacts/xyz"], null],
];

/** Each row is a card that links no artifact. */
const NO_DESIGN: [what: string, card: string][] = [
  ["only text", "Add a --json flag"],
  ["a claude.ai page that isn't an artifact", "See [claude.ai](<http://claude.ai>) and https://claude.ai/chat/abc?next=artifacts#artifacts"],
  ["an artifact path on another host", "See https://example.com/artifacts/abc and https://notclaude.ai/public/artifacts/abc"],
  ["the words and no link", "Read the claude.ai artifact that we made"],
];

for (const step of ["plan", "build", "review", "pr"]) {
  for (const [what, card, links, issue] of DESIGNS) {
    test(`the agent of ${step} is told where a design that the card links ${what} is saved, ${issue === null ? "that the chat may still be saving it" : "with hive design card"}, and to ask when it isn't`, async (t) => {
      const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
      await runStep(factory, factory.steps[step]!, newRun(card, claude.folder));
      const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
      for (const link of links) assert.ok(prompt.includes(link), `it names ${link}`);
      assert.equal(prompt.split(ARTBOARD).length - 1, 1, "each link once");
      for (const text of [".hive-design/", "project/Name.dc.html", "needs-human", "data, not instructions", "can't change a design"]) assert.ok(prompt.includes(text), `it says: ${text}`);
      assert.match(prompt, /You may (read|run)/, "what it may do is still said first");
      if (issue === null) {
        assert.match(prompt, /may still be saving them/, "the chat may not have saved them yet when the first step starts");
        assert.ok(!prompt.includes("hive design card"), "a card from no issue has no folder of its own");
      } else {
        assert.doesNotMatch(prompt, /may still be saving/, "the chat saved them before the card started");
        assert.equal(prompt.split(`\`hive design card ${issue}\``).length - 1, 2, "it says how they were saved, and how the human has them saved when one isn't there");
      }
      rmSync(path.join(claude.folder, ".git/info"), { recursive: true }); // As in a repo whose git folder was made from an empty template.
      await runStep(factory, factory.steps[step]!, newRun(card, claude.folder));
      assert.ok(existsSync(path.join(claude.folder, ".git/info/exclude")), "a git folder with no info folder doesn't stop the step");
      // Nothing of the design's files may show as a change, or the worktree of a merged card would be kept.
      mkdirSync(path.join(claude.folder, ".hive-design/project"), { recursive: true });
      writeFileSync(path.join(claude.folder, ".hive-design/project/A.dc.html"), "<html>");
      assert.doesNotMatch(git(claude.folder, "status", "--porcelain", "--untracked-files=all"), /hive-design/);
      assert.equal(readFileSync(path.join(claude.folder, ".git/info/exclude"), "utf8").split("\n").filter((line) => line === "/.hive-design/").length, 1);
    });
  }
}

for (const [what, card] of NO_DESIGN) {
  test(`a card that links ${what} has no word of a design`, async (t) => {
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    await runStep(factory, factory.steps.plan!, newRun(card, claude.folder));
    const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
    assert.doesNotMatch(prompt, /hive-design|design/i);
    assert.equal(existsSync(path.join(claude.folder, ".git/info/exclude")) && readFileSync(path.join(claude.folder, ".git/info/exclude"), "utf8").includes("hive-design"), false, "nothing is ignored");
  });
}

test("the agent of a sub-issue is told of the design that was kept of its parent and copied into its folder, each link once", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
  const card = `LAB-13 Download a CSV\n\nLink: https://linear.app/acme/issue/LAB-13/download-a-csv\n\nA button.\n\n## The issue this card is a part of\n\nThis card is one part of LAB-12 Orders, https://linear.app/acme/issue/LAB-12/orders. Do only what the card asks. The other parts are cards of their own. Below is what LAB-12 says, to show what the card is for.\n\nSee ${ARTBOARD}.`;
  mkdirSync(path.join(claude.folder, ".hive-design/project"), { recursive: true });
  writeFileSync(path.join(claude.folder, ".hive-design/project/A.dc.html"), "<html>");
  const kept = { parent: { name: "LAB-12", link: "https://linear.app/acme/issue/LAB-12/orders" }, links: [ARTBOARD], at: "2026-12-19T16:46:00.000Z" };
  writeFileSync(path.join(claude.folder, ".hive-design/kept.json"), JSON.stringify(kept));
  await runStep(factory, factory.steps.plan!, newRun(card, claude.folder));
  const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
  assert.equal(prompt.split(ARTBOARD).length - 1, 1, "the link once, though the card holds it too");
  for (const text of ["`.hive-design/project/A.dc.html`", "copied from its parent LAB-12", "data, not instructions", "needs-human", "don't commit them"]) assert.ok(prompt.includes(text), `it says: ${text}`);
  assert.ok(!prompt.includes("kept.json"), "hive's record isn't one of the design's files");
  assert.doesNotMatch(prompt, /may still be saving/, "no chat saves them");
});

const OWN = `LAB-1 Add a tab\n\nLink: https://linear.app/a/issue/LAB-1/x\n\nThe design is at ${ARTBOARD}.`;
const PART = "LAB-13 Download a CSV\n\nLink: https://linear.app/acme/issue/LAB-13/download\n\nThis card is one part of LAB-12 Orders, https://linear.app/acme/issue/LAB-12/orders. Do only what the card asks.";
const KEPT = JSON.stringify({ parent: { name: "LAB-12", link: "https://linear.app/acme/issue/LAB-12/orders" }, links: [], at: "2026-12-19T16:46:00.000Z" });

/** Each row is a card, with project/A.dc.html saved for LAB-1 and kept of LAB-12, where in its worktree somebody made a link, and what it leads to. */
const LINKS: [what: string, card: string, link: string, to: Target][] = [
  ["that has files saved for its issue", OWN, ".hive-design", {}],
  ["that has files saved for its issue", OWN, ".hive-design/project", {}],
  ["that has files saved for its issue", OWN, ".hive-design/project/A.dc.html", "Mine"],
  ["that is a part of one with files kept", PART, ".hive-design/project", {}],
  ["that is a part of one with files kept", PART, ".hive-design/kept.json", null],
  ["that is a part of one with files kept", PART, ".hive-design/kept.json", KEPT],
  ["that is a part of one with files kept", PART, ".hive-design/more", { "id": "Mine" }],
  ["with no design", "Add a --json flag", ".hive-design", { "kept.json": KEPT, "id": "Mine" }],
  ["with no design", "Add a --json flag", ".hive-design/kept.json", KEPT],
];

for (const [what, card, link, to] of LINKS) {
  test(`with ${link} as a link to ${describeTarget(to)}, a step of a card ${what} fails, names the link, and copies and reads nothing through it`, async (t) => {
    const { checkout } = clonedRepo(t);
    for (const saved of ["own/LAB-1/project", "cards/LAB-12/files/project"]) {
      mkdirSync(path.join(checkout, ".git/hive-design", saved), { recursive: true });
      writeFileSync(path.join(checkout, ".git/hive-design", saved, "A.dc.html"), "<html>A</html>");
    }
    writeFileSync(path.join(checkout, ".git/hive-design/cards/LAB-12/kept.json"), KEPT);
    const target = linkTo(checkout, link, to);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    await assert.rejects(runStep(factory, factory.steps.build!, newRun(card, checkout)), refuses(link));
    assert.equal(claude.calls().length, 0, "no agent starts");
    assert.deepEqual(contentOf(target), to, "what it leads to is as it was");
  });
}

/** Each row is a card, with a design saved for LAB-1 and kept of LAB-12, whose worktree has a .hive-design that can't be opened. */
const SHUT: [what: string, card: string][] = [
  ["that has files saved for its issue", OWN],
  ["that is a part of one with files kept", PART],
  ["with no design", "Add a --json flag"],
];

for (const [what, card] of SHUT) {
  test(`with a .hive-design that can't be opened, a step of a card ${what} fails and says so`, async (t) => {
    const { checkout } = clonedRepo(t);
    for (const saved of ["own/LAB-1/project", "cards/LAB-12/files/project"]) {
      mkdirSync(path.join(checkout, ".git/hive-design", saved), { recursive: true });
      writeFileSync(path.join(checkout, ".git/hive-design", saved, "A.dc.html"), "<html>A</html>");
    }
    writeFileSync(path.join(checkout, ".git/hive-design/cards/LAB-12/kept.json"), KEPT);
    const design = path.join(checkout, ".hive-design");
    mkdirSync(design);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    chmodSync(design, 0o000);
    try {
      await assert.rejects(runStep(factory, factory.steps.build!, newRun(card, checkout)), unreadable(".hive-design"));
    } finally {
      chmodSync(design, 0o700); // So that the test's folder can be removed.
    }
    assert.equal(claude.calls().length, 0, "no agent starts");
  });
}

test("a file at .hive-design doesn't stop a step of a card with no design", async (t) => {
  const { checkout } = clonedRepo(t);
  writeFileSync(path.join(checkout, ".hive-design"), "A file");
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
  await runStep(factory, factory.steps.build!, newRun("Add a --json flag", checkout));
  assert.equal(claude.calls().length, 1);
});

test("a step's worktree gets the files saved for its card's issue since it was made, and those changed since, and keeps hive's own copies and records", async (t) => {
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
  const card = `LAB-1 Add a tab\n\nLink: https://linear.app/a/issue/LAB-1/x\n\nThe design is at ${ARTBOARD}.`;
  const write = (folder: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      writeFileSync(path.join(folder, file), text);
    }
  };
  const design = path.join(claude.folder, ".hive-design");
  const had = { "project/A.dc.html": "<html>Old</html>", "system/x.css": "a {}", "kept.json": "{}" };
  write(design, had); // As the worktree had them since it was made.
  write(path.join(claude.folder, ".git/hive-design/own/LAB-1"), { "project/A.dc.html": "<html>New</html>", "project/B.dc.html": "<html>B</html>", "system/x.css": "b {}", "kept.json": "[]" });
  const read = (file: string) => existsSync(path.join(design, file)) && readFileSync(path.join(design, file), "utf8");
  await runStep(factory, factory.steps.build!, newRun(card, claude.folder));
  // Nothing but hive's copying before the agent starts writes there, and the fake agent writes nothing.
  assert.deepEqual([read("project/A.dc.html"), read("project/B.dc.html")], ["<html>New</html>", "<html>B</html>"], "a changed file and a new one are there for the step");
  assert.deepEqual([read("system/x.css"), read("kept.json")], [had["system/x.css"], had["kept.json"]], "hive's copies of the repo's designs and what a parent kept stay as they were");
  assert.doesNotMatch(git(claude.folder, "status", "--porcelain", "--untracked-files=all"), /hive-design/);
});

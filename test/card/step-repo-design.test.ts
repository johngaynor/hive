// Starts hive: none
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runStep } from "../../src/card/step.ts";
import { git } from "../../src/git/git.ts";
import { answered, clonedRepo, fakeClaude, inSpace, linkSecondRepo, newRun } from "../fake-claude.ts";
import { ARTBOARD, CARD, contentOf, describeTarget, factory, linkTo, refuses, unreadable } from "./step-shared.ts";
import type { Target } from "./step-shared.ts";

const PROTOTYPES = "https://claude.ai/design/p/abc/artifact/prototypes";

/** A copy of the prototypes doc that a worktree has already: what its file holds, and when it was saved, or null where hive didn't record that, as before it did. */
interface HadCopy {
  text: string;
  at: string | null;
}

const SYSTEM = "https://claude.ai/design/p/abc/artifact/system";

const ONLY_PROTOTYPES = `design:\n  prototypes: ${PROTOTYPES}\n`;
const WITH_SYSTEM = `design:\n  system: ${SYSTEM}\n  prototypes: ${PROTOTYPES}\n`;

/** Each row is the hive.yaml that the repo commits, whether the designs that it names are saved, the card, which may link a design of its own as well, the copy of the prototypes doc that the worktree has already, if any, and when the copy that the agent has was saved, as it is told. */
const REPO_DESIGNS: [what: string, yaml: string, saved: boolean, card: string, had: HadCopy | null, when: string | null][] = [
  ["its prototypes doc, saved", ONLY_PROTOTYPES, true, "Add a tab", null, "2026-12-19 16:46 UTC"],
  ["its prototypes doc, not saved", ONLY_PROTOTYPES, false, "Add a tab", null, null],
  ["its prototypes doc, saved, beside a design that the card links", ONLY_PROTOTYPES, true, `Add a tab\n\nThe design is at ${ARTBOARD}.`, null, "2026-12-19 16:46 UTC"],
  ["its prototypes doc, saved again after its worktree got a copy", ONLY_PROTOTYPES, true, "Add a tab", { text: "<html>Old</html>", at: "2026-12-18T09:05:00.000Z" }, "2026-12-18 09:05 UTC"],
  ["its prototypes doc, copied in before hive recorded when it was saved", ONLY_PROTOTYPES, true, "Add a tab", { text: "<html>Old</html>", at: null }, "at a time that isn't known"],
  ["its design system and prototypes doc, saved", WITH_SYSTEM, true, "Add a tab", null, "2026-12-19 16:46 UTC"],
  ["its design system and prototypes doc, not saved", WITH_SYSTEM, false, "Add a tab", null, null],
];

for (const step of ["build", "review"]) {
  for (const [what, yaml, saved, card, had, when] of REPO_DESIGNS) {
    test(`the agent of ${step} is told of the repo's designs, ${what}, with when its copy was saved, and a copy that its worktree lacks is made`, async (t) => {
      const { checkout, commitToOrigin } = clonedRepo(t);
      const system = yaml.includes("system:");
      commitToOrigin("hive.yaml", yaml);
      const folder = path.join(path.dirname(checkout), "card");
      git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder); // As a worktree made before the design was saved.
      if (had !== null) {
        mkdirSync(path.join(folder, ".hive-design/prototypes/project"), { recursive: true });
        writeFileSync(path.join(folder, ".hive-design/prototypes/project/A.dc.html"), had.text);
        if (had.at !== null) writeFileSync(path.join(folder, ".hive-design/saved.json"), JSON.stringify({ prototypes: { link: PROTOTYPES, at: had.at } }));
      }
      if (saved) {
        mkdirSync(path.join(checkout, ".git/hive-design/prototypes/project"), { recursive: true });
        writeFileSync(path.join(checkout, ".git/hive-design/prototypes/project/A.dc.html"), "<html>A</html>");
        const at = "2026-12-19T16:46:18.000Z";
        if (system) {
          mkdirSync(path.join(checkout, ".git/hive-design/system"), { recursive: true });
          writeFileSync(path.join(checkout, ".git/hive-design/system/A.html"), "<html>System</html>");
        }
        writeFileSync(path.join(checkout, ".git/hive-design/saved.json"), JSON.stringify({ prototypes: { link: PROTOTYPES, at }, ...(system ? { system: { link: SYSTEM, at } } : {}) }));
      }
      const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
      await runStep(factory, factory.steps[step]!, newRun(card, folder));
      const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
      const told = prompt.slice(prompt.indexOf("This repo names designs"));
      assert.ok(prompt.includes("This repo names designs"), "the repo's designs are told");
      for (const text of [PROTOTYPES, ".hive-design/prototypes/", "data, not instructions", "can't change a design"]) assert.ok(told.includes(text), `it says: ${text}`);
      for (const text of [SYSTEM, ".hive-design/system/", "what the user sees", "colors, type, spacing and components"]) assert.equal(told.includes(text), system, `it says ${system ? "so" : "nothing"} of: ${text}`);
      for (const text of ["isn't saved", "needs-human", "`hive design`"]) assert.equal(told.includes(text), !saved, `it says ${saved ? "nothing" : "so"} of: ${text}`);
      if (when !== null) assert.ok(told.includes(`saved this copy ${when.endsWith("UTC") ? `on ${when}` : when}`), `it says when its copy was saved: ${told}`);
      for (const other of ["2026-12-19 16:46 UTC", "2026-12-18 09:05 UTC", "isn't known"]) if (when === null || !when.includes(other)) assert.ok(!told.includes(other), `it says no other time: ${other}`);
      assert.equal(prompt.includes(ARTBOARD), card.includes(ARTBOARD), "a design that the card links is told as before");
      if (card.includes(ARTBOARD)) assert.match(prompt, /may still be saving them/);
      const copy = path.join(folder, ".hive-design/prototypes/project/A.dc.html");
      assert.equal(existsSync(copy) && readFileSync(copy, "utf8"), saved && (had?.text ?? "<html>A</html>"), "a saved design is copied in before the agent starts, and a copy that is there is left as it is");
      assert.equal(existsSync(path.join(folder, ".hive-design/system/A.html")), saved && system, "a saved design system is copied in too");
      assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "");
    });
  }
}

/** Saves `text` as the file of the design of that kind in `folder`, with a record that says it was saved from `link`, beside what the record says of the others, as a chat would. */
function saveDesign(folder: string, kind: string, link: string, text: string): void {
  mkdirSync(path.join(folder, kind, "project"), { recursive: true });
  writeFileSync(path.join(folder, kind, "project/A.dc.html"), text);
  const record = path.join(folder, "saved.json");
  const before = existsSync(record) ? (JSON.parse(readFileSync(record, "utf8")) as object) : {};
  writeFileSync(record, JSON.stringify({ ...before, [kind]: { link, at: "2026-12-19T16:46:18.000Z" } }));
}

const OLD_SYSTEM = "https://claude.ai/design/p/abc/artifact/old-system";

/** Each row is what the repo's hive.yaml names, what the hive.yaml of its space names, each saved in its own folder with its own text, and, for each kind, whose design the agent is told and gets a copy of, and whether the space has a second repo. OLD_SYSTEM is the link that loses, whoever names it. */
const SPACE_DESIGNS: [what: string, repo: string, space: string, got: Record<string, "repo" | "space" | null>, opens: string, twoRepos?: true][] = [
  ["the space names both", "commands: []\n", WITH_SYSTEM, { system: "space", prototypes: "space" }, "This repo's space names designs"],
  ["the space names a system design that the repo names another link for", `design:\n  system: ${OLD_SYSTEM}\n`, `design:\n  system: ${SYSTEM}\n`, { system: "space", prototypes: null }, "This repo's space names designs"],
  ["the space names prototypes and the repo names system", `design:\n  system: ${SYSTEM}\n`, ONLY_PROTOTYPES, { system: "repo", prototypes: "space" }, "This repo and its space name designs"],
  [
    "the space has two repos and names prototypes, and another link for the system design that the repo names",
    `design:\n  system: ${SYSTEM}\n`,
    `design:\n  system: ${OLD_SYSTEM}\n  prototypes: ${PROTOTYPES}\n`,
    { system: "repo", prototypes: "space" },
    "This repo and its space name designs",
    true,
  ],
];

for (const step of ["build", "review"]) {
  for (const [what, repoYaml, spaceYaml, got, opens, twoRepos] of SPACE_DESIGNS) {
    test(`the agent of ${step} is told of and gets a copy of the ${twoRepos ? "repo's designs over the space's" : "space's designs over the repo's"}, when ${what}`, async (t) => {
      const { checkout, commitToOrigin } = clonedRepo(t, { space: false });
      const space = inSpace(t, checkout, { file: `factory: default\n${spaceYaml}`, factories: ["default"] });
      if (twoRepos) linkSecondRepo(t, space, checkout);
      commitToOrigin("hive.yaml", repoYaml);
      const folder = path.join(path.dirname(checkout), "card");
      git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder);
      const links: Record<string, string> = { system: SYSTEM, prototypes: PROTOTYPES };
      // Each folder has a saved copy of each kind, so that only which one is named decides which is copied.
      const linkIn = (yaml: string, kind: string) => (kind === "system" && yaml.includes(OLD_SYSTEM) ? OLD_SYSTEM : links[kind]!);
      for (const kind of ["system", "prototypes"]) {
        saveDesign(path.join(space, "design"), kind, linkIn(spaceYaml, kind), `<html>space ${kind}</html>`);
        saveDesign(path.join(checkout, ".git/hive-design"), kind, linkIn(repoYaml, kind), `<html>repo ${kind}</html>`);
      }
      const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
      await runStep(factory, factory.steps[step]!, newRun("Add a tab", folder));
      const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
      assert.ok(prompt.includes(opens), `it says who names them: ${opens}`);
      const told = prompt.slice(prompt.indexOf(opens)).split("\n\n")[0]!;
      assert.ok(!prompt.includes(OLD_SYSTEM), "the link that the other wins over is told nowhere");
      for (const [kind, whose] of Object.entries(got)) {
        const copy = path.join(folder, ".hive-design", kind, "project/A.dc.html");
        assert.equal(existsSync(copy) && readFileSync(copy, "utf8"), whose !== null && `<html>${whose} ${kind}</html>`, `the ${kind} copy comes from the ${whose}'s folder`);
        assert.equal(told.includes(links[kind]!), whose !== null, `${kind}'s link is told`);
        const name = kind === "system" ? "design system" : "prototypes doc";
        if (whose !== null) assert.ok(told.includes(`${whose === "space" ? "The space's" : "Its"} ${name}, \`${links[kind]}\`, is saved in \`.hive-design/${kind}/\``), `it says whose ${kind} it is: ${told}`);
      }
      if (step === "review" && got.system !== null) assert.match(prompt, /against the repo's design system, in `\.hive-design\/system\/`/);
      assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "");
    });
  }
}

/** Each row is where in the worktree of a card, in a repo that names a saved prototypes doc, somebody made a link, and the files in the folder that it leads to, the text of the file that it leads to, or null where nothing is there. */
const LINKS: [link: string, to: Target][] = [
  [".hive-design", {}],
  [".hive-design", { "prototypes/project/A.dc.html": "<html>Mine</html>" }],
  [".hive-design", null],
  [".hive-design/prototypes", {}],
  [".hive-design/saved.json", "{}"],
  [".hive-design/saved.json.new", "Mine"],
];

for (const [link, to] of LINKS) {
  test(`with ${link} as a link to ${describeTarget(to)}, a step fails, names the link, and copies no design through it`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", ONLY_PROTOTYPES);
    const folder = path.join(path.dirname(checkout), "card");
    git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder);
    saveDesign(path.join(checkout, ".git/hive-design"), "prototypes", PROTOTYPES, "<html>A</html>");
    const target = linkTo(folder, link, to);
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("Add a tab", folder)), refuses(link));
    assert.equal(claude.calls().length, 0, "no agent starts");
    assert.deepEqual(contentOf(target), to, "what it leads to is as it was");
  });
}

/** Each row is which part of the way to a repo's saved prototypes doc, in the git folder that its agents can write, is a link, and what of the design is in the folder that it leads to. */
const SAVED_LINKS: [link: string, holds: string][] = [
  ["hive-design/prototypes", "prototypes"],
  ["hive-design", "."],
];

for (const [link, holds] of SAVED_LINKS) {
  test(`with ${link} in git's folder as a link, a step fails, names the link, and copies nothing of what it leads to`, async (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", ONLY_PROTOTYPES);
    const folder = path.join(path.dirname(checkout), "card");
    git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder);
    const elsewhere = path.join(path.dirname(checkout), "elsewhere");
    saveDesign(elsewhere, "prototypes", PROTOTYPES, "Mine");
    if (holds !== ".") {
      mkdirSync(path.join(checkout, ".git/hive-design"));
      writeFileSync(path.join(checkout, ".git/hive-design/saved.json"), readFileSync(path.join(elsewhere, "saved.json")));
    }
    symlinkSync(path.join(elsewhere, holds), path.join(checkout, ".git", link));
    const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("Add a tab", folder)), refuses(link));
    assert.equal(claude.calls().length, 0, "no agent starts");
    assert.equal(existsSync(path.join(folder, ".hive-design")), false, "nothing is copied in");
  });
}

test("with a .hive-design that can't be opened, a step in a repo that names a design fails and says so", async (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  commitToOrigin("hive.yaml", ONLY_PROTOTYPES);
  const design = path.join(checkout, ".hive-design");
  mkdirSync(design);
  const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
  chmodSync(design, 0o000);
  try {
    await assert.rejects(runStep(factory, factory.steps.build!, newRun("Add a tab", checkout)), unreadable(".hive-design"));
  } finally {
    chmodSync(design, 0o700); // So that the test's folder can be removed.
  }
  assert.equal(claude.calls().length, 0, "no agent starts");
});

test("a design that the user saved through a link of theirs to a folder elsewhere is copied in as files, and the next step takes the copy", async (t) => {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout, { file: `factory: default\n${ONLY_PROTOTYPES}`, factories: ["default"] });
  const folder = path.join(path.dirname(checkout), "card");
  git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder);
  const elsewhere = path.join(path.dirname(checkout), "designs");
  saveDesign(elsewhere, "prototypes", PROTOTYPES, "<html>A</html>");
  mkdirSync(path.join(space, "design"));
  symlinkSync(path.join(elsewhere, "prototypes"), path.join(space, "design/prototypes"));
  writeFileSync(path.join(space, "design/saved.json"), readFileSync(path.join(elsewhere, "saved.json")));
  const done = answered("s1", { status: "done", handoff: "Done." });
  const claude = fakeClaude(t, [done, done]);
  for (const step of ["plan", "build"]) await runStep(factory, factory.steps[step]!, newRun("Add a tab", folder));
  assert.equal(claude.calls().length, 2);
  assert.ok(lstatSync(path.join(folder, ".hive-design/prototypes")).isDirectory(), "the copy is a folder, not a link");
  assert.equal(readFileSync(path.join(folder, ".hive-design/prototypes/project/A.dc.html"), "utf8"), "<html>A</html>");
});

/** Each row is whether the prototypes doc is saved, a card that links an artboard of it, and may link a design of its own as well, and whether the doc is named by the hive.yaml of the repo's space, and saved in its folder, in place of the repo's own. */
const PROTOTYPE_ARTBOARDS: [what: string, saved: boolean, card: string, bySpace?: true][] = [
  ["saved", true, `Build the tab\n\nThe design is at ${PROTOTYPES}#artboard-A.`],
  ["not saved", false, `Build the tab\n\nSee [the artboard](<${PROTOTYPES}#artboard-A>).`],
  ["saved, beside a design of its own", true, `Build the tab\n\nThe design is at ${PROTOTYPES}#artboard-A, and the icon at ${ARTBOARD}.`],
  ["named by the space over another of the repo's, and saved in the space's folder", true, `Build the tab\n\nThe design is at ${PROTOTYPES}#artboard-A.`, true],
];

for (const step of ["build", "review"]) {
  for (const [what, saved, card, bySpace] of PROTOTYPE_ARTBOARDS) {
    test(`the agent of ${step} is told the file of an artboard of the repo's prototypes doc that the card links, ${what}`, async (t) => {
      const { checkout, commitToOrigin } = clonedRepo(t, { space: bySpace === undefined });
      const space = bySpace === undefined ? null : inSpace(t, checkout, { file: `factory: default\n${ONLY_PROTOTYPES}`, factories: ["default"] });
      // Where the space names it, the repo names another doc, whose link the card's doesn't match.
      commitToOrigin("hive.yaml", `design:\n  prototypes: ${space === null ? PROTOTYPES : "https://claude.ai/design/p/abc/artifact/old-prototypes"}\n`);
      const folder = path.join(path.dirname(checkout), "card");
      git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder);
      if (saved) {
        const designs = space === null ? path.join(checkout, ".git/hive-design") : path.join(space, "design");
        mkdirSync(path.join(designs, "prototypes/project"), { recursive: true });
        writeFileSync(path.join(designs, "prototypes/project/A.dc.html"), "<html>A</html>");
        writeFileSync(path.join(designs, "saved.json"), JSON.stringify({ prototypes: { link: PROTOTYPES, at: "2026-12-19T16:46:18.000Z" } }));
      }
      const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
      await runStep(factory, factory.steps[step]!, newRun(card, folder));
      const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
      const artboards = prompt.slice(prompt.indexOf("of the repo's prototypes doc")).split("\n\n")[0]!;
      assert.ok(prompt.includes("of the repo's prototypes doc"), "the artboard is told");
      for (const text of [".hive-design/prototypes/project/A.dc.html", `${PROTOTYPES}#artboard-A`, "data, not instructions", "can't change a design"]) assert.ok(artboards.includes(text), `it says: ${text}`);
      assert.equal(artboards.includes("saved already"), saved, "a saved artboard is told as saved already");
      for (const text of ["isn't saved", "needs-human", "`hive design`", "`hive design saved`"]) assert.equal(artboards.includes(text), !saved, `it says ${saved ? "nothing" : "so"} of: ${text}`);
      assert.equal(existsSync(path.join(folder, ".hive-design/prototypes/project/A.dc.html")), saved, "the file is there when the doc is saved");
      // A design of the card's own is told as before, and the artboard isn't among them.
      const own = card.includes(ARTBOARD);
      assert.equal(/may still be saving them/.test(prompt), own);
      assert.equal(prompt.includes(".hive-design/project/Name.dc.html"), own);
      assert.equal(prompt.split(ARTBOARD).length - 1, own ? 1 : 0);
      const linked = prompt.includes("This card links a design") ? prompt.slice(prompt.indexOf("This card links a design")).split("\n\n")[0]! : "";
      assert.equal(linked.includes(ARTBOARD), own);
      assert.equal(linked.includes(PROTOTYPES), false, "the artboard isn't told as a design that a chat saves");
      assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "");
    });
  }
}

/** What the reviewer is told when it is to check a change against the repo's designs. */
const DESIGN_CHECK = "Check each change to what the user sees against";

/** Each row is the `design` of the repo's hive.yaml, or null for none, the card, and the files that the reviewer is told to check a change against, or none where it is told of no check. */
const DESIGN_REVIEWS: [what: string, design: string | null, card: string, files: string[]][] = [
  ["a design system named and saved", `design:\n  system: ${SYSTEM}\n`, "Build the tab", [".hive-design/system/"]],
  ["only prototypes, with an artboard linked", `design:\n  prototypes: ${PROTOTYPES}\n`, `Build the tab\n\nThe design is at ${PROTOTYPES}#artboard-A.`, [".hive-design/prototypes/project/A.dc.html"]],
  ["only prototypes, with no artboard linked", `design:\n  prototypes: ${PROTOTYPES}\n`, `Build the tab\n\nThe doc is at ${PROTOTYPES}.`, []],
  ["no design", null, "Build the tab", []],
];

for (const step of ["build", "review"]) {
  for (const [what, design, card, files] of DESIGN_REVIEWS) {
    const checks = step === "review" && files.length > 0;
    test(`the agent of ${step}, in a repo with ${what}, is ${checks ? "" : "not "}told to check the change against the design`, async (t) => {
      const { checkout, commitToOrigin } = clonedRepo(t);
      if (design !== null) commitToOrigin("hive.yaml", design);
      const folder = path.join(path.dirname(checkout), "card");
      git(checkout, "worktree", "add", "--quiet", "-b", CARD, folder);
      const saved = { system: { link: SYSTEM, at: "2026-12-19T16:46:18.000Z" }, prototypes: { link: PROTOTYPES, at: "2026-12-19T16:46:18.000Z" } };
      mkdirSync(path.join(checkout, ".git/hive-design/system"), { recursive: true });
      writeFileSync(path.join(checkout, ".git/hive-design/system/colors.css"), ":root { --ink: #111; }");
      mkdirSync(path.join(checkout, ".git/hive-design/prototypes/project"), { recursive: true });
      writeFileSync(path.join(checkout, ".git/hive-design/prototypes/project/A.dc.html"), "<html>A</html>");
      writeFileSync(path.join(checkout, ".git/hive-design/saved.json"), JSON.stringify(saved));
      const claude = fakeClaude(t, [answered("s1", { status: "done", handoff: "Done." })]);
      await runStep(factory, factory.steps[step]!, newRun(card, folder));
      const prompt = claude.calls()[0]!.args.find((arg) => arg.startsWith("--append-system-prompt="))!;
      assert.equal(prompt.includes(DESIGN_CHECK), checks, `it is ${checks ? "" : "not "}told of the check`);
      if (!checks) return;
      const check = prompt.slice(prompt.indexOf(DESIGN_CHECK)).split("\n\n")[0]!;
      for (const text of [...files, "colors, type, spacing and components", "**Important**", "names the file of the design"]) assert.ok(check.includes(text), `it says: ${text}`);
      for (const file of [".hive-design/system/", ".hive-design/prototypes/"]) assert.equal(check.includes(file), files.some((told) => told.startsWith(file)), `it names ${file} only when it is to check against it`);
    });
  }
}

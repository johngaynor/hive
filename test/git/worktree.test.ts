// Starts hive: none
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { keepDesign, keptDesignFolder, ownDesignFolder } from "../../src/repo/design.ts";
import { HiveError } from "../../src/error.ts";
import { fileOf, git, ignoreFolder } from "../../src/git/git.ts";
import { cardName, dropWorktree, makeWorktree, pullDefaultBranch, removeWorktree } from "../../src/git/worktree.ts";
import { REAL_COMMANDS, TAMPERED, clonedRepo, modeOf, setEnv, tamperedRepo } from "../fake-claude.ts";

const CARD = "Add a --json flag";
const BRANCH = "card/add-a-json-flag";

test("a card starts from the latest of origin's default branch, and leaves the checkout alone", (t) => {
  const { checkout, commitToOrigin } = clonedRepo(t);
  git(checkout, "switch", "--quiet", "--create", "mine");
  writeFileSync(path.join(checkout, "notes.txt"), "Not committed");
  const state = () => [git(checkout, "branch", "--show-current"), git(checkout, "rev-parse", "HEAD"), git(checkout, "status", "--porcelain")];
  const before = state();
  const latest = commitToOrigin();

  const { folder, branch } = makeWorktree(checkout, CARD);
  assert.equal(folder, path.join(`${checkout}-worktrees`, "add-a-json-flag"));
  assert.equal(branch, BRANCH);
  assert.equal(git(folder, "branch", "--show-current"), BRANCH);
  assert.equal(git(folder, "rev-parse", "HEAD"), latest);
  assert.equal(git(folder, "status", "--porcelain"), "");
  assert.deepEqual(state(), before);

  const beside = path.join(`${checkout}-worktrees`, "another-card");
  assert.equal(makeWorktree(folder, "Another card").folder, beside, "a card started from a card's worktree goes beside it");
});

const PROTOTYPES = "https://claude.ai/artifacts/prototypes";
const AT = "2026-12-19T16:46:18.000Z";

/** Each row is what saved.json records of the saved prototypes doc, and whether a card's worktree gets a copy of it then. */
const COPIES: [what: string, recorded: object | null, copied: boolean][] = [
  ["recorded for the link that hive.yaml names", { prototypes: { link: PROTOTYPES, at: AT } }, true],
  ["recorded for a link that hive.yaml no longer names", { prototypes: { link: "https://claude.ai/artifacts/old", at: AT } }, false],
  ["with nothing recorded", null, false],
];

for (const [what, recorded, copied] of COPIES) {
  test(`a card's worktree ${copied ? "gets a copy, with when it was saved," : "gets no copy"} of a saved design ${what}, and git leaves it alone`, (t) => {
    const { checkout, commitToOrigin } = clonedRepo(t);
    commitToOrigin("hive.yaml", `design:\n  system: https://claude.ai/artifacts/system\n  prototypes: ${PROTOTYPES}\n`);
    const saved = path.join(checkout, ".git/hive-design/prototypes/project");
    mkdirSync(saved, { recursive: true });
    writeFileSync(path.join(saved, "A.dc.html"), "<html>A</html>");
    if (recorded !== null) writeFileSync(path.join(checkout, ".git/hive-design/saved.json"), JSON.stringify(recorded));

    const { folder } = makeWorktree(checkout, CARD);
    const copy = path.join(folder, ".hive-design/prototypes/project/A.dc.html");
    assert.equal(existsSync(copy) && readFileSync(copy, "utf8"), copied && "<html>A</html>");
    const record = path.join(folder, ".hive-design/saved.json");
    assert.deepEqual(existsSync(record) && JSON.parse(readFileSync(record, "utf8")), copied && { prototypes: { link: PROTOTYPES, at: AT } }, "the copy's link and time go with it");
    assert.equal(existsSync(path.join(folder, ".hive-design/system")), false, "a design that isn't saved isn't copied");
    assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "");
  });
}

const DESIGN = "https://claude.ai/public/artifacts/abc#artboard-A";
const PARENT = "LAB-12 Orders\n\nLink: https://linear.app/acme/issue/LAB-12/orders\n\n";

/** Each row is what is saved in `.hive-design/` of the worktree of a card that is broken down, besides the repo's designs and their record, and what is kept of it. */
const KEEPS: [what: string, own: Record<string, string>, kept: string[]][] = [
  ["with files of its own keeps them, and not the repo's designs", { "project/A.dc.html": "<html>A</html>", "project/styles.css": "a {}" }, ["project/A.dc.html", "project/styles.css"]],
  ["with only the repo's designs keeps nothing", {}, []],
];

for (const [what, own, kept] of KEEPS) {
  test(`a card that is broken down ${what}`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, CARD);
    const design = path.join(folder, ".hive-design");
    const files = { ...own, "system/S.html": "<html>S</html>", "prototypes/project/P.dc.html": "<html>P</html>", "saved.json": "{}" };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(design, file)), { recursive: true });
      writeFileSync(path.join(design, file), text);
      chmodSync(path.join(design, file), 0o644); // Whatever the umask is.
    }
    const card = `${PARENT}See ${DESIGN} and ${PROTOTYPES}.`;
    keepDesign({ card, folder }, { prototypes: PROTOTYPES });

    const folderOf = keptDesignFolder(checkout, "LAB-12");
    assert.ok(folderOf.endsWith(path.join(".git", "hive-design", "cards", "LAB-12")), "in the folder that all of the repo's worktrees share");
    if (kept.length === 0) return assert.equal(existsSync(folderOf), false, "nothing is kept");
    const keptFiles = readdirSync(path.join(folderOf, "files"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    assert.deepEqual(keptFiles.map((entry) => path.relative(path.join(folderOf, "files"), path.join(entry.parentPath, entry.name))).sort(), kept);
    const record = JSON.parse(readFileSync(path.join(folderOf, "kept.json"), "utf8"));
    assert.deepEqual({ ...record, at: undefined }, { parent: { name: "LAB-12", link: "https://linear.app/acme/issue/LAB-12/orders" }, links: [DESIGN], at: undefined }, "the card's designs, not the repo's prototypes doc");
    assert.ok(!Number.isNaN(Date.parse(record.at)));
    const all = readdirSync(folderOf, { recursive: true, withFileTypes: true }).map((entry) => ({ at: path.join(entry.parentPath, entry.name), isFolder: entry.isDirectory() }));
    const modes = [{ at: folderOf, isFolder: true }, ...all].map(({ at, isFolder }) => ({ at, isFolder, mode: modeOf(at).toString(8) }));
    assert.deepEqual(modes, modes.map((one) => ({ ...one, mode: one.isFolder ? "700" : "600" })), "only the user can read what is kept");

    writeFileSync(path.join(design, "project/A.dc.html"), "<html>Changed</html>");
    keepDesign({ card, folder }, { prototypes: PROTOTYPES });
    assert.equal(readFileSync(path.join(folderOf, "files/project/A.dc.html"), "utf8"), "<html>A</html>", "what was kept before stays as it is");
  });
}

/** Each row is what of the worktree of a card that is broken down stops hive from keeping its design, how it comes to be so, with a folder elsewhere that has the file id, and what hive says of it. */
const NOT_KEPT: [at: string, what: string, make: (at: string, elsewhere: string) => void, says: RegExp][] = [
  [".hive-design", "a link to a folder", (at, elsewhere) => symlinkSync(elsewhere, at), /is a link, .*Remove it\./],
  [".hive-design/project", "a link to a folder", (at, elsewhere) => symlinkSync(elsewhere, at), /is a link, .*Remove it\./],
  [".hive-design/project/A.dc.html", "a link to a file", (at, elsewhere) => symlinkSync(path.join(elsewhere, "id"), at), /is a link, .*Remove it\./],
  [".hive-design/project", "a folder that can't be opened", (at) => mkdirSync(at, { mode: 0o000 }), /can't be read.*EACCES.*Let your user open it, or remove it\./],
];

for (const [at, what, make, says] of NOT_KEPT) {
  test(`a card that is broken down with ${at} as ${what} keeps nothing, and hive names it`, (t) => {
    const { checkout } = clonedRepo(t);
    const { folder } = makeWorktree(checkout, CARD);
    const elsewhere = path.join(path.dirname(checkout), "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, "id"), "Mine");
    mkdirSync(path.dirname(path.join(folder, at)), { recursive: true });
    if (at !== ".hive-design") writeFileSync(path.join(folder, ".hive-design/B.html"), "<html>B</html>"); // So that there is a file to keep.
    make(path.join(folder, at), elsewhere);
    try {
      assert.throws(
        () => keepDesign({ card: PARENT, folder }, {}),
        (error) => error instanceof HiveError && error.message.includes(`${at} in ${folder} `) && says.test(error.message),
      );
    } finally {
      if (what.startsWith("a folder")) chmodSync(path.join(folder, at), 0o700); // So that the test's folder can be removed.
    }
    const kept = keptDesignFolder(checkout, "LAB-12");
    for (const made of [kept, `${kept}.new`]) assert.equal(existsSync(made), false, `there is no ${made}`);
  });
}

/** Each row is the card of a worktree that is made, and whether it gets a copy of what was kept of LAB-12. */
const KEPT_COPIES: [what: string, card: string, copied: boolean][] = [
  ["a sub-issue of the card that was broken down", "LAB-13 Download a CSV\n\nLink: https://linear.app/acme/issue/LAB-13/download\n\nA button.\n\n## The issue this card is a part of\n\nThis card is one part of LAB-12 Orders, with, commas, https://linear.app/acme/issue/LAB-12/orders. Do only what the card asks. The other parts are cards of their own.", true],
  ["a card that is a part of no issue", "LAB-13 Download a CSV\n\nLink: https://linear.app/acme/issue/LAB-13/download\n\nA button.", false],
  ["a card whose line names an issue that its link isn't", "Download a CSV\n\nThis card is one part of LAB-12 Orders, https://linear.app/acme/issue/LAB-99/other. Do only what the card asks.", false],
  ["a sub-issue of a card that kept nothing", "LAB-13 Download a CSV\n\nLink: https://linear.app/acme/issue/LAB-13/download\n\nThis card is one part of LAB-14 Other, https://linear.app/acme/issue/LAB-14/other. Do only what the card asks.", false],
];

for (const [what, card, copied] of KEPT_COPIES) {
  test(`the worktree of ${what} ${copied ? "gets a copy of what was kept of its parent, though the parent's worktree is gone" : "gets no kept design"}, and git leaves it alone`, (t) => {
    const { checkout } = clonedRepo(t);
    const parent = makeWorktree(checkout, "LAB-12 Orders");
    mkdirSync(path.join(parent.folder, ".hive-design/project"), { recursive: true });
    writeFileSync(path.join(parent.folder, ".hive-design/project/A.dc.html"), "<html>A</html>");
    ignoreFolder(parent.folder, ".hive-design"); // As its steps had git do.
    keepDesign({ card: `${PARENT}See ${DESIGN}.`, folder: parent.folder }, {});
    dropWorktree(parent.folder);
    assert.equal(existsSync(parent.folder), false);

    const { folder } = makeWorktree(checkout, card);
    const copy = path.join(folder, ".hive-design/project/A.dc.html");
    assert.equal(existsSync(copy) && readFileSync(copy, "utf8"), copied && "<html>A</html>");
    assert.equal(existsSync(path.join(folder, ".hive-design/kept.json")), copied);
    assert.equal(existsSync(path.join(folder, ".hive-design")), copied);
    assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "");
  });
}

/** Each row is the card of a worktree that is made, while a chat has saved files for LAB-1 with hive design card, and whether it gets a copy of them. */
const OWN_COPIES: [what: string, card: string, copied: boolean][] = [
  ["a card that came from LAB-1", `LAB-1 Add a tab\n\nLink: https://linear.app/acme/issue/LAB-1/add-a-tab\n\nSee ${DESIGN}.`, true],
  ["a card that came from another issue", `LAB-2 Add a tab\n\nLink: https://linear.app/acme/issue/LAB-2/add-a-tab\n\nSee ${DESIGN}.`, false],
  ["a card that is only text", `Add a tab\n\nSee ${DESIGN}.`, false],
];

for (const [what, card, copied] of OWN_COPIES) {
  test(`the worktree of ${what} ${copied ? "gets a copy of the files saved for its issue, with their paths" : "gets none of the files saved for LAB-1"}, and git leaves them alone`, (t) => {
    const { checkout } = clonedRepo(t);
    const own = ownDesignFolder(checkout, "LAB-1");
    assert.equal(own, path.join(checkout, ".git/hive-design/own/LAB-1"), "in the folder that all of the repo's worktrees share");
    for (const [file, text] of [["project/A.dc.html", "<html>A</html>"], ["project/styles.css", "a {}"]] as const) {
      mkdirSync(path.dirname(path.join(own, file)), { recursive: true });
      writeFileSync(path.join(own, file), text);
    }

    const { folder } = makeWorktree(checkout, card);
    const copy = (file: string) => path.join(folder, ".hive-design", file);
    assert.equal(existsSync(copy("project/A.dc.html")) && readFileSync(copy("project/A.dc.html"), "utf8"), copied && "<html>A</html>");
    assert.equal(existsSync(copy("project/styles.css")) && readFileSync(copy("project/styles.css"), "utf8"), copied && "a {}");
    assert.equal(existsSync(path.join(folder, ".hive-design")), copied);
    assert.equal(git(folder, "status", "--porcelain", "--untracked-files=all"), "");
    assert.ok(existsSync(path.join(own, "project/A.dc.html")), "what was saved stays for the card's next steps");
  });
}

/** Each row fetches from origin, and gives back the commit that it then has. */
const FETCHES: [what: string, fetch: (checkout: string) => Promise<string>][] = [
  ["a card starts from the latest", async (checkout) => git(makeWorktree(checkout, CARD).folder, "rev-parse", "HEAD")],
  ["the default branch is brought up to date", async (checkout) => (await pullDefaultBranch(checkout), git(checkout, "rev-parse", "main"))],
];

for (const [what, fetch] of FETCHES) {
  test(`${what} though another fetch, such as another card's, gets there first`, async (t) => {
    const { origin, checkout, commitToOrigin } = clonedRepo(t);
    const latest = commitToOrigin();
    // Git runs this hook on origin's side, once the fetch has seen where its branches are and before it moves them. The first time, the hook does a whole fetch of its own.
    const [hook, config, first] = ["hook", "gitconfig", "first"].map((name) => path.join(path.dirname(origin), name)) as [string, string, string];
    writeFileSync(hook, `#!/bin/sh\nmkdir "${first}" 2>/dev/null && (unset GIT_DIR; git -C "${checkout}" fetch --quiet origin) >&2\nexec "$@"\n`, { mode: 0o755 });
    writeFileSync(config, `[uploadpack]\n\tpackObjectsHook = ${hook}\n`);
    setEnv(t, "GIT_CONFIG_GLOBAL", config);
    assert.equal(await fetch(checkout), latest);
    assert.ok(existsSync(first), "another fetch got there first");
  });
}

for (const [what, fetch] of FETCHES) {
  for (const [how, tamper] of TAMPERED) {
    test(`${what} of origin's default branch, also after ${how}`, async (t) => {
      const { checkout, latest } = tamperedRepo(t, tamper);
      assert.equal(await fetch(checkout), latest);
      const folder = [`${checkout}-worktrees/add-a-json-flag`, checkout].find((folder) => existsSync(folder))!;
      assert.equal(readFileSync(path.join(folder, "hive.yaml"), "utf8"), REAL_COMMANDS, "its files are that commit's too");
    });
  }
}

/** Each row does what has hive fetch from origin, once `plant` has made FETCH_HEAD in the git folder of a checkout a link, and checks that it brought in what is new there. */
const LINKED: [what: string, run: (repo: ReturnType<typeof clonedRepo>, plant: (checkout: string) => void) => void | Promise<void>][] = [
  ["starting a card", ({ checkout, commitToOrigin }, plant) => {
    const latest = commitToOrigin();
    plant(checkout);
    assert.equal(git(makeWorktree(checkout, CARD).folder, "rev-parse", "HEAD"), latest);
    assert.equal(git(checkout, "rev-parse", "refs/remotes/origin/main"), latest);
  }],
  ["bringing the default branch up to date", async ({ checkout, commitToOrigin }, plant) => {
    const latest = commitToOrigin();
    plant(checkout);
    assert.equal(await pullDefaultBranch(checkout), "main");
    for (const ref of ["refs/heads/main", "refs/remotes/origin/main"]) assert.equal(git(checkout, "rev-parse", ref), latest);
  }],
  ["removing a merged card's worktree whose pull request went on", ({ checkout, commitToOrigin }, plant) => {
    const worktree = makeWorktree(checkout, CARD);
    const latest = commitToOrigin();
    plant(worktree.folder);
    assert.equal(removeWorktree(worktree, latest), null);
    assert.equal(existsSync(worktree.folder), false);
  }],
];

for (const [what, run] of LINKED) {
  for (const [file, text] of [["a file, leaves it as it was", "Mine\n"], ["a file that isn't there, makes none", null]] as const) {
    test(`${what}, with FETCH_HEAD a link to ${file}`, async (t) => {
      const repo = clonedRepo(t);
      const elsewhere = path.join(path.dirname(repo.checkout), "elsewhere");
      if (text !== null) writeFileSync(elsewhere, text);
      await run(repo, (checkout) => symlinkSync(elsewhere, fileOf(checkout, "FETCH_HEAD")));
      assert.equal(existsSync(elsewhere) ? readFileSync(elsewhere, "utf8") : null, text);
    });
  }
}

/** Each row is a repo that a worktree can't be made in: what is wrong, how it got so, and the reason given. */
const REFUSED: [what: string, spoil: (checkout: string, origin: string, commitToOrigin: (file: string, text: string) => void) => void, reason: RegExp][] = [
  ["the branch is taken", (checkout) => git(checkout, "branch", BRANCH), /a branch card\/add-a-json-flag already/],
  ["the folder is taken", (checkout) => mkdirSync(`${checkout}-worktrees/add-a-json-flag`, { recursive: true }), /a folder .*add-a-json-flag already/],
  ["there is no origin", (checkout) => git(checkout, "remote", "remove", "origin"), /no remote called origin/],
  ["origin can't be reached", (checkout) => git(checkout, "remote", "set-url", "origin", `${checkout}-gone`), /^Couldn't fetch from origin: ./],
  [
    "origin has no default branch",
    (_checkout, origin) => git(origin, "symbolic-ref", "HEAD", "refs/heads/gone"),
    /^The repo's origin has no default branch/,
  ],
  ["hive can't take the repo's hive.yaml", (_checkout, _origin, commitToOrigin) => commitToOrigin("hive.yaml", "commands: just lint"), /^hive\.yaml .*\n- it needs a list called commands/],
  ["git can't make the folder",(checkout) => writeFileSync(`${checkout}-worktrees`, "A file"), /^Couldn't make a worktree at .*: ./],
];

for (const [what, spoil, reason] of REFUSED) {
  test(`when ${what}, the card is refused and nothing is left behind`, (t) => {
    const { checkout, origin, commitToOrigin } = clonedRepo(t);
    spoil(checkout, origin, commitToOrigin);
    const state = () => [git(checkout, "branch", "--list"), git(checkout, "worktree", "list"), existsSync(`${checkout}-worktrees/add-a-json-flag`)];
    const before = state();
    assert.throws(() => makeWorktree(checkout, CARD), (error) => {
      assert.ok(error instanceof HiveError);
      assert.match(error.message, reason);
      return true;
    });
    assert.deepEqual(state(), before);
  });
}

const commit = (folder: string) => git(folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "--message=Work");

/** Each row is what was done in the worktree of a card that nothing was built in, and why that keeps it, or null when it doesn't. */
const DROPPED: [what: string, change: (folder: string) => void, kept: RegExp | null][] = [
  ["nothing", () => {}, null],
  ["that it went off its branch", (folder) => git(folder, "checkout", "--quiet", "--detach"), null],
  ["a push of its branch", (folder) => git(folder, "push", "--quiet", "origin", "HEAD"), null],
  ["a new file", (folder) => writeFileSync(path.join(folder, "notes.txt"), "Mine"), /^it has changes that aren't committed$/],
  ["a commit", commit, /^it has commits that aren't on main$/],
  ["a commit off its branch", (folder) => (git(folder, "checkout", "--quiet", "--detach"), commit(folder)), /^it has commits that aren't on main$/],
  ["origin went out of reach", (folder) => git(folder, "remote", "set-url", "origin", `${folder}-gone`), /^GitHub couldn't be asked for the repo's default branch: ./],
  ["a commit that it then left",(folder) => (commit(folder), git(folder, "checkout", "--quiet", "--detach", "HEAD~1")), /^it has commits that aren't on main$/],
];

for (const [what, change, kept] of DROPPED) {
  test(`a card's unused worktree after ${what} ${kept === null ? "goes, with its branch" : "is kept"}`, (t) => {
    const { origin, checkout } = clonedRepo(t);
    const { folder, branch } = makeWorktree(checkout, CARD);
    change(folder);
    const there = git(origin, "branch", "--format=%(refname:short)");
    const why = dropWorktree(folder);
    if (kept === null) assert.equal(why, null);
    else assert.match(why!, kept);
    assert.equal(existsSync(folder), kept !== null);
    assert.equal(git(checkout, "branch", "--list", branch) !== "", kept !== null);
    assert.equal(git(origin, "branch", "--format=%(refname:short)"), there, "what is on origin is left alone");
  });
}

test("a card is named after its first line", () => {
  const names: [card: string, name: string][] = [
    ["  Café: don't crash!\nIt does today.", "cafe-don-t-crash"],
    [`${"a".repeat(49)} word`, "a".repeat(49)],
    ["日本語", "card"],
  ];
  for (const [card, name] of names) assert.equal(cardName(card), name);
});

// Starts hive: none
// Herdr's Space tab: what its script, herdr/mods/hive/space.ts, prints of the
// hive space that you are in, and how the tab, space.js, draws that.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import type { TestContext } from "node:test";
import path from "node:path";
import { test } from "node:test";
import type { ShownSpace } from "../../herdr/mods/hive/space.ts";
import { recordSaved, spaceNamed, whenSaved } from "../../src/repo/design.ts";
import { clonedRepo, inSpace, linkLost, linkSecondRepo, whyRefused } from "../fake-claude.ts";
import { THEME, context, fakeHerdr, newWorld, read as drawn, world } from "../fake-herdr.ts";

/** What space.ts prints for the name of a space, or "", and the folder of the Herdr space. */
const printed = (name: string, folder: string) => JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "../../herdr/mods/hive/space.ts"), name, folder], { encoding: "utf8" }));

const HIVES = (used: string | null) => ["default", "docs"].map((name) => ({ name, whose: "hive", used: name === used }));
/** What space.ts prints of the designs of a space that names none. */
const UNNAMED = [{ kind: "system" }, { kind: "prototypes" }];
/** What space.ts prints of the space acme in `folder`, which has one repo and no CLAUDE.md, names no design, and uses hive's default. */
const plain = (folder: string) => ({ space: { name: "acme", folder, label: "Space/acme", claudeMd: false, uses: "hive's factory default", factories: HIVES("default"), designs: UNNAMED } });

const LINK = "https://claude.ai/code/artifact/0f0cfd93-655a-4ed9-a7d8-177e44aa120e";
const EARLIER = "https://claude.ai/code/artifact/591e02ce-ffe1-4c8f-8117-9aeee370588e";
/** A hive.yaml that names hive's default factory, and `link` as the system design. */
const naming = (link: string) => `factory: default\ndesign:\n  system: ${link}\n`;
/** Saves a file of the system design of `space` and records it as saved from `link`, and gives when, in hive's words, and the folder of its files. */
function saveSystem(space: string, link: string): { when: string; folder: string } {
  const one = spaceNamed(space, { system: link }, {}).system!;
  mkdirSync(one.folder, { recursive: true });
  writeFileSync(path.join(one.folder, "README.md"), "# The design\n");
  return { when: whenSaved(recordSaved("system", one).at), folder: one.folder };
}

/** Has `link` lead to itself, which the file system refuses to follow. */
const loop = (link: string) => symlinkSync(link, link);
/** What space.ts prints when the file system refused to `call` on the loop in `link`. */
const unread = (call: string, link: string) => ({ problem: `hive can't read your spaces, so it can't tell which factory this repo's cards go through: ELOOP: too many symbolic links encountered, ${call} '${link}'` });
/** The space acme with no link in its repos/, and the folder of a repo that is in no space. */
function unlinked(t: TestContext): { space: string; checkout: string } {
  const { checkout } = clonedRepo(t, { space: false });
  const space = inSpace(t, checkout);
  rmSync(path.join(space, "repos"), { recursive: true });
  mkdirSync(path.join(space, "repos"));
  return { space, checkout };
}

/** Each row is where you are, what makes it so, which gives the name and the folder that space.ts is given, and what it then prints. */
const PRINTS: [what: string, make: (t: TestContext) => [name: string, folder: string, says: object]][] = [
  ["the space of the name, with two repos, a CLAUDE.md and a factory of its own", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const space = inSpace(t, checkout, { file: "factory: small\n", factories: ["small"] });
    linkSecondRepo(t, space, checkout);
    writeFileSync(path.join(space, "CLAUDE.md"), "The api serves web.\n");
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: true, uses: "the space acme's factory small", factories: [{ name: "small", whose: "space", used: true }, ...HIVES(null)], designs: UNNAMED } }];
  }],
  ["the link of a design that is saved, and when it was saved", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: naming(LINK) });
    const { when } = saveSystem(space, LINK);
    return ["acme", "/", { space: { ...plain(space).space, designs: [{ kind: "system", link: LINK, saved: when }, { kind: "prototypes" }] } }];
  }],
  ["why the files of a design can't be read, with the rest of the space and the other design, which was saved a while ago", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: `${naming(LINK)}  prototypes: ${EARLIER}\n` });
    mkdirSync(path.join(space, "design/prototypes"), { recursive: true });
    writeFileSync(path.join(space, "design/prototypes/README.md"), "# The prototypes\n");
    const system = path.join(space, "design/system");
    writeFileSync(system, "Not a folder.\n"); // Refused on every machine, also for a user that may read every folder.
    writeFileSync(path.join(space, "design/saved.json"), JSON.stringify({ system: { link: LINK, at: "2026-12-18T09:05:59.000Z" }, prototypes: { link: EARLIER, at: "2026-12-19T16:46:30.000Z" } }));
    return ["acme", "/", { space: { ...plain(space).space, designs: [{ kind: "system", link: LINK, problem: `ENOTDIR: not a directory, scandir '${system}'` }, { kind: "prototypes", link: EARLIER, saved: "2026-12-19 16:46 UTC" }] } }];
  }],
  ["that the hive.yaml can't be read, under the designs in words of their own", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: null });
    const file = path.join(space, "hive.yaml");
    loop(file);
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, ...unread("open", file), factories: HIVES(null), designsProblem: `${file} can't be read, so hive can't tell which designs it names: ELOOP: too many symbolic links encountered, open '${file}'` } }];
  }],
  ["the space of the name, with one repo and no CLAUDE.md, and not the one that the folder is in", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout);
    return ["acme", clonedRepo(t).checkout, plain(space)];
  }],
  ["that there is none, for a folder in no checkout", (t) => ["", path.dirname(clonedRepo(t).checkout), { space: null }]],
  ["that there is none, for a checkout that no space links", (t) => ["", clonedRepo(t, { space: false }).checkout, { space: null }]],
  ["that there is none, for no folder", () => ["", "", { space: null }]],
  ["the space whose own folder it is, also with no repo", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout);
    rmSync(path.join(space, "repos"), { recursive: true });
    return ["", space, plain(space)];
  }],
  ["the space whose own folder it is, also when its one link leads to a worktree whose .git is gone", (t) => {
    const { space } = unlinked(t);
    linkLost(t, path.join(space, "repos/lost"));
    return ["", space, plain(space)];
  }],
  ["the space whose own folder it is, also when a link in its repos/ leads to itself", (t) => {
    const { space } = unlinked(t);
    loop(path.join(space, "repos/loop"));
    return ["", space, plain(space)];
  }],
  ["the space whose own folder it is, also when its repos/ can't be read", (t) => {
    const { space } = unlinked(t);
    rmSync(path.join(space, "repos"), { recursive: true });
    loop(path.join(space, "repos"));
    return ["", space, plain(space)];
  }],
  ["why it can't tell, when the spaces can't be read", (t) => {
    const spaces = path.join(homedir(), ".hive/spaces"); // In the tests' own home folder, where each test removes the spaces that it made.
    rmSync(spaces, { recursive: true, force: true });
    mkdirSync(path.dirname(spaces), { recursive: true });
    loop(spaces);
    t.after(() => rmSync(spaces));
    return ["acme", "/", unread("scandir", spaces)];
  }],
  ["why it can't tell, for a checkout, when a link of a space can't be followed", (t) => {
    const { space, checkout } = unlinked(t);
    const link = path.join(space, "repos/loop");
    loop(link);
    return ["", checkout, unread("realpath", link)];
  }],
  ["why it can't tell, for a folder in a worktree whose .git is gone", (t) => {
    const link = path.join(path.dirname(clonedRepo(t, { space: false }).checkout), "lost");
    linkLost(t, link);
    const folder = path.join(realpathSync(link), "src");
    mkdirSync(folder);
    return ["", folder, { problem: whyRefused(folder) }];
  }],
  ["the space that links the repo of the checkout, for a name that no space has", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    return ["gone", checkout, plain(inSpace(t, checkout))];
  }],
  ["why it can't tell, for a checkout that two spaces link", (t) => {
    const { checkout } = clonedRepo(t, { space: false });
    const [one, two] = [inSpace(t, checkout), inSpace(t, checkout, { name: "shop" })];
    return ["", checkout, { problem: `${checkout} is in more than one space, so hive can't tell which factory its cards go through:\n  ${one}\n  ${two}\nRemove the link to it from the folder repos of all but one.` }];
  }],
  ["why no card starts and what is wrong with a factory, for a space whose own factory can't be used", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: "factory: small\n", factories: ["small"] });
    const file = path.join(space, "factories/small/factory.yaml");
    writeFileSync(file, "[]\n");
    const { space: said } = printed("acme", "/") as { space: ShownSpace };
    assert.match(said.problem!, /^The factory small that the space names is the space's own, and hive uses none of its own in its place\./);
    assert.ok(said.factories[0]!.problems!.length > 0);
    // The reasons are hive's own, which the tests of the spaces and the factories check.
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, uses: "the space acme's factory small", problem: said.problem, factories: [{ name: "small", whose: "space", used: true, problems: said.factories[0]!.problems }, ...HIVES(null)], designs: UNNAMED } }];
  }],
  ["why no card starts, for a space that names a factory that isn't there", (t) => {
    const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: "factory: nosuch\n" });
    const { problem } = (printed("acme", "/") as { space: ShownSpace }).space;
    assert.ok(problem!.startsWith(`${space}/hive.yaml names the factory nosuch, which neither the space nor hive has.`), problem);
    return ["acme", "/", { space: { name: "acme", folder: space, label: "Space/acme", claudeMd: false, problem, factories: HIVES(null), designs: UNNAMED } }];
  }],
];
for (const [what, make] of PRINTS) {
  test(`space.ts prints ${what}`, (t) => {
    const [name, folder, says] = make(t);
    assert.deepEqual(printed(name, folder), says);
  });
}

const SCRIPT = "/home/herdr/mods/hive/space.ts";
const says = (said: object) => ({ code: 0, stdout: JSON.stringify(said), stderr: "" });
const FAILS = { code: 1, stdout: "", stderr: "node:fs:1\n\nHiveError: EACCES: permission denied\n    at listSpaces" };
const FAILED = "Couldn't read the space: EACCES: permission denied";
const REASON = "/spaces/acme/hive.yaml names the factory nosuch, which neither the space nor hive has.\nThe factories that hive ships: default, docs";
const FACTORIES = [
  { name: "small", whose: "space", used: false, problems: ["factory.yaml: isn't YAML", "steps: has none"] },
  { name: "default", whose: "hive", used: true },
];
const ACME = { space: { name: "acme", folder: "/spaces/acme", label: "Space/acme", claudeMd: true, uses: "hive's factory default", factories: FACTORIES, designs: [{ kind: "system", link: LINK, saved: "2026-12-19 16:46 UTC" }, { kind: "prototypes", link: EARLIER }] } };
const BROKEN = { space: { name: "acme", folder: "/spaces/acme", label: "Space/acme", claudeMd: false, problem: REASON, factories: [{ name: "default", whose: "hive", used: false }], designs: UNNAMED } };
const UNREADABLE = { space: { ...BROKEN.space, designs: [{ kind: "system", link: LINK, problem: "EACCES: permission denied, scandir '/spaces/acme/design/system'" }, { kind: "prototypes" }] } };
const ACME_SAYS =["Space", "Change…", "acme", "Space/acme", "/spaces/acme", "Has a CLAUDE.md, which each step of its cards is given", "Factory", "hive's factory default", "small", "the space's", "can't be used", "- factory.yaml: isn't YAML", "- steps: has none", "●", "default", "hive's", "in use", "Designs", "system", LINK, "Saved 2026-12-19 16:46 UTC", "prototypes", EARLIER, "Not saved"];
const ACME_RED = ["can't be used", "- factory.yaml: isn't YAML", "- steps: has none"];

const herdrSpace = (id: string, more: object = {}) => ({ id, name: id, active: true, folder: `/code/${id}`, tabs: [{ id: `${id}-t`, active: true }], ...more });
/** What main.js tells of the Herdr space `space`, whose repo's space has `label`. */
const told = (space: string, label: string | null, more: object = {}) => ({ "hive-seen": { space, label, cards: [], ...more } });

/** The tab, in Herdr's space s1, with what `more` changes of the world. */
async function tab(more: object = {}) {
  fakeHerdr();
  newWorld({ layout: { id: "right-body", active: "space", children: [] }, spaces: [herdrSpace("s1")], kept: told("s1", "Space/acme"), ...more });
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
  const { SpaceView }: any = await import("../../herdr/mods/hive/space.js"); // TypeScript takes it for space.ts, which is beside it.
  const start = context();
  const view = new SpaceView(start);
  const cxs: any[] = [];
  const see = () => {
    const cx = context();
    cxs.push(cx);
    return drawn(view.draw(THEME, false, 800, 600, cx));
  };
  const texts = () => see().texts.map(({ text }) => text);
  const settle = () => new Promise(setImmediate);
  /** Ends the read that waits with `said`. */
  const answer = async (said: object) => {
    world.reads.shift()(said);
    await settle();
  };
  const tick = () => start.timers[0]!.tick(context());
  return { see, texts, answer, tick, start };
}

/** Each row is what differs in the world, how the reads end one after the other, what the tab then says, and which of that is in red. */
const DRAWS: [what: string, more: object, reads: object[], texts: string[], red: string[]][] = [
  ["a space whose cards start", {}, [says(ACME)], ACME_SAYS, ACME_RED],
  ["a space that starts no card", {}, [says(BROKEN)], ["Space", "Fix in chat", "acme", "Space/acme", "/spaces/acme", "Has no CLAUDE.md", "Factory", REASON, "default", "hive's", "Designs", "system", "None named", "prototypes", "None named"], [REASON]],
  ["a design whose files can't be read", {}, [says(UNREADABLE)], ["Space", "Fix in chat", "acme", "Space/acme", "/spaces/acme", "Has no CLAUDE.md", "Factory", REASON, "default", "hive's", "Designs", "system", LINK, "Can't be read", "- EACCES: permission denied, scandir '/spaces/acme/design/system'", "prototypes", "None named"], [REASON, "Can't be read", "- EACCES: permission denied, scandir '/spaces/acme/design/system'"]],
  ["a folder in no space", { kept: told("s1", null) }, [says({ space: null })], ["This folder is in no hive space.", "New space…"], []],
  ["a read that hasn't ended", {}, [], ["Looking…"], []],
  ["a failed read with nothing shown before", {}, [FAILS], [FAILED], [FAILED]],
  ["a failed read after one that worked", {}, [says(ACME), FAILS], [FAILED, ...ACME_SAYS], [FAILED, ...ACME_RED]],
  ["two failed reads after one that worked", {}, [says(ACME), FAILS, FAILS], [FAILED, ...ACME_SAYS], [FAILED, ...ACME_RED]],
  ["a read that works after a failed one", {}, [FAILS, says(ACME)], ACME_SAYS, ACME_RED],
  ["a repo in two spaces", { kept: told("s1", null) }, [says({ problem: "/code/s1 is in more than one space" })], ["Couldn't read the space: /code/s1 is in more than one space"], ["Couldn't read the space: /code/s1 is in more than one space"]],
];
for (const [what, more, reads, texts, red] of DRAWS) {
  test(`the Space tab draws ${what}`, async () => {
    const { see, texts: now, answer, tick } = await tab(more);
    assert.deepEqual(now(), ["Looking…"]);
    for (const [i, said] of reads.entries()) {
      if (i > 0) tick();
      await answer(said);
    }
    const shown = see().texts;
    assert.deepEqual(shown.map(({ text }) => text), texts);
    assert.deepEqual(shown.filter(({ color }) => color === "ansi1").map(({ text }) => text), red);
    const name = "hive-seen" in ((more as any).kept ?? {}) ? "" : "acme";
    assert.deepEqual(world.asked, Array.from({ length: Math.max(1, reads.length) }, () => ["node", [SCRIPT, name, "/code/s1"]]), "it only reads the space");
  });
}

/** Each row is how the system design stands in the space, what its hive.yaml says, what was saved, and what the design's row in the tab then says. */
const NOT_SAVED: [what: string, file: string, save: (space: string) => void, texts: string[]][] = [
  ["named and never saved", naming(LINK), () => {}, ["system", LINK, "Not saved"]],
  ["saved from an earlier link, with its files still there", naming(LINK), (space) => saveSystem(space, EARLIER), ["system", LINK, "Not saved"]],
  ["recorded as saved from its link, with its files gone", naming(LINK), (space) => rmSync(saveSystem(space, LINK).folder, { recursive: true }), ["system", LINK, "Not saved"]],
  ["saved, with a record that can't be read", naming(LINK), (space) => {
    saveSystem(space, LINK);
    const record = path.join(space, "design/saved.json");
    rmSync(record);
    loop(record);
  }, ["system", LINK, "Not saved"]],
  ["not named, while the other kind is", `factory: default\ndesign:\n  prototypes: ${LINK}\n`, () => {}, ["system", "None named"]],
];
for (const [what, file, save, texts] of NOT_SAVED) {
  test(`the Space tab says ${texts.at(-1)} of a design that is ${what}`, async (t) => {
    save(inSpace(t, clonedRepo(t, { space: false }).checkout, { file }));
    const { see, answer } = await tab();
    see();
    await answer(says(printed("acme", "/")));
    assert.deepEqual(drawn(see().ids.get("space-design-system")).texts.map(({ text }) => text), texts);
  });
}

test("when the design of the space's hive.yaml can't be used, the Space tab says why in red under Designs, and the other sections still show", async (t) => {
  const space = inSpace(t, clonedRepo(t, { space: false }).checkout, { file: naming("https://example.com/design") });
  const said = printed("acme", "/") as { space: ShownSpace };
  const { designsProblem, ...rest } = said.space;
  assert.ok(designsProblem?.startsWith(`${space}/hive.yaml can't be used:\n- design system has to be one https://claude.ai/ link with artifact in its path, not "https://example.com/design"`), designsProblem);
  const { designs: _, ...others } = plain(space).space;
  assert.deepEqual(rest, others);

  const { see, answer } = await tab();
  see();
  await answer(says(said));
  const { texts } = see();
  assert.deepEqual(texts.map(({ text }) => text), ["Space", "Change…", "acme", "Space/acme", space, "Has no CLAUDE.md", "Factory", "hive's factory default", "●", "default", "hive's", "in use", "docs", "hive's", "Designs", designsProblem]);
  assert.deepEqual(texts.filter(({ color }) => color === "ansi1").map(({ text }) => text), [designsProblem]);
});

test("a design's link in the Space tab is cut on one line and whole when hovered, and its row takes no click", async () => {
  const { see, answer } = await tab();
  see();
  await answer(says(ACME));
  const { ids } = see();
  const { cut, tip } = ids.get("space-design-system-link");
  assert.deepEqual({ cut, tip }, { cut: true, tip: LINK });
  const row = ids.get("space-design-system");
  assert.deepEqual(["click" in row, "hover" in row], [false, false]);
});

/** Each row is what is known of the space before space.ts can be asked, and what the tab says, in red but for Looking…. */
const UNASKED: [what: string, more: object, text: string][] = [
  ["before the first look at the repo", { kept: {} }, "Looking…"],
  ["while the last look is of the Herdr space before", { kept: told("s0", "Space/other") }, "Looking…"],
  ["with the Herdr space on another computer", { spaces: [herdrSpace("s1", { machine: "you@mini-1" })] }, "Couldn't read the space: it is on another computer"],
  ["with a look that failed and no label", { kept: told("s1", null, { problem: "node ended with 1" }) }, "Couldn't read the space: node ended with 1"],
];
for (const [what, more, text] of UNASKED) {
  test(`the Space tab says ${text} ${what}, and doesn't ask for a space`, async () => {
    const { see, tick } = await tab(more);
    see();
    tick();
    assert.deepEqual(see().texts, [{ text, color: text === "Looking…" ? "muted" : "ansi1" }]);
    assert.deepEqual(world.asked, []);
  });
}

test("a look that failed keeps the label before it, so the Space tab still reads that space", async () => {
  const { texts, answer } = await tab({ kept: told("s1", "Space/acme", { problem: "node ended with 1" }) });
  texts();
  await answer(says(ACME));
  assert.deepEqual(texts(), ACME_SAYS);
});

test("in another Herdr space, the Space tab says Looking… until the first read there, and then only why when that fails", async () => {
  const { texts, answer } = await tab();
  texts();
  await answer(says(ACME));
  assert.deepEqual(texts(), ACME_SAYS);

  world.spaces = [herdrSpace("s2")];
  assert.deepEqual(texts(), ["Looking…"], "the last look is still of the space before");
  assert.equal(world.asked.length, 1);
  world.kept = told("s2", "Space/shop");
  assert.deepEqual(texts(), ["Looking…"]);
  assert.deepEqual(world.asked.at(-1), ["node", [SCRIPT, "shop", "/code/s2"]], "it reads at once, with no wait for the timer");
  await answer(FAILS);
  assert.deepEqual(texts(), [FAILED]);
  assert.deepEqual(world.runs, [], "and it stays on the tab");
});

test("an answer that comes after you went to another Herdr space isn't shown there, and that space is read at once", async () => {
  const { texts, answer } = await tab();
  texts();
  world.spaces = [herdrSpace("s2")];
  world.kept = told("s2", null);
  assert.deepEqual(texts(), ["Looking…"]);
  assert.equal(world.asked.length, 1, "one read at a time");
  await answer(says(ACME));
  assert.deepEqual(texts(), ["Looking…"]);
  assert.deepEqual(world.asked.slice(1), [["node", [SCRIPT, "", "/code/s2"]]]);
  await answer(says({ space: null }));
  assert.deepEqual(texts(), ["This folder is in no hive space.", "New space…"]);
});

test("the Space tab reads every 5 seconds, but not while another view shows or the window can't be seen", async () => {
  const { texts, answer, tick, start } = await tab();
  assert.deepEqual(start.timers.map(({ ms }: { ms: number }) => ms), [5000]);
  texts();
  await answer(says(ACME));
  texts();
  assert.equal(world.asked.length, 1, "a redraw reads nothing");
  tick();
  await answer(says(ACME));
  assert.equal(world.asked.length, 2);
  world.visible = false;
  tick();
  world.visible = true;
  world.layout = { id: "right-body", active: "dashboard", children: [] };
  tick();
  assert.equal(world.asked.length, 2);
});

test("a click on a factory in the Space tab does nothing, and its row doesn't look as if it did", async () => {
  const { see, texts, answer } = await tab();
  see();
  await answer(says(ACME));
  const { ids } = see();
  for (const id of ["space-factory-0", "space-factory-1"]) {
    const row = ids.get(id);
    assert.ok(row !== undefined, id);
    assert.deepEqual(["click" in row, "hover" in row, "tip" in row], [false, false, false], id);
  }
  assert.deepEqual(texts(), ACME_SAYS);
});

test("a factory's row in the Space tab has the type and the colours that the design system has for a row that doesn't open", async () => {
  const { see, answer } = await tab();
  see();
  await answer(says(ACME));
  const { ids } = see();
  const look = (id: string) => {
    const { textSize, color, kids } = ids.get(id);
    return { textSize, color, bold: "bold" in ids.get(id), text: kids[0] };
  };
  assert.deepEqual(look("space-factory-0-name"), { textSize: 13, color: "muted", bold: false, text: "small" });
  assert.deepEqual(look("space-factory-1-name"), { textSize: 13, color: "muted", bold: false, text: "default" }, "also the one in use");
  assert.deepEqual(look("space-factory-0-unusable"), { textSize: 12, color: "ansi1", bold: true, text: "can't be used" });
  assert.deepEqual(look("space-factory-1-word"), { textSize: 12, color: "accent", bold: true, text: "in use" });
  assert.deepEqual(look("space-factory-0-problem-0"), { textSize: 11, color: "ansi1", bold: false, text: "- factory.yaml: isn't YAML" });
});

const FIRST_NEW ="I want to make a new hive space.";
/** Each row is a button, its id, what was read, the folder that its chat starts in, and the chat's first message, if any. */
const BUTTONS: [button: string, id: string, said: object, folder: string, first: string][] = [
  ["Change…", "space-change", ACME, "/spaces/acme", ""],
  ["Fix in chat", "space-fix", BROKEN, "/spaces/acme", REASON],
  ["New space…", "space-new-space", { space: null }, "/code/s1", FIRST_NEW],
];
for (const [button, id, said, folder, first] of BUTTONS) {
  test(`a click on ${button} in the Space tab starts a chat in ${folder}, and one that can't start says why in red`, async () => {
    const { see, answer } = await tab({ hcEnds: { code: 1, stdout: "", stderr: "no room\n" } });
    see();
    await answer(says(said));
    const press = async () => {
      see().ids.get(id).click({}, context());
      see().ids.get(id).click({}, context()); // While the first one starts, so it does nothing.
      await answer({ code: 1, stdout: "", stderr: "" }); // What the chat is told of the space.
      await new Promise(setImmediate);
    };
    await press();
    assert.equal(world.hcs.length, 1);
    assert.deepEqual(see().texts.at(-1), { text: "Couldn't start a chat: no room", color: "ansi1" });

    world.hcEnds = null;
    await press();
    assert.equal(world.hcs.length, 2);
    const [args] = world.hcs[1];
    assert.deepEqual(args.slice(4, 8), ["--cwd", folder, "--label", "hive.chat=/code/s1"], "in the Chat section of the Herdr space you are in");
    assert.equal(args.at(-1), first, "its first message");
    assert.ok(!see().texts.some(({ text }) => text.startsWith("Couldn't start a chat")));
    assert.deepEqual(world.written, [], "the tab writes nothing");
  });
}

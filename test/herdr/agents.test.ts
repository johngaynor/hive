import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const FOLDER = "/code/api-worktrees/export";
/** A card that the hive with this `pid` runs, as cards.ts gives it. With null, only its agent is left. */
const working = ({ folder = FOLDER, pid = 7, ...more }: { folder?: string; pid?: number | null; [more: string]: unknown } = {}) => ({ id: "LAB-1", title: "Export orders", name: "export", folder, status: "Working", text: "build", since: 1000, steps: ["plan", "build"], at: 1, model: "", cost: null, pid, asks: null, link: null, resume: null, answer: null, said: null, clear: null, stop: { key: folder, command: ["node", "cli.ts", "stop"] }, ...more });
const other = (name: string, status: string, more: object = {}) => working({ name, folder: `/code/${name}`, status, pid: null, stop: null, ...more });
const STOPPED = { code: 0, stdout: "The card has stopped.\n", stderr: "" };

/** The section of the issues with these cards read and its pill Agents picked, and what a person does to it. */
async function panel(...cards: object[]) {
  newWorld();
  fakeHerdr();
  const { IssuesSection } = await import("../../herdr/mods/hive/issues-section.js");
  const start = context();
  const section: any = new IssuesSection(start);
  start.open = false;
  read(section.draw(THEME, false, 600, 400, context())).ids.get("tab-Agents").click({}, context());
  let spawned: Promise<unknown>[] = [];
  const see = (...cards: object[]) => void (world.kept["hive-seen"] = { repo: "/code/api", cards });
  see(...cards);
  const draw = () => {
    const cx = context();
    const drawn = read(section.draw(THEME, false, 600, 400, cx));
    cx.open = false;
    return drawn;
  };
  return {
    see,
    draw,
    /** Whether a card's Stop can be pressed, or null when it has none. */
    can: (folder = FOLDER) => {
      const button = draw().ids.get(`stop-${folder}`);
      return button === undefined ? null : "click" in button;
    },
    /** A click on Stop as it was `drawn`, which goes on to what it is in until something stops it, as Herdr's does. */
    click: (drawn = draw()) => {
      const cx = context();
      for (const id of ["stop", "stop-box", "card"]) {
        const element = drawn.ids.get(`${id}-${FOLDER}`);
        assert.ok(element !== undefined, `there is a ${id}`);
        if (!cx.stopped && "click" in element) element.click({}, cx);
      }
      cx.open = false;
      spawned.push(...cx.spawned);
    },
    /** The one command that is under way ends. */
    end: async (said: unknown) => {
      assert.equal(world.reads.length, 1, "one command is under way");
      world.reads.shift()(said);
      await Promise.all(spawned);
      spawned = [];
    },
  };
}

test("only a card that a hive runs can be stopped, and one click on Stop runs its command in its folder, and opens no tab", async () => {
  const { can, click } = await panel(working(), other("stuck", "Stuck", { resume: { key: "r1", command: [] } }), other("resumed", "Stuck", { resume: { key: "r2", command: [] } }), other("pull", "On PR"), working({ folder: "/code/killed", pid: null }));
  world.kept["hive-answers"] = { r2: null };
  assert.deepEqual([can(), can("/code/stuck"), can("/code/pull")], [true, null, null]);
  assert.equal(can("/code/killed"), true, "its hive was killed, and its agent is left");
  assert.equal(can("/code/resumed"), false, "it shows as Working, but no hive runs it yet");
  click();
  assert.deepEqual(world.asked.map(([file, args, { cwd }]: any[]) => [file, args, cwd]), [["node", ["cli.ts", "stop"], FOLDER]]);
  assert.deepEqual(world.runs, []);
});

/** Each row is a card, by how many subagents it has open, if it says, and how many bees its line starts with. */
const BEES: [what: string, card: object, bees: number][] = [
  ["a working card with none open", working({ subagents: 0 }), 0],
  ["a working card with 1 open", working({ subagents: 1 }), 1],
  ["a working card with 2 open", working({ subagents: 2 }), 2],
  ["a working card with 3 open", working({ subagents: 3 }), 3],
  ["a working card with 5 open", working({ subagents: 5 }), 3],
  ["a working card that an older panel read, with no number", working(), 0],
  ["a card on its pull request with 2 open", working({ status: "On PR", stop: null, subagents: 2 }), 0],
  ["a stuck card with 2 open whose resume is on its way", working({ status: "Stuck", stop: null, resume: { key: "r1", command: [] }, subagents: 2 }), 2],
];
for (const [what, card, bees] of BEES) {
  test(`the line of ${what} starts with ${bees} beating bees`, async () => {
    const { draw } = await panel(card);
    world.kept["hive-answers"] = { r1: null };
    const { ids } = draw();
    const text = ids.get(`text-${FOLDER}`);
    /** The element that the text is right in, which is the line. */
    const lineIn = (node: any): any => {
      if (node === null || typeof node !== "object") return undefined;
      return node.kids.includes(text) ? node : node.kids.map(lineIn).find(Boolean);
    };
    /** Each picture and the text, in the order they are drawn, a picture with its place and size and those of the box that it is in. */
    const inOrder = (node: any, box?: any): unknown[] => {
      if (node === text) return ["text"];
      if ("file" in node) return [{ file: node.file, at: [node.atLeft, node.atTop], size: [node.wide, node.high], box: [box.wide, box.high], fixed: "fixed" in box, clips: "clips" in box }];
      return node.kids.flatMap((kid: any) => inOrder(kid, node));
    };
    // The GIF has a clear pixel of the bee on each side, which the box cuts off.
    const bee = { file: "mods/hive/bee-beat.gif", at: [-1, -1], size: [18, 18], box: [16, 16], fixed: true, clips: true };
    assert.deepEqual(inOrder(lineIn(ids.get(`card-${FOLDER}`))), [...Array(bees).fill(bee), "text"]);
    const says = what.includes("resume") ? "hive resume is on its way" : "build";
    assert.deepEqual([text.kids, text.tip], [[says], says]);
  });
}

test("with no repo, the panel says why the space can't be used, when cards.ts says so, and else to open a terminal in a repo", async () => {
  const { draw } = await panel();
  const unreadNote: (at: any) => string | null = (await import("../../herdr/mods/hive/card-list.js")).unreadNote;
  const noRepo = `The space /s has no repo.\nTo add one, link to the repo's main folder:\n  ln -s "<repo's main folder>" "/s/repos/"`;
  world.kept["hive-seen"] = { repo: null, cards: [], noRepo };
  assert.ok(draw().texts.some(({ text }: { text: string }) => text === noRepo));
  assert.equal(unreadNote({ repo: null, noRepo }), noRepo);
  assert.equal(unreadNote({ repo: null, noRepo: null }), "Open a terminal in a repo to see its cards.");
  assert.equal(unreadNote({ repo: null }), "Open a terminal in a repo to see its cards.");
});

test("in the folder of a space with several repos, each card's row has its repo's name as a Tag before its title, and the reason for no one repo isn't there", async () => {
  const { draw } = await panel();
  const noRepo = "The space /s has more than one repo.";
  const repos = ["api", "web"].map((name) => ({ name, folder: `/code/${name}` }));
  const cards = [working({ repo: "api" }), other("pull", "On PR", { id: "LAB-2", title: "Round the prices", repo: "web" })];
  world.kept["hive-seen"] = { repo: null, repos, cards, noRepo };
  const { ids, texts } = draw();
  const words = (folder: string) => read(ids.get(`card-${folder}`)).texts.map(({ text }) => text).slice(0, 3);
  assert.deepEqual([words(FOLDER), words("/code/pull")], [["LAB-1", "api", "Export orders"], ["LAB-2", "web", "Round the prices"]]);
  const tag = ids.get(`repo-${FOLDER}`);
  assert.deepEqual([tag.high, tag.fill, tag.edge, tag.color], [18, "surface", "border", "muted"], "as the design system has a Tag");
  assert.ok(!texts.some(({ text }) => text === noRepo));

  world.kept["hive-seen"] = { repo: null, repos, cards: [], noRepo };
  assert.ok(draw().texts.some(({ text }) => text === "No cards yet. Start one with hive run."));
  world.kept["hive-seen"] = { repo: null, repos, cards, noRepo, problem: "node ended with 1" };
  assert.ok(draw().texts.some(({ text }) => text === "Couldn't read the cards: node ended with 1"));

  world.kept["hive-seen"] = { repo: "/code/api", repos: null, cards: [working({ repo: null })], noRepo: null };
  assert.ok(!draw().ids.has(`repo-${FOLDER}`), "with one repo there is no Tag");
});

test("Agents names each repo whose cards couldn't be read, and why, over the cards of the others", async () => {
  const { draw } = await panel();
  const red = () => draw().texts.filter(({ color }) => color === "ansi1").map(({ text }) => text);
  const all = () => draw().texts.map(({ text }) => text);
  const unread = [{ name: "web", why: "fatal: detected dubious ownership" }, { name: "docs", why: "EACCES: permission denied" }];
  const says = ["Couldn't read the cards of web: fatal: detected dubious ownership", "Couldn't read the cards of docs: EACCES: permission denied"];
  const at = { repo: null, repos: ["api", "web"].map((name) => ({ name, folder: `/code/${name}` })), noRepo: "The space /s has more than one repo.", unread };
  world.kept["hive-seen"] = { ...at, cards: [other("pull", "See PR", { repo: "api" })] };
  assert.deepEqual(red(), says);
  assert.equal(all().filter((text) => text === "LAB-1").length, 1, "the card of the other repo shows");
  world.kept["hive-seen"] = { ...at, cards: [] };
  assert.deepEqual(red(), says);
  for (const none of ["No cards yet. Start one with hive run.", "No card matches the search."]) assert.ok(!all().includes(none), `it can't tell that: ${none}`);
  world.kept["hive-seen"] = { repo: "/code/api", repos: null, cards: [], noRepo: null, unread };
  assert.deepEqual(red(), says, "also where only one repo of the space can be opened");
});

test("a long number shows whole, in a column as wide as it needs, and a short one lines up with it", async () => {
  const { draw } = await panel(working({ id: "LAB-12345" }), other("short", "On PR", { id: "LAB-9" }));
  // tsc reads issues.ts, the script beside the panel's issues.js, for the types of this path.
  const { numberWidth } = (await import("../../herdr/mods/hive/issues.js")) as unknown as { numberWidth: (identifiers: string[]) => number };
  const { ids } = draw();
  const [long, short] = [ids.get(`id-${FOLDER}`), ids.get("id-/code/short")];
  assert.deepEqual(read(long).texts.map(({ text }) => text), ["LAB-12345"]);
  assert.deepEqual(read(short).texts.map(({ text }) => text), ["LAB-9"]);
  assert.equal(long.wide, numberWidth(["LAB-12345"]));
  assert.ok(long.wide > 54, "wider than the column that cut it off");
  assert.equal(short.wide, long.wide, "the numbers line up");
});

test("a card whose app is up on the tailnet has Open app, which opens its URL in the browser and not the card, and one whose app isn't has none", async () => {
  const app = { name: "web", url: "http://100.64.0.1:56009" };
  const { draw } = await panel(working({ app }), other("pull", "On PR", { app }), other("none", "Working", { app: null }));
  const drawn = draw();
  assert.equal(drawn.ids.get(`open-app-/code/none`), undefined);
  assert.ok(drawn.ids.get(`open-app-/code/pull`) !== undefined, "also once no hive runs it, while its stack is up");
  const cx = context();
  for (const id of ["open-app", "open-app-box", "card"]) {
    const element = drawn.ids.get(`${id}-${FOLDER}`);
    assert.ok(element !== undefined, `there is a ${id}`);
    if (!cx.stopped && "click" in element) element.click({}, cx);
  }
  cx.open = false;
  assert.deepEqual(cx.opened, [app.url]);
  assert.deepEqual(world.runs, [], "it opens no tab");
});

test("Stop can't be pressed again until the card runs anew", async () => {
  const { see, draw, can, click, end } = await panel(working());
  const before = draw();
  click(before);
  assert.equal(can(), false);
  click(before); // It can come before the button is drawn as dimmed.
  click();
  see(working({ since: Date.now() + 60_000, text: "review" }));
  assert.equal(can(), false, "a step that ends meanwhile changes nothing");
  see(working({ pid: null }));
  assert.equal(can(), false, "nor does its hive ending before its agent");
  see(working());
  assert.equal(world.asked.length, 1);
  assert.deepEqual(world.runs, [], "nor does a click on the dimmed button open a tab");

  await end(STOPPED);
  assert.equal(can(), false, "the panel has yet to read that it stopped");
  click(before);
  assert.equal(world.asked.length, 1);

  see(other("export", "Stuck", { folder: FOLDER }));
  assert.equal(can(), null);
  see(working({ pid: 8 }));
  assert.equal(can(), true, "another hive runs it");
  see(working({ since: Date.now() + 60_000 }));
  assert.equal(can(), true, "the same process runs it again, as a watch does");
});

/** Each row is how hive stop ends when it fails, what the card then says, and the hive that runs it by then, which is none when only its agent is left. */
const FAILED: [what: string, ends: () => unknown, says: string, pid: number | null][] = [
  [
    "finds that the watch hasn't let go of the card",
    () => ({ code: 1, stdout: "", stderr: "hive watch hasn't let go of this card yet. Wait until it does. It runs no more steps of it.\n" }),
    "hive watch hasn't let go of this card yet. Wait until it does. It runs no more steps of it.",
    7,
  ],
  [
    "finds the agent still at work",
    () => ({ code: 1, stdout: "", stderr: "Its agent is still at work. Wait until it ends, or stop it with:\n  kill 41\n" }),
    "Its agent is still at work. Wait until it ends, or stop it with:\n  kill 41",
    null,
  ],
  ["can't be run", () => Promise.reject(new Error("no such folder")), "Couldn't stop it: no such folder", 7],
];
for (const [what, ends, says, pid] of FAILED) {
  test(`a card says why when hive stop ${what}, until Stop is pressed again or its next step begins`, async () => {
    const { see, draw, can, click, end } = await panel(working());
    const why = () => draw().texts.filter(({ color }) => color === "ansi1").map(({ text }) => text);
    click();
    see(working({ pid }));
    await end(ends());
    assert.deepEqual(why(), [says]);
    assert.equal(can(), true);

    see(working({ pid, since: Date.now() + 60_000 }));
    assert.deepEqual(why(), []);
    see(working({ pid }));
    click();
    assert.deepEqual([why(), can(), world.asked.length], [[], false, 2]);
  });
}

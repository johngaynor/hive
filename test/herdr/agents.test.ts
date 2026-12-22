import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const FOLDER = "/code/api-worktrees/export";
/** A card that the hive with this `pid` runs, as cards.ts gives it. With null, only its agent is left. */
const working = ({ folder = FOLDER, pid = 7, ...more }: { folder?: string; pid?: number | null; [more: string]: unknown } = {}) => ({ id: "LAB-1", title: "Export orders", name: "export", folder, status: "Working", text: "build", since: 1000, steps: ["plan", "build"], at: 1, model: "", cost: null, pid, asks: null, link: null, resume: null, answer: null, said: null, clear: null, stop: { key: folder, command: ["node", "cli.ts", "stop"] }, ...more });
const other = (name: string, status: string, more: object = {}) => working({ name, folder: `/code/${name}`, status, pid: null, stop: null, ...more });
const STOPPED = { code: 0, stdout: "The card has stopped.\n", stderr: "" };

/** The Agents section with these cards read, and what a person does to it. */
async function panel(...cards: object[]) {
  newWorld();
  fakeHerdr();
  const { AgentsSection } = await import("../../herdr/mods/hive/agents.js");
  const start = context();
  const section: any = new AgentsSection(start);
  start.open = false;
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

test("with no repo, the panel says why the space can't be used, when cards.ts says so, and else to open a terminal in a repo", async () => {
  const { draw } = await panel();
  const unreadNote: (at: any) => string | null = (await import("../../herdr/mods/hive/agents.js")).unreadNote;
  const noRepo = `The space /s has no repo.\nTo add one, link to the repo's main folder:\n  ln -s "<repo's main folder>" "/s/repos/"`;
  world.kept["hive-seen"] = { repo: null, cards: [], noRepo };
  assert.ok(draw().texts.some(({ text }: { text: string }) => text === noRepo));
  const { Dashboard } = await import("../../herdr/mods/hive/dashboard.js");
  assert.deepEqual(read((new Dashboard(context()) as any).draw(THEME)).texts.map(({ text }) => text), [noRepo], "the Dashboard says it too");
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

  world.kept["hive-seen"] = { repo: "/code/api", repos: [], cards: [working({ repo: null })], noRepo: null };
  assert.ok(!draw().ids.has(`repo-${FOLDER}`), "with one repo there is no Tag");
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

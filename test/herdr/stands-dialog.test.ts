// Starts hive: none
// The dialog of the layout hive-v3 that a click on a See PR or No PR row opens.
import assert from "node:assert/strict";
import { test } from "node:test";
import { THEME, context, fakeHerdr, newWorld, read, world } from "../fake-herdr.ts";

const MINUTE = 60_000;
const FOLDER = "/code/total";
const PULL = "https://github.com/acme/api/pull/31";
const LINEAR = "https://linear.app/acme/issue/LAB-126/show-a-total";
const GITHUB = "https://github.com/acme/api/issues/12";

/** A card in /code/total, as cards.ts gives it, whose pull request can be merged. */
const seePr = (more: object = {}) => ({
  id: "LAB-126", title: "Show an order's total", name: "total", folder: FOLDER, status: "See PR", text: `ready to merge, ${PULL}`, steps: ["plan", "build", "review", "pr"], at: 4,
  since: Date.now() - 185 * MINUTE, model: "", cost: 6.2, issue: null, link: null, pid: null, asks: null, resume: null, answer: null, stop: null, ...more,
});
const noPr = (more: object = {}) => seePr({ id: null, status: "No PR", text: "ended after pr, with no pull request", cost: null, ...more });

/** What the panel last read, in the repo at `repo`. */
const tells = (cards: object[], repo = "/code/api") => (world.kept["hive-seen"] = { repo, cards, watch: null });

/** The dialog of the card in /code/total, over V3 with these cards. */
async function dialog(cards: object[]) {
  newWorld({ props: { part: "stands", folder: FOLDER, overlay: "o1" } });
  tells(cards);
  fakeHerdr();
  await import("../../herdr/mods/hive/agents.js"); // First, as main.js has it, since it and dashboard.js import each other.
  const { StandsDialog }: any = await import("../../herdr/mods/hive/stands-dialog.js");
  const cx = context();
  const view = new StandsDialog(cx);
  const drawn = () => read(view.draw(THEME));
  return {
    cx,
    drawn,
    says: () => drawn().texts.map(({ text }) => text),
    /** A click on the element with this id. */
    click: (id: string) => {
      const cx = context();
      drawn().ids.get(id).click({}, cx);
      return cx;
    },
  };
}

/** Each row is a card, the colour of each of its steps, the tooltip of those, and what its dialog says under how it stands. */
const DIALOGS: [what: string, card: any, bars: string[], tip: string, facts: string[]][] = [
  ["a See PR card past its steps, with a cost", seePr(), Array(4).fill("dim"), "Past all 4 steps", ["Steps", "Past all 4 steps", "Cost", "$6.20"]],
  ["a No PR card with no issue and no cost", noPr(), Array(4).fill("dim"), "Past all 4 steps", ["Steps", "Past all 4 steps"]],
  ["a card that is still on a step, with a model", seePr({ at: 2, model: "fable" }), ["dim", "dim", "blocked", "border"], "On review, step 3 of 4", ["On step", "review, 3 of 4", "Agent", "Fable", "Cost", "$6.20"]],
];
for (const [what, card, bars, tip, facts] of DIALOGS) {
  test(`the dialog of ${what} has the card, how it stands and since when, and what is known of its step, model and cost`, async () => {
    const { cx, drawn, click } = await dialog([card]);
    const { texts, ids } = drawn();
    assert.deepEqual(texts.map(({ text }) => text), [card.status, card.id ?? "total", "Show an order's total", "×", "plan · build · review · pr", card.text, "It has stood so for 3h", ...facts]);
    assert.equal(texts[0]!.color, "blocked");
    const light = ids.get("stands-light");
    assert.deepEqual([light.side, light.round, light.fill], [7, true, "blocked"]);
    assert.equal(ids.get("stands-title").tip, "Show an order's total");
    const steps = ids.get("stands-steps");
    assert.deepEqual([steps.tip, steps.kids.map(({ fill }: { fill: string }) => fill)], [tip, bars]);
    assert.equal(ids.get("stands-text").scrollsY, true, "a long line scrolls, so that the buttons stay in sight");
    const redraw = context();
    cx.timers.find(({ ms }: { ms: number }) => ms === 30_000)!.tick(redraw);
    assert.equal(redraw.notified, 1, "its time is drawn again as it goes by");
    click("stands-close");
    assert.deepEqual(world.closed, ["o1"]);
  });
}

/** Each row is the links of a card, and each button of its dialog with what it opens. */
const LINKS: [what: string, links: { link: string | null; issue: string | null }, buttons: [id: string, label: string, opens: string][]][] = [
  ["a pull request and an issue", { link: PULL, issue: LINEAR }, [["stands-pr", "Open PR", PULL], ["stands-issue", "Linear", LINEAR]]],
  ["only a pull request", { link: PULL, issue: null }, [["stands-pr", "Open PR", PULL]]],
  ["only an issue", { link: null, issue: LINEAR }, [["stands-issue", "Linear", LINEAR]]],
  ["an issue on GitHub", { link: null, issue: GITHUB }, [["stands-issue", "Open issue", GITHUB]]],
  ["no link", { link: null, issue: null }, []],
  ["links that are no web page", { link: "file:///Applications/Calculator.app", issue: "file:///Applications/Calculator.app" }, []],
];
for (const [what, links, buttons] of LINKS) {
  test(`the dialog of a card with ${what} has ${buttons.length === 0 ? "no button" : buttons.map(([, label]) => label).join(" and ")}`, async () => {
    const { drawn, says, click } = await dialog([seePr({ cost: null, ...links })]);
    assert.ok(says().includes("Past all 4 steps"));
    assert.deepEqual(says().slice(says().indexOf("Past all 4 steps") + 1), buttons.map(([, label]) => label));
    assert.deepEqual(["stands-pr", "stands-issue"].filter((id) => drawn().ids.has(id)), buttons.map(([id]) => id));
    for (const [id, , opens] of buttons) assert.deepEqual(click(id).opened, [opens]);
  });
}

const HEAD = ["LAB-126", "Show an order's total", "×", "plan · build · review · pr"];
const UNWATCHED = "ended after pr. Only hive watch can say how its pull request stands.";
/** Each row is what becomes of the card, whether it was there as the dialog opened, what the panel then reads, and what the dialog says. */
const CHANGES: [what: string, there: boolean, reads: () => void, says: string[]][] = [
  ["stands otherwise, with no link known any more", true, () => tells([seePr({ status: "On PR", text: UNWATCHED })]), ["On PR", ...HEAD, UNWATCHED, "It has stood so for 3h", "Steps", "Past all 4 steps", "Cost", "$6.20"]],
  ["is gone", true, () => tells([]), ["See PR", ...HEAD, "The card is gone.", "Open PR"]],
  ["is of another repo than the panel's", true, () => tells([], "/code/web"), ["See PR", ...HEAD, "The panel has the cards of another place now, so how this one stands isn't known here.", "Open PR"]],
  ["was gone before the dialog could read it", false, () => {}, ["×", "The card is gone."]],
];
for (const [what, there, reads, said] of CHANGES) {
  test(`when the card ${what}, the open dialog says so`, async () => {
    const { says } = await dialog(there ? [seePr({ link: PULL })] : []);
    says(); // Drawn once, before the card changes.
    reads();
    assert.deepEqual(says(), said);
  });
}

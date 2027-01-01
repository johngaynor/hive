// What the tile Pipeline of the layout hive-v3 shows: which factory and repo, and those
// to choose from, how many of their cards are under way and need you, a column for each
// step with the cards on it, how long a card usually is in it, the step where they pile
// up, and the cards that merged today. And the issues that wait to start, for the column
// Todo. It imports nothing of Herdr's, so that the tests can run it. pipeline-tile.js draws
// it, and pipeline-reads.ts reads the logs and what merged.
import { NEEDS } from "./answers.js";
import { groupsOf, repoNameOf, spaceNameOf } from "./groups.js";
import { median } from "./readings.js";

/** From this many cards on, a step can be the one where they pile up. */
const PILE = 3;
/** How a step ended when its time counts, and how old its line may be, as pipeline-reads.ts reads them. */
const COUNTED = ["done", "needs-human", "failed"];
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @typedef {{ repo: string, time: string, step: string, event: string, seconds: number }} Line
 * @typedef {{ repo: string, time: string, factory?: string }} Merge
 * @typedef {{ id: string | null, name: string, status: string, since: number, steps: string[], at: number, factory: string | null, repo?: string | null, herdrSpace?: string }} Card
 * @typedef {{ repo: string, herdrSpace: string, hiveSpace: string | null, links: string[] | null }} RepoOfAll What tells a repo of ALL from others, of what `listed` of all-spaces.js gives of it.
 * @typedef {{ steps: { name: string }[], starts: { step: string, label?: string }[], edges: { from: string, to: string, label?: string }[] }} Graph
 * @typedef {{ uses?: { folder: string }, unsure?: true }} Named
 * @typedef {{ id: string, identifier: string, title: string, state: { name: string, type: string, position: number }, parent: { id: string } | null, labels?: string[], blockers: { id: string }[] }} Issue
 * @typedef {{ list: Issue[] | null, all?: Issue[] | null, repos?: { name: string, links: string[] }[] | null, problem: string | null, unread?: object[], every?: boolean }} Issues What `state` of issues.js gives.
 * @typedef {Named & { name: string, repos?: (Named & { name: string })[] }} Space
 */

/** @param {{ status: string }} card */
export const isUnderWay = ({ status }) => status !== "Finished";
/**
 * Whether a card, as `shownAs` of answers.js gives it, needs you.
 * @param {{ status: string }} card
 */
export const needsYou = ({ status }) => NEEDS.includes(status);

/**
 * The folders of the factories that the space called `name` uses, for all of its repos and for one, from the
 * `spaces` that factories.ts lists, or null before it has. `all` is false when there may be others: while the spaces
 * or which one it is aren't known, and when hive can't tell the factory of the space or of a repo, which is `unsure`
 * then. One with neither that nor `uses` surely has none that cards go through, as a space that names one only for its repos.
 * @param {Space[] | null} spaces
 * @param {string | null} name
 */
export function usedIn(spaces, name) {
  const space = spaces?.find((one) => one.name === name);
  const named = space === undefined ? [] : [space, ...(space.repos ?? [])];
  return { folders: named.flatMap(({ uses }) => (uses === undefined ? [] : [uses.folder])), all: space !== undefined && !named.some(({ unsure }) => unsure) };
}

/**
 * The same for all the spaces with these `names`, as with ALL chosen, each factory once. A null among them stands for
 * repos whose space hive can't tell, which may use any. With no names, there is none once the spaces have been read.
 * @param {Space[] | null} spaces
 * @param {(string | null)[]} names
 */
export function usedInEach(spaces, names) {
  const each = names.map((name) => usedIn(spaces, name));
  return { folders: [...new Set(each.flatMap(({ folders }) => folders))], all: spaces !== null && each.every(({ all }) => all) };
}

/**
 * The folder of the factory to show, or null with none: `kept`, the one that showed last, while it is still one that
 * the space uses or a card under way has, or else the one of those with the most cards under way, and the first by the
 * folder's name when they have the same. `used` has those that the space uses. `sure` says whether `cards` and `used`
 * are surely all of them. While they may not be, `kept` stays, since what has it may be missing.
 * @param {Card[]} cards
 * @param {string[]} used
 * @param {string | null} kept
 * @param {boolean} sure
 */
export function factoryToShow(cards, used, kept, sure) {
  const counts = countsOf(cards, used);
  if (kept !== null && (!sure || counts.has(kept))) return kept;
  const [first] = [...counts].sort(([a, m], [b, n]) => n - m || byName(a, b));
  return first?.[0] ?? null;
}

/**
 * The factories to choose from, each with its folder and that folder's name, by name: those in `used`, which the space
 * uses, any other that a card under way has, and `shows`, the one that factoryToShow gives, which can be missing from
 * both while not all of them are known.
 * @param {Card[]} cards
 * @param {string[]} used
 * @param {string | null} shows
 */
export function factoriesOf(cards, used, shows) {
  const folders = countsOf(cards, shows === null ? used : [...used, shows]).keys();
  return [...folders].sort(byName).map((folder) => ({ folder, name: nameOf(folder) }));
}

/**
 * How many cards under way each factory has, by its folder, with those in `used` also when they have none.
 * @param {Card[]} cards
 * @param {string[]} used
 */
function countsOf(cards, used) {
  /** @type {Map<string, number>} */
  const counts = new Map(used.map((folder) => [folder, 0]));
  for (const { factory } of cards.filter(isUnderWay)) if (factory !== null) counts.set(factory, (counts.get(factory) ?? 0) + 1);
  return counts;
}

/** @param {string} folder */
const nameOf = (folder) => folder.split("/").at(-1) ?? "";
/** @type {(a: string, b: string) => number} */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/**
 * The order of two factories by the names of their folders, and by their paths when these are the same.
 * @param {string} a
 * @param {string} b
 */
const byName = (a, b) => compare(nameOf(a), nameOf(b)) || compare(a, b);

/**
 * The names of the repos to choose from, of the `repos` that the panel read, which only a space with several has.
 * @param {{ name: string }[] | null | undefined} repos
 */
export function reposOf(repos) {
  const names = (repos ?? []).map(({ name }) => name);
  return names.length > 1 ? names : [];
}

/**
 * The name of the repo to show, or null for all of them: the `picked` one, while it is among `names`, those to choose from.
 * @param {string[]} names
 * @param {string | null} picked
 */
export const repoToShow = (names, picked) => (picked !== null && names.includes(picked) ? picked : null);

/**
 * The cards of the repo of that name, or of a repo of ALL, as `listed` of all-spaces.js gives it, or all of them with null.
 * @template {Card} C
 * @param {C[]} cards
 * @param {string | RepoOfAll | null} repo
 */
export function cardsOfRepo(cards, repo) {
  if (repo === null) return cards;
  if (typeof repo === "string") return cards.filter((card) => card.repo === repo);
  return cards.filter((card) => card.herdrSpace === repo.herdrSpace && card.repo === repo.repo);
}

/**
 * The issues that wait to start, for the column Todo: those in a status of Linear's type `unstarted`, in the order of
 * the Issues list, so that a sub-issue is where its parent is. They are of the repo `repo`, as cardsOfRepo takes it, or
 * of all with null, when those with no label of a repo are there too. `waitsFor` is the name of the first issue in `all`, the open
 * ones that were read, that blocks one, or null. So a blocker of a team that isn't read doesn't count, as in Dependencies.
 * With `every`, when they are those of every space, each has the name of its space by its label as `space`, or null.
 * `known` is false while they can't be read, or haven't been. What was read before is then still given.
 * @param {Issues} at
 * @param {string | RepoOfAll | null} repo
 * @returns {{ known: boolean, issues: { id: string, name: string, title: string, status: string, waitsFor: string | null, space?: string | null }[] }}
 */
export function todoOf({ list, all, repos, problem, unread = [], every = false }, repo) {
  const nameById = new Map((all ?? []).map(({ id, identifier }) => [id, identifier])); // Only open ones are read.
  /** @type {Issue[]} */
  const inOrder = groupsOf(list ?? [], []).flatMap(({ rows }) => rows.map(({ issue }) => issue));
  const issues = inOrder
    .filter((issue) => issue.state.type === "unstarted" && isFor(issue, repo, repos ?? []))
    .map((issue) => {
      const { id, identifier, title, state, blockers } = issue;
      const blocker = blockers.find((one) => nameById.has(one.id));
      return { id, name: identifier, title, status: state.name, waitsFor: (blocker && nameById.get(blocker.id)) ?? null, ...(every && { space: spaceNameOf(issue) }) };
    });
  return { known: list !== null && !problem && unread.length === 0, issues };
}

/**
 * Whether an issue is for the repo `repo`, as todoOf takes it, by its labels. `repos` are the space's. One for a repo of
 * ALL has the label of its hive space, and where that has several repos also one that names the repo.
 * @param {Issue} issue
 * @param {string | RepoOfAll | null} repo
 * @param {{ name: string, links: string[] }[]} repos
 */
function isFor(issue, repo, repos) {
  if (repo === null) return true;
  if (typeof repo === "string") return repoNameOf(issue, repos) === repo;
  const { repo: name, hiveSpace, links } = repo;
  return hiveSpace !== null && spaceNameOf(issue) === hiveSpace && (links === null || repoNameOf(issue, [{ name, links }]) === name);
}

/**
 * What the tile shows of the factory in `folder`, whose `graph` is as factories.ts gives it, or null when it isn't
 * known. `cards` are all of the space's, as `shownAs` gives them. A step that only a label leads to has a column only
 * while a card is on it. So has one that isn't in the graph, after the others, as when the run goes through a copy of
 * the factory from before it lost the step, or the factories were read before it got it. With no graph, the steps are
 * those that the cards have. `unplaced` has the cards with no steps, since cards.ts couldn't tell where they stand, and
 * their `text` says why. They count too. A card of no factory, which has no run or one that can't be read, does not.
 * @template {Card} C
 * @param {C[]} cards
 * @param {string | null} folder
 * @param {Graph | null} graph
 */
export function pipelineOf(cards, folder, graph) {
  const its = cards.filter((card) => isUnderWay(card) && card.factory !== null && card.factory === folder);
  /** @type {Map<string, C[]>} */
  const on = new Map();
  /** @type {C[]} */
  const unplaced = [];
  for (const card of its) {
    const step = card.at === card.steps.length ? card.steps.at(-1) : card.steps[card.at];
    if (step === undefined) unplaced.push(card);
    else on.set(step, [...(on.get(step) ?? []), card]);
  }
  const all = graph === null ? stepsOf(its) : graph.steps.map(({ name }) => name);
  const always = graph === null ? new Set(all) : withNoLabel(graph);
  const steps = [...all.filter((step) => always.has(step) || on.has(step)), ...[...on.keys()].filter((step) => !all.includes(step))];
  const columns = steps.map((step) => {
    const here = [...(on.get(step) ?? [])].sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || a.since - b.since);
    return { step, cards: here, needs: here.filter(needsYou).length };
  });
  return { under: its.length, needs: its.filter(needsYou).length, unplaced, columns, pile: pileOf(columns) };
}

/**
 * The steps that a card with no label can come to.
 * @param {Graph} graph
 */
function withNoLabel({ starts, edges }) {
  const reached = new Set(starts.filter(({ label }) => label === undefined).map(({ step }) => step));
  // A set goes on to what is added on the way.
  for (const step of reached) for (const { from, to, label } of edges) if (from === step && label === undefined) reached.add(to);
  return reached;
}

/**
 * All the steps that `cards` have. A card's leave out those that only a label it doesn't have leads to, so it starts
 * from the card with the most, and each step that is missing goes after the one before it, or first when none is.
 * @param {Card[]} cards
 */
function stepsOf(cards) {
  const [first = [], ...others] = cards.map(({ steps }) => steps).sort((a, b) => b.length - a.length);
  const all = [...first];
  for (const steps of others) {
    steps.forEach((step, i) => {
      if (!all.includes(step)) all.splice(i === 0 ? 0 : all.indexOf(steps[i - 1] ?? "") + 1, 0, step);
    });
  }
  return all;
}

/**
 * The step with the most cards, when it has enough of them and no other has as many, or null.
 * @param {{ step: string, cards: unknown[] }[]} columns
 */
function pileOf(columns) {
  const [first, second] = [...columns].sort((a, b) => b.cards.length - a.cards.length);
  if (first === undefined || first.cards.length < PILE || first.cards.length === second?.cards.length) return null;
  return { step: first.step, count: first.cards.length };
}

/**
 * How long a card usually is in each of `steps`, those that have a column, by the step's name, without those that no
 * line is of: the median in seconds, and the length of its bar, as its percentage of the largest median of them. It goes
 * by the `lines` of the last 7 days, of the repo in the folder `repo`, or of all of them with null. A line doesn't say
 * which factory it was of, so two factories share the median of a step that both have.
 * @param {string[]} steps
 * @param {Line[]} lines
 * @param {string | null} repo
 * @param {number} now
 */
export function timesOf(steps, lines, repo, now) {
  const counted = lines.filter((line) => COUNTED.includes(line.event) && Date.parse(line.time) > now - KEPT_MS && (repo === null || line.repo === repo));
  const medians = steps.flatMap((step) => {
    const middle = median(counted.filter((line) => line.step === step).map(({ seconds }) => seconds));
    return middle === null ? [] : [{ step, median: middle }];
  });
  const largest = Math.max(0, ...medians.map(({ median }) => median));
  return new Map(medians.map(({ step, median }) => [step, { median, share: largest === 0 ? 0 : (100 * median) / largest }]));
}

/**
 * The cards that merged since midnight, by the local time, the newest first: those of the factory in the folder
 * `factory`, and those whose line names none, as an older hive wrote it, or all of them with null, when none can be told.
 * They are of the repo in the folder `repo`, or of all of them with null.
 * @template {Merge} M
 * @param {M[]} merged
 * @param {string | null} factory
 * @param {string | null} repo
 * @param {number} now
 */
export function mergedToday(merged, factory, repo, now) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return merged
    .filter((one) => Date.parse(one.time) >= midnight && (repo === null || one.repo === repo) && (factory === null || one.factory === undefined || one.factory === factory))
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

/**
 * How long a card has stood as it does, `since` then, such as 22m, 1h 05m or 2d.
 * @param {number} since
 * @param {number} now
 */
export function stoodFor(since, now) {
  const minutes = Math.max(0, Math.floor((now - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${String(minutes % 60).padStart(2, "0")}m` : `${Math.floor(hours / 24)}d`;
}

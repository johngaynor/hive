// What the tool start_card of hive remote does: it reads an issue as hive run in the
// space's folder would, and keeps a request to start its card, for the notifier to
// send to the paired Telegram chat, as approve_card does. It starts nothing itself,
// and takes only an issue's name, so that no app has hive work on a text of its own.

import path from "node:path";
import { cardsFrom } from "../card/breakdown.ts";
import { headOf, readCard, readLabelled } from "../card/card.ts";
import type { Card } from "../card/card.ts";
import { sourceOf } from "../card/source.ts";
import { refuseOthers } from "../card/start.ts";
import { HiveError, saidBy } from "../error.ts";
import { freePlace } from "../git/worktree.ts";
import { plain } from "../plain.ts";
import { factoryOf, ownFactories, pickRepo, repoInSpace } from "../space/space.ts";
import type { Act } from "./acts.ts";
import { MINUTES, keepRequest } from "./approvals.ts";
import { refuseUnaskable } from "./approve.ts";
import { readCards, refuseOther } from "./cards.ts";
import { asListed, foldersAt, foldersOf, linksOf, spacesOrFail } from "./spaces.ts";
import { ToolFailed, hiding, ownLine, ownTokens, reason, shown } from "./texts.ts";
import type { Hidden } from "./texts.ts";

/** What an issue is called, on GitHub or in Linear. */
const NAME = /^(#\d+|[a-z]\w*-\d+)$/i;

/** Asks the human to start the card of the issue called `asked` in the space called `space`, and says that it has. Throws a ToolFailed that says why when it doesn't ask. Nothing waits once the issue is read, so that no other call comes between the look at what waits already and the request that it keeps. */
export async function askStart(asked: unknown, space: unknown, { of, asks }: Pick<Act, "of" | "asks">): Promise<string> {
  if (typeof asked !== "string" || !NAME.test(asked)) throw new ToolFailed("start_card needs issue as text: the name of an issue, such as LAB-123 or #12.");
  const tokens = ownTokens();
  const spaces = spacesOrFail(tokens);
  refuseOther(space, spaces, tokens);
  const { name, folder, why } = spaces.find((one) => one.name === space)!;
  const { links, unread } = why === null ? linksOf(folder) : { links: [], unread: why };
  const hidden = hiding(tokens, [...spaces.flatMap((one) => foldersAt(one.folder)), ...factoriesAt(folder), ...links.flatMap((link) => foldersOf(folder, link))]);

  const problems = links.flatMap((link) => (link.why === null ? [whyNoneStarts(link.main)] : []));
  if (problems.every((problem) => problem !== null)) {
    const [first] = problems;
    // With no repo, that is what stops each card, also when the space's factory can't be used.
    throw noneStarts(`the space ${name}`, first === undefined ? reason(unread ?? "The space has no repo that hive can use.", hidden) : asListed(first, name, hidden), hidden);
  }

  const { main, card } = await readAs(asked, folder, hidden);
  const repo = links.find((link) => link.main === main)?.name;
  if (repo === undefined) throw new ToolFailed(shown(`hive run in the folder of the space ${name} takes another repo than the space's.`, hidden)); // As when that folder is in a checkout itself.
  const problem = whyNoneStarts(main);
  if (problem !== null) throw noneStarts(`the repo ${repo} of the space ${name}`, asListed(problem, name, hidden), hidden);
  // A card's text starts with its issue, but for one of plain text, which no issue's name gives.
  const issue = sourceOf(card.card);
  if (issue === null) throw new ToolFailed(`hive can't tell which issue ${asked} is.`);
  of(issue.name);
  inHivesWords(hidden, () => refuseOthers(repoInSpace(main), card.card, card.labels));
  const [there] = cardsFrom(main, issue.name);
  if (there !== undefined) throw new ToolFailed(shown(`There is a card of ${issue.name} already: ${path.basename(there)}.`, hidden));
  // Such as when the worktree of a card was removed by hand, and its branch is still there. What hive says after its first sentence is for whoever types a card's text.
  inHivesWords(hidden, () => freePlace(main, card.card), (text) => reason(text, hidden));

  refuseUnaskable(readCards(), (request) => request.tool === "start_card" && request.link === issue.link, "a start of this issue");
  asks(keepRequest({ tool: "start_card", issue: issue.name, title: plain(headOf(card.card).title), link: issue.link, space: name, repo, main }));
  return `Asked. The start waits for you to confirm it in Telegram, for ${MINUTES} minutes.`;
}

/** The folders of the space's own factories, which hive names when one isn't for a repo, or none when they can't be read. */
function factoriesAt(space: string): string[] {
  try {
    return ownFactories(space).map((name) => path.join(space, "factories", name));
  } catch {
    return []; // Then no factory of the space's own can be used, and none is named as not for a repo.
  }
}

/** Why no card starts in the repo with its main folder in `main`, or null when one does. It is as hive says it to you, so it can quote a file, and asListed makes it fit to give. */
function whyNoneStarts(main: string): string | null {
  try {
    factoryOf(main);
    return null;
  } catch (error) {
    return saidBy(error); // Any error, as one from git, which isn't a HiveError.
  }
}

/** That no card starts in `where`, and `why`, which is fit to give already. */
const noneStarts = (where: string, why: string, hidden: Hidden) => new ToolFailed(asSentence(`No card starts in ${shown(where, hidden)}: ${why}`));

/** The repo of the space in `folder` that the issue is for, by its main folder, and the issue's card, as hive run there would have them. Throws a ToolFailed that says why when it would start none. */
async function readAs(asked: string, folder: string, hidden: Hidden): Promise<{ main: string; card: Card }> {
  let card: Card | null = null; // Kept once it is read for its label, so that its issue is read only once.
  return inHivesWords(hidden, async () => {
    const main = await pickRepo(folder, "card", undefined, async () => {
      card = await readLabelled(asked);
      return card && { name: headOf(card.card).id ?? asked, labels: card.labels };
    });
    if (main === null) throw new HiveError("The space isn't there any more.");
    return { main, card: card ?? (await readCard(asked, undefined, main)) };
  });
}

/** What `work` gives. A HiveError that it throws, or that what it gives fails with, becomes a ToolFailed with its first line, since the others list folders and commands. All of that line is given, since the title of an issue that is in it may have a full stop, unless `short` gives less of it. */
function inHivesWords<Given>(hidden: Hidden, work: () => Given, short = (text: string) => ownLine(text, null, hidden)): Given {
  const told = (error: unknown) => (error instanceof HiveError && !(error instanceof ToolFailed) ? new ToolFailed(asSentence(short(error.message))) : error);
  try {
    const given = work();
    return given instanceof Promise ? (given.catch((error: unknown) => Promise.reject(told(error))) as Given) : given;
  } catch (error) {
    throw told(error);
  }
}

/** The text with a full stop in place of a colon at its end, after which hive goes on with a list that isn't given. */
const asSentence = (text: string) => text.replace(/:$/, ".");

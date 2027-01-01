// Which cards and which issues a search finds, and the line under a card's title. It imports nothing of Herdr's, so
// that the tests can run it.

/** The cards that have every word of `search` in what their rows show, with the whole text of the line, as its tooltip has it, whatever its case. An empty search finds them all. */
export function found(cards, search) {
  return having(cards, search, (card) => [card.id, card.spaceName, card.repo, card.title, card.status, lineOf(card)]);
}

/**
 * The same of issues, by their identifier, their title and the name of their status, and by the name of their space where
 * the rows show that, which `spaceOf` then gives of an issue, or null for none.
 * @param {object[]} issues
 * @param {string} search
 * @param {(issue: any) => string | null} [spaceOf]
 */
export function foundIssues(issues, search, spaceOf = () => null) {
  return having(issues, search, (issue) => [issue.identifier, spaceOf(issue), issue.title, issue.state.name]);
}

/** Those of `list` that have every word of `search` in the texts that `shows` gives of them. */
function having(list, search, shows) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((one) => {
    const text = shows(one).join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** The name of a `model` as the factory has it, with a capital. */
export const modelName = (model) => `${model[0].toUpperCase()}${model.slice(1)}`;

/** The line under a card's title: how it stands, after the model of the step it is on when the factory names one. While its tests run, the list Agents shows it without their count, which has a row of its own. */
export function lineOf({ model, text }) {
  return model ? `${modelName(model)} · ${text}` : text;
}

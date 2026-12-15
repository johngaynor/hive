// Which cards a search finds, and the line under a card's title. It imports nothing of Herdr's, so that the tests
// can run it.

/** The cards that have every word of `search` in what their rows show, whatever its case. An empty search finds them all. */
export function found(cards, search) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return cards.filter((card) => {
    const shows = [card.id, card.title, card.status, lineOf(card)].join("\n").toLowerCase();
    return words.every((word) => shows.includes(word));
  });
}

/** The line under a card's title: how it stands, after the model of the step it is on when the factory names one. */
export function lineOf({ model, text }) {
  return model ? `${model[0].toUpperCase()}${model.slice(1)} · ${text}` : text;
}

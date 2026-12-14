// Which cards a search finds. It imports nothing of Herdr's, so that the tests
// can run it.

/** The cards that have every word of `search` in what their rows show, whatever its case. An empty search finds them all. */
export function found(cards, search) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return cards.filter((card) => {
    const shows = [card.id, card.title, card.status, card.text].join("\n").toLowerCase();
    return words.every((word) => shows.includes(word));
  });
}

// Which issue a card came from, and which issue it is one part of, read from the
// card's text as cardOf in card.ts writes it. It imports nothing, so that what
// reads a card's issue needs none of card.ts.

/**
 * The issue that a card came from, or null when it came from none. That goes by
 * the card's text, as cardOf writes it, since a run keeps the issue's link only
 * when that can be broken down.
 */
export function sourceOf(card: string): { name: string; link: string } | null {
  const [, name, link] = /^(\S+) .*\n\nLink: (\S+)(?:\n\n|$)/.exec(card) ?? [];
  // Someone can write such a line in a card of their own, about an issue that isn't the card.
  return name === undefined || link === undefined || !link.split("/").includes(name.replace("#", "")) ? null : { name, link };
}

/**
 * The issue that a card is one part of, or null when it is a part of none. That
 * goes by the line that cardOf writes of the parent, as sourceOf goes by the
 * card's own.
 */
export function partOf(card: string): { name: string; link: string } | null {
  const [, name, link] = /^This card is one part of (\S+) .*?, (\S+?)\. Do only what the card asks\./m.exec(card) ?? [];
  // Someone can write such a line in a card of their own, about an issue that isn't the card's parent.
  return name === undefined || link === undefined || !link.split("/").includes(name.replace("#", "")) ? null : { name, link };
}

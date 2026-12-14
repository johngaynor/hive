// The tabs of Herdr that cards run in, and how long a card has stood as it does,
// for the Agents section and the Dashboard.
import { run, spaces } from "herdr";
import { tabOf } from "./seen.js";
import { show } from "./views.js";

/** Goes to the card's tab, or opens one in its folder. */
export function goTo(card) {
  show("work");
  const tab = tabFor(card);
  if (tab === null) run("tab.new", { name: tabName(card.name), folder: card.folder });
  else run("tab.select", { id: tab.id });
}

/** The tab that hive runs the card in, or else the one that was opened in its folder, and whether it is the one you are in. Null when there is none. */
export function tabFor({ name, pid }) {
  const all = spaces().flatMap((space) => space.tabs.map((tab) => ({ ...tab, shows: space.active && tab.active, here: space.active })));
  const runs = pid === null ? null : tabOf(pid);
  return all.find(({ id }) => id === runs) ?? all.find((tab) => tab.here && tab.name === tabName(name)) ?? null;
}

/** It starts with hive, so that nothing else that goes by the names of tabs takes it for its own. */
export function tabName(name) {
  return `hive: ${name}`;
}

export function age(since) {
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d`;
}

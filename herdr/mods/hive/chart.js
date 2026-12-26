// How the charts of balance-chart.js and scaling-chart.js, and the tile that draws the
// first, say a time. It imports nothing of Herdr's, so that the tests can run it.

/**
 * 09:07, by the local time.
 *
 * @param {number} at
 */
export function timeOf(at) {
  const date = new Date(at);
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * 22 Dec 09:07, by the local time, as hive's commands say a moment.
 *
 * @param {number} at
 */
export function momentOf(at) {
  const date = new Date(at);
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${timeOf(at)}`;
}

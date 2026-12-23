// What the charts of balance-chart.js and scaling-chart.js share. It imports
// nothing of Herdr's, so that the tests can run it.

/**
 * 09:07, by the local time.
 *
 * @param {number} at
 */
export function timeOf(at) {
  const date = new Date(at);
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

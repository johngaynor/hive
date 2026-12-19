// What the Tests view says of what the tests used: the total, over how many runs,
// the rent, a row for each machine, with the machines' order and colours, and one
// for each of the last runs. It imports nothing of Herdr's, so that the tests can
// run it. runs.ts reads the runs, runs.js draws.
import { short } from "./readings.js";

/** The machines' colours, in their order. After the last they start again. */
const COLORS = ["#ffaf00", "#875f00", "#ffffd7", "#949494", "#d78700", "#585858", "#ffd787"];
/** What stands for a figure or a result that a run's line doesn't have. */
export const NONE = "–";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The machines in the order that the tab has them, each with its names and its
 * colour: this Mac, whose `on` is null, the `others` that tests.js names,
 * and those in `ran` that are neither. One that has run nothing is there too, so
 * that its first run doesn't change the colours of those after it. `own` is the
 * name that the user gave this Mac, or null when it has none.
 *
 * @param {string[]} others
 * @param {(string | null)[]} ran
 * @param {string | null} [own]
 * @returns {{ on: string | null, name: string, full: string, color: string }[]}
 */
export function machinesOf(others, ran, own = null) {
  return [...new Set([null, ...others, ...ran])].map((on, i) => {
    const full = on ?? own ?? "This Mac";
    return { on, name: short(full), full, color: COLORS[i % COLORS.length] };
  });
}

/** The words and the rows of the tab. `usage` is what runs.ts prints, with at least one run, and `others` the other machines as tests.js names them. */
export function usedOf({ since, hours, runs, waited, rent, name: own, machines, last }, others) {
  const most = Math.max(...machines.map(({ hours }) => hours));
  const all = machinesOf(others, machines.map(({ on }) => on), own);
  const counted = `${figure(runs)} ${runs === 1 ? "run" : "runs"}`;
  return {
    since: `since ${dayOf(new Date(since))}`,
    total: figure(hours, 2),
    about: `over ${counted}, ${dollars(rent)} to rent`,
    rows: all.flatMap(({ on, name, full, color }) => {
      const its = machines.find((machine) => machine.on === on);
      if (its === undefined) return [];
      const share = most === 0 ? 0 : (100 * its.hours) / most;
      return [{ name, full, color, share, total: figure(its.hours, 2), day: figure(its.day, 2), runs: figure(its.runs), cpu: `${figure(its.cpu)}s` }];
    }),
    count: `${last.length < runs ? `the last ${last.length} of ${figure(runs)}` : counted}, ${figure(waited)} waited for a machine`,
    last: last.map(({ time, repo, on, waited, waitedLong, seconds, cpu, passed, tests, card }) => {
      const { name, full, color } = all.find((machine) => machine.on === on);
      return {
        ended: timeOf(new Date(time)), id: card?.id ?? "", title: card?.title ?? repo, name, full, color,
        waited: waited === null ? NONE : `${figure(waited)}s`, waitedLong, took: `${figure(seconds)}s`, cpu: `${figure(cpu)}s`,
        tests: tests === null ? NONE : figure(tests), result: passed === null ? NONE : passed ? "passed" : "failed",
      };
    }),
  };
}

/** 14 Dec. */
export const dayOf = (date) => `${date.getDate()} ${MONTHS[date.getMonth()]}`;

/** Such as 03:06, in local time. */
const timeOf = (date) => [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");

/** 5,122 and 1,205.37. */
function figure(amount, digits = 0) {
  const [whole, part] = amount.toFixed(digits).split(".");
  const commas = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return part === undefined ? commas : `${commas}.${part}`;
}

const dollars = (amount) => (amount > 0 && amount < 0.01 ? "<$0.01" : `$${figure(amount, 2)}`);

// Finds what worker.sh, or overdue.sh beside a run here, puts in the output of
// the tests between two marks. hive test takes that out of what it shows, and the
// dispatcher counts each run's tests by it.

/**
 * What worker.sh puts in the output of the tests: a count of those that have
 * passed and failed, and of all there are, or at the end the processor time they
 * took, as a shell says it, the lines of their report on those that failed, and
 * the load of the run, as overdue.sh notes it, and when each test file that
 * ended ran. The other is one that has come only in part. Neither takes more
 * than it has to, since the tests can print the same character.
 */
const MARK = /\x1e(?:(\d+) (\d+) (\d+)|(\d+m[\d.,]+s \d+m[\d.,]+s)|failed\n((?:failed[^\n\x1e]*\n(?:  [^\n\x1e]*\n)*)+)|load\n(processors \d+\n(?:\d+ \d+\.\d\d\n)*)|files\n((?:\d+ \d+ [^\n\x1e]*\n)*))\x1e/g;
const MARK_IN_PART = /\x1e(?:[\dms., ]*|[failed]{1,6}|failed\n(?:(?:f|  )[^\n\x1e]*\n)*(?:[f ][^\n\x1e]*)?|[load]{1,4}|load\n[\w .\n]*|[files]{1,5}|files\n(?:\d+ \d+ [^\n\x1e]*\n)*(?:\d+(?: (?:\d+(?: [^\n\x1e]*)?)?)?)?)$/;

/** How many tests have ended, and how many there are in all, or 0 when they don't say. */
export interface Counts {
  passed: number;
  failed: number;
  total: number;
}

/** Who is told what each of the marks says. */
export interface Marks {
  took?: (times: string) => void;
  count: (counts: Counts) => void;
  /** The lines of the report on the tests that failed. */
  failed?: (lines: string) => void;
  /** The load of the run: a line with the number of processors, and then one for each time that it was noted, with the seconds since the tests began and the processor time by then. */
  load?: (lines: string) => void;
  /** When each test file that ended ran: a line each, with the seconds since the tests began that it started and ended at, and its name. */
  files?: (lines: string) => void;
}

/** Reads the output of one start of the tests, a chunk at a time. */
export interface MarkReader {
  /** The chunk without its marks, where each byte is a character of its own. What may be the start of a mark is kept for the next one. */
  read: (chunk: Buffer) => string;
  /** What is still kept, which was the tests' own when nothing more comes. */
  rest: () => string;
}

export function markReader(marks: Marks): MarkReader {
  let part = "";
  return {
    read: (chunk) => {
      const text = (part + chunk.toString("latin1")).replaceAll(MARK, (_, passed, failed, total, times, lines, load, files) => { // latin1 keeps each byte as it is.
        if (lines !== undefined) marks.failed?.(Buffer.from(lines, "latin1").toString());
        else if (files !== undefined) marks.files?.(Buffer.from(files, "latin1").toString());
        else if (load !== undefined) marks.load?.(load);
        else if (times !== undefined) marks.took?.(times);
        else marks.count({ passed: Number(passed), failed: Number(failed), total: Number(total) });
        return "";
      });
      part = MARK_IN_PART.exec(text)?.[0] ?? "";
      return text.slice(0, text.length - part.length);
    },
    rest: () => part,
  };
}

// What hive needs of a place that issues are kept in. Each tracker is a file of
// its own beside this one, and index.ts lists them.

export interface Tracker {
  /** What a link to one of its issues looks like, to show someone whose link doesn't work. */
  example: string;
  /** The environment variables that hold its keys. No agent's session is given them. */
  keys: string[];
  /** Reads the issue that `link` leads to, or gives null when it isn't a link to one of this tracker's. Throws a HiveError that says what to do when the issue can't be read. */
  read(link: URL): Promise<Issue> | null;
}

export interface Issue {
  /** What its tracker calls it, such as `#12`. */
  name: string;
  title: string;
  /** Empty when it has none. */
  description: string;
  link: string;
}

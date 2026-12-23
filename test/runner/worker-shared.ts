// What more than one of the worker-*.test.ts files needs. It has no test of its
// own, since test/count.ts loads it only once for all of them.

/** What a file that the tests aren't to change holds, as the user had it, for a test to find it so again. It is a comment, since git's config files hold it too, and git fails on one that isn't valid. */
export const KEPT = "# as the user had it\n";

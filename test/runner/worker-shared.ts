// What more than one of the worker-*.test.ts files needs. It has no test of its
// own, since test/count.ts loads it only once for all of them.

/** What a file that the tests aren't to change holds, as the user had it, for a test to find it so again. It is a comment, since git's config and the shell's profiles are among those files, and every git, even `git --version`, fails on a config that it can't read. */
export const KEPT = "# as the user had it\n";

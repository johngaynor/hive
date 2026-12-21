// Whether hive can run on a Node, by its version. A Node older than 24.3.0
// prints a warning on stderr each time it strips the types of a .ts file,
// which breaks what reads hive's output, such as hive's own tests.

/** Whether hive runs on the Node of this version, given as `process.versions.node` gives it, such as `24.3.0`. */
export function nodeFits(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major > 24 || (major === 24 && minor >= 3);
}

/** The line that hive prints when it refuses to run on the Node of this version, at this path. */
export function oldNode(version: string, at: string): string {
  return `hive needs Node 24.3 or newer, and this is Node ${version}, at ${at}. An older Node prints a warning each time it starts hive, which breaks what reads hive's output.`;
}

// A stand-in for awk that takes no more than the one of a Mac does, so that a
// command which only the awks of Linux take fails its test there too.

import { writeFileSync } from "node:fs";
import path from "node:path";

/** Puts an awk in `folder` that runs the real one, but ends with an error when `-v` comes first and gives a value that starts with a `=`, as the one of a Mac does by its source. It is for bash, since the sh of a Linux computer, which is often dash, hands on no variable with a name that it can't set itself. */
export function putMacAwk(folder: string): void {
  const script = `#!/bin/bash
case "$1 $2" in "-v "*==*) echo "awk: invalid -v argument \\\`$2'" >&2; exit 2 ;; esac
PATH=/usr/bin:/bin exec awk "$@"
`;
  writeFileSync(path.join(folder, "awk"), script, { mode: 0o755 });
}

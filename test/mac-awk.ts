// A stand-in for awk that refuses one thing that the awk of a Mac refuses and
// those of Linux take, so that a command which does that fails its test there too.

import { writeFileSync } from "node:fs";
import path from "node:path";

/** Puts an awk in `folder` that ends with an error when a `-v` gives a value that starts with a `=`, as the one of a Mac does by its source. Else it runs the real one. It is for bash, since the sh of a Linux computer, which is often dash, hands on no variable with a name that it can't set itself. */
export function putMacAwk(folder: string): void {
  const script = `#!/bin/bash
before=
for arg; do
  [[ ! $before$arg =~ ^-v[A-Za-z_][A-Za-z0-9_]*== ]] || { echo "awk: invalid -v argument" >&2; exit 2; }
  before=
  [ "$arg" != -v ] || before=-v
done
PATH=/usr/bin:/bin exec awk "$@"
`;
  writeFileSync(path.join(folder, "awk"), script, { mode: 0o755 });
}

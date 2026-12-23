# Runs hive's own tests: those of the areas it is given, or all of them when it is
# given none. An area is a path under test/: a folder, where the area watch is every
# test file under test/watch/, or a file without .test.ts, where the area card/run is
# test/card/run.test.ts. A name that is both, such as fixture, is the two together. It
# is run in the folder that has test/ in it. An area with no folder and no file fails
# the run before any test starts.
# With TEST_SHARD, such as 1/12, it runs only that shard of those files, as CI does
# in each of its jobs. Each file is in one shard. shards.ts deals them out by how
# long each takes, which test/times.txt lists.
# With TEST_WITHOUT, such as "herdr/mod-check watch", it leaves out the files of those
# areas, also of a shard, since hive test runs them on the machine that hive.yaml pins
# them to. A run that has no file left passes.
# With TEST_TIMES=1, as in CI, the last that it prints is a line for each file that
# ran, with how long it took, as test/times.txt has it.
# Each test has 2 minutes, or TEST_TIMEOUT in milliseconds. One that takes longer
# fails by its name, and the others go on. A file can take longer than that.

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit # In full, since node takes test/report.ts for a package.

missing=
for area; do
  shift
  found=
  if [ -d "test/$area" ]; then
    set -- "$@" "test/$area/**/*.test.ts" # For count.ts and run.ts to expand, as below.
    found=yes
  fi
  if [ -f "test/$area.test.ts" ]; then
    set -- "$@" "test/$area.test.ts"
    found=yes
  fi
  [ -z "$found" ] || continue
  echo "There is no area $area, since there is no folder test/$area/ and no file test/$area.test.ts." >&2
  missing=yes
done
[ -z "$missing" ] || exit 1
[ $# -gt 0 ] || set -- "test/**/*.test.ts" # For count.ts and run.ts to expand, since sh doesn't know **.

node "$here/count.ts" "$@" || exit
# With exec, so that what stops this stops node.
exec node "$here/run.ts" "${TEST_TIMEOUT:-120000}" "$@"

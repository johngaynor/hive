# Runs hive's own tests: those of the areas it is given, where the area step is
# test/step.test.ts, or all of them when it is given none. It is run in the folder
# that has test/ in it. An area with no file fails the run before any test starts.

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit # In full, since node takes test/report.ts for a package.

missing=
for area; do
  shift
  set -- "$@" "test/$area.test.ts"
  [ -f "test/$area.test.ts" ] && continue
  echo "There is no area $area, since there is no file test/$area.test.ts." >&2
  missing=yes
done
[ -z "$missing" ] || exit 1
[ $# -gt 0 ] || set -- "test/**/*.test.ts" # For node to expand, since sh doesn't know **.

node "$here/count.ts" "$@" || exit
# With exec, so that what stops this stops node.
exec node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter="$here/report.ts" --test-reporter-destination=stdout "$@"

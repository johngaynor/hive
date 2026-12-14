# Takes a run of the tests that hive sends to this machine. hive gives ssh the
# whole of this script as its command (see testThere in tests.ts), so nothing of
# hive is installed here. It needs bash, git, tar and just.
#
# $1 is the size of the archive on stdin, which holds the checkout. After it,
# stdin stays open for as long as hive wants the run, so the run stops when
# stdin ends. sshd tells a command in no other way that its caller has gone.
#
# It exits as the tests did. 255 says they didn't run, as it does from ssh.

set -u
exec 3<&0 < /dev/null

runs=$HOME/hive-tests
own=$runs/$(date +%s)-$$
watcher=
tests=

fail() {
  echo "$1" >&2
  exit 255
}

finish() {
  trap "" TERM INT HUP
  exec > /dev/null 2>&1 # There may be no one left to write to.
  [ -z "$watcher" ] || kill -- "-$watcher"
  if [ -n "$tests" ]; then
    # What the tests left running goes too, since their folder does.
    kill -TERM -- "-$tests"
    for _ in {1..100}; do
      kill -0 -- "-$tests" || break
      sleep 0.1
    done
    kill -KILL -- "-$tests"
  fi
  rm -rf "$own"
}

# A process, by its id and when it started, since ids are used again.
holder() {
  echo "$1 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$1" 2> /dev/null)"
}

# Counts the runs that came before this one, whose folders sort first. One whose
# process has gone, as after a power cut, is cleared away.
ahead() {
  local LC_ALL=C run by count=0
  for run in "$runs"/*; do
    [ "$run" != "$own" ] || break
    [ -s "$run/holder" ] || continue
    by=$(cat "$run/holder")
    if [ "$by" = "$(holder "${by%% *}")" ]; then count=$((count + 1)); else rm -rf "$run"; fi
  done
  echo "$count"
}

"${SHELL:-bash}" -lc "command -v just" > /dev/null 2>&1 || fail "just isn't installed there, or isn't on the PATH of a login shell"
trap finish EXIT
trap "exit 143" TERM INT HUP
mkdir -p "$own/repo" && holder $$ > "$own/holder" && cd "$own/repo" || fail "couldn't make a folder in $runs there"

# Tests can count on git, as they can in a check on GitHub, which has one commit too.
{
  head -c "$1" <&3 | tar -xzf - && git init -q && git add -Af &&
    git -c user.name=hive -c user.email=hive@localhost -c commit.gpgsign=false commit -q --no-verify -m "The checkout as it stood"
} > "$own/said" 2>&1 || fail "couldn't unpack the checkout there: $(cat "$own/said")"

set -m # Each job it starts is a process group now, which can be stopped whole.
{ cat <&3; kill -TERM $$; } > /dev/null 2>&1 &
watcher=$!
set +m
command -v caffeinate > /dev/null && caffeinate -i -w $$ > /dev/null 2>&1 & # A Mac could fall asleep partway.

# One run at a time, in the order they came, however long that takes.
before=0
while count=$(ahead) && [ "$count" != 0 ]; do
  [ "$count" = "$before" ] || echo "Waiting there for the test runs ahead of this one: $count" >&2
  before=$count
  sleep 1 &
  wait $! # A signal cuts this short, unlike a plain sleep.
done

set -m
"${SHELL:-bash}" -lc "exec just test" 3<&- &
tests=$!
set +m
wait "$tests"
code=$?
[ "$code" != 255 ] || code=1
exit "$code"

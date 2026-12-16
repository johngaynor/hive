# Takes a run of the tests that hive sends to this machine, which hive calls $1.
# hive gives ssh the whole of this script as its command, after overdue.sh, whose
# functions it uses (see takeTests in tests.ts), so nothing of hive is installed
# here. It needs bash, git, tar and just. Each worker of hive's dispatcher runs it
# too, on the worker's own computer and with no ssh (see worker.ts).
#
# hive sends the checkout on stdin, as a line with the size of the archive and
# then the archive. It sends one run at a time, but other computers may send
# theirs too, so each run waits for those that came before it.
#
# While they run, it puts in their output how many have passed and failed, and
# how many there are in all, for hive to take out, when they report it in the
# file that HIVE_TESTS_REPORT names.
# Once they have ended, it puts there how much processor time they took, and which
# failed with what is said of each.
# When all have reported and the run still goes on a minute later, or when none
# has reported for 10 minutes, it ends the run, which has then failed. In the
# second case it also says which test files were still running, when the tests
# report those.
#
# stdin stays open for as long as hive wants the run, so the run stops when
# stdin ends. sshd tells a command in no other way that its caller has gone.
#
# It exits as the tests did. 255 says they didn't run, as it does from ssh.
#
# With check as $2, it only says whether this machine can take a run, how many
# it has already, and how busy it is. With readings as $3 too, it then prints what
# its system says of its processors and memory, for the Herdr panel, as parts that
# each start with a line `@@ name`. That takes a second. A tool that fails leaves
# its part out, and never changes how this ends.

set -u
exec 3<&0 < /dev/null

runs=$HOME/hive-tests
own=$runs/$(date +%s)-$$
name=$1
watcher=
counter=
testing=
stopped=

say() {
  echo "$name: $1" >&2
}

fail() {
  say "$1"
  exit 255
}

# Starts a command as a process group, which can be stopped whole. bash and the
# command's own process both make the group, and on a Mac the second of them may
# complain, though the group is there. So that is kept out of what hive shows.
start() {
  set -m
  { "$@" 2>&5 5>&- & } 5>&2 2> /dev/null
  set +m
}

# Waits for the command too. A signal cuts the wait short, as it would not for a
# plain command.
run() {
  start "$@"
  wait $!
}

# The ids of those in ours that aren't in the tests' own group, which gets its
# signal as a whole. Two would be one too many for tests that take the second to
# mean that they are to end at once.
elsewhere() {
  [ -n "$ours" ] || return 0
  { echo "$ours"; echo =; processes; } | LC_ALL=C awk -v own="$group" '
    $1 == "=" { all = 1; next }
    !all { ours[$1]; next }
    $1 in ours && $3 != own { print $1 }'
}

finish() {
  trap "" TERM INT HUP
  set +u # Before the first job, there is no $!.
  local job=$! # Kept by the shell itself, as a signal can come before this script could note it.
  exec > /dev/null 2>&1 # There may be no one left to write to.
  [ -z "$watcher" ] || kill -KILL -- "-$watcher"
  [ -z "$counter" ] || kill -KILL -- "-$counter"
  ours=
  if [ -n "$testing" ]; then
    # When hive ends the run, what has left for a group of its own goes too. The counter has seen it, or its parent is still there.
    if [ -n "$stopped" ]; then
      shell=$job
      group=$job
      ours=$(cat "$own/ours")
      look
    fi
    # Tests get 10 seconds to stop. What they left running goes too, since their folder does.
    kill -TERM -- "-$job" $(elsewhere)
    for _ in {1..100}; do
      [ -z "$stopped" ] || look
      kill -0 -- "-$job" || [ -n "$ours" ] || break
      sleep 0.1
    done
  fi
  [ -z "$job" ] || kill -KILL -- "-$job" $(elsewhere)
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

# The load of the last minute, and the processors it is shared by.
busy() {
  echo "$(LC_ALL=C uptime | sed "s/.*load average[s]*: *//; s/[ ,].*//") $(getconf _NPROCESSORS_ONLN)"
}

# What a Mac or a machine with /proc says of how busy it is, which load.ts reads. The
# first row that iostat prints is since the machine started, so it prints a second.
readings() {
  case "$(uname -s)" in
    Darwin)
      echo "@@ darwin"
      echo "@@ iostat"; iostat -w 1 -c 2
      echo "@@ vm_stat"; vm_stat
      echo "@@ sysctl"; sysctl hw.memsize kern.memorystatus_vm_pressure_level vm.swapusage # load.ts reads the swap too
      ;;
    Linux)
      echo "@@ linux"
      echo "@@ stat"; head -n 1 /proc/stat; sleep 1
      echo "@@ stat"; head -n 1 /proc/stat
      echo "@@ meminfo"; cat /proc/meminfo
      ;;
  esac 2> /dev/null
  return 0
}

# Tests can count on git, as they can in a check on GitHub, which has one commit too.
unpack() {
  local size
  read -r size <&4 && head -c "$size" <&4 | tar -xzf - && git init -q && git add -Af &&
    git -c user.name=hive -c user.email=hive@localhost -c commit.gpgsign=false commit -q --no-verify -m "The checkout as it stood"
}

# What counts says of the tests, between two marks that text doesn't have.
tests_ended() {
  printf "\036%s\036" "$1"
}

# The tests that failed by the report $1, as it has them, between two such marks, or
# nothing when none did. It is at most about 10 KB of each test and 100 KB in all,
# which is more than hive shows. A mark in the text becomes the sign that hive shows
# for it. This is too long to go out in one piece, so only once the tests have ended
# does nothing of theirs come in between.
tests_failed() {
  LC_ALL=C awk '
    /^failed/ { failed = 1; size = 0 }
    !/^failed/ && !/^  / { failed = 0 }
    !failed || size > 9990 { next }
    {
      gsub(/\036/, "␞")
      line = substr($0, 1, 10000 - size)
      size += length(line) + 1
      all += length(line) + 1
      if (all > 100000) exit
      if (!any++) printf "\036failed\n"
      print line
    }
    END { if (any) printf "\036" }' "$1"
}

# Says so every second that it has changed, and ends the run when it is overdue.
keep_counting() {
  local before= count
  exec 5>&2 2> /dev/null
  while sleep 1 && kill -0 $$; do
    count=$(counts "$report")
    [ "$count" = "$before" ] || tests_ended "$count"
    before=$count
    shell=$(cat "$own/shell") && [ -n "$shell" ] || continue
    group=$shell # It has one of its own, with nothing in it from before.
    if is_overdue "$count"; then
      ! stop_run "$report" || : > "$own/overdue"
      return
    fi
    echo "$ours" > "$own/ours.new" && mv "$own/ours.new" "$own/ours" # For finish, which may kill this partway.
  done
}

# times says how much processor time this shell has taken, and then, in a line of
# its own, how much all that it has waited for has.
just_test() {
  export HIVE_TESTS_REPORT=$report
  "${SHELL:-bash}" -lc "exec just test" 3<&- 4<&-
  local code=$?
  times > "$own/times"
  return "$code"
}

"${SHELL:-bash}" -lc "command -v just" > /dev/null 2>&1 || fail "just isn't installed, or isn't on the PATH of a login shell"
said=$(git --version 2>&1) || fail "git doesn't work: $said" # As after an update of macOS, which can take away its tools.
if [ "${2-}" = check ]; then
  echo "hive has $(ahead) runs, with a load of $(busy)"
  [ "${3-}" != readings ] || readings
  exit 0
fi

trap finish EXIT
trap "stopped=yes; exit 143" TERM INT HUP
mkdir -p "$own/repo" && holder $$ > "$own/holder" && mkfifo "$own/in" && cd "$own/repo" || fail "couldn't make a folder in $runs"

# Passes stdin on, so that its end is seen while nothing reads it. The pipe is
# opened to write too, or this would wait until something does read it.
exec 4<> "$own/in"
pass_on() {
  cat <&3 >&4
  kill -TERM $$
}
start pass_on > /dev/null 2>&1
watcher=$!
command -v caffeinate > /dev/null && caffeinate -i -w $$ > /dev/null 2>&1 & # A Mac could fall asleep partway.

# One run at a time, in the order they came, however long that takes.
before=0
while count=$(ahead) && [ "$count" != 0 ]; do
  [ "$count" = "$before" ] || say "waiting for the test runs ahead of this one: $count"
  before=$count
  run sleep 1
done

run unpack > "$own/said" 2>&1 || fail "couldn't unpack the checkout: $(cat "$own/said")"
report=$own/report
: > "$report"
start keep_counting
counter=$!
disown "$counter" # Or a newer bash says that it was killed, in what hive shows.
testing=yes
start just_test
echo $! > "$own/shell"
wait $!
code=$?
# So that the last count is the one below. When it is ending the run, it takes no notice, and finishes that first.
{ kill -TERM -- "-$counter"; while kill -0 "$counter"; do sleep 0.1; done; } 2> /dev/null
counter=
tests_ended "$(counts "$report")"
printf "\036%s\036" "$(tail -n 1 "$own/times")"
tests_failed "$report"
[ "$code" != 255 ] || code=1
[ ! -e "$own/overdue" ] || [ "$code" != 0 ] || code=1
exit "$code"

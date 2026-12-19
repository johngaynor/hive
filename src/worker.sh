# Does a run of the tests for a worker of hive's dispatcher, which calls this
# machine $1. worker.ts runs it, after overdue.sh, whose functions it uses. It
# needs bash, git, tar and just.
#
# The worker sends the checkout on stdin, as a line with the size of the archive
# and then the archive. It sends one run at a time, but there may be another
# worker on this machine, or one that was killed and whose tests still stop. So
# each run waits for those that came before it.
#
# While they run, it puts in their output how many have passed and failed, and
# how many there are in all, for hive to take out, when they report it in the
# file that HIVE_TESTS_REPORT names.
# Once they have ended, it puts there how much processor time they took, and which
# failed with what is said of each.
# When all have reported and the run still goes on a minute later, or when none
# has reported for 5 minutes, it ends the run, which has then failed. In the
# second case it also says which test files were still running, when the tests
# report those.
#
# stdin stays open for as long as the worker wants the run, so the run stops when
# stdin ends, which it also does when the worker is killed.
#
# It exits as the tests did. 255 says they didn't run.
#
# With run as $2, it runs the tests: those of the areas that come after it, or
# all of them when none do. With check as $2, it only says whether this machine
# can take a run, by how it exits.
# No $2 is a run of all the tests. A hive that was updated while it goes on, such
# as a worker, gives none, as it reads this file anew for each run.
#
# On a Mac, the tests run in the sandbox of sandbox.sb, which worker.ts puts in
# $sandbox_profile, with the checkout of hive that it runs from in $hive_checkout.
# They can't read the keys and sign-ins in the home folder, ask the keychain for
# a key, or write what runs later outside the sandbox, such as the shell's
# profiles. A sandbox can't start inside another, and hive's own tests start
# workers. So the sandbox has HIVE_SANDBOX name a file that it can't read, and a
# run that can't start a sandbox goes on in the one it is in, but only when that
# file can't be read. Anywhere else, the mark changes nothing. When the sandbox
# can't start otherwise, the machine can't take runs, and says why. A computer
# without sandbox-exec, such as one with Linux, runs the tests with no sandbox.
# They never get GH_TOKEN, GITHUB_TOKEN or SSH_AUTH_SOCK, not even from a profile.

set -u
exec 3<&0 < /dev/null

runs=$HOME/hive-tests
own=$runs/$(date +%s)-$$
name=$1
what=${2-run}
areas=${*:3}
watcher=
counter=
testing=
stopped=
sandbox=/usr/bin/sandbox-exec
sealed=$own/sealed
# How the tests are sandboxed: by this script, in the sandbox that it is in already, or not at all.
sandboxing=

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
# The areas are in the text of the command, since shells such as fish have no $@.
# hive lets through only names that mean nothing to a shell (see AREA in tests.ts).
# env takes out hive's keys, which the shell's profile may have set. The worker
# says which in keyless, but for one from before an update. unset isn't in fish.
just_test() {
  export HIVE_TESTS_REPORT=$report
  # Nor does it give the tests what reaches GitHub, which a profile may set again.
  local command="exec env ${keyless-} -u GH_TOKEN -u GITHUB_TOKEN -u SSH_AUTH_SOCK just test $areas"
  if [ "$sandboxing" = own ]; then
    sandbox_args
    HIVE_SANDBOX=$sealed "$sandbox" "${args[@]}" "${SHELL:-bash}" -lc "$command" 3<&- 4<&-
  else
    "${SHELL:-bash}" -lc "$command" 3<&- 4<&-
  fi
  local code=$?
  times > "$own/times"
  return "$code"
}

# The real path of $1, which is a full one, with no links in it, as the sandbox goes by those. One that isn't there is
# where it would be. Only the shell's own commands and readlink, as the PATH may have no others.
real_path() {
  local path=${1%/} rest= link
  for _ in {1..40}; do
    until [ -z "$path" ] || [ -e "$path" ] || [ -L "$path" ]; do
      rest=/${path##*/}$rest
      path=${path%/*}
    done
    [ -L "$path" ] || break
    link=$(/usr/bin/readlink "$path") || return
    case $link in
      /*) path=${link%/} ;;
      *) path=${path%/*}/${link%/} ;;
    esac
  done
  if [ -z "$path" ]; then
    : # The root.
  elif [ -d "$path" ]; then
    path=$(CDPATH= cd -P -- "$path" && pwd -P) || return
  else
    link=$(CDPATH= cd -P -- "${path%/*}/" && pwd -P) || return
    path=${link%/}/${path##*/}
  fi
  path=${path%/}$rest
  echo "${path:-/}"
}

# Each of these, one to a line, with the real path of the link itself where it is one, and of where it leads.
places() {
  local place folder
  for place; do
    folder=$(real_path "${place%/*}")
    echo "${folder%/}/${place##*/}"
    real_path "$place"
  done
}

# Puts in args what sandbox-exec is to be given before the command, for the sandbox of sandbox.sb.
sandbox_args() {
  local profile
  args=(-p "$sandbox_profile")
  args+=(-D "UNREADABLE=$(places "$HOME/.hive" "$HOME/.ssh" "$HOME/.config/gh" "$HOME/Library/Keychains" "$sealed")")
  for profile in .profile .bashrc .bash_profile .bash_login .zshenv .zprofile .zshrc .zlogin .zlogout .config/fish; do
    set -- "$@" "$HOME/$profile"
  done
  args+=(-D "UNWRITABLE=$(places "$hive_checkout" "$HOME/Library/LaunchAgents" "$@")")
}

# Whether this is in hive's sandbox already: HIVE_SANDBOX names a file that can't be read, as the sandbox has it. A file that is only not there, or that the user may not read, isn't that.
is_sealed() {
  local said
  [ -n "${HIVE_SANDBOX-}" ] || return 1
  said=$(cat "$HIVE_SANDBOX" 2>&1 > /dev/null) && return 1
  case $said in
    *"Operation not permitted"*) return 0 ;;
  esac
  return 1
}

# Sets how the tests are sandboxed here, or fails with why they can't be.
choose_sandbox() {
  local said
  if [ ! -e "$sandbox" ]; then
    sandboxing=none
    return
  fi
  [ -n "${sandbox_profile-}" ] && [ -n "${hive_checkout-}" ] || fail "its tests can't be sandboxed, since its worker started before an update of hive. Start it again"
  sandbox_args
  if said=$("$sandbox" "${args[@]}" /usr/bin/true 2>&1); then
    sandboxing=own
  elif is_sealed; then
    sandboxing=sealed
  else
    fail "the sandbox for its tests can't start: ${said%%$'\n'*}"
  fi
}

"${SHELL:-bash}" -lc "command -v just" > /dev/null 2>&1 || fail "just isn't installed, or isn't on the PATH of a login shell"
said=$(git --version 2>&1) || fail "git doesn't work: $said" # As after an update of macOS, which can take away its tools.
choose_sandbox
if [ "$what" = check ]; then
  ahead > /dev/null # For what it clears away.
  exit 0
fi

trap finish EXIT
trap "stopped=yes; exit 143" TERM INT HUP
# Other users of this machine aren't to read the checkouts, nor what hive keeps. The
# folders may have been there before, or been made by hand. A umask would do it too,
# but the tests would get that.
[ ! -d "$HOME/.hive" ] || chmod 700 "$HOME/.hive"
mkdir -p "$runs" && chmod 700 "$runs" && mkdir -p "$own/repo" && holder $$ > "$own/holder" && mkfifo "$own/in" && : > "$sealed" && cd "$own/repo" || fail "couldn't make a folder in $runs"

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

# Does a run of the tests for a worker of hive's dispatcher, which calls this
# machine $1. worker.ts runs it, after overdue.sh and sandbox.sh, whose functions it uses. It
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
# failed with what is said of each, and then their load: how much processor time
# they had taken every few seconds, as overdue.sh notes it, and when each test
# file that ended ran, when they report those. Last come the pictures that they made in
# the folder that HIVE_TESTS_PICTURES names, for a run that asks for them, unless the tests
# were overdue.
# When all have reported and the run still goes on a minute later, or when none
# has reported for 5 minutes, it ends the run, which has then failed. In the
# second case it also says which test files were still running, when the tests
# report those.
#
# stdin stays open for as long as the worker wants the run, so the run stops when
# stdin ends, which it also does when the worker is killed.
#
# At every end of a run, whether its tests passed, failed, were overdue or were
# stopped, it stops what they left running, before it removes the run's folders:
# their own process group, and what of theirs left for a group of its own, with
# TERM, and KILL for what is still there 10 seconds later. It knows the latter by
# their parent, for which it looks once a second, and by the mark that the tests
# and all that they start have in their environment, HIVE_TEST_RUN_ and the name
# of the run. At the end it goes on looking for both until it finds none, and once more
# after the last that it knew of has ended. Of what starts after the first TERM, only what
# is in a group of its own gets a TERM too, and only once its parent has ended. From when
# the KILL is due, all that a look finds gets one. It gives up, and says so, in three cases:
# - All that still runs had its KILL 5 seconds ago, such as what runs as another user.
# - Something new still starts about 10 seconds after the first KILL.
# - ps fails, so that it can't tell what runs, at 20 looks in a row. While it knows of
#   something that may still run, only the looks from when the KILL is due count.
# Two ends go another way:
# - When the tests are overdue, stop_run of overdue.sh first stops all that is known by
#   its parent, with a TERM at once, also for what starts meanwhile, and a KILL 2 seconds
#   later.
# - Where the tests have a user of their own, as below, all that this user runs gets one
#   TERM, and what is still there 10 seconds later, or has started since, a KILL.
# What may be missed once its parent has ended, but where the tests have a user of their
# own, is a process whose environment ps doesn't show with the mark:
# - one that was started with an environment made from nothing;
# - on a Mac, a program of macOS's own, such as /bin/sleep;
# - on Linux, one that keeps others from reading its environment, such as ssh-agent;
# - one that writes over its environment to change its title in ps, as nginx does.
# So may one that has the mark, when two others in a row end at the wrong moment: the first
# starts the second and ends in the middle of a look, so that this one doesn't know the
# second, which starts the last one and ends just as the next look asks ps for the mark.
#
# A run whose script was killed outright, or cut off with its worker, stops nothing. So the
# next run on this machine, or the next check of it, does that before it removes that run's
# folders, for all such runs at once. It goes by the runs' marks alone, so all that ps doesn't
# show with one, as above, goes on. The rest gets a TERM, and a KILL 10 seconds later. What
# starts after the TERM gets only the KILL. It gives up 5 seconds after that, or, as above,
# when ps fails at 20 looks in a row, and never says so. Where the tests have a user of
# their own, each run stops all that this user still runs instead, before its own tests
# start.
#
# It exits as the tests did. 255 says they didn't run, and 254 that it ended them
# itself, as above. Tests that exit with either have failed, and it exits with 1.
#
# With run as $2, it runs the tests: those of the areas that come after it, or
# all of them when none do. With $shard set before this script, such as to 2/4,
# they get TEST_SHARD=2/4, and run only that shard of the files. Without it, they
# get no TEST_SHARD, even when the worker has one. $without is set so too, to the
# areas that they are to leave out, with a space between them, which they get as
# TEST_WITHOUT, or don't get at all. $packages is set so too, to the apt packages
# that they need. Where the tests have a user of their own, as below, root installs those
# that are missing, before the checkout is unpacked, and a run whose packages can't be
# installed doesn't start. Anywhere else, they count for nothing. With $pictures set so to
# yes, the tests get a folder for pictures, which HIVE_TESTS_PICTURES names, and what is in it
# comes back. Otherwise they get no such variable. With check as $2, it only says
# whether this machine can take a run, by how it exits. With tools as $2, it only
# prints what the tests run with here, such as the versions of node and just.
# No $2 is a run of all the tests. A hive that was updated while it goes on, such
# as a worker, gives none, as it reads this file anew for each run.
#
# On a Mac, the tests run in the sandbox of sandbox.sb, which worker.ts puts in
# $sandbox_profile, with the checkout of hive that it runs from in $hive_checkout
# and what the agents' sandbox hides in $hidden_places, and which sandbox.sh sets
# up.
# They can't read the keys and sign-ins in the home folder, ask the keychain for
# a key, or write what runs later outside the sandbox, such as the shell's
# profiles. A sandbox can't start inside another, and hive's own tests start
# workers. So the sandbox has HIVE_SANDBOX name a file that it can't read, and a
# run that can't start a sandbox goes on in the one it is in, but only when that
# file can't be read. Anywhere else, the mark changes nothing. When the sandbox
# can't start otherwise, the machine can't take runs, and says why. A computer
# without sandbox-exec, such as one with Linux, can't take runs either, and says why,
# unless it has a user for the tests or its owner made the file ~/.hive/unsandboxed-tests.
# With that file and no such user, the tests run with no sandbox, as this user.
# On any computer without sandbox-exec that has a user for the tests, as rent/image.sh
# makes it and leaves a mark of, they run as that user, by sudo, in a folder outside the
# home folder of this one, which they can't enter. When they can't run so, the
# machine can't take runs, and says why: they never run as this user instead. Before
# anything of theirs starts, this also sees to it that the firewall keeps every user but
# this one from the machine's AWS role, and when it can't, the machine can't take runs
# either. The tests of hive itself start workers, which are that user already, and need no sudo.
# They never get GH_TOKEN, GITHUB_TOKEN or SSH_AUTH_SOCK, not even from a profile.
# Nor, in the sandbox, can they connect to the ssh-agent's socket, though they find it,
# or to any other Unix socket outside the run's own folder and TMPDIR, but for the few
# of the system that sandbox.sb names.

set -u
exec 3<&0 < /dev/null

runs=$HOME/hive-tests
# What this script keeps of each run, which the tests can't write or read, since
# the sandbox keeps them from all of ~/.hive. In the run's folder in $runs, where
# they can, there are only their checkout, their report and their pictures, and this script
# writes nothing else there, nor trusts what is there. The run's two folders have
# the same name, by which they sort in the order that the runs came.
books=$HOME/.hive/test-runs
this_run=$(date +%s)-$$
# The variable that the tests get, and with them all that they start, unless it is given
# an environment without it. finish finds by it what no longer has its parent, and
# stop_gone, in a later run, what is left of one whose script was killed. A run that the
# tests of another start has one of its own, so its tests have both.
mark=HIVE_TEST_RUN_${this_run//-/_}
own=$runs/$this_run
book=$books/$this_run
name=$1
what=${2-run}
areas=${*:3}
shard=${shard-}
without=${without-}
packages=${packages-}
pictures=${pictures-}
# How many seconds go by before apt-get update is tried again, and for how many it is. docs/tests.md names both too.
update_pause=10
update_limit=300
installing= # Whether apt-get is the last job, which finish leaves to its end.
watcher=
counter=
testing=
stopped=
sandbox=/usr/bin/sandbox-exec
sealed=$book/sealed
# How the tests are sandboxed: by this script, in the sandbox that it is in already, or not at all.
sandboxing=
# The mark that rent/image.sh leaves, which only root can write, with the name of the
# tests' user, and the folder that it makes for their runs. The user is in $tester,
# which is empty when the tests run as the user of this script.
tester_mark=/etc/hive-tests-user
tester_runs=/var/lib/hive-tests
# The file with which the owner of a computer that has neither a sandbox nor that user lets
# the tests run with all of this user's rights. What it holds doesn't count.
unsandboxed=$HOME/.hive/unsandboxed-tests
tester=
is_tester= # Whether the user of this script is the tests' user already.
tester_home=
turn= # Whether this run's turn has come, so that all that runs as $tester is its own.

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

# Those of ours that are to get a signal by their own ids, as lines like in ours. It
# leaves out those in the tests' own group, which gets its signal as a whole, and those
# in told. Two would be one too many for tests that take the second to mean that they are
# to end at once. In the phase late, after the first TERM, it has only those whose parent
# has ended. One that is there has had its TERM, and may have started the process to clean
# up, as a server that drops its database does. This fails when ps tells of no process.
elsewhere() {
  [ -n "$ours" ] || return 0
  { printf '%s\n' "$ours" = "$told" =; processes; } | LC_ALL=C awk -v own="$group" -v shell="$shell" -v phase="$phase" '
    BEGIN { parents[shell] }
    $1 == "=" { part++; next }
    part == 0 { given[$0]; parents[$1]; next }
    part == 1 { told[$0]; next }
    { any = 1; key = $1 " " $5 " " $6 " " $7 " " $8 " " $9 }
    key in given && !(key in told) && $3 != own && (phase != "late" || !($2 in parents)) { print key }
    END { exit !any }'
}

# Sends the signal $1 to each process of the lines $2, and first to the process group
# $3, when it is given one. It starts no other process for that, which could fail just
# then, or those would count as told and never get it.
signal() {
  local line IFS=$nl
  local -a to=()
  [ -z "${3-}" ] || to=("-$3")
  for line in $2; do to+=("${line%% *}"); done
  [ "${#to[@]}" = 0 ] || kill "-$1" -- "${to[@]}"
}

# Sorts the lines of ours, once a KILL has gone to all of them, by when each had its first
# one. stuck gets those that had it 5 seconds or more before this look began, at $looked.
# That they still run is known, since the look found them after that. fresh gets the others,
# which may only need a moment more. ended says whether the look knew of one, in was, that
# had ended by the time it asked for the children of those. That one may have started another
# just before, which only the next look finds. more says whether one of all these had no KILL
# before this look. killed and killed_at keep, by the id, the line that had one and when.
# Like signal, this starts no other process.
sort_killed() {
  local line pid IFS=$nl
  local -a still=()
  for line in $ours; do
    pid=${line%% *}
    still[pid]=$line
    if [ "${killed[pid]-}" != "$line" ]; then
      killed[pid]=$line
      killed_at[pid]=$SECONDS
      more=yes
    fi
    if [ $((looked - killed_at[pid])) -ge 5 ]; then stuck=$stuck$nl$line; else fresh=$fresh$nl$line; fi
  done
  for line in $was; do
    pid=${line%% *}
    [ "${still[pid]-}" != "$line" ] || continue
    ended=yes
    [ "${killed[pid]-}" = "$line" ] || more=yes
  done
}

# The processes that have one of the marks "$@" in their environment, each in a line as in
# ours. For this, ps tells the environment of all of the user's processes, with the keys in
# it. So that goes to awk alone, which prints only ids and when they started. awk gets the
# marks on stdin, or it would find itself by them. ps has each process on one line, also
# where a variable has several. It leaves out the environment of some, as of macOS's own
# programs on a Mac. Linux, told by its /proc as in measure, has another option for the
# environment than a Mac. This fails when ps tells of no process at all, and when ps fails,
# also after it has told of some: the last = comes only when it didn't.
marked() {
  local -a all=(-E -ww -A)
  [ ! -r /proc/self/stat ] || all=(e -ww -A)
  { printf '%s=1\n' "$@"; echo =; LC_ALL=C TZ=UTC ps "${all[@]}" -o pid= -o lstart= -o args= && echo =; } | LC_ALL=C awk '
    $0 == "=" { part++; next }
    !part { marks[" " $0 " "]; next }
    { any = 1 }
    /^ *[0-9]+ +[A-Z][a-z][a-z] +[A-Z][a-z][a-z] +[0-9]+ +[0-9]+:[0-9]+:[0-9]+ +[0-9]+ / {
      for (mark in marks) if (index($0 " ", mark)) { print $1, $2, $3, $4, $5, $6; next }
    }
    END { exit !(any && part == 2) }'
}

# Runs the command $1 in the login shell that the tests get. sudo gives them none of
# this script's environment, and passes on how it exits. $tester's shell reads only the
# system's profile, as if / were its home folder, and gets its own only then: tests can
# leave a profile there, which would start something of theirs also when no run goes on.
login() {
  if [ -n "$tester" ]; then
    sudo -n -H -u "$tester" env HOME=/ bash -lc "export HOME='$tester_home'; $1"
  else
    "${SHELL:-bash}" -lc "$1"
  fi
}

# Stops all that runs as $tester, with TERM, and with KILL for what is still there 10
# seconds later. root sends it, so that nothing of theirs can stop what stops them.
# It fails, and says what is left, when there still is something 5 seconds after the first
# KILL, such as when sudo refuses, or when they start new processes faster than pkill
# finds them. Only when pgrep exits with 1 has it found none.
stop_tester() {
  local left said tries
  said=$(sudo -n pkill -TERM -U "$tester" 2>&1)
  for tries in {1..151}; do
    left=$(pgrep -U "$tester" 2>&1)
    [ $? != 1 ] || return 0
    [ "$tries" -le 100 ] || said=$(sudo -n pkill -KILL -U "$tester" 2>&1)
    sleep 0.1
  done
  echo "what $tester still runs can't be stopped, which is process ${left//$'\n'/ }${said:+: ${said%%$'\n'*}}"
  return 1
}

# Runs apt-get as root, which asks nothing, waits up to 5 minutes for another apt-get to
# let go of dpkg, and doesn't have needrestart restart what runs on this machine. It starts
# in /, and with neither of the pipes of this run, since it can outlast the run.
apt_get() {
  cd / && exec sudo -n env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -o DPkg::Lock::Timeout=300 --yes "$@" 3<&- 4<&-
}

# Does that for this run, and keeps what it says. A stop of the run is heard meanwhile, and
# then ends this script at once, but not apt-get.
install_step() {
  local code
  installing=yes
  run apt_get "$@" > "$book/said" 2>&1
  code=$?
  installing=
  return "$code"
}

# Those of $packages that aren't installed, with a space after each.
missing_packages() {
  local name
  for name in $packages; do
    [[ $(dpkg-query --show --showformat='${db:Status-Status}' "$name" 2> /dev/null) == installed* ]] || printf '%s ' "$name"
  done
}

# Installs what is missing of $packages, or fails with why it can't. The names go to root's
# apt-get, so this checks them again, as PACKAGE in reach.ts has them.
install_packages() {
  local LC_ALL=C missing since one='[a-z0-9][a-z0-9+.-]*[a-z0-9+.]' cant="couldn't install the packages in test-packages"
  [ -n "$packages" ] || return 0
  local names="^$one( $one)*$"
  [[ $packages =~ $names ]] || fail "$cant: a name there isn't one that a package can have"
  missing=$(missing_packages)
  [ -n "$missing" ] || return 0
  # A machine that has just started may still hold the lock on apt's lists, for which apt-get doesn't wait.
  since=$SECONDS
  until install_step update --error-on=any; do
    [ $((SECONDS - since)) -lt "$update_limit" ] || fail "$cant: $(last_said update)"
    run sleep "$update_pause"
  done
  install_step install --no-install-recommends --no-remove $missing || fail "$cant: $(last_said install)"
  missing=$(missing_packages)
  [ -z "$missing" ] || fail "$cant: ${missing%% *} still isn't installed"
}

# The last line that apt-get $1 said, but for empty ones.
last_said() {
  local line
  line=$(awk 'NF { line = $0 } END { print line }' "$book/said")
  [ -n "$line" ] || line="apt-get $1 failed and didn't say why"
  echo "$line"
}

# Whether the process group $1 has a process that hasn't ended.
is_group() {
  processes | awk -v group="$1" '$3 == group && $4 !~ /^Z/ { found = 1 } END { exit !found }'
}

# Removes the folders of the run called $1. Only root can remove all that $tester made.
clear_run() {
  [ -z "$tester" ] || sudo -n rm -rf -- "$runs/$1"
  rm -rf "${runs:?}/$1" "$books/$1"
}

finish() {
  trap "" TERM INT HUP
  set +u # Before the first job, there is no $!.
  local job=$! # Kept by the shell itself, as a signal can come before this script could note it.
  local left
  [ -z "$installing" ] || job= # A dpkg that is killed partway leaves apt broken for the runs after this one.
  exec 6>&2 > /dev/null 2>&1 # There may be no one left to write to.
  [ -z "$watcher" ] || kill -KILL -- "-$watcher"
  [ -z "$counter" ] || kill -KILL -- "-$counter"
  ours=
  if [ -n "$tester" ]; then
    # Also when it is stopped as it unpacks, but not as it waits, when what runs is another run's.
    if [ -n "$turn" ]; then
      trap "" PIPE # Or a message with no one left to read it would end this here.
      left=$(stop_tester) || echo "$name: $left. No run starts here until it has ended" >&6
      # A sudo that has only just started is still root's, and has started nothing as
      # $tester yet, so nothing above has found it. Once it has, this stops that.
      kill -KILL -- "-$job"
      for _ in {1..50}; do
        [ -z "$left" ] && is_group "$job" || break
        sleep 0.1
        left=$(stop_tester)
      done
    fi
  elif [ -n "$testing" ]; then
    # At every end of the run, whether the tests passed, failed, were overdue or
    # were stopped, what has left for a group of its own goes too. The counter
    # has seen it, its parent is still there, or it has the run's mark. Each look
    # also drops what has ended, whose id may be used again.
    shell=$job
    group=$job
    ours=$(cat "$book/ours" 2> /dev/null)
    # Tests get 10 seconds to stop. What they left running goes too, since their folder does.
    # All times here are by SECONDS, which counts whole ones, so the first may be a short one.
    end= # When the KILL comes, which is known once the first TERM has gone out, however long the look before it took.
    since= # When a KILL first went to all that a look had found.
    told= # The lines of those that have had their TERM.
    killed=() # Those that have had a KILL, and when, as sort_killed keeps them.
    killed_at=()
    limit= # When what still starts more is given up on, which is 5 seconds after the first look that began 5 seconds or more after since.
    blind=0 # How many looks in a row ps has failed in, so that they don't tell what runs.
    phase=
    while true; do
      looked=$SECONDS # A look goes by when it began, since it can take long after it has found what runs.
      stuck= # These four are what sort_killed says of this look.
      fresh=
      ended=
      more=
      if [ -z "$end" ]; then phase=first
      elif [ "$looked" -lt "$end" ]; then phase=late
      elif [ "$phase" != kill ]; then
        phase=kill
        told= # Each KILL goes to all of them.
        blind=0 # The KILL has 20 looks of its own to go out in, however many have failed before it was due.
      fi
      # What still runs may start more until it has ended, so this looks until it finds
      # none, and once more after that when the look knew of any as it began: of the
      # tests' own group, of what the look before found, or of what marked has just seen.
      # Any of those can start another and end after marked, before look asks ps anew, and
      # then only marked finds the other, in the next look. A group that has gone by the
      # start of a look gets no signal from then on, since its id may be used again.
      [ -z "$job" ] || kill -0 -- "-$job" || job=
      sees=yes
      found=$(marked "$mark") || sees=
      [ -z "$found" ] || ours=${ours:+$ours$nl}$found
      was=$ours
      look || sees=
      new=$(elsewhere) || sees=
      if [ -n "$sees" ]; then blind=0; else blind=$((blind + 1)); fi
      # A look that wasn't told what runs hasn't found that none is left, so it is tried 20 times, over 2 seconds or more.
      [ -n "$job$was$ours" ] || { [ "$blind" -gt 0 ] && [ "$blind" -lt 20 ]; } || break
      case $phase in
        first)
          # What has no mark is known only while its parent is there, so no parent gets its TERM before a look, or 20 that failed.
          if [ "$blind" = 0 ] || [ "$blind" -ge 20 ]; then
            signal TERM "$new" "$job"
            # Those in the tests' own group have had it too, also when they leave it later. Without a look, who that is isn't known.
            if [ "$blind" = 0 ]; then told=$ours; else told=$new; fi
            end=$((SECONDS + 11))
          fi ;;
        late)
          signal TERM "$new"
          told=$told$nl$new ;;
        kill)
          signal KILL "$new" "$job" # At each look from now on, since one may have started another meanwhile.
          if [ "$blind" -ge 20 ]; then
            break
          elif [ "$blind" = 0 ]; then
            since=${since:-$SECONDS}
            sort_killed
            if [ $((looked - since)) -ge 5 ]; then
              # While ps is quick, all of this takes about 26 seconds at most. launchd and systemd give a worker 30 to end.
              limit=${limit:-$((looked + 5))}
              if [ -n "$more" ]; then
                [ "$looked" -lt "$limit" ] || break
              else
                # What had its KILL less than 5 seconds ago gets the rest of them, and what has ended gets one more look. With neither, all that still runs is stuck.
                [ -n "$fresh$ended" ] || break
              fi
            fi
          fi ;;
      esac
      sleep 0.1
    done
    trap "" PIPE # Or a message with no one left to read it would end this here.
    if [ "$blind" != 0 ]; then
      echo "$name: ps can't tell what the tests left running, so some of it may go on" >&6
    else
      # Each of ours is in stuck or in fresh. The first are such as run as another user. The others may still end by their KILL. When one that started had ended before the look was done, there may be none to name.
      # The tests' own shell is in neither. It can only still run here when the run was stopped, and then no one gets to read this.
      [ -z "$stuck" ] || echo "$name: what the tests left running can't be stopped, which is process" $(printf '%s\n' "$stuck" | ids) >&6
      [ -z "$more" ] || echo "$name: what the tests left running still starts new processes, so some of it may go on${fresh:+, last seen as process}" $(printf '%s\n' "$fresh" | ids) >&6
    fi
  fi
  [ -z "$job" ] || kill -KILL -- "-$job"
  clear_run "$this_run"
}

# A process, by its id and when it started, since ids are used again.
holder() {
  echo "$1 $(LC_ALL=C TZ=UTC ps -o lstart= -p "$1" 2> /dev/null)"
}

# Stops what the tests of the runs called "$@" have left running, whose scripts have gone
# and so didn't do it. It goes by the runs' marks alone, and not by what the counter of each
# noted in ours. The first look that finds any sends a TERM to all that it found, and what
# starts later gets none. From 10 seconds after that, each look sends a KILL to all that it
# finds. It does this for all of these runs at once, since a check of the machine has 30
# seconds in all. This takes about 20 of them at most while ps is quick.
#
# It ends once two looks in a row have found none, since a process can start another and
# end in the middle of one. It gives up, and says nothing of it, 5 seconds after the first
# KILL, or once ps has failed at 20 looks in a row. Those between the TERM and when the
# KILL is due don't count for that, and no look in which ps failed has found none.
stop_gone() {
  local run found looked end= since= none=0 blind=0
  local -a marks=()
  for run in "$@"; do marks+=("HIVE_TEST_RUN_${run//-/_}"); done
  while true; do
    looked=$SECONDS
    if found=$(marked "${marks[@]}"); then
      blind=0
      if [ -n "$found" ]; then none=0; else none=$((none + 1)); fi
      [ "$none" -lt 2 ] || return 0
    else
      found= # A ps that failed partway may have told of some, but the TERM is to go to all.
      if [ -z "$end" ] || [ "$looked" -ge "$end" ]; then blind=$((blind + 1)); fi
      [ "$blind" -lt 20 ] || return 0
    fi
    if [ -n "$found" ] && [ -z "$end" ]; then
      signal TERM "$found"
      end=$((SECONDS + 11)) # As in finish, SECONDS counts whole ones, so the first may be a short one.
    elif [ -n "$found" ] && [ "$looked" -ge "$end" ]; then
      signal KILL "$found"
      since=${since:-$SECONDS}
    fi
    [ -z "$since" ] || [ $((looked - since)) -lt 5 ] || return 0
    sleep 0.1
  done
}

# Says that this run waits for those that came before it, whose folders in $books sort first,
# and how many they are, or nothing when there are none. One whose process has gone, as
# after a power cut, is cleared away, with the folder of its tests, once what it left running
# has been stopped. Where the tests have a user of their own, each run stops all of that
# user's instead, before its tests start. What is in $runs counts for nothing, since tests
# can write it.
#
# A run has gone only when ps says so. While ps fails, also partway through what it prints,
# each run counts as one that goes on, and what this says names ps as the cause. One whose
# holder has no start time, since ps failed as it began, goes by the id alone. The holders are
# read before ps is asked, or a run that another worker starts in between would look gone.
#
# To stop what is left can take a while, in which one that went on may end, another may
# begin, and any may be cut off. So this then looks at all of them anew, but for those that it
# has cleared away, whose folders may still be there when they can't be removed. A check of
# the machine leaves that to the next run, since it has 30 seconds in all.
ahead() {
  local LC_ALL=C run by n holders all gone count unsure cleared=/
  local -a names ended
  while true; do
    names=()
    holders=
    count=0
    for run in "$books"/*; do
      [ "$run" != "$book" ] || break
      [[ $cleared != *"/${run##*/}/"* ]] || continue
      by=
      [ -s "$run/holder" ] && { read -r by < "$run/holder"; } 2> /dev/null
      [ -n "$by" ] || continue # It may have just ended.
      names[count]=${run##*/}
      holders=$holders$count' '$by$nl
      count=$((count + 1))
    done
    [ "$count" != 0 ] || return 0
    gone=
    unsure=
    all=$(LC_ALL=C TZ=UTC ps -A -o pid= -o lstart= 2> /dev/null) && gone=$(printf '%s=\n%s\n' "$holders" "$all" | LC_ALL=C awk '
      $1 == "=" { part = 1; next }
      !part { id[$1] = $2; since[$1] = NF < 3 ? "" : $3 " " $4 " " $5 " " $6 " " $7; next }
      NF { any = 1; started[$1] = $2 " " $3 " " $4 " " $5 " " $6 }
      END {
        if (any) for (n in id) if (!(id[n] in started) || (since[n] != "" && since[n] != started[id[n]])) print n
        exit !any
      }') || unsure=", since ps can't tell whether they go on"
    [ -n "$gone" ] || break
    ended=()
    for n in $gone; do ended+=("${names[n]}"); done
    [ -n "$tester" ] || stop_gone "${ended[@]}" > /dev/null 2>&1
    for run in "${ended[@]}"; do
      clear_run "$run"
      cleared=$cleared$run/
    done
    [ "$what" != check ] || return 0
  done
  echo "waiting for the test runs ahead of this one$unsure: $count"
}

# Tests can count on git, as they can in a check on GitHub, which has one commit too.
# This git reads none of the user's or the system's config, since it runs outside the
# sandbox, and an earlier run's tests may have written a config that would have it run
# a command of theirs, as core.fsmonitor or a hook in core.hooksPath, which --no-verify
# doesn't skip. The tests themselves still get the config, so it isn't exported.
# $tester does it in a folder of its own, which this user can't enter. It gets the archive
# opened, since it can't enter the folder of that either.
unpack() {
  local kept
  read -r kept <&4
  [ "$kept" = whole ] || { echo "$kept"; return 1; }
  if [ -n "$tester" ]; then
    sudo -n -H -u "$tester" bash -c "$(declare -f untar)"'; cd -- "$1" && untar' hive "$own/repo"
  else
    untar
  fi < "$book/archive"
}

# Makes the repo of the tests in this folder, from the archive on stdin.
untar() {
  tar -xzf - &&
    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git init -q &&
    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git add -Af &&
    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -c user.name=hive -c user.email=hive@localhost -c commit.gpgsign=false commit -q --no-verify -m "The checkout as it stood"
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

# Says between two such marks that no picture can be sent, with the first line of why, $1,
# of which hive test shows 300 characters.
no_pictures() {
  local LC_ALL=C why=${1%%$'\n'*} # So that it is cut by its bytes.
  why=${why:-"they can't be read"}
  between_marks $'no-pictures\n'"$(printf %s "${why:0:330}" | base64 | tr -d '\n')"
}

# Sends the pictures in the folder $1 between such marks, in the order of the bytes of their
# names: the name and the size of each, and then its bytes, in pieces. Of each other file it
# sends the word for the first reason that holds, which pictures.ts puts in words, but of more
# than 10 only how many more they are. docs/tests.md has the reasons and the limits. hive test
# checks all of it again, since tests can print such marks too. All names and bytes go in
# base64, so that no mark can be in them.
#
# Something that the tests left running can print too. So each mark goes out in one write, and
# has at most 512 bytes, which is as much as a pipe takes whole on every system, also when it
# is nearly full. Of the name of a file that is left out, hive test shows 100 characters, so no
# more than 330 bytes of it go.
#
# There can be very many files. So this starts processes only for a picture that it sends and
# for the first 10 others, and two before, which find the files with more than one link and
# those that are too big. A name has no / in it, so one stands between two names in a list.
# Whoever calls this does so in a shell of its own, since it changes that.
send_pictures() {
  local name why size said linked big sign start folded sent=/ count=0 sum=0 left=0
  local named='^[A-Za-z0-9_][A-Za-z0-9_.-]*\.[Pp][Nn][Gg]$'
  export LC_ALL=C
  IFS=
  shopt -s dotglob nullglob
  set -o pipefail
  said=$(cd -- "$1" 2>&1) && cd -- "$1" || { no_pictures "$said"; return; }
  linked=$(find . -maxdepth 1 -type f -links +1 -print0 2>&1 | tr '\0' /) || { no_pictures "$linked"; return; }
  big=$(find . -maxdepth 1 -type f -size +5242880c -print0 2>&1 | tr '\0' /) || { no_pictures "$big"; return; }
  sign=$(printf '\211PNG\r\n\032\n.')
  sign=${sign%.}
  for name in *; do
    if [ "$count" -ge 50 ] && [ "$left" -ge 10 ]; then
      left=$((left + 1)) # Nothing more can be taken, or named.
      continue
    fi
    why=
    if [ -d "$name" ] && [ ! -L "$name" ]; then why=folder
    elif [ -L "$name" ] || [ ! -f "$name" ] || [[ $linked == *"/$name/"* ]]; then why=link
    elif [ "${#name}" -gt 100 ] || ! [[ $name =~ $named ]]; then why=name
    elif [[ $big == *"/$name/"* ]]; then why=size
    else
      start=
      read -r -d '' -n 8 start 2> /dev/null < "$name"
      if [ "$start" != "$sign" ]; then why=type
      else
        shopt -s nocasematch
        [[ $sent == *"/$name/"* ]] && why=same
        shopt -u nocasematch
        if [ -n "$why" ]; then :
        elif [ "$count" -ge 50 ]; then why=count
        else
          size=$(wc -c < "$name" | tr -d ' ')
          size=${size:-0} # Something that the tests left running has removed it.
          if [ $((sum + size)) -gt 20971520 ]; then why=total; fi
        fi
      fi
    fi
    if [ -n "$why" ]; then
      left=$((left + 1))
      [ "$left" -gt 10 ] || between_marks $'left-out\n'"$(printf %s "${name:0:330}" | base64 | tr -d '\n') $why"
      continue
    fi
    count=$((count + 1))
    sum=$((sum + size))
    sent=$sent$name/
    folded=$(printf %s "$name" | base64 | tr -d '\n')
    between_marks $'picture\n'"$folded $size"
    # No more than that size, as something that the tests left running can still write to it.
    head -c "$size" < "$name" | base64 | tr -d '\n' | fold -w 360 | awk -v name="$folded" '{ printf "%s", "\036piece\n" name "\n" $0 "\n\036"; fflush() }'
  done
  [ "$left" -le 10 ] || between_marks $'left-out-more\n'"$((left - 10))"
  return 0
}

# Sends what is in the tests' folder for pictures, as send_pictures says, or why it can't. The
# tests can have put a link in its place, which isn't followed. What they left running can still
# change it. So it first goes where that can't reach it, and is looked at again there. Where the
# tests have a user of their own, they can't replace it, and that user reads it, so that
# nothing in it leads this one to a file that they can't read. sudo may pass on what that user
# prints in other pieces than it was written in, so all else of that user's is stopped first,
# as finish does too, which also says so when it can't be.
pictures_mark() {
  local folder=$own/pictures replaced="the tests replaced their folder"
  if [ ! -d "$folder" ] || [ -L "$folder" ]; then
    no_pictures "$replaced"
  elif [ -n "$tester" ]; then
    stop_tester > /dev/null
    sudo -n -H -u "$tester" bash -c "$(declare -f no_pictures send_pictures between_marks)"'; send_pictures "$1"' hive "$folder" 2> "$book/said" || no_pictures "$(cat "$book/said")"
  elif ! mv "$folder" "$book/pictures" 2> "$book/said"; then
    no_pictures "$(cat "$book/said")"
  elif [ ! -d "$book/pictures" ] || [ -L "$book/pictures" ]; then
    no_pictures "$replaced"
  else
    (send_pictures "$book/pictures") 2> /dev/null
    # Or rm couldn't remove a folder in it that the tests have closed, and each run after this one would look for what this one left running.
    find "$book/pictures" -type d ! -perm -700 -exec chmod u+rwx {} \; 2> /dev/null
  fi
}

# Says so every second that it has changed, and ends the run when it is overdue.
# It notes the load of the run too, and when its test files ran, for the end of this script.
keep_counting() {
  local before= count overdue
  exec 5>&2 2> /dev/null
  while sleep 1 && kill -0 $$; do
    count=$(counts "$report")
    [ "$count" = "$before" ] || tests_ended "$count"
    before=$count
    shell=$(cat "$book/shell") && [ -n "$shell" ] || continue
    [ -n "$began" ] || began=$(cat "$book/began")
    group=$shell # It has one of its own, with nothing in it from before.
    is_overdue "$count"
    overdue=$?
    sample
    keep "$spent" spent
    keep "$load" load
    note_files "$report"
    keep "$timed_read$nl$timed" timed # In one file, so that the two agree when this is killed partway.
    keep "$ours" ours # For finish, which may kill this partway.
    if [ "$overdue" = 0 ] && stop_run "$report"; then
      : > "$book/overdue"
      keep "$ours" ours # What this has found since, which finish stops when this couldn't.
      return
    fi
  done
}

# Keeps the text $1 in the file of $book named $2, whole, as this may be killed partway.
keep() {
  printf '%s\n' "$1" > "$book/$2.new" && mv "$book/$2.new" "$book/$2"
}

# A text for sh that runs the command it is given without the secrets for agents,
# which are the variables whose names start with HIVE_SECRET_, also those that the
# login shell's profile set. The rest of a name can be any text, so awk lists them
# with a = after each, which no name has, and env takes each out. The = comes to awk
# by -F, since the awk of a Mac, by its source, refuses a value after -v that starts with
# one. When awk can't list them, the command doesn't run. The text is all in one line and
# has no \ or ', so that every login shell passes it on as it is. It is here and not in
# keyless, so that a worker from before an update has it too.
secretless='names=$(awk -F= "BEGIN { ORS = FS; for (name in ENVIRON) if (name ~ /^HIVE_SECRET_/) print name }") || exit; IFS==; set -f; for name in $names; do set -- -u "$name" "$@"; done; exec env "$@"'

# times says how much processor time this shell has taken, and then, in a line of
# its own, how much all that it has waited for has.
# The areas are in the text of the command, since shells such as fish have no $@.
# hive lets through only names that mean nothing to a shell (see AREA in reach.ts),
# and only a shard such as 2/4 (see IS_SHARD in reach.ts), which this checks again.
# So it does the areas to leave out, which have single quotes around them for the
# spaces, as every login shell takes them. env takes each -u only before the first
# variable that it sets.
# env takes out hive's keys, which the shell's profile may have set. The worker
# says which in keyless, but for one from before an update. unset isn't in fish.
# secretless then takes out the secrets for agents.
just_test() {
  export HIVE_TESTS_REPORT=$report "$mark=1"
  # Nor does it give the tests what reaches GitHub, which a profile may set again.
  local part="-u TEST_SHARD -u TEST_WITHOUT" folder=
  if [ -n "$pictures" ]; then
    export HIVE_TESTS_PICTURES=$own/pictures
    folder=" HIVE_TESTS_PICTURES='$own/pictures'" # For the login shell of $tester.
  else
    part="$part -u HIVE_TESTS_PICTURES"
  fi
  if [ -n "$shard" ]; then
    [[ $shard =~ ^[0-9]+/[0-9]+$ ]] || return 255
    part="$part TEST_SHARD=$shard"
  fi
  if [ -n "$without" ]; then
    local names='^[A-Za-z0-9_./][A-Za-z0-9_./-]*( [A-Za-z0-9_./][A-Za-z0-9_./-]*)*$'
    [[ $without =~ $names ]] || return 255
    part="$part TEST_WITHOUT='$without'"
  fi
  local command="exec env ${keyless-} -u GH_TOKEN -u GITHUB_TOKEN -u SSH_AUTH_SOCK $part sh -c '$secretless' sh just test $areas"
  if [ -n "$tester" ]; then
    login "cd '$own/repo' && export HIVE_TESTS_REPORT='$report'$folder && $command" 3<&- 4<&-
  elif [ "$sandboxing" = own ]; then
    # Of the home folder, the tests can write only the run's own folder, with their checkout and report, and the caches.
    writable=$own
    sandbox_args
    HIVE_SANDBOX=$sealed "$sandbox" "${args[@]}" "${SHELL:-bash}" -lc "$command" 3<&- 4<&-
  else
    login "$command" 3<&- 4<&-
  fi
  local code=$?
  times > "$book/times"
  return "$code"
}

# Fails unless the tests may run with no sandbox: as a user of their own, which choose_tester
# has found by now, also when this is that user, or by the file with which the owner lets them.
# A run that it ends first stops what those that were cut off have left, as a check has by now.
may_go_without() {
  [ -z "$tester$is_tester" ] && [ ! -e "$unsandboxed" ] || return 0
  [ "$what" = check ] || ahead > /dev/null
  fail "this computer has no sandbox for them, so they would run with all your rights. To let them, make the file ~/.hive/unsandboxed-tests on it"
}

# Sets how the tests are sandboxed here, or fails with why they can't be. A worker that
# started before an update of hive gives no sandbox, or none with the functions of sandbox.sh.
choose_sandbox() {
  local said
  if [ ! -e "$sandbox" ]; then
    may_go_without
    sandboxing=none
    return
  fi
  [ -n "${sandbox_profile-}" ] && [ -n "${hive_checkout-}" ] && [ -n "${hidden_places-}" ] && [ "$(type -t sandbox_kind)" = function ] || fail "its tests can't be sandboxed, since its worker started before an update of hive. Start it again"
  sandbox_kind || fail "the sandbox for its tests can't start: $said"
}

# Has the tests run as the user that rent/image.sh made for them, where its mark is and
# this is another user, or fails with why they can't. A Mac has its sandbox instead.
# It also sets the firewall's rule that keeps every user but this one from the machine's AWS
# role, root too, where it is missing, or fails with why it can't. It is the rule of
# refuse_role in rent/boot.sh, which a reboot takes away, and the worker may be there before
# that script has set it again. An older rent/boot.sh sets one that refuses only the tests'
# user, which stays beside this one.
choose_tester() {
  local said me rule cant="its tests can't run as the user that rent/image.sh made for them"
  [ ! -e "$sandbox" ] && [ -e "$tester_mark" ] || return 0
  said=$(cat "$tester_mark" 2>&1) || fail "$cant: $said"
  [[ $said =~ ^[a-z_][a-z0-9_-]*$ ]] || fail "$cant: $tester_mark doesn't have the name of a user"
  me=$(id -un)
  if [ "$said" = "$me" ]; then
    is_tester=yes
    return
  fi
  tester=$said
  cd / # $tester may not be able to enter the folder that this was started in.
  tester_home=$(sudo -n -H -u "$tester" printenv HOME 2>&1) || fail "$cant: ${tester_home%%$'\n'*}"
  tester_home=${tester_home##*$'\n'} # sudo may have warned of something first.
  [ -d "$tester_runs" ] && [ -w "$tester_runs" ] || fail "$cant: there is no folder $tester_runs that this user can write"
  runs=$tester_runs
  own=$runs/$this_run
  sends="sudo -n -u $tester"
  only=$(id -u "$tester" 2>&1) || fail "$cant: $only"
  rule=(OUTPUT --proto tcp --destination 169.254.169.254 --match owner ! --uid-owner "$me" --jump REJECT)
  if ! sudo -n iptables --check "${rule[@]}" > /dev/null 2>&1 && ! said=$(sudo -n iptables --append "${rule[@]}" 2>&1); then
    while [[ $said == sudo:*$'\n'* ]]; do said=${said#*$'\n'}; done # sudo may have warned of something first.
    fail "its tests can't be kept from this machine's AWS role: ${said%%$'\n'*}"
  fi
}

# Says what the tests run with here, in the last line that this prints, since the
# shell's profile may print too: the first line of what each of these says of its
# version, or that it isn't there. They run in the login shell that the tests run
# in, without hive's keys or a secret for agents either. The text for sh is as
# secretless is, for every login shell.
say_tools() {
  local each='one() { said=$("$@" 2> /dev/null) || said="no $1"; echo "$said" | head -n 1; }; echo "$(one uname -sr), $(one node --version), $(one just --version), $(one git --version)"'
  login "exec env ${keyless-} -u GH_TOKEN -u GITHUB_TOKEN -u SSH_AUTH_SOCK sh -c '$secretless' sh sh -c '$each'" 3<&-
}

choose_tester

if [ "$what" = tools ]; then
  say_tools
  exit
fi

[ "$what" != check ] || ahead > /dev/null # For what it clears away, also when what follows says that the machine can't take runs.
login "command -v just" > /dev/null 2>&1 || fail "just isn't installed, or isn't on the PATH of a login shell"
said=$(git --version 2>&1) || fail "git doesn't work: $said" # As after an update of macOS, which can take away its tools.
choose_sandbox
[ "$what" != check ] || exit 0

trap finish EXIT
trap "stopped=yes; exit 143" TERM INT HUP
# Other users of this machine aren't to read the checkouts, nor what hive keeps. The
# folders may have been there before, or been made by hand. A umask would do it too,
# but the tests would get that. The run's own folders are new: one that is there
# already, as tests could have made it in $runs, with a link in it, isn't used.
# $tester goes through $runs and its run's folder, which it can't list or write, so
# that it can't put a link or a pipe in place of its report. Its checkout's folder and the
# one for its pictures are its own, and made only once no other run's tests are there to
# write in them.
[ ! -d "$HOME/.hive" ] || chmod 700 "$HOME/.hive"
folders() {
  mkdir -p "$runs" "$books" && chmod 700 "$HOME/.hive" "$books" && mkdir "$book" "$own" || return
  if [ -n "$tester" ]; then
    chmod 711 "$runs" "$own" && cd "$own"
  else
    chmod 700 "$runs" && mkdir "$own/repo" ${pictures:+"$own/pictures"} && cd "$own/repo"
  fi
}
folders && holder $$ > "$book/holder" && mkfifo "$book/in" && : > "$sealed" || fail "couldn't make a folder in $runs"

# Keeps the archive in a file until its turn to be unpacked, however long that takes, and says
# in the pipe once it has it all, or why it can't. So all of stdin is read at once, and its
# end is heard whatever this script does then. In a pipe, an archive that is bigger than that
# holds would keep it from being heard. The pipe is opened to write too, or this would
# wait until something does read it.
exec 4<> "$book/in"
keep_archive() {
  local size said
  read -r size <&3 || return
  if said=$({ head -c "$size" <&3 > "$book/archive"; } 2>&1); then
    [ "$(wc -c < "$book/archive")" -eq "$size" ] || return # stdin has ended, and watch_stdin stops the run.
    said=whole
  else
    rm -f "$book/archive" # Or it could keep a disk full, on which why is to be kept too.
  fi
  echo "${said%%$'\n'*}" >&4
}
watch_stdin() {
  keep_archive
  cat <&3 > /dev/null
  kill -TERM $$
}
start watch_stdin > /dev/null 2>&1
watcher=$!
command -v caffeinate > /dev/null && caffeinate -i -w $$ > /dev/null 2>&1 & # A Mac could fall asleep partway.

# One run at a time, in the order they came, however long that takes.
before=
while waits=$(ahead) && [ -n "$waits" ]; do
  [ "$waits" = "$before" ] || say "$waits"
  before=$waits
  run sleep 1
done

if [ -n "$tester" ]; then
  # What an earlier run has left, such as one whose worker was killed. This one doesn't
  # start beside it, since it could change this one's checkout or report.
  left=$(stop_tester) || fail "$left"
  # Now, so that no test of an earlier run goes on beside root's apt-get.
  install_packages
  turn=yes
  for folder in repo ${pictures:+pictures}; do
    sudo -n install -d -o "$tester" -g "$tester" -m 700 "$own/$folder" || fail "couldn't make a folder in $runs"
  done
fi
run unpack > "$book/said" 2>&1 || fail "couldn't unpack the checkout: $(cat "$book/said")"
rm -f "$book/archive"
report=$own/report
: > "$report"
[ -z "$tester" ] || chmod 666 "$report"
[ "$sandboxing" != none ] || may_go_without # Again, since the owner may have removed the file while this run waited.
start keep_counting
counter=$!
disown "$counter" # Or a newer bash says that it was killed, in what hive shows.
testing=yes
date +%s > "$book/began"
start just_test
echo $! > "$book/shell"
wait $!
code=$?
# So that the last count is the one below. When it is ending the run, it takes no notice, and finishes that first.
{ kill -TERM -- "-$counter"; while kill -0 "$counter"; do sleep 0.1; done; } 2> /dev/null
counter=
tests_ended "$(counts "$report")"
printf "\036%s\036" "$(tail -n 1 "$book/times")"
tests_failed "$report"
# The load of the run, as the counter last noted it, with a line at its end.
shell=$(cat "$book/shell")
began=$(cat "$book/began")
ours=$(cat "$book/ours" 2> /dev/null)
spent=$(cat "$book/spent" 2> /dev/null)
load=$(cat "$book/load" 2> /dev/null)
sample end
load_mark
# When each test file ran, as the counter last noted it, with what came since.
timed=$(cat "$book/timed" 2> /dev/null)
timed_read=${timed%%"$nl"*}
case $timed in *"$nl"*) timed=${timed#*"$nl"} ;; *) timed= ;; esac
case $timed_read in '' | *[!0-9]*) timed_read=0 timed= ;; esac
note_files "$report"
files_mark
[ -z "$pictures" ] || [ -e "$book/overdue" ] || pictures_mark
[ "$code" != 255 ] || code=1
[ "$code" != 254 ] || code=1
[ ! -e "$book/overdue" ] || code=254
exit "$code"

# Ends a run of the tests that won't end by itself: a minute after every test has
# reported, as when a test left a process behind that the test runner waits for,
# or once no test has reported for 5 minutes, as when one hangs. Here, one that is
# still reporting goes on, and so does one that reports nothing at all. Only the
# dispatcher has another limit: it ends each of its runs after 1 hour.
#
# These are only functions. tests.ts runs watch_run beside a run in the checkout,
# and worker.ts puts this file before worker.sh, which goes by the rest, for one
# through the dispatcher. So it has to work in any sh, and in the old bash of a Mac.
#
# It says on 5 which processes it stops, and after 5 minutes without a report
# also which test files were still running, when the tests report those.
#
# Beside that, it can note how much processor time the run has taken so far, for
# a routine, which keeps that beside the run's output: every HIVE_LOAD_EVERY
# seconds, 5 when that isn't a whole number of them, and once more as it ends.

# The process of the shell that runs just test, and its process group.
shell=
group=
# The processes that were in that group before the run, and those that are the
# run's. Each is a line with its id and when it started, since ids are used again.
there=
ours=
# What the tests had reported at the last look, and since when, in seconds.
counted=
since=
# Why the run is overdue, as stop_run says it, and yes when that is that no test
# has reported for 5 minutes.
why=
hung=
# When the tests began, in seconds, once that is known. The processor time that
# the shell and each of ours had taken when they were last seen, each in a line
# as in ours with the seconds after it, those that have ended too. And the lines
# of the load so far, each with the seconds since the tests began and the
# processor time by then.
began=
spent=
load=
nl='
'

# How many tests have passed and failed by the report $1, and how many there are
# in all, or 0 when they don't say.
counts() {
  LC_ALL=C awk '/^passed/ { passed++ } /^failed/ { failed++ } /^total [0-9]+$/ { all += $2 }
    END { printf "%d %d %d", passed, failed, all }' "$1"
}

# The test files that have started and not ended by the report $1, each in a line,
# in the order they started. There are none when the tests don't report them.
unended() {
  LC_ALL=C awk '/^started ./ { file = substr($0, 9); if (!(file in open)) order[++files] = file; open[file]++ }
    /^ended ./ { open[substr($0, 7)]-- }
    END { for (i = 1; i <= files; i++) if (open[order[i]] > 0) print "  " order[i] }' "$1"
}

# Every process there is, as its id, its parent, its group, its state and when it started.
processes() {
  LC_ALL=C TZ=UTC ps -A -o pid= -o ppid= -o pgid= -o stat= -o lstart=
}

# Brings ours up to date. A process is the run's when its parent is, or one of
# its group, when the run made that group. When its parent has ended, it has
# another one, outside the group that just test is in. So a process there with
# such a parent is the run's too, unless it was there before. One that left for
# a group of its own is only known when a look saw it, or its group, before its
# parent ended, so this has to look often.
look() {
  seen=$({ printf '%s\n' "$ours" = "$there" =; processes; } | LC_ALL=C awk -v shell="$shell" -v own="$group" '
    $1 == "=" { part++; next }
    NF < 2 { next }
    part == 0 { known[$0]; next }
    part == 1 { before[$0]; next }
    $1 <= 1 || $4 ~ /^Z/ { next }
    { parent[$1] = $2; group[$1] = $3; key[$1] = $1 " " $5 " " $6 " " $7 " " $8 " " $9 }
    function is_ours(pid) {
      if (key[pid] in known || parent[pid] == shell || parent[pid] in ours) return 1
      if (group[pid] != own) return group[pid] in made
      return !(key[pid] in before) && !(parent[pid] in group && group[parent[pid]] == own)
    }
    END {
      if (own == "") exit 1
      do {
        more = 0
        for (pid in key) if (pid != shell && !(pid in ours) && is_ours(pid)) {
          ours[pid]
          if (group[pid] != own) made[group[pid]]
          more = 1
        }
      } while (more)
      for (pid in ours) print key[pid]
      exit NR == 0
    }') && ours=$seen
}

# Looks at the run once, whose tests have reported $1, as counts says it. It
# succeeds when nothing has changed for a minute and they have all ended, or for
# 5 minutes and they haven't, and sets why and hung. More that have ended than
# there are means that the total is wrong, so that is no sign that they have all
# ended.
is_overdue() {
  now=$(date +%s) && [ -n "$now" ] || return 1
  [ "$1" = "$counted" ] || since=$now
  counted=$1
  set -- $1
  look # Also when nothing is reported, since worker.sh stops what this finds when hive ends the run.
  [ $((${1:-0} + ${2:-0} + ${3:-0})) -gt 0 ] || return 1
  hung=
  if [ $(($1 + $2)) -eq "$3" ]; then
    why="Every test has reported, but a minute later the run still hadn't ended. So hive ends it as failed, and stops these processes:"
    [ $((now - since)) -ge 60 ]
  else
    hung=yes
    why="No test has reported for 5 minutes. So hive ends the run as failed, and stops these processes:"
    [ $((now - since)) -ge 300 ]
  fi
}

# Stops all that is the run's, which reports in $1, and says why and what that is,
# and when a test hung, in which files that may be. The shell that runs just test
# ends by itself after that. It fails when the run has just ended.
stop_run() {
  trap "" TERM # Whoever runs this stops it once the run has ended, which is now partway.
  look
  kill -0 "$shell" && [ -n "$ours" ] || return 1
  files=
  [ -z "$hung" ] || files=$(unended "$1") # Before it stops any, since a file that is stopped may be reported as ended.
  echo "$why" >&5
  told=none
  tries=0
  while [ -n "$ours" ] && [ "$tries" -lt 25 ]; do
    new=$(printf '%s\n' "$ours" | grep -vxF "$told" | ids)
    if [ -n "$new" ]; then
      ps -ww -o pid= -o args= -p "$(echo $new | tr ' ' ,)" | LC_ALL=C awk '{ pid = $1; sub(/^ *[0-9]+ +/, ""); print "  " pid " " substr($0, 1, 200) }' >&5
      kill -TERM $new
    fi
    told=$ours
    [ "$tries" -lt 20 ] || kill -KILL $(printf '%s\n' "$ours" | ids) # They have had 2 seconds.
    sleep 0.1
    tries=$((tries + 1))
    look
  done
  [ -z "$files" ] || printf 'These test files were still running:\n%s\n' "$files" >&5
  return 0
}

# Brings spent up to date with the processor time that the shell and each of ours
# have taken by now. ps says it as M:SS.ss on a Mac. On Linux it says only whole
# seconds, as [DD-]HH:MM:SS, so there it is read from /proc, in clock ticks.
# One that has ended keeps the time that it was last seen with, so that the sum
# never drops. Its time after that is missed, as is all of one that starts and
# ends between two looks.
measure() {
  ticks=
  [ ! -r /proc/self/stat ] || ticks=$(getconf CLK_TCK 2> /dev/null)
  # The signal that stops the watch can cut this short, and then what was known stays.
  measured=$({ printf '%s\n' "$spent" =; printf '%s\n' "$ours" =; LC_ALL=C TZ=UTC ps -A -o pid= -o lstart= -o time=; } | LC_ALL=C awk -v shell="$shell" -v ticks="${ticks:-0}" '
    $1 == "=" { part++; next }
    NF < 6 { next }
    { key = $1 " " $2 " " $3 " " $4 " " $5 " " $6 }
    part == 0 { seen[key] = $7; pid[$1] = key; next }
    part == 1 { ours[key]; next }
    NF < 7 { next }
    ($1 == shell && !(($1 in pid) && pid[$1] != key)) || (key in ours) {
      seconds = -1
      if (ticks > 0) {
        # Its user and system time are the 14th and 15th fields, which come 12 and 13 after the name, in brackets that it can have in it too.
        stat = "/proc/" $1 "/stat"
        if ((getline line < stat) > 0 && match(line, /\)[^)]*$/)) {
          n = split(substr(line, RSTART + 1), field, " ")
          if (n >= 13) seconds = (field[12] + field[13]) / ticks
        }
        close(stat)
      }
      if (seconds < 0) {
        clock = $7
        days = 0
        if (index(clock, "-")) { days = substr(clock, 1, index(clock, "-") - 1); clock = substr(clock, index(clock, "-") + 1) }
        n = split(clock, part_of, ":")
        seconds = 0
        for (i = 1; i <= n; i++) seconds = seconds * 60 + part_of[i]
        seconds += days * 86400
      }
      if (!(key in seen) || seconds > seen[key]) seen[key] = seconds
    }
    END {
      if (part < 2) exit 1
      for (key in seen) print key, seen[key]
    }') && spent=$measured
}

# How many seconds apart the lines of the load are.
load_every() {
  case ${HIVE_LOAD_EVERY-} in
    '' | *[!0-9]* | 0*) echo 5 ;;
    *) echo "$HIVE_LOAD_EVERY" ;;
  esac
}

# Adds a line to the load once load_every seconds have passed since the last
# one, or since the tests began. With end as $1, it adds the last, at the end
# of the run, in place of one of the same second.
sample() {
  [ -n "$began" ] && [ -n "$shell" ] || return 0
  measure
  at=$(($(date +%s) - began))
  last=${load##*"$nl"}
  last=${last%% *}
  if [ "${1-}" = end ]; then
    [ -z "$load" ] || [ "$last" != "$at" ] || case $load in *"$nl"*) load=${load%"$nl"*} ;; *) load= ;; esac
  elif [ $((at - ${last:-0})) -lt "$(load_every)" ]; then
    return 0
  fi
  line="$at $(printf '%s\n' "$spent" | LC_ALL=C awk 'NF > 6 { sum += $NF } END { printf "%.2f", sum }')"
  load=${load:+$load$nl}$line
}

# The load, between two marks that text doesn't have, with the number of this
# machine's processors first, or nothing when there is none.
load_mark() {
  [ -n "$load" ] || return 0
  printf '\036load\nprocessors %s\n%s\n\036' "$(getconf _NPROCESSORS_ONLN)" "$load"
}

# The ids of the processes in the lines it is given.
ids() {
  awk '{ print $1 }'
}

# Watches over the run on this machine that reports in $1, for the hive that
# started this. It closes its output once it has seen what is there before the
# run, and is then told the run's shell. It exits with 1 when it ended the run.
# With a file as $2, it notes the load of the run too, and writes its mark there
# once it is stopped, or has ended the run.
watch_run() {
  exec 5>&2 2> /dev/null
  group=$(ps -o pgid= -p "$PPID" | ids)
  there=$(processes | awk -v own="$group" '$3 == own { print $1, $5, $6, $7, $8, $9 }')
  exec > /dev/null
  read -r shell || exit 0
  load_file=${2-}
  if [ -n "$load_file" ]; then
    began=$(date +%s)
    trap 'sample end; load_mark > "$load_file"; exit 0' TERM
  fi
  while sleep 1 && kill -0 "$PPID"; do
    if is_overdue "$(counts "$1")"; then
      [ -z "$load_file" ] || sample
      stop_run "$1" # It takes the trap away, so the mark is written here either way.
      ended_it=$?
      [ -z "$load_file" ] || { sample end; load_mark > "$load_file"; }
      [ "$ended_it" != 0 ] || exit 1
      exit 0
    fi
    [ -z "$load_file" ] || sample
  done
  exit 0
}

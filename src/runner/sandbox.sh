# The macOS sandbox of sandbox.sb, which the tests run in, on a worker and with
# no dispatcher in the checkout too. These are only functions, in bash. worker.ts
# puts this file before worker.sh, and tests.ts before what runs just test. It
# keeps from the tests the user's keys and sign-ins, what would run later outside
# the sandbox, and the sockets of other programs, which could do all that for them,
# such as Docker's, through a container, and the ssh-agent's, with the user's keys.
#
# They go by these:
# - $sandbox: sandbox-exec.
# - $sandbox_profile: the text of sandbox.sb.
# - $hive_checkout: the checkout of hive that runs the tests, which they can't write.
# - ${agent_socket-}: the ssh-agent's socket, as SSH_AUTH_SOCK named it for hive, which the tests can't connect to or
#   open. A worker takes SSH_AUTH_SOCK out of what worker.sh gets, so it can't come from there.
# - $sealed: a file that the sandbox hides, which HIVE_SANDBOX names inside it.
# - $hidden_places: what the agents' sandbox hides, which the tests can't read either, as hidden in
#   src/agent/hidden.ts has it on the machine that runs them, one to a line. One that starts with ~/ is in the home
#   folder, and one that ends in * is all whose path starts with the rest.
# - ${git_rules-}: what of git's folders the tests can't write, as tests.ts has
#   it, one rule to a line: a word, a space and a full path. With deny, nothing in
#   the path can be written, and with allow, all can again. deny-start is all whose
#   path starts so, and allow-file one file. A later rule goes before an earlier
#   one. A worker has none, since its tests have a repo of their own.
# - ${writable-}: the folders of the run that the tests can write, one full path to a line: on a worker the run's own
#   folder, and in the checkout the checkout and its git folders. Besides these they can write only the temporary
#   folders, /dev and the package caches in the home folder, but not the folders in those that npx and corepack run
#   code from, as sandbox_args has them. The sockets in the folders of the run and in TMPDIR are the only ones that
#   they can connect to, but for those of the system that sandbox.sb names.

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

# Those of these that are links, one to a line, each by the real path of the link itself and not of where it leads. So
# a link can be kept in place while what it leads to can be written.
links() {
  local place folder
  for place; do
    [ -L "$place" ] || continue
    folder=$(real_path "${place%/*}")
    echo "${folder%/}/${place##*/}"
  done
}

# $1 as a regular expression that matches only itself.
plain_regex() {
  local text=$1 out= char
  while [ -n "$text" ]; do
    char=${text:0:1}
    text=${text:1}
    case $char in
      '.' | '\' | '^' | '$' | '|' | '?' | '*' | '+' | '(' | ')' | '[' | ']' | '{' | '}') out=$out\\$char ;;
      *) out=$out$char ;;
    esac
  done
  echo "$out"
}

# The rules of $git_rules, as sandbox.sb takes them in GIT, each for the real paths of its own. A rule by
# how a path starts becomes deny-regex, with what it starts with as a regular expression.
git_lines() {
  local rule word place
  while IFS= read -r rule; do
    [ -n "$rule" ] || continue
    word=${rule%% *}
    places "${rule#* }" | while IFS= read -r place; do
      case $word in
        deny-start) echo "deny-regex ^$(plain_regex "$place")" ;;
        *) echo "$word $place" ;;
      esac
    done
  done <<< "${git_rules-}"
}

# The sockets that the tests can't connect to or open, also in a folder whose others they can, as sandbox.sb takes
# them in SOCKETS, each as a regular expression of real paths. It goes by the paths alone, so sandbox_args has Docker's
# and the ssh-agent's among what can't be written too, which keeps the folders above them in place.
# Docker's would let them start a container that has the home folder: one for each real path of ~/.docker/run and of
# /var/run/docker.sock, which matches it and all in it. The ssh-agent's would let them use the user's keys: each real
# path of $agent_socket, where that is a full path, and launchd's Listeners, where a test could find the agent's
# socket itself.
socket_lines() {
  local place
  places "$HOME/.docker/run" /var/run/docker.sock | while IFS= read -r place; do
    echo "^$(plain_regex "$place")(/|$)"
  done
  case ${agent_socket-} in
    /*)
      places "$agent_socket" | while IFS= read -r place; do
        echo "^$(plain_regex "$place")$"
      done
      ;;
  esac
  echo '^/private/var/run/com\.apple\.launchd\.[^/]+/Listeners$'
}

# Puts in args what sandbox-exec is to be given before the command, for the sandbox of sandbox.sb.
sandbox_args() {
  local profile place
  local -a unreadable=() starts=()
  # The package caches, where they are missing, since the tests can't make a folder that is above one they can't write.
  # In hive's own sandbox this can be refused, and the caches are then as that one has them.
  /bin/mkdir -p "$HOME/.npm/_npx" "$HOME/.cache/node/corepack" "$HOME/Library/Caches" 2> /dev/null || :
  # What the agents can't read either, with ~/ as the home folder. One that ends in * is all whose path starts so.
  while IFS= read -r place; do
    [ -n "$place" ] || continue
    case $place in
      '~/'*) place=$HOME/${place#'~/'} ;;
    esac
    case $place in
      *'*') starts+=("${place%'*'}") ;;
      *) unreadable+=("$place") ;;
    esac
  done <<< "${hidden_places-}"
  args=(-p "$sandbox_profile")
  # All that the tests can write: the folders of their run, the temporary folders, /dev, and the caches of npm and of
  # other tools in the home folder.
  set --
  while IFS= read -r place; do
    if [ -n "$place" ]; then set -- "$@" "$place"; fi
  done <<< "${writable-}"
  if [ -n "${TMPDIR-}" ]; then set -- "$@" "${TMPDIR%/}"; fi
  # Only in these can the tests connect to a socket. In the other folders that they can write, such as /private/tmp,
  # programs of the user's have theirs, such as tmux.
  args+=(-D "SOCKET_FOLDERS=$(places "$@")")
  args+=(-D "WRITABLE=$(places "$@" /private/tmp /private/var/tmp /private/var/folders /dev "$HOME/.npm" "$HOME/.cache" "$HOME/Library/Caches")")
  args+=(-D "UNREADABLE=$(places ${unreadable[@]+"${unreadable[@]}"} "$HOME/Library/Keychains" "$sealed")")
  args+=(-D "UNREADABLE_START=$(places ${starts[@]+"${starts[@]}"} | while IFS= read -r place; do echo "^$(plain_regex "$place")"; done)")
  set --
  # The shell's profiles, and what git and Claude Code run commands from: git's own config, in the home folder and
  # in its folder of XDG_CONFIG_HOME, or ~/.config, and Claude Code's settings, with their hooks, and its
  # ~/.claude.json, with the MCP servers that it starts.
  for profile in .profile .bashrc .bash_profile .bash_login .zshenv .zprofile .zshrc .zlogin .zlogout .config/fish .gitconfig .config/git .claude .claude.json; do
    set -- "$@" "$HOME/$profile"
  done
  case ${XDG_CONFIG_HOME-} in
    "$HOME/.config" | "$HOME/.config/") ;;
    /*) set -- "$@" "${XDG_CONFIG_HOME%/}/git" ;;
  esac
  # The folders of the caches that npx and corepack run code from, without checking it.
  set -- "$@" "$HOME/.npm/_npx" "$HOME/.cache/node/corepack"
  # The sockets of socket_lines that can be in a folder that the tests can write. Moved with a folder above it, one
  # would be at a path that SOCKETS doesn't have.
  set -- "$@" "$HOME/.docker/run" /var/run/docker.sock
  case ${agent_socket-} in
    /*) set -- "$@" "$agent_socket" ;;
  esac
  args+=(-D "UNWRITABLE=$(places "$hive_checkout" "$HOME/Library/LaunchAgents" "$@"; links "$HOME/.npm" "$HOME/.cache" "$HOME/.cache/node")")
  args+=(-D "GIT=$(git_lines)")
  args+=(-D "SOCKETS=$(socket_lines)")
}

# Whether this is in hive's sandbox already: HIVE_SANDBOX names a file that can't be read, as the sandbox has it. A file that is only not there, or that the user may not read, isn't that.
is_sealed() {
  local said
  [ -n "${HIVE_SANDBOX-}" ] || return 1
  said=$(/bin/cat "$HIVE_SANDBOX" 2>&1 > /dev/null) && return 1
  case $said in
    *"Operation not permitted"*) return 0 ;;
  esac
  return 1
}

# Where there is sandbox-exec, sets sandboxing to own, when the tests can start in a sandbox of their own, or to
# sealed, when they are in hive's already, where no other can start. Otherwise it fails, with the first line of
# what sandbox-exec said in $said.
sandbox_kind() {
  sandbox_args
  if said=$("$sandbox" "${args[@]}" /usr/bin/true 2>&1); then
    sandboxing=own
  elif is_sealed; then
    sandboxing=sealed
  else
    said=${said%%$'\n'*}
    return 1
  fi
}

#!/usr/bin/env bash
# Has a rented machine at AWS take hive's test runs, with nobody signed in to
# it: it keeps the tests from the machine's AWS role, finds its name and its
# secrets, joins Tailscale, updates this checkout and installs the worker. Before
# all that, it has a timer run rent/end.sh, which shuts the machine down in the
# end, also when a step here fails. The unit that rent/image.sh writes runs it at
# each boot of a machine made from the image. Safe to run again.
#
# It never shows the workers' token or what it joins Tailscale with, which is an
# auth key or an OAuth client's secret, nor gives either to a command as an
# argument. docs/rented-machines.md says where they come from.

set -euo pipefail

checkout=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
. "$checkout/rent/plain.sh"
metadata_address=169.254.169.254
metadata=http://$metadata_address/latest
tests_mark=/etc/hive-tests-user # Holds the name of the user that the tests run as. rent/image.sh writes it.
PATH=$PATH:/snap/bin # Where aws is, which a unit may not have on its PATH.

# So that git and npm give up on a connection that hangs, rather than outlast the 5 minutes.
export GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=30 npm_config_fetch_timeout=60000

name='' region='' key='' token='' dispatcher=''

# How a failure begins. After a reboot, systemd has started the worker that an earlier boot installed.
no_worker="This script installs no worker, though one from an earlier boot may still run:"

# In memory where there is a XDG_RUNTIME_DIR, as in a unit. Only this user can enter it.
work=''
trap 'rm -rf -- "$work"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
work=$(mktemp -d "${XDG_RUNTIME_DIR:-/tmp}/hive-boot.XXXXXX")

# Prints a text with <hidden> in place of the key, the token and any other value
# given after it, and with a sign in place of each control character.
hidden() {
  local text=$1 secret
  shift
  for secret in "$@" "$key" "$token"; do
    [ -z "$secret" ] || text=${text//"$secret"/<hidden>}
  done
  printf %s "$text" | plain
  echo # Not before plain, which would take a carriage return at the end for a part of this line break.
}

# Runs a command, and shows what it said only when it fails, with the secrets hidden.
quietly() {
  local said
  said=$("$@" 2>&1 < /dev/null) && return
  hidden "$said" >&2
  return 1
}

# Runs a step, whose name in a few words comes first, again every 10 seconds
# until it works, and ends the script when it still fails after 5 minutes. set -e
# does nothing in a step, so each command there says itself what its failure does.
patiently() {
  local step=$1 deadline=$((SECONDS + 300))
  shift
  until "$@"; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "$no_worker $step still fails after 5 minutes." >&2
      exit 1
    fi
    echo "This failed, so it runs again in 10 seconds: $step" >&2
    sleep 10
  done
}

# Runs curl, passes on what it got, and shows what it said when it fails.
fetch() {
  curl --silent --show-error --max-time 10 "$@" 2> "$work/said" && return
  hidden "$(cat -- "$work/said")" >&2
  return 1
}

# Asks the instance metadata service for a path, and puts the answer in $answer, which is empty when it has none.
ask() {
  local said code
  said=$(fetch --header "X-aws-ec2-metadata-token: $session" --write-out '\n%{http_code}' "$metadata/meta-data/$1") || return 1
  code=${said##*$'\n'}
  answer=${said%$'\n'*}
  case $code in
    200) ;;
    404) answer='' ;;
    *)
      echo "The instance metadata service answered $code for $1." >&2
      return 1
      ;;
  esac
}

# Has the firewall refuse every user but this one all connections to the service that
# hands out this machine's role, which may read the secrets. So a test can't get there
# through a process of root or of another user either, such as Tailscale's. A reboot
# takes the rule away. There is no rule without the mark, or where that names this user.
# Where the mark names this user, src/runner/worker.sh runs the tests as this one,
# which needs the role itself. Where it isn't there, as on a machine from an older
# image, that script runs them so only when there is a file ~/.hive/unsandboxed-tests,
# and otherwise not at all.
# That script sets the same rule before each run, where it is missing, and
# test/runner/worker-user.test.ts fails when the two differ.
refuse_role() {
  local user me rule
  [ -e "$tests_mark" ] || return 0
  user=$(cat -- "$tests_mark" 2>&1) || { hidden "$user" >&2; return 1; }
  if ! [[ $user =~ ^[a-z_][a-z0-9_-]*$ ]]; then
    echo "$tests_mark doesn't have the name of a user." >&2
    return 1
  fi
  me=$(id -un) || return 1
  [ "$user" != "$me" ] || return 0
  rule=(OUTPUT --proto tcp --destination "$metadata_address" --match owner ! --uid-owner "$me" --jump REJECT)
  sudo iptables --check "${rule[@]}" > /dev/null 2>&1 < /dev/null || quietly sudo iptables --append "${rule[@]}"
}

# A wrong name or none ends the script here: trying again wouldn't change it.
read_name() {
  local session answer
  session=$(fetch --fail --request PUT --header "X-aws-ec2-metadata-token-ttl-seconds: 300" "$metadata/api/token") || return 1
  ask tags/instance/Name || return 1
  if [ -z "$answer" ]; then
    echo "This machine has no Name tag that it can read, so this script installs no worker. Its launch template has to allow tags in the instance metadata." >&2
    exit 1
  fi
  if ! [[ $answer =~ ^rent-[1-9][0-9]*$ ]]; then
    echo "This machine's Name tag is \"$(printf %s "$answer" | plain)\", and not rent-<number>, so this script installs no worker." >&2
    exit 1
  fi
  name=$answer
  ask placement/region || return 1
  region=$answer
  [ -n "$region" ] && return
  echo "The instance metadata service doesn't say the region." >&2
  return 1
}

# Reads the parameter $2 into the variable $1. What aws has printed of a value
# when it fails may be a secret that isn't in $key or $token yet, so it is hidden too.
read_parameter() {
  local value
  if ! value=$(AWS_MAX_ATTEMPTS=1 aws ssm get-parameter --region "$region" --name "/hive/rent/$2" --with-decryption \
    --query Parameter.Value --output text --cli-connect-timeout 10 --cli-read-timeout 20 2> "$work/said" < /dev/null); then
    hidden "$(cat -- "$work/said")" "$value" >&2
    return 1
  fi
  if [ -z "$value" ]; then
    echo "The parameter /hive/rent/$2 is empty." >&2
    return 1
  fi
  printf -v "$1" %s "$value"
}

read_parameters() {
  read_parameter key tailscale-key && read_parameter token token && read_parameter dispatcher dispatcher
}

# With an OAuth client's secret, Tailscale makes a key for this machine alone. It
# has to be asked for a tag then, and what the key is like goes after the secret.
join_tailscale() {
  local asked='' flags=(--auth-key="file:$work/key" --hostname="$name" --timeout=30s)
  if [[ $key == tskey-client-* ]]; then
    asked='?ephemeral=true&preauthorized=true'
    flags+=(--advertise-tags=tag:rent)
  fi
  (umask 077 && printf %s "$key$asked" > "$work/key") || return 1
  quietly sudo tailscale up "${flags[@]}" || return 1
  rm -f -- "$work/key"
}

# The token is written beside its place first, so that it never has the mode of a file that was there.
write_token() {
  local folder=~/.hive/dispatcher
  quietly mkdir -p "$folder" || return 1
  quietly chmod 700 ~/.hive "$folder" || return 1
  quietly rm -f -- "$folder/token.new" || return 1
  (umask 077 && printf '%s\n' "$token" > "$folder/token.new") || return 1
  quietly mv -f -- "$folder/token.new" "$folder/token"
}

# Without --no-save, npm may rewrite package-lock.json, which would be in the way of the next pull.
update_hive() {
  (cd -- "$checkout" && quietly git pull --ff-only && quietly npm install --no-save --ignore-scripts)
}

main() {
  local user
  # The install of the worker tries this again, and fails when it still can't be done.
  quietly "$checkout/rent/end.sh" install || echo "This machine doesn't end itself, since its timer can't be set up." >&2
  user=$(id -un)
  # After a reboot, a worker from an earlier boot starts by itself and doesn't wait for this. It sets the rule itself, or takes no runs.
  patiently "keeping the tests from this machine's AWS role" refuse_role
  patiently "reading its name and region from AWS" read_name
  patiently "reading its parameters from Parameter Store" read_parameters
  patiently "joining Tailscale" join_tailscale
  patiently "writing the workers' token" write_token
  patiently "updating hive" update_hive
  if ! quietly "$checkout/bin/hive" install worker "$dispatcher" "$user@$name"; then
    echo "$no_worker the install fails." >&2
    exit 1
  fi
  echo "The worker $user@$name is installed."
}

# On one line, since bash reads a script as it goes, and the update may change this one.
main; exit

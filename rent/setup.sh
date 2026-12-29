#!/usr/bin/env bash
# Sets up a rented Ubuntu 24.04 machine, x86_64 or arm64, to run hive's tests,
# and then runs a few of them to show that it can. Run it from a checkout of
# hive, as a user who can use sudo and isn't root. Safe to run twice: what is
# there already in the right version isn't installed again.
#
# It starts no worker. docs/rented-machines.md has the steps before and after it.

set -euo pipefail

node_major=26
# The SHA-256 sum of NodeSource's script for node_major. A new node_major needs a
# new one, and so does a change that NodeSource makes to the script.
node_sum=4b735bb6ffba89e2965fa4219ec24c598b19d7ca63796ff6afaa324583333384
just_version=1.60.0

refuse() {
  echo "This script sets up Ubuntu 24.04 for a user who isn't root." >&2
  exit 1
}

# Nothing is changed or downloaded before these have passed.
system=$(. /etc/os-release 2> /dev/null && echo "$ID $VERSION_ID") || refuse
[ "$system" = "ubuntu 24.04" ] || refuse
[ "$(id -u)" != 0 ] || refuse
arch=$(uname -m)
# The SHA-256 sums of just's downloads. A new just_version needs new ones.
case $arch in
  x86_64) just_sum=c8f0c3c43a4ad4061857a491dce23427f2828f24cff2ebb6dd8d8024ba79a131 ;;
  aarch64) just_sum=0f87f3faa0b6de4316e75e599543d9011476299702015191ad085870466125ca ;;
  *) refuse ;;
esac

checkout=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

# Runs a command, and when it fails, whatever the reason, runs it again every 10
# seconds until it works or 5 minutes have gone by. A new machine may still be
# updating itself, and apt fails at once when another apt has the lock on its
# package lists: the option in apt_get has it wait for dpkg's locks alone.
patiently() {
  sudo true # So that a user who can't use sudo hears so at once.
  local deadline=$((SECONDS + 300))
  until "$@"; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "This still fails after 5 minutes, so the setup stops here: $*" >&2
      return 1
    fi
    echo "This failed, maybe since the machine is still updating itself, so it runs again in 10 seconds: $*" >&2
    sleep 10
  done
}

# Runs apt-get, which then never asks anything.
apt_get() {
  sudo env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 --yes "$@"
}

# Installs packages from new package lists. Both are one try, since an update can end with 0 and yet have fetched nothing.
update_and_install() {
  apt_get update && apt_get install "$@"
}

# Says "installed" and the version of a package, when it is installed.
state_of() {
  dpkg-query --show --showformat='${db:Status-Status} ${Version}' "$1" 2> /dev/null || true
}

missing=()
for package in git curl ca-certificates; do
  [[ $(state_of "$package") == "installed "* ]] || missing+=("$package")
done
if [ ${#missing[@]} -gt 0 ]; then
  patiently update_and_install "${missing[@]}"
fi

# Each download is whole before any of it is run, so that one that breaks off runs nothing.
download() {
  curl --fail --silent --show-error --location --retry 3 --output "$2" "$1"
}

# Runs NodeSource's script, which adds its packages to apt's and runs apt itself.
# Its exit code alone doesn't tell whether that worked, so this fails unless apt
# then offers the right Node, and not Ubuntu's own.
add_nodesource() {
  sudo env DEBIAN_FRONTEND=noninteractive bash "$work/nodesource.sh" || return 1
  local offers
  offers=$(LC_ALL=C apt-cache policy nodejs) || return 1
  [[ $offers == *"Candidate: $node_major."* ]] && return
  echo "NodeSource's script has run, but apt doesn't offer Node $node_major." >&2
  return 1
}

if [[ $(state_of nodejs) != "installed $node_major."* ]]; then
  download "https://deb.nodesource.com/setup_$node_major.x" "$work/nodesource.sh"
  sum=$(sha256sum < "$work/nodesource.sh")
  sum=${sum%% *}
  if [ "$sum" != "$node_sum" ]; then
    echo "Node isn't installed: the SHA-256 sum of NodeSource's script is $sum, and not $node_sum." >&2
    exit 1
  fi
  patiently add_nodesource
  patiently apt_get install nodejs
fi

# Ubuntu's own just is too old to read hive's justfile.
if [[ $(state_of just) == "installed "* ]]; then
  patiently apt_get remove just
fi
if [ "$(/usr/local/bin/just --version 2> /dev/null || true)" != "just $just_version" ]; then
  archive=just-$just_version-$arch-unknown-linux-musl.tar.gz
  download "https://github.com/casey/just/releases/download/$just_version/$archive" "$work/$archive"
  sum=$(sha256sum < "$work/$archive")
  sum=${sum%% *}
  if [ "$sum" != "$just_sum" ]; then
    echo "just isn't installed: the SHA-256 sum of $archive is $sum, and not $just_sum." >&2
    exit 1
  fi
  tar -xzf "$work/$archive" -C "$work" just
  sudo install -m 755 "$work/just" /usr/local/bin/just
fi

# Without --no-save, npm may rewrite package-lock.json, which would be in the way when the worker updates hive.
(cd -- "$checkout" && npm install --no-save --ignore-scripts)

mkdir -p ~/.hive/dispatcher
chmod 700 ~/.hive ~/.hive/dispatcher

# In a login shell, since a worker finds node and just by the PATH of one.
echo "Running a few of hive's tests."
if git clone --quiet -- "$checkout" "$work/hive" > "$work/output" 2>&1 &&
  bash -lc 'cd -- "$1" && just test docs' bash "$work/hive" >> "$work/output" 2>&1 < /dev/null; then
  echo "This machine can run hive's tests."
else
  cat -- "$work/output"
  echo "This machine can't run hive's tests, so don't start a worker on it." >&2
  exit 1
fi

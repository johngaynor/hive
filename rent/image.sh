#!/usr/bin/env bash
# Gets a rented Ubuntu 24.04 machine at AWS, x86_64 or arm64, ready to become an
# image, whose machines then run rent/boot.sh at each boot. Run it after
# rent/setup.sh, from the same checkout, as a user who can use sudo and isn't
# root. Safe to run twice.
#
# It refuses a machine that holds a secret, since each machine made from the
# image would have it. docs/rented-machines.md has the steps before and after it.

set -euo pipefail

refuse() {
  echo "$1" >&2
  exit 1
}

# Nothing is changed or downloaded before these have passed.
wrong_machine="This script gets Ubuntu 24.04 ready to become an image, for a user who isn't root."
system=$(. /etc/os-release 2> /dev/null && echo "$ID $VERSION_ID") || refuse "$wrong_machine"
[ "$system" = "ubuntu 24.04" ] || refuse "$wrong_machine"
user=$(id -un)
[ "$(id -u)" != 0 ] || refuse "$wrong_machine"
case $(uname -m) in
  x86_64 | aarch64) ;;
  *) refuse "$wrong_machine" ;;
esac
sudo true # So that a user who can't use sudo hears so at once.

checkout=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
. "$checkout/rent/plain.sh"
units=~/.config/systemd/user
# Holds the key that a machine has in Tailscale, which is made as soon as Tailscale runs, before it joins.
tailscale_state=/var/lib/tailscale/tailscaled.state

if [ -e ~/.hive/dispatcher/token ]; then
  refuse "This machine has the workers' token, in ~/.hive/dispatcher/token. An image of it would hold that secret. Remove it first."
fi
if command -v tailscale > /dev/null && sudo test -e "$tailscale_state"; then
  said=$(tailscale status --json 2>&1) || true
  pattern='"BackendState": *"([A-Za-z]+)"'
  backend=''
  if [[ $said =~ $pattern ]]; then backend=${BASH_REMATCH[1]}; fi
  case $backend in
    NeedsLogin) ;;
    '' | NoState) refuse "This script can't tell whether this machine is joined to Tailscale, so it changed nothing: $(printf %s "$said" | plain)" ;;
    *) refuse "This machine is joined to Tailscale. Run sudo tailscale logout first, so that the image isn't." ;;
  esac
fi
if [ -e "$units/hive.worker.service" ]; then
  refuse "A hive worker is installed on this machine. Run bin/hive uninstall worker first, so that the image starts none under this name."
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

if ! command -v tailscale > /dev/null; then
  # The download is whole before any of it is run, so that one that breaks off runs nothing.
  curl --fail --silent --show-error --location --retry 3 --output "$work/tailscale.sh" https://tailscale.com/install.sh
  sudo sh "$work/tailscale.sh"
fi
if ! command -v aws > /dev/null; then
  sudo snap install aws-cli --classic
fi

# Or all machines made from the image would be the same one to Tailscale. Each makes a key of its own at its boot.
sudo systemctl stop tailscaled
sudo rm -f "$tailscale_state"

# systemd would make a log that all can read.
mkdir -p ~/.hive "$units"
(umask 077 && : >> ~/.hive/rent-boot.log)
chmod 600 ~/.hive/rent-boot.log

# In a unit's line, \ goes before a " or another \, and %% is a %. The : has systemd leave each $ as it is.
script=$(printf %s "$checkout/rent/boot.sh" | sed 's/["\\]/\\&/g; s/%/%%/g')
cat > "$units/hive.rent-boot.service" << EOF
[Unit]
Description=hive: has this rented machine take test runs

[Service]
Type=exec
ExecStart=":$script"
StandardOutput=append:%h/.hive/rent-boot.log
StandardError=append:%h/.hive/rent-boot.log

[Install]
WantedBy=default.target
EOF

# With lingering, the user's systemd starts at boot, with nobody signed in.
sudo loginctl enable-linger "$user"
systemctl --user daemon-reload
systemctl --user enable hive.rent-boot.service

echo "This machine is ready to become an image. Stop it and make the image now, before anything joins it to Tailscale."

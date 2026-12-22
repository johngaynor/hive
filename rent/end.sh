#!/usr/bin/env bash
# Shuts a rented machine down once it has been up for 12 hours, or once it has
# been up for 30 minutes and its worker has had no answer from the dispatcher
# for 30 minutes, so that a forgotten one stops costing money. A run that the
# machine has isn't waited for: the worker gives it back as it is stopped.
#
# With install, it has a timer of the user's own systemd run it once a minute
# from now on, also after a boot, and does nothing else. Safe to run again.
# rent/boot.sh runs that, and so does hive install worker on a machine that
# rent/image.sh got ready.

set -euo pipefail

log=~/.hive/rent-boot.log

# Has a timer run this script, from this checkout, so that an update of hive updates it.
set_up() {
  local checkout script units=~/.config/systemd/user
  checkout=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
  . "$checkout/rent/plain.sh"
  script=$(in_unit "$checkout/rent/end.sh")

  # systemd would make a log that all can read.
  mkdir -p ~/.hive "$units"
  (umask 077 && : >> "$log")
  chmod 600 "$log"

  cat > "$units/hive.rent-end.service" << EOF
[Unit]
Description=hive: ends this rented machine when it is up too long or has lost the dispatcher

[Service]
Type=oneshot
ExecStart=":$script"
StandardOutput=append:%h/.hive/rent-boot.log
StandardError=append:%h/.hive/rent-boot.log
EOF
  cat > "$units/hive.rent-end.timer" << EOF
[Unit]
Description=hive: looks once a minute whether this rented machine is to end

[Timer]
OnCalendar=minutely
AccuracySec=1s

[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now hive.rent-end.timer
}

# Shuts the machine down, for a reason that the log gets first. A log that can't be written, as on a full disk, doesn't keep it up.
end() {
  { echo "This machine ends itself: $1" >> "$log"; } 2> /dev/null || true
  sudo shutdown -h now
}

look() {
  local up now answered=''
  read -r up _ < /proc/uptime
  up=${up%.*}
  if [ "$up" -ge 43200 ]; then
    end "it has been up for 12 hours."
    return
  fi
  [ "$up" -ge 1800 ] || return 0

  # The worker's note of when the dispatcher last answered it, in seconds since 1970. With none, or one that is no number, it never did.
  { read -r answered < ~/.hive/answered; } 2> /dev/null || true
  [[ $answered =~ ^[1-9][0-9]{0,11}$ ]] || answered=0
  now=$(date +%s)
  [ $((now - answered)) -lt 1800 ] || end "the dispatcher hasn't answered for 30 minutes."
}

# On one line, since bash reads a script as it goes, and an update of hive may change this one.
if [ "${1-}" = install ]; then set_up; else look; fi; exit

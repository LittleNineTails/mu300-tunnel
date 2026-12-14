#!/bin/sh
# Install the tunnel module on an MU300 (ZTE F50 / MU300, U30 Air, V50) with mu300-linux.
#
# Copy mu300-linux-tunnel.tar.gz (and SHA256SUMS, so it is checked) onto the device, then, as root, in that directory:
#   tar -xzf mu300-linux-tunnel.tar.gz ./install.sh && sh install.sh
# or, with the tarball already there:
#   sh install.sh [FILE|DIR]
#
# It runs `mu300-extra install tunnel --from ...`, which unpacks the module into /mnt/mu300-disk/extra/tunnel and links
# it into every installed system (hooks/link). It needs mu300-linux v2026.10.16 or newer.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
from=${1:-}
if [ -z "$from" ]; then
    for d in "$here" "$(pwd)"; do
        if [ -f "$d/mu300-linux-tunnel.tar.gz" ]; then from=$d/mu300-linux-tunnel.tar.gz; break; fi
        if [ -f "$d/tunnel.tar.gz" ]; then from=$d/tunnel.tar.gz; break; fi
    done
fi
[ -n "$from" ] || {
    echo "no mu300-linux-tunnel.tar.gz next to install.sh or in $(pwd): sh install.sh FILE|DIR" >&2
    exit 1
}
extra=$(command -v mu300-extra 2>/dev/null) || extra=/opt/mu300/bin/mu300-extra
[ -x "$extra" ] || { echo "mu300-extra is not on this system: this is not an MU300 with mu300-linux" >&2; exit 1; }
if [ -d "$from" ]; then
    # mu300-extra's directory form wants the release asset name tunnel.tar.gz
    if [ ! -f "$from/tunnel.tar.gz" ] && [ -f "$from/mu300-linux-tunnel.tar.gz" ]; then
        from=$from/mu300-linux-tunnel.tar.gz
    fi
fi
"$extra" install tunnel --from "$from" || {
    echo "not installed. mu300-linux v2026.10.16 or newer is needed (mu300-update apply, then try again)" >&2
    exit 1
}
cat <<'EOF'

next, on the device:
  sudo mu300-tunnel keygen
      creates the key and prints the single line to add to the server account's ~/.ssh/authorized_keys
  sudo mu300-tunnel set --server SERVER --user USER --forward 13080:3080 --forward 12222:22
      the server listens on 127.0.0.1:13080 and 127.0.0.1:12222; they reach the device's 3080 (DSH web) and 22 (sshd)
  sudo mu300-tunnel test
  sudo mu300-tunnel on
EOF

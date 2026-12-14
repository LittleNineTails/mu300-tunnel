#!/bin/sh
# Server side of mu300-tunnel: the account, the key line and the checks, on the host that receives the tunnel.
# Nothing is installed for the tunnel itself — the device only needs an SSH account that may open its loopback ports.
#
#   sudo sh install-server.sh --user mu300-tunnel
#       then paste the line `mu300-tunnel show` printed on the device (or use --line / --file)
#
#   sudo sh install-server.sh --user mu300-tunnel --line 'restrict,port-forwarding,permitlisten="127.0.0.1:13080" ssh-ed25519 AAAA...'
#   sudo sh install-server.sh --user mu300-tunnel --file /tmp/authorized-line.txt
#   sudo sh install-server.sh --user mu300-tunnel --dry-run
#
# The account gets /usr/sbin/nologin and the key line carries restrict + port-forwarding + permitlisten, so the key
# can never run a command and can only open the loopback ports named in it. Idempotent: a line already there is not
# added twice.
set -eu

USER_NAME=mu300-tunnel
LINE=
FILE=
DRY=0
while [ $# -gt 0 ]; do
    case $1 in
        --user) [ $# -ge 2 ] || { echo "--user needs a name" >&2; exit 2; }; USER_NAME=$2; shift 2 ;;
        --line) [ $# -ge 2 ] || { echo "--line needs the authorized_keys line" >&2; exit 2; }; LINE=$2; shift 2 ;;
        --file) [ $# -ge 2 ] || { echo "--file needs a path" >&2; exit 2; }; FILE=$2; shift 2 ;;
        --dry-run) DRY=1; shift ;;
        -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
done

die() { echo "install-server: $*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }
run() {
    if [ "$DRY" = 1 ]; then say "  would: $*"; else "$@"; fi
}

[ "$(id -u)" = 0 ] || die "run as root (sudo sh install-server.sh ...)"
case $USER_NAME in
    ''|*[!a-z0-9_-]*) die "--user: letters, digits, - and _ only" ;;
esac

# ---- the line -------------------------------------------------------------------------------------------------------
if [ -z "$LINE" ] && [ -n "$FILE" ]; then
    [ -r "$FILE" ] || die "$FILE is not readable"
    LINE=$(sed -n '1p' "$FILE")
fi
if [ -z "$LINE" ] && [ ! -t 0 ]; then
    LINE=$(sed -n '1p')
fi
if [ -z "$LINE" ]; then
    say "Paste the line 'mu300-tunnel show' printed on the device, then Enter:"
    printf '  > '
    read -r LINE
fi
[ -n "$LINE" ] || die "no key line"

case $LINE in
    *ssh-*|*ecdsa-*) ;;
    *) die "that does not look like an authorized_keys line (no ssh-ed25519 / ecdsa key in it)" ;;
esac
case $LINE in
    *permitlisten=*) ;;
    *) say "warning: the line has no permitlisten= option: the key could ask for any port the server allows (and, with" \
            "GatewayPorts yes, any interface). Use the line mu300-tunnel show prints." >&2 ;;
esac
case $LINE in
    restrict*) ;;
    *) say "warning: the line does not start with 'restrict'. Use the line mu300-tunnel show prints." >&2 ;;
esac

# ---- the account ----------------------------------------------------------------------------------------------------
if id -u "$USER_NAME" >/dev/null 2>&1; then
    say "account $USER_NAME exists"
else
    say "creating the account $USER_NAME (nologin, home /var/lib/$USER_NAME)"
    run useradd -r -m -d "/var/lib/$USER_NAME" -s /usr/sbin/nologin -c 'mu300-tunnel' "$USER_NAME"
fi
HOME_DIR=$(getent passwd "$USER_NAME" | cut -d: -f6)
[ -n "$HOME_DIR" ] || HOME_DIR=/var/lib/$USER_NAME
AK=$HOME_DIR/.ssh/authorized_keys

run install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR/.ssh"
if [ "$DRY" = 1 ]; then
    say "  would: add the line to $AK"
elif [ -f "$AK" ] && grep -qxF -- "$LINE" "$AK"; then
    say "the line is already in $AK"
else
    printf '%s\n' "$LINE" >> "$AK"
    chown "$USER_NAME:$USER_NAME" "$AK"
    chmod 600 "$AK"
    say "added the line to $AK"
fi

# ---- checks ---------------------------------------------------------------------------------------------------------
if command -v sshd >/dev/null 2>&1; then
    _cfg=$(sshd -T 2>/dev/null || true)
    _fwd=$(printf '%s\n' "$_cfg" | sed -n 's/^allowtcpforwarding //p')
    _gw=$(printf '%s\n' "$_cfg" | sed -n 's/^gatewayports //p')
    say "sshd: AllowTcpForwarding=${_fwd:-default} GatewayPorts=${_gw:-default}"
    [ "${_gw:-no}" = no ] || say "warning: GatewayPorts is $_gw: -R forwards bind publicly, not only 127.0.0.1. Set 'GatewayPorts no' in sshd_config." >&2
    [ "${_fwd:-yes}" != no ] || say "warning: AllowTcpForwarding is no: the tunnel cannot open any port." >&2
fi

_ports=$(printf '%s\n' "$LINE" | grep -o 'permitlisten="[^"]*"' | sed 's/permitlisten="//; s/"//' | tr '\n' ' ')
say ""
say "done. The device may now forward to: ${_ports:-<no permitlisten found>}"
say ""
say "next, on this server:"
_nums=$(printf '%s\n' "${_ports:-127.0.0.1:13080}" | sed 's/127\.0\.0\.1://g' | tr ' ' '|' | sed 's/|$//')
say "  ss -tlnp | grep -E '$_nums'     # after 'mu300-tunnel on' on the device"
say "  curl -sI http://127.0.0.1:13080            # the device's service"
say "  https://... with TLS and authentication: see docs/SERVER.md"

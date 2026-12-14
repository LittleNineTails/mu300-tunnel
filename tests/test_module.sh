#!/bin/sh
# tests/test_module.sh - build the module and check it the way mu300-extra would, plus the command and the hooks.
# No device needed: a temporary directory stands in for the disk, the extra and a system root.
set -eu
TOP=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

# ---- build ---------------------------------------------------------------------------------------------------------
sh "$TOP/tools/make-module.sh" "$tmp/out" v0.0.0-test >/dev/null
[ -s "$tmp/out/mu300-linux-tunnel.tar.gz" ] || fail "no tarball"
ok "tarball built"

# ---- mu300-extra's checks on the archive ----------------------------------------------------------------------------
python3 - "$tmp/out/mu300-linux-tunnel.tar.gz" <<'PY'
import hashlib, re, sys, tarfile
p = sys.argv[1]
SEG = r'[A-Za-z0-9_+-][A-Za-z0-9._+-]*'
ENTRY = re.compile(r'^\./(%s)(/%s){0,3}$' % (SEG, SEG))
with tarfile.open(p) as t:
    members = t.getnames()
    for m in members:
        assert ENTRY.match(m), m
        assert t.getmember(m).isreg() or t.getmember(m).isdir(), m
    assert './name' in members and t.extractfile('./name').read().strip() == b'tunnel'
    assert './release' in members and t.extractfile('./release').read().strip() == b'v0.0.0-test'
    man = t.extractfile('./manifest').read().decode()
    listed = {}
    for line in man.splitlines():
        h, path = line.split('  ', 1)
        listed[path] = h
    files = {m for m in members if m not in ('.', './manifest') and t.getmember(m).isreg()}
    assert set(listed) == files, (set(listed) ^ files)
    for path, h in listed.items():
        data = t.extractfile(path).read()
        assert hashlib.sha256(data).hexdigest() == h, path
    assert any(m.startswith('./bin/') for m in members)
    for m in ('./luci/menu.json', './luci/view.js', './luci/rpcd', './luci/acl.json'):
        assert m in members, m
    assert t.getmember('./luci/rpcd').mode & 0o111, 'luci/rpcd must be executable'
    assert t.getmember('./luci/view.js').mode & 0o111 == 0
print('archive checks passed')
PY
ok "archive passes mu300-extra's entry, name, release and manifest rules"

# ---- the command ----------------------------------------------------------------------------------------------------
X=$tmp/extra
mkdir -p "$X"
cp -R "$TOP/bin" "$TOP/hooks" "$TOP/service" "$TOP/etc" "$TOP/install.sh" "$X"
chmod 755 "$X/bin/mu300-tunnel"
CONF=$X/tunnel.conf
export MU300_TUNNEL_CONF=$CONF

sh "$X/bin/mu300-tunnel" set --server 203.0.113.10 --user tunnel --forward 13080:3080:dsh --forward 12222:22 >/dev/null
grep -qx 'SERVER=203.0.113.10' "$CONF" || fail "server not saved"
grep -qx 'FORWARD=13080:3080:dsh' "$CONF" || fail "first forward not saved"
[ "$(grep -c '^FORWARD=' "$CONF")" = 2 ] || fail "expected two forwards"
ok "set writes the configuration"

if sh "$X/bin/mu300-tunnel" set --server 1.2.3.4 --forward 0:3080 >/dev/null 2>&1; then fail "port 0 accepted"; fi
if sh "$X/bin/mu300-tunnel" set --server 'a b' >/dev/null 2>&1; then fail "space in server accepted"; fi
ok "set rejects bad values"

# a fake OpenSSH that records the arguments the service would run
mkdir -p "$tmp/fakebin"
cat > "$tmp/fakebin/ssh" <<'EOF'
#!/bin/sh
if [ "$1" = "-V" ]; then echo "OpenSSH_9.6p1" >&2; exit 0; fi
printf '%s\n' "$@" > "$SSH_ARGS_OUT"
EOF
chmod 755 "$tmp/fakebin/ssh"
sh "$X/bin/mu300-tunnel" keygen >/dev/null
sed -i 's/^ENABLE=0/ENABLE=1/' "$CONF"
SSH_ARGS_OUT=$tmp/args PATH=$tmp/fakebin:$PATH sh "$X/bin/mu300-tunnel" run
grep -qx -- '-o' "$tmp/args" || fail "no ssh options"
grep -qx '127.0.0.1:13080:127.0.0.1:3080' "$tmp/args" || fail "first -R missing: $(cat "$tmp/args")"
grep -qx '127.0.0.1:12222:127.0.0.1:22' "$tmp/args" || fail "second -R missing"
grep -qx 'tunnel@203.0.113.10' "$tmp/args" || fail "destination missing"
grep -qx 'ExitOnForwardFailure=yes' "$tmp/args" || fail "ExitOnForwardFailure missing"
ok "run builds the OpenSSH tunnel command"

# the JSON the LuCI page and rpcd read
STATUS_JSON=$(sh "$X/bin/mu300-tunnel" json)
python3 -c '
import json, sys
d = json.loads(sys.argv[1])
assert d["server"] == "203.0.113.10" and d["forwards"] == ["13080:3080:dsh", "12222:22"], d
assert d["enabled"] == 1 and d["identity_exists"] == 1
' "$STATUS_JSON" || fail "json output: $STATUS_JSON"
ok "json gives the page its state"

sh -n "$TOP/server/install-server.sh" || fail "server/install-server.sh syntax"
if sh "$X/bin/mu300-tunnel" menu </dev/null >/dev/null 2>&1; then fail "menu ran without a terminal"; fi
ok "menu refuses to run without a terminal; the server installer parses"

# ---- hooks into a fake system root ----------------------------------------------------------------------------------
R=$tmp/sysroot
mkdir -p "$R/etc/systemd/system"
MU300_DISK=$tmp/disk MU300_EXTRA_DIR=$X MU300_TUNNEL_LIVE=0 sh "$X/hooks/link" "$R" >/dev/null
[ -L "$R/opt/mu300/bin/mu300-tunnel" ] || fail "command link missing"
[ -f "$R/etc/systemd/system/mu300-tunnel.service" ] || fail "unit missing"
[ -L "$R/etc/systemd/system/multi-user.target.wants/mu300-tunnel.service" ] || fail "enable link missing"
ok "hooks/link links the command and enables the unit"

MU300_DISK=$tmp/disk MU300_EXTRA_DIR=$X MU300_TUNNEL_LIVE=0 sh "$X/hooks/unlink" "$R" >/dev/null
[ -e "$R/opt/mu300/bin/mu300-tunnel" ] && fail "command link survived unlink"
[ -e "$R/etc/systemd/system/mu300-tunnel.service" ] && fail "unit survived unlink"
ok "hooks/unlink removes them again"

echo "all tests passed"

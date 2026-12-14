#!/bin/sh
# Build the module's release files:
#   tools/make-module.sh OUTDIR [TAG]     (TAG: vMAJOR.MINOR.PATCH, default v0.0.0-dev)
#   OUTDIR/mu300-linux-tunnel.tar.gz      the tunnel extra (NAME=tunnel): bin/mu300-tunnel, service, hooks, install.sh
#   OUTDIR/tunnel.tar.gz                  the same bytes under the name mu300-extra's --from DIR form wants
#   OUTDIR/SHA256SUMS                     the above, in sha256sum's format
#   OUTDIR/VERSIONS                       extra, version, bytes, components, asset - TSV
# The archive is built by python's tarfile (sorted, root-owned, fixed modes and times), so the same inputs give the
# same bytes from macOS and Linux. mu300-extra's own checks (entry names, ./name, ./release, ./manifest) are run here
# before anything is written, so a broken module never becomes a release.
set -eu
OUT=${1:?usage: tools/make-module.sh OUTDIR [TAG]}
TAG=${2:-v0.0.0-dev}
case $TAG in v[0-9]*) ;; *) echo "TAG is vMAJOR.MINOR.PATCH" >&2; exit 2 ;; esac
REQUIRES='mu300-linux v2026.10.16'
TOP=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

S=$tmp/stage
mkdir -p "$S/bin" "$S/hooks" "$S/service/systemd" "$S/service/procd" "$S/etc" "$S/luci"
cp "$TOP/bin/mu300-tunnel" "$S/bin/"
cp "$TOP/hooks/link" "$S/hooks/link"
cp "$TOP/hooks/unlink" "$S/hooks/unlink"
cp "$TOP/service/systemd/mu300-tunnel.service" "$S/service/systemd/"
cp "$TOP/service/procd/mu300-tunnel" "$S/service/procd/"
cp "$TOP/etc/tunnel.conf.example" "$S/etc/"
cp "$TOP/luci/menu.json" "$TOP/luci/view.js" "$TOP/luci/rpcd" "$TOP/luci/acl.json" "$S/luci/"
cp "$TOP/install.sh" "$S/install.sh"
printf '%s\n' "$TAG" > "$S/release"
printf '%s\n' tunnel > "$S/name"
printf '%s\n' "$REQUIRES" > "$S/requires"
printf '%s\n' "mu300-tunnel $TAG" > "$S/components"

EPOCH=${SOURCE_DATE_EPOCH:-$(git -C "$TOP" log -1 --format=%ct 2>/dev/null || echo 0)}
[ -n "$EPOCH" ] || EPOCH=0

python3 - "$S" "$OUT/mu300-linux-tunnel.tar.gz" "$EPOCH" <<'PY'
import gzip, hashlib, io, os, re, sys, tarfile

src, out, mtime = sys.argv[1], sys.argv[2], int(sys.argv[3] or 0)
# mu300-update's MODULE_ENTRY: ./name, at most four levels, names of [A-Za-z0-9_+-][A-Za-z0-9._+-]*
SEG = r'[A-Za-z0-9_+-][A-Za-z0-9._+-]*'
ENTRY = re.compile(r'^\./(%s)(/%s){0,3}$' % (SEG, SEG))
EXEC = ('bin/', 'hooks/', 'install.sh', 'luci/rpcd')

files = []
for d, ds, fs in os.walk(src):
    ds.sort()
    for f in sorted(fs):
        files.append(os.path.relpath(os.path.join(d, f), src))
files.sort()

for rel in files:
    if not ENTRY.match('./' + rel):
        sys.exit('entry %r is not one mu300-extra accepts (four levels, plain names)' % rel)

with open(os.path.join(src, 'manifest'), 'w') as m:
    for rel in files:
        with open(os.path.join(src, rel), 'rb') as f:
            m.write('%s  ./%s\n' % (hashlib.sha256(f.read()).hexdigest(), rel))
files.append('manifest')

entries = set()
for rel in files:
    parts = rel.split('/')
    for i in range(1, len(parts)):
        entries.add(('/'.join(parts[:i]), True))
    entries.add((rel, False))

buf = io.BytesIO()
with tarfile.open(fileobj=buf, mode='w', format=tarfile.GNU_FORMAT) as t:
    for rel, isdir in sorted(entries):
        ti = tarfile.TarInfo('./' + rel)
        ti.uid = ti.gid = 0
        ti.uname = ti.gname = 'root'
        ti.mtime = mtime
        if isdir:
            ti.type, ti.mode = tarfile.DIRTYPE, 0o755
            t.addfile(ti)
        else:
            with open(os.path.join(src, rel), 'rb') as f:
                data = f.read()
            ti.size = len(data)
            ti.mode = 0o755 if rel.startswith(EXEC) or rel in EXEC else 0o644
            t.addfile(ti, io.BytesIO(data))

with open(out, 'wb') as f, gzip.GzipFile(filename='', mode='wb', fileobj=f, mtime=0, compresslevel=9) as g:
    g.write(buf.getvalue())
print('built %s' % out)
PY

cp "$OUT/mu300-linux-tunnel.tar.gz" "$OUT/tunnel.tar.gz"
( cd "$OUT" && sha256sum mu300-linux-tunnel.tar.gz tunnel.tar.gz > SHA256SUMS )
sz=$(wc -c < "$OUT/mu300-linux-tunnel.tar.gz")
printf 'extra\tversion\tbytes\tcomponents\tasset\n' > "$OUT/VERSIONS"
printf 'tunnel\t%s\t%s\tmu300-tunnel %s\tmu300-linux-tunnel.tar.gz\n' "$TAG" "$sz" "$TAG" >> "$OUT/VERSIONS"
echo "TAG=$TAG REQUIRES=$REQUIRES bytes=$sz"

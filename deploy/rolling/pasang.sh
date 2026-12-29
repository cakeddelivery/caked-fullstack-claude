#!/usr/bin/env bash
# One-time server setup for deploys without downtime, and the way back. From the project folder on the server:
#   sudo bash deploy/rolling/pasang.sh cek       checks only, changes nothing
#   sudo bash deploy/rolling/pasang.sh pasang    backs up and changes the Caddyfile app block and the deploy adapter
#   sudo bash deploy/rolling/pasang.sh kembali   puts both backups back (old deploy method)
# Only the `(app_proxy)` upstream and one global log option are edited; every other line of the server Caddyfile stays.
set -euo pipefail

MODE="${1:-cek}"
ROOT="${ROOT:-/home/ubuntu/cak-ed}"
ADAPTER="${ADAPTER:-/usr/local/bin/cak-ed-production-deploy}"
STATE="${STATE:-/home/ubuntu/cak-ed-deploy-backups/tanpa-jeda}"
SITE_URL="${SITE_URL:-https://app.caked.id/health/live}"
CADDYFILE="$ROOT/deploy/Caddyfile"

cd "$ROOT"
compose() { docker compose -f docker-compose.prod.yml --env-file .env.production "$@"; }
die() { echo "GAGAL: $*" >&2; exit 1; }
caddy_do() { compose exec -T caddy caddy "$1" --config /etc/caddy/Caddyfile; }
# Any answer below 500 means Caddy reaches the app (429 = rate limit, still reached).
site_ok() {
  local i code
  for i in 1 2 3 4 5; do
    code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' "$SITE_URL") || return 1
    [ "$code" -lt 500 ] || return 1
    sleep 1
  done
}

if [ "$MODE" = kembali ]; then
  [ -f "$STATE/Caddyfile" ] && [ -f "$STATE/adapter" ] || die "cadangan tidak ada di $STATE; tidak ada yang diubah."
  cat "$STATE/adapter" > "$ADAPTER"
  cat "$STATE/Caddyfile" > "$CADDYFILE"
  caddy_do validate >/dev/null 2>&1 || die "Caddyfile cadangan tidak valid. Caddy masih memakai konfigurasi lama."
  caddy_do reload >/dev/null 2>&1 || die "Caddy tidak bisa dimuat ulang."
  site_ok || die "situs tidak menjawab: $SITE_URL"
  echo "BERHASIL: kembali ke cara deploy lama."
  exit 0
fi
[ "$MODE" = cek ] || [ "$MODE" = pasang ] || die "pakai: cek | pasang | kembali"

[ -f docker-compose.rolling.yml ] && [ -f deploy/rolling/deploy.sh ] || die "berkas deploy tanpa jeda belum disalin."
compose exec -T app node -e "fetch('http://127.0.0.1:3000/health/route').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
  || die "aplikasi yang hidup belum punya /health/route (rilis kodenya dulu)."
free_mb=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
[ "$free_mb" -ge 600 ] || die "RAM tersisa ${free_mb} MB, butuh minimal 600 MB."
site_ok || die "situs tidak menjawab sebelum diubah: $SITE_URL"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git show origin/main:deploy/Caddyfile > "$work/Caddyfile.repo"
python3 - "$CADDYFILE" "$work/Caddyfile.repo" "$ADAPTER" "$work" <<'PY'
import re, sys

def fail(message):
    sys.exit('GAGAL: ' + message)

def block(text, start):
    """Offsets of the `{ ... }` block whose header begins at `start` (placeholders like {client_ip} are balanced)."""
    depth, i = 0, text.index('{\n', start)
    for j in range(i, len(text)):
        depth += {'{': 1, '}': -1}.get(text[j], 0)
        if depth == 0:
            return start, j + 1
    fail('kurung kurawal Caddyfile tidak seimbang')

def proxy(text):
    found = re.search(r'^\(app_proxy\) \{$', text, re.M)
    if not found:
        fail('blok (app_proxy) tidak ditemukan')
    a, b = block(text, found.start())
    inner = re.search(r'^\treverse_proxy app:3000[^\n]*\{$', text[a:b], re.M)
    if not inner:
        fail('reverse_proxy app:3000 tidak ditemukan di (app_proxy)')
    return block(text, a + inner.start())

server, repo, adapter = (open(p, encoding='utf-8').read() for p in sys.argv[1:4])
work = sys.argv[4]

if 'app-green:3000' not in server:
    a, b = proxy(server)
    c, d = proxy(repo)
    if 'app-green:3000' not in repo[c:d]:
        fail('Caddyfile di origin/main belum berisi app-green')
    server = server[:a] + repo[c:d] + server[b:]
    if 'log default' not in server:
        option = re.search(r'^\tlog default \{\n.*?^\t\}\n', repo, re.M | re.S)
        anchor = re.search(r'^\tacme_ca [^\n]*\n', server, re.M)
        if not option or not anchor:
            fail('opsi global Caddyfile tidak cocok')
        server = server[:anchor.end()] + option.group(0) + server[anchor.end():]

if 'deploy/rolling/deploy.sh' not in adapter:
    migrate = re.compile(r'^APP_IMAGE="\$image" \$\{compose\[@\]\} run --rm migrate\n', re.M)
    up = re.compile(r'^APP_IMAGE="\$image" \$\{compose\[@\]\} up -d --no-deps app caddy backup\n', re.M)
    if len(migrate.findall(adapter)) != 1 or len(up.findall(adapter)) != 1:
        fail('adapter tidak seperti yang diharapkan')
    adapter = migrate.sub('', adapter)
    adapter = up.sub(lambda _: '(cd "$root" && sh deploy/rolling/deploy.sh "$image")\n'
                     'APP_IMAGE="$image" ${compose[@]} up -d --no-deps --no-recreate caddy\n'
                     'APP_IMAGE="$image" ${compose[@]} up -d --no-deps backup\n', adapter)

open(work + '/Caddyfile', 'w', encoding='utf-8').write(server)
open(work + '/adapter', 'w', encoding='utf-8').write(adapter)
PY
bash -n "$work/adapter" || die "adapter baru tidak valid."

if [ "$MODE" = cek ]; then
  echo "--- perubahan Caddyfile ---"; diff "$CADDYFILE" "$work/Caddyfile" || true
  echo "--- perubahan adapter ---"; diff "$ADAPTER" "$work/adapter" || true
  echo "BERHASIL: siap dipasang. Belum ada yang diubah."
  exit 0
fi

mkdir -p "$STATE"
# Keep the first backup: running `pasang` again must not overwrite the old method with the new one.
grep -q 'app-green:3000' "$CADDYFILE" || cat "$CADDYFILE" > "$STATE/Caddyfile"
grep -q 'deploy/rolling/deploy.sh' "$ADAPTER" || cat "$ADAPTER" > "$STATE/adapter"

restore_caddy() { cat "$STATE/Caddyfile" > "$CADDYFILE"; caddy_do reload >/dev/null 2>&1 || true; }
# `cat >` keeps the inode, so the single-file mount inside the Caddy container sees the new content.
cat "$work/Caddyfile" > "$CADDYFILE"
caddy_do validate >/dev/null 2>&1 || { restore_caddy; die "Caddyfile baru tidak valid; sudah dikembalikan."; }
caddy_do reload >/dev/null 2>&1 || { restore_caddy; die "Caddy menolak konfigurasi baru; sudah dikembalikan."; }
sleep 3
site_ok || { restore_caddy; die "situs tidak menjawab sesudah diubah; Caddyfile sudah dikembalikan."; }
cat "$work/adapter" > "$ADAPTER"
echo "BERHASIL: deploy tanpa jeda terpasang. Cadangan di $STATE"

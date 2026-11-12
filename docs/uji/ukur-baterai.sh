#!/usr/bin/env bash
# Ukur konsumsi baterai satu sesi uji GPS lewat adb (HP tersambung USB debugging / adb wifi).
# Pemakaian: ./ukur-baterai.sh <kode-hp> <mode: A|B|C|D> <ulangan: 1..3> <paket> [menit=60]
# Contoh   : ./ukur-baterai.sh HP1-2GB C 1 com.android.chrome 60
# Paket    : com.android.chrome (tab Chrome) atau paket WebAPK PWA (cari: adb shell pm list packages | grep webapk)
set -euo pipefail
HP="${1:?kode hp}"; MODE="${2:?mode A|B|C|D}"; REP="${3:?ulangan}"; PKG="${4:?paket}"; MIN="${5:-60}"
OUT="hasil/${HP}_${MODE}_${REP}"; mkdir -p "$OUT"
pct() { adb shell dumpsys battery | awk '/level:/{print $2}'; }
echo "Pastikan: kecerahan layar tetap (mis. 40%), layar nyala terus, mode pesawat OFF, data seluler ON, tanpa charger, app lain ditutup."
read -rp "Tekan Enter saat HP sudah di layar ON BID dan mode ${MODE} siap dijalankan..."
adb shell dumpsys batterystats --enable full-wake-history >/dev/null
adb shell dumpsys batterystats --reset >/dev/null
adb shell dumpsys battery unplug >/dev/null 2>&1 || true   # abaikan jika tidak didukung
START_PCT=$(pct); START_TS=$(date +%s)
{ echo "waktu,level_persen,suhu_dC,voltase_mV"; } > "$OUT/sampel.csv"
END=$(( START_TS + MIN*60 ))
while [ "$(date +%s)" -lt "$END" ]; do
  B=$(adb shell dumpsys battery)
  echo "$(date +%H:%M:%S),$(echo "$B" | awk '/level:/{print $2}'),$(echo "$B" | awk '/temperature:/{print $2}'),$(echo "$B" | awk '/voltage:/{print $2}')" >> "$OUT/sampel.csv"
  sleep 60
done
END_PCT=$(pct)
adb shell dumpsys battery reset >/dev/null 2>&1 || true
adb shell dumpsys batterystats > "$OUT/batterystats.txt"
adb shell dumpsys location > "$OUT/location.txt"
adb shell getprop > "$OUT/spesifikasi_hp.txt"
adb shell cat /proc/meminfo | head -1 >> "$OUT/spesifikasi_hp.txt"
UID_APP=$(adb shell dumpsys package "$PKG" | awk -F'[= ]' '/userId=/{print $0; exit}' | grep -o '[0-9]\{5\}' | head -1 || true)
echo "hp=$HP mode=$MODE ulangan=$REP paket=$PKG uid=${UID_APP:-?} menit=$MIN level_awal=$START_PCT level_akhir=$END_PCT turun=$((START_PCT-END_PCT))" | tee "$OUT/ringkasan.txt"
grep -n "Estimated power use" -A 30 "$OUT/batterystats.txt" | grep -E "Capacity|Computed drain|Uid u0a${UID_APP#10}|Screen|GPS|Cell|Wifi" >> "$OUT/ringkasan.txt" || true
echo "Selesai. Berkas ada di $OUT/"

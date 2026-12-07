#!/usr/bin/env python3
"""Hitung jarak jalan titik nol -> titik tengah desa lewat OSRM (/table, 99 tujuan per panggilan). Baca-saja, tanpa DB."""
import csv, json, sys, time, urllib.request
ORIGIN = (float(sys.argv[1]), float(sys.argv[2]))  # lat, lng
BASE = sys.argv[3] if len(sys.argv) > 3 else 'https://router.project-osrm.org'
rows = list(csv.DictReader(open('scripts/ongkir-osrm/titik.csv')))
out = csv.writer(open('hasil-jarak-jalan.csv', 'w', newline=''))
out.writerow(['region', 'tarif_sekarang', 'jarak_jalan_km', 'durasi_menit', 'geser_titik_m'])
fail = 0
for i in range(0, len(rows), 99):
    chunk = rows[i:i + 99]
    coords = [f'{ORIGIN[1]},{ORIGIN[0]}'] + [f"{r['lng']},{r['lat']}" for r in chunk]
    url = f"{BASE}/table/v1/driving/{';'.join(coords)}?sources=0&annotations=distance,duration"
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'ongkir-kalibrasi/1.0'})
            j = json.load(urllib.request.urlopen(req, timeout=60)); assert j['code'] == 'Ok'; break
        except Exception as e:
            print('ulang', i, e, file=sys.stderr); time.sleep(5 * (attempt + 1)); j = None
    for k, r in enumerate(chunk):
        if j is None or j['distances'][0][k + 1] is None:
            fail += 1; out.writerow([r['region'], r['tarif_sekarang'], '', '', '']); continue
        out.writerow([r['region'], r['tarif_sekarang'], round(j['distances'][0][k + 1] / 1000, 2), round(j['durations'][0][k + 1] / 60, 1), round(j['destinations'][k + 1]['distance'])])
    print('selesai', min(i + 99, len(rows)), '/', len(rows), flush=True); time.sleep(2)
print('gagal', fail)
sys.exit(1 if fail > len(rows) * 0.1 else 0)

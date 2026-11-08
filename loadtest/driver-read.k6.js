// Uji beban baca-saja untuk portal driver (aman dijalankan di STAGING; jangan di produksi saat jam ramai).
// Memakai token sesi driver uji, tanpa membuat order atau mengubah saldo.
//
//   k6 run -e BASE_URL=https://staging-driver.caked.id -e TOKENS=tok1,tok2,tok3 loadtest/driver-read.k6.js
//
// Cara mendapat token: login sebagai beberapa driver uji di staging, salin token sesi (Authorization: Bearer ...) dari DevTools.
// Skenario: 100 driver membuka Beranda, Dompet, Daftar Order secara berulang (sekitar 20 permintaan/detik), lalu lonjakan 3x.
// Ambang lulus: 95% permintaan di bawah 800 ms dan galat di bawah 1%.
import http from 'k6/http';
import { check, sleep } from 'k6';

const tokens = (__ENV.TOKENS || '').split(',').filter(Boolean);
const base = __ENV.BASE_URL || 'http://localhost:3000';

export const options = {
  scenarios: {
    steady: { executor: 'constant-vus', vus: 100, duration: '3m', exec: 'browse' },
    spike: { executor: 'ramping-vus', startTime: '3m', stages: [{ duration: '30s', target: 300 }, { duration: '1m', target: 300 }, { duration: '30s', target: 0 }], exec: 'browse' },
  },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<800'] },
};

export function browse() {
  if (!tokens.length) throw new Error('Isi TOKENS dengan token sesi driver uji, dipisah koma.');
  const headers = { authorization: 'Bearer ' + tokens[(__VU - 1) % tokens.length] };
  for (const path of ['/api/v1/driver/home', '/api/v1/driver/wallet', '/api/v1/driver/orders', '/api/v1/driver/wallet/ledger']) {
    const response = http.get(base + path, { headers, tags: { name: path } });
    check(response, { 'status 200': (r) => r.status === 200 });
    sleep(1 + Math.random() * 2);
  }
}

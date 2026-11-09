// Uji beban baca-saja untuk portal driver (aman dijalankan di STAGING; jangan di produksi saat jam ramai).
// Memakai token sesi driver uji, tanpa membuat order atau mengubah saldo.
//
//   k6 run -e BASE_URL=https://staging-driver.caked.id -e LOGINS='username1:Sandi1,username2:Sandi2' loadtest/driver-read.k6.js
//
// Jalankan langsung ke aplikasi staging (tanpa Cloudflare) dari VPS:
//   docker run --rm -i --network host -v "$PWD/loadtest:/t" grafana/k6 run -e BASE_URL=http://172.18.0.1:3101 -e HOST=staging-driver.caked.id -e LOGINS='u1:Sandi1,u2:Sandi2' /t/driver-read.k6.js
//
// LOGINS = beberapa akun driver uji di staging (username:kata sandi), skrip login sendiri sekali di awal (batas login 10 per menit, jadi pakai maksimal 8 akun).
// Alternatif: -e TOKENS=tok1,tok2 (token sesi dari DevTools, Authorization: Bearer ...).
// Skenario: 100 driver membuka Beranda, Dompet, Daftar Order secara berulang (sekitar 20 permintaan/detik), lalu lonjakan 3x.
// Ambang lulus: 95% permintaan di bawah 800 ms dan galat di bawah 1%.
import http from 'k6/http';
import { check, sleep } from 'k6';

const tokens = (__ENV.TOKENS || '').split(',').filter(Boolean);
const base = __ENV.BASE_URL || 'http://localhost:3000';
const hostHeader = __ENV.HOST ? { host: __ENV.HOST } : {};

// Login sekali di awal; hasilnya dibagikan ke semua pengguna virtual.
export function setup() {
  const logins = (__ENV.LOGINS || '').split(',').filter(Boolean);
  const issued = [];
  for (const entry of logins) {
    const cut = entry.indexOf(':');
    const response = http.post(base + '/api/v1/auth/password/login', JSON.stringify({ identifier: entry.slice(0, cut), password: entry.slice(cut + 1), device: { name: 'k6', platform: 'loadtest' } }), { headers: { 'content-type': 'application/json', ...hostHeader } });
    if (response.status === 200) issued.push(response.json('data.session.access_token'));
    else console.warn('Login gagal untuk ' + entry.slice(0, cut) + ' (status ' + response.status + ')');
    sleep(7);
  }
  return { tokens: [...tokens, ...issued] };
}

export const options = {
  scenarios: {
    steady: { executor: 'constant-vus', vus: 100, duration: '3m', exec: 'browse' },
    spike: { executor: 'ramping-vus', startTime: '3m', stages: [{ duration: '30s', target: 300 }, { duration: '1m', target: 300 }, { duration: '30s', target: 0 }], exec: 'browse' },
  },
  // Ambang utama + rincian per tahap (steady = 100 driver, spike = sampai 300) dan per endpoint; ambang 'max>=0' hanya agar rinciannya tampil di ringkasan.
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800'],
    'http_req_duration{scenario:steady}': ['p(95)<800'],
    'http_req_duration{scenario:spike}': ['p(95)<800'],
    'http_req_duration{name:/api/v1/driver/home}': ['max>=0'],
    'http_req_duration{name:/api/v1/driver/wallet}': ['max>=0'],
    'http_req_duration{name:/api/v1/driver/orders}': ['max>=0'],
    'http_req_duration{name:/api/v1/driver/wallet/ledger}': ['max>=0'],
  },
};

export function browse(data) {
  const tokens = data.tokens;
  if (!tokens.length) throw new Error('Isi LOGINS (username:sandi,...) atau TOKENS dengan akun driver uji.');
  const headers = { ...hostHeader, authorization: 'Bearer ' + tokens[(__VU - 1) % tokens.length] };
  for (const path of ['/api/v1/driver/home', '/api/v1/driver/wallet', '/api/v1/driver/orders', '/api/v1/driver/wallet/ledger']) {
    const response = http.get(base + path, { headers, tags: { name: path } });
    check(response, { 'status 200': (r) => r.status === 200 });
    sleep(1 + Math.random() * 2);
  }
}

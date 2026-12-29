// Sends requests non-stop to the given addresses while a deploy runs, and counts every failure.
// Usage: node deploy/rolling/uji-tanpa-jeda.mjs <seconds> <url> [url...]     (HOSTS=a,b sends each Host header in turn)
// A failure is a network error or a 5xx answer. POST is used for URLs written as "POST:<url>".
import http from 'node:http';
import https from 'node:https';

const [seconds, ...targets] = process.argv.slice(2);
if (!Number(seconds) || !targets.length) { console.error('usage: uji-tanpa-jeda.mjs <seconds> <url> [url...]'); process.exit(2); }
const hosts = (process.env.HOSTS ?? '').split(',').filter(Boolean);
const failures = [];
let total = 0;
let slowest = 0;
const end = Date.now() + Number(seconds) * 1000;

function once(target, host) {
  const post = target.startsWith('POST:');
  const url = new URL(post ? target.slice(5) : target);
  return new Promise((resolve) => {
    const body = post ? JSON.stringify({ identifier: 'uji-tanpa-jeda', password: 'x', device: { name: 'uji', platform: 'uji' } }) : null;
    // agent: false = a new connection per request, so nothing hides behind a connection opened before the switch.
    const request = (url.protocol === 'https:' ? https : http).request(url, { method: post ? 'POST' : 'GET', agent: false, timeout: 15_000, headers: { ...(host ? { host } : {}), ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}) } }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode >= 500 ? 'HTTP ' + response.statusCode : null));
      response.on('error', (error) => resolve(error.message));
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', (error) => resolve(error.message));
    request.end(body);
  });
}

await Promise.all(targets.map(async (target) => {
  let turn = 0;
  while (Date.now() < end) {
    const host = hosts.length ? hosts[turn % hosts.length] : null;
    turn += 1;
    const started = Date.now();
    const failure = await once(target, host);
    slowest = Math.max(slowest, Date.now() - started);
    total += 1;
    if (failure) failures.push(new Date().toISOString() + ' ' + target + ' ' + failure);
    // Login attempts are limited per address (10 a minute); a 429 is an answer, not a failure.
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}));
console.log(`${total} requests, ${failures.length} failed, slowest ${slowest} ms`);
for (const line of failures.slice(0, 20)) console.log(line);
process.exit(failures.length ? 1 : 0);

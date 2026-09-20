import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const envFile = '.env.auth-local';
const name = 'cak-ed-auth-local';
if (existsSync(envFile)) {
  console.info('Local config already exists; not overwriting. Use npm run start:local.');
  process.exit(0);
}
let exists = false;
try {
  execFileSync('docker', ['container', 'inspect', name], { stdio: 'ignore' });
  exists = true;
} catch { /* A missing container is expected on first setup. */ }
if (exists) throw new Error('Container name already exists. Refusing to overwrite configuration.');
const password = randomBytes(24).toString('hex');
const secret = randomBytes(32).toString('hex');
execFileSync('docker', ['run', '-d', '--name', name, '--label', 'app=cak-ed-auth', '-p', '127.0.0.1::5432', '-e', 'POSTGRES_USER=cak_ed', '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=cak_ed_auth', 'postgres:16-alpine'], { stdio: 'pipe' });
for (let attempt = 0; attempt < 60; attempt++) {
  try {
    execFileSync('docker', ['exec', name, 'pg_isready', '-U', 'cak_ed', '-d', 'cak_ed_auth'], { stdio: 'ignore' });
    break;
  } catch {
    if (attempt === 59) throw new Error('PostgreSQL not ready. Container preserved for inspection.');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
const port = execFileSync('docker', ['port', name, '5432/tcp'], { encoding: 'utf8' }).trim().split(':').at(-1);
execFileSync('docker', ['exec', name, 'createdb', '-U', 'cak_ed', 'cak_ed_auth_test']);
const url = `postgresql://cak_ed:${password}@127.0.0.1:${port}`;
writeFileSync(envFile, `NODE_ENV=development\nHOST=127.0.0.1\nPORT=3000\nDATABASE_URL=${url}/cak_ed_auth\nTEST_DATABASE_URL=${url}/cak_ed_auth_test\nALLOWED_ORIGIN=http://localhost:3000\nTOKEN_SECRET=${secret}\n`, { flag: 'wx', mode: 0o600 });
console.info('Dedicated PostgreSQL 16 databases created. Local secrets saved to ignored .env.auth-local; not printed.');

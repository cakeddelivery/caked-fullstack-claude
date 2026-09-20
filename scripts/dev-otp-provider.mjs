// Local-only OTP sink for manual testing. It prints codes to this terminal so a
// developer can complete a WhatsApp login without a real provider. Never deploy
// this: production requires an approved provider over HTTPS.
import { createServer } from 'node:http';

if (process.env.NODE_ENV === 'production') throw new Error('The development OTP sink must never run in production.');

const port = Number(process.env.DEV_OTP_PORT ?? 3010);
const expected = process.env.OTP_PROVIDER_TOKEN ?? 'local-dev-only';

const server = createServer(async (request, response) => {
  if (request.method !== 'POST') {
    response.writeHead(405).end();
    return;
  }
  if (request.headers.authorization !== `Bearer ${expected}`) {
    response.writeHead(401).end();
    return;
  }
  let body = '';
  for await (const chunk of request) body += String(chunk);
  try {
    const { to, code } = JSON.parse(body);
    console.info(`\n  OTP untuk ${to}: ${code}   (${new Date().toLocaleTimeString('id-ID')})\n`);
    response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  } catch {
    response.writeHead(400).end();
  }
});

server.listen(port, '127.0.0.1', () => {
  console.info(`Development OTP sink listening on http://127.0.0.1:${port}. Codes are printed here only.`);
});

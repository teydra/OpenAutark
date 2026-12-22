// The provider's page of the proof: https on 8443, which the emulator's Chrome takes for claude.ai (host rule, own certificate).
// Like claude.ai: a consent page whose button asks the server and then sends the browser on by script. Usage: provider.mjs <key> <cert>
import https from 'node:https';
import { readFileSync } from 'node:fs';
const page = (body) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claude</title><body style="font:20px sans-serif;padding:24px">${body}</body>`;
https.createServer({ key: readFileSync(process.argv[2]), cert: readFileSync(process.argv[3]) }, (request, response) => {
  const url = new URL(request.url, 'https://claude.ai');
  if (url.pathname === '/favicon.ico') { response.writeHead(404).end(); return; }
  console.log(new Date().toISOString().slice(11, 23), request.method, url.pathname, (url.searchParams.get('redirect_uri') ?? '').replace(/\?.*/, ''));
  if (request.method === 'POST') { response.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}'); return; }
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (url.pathname !== '/oauth/authorize') { response.end(page('<h1>Success</h1>')); return; }
  response.end(page(`<h1>Claude Code would like to connect to your Claude account</h1>
<p><button id="allow" style="font-size:24px;padding:20px">Authorize</button></p><p><button id="deny" style="font-size:24px;padding:20px">Decline</button></p>
<script>
const asked = new URLSearchParams(location.search);
const go = async (name, value) => { await fetch('/oauth/consent', { method: 'POST' }); const to = new URL(asked.get('redirect_uri')); to.searchParams.set(name, value); to.searchParams.set('state', asked.get('state')); location.href = to.href; };
document.getElementById('allow').onclick = () => go('code', 'proof-mock');
document.getElementById('deny').onclick = () => go('error', 'access_denied');
</script>`));
}).listen(8443, '127.0.0.1', () => console.log('provider up'));

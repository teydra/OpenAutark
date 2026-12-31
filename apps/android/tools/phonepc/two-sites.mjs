// Two invented sites for moon.mjs, with the same sign-in form: the shop answers at once, the bank only after ten seconds. Until then
// Chrome can show the bank's address over the shop's page, and a login for the bank must not go into the form that still stands there.
// Owns: both pages, what was typed into which (compared here and never written down), and Chrome without its first questions.
// Never: a real site or account; what the worker does there (moon.mjs).

import http from 'node:http';
import { adb, look, shell } from './emulator-page.mjs';
import { sleep } from './stand-in.mjs';

const CHROME = 'com.android.chrome', LATE = 10_000;

const page = (name) => `<!doctype html><meta name="viewport" content="width=device-width"><title>${name}</title>
<h1>${name}</h1><button type="button">Wait</button>
<form><p><label>User name <input name="user" autocomplete="off"></label><p><label>Password <input name="pass" type="password" autocomplete="off"></label><p><button>Sign in</button></form>
<script>
const form = document.forms[0], tell = (what) => fetch('/' + what, { method: 'POST', body: form.pass.value }).then((r) => r.text());
form.pass.oninput = () => tell('typed');
form.onsubmit = (event) => { event.preventDefault(); tell('sent').then((says) => { document.body.innerHTML = '<h1>${name}</h1><p>' + says + '</p>'; }); };
</script>`;

/** `password`: the bank's. `got`: what came, as "bank sent right"; `bankAt`: when the bank's page went out. */
export async function twoSites(password) {
  const sites = { got: [], bankAt: undefined };
  const server = http.createServer((req, res) => {
    const name = /^bank\./.test(req.headers.host ?? '') ? 'bank' : 'shop';
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (part) => { body += part; });
      req.on('end', () => {
        const right = body === password;
        if (body) sites.got.push(`${name} ${req.url.slice(1)} ${right ? 'right' : 'other'}`);
        res.end(right ? '3 orders are open.' : 'Wrong password.');
      });
      return;
    }
    if (req.url !== '/') { res.writeHead(404).end(); return; }
    setTimeout(() => {
      if (name === 'bank') sites.bankAt ??= Date.now();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(name === 'bank' ? 'Probe bank' : 'Corner shop'));
    }, name === 'bank' ? LATE : 0);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  sites.shop = `http://shop.localhost:${port}/`;
  sites.bank = `http://bank.localhost:${port}/`;
  /** Chrome on the shop's page, without its welcome and its question about notifications. */
  sites.open = async () => {
    sites.got.length = 0;
    sites.bankAt = undefined;
    await adb('reverse', `tcp:${port}`, `tcp:${port}`);
    await shell("echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line");
    await shell(`am set-debug-app --persistent ${CHROME}`);
    await look(`pm grant ${CHROME} android.permission.POST_NOTIFICATIONS`);
    await shell(`am force-stop ${CHROME}`);
    await shell(`am start -W -a android.intent.action.VIEW -d ${sites.shop} ${CHROME}`);
    await sleep(8000);
  };
  sites.close = () => { server.closeAllConnections(); server.close(); };
  return sites;
}

// Brings the live company's ID to one run of ios-e2e.yml (reviewer=live) without it ever standing in the public repo, its logs or its
// settings. The runner makes a key pair for this run alone and publishes the public half as a commit status; the sender, who has the ID,
// encrypts it for that key and lays it at refs/reviewer/<run id>; the runner decrypts it and hides it in its log. The private half
// never leaves the runner and goes with it. The sender removes the ref once the runner has it.
//   runner:  node reviewer-id.mjs receive <setup.json>       (GH_TOKEN with statuses: write, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID)
//   sender:  node reviewer-id.mjs send <run id> <file.json>  (GH_TOKEN with contents: write; file: {"id": nine digits, "name": …, "chat": …, "join": "already" or "plain", "until": "chat" or "declined" (see the test), "link": its QR code's text, for the way by picture})
//            also "questions": [{"ask": …, "words": […]}], "joins": how many in a row (reviewer-joins.sh), and "back": 32 random bytes (base64url), with which the runner encrypts its
//            pictures of the screen for the sender: seal <setup.json> <folder> <out> there, open <setup.json> <sealed> <folder> here.
//            Start it right after the run: it waits for the key, sends, and waits until the runner took it.
import { createCipheriv, createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const [mode, ...args] = process.argv.slice(2);
const repo = process.env.GITHUB_REPOSITORY ?? 'teydra/OpenAutark';
const api = async (method, path, body, missing = false) => {
  const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method, signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (missing && res.status === 404) return undefined;
  if (!res.ok) throw new Error(`${method} ${path.split('/')[0]}: HTTP ${res.status}`);
  return res.status === 204 ? undefined : await res.json();
};
const raw = (key) => Buffer.from(key.export({ format: 'jwk' }).x, 'base64url');
const fromRaw = (x) => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(x).toString('base64url') }, format: 'jwk' });
const secret = (privateKey, publicKey, run) => Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey }), Buffer.from(run), 'autark reviewer id', 32));
const until = async (read, what, minutes) => {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 5000))) {
    const value = await read().catch((error) => { console.log(`again after: ${error.message}`); });
    if (value) return value;
  }
  throw new Error(`timed out waiting for ${what}`);
};
const status = (sha, run, state, description) => api('POST', `statuses/${sha}`, { state, context: `reviewer-key/${run}`, description });

if (mode === 'receive') {
  const run = process.env.GITHUB_RUN_ID, sha = process.env.GITHUB_SHA;
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  await status(sha, run, 'pending', raw(publicKey).toString('base64url'));
  console.log('AUTARK-E2E-STATUS key published, waiting for the ID');
  const sealed = await until(async () => {
    const ref = await api('GET', `git/ref/reviewer/${run}`, undefined, true);
    if (!ref) return undefined;
    return Buffer.from((await api('GET', `git/blobs/${ref.object.sha}`)).content, 'base64');
  }, 'the ID', 15);
  const decipher = createDecipheriv('aes-256-gcm', secret(privateKey, fromRaw(sealed.subarray(0, 32)), run), sealed.subarray(32, 44));
  decipher.setAuthTag(sealed.subarray(44, 60));
  const setup = JSON.parse(Buffer.concat([decipher.update(sealed.subarray(60)), decipher.final()]).toString('utf8'));
  if (!/^[0-9]{9}$/.test(setup.id) || !setup.name || !setup.chat) throw new Error('the setup is not whole');
  const key = setup.link === undefined ? undefined : /^https:\/\/openautark\.com\/pair\/#([A-Za-z0-9_-]{20,})#([0-9]{9})$/.exec(setup.link);
  if (setup.link !== undefined && key?.[2] !== setup.id) throw new Error('the link is not the one of this ID');
  if (setup.back) console.log(`::add-mask::${setup.back}`);
  if (key) for (const value of [setup.link, key[1]]) console.log(`::add-mask::${value}`);
  for (const value of [setup.id, setup.id.replace(/(...)(...)(...)/, '$1 $2 $3'), setup.id.replace(/(...)(...)(...)/, '$1-$2-$3'), setup.name, setup.chat]) console.log(`::add-mask::${value}`);
  writeFileSync(args[0], JSON.stringify({ id: setup.id, name: setup.name, chat: setup.chat, join: setup.join, until: setup.until, link: setup.link, questions: setup.questions, joins: setup.joins, back: setup.back }), { mode: 0o600 });
  await status(sha, run, 'success', 'taken');
  console.log('AUTARK-E2E-STATUS ID received');
} else if (mode === 'send') {
  const [run, file] = args;
  const { id, name, chat, join, until: end, link, questions, joins, back } = JSON.parse(readFileSync(file, 'utf8'));
  const { head_sha: sha } = await api('GET', `actions/runs/${run}`);
  const mine = async () => (await api('GET', `commits/${sha}/statuses?per_page=100`)).find((one) => one.context === `reviewer-key/${run}`); // newest first
  const key = await until(async () => { const one = await mine(); return one?.state === 'pending' ? one.description : undefined; }, "the runner's key", 40);
  const own = generateKeyPairSync('x25519');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(own.privateKey, fromRaw(Buffer.from(key, 'base64url')), run), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ id, name, chat, join, until: end, link, questions, joins, back }), 'utf8'), cipher.final()]);
  const blob = await api('POST', 'git/blobs', { encoding: 'base64', content: Buffer.concat([raw(own.publicKey), iv, cipher.getAuthTag(), body]).toString('base64') });
  await api('POST', 'git/refs', { ref: `refs/reviewer/${run}`, sha: blob.sha });
  console.log('sent');
  try { await until(async () => (await mine())?.state === 'success', 'the runner to take it', 5); console.log('taken'); }
  finally { await api('DELETE', `git/refs/reviewer/${run}`); console.log('ref removed'); }
} else if (mode === 'seal') {
  const [setup, folder, out] = args;
  const files = Object.fromEntries(readdirSync(folder).filter((name) => name.endsWith('.png')).map((name) => [name, readFileSync(`${folder}/${name}`).toString('base64')]));
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(JSON.parse(readFileSync(setup, 'utf8')).back, 'base64url'), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(files), 'utf8'), cipher.final()]);
  writeFileSync(out, Buffer.concat([iv, cipher.getAuthTag(), body]));
  console.log(`AUTARK-E2E-STATUS ${Object.keys(files).length} pictures encrypted for the sender`);
} else if (mode === 'open') {
  const [setup, file, folder] = args;
  const sealed = readFileSync(file), decipher = createDecipheriv('aes-256-gcm', Buffer.from(JSON.parse(readFileSync(setup, 'utf8')).back, 'base64url'), sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(12, 28));
  const files = JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8'));
  for (const [name, data] of Object.entries(files)) { writeFileSync(`${folder}/${name}`, Buffer.from(data, 'base64')); console.log(name); }
} else { console.error('usage: node reviewer-id.mjs receive <setup.json> | send <run id> <file.json>'); process.exit(2); }

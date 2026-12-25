// The program `codex` as far as an account needs it, for ../live-runtime.mjs: it says its version, signs in at once with the invented
// login (its first argument, a file) and tells about that account. It knows no model and works on nothing.
// Owns: these answers. Never: the real program, a real login, the network.

import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const [login, ...asked] = process.argv.slice(2);
if (asked.includes('--version')) console.log('codex-cli 0.180.0');
else if (asked.includes('app-server')) {
  const answers = {
    initialize: { userAgent: 'stand-in/0.180.0' },
    'account/read': { account: { type: 'chatgpt', email: 'nobody@example.com', planType: 'plus' }, requiresOpenaiAuth: true },
    'account/rateLimits/read': { rateLimits: { primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: Math.round(Date.now() / 1000) + 18_000 }, secondary: null } },
    'model/list': { data: [], nextCursor: null },
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method } = JSON.parse(line);
    if (id !== undefined && method) console.log(JSON.stringify(answers[method] ? { id, result: answers[method] } : { id, error: { code: -32601, message: `the stand-in has no ${method}` } }));
  }
} else if (asked[0] === 'login' && asked[1] === 'status') console.log('Logged in using ChatGPT');
else if (asked[0] === 'login') {
  const home = process.env.CODEX_HOME;
  if (!home) { console.error('no CODEX_HOME: this stand-in signs in nowhere else'); process.exit(1); }
  mkdirSync(home, { recursive: true });
  copyFileSync(login, path.join(home, 'auth.json'));
  console.log('Successfully logged in');
} else { console.error(`the stand-in has no ${asked.join(' ')}`); process.exit(1); }

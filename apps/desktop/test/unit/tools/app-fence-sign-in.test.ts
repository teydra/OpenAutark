// 03.12.2026 (Chat-App-Fence und laufende Sprachzeile): two gaps in the chat output's sign-in masking, both synthetic.
//  - a closed ```app fence used to exempt every address in it, so an explicit sign-in credential passed there: now the app's own
//    addresses run as written (a script's `key=`, a control address, an ordinary query) while a sign-in route's token, a hash route's
//    token, a password in the address, a token/password/otp parameter and an OAuth callback are hidden also inside the fence.
//  - the call voice's streaming row stored an address before enough of it had arrived to classify: an address still being written
//    at the end of the text is held back until something follows it or the line is final; prose and finished addresses pass.
// Owns: these assertions. Never: a real address, a real key, a real journal or browser – invented example.invalid values only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { VoiceRow } from '../../../src/runtime/calls/voice-row.ts';
import { agentBody, withoutOpenLink } from '../../../src/runtime/chat/publish-message.ts';
import { maskAppLinksInText, maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const VALUE = 'Qm4xT8vLk2ZrN7wBc5Hd'; // invented, 20 characters, no key shape
const SHORT = 'ab12'; // an explicit magic-link token however short
const fenced = (code: string) => `\`\`\`app title="Probe"\n${code}\n\`\`\``;

test('app code: the app\'s own addresses run as written (synthetic text-capture fixture, control and script addresses)', () => {
  const kept = [
    `<script src="https://maps.example.invalid/js?key=${VALUE}"></script>`,
    `<script src="https://maps.example.invalid/js?apiKey=${VALUE}&callback=init"></script>`,
    `<script src="https://maps.example.invalid/js?api_key=${VALUE}"></script>`,
    'fetch("https://app.example.invalid/api/run?lang=de&page=2")',
    'fetch("https://app.example.invalid/api/run?code=de")',
    '<a href="https://app.example.invalid/docs#faq">x</a>',
    '<a href="https://app.example.invalid/#/login/help">x</a>',
    '<a href="https://app.example.invalid/#/magic-link">x</a>',
  ];
  for (const code of kept) assert.equal(maskAppLinksInText(code), code, code);
});

test('app code: an explicit sign-in credential is hidden inside the fence, the rest of the address stays', () => {
  const cases: Array<[string, string]> = [
    [`https://app.example.invalid/magic-link/${SHORT}`, 'https://app.example.invalid/magic-link/hidden'],
    [`https://app.example.invalid/magic-link#${VALUE}`, 'https://app.example.invalid/magic-link#hidden'],
    [`https://app.example.invalid/#/magic-link/${VALUE}?lang=de`, 'https://app.example.invalid/#/magic-link/hidden?lang=de'],
    [`https://app.example.invalid/verify/${VALUE}`, 'https://app.example.invalid/verify/hidden'],
    [`https://user:${VALUE}@app.example.invalid/x`, 'https://hidden@app.example.invalid/x'],
    [`https://app.example.invalid/run?token=${VALUE}&lang=de`, 'https://app.example.invalid/run?token=hidden&lang=de'],
    [`https://app.example.invalid/run?access_token=${VALUE}`, 'https://app.example.invalid/run?access_token=hidden'],
    [`https://app.example.invalid/run?password=${VALUE}`, 'https://app.example.invalid/run?password=hidden'],
    [`https://app.example.invalid/run#access_token=${VALUE}&lang=de`, 'https://app.example.invalid/run#access_token=hidden&lang=de'],
    [`https://app.example.invalid/cb?code=${VALUE}&state=${SHORT}`, 'https://app.example.invalid/cb?code=hidden&state=hidden'],
    [`https://app.example.invalid/login?key=${VALUE}`, 'https://app.example.invalid/login?key=hidden'],
    [`https://app.example.invalid/run?private_key=${VALUE}`, 'https://app.example.invalid/run?private_key=hidden'],
    [`https://app.example.invalid/run?accessKey=${VALUE}`, 'https://app.example.invalid/run?accessKey=hidden'],
  ];
  for (const [raw, masked] of cases) {
    const out = maskAppLinksInText(`<a href="${raw}">x</a>`);
    assert.equal(out, `<a href="${masked}">x</a>`, raw);
    assert.ok(!out.includes(VALUE) && !out.includes(`/${SHORT}`), `no part of the value stays in ${raw}`);
    assert.equal(maskAppLinksInText(out), out, 'idempotent');
    assert.equal(maskLinksInText(raw), masked, 'the outside rule hides at least as much');
  }
});

test('chat line: a closed app fence keeps its own key and hides a sign-in credential in the same fence; the words around are masked', () => {
  const map = `<script src="https://maps.example.invalid/js?key=${VALUE}"></script>`;
  const link = `<a href="https://app.example.invalid/magic-link/${VALUE}">in</a>`;
  const body = `Open https://app.example.invalid/magic-link/${VALUE}\n${fenced(`${map}\n${link}`)}\nand https://app.example.invalid/run?token=${VALUE}`;
  assert.equal(agentBody(body), [
    'Open https://app.example.invalid/magic-link/hidden',
    fenced(`${map}\n<a href="https://app.example.invalid/magic-link/hidden">in</a>`),
    'and https://app.example.invalid/run?token=hidden',
  ].join('\n'));
  const bare = '```app\n```\nx';
  assert.equal(agentBody(`https://app.example.invalid/\n${bare}`), `https://app.example.invalid/\n${bare}`, 'an empty fence stays as it is');
});

test('chat sink: a sent line, its edit, with the app fence masking only the explicit credential', () => {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mara' }));
  const chat = h.chats.create({ title: 'Probe', agentIds: ['ag_tom'], createdBy: 'human' });
  const map = `<script src="https://maps.example.invalid/js?key=${VALUE}"></script>`;
  const body = fenced(`${map}\n<a href="https://app.example.invalid/#/magic-link/${VALUE}">in</a>`);
  const sent = h.chats.send({ conversationId: chat.id, body, authorId: 'ag_tom', authorKind: 'agent' });
  assert.equal(sent.body, fenced(`${map}\n<a href="https://app.example.invalid/#/magic-link/hidden">in</a>`));
  // a person's own line stays as written (the rule covers an agent's words only)
  const person = h.chats.send({ conversationId: chat.id, body, authorId: 'human', authorKind: 'human' });
  assert.equal(person.body, body);
  assert.ok(!sent.body.includes(`magic-link/${VALUE.slice(0, 6)}`));
});

test('withoutOpenLink: only an address that runs to the end of the text is held back', () => {
  assert.equal(withoutOpenLink('I sent https://app.example.invalid/magic-link/Qm4x'), 'I sent ');
  assert.equal(withoutOpenLink('I sent https://app.example.invalid/magic-link/Qm4xT8vLk2ZrN7wBc5Hd.'), 'I sent ', 'the end mark may belong to the address');
  assert.equal(withoutOpenLink('see wss://app.example.invalid'), 'see ');
  assert.equal(withoutOpenLink('I sent https://app.example.invalid/x and'), 'I sent https://app.example.invalid/x and');
  assert.equal(withoutOpenLink('I sent https://app.example.invalid/x '), 'I sent https://app.example.invalid/x ');
  assert.equal(withoutOpenLink('Normal prose. Second sentence here.'), 'Normal prose. Second sentence here.');
  assert.equal(withoutOpenLink('A line about http and https: both fine.'), 'A line about http and https: both fine.');
  assert.equal(withoutOpenLink(''), '');
});

test('voice row: no part of an address that is still arriving is stored; prose streams as before; the final line is masked', () => {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mara' }));
  const chat = h.chats.create({ title: 'Probe', agentIds: ['ag_tom'], createdBy: 'human' });
  const services = h.services as RuntimeServices;
  services.secrets = { redact: (text: string) => text } as unknown as RuntimeServices['secrets'];
  const row = new VoiceRow(() => services, { conversationId: chat.id, agentId: 'ag_tom', callId: 'call_1', name: 'Tom' });
  const link = `https://app.example.invalid/verify/${VALUE}`;
  const stored = () => JSON.stringify(h.chats.messages(chat.id));
  // prose first: stored at once, nothing deferred
  row.write('Here is the way in.');
  assert.equal(row.message!.body, 'Here is the way in.');
  // the address arrives piece by piece (a stream cuts anywhere): none of it reaches the stored row
  for (let at = 'https://'.length; at <= link.length; at += 5) {
    row.write(`Here is the way in. ${link.slice(0, at)}`);
    assert.equal(row.message!.body, 'Here is the way in.', `held back at ${at}`);
    assert.ok(!stored().includes(link.slice(0, at)), `nothing of the address is stored at ${at}`);
    assert.ok(!stored().includes('verify/Q'), 'no first character of the token is stored');
  }
  // something follows the address: it is finished and read by form, so the masked address is stored
  row.write(`Here is the way in. ${link} Then wait.`);
  assert.equal(row.message!.body, 'Here is the way in. https://app.example.invalid/verify/hidden Then wait.');
  assert.ok(!stored().includes(VALUE.slice(0, 8)));
  // the final line carries the address (an address at the very end too), masked as ever
  const final = row.close(`Here is the way in. ${link}`, 'm1')!;
  assert.equal(final.body, 'Here is the way in. https://app.example.invalid/verify/hidden');
  assert.ok(!stored().includes(VALUE.slice(0, 8)));
});

test('voice row: a line that is only an address opens no row until it is finished', () => {
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mara' }));
  const chat = h.chats.create({ title: 'Probe', agentIds: ['ag_tom'], createdBy: 'human' });
  const services = h.services as RuntimeServices;
  services.secrets = { redact: (text: string) => text } as unknown as RuntimeServices['secrets'];
  const row = new VoiceRow(() => services, { conversationId: chat.id, agentId: 'ag_tom', callId: 'call_2', name: 'Tom' });
  row.write('https://app.example.invalid/magic-link/Qm4x');
  assert.equal(row.message, undefined);
  assert.equal(h.chats.messages(chat.id).length, 0);
  assert.equal(row.close('https://app.example.invalid/magic-link/Qm4xT8vLk2ZrN7wBc5Hd', 'm1')!.body, 'https://app.example.invalid/magic-link/hidden');
});

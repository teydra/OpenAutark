import { runMailTool } from '../../../src/runtime/apps/mail/actions.ts';
import type { Mailbox } from '../../../src/runtime/apps/mail/mailbox.ts';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
// B-053 track D: sending (runtime/apps/mail/smtp.ts and the send/reply tools) against the fake SMTP and IMAP servers
// over plain TCP: the submission dialogue (EHLO, AUTH PLAIN, MAIL, RCPT, DATA) with dot-stuffing, STARTTLS + AUTH
// LOGIN, a refused recipient among good ones, all refused, a refused login (ReconnectNeeded), a refused message
// (tool error, nothing claimed sent); send with Bcc (envelope only) and the Sent copy, Gmail (no copy), reply-all with
// threading headers and \Answered, and a Sent copy that fails without failing the sent message.
// Owns: checks of the SMTP half of runtime/apps/mail/*.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as net from 'node:net';
import { readFileSync } from 'node:fs';
import { connectMail } from '../../../src/runtime/apps/mail/index.ts';
import { refusalOf, sendMail, SmtpError } from '../../../src/runtime/apps/mail/smtp.ts';
import { parseMessage } from '../../../src/runtime/apps/mail/mime.ts';
import { McpTransportError, ReconnectNeeded, type MailTarget, type McpCallResult } from '../../../src/runtime/apps/types.ts';
import { FakeImap } from '../../fixtures/apps/mail-fake-imap.ts';
import { FakeSmtp, type FakeSmtpOptions } from '../../fixtures/apps/mail-fake-smtp.ts';

const CLIENT = { clientInfo: { name: 'workforce', version: '0.2.0' } };
const tls = (o: { host: string; port: number; socket?: net.Socket }) => o.socket ?? net.connect({ host: o.host, port: o.port });
const plain = (o: { host: string; port: number }) => net.connect({ host: o.host, port: o.port });
const SOCKETS = { tls, net: plain };
const LOGIN = { user: 'me@example.com', password: 'app-pass' };
const raw = (text: string) => Buffer.from(text.replace(/\r?\n/g, '\r\n'));
const textOf = (r: McpCallResult) => (r.content[0] as { text: string }).text;

async function withSmtp(opts: FakeSmtpOptions, run: (fake: FakeSmtp) => Promise<void>): Promise<void> {
  const fake = await new FakeSmtp(opts).start();
  try { await run(fake); } finally { await fake.stop(); }
}

test('submission: EHLO, AUTH PLAIN, MAIL, RCPT, DATA with dot-stuffing, QUIT; a refused recipient among good ones', async () => {
  await withSmtp({}, async (fake) => {
    const message = raw('Subject: hi\n\n.leading dot\nbody\n');
    const result = await sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'implicit' }, login: LOGIN, from: 'me@example.com', to: ['a@x.org', 'reject@x.org', 'b@y.org'], raw: message, sockets: SOCKETS });
    assert.deepEqual(result, { accepted: ['a@x.org', 'b@y.org'], rejected: [{ address: 'reject@x.org', detail: 'SMTP 550 5.1.1 at RCPT TO' }] });
    assert.deepEqual(fake.dialogue.map((l) => l.replace(/\[[^\]]+\]/, '[ip]')), ['EHLO [ip]', 'AUTH PLAIN <hidden>', 'MAIL FROM:<me@example.com>', 'RCPT TO:<a@x.org>', 'RCPT TO:<reject@x.org>', 'RCPT TO:<b@y.org>', 'DATA', 'QUIT']);
    assert.equal(fake.mails[0].wire, 'Subject: hi\r\n\r\n..leading dot\r\nbody\r\n');
    assert.equal(fake.mails[0].message, 'Subject: hi\r\n\r\n.leading dot\r\nbody\r\n');
    assert.deepEqual(fake.mails[0].to, ['a@x.org', 'b@y.org']);
  });
});

test('STARTTLS then AUTH LOGIN; refusals: every recipient, the login, the message', async () => {
  await withSmtp({ starttls: true, auth: ['LOGIN'] }, async (fake) => {
    const wrapped: boolean[] = [];
    await sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'starttls' }, login: LOGIN, from: 'me@example.com', to: ['a@x.org'], raw: raw('x'), sockets: { net: plain, tls: (o) => { wrapped.push(!!o.socket); return tls(o); } } });
    assert.deepEqual(wrapped, [true]);
    assert.deepEqual(fake.dialogue.slice(0, 6).map((l) => l.replace(/\[[^\]]+\]/, '[ip]')), ['EHLO [ip]', 'STARTTLS', 'EHLO [ip]', 'AUTH LOGIN <hidden>', '<user>', '<password>']);
    await assert.rejects(sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'starttls' }, login: LOGIN, from: 'me@example.com', to: ['reject@x.org'], raw: raw('x'), sockets: SOCKETS }),
      (e: unknown) => e instanceof SmtpError && e.code === 550 && /refused the recipient reject@x\.org/.test(e.message) && !/no such user/.test(e.message));
    await assert.rejects(sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'starttls' }, login: { ...LOGIN, password: 'nope' }, from: 'me@example.com', to: ['a@x.org'], raw: raw('x'), sockets: SOCKETS }),
      (e: unknown) => e instanceof ReconnectNeeded);
  });
  await withSmtp({ dataReply: '554 5.7.1 spam detected' }, async (fake) => {
    await assert.rejects(sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'implicit' }, login: LOGIN, from: 'me@example.com', to: ['a@x.org'], raw: raw('x'), sockets: SOCKETS }),
      (e: unknown) => e instanceof SmtpError && e.code === 554 && /may look like spam/.test(e.message) && !/detected/.test(e.message));
  });
  await withSmtp({ dataReply: 'drop' }, async (fake) => {
    // Duplicate-send guard: the body went out, so the failure says sent – the caller must not send it blindly again.
    await assert.rejects(sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'implicit' }, login: LOGIN, from: 'me@example.com', to: ['a@x.org'], raw: raw('x'), sockets: SOCKETS }),
      (e: unknown) => e instanceof McpTransportError && e.sent === true);
    assert.equal(fake.mails.length, 1);
  });
  await withSmtp({ starttls: false }, async (fake) => {
    await assert.rejects(sendMail({ server: { host: '127.0.0.1', port: fake.port, tls: 'starttls' }, login: LOGIN, from: 'me@example.com', to: ['a@x.org'], raw: raw('x'), sockets: SOCKETS }), /does not offer an encrypted connection/);
  });
});

async function mailbox(smtpHost = '127.0.0.1', smtpOpts: FakeSmtpOptions = {}, contactStopFile?: string) {
  const imap = await new FakeImap({}).start();
  const smtp = await new FakeSmtp(smtpOpts).start();
  const target: MailTarget = {
    kind: 'mail', contactStopFile, address: 'me@example.com',
    imap: { host: '127.0.0.1', port: imap.port, tls: 'implicit' }, smtp: { host: smtpHost, port: smtp.port, tls: 'implicit' },
    login: async () => LOGIN,
  };
  // smtpHost may be a name (smtp.gmail.com) – the seam routes every TLS connect to the fake by port.
  const sockets = { tls: (o: { host: string; port: number; socket?: net.Socket }) => o.socket ?? net.connect({ host: '127.0.0.1', port: o.port }), net: plain };
  const conn = await connectMail(target, { ...CLIENT, ...sockets, timeoutMs: 3_000 });
  return { imap, smtp, conn, close: async () => { await conn.close(); await imap.stop(); await smtp.stop(); } };
}

test('send: To, Cc and Bcc delivered, Bcc only in the envelope, a copy in Sent; unknown address refused before sending', async () => {
  const m = await mailbox();
  try {
    const result = await m.conn.callTool('send', { to: ['Ann <ann@x.org>'], cc: 'cc@x.org', bcc: ['hidden@x.org'], subject: 'Grüße', text: 'Hallo\n.\nEnde' });
    assert.equal(textOf(result), 'Sent "Grüße" to Ann <ann@x.org>, cc cc@x.org, bcc hidden@x.org.');
    assert.deepEqual(m.smtp.mails[0].to, ['ann@x.org', 'cc@x.org', 'hidden@x.org']);
    const sent = parseMessage(Buffer.from(m.smtp.mails[0].message));
    assert.equal(sent.subject, 'Grüße');
    assert.equal(sent.text, 'Hallo\n.\nEnde\n');
    assert.ok(!/^bcc:/im.test(m.smtp.mails[0].message));
    const copy = m.imap.folders.get('Sent Items')!.messages;
    assert.equal(copy.length, 1);
    assert.deepEqual([...copy[0].flags], ['\\Seen']);
    const refused = await m.conn.callTool('send', { to: 'nobody', subject: 's', text: 't' });
    assert.equal(refused.isError, true);
    assert.equal(m.smtp.mails.length, 1);
    const allRefused = await m.conn.callTool('send', { to: 'reject@x.org', subject: 's', text: 't' });
    assert.equal(allRefused.isError, true);
    assert.match(textOf(allRefused), /^Not sent: /);
  } finally { await m.close(); }
});

test('a refusal names code, enhanced code, step and wait, says whether it is one recipient or a sending limit, never the server text', async () => {
  const said = async (opts: FakeSmtpOptions, to: string | string[]) => {
    const m = await mailbox('127.0.0.1', opts);
    try { return textOf(await m.conn.callTool('send', { to, subject: 's', text: 't' })); } finally { await m.close(); }
  };
  // report b3b504f2: a recipient whose domain has no working DNS, as IONOS answered it on 30 Dec 2026
  assert.equal(await said({ rcptReply: '451-Requested action aborted: local error in processing\r\n451 1M5Q6n-1xhyw627GP' }, 'defer@x.org'),
    'Not sent: The mail server could not take the recipient defer@x.org right now (SMTP 451 at RCPT TO) – try again later. It took the sign-in and the sender, so the cause may be this recipient or its domain alone.');
  assert.match(await said({ rcptReply: '450 4.2.0 <defer@x.org>: Greylisted, please try again in 5 minutes' }, 'defer@x.org'), /\(SMTP 450 4\.2\.0 at RCPT TO, retry after 300 s\)/);
  const limit = '450-Requested mail action not taken: mailbox unavailable\r\n450 Mail send limit exceeded for id 77';
  assert.equal(await said({ rcptReply: limit }, 'defer@x.org'), 'Not sent: The mail server names a sending limit (SMTP 450 at RCPT TO) – hold further mail from this mailbox and try again later.');
  assert.match(await said({ fromReply: limit }, 'a@x.org'), /names a sending limit \(SMTP 450 at MAIL FROM\)/);
  assert.match(await said({ dataReply: '432 4.3.0 secret-host busy' }, 'a@x.org'), /could not take the message right now \(SMTP 432 4\.3\.0 at DATA\) – try again later\.$/);
  assert.match(await said({ rcptReply: '421 4.7.0 closing' }, ['a@x.org', 'defer@x.org']), /^Not sent: .*\(SMTP 421 4\.7\.0 at RCPT TO\)/);
  assert.equal(await said({}, ['reject@x.org', 'defer@x.org']), 'Not sent: The mail server took none of the recipients: reject@x.org (SMTP 550 5.1.1 at RCPT TO), defer@x.org (SMTP 451 at RCPT TO).');
  assert.match(await said({}, ['a@x.org', 'defer@x.org']), /^Sent .*Not delivered to: defer@x\.org \(SMTP 451 at RCPT TO\)\./);
  // a full or too small mailbox at the other end is no limit of ours
  for (const text of ['4.2.2 mailbox over quota, limit exceeded', '4.5.3 too many recipients, limit reached', 'message size limit exceeded']) assert.equal(refusalOf({ code: 452, lines: [text] }).limit, undefined, text);
  assert.deepEqual(refusalOf({ code: 451, lines: ['10.4.1.1 at host, 5.1.1'] }), { code: 451 });
});

test('reply-all: Re: subject, In-Reply-To / References, quoted original, \\Answered on the original; Gmail keeps no extra copy', async () => {
  const m = await mailbox('smtp.gmail.com');
  try {
    m.imap.add('INBOX', readFileSync(new URL('../../fixtures/apps/mail-alternative.eml', import.meta.url), 'utf8'));
    const result = await m.conn.callTool('reply', { id: 'INBOX/7000/1', text: 'Danke, Anna!', all: true });
    assert.equal(result.isError, undefined, textOf(result));
    const wire = m.smtp.mails[0].message;
    const reply = parseMessage(Buffer.from(wire));
    assert.equal(reply.subject, 'Re: Grüße aus München and more');
    assert.equal(reply.inReplyTo, '<abc.123@example.org>');
    assert.deepEqual(reply.references, ['<first@example.org>', '<second@example.org>', '<abc.123@example.org>']);
    assert.deepEqual(reply.to.map((a) => a.address), ['anna@example.org']);
    assert.deepEqual(reply.cc.map((a) => a.address), ['john@example.com', 'bob@example.net', 'joerg@example.de']);
    assert.match(reply.text, /^Danke, Anna!\n\nOn Tue, 27 Oct 2026 09:15:00 \+0100, Anna Müller wrote:\n> Hallo John,/);
    assert.ok(m.imap.folders.get('INBOX')!.messages[0].flags.has('\\Answered'));
    assert.equal(m.imap.folders.get('Sent Items')!.messages.length, 0, 'Gmail stores sent mail itself');
  } finally { await m.close(); }
});

test('once SMTP accepted the message, a failing Sent copy is a note, not an error', async () => {
  const m = await mailbox();
  try {
    m.imap.refuseAppend = true;
    const result = await m.conn.callTool('send', { to: 'ann@x.org', subject: 'S', text: 'T' });
    assert.equal(result.isError, undefined);
    assert.equal(m.smtp.mails.length, 1);
    assert.equal(textOf(result), 'Sent "S" to ann@x.org. Sent, but the copy in the Sent folder could not be saved.');
    assert.deepEqual((result.structuredContent as { notes: string[] }).notes, ['Sent, but the copy in the Sent folder could not be saved.']);
  } finally { await m.close(); }
});

test('a mail whose answer never comes, or that is refused, went to the server once: nothing sends it again', async () => {
  for (const dataReply of ['drop', '451 4.3.0 try again later', '554 5.7.1 no']) {
    const m = await mailbox('127.0.0.1', { dataReply });
    try {
      const sent = await m.conn.callTool('send', { to: 'ann@x.org', subject: 'S', text: 'T' }).then((r) => !r.isError, () => false);
      assert.deepEqual({ sent, arrived: m.smtp.mails.length }, { sent: false, arrived: 1 }, dataReply);
    } finally { await m.close(); }
  }
});

test('contact stops: envelope recipients, derived replies, refresh and malformed file', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mail-stop-'));
  const file = path.join(dir, 'dnc.json');
  const set = (addresses: string[] = [], organization_domains: string[] = []) => writeFileSync(file, JSON.stringify([{status: 'DNC', addresses, organization_domains}]));
  set(['anna@example.org'], ['blocked.org']);
  const m = await mailbox('127.0.0.1', {}, file);
  try {
    for (const args of [{to:'X@SUB.BLOCKED.ORG'}, {to:'ok@safe.org',cc:'x@blocked.org'}, {to:'ok@safe.org',bcc:'x@blocked.org'}]) {
      assert.equal((await m.conn.callTool('send', {...args,text:'t'})).isError, true);
    }
    m.imap.add('INBOX', readFileSync(new URL('../../fixtures/apps/mail-alternative.eml', import.meta.url), 'utf8'));
    assert.equal((await m.conn.callTool('reply', {id:'INBOX/7000/1',text:'t'})).isError, true);
    assert.equal(m.smtp.mails.length, 0);
    set();
    assert.equal((await m.conn.callTool('send', {to:'anna@example.org',text:'t'})).isError, undefined);
    assert.equal(m.smtp.mails.length, 1);
    set(['anna@example.org']);
    assert.equal((await m.conn.callTool('send', {to:'ANNA@example.org',text:'t'})).isError, true);
    writeFileSync(file, '{');
    assert.equal((await m.conn.callTool('send', {to:'ok@safe.org',text:'t'})).isError, true);
    assert.equal(m.smtp.mails.length, 1);
  } finally { await m.close(); rmSync(dir, {recursive:true}); }
});

test('stopped send reaches neither login nor sockets; invalid and missing configuration fail closed', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mail-stop-zero-'));
  const file = path.join(dir, 'dnc.json');
  let effects = 0;
  const target: MailTarget = {kind:'mail',address:'me@example.org',contactStopFile:file,
    imap:{host:'invalid',port:993,tls:'implicit'},smtp:{host:'invalid',port:465,tls:'implicit'},
    login:async () => {effects++; throw Error('login reached');}};
  const sockets = {net:() => {effects++; throw Error('socket reached');},tls:() => {effects++; throw Error('socket reached');}};
  try {
    for (const data of ['[{"status":"DNC","addresses":["x@blocked.org"]}]', '{', '{}', '[{"status":"DNC","addresses":[42]}]']) {
      writeFileSync(file,data);
      assert.equal((await runMailTool({target,mailbox:{} as Mailbox,sockets},'send',{to:'x@blocked.org',text:'t'})).isError,true);
    }
    rmSync(file);
    assert.equal((await runMailTool({target,mailbox:{} as Mailbox,sockets},'send',{to:'x@blocked.org',text:'t'})).isError,true);
    assert.equal(effects,0);
  } finally {rmSync(dir,{recursive:true});}
});

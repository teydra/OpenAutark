// WhatsApp ↔ Autark chat bridge (template of the whatsapp-bridge skill). One small process: WhatsApp messages
// arrive in one Autark chat as their senders (messages.send with `as: {key, name}` through the chat's connector
// token), and the chat's final messages from agents and the person go back to WhatsApp. It uses the person's own
// WhatsApp account as a linked device (Baileys, like WhatsApp Web) – the QR code to scan is posted into the chat.
//
// Folder: <data>/connectors/whatsapp/ holding this file, filter.mjs, config.json and (written here) auth/.
//   config.json  {"conversationId": "...", "token": "wfx_...", "allowed": [], "replyTo": ""}
//     token     – the chat's connector token (wf call chats.connectExternal {conversationId, name: "WhatsApp"})
//     allowed   – numbers (digits, with country code) or JIDs that reach the chat besides the person's own "Message
//                 yourself" chat, which always does. [] or absent = only that own chat (safe default)
//     replyTo   – optional: the number (or group JID) that gets the chat's messages; default the chat the last
//                 handled message came from – the own chat, or a listed one. Never an unlisted sender.
// Run: npm install @whiskeysockets/baileys qrcode   (once, in this folder), then: node whatsapp-bridge.mjs
// Needs Node 20+. Reconnects by itself; stop it with Ctrl+C or by ending the process.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, { DisconnectReason, generateMessageIDV2, useMultiFileAuthState } from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { allowedOf, jidOf, ownIdsOf, replyTarget, shouldHandle } from './filter.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, '..', '..');
const config = JSON.parse(readFileSync(path.join(here, 'config.json'), 'utf8'));
const runtime = () => JSON.parse(readFileSync(path.join(dataDir, 'runtime.json'), 'utf8')); // {port, token, pid} – re-read: the port changes per start
const base = () => `http://127.0.0.1:${runtime().port}`;
const allowed = allowedOf(config.allowed); // other chats that may reach the AI; empty = only the person's own chat
let replyTo = jidOf(config.replyTo) || undefined; // where the chat's messages go: the config's choice, else the chat of the last handled message
let socket;
let rpcId = 0;
const sent = new Set(); // chat message ids already forwarded
const sentByBridge = new Set(); // WhatsApp key.id of what this bridge sent – never answered, so the own chat cannot loop
const ownIds = () => ownIdsOf(socket?.user); // the person's own number and LID, without device suffix

function log(...parts) { console.log(new Date().toISOString(), ...parts); }

/** One call of the app's RPC with the chat's connector token. */
async function rpc(method, params) {
  const response = await fetch(`${base()}/rpc`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.token}` },
    body: JSON.stringify({ id: ++rpcId, method, params }),
  });
  const frame = await response.json();
  if (frame.error) throw new Error(`${method}: ${frame.error.message}`);
  return frame.result;
}

/** The QR code of a new link as an image in the chat. */
async function postQr(qr) {
  const png = await QRCode.toBuffer(qr, { width: 360 });
  writeFileSync(path.join(here, 'qr.png'), png);
  const file = await rpc('files.upload', { name: 'whatsapp-qr.png', mime: 'image/png', dataBase64: png.toString('base64') });
  await rpc('messages.send', { conversationId: config.conversationId, body: 'Scan this in WhatsApp › Settings › Linked devices › Link a device.', attachments: [{ fileId: file.id, name: 'whatsapp-qr.png', mime: 'image/png', size: png.length }] });
}

function textOf(message) {
  const m = message.message ?? {};
  return m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.videoMessage?.caption
    ?? (m.imageMessage ? '[photo]' : m.audioMessage ? '[voice message]' : m.documentMessage ? `[file ${m.documentMessage.fileName ?? ''}]` : undefined);
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(here, 'auth'));
  socket = makeWASocket({ auth: state, printQRInTerminal: false });
  socket.ev.on('creds.update', saveCreds);
  socket.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) await postQr(qr).catch((error) => log('qr not posted', error.message));
    if (connection === 'open') {
      replyTo ??= [...ownIds()][0]; // until someone writes: answers go into the person's own chat
      log('WhatsApp connected', replyTo ? `(answers go to ${replyTo})` : '');
    }
    if (connection === 'close') {
      const loggedOut = lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut;
      log('WhatsApp closed', loggedOut ? '(logged out – delete auth/ and start again to link anew)' : '(reconnecting)');
      if (!loggedOut) setTimeout(start, 3000);
    }
  });
  socket.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const message of messages) {
      if (!shouldHandle(message, ownIds(), allowed, sentByBridge)) continue; // an unlisted chat is dropped here: no post, no send
      const body = textOf(message);
      if (!body) continue;
      const number = (message.key.participant ?? message.key.remoteJid ?? '').split('@')[0].split(':')[0].replace(/\D/g, '');
      replyTo = replyTarget(message, ownIds(), config.replyTo) || replyTo; // the chat it came from, never an unlisted one
      try {
        await rpc('messages.send', { conversationId: config.conversationId, body, as: { key: number, name: message.pushName || number } });
      } catch (error) { log('not posted', error.message); }
    }
  });
}

/** The chat's events: final messages from agents and the person go to WhatsApp. */
async function follow() {
  for (;;) {
    try {
      const response = await fetch(`${base()}/events?topics=chat:${encodeURIComponent(config.conversationId)}`, { headers: { authorization: `Bearer ${config.token}` } });
      const decoder = new TextDecoder();
      let buffer = '';
      let event = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).replace(/\r$/, '');
          buffer = buffer.slice(end + 1);
          if (line.startsWith('event: ')) event = line.slice(7);
          else if (line.startsWith('data: ') && (event === 'message.created' || event === 'message.updated')) await forward(JSON.parse(line.slice(6)));
        }
      }
    } catch (error) { log('events lost', error.message); }
    await new Promise((resolve) => setTimeout(resolve, 3000)); // the app restarted: listen again
  }
}

async function forward(message) {
  if (message.authorKind === 'external' || message.authorKind === 'system' || message.state !== 'final' || message.silent) return;
  if (message.kind !== 'text' && message.kind !== 'answer') return;
  if (sent.has(message.id) || !replyTo || !socket || !message.body?.trim()) return;
  sent.add(message.id);
  if (sent.size > 2000) sent.delete(sent.values().next().value);
  const name = message.author?.name;
  const messageId = generateMessageIDV2(socket.user?.id); // made first and remembered before the send, so the own chat's echo is never answered, whatever type it comes as
  sentByBridge.add(messageId);
  if (sentByBridge.size > 2000) sentByBridge.delete(sentByBridge.values().next().value);
  await socket.sendMessage(replyTo, { text: name ? `${name}: ${message.body}` : message.body }, { messageId }).catch((error) => { sentByBridge.delete(messageId); log('not sent', error.message); });
}

await start();
void follow();

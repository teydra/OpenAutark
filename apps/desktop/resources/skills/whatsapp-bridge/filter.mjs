// Who may reach the AI through the WhatsApp bridge – and where the answer goes (task 24.4.56). Pure functions, no
// socket, no files: whatsapp-bridge.mjs asks them for every message, the unit test imports them alone.
//   Safe by default: only the person's own "Message yourself" chat reaches the AI. Any other contact or group
//   does only when its number or JID is listed in config.json `allowed`. The answer goes to that same chat –
//   never to "whoever wrote last", and a message from an unlisted chat never triggers a send.
// Copy this file next to whatsapp-bridge.mjs (it imports it).

const JID = /^([^@:]+)(?::\d+)?@(.+)$/;

/** A JID without its device suffix: '4917612345678:12@s.whatsapp.net' → '4917612345678@s.whatsapp.net' (also '…:5@lid'). */
export function bareJid(jid) {
  const text = String(jid ?? '').trim();
  const match = JID.exec(text);
  return match ? `${match[1]}@${match[2]}` : text;
}

/** A number ('+49 176 …') or a JID as a JID: digits get '@s.whatsapp.net', a JID loses its device suffix. */
export function jidOf(value) {
  const text = String(value ?? '').trim();
  if (text.includes('@')) return bareJid(text);
  const digits = text.replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : '';
}

/** The person's own JIDs from Baileys' `sock.user` ({id: '49…:12@s.whatsapp.net', lid: '123…:12@lid'}): the number first, then the LID. */
export function ownIdsOf(user) {
  const ids = new Set();
  for (const value of [user?.id, user?.lid]) {
    const jid = bareJid(value);
    if (jid.includes('@')) ids.add(jid);
  }
  return ids;
}

/** The config's `allowed` (numbers or JIDs) as a Set of JIDs; empty or absent = nobody but the own chat. */
export function allowedOf(list) {
  const ids = new Set();
  for (const value of Array.isArray(list) ? list : []) {
    const jid = jidOf(value);
    if (jid) ids.add(jid);
  }
  return ids;
}

/** The chat a message is in, as the JIDs it is known by (WhatsApp may give a LID and, beside it, the number). */
function chatIds(key) {
  return [key?.remoteJid, key?.remoteJidAlt].map(bareJid).filter((jid) => jid.includes('@'));
}

/**
 * Does this message reach the AI?
 *  – a message the bridge sent itself (its id is in sentIds) never does: no answering ourselves;
 *  – the own chat does, also messages the person typed there (fromMe);
 *  – any other chat only when its JID is in `allowed`, and then only what the other side wrote (not fromMe);
 *  – status and broadcast lists never.
 * @param {{key?: {id?: string, remoteJid?: string, remoteJidAlt?: string, fromMe?: boolean}}} message a Baileys message
 * @param {Iterable<string>} ownIds ownIdsOf(sock.user)
 * @param {Set<string>} allowed allowedOf(config.allowed)
 * @param {Set<string>} sentIds key.id of every message the bridge sent
 */
export function shouldHandle(message, ownIds, allowed, sentIds) {
  const key = message?.key;
  if (!key) return false;
  if (key.id && sentIds?.has(key.id)) return false;
  const chats = chatIds(key);
  if (!chats.length || chats.some((jid) => /@(broadcast|newsletter)$/.test(jid))) return false;
  const own = new Set(ownIds);
  if (chats.some((jid) => own.has(jid))) return true;
  if (key.fromMe) return false;
  return chats.some((jid) => allowed.has(jid));
}

/**
 * Where the answers to this (handled) message go: the `replyTo` the person set in config.json; else the chat it came
 * from – the own chat (by the number, first of ownIds) or the listed contact or group.
 * @returns {string} a JID, '' when there is none
 */
export function replyTarget(message, ownIds, replyTo) {
  const fixed = jidOf(replyTo);
  if (fixed) return fixed;
  const own = [...ownIds];
  const chats = chatIds(message?.key);
  if (chats.some((jid) => own.includes(jid))) return own[0] ?? '';
  return chats[0] ?? '';
}

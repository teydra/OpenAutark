// The encrypted line between a meeting's host and the guests who open its link in a browser (openautark.com/meet).
// Only the URL fragment carries the invitation (guest-code.ts), the relay sees fresh identities and ciphertext, and every
// guest has a channel of its own to the host (guest-endpoint.ts). The host's side decides who is in: before that a guest
// learns nothing but "wait". Once in, a guest gets the names of who is in the call, their WebRTC signals (people-audio.ts
// carries the sound and the pictures from person to person) and the live chat.
//
// { ice: servers }, host → guest (0.3.76-beta.8): the login at the media relay, for two who have no direct way to each other
// (shared/model/media-relay.ts). Only those let in get one: their own at a PC of the company (`relays`), which ends when
// they are out and is told anew when another PC relays, else the one the meeting server gives the host for all of them.
// An older page passes over it, an older host sends none: then only direct ways work.
//
// Protocol 2 (0.3.68). Guest → host: { text } · { signal, to }. Host → guest: { wait, v } while it asks · { welcome, v, you }
// when let in · { people } · { signal, from } · { from, name, text, guest? } · { gone: why } before it closes.
// C38: { recording: name } while somebody records the meeting and { recording: '' } when it ended.
// Older versions: no page from before 0.3.77 can read today's link, so none of them meets this host. This page still opens
// the longer links of older apps. It tells them that it shows the recording (`signs`), and with a host of protocol 1
// (0.3.65–0.3.67: { welcome, voice }, then { name, text } both ways) it only chats (`legacy`).
// Owns: the session, admission and what may cross it. Never: media, RPC, company data, history or persistence.
import { b64url, fromB64url, random, same, utf8 } from '../../shared/bytes.js';
import { fingerprint } from '../../shared/link/crypto.js';
import { fromSender, openJson, sealJson, toBox,                    } from '../../shared/link/seal.js';
                                                          
import { callSignal,                 } from '../../shared/model/call.js';
import { mediaRelays, serverRelayLogin,                                                         } from '../../shared/model/media-relay.js';
import { DEFAULT_RELAY } from '../../shared/model/relay.js';
import { guestCode, hostOf, newToken, readGuestCode,                } from './guest-code.js';
import { endpoint, identity,           } from './guest-endpoint.js';

const INFO = 'autark-guest-v1';
export const GUEST_PROTOCOL = 2;
export const MAX_GUESTS = 8;
export const MAX_GUEST_TEXT = 1000;
const KEY = /^[\w-]{43}$/;
const FP = /^[a-f0-9]{64}$/;
const ID = /^[\w-]{6,40}$/;
const MAX_PEOPLE = 60;
/** A closing frame is sealed asynchronously; the channel stays this long so that it still leaves. */
const LAST_WORD_MS = 250;
/** How long somebody let in directly waits for the media relay's login, and when the host asks for one again. */
const RELAY_ANSWER_MS = 1_500;
const RELAY_AGAIN_MS = 5 * 60_000;
/** While guests are there: how often the company's relay is looked at (another PC may have taken over), and for one at all. */
const COMPANY_MS = 15_000;
const NO_COMPANY_MS = 60_000;
/** The host is not found: it may be on its way back, or too many look at once from one place. Then the guest looks again. */
const LOOK_AGAIN_MS = [1_500, 5_000];

/** Somebody in the call as a guest sees them. `media`: sends and takes sound and pictures. */
                                                                                                                    
/** One line of the live chat with guests. `from`: the sender's id in this session. */
                                                                                     
/** Why a guest is out. `lost`: the connection went away; `refused`: the link is wrong, used up or full. */
                                                                                      
const GONE                       = ['declined', 'removed', 'ended', 'off'];
/** A guest on the host's side. */
                                                                                 

const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
export const cleanGuestName = (value         )         => typeof value === 'string' ? value.replace(HIDDEN, '').trim().slice(0, 40) : '';
const cleanText = (value         )         => typeof value === 'string' && value.length <= MAX_GUEST_TEXT ? value.trim() : '';
/** A name for one session: says nothing about the person or their PC. */
export const guestId = ()         => b64url(random(9));

/** What somebody in the call list is, read from an untrusted frame. */
export function guestPeople(value         )                {
  if (!Array.isArray(value)) return [];
  const people = new Map                     ();
  for (const one of value.slice(0, MAX_PEOPLE)                                         ) {
    const name = cleanGuestName(one?.name);
    if (!one || !name || typeof one.id !== 'string' || !ID.test(one.id)) continue;
    const flag = (key                                          ) => (one[key] === true ? { [key]: true          } : {});
    people.set(one.id, { id: one.id, name, ...flag('agent'), ...flag('guest'), ...flag('media'), ...flag('speaking') });
  }
  return [...people.values()];
}

/** At most `max` in ten seconds: one guest cannot flood the host or the others. */
function budget(max        )                {
  let from = 0;
  let spent = 0;
  return () => {
    const now = Date.now();
    if (now - from > 10_000) { from = now; spent = 0; }
    return ++spent <= max;
  };
}

// ------------------------------------------------------------------ the host

                             
                            
                                                  
                                               
                                                                    
                                                             
                              
                                                                                                
                                      
                                                                                                            
                                                                       
                
 

                                                                                                                                                                      

/** Opens a meeting to guests. Nobody is let in before `direct(true)` or `admit`. `stun`: this app's STUN servers. */
export async function hostGuests(events            , relay = DEFAULT_RELAY, stun                    = []) {
  const token = newToken();
  const tries = budget(20); // whoever tries out tokens gets nowhere: 2^48 of them, two a second
  const peers = new Map              (); // by relay identity, which stays here
  const used = new Set        ();
  const out = new Set        (); // declined or removed: this identity stays out
  let people                         = [];
  let direct = false;
  let over = false;
  let recorder = ''; // who records the meeting

  const tell = (peer      , frame        ) => { if (!peer.gone) peer.wire?.send(JSON.stringify(frame)); };
  const inside = () => [...peers.values()].filter((peer) => peer.state === 'in' && !peer.gone && peer.wire);
  const find = (id        ) => [...peers.values()].find((peer) => peer.id === id && !peer.gone);
  const changed = () => {
    if (over) return;
    events.guests([...peers.values()].filter((peer) => peer.wire && !peer.gone).map(({ id, name, state }) => ({ id, name, state })));
  };
  function roster()       {
    const guests = inside();
    const all                = [...people, ...guests.map(({ id, name }) => ({ id, name, guest: true         , media: true          }))];
    for (const peer of guests) tell(peer, { people: all.filter((one) => one.id !== peer.id).slice(0, MAX_PEOPLE) });
  }
  function admit(id        )       {
    const peer = find(id);
    if (!peer || over || peer.state === 'in' || peer.coming || !peer.wire) return;
    if (!events.relays) return letIn(peer);
    peer.coming = true; // their login first, so that their first connections have it
    void Promise.race([askCompany().then(() => (company ? undefined : asked)), new Promise((resolve) => { setTimeout(resolve, RELAY_ANSWER_MS); })]).then(() => letIn(peer));
  }
  function letIn(peer      )       {
    peer.coming = undefined;
    if (over || find(peer.id) !== peer || !peer.wire) return;
    peer.state = 'in';
    tell(peer, { welcome: true, v: GUEST_PROTOCOL, you: peer.id });
    if (recorder) tell(peer, { recording: recorder });
    handRelay(peer);
    changed();
    roster();
  }
  let company = false;
  let own = '';
  let companyAsked                   = Promise.resolve();
  let companyTimer                                           ;
  /** A login at a PC of the company for each guest who is in or coming in; whoever is not named here loses theirs. One ask after the other. */
  function askCompany()                   {
    companyAsked = companyAsked.then(async () => {
      clearTimeout(companyTimer);
      if (over || !peers.size || !events.relays) return;
      const got = await events.relays([...peers.values()].filter((peer) => !peer.gone && (peer.coming || peer.state === 'in')).map(({ id }) => id)).catch(() => undefined);
      if (over) return;
      companyTimer = setTimeout(askCompany, got ? COMPANY_MS : NO_COMPANY_MS);
      company = !!got;
      for (const peer of peers.values()) {
        const ice = got?.guests.get(peer.id);
        if (JSON.stringify(ice) === JSON.stringify(peer.ice)) continue;
        peer.ice = ice;
        if (peer.state === 'in') handRelay(peer);
      }
      const mine = got ? JSON.stringify(got.own.servers) : '';
      if (got && mine !== own) events.relay(got.own);
      own = mine;
      if (!got) askRelay();
    });
    return companyAsked;
  }
  // Without a PC of the company: one login at the meeting server's relay for the whole meeting. The server gives it to a host
  // somebody has reached, so it is asked for when a guest comes; it is renewed while guests are there, long before it ends.
  let login                                                      ;
  let askAt = 0;
  let renew                                           ;
  let asked                = Promise.resolve();
  let answered             = () => undefined;
  const askIn = (ms        ) => { askAt = Date.now() + ms; clearTimeout(renew); renew = setTimeout(askRelay, ms); };
  function askRelay()       {
    if (over || company || !peers.size || Date.now() < askAt) return;
    asked = new Promise((resolve) => { answered = resolve; setTimeout(resolve, RELAY_ANSWER_MS); });
    askIn(RELAY_AGAIN_MS);
    net.send({ t: 'turn', ref: 1 });
  }
  function handRelay(peer      )       {
    if (peer.ice) tell(peer, { ice: peer.ice });
    else if (!company && login && Date.now() < login.until) tell(peer, { ice: login.servers });
  }
  function gotRelay(answer      )       {
    const next = serverRelayLogin(answer, relay, stun);
    if (next) {
      login = { servers: next.servers, until: Date.now() + next.ttl * 1000 };
      askIn(next.ttl * 750);
      if (!company) { events.relay(next); for (const peer of inside()) handRelay(peer); }
    }
    answered();
  }
  /** Says why and closes; nothing else of the meeting reaches this guest from here on. */
  function putOut(peer      , why           )       {
    if (peer.gone) return;
    tell(peer, { gone: why });
    peer.gone = true;
    setTimeout(() => peer.wire?.close(), LAST_WORD_MS);
  }
  function dismiss(id        , why                        )       {
    for (const [fp, peer] of peers) {
      if (peer.id !== id || peer.gone) continue;
      out.add(fp);
      putOut(peer, why);
      if (why === 'removed') direct = false; // whoever was removed does not simply walk in again under a new name
      void askCompany(); // their login ends
      changed();
      roster();
    }
  }
  function say(line           )       {
    for (const peer of inside()) tell(peer, line);
    events.line(line);
  }
  function got(peer      , frame      )       {
    if (over || peer.gone || peer.state !== 'in') return; // before Let in a guest's words go nowhere
    const text = cleanText(frame.text);
    if (text && peer.mayWrite()) say({ from: peer.id, name: peer.name, text, guest: true });
    const signal = callSignal(frame.signal);
    if (!signal || typeof frame.to !== 'string' || !peer.maySignal()) return;
    const other = find(frame.to);
    if (!other) events.signal(peer.id, frame.to, signal);
    else if (other !== peer && other.state === 'in') tell(other, { signal, from: peer.id });
  }
  function forget(fp        )       {
    if (!peers.delete(fp) || over) return;
    void askCompany();
    net.send({ t: 'update', peers: [...peers.keys()] });
    changed();
    roster();
  }

  // The link names this identity, so it stays the same when the connection drops (a phone put aside, a change of network):
  // the host comes back under it, and the guests join again with the link they have.
  const self = await identity();
  let linked = false;
  let drops = 0;
  let retry                                           ;
  const code = await guestCode(self.device.pub, token);
  const connect = ()                              => endpoint(relay, self, { findable: true, peers: [] }, {
    ready() {
      net.live();
      drops = 0;
      if (linked) return;
      linked = true;
      events.ready(`https://openautark.com/meet/#${code}`);
    },
    down() {
      if (over) return;
      peers.clear();
      if (!login) askAt = 0; // the next guest may find a server that has one
      if (!linked) { over = true; return events.ended(); }
      changed();
      retry = setTimeout(() => { net = connect(); }, Math.min(10_000, 500 * 2 ** drops++));
    },
    async frame(f) {
      if (f.t === 'presence') { if (!f.online) forget(String(f.fp)); return; }
      if (f.t === 'incoming') {
        const fp = String(f.from);
        const peer = peers.get(fp);
        if (!peer || peer.wire || over) return;
        peer.wire = net.tunnel(Number(f.tid), fp, peer.cipher, (frame) => got(peer, frame), () => forget(fp));
        if (!peer.wire) return;
        if (events.relays) void askCompany(); else askRelay();
        const ask = () => { tell(peer, { wait: true, v: GUEST_PROTOCOL }); changed(); };
        if (!direct) return ask();
        // not awaited: the answer is the next frame
        void asked.then(() => { if (peers.get(fp) === peer && peer.state === 'asking') { if (direct) admit(peer.id); else ask(); } });
        return;
      }
      if (f.t === 'turn') return gotRelay(f);
      if (f.t === 'error') return answered(); // no login; an older server does not know the question
      if (f.t !== 'pair') return;
      const from = String(f.from);
      const e = String(f.e);
      const refuse = () => net.send({ t: 'pairReply', ref: f.ref, error: 'failed' });
      if (over || peers.size >= MAX_GUESTS || peers.has(from) || out.has(from) || !FP.test(from) || !KEY.test(e) || used.size >= 1024 || used.has(e) || !tries()) return refuse();
      const cipher = await fromSender(net.box, e, INFO);
      if (!cipher || b64url(fromB64url(e)) !== e) return refuse();
      const request = await openJson(cipher, String(f.c))                                                                              ;
      const name = cleanGuestName(request?.name);
      if (!name || request?.fp !== from || typeof request.v !== 'number' || request.v < GUEST_PROTOCOL || typeof request.token !== 'string' || !same(utf8(request.token), utf8(token))) return refuse();
      // One admission per ephemeral key: never restart the cipher's counters for a replay.
      used.add(e);
      peers.set(from, { id: guestId(), name, state: 'asking', cipher, mayWrite: budget(20), maySignal: budget(150) });
      net.send({ t: 'update', peers: [...peers.keys()] });
      net.send({ t: 'pairReply', ref: f.ref, c: 'ok' });
    },
  });
  let net = connect();

  return {
    /** true: whoever has the link comes in at once, also those who wait now; false: they ask. */
    direct(on         )       {
      direct = on;
      if (on) for (const peer of [...peers.values()]) if (peer.state === 'asking') admit(peer.id);
    },
    admit,
    decline: (id        ) => dismiss(id, 'declined'),
    remove: (id        ) => dismiss(id, 'removed'),
    /** The others in the call, as guests may see them. */
    people(next                        )       { if (JSON.stringify(next) !== JSON.stringify(people)) { people = next; roster(); } },
    /** Who records the meeting ('': nobody). */
    recording(name        )       { if (name !== recorder) { recorder = name; for (const peer of inside()) tell(peer, { recording: name }); } },
    /** Somebody's signal for a guest. */
    signal(from        , to        , signal            )          {
      const peer = find(to);
      if (!peer || peer.state !== 'in') return false;
      tell(peer, { signal, from });
      return true;
    },
    say(from        , name        , text        )          {
      const clean = cleanText(text);
      if (over || !clean) return false;
      say({ from, name, text: clean });
      return true;
    },
    close(why                  = 'ended')       {
      if (over) return;
      for (const peer of peers.values()) putOut(peer, why);
      over = true;
      if (peers.size) void events.relays?.([]).catch(() => undefined); // their logins end now, not with the call
      clearTimeout(retry);
      clearTimeout(renew);
      clearTimeout(companyTimer);
      events.ended();
      setTimeout(() => net.close(), peers.size ? LAST_WORD_MS + 50 : 0);
    },
  };
}
                                                               

// ------------------------------------------------------------------ the guest

                              
                                       
                  
                                                               
                                                          
                                      
                                                       
                                
                                                                      
                                     
                                                 
                              
                              
 

/** What a link's fragment carries: its short code, or the long form of 0.3.65–0.3.76. Undefined when it is not complete. */
export function guestInvitation(fragment        )                                                                          {
  if (!fragment.includes('.')) return readGuestCode(fragment);
  const [host = '', boxKey = '', token = ''] = fragment.split('.');
  return FP.test(host) && KEY.test(boxKey) && KEY.test(token) ? { host, boxKey, token } : undefined;
}

/** Asks to join the meeting of a link. Throws when the link or the name cannot be one. */
export async function joinAsGuest(events             , invite                                    , relay = DEFAULT_RELAY) {
  const invitation = guestInvitation(invite.fragment);
  const name = cleanGuestName(invite.name);
  if (!name || !invitation) throw new Error('Invalid invitation');
  const { token } = invitation;
  const code = 'number' in invitation ? invitation : undefined;
  let { host, boxKey } = 'host' in invitation ? invitation : { host: '', boxKey: '' };
  let looks = 0;
  let state                                    = 'new';
  let legacy = false;
  let why            = 'refused';
  let cipher                           ;
  let wire                    ;

  function got(frame      )       {
    if (state === 'over') return;
    if (GONE.includes(frame.gone             )) { why = frame.gone             ; net.close(); return; }
    if (state !== 'in') {
      if (frame.wait === true && state === 'new') { state = 'waiting'; why = 'lost'; net.live(); events.waiting(); return; }
      if (frame.welcome !== true) return net.close();
      const you = typeof frame.you === 'string' && ID.test(frame.you) ? frame.you : '';
      legacy = !you || typeof frame.v !== 'number' || frame.v < GUEST_PROTOCOL;
      state = 'in';
      why = 'lost';
      net.live();
      events.inside({ you, legacy });
      return;
    }
    if (frame.people !== undefined && !legacy) events.people(guestPeople(frame.people));
    if (typeof frame.recording === 'string' && !legacy) events.recording(cleanGuestName(frame.recording) || (frame.recording ? 'Somebody' : ''));
    if (frame.ice !== undefined && !legacy) events.relay(mediaRelays(frame.ice));
    const signal = callSignal(frame.signal);
    if (signal && !legacy && typeof frame.from === 'string' && ID.test(frame.from)) events.signal(frame.from, signal);
    const text = cleanText(frame.text);
    const author = cleanGuestName(frame.name);
    if (text && author) events.line({ from: typeof frame.from === 'string' ? frame.from : '', name: author, text, ...(frame.guest === true ? { guest: true } : {}) });
  }

  async function ask()                {
    const sealed = await toBox(boxKey, INFO);
    cipher = sealed.cipher;
    net.send({ t: 'pair', ref: 1, to: host, e: sealed.e, c: await sealJson(cipher, { token, name, fp: net.me, v: GUEST_PROTOCOL, signs: true }) });
  }
  const look = () => net.send({ t: 'find', ref: 3, id: code?.number });
  /** The server's answer to the code's digits: only the key the code names is the host. */
  async function found(entries         )                {
    if (!code || host) return;
    const known = await hostOf(code, entries);
    if (!known) { if (looks < LOOK_AGAIN_MS.length) setTimeout(look, LOOK_AGAIN_MS[looks++]); else net.close(); return; }
    host = await fingerprint(known.pub);
    boxKey = known.box;
    net.send({ t: 'update', peers: [host] });
    return ask();
  }

  const net = endpoint(relay, await identity(), { findable: false, peers: host ? [host] : [] }, {
    ready: () => (code ? look() : ask()),
    down() { if (state !== 'over') { state = 'over'; events.ended(why); } },
    frame(f) {
      if (f.t === 'found' || (f.t === 'error' && f.ref === 3)) return found(f.entries);
      if (f.t === 'pairReply') { if (f.c === 'ok') net.send({ t: 'open', ref: 2, to: host }); else net.close(); }
      else if (f.t === 'opened') { if (cipher && !wire) wire = net.tunnel(Number(f.tid), host, cipher, got, () => net.close()); }
      else if (f.t === 'error' || (f.t === 'presence' && !f.online && f.fp === host && wire)) net.close();
    },
  });
  const tell = (frame        ) => {
    if (state !== 'in' || !wire) return false;
    wire.send(JSON.stringify(frame));
    return true;
  };
  return {
    say: (text        )          => { const clean = cleanText(text); return !!clean && tell({ text: clean }); },
    signal: (to        , signal            )          => !legacy && tell({ signal, to }),
    /** Leaves; `ended` is not called for it. */
    close()       { state = 'over'; net.close(); },
  };
}
                                                                   

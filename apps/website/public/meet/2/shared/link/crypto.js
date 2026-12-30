// The link core's primitives on WebCrypto (identity-sync P3, 30.11.2026), the same in Node 22+ (the runtime, Electron's
// utility process) and in a browser: SHA-256, SHA-512, HMAC-SHA256, HKDF-SHA256,
// Ed25519 device keys, X25519, AES-256-GCM with counter nonces – byte for byte as Android's relay/Crypto.java. WebCrypto
// answers asynchronously; callers that need an order keep it themselves (channel.ts, seal.ts, tunnel.ts). `Fresh` is where
// the core draws its ephemeral keys and nonces: always the real one, except in the vector tests (fixed seeds).
// shared code has no DOM typings, so the WebCrypto surface used here is typed below and read from globalThis.
// Owns: these primitives. Never: stores keys, touches sockets or logs key material.

import { concat, fromB64url, hex, own, random, utf8,            } from '../bytes.js';

/** A WebCrypto key (CryptoKey); the core never looks inside. */
                                                                             

                  
                                                                    
                                                                                                                                 
                                                                     
                                                              
                                                                                                                        
                                                                             
                                                                                                  
                                                                                 
                                                                                
                                                                                
 

const subtle = ()         => {
  const found = (globalThis                                               ).crypto?.subtle;
  if (!found) throw new Error('This browser has no WebCrypto (iOS 17 or newer is needed).');
  return found;
};

export const sha256 = async (data            )                 => new Uint8Array(await subtle().digest('SHA-256', data));
export const sha512 = async (data            )                 => new Uint8Array(await subtle().digest('SHA-512', data));

export async function hmac(key            , data            )                 {
  const k = await subtle().importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, data));
}

/** HKDF-SHA256 (RFC 5869); an empty salt is HashLen zeros, as everywhere else. */
export async function hkdf(ikm            , salt            , info                     , length        )                 {
  const k = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: typeof info === 'string' ? utf8(info) : info }, k, length * 8));
}

/** The device fingerprint: sha256 (hex) of the raw Ed25519 public key. */
export const fingerprint = async (pub            )                  => hex(await sha256(pub));

// ------------------------------------------------------------------ Ed25519

/** A device key: the private half stays inside WebCrypto (non-extractable), the raw public key travels. */
                                                          

export async function newDeviceKey()                     {
  const pair = await subtle().generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
  return { privateKey: pair.privateKey, pub: new Uint8Array(await subtle().exportKey('raw', pair.publicKey)) };
}

export const sign = async (key     , data            )                 => new Uint8Array(await subtle().sign({ name: 'Ed25519' }, key, data));

/** False for a malformed key or signature as for a wrong one. */
export async function verify(pub            , data            , signature            )                   {
  if (pub.length !== 32 || signature.length !== 64) return false;
  try {
    const k = await subtle().importKey('raw', own(pub), { name: 'Ed25519' }, false, ['verify']);
    return await subtle().verify({ name: 'Ed25519' }, k, own(signature), data);
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ X25519

                                                          

export async function newX25519()                     {
  const pair = await subtle().generateKey({ name: 'X25519' }, false, ['deriveBits']);
  return { privateKey: pair.privateKey, pub: new Uint8Array(await subtle().exportKey('raw', pair.publicKey)) };
}

/** An X25519 result as it is; throws when it is all zero, for whatever WebCrypto lets a low-order key through. */
export function notAllZero(result       )        {
  if (result.every((b) => b === 0)) throw new Error('weak key');
  return result;
}

/** The shared secret with a peer's raw X25519 key; throws for a malformed or low-order key (all-zero result). */
export async function x25519(mine     , peer            )                 {
  if (peer.length !== 32) throw new Error('bad key');
  const k = await subtle().importKey('raw', own(peer), { name: 'X25519' }, false, []);
  return notAllZero(new Uint8Array(await subtle().deriveBits({ name: 'X25519', public: k }, mine, 256)));
}

const X25519_PKCS8 = Uint8Array.of(0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20);

/** An X25519 pair from a fixed 32-byte seed (the find key of a device, find/roots.ts, and the vector tests; never for an ephemeral key). */
export async function x25519FromSeed(seed            )                     {
  const exportable = await subtle().importKey('pkcs8', concat(X25519_PKCS8, seed), { name: 'X25519' }, true, ['deriveBits']);
  const { x } = await subtle().exportKey('jwk', exportable);
  return { privateKey: await subtle().importKey('pkcs8', concat(X25519_PKCS8, seed), { name: 'X25519' }, false, ['deriveBits']), pub: fromB64url(x ?? '') };
}

/** Where the core draws ephemeral keys and nonces. */
                                                                                     
export const FRESH        = { x25519: newX25519, bytes: random };

// ------------------------------------------------------------------ AES-256-GCM with counter nonces

/** [4 zero bytes][u64 counter, big-endian]: the nonce of frame `counter`. */
export function nonce(counter        )        {
  const out = new Uint8Array(12);
  new DataView(out.buffer).setBigUint64(4, counter);
  return out;
}

export const aesKey = (raw            )               => subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

/** AES-256-GCM under an iv of its own: the text and its tag. */
export const sealWith = async (key     , iv            , plain            )                 =>
  new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, plain));

/** The plain bytes, or undefined when it does not open with this key and iv. */
export async function openWith(key     , iv            , sealed            )                             {
  if (sealed.length < 16) return undefined;
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, sealed));
  } catch {
    return undefined;
  }
}

export const seal = (key     , counter        , plain            )                 => sealWith(key, nonce(counter), plain);

/** The plain bytes, or undefined when the frame does not open with this key and counter. */
export const open = (key     , counter        , sealed            )                             => openWith(key, nonce(counter), sealed);

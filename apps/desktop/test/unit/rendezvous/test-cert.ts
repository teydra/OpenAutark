// A self-signed certificate for one host name, made with node:crypto alone (no openssl on every PC), for tests that speak
// real TLS on loopback. `trusted` lets this process trust it while a test runs, as a CA store would.
// Owns: these bytes. Never: used outside tests.

import { generateKeyPairSync, sign } from 'node:crypto';
import tls from 'node:tls';

const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...parts: Uint8Array[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const utc = (at: number) => der(0x17, Buffer.from(`${new Date(at).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));

export interface TestCert { cert: string; key: string }

export function certFor(host: string): TestCert {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ecdsaSha256 = seq(oid('2a8648ce3d040302'));
  const name = seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(host)))));
  const altName = seq(oid('551d11'), der(0x04, seq(der(0x82, Buffer.from(host)))));
  const day = 24 * 60 * 60_000;
  const body = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), ecdsaSha256,
    name, seq(utc(Date.now() - day), utc(Date.now() + day)), name,
    publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, seq(altName)),
  );
  const whole = seq(body, ecdsaSha256, der(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').replace(/(.{64})/g, '$1\n').trimEnd()}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}

/** Trusts `cert` beside the usual authorities until the returned function is called. */
export function trusted({ cert }: TestCert): () => void {
  const before = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...before, cert]);
  return () => tls.setDefaultCACertificates(before);
}

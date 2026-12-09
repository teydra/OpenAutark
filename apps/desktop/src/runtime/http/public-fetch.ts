// Public HTTPS only. DNS is checked in the socket's lookup, so the address it connects to is the one we checked.
// The next remote-only fetch (OAuth) reuses this; web.fetch still needs to reach LAN pages.
// Owns: the public-only HTTPS fetch, its address check and redirect rule. Never: reaches a private, loopback or link-local address, or writes to disk.
import { lookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

const privateRanges = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) privateRanges.addSubnet(ip, bits);

export function isPublicIPv4(ip: string): boolean {
  return isIP(ip) === 4 && !privateRanges.check(ip);
}

export function publicFetchUrl(input: string, allowQuery = false): URL {
  const url = new URL(input);
  if (url.hostname.startsWith('[')) throw new Error('Public downloads support IPv4 only.');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || (!allowQuery && url.search) || url.hash
      || isIP(url.hostname) || !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(url.hostname)
      || /[\u0000-\u0020\u007f\\]/.test(input)) {
    throw new Error('Use a public HTTPS URL without credentials, a custom port, or a fragment. User links may not contain a query.');
  }
  return url;
}

export type PublicFetch = (url: URL, maxBytes: number, signal: AbortSignal, authorization?: string) => Promise<Buffer>;

export const fetchPublicBytes: PublicFetch = async (url, maxBytes, signal, authorization) => {
  url = publicFetchUrl(url.href, true);
  const origin = url.origin; // a credential never follows a redirect to another origin
  for (let hop = 0; hop < 4; hop++) {
    const result = await readOnce(url, maxBytes, signal, url.origin === origin ? authorization : undefined);
    if (Buffer.isBuffer(result)) return result;
    url = publicFetchRedirect(url, result);
  }
  throw new Error('Too many download redirects.');
};

/** Permit same-origin GitHub API redirects to the replacement repo, with the original ref query. */
export function publicFetchRedirect(from: URL, location: string): URL {
  const to = new URL(location, from);
  const apiRedirect = from.origin === 'https://api.github.com' && to.origin === from.origin;
  const dest = publicFetchUrl(to.href, apiRedirect);
  if (dest.origin !== from.origin && !(from.hostname === 'github.com' && dest.hostname === 'codeload.github.com')) {
    throw new Error('The download redirects to another site. Use the final URL directly.');
  }
  return dest;
}

function readOnce(url: URL, maxBytes: number, signal: AbortSignal, authorization?: string): Promise<Buffer | string> {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      signal, agent: false, family: 4, // family 4 alone keeps Node off its dual-stack path
      headers: { 'User-Agent': 'OpenAutark-skill-install', 'Accept-Encoding': 'identity', ...(authorization ? { Authorization: authorization } : {}) },
      lookup: (hostname, _options, callback) => {
        lookup(hostname, { family: 4, all: true }, (error, addresses) => {
          if (error) return callback(error, '', 4);
          const address = addresses.find(({ address }) => isPublicIPv4(address));
          if (!address) return callback(new Error('Downloads require a public IPv4 address.'), '', 4);
          callback(null, address.address, 4);
        });
      },
    }, async (response) => {
      try {
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          resolve(response.headers.location);
          response.destroy();
          return;
        }
        if (status !== 200) throw new Error(`Download returned HTTP ${status}.`);
        if (Number(response.headers['content-length']) > maxBytes) throw new Error('Download exceeds its size limit.');
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of response as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > maxBytes) throw new Error('Download exceeds its size limit.');
          chunks.push(chunk);
        }
        resolve(Buffer.concat(chunks));
      } catch (error) {
        reject(error);
        response.destroy();
      }
    });
    req.on('error', reject).end();
  });
}

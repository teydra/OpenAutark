// Owns: /get/<id> serves exactly the R2 object that release-map.mjs names for that id; everything else is the static site.
// A release changes only release-map.mjs: uploading an object never changes what visitors get (no "newest file" and no
// fallback by existence, as the 29.11. worker does for the Mac DMG). Never: page copy, versions in text, GitHub.
import MAP from './release-map.mjs';

const TYPES = { exe: 'application/vnd.microsoft.portable-executable', apk: 'application/vnd.android.package-archive', zip: 'application/zip', dmg: 'application/x-apple-diskimage', AppImage: 'application/octet-stream', txt: 'text/plain; charset=utf-8' };

const unavailable = () => new Response('This download is temporarily not available. Please try again later: https://openautark.com/download/\n', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '3600', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

export function handler(map) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const m = /^\/get\/([a-z-]+)\/?$/.exec(url.pathname);
      if (!m || !Object.hasOwn(map, m[1]) || (request.method !== 'GET' && request.method !== 'HEAD')) return env.ASSETS.fetch(request);
      const { key, name, bytes } = map[m[1]];
      const head = await env.DOWNLOADS.head(key);
      // A missing object, or one that no longer has the reviewed size (overwritten), is never served.
      if (!head || head.size !== bytes) return unavailable();
      const headers = new Headers({
        'Content-Type': TYPES[name.split('.').pop()] || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Content-Length': String(head.size),
        'Accept-Ranges': 'bytes',
        ETag: head.httpEtag,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
        'Referrer-Policy': 'no-referrer',
      });
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
      // If-Range: a download resumed across a release switch must restart, not splice two versions together.
      const ifRange = request.headers.get('If-Range');
      const range = !ifRange || ifRange === head.httpEtag ? /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '') : null;
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, head.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), head.size - 1) : head.size - 1;
        if (start > end || start >= head.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${head.size}` } });
        const part = await env.DOWNLOADS.get(key, { range: { offset: start, length: end - start + 1 } });
        if (!part) return unavailable();
        headers.set('Content-Length', String(end - start + 1));
        headers.set('Content-Range', `bytes ${start}-${end}/${head.size}`);
        return new Response(part.body, { status: 206, headers });
      }
      const obj = await env.DOWNLOADS.get(key);
      if (!obj) return unavailable();
      return new Response(obj.body, { status: 200, headers });
    },
  };
}

export default handler(MAP);

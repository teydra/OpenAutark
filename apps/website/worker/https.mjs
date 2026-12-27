// Owns: sending a visitor of http://openautark.com and http://www.openautark.com on to the same address on https://.
// Never: anything on https. Its two routes (https.wrangler.jsonc) begin with http://, so the website, its downloads and every
// other name of the zone never reach this Worker and cost no call of it.
export default {
  async fetch(request) {
    const url = new URL(request.url);
    // Certificate checks come over http and must be answered there; https here would mean a wrong route, never a loop.
    if (url.protocol !== 'http:' || url.pathname.startsWith('/.well-known/acme-challenge/')) return fetch(request);
    url.protocol = 'https:';
    url.port = '';
    const read = request.method === 'GET' || request.method === 'HEAD';
    // One hour, so a browser forgets it soon should it ever have to go.
    return new Response(null, { status: read ? 301 : 308, headers: { Location: url.href, 'Cache-Control': 'public, max-age=3600' } });
  },
};

// A stand-in for the program, for test names only (jobs/deploy.mjs up --name gotcha-test --bare).
// With it, deployment and brake can be tried without the program itself. Every answer says where it came from.
export default {
  async fetch(request, env) {
    const row = await env.PUBLIC.prepare('SELECT count(*) AS n FROM d1_migrations').first();
    return new Response(`program: ${new URL(request.url).pathname}, ${row.n} migrations, key ${env.HASH_KEY ? 'there' : 'missing'}\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  },
  async scheduled() {},
};

/** A few files, so that there is something to look at. */
export async function bareFiles(env) {
  for (const key of ['home', 'busy', '404', '1', '7', '7.md', '7/1', 'index', 'robots.txt']) {
    await env.PAGES.put(key, `file: ${key}\n`, { httpMetadata: { contentType: 'text/plain; charset=utf-8', cacheControl: 'public, max-age=120' } });
  }
}

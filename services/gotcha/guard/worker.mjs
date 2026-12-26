// The brake for the open place: a tiny program of its own, started every minute by Cloudflare's timer.
// It has no public address and no `fetch`, because its token could also redirect other pages of the zone.
// So it must never share a program with something strangers can talk to.
import { ALIVE, applyBrake, decide, NOTE_META, readDecision } from './decide.mjs';
import { busyRule } from './rule-texts.mjs';

const API = 'https://api.cloudflare.com/client/v4';

export function caller(token, go = fetch) {
  const call = async (method, path, body, signal) => {
    const r = await go(API + path, { method, signal, body: body && JSON.stringify(body), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
    const answer = await r.json().catch(() => null);
    if (!r.ok || !answer || answer.success === false || answer.errors?.length) throw new Error(`${method} ${path.split('/').at(-1)} answered ${r.status}: ${JSON.stringify(answer?.errors ?? null).slice(0, 200)}`);
    return answer;
  };
  return {
    json: async (...a) => (await call(...a)).result,
    graphql: async (query, variables) => (await call('POST', '/graphql', { query, variables }, AbortSignal.timeout(20_000))).data,
  };
}

/** One look: read today's calls and rows, compare with the rule as it is, change it only when it differs. */
export async function look(env, { cf = caller(env.TOKEN), numbers, now = numbers?.now ?? new Date() } = {}) {
  const want = numbers ? decide({ ...numbers, now }) : await readDecision(cf.graphql, { account: env.ACCOUNT, script: env.SCRIPT, now });
  if (want.waiting) return { ...want, changed: false };
  const rule = busyRule({ name: env.SCRIPT, host: env.HOST });
  const set = await cf.json('GET', `/zones/${env.ZONE}/rulesets/phases/${rule.phase}/entrypoint`);
  const is = set?.rules?.find((r) => r.ref === rule.rule.ref);
  if (!is) throw new Error('the rule of the brake is missing: run guard/rules.mjs on');
  return applyBrake(env.PAGES, { want, now, closed: is.enabled }, async (open) => {
    if (is.enabled === !open) return false;
    await cf.json('PATCH', `/zones/${env.ZONE}/rulesets/${set.id}/rules/${is.id}`, { ...rule.rule, enabled: !open });
    return true;
  });
}

export default {
  async scheduled(event, env) {
    // Let errors reach Cloudflare: a partial switch must not look healthy.
    const done = await look(env);
    if (done.changed) console.log(`${done.open ? 'open again' : 'RESTS'}: ${done.why}`);
    // Last, so a failed run cannot look healthy. Only the real timer writes this, never a pretend count.
    await env.PAGES.put(ALIVE, JSON.stringify({ checked: new Date().toISOString() }), NOTE_META);
  },
};

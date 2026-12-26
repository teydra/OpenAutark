// Puts our rules into Cloudflare, one by one, and takes them out again. For the second stage (see README.md).
//   node guard/rules.mjs show | check | on | off --name gotcha      needs RULES_TOKEN (the setup token) in the environment
//   show   only reads, and tells what `on` would change       check   only reads, and tells what is there
// It never sends a whole list of rules: that would wipe out rules that others made.
import { pathToFileURL } from 'node:url';
import { client, names, option } from '../jobs/cloud.mjs';
import { robotsTxt } from '../src/legal.mjs';
import { FRONT } from './addresses.mjs';
import { setupRules } from './rule-texts.mjs';

const MODES = ['show', 'check', 'on', 'off'];

/** Is everything we want in what is there? Cloudflare adds fields of its own (id, version), they do not count. */
const holds = (is, want) => (want && typeof want === 'object'
  ? Boolean(is) && typeof is === 'object' && Object.keys(want).every((k) => holds(is[k], want[k]))
  : is === want);

/** What `on` has to do for one rule: { what: 'make' | 'renew' | 'same' | 'no room', rule, differs } */
function plan(set, is, phase, rule) {
  if (!is) return { what: phase === 'http_ratelimit' && set?.rules?.length ? 'no room' : 'make', rule };
  // The switch of the brake belongs to the guard. Setting up a second time must not open what it closed.
  const want = rule.ref.endsWith('_busy') ? { ...rule, enabled: is.enabled } : rule;
  const differs = Object.keys(want).filter((k) => !holds(is[k], want[k]));
  return { what: differs.length ? 'renew' : 'same', rule: want, differs };
}

/** One rule in one mode. Returns { word, more }: what was done, or with `show` what would be done. */
async function one(cf, zone, { phase, rule }, mode) {
  const sets = `/zones/${zone}/rulesets`;
  const set = await cf.json('GET', `${sets}/phases/${phase}/entrypoint`, undefined, { ok: [404] });
  const is = set?.rules?.find((r) => r.ref === rule.ref);
  if (mode === 'check') return { word: !is ? 'missing' : is.enabled ? 'on' : 'off' };
  if (mode === 'off') {
    if (is) await cf.json('DELETE', `${sets}/${set.id}/rules/${is.id}`);
    return { word: is ? 'deleted' : 'missing' };
  }
  const { what, rule: want, differs } = plan(set, is, phase, rule);
  if (mode === 'show') {
    const others = (set?.rules?.length ?? 0) - (is ? 1 : 0);
    const how = differs?.length ? `, differs in ${differs.join(', ')}` : '';
    return { word: { make: 'would make', renew: 'would renew', same: 'same', 'no room': 'NO ROOM' }[what], more: `${phase}, rules of others there: ${others}${set ? '' : ' (no list yet)'}${how}` };
  }
  if (what === 'no room') return { word: 'NO ROOM' };
  if (what === 'same') return { word: 'same' };
  if (what === 'renew') await cf.json('PATCH', `${sets}/${set.id}/rules/${is.id}`, want);
  else if (set) await cf.json('POST', `${sets}/${set.id}/rules`, want);
  else await cf.json('POST', sets, { name: 'default', kind: 'zone', phase, rules: [want] });
  return { word: what === 'renew' ? 'renewed' : 'made' };
}

/** One line for each rule. A rule that fails says so and does not hold up the others. */
export async function applyRules(cf, zone, list, mode) {
  if (!MODES.includes(mode)) throw new Error(`unknown mode "${mode}"`);
  const done = [];
  for (const item of list) {
    const { word, more } = await one(cf, zone, item, mode).catch((error) => ({ word: 'FAILED', more: error.message }));
    done.push(`${word.padEnd(11)} ${item.rule.ref}${more ? `   ${more}` : ''}`);
  }
  return done;
}

/** After `on` the front page may leave the program only when its rule really stands. Otherwise / would be empty. */
export const frontIsFile = (lines) => lines.some((l) => /^(made|renewed|same) +\S+_front\b/.test(l));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  if (!MODES.includes(mode)) { console.error('Usage: node guard/rules.mjs show|check|on|off --name <name>'); process.exit(2); }
  if (!process.env.RULES_TOKEN) { console.error('RULES_TOKEN is missing (the setup token, see guard/README.md)'); process.exit(2); }
  const n = names(option('name'));
  const login = client();
  const { zone } = await login.zone(n.zone);
  const rules = client({ token: () => process.env.RULES_TOKEN });
  const front = (await login.json('GET', `/zones/${zone}/workers/routes`)).find((r) => r.pattern === n.host + FRONT);
  const route = async (script) => {
    if (front && (front.script ?? null) !== script) await login.json('PUT', `/zones/${zone}/workers/routes/${front.id}`, script ? { pattern: front.pattern, script, request_limit_fail_open: true } : { pattern: front.pattern });
  };
  if (mode === 'off') await route(n.worker);
  const lines = await applyRules(rules, zone, setupRules({ name: n.name, host: n.host, robots: robotsTxt() }), mode);
  console.log(lines.join('\n'));
  if (mode === 'show') console.log(`${(front?.script ? 'would free' : 'same').padEnd(11)} ${n.host}${FRONT}   ${front ? 'the route of the front page, from the program to the file' : 'no such route'}`);
  if (mode === 'on' && frontIsFile(lines)) await route(null); // the front page is a file now, no program needed
  if (lines.some((l) => /^(FAILED|NO ROOM)/.test(l))) process.exitCode = 1;
}

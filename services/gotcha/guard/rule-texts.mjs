// The rules at Cloudflare that need a token from the dashboard, as plain data. Nothing here calls anything.
// Each carries a `ref` of its own. We find, change and delete only rules with our ref; all others stay untouched.
import { begins, FAST, filesExpression, NO_CRAWLERS } from './addresses.mjs';

const ref = (name, what) => `${name.replaceAll('-', '_')}_${what}`;
const ours = (host) => `http.host eq "${host}"`;

/** The switch of the brake: everything that is no file goes to /busy, before any program runs. */
export function busyRule({ name, host, enabled = false }) {
  return {
    phase: 'http_request_dynamic_redirect',
    rule: {
      ref: ref(name, 'busy'), enabled,
      description: `${name}: the brake. Switched by ${name}-guard only`,
      expression: `(${ours(host)} and not ${filesExpression()})`,
      action: 'redirect',
      action_parameters: { from_value: { status_code: 302, preserve_query_string: false, target_url: { value: `https://${host}/busy` } } },
    },
  };
}

// Programs that open an address only to show a small picture of it in a chat. They must not press our two-step addresses.
const PREVIEWS = ['Slackbot-LinkExpanding', 'Twitterbot', 'Discordbot', 'facebookexternalhit', 'WhatsApp', 'TelegramBot', 'LinkedInBot', 'SkypeUriPreview'];
// Words in robots.txt that no crawler sends as its name.
const ONLY_ROBOTS = ['Google-Extended', 'Applebot-Extended'];

/** The crawlers named in our robots.txt: one list for the polite and for the firm way. */
export const crawlersIn = (robots) => [...robots.matchAll(/^User-agent: *(\S+)/gim)].map((m) => m[1]).filter((n) => n !== '*' && !ONLY_ROBOTS.includes(n));

export function setupRules({ name, host, robots }) {
  const agents = [...crawlersIn(robots), ...PREVIEWS].map((a) => `lower(http.user_agent) contains "${a.toLowerCase()}"`).join(' or ');
  return [
    busyRule({ name, host }),
    {
      phase: 'http_request_transform',
      rule: {
        ref: ref(name, 'front'), enabled: true, description: `${name}: the front page is a file`,
        expression: `(${ours(host)} and http.request.uri.path eq "/")`,
        action: 'rewrite', action_parameters: { uri: { path: { value: '/home' } } },
      },
    },
    {
      // The free plan does not let a rule keep a file for less than two hours. So each file says itself for how long
      // (cache-control: public, max-age=120), and a file that says nothing is not kept.
      phase: 'http_request_cache_settings',
      rule: {
        ref: ref(name, 'cache'), enabled: true, description: `${name}: keep files as long as they say themselves`,
        expression: `(${ours(host)} and ${filesExpression()})`,
        action: 'set_cache_settings', action_parameters: { cache: true, edge_ttl: { mode: 'bypass_by_default' }, browser_ttl: { mode: 'respect_origin' } },
      },
    },
    {
      phase: 'http_request_firewall_custom',
      rule: {
        ref: ref(name, 'crawlers'), enabled: true, description: `${name}: crawlers and link previews stay out of the program`,
        expression: `(${ours(host)} and (${begins(NO_CRAWLERS)}) and (${agents}))`,
        action: 'block',
      },
    },
    {
      // The zone has room for one such rule, and it is ours. If somebody else's stands there, rules.mjs leaves it alone.
      phase: 'http_ratelimit',
      rule: {
        ref: ref(name, 'fast'), enabled: true, description: `${name}: more than 20 calls in 10 seconds from one address`,
        expression: `(${begins(FAST)})`,
        action: 'block',
        ratelimit: { characteristics: ['ip.src', 'cf.colo.id'], period: 10, requests_per_period: 20, mitigation_timeout: 10 },
      },
    },
    {
      phase: 'http_config_settings',
      rule: {
        ref: ref(name, 'agents'), enabled: true, description: `${name}: agents without a usual browser name may come in`,
        expression: `(${ours(host)})`,
        action: 'set_config', action_parameters: { bic: false },
      },
    },
  ];
}

// The headers a document in a frame of its own is answered with (an ```app mini-tool, a plugin's dashboard, its picture): its
// policy and, when that policy lets it reach nothing, the same for what a Content-Security-Policy does not speak of – peer
// connections, name lookups and where the frame itself goes, also from the frames it makes.
// Owns: that rule, for the runtime's HTTP server and the desktop's wf-sandbox:// protocol. Never: chooses the policy.

/** The sources a policy leaves for connections: its connect-src, else its default-src; undefined: it names neither. */
function connections(policy: string): string | undefined {
  const rules = new Map<string, string>();
  for (const rule of policy.split(';')) {
    const [name = '', ...sources] = rule.trim().split(/\s+/);
    if (!rules.has(name.toLowerCase())) rules.set(name.toLowerCase(), sources.join(' ').toLowerCase()); // the first of a name counts
  }
  return rules.get('connect-src') ?? rules.get('default-src');
}

/** `also`: addresses beside its own that the document loads from, as URL patterns. */
export function frameHeaders(policy: string, also: readonly string[] = []): Record<string, string> {
  return {
    'Content-Security-Policy': policy,
    ...(connections(policy) === "'none'" ? { 'Connection-Allowlist': `(${['response-origin', ...also.map((url) => `"${url}"`)].join(' ')})` } : {}),
  };
}

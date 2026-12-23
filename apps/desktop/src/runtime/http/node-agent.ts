// A dispatcher of Node's own fetch with options of ours (timeouts, how a name is looked up). undici is no dependency here, so its
// class is taken from the global dispatcher Node's fetch installs; the result goes into a request as `dispatcher`.
// Owns: that one way to the class. Never: sets the global dispatcher, or decides an option.

const NODE_DISPATCHER = Symbol.for('undici.globalDispatcher.1');

/** An agent of Node's fetch with `options`; undefined where this Node's fetch has no such class (the request then keeps the default). */
export function nodeAgent(options: object): object | undefined {
  try {
    void globalThis.Response; // loads Node's fetch module, which installs its global dispatcher
    const Agent = ((globalThis as Record<symbol, unknown>)[NODE_DISPATCHER] as { constructor?: unknown } | undefined)?.constructor;
    if (typeof Agent !== 'function' || !/^(?:Agent|EnvHttpProxyAgent)$/.test(Agent.name)) return undefined;
    const agent = new (Agent as new (options: object) => object)(options);
    return typeof (agent as { dispatch?: unknown }).dispatch === 'function' ? agent : undefined;
  } catch { return undefined; }
}
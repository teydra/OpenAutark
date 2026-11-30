// RPC contract part: `rpc.methods`, the list of what can be called, so a program or an AI needs no source file.
// Owns: this method's shape. Never: behaviour (rpc/handlers/rpc-methods.ts).

export interface RpcMethodInfo {
  name: string;
  /** The params as the contract writes them ('void' = none), with its named types spelled out in `types`. */
  params: string;
  note?: string;
  /**
   * What an agent's own `wf` (or a runtime.json token) needs: 'open', a security switch it passes like a tool call of its
   * kind, 'person' (the person's own step in every mode), 'person-secure' (in Secure mode), 'depends' (on the call's
   * params, e.g. a file path), 'none' (a method for people of the organisation only).
   */
  agent: string;
  /** A phone or browser reaches it only over a secure transport (the owner's window and every paired device call every method). */
  secure?: true;
  /** A chat's connector token (chats.connectExternal) reaches it too, only for its own chat. */
  connector?: true;
  /** A person of the organisation reaches it too ('ceo': only a CEO). */
  person?: 'member' | 'ceo';
}

export interface RpcMethodList {
  methods: RpcMethodInfo[];
  /** The named types those params use (with `match` only: the whole list would be long). */
  types?: Record<string, string>;
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Every method with its params. `match`: only names or notes holding this text, with the types they use spelled out. */
    'rpc.methods': { params: { match?: string } | void; result: RpcMethodList };
  }
}

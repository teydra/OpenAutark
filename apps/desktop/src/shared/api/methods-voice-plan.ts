// RPC contract part (STIMME 21.11.2026): the person's own phone hears a dictation itself at their ChatGPT plan. Handler:
// runtime/rpc/handlers/voice-plan.ts. Merged into Methods by module augmentation. Owns: this method shape. Never: behaviour.

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * My paired Android phone's copy of the ChatGPT plan login for its own dictation (it posts a take to the plan's
     * endpoint itself): the access token, the account id, when the token expires (ms), and the language hint this PC
     * would send for `language`; `hearing` (2.1.114): the plan's model that hears and its whole system text, for the better
     * words of a take (none: hearing again is off, or no model of the plan hears); `names`: the login's account terms, taken off the phone's own hearing (AccountFill.java). `fresh`: the phone's copy was rejected – the PC has Codex refresh it first. `proof`: the
     * phone's device key's Ed25519 signature (base64url) of the lines autark-plan-login, <deviceId> and <at> (handlers/voice-plan.ts planProofText), `at` its clock in ms.
     */
    'voice.planLogin': { params: { language?: string; fresh?: true; at: number; proof: string }; result: { token: string; accountId?: string; expiresAt: number; names: string[]; language?: string; hearing?: { model: string; system: string } } };
    /**
     * 18.1.15: my paired Android phone's pass for the live line at Deepgram, which it opens itself: the address (with this PC's language
     * hint), what it signs in with and when our app stops using it (ms, ten minutes). `scheme` 'Bearer': a short pass Deepgram gave
     * (a key with the role Member or higher). 'Token': Deepgram refused the pass (403), so the phone gets the Deepgram key itself;
     * the ten minutes bind only our app, the key does not expire (after a lost phone, renew it at Deepgram). `proof`: as for
     * voice.planLogin, over the lines autark-live-login, <deviceId> and <at>. unavailable: no Deepgram key hears here now.
     */
    'voice.liveLogin': { params: { language?: string; at: number; proof: string }; result: { url: string; token: string; scheme: 'Bearer' | 'Token'; expiresAt: number } };
  }
}

export {};

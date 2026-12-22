// The terms the person accepts before they use Autark on a PC (owner 19.12.2026, #115): the app's short version of the
// website's pages (apps/website/src/pages/terms.mjs, privacy.mjs) – what stands here must also be true there.
// A new TERMS_VERSION asks everyone once again. Owns: the words and the method shapes. Never: stores or draws anything.

/** Raise only when the terms change in substance (Stanislaus 22.12.2026: "es braucht nicht bei jedem Update einen, dass
 *  man den Autark-Nutzungsrichtlinien zustimmt"): the stored answer holds this number and its time, no app version, so an
 *  app update never asks. */
export const TERMS_VERSION = 1;
export const TERMS_URL = 'https://openautark.com/terms/';
export const TERMS_PRIVACY_URL = 'https://openautark.com/privacy/';

/** The card's paragraphs, in order. */
export const TERMS: ReadonlyArray<{ title: string; text: string }> = [
  { title: 'You are responsible', text: 'Autark’s agents act for you, with the access you give them. They can make mistakes. What you and they do with Autark is your responsibility: check what matters and keep backups.' },
  { title: 'No warranty, no liability', text: 'Autark is free, open-source software and comes as it is. As far as the law allows, its makers are not liable for damage from using it. Rights the law guarantees you stay yours.' },
  { title: 'Your data', text: 'Autark runs on your computer, and your chats and files are stored there. What an agent needs for its work goes to the AI providers and services you connect. Our server helps your devices find each other; what it passes on between them is end-to-end encrypted. We receive an anonymous usage count, which you can switch off, the feedback you send, and skills and notes your agents share in the public library.' },
];

export interface TermsState {
  accepted: boolean;
  /** When this PC's person accepted the version in force. */
  at?: number;
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Whether the terms in force were accepted on this PC (once for all its companies). */
    'terms.state': { params: void; result: TermsState };
    /** The person accepts them at this PC. Person sessions only. */
    'terms.accept': { params: { version: number }; result: TermsState };
  }
}

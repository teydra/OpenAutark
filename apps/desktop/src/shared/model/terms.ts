// The terms a person accepts once before they use Autark, on whichever of their devices comes first (19.12.2026, #115;
// 2.1.118): the app's short version of the website's pages (apps/website/src/pages/terms.mjs, privacy.mjs) – what stands
// here must also be true there. A new TERMS_VERSION asks everyone once again.
// Owns: the words and the method shapes. Never: stores or draws anything.

/** Raise only when the terms change in substance: the stored answer holds this number and its time, no app version, so an
 *  app update never asks. */
export const TERMS_VERSION = 1;
export const TERMS_URL = 'https://openautark.com/terms/';
export const TERMS_PRIVACY_URL = 'https://openautark.com/privacy/';

/** The card's paragraphs, in order. */
export const TERMS: ReadonlyArray<{ title: string; text: string }> = [
  { title: 'You are responsible', text: 'Autark’s agents act for you, with the access you give them. They can make mistakes. What you and they do with Autark is your responsibility: check what matters and keep backups.' },
  { title: 'No warranty, no liability', text: 'Autark is free, open-source software and comes as it is. As far as the law allows, its makers are not liable for damage from using it. Rights the law guarantees you stay yours.' },
  { title: 'Your data', text: 'Autark runs on your computer, and your chats and files are stored there. What an agent needs for its work goes to the AI providers and services you connect. Our server helps your devices find each other; what it passes on between them is end-to-end encrypted. We receive an anonymous usage count (the Android app has a switch for it, the computer has none), the feedback you send, and skills and notes your agents share in the public library.' },
];

/** One person's acceptance as it is stored and travels: which terms, and when (0: not known). */
export interface TermsRecord { version: number; at: number }

/** Whether the calling person accepted the terms, as far as this PC knows. */
export interface TermsState {
  accepted: boolean;
  /** When they accepted the version in force. */
  at?: number;
  /** For a phone: the version they accepted, also an older one – the phone's page may bring other terms than this PC. */
  version?: number;
  /**
   * For a phone: whose answer this is (their id in the company). Absent: this PC cannot tell – another PC of theirs has
   * not said yet, or the app here is older than 2.1.118 – and the phone asks nobody.
   */
  person?: string;
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Whether the calling person accepted the terms in force: this PC's own, or whose phone calls. */
    'terms.state': { params: void; result: TermsState };
    /** The calling person accepts them, for themselves only: at this PC, or on their phone (the version its page shows). */
    'terms.accept': { params: { version: number }; result: TermsState };
  }
}

// What Settings › Models shows about the AI text feed (runtime/texts/service.ts): a read-only status, nothing a client can change.
// Owns: the shape. Never: text content – only paths, versions and plain reasons.

export interface TextFeedStatus {
  /** Whether this runtime looks at the feed at all (a build from source, a demo and a stopped service do not). */
  active: boolean;
  /** A look is in progress now. */
  running: boolean;
  /** The last look (ms since epoch), the last good one, and why the last one failed (one short plain line). */
  checkedAt?: number;
  okAt?: number;
  error?: string;
  /** The texts in force that the feed brought – newer than the ones this app ships – with their versions. */
  feed: Array<{ path: string; v: number }>;
  /** How many texts the app ships (the feed may bring newer ones of the prompts and skills among them). */
  shipped: number;
  /** The feed's own cache: objects and bytes. */
  cache: { files: number; bytes: number };
}

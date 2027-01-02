// Identifier helpers shared by every layer.
// Owns: the id format. What an agent names (chats, agents, tasks, people …) is `<prefix>_<8 random>` (`ch_7f3kq9xm`,
// owner 13.11.2026: short, one name everywhere); bulk records nobody names (messages, runs, run items, wakes, tokens …)
// keep `<prefix>_<time><random>`, lexicographically time-sortable. 8 random characters keep two PCs that create offline
// from colliding (32^8 ≈ 10^12).
// Never: depends on Node, DOM or Electron APIs other than the global Web Crypto.
// 04.12.2026: TASK_REF also finds a task's stamp (new tasks get `user.device.counter` ids, A5).

export type IdPrefix =
  | 'sp' // space (company, brand, private …)
  | 'ag' // agent
  | 'ch' // conversation (chat)
  | 'msg' // message
  | 'task'
  | 'sch' // schedule
  | 'wk' // wake
  | 'wt' // what an agent waits for (runtime/waits)
  | 'kn' // knowledge item
  | 'acc' // provider account
  | 'line' // the owner's unsent task line (runtime/tasks/draft.ts)
  | 'run' // agent run (one turn or a chain of turns)
  | 'ri' // run item (tool call, effect …)
  | 'apr' // approval
  | 'sec' // secret
  | 'dev' // device
  | 'fb' // feedback report
  | 'cu' // customization request
  | 'tok' // access token (PWA / peer)
  | 'up' // upload session
  | 'spd' // spend ledger entry
  | 'src' // knowledge source (KS1: a folder, file or bundled corpus)
  | 'sdoc' // document of a knowledge source (KS1)
  | 'area' // knowledge area (KS1)
  | 'sjob' // embedding job of knowledge sources (KS1)
  | 'ref' // reference of a person's words, reasons or corrections (F-52, runtime/references)
  | 'rdr' // representation draft request (F-52)
  | 'call' // live call of a chat (runtime/calls)
  | 'rts' // realtime speech session of a call (runtime/calls/realtime)
  | 'per' // a person of the organisation other than the owner (F-52, runtime/people)
  | 'cev' // calendar row: an event or a to-do's time block (B-041, runtime/calendar)
  | 'cal' // connected calendar source: ICS link or Google (B-041, runtime/calendar/sources)
  | 'sgr' // split group: one agents.split call (B-057, runtime/splits)
  | 'spl' // split: one part of a split group (B-057, runtime/splits)
  | 'rec' // the recording of a call (runtime/calls/recording.ts)
  | 'cm' // a cloud machine this PC started (runtime/cloud/machines.ts)
  | 'cj' // a job of a cloud machine (runtime/cloud/jobs.ts)
  | 'ep' // a tagged range of the history (runtime/ranges): an agent names it to open it
  | 'req'; // UI request/session nonce (also in opaque frames and plain-HTTP phone pages)

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32, lowercase

function encodeTime(ms: number): string {
  let out = '';
  let value = Math.max(0, Math.floor(ms));
  for (let i = 0; i < 9; i++) {
    out = ALPHABET[value % 32] + out;
    value = Math.floor(value / 32);
  }
  return out;
}

function randomPart(length: number): string {
  const bytes = new Uint8Array(length);
  (globalThis as unknown as { crypto: { getRandomValues(array: Uint8Array): Uint8Array } }).crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) out += ALPHABET[byte % 32];
  return out;
}

/** Prefixes of what agents and people name – these ids are short. */
const SHORT: ReadonlySet<IdPrefix> = new Set<IdPrefix>(['sp', 'ag', 'ch', 'wt', 'task', 'sch', 'kn', 'acc', 'sec', 'src', 'area', 'per', 'cev', 'cal', 'call', 'sgr', 'spl', 'ep', 'cm', 'cj']);

/** Creates a new id: `ch_7f3kq9xm` for what agents name, else time-sortable `msg_01jab3k9z7mx2c4q`. */
export function newId(prefix: IdPrefix, now: number = Date.now()): string {
  return SHORT.has(prefix) ? `${prefix}_${randomPart(8)}` : `${prefix}_${encodeTime(now)}${randomPart(8)}`;
}

/** When a time-sortable id was made (`newId` of a message, a run …); undefined for a short id or one made from a hash. */
export function madeAt(id: string): number | undefined {
  const time = /^[a-z]+_([0-9a-hjkmnp-tv-z]{9})[0-9a-hjkmnp-tv-z]{8}$/.exec(id)?.[1];
  return time ? [...time].reduce((value, char) => value * 32 + ALPHABET.indexOf(char), 0) : undefined;
}

/** True when `value` looks like an id with the given prefix. */
export function isId(value: unknown, prefix?: IdPrefix): value is string {
  if (typeof value !== 'string' || value.length > 64) return false;
  const match = /^([a-z]{2,4})_[0-9a-z]{8,40}$/.exec(value);
  return Boolean(match && (!prefix || match[1] === prefix));
}

/**
 * A task's id written in text (rebuild tasks P6): "I started task_ab12cd34", a wait "after task_…". It finds candidates only –
 * whether one is a task is the task store's answer (the chat draws a chip only for a task that exists, ui/tasks/task-refs.ts;
 * a wait checks each). 04.12.2026 (A5, tasks take stamps): a stamp `u.d.c` standing alone ("1.3.58") is a candidate too – not
 * inside a longer dotted run ("1.2.3.4", "v1.2.3"), a sentence's closing period allowed; a version number like "2.1.332" is
 * one as well, so every reader keeps it text unless a task has that id. Global: use it with match/matchAll/replace only.
 */
export const TASK_REF = /\btask_[0-9a-z]{8,40}\b|(?<![\w.])[1-9]\d{0,8}\.\d{1,9}\.[1-9]\d{0,14}(?!\w|\.\d)/g;

/** The fixed member id of the human owner (the CEO). */
export const HUMAN_ID = 'human';
/** Author id used for system/status lines. */
export const SYSTEM_ID = 'system';

// Piece B. The world for the lines that reach a part which stays with a chat: the real chain of integration/world.ts (chats,
// delivery, wakes, dispatcher, turns) with the real deltas. The split service is a small stand-in here, on the real stays.ts
// and stay-end.ts: it starts a part that has something to read and keeps its bookmark, nothing else. With `real` it is the
// app's own service (splits/service.ts), wired as compose/splits.ts does.
// Owns: this rig (stay-mail*.test.ts). Never: assertions; real timers, engines or a network.

import { AttachmentTexts } from '../../../src/runtime/context/attachments.ts';
import { buildDelta } from '../../../src/runtime/context/delta.ts';
import type { SplitRunEnd, SplitService } from '../../../src/runtime/contracts/splits.ts';
import { recoveryRuns } from '../../../src/runtime/splits/reconcile.ts';
import { SplitServiceImpl } from '../../../src/runtime/splits/service.ts';
import { endStay, readAlong } from '../../../src/runtime/splits/stay-end.ts';
import { beginStay, quietAt, startStay, stayOf, stays, turnRead } from '../../../src/runtime/splits/stays.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { agent, tick } from '../chat/harness.ts';
import { boot, type Brain, type TurnContext, type World } from '../integration/world.ts';

export const TOM = 'ag_tom';
export const PART = 'sp_report';
export const TITLE = 'The report';

/** Where a turn ran: the agent's main lane or the lane of the part. */
export type Lane = 'main' | 'part';
/** A line's text as one turn got it: in its input, or steered into it while it ran. */
export interface Given { lane: Lane; how: 'input' | 'steer'; runId: string }

const laneOf = (reason?: string): Lane => (reason === 'split' ? 'part' : 'main');

export interface MailWorld extends World {
  /** How the turns of the part ended, as the split service heard it. */
  ends: SplitRunEnd[];
  /** Every turn that got a line with these words, in order. One entry = one answer. */
  got(words: string): Given[];
  /** The part's engine takes a steered line: false = it does not (the last moment of a turn). */
  steers: { takes: boolean };
  /** The part comes to stay with this chat, as at the end of the turn that split it. */
  stays(conversationId: string, at?: { taskId?: string; read?: number }): void;
  /** Its origin ends it for good, or lets go of its place. */
  ends_(): void;
  /** The split service's look for parts with something to do. */
  look(): void;
  says(conversationId: string, body: string, more?: Partial<Parameters<World['chats']['send']>[0]>): ReturnType<World['chats']['send']>;
  answers(lane: Lane): number;
}

/** The app's own split service on this world (compose/splits.ts); no part here has a worktree. */
function realSplits(w: MailWorld): void {
  const { services, dispatcher } = w;
  const none = async () => { throw new Error('no worktrees here'); };
  w.db.run("INSERT OR IGNORE INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Tom', '{}', 'human', 0, 0)", [TOM]);
  const splits = new SplitServiceImpl({
    db: w.db, bus: w.bus, clock: w.clock, log: services.log, repo: new SplitRepo(w.db), runs: w.runs, wakes: w.wakes, org: services.org,
    dispatcher: () => dispatcher, services: () => services,
    worktrees: { canIsolate: async () => 'no worktrees here', open: none, finish: none, merge: none, sweep: async () => {} },
  });
  services.splits = splits;
  dispatcher.onLaneFree(() => splits.pump());
  splits.watch();
  splits.reconcile();
}

/** One start of the runtime; `last`: again on the database and clock of an earlier one. `live: false`: not started yet; `real`: see the header. */
export function mail(brain: Brain, options: { last?: World; agents?: Agent[]; live?: false; real?: true } = {}): MailWorld {
  const { last } = options;
  const w = boot({ agents: options.agents ?? [agent(TOM, 'Tom')], brain, ...(last ? { db: last.db, clock: last.clock } : {}) }) as MailWorld;
  const { services, dispatcher, engine } = w;
  const settings = services.settings.get();
  services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
  const texts = new AttachmentTexts(() => services);
  services.context.delta = (input) => buildDelta(services, texts, input);

  w.ends = [];
  w.steers = { takes: true };
  const steered: Array<{ runId: string; text: string }> = [];
  engine.steer = async (runId, text) => {
    if (w.steers.takes) steered.push({ runId, text });
    return w.steers.takes;
  };
  const reasonOf = (runId: string) => services.runs.get(runId)?.trigger;
  w.got = (words) => [
    ...w.turns.filter((turn) => turn.input.includes(words)).map((turn): Given => ({ lane: laneOf(turn.reason), how: 'input', runId: turn.runId })),
    ...steered.filter((one) => one.text.includes(words)).map((one): Given => ({ lane: laneOf(reasonOf(one.runId)), how: 'steer', runId: one.runId })),
  ];
  w.answers = (lane) => w.turns.filter((turn) => laneOf(turn.reason) === lane).length;

  const paused = (taskId?: string) => { const task = taskId ? services.tasks.get(taskId) : undefined; return Boolean(task && isPaused(task)); };
  const pump = () => {
    for (const stay of stays(w.db)) if (!quietAt(w.db, stay) && !paused(stay.taskId)) dispatcher.startSplit({ agentId: stay.agentId, splitId: stay.splitId });
  };
  if (options.real) realSplits(w);
  else services.splits = {
    turnFor: (splitId) => {
      const stay = stayOf(w.db, splitId);
      return stay && {
        splitId, groupId: 'sg_1', idx: 1, of: 1, title: TITLE, parentRunId: 'run_parent', parentThread: MAIN_THREAD, context: 'brief', firstTurn: false,
        parentConversationId: stay.conversationId, ...(stay.taskId ? { parentTaskId: stay.taskId } : {}),
      };
    },
    inputFor: (splitId) => startStay(services, splitId),
    onSplitRunEnd: (splitId, end) => {
      w.ends.push(end);
      if (end.status === 'failed' && end.retryable) return; // its bookmark stays: the same lines again
      const stay = turnRead(services, splitId, end.read, 'rests');
      if (stay) readAlong(services, stay);
    },
    pump, reconcile: pump,
    afterParentTurn() {}, markGathered() {}, stop: () => 0, list: () => [], results: () => '', get: () => undefined, pendingResults: () => undefined,
    create() { throw new Error('not here'); },
  } satisfies SplitService as SplitService;
  if (!options.real) dispatcher.onLaneFree(pump);
  // As main.ts starts: a part's cut run is no news for the agent.
  const recover = services.ownership.recover.bind(services.ownership);
  services.ownership.recover = (input = {}) => recover({ ...input, interruptedRuns: recoveryRuns(services.runs, input.interruptedRuns ?? []) });

  w.look = () => { if (options.real) services.splits!.pump(); else pump(); };
  w.stays = (conversationId, at = {}) => { beginStay(services, { splitId: PART, agentId: TOM, conversationId, ...at }); };
  w.ends_ = () => { endStay(services, PART, TITLE); };
  w.says = (conversationId, body, more = {}) => services.chats.send({ conversationId, authorId: 'human', body, ...more });
  if (options.live !== false) { w.start(); w.look(); }
  return w;
}

/** The part came to stay in this chat a while ago and rests: its first turn there is over. */
export async function atRest(w: MailWorld, conversationId: string, at: { taskId?: string; read?: number } = {}): Promise<void> {
  w.stays(conversationId, at);
  w.look();
  await w.settle();
  w.turns.length = 0;
  w.ends.length = 0;
}

/** Holds each turn that starts until it is let go, so that something can happen while it works. */
export function held(answer = 'Done.') {
  const waiting: Array<{ turn: TurnContext; go: () => void }> = [];
  const brain: Brain = (turn) => new Promise((resolve) => { waiting.push({ turn, go: () => resolve({ text: answer }) }); });
  return {
    brain, waiting,
    /** The turn of this lane that works now, as soon as it does. */
    async on(lane: Lane) {
      for (let i = 0; i < 60; i++) {
        const one = waiting.find(({ turn }) => laneOf(turn.reason) === lane);
        if (one) return one;
        await tick();
      }
      throw new Error(`no turn works on the ${lane} lane`);
    },
    async letGo(lane: Lane) {
      const one = await this.on(lane);
      waiting.splice(waiting.indexOf(one), 1);
      one.go();
    },
  };
}

/** A few turns of the event loop: deliveries, folds and turns that begin; nothing has to end. */
export async function beats(count = 25): Promise<void> { for (let i = 0; i < count; i++) await tick(); }

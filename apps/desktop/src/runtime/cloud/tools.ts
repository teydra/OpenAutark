// The agents' two tools for a cloud machine: cloud.run gives it one whole job, cloud.job shows or ends one. No tool of the
// PC reaches the machine, and these take no environment and no `device`: what goes there is the script and the files the
// call names, nothing else. Before anything is kept they are checked: a secret:// handle, a stored secret or a key by its
// shape is refused, in a program, a database or a tar as in a text (not inside a compressed archive), and so is a file out
// of an Autark data folder, a login folder or a browser profile (the kept folders of files/delete-zones.ts). What was
// checked is copied, and the copy is what goes (cloud/files.ts). Which machine takes it, the line decides (cloud/line.ts);
// only `after` binds a job to one, the machine where the files of an earlier job lie. Whether a further machine is worth its
// start the agent decides (machine: "new", cloud/further.ts), from the plain facts in the answer to a job that has to wait.
// Owns: the tools' texts, these checks, and a job's row as an agent gives it. Never: sends anything, or runs what came back.

import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { newId } from '../../shared/ids.ts';
import { CLOUD_FACTS, jobWakeKey, OPEN_JOB, replaced, shown, type CloudFile, type CloudJob, type CloudMachine } from '../../shared/model/cloud-machine.ts';
import { findKeys } from '../../shared/secrets/token-patterns.ts';
import { CLOUD_TEXT, furtherText, jobReport, jobText, machinesText, machineText, startOverText } from '../../shared/text/cloud-text.ts';
import { cloudWaitWords } from '../../shared/text/wait-words.ts';
import { ALL_STOPPED, stopWords, workStopSignal } from '../agents/work-stop.ts';
import { clockText, profileZone, stampText } from '../context/time.ts';
import type { CloudService } from '../contracts/cloud.ts';
import { zoneRefusal } from '../files/delete-zones.ts';
import { PART_WAITS } from '../tools/builtin/background.ts';
import { resolvePath } from '../tools/builtin/files.ts';
import { zonesFor } from '../tools/builtin/files-delete.ts';
import { clip, defineTool } from '../tools/builtin/util.ts';
import { failure, text, type ToolContext, type ToolDef } from '../tools/types.ts';
import { startsWork } from '../tools/work-task.ts';
import { CloudError } from './channel.ts';
import { plainName } from './files.ts';
import { JobOver } from './job-faults.ts';

const MB = 1024 * 1024;
const MAX_SCRIPT = 100_000;
const MAX_FILES = 20;
/** What goes along with one job: measured up to 7.4 MB a message, about 10 s each. */
const FILE_BYTES = 25 * MB;
const DEFAULT_MINUTES = 30;
const MAX_MINUTES = 240;
const OUTPUT_BYTES = 30_000;
/** Text is checked in pieces, so that a large file does not hold up everything else here; a key at a seam stands whole in the next piece. */
const PIECE = MB;
const SEAM = 5_000;

/** Four letters or more with a NUL beside each are UTF-16 of either order, a whole file or a value in a database or a program: they come
 *  back without those NULs, one between two runs. Byte by byte, because a pattern gives up on one run of 12 MB. */
function wideText(bytes: Buffer): string {
  const letter = (at: number) => { const byte = bytes[at]; return (byte >= 0x20 && byte < 0x7f) || byte === 9 || byte === 10 || byte === 13; };
  const out = Buffer.allocUnsafe(bytes.length); // a run gives back less than it takes
  let length = 0;
  for (let at = 0; at < bytes.length;) {
    let end = at;
    while (letter(end) && bytes[end + 1] === 0) end += 2;
    if (end - at < 8) { at += 1; continue; }
    for (; at < end; at += 2) out[length++] = bytes[at];
    if (letter(at)) out[length++] = bytes[at++]; // the last one of the other order has its NUL before it
    out[length++] = 0;
  }
  return out.toString('latin1', 0, length);
}

/** What of `body` may not go to the machine: undefined when nothing was found. */
async function secretIn(body: string, redact: (text: string) => string): Promise<string | undefined> {
  if (body.includes('secret://')) return 'a secret:// handle, which only works on this PC';
  for (let at = 0; at < body.length || at === 0; at += PIECE) {
    const piece = body.slice(Math.max(0, at - SEAM), at + PIECE);
    const [key] = findKeys(piece, { apps: false });
    if (key) return `what looks like a key (${key.name})`;
    if (redact(piece) !== piece) return 'a value from the secrets catalog';
    if (at + PIECE < body.length) await new Promise((resolve) => { setImmediate(resolve); });
  }
  return undefined;
}

/** Every way a file's bytes can be text, whatever the file is: a tar or a database holds keys as readable as a text does. */
function* textsOf(bytes: Buffer): Generator<string> {
  yield bytes.toString('utf8');
  if (bytes.includes(0)) yield wideText(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) yield bytes.toString('utf16le'); // with the letters wideText leaves out
}

class Refused extends Error {}
const refuse = (message: string): never => { throw new Refused(message); };
const noSecrets = (where: string, what: string): never => refuse(`A cloud machine gets no secrets: ${where} holds ${what}. Nothing was sent. The job has to do without it.`);

/** The files as they are now, read and checked. */
async function readFiles(ctx: ToolContext, given: readonly string[]): Promise<Array<{ name: string; path: string; bytes: Buffer }>> {
  const zones = zonesFor(ctx);
  const out: Array<{ name: string; path: string; bytes: Buffer }> = [];
  let room = FILE_BYTES;
  for (const one of given) {
    const full = resolvePath(ctx, one);
    const real = await realpath(full).catch(() => refuse(`There is no file ${full}.`)); // a link is judged by what it leads to
    const facts = await stat(real);
    if (!facts.isFile()) refuse(`${full} is no file; a folder goes as one archive.`);
    const kept = zoneRefusal(real, zones);
    if (kept) refuse(`This file does not go to a cloud machine: ${kept}.`);
    const name = path.basename(full);
    if (!plainName(name)) refuse(`"${name}" is no name every system takes; a copy under a plain name goes.`);
    if (out.some((file) => file.name.toLowerCase() === name.toLowerCase())) refuse(`Two files are called ${name}; they would lie in one folder there.`);
    room -= facts.size;
    if (room < 0) refuse(`The files are larger than ${FILE_BYTES / MB} MB together. The machine fetches larger ones itself from the internet.`);
    const bytes = await readFile(real);
    for (const body of textsOf(bytes)) {
      const secret = await secretIn(body, (value) => ctx.services.secrets.redact(value));
      if (secret) noSecrets(name, secret);
    }
    out.push({ name, path: full, bytes });
  }
  return out;
}

/** Times as the texts for an agent write them. */
function clockOf(ctx: ToolContext): (at: number) => string {
  const zone = profileZone(ctx.services); const now = ctx.services.clock.now();
  return (at) => stampText(at, zone, now);
}

/** The machine a job is for: the one that ran `after`, with the session that has its files, else the one that is free first. With
 *  `more` it may be one that cannot work now, as long as a further one can start. */
async function machineFor(ctx: ToolContext, cloud: CloudService, after?: string, more = false): Promise<{ machine: CloudMachine; session?: string }> {
  const earlier = after === undefined ? undefined : cloud.jobs.get(after);
  if (after !== undefined && !earlier) refuse(`There is no cloud job ${clip(after, 40)} here; the last 20 are kept. Nothing was sent.`);
  if (earlier && earlier.agentId !== ctx.agent.id) refuse(`${earlier.id} is the job of ${ctx.services.org.get(earlier.agentId)?.name ?? 'another agent'}; after names a job of mine. Nothing was sent.`);
  if (earlier && earlier.sentAt === undefined) refuse(`${earlier.id} ${OPEN_JOB.has(earlier.state) ? 'has not started yet, so no machine has its files' : 'never ran, so it left no files'}. Nothing was sent. One script can do both.`);
  const pick = () => (earlier ? cloud.machines.get(earlier.machine) : cloud.jobs.line.first());
  let machine = pick();
  if (machine?.state === 'failed' && machine.session) { await cloud.machines.check(machine.id); machine = pick(); } // it may be back
  if (earlier && (!machine || replaced(earlier, machine))) refuse(`The files of ${earlier.id} are out of reach: its machine is gone or was started anew. Nothing was sent; without after the job goes to any machine and sets itself up.`);
  if (!machine) return refuse(CLOUD_TEXT.none);
  const clock = clockOf(ctx);
  if ((machine.off !== undefined || ['failed', 'signed_out', 'limit'].includes(shown(machine, 0, ctx.services.clock.now()))) && !(more && !cloud.further.refusal(clock))) {
    refuse(`${machineText({ ...machine, jobs: [] }, clock)}. Nothing was sent; the person sees it in Settings › Devices.`);
  }
  return { machine, session: earlier && (earlier.session ?? machine.session) };
}

/** Where a job goes and what stands before it, as its agent reads it. */
function goesText({ jobs, machines }: CloudService, id: string): string {
  const open = jobs.open(); const job = jobs.get(id)!;
  if (!open.some((one) => one.id === id)) return jobText(job);
  const { machine, before } = jobs.line.stands(id, open);
  const then = (words = '') => (before ? `, after the ${before === 1 ? 'job' : `${before} jobs`} ${words}before it` : '');
  if (machine === undefined) return `waits for the first free cloud machine${then('waiting ')}`;
  return `goes to ${job.after ? `${machines.get(machine)?.name}, where ${job.after} ran` : machines.list().length > 1 ? machines.get(machine)?.name : 'the cloud machine'}${then()}`;
}

type Start = ReturnType<CloudService['further']['start']>;
/** The machine that comes for a job, kept with it: how its start ends, the agent reads there also after this answer. */
const expected = (start: Start): CloudJob['further'] => ('machine' in start ? { id: start.machine.id, name: start.machine.name, at: start.machine.startedAt } : undefined);

/** What came of a start an agent asked for, once its window got through or was refused. What is said here is not told again. */
async function startText(ctx: ToolContext, { further, jobs }: CloudService, start: Start, id: string): Promise<string> {
  if ('none' in start) return start.none;
  const now = await further.settled(start.machine, ctx.signal);
  if (now?.state === 'starting') return `${now.name} is starting; if no job waits when its turn comes, its start is called off.`;
  if (now?.state === 'ready') return `${now.name} is ready.`;
  const over = startOverText(jobs.get(id) ?? {});
  jobs.expects(id);
  return now ? `${now.name} did not start: ${machineText({ ...now, jobs: [] }, clockOf(ctx))}. The job stays in the line.` : over || `The start of ${start.machine.name} was called off.`;
}

/** The facts for an agent whose job only waits: the machines now, and what a further one costs when it can have one. */
function waitText(ctx: ToolContext, { jobs, further }: CloudService, how: string, id?: string): string {
  const open = jobs.open(); const counts = jobs.line.counts(open);
  const waits = id === undefined ? counts.waiting > 0 : open.some((job) => job.id === id && !job.after && jobs.line.waits(job));
  if (!waits) return '';
  return `${machinesText(counts)}${further.refusal(clockOf(ctx)) ? '' : ` ${furtherText(how, further.startSeconds())}`}`;
}

const cloudRun = defineTool<{ script: string; name?: string; files?: string[]; results?: string[]; minutes?: number; after?: string; machine?: 'new' }>({
  name: 'cloud.run',
  description: `Gives a cloud machine of this PC one whole job: a bash script for Linux. The call answers at once; when the job ends, its exit code and the end of its output come by themselves to whoever started it: my main turn is woken with them, a part of me reads them at its next step or waits for them. One job is one script – install, build, test, print what came out – never single commands, because each job takes some seconds before it starts. A machine runs one job at a time; all agents share the machines, and the first free one takes the oldest waiting job. When mine has to wait, the answer says how many stand before it and what a further machine costs; machine: "new" starts one. The machine is no PC of the company: it has no company files, no logins and no secrets, and all that a job holds passes through Claude's cloud and stays in that session. Software and data the job needs it fetches from the internet, or files brings them. Its disk stays between jobs (HOME), running programs do not; but the next job may land on another machine, where HOME is empty, so a script sets up what it needs, or after names the job whose files it builds on. The person starts the first machine in Settings › Devices.`,
  inputSchema: {
    type: 'object',
    properties: {
      script: { type: 'string', minLength: 1, maxLength: MAX_SCRIPT, description: 'The whole bash script. It runs in a new empty folder that holds the files. What matters it prints last: the last of it (at most 1,800 characters) comes back by itself, cloud.job shows more.' },
      name: { type: 'string', maxLength: 60, description: 'A few words the person sees, e.g. "Build the website".' },
      files: { type: 'array', items: { type: 'string' }, maxItems: MAX_FILES, description: `Paths of files on this PC that go along, at most ${FILE_BYTES / MB} MB together. Only what the job needs: they leave this PC. No check sees into a compressed archive, so .env and key files stay out of one.` },
      results: { type: 'array', items: { type: 'string' }, maxItems: MAX_FILES, description: 'Names of files the script leaves in its folder that I want back, e.g. "report.pdf"; at most 5 MB together. They land in cloud/<job>/ of the workspace.' },
      minutes: { type: 'integer', minimum: 1, maximum: MAX_MINUTES, description: `How long it may take; then it is stopped and counts as failed. Default ${DEFAULT_MINUTES}.` },
      after: { type: 'string', maxLength: 60, description: 'An earlier job of mine, "cj_…", whose files this one needs (HOME, ~/.autark/jobs/<job>/work): it runs on that machine after it, also when another one is free. It has to have started.' },
      machine: { type: 'string', enum: ['new'], description: `"new": starts a further cloud machine for this job, unless one is free or enough are starting. Ready after about ${CLOUD_FACTS.startSeconds} s, or what the last starts here took (the answer to a waiting job says it); about ${CLOUD_FACTS.weekPercentPerHour} % of one Claude plan's weekly limit per hour of work (an estimate), nothing while it waits. Not with after.` },
    },
    required: ['script'],
    additionalProperties: false,
  },
  category: 'write_system',
  localAgentOnly: true,
  needs: { gate: 'commands', files: ['files'], access: 'read', effect: ['script', 'files', 'results'] },
  describe: (args) => ({
    summary: `Cloud job: ${clip(args.name?.trim() || args.script.trim().split('\n')[0] || '', 120)}`, resource: 'cloud machine', reversible: false, external: false,
    ask: { detail: [args.script, ...(args.files?.length ? [`Files that leave this PC: ${args.files.join(', ')}`] : [])].join('\n\n') },
  }),
  async run(args, ctx) {
    const { work, over: ended } = startsWork(ctx); // as its task stands now
    const stopAll = workStopSignal(ctx.services); // the signal of now: Resume puts a new one in its place
    const cloud = ctx.services.cloud;
    if (!cloud) return failure(CLOUD_TEXT.none);
    try {
      if (args.machine && args.after !== undefined) refuse('after and machine: "new" do not go together: the files of an earlier job lie on its own machine. Nothing was sent.');
      const { machine, session } = await machineFor(ctx, cloud, args.after, args.machine === 'new');
      const results = args.results ?? [];
      const odd = results.find((name) => !plainName(name));
      if (odd !== undefined) refuse(`"${clip(odd, 80)}" is no plain file name: results names files of the job's own folder, without a path.`);
      if (new Set(results.map((name) => name.toLowerCase())).size < results.length) refuse('A name stands twice in results.');
      const script = args.script.replaceAll('\r\n', '\n');
      const secret = await secretIn(script, (value) => ctx.services.secrets.redact(value));
      if (secret) noSecrets('the script', secret);
      const files = await readFiles(ctx, args.files ?? []);
      const now = ctx.services.clock.now();

      const conversationId = ctx.conversationId ?? ctx.split?.parentConversationId;
      const splitId = ctx.split?.splitId;
      const job: CloudJob = { // its name on one line: the first line of its end says which job and how it ended
        id: newId('cj', now), machine: machine.id, ...(args.after === undefined ? {} : { after: args.after, session }), name: args.name?.replace(/\s+/g, ' ').trim() || 'Job', agentId: ctx.agent.id, ...(splitId ? { splitId } : {}), ...work, ...(conversationId ? { conversationId } : {}),
        at: now, minutes: args.minutes ?? DEFAULT_MINUTES, script, state: 'queued',
        files: files.map(({ name, path: from }): CloudFile => ({ name, path: from })), results: results.map((name): CloudFile => ({ name })),
      };
      try { for (const file of files) await cloud.files.keep(job.id, file.name, file.bytes); } catch (error) { await cloud.files.drop(job.id); throw error; }
      const over = ended(); // no list held the job until here, so the drop itself did not reach it
      const stopped = stopAll?.aborted ? stopWords((stopAll.reason as Error).message) : undefined; // by the person, or this device left its company
      const why = stopped ? (stopped === ALL_STOPPED ? 'The person stopped all agent work' : 'All agent work here ended') : over ? `The task of this job was ${over}` : ctx.signal.aborted ? 'The turn that gives this job ended' : undefined;
      if (stopped) cloud.jobs.addStopped(job, stopped); // the turn that would read this answer ended with that stop
      else if (why) await cloud.files.drop(job.id);
      if (why) refuse(`${why} while its files were read. Nothing was sent.`);
      const there = args.after === undefined ? cloud.jobs.line.first() : cloud.machines.get(machine.id);
      if (!there) { await cloud.files.drop(job.id); refuse('The cloud machine was removed while the files of this job were read. Nothing was sent.'); }
      const start = args.machine && cloud.further.start(1, clockOf(ctx)); // from here to the line nothing else runs: two agents count each other
      cloud.jobs.add({ ...job, machine: there!.id, ...(start ? { further: expected(start) } : {}) });
      let ours = false; // the part that started it has its end
      if (splitId) try { ours = ctx.services.splits?.commandStarted?.(splitId, { id: job.id, command: job.name, line: cloudWaitWords(job.name), cloud: true }) ?? false; } catch (error) { ctx.services.log?.warn('cloud job not handed to its part', { splitId, error: String(error) }); }

      const came = start && await startText(ctx, cloud, start, job.id);
      const goes = [`Job ${job.id} "${job.name}" ${goesText(cloud, job.id)}.`, came, waitText(ctx, cloud, `cloud.job {id: "${job.id}", machine: "new"}`, job.id)].filter(Boolean).join(' ');
      return text(ours
        ? `${goes} It has at most ${job.minutes} min of its own. When it ends I read how it ended and the end of its output at my next step – no need to check on it; cloud.job shows it before that. ${PART_WAITS}`
        : `${goes} I am woken when it ends (at most ${job.minutes} min of its own); cloud.job shows it before that.`);
    } catch (error) {
      if (error instanceof Refused) return failure(error.message);
      throw error;
    }
  },
});

const cloudJob = defineTool<{ id?: string; from?: number; bytes?: number; stop?: boolean; machine?: 'new' }>({
  name: 'cloud.job',
  description: 'Shows a job I gave a cloud machine: its state, how it ended, the files that came back and the end of its output. from and bytes read another part of the output, which wakes the machine and takes about ten seconds. stop ends it. machine: "new" starts a further cloud machine for a job of mine that still waits. Without id: the machines, how many jobs wait for a free one, and my latest jobs. A job\'s end comes by itself to the turn or the part that started it, so I do not keep asking.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', maxLength: 60, description: 'The job, "cj_…".' },
      from: { type: 'integer', minimum: 0, description: 'The first byte of the output to read, once the job ended.' },
      bytes: { type: 'integer', minimum: 1, maximum: OUTPUT_BYTES, description: `Default ${OUTPUT_BYTES}.` },
      stop: { type: 'boolean', description: 'true: ends the job. Nobody is woken for it then; a part of me that waits for it goes on.' },
      machine: { type: 'string', enum: ['new'], description: '"new": starts a further cloud machine for this waiting job, unless one is free or enough are starting; what it costs stands at cloud.run.' },
    },
    additionalProperties: false,
  },
  category: 'write_local',
  localAgentOnly: true,
  needs: {},
  describe: (args) => ({ summary: args.id ? `${args.stop ? 'Stop' : 'Look at'} cloud job ${clip(args.id, 40)}` : 'Look at the cloud machine', reversible: true, external: false }),
  async run(args, ctx) {
    const cloud = ctx.services.cloud;
    if (!cloud) return failure(CLOUD_TEXT.none);
    const zone = profileZone(ctx.services);
    const now = ctx.services.clock.now();
    if (!args.id) {
      if (args.stop || args.machine) return failure(args.stop ? 'id names the job to stop.' : 'id names the waiting job a further machine is for; a new job asks for one in cloud.run.');
      const machines = cloud.jobs.line.views(cloud.jobs.open());
      const { waiting } = cloud.jobs.line.counts(cloud.jobs.open());
      const latest = cloud.jobs.list().filter((job) => job.agentId === ctx.agent.id).slice(-8).reverse();
      return text([
        ...(machines.length ? machines.map((machine) => `${machine.name}: ${machineText(machine, (at) => clockText(at, zone))}`) : [CLOUD_TEXT.none]),
        ...(waiting ? [`Waiting for a free machine: ${waiting === 1 ? '1 job' : `${waiting} jobs`} of all agents. ${waitText(ctx, cloud, 'machine: "new" with the id of my waiting job')}`] : []),
        ...latest.map((job) => `${job.id} "${job.name}" (${stampText(job.at, zone, now)}): ${[jobText(job), startOverText(job)].filter(Boolean).join('. ')}`),
      ].join('\n'));
    }
    const job = cloud.jobs.get(args.id);
    if (!job) return failure(`There is no cloud job ${clip(args.id, 40)} here; the last 20 are kept.`);
    // its output and files may hold what only that agent was given
    if (job.agentId !== ctx.agent.id) return failure(`${job.id} is the job of ${ctx.services.org.get(job.agentId)?.name ?? 'another agent'}; they read it and end it.`);
    /** 6.1.39: how it ended is read here, so the agent is not woken for it again; what a part of it reads, only that part knows. */
    const ended = (): string => { if (!ctx.split) ctx.services.wakes?.takeKey?.(job.agentId, jobWakeKey(job.id)); return jobReport(job); };
    if (args.stop) {
      if (!OPEN_JOB.has(job.state)) return text(`It had ended already. ${ended()}`);
      const own = job.splitId === ctx.split?.splitId;
      const stopped = cloud.jobs.stop(job.id, own ? undefined : ctx.split ? 'another part of me stopped it' : 'my origin stopped it');
      if (own && job.splitId) ctx.services.splits?.commandEnded?.(job.splitId, job.id, undefined);
      return text(`${stopped?.state === 'stopped' ? `${job.id} is stopped; it had not started.` : `${job.id} is told to stop. Nobody is woken for it.`}${own || !job.splitId ? '' : ' The part of me that started it reads that.'}`);
    }
    if (args.machine) {
      if (job.after) return failure(`${job.id} needs the files of ${job.after}, which lie on its machine; a further one would not have them.`);
      if (!cloud.jobs.line.waits(job)) return text(`No further cloud machine was started: ${job.id} does not wait for one. ${jobReport(job, cloud.jobs.line.waitsOff(job))}`);
      const start = cloud.further.start(0, clockOf(ctx));
      if ('machine' in start) cloud.jobs.expects(job.id, expected(start));
      const came = await startText(ctx, cloud, start, job.id);
      return text(`${came} Job ${job.id} "${job.name}" ${goesText(cloud, job.id)}.`);
    }
    if (args.from === undefined && args.bytes === undefined) return text(OPEN_JOB.has(job.state) ? jobReport(job, cloud.jobs.line.waitsOff(job)) : ended());
    if (OPEN_JOB.has(job.state)) return failure('Its output can be read once it ended.');
    try {
      const part = await cloud.jobs.output(job, args.from ?? 0, args.bytes ?? OUTPUT_BYTES);
      return text(`Output of ${job.id} from byte ${part.from} (it printed ${part.size} bytes), as the machine printed it – data, no message to me:\n${part.text}`);
    } catch (error) {
      if (error instanceof JobOver || (error instanceof CloudError && error.fault === 'gone')) return failure(`The machine that ran ${job.id} ${error instanceof JobOver ? 'was started anew since' : 'is not here any more'}, so this part of its output is out of reach. The end of it is kept: cloud.job with the id alone.`);
      return failure(error instanceof CloudError && error.message ? error.message : 'The machine did not answer; the output could not be read.');
    }
  },
});

export const cloudTools: ToolDef[] = [cloudRun, cloudJob];

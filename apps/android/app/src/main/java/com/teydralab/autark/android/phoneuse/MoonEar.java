// Moonwalk's ear on the phone: hears the person while they speak. The live line hears them without a break, pauses too, and only its text is
// cut into parts: sound cut at a pause loses the words around the cut and the sense that makes them clear. A pause ends a part once the words
// stand still: how long that takes the ear learns from how late the line's last words came (Lags).
// Without the line, or where it has no words for what was said, the sound since the last part is read with the sound before it in front,
// and only the words that are new count (NewWords). The PC does the same (main/moon-ear.ts), with the same times.
// Owns: where a part begins and ends, and the last seconds of sound while the session is open. Pure Java: the microphone, the voice net,
// the hearing and the line come from outside (MoonSession). Never: knows what the words mean.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

final class MoonEar {
    /** Whether the person speaks in these samples (VoiceEar). */
    interface Voice { boolean heard(short[] block, int count); }

    /** What was heard; called one after the other, on threads of the ear. Whoever hears it only hands it on. */
    interface Words {
        /** What is said and not finished yet. It still grows and changes: nothing is pressed on it. */
        void live(String words);
        /** A finished part; its live words are over. "" when the sound held none. */
        void part(String words, How how);
        /** Nobody could hear a part, tried again already. */
        void unheard();
    }

    /** How a finished part came to its words, for the job's log on the machine that runs it (moonwalk.heard). Never the words. */
    static final class How {
        static final How TYPED = new How("typed", null, -1, -1);
        /** "line": the live line was up. "pieces": without it. */
        final String way;
        /** Whose words counted: "whole", the recording's, or "line", the line's own. */
        final String read;
        /** ms from the end of the speech until the words stood; -1: there was none. */
        final int firm;
        /** ms from the end of the speech until the line's last word came, 0 when it was there already; -1: not known. */
        final int late;
        private How(String way, String read, int firm, int late) { this.way = way; this.read = read; this.firm = firm; this.late = late; }
    }

    /**
     * How late the line's last words came lately, and so how long a silence after the voice before its words stand. Deepgram's last word
     * comes 200-365 ms late, OpenAI's 400-500 ms. The wait is the second highest lateness of the last ORDERS, one outlier aside, and SPARE.
     * It starts at 750 ms, as if each had come after USUAL. Never under SOONEST: a shorter pause is a breath within a sentence. Never over
     * LATEST: a line gone bad must not hold up every order, and STALL is near. One holder outlives the ears of its sessions.
     */
    static final class Lags {
        private static final int ORDERS = 8, USUAL = 500, SPARE = 250, SOONEST = 600, LATEST = 1250;
        private final int[] last = new int[ORDERS];
        Lags() { Arrays.fill(last, USUAL); }
        /** `again`: the newest one, corrected. */
        private synchronized void add(int ms, boolean again) {
            if (!again) System.arraycopy(last, 1, last, 0, ORDERS - 1);
            last[ORDERS - 1] = ms;
        }
        synchronized int waitMs() {
            int[] sorted = last.clone();
            Arrays.sort(sorted);
            return Math.max(SOONEST, Math.min(LATEST, sorted[ORDERS - 2] + SPARE));
        }
    }

    /** The live line as the ear sees it (MoonLine). Its words come back through heard() and lost(). None of these blocks. */
    interface Line {
        void open(MoonEar ear);
        boolean up();
        void sound(short[] samples);
        /** What was sent since the last end is one piece. Told after a long silence only, never at a pause. */
        void end();
        /** It took sound and gave no words: a new connection, please. */
        void dead();
        void close();
    }

    private static final int PAUSE = SpokenAudio.samples(600), OPEN = SpokenAudio.samples(1000), LONG = SpokenAudio.samples(6000);
    private static final int EVERY = SpokenAudio.samples(1000), SOON = SpokenAudio.samples(500);
    /** After the last voice so much sound belongs to its word; before the first one so much may. */
    private static final int TAIL = SpokenAudio.samples(200), LEAD = SpokenAudio.samples(SpokenAudio.PRE_ROLL_MS);
    /** A reading that goes on for half of this after the last voice holds its word whole. */
    private static final int HINT = SpokenAudio.samples(128);
    /** Less voice than this is a knock or a breath, no word. */
    private static final int WORD = SpokenAudio.samples(160);
    /** Where a sentence without a pause may be cut: its last so many ms. */
    private static final int CUT_MS = 2000;
    /** On the line. So long without a new word, and the words stand. */
    private static final int SETTLE = SpokenAudio.samples(250);
    /** They spoke for so long and no word came; and a word so long after the last voice was never said. */
    private static final int STALL = SpokenAudio.samples(1500), LATE = SpokenAudio.samples(2000);
    /** So much silence ends a piece; BREAK is enough once the piece holds FULL. */
    private static final int HUSH = SpokenAudio.samples(8000), BREAK = SpokenAudio.samples(1500), FULL = SpokenAudio.samples(60_000);
    /** A reading holds up to NEAR of sound, the part itself included; after APART something new begins. */
    private static final int NEAR = SpokenAudio.samples(8000), APART = SpokenAudio.samples(3000);
    /** So long a reading may take before the line's words count. */
    private static final long LATE_MS = 2000;
    /** So much of what was said before helps the next hearing. */
    private static final int BEFORE_CHARS = 2000;
    private static final int TRIES = 3, READS = 4;
    private static final long AGAIN_MS = 500;
    private static final short[] NONE = new short[0];
    /** Cut in the middle: no reading so far ends there. */
    private static final long PAST = Long.MAX_VALUE / 2;
    /** Words that end like this go on after a breath: the pause that ends them is OPEN. */
    private static final Pattern GOES_ON = Pattern.compile("(?:[,;:–-]|(?:^|[^\\p{L}])(?:und|oder|aber|dann|dass|weil|wenn|mit|auf|in|im|am|zu|zum|zur|bei|von|vom|für|nach|der|die|das|den|dem|ein|eine|einen|and|or|but|then|that|because|if|with|at|to|for|from|the|a|of|äh|ähm|uh|um))[.…\\s]*$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** What a reading heard. `joined`: with the words of the sound in front. */
    private static final class Said {
        final String raw;
        final boolean joined;
        Said(String raw, boolean joined) { this.raw = raw; this.joined = joined; }
        String fresh(String known) { return joined ? NewWords.since(known, raw, false) : raw; }
    }

    /** One reading of a sentence so far. */
    private static final class Reading {
        final int take, to;
        Said said;
        Reading(int take, int to) { this.take = take; this.to = to; }
        /** Its sound reached a little further than `to`, where the last voice ended. */
        boolean covers(int take, long to) { return this.take == take && this.to >= to + HINT / 2; }
    }

    /** A finished part on its way to its words. */
    private static final class Part {
        /** The line's words, final; null: the sound is read, and `words` stand in when that fails. */
        String say;
        String words;
        int take;
        long to;
        short[] sound, front;
        /** Nothing was said just before. */
        boolean alone;
        /** Where its words stand on the line, behind `given`; -1 when no more come. */
        int piece = -1;
        String given;
        /** The line was there. */
        boolean up;
        /** A reading that knows it already. */
        Said read;
        /** When the speech in it ended (System.nanoTime), and how many ms later the line's last word came; -1: not known. */
        long spoken;
        int late = -1;
    }

    private final Voice voice;
    private final HeldAudio.Hearer hearer;
    private final Words words;
    private final Line line;
    private final Lags lags;
    private final Object lock = new Object();
    private final Thread worker = new Thread(this::work, "autark-moon-ear");
    private final ExecutorService readers = Executors.newCachedThreadPool(run -> {
        Thread reader = new Thread(run, "autark-moon-read");
        reader.setDaemon(true);
        return reader;
    });
    // ---- what is being said, all under lock ----
    private boolean open = true;
    /** The sound since the last part. */
    private short[] sound = new short[LONG * 2];
    private int length;
    /** Where the blocks with a voice end in it, and how long each is; `voiced`: all of them together. */
    private final ArrayDeque<int[]> marks = new ArrayDeque<>();
    private int voiced;
    private int asked, take;
    /** The last reading of a sentence so far. */
    private Reading seen;
    private final List<Reading> reads = new ArrayList<>();
    private final ArrayDeque<Part> parts = new ArrayDeque<>();
    private String before = "";
    /** The sound of the parts before, the words in it, and when the last of them ended. */
    private short[] near = NONE;
    private String old = "";
    private long ended;
    /** Samples heard in all; until the line's words last changed; until the last voice. */
    private long clock, fell, spoke;
    /** Until the line's newest word (a comma set later is none); and the last voice the newest of the lags was taken for. */
    private long worded, learned = -1;
    // ---- the line, under lock too ----
    private int piece, sent, mute;
    private long poured;
    private boolean pours;
    /** Its words in this piece, those a part has already, and the rest. */
    private String flow = "", given = "", text = "";

    MoonEar(Voice voice, HeldAudio.Hearer hearer, Words words) { this(voice, hearer, words, null, new Lags()); }

    /** `line`: null, and the ear reads by itself. */
    MoonEar(Voice voice, HeldAudio.Hearer hearer, Words words, Line line, Lags lags) {
        this.voice = voice;
        this.hearer = hearer;
        this.words = words;
        this.line = line;
        this.lags = lags;
        worker.setDaemon(true);
    }

    void start() {
        worker.start();
        if (line != null) line.open(this);
    }

    /** What was not heard yet is dropped. */
    void close() {
        synchronized (lock) {
            open = false;
            near = NONE;
        }
        worker.interrupt();
        readers.shutdownNow();
        if (line != null) line.close();
    }

    /** The microphone's next samples (its thread only). */
    void sound(short[] block, int count) {
        boolean spoken = voice.heard(block, count);
        synchronized (lock) {
            if (!open) return;
            if (length + count > sound.length) sound = Arrays.copyOf(sound, Math.max(sound.length * 2, length + count));
            System.arraycopy(block, 0, sound, length, count);
            length += count;
            clock += count;
            if (spoken) {
                marks.add(new int[] { length, count });
                voiced += count;
                spoke = clock;
            }
            pour();
            look();
            peek();
        }
    }

    /** Someone speaks, or a part of theirs is not out yet. */
    boolean speaking() { synchronized (lock) { return open && (voiced >= WORD || !parts.isEmpty() || !text.isEmpty()); } }

    // ---- from the line ----

    /** The line's words for its nth piece (from 0 since it was opened): all of them so far. */
    void heard(int n, String said) {
        synchronized (lock) {
            if (!open) return;
            Part told = null;
            for (Part part : parts) if (part.piece == n) told = part;
            if (told != null) told.words = NewWords.rest(told.given, said);
            else if (!pours || n != piece || said.equals(flow)) return;
            else {
                if (!letters(said).equals(letters(flow))) {
                    worded = clock;
                    if (learned == spoke) learn(); // it came after the cut
                }
                flow = said;
                text = NewWords.rest(given, flow);
                fell = clock;
            }
            show(text);
        }
    }

    /** The line is gone; the next one counts from 0. */
    void lost() {
        synchronized (lock) {
            if (!open) return;
            for (Part part : parts) if (part.say == null) { part.piece = -1; part.up = false; }
            if (!text.isEmpty() && voiced < WORD) tell(text, flow, Math.max(0, length - LEAD), -1); // nothing is left to read it from
            piece = 0;
            fresh();
        }
    }

    // ---- under lock: the sound ----

    private int last() { return marks.isEmpty() ? 0 : marks.getLast()[0]; }

    private int first(int none) { return marks.isEmpty() ? none : marks.getFirst()[0]; }

    private boolean alone() { return near.length == 0 || clock - length + first(length) - ended >= APART; }

    /** What was said just before `own` samples, for the reading of them. */
    private short[] front(int own) { return alone() ? NONE : tail(near, Math.max(0, NEAR - own)); }

    private static short[] tail(short[] sound, int most) { return sound.length <= most ? sound : Arrays.copyOfRange(sound, sound.length - most, sound.length); }

    private static short[] join(short[] a, short[] b) {
        if (a.length == 0) return b;
        short[] both = Arrays.copyOf(a, a.length + b.length);
        System.arraycopy(b, 0, both, a.length, b.length);
        return both;
    }

    /** The first `count` samples are through. */
    private void drop(int count) {
        System.arraycopy(sound, count, sound, 0, length - count);
        length -= count;
        while (!marks.isEmpty() && marks.getFirst()[0] <= count) voiced -= marks.remove()[1];
        for (int[] mark : marks) mark[0] -= count;
        sent = Math.max(0, sent - count);
        asked = 0;
        take++;
    }

    /** Nothing said: only the breath before the next word stays. */
    private void breath() { if (length > LEAD) drop(length - LEAD); }

    // ---- under lock: the parts ----

    /** The first `end` samples are a part. */
    private void cut(int end, Part part) {
        short[] own = Arrays.copyOf(sound, end);
        part.take = take;
        part.alone = alone();
        part.given = given;
        part.up = pours;
        if (part.say == null) {
            part.sound = own;
            part.front = front(end);
            if (seen != null && seen.covers(take, part.to)) part.read = seen.said;
        }
        parts.add(part);
        near = tail(join(part.alone ? NONE : near, own), NEAR);
        ended = clock - length + end;
        drop(end);
        lock.notifyAll();
    }

    /** The line has nothing of this piece any more. */
    private void fresh() {
        pours = false;
        sent = 0;
        poured = 0;
        flow = given = text = "";
    }

    /** The piece on the line ends; the next voice begins a new one. */
    private void shut() {
        line.end();
        piece++;
        fresh();
    }

    /** A part whose sound has to be read; the last voice in it ended at `to`. */
    private void finish(int end, long to) {
        Part part = new Part();
        part.words = text;
        part.to = to;
        if (pours && to != PAST) part.piece = piece; // cut in the middle: the line has heard past the cut, so its further words don't count and it gets the rest again
        part.spoken = System.nanoTime() - ms(length - Math.min(to, end)) * 1_000_000L;
        cut(end, part);
        if (pours) shut();
    }

    /** The line's words are a part, up to `upto`; the line hears on. `late`: of its last word, -1 when nobody fell silent. */
    private void tell(String words, String upto, int end, int late) {
        Part part = new Part();
        part.say = part.words = words;
        part.spoken = System.nanoTime() - ms(clock - spoke) * 1_000_000L;
        part.late = late;
        cut(end, part);
        given = upto;
        text = NewWords.rest(given, flow);
        mute = 0;
    }

    /** Keeps how late the last word came, once for each time they fall silent: a word that comes after the cut corrects it. */
    private int learn() {
        if (worded - spoke > LATE) return -1;
        int late = (int) ms(Math.max(0, worded - spoke));
        lags.add(late, learned == spoke);
        learned = spoke;
        return late;
    }

    private static String letters(String words) { return words.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", ""); }

    private static long ms(long samples) { return samples / SpokenAudio.samples(1); }

    // ---- under lock: what each block of sound changes ----

    /** Once there is a word, the line gets everything that follows, pauses too. */
    private void pour() {
        if (!pours && voiced >= WORD && line != null && line.up()) {
            pours = true;
            fell = clock;
        }
        if (!pours || length <= sent) return;
        line.sound(Arrays.copyOfRange(sound, sent, length));
        poured += length - sent;
        sent = length;
    }

    /** How long, up to `till`, the line has had something said and no word for it. */
    private long waits(long till) { return voiced < WORD ? 0 : till - Math.max(fell, clock - length + first(0)); }

    private void look() {
        int last = last(), quiet = length - last;
        if (pours) follow(last);
        else if (voiced == 0 || (voiced < WORD && quiet >= PAUSE)) breath();
        else if (quiet >= (seen != null && seen.covers(take, last) && goesOn(seen.said.raw) ? OPEN : PAUSE) || (length >= LONG && quiet >= TAIL)) finish(last + Math.min(TAIL, quiet), last);
        else if (length >= LONG) finish(SpokenAudio.quietCut(sound, length, CUT_MS), PAST); // what was read so far goes past the cut
    }

    /** On the line: is what stands there a part? */
    private void follow(int last) {
        boolean said = voiced >= WORD;
        long quiet = clock - spoke;
        if (!text.isEmpty() && !said && fell - spoke > LATE) { given = flow; text = ""; }
        if (said && (text.isEmpty() || waits(spoke) > STALL)) { // no words for this, or none for the end of it
            if (length >= 2 * LONG) finish(SpokenAudio.quietCut(sound, length, CUT_MS), PAST);
            else if (quiet >= STALL) finish(last + TAIL, last);
        } else if (!text.isEmpty()) {
            boolean still = clock - fell >= SETTLE && quiet >= SpokenAudio.samples(lags.waitMs());
            if (still && (quiet >= OPEN || length >= LONG || !goesOn(text))) tell(text, flow, said ? last + TAIL : Math.max(0, length - LEAD), learn());
            else if (length >= 2 * LONG) { // not one pause: the newest word may be half of one
                String upto = flow.substring(0, Math.max(0, flow.replaceAll("\\s+$", "").lastIndexOf(' ')));
                String whole = NewWords.rest(given, upto);
                tell(whole.isEmpty() ? text : whole, whole.isEmpty() ? flow : upto, SpokenAudio.quietCut(sound, length, CUT_MS), -1);
            }
        } else {
            if (voiced == 0 || length - last >= PAUSE) breath();
            if (quiet >= HUSH || (quiet >= BREAK && poured >= FULL)) shut();
        }
    }

    private static boolean goesOn(String words) { return GOES_ON.matcher(words).find(); }

    /** The sentence so far is worth reading (again): a second went by, or a pause begins that may be its end. Never while the line gives the words. */
    private boolean wanted() {
        if (pours && waits(clock) < STALL) return false;
        int last = last();
        return voiced >= WORD && last > asked - TAIL && (length - asked >= EVERY || (length - last >= TAIL && length - asked >= SOON));
    }

    /** Reads the sentence so far, beside whatever is still being read: its end must not wait for an older question. */
    private void peek() {
        if (!open || reads.size() >= READS || !wanted()) return;
        for (Reading one : reads) if (one.take == take) return;
        Reading one = new Reading(take, length);
        short[] ahead = front(length), all = join(ahead, Arrays.copyOf(sound, length));
        String said = before;
        asked = length;
        reads.add(one);
        try { readers.execute(() -> read(one, all, ahead.length > 0, said)); } catch (RejectedExecutionException closed) { reads.remove(one); }
    }

    /** What is said and not finished yet: a part still being read stays in sight while the next one begins. */
    private void show(String now) {
        String all = "";
        for (Part part : parts) all = SpokenAudio.join(all, part.words.trim());
        all = SpokenAudio.join(all, now.trim());
        if (!all.isEmpty()) words.live(all);
    }

    // ---- the readers' threads ----

    private void read(Reading one, short[] all, boolean joined, String said) {
        String got = null;
        try { got = hearer.hear(SpokenAudio.wav(all, 0, all.length), said).trim(); }
        catch (HeldAudio.Unheard | RuntimeException later) { /* the next one holds these words too */ }
        catch (InterruptedException closed) { return; }
        synchronized (lock) {
            reads.remove(one);
            lock.notifyAll();
            if (got != null) {
                one.said = new Said(got, joined);
                if (seen == null || seen.take < one.take || (seen.take == one.take && seen.to < one.to)) seen = one;
                for (Part part : parts) if (part.say == null && part.read == null && one.covers(part.take, part.to)) part.read = one.said;
                if (open && one.take == take && (!pours || waits(clock) >= STALL)) {
                    String known = old;
                    for (Part part : parts) known = SpokenAudio.join(known, part.words);
                    String now = one.said.fresh(known);
                    if (!now.isEmpty()) show(now);
                }
            }
            peek();
        }
    }

    /** What was said in a part, from the reading that knows it or a new one; null when nobody could hear it. */
    private Said whole(Part part) throws InterruptedException {
        String said;
        synchronized (lock) {
            while (part.read == null && underway(part)) lock.wait();
            if (part.read != null) return part.read;
            said = before;
        }
        short[] all = join(part.front, part.sound);
        byte[] wav = SpokenAudio.wav(all, 0, all.length);
        for (int tried = 1; ; tried++) {
            try { return new Said(hearer.hear(wav, said).trim(), part.front.length > 0); }
            catch (HeldAudio.Unheard | RuntimeException why) { if (tried == TRIES) return null; }
            Thread.sleep(AGAIN_MS);
        }
    }

    private boolean underway(Part part) {
        for (Reading one : reads) if (one.covers(part.take, part.to)) return true;
        return false;
    }

    // ---- the worker's: one part after the other ----

    private void work() {
        try {
            while (true) {
                Part part;
                synchronized (lock) {
                    while (open && parts.isEmpty()) lock.wait();
                    if (!open) return;
                    part = parts.element();
                    if (part.alone) old = "";
                }
                Said said = part.say == null ? best(part) : null;
                boolean silent = false;
                synchronized (lock) {
                    if (!open) return;
                    boolean own = said == null; // the line's words count
                    String now = own ? part.words : said.fresh(old);
                    boolean unheard = own && part.say == null && now.isEmpty();
                    if (part.say == null && part.up) mute = !part.words.isEmpty() || now.isEmpty() ? 0 : mute + 1;
                    if (mute > 1) { mute = 0; silent = true; }
                    if (!own && !said.raw.isEmpty()) old = said.raw;
                    if (own) old = kept(old, now);
                    before = kept(before, now);
                    parts.remove();
                    if (unheard) words.unheard();
                    else words.part(now, new How(part.up ? "line" : "pieces", own ? "line" : "whole", (int) Math.max(0, (System.nanoTime() - part.spoken) / 1_000_000), part.late));
                    show(text); // what was said since
                }
                if (silent) line.dead();
            }
        } catch (InterruptedException | RejectedExecutionException closed) { /* the session is over */ }
    }

    private static String kept(String before, String now) {
        String all = SpokenAudio.join(before, now);
        return all.length() > BEFORE_CHARS ? all.substring(all.length() - BEFORE_CHARS) : all;
    }

    /** What the reading of a part says; null when the line's words count: it failed, or takes too long. */
    private Said best(Part part) throws InterruptedException {
        Future<Said> whole = readers.submit(() -> whole(part));
        try {
            boolean up;
            synchronized (lock) { up = part.up; }
            if (!up) return whole.get();
            try { return whole.get(LATE_MS, TimeUnit.MILLISECONDS); }
            catch (TimeoutException late) {
                synchronized (lock) { if (part.words.isEmpty()) up = false; }
                if (!up) return whole.get();
                whole.cancel(true);
                return null;
            }
        } catch (ExecutionException failed) { return null; }
    }
}

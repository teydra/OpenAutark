// Moonwalk's ear on the phone: hears the person while they speak. The live line gives the words one by one as they fall; what counts in the
// end is the whole sentence read at once, because heard in one go it is understood best. Each stands in for the other: without the line
// the sentence so far is read once a second, and without an answer to the whole sentence the line's words count. The PC does the same
// (main/moon-ear.ts), with the same times.
// A pause ends a part; a short one is enough where the line's words are a finished command (moonwalk.warm `ends` says so).
// Owns: the sound of the sentence that is being spoken, and where a part begins and ends: at a pause, or, when they talk on without one,
// after a few seconds where it is quietest, so that Moonwalk starts in the middle of a long order. Pure Java: the microphone, the voice
// net, the hearing and the line come from outside (MoonSession).
// Never: keeps sound after its words are out, or knows what the words mean.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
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
        static final How TYPED = new How("typed", null, -1);
        /** "line": the live line was up. "pieces": without it. */
        final String way;
        /** Whose words counted: "whole", the recording's, or "line", the line's own. */
        final String read;
        /** ms from the end of the speech until the words stood; -1: there was none. */
        final int firm;
        private How(String way, String read, int firm) { this.way = way; this.read = read; this.firm = firm; }
    }

    /** The live line as the ear sees it (MoonLine). Its words come back through heard() and lost(). None of these blocks. */
    interface Line {
        void open(MoonEar ear);
        boolean up();
        void sound(short[] samples);
        /** What was sent since the last end is one piece. */
        void end();
        /** It took sound and gave no words: a new connection, please. */
        void dead();
        void close();
    }

    private static final int PAUSE = SpokenAudio.samples(600), OPEN = SpokenAudio.samples(1000), LONG = SpokenAudio.samples(6000);
    private static final int EVERY = SpokenAudio.samples(1000), SOON = SpokenAudio.samples(500), FLOWS = SpokenAudio.samples(1500);
    /** After the last voice so much sound belongs to its word; a reading that reaches this far knows the whole sentence. */
    private static final int TAIL = SpokenAudio.samples(200);
    /** A word the line gives so long before the voice ends may still be the last one. */
    private static final int HINT = SpokenAudio.samples(128);
    /** Where a sentence without a pause may be cut: its last so many ms. */
    private static final int CUT_MS = 2000;
    /** So long the whole sentence may take before the line's words count. */
    private static final long LATE_MS = 2000;
    /** So much of what was said before helps the next hearing. */
    private static final int BEFORE_CHARS = 2000;
    private static final int TRIES = 3, READS = 4;
    private static final long AGAIN_MS = 500;
    /** Words that end like this go on after a breath: the pause that ends them is OPEN. */
    private static final Pattern GOES_ON = Pattern.compile("(?:[,;:–-]|(?:^|[^\\p{L}])(?:und|oder|aber|dann|dass|weil|wenn|mit|auf|in|im|am|zu|zum|zur|bei|von|vom|für|nach|der|die|das|den|dem|ein|eine|einen|and|or|but|then|that|because|if|with|at|to|for|from|the|a|of|äh|ähm|uh|um))[.…\\s]*$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** A finished part on its way to its words. */
    private static final class Part {
        final int take;
        /** So far a reading has to reach to know all of it. */
        final int to;
        final short[] sound;
        /** On the line; -1 without it. */
        int piece;
        /** The line was there, also for a part cut in the middle. */
        boolean up;
        String words, read;
        /** The line's words count for it. */
        boolean own;
        /** When the speech in it ended (System.nanoTime). */
        long spoken;
        Part(int take, int to, short[] sound, int piece, String words) { this.take = take; this.to = to; this.sound = sound; this.piece = piece; this.words = words; }
    }

    /** One reading of a sentence so far. */
    private static final class Reading {
        final int take, to;
        String words;
        Reading(int take, int to) { this.take = take; this.to = to; }
        boolean covers(int take, int to) { return this.take == take && this.to >= to; }
    }

    private final Voice voice;
    private final HeldAudio.Hearer hearer;
    private final Words words;
    private final Line line;
    private final Object lock = new Object();
    private final Thread worker = new Thread(this::work, "autark-moon-ear");
    private final ExecutorService readers = Executors.newCachedThreadPool(run -> {
        Thread reader = new Thread(run, "autark-moon-read");
        reader.setDaemon(true);
        return reader;
    });
    // ---- the running sentence, all under lock ----
    private short[] sound = new short[LONG * 2];
    private int length;
    /** Where the last voice in it ended; 0: nobody spoke yet, and only the moment before a first word is kept. */
    private int voiceTo;
    private int askedTo, take;
    /** The last reading of a sentence so far. */
    private Reading seen;
    private final List<Reading> reads = new ArrayList<>();
    private final ArrayDeque<Part> parts = new ArrayDeque<>();
    private String before = "";
    private boolean open = true;
    // ---- the line, under lock too ----
    private int piece, sentTo, mute;
    private boolean pours;
    /** Its words for the running sentence, and when the last one fell, in samples of the microphone. */
    private String flow = "";
    private long clock, fell;
    /** What was shown last; and the line's words that are a finished command after the pause `overAt`. */
    private String shown = "", over;
    private int overAt;

    MoonEar(Voice voice, HeldAudio.Hearer hearer, Words words) { this(voice, hearer, words, null); }

    /** `line`: null, and the ear reads by itself. */
    MoonEar(Voice voice, HeldAudio.Hearer hearer, Words words, Line line) {
        this.voice = voice;
        this.hearer = hearer;
        this.words = words;
        this.line = line;
        worker.setDaemon(true);
    }

    void start() {
        worker.start();
        if (line != null) line.open(this);
    }

    /** What was not heard yet is dropped. */
    void close() {
        synchronized (lock) { open = false; }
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
            if (spoken) voiceTo = length;
            else if (voiceTo == 0) drop(length - SpokenAudio.samples(SpokenAudio.PRE_ROLL_MS));
            if (voiceTo == 0) return;
            pour();
            cut();
            peek();
        }
    }

    /** The person is in the middle of a sentence, or a part of theirs is still being read. */
    boolean speaking() { synchronized (lock) { return voiceTo > 0 || !parts.isEmpty(); } }

    // ---- from the line ----

    /** The line's words for its nth piece (from 0 since it was opened): all of them so far. */
    void heard(int n, String said) {
        synchronized (lock) {
            if (!open) return;
            Part told = null;
            for (Part part : parts) if (part.piece == n) told = part;
            if (told != null) told.words = said;
            else if (pours && n == piece && !said.equals(flow)) {
                flow = said;
                fell = clock;
            } else return;
            show("");
        }
    }

    /** The words live() told are a finished command once they fall silent for so many ms. Void as soon as they speak on. */
    void over(String words, long ms) {
        synchronized (lock) {
            if (!open || !pours || flow.trim().isEmpty() || !words.equals(shown)) return;
            over = flow;
            overAt = Math.max(TAIL, Math.min(PAUSE, SpokenAudio.samples((int) Math.min(ms, 1000))));
        }
    }

    /** The line is gone; the next one counts from 0. */
    void lost() {
        synchronized (lock) {
            for (Part part : parts) { part.piece = -1; part.up = false; }
            piece = sentTo = 0;
            pours = false;
            flow = "";
        }
    }

    // ---- under lock ----

    private boolean flows() { return pours && !flow.trim().isEmpty() && clock - fell < FLOWS; }

    /** Once somebody speaks, the line gets everything up to the end of the part, short pauses too. */
    private void pour() {
        if (!pours && line != null && line.up()) {
            pours = true;
            fell = clock;
        }
        if (!pours || length <= sentTo) return;
        line.sound(Arrays.copyOfRange(sound, sentTo, length));
        sentTo = length;
    }

    private void cut() {
        int quiet = length - voiceTo;
        if (quiet >= pause(quiet) || (length >= LONG && quiet >= TAIL)) finish(length, voiceTo + TAIL);
        else if (length >= (pours ? 2 * LONG : LONG)) finish(SpokenAudio.quietCut(sound, length, CUT_MS), Integer.MAX_VALUE); // what was read so far goes past the cut
    }

    /** The pause that ends this part. A word still on its way counts: they spoke after the line's newest one. */
    private int pause(int quiet) {
        if (quiet < TAIL) return OPEN; // none is shorter
        if (goesOn()) return OPEN;
        return pours && flow.equals(over) && clock - fell <= quiet + HINT ? overAt : PAUSE;
    }

    private boolean goesOn() { return GOES_ON.matcher(seen != null && seen.covers(take, voiceTo + TAIL) ? seen.words : flow).find(); }

    /** The first `end` samples are a part; a reading that reaches `to` knows its words already. */
    private void finish(int end, int to) {
        boolean past = to == Integer.MAX_VALUE; // cut in the middle: the line has heard past the cut, so only the reading counts and the line gets the rest again
        Part part = new Part(take, to, Arrays.copyOf(sound, end), pours && !past ? piece : -1, flow);
        if (seen != null && seen.covers(take, to)) part.read = seen.words;
        part.spoken = System.nanoTime() - (length - Math.min(voiceTo, end)) / SpokenAudio.samples(1) * 1_000_000L;
        part.up = pours;
        parts.add(part);
        if (pours) {
            piece++;
            line.end();
        }
        pours = false;
        flow = "";
        over = null;
        drop(end);
        sentTo = 0;
        take++;
        lock.notifyAll();
    }

    /** The first `count` samples are through. */
    private void drop(int count) {
        if (count <= 0) return;
        System.arraycopy(sound, count, sound, 0, length - count);
        length -= count;
        voiceTo = Math.max(0, voiceTo - count);
        sentTo = Math.max(0, sentTo - count);
        askedTo = 0;
    }

    /** The sentence so far is worth reading again: a second went by, or a pause begins that may be its end. */
    private boolean wanted() {
        int quiet = length - voiceTo;
        if (voiceTo == 0 || voiceTo <= askedTo - TAIL) return false;
        return flows() ? quiet >= TAIL : length - askedTo >= EVERY || (quiet >= TAIL && length - askedTo >= SOON);
    }

    /** Reads the sentence so far, beside whatever is still being read: its end must not wait for an older question. */
    private void peek() {
        if (!open || !wanted() || reads.size() >= READS) return;
        int same = 0;
        for (Reading one : reads) if (one.take == take) same++;
        if (same > (flows() ? 1 : 0)) return;
        Reading one = new Reading(take, length);
        byte[] wav = SpokenAudio.wav(sound, 0, length);
        String said = before;
        askedTo = length;
        reads.add(one);
        try { readers.execute(() -> read(one, wav, said)); } catch (RejectedExecutionException over) { reads.remove(one); }
    }

    /** What is said and not finished yet, `last` before it: a part still being read stays in sight while the next one begins. */
    private void show(String last) {
        String all = "";
        for (Part part : parts) all = SpokenAudio.join(all, part.words.trim());
        all = SpokenAudio.join(all, (last.isEmpty() ? flow : last).trim());
        if (!all.isEmpty()) words.live(shown = all);
    }

    // ---- the readers' threads ----

    private void read(Reading one, byte[] wav, String said) {
        String got = null;
        try { got = hearer.hear(wav, said).trim(); }
        catch (HeldAudio.Unheard | RuntimeException later) { /* the next one holds these words too */ }
        catch (InterruptedException closed) { return; }
        synchronized (lock) {
            reads.remove(one);
            lock.notifyAll();
            if (got != null) {
                one.words = got;
                if (seen == null || seen.take < one.take || (seen.take == one.take && seen.to < one.to)) seen = one;
                for (Part part : parts) if (part.read == null && one.covers(part.take, part.to)) part.read = got;
                if (open && one.take == take && !got.isEmpty() && !flows()) show(got);
            }
            peek();
        }
    }

    /** A finished part's words, from the reading that knows them or a new one; null when nobody could hear it. */
    private String whole(Part part) throws InterruptedException {
        String said;
        synchronized (lock) {
            while (part.read == null && underway(part)) lock.wait();
            if (part.read != null) return part.read;
            said = before;
        }
        byte[] wav = SpokenAudio.wav(part.sound, 0, part.sound.length);
        for (int tried = 1; ; tried++) {
            try { return hearer.hear(wav, said).trim(); }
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
                }
                String read = best(part);
                boolean silent = false;
                synchronized (lock) {
                    if (!open) return;
                    String told = part.words.trim();
                    if (part.piece >= 0) mute = told.isEmpty() && read != null && !read.isEmpty() ? mute + 1 : 0;
                    if (mute > 1) { mute = 0; silent = true; }
                    if (read == null && !told.isEmpty()) { read = told; part.own = true; }
                    parts.remove();
                    if (read != null) before = SpokenAudio.join(before, read);
                    if (before.length() > BEFORE_CHARS) before = before.substring(before.length() - BEFORE_CHARS);
                    if (read == null) words.unheard(); else words.part(read, how(part));
                    show(""); // what was said since
                }
                if (silent) line.dead();
            }
        } catch (InterruptedException | RejectedExecutionException closed) { /* the session is over */ }
    }

    private static How how(Part part) {
        int firm = (int) Math.max(0, (System.nanoTime() - part.spoken) / 1_000_000);
        return new How(part.up ? "line" : "pieces", part.own ? "line" : "whole", firm);
    }

    /** The whole part as it was read; the line's words when that takes too long. */
    private String best(Part part) throws InterruptedException {
        Future<String> whole = readers.submit(() -> whole(part));
        try {
            boolean onLine;
            synchronized (lock) { onLine = part.piece >= 0; }
            if (!onLine) return whole.get();
            try { return whole.get(LATE_MS, TimeUnit.MILLISECONDS); }
            catch (TimeoutException late) {
                String told;
                synchronized (lock) { told = part.words.trim(); }
                if (told.isEmpty()) return whole.get();
                whole.cancel(true);
                part.own = true;
                return told;
            }
        } catch (ExecutionException failed) { return null; }
    }
}

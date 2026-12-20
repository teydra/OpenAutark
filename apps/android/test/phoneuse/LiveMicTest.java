// Owns: host checks of LiveMic, the bubble microphone's reading loop (19.12.2026, owner: every now and then a dictation records
// nothing, the next try works): a recorder that opens but gives only digital silence, nothing at all or an error is opened
// again within a moment and the take hears; a live one is never touched, nor one that falls silent later; the tries end; a
// stop during a reopening leaves no recorder open. The clock and the recorders are fakes. Never: a device test.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

public final class LiveMicTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private enum Kind { SOUND, ZEROS, NOTHING, BROKEN, REFUSED, STALLS, FALLS_SILENT }

    /** One take over a row of recorders (the last kind repeats), on a clock that only a pause moves. */
    private static final class Take {
        private static final int PER_MS = 16;
        final List<Kind> kinds;
        final long end;
        long now;
        int opens;
        int open;
        int mostOpen;
        int lost;
        long firstSound = -1;
        int samples;
        boolean ordered = true;
        private int expected = 1;
        /** Stops the take while the recorder of this number opens (0: never). */
        int stopAtOpen;
        boolean heardAfterStop;
        private boolean stopped;
        /** "Hey Autark"'s listener, not a take. */
        boolean listener;
        LiveMic mic;

        Take(long end, Kind... kinds) { this.end = end; this.kinds = List.of(kinds); }

        LiveMic.Recorder open() {
            Kind kind = kinds.get(Math.min(opens, kinds.size() - 1));
            opens++;
            if (opens == stopAtOpen) { stopped = true; mic.stop(); }
            if (kind == Kind.REFUSED) return null;
            open++;
            mostOpen = Math.max(mostOpen, open);
            long from = now;
            return new LiveMic.Recorder() {
                private long given;
                private int next = 1;
                private boolean closed;
                @Override public int read(short[] into, int at, int count) {
                    if (closed) throw new IllegalStateException("read after close");
                    if (kind == Kind.BROKEN) return -6;
                    if (kind == Kind.NOTHING || (kind == Kind.STALLS && now - from > 1_000)) return 0;
                    int ready = (int) Math.min(count, (now - from) * PER_MS - given);
                    boolean silent = kind == Kind.ZEROS || (kind == Kind.FALLS_SILENT && now - from > 1_000);
                    for (int i = 0; i < ready; i++) {
                        into[at + i] = (short) (silent ? 0 : next);
                        if (!silent) next = next % 20_000 + 1;
                    }
                    given += ready;
                    return ready;
                }
                @Override public void close() { if (!closed) { closed = true; open--; } }
            };
        }

        Take run() {
            mic = new LiveMic(this::open, (block, count) -> {
                if (stopped) heardAfterStop = true;
                samples += count;
                for (int i = 0; i < count; i++) {
                    if (block[i] == 0) continue;
                    if (firstSound < 0) firstSound = now;
                    if (block[i] != expected) ordered = false;
                    expected = block[i] % 20_000 + 1;
                }
            }, () -> lost++, new LiveMic.Clock() {
                @Override public long now() { return now; }
                @Override public void pause(long ms) {
                    now += ms;
                    if (now >= end) mic.stop();
                }
            }, listener);
            mic.run(open());
            return this;
        }
    }

    public static void main(String[] args) throws Exception {
        live();
        deadAtStart();
        later();
        givesUp();
        deafListener();
        stopped();
        wiring();
        System.out.println("LiveMicTest: " + assertions + " assertions passed");
    }

    /** A live microphone: one recorder, every sample once and in order, in full blocks. */
    private static void live() {
        Take take = new Take(10_000, Kind.SOUND).run();
        check(take.opens == 1, "a live microphone is opened once, not " + take.opens);
        check(take.ordered && take.samples >= 9_900 * Take.PER_MS && take.samples % LiveMic.BLOCK == 0, "every sample in order: " + take.samples);
        check(take.lost == 0 && take.open == 0, "closed at the stop, never lost");
    }

    /** The owner's case: the recorder opened, but nothing is heard – the take hears without a second tap. */
    private static void deadAtStart() {
        for (Kind dead : new Kind[] { Kind.ZEROS, Kind.NOTHING, Kind.BROKEN }) {
            Take take = new Take(5_000, dead, Kind.SOUND).run();
            check(take.firstSound >= 0 && take.firstSound <= 800, dead + ": heard within a moment, not at " + take.firstSound);
            check(take.opens == 2 && take.mostOpen == 1, dead + ": closed first, then opened once more");
            check(take.lost == 0 && take.open == 0, dead + ": the take goes on to its stop");
        }
        Take slow = new Take(10_000, Kind.ZEROS, Kind.REFUSED, Kind.NOTHING, Kind.SOUND).run();
        check(slow.firstSound >= 0 && slow.firstSound <= 4_500 && slow.lost == 0, "the third try hears too: " + slow.firstSound);
    }

    private static void later() {
        Take stalls = new Take(5_000, Kind.STALLS, Kind.SOUND).run();
        check(stalls.opens == 2 && stalls.lost == 0 && stalls.samples > 4_000 * Take.PER_MS, "a recorder that stops giving samples is opened again");
        Take silent = new Take(60_000, Kind.FALLS_SILENT).run();
        check(silent.opens == 1 && silent.lost == 0, "silence after it was heard is not a dead microphone");
    }

    /** A microphone that cannot be had: the tries end; digital silence is recorded on (Dictation says so), no samples end the take. */
    private static void givesUp() {
        Take zeros = new Take(120_000, Kind.ZEROS).run();
        check(zeros.opens == 1 + LiveMic.TRIES && zeros.lost == 0, "silence: " + zeros.opens + " recorders, lost " + zeros.lost);
        for (Kind dead : new Kind[] { Kind.NOTHING, Kind.BROKEN }) {
            Take take = new Take(120_000, dead).run();
            check(take.opens == 1 + LiveMic.TRIES && take.lost == 1 && take.open == 0, dead + ": " + take.opens + " recorders, lost " + take.lost);
        }
        Take refused = new Take(120_000, Kind.ZEROS, Kind.REFUSED).run();
        check(refused.opens == 1 + LiveMic.TRIES && refused.lost == 1 && refused.open == 0, "no recorder any more: the take ends once");
        check(refused.mic.why().equals("could not be opened") && zeros.mic.why() == null, "the reason is kept for the log; a take on silence has none");
    }

    /** Review of PR 837: Android hands a service that may not have the microphone digital silence. The listener heard
     *  nothing then and stayed open, deaf, saying nothing – now it is lost after the tries, with its reason, closed. */
    private static void deafListener() {
        Take ear = new Take(120_000, Kind.ZEROS);
        ear.listener = true;
        ear.run();
        check(ear.opens == 1 + LiveMic.TRIES && ear.lost == 1 && ear.open == 0, "a listener on silence: " + ear.opens + " recorders, lost " + ear.lost);
        check("gave only silence".equals(ear.mic.why()), "its reason: " + ear.mic.why());
        check(ear.now < 30_000, "given up within the tries, not at the end: " + ear.now);
        Take heard = new Take(60_000, Kind.SOUND);
        heard.listener = true;
        heard.run();
        check(heard.opens == 1 && heard.lost == 0 && heard.mic.why() == null, "a listener that hears is left alone");
        Take quietRoom = new Take(60_000, Kind.FALLS_SILENT);
        quietRoom.listener = true;
        quietRoom.run();
        check(quietRoom.opens == 1 && quietRoom.lost == 0, "a quiet room after sound is not a deaf microphone");
    }

    private static void stopped() {
        Take take = new Take(5_000, Kind.ZEROS, Kind.SOUND);
        take.stopAtOpen = 2;
        take.run();
        check(take.open == 0 && !take.heardAfterStop && take.lost == 0, "a stop during the reopening leaves nothing open and hands nothing on");
        Take broken = new Take(100, Kind.BROKEN, Kind.SOUND).run();
        check(broken.now <= 120 && broken.opens == 1 && broken.open == 0, "a stop before the reopening is not kept waiting: " + broken.now);
    }

    /** The phone's microphone runs this loop, and never waits inside a read. */
    private static void wiring() throws Exception {
        String mic = source("Mic");
        check(mic.contains("new MicRun(this::open, this::openAgain") && source("MicRun").contains("new LiveMic("), "Mic reads through LiveMic");
        check(mic.contains("AudioRecord.READ_NON_BLOCKING"), "a read that hangs could never be noticed");
    }

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/" + name + ".java")), StandardCharsets.UTF_8);
    }
}

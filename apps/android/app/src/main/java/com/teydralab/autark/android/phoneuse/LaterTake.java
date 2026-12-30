// Owns: what was said after "Hey Autark" to the locked phone while no PC could read it (task 8.1.28, the owner on 24.12.2026: with
// the display off and no internet it must work, too). Such a take stays on the phone's disk with the company it is for
// (HeldAudio.later), over restarts as well; once that company's PC is there it is heard, oldest first, and stands in the draft (or,
// where the field is not that company's, as a held entry that comes back there: TodoButton.waitAlone), where the person reads it
// and sends or deletes it by hand (TodoButton.hearLater). Its words stand there also when the name is not among them: a hearing often writes it down wrong or leaves it out (WakeCheck), nobody could ask in time, and a sentence
// of the room is deleted sooner than one of his is said again. What nobody hears although the PC is there waits as a
// recording after TRIES. Pure Java, pinned by test/phoneuse/LaterTakeTest.java.
// Never: reads what the words ask for – a call, a meeting, a message or a "Stop" of hours ago must not begin by itself –, sends
// anything by itself, or gives a take to another company.
package com.teydralab.autark.android.phoneuse;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

final class LaterTake {
    /** The waiting pieces become recordings (BubbleSound.pack). */
    interface Pack { List<BubbleSound.Kept> pack(HeldAudio take) throws IOException; }

    /** So often the PC may be there and not hear a take before it becomes a recording. */
    static final int TRIES = 4;

    /** One take that is through: its owner's to put away (HeldAudio.taken) or to leave. */
    static final class Said {
        final HeldAudio take;
        /** Without "Hey Autark"; "" for none. */
        final String words;
        /** What nobody could hear of it, as recordings. */
        final List<BubbleSound.Kept> voice;

        Said(HeldAudio take, String words, List<BubbleSound.Kept> voice) { this.take = take; this.words = words; this.voice = voice; }
    }

    /** What one round found, in the order it was said. */
    static final class Round {
        final List<Said> said = new ArrayList<>();
        /** Something still waits: nobody heard it now. */
        boolean waits;

        /** They cannot land now: they wait on, with their words. */
        void leave() { for (Said one : said) one.take.leave(); }
    }

    /** Whether a round is due (main thread, TodoButton.hearLater): a take that ends while one runs was not in it, and needs the next. */
    static final class Due {
        private boolean waits = true;

        /** A take may wait that nobody heard: one more ended, a round was lost, another company, a start. */
        void more() { waits = true; }

        /** A round begins, with all that waits now. */
        void begins() { waits = false; }

        /** It is over. `left`: something in it was not heard. */
        void ended(boolean left) { waits |= left; }

        boolean waits() { return waits; }
    }

    private LaterTake() { }

    /** The pause after `tries` rounds in which the PC was there and did not hear. */
    static long pause(int tries) { return tries <= 0 ? 30_000 : tries == 1 ? 120_000 : 300_000; }

    /** A worker thread: hears what waits under `root` for `company`, in order, until one is not heard. `give`: what becomes of the first
     *  such one; null: it waits on. */
    static Round hear(File root, String company, HeldAudio.Hearer hearer, Pack give) {
        Round round = new Round();
        boolean packed = false;
        for (HeldAudio take : HeldAudio.later(root, company)) {
            if (round.waits) { take.leave(); continue; } // the order they were said in
            List<BubbleSound.Kept> voice = new ArrayList<>();
            try {
                take.hear(hearer, take.words());
                if (!take.isEmpty() && give != null && !packed) { voice = give.pack(take); packed = true; }
            } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            catch (IOException | RuntimeException error) { /* no room for the recording: it waits on */ }
            if (!take.isEmpty()) { round.waits = true; take.leave(); continue; }
            String said = words(take.words());
            if (said.isEmpty() && voice.isEmpty()) { take.drop(); continue; } // the name alone, or no word at all
            round.said.add(new Said(take, said, voice));
        }
        return round;
    }

    /** What of a take stands there: all but the name it began with. */
    static String words(String text) {
        if (WakeWord.heard(text)) return WakeWord.after(text).trim();
        return WakeWord.nameOnly(text) ? "" : WakeWord.near(text) ? WakeWord.afterNear(text).trim() : text.trim();
    }
}

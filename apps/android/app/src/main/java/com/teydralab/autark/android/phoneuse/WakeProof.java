// Owns: whether a hit the ear is not certain of was "Hey Autark" (owner, 26.12.2026: the bubble often started by itself, by a breath,
// or by "Autark" alone). The ear on the phone is generous, and its check (WakeCheck) came once the phone had vibrated and lit up:
// nearly every wrong start was seen before it was taken back. Of the starts by talk, music and quiet sounds nearly all lie where
// the ear is not certain (VoiceGate.CERTAIN), and of the clear calls hardly any (hotword/README.md, "Not certain: looked at first").
// So such a hit is looked at before anybody sees or feels something, while the listener keeps all that is said: the name alone is
// heard as in WakeCheck, then the first seconds, and what they leave open the PC judges once the person pauses (calls.said `doubt`).
// The name counts here only with its greeting (WakeWord.called): the same word alone is mostly talk about Autark.
// A hit without a voice in it, or with nothing behind the bare name, ends on the phone. One that was heard, and that nobody could
// judge, wakes when any of its hearings is near the words, or when the name alone was not heard to the end in time, and its take
// starts in doubt: what is not sure rings nobody. Where nobody
// can hear it now, or no PC is there to judge, it wakes as it did before, and the take checks itself: a call without internet is not lost.
// The sound of a soft call is made louder first, as its take will be (Lift): else every hearing takes it for silence.
// Never: Android, the microphone, showing or doing anything, or keeping sound or words beyond its answer.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

final class WakeProof {
    /** The PC is asked once nobody spoke for so long since the hit … */
    static final int PAUSE_MS = 700;
    /** … or so long after it when the talk goes on: a television makes no pause. */
    static final int MOST_MS = 3_500;
    private static final int STEP_MS = 250;
    /** So long the PC has to judge. */
    static final long JUDGE_MS = 4_000;
    /** So long after a look began nobody is asked for anything any more; a clear call takes less than one second. */
    static final int LOOK_MS = 8_000;
    /** And so long after its hit, for one that waited behind another look: with the last answer still out (WakeCheck.NAME_MS) the
     *  listener has all of it yet, from before the words on (WakeEar.KEEP). */
    static final int LAST_MS = 12_000;
    /** The first seconds as WakeCheck hears them, from the hit on. */
    private static final int AFTER_MS = WakeCheck.CHECK_MS - WakeCheck.HIT_MS;

    /** The sound around the hit, while the microphone runs on (WakeEar). */
    interface Sound {
        /** So many samples lie before the hit. */
        int hit();

        /** So many are there behind it by now. */
        int since();

        /** All of it up to `after` samples behind the hit, as soon as they are there. */
        short[] until(int after) throws InterruptedException;
    }

    /** Who hears and judges, asked for anew with every hit: PC and network come and go. All on the look's own thread. */
    interface Help {
        String hear(byte[] wav) throws HeldAudio.Unheard, InterruptedException;

        /** Whether a text near the words is the name written down wrong; null: no PC is in reach (WakeCheck.Near). */
        Boolean named(String text) throws Exception;

        /** What the PC makes of the whole of it: "yes", "no" or "unsure"; null: no PC is in reach. */
        String meant(String text) throws Exception;

        boolean reachable();
    }

    /** What a look found. */
    static final class Answer {
        /** It wakes. */
        final boolean call;
        /** The words were there, so the take need not be checked again. Not so where nobody could say it: its take starts in doubt. */
        final boolean known;
        /** The name heard alone was the words; and what each hearing of it wrote (WakeCheck.after). */
        final boolean alone;
        final List<String> written;
        /** What the first seconds were heard as; null: they were not. */
        final String first;
        /** Only the PC knew the words. */
        final boolean bent;

        private Answer(boolean call, boolean known, boolean alone, List<String> written, String first, boolean bent) {
            this.call = call;
            this.known = known;
            this.alone = alone;
            this.written = written;
            this.first = first;
            this.bent = bent;
        }
    }

    static final Answer NONE = new Answer(false, true, false, List.of(), null, false);
    /** Nobody could hear it, or no PC is there to judge: the take starts and checks itself. */
    static final Answer OPEN = new Answer(true, false, false, List.of(), null, false);

    private final Supplier<Help> help;

    /** `help`: who hears and judges now; null: nobody. */
    WakeProof(Supplier<Help> help) { this.help = help; }

    /** A thread of its own; waits for the sound and the network, and ends at once when interrupted. */
    Answer look(Sound sound) throws InterruptedException {
        return new Look(sound, help.get()).answer();
    }

    private static final class Look {
        private final Sound sound;
        private final Help help;
        private final int hit;
        /** The sound so far, made louder where the call was soft. */
        private short[] loud = new short[0];
        private Lift lift;
        /** The next cut of the name nobody heard yet, what the ones before were written down as, whether anybody spoke in one, and
         *  whether anybody could hear one: a cut without a voice is written down as nothing without being asked. */
        private int cut;
        private final List<String> written = new ArrayList<>();
        private boolean alone, voice, answered;
        /** So much sound lay behind the hit when the look began. */
        private int begun;

        Look(Sound sound, Help help) {
            this.sound = sound;
            this.help = help;
            this.hit = sound.hit();
        }

        Answer answer() throws InterruptedException {
            begun = sound.since();
            int longest = 0;
            for (int[] piece : WakeCheck.CUTS) longest = Math.max(longest, piece[1]);
            if (help == null) {
                // The link disappeared. A voice still wakes immediately, but the lack of a link is not evidence
                // for a voice. Give a soft start the same extra 150 ms as the longest look at the name.
                more(0);
                if (longEnough() && voicedName()) return OPEN;
                more(SpokenAudio.samples(longest));
                return longEnough() && voicedName() ? OPEN : NONE;
            }
            if (late()) return open(null); // it waited too long behind another one: the take hears it
            more(SpokenAudio.samples(longest));
            if (!longEnough()) return NONE;
            if (names(true)) return call(null, false);
            if (cut == WakeCheck.CUTS.length && !voice) return NONE;
            if (!answered && !help.reachable()) return voicedName() ? OPEN : NONE;
            more(SpokenAudio.samples(AFTER_MS));
            String first = heard();
            if (first != null && WakeWord.called(first) || names(false)) return call(first, false);
            if (first == null && !answered) return OPEN;
            if (near(first)) {
                Boolean named = named(first);
                if (named == null) return open(first);
                if (named) return call(first, true);
            }
            boolean continued = pause();
            String all = continued ? heard() : first;
            if (all == null) { // nobody could hear now whether a request stood behind it
                if (first == null || WakeWord.near(first)) return open(first);
                all = first;
            }
            if (WakeWord.called(all)) return call(all, false);
            // An empty transcription of ongoing speech is not silence. Two cuts must have heard a greeting
            // near the name. Keep listening in doubt, never authorise an action on those guesses.
            if (all.trim().isEmpty()) return continued && greeted() && help.reachable() ? open(first) : none(first);
            if (WakeWord.bareAlone(all)) return greeted() ? open(first) : none(first);
            String meant = meant(all);
            if ("yes".equals(meant)) return call(all, WakeWord.near(all));
            if ("no".equals(meant)) return NONE;
            // unsure, or no judgement; without one the bare name with a request behind it counts as before
            return near(all) || near(first) || written.stream().anyMatch(Look::near) || WakeWord.tune(all) || meant == null && WakeWord.near(all) ? open(first) : none(first);
        }

        private Answer call(String first, boolean bent) { return new Answer(true, true, alone, List.copyOf(written), first, bent); }

        /** It wakes, and nobody could say it was the words: the take starts in doubt with what was heard. Without a PC nobody would end that doubt. */
        private Answer open(String first) { return help.reachable() ? new Answer(true, false, false, List.copyOf(written), first, false) : OPEN; }

        /** It was not the words, once every cut of the name was heard. One nobody could hear, or had the time for, may still have been:
         *  the first seconds alone kept 60 of 100 calls, with the cuts it were 79 (hotword/README.md). So it is as open as a hit nobody looked at. */
        private Answer none(String first) { return cut < WakeCheck.CUTS.length ? open(first) : NONE; }

        /** Whether the name heard alone had something before it more than once ("Am Autark."), though all of it was written down as the bare name
         *  ("Ohrtag."): a very soft call loses its Hey there. */
        private boolean greeted() { return written.stream().filter(Look::near).count() > 1; }

        /** Waits for the sound up to there and makes it louder where the call was soft (Lift goes through it once, in order). */
        private void more(int after) throws InterruptedException {
            short[] all = sound.until(after);
            if (loud.length == 0) lift = Lift.of(Arrays.copyOfRange(all, Math.max(0, hit - Lift.look()), hit), hit);
            int from = loud.length;
            if (all.length <= from) return;
            loud = Arrays.copyOf(loud, all.length);
            short[] block = new short[LiveMic.BLOCK];
            for (int count; from < all.length; from += count) {
                count = Math.min(block.length, all.length - from);
                System.arraycopy(all, from, block, 0, count);
                System.arraycopy(lift == null ? block : lift.raised(block, count, false), 0, loud, from, count);
            }
        }

        /** Whether the name heard alone is the words. `early`: only until the first seconds are there – they say more. */
        private boolean names(boolean early) throws InterruptedException {
            while (cut < WakeCheck.CUTS.length && !late() && !(early && sound.since() >= SpokenAudio.samples(AFTER_MS))) {
                byte[] name = WakeCheck.name(loud, hit, WakeCheck.CUTS[cut][0], WakeCheck.CUTS[cut][1]);
                String said;
                try { said = name == null ? "" : help.hear(name); answered |= name != null; }
                catch (HeldAudio.Unheard nobody) { return false; } // the PC's model may still be waking: once more behind the first seconds
                cut++;
                voice |= name != null;
                written.add(said);
                if (WakeWord.called(said)) return alone = true;
            }
            return false;
        }

        /** The words of all the sound there is; "" without a voice, null when nobody could hear it now, or it is too late to ask. */
        private String heard() throws InterruptedException {
            int[] voiced = SpokenAudio.voicedSpan(loud, 0, loud.length);
            if (voiced == null) return "";
            if (late()) return null;
            try { return help.hear(SpokenAudio.wav(loud, voiced[0], voiced[1])); }
            catch (HeldAudio.Unheard nobody) { return null; }
        }

        /** Waits until the person pauses, or MOST_MS; true when more was said by then than the first seconds hold. */
        private boolean pause() throws InterruptedException {
            int before = loud.length, most = SpokenAudio.samples(MOST_MS);
            for (int after = before - hit; !still() && after < most; ) more(after = Math.min(most, after + SpokenAudio.samples(STEP_MS)));
            return loud.length > before;
        }

        // A 100 ms puff can touch five 32 ms frames in one cut and count as 160 ms of voice.
        // Before asking anybody, check that the sound itself spans that long. Count the quiet
        // between syllables too; the existing voice check still separates speech from room noise.
        private boolean longEnough() {
            int from = Math.max(0, hit - SpokenAudio.samples(1_500));
            int step = SpokenAudio.FRAME / 4, first = -1;
            double floor = SpokenAudio.VOICE_MIN_LEVEL * 32768;
            for (int i = from; i + step <= loud.length; i += step) {
                double sum = 0;
                for (int j = i; j < i + step; j++) sum += loud[j] * loud[j];
                if (sum < floor * floor * step) continue;
                if (first < 0) first = i;
                if (i + step - first >= SpokenAudio.samples(SpokenAudio.VOICE_MIN_MS)) return true;
            }
            return false;
        }

        private boolean voicedName() {
            return SpokenAudio.voicedSpan(loud, Math.max(0, hit - SpokenAudio.samples(1_500)), loud.length) != null;
        }

        private boolean still() {
            int[] voiced = SpokenAudio.voicedSpan(loud, hit, loud.length);
            return loud.length - (voiced == null ? hit : voiced[1]) >= SpokenAudio.samples(PAUSE_MS);
        }

        private static boolean near(String text) { return text != null && WakeWord.near(text) && !WakeWord.bare(text); }

        private boolean late() { return sound.since() >= Math.min(begun + SpokenAudio.samples(LOOK_MS), SpokenAudio.samples(LAST_MS)); }

        private Boolean named(String text) throws InterruptedException {
            try { return late() ? null : help.named(text); }
            catch (InterruptedException stop) { throw stop; }
            catch (Exception none) { return null; } // no answer in time: a second question would only make the look longer
        }

        private String meant(String text) throws InterruptedException {
            try { return late() ? null : help.meant(text); }
            catch (InterruptedException stop) { throw stop; }
            catch (Exception none) { return null; } // too late, or a PC from before the question
        }
    }

    /** What the PC is asked about the whole of it (calls.said, as SpokenRead asks for a take in doubt), and what it answered. It only reads there. */
    static Map<String, Object> question(String text, boolean locked) {
        Map<String, Object> asked = Json.map("words", text, "final", true, "places", true, "tasksDestination", true, "doubt", true);
        if (locked) asked.put("locked", true);
        return asked;
    }

    static String meant(Object answer) {
        Object meant = answer instanceof Map ? ((Map<?, ?>) answer).get("meant") : null;
        return meant instanceof String ? (String) meant : null;
    }
}

// Owns: host checks of the second check of a take "Hey Autark" started (WakeCheck; review of PR 837, finding 1): its first
// CHECK_MS are handed over exactly once, they hold the words only when the hearing's text has them near its start, nobody
// to hear them leaves the take unchecked, a take without voice holds none and goes to nobody, and a take ends on QUIET_MS
// without speech – not while the check's answer is out, and only after that answer was said (second review, finding A).
// Never: the hearing itself (Dictation.hearer) or a device.
package com.teydralab.autark.android.phoneuse;

public final class WakeCheckTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static short[] voice(int ms) {
        short[] pcm = new short[SpokenAudio.samples(ms)];
        for (int i = 0; i < pcm.length; i++) pcm[i] = (short) (6_000 * Math.sin(i * 2 * Math.PI * 180 / SpokenAudio.RATE));
        return pcm;
    }

    public static void main(String[] args) throws Exception {
        // the first seconds come in blocks of the microphone's size, and once
        WakeCheck first = new WakeCheck();
        short[] block = new short[1_600];
        java.util.Arrays.fill(block, (short) 7);
        int need = SpokenAudio.samples(WakeCheck.CHECK_MS);
        int handed = 0;
        short[] got = null;
        for (int fed = 0; fed < need + 3 * block.length; fed += block.length) {
            short[] now = first.heard(block, block.length);
            if (now != null) { handed++; got = now; check(fed + block.length >= need, "not before CHECK_MS are there"); }
        }
        check(handed == 1, "handed over once, not " + handed + " times");
        check(got != null && got.length == need && got[need - 1] == 7, "the whole first CHECK_MS");
        WakeCheck partly = new WakeCheck();
        check(partly.heard(block, 10) == null, "a short block is kept, not handed over");

        // a turn hears every pause itself: the same seconds go out later, and not while "Hey Autark, call Thomas" is acted on
        WakeCheck turns = new WakeCheck();
        turns.patient();
        int later = need + SpokenAudio.samples(WakeCheck.LATE_MS);
        handed = 0;
        for (int fed = 0; fed < later + 3 * block.length; fed += block.length) {
            java.util.Arrays.fill(block, (short) (fed < need ? 7 : 9));
            short[] now = turns.heard(block, block.length);
            if (now != null) { handed++; got = now; check(fed + block.length >= later, "a turn's take: not before LATE_MS more"); }
        }
        check(handed == 1 && got.length == need && got[0] == 7 && got[need - 1] == 7, "and still its first CHECK_MS, once");

        // what the hearing wrote decides
        short[] spoken = voice(WakeCheck.CHECK_MS);
        String[] heardBefore = new String[1];
        HeldAudio.Hearer says = (wav, before) -> { heardBefore[0] = before; return "Hey Autark, schreib Mama"; };
        check(Boolean.TRUE.equals(WakeCheck.words(spoken, says)), "the words in its text: the take stays");
        check("".equals(heardBefore[0]), "the check is heard on its own, not after earlier text");
        HeldAudio.Hearer other = (wav, before) -> "Er hat ein Auto gekauft";
        check(Boolean.FALSE.equals(WakeCheck.words(spoken, other)), "other words: a wrong reaction");
        HeldAudio.Hearer nobody = (wav, before) -> { throw new HeldAudio.Unheard("no link"); };
        check(WakeCheck.words(spoken, nobody) == null, "nobody could hear it: unchecked, not wrong");
        boolean[] asked = new boolean[1];
        HeldAudio.Hearer counted = (wav, before) -> { asked[0] = true; return "Hey Autark"; };
        check(Boolean.FALSE.equals(WakeCheck.words(new short[need], counted)) && !asked[0], "no voice at all: no words, and nothing goes out");

        // quiet: since the take began or last spoke
        check(!WakeCheck.quiet(9_999, 0, 0), "not before QUIET_MS");
        check(WakeCheck.quiet(10_000, 0, 0), "nobody spoke since it began");
        check(!WakeCheck.quiet(15_000, 0, 6_000), "speech restarts the count");
        check(WakeCheck.quiet(16_000, 0, 6_000), "QUIET_MS after the last speech");
        check(!WakeCheck.quiet(15_000, 6_000, 0), "a take's own beginning counts, not an old speech mark");

        // a quiet end waits for the check: a slow hearing's "wrong" comes first, then the take may end (finding A)
        WakeCheck slow = new WakeCheck();
        check(slow.ends(10_000, 0, 0), "before the first seconds are complete, quiet ends the take as usual");
        short[] firstSeconds = null;
        while (firstSeconds == null) firstSeconds = slow.heard(spoken, spoken.length);
        check(!slow.ends(60_000, 0, 0), "the first seconds went to the hearing: no quiet end while their answer is out");
        boolean[] endedBeforeAnswer = { true };
        Boolean[] answer = new Boolean[1];
        slow.answer(firstSeconds, other, words -> { answer[0] = words; endedBeforeAnswer[0] = slow.ends(60_000, 0, 0); });
        check(Boolean.FALSE.equals(answer[0]), "the answer is said: a wrong reaction");
        check(!endedBeforeAnswer[0], "while the answer is said the take still may not end on quiet");
        check(slow.ends(60_000, 0, 0), "once it was said, quiet ends the take");
        check(!slow.ends(60_000, 55_000, 0), "and still only after QUIET_MS without speech");

        WakeCheck broken = new WakeCheck();
        short[] brokenFirst = null;
        while (brokenFirst == null) brokenFirst = broken.heard(spoken, spoken.length);
        HeldAudio.Hearer fails = (wav, before) -> { throw new IllegalStateException("a hearing's own error"); };
        try { broken.answer(brokenFirst, fails, words -> { }); check(false, "the hearing's error goes on to the worker"); }
        catch (IllegalStateException expected) { /* the worker's to log */ }
        check(broken.ends(60_000, 0, 0), "an error of the hearing does not switch the quiet end off");

        WakeCheck gone = new WakeCheck();
        while (gone.heard(spoken, spoken.length) == null) { /* fill */ }
        gone.unasked();
        check(gone.ends(60_000, 0, 0), "a check whose worker was gone does not hold the take open");
        System.out.println("WakeCheckTest: " + assertions + " assertions passed");
    }
}

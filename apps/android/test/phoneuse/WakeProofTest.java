// Owns: host checks of the look at a hit the ear is not certain of (WakeProof, 26.12.2026): with its greeting the name wakes at
// once, "Autark" alone, "Hey Alter", a breath and talk do not, the PC judges only what stays open and only after a pause, and where
// nobody can hear it now it wakes as before. The real WakeProof, WakeWord, WakeCheck and Lift over sound and hearings made here.
// Never: the ear itself (VoiceGateTest), the microphone running on meanwhile (WakeEarTest), or a real recognizer.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class WakeProofTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** Sound that is all there: 2.5 s before the hit and `spoken` ms of a voice from 1.5 s before it on, then silence. */
    private static final class Said implements WakeProof.Sound {
        static final int HIT = SpokenAudio.samples(2_500);
        final short[] pcm = new short[HIT + SpokenAudio.samples(6_000)];
        /** So much of it anybody waited for, and so much passed meanwhile. */
        int asked, passed;

        /** Syllables, as a voice has them: a tone without a pause is a room's noise (SpokenAudio.voicedSpan). */
        Said(int spoken, int amplitude) {
            int from = HIT - SpokenAudio.samples(1_500);
            for (int i = from; i < from + SpokenAudio.samples(spoken); i++) {
                double t = (double) (i - from) / SpokenAudio.RATE;
                if (t % 0.3 < 0.2) pcm[i] = (short) Math.round(amplitude * Math.sin(2 * Math.PI * (150 + 10 * t) * t));
            }
        }

        @Override public int hit() { return HIT; }

        @Override public int since() { return Math.max(asked, passed); }

        @Override public short[] until(int after) {
            asked = Math.max(asked, after);
            return java.util.Arrays.copyOf(pcm, HIT + asked);
        }

        int waited() { return asked * 1_000 / SpokenAudio.RATE; }
    }

    /** Whoever hears and judges: the cuts of the name, the first seconds, the whole of it; null: nobody could hear that now. */
    private static final class Asked implements WakeProof.Help {
        final List<String> did = new ArrayList<>();
        final String name, first, whole;
        Boolean named = false;
        String meant = "no";
        boolean reachable = true, refuses, silent;
        int loudest, texts, names;
        /** So many cuts of the name are heard; the next ones get no answer in time. */
        int cuts = 3;
        /** What each cut is heard as, where they differ. */
        String[] each;
        /** Each hearing takes so long (ms) of this sound. */
        Said during;
        int takes;

        Asked(String name, String first, String whole) {
            this.name = name;
            this.first = first;
            this.whole = whole;
        }

        @Override public String hear(byte[] wav) throws HeldAudio.Unheard {
            for (int i = 44; i + 1 < wav.length; i += 2) loudest = Math.max(loudest, Math.abs((short) (wav[i] & 0xff | wav[i + 1] << 8)));
            boolean cut = wav.length < 2 * SpokenAudio.samples(2_000); // the longest cut of the name and its hush are 1.7 s
            String said = cut ? names++ < cuts ? each == null ? name : each[names - 1] : null : texts++ == 0 ? first : whole;
            did.add(cut ? "name" : texts == 1 ? "first" : "whole");
            if (during != null) during.passed = during.since() + SpokenAudio.samples(takes);
            if (said == null) throw new HeldAudio.Unheard("nobody");
            return said;
        }

        @Override public Boolean named(String text) throws Exception {
            did.add("named");
            if (silent) throw new Exception("no answer in time");
            return named;
        }

        @Override public String meant(String text) throws Exception {
            did.add("meant " + text);
            if (refuses) throw new Exception("a PC from before the question");
            return meant;
        }

        @Override public boolean reachable() { return reachable; }

        boolean judged() { for (String one : did) if (one.startsWith("meant")) return true; return false; }
    }

    private static WakeProof.Answer look(Said said, Asked asked) throws Exception { return new WakeProof(() -> asked).look(said); }

    /** It wakes, and nobody could say it was the words: the take starts in doubt with what was heard. */
    private static boolean doubt(WakeProof.Answer answer, String first, String... written) {
        return answer.call && !answer.known && answer != WakeProof.OPEN && !answer.alone && !answer.bent && java.util.Objects.equals(first, answer.first) && answer.written.equals(List.of(written));
    }

    private static void calls() throws Exception {
        Said said = new Said(1_600, 6_000);
        Asked plain = new Asked("Hey Autark.", null, null);
        WakeProof.Answer answer = look(said, plain);
        check(answer.call && answer.known && answer.alone && !answer.bent && answer.first == null && answer.written.equals(List.of("Hey Autark.")), "the name heard alone is the words");
        check(plain.did.equals(List.of("name")) && said.waited() <= 150, "one hearing, " + said.waited() + " ms behind the hit: " + plain.did);

        Asked first = new Asked("Hä?", "Hey Autark, ruf Thomas an.", null);
        answer = look(new Said(3_500, 6_000), first);
        check(answer.call && answer.known && !answer.alone && "Hey Autark, ruf Thomas an.".equals(answer.first) && !first.judged(), "the first seconds hold them: " + first.did);

        Asked named = new Asked("Hey Ottawa.", "Hey Ottawa, was hat Anna geschrieben?", null);
        named.named = true;
        answer = look(new Said(3_500, 6_000), named);
        check(answer.call && answer.known && answer.bent && !named.judged(), "a name written down wrong is the PC's to know: " + named.did);

        Said soft = new Said(1_600, 60);
        Asked lifted = new Asked("Hey Autark.", null, null);
        check(look(soft, lifted).call && lifted.loudest > 600, "a soft call is heard louder than it was said: " + lifted.loudest);
    }

    private static void noCalls() throws Exception {
        for (String alone : new String[] { "Autark.", "Auto ark.", "Oh tar.", "Tark.", "" }) {
            Asked bare = new Asked(alone, alone, alone);
            WakeProof.Answer answer = look(new Said(1_600, 6_000), bare);
            check(!answer.call && !bare.judged(), "“" + alone + "” alone is no call, and the PC is not asked: " + bare.did);
        }
        Said talk = new Said(7_000, 6_000);
        Asked over = new Asked("Autark", "Autark ist echt", "Autark ist echt gut geworden, finde ich");
        check(!look(talk, over).call && over.did.contains("meant Autark ist echt gut geworden, finde ich"), "talk about Autark: the PC hears the whole of it: " + over.did);
        check(talk.waited() == WakeProof.MOST_MS, "and not for ever: " + talk.waited());
        over = new Asked("Autark", "Autark ist echt", "Autark ist echt gut");
        over.meant = "unsure";
        check(!look(new Said(4_000, 6_000), over).call, "in doubt the bare name is none");
        over.meant = "yes";
        over.texts = 0;
        WakeProof.Answer answer = look(new Said(4_000, 6_000), over);
        check(answer.call && answer.known, "unless the PC takes it for one");
        Asked near = new Asked("Hey Ottawa.", "Hey Ottawa, was", "Hey Ottawa, was hat Anna geschrieben?");
        near.meant = "unsure";
        check(doubt(look(new Said(3_500, 6_000), near), "Hey Ottawa, was", "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa.") && near.judged(), "in doubt near the words it wakes and stays in doubt: nobody confirmed it");
        Asked cut = new Asked("Hey Ottawa.", "Wir ernähren uns", "Wir ernähren uns von Gemüse");
        cut.meant = "unsure";
        check(doubt(look(new Said(3_500, 6_000), cut), "Wir ernähren uns", "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa."), "also when only the name heard alone was near them");
        cut.meant = "no";
        cut.texts = 0;
        check(look(new Said(3_500, 6_000), cut) == WakeProof.NONE, "but a no of the PC is one");
        Asked friend = new Asked("Hey Alter.", "Hey Alter, was", "Hey Alter, was geht?");
        check(!look(new Said(2_500, 6_000), friend).call && !friend.did.contains("named"), "“Hey Alter” is a greeting among friends: " + friend.did);

        Said breath = new Said(0, 0);
        Asked nobody = new Asked("Hey Autark.", "Hey Autark.", "Hey Autark.");
        check(!look(breath, nobody).call && nobody.did.isEmpty() && breath.waited() <= 150, "without a voice nothing goes out, and it is over at once: " + nobody.did);
    }

    /** Very soft calls, as a recognizer wrote them down (27.12.2026): what the check before this look did not end, it does not end either. */
    private static void soft() throws Exception {
        Asked lost = new Asked(null, "Ohrtag.", "Ohrtag.");
        lost.each = new String[] { "Vertrag.", "Am Autark.", "Vortrag." };
        check(doubt(look(new Said(1_600, 6_000), lost), "Ohrtag.", lost.each) && !lost.judged(), "the bare name, and something before it in the cuts: it wakes, in doubt: " + lost.did);
        lost = new Asked(null, "Autark.", "Autark.");
        lost.each = new String[] { "Autark.", "Am Autark.", "Autark." };
        check(look(new Said(1_600, 6_000), lost) == WakeProof.NONE, "in one cut alone it is a slip: " + lost.did);
        for (String meant : new String[] { "unsure", null, "no", "yes" }) {
            Asked tune = new Asked("Nie oft.", "Nie auf.", "Die oben.");
            tune.meant = meant;
            WakeProof.Answer answer = look(new Said(1_600, 6_000), tune);
            check(tune.judged() && ("no".equals(meant) ? answer == WakeProof.NONE : "yes".equals(meant) ? answer.call && answer.known : doubt(answer, "Nie auf.", "Nie oft.", "Nie oft.", "Nie oft.")), "the tune of the words and nothing else: " + meant + " " + tune.did);
        }
        Asked unclear = new Asked("Hey Ottawa.", "", "");
        Said ongoing = new Said(6_000, 6_000);
        check(doubt(look(ongoing, unclear), "", "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa.") && ongoing.waited() == WakeProof.MOST_MS,
                "a blank hearing while speaking keeps a repeated near-name in doubt, never confirmed");
        unclear = new Asked("Hey Ottawa.", "", "");
        check(look(new Said(1_600, 6_000), unclear) == WakeProof.NONE, "no command behind a guess");
        unclear = new Asked(null, "", "");
        unclear.each = new String[] { "", "Hey Ottawa.", "" };
        check(look(new Said(6_000, 6_000), unclear) == WakeProof.NONE, "one guessed greeting is not enough");
        Asked talk = new Asked("Nie oft.", "Nie auf dem", "Nie auf dem Berg war er allein");
        talk.meant = "unsure";
        check(look(new Said(3_500, 6_000), talk) == WakeProof.NONE, "with a sentence behind it it is talk: " + talk.did);
    }

    /** Offline, or a PC that does not answer: a call must not be lost, and talk need not wake the phone. */
    private static void nobodyThere() throws Exception {
        check(new WakeProof(() -> null).look(new Said(1_600, 6_000)) == WakeProof.OPEN && WakeProof.OPEN.call && !WakeProof.OPEN.known, "nobody to ask: it wakes as before");
        Said said = new Said(1_600, 6_000);
        Asked offline = new Asked(null, null, null);
        offline.reachable = false;
        check(look(said, offline) == WakeProof.OPEN && offline.did.size() == 1 && said.waited() <= 150, "and does not wait for the rest first: " + offline.did);
        Asked waking = new Asked(null, null, null);
        check(look(new Said(1_600, 6_000), waking) == WakeProof.OPEN && waking.did.size() > 2, "a PC whose ear still wakes up is asked again: " + waking.did);
        Asked late = new Asked("Hey Ottawa.", "Hey Ottawa, was", "Hey Ottawa, was hat Anna geschrieben?");
        late.refuses = true;
        check(doubt(look(new Said(3_500, 6_000), late), "Hey Ottawa, was", "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa.") && late.judged(), "near the words, and no judgement: it wakes, in doubt");
        late = new Asked("Hey Ottawa.", null, null);
        check(doubt(look(new Said(3_500, 6_000), late), null, "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa."), "the same when only the name alone could be heard");
        for (String name : new String[] { "Autark", "Hä?" }) {
            late = new Asked(name, null, null);
            check(doubt(look(new Said(3_500, 6_000), late), null, name, name, name) && !late.judged(), "“" + name + "”, and nobody could hear what stood behind it: it wakes, in doubt");
        }
        late = new Asked("Hey Ottawa.", "Hey Ottawa, was", "Hey Ottawa, was hat Anna geschrieben?");
        late.silent = true;
        check(doubt(look(new Said(3_500, 6_000), late), "Hey Ottawa, was", "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa.") && late.did.contains("named") && !late.judged(), "no answer in time: it wakes, and no second question makes it longer: " + late.did);
        late = new Asked("Autark, ruf", "Autark, ruf Thomas", "Autark, ruf Thomas an");
        late.meant = null;
        check(doubt(look(new Said(3_500, 6_000), late), "Autark, ruf Thomas", "Autark, ruf", "Autark, ruf", "Autark, ruf"), "a request behind the bare name is not lost when no PC judges it");
        late = new Asked("Hey Ottawa.", "Hey Ottawa, was", null);
        late.named = null;
        late.reachable = false;
        check(look(new Said(3_500, 6_000), late) == WakeProof.OPEN, "without a PC nobody would end a doubt: the take checks itself");
        Asked cut = new Asked(null, null, null); // no plan, no PC
        cut.reachable = false;
        check(look(new Said(0, 0), cut) == WakeProof.NONE && cut.did.isEmpty(), "offline silence must not wake the phone");
        Said puff = new Said(0, 0);
        java.util.Random noise = new java.util.Random(23);
        for (int i = Said.HIT - SpokenAudio.samples(100); i < Said.HIT; i++) puff.pcm[i] = (short) (noise.nextInt(4096) - 2048);
        Asked noiseAsName = new Asked("Hey Autark.", "Hey Autark.", "Hey Autark.");
        check(look(puff, noiseAsName) == WakeProof.NONE && noiseAsName.did.isEmpty(), "short air noise never goes for transcription");
        check(look(puff, cut) == WakeProof.NONE && cut.did.isEmpty(), "short air noise while offline");
        check(new WakeProof(() -> null).look(puff) == WakeProof.NONE, "short air noise as the link disappears");
        check(new WakeProof(() -> null).look(new Said(1_600, 60)) == WakeProof.OPEN, "a soft voice still wakes without a link");
        Asked talk = new Asked("Wir ernähren", "Wir ernähren uns", "Wir ernähren uns hauptsächlich von Gemüse");
        talk.refuses = true;
        check(look(new Said(3_500, 6_000), talk) == WakeProof.NONE, "talk far from them is none without the PC");
        for (String meant : new String[] { "no", "unsure", null }) { // the network stumbles at the second cut only
            Asked lost = new Asked("Ruf Clara", "Ruf Clara an", "Ruf Clara an und frag nach dem Schlüssel");
            lost.cuts = 1;
            lost.meant = meant;
            WakeProof.Answer answer = look(new Said(3_500, 6_000), lost);
            check(lost.judged() && ("no".equals(meant) ? answer == WakeProof.NONE : doubt(answer, "Ruf Clara an", "Ruf Clara")), "a cut without an answer leaves it open, unless the PC says no: " + meant + " " + lost.did);
        }
        Asked gone = new Asked("Hey Ottawa.", "Hey Ottawa, was", null);
        gone.named = null;
        check(doubt(look(new Said(3_500, 6_000), gone), "Hey Ottawa, was", "Hey Ottawa.", "Hey Ottawa.", "Hey Ottawa.") && !gone.judged(), "the PC was gone for a moment");
    }

    /** A look has its time from its own beginning, and one that waited behind another ends before the listener forgets its sound. */
    private static void late() throws Exception {
        Asked slow = new Asked("Hey Ottawa.", "Hey Ottawa, was", "Hey Ottawa, was hat Anna geschrieben?");
        slow.during = new Said(3_500, 6_000);
        slow.takes = 3_000;
        check(doubt(look(slow.during, slow), "Hey Ottawa, was", "Hey Ottawa.", "Hey Ottawa.") && slow.did.equals(List.of("name", "first", "name")), "after eight seconds nobody hears or judges any more: " + slow.did);
        Asked talk = new Asked("Wir ernähren", "Wir ernähren uns", "Wir ernähren uns hauptsächlich von Gemüse");
        talk.during = new Said(3_500, 6_000);
        talk.takes = 3_000;
        check(doubt(look(talk.during, talk), "Wir ernähren uns", "Wir ernähren", "Wir ernähren") && talk.did.equals(List.of("name", "first", "name")), "a cut nobody had time to hear may still be the words, far as the rest is from them: " + talk.did);
        talk = new Asked("Wir ernähren", "Wir ernähren uns", "Wir ernähren uns hauptsächlich von Gemüse");
        talk.during = new Said(3_500, 6_000);
        talk.takes = 2_100;
        check(look(talk.during, talk) == WakeProof.NONE && talk.did.equals(List.of("name", "first", "name", "name")), "with every cut heard it is none, too late as it is for the PC: " + talk.did);
        talk = new Asked("Autark.", "Autark.", "Autark.");
        talk.during = new Said(1_600, 6_000);
        talk.takes = 3_000;
        check(doubt(look(talk.during, talk), "Autark.", "Autark.", "Autark.") && !talk.judged(), "the same for the name with nothing behind it: its greeting may be in the last cut: " + talk.did);

        Said waited = new Said(3_500, 6_000);
        waited.passed = SpokenAudio.samples(WakeProof.LOOK_MS + 500);
        Asked behind = new Asked("Hey Ottawa.", "Hey Ottawa, was hat Anna geschrieben?", null);
        behind.named = true;
        check(look(waited, behind).known && behind.did.contains("named"), "one that waited behind another is asked about as well: " + behind.did);
        waited.passed = SpokenAudio.samples(9_000); // a call whose greeting got lost, behind a look of nine seconds
        behind = new Asked("Ruf Clara", "Ruf Clara an", null);
        behind.during = waited;
        behind.takes = 1_600;
        check(doubt(look(waited, behind), "Ruf Clara an", "Ruf Clara") && behind.did.equals(List.of("first", "name")), "one with two cuts left at the end of its time is not thrown away: " + behind.did);
        waited.passed = SpokenAudio.samples(WakeProof.LAST_MS);
        behind = new Asked("Hey Autark.", "Hey Autark.", "Hey Autark.");
        check(doubt(look(waited, behind), null) && behind.did.isEmpty(), "but not once its sound is about to go: the take hears it, in doubt: " + behind.did);
        behind.reachable = false;
        check(look(waited, behind) == WakeProof.OPEN && behind.did.isEmpty(), "or checks itself, without a PC");
        check(WakeProof.LAST_MS + WakeCheck.NAME_MS + WakeCheck.HIT_MS < 20_000, "the last answer comes before the listener forgets the words (WakeEar.KEEP)");
    }

    private static void question() {
        Map<String, Object> asked = WakeProof.question("Autark, ruf an", true);
        check("Autark, ruf an".equals(asked.get("words")) && Boolean.TRUE.equals(asked.get("doubt")) && Boolean.TRUE.equals(asked.get("final")) && Boolean.TRUE.equals(asked.get("locked")), "a take in doubt asks the same: " + asked);
        check(!WakeProof.question("Autark", false).containsKey("locked"), "an open phone says nothing of a lock");
        check("no".equals(WakeProof.meant(Map.of("meant", "no"))) && WakeProof.meant(Map.of()) == null && WakeProof.meant("no") == null && WakeProof.meant(null) == null, "only its judgement counts");
    }

    public static void main(String[] args) throws Exception {
        calls();
        noCalls();
        soft();
        nobodyThere();
        late();
        question();
        System.out.println("WakeProofTest: " + assertions + " assertions passed");
    }
}

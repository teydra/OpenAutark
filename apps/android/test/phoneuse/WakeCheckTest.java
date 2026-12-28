// Owns: host checks of the second check of a take "Hey Autark" started (WakeCheck; review of PR 837, finding 1): its first
// CHECK_MS are handed over exactly once, they hold the words only when the hearing's text has them near its start, nobody
// to hear them leaves the take unchecked, a take without voice holds none and goes to nobody, and a take ends on QUIET_MS
// without speech – not while the check's answer is out, and only after that answer was said (second review, finding A). A text
// near the words asks the PC's model, one that holds them never waits for it, and without its yes the take goes (23.12.2026).
// The name's own second is heard alone while the first seconds still run, up to three cuts, and one that holds it is enough; it
// lies where the ear heard the words, needs a voice in it, stops with the take, and never says where the request begins.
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
        for (int i = 0; i < pcm.length; i++) { // the tone rises all the time, so no two places of it are alike
            double t = (double) i / SpokenAudio.RATE;
            pcm[i] = (short) (6_000 * Math.sin(2 * Math.PI * (150 + 10 * t) * t));
        }
        return pcm;
    }

    /** A text near the words is the PC's model's to say, and nothing but its yes keeps the take. */
    private static void model(short[] spoken) throws Exception {
        String near = "Hey Ottawa, was hat Anna geschrieben?";
        WakeCheck direct = new WakeCheck();
        check(direct.clearWake("Hey, Autark, Moonwalk, zeig die Preise"), "from the start of the take");
        check(!direct.clearWake("He said Hey Autark, Moonwalk, click this"), "not a quote");
        check(!direct.clearWake("Autark, Moonwalk, open prices"), "not the name on its own");
        direct.always();
        check(!direct.clearWake("Hey Autark, Moonwalk, open prices"), "not without a wake hit");
        int[] asked = new int[1];
        for (String text : new String[] { "Hey Autark, schreib Mama", "Hey Ortaque, I need an overview of all", "Hotar call Thomas." }) {
            WakeCheck sure = new WakeCheck();
            sure.near((said) -> { asked[0]++; return false; });
            check(sure.holds(text), "“" + text + "” holds the words");
        }
        check(asked[0] == 0, "and a text that holds them never waits for the PC");
        for (String text : new String[] { "Wir ernähren uns hauptsächlich von Gemüse", "", "ヘイ、アウターク、電気をつけて" }) {
            WakeCheck far = new WakeCheck();
            far.near((said) -> { asked[0]++; return true; });
            check(!far.holds(text), "“" + text + "” is far from them");
        }
        check(asked[0] == 0, "and goes to no model");

        String[] shown = new String[1];
        WakeCheck yes = new WakeCheck();
        yes.near((said) -> { asked[0]++; shown[0] = said; return true; });
        check(Boolean.TRUE.equals(yes.words(spoken, (wav, before) -> near)), "near them, and the model knew the name: the take stays");
        check(asked[0] == 1 && near.equals(shown[0]), "asked once, with the text");
        check("Was hat Anna geschrieben?".equals(yes.after(near, near)), "its text goes on without the garbled name");
        check("Aotar tell the team that I am sick".equals(yes.after("Aotar tell the team that I am sick", near)), "and whole where nothing says where the name ends");
        check("Ruf Thomas an.".equals(yes.after("Hey Autark, ruf Thomas an.", near)), "a second hearing that wrote the name well is cut as ever");
        yes.words(spoken, (wav, before) -> near);
        check(asked[0] == 1, "and not a second time");
        WakeCheck judged = new WakeCheck();
        judged.words(spoken, (wav, before) -> near);
        judged.meant(near);
        check("Was hat Anna geschrieben?".equals(judged.after(near, near)), "the PC judged the whole take a yes: the garbled name goes as well");
        WakeCheck no = new WakeCheck();
        no.near((said) -> false);
        check(Boolean.FALSE.equals(no.words(spoken, (wav, before) -> near)), "the model said no: a wrong reaction");
        check(near.equals(no.after(near, near)), "and nothing is cut from what is no name");
        check(Boolean.FALSE.equals(new WakeCheck().words(spoken, (wav, before) -> near)), "nobody to ask: a wrong reaction, as before");

        // review of 24.12.2026, no internet and the phone's own login hears: no PC in reach is no "no"
        int[] tries = new int[1];
        boolean[] there = new boolean[1];
        WakeCheck offline = new WakeCheck();
        offline.near((said) -> { tries[0]++; return there[0] ? true : null; });
        check(offline.words(spoken, (wav, before) -> near) == null && offline.holds(near) == null, "nobody could say it: the take goes on unchecked");
        check(near.equals(offline.after(near, near)), "and nothing is cut from it");
        check(Boolean.FALSE.equals(offline.holds("Wir ernähren uns hauptsächlich von Gemüse")) && tries[0] == 2, "far from the name it stays a no, and nobody is asked");
        there[0] = true;
        check(Boolean.TRUE.equals(offline.holds(near)) && "Was hat Anna geschrieben?".equals(offline.after(near, near)), "the PC is back: it is asked again, and its yes counts");
        there[0] = false;
        check(Boolean.FALSE.equals(offline.holds(near)) && tries[0] == 3, "once: an answer is not asked for twice");

        // too late, a PC that does not know the question, and an error of ours: dropped, and quiet ends the take again
        for (Exception none : new Exception[] { new java.io.IOException("the link refused: too late, or unsure not known"), new IllegalStateException("ours") }) {
            WakeCheck lost = new WakeCheck();
            lost.near((said) -> { throw none; });
            Boolean[] answer = new Boolean[1];
            lost.answer(whole(lost, spoken), (wav, before) -> near, words -> answer[0] = words);
            check(Boolean.FALSE.equals(answer[0]), none + ": the take goes, it is not left recording unchecked");
            check(lost.ends(60_000, 0, 0), none + ": quiet ends a take again");
        }

        // while the PC thinks, the take does not end on quiet
        WakeCheck thinking = new WakeCheck();
        boolean[] ended = { true };
        thinking.near((said) -> { ended[0] = thinking.ends(60_000, 0, 0); return true; });
        thinking.answer(whole(thinking, spoken), (wav, before) -> near, words -> { });
        check(!ended[0], "no quiet end while the model's answer is out");
        check(thinking.ends(60_000, 0, 0), "and quiet ends it once that is there");

        // the wire: the start of the text and the question, and only a plain yes is one
        java.util.Map<String, Object> question = WakeCheck.question("Hey Ottawa " + "x".repeat(500));
        check(((String) question.get("words")).length() == WakeCheck.NAME_CHARS && Boolean.TRUE.equals(question.get("unsure")), "the first " + WakeCheck.NAME_CHARS + " letters go, as a question");
        check(WakeCheck.yes(java.util.Map.of("kind", "named", "named", true)), "a yes");
        for (Object other : new Object[] { null, "true", java.util.Map.of("kind", "named", "named", false), java.util.Map.of("named", "true"), java.util.Map.of("kind", "send") }) {
            check(!WakeCheck.yes(other), other + " is no yes");
        }
    }

    /** The name heard alone: which sound goes out, when, how often, and what its yes changes. */
    private static void alone(short[] spoken) throws Exception {
        String lost = "Hey, would you fancy a quick chat with Thomas?";
        int hit = SpokenAudio.samples(WakeCheck.HIT_MS), late = hit + SpokenAudio.samples(150);
        java.util.List<Integer> sizes = new java.util.ArrayList<>();
        java.util.List<byte[]> sent = new java.util.ArrayList<>();
        String[] says = { "Hey, I would.", "Hey Autark, fan", "never" };

        WakeCheck early = new WakeCheck();
        early.again((wav, before) -> { sent.add(wav); sizes.add(wav.length); return says[sizes.size() - 1]; });
        check(early.heard(spoken, late - 1) == null && !early.cuttable(), "not before the longest cut is there");
        check(!early.alone(true) && sizes.isEmpty(), "and nothing goes out");
        check(early.heard(spoken, 1) == null && early.cuttable() && !early.cuttable(), "then once, long before the first seconds are complete");
        check(early.alone(true) && sizes.size() == 2, "cut after cut until one holds the words");
        int quiet = SpokenAudio.samples(WakeCheck.HUSH_MS), head = SpokenAudio.wav(new short[0], 0, 0).length;
        check(sizes.get(0) == head + 2 * (SpokenAudio.samples(1_500) + quiet) && sizes.get(1) == head + 2 * (SpokenAudio.samples(1_400) + quiet), "only the name's own second and a half goes, and silence behind it");
        short[] own = new short[SpokenAudio.samples(1_500) + quiet];
        System.arraycopy(spoken, hit - SpokenAudio.samples(1_500), own, 0, SpokenAudio.samples(1_500));
        check(java.util.Arrays.equals(sent.get(0), SpokenAudio.wav(own, 0, own.length)), "and it is the second and a half before the net heard the words");
        check(early.alone(true) && early.holds(lost) && sizes.size() == 2, "a yes stays one, and nothing is heard again");
        for (String text : new String[] { lost, "Hey, cancel the meeting with Anna", "Hey, ruf Thomas an und sag ihm ab", "Order Thomas, please, call him.", "Call Clara, no wait, Thomas", "Call Clara." }) {
            check(text.equals(early.after(text, lost)) && text.equals(early.after(text, null)), "the name heard alone cuts nothing off “" + text + "”");
        }
        check("".equals(early.after("Hey Ottawa.", null)) && "".equals(early.after("Hey, Otto!", null)), "only a text that is nothing but the name goes: the person has not said what they want yet");
        for (String text : new String[] { "Hey, stop.", "Hey, call Otto.", "Hey, ruf Thomas an.", "Stop." }) check(text.equals(early.after(text, null)), "“" + text + "” is a request");
        check("Ruf Thomas an.".equals(early.after("Hey Autark, ruf Thomas an.", null)), "and a name written well goes as ever");

        // the hearing wrote the same wrong words for the name twice: alone, and at the start of the take (run 4, 24.12.2026)
        String[] twice = { "Hey all.", "Hey all dark know that." };
        int[] cuts = new int[1];
        WakeCheck same = new WakeCheck();
        same.again((wav, before) -> twice[cuts[0]++]);
        whole(same, spoken);
        check(same.cuttable() && same.alone(false) && cuts[0] == 2, "the second cut holds the words");
        check("Note that the cellar door is stuck.".equals(same.after("Hey all, note that the cellar door is stuck.", null)), "what the name's own second was written as goes off the start");
        check("".equals(same.after("Hey all.", null)), "and alone it is no request yet");
        // sure of the name, and the text does not show it: the PC is told
        for (String text : new String[] { "He owed I know that the cellar door is stuck.", "Er auter ruft Thomas an.", "Call Clara, no wait, Thomas." }) check(same.hidden(text, same.after(text, null)), "it may still begin with the bent name: \u201c" + text + "\u201d");
        for (String text : new String[] { "Hey Autark, ruf Thomas an.", "Hey all, note that the cellar door is stuck.", "Hey all.", "" }) check(!same.hidden(text, same.after(text, null)), "nothing of it is left: \u201c" + text + "\u201d");
        WakeCheck unnamed = new WakeCheck();
        unnamed.always();
        check(!unnamed.hidden("The door is open.", "The door is open."), "a take that any voice started has no name in it");
        for (String text : new String[] { "Hey Thomas, I will be late.", "Hey, all of them are ill.", "Hey all of you, come in.", "Hey call Thomas, tell him I am late.", "All, note that." }) {
            check(text.equals(same.after(text, null)), "and nothing else does: \u201c" + text + "\u201d");
        }

        // the first seconds are complete: they are heard first, what is left of the cuts behind them, the model last
        int[] heard = new int[2];
        WakeCheck behind = new WakeCheck();
        behind.again((wav, before) -> { heard[0]++; return "Hey."; });
        behind.near((said) -> { heard[1]++; return heard[0] == WakeCheck.CUTS.length; });
        short[] first = whole(behind, spoken);
        check(behind.cuttable() && !behind.alone(true) && heard[0] == 0, "no cut goes ahead of the complete first seconds");
        check(Boolean.TRUE.equals(behind.words(first, (wav, before) -> "Hey Ottawa, was hat Anna geschrieben?")) && heard[0] == 3 && heard[1] == 1, "the model is asked once every cut was a no");
        WakeCheck well = new WakeCheck();
        well.again((wav, before) -> { heard[0]++; return ""; });
        check(Boolean.TRUE.equals(well.words(whole(well, spoken), (wav, before) -> "Hey Autark, schreib Mama")) && heard[0] == 3, "a text that holds the words needs no cut");

        // nobody hears it now, or the words are not what started the take: as it was without it
        WakeCheck nobody = new WakeCheck();
        nobody.again((wav, before) -> { heard[0]++; throw new HeldAudio.Unheard("no link"); });
        first = whole(nobody, spoken);
        check(nobody.cuttable() && Boolean.FALSE.equals(nobody.words(first, (wav, before) -> lost)) && heard[0] == 4, "nobody to hear it: one try, and a wrong reaction as before");
        WakeCheck any = new WakeCheck();
        any.always();
        whole(any, spoken);
        check(!any.cuttable(), "a take from any voice has no name to hear");
        place(spoken);
        open(spoken);
    }

    /** What a look finds whose every cut of the name is written down as `name`, whose first seconds are `first`, and that nobody
     *  judges; `since`: so much later it began (ms). */
    private static WakeProof.Answer left(short[] spoken, String name, String first, int since) throws Exception {
        int[] texts = new int[1];
        return new WakeProof(() -> new WakeProof.Help() {
            @Override public String hear(byte[] wav) { return texts[0]++ < WakeCheck.CUTS.length && wav.length < 2 * SpokenAudio.samples(2_000) ? name : first; }
            @Override public Boolean named(String text) { return false; }
            @Override public String meant(String text) { return null; }
            @Override public boolean reachable() { return true; }
        }).look(new WakeProof.Sound() {
            @Override public int hit() { return SpokenAudio.samples(WakeCheck.HIT_MS); }
            @Override public int since() { return SpokenAudio.samples(since); }
            @Override public short[] until(int after) { return java.util.Arrays.copyOf(spoken, hit() + after); }
        });
    }

    /** The ear was not certain, and the look left it open: only the name with its greeting makes the take somebody's. */
    private static void open(short[] spoken) throws Exception {
        String about = "Autark, ruf Thomas an.";
        int[] heard = new int[1], near = new int[1];
        for (int since : new int[] { 0, WakeProof.LAST_MS }) {
            boolean looked = since == 0; // else it waited too long, and the take hears the cuts itself
            WakeProof.Answer found = left(spoken, "Autark", about, since);
            check(found.call && !found.known && found.written.size() == (looked ? WakeCheck.CUTS.length : 0), "left open, " + found.written);
            heard[0] = near[0] = 0;
            WakeCheck take = new WakeCheck();
            take.again((wav, before) -> { heard[0]++; return "Autark"; });
            take.near((text) -> { near[0]++; return true; });
            take.proved(found);
            whole(take, spoken);
            check(take.cuttable() && !take.holds(about) && !take.alone(false), "the bare name ends no doubt, in no hearing of it");
            check(heard[0] == (looked ? 0 : WakeCheck.CUTS.length) && near[0] == 0, "no cut is heard twice, and the PC judges the whole take, not the name: " + heard[0] + ", " + near[0]);
            check(take.says("Hey Autark, ruf Thomas an.") && take.holds("Hey Autark, ruf Thomas an."), "with its greeting it does");
            check("Ruf Thomas an.".equals(take.after(about, found.first)), "and once the PC said yes, the bare name goes off the start as ever");
        }
        WakeCheck garbled = new WakeCheck();
        garbled.again((wav, before) -> { throw new HeldAudio.Unheard("nobody"); });
        garbled.near((text) -> true);
        garbled.proved(left(spoken, "Hey Ottawa.", "Hey Ottawa, was hat Anna geschrieben?", 0));
        whole(garbled, spoken);
        check(garbled.cuttable() && garbled.holds("Hey Ottawa, was hat Anna geschrieben?"), "a greeting and a name written down wrong is still the PC's to know");
        WakeCheck certain = new WakeCheck();
        certain.again((wav, before) -> "Autark");
        whole(certain, spoken);
        check(certain.cuttable() && certain.alone(false) && certain.says(about), "where the ear was certain, the bare name counts as before");
    }

    /** Which sound of the take each cut is, and when none goes out. */
    private static void place(short[] spoken) throws Exception {
        int[][] pieces = { { 1_500, 0 }, { 1_250, 150 }, { 1_000, 0 } };
        // -1: not known; the ear had listened for longer than the take keeps, for two seconds, and for one
        for (int before : new int[] { -1, 2_500, 2_000, 1_000 }) {
            int hit = SpokenAudio.samples(before < 0 ? 2_500 : before);
            java.util.List<byte[]> sent = new java.util.ArrayList<>();
            WakeCheck check = new WakeCheck();
            check.words(before < 0 ? -1 : hit);
            check.again((wav, text) -> { sent.add(wav); return ""; });
            int last = hit + SpokenAudio.samples(150);
            check(check.heard(spoken, last - 1) == null && !check.cuttable(), before + ": not before the longest cut is there");
            check.heard(java.util.Arrays.copyOfRange(spoken, last - 1, last), 1);
            check(check.cuttable() && !check.alone(true), before + ": then every cut");
            check(sent.size() == pieces.length, before + ": " + sent.size() + " cuts");
            for (int n = 0; n < sent.size(); n++) {
                int from = Math.max(0, hit - SpokenAudio.samples(pieces[n][0])), length = hit + SpokenAudio.samples(pieces[n][1]) - from;
                short[] cut = java.util.Arrays.copyOf(java.util.Arrays.copyOfRange(spoken, from, from + length), length + SpokenAudio.samples(250));
                check(java.util.Arrays.equals(sent.get(n), SpokenAudio.wav(cut, 0, cut.length)), before + ": cut " + n + " begins " + pieces[n][0] + " ms before the words and ends " + pieces[n][1] + " ms behind them");
            }
        }

        // nobody speaks where the name should be: nothing of it goes out
        int[] asked = new int[1];
        short[] silent = spoken.clone();
        java.util.Arrays.fill(silent, 0, SpokenAudio.samples(3_200), (short) 3);
        WakeCheck hush = new WakeCheck();
        hush.again((wav, before) -> { asked[0]++; return "Hey Autark"; });
        whole(hush, silent);
        check(hush.cuttable() && !hush.alone(false) && asked[0] == 0, "a cut without a voice goes to nobody");

        // the take was dropped while a cut was heard: the others stay here
        WakeCheck dropped = new WakeCheck();
        dropped.again((wav, before) -> { asked[0]++; Thread.currentThread().interrupt(); return "Hey."; });
        whole(dropped, spoken);
        check(dropped.cuttable() && !dropped.alone(false) && asked[0] == 1, "nothing goes out after the take was dropped");
        check(Thread.interrupted(), "and the worker still knows it is to stop");

        // the plan does not hear it now: the next cut would only keep the take's own hearing waiting
        WakeCheck deaf = new WakeCheck();
        deaf.again((wav, before) -> { asked[0]++; throw new HeldAudio.Unheard("too late"); });
        whole(deaf, spoken);
        check(deaf.cuttable() && !deaf.alone(false) && !deaf.alone(false) && asked[0] == 2, "one try, whoever asks again");

        // the PC loads its model while the first cut waits for it: the cuts are not lost, they come behind the first seconds
        String lost = "Hey, would you fancy a quick chat with Thomas?";
        for (boolean loaded : new boolean[] { true, false }) {
            java.util.List<byte[]> sent = new java.util.ArrayList<>();
            WakeCheck cold = new WakeCheck();
            cold.again((wav, before) -> {
                sent.add(wav);
                if (sent.size() == 1 || !loaded) throw new HeldAudio.Unheard("too late");
                return sent.size() == 2 ? "Hey." : "Hey Autark";
            });
            int early = SpokenAudio.samples(WakeCheck.HIT_MS + 150);
            cold.heard(spoken, early);
            check(cold.cuttable() && !cold.alone(true) && sent.size() == 1, "one try while the first seconds still run");
            short[] first = null;
            for (int at = early, step = SpokenAudio.samples(100); first == null; at += step) first = cold.heard(java.util.Arrays.copyOfRange(spoken, at, at + step), step);
            check(Boolean.valueOf(loaded).equals(cold.words(first, (wav, before) -> lost)), "loaded " + loaded + ": what the first seconds lost, the cuts bring back or not");
            check(sent.size() == (loaded ? 3 : 2) && java.util.Arrays.equals(sent.get(0), sent.get(1)), "loaded " + loaded + ": the same cut once more, and no third time");
            check(cold.alone(false) == loaded && sent.size() == (loaded ? 3 : 2), "loaded " + loaded + ": and that is all");
        }
    }

    /** Feeds a check until its first seconds are complete. */
    private static short[] whole(WakeCheck check, short[] spoken) {
        short[] first = null;
        while (first == null) first = check.heard(spoken, spoken.length);
        return first;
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
        check(Boolean.TRUE.equals(new WakeCheck().words(spoken, says)), "the words in its text: the take stays");
        check("".equals(heardBefore[0]), "the check is heard on its own, not after earlier text");
        HeldAudio.Hearer other = (wav, before) -> "Er hat ein Auto gekauft";
        check(Boolean.FALSE.equals(new WakeCheck().words(spoken, other)), "other words: a wrong reaction");
        HeldAudio.Hearer nobody = (wav, before) -> { throw new HeldAudio.Unheard("no link"); };
        check(new WakeCheck().words(spoken, nobody) == null, "nobody could hear it: unchecked, not wrong");
        boolean[] asked = new boolean[1];
        HeldAudio.Hearer counted = (wav, before) -> { asked[0] = true; return "Hey Autark"; };
        check(Boolean.FALSE.equals(new WakeCheck().words(new short[need], counted)) && !asked[0], "no voice at all: no words, and nothing goes out");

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
        model(spoken);
        alone(spoken);
        System.out.println("WakeCheckTest: " + assertions + " assertions passed");
    }
}

// Owns: the second check of a take that "Hey Autark" started (review of PR 837, finding 1; Manager 19.12.2026: 14 wrong
// reactions in 4.9 hours of speech are too many for a listener that opens a panel). The net on the phone (WordEar) is the
// generous first stage, this is the strict second: the take's first CHECK_MS, from just before the words on, go to the same
// hearing as its pieces (Dictation.hearer – the person's plan, else Autark), and the take stays only when their text holds
// the words near its start (WakeWord.heard). So a wrong reaction folds away within seconds, and only those seconds of sound
// left the phone for it. And a take from the words ends by itself once nobody spoke for QUIET_MS (quiet), so that not even
// one that passed the check records for hours or holds the screen – but not while the check's answer is out (ends; second
// review of PR 837, finding A: a take that ended on quiet first was the person's, and a wrong reaction's words went into the
// draft).
// Where every pause is heard anyway (patient: SpokenTurn), that hearing holds the words as well and mostly comes first. The
// same seconds were still heard twice, one after the other, and "Call Thomas" waited one to three seconds for it (22.12.2026).
// So the first seconds are handed over LATE_MS later there: only somebody who talks on without a pause is checked by them.
// A hearing that knows no Autark also writes words for it that no distance of sounds tells from a sentence ("Hey Ottawa, was hat
// Anna geschrieben?"): about one real call in five was thrown away. Such a text, when it sounds near the words (WakeWord.near), is
// shown to the small model on the PC (holds, calls.said `unsure`), and only its yes keeps the take. A text that holds the words
// never waits for it. One from before the question and no answer in NAME_MS are a no, as it was without it (23.12.2026). No PC in
// reach says neither: the take goes on unchecked, as when nobody could hear it, and a later text asks again (review of 24.12.2026:
// "Hey Ottawa, call Thomas", said without internet and heard by the phone's own login, was thrown away).
// And often the hearing makes ordinary words of the name or leaves it out, because the sentence behind it wins: "Hey Autark,
// would you fancy …" comes back as "Hey, would you fancy …" (18 of 40 lost calls in the emulator were not even near). Heard
// alone, the name's own second and a half often comes out right: 26 of those 40 came back, and of 60 other calls the net had
// heard 54 were kept instead of 49, with none of 20 wrong wakes (hotword/README.md, 23.12.2026). So that piece is heard up to
// CUTS.length times (alone), as soon as its sound is there, each time from and to another moment; what the
// first seconds have not answered by then comes behind them. It says that the words were there, not where the request begins.
// A PC that hears by itself puts its model away after five minutes, and the first piece after that comes back too late. By the
// time the first seconds are heard the model is there, so the same piece is asked once more then.
// A no is no end any more where a turn hears every pause (patient; the owner, 23.12.2026: it stopped while he was still speaking):
// the take is in doubt then (Dictation.doubted), and the PC judges all that was said (SpokenTurn). The PC's model is asked about a near
// text once: later that judgement asks more. A take without the words (always) still ends on a no: any voice starts one.
// A hit the ear was not certain of went through all this before the take began (WakeProof, 26.12.2026): what that found comes along
// (proved), and nothing is heard twice. Where it could not say it, the take starts in doubt, and the bare name does not end that
// doubt here either (says): else "Autark" in a sentence about it would make such a take somebody's.
// Never: Android, or a take dropped for want of a hearing – nobody could hear it now, so it goes on unchecked and ends on quiet.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

final class WakeCheck {
    /** The words and a moment around them: the take begins Hotword.BACK_MS before the hit. */
    static final int CHECK_MS = 4_000;
    /** A take from the words in which nobody spoke this long ends (the words' own sound counts as speaking). */
    static final long QUIET_MS = 10_000;
    /** A turn's take: how long after its first CHECK_MS they are handed over. "Hey Autark, call Thomas" and its pause fit in. */
    static final int LATE_MS = 3_000;

    /** The take begins so long before the moment the net heard the words (Hotword.BACK_MS), which is where the name ends … */
    static final int HIT_MS = 2_500;
    /** … and the name alone is heard from so long before that moment to so long after it, one cut after the other until one
     *  holds the words. Where a television talks before the name, a later start finds it. */
    static final int[][] CUTS = { { 1_500, 0 }, { 1_250, 150 }, { 1_000, 0 } };
    /** So long one of them may take, the plan and the PC together (NameHearer): the take's own hearing waits behind it. */
    static final int ALONE_WAIT_MS = 2_000;
    /** Silence behind such a cut: a sound that breaks off is written down worse. */
    static final int HUSH_MS = 250;

    /** So long the PC has for it: its model answers in about a second. */
    static final long NAME_MS = 5_000;
    /** So much of the text goes there: the start says it, and the rest may be the room's talk. */
    static final int NAME_CHARS = 200;

    /** The PC's model: whether this text begins with the words, written down wrong. Worker thread; no answer is false, null: no PC is in reach. */
    interface Near { Boolean named(String text) throws Exception; }

    /** Gets the check's answer (words), on the worker. */
    interface Said { void answer(Boolean words); }

    private final short[] first = new short[SpokenAudio.samples(CHECK_MS)];
    private int count, seen;
    private volatile boolean handed;
    private volatile int late;
    /** The first seconds were handed over and their answer is not said yet. */
    private volatile boolean asking;
    /** Gap b1 G2: the take began at any voice, not at the words (Hotword.always). */
    private volatile boolean always;

    private Near near = (text) -> false;
    /** Only the PC's model knew the words. */
    private volatile boolean bent;
    /** The worker: it was asked already. */
    private boolean asked;

    /** Where in the take the net heard the words. */
    private int hit = SpokenAudio.samples(HIT_MS);
    /** The sound of every cut is there (the microphone's thread says so). */
    private volatile boolean cuttable;
    /** The worker: the next cut nobody heard yet, and whether one held the words. */
    private int cut;
    private volatile boolean alone;
    /** The ear was not certain of the hit, and a look at it left it open (WakeProof): the name counts only with its greeting. */
    private boolean strict;
    /** What the cuts were written down as: nothing but the name, in the recognizer's words for it (after). */
    private final List<String> written = new CopyOnWriteArrayList<>();

    private HeldAudio.Hearer again = (wav, before) -> { throw new HeldAudio.Unheard("nobody"); };

    /** Before the take starts: who is asked about a text near the words. */
    void near(Near near) { this.near = near; }

    /** Before the take starts: who hears the name alone. */
    void again(HeldAudio.Hearer again) { this.again = again; }

    /** Before the take starts: how many of its samples lie before the moment the net heard the words (MicSource.words; -1: not
     *  known). Fewer than HIT_MS when the ear had only just begun to listen. */
    void words(int samples) { if (samples >= 0) hit = Math.min(samples, hit); }

    /** The microphone's thread, after heard: true once, when the name alone can be heard (alone). */
    boolean cuttable() {
        if (cuttable || always || count < hit + SpokenAudio.samples(longest())) return false;
        return cuttable = true;
    }

    private static int longest() {
        int most = 0;
        for (int[] piece : CUTS) most = Math.max(most, piece[1]);
        return most;
    }

    /** A worker thread: whether the name's own second, heard alone, is the words. `early`: only until the first seconds are
     *  complete – then they are heard first, and what is left of the cuts comes behind them (holds), the one nobody heard in
     *  time among them. */
    boolean alone(boolean early) throws InterruptedException {
        while (!alone && cuttable && cut < CUTS.length && !(early && handed)) {
            if (Thread.currentThread().isInterrupted()) return false; // the take was dropped: nothing more of it goes out
            byte[] name = name(first, hit, CUTS[cut][0], CUTS[cut][1]);
            try {
                String said = name == null ? "" : again.hear(name, "");
                written.add(said);
                alone = says(said);
                if (alone) TestLink.log("kept by the name alone");
            }
            catch (HeldAudio.Unheard nobody) { // nor the next one now: the take's own hearing waits
                if (!early) cut = CUTS.length;
                return false;
            }
            cut++;
        }
        return alone;
    }

    /** Before the take starts: what a look at the words found already (WakeProof). No cut it heard is heard again. */
    void proved(WakeProof.Answer answer) {
        strict = !answer.known;
        cut = strict ? answer.written.size() : CUTS.length;
        written.addAll(answer.written);
        alone = answer.alone;
        bent = answer.bent;
    }

    /** A job needs the greeting and name first, never a guess or a quote later in the take. */
    boolean clearWake(String text) {
        return !strict && !bent && !always && WakeWord.called(text)
            && text.matches("(?isu)^[\\s\\p{P}]*(hey|hei|hay|hi|hallo|herr)[\\s\\p{P}]+(au|o|ar)th?a(rk|rch)\\b.*");
    }

    /** Whether a text of this take holds the words. */
    boolean says(String text) { return strict ? WakeWord.called(text) : WakeWord.heard(text); }

    /** The recording of the name alone out of `sound`, from `before` ms before the moment the net heard it (`hit`) to `after` ms
     *  behind it; null when nobody speaks in it. */
    static byte[] name(short[] sound, int hit, int before, int after) {
        int from = Math.max(0, hit - SpokenAudio.samples(before)), length = hit + SpokenAudio.samples(after) - from;
        if (SpokenAudio.voicedSpan(sound, from, from + length) == null) return null;
        short[] pcm = new short[length + SpokenAudio.samples(HUSH_MS)];
        System.arraycopy(sound, from, pcm, 0, length);
        return SpokenAudio.wav(pcm, 0, pcm.length);
    }

    /** A worker thread: whether this text of the take holds the words. When it does not, the name alone is heard, and the PC is
     *  asked only when that did not hold them either and the text is near. null: near, and no PC is there to say it. */
    Boolean holds(String text) throws InterruptedException {
        if (says(text)) { TestLink.log("kept by its text"); return true; }
        if (alone(false)) return true;
        if (asked || !WakeWord.near(text) || strict && WakeWord.bare(text)) return false;
        asked = true;
        Boolean named;
        try { named = near.named(text); }
        catch (InterruptedException stop) { throw stop; }
        catch (Exception none) { named = false; } // too late, or a PC from before the question: as good as a no
        if (named == null) { asked = false; return null; } // nobody was asked
        if (named) TestLink.log("kept by the small model");
        return bent = named;
    }

    /** The PC judged the whole take: it is for Autark. What stands in the name's place goes as after near's yes. */
    void meant(String text) { bent |= WakeWord.near(text); }

    /** The take's text without the words. `first`: what was heard in its first seconds (WakeWord.after). When neither holds
     *  them and only the name heard alone did, the text stays whole: it may have lost the name altogether, and then its start is
     *  the request's ("Call Clara, no wait, Thomas"). Only what the name's own second was written as too goes: "Hey all, note that
     *  the cellar door is stuck." was read as words to a group and stayed on the phone (24.12.2026). */
    String after(String text, String first) {
        TestLink.log("name in the text: " + (WakeWord.heard(text) || first != null && WakeWord.heard(first)));
        if (WakeWord.heard(text) || first != null && WakeWord.heard(first)) return WakeWord.after(text, first);
        if (alone) return WakeWord.nameOnly(text) ? "" : WakeWord.afterSame(text, written);
        return bent ? WakeWord.afterNear(text) : text;
    }

    /** Whether a text whose take is sure of the words hides them: after found nothing to take off (`rest`), so its start is what a
     *  recognizer made of the name, or the request itself. The PC is told (calls.said `called`): "He owed I know that the cellar
     *  door is stuck." was read as other people's talk and stayed on the phone (24.12.2026). */
    boolean hidden(String text, String rest) { return !always && !text.isEmpty() && text.equals(rest) && !WakeWord.heard(text); }

    /** What the PC is asked (calls.said), and whether its answer is a yes: nothing else is one. */
    static Map<String, Object> question(String text) { return Json.map("words", text.substring(0, Math.min(NAME_CHARS, text.length())), "unsure", true); }
    static boolean yes(Object answer) { return answer instanceof Map && Boolean.TRUE.equals(((Map<?, ?>) answer).get("named")); }

    /** Before the take starts: its first seconds keep it only when spoken to me, and unheard ones end it. */
    void always() { always = true; }

    /** Before the take starts: each of its pauses is heard on its own (LATE_MS). */
    void patient() { late = SpokenAudio.samples(LATE_MS); }

    /** The microphone's thread, each block of the take: its first CHECK_MS once they are complete (once), else null. From
     *  then on the take does not end on quiet until answer returned or unasked. */
    short[] heard(short[] block, int n) {
        if (handed) return null;
        int room = Math.min(n, first.length - count);
        System.arraycopy(block, 0, first, count, room);
        count += room;
        seen += n;
        if (seen < first.length + late) return null;
        handed = asking = true;
        return first;
    }

    /** A worker thread: says what the first seconds hold (words) – before a quiet end may come, so a "wrong" reaches the
     *  owner first – and lets the quiet end come however it ends (a hearing's other errors too: else quiet would be off). */
    void answer(short[] first, HeldAudio.Hearer hearer, Said said) throws InterruptedException {
        try { said.answer(always ? spokenTo(first, hearer) : words(first, hearer)); }
        finally { asking = false; }
    }

    /** The answer will never come (the take's worker was gone). */
    void unasked() { asking = false; }

    /** The microphone's thread: whether a take from the words ends now – quiet, and no answer of its check out. */
    boolean ends(long now, long began, long spokeAt) { return !asking && quiet(now, began, spokeAt); }

    /** A worker thread: whether the first seconds hold the words; null when nobody could hear them now, or say it (holds). Without any voice in
     *  them they hold none – the take's own pieces would go to nobody either (SpokenAudio.voicedSpan). */
    Boolean words(short[] first, HeldAudio.Hearer hearer) throws InterruptedException {
        int[] voiced = SpokenAudio.voicedSpan(first, 0, first.length);
        if (voiced == null) return false;
        String text;
        try { text = hearer.hear(SpokenAudio.wav(first, voiced[0], voiced[1]), ""); }
        catch (HeldAudio.Unheard nobody) { return null; }
        return holds(text);
    }

    /** A worker thread, a take without the words (b1 G2): whether its first seconds were spoken to me (Addressed); false also
     *  when nobody could hear them now – a voice nobody checked must not become a take. */
    static Boolean spokenTo(short[] first, HeldAudio.Hearer hearer) throws InterruptedException {
        int[] voiced = SpokenAudio.voicedSpan(first, 0, first.length);
        if (voiced == null) return false;
        try { return Addressed.to(hearer.hear(SpokenAudio.wav(first, voiced[0], voiced[1]), "")); }
        catch (HeldAudio.Unheard nobody) { return false; }
    }

    /** Whether a take from the words has been quiet long enough to end: nobody spoke for QUIET_MS since it began or last. */
    static boolean quiet(long now, long began, long spokeAt) { return now - Math.max(began, spokeAt) >= QUIET_MS; }
}

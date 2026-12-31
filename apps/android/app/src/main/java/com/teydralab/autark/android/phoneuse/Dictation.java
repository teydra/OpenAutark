// Owns: one dictation take of the to-do bubble (owner 20.11.2026: as good as the app's own) – the microphone (Mic) records
// 16 kHz PCM, every SpokenAudio.PIECE_MS a piece is cut at a quiet moment and goes to the PC at once, the rest when the
// take finishes; each piece is uploaded (files.upload) and heard by the PC (voice.transcribe in the person's language,
// the text so far as context) – one after another on a worker thread, so the texts join in order. The take's whole text
// comes back once on the main thread, what nobody heard beside it (kept()). A take that was pure
// digital silence says that Android kept the microphone from the bubble. A take that reaches TAKE_MAX_MS, or one the phone
// can hold no more of (HeldAudio.full), tells its owner (`full`, main thread), who finishes it the usual way. Used by the
// panel's mic and the dot's hold (TodoButton). STIMME 21.11.2026: a piece is first heard by the person's ChatGPT plan from
// the phone itself (PlanHearing, the plan login from the PC – kept encrypted between starts, KeptLogins); only a piece that
// gave nothing there goes to the PC as above. 24.11.2026: a piece is heard from just before its first to just after its last
// voice, and one without voice by nobody (SpokenAudio.voicedSpan). Einfach-Runde 29.11.2026: a piece neither the plan nor
// the PC heard is no failure – it waits in the take's HeldAudio (later pieces behind it, so the words keep their order) and
// is tried again with the next piece; the take is never cut short or thrown away for it.
// 19.12.2026 (owner: long dictations without a limit, and none is lost): every piece is on the phone's disk before anybody
// hears it (HeldAudio.take), so a take may run for hours; at its end what still waits becomes recordings of the draft
// (BubbleSound.pack). leave() – the window, the link or the app's call took the take away – keeps all of it for the owner's
// next look (HeldAudio.left); only a Forget cancels. A take of the locked phone (later, task 8.1.28) that ends with no PC there is not
// the draft's yet: it waits on the disk for its words (waits, LaterTake).
// 28.11.2026 (task_ce8270pp): a take may record from MixedMic instead – the microphone with the phone's sound – the rest
// is the same.
// 19.12.2026 (review of PR 837): a take that "Hey Autark" started (called) has its first seconds heard once more on their
// own – no words in them, and its owner cancels it as a wrong reaction – and it ends by itself on quiet (WakeCheck).
// 23.12.2026 (the owner: it must not stop while somebody speaks): where a turn hears every pause (patient), no words in them only
// put the take in doubt (doubted). In doubt the whole take is heard once more in one piece (whole): a hearing understands a sentence
// better than its parts. The turn ends the doubt (meant), or the take.
// 22.12.2026 (task 2.1.99): in such a take a pause is when nobody near speaks (VoiceEar), not when it is quiet – beside a fan or
// a television it never was. Any other take keeps the loudness: the person ends it with a tap.
// Never: loses what was said, sends a piece twice, or answers twice.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.Toast;
import com.teydralab.autark.android.R;
import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

final class Dictation {
    /** The take's end (main thread, once): its text ("" when nothing was heard yet) and a line for the person, or null. */
    interface Done { void heard(String text, String problem); }

    private static final long UPLOAD_MS = 60_000;
    /** A minute of speech heard by the PC's local model can take a while on a slow PC. */
    private static final long HEAR_MS = 120_000;
    /** The longest take, far beyond any dictation: it finishes by itself (the person forgot it running). */
    static final int TAKE_MAX_MS = 4 * 60 * 60_000;
    /** A take that is left waits at most this long for its worker before it lets go of its files. */
    private static final long LEAVE_MS = 10_000;

    private final MicSource mic;
    private final Done done;
    private final Runnable full;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor((job) -> {
        Thread thread = new Thread(job, "autark-dictation");
        thread.setDaemon(true);
        return thread;
    });
    private final TakeSound take = new TakeSound(this::keep, SpokenAudio.samples(TAKE_MAX_MS));
    private volatile long spokeAt, softTo;
    private volatile float level;
    /** The take began with "Hey Autark": the words are in its sound, not in its text. */
    private boolean called;
    /** A take from the words: its sample behind which a voice is more than them, how many came, and whether one was there. */
    private volatile long after;
    private long counted;
    private volatile boolean followed;
    /** A take from the words: its first seconds are heard once more on their own, and it ends on quiet (WakeCheck). */
    private final WakeCheck check = new WakeCheck();
    private Runnable sure, wrong;
    /** Its first seconds held the words, or the PC judged that it is for Autark (meant). */
    private volatile boolean confirmed;
    /** They did not, and nobody judged the take yet. */
    private volatile boolean doubted;
    private boolean hidden;
    /** The words soFar gave last, with the name. */
    private String given = "";
    /** The worker, in doubt: the take's text heard in one piece, and up to which text of its pieces that reaches. */
    private String wholeSaid, wholeOf;
    private volatile boolean patient, deaf, later;
    /** Whether the person speaks (a take from the words; the Mic's thread once it runs). */
    private VoiceEar ear;
    private volatile long began;
    private final HeldAudio.Hearer checker, checkerWhole;
    /** What the check heard in the first seconds: where the words end when the whole take's text lost them (WakeWord.after). */
    private volatile String firstSaid;
    private final HeldAudio held;
    private final BubbleSound sound;
    private final UseLink link;
    private final HeldAudio.Hearer hearer;
    /** A hearing is queued and not begun: it takes every piece there is, so a dead link never queues one wait per piece. */
    private final AtomicBoolean queued = new AtomicBoolean();
    /** `full` is said once. */
    private final AtomicBoolean ended = new AtomicBoolean();
    private volatile boolean cancelled;
    private volatile List<BubbleSound.Kept> kept = new ArrayList<>();
    private volatile BubbleSound.Kept spoken;
    private volatile boolean waits;
    /** A piece of this take was written by the PC's small model for want of a better way: said once, with the words. */
    private volatile boolean smallModel;
    private final Context context;

    /** The take keeps its pieces under `takes` and leaves what nobody heard in `sound`. `full` runs on the main thread when
     *  the take can go no further or the microphone went; the owner then finishes it. */
    Dictation(Context context, UseLink link, String language, File takes, BubbleSound sound, Done done, Runnable full) {
        this(context, link, language, takes, sound, done, full, new Mic(context));
    }

    /** The same take recording from `source` (28.11.2026: MixedMic – the microphone with the phone's sound). */
    Dictation(Context context, UseLink link, String language, File takes, BubbleSound sound, Done done, Runnable full, MicSource source) {
        this.mic = source;
        this.context = context;
        this.held = HeldAudio.take(takes, System.currentTimeMillis(), link == null ? null : link.origin());
        this.sound = sound;
        this.link = link;
        this.done = done;
        this.full = full;
        this.hearer = hearer(link, language, small -> { if (small) smallModel = true; }); // once a piece came from the small model, the take says so
        HeldAudio.Hearer first = hearer(link, language, small -> { }); // the check's words never reach the person
        this.checkerWhole = first;
        this.checker = (wav, before) -> firstSaid = first.hear(wav, before);
        check.again(alone(link, language));
        check.near((text) -> named(link, text));
    }

    /** A worker thread: whether the PC takes a text near the name for it (WakeCheck.Near); null when no PC is in reach, or it went meanwhile. */
    static Boolean named(UseLink link, String text) throws Exception {
        if (link == null || !link.reachable()) return null;
        try { return WakeCheck.yes(link.request("calls.said", WakeCheck.question(text), WakeCheck.NAME_MS)); }
        catch (UseLink.Refused refused) { if (!link.reachable()) return null; throw refused; }
    }

    /** Who hears and judges a hit the ear was not certain of (WakeProof), as a take's first seconds (WakeCheck) and a take in doubt are; null: nobody. */
    static WakeProof.Help looks(String language) {
        UseLink link = UseLink.linked();
        if (link == null) return null;
        HeldAudio.Hearer alone = alone(link, language);
        return new WakeProof.Help() {
            @Override public String hear(byte[] wav) throws HeldAudio.Unheard, InterruptedException { return alone.hear(wav, ""); }

            @Override public Boolean named(String text) throws Exception { return Dictation.named(link, text); }

            @Override public String meant(String text) throws Exception {
                return link.reachable() ? WakeProof.meant(link.request("calls.said", WakeProof.question(text), WakeProof.JUDGE_MS)) : null;
            }

            @Override public boolean reachable() { return link.reachable(); }
        };
    }

    /** What nobody could hear, as recordings of the draft (read in done). */
    List<BubbleSound.Kept> kept() { return kept; }

    /** The sound of the words, when all of them were heard: it goes along where they go (2.1.114; read in done), else null. */
    BubbleSound.Kept spoken() { return spoken; }

    /** Said to the locked phone of `company`: when nobody can hear all of it, or its PC is not there, the take waits for that PC with
     *  its words (waits). null: it goes the usual way after all – somebody tapped Send, and the recording goes along. */
    void later(String company) {
        later = company != null;
        held.later(company);
    }

    /** Whether it is such a take. */
    boolean later() { return later; }
    String origin() { return link == null ? "" : link.origin(); }

    /** Nothing came back because the take waits on the disk for its PC (read in done). */
    boolean waits() { return waits; }

    /** The owner has the words (a worker thread, once they are on the disk): the take's own copy goes. */
    void taken() { held.taken(); }

    /** When the person was last heard speaking (SystemClock.elapsedRealtime; 0: not yet). */
    long spokeAt() { return spokeAt; }

    /** Whether somebody spoke behind the words before the take began. They were looked at first (WakeProof), so a short request may be over by
     *  now, and all of it is heard in one go: spokeAt then says when it was heard, not when it was said. */
    boolean ahead() { return ear != null && ear.ahead(); }

    /** Until when a softer voice may still be the person's (VoiceEar.softFor; the same clock). */
    long softTo() { return softTo; }

    /** How loud it is now, 0 to 1 (the recording's waves). */
    float level() { return level; }

    /** Whether a take from the words heard more than them (main thread): what a fold ends no more. */
    boolean wentOn() { return sure() && (followed || check.after(held.words(), firstSaid).codePoints().anyMatch(Character::isLetterOrDigit)); }

    /** The take begins with the words that started it (before start()). Once its first seconds were heard (WakeCheck, main
     *  thread, at most one of them): `sure` when they hold the words, `wrong` when they do not – a wrong reaction, the owner
     *  cancels the take; a patient one is in doubt instead (doubted). Nobody could hear them: neither, and the take goes on. */
    void called(Runnable sure, Runnable wrong) { called(sure, wrong, false); }

    /** `always` (b1 G2, no words): the first seconds keep the take only when they were spoken to me (Addressed), and nobody to
     *  hear them is a wrong too – else every voice in the room would record unchecked. */
    void called(Runnable sure, Runnable wrong, boolean always) {
        ear = new VoiceEar(Hotword.net(context, R.raw.silero_vad));
        if (always) check.always();
        else { // the hit lies BACK_MS into the take, or sooner when the listener had only just opened
            int hit = mic.words() < 0 ? SpokenAudio.samples(Hotword.BACK_MS) : mic.words();
            after = hit + mic.late() + SpokenAudio.samples(VoiceEar.HUM_MS);
            ear.humming(hit, after);
            if (mic.late() > SpokenAudio.RATE) ear.before(hit + SpokenAudio.samples((int) SpokenTurn.WORDS_MS), hit + mic.late()); // it was looked at: a clear call is answered sooner
        }
        called = true;
        check.words(mic.words());
        this.sure = sure;
        this.wrong = wrong;
        WakeProof.Answer proved = mic.proved();
        if (always || proved == null) return;
        check.proved(proved); // it was looked at before the phone answered: the take is somebody's from the start, or in doubt
        firstSaid = proved.first;
        if (doubted = !proved.known) return;
        confirmed = true;
        main.post(() -> { if (!cancelled) sure.run(); });
    }

    /** The words of a take so far (main thread); null when something of it could not be heard now. */
    interface SoFar { void words(String text); }

    /** 22.12.2026 (SpokenTurn): the person pauses – what was said until now is heard, only the new piece of it, and the take
     *  goes on. For a take from the words this is a check as good as WakeCheck's, and mostly sooner: without them in the text
     *  the take is in doubt (doubted), and `said` hears the whole text then. `amid`: the person still speaks, and the last word
     *  or two are left for the next time (TakeSound.cut). True when that holds for a voice that had just begun in the pause. */
    boolean soFar(boolean amid, SoFar said) {
        boolean begun = take.cut(amid);
        run(() -> {
            take.written();
            held.hear(hearer, held.words());
            String all = text();
            boolean whole = held.isEmpty();
            if (called && !confirmed && whole) {
                checked(check.holds(all)); // the turn does not end while the PC is asked: it waits for this look
                if (!confirmed) {
                    if (!patient) return;
                    all = whole(all);
                    if (check.says(all)) checked(true); // in one piece the name came out right
                }
            }
            String text = all;
            main.post(() -> {
                if (cancelled || take.closed()) return;
                String rest = rest(text);
                if (whole) given = text;
                hidden = whole && called && confirmed && check.hidden(text, rest);
                said.words(whole ? rest : null);
            });
        });
        return begun;
    }

    /** The take's words for its turn: without the name – but in doubt with it, as that is what the PC judges. */
    private String rest(String text) { return called && !doubted() ? check.after(text, firstSaid) : text; }

    /** How long the words soFar gave last are by now (main thread): once a doubt is over, the name is gone from them. */
    int given() { return rest(given).length(); }

    /** Only a greeting and name heard together count for a hands-free job, never a model's repair. */
    boolean clearWake() { return called && confirmed && !doubted && check.clearWake(given); }

    /** Whether the words soFar just gave may still begin with what was made of the name, though the take is sure of it (main thread). */
    boolean hidden() { return hidden; }

    /** In doubt, the worker: everything said so far heard in one piece, when it was heard in several; else, or when nobody can now,
     *  the text as it is. In memory only: a doubt may end with nothing kept. */
    private String whole(String all) throws InterruptedException {
        if (held.words().equals(wholeOf)) return wholeSaid;
        List<HeldAudio.Piece> pieces = held.heard();
        if (pieces.size() < 2) return all;
        try {
            String said = checkerWhole.hear(HeldAudio.joined(pieces), "");
            if (said.trim().isEmpty()) return all;
            wholeOf = held.words();
            return wholeSaid = said;
        } catch (HeldAudio.Unheard | IOException nobody) { return all; }
    }

    /** What was said so far (the worker) – what was heard in one piece as that, and what came after it. */
    private String text() {
        String all = held.words();
        return wholeOf == null || !all.startsWith(wholeOf) ? all : SpokenAudio.join(wholeSaid, all.substring(wholeOf.length()).trim());
    }

    /** Whether nobody could hear "Hey Autark" in this take, and it is not judged yet: nothing it says may act. */
    boolean doubted() { return doubted && !confirmed; }

    /** The PC judged the doubt: somebody meant this take (main thread). */
    void meant() {
        if (confirmed || cancelled) return;
        check.meant(held.words());
        confirmed = true;
        sure.run();
    }

    /** The take does not end on quiet by itself: its owner knows when the person is finished (SpokenTurn). Before start(). */
    void patient() { patient = true; check.patient(); }

    /** The phone itself speaks: what the microphone hears now is not the person, and no part of the take. */
    void deaf(boolean on) { deaf = on; mic.own(on); }

    /** Whether somebody meant this take: any but one from the words, and that one once its first seconds held them. */
    boolean sure() { return !called || confirmed; }

    /**
     * The one hearing of a bubble piece (a worker thread): the person's plan from this phone first, then the PC (upload and
     * voice.transcribe in the person's language, the words before it as context); Unheard when neither could hear it now.
     * `small` learns with each hearing whether only the PC's small model listened (SpokenAudio.small).
     */
    static HeldAudio.Hearer hearer(UseLink link, String language, Consumer<Boolean> small) {
        AtomicInteger pieces = new AtomicInteger(); // the moon's ear reads several at once
        return (wav, before) -> {
            if (link == null) throw new HeldAudio.Unheard("no link");
            try {
                String text = link.hearing().hear(wav, "audio/wav", language);
                small.accept(false);
                return text;
            } catch (PlanHearing.Missed missed) { /* the PC hears it */ }
            try {
                String fileId = TodoPost.fileId(link.request("files.upload", SpokenAudio.upload(wav, pieces.incrementAndGet()), UPLOAD_MS));
                if (fileId == null) throw new HeldAudio.Unheard("Autark did not take the recording");
                Object answer = link.request("voice.transcribe", SpokenAudio.transcribe(fileId, language, before, null), HEAR_MS);
                small.accept(SpokenAudio.small(answer));
                return SpokenAudio.text(answer);
            } catch (UseLink.Refused refused) {
                throw new HeldAudio.Unheard(refused.late ? "Autark did not answer in time" : "Autark did not hear it");
            }
        };
    }

    /** Who hears the name of "Hey Autark" alone (WakeCheck.alone): the person's plan from this phone, else the PC, and only for a
     *  moment (NameHearer): the words after it wait on the same worker. */
    static HeldAudio.Hearer alone(UseLink link, String language) {
        if (link == null) return (wav, before) -> { throw new HeldAudio.Unheard("no link"); };
        return new NameHearer((wav, asked, ms) -> link.hearing().soon(wav, asked, ms), link::request, language, SystemClock::elapsedRealtime);
    }

    /** Starts recording (main thread); false when the microphone could not be opened. */
    boolean start() {
        began = SystemClock.elapsedRealtime();
        if (mic.start(this::heard, this::end)) return true; // the microphone went: the owner finishes with what was heard
        take.drop();
        held.drop();
        return false;
    }

    private void end() {
        if (ended.compareAndSet(false, true)) main.post(() -> { if (!cancelled) full.run(); });
    }

    /** Set only by a second, deliberate tap on the panel mic before finish(). The question carries
     *  only this take, never a copy of the draft. No retry as an ordinary wake command on older PCs. */
    private boolean checkClosing, hasDraft;
    private volatile SpokenTurn.Closing closing;

    void checkClosing(boolean draft) {
        checkClosing = true;
        hasDraft = draft;
    }

    SpokenTurn.Closing closing() { return closing; }

    private SpokenTurn.Closing readClosing(String words) {
        if (!checkClosing || called || cancelled || ended.get() || smallModel || words.trim().isEmpty()
                || link == null || !link.reachable() || UseLink.linked() != link) return null;
        Map<String, Object> question = Json.map("words", words, "final", true, "places", true, "closingOnly", true);
        if (hasDraft) question.put("draft", true);
        try { return SpokenTurn.Closing.read(link.request("calls.said", question, 10_000), words, hasDraft); }
        catch (InterruptedException stopped) { Thread.currentThread().interrupt(); return null; }
        catch (UseLink.Refused | RuntimeException unavailable) { return null; }
    }

    /** The person ends the take (main thread): the rest is heard too, done gets the whole text. */
    void finish() {
        mic.stop();
        if (!take.close()) return;
        run(() -> {
            take.rest();
            held.hear(hearer, held.words());
            if ((!held.isEmpty() || link != null && !link.reachable()) && held.waits()) {
                waits = true;
                main.post(() -> { if (!cancelled) done.heard("", null); });
                work.shutdown();
                return;
            }
            held.later(null);
            String line = null;
            if (!held.isEmpty()) {
                try { kept = sound.pack(held, System.currentTimeMillis()); }
                catch (IOException | RuntimeException noRoom) { line = "Recording not saved. Check phone storage."; }
            } else if (held.words().isEmpty() && take.silent()) {
                line = "Android gives the bubble no microphone right now – open the app and dictate there.";
            }
            String heard = called ? rest(text()) : held.words();
            if (line == null && kept.isEmpty()) closing = readClosing(heard);
            // An order's recording contains words that do not belong to the message.
            if (closing == null && !called && !heard.isEmpty() && !cancelled) spoken = sound.whole(held);
            String why = line;
            main.post(() -> {
                if (cancelled) return;
                // a toast, not the owner's problem line: the words are good to send, only worth a second look
                if (smallModel && !heard.isEmpty()) Toast.makeText(context, "Only the small local model wrote this – please check the words.", Toast.LENGTH_LONG).show();
                done.heard(heard, why);
            });
            work.shutdown();
        });
    }

    /** Whether the take was finished already (by its owner, its limit or the microphone's end): its words are on their way. */
    boolean finished() { return take.closed() && !cancelled; }

    /** Nobody waits for the take any more (main thread): done never hears, but all that was said stays on the disk;
     *  `left` runs on the main thread once HeldAudio.left finds it there. */
    void leave(Runnable left) {
        if (cancelled) return;
        cancelled = true;
        mic.stop();
        take.close();
        work.shutdownNow();
        Thread last = new Thread(() -> {
            try {
                work.awaitTermination(LEAVE_MS, TimeUnit.MILLISECONDS);
                take.rest();
            } catch (InterruptedException go) { /* on with it */ }
            held.leave();
            main.post(left);
        }, "autark-dictation-leave");
        last.start();
    }

    /** Drops the take and all it holds (main thread; a Forget): nothing more goes out, done never hears. */
    void cancel() {
        cancelled = true;
        mic.stop();
        take.drop();
        work.shutdownNow();
        held.drop();
    }

    /** The Mic's thread: nothing here waits (TakeSound cuts and writes). */
    private void heard(short[] block, int count) {
        if (deaf) { level = 0; return; }
        long sum = 0;
        for (int i = 0; i < count; i++) sum += (long) block[i] * block[i];
        double loud = count == 0 ? 0 : Math.sqrt((double) sum / count);
        level = (float) (loud / 32768);
        long now = SystemClock.elapsedRealtime();
        counted += count;
        if (ear == null ? loud >= SpokenAudio.THRESHOLD : ear.heard(block, count)) {
            spokeAt = now;
            if (counted > after) followed = true; // a voice behind the words and the phone's own hum
        }
        if (ear != null) {
            softTo = now + ear.softFor();
            take.voice(ear.voiceFrom(), ear.voiceTo());
        }
        if (take.heard(block, count)) end();
        if (!called) return;
        short[] first = check.heard(block, count);
        if (check.cuttable()) run(() -> { if (!confirmed && check.alone(true)) checked(true); });
        if (first != null && !run(() -> {
            // a pause was heard meanwhile and held the words: not the same seconds once more. The name heard alone is not enough
            // for that where no pause is heard: these seconds may show where the request begins (WakeCheck.after)
            if (confirmed && (patient || !check.alone(true))) check.unasked();
            else check.answer(first, checker, this::checked);
        })) check.unasked();
        if (patient) return; // SpokenTurn knows when the person is finished, not ten quiet seconds
        // nobody speaks any more: the owner finishes it the usual way – once the check said whether it was a wrong reaction
        if (check.ends(now, began, spokeAt)) end();
    }

    /** The worker: what the take's first seconds held (WakeCheck.answer). */
    private void checked(Boolean words) {
        if (words == null || cancelled) return; // nobody could hear them now, or say whether it is the name: on, unchecked
        if (confirmed) return; // the one hearing or the other found them (soFar): the take is somebody's
        if (words) confirmed = true;
        else if (patient) { doubted = true; return; } // the turn hears of it (doubted)
        Runnable say = words ? sure : wrong;
        main.post(() -> { if (!cancelled) say.run(); });
    }

    /** The worker: everything that waits is heard, oldest first; a finished take's last job does it itself. */
    private void hear() throws InterruptedException {
        queued.set(false);
        if (take.closed()) return;
        held.hear(hearer, held.words());
    }

    /** The writing thread. 24.11.2026: only the voiced part goes to a recognizer, a piece without voice to none
     *  (SpokenAudio.voicedSpan). */
    private void keep(short[] pcm, int count) {
        int[] voiced = SpokenAudio.voicedSpan(pcm, 0, count);
        if (voiced != null) held.add(SpokenAudio.wav(pcm, voiced[0], voiced[1]));
        if (take.closed()) return; // the take's last job hears it
        if (queued.compareAndSet(false, true)) run(this::hear);
        if (held.full()) end();
    }

    private interface Job { void run() throws InterruptedException; }

    /** Queues the job on the worker; false when the worker is gone (cancelled or finished). */
    private boolean run(Job job) {
        try {
            work.execute(() -> {
                try { job.run(); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            });
            return true;
        } catch (RuntimeException shutDown) { return false; }
    }
}

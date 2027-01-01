// The person's open Moonwalk session on this phone: the microphone, the ear, the words' way (MoonTalk) and the bubble, tied together.
// Owns: when it listens – from the tap until ✕, the moon again, a dark screen without a job, or a long quiet – and that it does not
// take a video's voice for the person's: while sound plays that was not there at the start, it hears nothing and says so. It comes back to
// listening by itself – the sound over, the microphone free again – or with one tap on the bubble (again); never by asking for text.
// Never: decides what words mean, or keeps sound. Everything but the microphone's and the ear's threads is the main thread's.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.os.Handler;
import android.os.SystemClock;
import com.teydralab.autark.android.R;

final class MoonSession implements UseBubble.Session, MoonTalk.Bubble, MoonEar.Words {
    /** Whoever opened it. */
    interface Owner { void over(MoonSession session); }

    private static final long LOOK_MS = 3000, STATE_MS = 15_000, SOUND_MS = 400;
    private static final String PLAYS = "Sound is playing. Tap to talk anyway.";
    private static final String NO_MIC = "Another app has the microphone. Tap to talk here.";
    private static final String SMALL = "Only the small model on your PC hears you, so words may be wrong. Choose another in Settings › Models.";

    private final Context context;
    private final UseLink link;
    private final UseBubble bubble;
    private final Handler main;
    private final Owner owner;
    private final HeldAudio.Hearer hearer;
    private final String language;
    private final BubbleMoon calls;
    private final MoonTalk talk;
    private final AudioManager audio;
    private final Runnable looking = this::look;
    private Mic mic;
    private MoonEar ear;
    private boolean over, dark;
    private long stateAt;
    /** Sound plays that was not there when the session began (the microphone's thread asks). */
    private volatile boolean plays;
    private volatile boolean playedBefore;
    /** Only the PC's small model hears them, and nobody chose it. */
    private boolean small;

    MoonSession(Context context, UseLink link, String language, UseBubble bubble, Handler main, Owner owner) {
        this.context = context;
        this.link = link;
        this.bubble = bubble;
        this.main = main;
        this.owner = owner;
        this.language = language;
        hearer = Dictation.hearer(link, language, now -> main.post(() -> small(now)));
        calls = new BubbleMoon(link, main);
        talk = new MoonTalk(calls, this, link.deviceId());
        audio = context.getSystemService(AudioManager.class);
        playedBefore = audio != null && audio.isMusicActive();
    }

    /** Listens from now on; `first`: what is said already. False when the microphone cannot be had, and nothing began. */
    boolean start(String first) {
        if (!listen()) return false;
        UseLink.onMoon(data -> main.post(() -> state(data)));
        bubble.session(this);
        calls.apps();
        stateAt = now();
        main.postDelayed(looking, LOOK_MS);
        if (!first.trim().isEmpty()) talk.words(first);
        return true;
    }

    /** The next session's ear goes on from what the line taught this one. */
    private static final MoonEar.Lags LAGS = new MoonEar.Lags();

    private boolean listen() {
        Mic next = new Mic(context);
        MoonEar hears = new MoonEar(new MoonEar.Voice() {
            private VoiceEar net; // read on the microphone's thread: it takes a moment, and the recorder keeps the sound meanwhile
            @Override public boolean heard(short[] block, int count) {
                if (net == null) net = new VoiceEar(Hotword.net(context, R.raw.silero_vad));
                return net.heard(block, count);
            }
        }, hearer, this, new MoonLine(listener -> link.hearing().line(language, listener)), LAGS);
        long[] asked = { 0 };
        boolean opened = next.start((block, count) -> {
            long at = SystemClock.elapsedRealtime();
            if (at - asked[0] >= SOUND_MS) { asked[0] = at; sounds(); }
            hears.sound(plays ? new short[count] : block, count); // silence ends the sentence before it
        }, () -> main.post(() -> { if (mic == next) lost(); }));
        if (!opened) return false;
        mic = next;
        ear = hears;
        hears.start();
        return true;
    }

    private void small(boolean now) {
        if (small == now) return;
        small = now;
        changed();
    }

    private void sounds() {
        boolean now = audio != null && audio.isMusicActive();
        if (!now) playedBefore = false; // what comes next is not the person's own music any more
        boolean theirs = now && !playedBefore;
        if (theirs == plays) return;
        plays = theirs;
        main.post(this::changed);
    }

    private void deaf() {
        Mic had = mic;
        mic = null;
        if (had != null) had.stop();
        if (ear != null) ear.close();
        ear = null;
        plays = false;
    }

    /** Another app took the microphone: a running job goes on, and the bubble listens again once that app is through (look). */
    private void lost() {
        deaf();
        changed();
    }

    /** Whether nobody else records or is in a call: the bubble takes the microphone from nobody by itself. */
    private boolean free() {
        TodoButton todo = todo();
        if (dark || !Mic.allowed(context) || todo != null && todo.micTaken() || audio == null || audio.getMode() != AudioManager.MODE_NORMAL) return false;
        for (AudioRecordingConfiguration one : audio.getActiveRecordingConfigurations()) if (!Mic.own(one.getClientAudioSessionId())) return false;
        return true;
    }

    private void listenAgain() {
        if (listen()) { TodoButton todo = todo(); if (todo != null) todo.moonListens(); }
        changed();
    }

    private static TodoButton todo() {
        UseService service = UseService.current();
        return service == null ? null : service.todo();
    }

    /** The screen went dark, or is unlocked again: nobody's voice reaches a running job through a locked phone. */
    void dark(boolean dark) {
        this.dark = dark;
        if (over) return;
        if (!dark) { if (mic == null) listenAgain(); return; }
        if (talk.running()) deaf(); else talk.close();
    }

    boolean listens() { return mic != null; }

    private void look() {
        if (over) return;
        if (UseLink.linked() != link) { talk.close(); return; }
        talk.look(ear != null && ear.speaking() || bubble.writesToSession()); // who writes is not quiet
        if (over) return;
        if (mic == null && free()) listenAgain();
        if (talk.running() && now() - stateAt >= STATE_MS) {
            stateAt = now();
            calls.look((state, problem, code) -> { if (problem == null) state(state); });
        }
        main.postDelayed(looking, LOOK_MS);
    }

    private void state(Object data) {
        if (over) return;
        stateAt = now();
        boolean ran = talk.running();
        talk.state(data);
        if (ran && !over && !talk.running()) link.moonOpens(); // for the next words
    }

    // ---- MoonEar.Words, on the ear's thread ----

    @Override public void live(String words) { main.post(() -> talk.live(words)); }

    @Override public void part(String words, MoonEar.How how) {
        main.post(() -> {
            if ("line".equals(how.read)) small(false);
            talk.words(words, how);
        });
    }

    @Override public void unheard() { main.post(talk::unheard); }

    // ---- UseBubble.Session ----

    @Override public String line() {
        String why = mic == null ? NO_MIC : plays ? PLAYS : small ? SMALL : null, says = talk.line();
        return why == null ? says : MoonTalk.LISTENING.equals(says) ? why : says + "\n" + why; // never "Listening" while it does not
    }

    @Override public boolean hears() { return mic != null && !plays; }

    /** The person's tap on the bubble that does not listen: what plays is theirs, and the microphone comes back here. */
    @Override public void again() {
        if (over) return;
        if (mic == null) { listenAgain(); return; }
        playedBefore = true;
        plays = false;
        changed();
    }

    @Override public String heard() { return talk.heard(); }

    @Override public void wrote(String words) { talk.words(words, MoonEar.How.TYPED); }

    /** The ✕, the moon again, or the service going off: the job ends too. */
    @Override public void close() { talk.close(); }

    // ---- MoonTalk.Bubble ----

    @Override public void changed() { if (!over) bubble.sessionChanged(); }

    @Override public void over() {
        if (over) return;
        over = true;
        main.removeCallbacks(looking);
        UseLink.onMoon(null);
        deaf();
        bubble.session(null);
        owner.over(this);
    }

    @Override public void later(Runnable then, long ms) { main.postDelayed(then, ms); }

    @Override public long now() { return SystemClock.elapsedRealtime(); }
}

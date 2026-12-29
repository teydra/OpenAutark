// The person's open Moonwalk session on this phone: the microphone, the ear, the words' way (MoonTalk) and the bubble, tied together.
// Owns: when it listens – from the tap until ✕, the moon again, a dark screen without a job, or a long quiet – and that it does not
// take a video's voice for the person's: while sound plays that was not there at the start, it hears nothing and says so.
// Never: decides what words mean, or keeps sound. Everything but the microphone's and the ear's threads is the main thread's.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.media.AudioManager;
import android.os.Handler;
import android.os.SystemClock;
import com.teydralab.autark.android.R;

final class MoonSession implements UseBubble.Session, MoonTalk.Bubble, MoonEar.Words {
    /** Whoever opened it. */
    interface Owner { void over(MoonSession session); }

    private static final long LOOK_MS = 3000, STATE_MS = 15_000, SOUND_MS = 400;
    private static final String PLAYS = "Not listening while sound plays. Tap to write.";
    private static final String NO_MIC = "The microphone is off. Tap to write.";

    private final Context context;
    private final UseLink link;
    private final UseBubble bubble;
    private final Handler main;
    private final Owner owner;
    private final HeldAudio.Hearer hearer;
    private final BubbleMoon calls;
    private final MoonTalk talk;
    private final AudioManager audio;
    private final Runnable looking = this::look;
    private Mic mic;
    private MoonEar ear;
    private boolean over;
    private long stateAt;
    /** Sound plays that was not there when the session began (the microphone's thread asks). */
    private volatile boolean plays;
    private volatile boolean playedBefore;

    MoonSession(Context context, UseLink link, String language, UseBubble bubble, Handler main, Owner owner) {
        this.context = context;
        this.link = link;
        this.bubble = bubble;
        this.main = main;
        this.owner = owner;
        hearer = Dictation.hearer(link, language, () -> {});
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
        stateAt = now();
        main.postDelayed(looking, LOOK_MS);
        if (!first.trim().isEmpty()) talk.words(first);
        return true;
    }

    private boolean listen() {
        Mic next = new Mic(context);
        MoonEar hears = new MoonEar(new MoonEar.Voice() {
            private VoiceEar net; // read on the microphone's thread: it takes a moment, and the recorder keeps the sound meanwhile
            @Override public boolean heard(short[] block, int count) {
                if (net == null) net = new VoiceEar(Hotword.net(context, R.raw.silero_vad));
                return net.heard(block, count);
            }
        }, hearer, this);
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

    /** Another app took the microphone: a running job goes on, and words for it can be written. */
    private void lost() {
        deaf();
        if (talk.running()) changed(); else talk.close();
    }

    /** The screen went dark, or is unlocked again: nobody's voice reaches a running job through a locked phone. */
    void dark(boolean dark) {
        if (over) return;
        if (!dark) { if (mic == null && listen()) changed(); return; }
        if (talk.running()) deaf(); else talk.close();
    }

    boolean listens() { return mic != null; }

    private void look() {
        if (over) return;
        if (UseLink.linked() != link) { talk.close(); return; }
        talk.look(ear != null && ear.speaking());
        if (over) return;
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

    @Override public void part(String words) { main.post(() -> talk.words(words)); }

    @Override public void unheard() { main.post(talk::unheard); }

    // ---- UseBubble.Session ----

    @Override public String line() { return talk.line() + (mic == null ? "\n" + NO_MIC : plays ? "\n" + PLAYS : ""); }

    @Override public String heard() { return talk.heard(); }

    @Override public void wrote(String words) { talk.words(words); }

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

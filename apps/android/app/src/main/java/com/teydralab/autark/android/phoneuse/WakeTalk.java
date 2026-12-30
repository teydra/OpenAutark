// Owns: one turn with "Hey Autark" on this phone (22.12.2026, task 2.1.99): it gives SpokenTurn – which decides when the person
// is finished and what follows – its ears, its reader and its voice. The ears are the take the words began (Dictation.soFar:
// only the new piece is heard), the reader is the company's own small model on the PC (calls.said), the voice is the phone's
// (PhoneSpeech), or on a silenced phone a vibration and the line on the lock screen (WakeLine). While the phone speaks, the take is deaf: it would hear itself and take "Thomas?" for an answer. The same turn
// runs in the open panel and, with nothing on the screen, on the locked phone; what is done there – the call, the message, the
// draft – is the bubble's (Host, TodoButton). Main thread; only the PC's answer is waited for beside it.
// Never: opens a microphone, sends or calls by itself, or speaks anything but SpokenTurn's lines.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.teydralab.autark.android.PhoneSpeech;
import com.teydralab.autark.android.relay.Json;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

final class WakeTalk implements SpokenTurn.Phone {
    /** What the turn leads to. The take is the bubble's: whichever of these comes, the bubble ends it. */
    interface Host {
        /** Whether whoever speaks may be anybody now (the phone is locked) and the words go by that. */
        boolean locked();
        /** A draft stands in the open panel, as it was when the turn began: "send to Tasks" alone takes it. */
        default boolean drafted() { return false; }
        /** The phone locked in the middle of the turn. Whether all of it waits for the owner from now on (BubbleLock.KEEP). */
        boolean lock();
        /** The phone locked, and its lock takes the bubble away (Off): the bubble ends the turn now, which does nothing more. */
        boolean goes();
        /** The line the phone is saying, for the eye. */
        void shows(String line);
        /** The phone locked: where the panel still shows `before`, it shows `now`. */
        void replaces(String before, String now);
        /** `before`: what was dictated ahead of the call and stays as a draft, or null. The turn and its take go on beside the
         *  call, for "Stopp", until over(). */
        void call(String chat, String chatRef, String name, String before);
        /** SpokenTurn.Phone's, for a call wanted on the locked phone. */
        boolean calls();
        /** "Stopp": that call ends. */
        void hangUp();
        /** A finished request. `sent` hears whether it is kept for the agents; only the locked phone says so aloud. */
        void send(SpokenTurn.Request request, Consumer<SpokenTurn.Delivery> sent);
        /** The person's Moonwalk session on this phone; `words`: its first job, or "" when they only named it. */
        void moonwalk(String words);
        /** The turn is over. `keep`: what was said waits as a draft; else nothing of it stays. */
        void over(boolean keep);
    }

    private static final long TICK_MS = 200;
    /** The PC's reading of the words; its small model answers in one or two seconds. */
    private static final long READ_MS = 10_000;
    /** The loudspeaker's last sound is out of the room. */
    private static final long ECHO_MS = 250;
    /** A voice that never says it is done (an engine that hangs, or one still starting): it is stopped, and the turn goes on without it. */
    private static final long VOICE_MS = 9_000;
    /** A line that is shown and not said: the vibration is over, and the microphone hears the person again. */
    private static final long SHOWN_MS = 2 * WakeLine.BUZZ_MS;
    private static final int TONE_MS = 120, TONE_LOUD = 50;

    private final Context context;
    private final UseLink link;
    private final Dictation take;
    private final Host host;
    private final boolean german, began; // began on the locked phone
    private boolean locked; // never false again: the owner may have left the phone meanwhile
    private final SpokenTurn turn;
    private final PhoneSpeech voice;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService reader = Executors.newCachedThreadPool(); // a new look does not wait for the old one's answer
    private final Runnable ticking = this::tick;
    private final Runnable voiceLate = this::voiceLate;
    private boolean over;
    /** From where in the take's text it is the answer to the phone's last line. */
    private int from;
    private int lines;
    private boolean speaking, sending, aloud = true;
    private String said; // the last line

    /** `keep`: on the locked phone all of it waits for the owner (BubbleLock.KEEP). */
    WakeTalk(Context context, UseLink link, Dictation take, String language, boolean locked, boolean keep, Host host) {
        this.context = context;
        this.link = link;
        this.take = take;
        this.host = host;
        this.locked = began = locked;
        german = german(language);
        turn = new SpokenTurn(this, german, locked, keep);
        voice = new PhoneSpeech(context, (id) -> { if (id.equals("wake" + lines)) voiceEnded(); });
    }

    /** The take runs and holds the words. */
    void begin() {
        turn.begin(SystemClock.elapsedRealtime());
        tick();
    }

    /** Runs with nothing on the screen: the lock taking the bubble away does not end it. */
    boolean locked() { return locked; }

    /** The person tapped Send or the mic: what the take holds is meant. */
    void meant() { if (!over) turn.meant(SystemClock.elapsedRealtime()); }

    /** The phone may have locked since the turn began: it goes on by the locked phone's rules, before anything else is done. */
    void lockedMeanwhile() {
        if (over || locked || !host.locked()) return;
        locked = true;
        turn.lock(host.lock(), SystemClock.elapsedRealtime(), take.spokeAt());
    }

    /** The person took over (a tap on the mic, Send, the closed panel) or the take went: the turn does and says nothing more. */
    void leave() {
        if (over) return;
        over = true;
        main.removeCallbacks(ticking);
        main.removeCallbacks(voiceLate);
        reader.shutdownNow();
        voice.shutdown();
        take.deaf(false);
    }

    private void tick() {
        if (over) return;
        if (goes()) { main.postDelayed(ticking, TICK_MS); return; }
        lockedMeanwhile();
        long now = SystemClock.elapsedRealtime();
        turn.doubt(take.doubted(), now);
        turn.softTo(take.softTo());
        if (take.ahead()) turn.ahead();
        turn.tick(now, take.spokeAt());
        if (!over) main.postDelayed(ticking, TICK_MS);
    }

    /** Whether the lock ends the turn (Host.goes); then nothing is done with what comes now. */
    private boolean goes() { return !locked && host.goes(); }

    private void answer(int look, Object said) {
        if (over) return;
        if (goes()) { main.postDelayed(() -> answer(look, said), TICK_MS); return; } // for a phone that was unlocked again at once
        lockedMeanwhile();
        turn.softTo(take.softTo());
        turn.answer(look, said, SystemClock.elapsedRealtime(), take.spokeAt());
    }

    // ------------------------------------------------------------------ SpokenTurn.Phone

    @Override public void look(boolean last, String action, List<String> among, List<String> chatRefs, List<String> names, String about, String after) {
        int look = turn.looks();
        boolean amid = turn.amid();
        boolean begun = take.soFar(amid, (words) -> {
            if (over) return;
            if (words == null) { answer(look, null); return; } // the PC did not hear all of it now
            lockedMeanwhile();
            String since = words.substring(Math.min(from, words.length())).trim();
            if (since.codePoints().noneMatch(Character::isLetterOrDigit)) { answer(look, Json.map("kind", "request", "text", "")); return; }
            boolean doubt = take.doubted();
            turn.doubt(doubt, SystemClock.elapsedRealtime());
            Map<String, Object> params = Json.map("words", since, "final", last, "places", true);
            params.put("tasksDestination", true); // older phones would deliver a Tasks order to the selected chat
            params.put("moonwalk", from == 0 && after == null && !amid && take.clearWake());
            if (locked) params.put("locked", true);
            else if (host.drafted()) params.put("draft", true);
            if (doubt) { params.put("doubt", true); TestLink.log("looks in doubt" + (last ? ", last" : "")); }
            else if (amid) params.put("amid", true);
            // the take's first words, and no answer: the name can only stand there
            if (!doubt && from == 0 && action == null && after == null && take.hidden()) params.put("called", true);
            if (action != null) {
                Map<String, Object> asked = Json.map("action", action, "among", among);
                if (!chatRefs.isEmpty()) asked.put("chatRefs", chatRefs);
                if (!names.isEmpty()) asked.put("names", names);
                if (!about.isEmpty()) asked.put("text", about);
                params.put("asked", asked);
            }
            if (after != null) params.put("after", after);
            try {
                reader.execute(() -> {
                    Object said = null;
                    try { said = SpokenRead.said(this::ask, params); }
                    catch (SpokenRead.Unknown never) { android.util.Log.w("autark", "Hey Autark: the PC does not know the question"); }
                    catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
                    catch (RuntimeException broken) { android.util.Log.w("autark", "Hey Autark: the words were not read", broken); } // no answer is one too
                    Object read = said;
                    main.post(() -> answer(look, read));
                });
            } catch (RuntimeException shutDown) { /* left meanwhile */ }
        });
        if (begun) turn.begun();
    }

    private Object ask(Map<String, Object> params) throws SpokenRead.Unknown, InterruptedException {
        try { return link.request("calls.said", params, READ_MS); }
        catch (UseLink.Refused refused) {
            if ("bad_request".equals(refused.code)) throw new SpokenRead.Unknown();
            android.util.Log.w("autark", "Hey Autark: the PC did not read the words" + (refused.late ? " in time" : ""));
            return null;
        }
    }

    @Override public void fresh() { from = take.given(); }

    /** The vibration came at the hit (WakeLine.woke). Here the words are read, and he waits: a locked phone that rings says so once
     *  more with a tone, as it may lie where nobody feels it. A lit one shows it. */
    @Override public void ready() {
        TestLink.log("ready, locked " + locked);
        if (!locked || !WakeLine.rings(context)) return;
        take.deaf(true);
        try {
            ToneGenerator tone = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, TONE_LOUD);
            tone.startTone(ToneGenerator.TONE_PROP_ACK, TONE_MS);
            main.postDelayed(tone::release, 2 * TONE_MS);
        } catch (RuntimeException none) { /* the phone has no tone to give now */ }
        main.postDelayed(() -> { if (!over && !speaking && !sending) take.deaf(false); }, 2 * TONE_MS);
    }

    @Override public void say(String line) {
        if (over) return;
        TestLink.log("says: " + line);
        take.deaf(true);
        speaking = true;
        said = line;
        host.shows(line);
        aloud = WakeLine.aloud(context);
        if (!aloud) {
            TestLink.log("shown, not said: " + line);
            if (locked) WakeLine.show(context, line); // else the panel shows it
            main.postDelayed(voiceLate, SHOWN_MS);
            return;
        }
        main.postDelayed(voiceLate, VOICE_MS);
        TestLink.log("aloud: " + line);
        voice.speak("wake" + ++lines, line, german ? "de-DE" : "en-US");
    }

    /** The voice stops in the middle of the name, and the line that waits behind it is not said either (PhoneSpeech.stop). */
    @Override public void instead(String line) {
        if (over) return;
        TestLink.log("instead, speaking " + speaking + ": " + line);
        if (!speaking) { host.replaces(said, line); said = line; return; }
        main.removeCallbacks(voiceLate);
        lines++; // the end of the line that is cut off is not the end of this one
        voice.stop();
        say(line);
    }

    /** Taken as said: nothing of it may still be heard, least of all once the phone is locked. */
    private void voiceLate() {
        lines++; // its end is not the end of a later line
        voice.stop();
        voiceEnded();
    }

    private void voiceEnded() {
        main.removeCallbacks(voiceLate);
        if (over || !speaking) return;
        speaking = false;
        main.postDelayed(() -> {
            if (over || speaking) return;
            TestLink.log("listens again");
            take.deaf(false);
            from = take.given();
            turn.spoken(SystemClock.elapsedRealtime(), aloud);
        }, ECHO_MS);
    }

    @Override public void sure() { TestLink.log("sure: the doubt is over"); take.meant(); }

    @Override public void call(String chat, String chatRef, String name, String before) { host.call(chat, chatRef, name, before); }

    @Override public boolean calls() { return host.calls(); }

    @Override public void hangUp() { host.hangUp(); }

    @Override public void moonwalk(String words, boolean browser) {
        if (locked || host.locked() || !take.clearWake() || host.drafted()) return;
        if (browser ? alone() : link == null || !link.moonReach()) {
            WakeLine.show(context, browser ? "Connect to your PC for Moonwalk." : UseLink.noMoon(context)); return;
        }
        if (!browser) { host.moonwalk(words); return; }
        if (words.trim().isEmpty()) return;
        link.callAsync("moonwalk.start", Json.map("job", words, "phone", false), new UseLink.Answer() {
            @Override public void result(Object state) { /* the bubble follows moonwalk.state */ }
            @Override public void error(String message) {
                main.post(() -> {
                    if (!host.locked()) WakeLine.show(context, message == null || message.isEmpty()
                        ? "Check Moonwalk on your PC." : message);
                });
            }
        });
    }

    @Override public void send(SpokenTurn.Request request) {
        // The end word has already been heard. Don't add nearby speech while the locked phone waits for a receipt.
        if (locked) {
            sending = true;
            take.deaf(true);
        }
        host.send(request, (result) -> { if (!over) turn.sent(result); });
    }

    @Override public boolean keeps() { return SpokenTurn.keeps(began, take.sure()); }

    @Override public boolean later() { return take.later(); }

    @Override public boolean alone() { return link == null || !link.reachable(); }

    /** Whether what was said may wait as a draft, also when the take ends otherwise. */
    boolean waits() { return turn.waits(take.spokeAt()); }

    @Override public void over(String kept) {
        if (over) return;
        TestLink.log("turn over, keeps " + (kept != null));
        leave();
        host.over(kept != null);
    }

    // ------------------------------------------------------------------ a line outside a turn

    /** One line after the turn, aloud or as WakeLine shows it, on a phone whose screen shows none (the call that has to wait for the unlock). */
    static void tell(Context context, String language, String english, String german) {
        TestLink.log("tells: " + (german(language) ? german : english));
        if (!WakeLine.aloud(context)) { WakeLine.show(context, german(language) ? german : english); return; }
        PhoneSpeech[] one = new PhoneSpeech[1];
        one[0] = new PhoneSpeech(context, (id) -> new Handler(Looper.getMainLooper()).post(() -> one[0].shutdown()));
        one[0].speak("tell", german(language) ? german : english, german(language) ? "de-DE" : "en-US");
    }

    private static boolean german(String language) { return language != null && language.toLowerCase(java.util.Locale.ROOT).startsWith("de"); }
}

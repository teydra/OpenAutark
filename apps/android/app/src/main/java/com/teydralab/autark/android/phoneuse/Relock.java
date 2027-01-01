// Owns: a phone the AI opened is locked again, and the black cover while it works (2.1.98, 22.12.2026). RelockRule decides,
// this does it: it hears the steps (UseService), the PC's sign of life and the run's real end (UseLink: alive, done with over),
// ✕ and Pause, the screen and Android's word of an unlock, and looks itself every LOOK_MS while something is held, so it needs
// neither the PC nor the net for the lock. An unlock of the AI always gets the cover, and is noted on the disk until the lock
// screen was seen again: a service Android ended and started again locks at once, or watches on over a phone given to the
// person. A call or an alarm that rings, and the power key on the phone that looks dark, are the person's: the cover goes, a
// phone the AI opened is locked first, and the lock screen is lit for them. The key show gives them the phone the AI opened:
// the cover goes, the phone stays open for its own display time, and is locked when its display goes off. The log
// (AutarkRelock) names each end.
// Never: locks a phone the person unlocked, shows a phone the AI opened unless the AI gives it to the person (show), or lights
// the display except for the person.
package com.teydralab.autark.android.phoneuse;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

final class Relock {
    private static final String TAG = "AutarkRelock";
    private static final long LOOK_MS = 500, WAIT_MS = 1_000;
    /** The phone's start (Settings BOOT_COUNT) in which the AI unlocked it; after a restart it is locked anyway. */
    private static final String OPENED = "opened";
    /** Beside it: the AI gave that phone to the person. */
    private static final String GIVEN = "given";

    private final UseService service;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final RelockRule rule = new RelockRule();
    private final DarkCover cover;
    private final SharedPreferences kept;
    private final Runnable look = this::look;
    /** The person wants the phone (it rings, or they pressed the power key): the lock screen is lit once it is locked. */
    private boolean wanted;
    /** The display was on at the last look: with a second screen open Android says nothing when it goes off. */
    private boolean lit;
    /** For the log: what ends the hold. */
    private String why = "";
    private volatile boolean held, given;
    private volatile String holder;
    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_USER_PRESENT.equals(intent.getAction())) { BubbleTyping.unlocked(); met(rule.unlocked(now())); }
            else wentOff();
            look();
        }
    };

    /** The main thread, as the service starts. */
    Relock(UseService service) {
        this.service = service;
        cover = new DarkCover(main, () -> end("finger"));
        kept = service.getSharedPreferences("relock", Context.MODE_PRIVATE);
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        // Exported, as in TodoButton: "unlocked" comes from Android's System UI, an app of its own, and never reaches a receiver that
        // is not (Android 13 and newer). Only the system may send either of the two.
        if (Build.VERSION.SDK_INT >= 33) service.registerReceiver(screen, filter, Context.RECEIVER_EXPORTED);
        else service.registerReceiver(screen, filter);
        if (kept.contains(OPENED) && kept.getInt(OPENED, 0) == boot() && !service.locked()) {
            boolean theirs = kept.getBoolean(GIVEN, false) && service.interactive();
            if (theirs) Log.i(TAG, "service came back: the phone is still the person's");
            else why = "service came back";
            rule.left(theirs);
        }
        look();
    }

    /** The main thread, as the service ends (phone use goes off): what is held is locked now, nobody else would. A phone given to
     *  the person stays, unwatched. The note goes, so that a later start locks no phone the person opened meanwhile; it stays only
     *  where Android refused the lock. */
    void close() {
        boolean settled = true;
        if (rule.owed(now())) {
            why = "service ends";
            settled = lock();
        }
        if (settled) forget();
        main.removeCallbacks(look);
        try { service.unregisterReceiver(screen); } catch (IllegalArgumentException gone) { /* never registered */ }
        uncover();
        held = false;
        given = false;
    }

    /** A step of `run` was admitted (every step but the passive reads). */
    void step(String run) {
        main.post(() -> {
            rule.step(run, now());
            if (rule.holding()) service.stayLit();
            publish();
        });
    }

    /** A step that touches begins, on the lock screen or not (its thread). */
    void touches(boolean locked) { if (locked) main.post(() -> rule.touches(true)); }

    /** That step ended (its thread). */
    void touched() { main.post(() -> { rule.touched(now()); look(); }); }

    /** The PC says `run` still works. The answer: whether it shall say so again. */
    boolean alive(String run) {
        main.post(() -> { rule.alive(run, now()); if (rule.holding()) service.stayLit(); });
        return holds(run);
    }

    /** This phone is open, or lit under the cover, for `run`. */
    boolean holds(String run) { return held && Objects.equals(run, holder); }

    /** `run` is really over. */
    void over(String run) { main.post(() -> { if (rule.over(run)) { why = "run over"; look(); } }); }

    /** ✕, Pause or the AI's own lock key: the hold ends, whichever run it is (any thread). */
    void end(String cause) { main.post(() -> { if (rule.end()) { why = cause; look(); } }); }

    /** The AI opened this phone, or lit it under the cover. */
    boolean held() { return held; }

    /** The AI gave the open phone to the person (show): its own display time counts, no step of the AI holds it lit. */
    boolean given() { return given; }

    DarkCover cover() { return cover; }

    /** The black cover goes up, before the display is lit (a step's thread). False: Android refused it. */
    boolean goDark() {
        return onMain(() -> {
            if (lit && !service.interactive()) look(); // the display went off and Android did not say so: what was open is locked first
            return coverUp();
        });
    }

    /** The AI shows the person the lock screen (wakeup), or the display did not go on after goDark (a step's thread). False: a
     *  phone the AI opened stays covered. */
    boolean bare() { return onMain(() -> { if (!rule.opened()) uncover(); return !cover.up(); }); }

    /** The AI gives the phone to the person as it is (show, a step's thread): the cover goes, and one it opened stays open. One that
     *  must be locked now, because its display went off, is locked first and its lock screen lit. False: the cover is still up. */
    boolean give() {
        return onMain(() -> {
            if (lit && !service.interactive()) wentOff();
            if (rule.give(now())) handedOver();
            else if (rule.opened()) wanted = true;
            if (!rule.opened()) uncover();
            look();
            return !cover.up();
        });
    }

    private void handedOver() {
        Log.i(TAG, "given to the person");
        note(true);
        why = "";
        service.letSee();
    }

    private boolean onMain(BooleanSupplier act) {
        AtomicBoolean yes = new AtomicBoolean();
        CountDownLatch done = new CountDownLatch(1);
        main.post(() -> { yes.set(act.getAsBoolean()); done.countDown(); });
        try { return done.await(WAIT_MS, TimeUnit.MILLISECONDS) && yes.get(); }
        catch (InterruptedException stop) { Thread.currentThread().interrupt(); return false; }
    }

    private boolean coverUp() {
        if (!cover.up()) lit = service.interactive();
        if (!cover.show()) return false;
        rule.seen(service.locked(), now());
        rule.covered(true);
        service.stayLit();
        service.covered(true);
        publish();
        main.removeCallbacks(look);
        main.postDelayed(look, LOOK_MS);
        return true;
    }

    private void uncover() {
        if (!cover.up()) return;
        cover.end();
        rule.covered(false);
        service.covered(false);
        publish();
    }

    /** The display went off. Under the cover the AI's wake lock outlasts the rule's own end, so unless that end is due it was the
     *  power key: whoever pressed it meant to light a dark phone. */
    private void wentOff() {
        boolean off = !service.interactive(); // else Android's word came late and the display is on again
        if (rule.holding()) Log.i(TAG, "the display went " + (off ? "off" : "off and on again") + ": " + PhoneReport.litBy(service) + ", cover " + (cover.up() ? "up" : "away"));
        lit = !off;
        if (off && cover.up() && !rule.due(now())) {
            wanted = true;
            why = "power key";
        } else if (why.isEmpty()) why = "display off";
        rule.dark();
        if (off) uncover();
    }

    private void look() {
        main.removeCallbacks(look);
        if (lit && !service.interactive()) wentOff();
        long now = now();
        met(rule.seen(service.locked(), now));
        if (!rule.noted()) forget();
        if (cover.up() && !wanted && rings()) {
            if (rule.opened()) {
                wanted = true;
                why = "rings";
                rule.end();
            } else uncover();
        }
        if (cover.up() && rule.due(now) && !service.interactive()) uncover(); // the display did not go on: no word of its end comes
        if (rule.due(now)) lock();
        else if (wanted) {
            wanted = false;
            service.light();
        }
        publish();
        lit = rule.watching(now) && service.interactive();
        if (rule.watching(now)) main.postDelayed(look, LOOK_MS);
        else why = "";
    }

    private void met(RelockRule.Who who) {
        if (who == RelockRule.Who.AI) {
            Log.i(TAG, "the AI opened the phone");
            note(false);
            coverUp();
        } else if (who == RelockRule.Who.GIVEN) {
            handedOver();
            uncover();
        } else if (who == RelockRule.Who.PERSON) {
            if (held) {
                Log.i(TAG, "the person opened the phone");
                service.letDark(); // from here the phone's own display time counts again
            }
            wanted = false;
            uncover();
        }
    }

    private void note(boolean theirs) {
        kept.edit().putInt(OPENED, boot()).putBoolean(GIVEN, theirs).commit(); // now: Android may end the app at any moment
    }

    private void forget() { if (kept.contains(OPENED)) kept.edit().clear().apply(); }

    /** Android 9+ locks at once, whatever the person's own delay is; before that the display goes off by itself. False: Android
     *  did not take it. */
    private boolean lock() {
        Log.i(TAG, "locks: " + (why.isEmpty() ? "no sign of life" : why));
        service.letDark();
        return Build.VERSION.SDK_INT >= 28 && service.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN);
    }

    private void publish() {
        holder = rule.job();
        held = rule.holding();
        given = rule.given();
    }

    private boolean rings() {
        AudioManager audio = service.getSystemService(AudioManager.class);
        if (audio == null) return false;
        if (audio.getMode() == AudioManager.MODE_RINGTONE) return true;
        for (AudioPlaybackConfiguration sound : audio.getActivePlaybackConfigurations()) {
            int usage = sound.getAudioAttributes().getUsage();
            if (usage == AudioAttributes.USAGE_NOTIFICATION_RINGTONE || usage == AudioAttributes.USAGE_ALARM) return true;
        }
        return false;
    }

    private int boot() { return Settings.Global.getInt(service.getContentResolver(), Settings.Global.BOOT_COUNT, 0); }

    private static long now() { return SystemClock.elapsedRealtime(); }
}

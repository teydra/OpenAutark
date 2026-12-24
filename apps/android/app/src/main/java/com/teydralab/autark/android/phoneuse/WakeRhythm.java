// Owns: the course of a nap of "Hey Autark" (owner, 24.12.2026; WakeNap says when): the microphone rests and the processor may sleep,
// every EVERY_MS Android's exact alarm wakes them for one look (WakeWord.look), and then they rest again. A sound that stands out, or
// anything WakeNap ends it for, and the listener listens as ever. On the charger it never naps: there is nothing to save. It checks
// itself: a phone that hardly sleeps between two looks saves nothing and only misses words, and one that rings its alarms late is deaf for
// longer than a person says it again. Such a phone gives it up for some days (WakeDoze), and its log says so – as it does how each nap went.
// Pure (WakeRhythmTest); main thread.
// Never: the microphone (WakeEar), the alarm (WakeAlarm), the sensors (WakeSense), or the states of the phone (TodoButton).
package com.teydralab.autark.android.phoneuse;

import java.util.Locale;

final class WakeRhythm {
    /** The phone, as TodoButton knows it. */
    interface Phone {
        /** SystemClock.elapsedRealtime. */
        long now();
        /** SystemClock.uptimeMillis: it stands still while the processor sleeps. */
        long ran();
        /** Dark, locked, on its battery, nothing of Autark under way, and Android wakes it exactly (WakeAlarm.exact). */
        boolean alone();
        /** Autark itself keeps the processor up for some minutes (Awake, for the PC): how this phone sleeps cannot be told then. */
        boolean kept();
        /** No light falls on it; false also where it cannot tell. */
        boolean dim();
        /** WakeHabit.need for this hour. */
        float need();
        /** The alarm rings then (rang), WakePace.NONE: not at all. */
        void ring(long at);
        /** Holds the processor while a look runs. */
        void awake(boolean on);
        /** Runs it on the main thread. */
        void main(Runnable then);
        /** A nap ended by itself: TodoButton looks at once, and holds the processor for the listener. */
        void woke();
        /** The nap is over and its microphone cannot be had: as WakeWord's `lost`. */
        void lost();
        /** It naps no more: to be kept, else each start of the app would be deaf once more to find that out. */
        void poor();
        void log(String line);
    }

    /** From one look to the next. Android wakes nobody sooner than 5 s, and below 4 s a nap costs more than it saves. */
    static final long EVERY_MS = 5_000;
    /** A look that heard something goes on over the next alarm (WakeEar.MORE); one longer than this never ends by itself. */
    static final long LONGEST_MS = 9_000;
    /** After so long it is clear whether the processor sleeps, and what share of the time it has to. Minutes in which Autark kept it up
     *  (Phone.kept) do not count: a nap begins 5 minutes after the screen went off, that hold ends after 10, and a phone that sleeps
     *  well would have failed for it. */
    static final long TRIAL_MS = 10 * 60_000;
    static final float SLEPT = 0.3f;
    /** Alarms that each come more than EVERY_MS late, one after the other: so much of it together, and the phone cannot be trusted with a nap. */
    static final long LATE_MS = 30_000;
    /** The listener counts its sound, not the clock: two sounds closer than this are the same one. */
    private static final long SLACK_MS = 2_000;

    private final Phone phone;
    private final WakeNap nap;
    /** Whose microphone rests; null: no nap. */
    private WakeWord ear;
    private boolean looking, poor;
    private long heard, began, ran, due, late, behind, looked;
    /** Since when the processor may sleep by itself, and how long it had run by then. */
    private long free, freeRan;
    private int looks;

    /** `poor`: this phone gave it up lately (Phone.poor). */
    WakeRhythm(Phone phone, boolean poor) {
        this.phone = phone;
        this.poor = poor;
        this.nap = new WakeNap(phone.now());
        this.heard = phone.now();
    }

    /** Each look of TodoButton.followWake: whether `listens`, the running listener (null: none), naps. Then the processor may sleep. */
    boolean follow(WakeWord listens) {
        long now = phone.now();
        if (ear != null && ear != listens) {
            over("another listener");
            nap.refused(now); // no sound ended it, so the new one waits as long as for a first nap
        }
        if (listens == null) {
            nap.stir(now);
            return false;
        }
        if (ear == null) {
            long last = now - listens.still();
            if (last > heard + SLACK_MS) nap.sound(heard = last);
        }
        boolean naps = naps(now);
        if (naps && ear == null) begin(listens, now);
        else if (!naps && ear != null) {
            wake("the phone is not alone");
            phone.awake(false);
        }
        return ear != null;
    }

    /** When a nap begins if nothing happens until then, for WakeLook; WakeNap.NEVER for none. */
    long due() { return ear != null || poor || !phone.alone() ? WakeNap.NEVER : nap.due(phone.need(), phone.dim()); }

    boolean napping() { return ear != null; }

    /** The phone was lifted or moved. */
    void stir() {
        nap.stir(phone.now());
        if (ear != null) leave("somebody is there");
    }

    /** Somebody said the words: their take has the microphone now, and TodoButton the processor. */
    void called() {
        nap.stir(phone.now());
        if (ear != null) over("the words were heard");
        phone.awake(false);
    }

    /** The alarm: one look. */
    void rang() {
        if (ear == null) return;
        long now = phone.now();
        phone.awake(true);
        long after = Math.max(0, now - due);
        late += after;
        behind = after > EVERY_MS ? behind + after : 0;
        if (looking && now - looked < LONGEST_MS) {
            next(now);
            return;
        }
        if (looking) { // this microphone is too slow for it
            nap.sound(now);
            leave("a look took too long");
            return;
        }
        if (phone.kept()) trial(now);
        if (now - free >= TRIAL_MS && slept(now, free, freeRan) < SLEPT) {
            poor();
            leave("this phone does not sleep between the looks, so it naps no more");
            return;
        }
        if (behind >= LATE_MS) {
            poor();
            leave("this phone wakes it too late, so it naps no more");
            return;
        }
        if (!naps(now)) {
            leave("the phone is not alone");
            return;
        }
        int look = ++looks;
        looking = true;
        looked = now;
        next(now);
        if (ear.look(() -> phone.main(() -> still(look)), () -> phone.main(() -> stirred(look)))) return;
        nap.sound(now);
        leave("no microphone");
    }

    /** The service ends. */
    void close() { if (ear != null) over("closed"); phone.awake(false); }

    private boolean naps(long now) { return nap.naps(now, !poor && phone.alone(), phone.need(), phone.dim()); }

    private void begin(WakeWord listens, long now) {
        if (!listens.rest()) {
            nap.refused(now);
            return;
        }
        ear = listens;
        looking = false;
        looks = 0;
        late = behind = 0;
        began = now;
        ran = phone.ran();
        trial(now);
        next(now);
    }

    /** The trial (TRIAL_MS) begins now. */
    private void trial(long now) {
        free = now;
        freeRan = phone.ran();
    }

    private void next(long now) { phone.ring(due = now + EVERY_MS); }

    private void poor() {
        poor = true;
        phone.poor();
    }

    private void still(int look) {
        if (ear == null || !looking || look != looks) return;
        looking = false;
        if (ear.rest()) phone.awake(false);
        else stirs();
    }

    private void stirred(int look) {
        if (ear == null || !looking || look != looks) return;
        looking = false;
        stirs();
    }

    private void stirs() {
        nap.sound(heard = phone.now());
        leave("a sound");
    }

    /** A nap that ends outside followWake: TodoButton takes over before the processor is let go. */
    private void leave(String why) {
        wake(why);
        phone.woke();
        phone.awake(false);
    }

    private void wake(String why) {
        WakeWord mine = ear;
        over(why);
        if (!mine.wake()) phone.lost();
    }

    private void over(String why) {
        long now = phone.now();
        phone.ring(WakePace.NONE);
        phone.log(String.format(Locale.ROOT, "nap over (%s): %d looks in %d s, asleep %d %%, the alarm %d ms late", why, looks, (now - began) / 1_000,
                Math.round(100 * slept(now, began, ran)), looks == 0 ? 0 : late / looks));
        ear = null;
        looking = false;
    }

    /** The share of the time from `since` on that the processor slept; it had run for `ranThen` by then. */
    private float slept(long now, long since, long ranThen) { return now <= since ? 0 : 1 - (phone.ran() - ranThen) / (float) (now - since); }
}

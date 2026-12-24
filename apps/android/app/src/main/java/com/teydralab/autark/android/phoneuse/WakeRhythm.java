// Owns: the course of a nap of "Hey Autark" (owner, 24.12.2026; WakeNap says when): the microphone rests and the processor may sleep,
// every EVERY_MS Android's exact alarm wakes them for one look (WakeWord.look), and then they rest again. A sound that stands out, or
// anything WakeNap ends it for, and the listener listens as ever. On the charger it never naps, nor while Autark itself or a player keeps the
// processor up: there is nothing to save. It checks itself: a phone that hardly sleeps between two looks saves nothing and only misses words, and one
// that rings its alarms late is deaf for longer than a person says it again. Such a phone gives it up for some days (POOR_MS), and its log
// says so – as it does how each nap went.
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
        /** Something keeps the processor up for some minutes: Autark itself (Awake, for the PC's next step) or what plays. A nap would
         *  save nothing, and how this phone sleeps could not be told. */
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
        /** It gives the nap up now: to be kept, else each start of the app would be deaf once more to find that out. */
        void poor();
        /** How long ago that was, by the calendar's clock, which goes on over a restart; below 0 if that was set back since. */
        long gaveUp();
        void log(String line);
    }

    /** From one look to the next. Android wakes nobody sooner than 5 s, and below 4 s a nap costs more than it saves. */
    static final long EVERY_MS = 5_000;
    /** A look that heard something goes on over the next alarm (WakeEar.MORE); one longer than this never ends by itself. */
    static final long LONGEST_MS = 9_000;
    /** After so long a nap it is clear whether the processor sleeps, and what share of the time it has to. */
    static final long TRIAL_MS = 10 * 60_000;
    static final float SLEPT = 0.3f;
    /** A phone that naps badly is not tried again for so long: Android, or its battery settings, may have changed by then. */
    static final long POOR_MS = 3 * 24 * 3_600_000L;
    /** Alarms that each come more than EVERY_MS late, a single one or several in a row: so much of it together, and the phone cannot be
     *  trusted with a nap. */
    static final long LATE_MS = 30_000;
    /** The listener counts its sound, not the clock: two sounds closer than this are the same one. */
    private static final long SLACK_MS = 2_000;

    private final Phone phone;
    private final WakeNap nap;
    /** Whose microphone rests; null: no nap. */
    private WakeWord ear;
    private boolean looking;
    private long heard, began, ran, due, late, behind, looked;
    private int looks;

    WakeRhythm(Phone phone) {
        this.phone = phone;
        this.nap = new WakeNap(phone.now());
        this.heard = phone.now();
    }

    /** Each look of TodoButton.followWake: whether `listens`, the running listener (null: none), naps. Then the processor may sleep. */
    boolean follow(WakeWord listens) {
        long now = phone.now();
        if (ear != null && ear != listens) {
            over("another listener");
            nap.passes(now); // the new one has not heard the room yet
        }
        if (listens == null) {
            nap.stir(now);
            return false;
        }
        if (ear == null) {
            long last = now - listens.still();
            if (last > heard + SLACK_MS) nap.passes(heard = last);
        }
        boolean naps = naps(now);
        if (naps && ear == null) begin(listens, now);
        else if (!naps && ear != null) {
            wake("the phone is not alone");
            phone.main(() -> phone.awake(false)); // behind this look of TodoButton: it holds the processor by then
        }
        return ear != null;
    }

    /** When a nap begins if nothing happens until then, for WakeLook; WakeNap.NEVER for none. */
    long due() { return ear != null || !alone() ? WakeNap.NEVER : nap.due(phone.need(), phone.dim()); }

    boolean napping() { return ear != null; }

    /** The phone was lifted, or somebody walks with it. */
    void stir() {
        nap.stir(phone.now());
        if (ear != null) leave("somebody is there");
    }

    /** It was moved a little, as on a bed somebody turns over in. */
    void shook() {
        nap.passes(phone.now());
        if (ear != null) leave("it was moved");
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
            nap.passes(now);
            leave("a look took too long");
            return;
        }
        if (now - began >= TRIAL_MS && slept(now) < SLEPT) {
            phone.poor();
            leave("this phone does not sleep between the looks, so it naps no more");
            return;
        }
        if (behind >= LATE_MS) {
            phone.poor();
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
        nap.passes(now);
        leave("no microphone");
    }

    /** The service ends. */
    void close() { if (ear != null) over("closed"); phone.awake(false); }

    /** The PC's next step, what plays, or a phone that naps badly, is nobody at the phone: the time since somebody was there runs on. */
    private boolean naps(long now) { return nap.naps(now, phone.alone(), phone.need(), phone.dim()) && alone(); }

    /** Nothing stands against a nap but time, sound and light. */
    private boolean alone() { return phone.alone() && !phone.kept() && !poor(); }

    /** It gave the nap up lately. Asked anew each time, as the app may run on for weeks. */
    private boolean poor() {
        long ago = phone.gaveUp();
        return ago >= 0 && ago < POOR_MS;
    }

    private void begin(WakeWord listens, long now) {
        if (!listens.rest()) { // something is to be heard just now
            nap.passes(now);
            return;
        }
        ear = listens;
        looking = false;
        looks = 0;
        late = behind = 0;
        began = now;
        ran = phone.ran();
        next(now);
    }

    private void next(long now) { phone.ring(due = now + EVERY_MS); }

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
        nap.passes(heard = phone.now());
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
                Math.round(100 * slept(now)), looks == 0 ? 0 : late / looks));
        ear = null;
        looking = false;
    }

    /** The share of this nap that the processor slept. */
    private float slept(long now) { return now <= began ? 0 : 1 - (phone.ran() - ran) / (float) (now - began); }
}

// Owns: host checks of a nap's course (24.12.2026) on a phone whose clock the test turns: hours of looks through the real WakeNap and
// WakeRhythm, the processor asleep between them; everything that ends a nap ends it at once, with the processor held until TodoButton
// has it; a phone that does not sleep gives it up for three days; there is none on the charger, nor while Autark itself keeps the
// processor up. Never: the microphone (WakeRestTest) or Android.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

public final class WakeRhythmTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final long SECOND = 1_000, MINUTE = 60 * SECOND, DAY = 24 * 60 * MINUTE;

    /** A listener that says what it is told to: how long the room was still, and what the next look finds. */
    private static final class Ear implements WakeWord {
        long still = Long.MAX_VALUE / 4;
        boolean open = true, refuses, rests = true;
        int opens, naps;
        Runnable quiet, sound;

        @Override public boolean start(Runnable heard, Runnable lost, Runnable turned) { return true; }
        @Override public MicSource take() { return null; }
        @Override public void stop() { open = false; }
        @Override public boolean mute() { return false; }
        @Override public boolean sounds() { return true; }
        @Override public long still() { return still; }

        @Override public boolean rest() {
            if (!rests) return false;
            open = false;
            naps++;
            return true;
        }

        @Override public boolean look(Runnable quiet, Runnable sound) {
            if (refuses) return false;
            check(!open, "a look begins with the microphone closed");
            open = true;
            opens++;
            this.quiet = quiet;
            this.sound = sound;
            return true;
        }

        @Override public boolean wake() { return open = !refuses; }
    }

    private static final class Phone implements WakeRhythm.Phone {
        long now = 1_000_000, ran = 500_000, rings = WakePace.NONE;
        boolean alone = true, dim = true, awake, sleeps = true, gone, poor;
        /** Until when Autark itself keeps the processor up (Awake). */
        long keptUntil;
        /** When it gave the nap up; it never did. */
        long poorAt = Long.MIN_VALUE / 4;
        /** How long after its time an alarm rings. */
        long late = 30;
        /** TodoButton's own hold on the processor: whenever nothing naps. */
        boolean held = true;
        float need = 0;
        int woke;
        final List<String> log = new ArrayList<>();
        WakeRhythm rhythm;
        Ear ear = new Ear();
        /** TodoButton looks just now: what is posted meanwhile runs behind it. */
        private boolean looks;
        private final List<Runnable> posted = new ArrayList<>();

        @Override public long now() { return now; }
        @Override public long ran() { return ran; }
        @Override public boolean alone() { return alone; }
        @Override public boolean kept() { return now < keptUntil; }
        @Override public boolean dim() { return dim; }
        @Override public float need() { return need; }
        @Override public void ring(long at) { rings = at; }
        @Override public void awake(boolean on) {
            if (!on && awake && rhythm != null && ear.open) check(held, "the processor is never let go while the microphone is open");
            awake = on;
        }
        @Override public void main(Runnable then) { if (looks) posted.add(then); else then.run(); }
        @Override public void woke() { woke++; look(); }
        @Override public void lost() { gone = true; }
        @Override public void poor() { poor = true; poorAt = now; }
        @Override public long gaveUp() { return now - poorAt; }
        @Override public void log(String line) { log.add(line); }

        void look() {
            looks = true;
            held = !rhythm.follow(ear);
            looks = false;
            for (Runnable then : posted) then.run();
            posted.clear();
        }

        void passes(long ms) {
            boolean up = held || awake || !sleeps;
            ran += up ? ms : Math.max(0, Math.min(ms, keptUntil - now));
            now += ms;
        }

        /** Looks every 2 s, as a phone in use has them, until it naps; how long that took, -1: not in `most`. */
        long untilNap(long most) {
            for (long gone = 0; gone <= most; gone += 2 * SECOND) {
                look();
                if (!held) return gone;
                passes(2 * SECOND);
            }
            return -1;
        }

        /** The alarm and a still look of 1.4 s. */
        void still() {
            check(rings != WakePace.NONE, "a nap has its next alarm");
            passes(rings + late - now);
            rhythm.rang();
            if (ear.quiet == null) return;
            passes(1_400);
            Runnable quiet = ear.quiet;
            ear.quiet = null;
            quiet.run();
        }
    }

    private static Phone phone() {
        Phone phone = new Phone();
        phone.rhythm = new WakeRhythm(phone);
        return phone;
    }

    private static Phone napping() {
        Phone phone = phone();
        check(phone.untilNap(40 * MINUTE) >= 0, "it naps");
        return phone;
    }

    public static void main(String[] args) {
        begins();
        night();
        sounds();
        somebody();
        poorSleep();
        threeDays();
        keptUp();
        keptAgainAndAgain();
        lateAlarms();
        broken();
        replaced();
        lies();
        System.out.println("WakeRhythmTest: " + assertions + " assertions passed");
    }

    private static void begins() {
        Phone sure = phone();
        check(sure.rhythm.due() == sure.now + WakeNap.SOMEBODY_MS, "TodoButton knows when to look for it");
        long after = sure.untilNap(40 * MINUTE);
        check(after == WakeNap.SOMEBODY_MS && !sure.ear.open && sure.rings == sure.now + WakeRhythm.EVERY_MS, "a still phone at an hour nobody needs: after " + after);
        check(sure.rhythm.due() == WakeNap.NEVER, "and nothing more is due but the alarm");
        Phone often = phone();
        often.need = 0.8f;
        check(often.untilNap(3 * 60 * MINUTE) == -1 && often.ear.open, "at an hour with calls: never");
        Phone plugged = phone();
        plugged.alone = false;
        check(plugged.untilNap(3 * 60 * MINUTE) == -1 && plugged.rhythm.due() == WakeNap.NEVER, "on the charger, or in use: never");
        Phone loud = phone();
        for (int i = 0; i < 3_600; i++) { // a television: something stands out every few seconds
            loud.ear.still = i % 4 * SECOND;
            loud.look();
            check(loud.held, "a room with sound in it: no nap");
            loud.passes(2 * SECOND);
        }
        loud.ear.still = Long.MAX_VALUE / 4;
        loud.ear.rests = false;
        check(loud.untilNap(60 * MINUTE) == -1, "a listener that does not rest: none");
        Phone refused = phone();
        refused.ear.rests = false;
        check(refused.untilNap(WakeNap.SOMEBODY_MS) == -1, "something was to be heard as it wanted to begin");
        refused.ear.rests = true;
        long later = refused.untilNap(40 * MINUTE);
        check(later >= WakeNap.PASSING_MS - 4 * SECOND && later <= WakeNap.PASSING_MS + 4 * SECOND, "that was a sound like any other: " + later);
    }

    private static void night() {
        Phone phone = napping();
        long began = phone.now;
        int looks = 0;
        while (phone.now - began < 8 * 60 * MINUTE) {
            phone.still();
            looks++;
            check(!phone.held && !phone.awake && !phone.ear.open, "after a still look all is closed and let go, look " + looks);
        }
        check(looks > 5_600 && phone.ear.opens == looks && phone.woke == 0, "eight hours: " + looks + " looks, one alarm each");
        phone.look();
        check(!phone.held, "TodoButton's own rare look changes nothing");
        phone.alone = false;
        phone.look();
        check(phone.held && phone.ear.open && phone.rings == WakePace.NONE && !phone.awake, "the screen: it listens at once, and no alarm stays");
        check(phone.log.size() == 1 && phone.log.get(0).contains(looks + " looks") && phone.log.get(0).contains("asleep 7"), "one line for the night: " + phone.log);
    }

    private static void sounds() {
        Phone phone = napping();
        phone.still();
        phone.passes(phone.rings - phone.now);
        phone.rhythm.rang();
        Runnable quiet = phone.ear.quiet;
        phone.passes(300);
        phone.ear.sound.run();
        check(phone.held && phone.ear.open && phone.woke == 1 && phone.rings == WakePace.NONE && !phone.awake, "a sound in a look: it stays open");
        quiet.run();
        check(phone.held && phone.ear.open, "what that look says later is nothing");
        phone.ear.still = 0;
        phone.passes(10 * SECOND);
        phone.look();
        phone.ear.still = Long.MAX_VALUE / 4;
        long again = phone.untilNap(40 * MINUTE);
        check(again >= WakeNap.PASSING_MS - 4 * SECOND && again <= WakeNap.PASSING_MS + 4 * SECOND, "nobody there: it naps again after " + again);
        phone.passes(phone.rings - phone.now);
        phone.rhythm.rang();
        phone.ear.rests = false;
        phone.ear.quiet.run();
        check(phone.held && phone.ear.open, "a sound right at the end of a look counts too");
    }

    private static void somebody() {
        Phone lifted = napping();
        lifted.rhythm.stir();
        check(lifted.held && lifted.ear.open && lifted.woke == 1, "a lifted phone listens at once");
        check(lifted.untilNap(40 * MINUTE) == WakeNap.SOMEBODY_MS, "and naps no sooner than at first");
        Phone shaken = napping();
        shaken.rhythm.shook();
        check(shaken.held && shaken.ear.open && shaken.woke == 1 && shaken.log.get(0).contains("moved"), "a phone that was moved a little listens at once");
        check(shaken.untilNap(40 * MINUTE) == WakeNap.PASSING_MS, "and naps again as after a sound");
        shaken.rhythm.stir();
        shaken.passes(MINUTE);
        shaken.rhythm.shook();
        check(shaken.untilNap(40 * MINUTE) == WakeNap.SOMEBODY_MS - MINUTE, "put down behind being lifted: that takes nothing off the half hour");
        Phone light = phone();
        light.need = (WakeNap.RARE + WakeNap.OFTEN) / 2;
        check(light.untilNap(60 * MINUTE) == WakeNap.SOMEBODY_MS, "an hour that may be needed, in the dark: the same");
        light.dim = false;
        light.passes(light.rings - light.now);
        light.rhythm.rang();
        check(light.held && light.ear.open && light.ear.opens == 0, "and light ends it at the next alarm");
        Phone called = napping();
        called.passes(called.rings - called.now);
        called.rhythm.rang();
        called.held = true; // TodoButton takes the processor before it says so
        called.rhythm.called();
        check(!called.rhythm.napping() && called.ear.open && !called.awake && called.woke == 0 && called.rings == WakePace.NONE,
                "the words in a look: their take keeps the microphone, no alarm stays, and nothing else begins");
        called.ear.quiet.run();
        called.ear.sound.run();
        check(called.woke == 0 && called.ear.open, "what that look says later is nothing");
        check(called.untilNap(40 * MINUTE) == WakeNap.SOMEBODY_MS, "and it naps no sooner than at first");
    }

    private static void poorSleep() {
        Phone phone = napping();
        phone.sleeps = false;
        int looks = 0;
        while (!phone.held && looks < 1_000) {
            phone.still();
            looks++;
        }
        check(phone.held && phone.ear.open && looks > 60 && looks < 200, "a phone that stays up: given up after " + looks + " looks");
        phone.sleeps = true;
        check(phone.untilNap(5 * 60 * MINUTE) == -1 && phone.poor && phone.log.get(0).contains("no more"), "for days, and the log says so: " + phone.log);
    }

    /** The service runs on for weeks: the days end without a new start of the app, and a new start does not end them. */
    private static void threeDays() {
        Phone phone = napping();
        phone.sleeps = false;
        while (!phone.held) phone.still();
        phone.sleeps = true;
        long gaveUp = phone.poorAt;
        check(phone.poor && phone.untilNap(WakeRhythm.POOR_MS - MINUTE) == -1 && phone.rhythm.due() == WakeNap.NEVER, "given up: no nap for three days");
        check(phone.untilNap(30 * MINUTE) >= 0, "then it is tried again, by the same service");
        long after = phone.now - gaveUp - WakeRhythm.POOR_MS;
        check(after >= 0 && after <= 4 * SECOND, "and at once, as nobody was there all the while: after three days and " + after);
        Phone again = phone();
        again.poorAt = again.now - 2 * DAY;
        check(again.untilNap(DAY - MINUTE) == -1, "the app started anew two days later: not tried again");
        check(again.untilNap(40 * MINUTE) >= 0, "until the third is over");
        Phone back = phone();
        back.poorAt = back.now + DAY;
        check(back.untilNap(40 * MINUTE) == WakeNap.SOMEBODY_MS, "a clock that was set back makes it no longer");
    }

    /** Awake keeps the processor up for 10 minutes from the screen going off. */
    private static void keptUp() {
        Phone phone = phone();
        long off = phone.now;
        phone.keptUntil = off + 10 * MINUTE;
        for (long at : new long[] { 0, 10 * SECOND, 5 * MINUTE + 10 * SECOND }) { // a dark phone is looked at rarely (WakeLook)
            phone.passes(off + at - phone.now);
            phone.look();
            check(phone.held && phone.rhythm.due() == WakeNap.NEVER, "Autark keeps the processor up: no nap, nor is one due, at " + at);
        }
        phone.passes(5 * MINUTE);
        phone.look();
        check(phone.held && phone.rhythm.due() == off + WakeNap.SOMEBODY_MS, "behind that hold it is due half an hour after the screen went off, not after the hold");
        phone.passes(phone.rhythm.due() - phone.now);
        phone.look();
        check(!phone.held, "and begins there");
        for (int i = 0; i < 300; i++) phone.still();
        check(!phone.held && !phone.poor, "and none of it counts as the phone's poor sleep: " + phone.log);
        phone.keptUntil = phone.now + 10 * MINUTE;
        phone.passes(phone.rings - phone.now);
        phone.rhythm.rang();
        check(phone.held && phone.ear.open && phone.rings == WakePace.NONE && !phone.awake && !phone.poor, "a step of the PC in a nap ends it at the next alarm");
        long later = phone.untilNap(40 * MINUTE);
        check(later >= 10 * MINUTE - 10 * SECOND && later <= 10 * MINUTE, "nobody was at the phone, so it naps on as that hold ends: after " + later);
    }

    /** The PC works on the dark phone for hours: each step renews the hold before it ends. */
    private static void keptAgainAndAgain() {
        Phone phone = phone();
        for (int step = 0; step < 60; step++) {
            phone.keptUntil = phone.now + 10 * MINUTE;
            check(phone.untilNap(8 * MINUTE) == -1 && phone.ear.open, "a hold that is renewed again and again: no nap, at step " + step);
        }
        check(phone.ear.naps == 0 && phone.log.isEmpty() && !phone.poor, "and no trial that could not end");
        phone.sleeps = false;
        check(phone.untilNap(30 * MINUTE) >= 0, "the last step is over: it naps");
        long from = phone.now;
        while (!phone.held && phone.now - from < 60 * MINUTE) phone.still();
        long after = phone.now - from;
        check(phone.held && phone.poor && after >= WakeRhythm.TRIAL_MS && after <= WakeRhythm.TRIAL_MS + 10 * SECOND, "and a phone that stays up by itself is found out in time: after " + after);
    }

    private static void lateAlarms() {
        Phone now = napping();
        for (int i = 0; i < 300; i++) {
            now.late = i % 6 < 3 ? 9 * SECOND : 30;
            now.still();
            check(!now.held && !now.poor, "a few late alarms cost no nap");
        }
        for (long late : new long[] { 6 * SECOND, 20 * SECOND, 9 * MINUTE }) {
            Phone phone = napping();
            phone.still();
            phone.late = late;
            long began = phone.now;
            for (int i = 0; i < 10 && !phone.held; i++) phone.still();
            check(phone.held && phone.ear.open && phone.rings == WakePace.NONE && !phone.awake, "alarms that come " + late + " ms late: it listens as ever");
            check(phone.now - began <= WakeRhythm.LATE_MS + late + 40 * SECOND, "and soon: after " + (phone.now - began));
            phone.late = 30;
            check(phone.untilNap(5 * 60 * MINUTE) == -1 && phone.log.get(0).contains("too late"), "for days, and the log says so: " + phone.log);
            check(phone.poor, "and the phone keeps it");
        }
    }

    private static void broken() {
        Phone slow = napping();
        slow.passes(slow.rings - slow.now);
        slow.rhythm.rang();
        slow.passes(slow.rings - slow.now);
        slow.rhythm.rang();
        check(!slow.held && slow.awake && slow.ear.opens == 1 && slow.rings == slow.now + WakeRhythm.EVERY_MS, "a look that heard something goes on over the next alarm");
        slow.passes(1_000);
        slow.ear.quiet.run();
        check(!slow.held && !slow.awake && !slow.ear.open, "and rests after it");
        slow.passes(slow.rings - slow.now);
        for (int i = 0; i < 3 && !slow.held; i++) {
            slow.rhythm.rang();
            if (!slow.held) slow.passes(slow.rings - slow.now);
        }
        check(slow.held && slow.ear.open && slow.ear.opens == 2 && !slow.gone, "one that never ends: the nap is over, its microphone stays");
        Phone none = napping();
        none.ear.refuses = true;
        none.passes(none.rings - none.now);
        none.rhythm.rang();
        check(none.gone && none.rings == WakePace.NONE && !none.awake, "no microphone: told as a lost one");
        Phone seen = napping();
        seen.ear.refuses = true;
        seen.alone = false;
        seen.look();
        check(seen.gone && seen.held && seen.rings == WakePace.NONE, "the same where a look of TodoButton ends the nap");
        Phone under = napping();
        under.passes(under.rings - under.now);
        under.rhythm.rang();
        under.alone = false;
        under.look(); // Phone.awake checks the order
        check(under.held && under.ear.open && !under.awake, "in the middle of a look of the nap: TodoButton has the processor before it is let go");
    }

    private static void replaced() {
        Phone phone = napping();
        phone.ear = null;
        phone.rhythm.follow(null);
        check(phone.rings == WakePace.NONE, "no listener any more: no alarm");
        phone.rhythm.rang();
        phone.ear = new Ear();
        phone.look();
        check(phone.held && phone.ear.open, "a new one begins awake");
        Phone other = napping();
        other.ear = new Ear();
        other.look();
        check(other.held && other.ear.open && other.rings == WakePace.NONE, "another one in the middle of a nap: it begins awake");
        long later = other.untilNap(40 * MINUTE);
        check(later >= WakeNap.PASSING_MS - 4 * SECOND && later <= WakeNap.PASSING_MS + 4 * SECOND, "and naps once it has heard the room be quiet, " + later);
        phone.rhythm.close();
        check(!phone.awake, "closed");
    }

    private static void lies() {
        WakeLay lay = new WakeLay();
        java.util.Random noise = new java.util.Random(3);
        for (int i = 0; i < 8 * 3_600; i++) {
            check(!lay.moved(0.1f + (float) noise.nextGaussian() * 0.04f, -0.2f + (float) noise.nextGaussian() * 0.04f, 9.78f + (float) noise.nextGaussian() * 0.04f), "a phone on a table lies still all night");
        }
        double turned = Math.toRadians(5);
        check(lay.moved(0.1f, (float) (9.8 * Math.sin(turned)), (float) (9.8 * Math.cos(turned))), "turned by five degrees it moved");
        check(!lay.moved(0.1f, (float) (9.8 * Math.sin(turned)), (float) (9.8 * Math.cos(turned))), "and lies still there");
        lay.forget();
        check(!lay.moved(9.8f, 0, 0), "after a pause the first value is only where it lies");
    }
}
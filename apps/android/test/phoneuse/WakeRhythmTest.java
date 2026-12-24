// Owns: host checks of a nap's course (24.12.2026) on a phone whose clock the test turns: hours of looks through the real WakeNap and
// WakeRhythm, the processor asleep between them; everything that ends a nap ends it at once, with the processor held until TodoButton
// has it; a phone that does not sleep gives it up; on the charger there is none. Never: the microphone (WakeRestTest) or Android.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

public final class WakeRhythmTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static final long SECOND = 1_000, MINUTE = 60 * SECOND;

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
        /** Until when Autark itself keeps the processor up (Awake), and how much Android runs on after each look. */
        long keptUntil, drag;
        /** How long after its time an alarm rings. */
        long late = 30;
        /** TodoButton's own hold on the processor: whenever nothing naps. */
        boolean held = true;
        float need = 0;
        int woke;
        final List<String> log = new ArrayList<>();
        WakeRhythm rhythm;
        Ear ear = new Ear();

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
        @Override public void main(Runnable then) { then.run(); }
        @Override public void woke() { woke++; look(); }
        @Override public void lost() { gone = true; }
        @Override public void poor() { poor = true; }
        @Override public void log(String line) { log.add(line); }

        void look() { held = !rhythm.follow(ear); }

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
            if (held || kept()) return;
            ran += drag;
            now += drag;
        }
    }

    private static Phone phone() {
        Phone phone = new Phone();
        phone.rhythm = new WakeRhythm(phone, false);
        return phone;
    }

    private static Phone napping() {
        Phone phone = phone();
        check(phone.untilNap(30 * MINUTE) >= 0, "it naps");
        return phone;
    }

    public static void main(String[] args) {
        begins();
        night();
        sounds();
        somebody();
        poorSleep();
        keptUp();
        lateAlarms();
        broken();
        replaced();
        lies();
        System.out.println("WakeRhythmTest: " + assertions + " assertions passed");
    }

    private static void begins() {
        Phone sure = phone();
        check(sure.rhythm.due() == sure.now + WakeNap.SURE_MS, "TodoButton knows when to look for it");
        long after = sure.untilNap(30 * MINUTE);
        check(after == WakeNap.SURE_MS && !sure.ear.open && sure.rings == sure.now + WakeRhythm.EVERY_MS, "a still phone at an hour nobody needs: after " + after);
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
        check(loud.untilNap(20 * MINUTE) == -1, "a listener that does not rest: none");
        Phone refused = phone();
        refused.ear.rests = false;
        check(refused.untilNap(WakeNap.SURE_MS) == -1, "something was to be heard as it wanted to begin");
        refused.ear.rests = true;
        long later = refused.untilNap(30 * MINUTE);
        check(later >= WakeNap.SURE_MS - 4 * SECOND && later <= WakeNap.SURE_MS + 4 * SECOND, "no nap ended there: it waits as long as before, " + later);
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
        long again = phone.untilNap(30 * MINUTE);
        check(again >= WakeNap.AGAIN_MS - 4 * SECOND && again <= WakeNap.AGAIN_MS + 4 * SECOND, "nobody there: it naps again soon, after " + again);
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
        check(lifted.untilNap(30 * MINUTE) == WakeNap.SURE_MS, "and naps no sooner than at first");
        Phone light = phone();
        light.need = 0.4f;
        check(light.untilNap(60 * MINUTE) == WakeNap.UNSURE_MS, "an hour that may be needed: later");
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
        check(called.untilNap(30 * MINUTE) == WakeNap.SURE_MS, "and it naps no sooner than at first");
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
        check(phone.untilNap(5 * 60 * MINUTE) == -1 && phone.poor && phone.log.get(0).contains("no more"), "for good, and the log says so: " + phone.log);
    }

    /** Awake keeps the processor up for 10 minutes from the screen going off or from the AI's last step; a nap begins after 5. */
    private static void keptUp() {
        Phone phone = napping();
        phone.drag = 900; // awake for 2.3 s of each 5 s: a phone that sleeps well enough
        phone.keptUntil = phone.now + 5 * MINUTE;
        long began = phone.now;
        while (phone.now - began < 60 * MINUTE) {
            phone.still();
            check(!phone.held && !phone.poor, "Autark's own hold is not the phone's poor sleep, after " + (phone.now - began) + " ms: " + phone.log);
        }
        phone.keptUntil = phone.now + 20 * MINUTE;
        while (phone.now - began < 3 * 60 * MINUTE) {
            phone.still();
            check(!phone.held && !phone.poor, "nor in the middle of a night: " + phone.log);
        }
        Phone up = napping();
        up.sleeps = false;
        up.keptUntil = up.now + 5 * MINUTE;
        long from = up.now;
        while (!up.held && up.now - from < 60 * MINUTE) up.still();
        long after = up.now - from;
        check(up.held && up.poor && after >= 5 * MINUTE + WakeRhythm.TRIAL_MS - 6 * SECOND && after <= 6 * MINUTE + WakeRhythm.TRIAL_MS,
                "a phone that stays up by itself is still found out, once the hold is over: after " + after);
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
            check(phone.untilNap(5 * 60 * MINUTE) == -1 && phone.log.get(0).contains("too late"), "for good, and the log says so: " + phone.log);
            check(phone.poor, "and the phone keeps it");
        }
        Phone again = phone();
        again.rhythm = new WakeRhythm(again, true);
        check(again.untilNap(5 * 60 * MINUTE) == -1 && again.rhythm.due() == WakeNap.NEVER, "the app started anew: not tried again");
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
        long later = other.untilNap(30 * MINUTE);
        check(later >= WakeNap.SURE_MS - 4 * SECOND && later <= WakeNap.SURE_MS + 4 * SECOND, "and naps as late as a first time, " + later);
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
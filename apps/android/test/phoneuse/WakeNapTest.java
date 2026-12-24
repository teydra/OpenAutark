// Owns: host checks of when "Hey Autark" only naps (WakeNap), and five weeks of a made-up person with it and WakeHabit together: how
// much of the nights it naps, how little of the days, and which calls fall into a nap.
// Never: what a nap costs or hears (that is measured on a phone).
package com.teydralab.autark.android.phoneuse;

import java.util.Random;

public final class WakeNapTest {
    private static final int DAY = 24 * 3600, WEEKS = 5;
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static int clock(int hour, int minute) { return hour * 3600 + minute * 60; }

    /** What happens in each second: 1 the phone is in use, 2 somebody calls it from afar, 4 a passing sound, 8 the person sleeps. */
    private static byte[] weeks(Random chance) {
        byte[] all = new byte[WEEKS * 7 * DAY];
        for (int day = 0; day < WEEKS * 7; day++) {
            boolean late = day % 7 >= 5; // Saturday and Sunday morning
            int up = clock(late ? 9 : 6, 40) + chance.nextInt(clock(0, 30));
            int bed = day % 7 == 4 || day % 7 == 5 ? clock(24, 30) + chance.nextInt(clock(0, 40)) : clock(23, 0) + chance.nextInt(clock(0, 40));
            int slept = day == 0 ? 0 : -1; // the night before a day is marked by that day's evening
            for (int s = 0; slept == 0 && s < up; s++) all[s] |= 8;
            for (int s = day * DAY + up; s < Math.min(all.length, day * DAY + bed); ) { // in use for 1 to 6 minutes, then 2 to 50 minutes not
                for (int end = s + 60 + chance.nextInt(300); s < end && s < all.length; s++) all[s] |= 1;
                s += 120 + chance.nextInt(48 * 60);
            }
            for (int call = 0; call < 6; call++) mark(all, day * DAY + up + chance.nextInt(bed - up), 2);
            int next = (day + 1) * DAY + clock((day + 1) % 7 >= 5 ? 9 : 6, 40);
            for (int s = day * DAY + bed; s < Math.min(all.length, next); s++) all[s] = (byte) (all[s] & ~1 | 8);
            for (int sound = chance.nextInt(5); sound > 0; sound--) mark(all, day * DAY + bed + chance.nextInt(next - day * DAY - bed), 4);
            if (chance.nextInt(3) == 0) mark(all, day * DAY + bed + chance.nextInt(next - day * DAY - bed), 1);
            if (chance.nextInt(7) == 0) mark(all, day * DAY + bed + chance.nextInt(next - day * DAY - bed), 2);
        }
        return all;
    }

    private static void mark(byte[] all, int second, int what) { if (second < all.length) all[second] |= (byte) what; }

    public static void main(String[] args) {
        final long sure = WakeNap.SURE_MS, unsure = WakeNap.UNSURE_MS;
        WakeNap nap = new WakeNap(0);
        check(!nap.naps(sure - 1, true, 0, false) && nap.due(0, false) == sure, "an hour where nobody comes: not before SURE_MS");
        check(nap.naps(sure, true, 0, false) && nap.due(0, false) == WakeNap.NEVER, "then it naps, and nothing is due by the clock");
        check(nap.naps(sure + 60_000, true, 0, false), "and goes on");
        check(!nap.naps(sure + 60_000, true, 1, false), "until an hour begins where somebody calls it");
        check(nap.due(1, false) == WakeNap.NEVER, "no nap is due there");

        WakeNap unknown = new WakeNap(0);
        check(!unknown.naps(unsure - 1, true, WakeHabit.UNKNOWN, false) && unknown.naps(unsure, true, WakeHabit.UNKNOWN, false), "an unknown hour takes longer");
        WakeNap used = new WakeNap(0);
        check(!used.naps(unsure - 1, true, WakeHabit.TOUCHED, false) && used.naps(unsure, true, WakeHabit.TOUCHED, false), "and so does one where the phone is used");
        WakeNap dim = new WakeNap(0);
        check(!dim.naps(sure / 2 - 1, true, 0, true) && dim.naps(sure / 2, true, 0, true), "in the dark half of it");

        // a passing sound: awake at once, and back after AGAIN_MS; each sound counts anew
        WakeNap sound = new WakeNap(0);
        sound.naps(sure, true, 0, false);
        sound.sound(sure + 1_000);
        check(!sound.naps(sure + 1_000, true, 0, false), "a sound ends the nap");
        sound.sound(sure + 90_000);
        long again = sure + 90_000 + WakeNap.AGAIN_MS;
        check(!sound.naps(again - 1, true, 0, false) && sound.due(0, false) == again && sound.naps(again, true, 0, false), "nobody at the phone: it goes on soon");

        // somebody at the phone: the whole time again
        sound.sound(again + 1_000);
        sound.stir(again + 2_000);
        check(!sound.naps(again + 2_000 + sure - 1, true, 0, false) && sound.naps(again + 2_000 + sure, true, 0, false), "a lifted phone takes the whole time");
        check(!sound.naps(again + 2_000 + sure + 1, false, 0, false), "in use it never naps");
        check(!sound.naps(again + 3_000 + sure, true, 0, false), "and the time counts from its end");

        // sounds before the first nap keep it awake as long as they come
        WakeNap evening = new WakeNap(0);
        for (long now = 0; now < 4 * unsure; now += 60_000) {
            evening.sound(now);
            check(!evening.naps(now + 59_000, true, 0, false), "a room with sound in it");
        }

        // five weeks; the first one is still learning
        byte[] all = weeks(new Random(24));
        WakeHabit habit = new WakeHabit(null);
        WakeNap phone = new WakeNap(0);
        long[] asleep = new long[2], awake = new long[2];
        int[] calls = new int[2], napped = new int[2]; // by day, by night
        for (int s = 0; s < all.length; s++) {
            long now = s * 1000L;
            int hour = s / 3600 % WakeHabit.SLOTS;
            if (habit.at(hour) && s % 7 == 0) habit = new WakeHabit(habit.save());
            habit.at(hour);
            boolean inUse = (all[s] & 1) != 0, night = (all[s] & 8) != 0, later = s >= 7 * DAY;
            if (inUse) habit.saw(WakeHabit.TOUCHED);
            boolean naps = phone.naps(now, !inUse, habit.need(), night);
            if (later) (night ? asleep : awake)[naps ? 1 : 0]++;
            if ((all[s] & 2) != 0) {
                if (later) calls[night ? 1 : 0]++;
                if (later && naps) napped[night ? 1 : 0]++;
                if (naps) phone.sound(now); // the first call is mostly missed, the second one is heard
                else phone.stir(now);
                habit.saw(WakeHabit.CALLED);
            }
            if ((all[s] & 4) != 0) phone.sound(now);
        }
        double nights = 100.0 * asleep[1] / (asleep[0] + asleep[1]), days = 100.0 * awake[1] / (awake[0] + awake[1]);
        System.out.printf(java.util.Locale.ROOT, "WakeNapTest: naps %.1f %% of the nights and %.1f %% of the days; calls in a nap: %d of %d by day, %d of %d by night%n",
                nights, days, napped[0], calls[0], napped[1], calls[1]);
        check(nights >= 70, "most of the night it naps: " + nights);
        check(days <= 15, "and little of the day: " + days);
        System.out.println("WakeNapTest: " + assertions + " assertions");
    }
}

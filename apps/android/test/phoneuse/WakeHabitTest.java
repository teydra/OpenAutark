// Owns: host checks of the memory of hours behind "Hey Autark" (WakeHabit): what a week teaches, what an hour that was not seen whole
// does not, that a new hour looks at the days before, and that it comes back from its saved line.
// Never: when the phone naps (WakeNapTest).
package com.teydralab.autark.android.phoneuse;

public final class WakeHabitTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static boolean near(float one, float other) { return Math.abs(one - other) < 0.006f; }

    /** One hour from its beginning; `what`: 0 for nobody. */
    private static boolean hour(WakeHabit habit, int day, int hour, float what) {
        boolean saves = habit.at(WakeHabit.slot(day, hour));
        if (what > 0) habit.saw(what);
        return saves;
    }

    public static void main(String[] args) {
        WakeHabit habit = new WakeHabit(null);
        check(habit.need() == WakeHabit.UNKNOWN, "before the first look nothing is known");
        hour(habit, 0, 1, 0);
        check(habit.need() == WakeHabit.UNKNOWN, "nor in the first hour");
        check(!hour(habit, 0, 2, 0), "the first hour was not seen from its beginning: that nobody came teaches nothing");
        check(hour(habit, 0, 3, 0), "the second was");
        check(!habit.at(WakeHabit.slot(0, 3)), "the same hour again is no news");

        // the next night: the hour knows the same one of the day before
        habit.at(WakeHabit.slot(1, 2));
        check(habit.need() == 0, "Tuesday 2:00 looks at Monday 2:00");
        habit.at(WakeHabit.slot(1, 1));
        check(habit.need() == WakeHabit.UNKNOWN, "Tuesday 1:00 has nothing to look at");
        habit.at(WakeHabit.slot(1, 2));
        habit.saw(WakeHabit.CALLED);
        habit.saw(WakeHabit.TOUCHED);
        check(habit.need() == 1, "somebody calls: the rest of the hour stays awake");
        check(habit.at(WakeHabit.slot(1, 9)), "and it is learned although the hour was not seen to its end");
        habit.at(WakeHabit.slot(2, 2));
        check(habit.need() == 1, "Wednesday 2:00 looks at the newest day, and a call counts more than a touch");
        habit.at(WakeHabit.slot(0, 2));
        check(habit.need() == 0, "Monday 2:00 has its own number");

        // a call weighs for some weeks, then it is forgotten
        WakeHabit calls = new WakeHabit(null);
        hour(calls, 3, 2, WakeHabit.CALLED);
        float[] weeks = new float[6];
        for (int week = 0; week < weeks.length; week++) {
            hour(calls, 3, 1, 0);
            hour(calls, 3, 2, 0);
            weeks[week] = calls.need();
            hour(calls, 3, 3, 0);
        }
        check(near(weeks[0], 1) && near(weeks[1], 0.7f) && near(weeks[2], 0.49f) && near(weeks[5], 0.168f), "1, 0.7, 0.49 … " + weeks[5]);
        check(weeks[3] >= WakeNap.OFTEN && weeks[4] < WakeNap.OFTEN && weeks[5] <= WakeNap.RARE, "four weeks awake, five until it is rare again");

        // the phone is only used in an hour, in three weeks of four: from the first one on it is an hour of the phone, in the fourth too
        WakeHabit used = new WakeHabit(null);
        used.at(WakeHabit.slot(3, 21));
        for (int week = 0; week < 12; week++) {
            used.at(WakeHabit.slot(3, 22));
            check(week == 0 || used.need() >= WakeNap.OFTEN, "used in week " + week + ": " + used.need());
            if (week % 4 != 3) used.saw(WakeHabit.TOUCHED);
            used.at(WakeHabit.slot(3, 23));
            used.at(WakeHabit.slot(3, 21));
        }

        // an hour long known as empty: a touch hardly changes it, a call does at once
        WakeHabit empty = new WakeHabit(null);
        for (int week = 0; week < 4; week++) for (int hour = 1; hour < 4; hour++) hour(empty, 5, hour, week == 3 && hour == 2 ? WakeHabit.TOUCHED : 0);
        empty.at(WakeHabit.slot(5, 2));
        check(near(empty.need(), 0.15f) && empty.need() <= WakeNap.RARE, "used once: " + empty.need());
        empty.saw(WakeHabit.CALLED);
        empty.at(WakeHabit.slot(5, 3));
        empty.at(WakeHabit.slot(5, 2));
        check(empty.need() == 1, "called once: " + empty.need());

        // the last hour of the week runs into the first
        WakeHabit turn = new WakeHabit(null);
        hour(turn, 6, 22, 0);
        hour(turn, 6, 23, 0);
        check(hour(turn, 0, 0, 0), "Sunday 23:00 ends with Monday 0:00");

        // switched off for a while: nobody looked, so no hour is learned as empty, but what was seen before counts
        WakeHabit off = new WakeHabit(null);
        hour(off, 2, 1, 0);
        hour(off, 2, 2, 0);
        check(!off.at(-1) && !off.at(-1) && off.need() == WakeHabit.UNKNOWN, "in the middle of an hour nobody was seen in");
        check(!hour(off, 2, 4, 0) && !off.save().contains("0"), "nor is the hour it is switched on again");
        off.saw(WakeHabit.TOUCHED);
        check(off.at(-1) && off.save().contains("50"), "somebody was there before it was switched off");

        // saved and back; anything else begins anew
        WakeHabit back = new WakeHabit(calls.save());
        back.at(WakeHabit.slot(3, 2));
        check(near(back.need(), 0.12f), "it comes back: " + back.need());
        check(back.save().equals(calls.save()) && calls.save().split(",").length == WakeHabit.SLOTS, "as it was");
        for (String broken : new String[] { "", "1,2,3", calls.save().replaceFirst("-1", "x"), calls.save() + ",0" }) {
            WakeHabit anew = new WakeHabit(broken);
            anew.at(WakeHabit.slot(3, 2));
            check(anew.need() == WakeHabit.UNKNOWN, "a broken line begins anew");
        }
        System.out.println("WakeHabitTest: " + assertions + " assertions");
    }
}

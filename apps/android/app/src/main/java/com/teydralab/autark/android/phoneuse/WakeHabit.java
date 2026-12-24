// Owns: at which hours of the week "Hey Autark" is needed (owner, 24.12.2026: a very simple memory of weekdays and hours, so that the
// phone saves power where nobody calls it). One number for each of the 168 hours: 1 somebody called, TOUCHED the phone was only used,
// 0 nobody was there. A call counts at once, everything else NEW of it each week, so one odd night changes little and a new habit is
// learned in a few weeks. An hour not seen yet takes the number of the same hour on the days before: after its first night the phone
// knows something about the second. The numbers stay on this phone. WakeNap decides what follows from them. Pure (WakeHabitTest).
// Never: the clock, storage (its owner saves what save() says), or anything that was said.
package com.teydralab.autark.android.phoneuse;

import java.util.Arrays;

final class WakeHabit {
    static final int HOURS = 24, SLOTS = 7 * HOURS;
    static final float UNKNOWN = -1, TOUCHED = 0.5f, CALLED = 1;
    /** So much the newest week counts. */
    static final float NEW = 0.3f;

    private final float[] need = new float[SLOTS];
    /** The hour that runs now (-1: none yet), the most that was seen in it, and whether it is seen from its beginning. */
    private int slot = -1;
    private float seen;
    private boolean whole;

    /** `saved`: what save() said; null or anything else begins anew. */
    WakeHabit(String saved) {
        Arrays.fill(need, UNKNOWN);
        String[] parts = saved == null ? new String[0] : saved.split(",", -1);
        if (parts.length != SLOTS) return;
        try {
            for (int i = 0; i < SLOTS; i++) {
                int percent = Integer.parseInt(parts[i]);
                need[i] = percent < 0 ? UNKNOWN : Math.min(percent, 100) / 100f;
            }
        } catch (NumberFormatException broken) {
            Arrays.fill(need, UNKNOWN);
        }
    }

    /** All numbers in percent, -1 for an hour never seen. */
    String save() {
        StringBuilder all = new StringBuilder();
        for (float one : need) all.append(all.length() == 0 ? "" : ",").append(one < 0 ? -1 : Math.round(one * 100));
        return all.toString();
    }

    /** `day` 0 to 6, `hour` 0 to 23; at(-1): from here on nobody looks. */
    static int slot(int day, int hour) { return day * HOURS + hour; }

    /** Each look says which hour it is, before saw(). True: the one before is over and learned, so the numbers are to be saved. An hour that
     *  was not seen from its beginning to its end teaches only what was seen in it, never that nobody was there. */
    boolean at(int now) {
        if (now == slot) return false;
        boolean next = slot >= 0 && now == (slot + 1) % SLOTS, learned = slot >= 0 && (seen > 0 || whole && next);
        if (learned) need[slot] = need[slot] < 0 || seen >= CALLED ? seen : need[slot] + NEW * (seen - need[slot]);
        slot = now;
        seen = 0;
        whole = next;
        return learned;
    }

    /** TOUCHED or CALLED, in the hour that runs now. */
    void saw(float what) { seen = Math.max(seen, what); }

    /** How much it is needed in the hour that runs now: a call in it settles that, else its own number, else that of the same hour on the
     *  newest day before; UNKNOWN. */
    float need() {
        if (slot < 0) return UNKNOWN;
        if (seen >= CALLED) return CALLED;
        for (int back = 0; back < SLOTS; back += HOURS) {
            float one = need[(slot + SLOTS - back) % SLOTS];
            if (one >= 0) return one;
        }
        return UNKNOWN;
    }
}

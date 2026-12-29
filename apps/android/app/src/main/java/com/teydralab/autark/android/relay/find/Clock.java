// Owns: the time finding goes by (29.12.2026). Topics change every hour and a message two minutes off is dropped, so a phone with a
// wrong clock would find nobody. Three relays are asked for the Date of an HTTPS answer; where two agree and the phone is more than
// 30 s off, their time counts here, going on by the time since the start, so that a clock set right later does no harm. Once a look
// has found a time, moving it takes the majority of five, and a time that is not the phone's own is looked at again every hour: a few
// relays that lie can neither move it at will nor for long.
// Never: changes the phone's clock.
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Function;

public final class Clock {
    private static final long AGREE_MS = 60_000, OFF_MS = 30_000, AGAIN_MS = 10 * 60_000, RETRY_MS = 60_000, HOUR_MS = 60 * 60_000;
    /** A look is over after this long, whoever has not answered. */
    private static final long LOOK_MS = 15_000;
    private static final int FIRST = 3, LATER = 5;

    private final Due due;
    private final List<String> hosts;
    private final Function<String, Long> date;
    /** wall - elapsed as of the last look, and what counts instead of the wall clock: true time - elapsed, or null. */
    private long wallAhead;
    private Long ahead;
    private long checkedAt = Long.MIN_VALUE / 2;
    /** The look that runs, or null, and whether an earlier one found a time. */
    private Look look;
    private boolean known;
    private Due.Timer again;
    /** Until the first time is found: after 1, 2, 4, 8 and then every 10 minutes. */
    private long retry = RETRY_MS;
    /** Told when the time counts differently from now on (Due's thread). */
    Runnable moved = () -> {};

    private final class Look {
        final List<Long> said = new ArrayList<>();
        final int asked, need;
        int left;

        Look(int asked) {
            this.asked = left = asked;
            need = known ? Math.max(2, asked / 2 + 1) : 2;
        }

        void heard(Long at) {
            left--;
            if (at != null) said.add(at);
            if (look != this) return;
            Long real = agreed();
            if (real != null) found(real);
            else if (left == 0) over();
        }

        /** The latest of `need` that agree: all of them are late by their way here, never early. */
        private Long agreed() {
            for (long from : said) {
                int count = 0;
                long latest = from;
                for (long at : said) if (at >= from && at - from <= AGREE_MS) { count++; latest = Math.max(latest, at); }
                if (count >= need) return latest;
            }
            return null;
        }

        /** Too few answers, or no two alike: no network yet, most likely. */
        void over() {
            if (look != this) return;
            look = null;
            checkedAt = due.time.elapsed() - AGAIN_MS + RETRY_MS;
            if (known && ahead == null) return;
            due.off(again);
            again = due.after(known ? AGAIN_MS : retry, Clock.this::check);
            retry = Math.min(2 * retry, AGAIN_MS);
        }
    }

    /** `date`: the Date of an HTTPS answer of this host in milliseconds since 1970, or null; it may block. */
    public Clock(Due due, List<String> hosts, Function<String, Long> date) {
        this.due = due;
        this.hosts = hosts;
        this.date = date;
        wallAhead = due.time.wall() - due.time.elapsed();
    }

    public long wall() { return seconds() * 1000; }

    long seconds() {
        long wall = due.time.wall(), elapsed = due.time.elapsed();
        if (Math.abs(wall - elapsed - wallAhead) > OFF_MS) { // somebody set the phone's clock
            wallAhead = wall - elapsed;
            checkedAt = Long.MIN_VALUE / 2;
            due.post(this::check);
            if (ahead == null) due.post(() -> moved.run()); // it counted, so the time here jumped with it
        }
        return Math.floorDiv(ahead == null ? wall : elapsed + ahead, 1000L);
    }

    /** At the start, and when a date was refused; more often than every ten minutes it asks nobody. */
    void check() {
        long now = due.time.elapsed();
        if (look != null || hosts.isEmpty() || now - checkedAt < AGAIN_MS) return;
        checkedAt = now;
        List<String> some = new ArrayList<>(hosts);
        Collections.shuffle(some);
        Look mine = look = new Look(Math.min(known ? LATER : FIRST, some.size()));
        due.after(LOOK_MS, mine::over);
        for (String host : some.subList(0, mine.asked)) {
            boolean runs = due.io(() -> {
                Long at = null;
                try { at = date.apply(host); } catch (RuntimeException none) { /* the others say it */ }
                Long found = at == null ? null : at - due.time.elapsed();
                due.post(() -> mine.heard(found));
            });
            if (!runs) due.post(() -> mine.heard(null));
        }
    }

    private void found(long real) {
        look = null;
        known = true;
        long before = ahead == null ? wallAhead : ahead;
        ahead = Math.abs(real - (due.time.wall() - due.time.elapsed())) > OFF_MS ? real : null;
        due.off(again);
        again = ahead == null ? null : due.after(HOUR_MS, this::check);
        if (Math.abs((ahead == null ? wallAhead : ahead) - before) > OFF_MS) moved.run();
    }
}

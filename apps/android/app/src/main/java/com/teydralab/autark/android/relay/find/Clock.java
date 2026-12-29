// Owns: the time finding goes by (29.12.2026). Topics change every hour and a message two minutes off is dropped, so a phone with a
// wrong clock would find nobody. Three relays are asked for the Date of an HTTPS answer; where two agree and the phone is more than
// 30 s off, their time counts here, going on by the time since the start, so that a clock set right later does no harm.
// Never: changes the phone's clock.
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Function;

public final class Clock {
    private static final long AGREE_MS = 60_000, OFF_MS = 30_000, AGAIN_MS = 10 * 60_000, RETRY_MS = 60_000;
    private static final int ASKED = 3;

    private final Due due;
    private final List<String> hosts;
    private final Function<String, Long> date;
    /** wall - elapsed as of the last look, and what counts instead of the wall clock: true time - elapsed, or null. */
    private long wallAhead;
    private Long ahead;
    private long checkedAt = Long.MIN_VALUE / 2;
    private boolean checking;

    /** `date`: the Date of an HTTPS answer of this host in milliseconds since 1970, or null; it may block. */
    public Clock(Due due, List<String> hosts, Function<String, Long> date) {
        this.due = due;
        this.hosts = hosts;
        this.date = date;
        wallAhead = due.time.wall() - due.time.elapsed();
    }

    long seconds() {
        long wall = due.time.wall(), elapsed = due.time.elapsed();
        if (Math.abs(wall - elapsed - wallAhead) > OFF_MS) { // somebody set the phone's clock
            wallAhead = wall - elapsed;
            checkedAt = Long.MIN_VALUE / 2;
            due.post(this::check);
        }
        return Math.floorDiv(ahead == null ? wall : elapsed + ahead, 1000L);
    }

    /** At the start, and when a date was refused; more often than every ten minutes it asks nobody. */
    void check() {
        long now = due.time.elapsed();
        if (checking || now - checkedAt < AGAIN_MS) return;
        checking = true;
        checkedAt = now;
        List<String> some = new ArrayList<>(hosts);
        Collections.shuffle(some);
        List<Long> said = new ArrayList<>();
        int[] left = {Math.min(ASKED, some.size())};
        if (left[0] == 0) checking = false;
        for (String host : some.subList(0, left[0])) {
            Runnable ask = () -> {
                Long at = null;
                try { at = date.apply(host); } catch (RuntimeException none) { /* the others say it */ }
                Long found = at == null ? null : at - due.time.elapsed();
                due.post(() -> {
                    if (found != null) said.add(found);
                    if (--left[0] == 0) said(said);
                });
            };
            if (!due.io(ask)) due.post(() -> { if (--left[0] == 0) said(said); });
        }
    }

    private void said(List<Long> said) {
        checking = false;
        for (int i = 0; i < said.size(); i++) for (int j = i + 1; j < said.size(); j++) {
            if (Math.abs(said.get(i) - said.get(j)) > AGREE_MS) continue;
            long real = Math.max(said.get(i), said.get(j)); // both are late by their way here, never early
            ahead = Math.abs(real - (due.time.wall() - due.time.elapsed())) > OFF_MS ? real : null;
            return;
        }
        // Too few answers: no network yet, most likely.
        checkedAt = due.time.elapsed() - AGAIN_MS + RETRY_MS;
    }
}

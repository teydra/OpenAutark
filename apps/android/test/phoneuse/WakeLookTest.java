// Owns: host checks of when "Hey Autark" is looked after (WakeLook with WakePace, as TodoButton.followWake uses them), on a counted
// clock with made-up events: a still dark phone is hardly ever looked at, an event looks at once, what is due has its exact time,
// and nothing leaves the phone without a next look – an event that never comes, two at once, one while it is switched off, a
// clock that jumped over a deep sleep. Never: Android's events themselves (WakeWordTest has the wiring, an emulator the rest).
package com.teydralab.autark.android.phoneuse;

import java.util.Random;

public final class WakeLookTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** A phone as followWake sees it: `now` runs always, a set look only while the processor is awake. */
    private static final class Phone {
        final WakeLook look = new WakeLook();
        final WakePace pace = new WakePace();
        long now = 1_000_000, at = WakeLook.NONE, alarm = WakePace.NONE;
        int looks, late, rung;
        boolean on = true, lit, busy, reached = true, listens, awake;
        /** The PC is there, whether or not the phone knows: a try finds it. */
        boolean there = true;
        /** It listens also without a PC, and its open microphone then keeps the processor on (Android's audio server). */
        boolean alone;
        /** So many openings of the microphone still fail. */
        int fails;
        /** What the last look saw: another state now is news. */
        private String seen = "";

        void event() { look(); }

        private void look() {
            looks++;
            boolean allowed = reached || alone, had = listens;
            boolean may = pace.may(now, on, allowed, false);
            listens = on && allowed && !busy && may;
            if (listens && !had && fails > 0) { fails--; pace.lost(now); listens = false; }
            String state = on + " " + reached + " " + busy + " " + listens;
            boolean news = !state.equals(seen);
            if (news && look.rare()) late++;
            seen = state;
            boolean gap = busy || !listens && pace.soon(now);
            awake = pace.holds(now, reached, gap) && on && !lit;
            alarm = pace.rings(now, on && !lit && !(alone && listens));
            long next = look.next(now, on, lit || busy || news, pace.due(now));
            check(on ? next > 0 && next <= WakeLook.SAFE_MS : next == WakeLook.NONE, "switched on there is always a next look, off there is none: " + next);
            at = next == WakeLook.NONE ? WakeLook.NONE : now + next;
        }

        /** The clock runs `ms` on with the processor awake. */
        void runs(long ms) {
            long end = now + ms;
            while (at != WakeLook.NONE && at <= end) {
                now = at;
                look.byTime();
                look();
            }
            now = end;
        }

        /** The PC went and is not back: the locked phone sleeps whenever nothing keeps it awake. Only the alarm wakes it, `late` after its time,
         *  and the try needs `takes` ms. */
        void lies(long ms, long late, long takes) {
            long end = now + ms;
            while (now < end) {
                if (awake) {
                    long step = Math.min(at - now, end - now);
                    runs(step);
                    continue;
                }
                long wakes = alarm == WakePace.NONE ? end : Math.min(end, alarm + late);
                sleeps(wakes - now);
                if (now >= end) return;
                rung++;
                pace.rang(now); // TodoButton.wakeTry
                look();
                runs(Math.min(takes, end - now));
                if (awake && there && !reached) { reached = true; event(); }
            }
        }

        /** The processor sleeps `ms`: the clock goes on, a set look waits. */
        void sleeps(long ms) {
            now += ms;
            if (at != WakeLook.NONE) at += ms;
        }

        Phone still() {
            event();
            runs(60_000);
            looks = 0;
            return this;
        }
    }

    public static void main(String[] args) {
        night();
        inUse();
        neverTold();
        twoAtOnce();
        switchedOff();
        sleepsDeep();
        awayForLong();
        saidWithoutPc();
        lostWithoutPc();
        due();
        silent();
        always();
        System.out.println("WakeLookTest: " + assertions + " assertions passed");
    }

    private static void night() {
        Phone phone = new Phone().still();
        phone.runs(8 * 60 * 60_000L);
        check(phone.looks <= 8 * 12, "a still night of 8 hours: at most 12 looks an hour, not " + phone.looks / 8);
        check(phone.listens && phone.late == 0, "and it listened all along");
    }

    private static void inUse() {
        Phone phone = new Phone().still();
        phone.lit = true;
        phone.event();
        phone.looks = 0;
        phone.runs(60_000);
        check(phone.looks == 30, "in use: every 2 s, as ever");
        phone.lit = false;
        phone.busy = true;
        phone.event();
        phone.looks = 0;
        phone.runs(60_000);
        check(phone.looks == 30, "a turn on the dark phone: every 2 s until it is over");
        phone.busy = false; // nobody tells of it
        phone.runs(WakeLook.CHECK_MS);
        check(phone.listens, "and it listens again right after it");
        phone.runs(60_000);
        phone.looks = 0;
        phone.runs(60 * 60_000);
        check(phone.looks <= 12, "then it is still again");
    }

    private static void neverTold() {
        Phone phone = new Phone().still();
        phone.reached = false; // the PC went, and the event got lost
        phone.runs(WakeLook.SAFE_MS);
        check(!phone.listens && phone.late == 1, "an event that never came: found by the rare look, and known as such");
        phone.runs(60_000);
        phone.reached = true; // and so did the one of its return: the look that ends the short drop comes first and finds it
        phone.runs(WakeLook.SAFE_MS);
        check(phone.listens, "the phone is never deaf for longer than the rare look takes");
        check(phone.late == 1, "the look that ends the short drop has its exact time, so it was no rare one");
        phone.runs(60_000);
        phone.reached = false;
        phone.event();
        check(!phone.listens && phone.late == 1, "one that comes is no late find");
        phone.runs(WakePace.AWAY_MS + 60_000); // away for long: nothing is due any more
        phone.reached = true;
        phone.runs(WakeLook.SAFE_MS);
        check(phone.listens && phone.late == 2, "its return after a long time, told by nobody: the rare look has it");

        // the words were heard on the still phone: the look set for that is no rare one, whatever it finds
        Phone heard = new Phone().still();
        heard.look.stir();
        heard.at = heard.now + WakeLook.CHECK_MS;
        heard.busy = true;
        heard.runs(WakeLook.CHECK_MS);
        check(!heard.listens && heard.late == 0, "a hit is told of: its look must not say that nobody did");

        // what an event announces may come a moment behind it: the looks after it find that
        Phone lags = new Phone().still();
        lags.event();
        lags.runs(WakeLook.CHECK_MS * WakeLook.SETTLE - 1);
        lags.reached = false;
        lags.runs(1);
        check(!lags.listens, "a state that follows its event within 10 s is seen");
    }

    private static void twoAtOnce() {
        Phone phone = new Phone().still();
        phone.event();
        phone.event();
        phone.looks = 0;
        phone.runs(60_000);
        check(phone.looks == WakeLook.SETTLE, "two events at once: one row of looks, not two – " + phone.looks);
        phone.event();
        phone.runs(3 * WakeLook.CHECK_MS);
        phone.event();
        phone.looks = 0;
        phone.runs(60_000);
        check(phone.looks == WakeLook.SETTLE, "the second one starts the row anew");
    }

    private static void switchedOff() {
        Phone phone = new Phone().still();
        phone.on = false;
        phone.event();
        phone.looks = 0;
        check(phone.at == WakeLook.NONE && !phone.listens, "off: no look at all");
        phone.event(); // the stopped listener's last word, or a screen
        phone.runs(24 * 60 * 60_000L);
        check(phone.looks == 1 && phone.at == WakeLook.NONE, "an event while it is off starts nothing");
        phone.on = true;
        phone.event();
        check(phone.listens && phone.at == phone.now + WakeLook.CHECK_MS, "on again: it listens and is looked after");

        WakeLook look = new WakeLook();
        for (int i = 0; i < 9; i++) { look.byTime(); look.next(0, true, false, Long.MAX_VALUE); }
        look.stir(); // a listener was stopped between two looks
        look.byTime();
        check(look.next(0, true, false, Long.MAX_VALUE) == WakeLook.CHECK_MS, "whoever stops the listener gets the looks back");
    }

    /** Review of 23.12.2026: the PC is away for longer than the phone stays awake for it, comes back, and nothing tells the sleeping phone. */
    private static void awayForLong() {
        Phone phone = new Phone().still();
        phone.reached = phone.there = false;
        phone.event();
        phone.lies(8 * 60 * 60_000L, 0, 10_000);
        check(!phone.reached && phone.rung >= 40 && phone.rung <= 8 * 6, "a night without the PC: a try every 10 minutes, not " + phone.rung);
        phone.there = true; // told by nobody
        long back = phone.now;
        phone.lies(WakePace.ASK_MS + WakePace.TRY_MS, 0, 10_000);
        check(phone.listens, "the PC is back: the phone finds it by itself and listens");
        check(phone.alarm == WakePace.NONE, "and no alarm stays");

        phone.reached = phone.there = false;
        phone.event();
        phone.lies(60 * 60_000, 7 * 60_000, 25_000); // Android rings late, the connection is slow
        phone.there = true;
        phone.lies(WakePace.ASK_MS + 8 * 60_000, 7 * 60_000, 25_000);
        check(phone.listens && phone.now > back, "also with a late alarm and a slow connection");

        phone.reached = phone.there = false;
        phone.event();
        phone.on = false;
        phone.event();
        check(phone.alarm == WakePace.NONE, "switched off meanwhile: it wakes for nothing");
    }

    /** Review of 24.12.2026: a sentence said to the dark phone whose PC is away for long. When its take ends no event comes, and only a phone that
     *  is still awake looks again and opens the listener. */
    private static void saidWithoutPc() {
        Phone p = new Phone();
        p.event();
        p.there = p.reached = false;
        p.event();
        p.runs(2 * WakePace.AWAY_MS);
        check(!p.awake, "nothing goes on: only the open microphone keeps it on");
        p.busy = true;
        p.event();
        check(p.awake, "the take runs: the processor is held, whatever its microphone does");
        p.runs(60_000);
        check(p.awake, "from look to look");
        p.busy = false; // its microphone closed
        int before = p.looks;
        p.runs(WakeLook.CHECK_MS);
        check(p.looks > before, "the next look comes: it listens again");
        check(!p.awake, "and lets go of the processor");
    }

    /** Review of 24.12.2026: the microphone cannot be had while the dark phone listens without its PC. The next try is 15 s away on a clock that
     *  stops with the processor: asleep, the phone was deaf until the alarm 10 minutes later. */
    private static void lostWithoutPc() {
        Phone p = new Phone();
        p.alone = true;
        p.event();
        p.there = p.reached = false;
        p.event();
        p.runs(2 * WakePace.AWAY_MS);
        check(p.listens && !p.awake && p.alarm == WakePace.NONE, "it listens without its PC, and only the open microphone keeps it on");

        lose(p, 0);
        check(!p.listens && p.awake, "the microphone went: awake for the next try");
        p.lies(WakePace.AGAIN_MS, 0, 0);
        check(p.listens && p.rung == 0, "which comes after 15 s, not with the alarm");
        check(!p.awake, "and lets go of the processor");

        p.runs(2 * WakePace.STEADY_MS);
        p.pace.free();
        lose(p, 1);
        p.lies(WakePace.AGAIN_MS + 60_000, 0, 0);
        check(p.listens && p.rung == 0, "one more that fails: the one after it comes too");

        p.pace.free();
        lose(p, 2);
        p.lies(WakePace.AGAIN_MS + 60_000, 0, 0);
        check(!p.listens && !p.awake && p.alarm > p.now, "three in a row: it sleeps, and the alarm is the way back");
        p.lies(WakePace.ASK_MS, 0, 0);
        check(p.listens && p.rung == 1, "with the alarm it tries again");
    }

    /** An open microphone is gone, and so many of the next openings fail too. */
    private static void lose(Phone p, int more) {
        p.fails = more;
        p.pace.lost(p.now);
        p.event();
    }

    private static void sleepsDeep() {
        Phone phone = new Phone().still();
        phone.reached = false;
        phone.event();
        phone.runs(WakePace.AWAY_MS); // the PC stayed away: the processor may sleep now
        check(!phone.pace.awake(phone.now, false), "asleep after the short drop");
        phone.sleeps(7 * 60 * 60_000L);
        phone.reached = true;
        phone.event(); // the PC is back and wakes it
        check(phone.listens && phone.at == phone.now + WakeLook.CHECK_MS, "the clock jumped 7 hours: it listens at once");
        phone.runs(60_000);
        check(phone.at > phone.now && phone.at <= phone.now + WakeLook.SAFE_MS, "and the next look is ahead, not behind");

        Phone lost = new Phone().still();
        lost.pace.lost(lost.now);
        lost.event();
        lost.sleeps(60 * 60_000L);
        lost.runs(WakeLook.CHECK_MS);
        check(lost.listens, "a pause that passed in its sleep is over at the first look");
    }

    private static void due() {
        Phone phone = new Phone().still();
        phone.pace.lost(phone.now);
        long again = phone.now + WakePace.AGAIN_MS;
        phone.event();
        check(!phone.listens, "it lost its microphone");
        phone.runs(WakePace.AGAIN_MS - 1);
        check(!phone.listens && phone.at == again, "the next try has its exact time");
        phone.runs(1);
        check(phone.listens && phone.late == 0, "and comes then");

        Phone third = new Phone().still();
        third.pace.lost(third.now);
        third.pace.lost(third.now);
        third.pace.lost(third.now); // 5 minutes
        third.event();
        third.runs(WakePace.again(2) - 1);
        check(!third.listens, "the longest pause holds");
        third.runs(1);
        check(third.listens, "and ends on time");

        Phone away = new Phone().still();
        long went = away.now;
        away.reached = false;
        away.event();
        away.runs(WakePace.AWAY_MS - 1);
        check(away.at == went + WakePace.AWAY_MS, "the time a PC that went keeps the phone awake ends at a look");
        away.runs(1);
        check(!away.pace.awake(away.now, false), "which lets it sleep");

        WakeLook past = new WakeLook();
        for (int i = 0; i < 9; i++) { past.byTime(); past.next(0, true, false, Long.MAX_VALUE); }
        past.byTime();
        check(past.next(100, true, false, 99) == 1, "what was due a moment ago is looked at now, not never"); // -1 would be NONE
    }

    /** The microphone is switched off in the quick settings, on a phone that lies there dark: the listener stays open, says when it is
     *  mute and when sound is back (WakeEar's turned), and is opened anew when the pace says so. */
    private static void silent() {
        WakeLook look = new WakeLook();
        WakePace pace = new WakePace();
        long now = 0, at = 0, opened = 0, longest = 0, last = 0;
        int opens = 1, looks = 0;
        boolean told = false;
        while (now < 2 * 60 * 60_000L) {
            long mutes = told ? Long.MAX_VALUE : opened + 30_000;
            now = Math.min(at, mutes);
            if (now == mutes) told = true; else look.byTime();
            looks++;
            boolean deaf = told;
            if (deaf && pace.may(now, true, true, false)) { // followWake: closed, and opened in the same look
                look.stir();
                pace.lost(now);
                opens++;
                longest = Math.max(longest, now - last);
                opened = last = now;
                told = false;
            }
            pace.awake(now, true);
            check(!look.rare(), "each look has its reason, none is the rare one");
            at = now + look.next(now, true, !told, pace.due(now)); // just opened: something goes on
        }
        check(longest == 300_000 && now - last <= 300_000, "a silent microphone is opened anew on time, at the latest after 5 minutes: " + longest);
        check(opens <= 30, "and not all the time: " + opens);
        check(looks <= 2 * 12 * 25, "between that the phone is left alone: " + looks);
        look.next(now, true, false, pace.due(now)); // the sound is back, the listener says so
        pace.heard();
        pace.free();
        check(pace.lost(now) == WakePace.AGAIN_MS, "the next loss is a first one");
    }

    /** Whatever comes in whatever order: with the switch on a next look stands (checked in look()), and it ends up listening. */
    private static void always() {
        Random random = new Random(171);
        for (int run = 0; run < 200; run++) {
            Phone phone = new Phone();
            phone.event();
            for (int i = 0; i < 200; i++) {
                switch (random.nextInt(8)) {
                    case 0: phone.on = !phone.on; phone.event(); break; // the switch always tells
                    case 1: phone.lit = !phone.lit; phone.event(); break;
                    case 2: phone.busy = !phone.busy; if (random.nextBoolean()) phone.event(); break;
                    case 3: phone.reached = !phone.reached; if (random.nextBoolean()) phone.event(); break;
                    case 4: phone.pace.lost(phone.now); phone.event(); break;
                    case 5: phone.sleeps(random.nextInt(9_000_000)); break;
                    case 6: phone.event(); phone.event(); break;
                    default: phone.runs(random.nextInt(400_000));
                }
            }
            phone.busy = false;
            phone.reached = true;
            if (!phone.on) { phone.on = true; phone.event(); }
            phone.runs(2 * WakeLook.SAFE_MS);
            check(phone.listens, "run " + run + ": whatever came before, it listens again");
        }
    }
}

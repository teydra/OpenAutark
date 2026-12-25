// Owns: host checks of when the "Hey Autark" listener may open again after it lost its microphone (WakePace): each loss in a
// row waits longer, a hit makes the next loss a first one, and the person's remedies – the switch off and on, a new screen-on,
// Autark coming to the front – let it try at once (second review of PR 837, finding B: up to 5 minutes of words that did
// nothing), and so does the end of what had the microphone.
// Never: the microphone or TodoButton's other reasons to stop it (TodoTest checks it goes through here).
package com.teydralab.autark.android.phoneuse;

public final class WakePaceTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** Loses the microphone three times in a row from `at`; the pause is then the longest one. */
    private static long lostThrice(WakePace pace, long at) {
        long now = at;
        for (int i = 0; i < 3; i++) now += pace.lost(now);
        return now - WakePace.again(2);
    }

    public static void main(String[] args) {
        check(WakePace.again(0) == WakePace.AGAIN_MS && WakePace.again(1) == 60_000 && WakePace.again(2) == 300_000
                && WakePace.again(9) == 300_000, "15 s, 60 s, then every 5 minutes");

        WakePace pace = new WakePace();
        check(pace.may(0, true, true, false), "never lost: it opens");
        check(pace.lost(1_000) == WakePace.AGAIN_MS, "the first loss waits AGAIN_MS");
        check(!pace.may(1_000 + WakePace.AGAIN_MS - 1, true, true, false) && pace.may(1_000 + WakePace.AGAIN_MS, true, true, false), "until it passed");
        check(pace.lost(20_000) == 60_000 && pace.lost(80_000) == 300_000 && pace.lost(380_000) == 300_000, "longer in a row");

        // the bubble on a lit screen outside Autark: the longest pause holds
        WakePace waits = new WakePace();
        long last = lostThrice(waits, 0);
        check(!waits.may(last + 1_000, true, true, false), "outside Autark the 5 minutes hold");

        // Autark comes to the front (where Android 14+ gives the service its microphone back): the pause is over there and after it
        WakePace front = new WakePace();
        long lost = lostThrice(front, 0);
        check(front.may(lost + 1_000, true, true, true), "Autark comes to the front: it tries at once, there too (task 2.1.99)");
        check(front.may(lost + 2_000, true, true, false), "and back from it");
        check(front.lost(lost + 2_000) == WakePace.AGAIN_MS, "and a new loss is a first one again");

        // lost while Autark stays in front: the pause holds there as anywhere, or the green dot would go on and off every look
        WakePace stays = new WakePace();
        stays.may(0, true, true, true);
        stays.lost(1_000);
        check(!stays.may(3_000, true, true, true), "staying in front is no remedy");

        // the call that took the microphone is over
        WakePace freed = new WakePace();
        lost = lostThrice(freed, 0);
        freed.free();
        check(freed.may(lost + 1_000, true, true, false) && freed.lost(lost + 1_000) == WakePace.AGAIN_MS, "what had it is over: it tries at once");

        // the switch off and on
        WakePace flipped = new WakePace();
        lost = lostThrice(flipped, 0);
        flipped.may(lost + 1_000, false, true, false);
        check(flipped.may(lost + 1_500, true, true, false), "the switch off and on: it tries at once");

        // a new screen-on (as before)
        WakePace dark = new WakePace();
        lost = lostThrice(dark, 0);
        dark.may(lost + 1_000, true, false, false);
        check(dark.may(lost + 1_500, true, true, false), "screen off or locked, then on: it tries at once");

        // run 51199462408: silence, opened anew, silence again – once the listener gives sound for a while, the losses before count no more
        WakePace sounds = new WakePace();
        lost = lostThrice(sounds, 0);
        sounds.gives(lost + 1_000, true);
        check(!sounds.may(lost + 1_000, true, true, false), "sound alone opens no second one");
        sounds.gives(lost + 1_000 + WakePace.STEADY_MS, true);
        check(sounds.may(lost + 1_000 + WakePace.STEADY_MS, true, true, false),
                "a minute of it ends the pause: a dictation by hand closes the listener, and after it the phone listens at once");
        check(sounds.lost(lost + 300_000) == WakePace.AGAIN_MS, "and the next loss is a first one");

        // run 51231569748: each new microphone gave an instant of sound, then zeros – the pause grows all the same
        WakePace instant = new WakePace();
        long opened = 0;
        for (int i = 0; i < 4; i++) {
            instant.gives(opened, false);
            instant.gives(opened + 100, true);
            instant.gives(opened + 30_100, false); // WakeEar.MUTE later it is mute
            long next = Math.max(opened + 30_100, i == 0 ? 0 : opened + WakePace.again(i - 1));
            check(instant.may(next, true, true, false) && instant.lost(next) == WakePace.again(i), "an instant of sound is no working microphone: loss " + i);
            opened = next;
        }

        // on a still phone nobody looks between the sound and the loss (WakeLook): the time counts, not the looks
        WakePace still = new WakePace();
        lost = lostThrice(still, 0);
        still.gives(lost, true);
        check(still.lost(lost + WakePace.STEADY_MS) == WakePace.AGAIN_MS, "a minute of sound that nobody looked at counts too");
        still.gives(lost + 100_000, true);
        check(still.lost(lost + 100_000 + WakePace.STEADY_MS - 1) == 60_000, "a moment less does not");
        still.gives(lost + 200_000, true);
        still.gives(lost + 230_000, false);
        still.gives(lost + 240_000, true);
        check(still.lost(lost + 270_000) == 300_000, "two short ones are no long one");

        // a phone in use is looked at every 2 s: the minute counts from the first of them
        WakePace used = new WakePace();
        lost = lostThrice(used, 0);
        for (long at = 0; at <= WakePace.STEADY_MS; at += 2_000) used.gives(lost + at, true);
        used.gives(lost + WakePace.STEADY_MS + 1_000, false);
        check(used.lost(lost + WakePace.STEADY_MS + 30_000) == WakePace.AGAIN_MS, "a minute of sound in many looks is a working microphone");

        // a hit: the microphone works, the next loss is a first one
        WakePace hit = new WakePace();
        hit.lost(0);
        hit.lost(WakePace.AGAIN_MS);
        hit.heard();
        check(hit.lost(200_000) == WakePace.AGAIN_MS, "after a hit the next loss waits AGAIN_MS again");

        // a hit while the pause of the silence before it still runs: its take closes the listener, and the next words need a new one
        WakePace twice = new WakePace();
        lost = lostThrice(twice, 0);
        twice.gives(lost + 1_000, true);
        twice.heard();
        check(twice.may(lost + 5_000, true, true, false), "after a hit it listens again at once, not minutes later");

        // the dark phone and a PC that is away: awake for a short drop, asleep after it, awake again once it is back
        WakePace away = new WakePace();
        check(!away.awake(1_000, false), "a PC that was never there keeps nobody awake");
        check(away.awake(2_000, true) && away.awake(3_000, false) && away.awake(3_000 + WakePace.AWAY_MS - 1, false), "a short drop: awake, the link tries again");
        check(!away.awake(3_000 + WakePace.AWAY_MS, false) && !away.awake(9_000_000, false), "away for longer: the phone sleeps");
        check(away.awake(9_100_000, true), "back: awake");
        // on a still phone the look before it may be minutes old (WakeLook): the drop begins with the look that finds it
        long night = 9_100_000 + 60 * 60_000;
        check(away.awake(night, false) && away.awake(night + WakePace.AWAY_MS - 1, false) && !away.awake(night + WakePace.AWAY_MS, false),
                "the last look was an hour ago: a short drop is still one");

        // review of 24.12.2026: the first sentence without internet ended, no microphone was open, and the phone slept before it listened again
        WakePace gap = new WakePace();
        long gone = 2_000 + WakePace.AWAY_MS;
        check(gap.holds(1_000, true, false) && gap.holds(2_000, false, false) && !gap.holds(gone, false, false), "the PC is away for long: the listener's own microphone keeps the processor on");
        check(gap.holds(gone + 2_000, false, true) && gap.holds(gone + 60_000, false, true), "a take, and the listener opening after it: the processor is held");
        check(!gap.holds(gone + 62_000, false, false), "it listens again: let go");
        check(gap.holds(gone + 70_000, true, true) && gap.holds(gone + 80_000, false, false) && !gap.holds(gone + 80_000 + WakePace.AWAY_MS, false, false),
                "a PC that came and went during a take counts as any other time");

        // review of 24.12.2026: a lost microphone's next try stands on a clock that stops with the processor
        WakePace retry = new WakePace();
        check(!retry.soon(1_000), "nothing lost: nothing to stay awake for");
        long first = 1_000 + retry.lost(1_000);
        check(retry.soon(1_000) && retry.soon(first - 1) && !retry.soon(first), "the first pause: awake until its try");
        long second = first + retry.lost(first);
        check(second == first + 60_000 && retry.soon(first) && retry.soon(second - 1) && !retry.soon(second), "the second one too");
        retry.lost(second);
        check(!retry.soon(second), "from the third on it may sleep");
        retry.may(second + 1, true, false, false);
        check(!retry.soon(second + 1), "the phone is not to listen: no pause runs");
        retry.lost(second + 2);
        check(retry.soon(second + 2), "and the next loss is a first one again");

        // what is due by the clock alone: a still phone is looked at then, and at nothing else
        WakePace due = new WakePace();
        check(due.due(0) == Long.MAX_VALUE, "nothing lost, nobody away: nothing is due");
        due.awake(1_000, true);
        check(due.due(1_000) == Long.MAX_VALUE, "the PC is there: nothing either");
        due.lost(1_000);
        check(due.due(1_000) == 1_000 + WakePace.AGAIN_MS && due.due(1_000 + WakePace.AGAIN_MS) == Long.MAX_VALUE, "the next try, until it came");
        due.awake(2_000, false);
        check(due.due(2_000) == 1_000 + WakePace.AGAIN_MS && due.due(20_000) == 2_000 + WakePace.AWAY_MS, "the PC went too: whichever is first");
        due.awake(2_000 + WakePace.AWAY_MS, false);
        check(due.due(2_000 + WakePace.AWAY_MS) == Long.MAX_VALUE, "it stayed away: nothing more, its return or the alarm tells");

        // the alarm of a phone whose PC stays away (review of 23.12.2026): asleep it would try nothing by itself
        WakePace asks = new WakePace();
        asks.awake(1_000, true);
        check(asks.rings(1_000, true) == WakePace.NONE, "the PC is there: no alarm");
        asks.awake(2_000, false);
        long rings = asks.rings(2_000, true);
        check(rings == 2_000 + WakePace.ASK_MS, "it went: one alarm");
        asks.awake(4_000, false);
        check(asks.rings(4_000, true) == rings && asks.rings(rings + 60_000, true) == rings, "each look leaves it its time, a late one too");
        check(asks.rings(4_000, false) == WakePace.NONE, "the switch off, unlocked, no company or an open microphone, which keeps the processor on: no alarm");
        rings = asks.rings(5_000, true);
        check(rings == 5_000 + WakePace.ASK_MS, "and a new one after that");
        check(!asks.awake(rings, false) && asks.due(rings) == Long.MAX_VALUE, "until it rings the phone sleeps");
        asks.rang(rings);
        check(asks.awake(rings, false) && asks.awake(rings + WakePace.TRY_MS - 1, false), "it rang: awake for one try");
        check(asks.due(rings) == rings + WakePace.TRY_MS, "whose end has its exact time");
        check(asks.rings(rings, true) == rings + WakePace.ASK_MS, "and the next alarm stands");
        check(!asks.awake(rings + WakePace.TRY_MS, false) && asks.due(rings + WakePace.TRY_MS) == Long.MAX_VALUE, "nobody there: asleep again");
        long lostAlarm = rings + WakePace.ASK_MS;
        check(asks.rings(lostAlarm + WakePace.ASK_MS, true) == lostAlarm + 2 * WakePace.ASK_MS, "one that never came is set anew");
        asks.awake(lostAlarm + WakePace.ASK_MS + 1, true);
        check(asks.rings(lostAlarm + WakePace.ASK_MS + 1, true) == WakePace.NONE, "the PC is back: none any more");
        check(WakePace.TRY_MS * 20 <= WakePace.ASK_MS, "a PC away all night costs at most a twentieth of it");
        System.out.println("WakePaceTest: " + assertions + " assertions passed");
    }
}

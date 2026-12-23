// Owns: host checks of the three audio routes of a call (CallAudioRouteRule; calls rebuild P3): which Android output device type is
// 'earpiece', 'speaker' or 'bluetooth', which routes a phone offers (once each, in the page's order) and which one is current when
// Android names a communication device and when it only has the speakerphone and Bluetooth SCO switches. Never: switches a real route.
package com.teydralab.autark.android;

import java.util.List;

public final class CallAudioRouteRuleTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) {
        check("earpiece".equals(CallAudioRouteRule.routeOf(1)) && "speaker".equals(CallAudioRouteRule.routeOf(2)), "built-in earpiece and speaker");
        check("earpiece".equals(CallAudioRouteRule.routeOf(3)) && "earpiece".equals(CallAudioRouteRule.routeOf(4)) && "earpiece".equals(CallAudioRouteRule.routeOf(22)), "wired and USB headsets are the personal route");
        check("bluetooth".equals(CallAudioRouteRule.routeOf(7)) && "bluetooth".equals(CallAudioRouteRule.routeOf(8)) && "bluetooth".equals(CallAudioRouteRule.routeOf(23)) && "bluetooth".equals(CallAudioRouteRule.routeOf(26)), "SCO, A2DP, hearing aid, LE headset");
        check(CallAudioRouteRule.routeOf(9) == null && CallAudioRouteRule.routeOf(0) == null && CallAudioRouteRule.routeOf(-5) == null, "HDMI, unknown: no route");
        check(CallAudioRouteRule.valid("speaker") && CallAudioRouteRule.valid("earpiece") && CallAudioRouteRule.valid("bluetooth") && !CallAudioRouteRule.valid("hdmi") && !CallAudioRouteRule.valid(null) && !CallAudioRouteRule.valid("Speaker"), "only the three words");

        check(CallAudioRouteRule.routes(List.of(2, 1, 7, 2, 3)).equals(List.of("earpiece", "speaker", "bluetooth")), "each route once, in the page's order");
        check(CallAudioRouteRule.routes(List.of(2)).equals(List.of("speaker")) && CallAudioRouteRule.routes(List.of()).isEmpty(), "a tablet: the speaker alone; nothing: nothing (CallAudioRoute adds the speaker)");
        check(CallAudioRouteRule.routes(List.of(9, 15)).isEmpty(), "devices a call does not use are not routes");

        List<String> all = List.of("earpiece", "speaker", "bluetooth");
        check("bluetooth".equals(CallAudioRouteRule.current(7, false, false, all)), "Android 12: the communication device decides");
        check("speaker".equals(CallAudioRouteRule.current(2, false, true, all)), "…even when the old switches say otherwise");
        check("bluetooth".equals(CallAudioRouteRule.current(-1, false, true, all)) && "speaker".equals(CallAudioRouteRule.current(-1, true, false, all)), "before Android 12: SCO, then the speakerphone");
        check("earpiece".equals(CallAudioRouteRule.current(-1, false, false, all)), "nothing set: the earpiece");
        check("speaker".equals(CallAudioRouteRule.current(-1, false, false, List.of("speaker"))) && "earpiece".equals(CallAudioRouteRule.current(-1, false, false, List.of())), "a phone without earpiece is on its speaker");
        check("earpiece".equals(CallAudioRouteRule.current(-1, false, true, List.of("earpiece", "speaker"))), "SCO on but no Bluetooth device offered: not bluetooth");

        // the call volume: Android's low default (voice call 0..5, a phone that never called sits at 2-3) is lifted to the route's floor, never lowered
        check(CallAudioRouteRule.volumeFor("earpiece", 2, 5) == 4 && CallAudioRouteRule.volumeFor("speaker", 2, 5) == 5, "a quiet call stream: earpiece 70%, speaker 90% of the range");
        check(CallAudioRouteRule.volumeFor("speaker", 3, 7) == 7 && CallAudioRouteRule.volumeFor("earpiece", 3, 7) == 5 && CallAudioRouteRule.volumeFor("bluetooth", 1, 7) == 5, "7 steps: 7 on the speaker, 5 on the ear and Bluetooth");
        check(CallAudioRouteRule.volumeFor("earpiece", 5, 5) == 5 && CallAudioRouteRule.volumeFor("earpiece", 4, 5) == 4, "already loud enough: left alone");
        check(CallAudioRouteRule.volumeFor("earpiece", 0, 5) == 4 && CallAudioRouteRule.volumeFor("speaker", 9, 5) == 5, "muted is lifted too; never above the maximum");
        check(CallAudioRouteRule.volumeFor("speaker", 3, 0) == 3, "no range known: unchanged");

        // one call's volume (Vera 09.12.): the level before the call comes back at its end; each route lifts once, so a turn-down stays
        CallAudioRouteRule.CallVolume call = new CallAudioRouteRule.CallVolume(2);
        check(call.before() == 2, "the level before the call is kept for its end");
        check(call.arrive("earpiece", 2, 5) == 4, "first arrival on the earpiece: lifted to its floor");
        check(call.arrive("earpiece", 1, 5) == -1, "back on the earpiece after a turn-down with the volume keys: left alone");
        check(call.arrive("speaker", 1, 5) == 5, "first arrival on the speaker: lifted to its floor");
        check(call.arrive("speaker", 2, 5) == -1 && call.arrive("earpiece", 2, 5) == -1, "switching back and forth: no more lifts");
        check(call.before() == 2, "the level to give back does not follow the lifts");
        CallAudioRouteRule.CallVolume loud = new CallAudioRouteRule.CallVolume(5);
        check(loud.arrive("speaker", 5, 5) == -1 && loud.before() == 5, "already loud: nothing to set, the same level comes back");
        check(new CallAudioRouteRule.CallVolume(3).arrive(null, 3, 5) == -1, "no route known: nothing to set");
        // 6S3: where a call starts when nobody chose – the loudspeaker, unless the person wears something
        check("speaker".equals(CallAudioRouteRule.startRoute(List.of(1, 2))), "earpiece and speaker only: the call starts on the loudspeaker");
        check(CallAudioRouteRule.startRoute(List.of(1, 2, 7)) == null && CallAudioRouteRule.startRoute(List.of(1, 2, 26)) == null, "Bluetooth connected: Android's choice stays");
        check(CallAudioRouteRule.startRoute(List.of(1, 2, 3)) == null && CallAudioRouteRule.startRoute(List.of(2, 4)) == null && CallAudioRouteRule.startRoute(List.of(1, 2, 22)) == null, "a wired or USB headset: stays in the ear");
        check(CallAudioRouteRule.startRoute(List.of(1)) == null && CallAudioRouteRule.startRoute(List.of()) == null, "no speaker listed: nothing to switch");
        // 2.1.152: a running call takes its mode and route back
        check(CallAudioRouteRule.free(0) && CallAudioRouteRule.free(3), "no mode or an internet call's: the call takes it back");
        check(!CallAudioRouteRule.free(1) && !CallAudioRouteRule.free(2) && !CallAudioRouteRule.free(4) && !CallAudioRouteRule.free(5) && !CallAudioRouteRule.free(6), "a phone call, its ring or its screening keeps the sound");
        check(CallAudioRouteRule.lost("speaker", "earpiece", all), "sent to the speaker, now on the earpiece: back to the speaker");
        check(!CallAudioRouteRule.lost("speaker", "speaker", all) && !CallAudioRouteRule.lost(null, "earpiece", all), "still there, or Android's own choice: left alone");
        check(!CallAudioRouteRule.lost("bluetooth", "earpiece", List.of("earpiece", "speaker")), "the headset is gone: nothing to go back to");
        check("normal".equals(CallAudioRouteRule.modeName(0)) && "communication".equals(CallAudioRouteRule.modeName(3)) && "mode-9".equals(CallAudioRouteRule.modeName(9)), "the log's word for a mode");
        check("13 call media".equals(CallAudioRouteRule.playing(List.of(2, 1, 13, 1))) && "".equals(CallAudioRouteRule.playing(List.of())), "what plays, each once");
        System.out.println(assertions + " call audio route assertions passed.");
    }
}

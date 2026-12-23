// Owns: host checks of the three audio routes of a call (CallAudioRouteRule; calls rebuild P3): which Android output device type is
// 'earpiece', 'speaker' or 'bluetooth', which routes a phone offers (once each, in the page's order) and which one is current when
// Android names a communication device and when it only has the speakerphone and Bluetooth SCO switches; where a call's sound belongs
// from its start to its end (Plan), and the media volume of a voice that plays as media (MediaFollow). Never: switches a real route.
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
        check("bluetooth".equals(CallAudioRouteRule.startRoute(List.of(1, 2, 7))) && "bluetooth".equals(CallAudioRouteRule.startRoute(List.of(1, 3, 2, 26))), "a Bluetooth headset is asked for by name, also beside a wired one");
        check("earpiece".equals(CallAudioRouteRule.startRoute(List.of(1, 2, 3))) && "earpiece".equals(CallAudioRouteRule.startRoute(List.of(2, 4))) && "earpiece".equals(CallAudioRouteRule.startRoute(List.of(1, 2, 22))), "a wired or USB headset: in the ear");
        check("speaker".equals(CallAudioRouteRule.startRoute(List.of(1, 2, 8))), "music-only Bluetooth is no headset for a call");
        check(CallAudioRouteRule.startRoute(List.of(1)) == null && CallAudioRouteRule.startRoute(List.of()) == null, "no speaker listed: nothing to switch");
        // 2.1.152: a running call takes its mode and route back
        check(CallAudioRouteRule.free(0) && CallAudioRouteRule.free(3), "no mode or an internet call's: the call takes it back");
        check(!CallAudioRouteRule.free(1) && !CallAudioRouteRule.free(2) && !CallAudioRouteRule.free(4) && !CallAudioRouteRule.free(5) && !CallAudioRouteRule.free(6), "a phone call, its ring or its screening keeps the sound");
        check(CallAudioRouteRule.lost("speaker", "earpiece", all), "sent to the speaker, now on the earpiece: back to the speaker");
        check(!CallAudioRouteRule.lost("speaker", "speaker", all) && !CallAudioRouteRule.lost(null, "earpiece", all), "still there, or Android's own choice: left alone");
        check(!CallAudioRouteRule.lost("bluetooth", "earpiece", List.of("earpiece", "speaker")), "the headset is gone: nothing to go back to");
        check("normal".equals(CallAudioRouteRule.modeName(0)) && "communication".equals(CallAudioRouteRule.modeName(3)) && "mode-9".equals(CallAudioRouteRule.modeName(9)), "the log's word for a mode");
        check("13 call media".equals(CallAudioRouteRule.playing(List.of(2, 1, 13, 1))) && "".equals(CallAudioRouteRule.playing(List.of())), "what plays, each once");
        devices();
        plan();
        media();
        System.out.println(assertions + " call audio route assertions passed.");
    }

    /** Which device a route is, and Telecom's numbers for the routes. */
    private static void devices() {
        check(CallAudioRouteRule.deviceFor("earpiece", List.of(1, 2, 3)) == 2 && CallAudioRouteRule.deviceFor("earpiece", List.of(22, 1)) == 0, "a wired headset before the phone's own earpiece");
        check(CallAudioRouteRule.deviceFor("earpiece", List.of(2, 1)) == 1 && CallAudioRouteRule.deviceFor("speaker", List.of(1, 2)) == 1 && CallAudioRouteRule.deviceFor("bluetooth", List.of(1, 2)) == -1, "the one device of a route, or none");
        check(CallAudioRouteRule.watch("Galaxy Watch6 (1A2B)") && !CallAudioRouteRule.watch("Galaxy Buds2") && !CallAudioRouteRule.watch(null), "a watch by its name");
        check(CallAudioRouteRule.telecomRoutes(1 | 8).equals(List.of("earpiece", "speaker")) && CallAudioRouteRule.telecomRoutes(4 | 8 | 2).equals(List.of("earpiece", "speaker", "bluetooth")), "Telecom's mask, in the page's order");
        check(CallAudioRouteRule.telecomRoutes(8).equals(List.of("speaker")) && CallAudioRouteRule.telecomRoutes(16).isEmpty(), "one route's number; a route the page does not know is none");
        check(CallAudioRouteRule.toTelecom("speaker", 15) == 8 && CallAudioRouteRule.toTelecom("bluetooth", 15) == 2 && CallAudioRouteRule.toTelecom("earpiece", 4 | 8) == 4 && CallAudioRouteRule.toTelecom("earpiece", 1 | 8) == 1, "the page's word as Telecom's number");
    }

    /** Where one call's sound belongs, from its start to its end. */
    private static void plan() {
        List<Integer> phone = List.of(1, 2), wire = List.of(2, 3), air = List.of(1, 2, 7);
        CallAudioRouteRule.Plan plan = new CallAudioRouteRule.Plan();
        check("speaker".equals(plan.begin(phone, 0)), "no headset: the loudspeaker");
        check("speaker".equals(plan.telecom(1, false, 100)), "Telecom puts the new call at the ear: the loudspeaker is asked for");
        check(plan.telecom(8, false, 200) == null, "on the loudspeaker: right");
        check("speaker".equals(plan.telecom(1, false, 300)) && "speaker".equals(plan.telecom(1, false, 400)) && plan.telecom(1, false, 500) == null, "a phone that insists is asked three times, not for ever");
        plan = new CallAudioRouteRule.Plan();
        plan.begin(phone, 0);
        check(plan.telecom(1, false, 5_001) == null, "the ear later, from Android's own call controls: stays");
        plan.choose("earpiece");
        check(plan.devices(phone, 6_000) == null, "no headset came or went: nothing moves");
        check("bluetooth".equals(plan.devices(air, 7_000)) && plan.telecom(2, false, 7_100) == null, "a headset put on in the call is the newer choice");
        check("earpiece".equals(plan.devices(phone, 8_000)) && plan.telecom(1, false, 8_100) == null, "it goes: back to the ear, where the person had it");
        plan.choose("speaker");
        check("earpiece".equals(plan.devices(wire, 9_000)) && plan.telecom(4, false, 9_100) == null, "a wired headset plugged in");
        check("speaker".equals(plan.devices(phone, 9_500)) && "speaker".equals(plan.telecom(1, false, 9_600)), "pulled out: Telecom goes to the ear, the call back to the loudspeaker");

        plan = new CallAudioRouteRule.Plan();
        check("bluetooth".equals(plan.begin(air, 0)) && plan.telecom(2, false, 100) == null && plan.telecom(1, false, 200) == null, "a Bluetooth headset at the start: Telecom's to pick");
        plan.choose("speaker");
        check(plan.devices(air, 1_000) == null && plan.telecom(8, false, 1_100) == null, "the loudspeaker by hand although the headset is there: stays");
        plan.choose("bluetooth");
        check("speaker".equals(plan.devices(phone, 2_000)), "the chosen headset goes: the loudspeaker");

        plan = new CallAudioRouteRule.Plan();
        plan.begin(wire, 0);
        plan.choose("earpiece");
        check("speaker".equals(plan.devices(phone, 1_000)), "'earpiece' with a wired headset in was the headset, not the phone's ear");

        plan = new CallAudioRouteRule.Plan();
        check("speaker".equals(plan.begin(phone, 0)) && "speaker".equals(plan.telecom(2, true, 100)), "Telecom sends the call to a watch: the loudspeaker");
        plan.choose("bluetooth");
        check(plan.telecom(2, true, 200) == null, "the person sent it to the watch: stays");
    }

    /** The media volume of a voice that plays as media. */
    private static void media() {
        check(CallAudioRouteRule.asMedia(List.of(1, 13)) && !CallAudioRouteRule.asMedia(List.of(1, 2)) && !CallAudioRouteRule.asMedia(List.of(2)) && !CallAudioRouteRule.asMedia(List.of()), "media alone: the media volume decides");
        check(CallAudioRouteRule.share(15, 15, 15) == 15 && CallAudioRouteRule.share(5, 5, 15) == 15 && CallAudioRouteRule.share(2, 5, 15) == 6 && CallAudioRouteRule.share(1, 15, 10) == 1 && CallAudioRouteRule.share(0, 5, 15) == 0, "the call volume's share, never mute by rounding");
        CallAudioRouteRule.MediaFollow follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look("speaker", 14, 15, 0, 15, 0) == 14, "media at 0: the voice is as loud as the call volume says");
        check(follow.look("speaker", 14, 15, 14, 15, 100) == -1 && follow.look("speaker", 9, 15, 14, 15, 7_000) == 9, "a volume key moves the call volume: the voice goes along");
        check(follow.look("speaker", 9, 15, 3, 15, 20_000) == -1 && follow.look("speaker", 10, 15, 3, 15, 21_000) == 10, "media moved by hand stays until the next key");
        check(follow.end(10) == 0 && follow.end(4) == -1, "after the call the level before it, unless the person moved it since");
        // Android keeps one media level per output: another output, another level
        follow = new CallAudioRouteRule.MediaFollow();
        follow.look("speaker", 14, 15, 0, 15, 0);
        check(follow.look("bluetooth", 14, 15, 14, 15, 10_000) == -1 && follow.look("bluetooth", 14, 15, 2, 15, 12_000) == 14, "the output moves a moment after the route: its own level is lifted too");
        check(follow.end(14) == 2, "and that output's level comes back");
        follow = new CallAudioRouteRule.MediaFollow();
        follow.look("speaker", 14, 15, 0, 15, 0);
        check(follow.look("earpiece", 7, 15, 14, 15, 10_000) == 7 && follow.end(7) == 0, "the same output for both routes: the level from before the call is kept");
        follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look("speaker", 14, 15, 14, 15, 0) == -1 && follow.end(14) == -1, "already as loud: nothing to set, nothing to give back");
        check(follow.look("speaker", 5, 0, 3, 15, 0) == -1 && new CallAudioRouteRule.MediaFollow().end(3) == -1, "no range known, or never used: left alone");
        follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look("speaker", 14, 15, 0, 15, 0) == 14, "Do Not Disturb refuses the level ...");
        follow.refused();
        check(follow.look("speaker", 14, 15, 0, 15, 9_000) == 14 && follow.end(14) == 0, "... the next look sets it");
    }
}

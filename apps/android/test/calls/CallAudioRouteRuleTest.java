// Owns: host checks of the three audio routes of a call (CallAudioRouteRule; calls rebuild P3): which Android output device type is
// 'earpiece', 'speaker' or 'bluetooth', which routes a phone offers (once each, in the page's order) and which one is current when
// Android names a communication device and when it only has the speakerphone and Bluetooth SCO switches; where a call's sound belongs
// from its start to its end (Plan); the outputs and their volume streams, the media volume of a voice that plays as media (MediaVoice,
// MediaFollow) and the levels the phone gets back (Levels); the call mode over a long call, against Android's rule for it (ModeKeeper), and its route against the web view's (RouteKeeper). Never: switches a real route or sets a real volume.
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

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

        // one call's volume (Vera 09.12.): each output lifts once, so a turn-down stays
        CallAudioRouteRule.CallVolume call = new CallAudioRouteRule.CallVolume();
        check(call.arrive(1, 2, 5) == 4, "first arrival on the earpiece: lifted to its floor");
        check(call.arrive(1, 1, 5) == -1, "back on the earpiece after a turn-down with the volume keys: left alone");
        check(call.arrive(2, 1, 5) == 5, "first arrival on the speaker: lifted to its floor");
        check(call.arrive(2, 2, 5) == -1 && call.arrive(1, 2, 5) == -1, "switching back and forth: no more lifts");
        check(call.arrive(3, 2, 15) == 11 && call.arrive(7, 1, 15) == 11, "a wired headset has a level of its own beside the earpiece, and so has Bluetooth");
        CallAudioRouteRule.CallVolume loud = new CallAudioRouteRule.CallVolume();
        check(loud.arrive(2, 5, 5) == 5 && loud.arrive(2, 1, 5) == -1, "already loud: its own level, and that was the first arrival");
        check(loud.arrive(0, 3, 5) == -1, "no output known: nothing to set");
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
        outputs();
        voice();
        media();
        levels();
        settled();
        mode();
        route();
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
        plan.choose("earpiece");
        check("speaker".equals(plan.telecom(2, true, 200)), "the loudspeaker switched off and Telecom picks the watch: never the watch");
    }

    /** Which output a sound comes out of, and the stream that holds a call's volume there. */
    private static void outputs() {
        check(CallAudioRouteRule.callStream(7) == 6 && CallAudioRouteRule.callStream(2) == 0 && CallAudioRouteRule.callStream(26) == 0 && CallAudioRouteRule.callStream(23) == 0, "only a classic Bluetooth headset's call has a volume of its own");
        check(CallAudioRouteRule.output(List.of(4, 2)) == 2 && CallAudioRouteRule.output(List.of(7)) == 7 && CallAudioRouteRule.output(List.of()) == 0, "of several outputs the loudspeaker is the one Android counts");
        check(CallAudioRouteRule.outputOf("speaker", List.of(1, 2)) == 2 && CallAudioRouteRule.outputOf("earpiece", List.of(1, 2, 3)) == 3 && CallAudioRouteRule.outputOf("earpiece", List.of(2)) == 1, "the route's output, a wired headset before the earpiece");
        check(CallAudioRouteRule.outputOf("bluetooth", List.of(1, 2, 8, 7)) == 7, "a call on Bluetooth is on the headset's call sound, not on its music");
        check(CallAudioRouteRule.idleOutput(false, List.of(1, 2, 8)) == 8 && CallAudioRouteRule.idleOutput(false, List.of(2, 3)) == 3 && CallAudioRouteRule.idleOutput(false, List.of(1, 2)) == 2, "outside a call media goes to a headset, else to the loudspeaker");
        check(CallAudioRouteRule.idleOutput(true, List.of(1, 2, 3)) == 3 && CallAudioRouteRule.idleOutput(true, List.of(1, 2, 23)) == 23 && CallAudioRouteRule.idleOutput(true, List.of(1, 2)) == 1, "... and a call's level is the headset's then, not the earpiece's");
    }

    /** Whether what plays as media is the call's voice. */
    private static void voice() {
        CallAudioRouteRule.MediaVoice early = new CallAudioRouteRule.MediaVoice();
        check(early.in(List.of(13), false, 0) == -1 && early.in(List.of(1), false, 1_000) == 3_000 && early.in(List.of(1), false, 2_500) == 1_500 && early.in(List.of(1), false, 4_000) == 0, "not said to be connected: media counts after three seconds");
        CallAudioRouteRule.MediaVoice said = new CallAudioRouteRule.MediaVoice();
        said.connected(true, 0);
        check(said.in(List.of(1, 13), false, 0) == 300 && said.in(List.of(1, 13), false, 300) == 0, "the page's voice is connected: media is the voice a moment later");
        check(!said.asCall() && said.in(List.of(2, 1), false, 310) == -1 && said.asCall(), "it plays as a call: the media volume is not its own");
        check(said.in(List.of(1), false, 320) == 3_000 && said.in(List.of(1), false, 3_320) == 0, "then media alone may be another app's for a moment");
        CallAudioRouteRule.MediaVoice other = new CallAudioRouteRule.MediaVoice();
        other.connected(true, 0);
        check(other.in(List.of(1), false, 0) == 300 && other.in(List.of(1, 2), false, 200) == -1, "another app's music as the call connects: the voice's own sound comes in time, the music stays as it is");
        said.in(List.of(), false, 4_000);
        check(said.in(List.of(1), false, 5_000) == 3_000, "each time anew");
        // As recorded on Android 17, 23.12.2026: the page's own silent player at 0 ms, connected at 590, the voice as a call's at 640.
        CallAudioRouteRule.MediaVoice page = new CallAudioRouteRule.MediaVoice();
        check(page.in(List.of(1), false, 0) == 3_000, "the page's own player starts before the voice");
        page.connected(true, 590);
        check(page.in(List.of(1), false, 591) == 299 && page.in(List.of(1, 2), false, 640) == -1, "... and does not use up the voice's time to show itself");
        page.connected(true, 2_000);
        check(page.in(List.of(1), false, 2_001) == 3_000, "said again, the voice stays a call's");
        CallAudioRouteRule.MediaVoice only = new CallAudioRouteRule.MediaVoice();
        only.connected(false, 100);
        check(only.in(List.of(1), false, 100) == 0 && only.in(List.of(1), false, 9_000) == 0, "no echo canceller: the voice can only be media, from its first word");
        check(only.in(List.of(1, 2), false, 9_100) == 0 && !only.asCall() && only.in(List.of(2), false, 9_200) == -1 && !only.asCall() && only.in(List.of(1), false, 9_300) == 0, "... so a call's sound beside it is another app's and takes nothing from the voice");
        check(only.in(List.of(), true, 9_400) == 0, "... and at media volume 0 on Android 17 it counts unseen");
        CallAudioRouteRule.MediaVoice late = new CallAudioRouteRule.MediaVoice();
        check(late.in(List.of(2), false, 0) == -1 && late.asCall(), "a call's sound before the voice is connected");
        late.connected(false, 100);
        check(!late.asCall() && late.in(List.of(1, 2), false, 100) == 0, "... was another app's, once it is known that there is no echo canceller");
        CallAudioRouteRule.MediaVoice hidden = new CallAudioRouteRule.MediaVoice();
        check(hidden.in(List.of(), true, 0) == -1, "nothing plays before the voice is connected");
        hidden.connected(true, 100);
        check(hidden.in(List.of(), false, 100) == -1 && hidden.in(List.of(13), true, 100) == 300 && hidden.in(List.of(), true, 400) == 0, "Android 17 hides what plays at volume 0: nothing to be seen counts as media then");
        check(hidden.in(List.of(1), false, 420) == 0 && hidden.in(List.of(), true, 9_000) == 0 && hidden.in(List.of(1), false, 9_100) == 0, "... seen once it is louder, and still the voice after the call volume was at 0");
        check(hidden.in(List.of(2, 1), false, 9_200) == -1 && hidden.in(List.of(), true, 9_300) == -1, "... but not for a voice that was seen as a call's");
    }

    /** The media volume of a voice that plays as media. */
    private static void media() {
        check(CallAudioRouteRule.asMedia(List.of(1, 13)) && !CallAudioRouteRule.asMedia(List.of(1, 2)) && !CallAudioRouteRule.asMedia(List.of(2)) && !CallAudioRouteRule.asMedia(List.of()), "media alone: the media volume decides");
        check(CallAudioRouteRule.share(15, 15, 15) == 15 && CallAudioRouteRule.share(5, 5, 15) == 15 && CallAudioRouteRule.share(2, 5, 15) == 6 && CallAudioRouteRule.share(1, 15, 10) == 1 && CallAudioRouteRule.share(0, 5, 15) == 0, "the call volume's share, never mute by rounding");
        CallAudioRouteRule.MediaFollow follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look(2, 14, 15, 0, 15) == 14, "media at 0: the voice is as loud as the call volume says");
        follow.took(14);
        check(follow.look(2, 14, 15, 14, 15) == -1 && follow.look(2, 9, 15, 14, 15) == 9, "a volume key moves the call volume: the voice goes along");
        check(follow.look(2, 9, 15, 3, 15) == -1 && follow.look(2, 10, 15, 3, 15) == 10, "media moved by hand stays until the next key");
        check(follow.look(1, 10, 15, 2, 15) == 10 && follow.look(2, 10, 15, 12, 15) == 10, "another output has a level of its own");
        follow.took(10);
        check(follow.look(1, 14, 15, 14, 15) == 14 && follow.look(1, 14, 15, 14, 15) == -1, "right already on a new output: set once more, because Android's limit is from the call volume before");
        check(follow.look(1, 9, 15, 9, 15) == 9 && follow.look(1, 9, 15, 9, 15) == -1, "right already after a volume key: set once more too");
        follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look(1, 15, 15, 5, 5) == 5 && follow.look(1, 14, 15, 5, 5) == 4 && follow.look(1, 13, 15, 4, 5) == 4 && follow.look(1, 12, 15, 2, 5) == -1, "a key the coarser media scale does not show: set again, unless the person moved it");
        check(follow.look(2, 5, 0, 3, 15) == -1, "no range known: left alone");
        follow = new CallAudioRouteRule.MediaFollow();
        follow.look(2, 14, 15, 0, 15);
        follow.took(0);
        check(follow.look(2, 14, 15, 0, 15) == 14, "Do Not Disturb refused it: the next look tries again");
        // a wired or LE headset, where Android guards the ear and warns: never asked for more than its safe part
        check(CallAudioRouteRule.MediaFollow.guarded(3) && CallAudioRouteRule.MediaFollow.guarded(26) && !CallAudioRouteRule.MediaFollow.guarded(2) && !CallAudioRouteRule.MediaFollow.guarded(1) && !CallAudioRouteRule.MediaFollow.guarded(7), "where Android guards the media volume");
        follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look(3, 15, 15, 0, 15) == 9, "a wired headset at media 0: heard, at most 60 percent");
        follow.took(7);
        check(follow.look(3, 15, 15, 7, 15) == -1 && follow.look(3, 5, 15, 7, 15) == 2, "a phone that stops earlier: that is the headset's loudest");
        follow = new CallAudioRouteRule.MediaFollow();
        check(follow.look(3, 15, 15, 12, 15) == 12 && follow.look(3, 10, 15, 12, 15) == 8 && follow.look(3, 15, 15, 8, 15) == 12, "the person's own louder music level is the headset's loudest");
        follow = new CallAudioRouteRule.MediaFollow();
        follow.look(3, 15, 15, 0, 15);
        follow.took(0);
        check(follow.look(3, 15, 15, 0, 15) == 9, "a headset level refused whole is tried again");
    }

    /** The call mode over ten minutes of a call whose voice plays as media and whose microphone does not count as a call's. */
    private static void mode() {
        long now = 0, busy = 0, looks = 0, three = 0;
        for (int seed = 0; seed < 60; seed++) {
            now += withoutMode(seed, Integer.MAX_VALUE, true, 200);
            busy += withoutMode(seed, Integer.MAX_VALUE, true, 1_500);
            looks += withoutMode(seed, Integer.MAX_VALUE, false, 200);
            three += withoutMode(seed, 3, false, 200);
        }
        String all = " (ms in 60 calls: now " + now + ", on a busy phone " + busy + ", with looks alone " + looks + ", three times only " + three + ")";
        check(now < 60 * 100 && busy < 60 * 200, "the phone stays in call mode for the whole call" + all);
        check(looks > 60 * 1_000, "... which looks alone do not do: a leave from before comes true at the next change" + all);
        check(three > 60 * 300_000, "... and three times only (until 24.12.2026) lose more than half of such a call" + all);
        CallAudioRouteRule.ModeKeeper keeper = new CallAudioRouteRule.ModeKeeper();
        check(!keeper.gone(3) && !keeper.gone(2) && !keeper.gone(1) && keeper.mends() == 0, "a call, a phone call, a ring: somebody has the mode, nothing is taken");
        check(keeper.gone(0) && keeper.tells(false) && keeper.gone(0) && keeper.gone(0) && keeper.tells(false) && keeper.gone(0) && !keeper.tells(false) && keeper.gone(0) && keeper.mends() == 5, "put back each time, told three times, counted always");
        check(keeper.strayed(true) && keeper.tells(true) && !keeper.tells(false) && keeper.mends() == 6, "a route put back after them is told all the same");
    }

    /**
     * How many ms of the call the phone is out of call mode. Android's side as AudioService has it: setMode makes the app count as playing
     * and recording and looks again 6 s later, then at every sound and recording of the app; a player or a recording that changes is looked
     * at at once, and only a call's own kind counts there; an app that no longer counts loses the mode 6 s later, unless it is set before.
     * The looks of this app come up to `late` ms late and put the mode back `most` times; `soon`: they also come after each change.
     */
    private static long withoutMode(int seed, int most, boolean soon, int late) {
        Random chance = new Random(seed);
        CallAudioRouteRule.ModeKeeper keeper = new CallAudioRouteRule.ModeKeeper();
        List<Long> checks = new ArrayList<>(), leaving = new ArrayList<>();
        boolean plays = true, records = true, inCall = true, voice = false;
        long out = 0, look = 0, event = 200, coming = Long.MAX_VALUE;
        checks.add(6_000L);
        for (long now = 0; now < 600_000; now += 10) {
            final long at = now;
            if (checks.removeIf((due) -> due <= at)) {
                boolean counted = plays || records;
                plays = voice;
                records = true; // the microphone is open all the time
                if (counted != (plays || records)) inCall = plays || records;
            }
            if (leaving.removeIf((due) -> due <= at)) inCall = plays || records;
            if (now >= event) {
                boolean counted = plays || records;
                if (chance.nextInt(3) > 0) { voice = !voice; plays = false; } else records = false;
                if (counted && !plays && !records) leaving.add(now + 6_000);
                event = now + 300 + chance.nextInt(5_000);
                if (soon && coming == Long.MAX_VALUE) coming = now + CallAudioRouteRule.ModeKeeper.SOON_MS + chance.nextInt(late);
            }
            if (now >= look || now >= coming) {
                if (keeper.gone(plays || records ? 3 : 0) && keeper.mends() <= most) {
                    plays = records = inCall = true;
                    leaving.clear();
                    checks.add(now + 6_000);
                }
                if (now >= look) look = now + CallAudioRouteRule.ModeKeeper.LOOK_MS + chance.nextInt(late);
                if (now >= coming) coming = Long.MAX_VALUE;
            }
            if (!inCall) out += 10;
        }
        return out;
    }

    /** The route over a call in which the web view asks for the loudspeaker at each microphone it opens, the mode being in order. */
    private static void route() {
        List<String> all = List.of("earpiece", "speaker", "bluetooth");
        CallAudioRouteRule.RouteKeeper keeper = new CallAudioRouteRule.RouteKeeper();
        String now = "earpiece";
        int back = 0;
        for (int look = 0; look < 200; look++) { // a microphone between any two looks
            keeper.look();
            check(!keeper.strayed("earpiece", now, all, look * 4_000L), "in place: left alone");
            now = "speaker";
            if (keeper.strayed("earpiece", now, all, look * 4_000L + 2_000)) { keeper.sent(false, look * 4_000L + 2_000); now = "earpiece"; back++; }
        }
        check(back == 200, "the voice goes back to the ear after every microphone, not three times only (" + back + " of 200)");
        keeper.look();
        int asks = 0;
        for (int i = 0; i < 50; i++) {
            if (keeper.strayed("earpiece", "speaker", all, 900_000 + i)) asks++;
            keeper.strayed("earpiece", "earpiece", all, 900_000 + i);
        }
        check(asks == CallAudioRouteRule.RouteKeeper.ASKS, "something that moves it each time: no quarrel, " + asks + " times until the next look");
        keeper.look();
        check(keeper.strayed("earpiece", "speaker", all, 904_000), "... and then again");
        check(!keeper.strayed(null, "speaker", all, 0) && !keeper.strayed("bluetooth", "earpiece", List.of("earpiece", "speaker"), 0), "Android's own choice and a headset that went: left alone");
        keeper = new CallAudioRouteRule.RouteKeeper();
        keeper.sent(true, 10_000);
        check(!keeper.strayed("bluetooth", "earpiece", all, 14_999) && keeper.strayed("bluetooth", "earpiece", all, 15_000), "a Bluetooth headset has 5 s to connect");
        asks = 1;
        for (long at = 15_000; at < 600_000; at += 4_000) { keeper.look(); if (keeper.strayed("bluetooth", "earpiece", all, at + 5_000)) { keeper.sent(false, at + 5_000); asks++; } }
        check(asks == CallAudioRouteRule.RouteKeeper.ASKS, "one that refuses is asked three times in a row, not for the whole call (" + asks + ")");
        keeper.sent(true, 700_000);
        keeper.look();
        check(keeper.strayed("bluetooth", "earpiece", all, 705_000), "the person chose it again: asked again");
        keeper.strayed("bluetooth", "bluetooth", all, 706_000);
        for (int i = 1; i <= 5; i++) {
            keeper.look();
            check(keeper.strayed("bluetooth", "earpiece", all, 706_000 + i * 10_000L), "one that connected each time comes back each time");
            keeper.sent(false, 706_000 + i * 10_000L);
            keeper.strayed("bluetooth", "bluetooth", all, 708_000 + i * 10_000L);
        }
        for (int api = 26; api <= 37; api++) {
            check(CallAudioRouteRule.ours(1, api) && !CallAudioRouteRule.ours(-2, api), "Android " + api + ": the route is this call's with the focus, and another app's while that has the sound");
            check(CallAudioRouteRule.ours(-1, api) == (api >= 31), "Android " + api + ": a focus that is gone may be the web view's; below 12 the speaker switch is the whole phone's, so nothing is touched");
        }
        CallAudioRouteRule.ModeKeeper told = new CallAudioRouteRule.ModeKeeper();
        check(!told.strayed(false) && told.mends() == 0 && told.strayed(true) && told.mends() == 1 && told.gone(0) && told.mends() == 2, "a route put back counts beside the mode");
    }

    /** A call that rang, after the log of an Android 16 emulator (ms after Accept): the loudspeaker is found, the level waits and is the earpiece's. */
    private static final int[][] LOGGED = { { 299, 501, 2, 1 }, { 1_171, 1_171, 2, 2 }, { 1_321, 1_321, 2, 2 }, { 4_530, 4_530, 1, 1 }, { 4_680, 4_680, 1, 1 } };
    /** The other way round, worked out from Android's code: the earpiece is found, the level waits and is the loudspeaker's. */
    private static final int[][] MIRRORED = { { 150, 151, 1, 2 }, { 500, 500, 2, 2 }, { 700, 700, 2, 2 }, { 4_530, 4_530, 1, 1 }, { 4_680, 4_680, 1, 1 } };

    /**
     * What the earpiece, at 3 of its own, has in and after a call with these looks: when one began to ask, when it had the output, that
     * output, and the one Android was on after the wait, whose level it reads and sets. `stay` 0 is how it was, with one question for the output.
     */
    private static String ear(long stay, int[][] looks) {
        CallAudioRouteRule.Settled settled = new CallAudioRouteRule.Settled();
        CallAudioRouteRule.CallVolume volume = new CallAudioRouteRule.CallVolume();
        CallAudioRouteRule.Levels levels = new CallAudioRouteRule.Levels("");
        int[] phone = { 0, 3, 14 }; // per output: 1 the earpiece, 2 the loudspeaker, still lifted from the call before
        for (int[] look : looks) {
            int found = look[2], then = look[3], now = phone[then];
            long left = settled.left(found, look[0], look[1], stay);
            if (stay > 0 && (left > 0 || then != found)) continue;
            int next = volume.arrive(found, now, 15);
            String key = CallAudioRouteRule.Levels.key(0, found);
            if (next < 0) { levels.seen(key, now); continue; }
            levels.arrived(key, now);
            if (next == now) continue;
            phone[then] = next;
            levels.moved(key, now, next);
        }
        int back = levels.back(CallAudioRouteRule.Levels.key(0, 1), phone[1]);
        return phone[1] + " then " + (back < 0 ? phone[1] : back);
    }

    /**
     * The web view closes its sound a moment before the hang-up arrives: the output reads earpiece already, the level is still the
     * loudspeaker's 14, and so would be the one that is set. What the loudspeaker has after the hang-up's look; `stay` 0 is how it was.
     */
    private static int speakerAtHangUp(long stay) {
        CallAudioRouteRule.Settled settled = new CallAudioRouteRule.Settled();
        CallAudioRouteRule.Levels levels = new CallAudioRouteRule.Levels("");
        String ear = CallAudioRouteRule.Levels.key(0, 1);
        levels.arrived(ear, 3); // earlier in this call
        levels.moved(ear, 3, 11);
        settled.left(2, 1_000, 1_000, stay); // the loudspeaker from then on
        int back = settled.left(1, 60_000, 60_000, stay) > 0 ? -1 : levels.back(ear, 14);
        return back < 0 ? 14 : back;
    }

    /** An output counts once it stayed. */
    private static void settled() {
        check(speakerAtHangUp(0) == 3, "the fault: the hang-up takes the loudspeaker for the earpiece and sets the earpiece's level on it");
        check(speakerAtHangUp(150) == 14, "a hang-up right after a switch: nothing is set before the output has stayed");
        check("14 then 14".equals(ear(0, LOGGED)), "the fault, as logged: the loudspeaker's level is set on the earpiece, in the call and after it");
        check("3 then 14".equals(ear(0, MIRRORED)), "... and the other way round: the loudspeaker's level is taken for the earpiece's, which is loud after the call");
        check("11 then 3".equals(ear(150, LOGGED)) && "11 then 3".equals(ear(150, MIRRORED)), "a call that rang: the earpiece is lifted in the call and has its own level again after it");
        CallAudioRouteRule.Settled settled = new CallAudioRouteRule.Settled();
        check(settled.left(2, 1_000, 1_000, 150) == 150 && settled.left(2, 1_100, 1_100, 150) == 50 && settled.left(2, 1_150, 1_150, 150) == 0 && settled.left(2, 9_000, 9_000, 150) == 0, "an output counts once it stayed, and then for good");
        check(settled.left(1, 9_010, 9_010, 150) == 150 && settled.left(2, 9_020, 9_020, 150) == 150 && settled.left(2, 9_170, 9_170, 150) == 0, "... another one, however short, and it begins anew");
        check(settled.left(1, 10_000, 10_202, 150) == 352 && settled.left(1, 10_203, 10_203, 150) == 149 && settled.left(1, 10_300, 10_500, 150) == 52 && settled.left(1, 10_352, 10_352, 150) == 0,
                "a look Android kept waiting for 200 ms: the wait is no stay, neither for the look right behind it nor for one that waits as well");
    }

    /** A call whose voice played as media, just hung up: `key` was at 3, and the call left it at 10. */
    private static CallAudioRouteRule.Levels played(String key) {
        CallAudioRouteRule.Levels levels = new CallAudioRouteRule.Levels("");
        levels.arrived(key, 3);
        levels.moved(key, 3, 10);
        levels.ended(3);
        return levels;
    }

    /** What the phone gets back, per stream and output. */
    private static void levels() {
        CallAudioRouteRule.Levels levels = new CallAudioRouteRule.Levels("");
        String speaker = CallAudioRouteRule.Levels.key(0, 2), ear = CallAudioRouteRule.Levels.key(0, 1), music = CallAudioRouteRule.Levels.key(3, 2);
        levels.moved(speaker, 3, 3);
        levels.moved(speaker, 3, 14);
        levels.moved(ear, 5, 11);
        levels.moved(music, 0, 14);
        levels.moved(music, 14, 9);
        check(levels.back(speaker, 14) == 3 && levels.back(ear, 11) == 5 && levels.back(music, 9) == 0, "two outputs, two levels, and the media volume: each its own");
        levels.seen(speaker, 9);
        check(levels.back(speaker, 9) == 3, "the volume keys in the call: the level before it still comes back");
        check(levels.back(ear, 8) == -1, "moved by the person since: theirs");
        levels.seen("0@7", 4);
        check(levels.back("0@7", 4) == -1, "an output the call never reached: nothing to give back");
        String text = levels.toString();
        check("0@1=5:11 0@2=3:9 3@2=0:9".equals(text) && text.equals(new CallAudioRouteRule.Levels(text).toString()), "kept as text over the app's end");
        CallAudioRouteRule.Levels next = new CallAudioRouteRule.Levels(text);
        next.moved(speaker, 9, 9);
        next.moved(speaker, 9, 14);
        check(next.back(speaker, 14) == 3, "a second call before it was given back: the level before the first");
        next.moved(ear, 7, 11);
        check(next.back(ear, 11) == 7, "... unless the person moved it in between");
        next.seen(ear, 7);
        check(next.back(ear, 7) == -1 && next.owes(ear) && next.back(ear, 7) == -1 && !next.owes(ear), "given back once; the second look that finds it there ends the debt");
        check("0@2=3:13".equals(new CallAudioRouteRule.Levels("0@2=3:13 x 3@2=a:4 3@2 0@1=1:2:3").toString()) && new CallAudioRouteRule.Levels(null).toString().isEmpty(), "broken text: only its whole entries");
        levels.moved("3@3", 6, 6);
        check(levels.back("3@3", 6) == -1, "refused, or never changed: nothing to set");

        // 10.1.7, as logged on Android 16 and 17: the loudspeaker is named, the level read is the earpiece's 3 (the loudspeaker's own is 3 too).
        CallAudioRouteRule.Levels raced = new CallAudioRouteRule.Levels("");
        raced.arrived(speaker, 3);
        raced.moved(speaker, 3, 14);
        raced.seen(speaker, 10);
        check(raced.back(speaker, 3) == -1 && raced.back(speaker, 10) == 3, "the earpiece's level read at the hang-up: the loudspeaker is still owed its own");
        raced.seen(speaker, 3);
        check(raced.back(speaker, 10) == 3, "... and in the call's last look: the call's level is not the person's move");
        raced.seen(speaker, 3);
        raced.arrived(speaker, 10);
        check(raced.back(speaker, 10) == 3, "... and a new call before it was given back keeps the level before the first");
        raced.seen(speaker, 3);
        check(raced.back(speaker, 10) == 3 && raced.back(speaker, 3) == -1 && raced.back(speaker, 10) == 3 && raced.owes(speaker), "set on the wrong output: the next look finds the call's level and sets it again");
        raced.theirs();
        check(raced.back(speaker, 8) == -1 && raced.back(speaker, 8) == -1 && !raced.owes(speaker), "long after the call, or after a phone call: moved by the person, theirs");

        // 10.1.8: the voice played as media. From the hang-up on the volume keys move that volume again, so only the level the call set last is the call's.
        CallAudioRouteRule.Levels played = played(music);
        check(played.back(music, 10) == 3, "at the hang-up the media volume goes back at once");
        played.seen(music, 3);
        check(played.back(music, 4) == -1 && played.back(music, 5) == -1 && !played.owes(music), "... and the volume keys right after it are the person's");
        played = played(music);
        check(played.back(music, 6) == -1 && played.owes(music) && played.back(music, 10) == 3, "another output's media level read at the hang-up: nothing is set there, and the loudspeaker is still owed its own");
        played.seen(music, 6);
        check(played.back(music, 10) == 3 && played.owes(music), "... its own level set on that other output: the loudspeaker is still at the call's, and gets it");
        played.seen(music, 6);
        played.arrived(music, 10);
        played.moved(music, 10, 12);
        check(played.back(music, 12) == 3, "... and a new call before that keeps the level before the first");
        played = played(music);
        check(played.back(music, 7) == -1 && played.back(music, 7) == -1 && !played.owes(music), "moved by hand in the call and left there: theirs");
        played = new CallAudioRouteRule.Levels("");
        played.arrived(music, 3);
        played.moved(music, 3, 10);
        played.arrived(music, 6);
        played.moved(music, 6, 11);
        played.ended(3);
        check(played.back(music, 11) == 3, "another output's level read in the call is not the person's move: the level before the call comes back");
        played = new CallAudioRouteRule.Levels("");
        played.arrived(music, 3);
        played.moved(music, 3, 10);
        played.arrived(speaker, 4);
        played.moved(speaker, 4, 14);
        played.theirs(3);
        check(played.back(music, 6) == -1 && played.back(music, 10) == 3 && played.back(speaker, 3) == 4, "the voice shows itself as a call's: the media volume goes back, the call volume stays the call's");
        played.seen(music, 3);
        check(played.back(music, 10) == -1, "... and from then on the media volume is the person's, also at the level the call had there");
        played = played(music);
        played.theirs();
        played.seen(music, 3);
        check(played.back(music, 10) == -1, "... and so it is long after the call");
        played = new CallAudioRouteRule.Levels("");
        played.arrived(music, 0);
        played.moved(music, 0, 10);
        played.ended(3);
        check(played.back(music, 10) == 0, "a media volume of 0 before the call goes back to 0");
        played.seen(music, 0);
        check(played.muted(music) == -1 && played.owes(music) && played.muted(music) == -1 && !played.owes(music) && played.back(music, 10) == -1, "... which Android calls muted, and two looks later every level is the person's");
        String other = CallAudioRouteRule.Levels.key(3, 1);
        CallAudioRouteRule.Levels both = new CallAudioRouteRule.Levels(music + "=0:10 " + other + "=0:8");
        check(both.back(other, 8) == 0, "two outputs at 0 before the call: the first gets its 0, and that mutes the stream");
        both.seen(other, 0);
        check(both.muted(music) == 0 && both.muted(music) == 0 && both.owes(music), "... the other one reads 0 now, but the call's level is still there: it gets its own 0 before the debt ends");
        both.seen(music, 0);
        check(both.muted(music) == -1 && both.owes(music) && both.muted(music) == -1 && !both.owes(music), "... and then it ends after two looks");
        both = played(music);
        check(both.muted(music) == -1 && both.muted(music) == -1 && both.owes(music) && both.back(music, 10) == 3 && both.muted(speaker) == -1, "a level before the call waits as long as the stream is muted, and comes back after it");
        check(CallAudioRouteRule.Levels.before(1, 0, false) == 1 && CallAudioRouteRule.Levels.before(1, 6, false) == 6, "the ear's own media level of 0 goes back as 1: a 0 there would mute the person's music on the loudspeaker");
        check(CallAudioRouteRule.Levels.before(1, 0, true) == 0, "... but media that was muted before the call is muted after it");
        check(CallAudioRouteRule.Levels.before(7, 0, false) == 1 && CallAudioRouteRule.Levels.before(7, 0, true) == 0, "... and the call side of a classic headset is like the ear: its music plays on another output");
        for (int output : new int[] { 2, 3, 4, 8, 22, 26 }) check(CallAudioRouteRule.Levels.before(output, 0, false) == 0, "... and where the person listens to media a 0 stays a 0: " + output);
        CallAudioRouteRule.Levels old = new CallAudioRouteRule.Levels(other + "=0:11");
        old.moved(other, 11, 10);
        check(old.back(other, 10) == 0, "a 0 the ear is still owed from an earlier call goes back as 0 when media is muted as the next one begins");
        old = new CallAudioRouteRule.Levels(other + "=0:11");
        old.heard();
        old.moved(other, 11, 10);
        check(old.back(other, 10) == 1, "... and as 1 when it is not: at the end of that call it would mute the person's music");
        old = new CallAudioRouteRule.Levels("3@7=0:0");
        old.heard();
        check(old.back("3@7", 0) == 1, "... the same for a classic headset, left at 0 by a call while media was at 0: the next one would mute the music turned on since");
        old = new CallAudioRouteRule.Levels("0@1=0:11 3@1=6:11 3@2=0:14 3@7=5:9 3@8=0:9 6@7=0:9");
        old.heard();
        check("0@1=0:11 3@1=6:11 3@2=0:14 3@7=5:9 3@8=0:9 6@7=0:9".equals(old.toString()), "... and nothing else changes with it");
        CallAudioRouteRule.Levels late = new CallAudioRouteRule.Levels("3@2=3:10");
        late.arrived(music, 6);
        late.moved(music, 6, 11);
        check(late.back(music, 11) == 6, "moved by the person between two calls: their newer level comes back");
        check(CallAudioRouteRule.builtIn(1) && CallAudioRouteRule.builtIn(2) && !CallAudioRouteRule.builtIn(7) && !CallAudioRouteRule.builtIn(3), "the phone's own outputs are there after the call too, a headset may be gone");
    }
}

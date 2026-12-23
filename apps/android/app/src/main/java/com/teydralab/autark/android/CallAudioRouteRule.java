// Owns: the three audio routes of a call the page knows – 'earpiece', 'speaker', 'bluetooth' (DESIGN §5.7, the page's
// {t:'call.audioRoute', route} and {t:'call.audioRoutes'} → {routes, current}, which ui/chat/call/audio-devices.ts reads and
// the in-call screen's audio picker shows) – and which of Android's output device types belongs to which. Wired and USB
// headsets count as 'earpiece' (the personal route: sound in the ear, not in the room); a hearing aid and Bluetooth LE audio as
// 'bluetooth'. Also when a running call takes its mode and route back (free, lost: CallAudioRoute.mend) and the words the log
// gets for Android's modes and usages (CallSound). Pure, so a host test pins it. Never: Android classes (the types are
// AudioDeviceInfo's, AudioManager's and AudioAttributes' numbers, written here).
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

public final class CallAudioRouteRule {
    private CallAudioRouteRule() {}

    public static final String EARPIECE = "earpiece", SPEAKER = "speaker", BLUETOOTH = "bluetooth";
    /** The order the page lists the routes in. */
    static final String[] ORDER = { EARPIECE, SPEAKER, BLUETOOTH };

    // AudioDeviceInfo.TYPE_*
    static final int BUILTIN_EARPIECE = 1, BUILTIN_SPEAKER = 2, WIRED_HEADSET = 3, WIRED_HEADPHONES = 4, BLUETOOTH_SCO = 7, BLUETOOTH_A2DP = 8,
            USB_HEADSET = 22, HEARING_AID = 23, BUILTIN_SPEAKER_SAFE = 24, BLE_HEADSET = 26, BLE_SPEAKER = 27, BLE_BROADCAST = 30;

    /** The route an output device type is, or null for a type a call does not use (HDMI, line, telephony…). */
    public static String routeOf(int deviceType) {
        switch (deviceType) {
            case BUILTIN_EARPIECE: case WIRED_HEADSET: case WIRED_HEADPHONES: case USB_HEADSET: return EARPIECE;
            case BUILTIN_SPEAKER: case BUILTIN_SPEAKER_SAFE: return SPEAKER;
            case BLUETOOTH_SCO: case BLUETOOTH_A2DP: case HEARING_AID: case BLE_HEADSET: case BLE_SPEAKER: case BLE_BROADCAST: return BLUETOOTH;
            default: return null;
        }
    }

    /** True for one of the three words the page may ask for. */
    public static boolean valid(String route) {
        return EARPIECE.equals(route) || SPEAKER.equals(route) || BLUETOOTH.equals(route);
    }

    /** The routes the present output device types offer, once each, in the page's order. */
    public static List<String> routes(Collection<Integer> deviceTypes) {
        List<String> out = new ArrayList<>();
        for (String route : ORDER) {
            for (int type : deviceTypes) {
                if (route.equals(routeOf(type))) { out.add(route); break; }
            }
        }
        return out;
    }

    /**
     * The route a call starts on when nobody chose one (6S3, owner #25 "the speaker button is still there"): a phone in the hand or
     * on the table is on its loudspeaker, so the call needs no extra tap. A Bluetooth device or a wired/USB headset is the person's
     * own choice and stays Android's (null: leave the route as it is); a phone without speaker keeps what it has (null).
     */
    public static String startRoute(Collection<Integer> deviceTypes) {
        boolean speaker = false;
        for (int type : deviceTypes) {
            if (type == WIRED_HEADSET || type == WIRED_HEADPHONES || type == USB_HEADSET || BLUETOOTH.equals(routeOf(type))) return null;
            if (SPEAKER.equals(routeOf(type))) speaker = true;
        }
        return speaker ? SPEAKER : null;
    }

    /** AudioManager.MODE_*: how the log names them. */
    private static final String[] MODES = { "normal", "ringtone", "phone-call", "communication", "screening", "redirect", "redirect" };

    public static String modeName(int mode) { return mode >= 0 && mode < MODES.length ? MODES[mode] : "mode-" + mode; }

    /** True when a call here may take the phone's sound mode: nobody has it, or an internet call; never from a phone call or its ring. */
    public static boolean free(int mode) { return mode == 0 || mode == 3; }

    /** True when the call left the route it was sent to although the phone still has it (null: nobody sent it anywhere). */
    public static boolean lost(String wanted, String current, Collection<String> available) {
        return wanted != null && !wanted.equals(current) && available.contains(wanted);
    }

    /** What plays on the phone now, by AudioAttributes.USAGE_*: "call" (the call volume decides), "media", another one's number; each once. */
    public static String playing(Collection<Integer> usages) {
        Set<String> out = new TreeSet<>();
        for (int usage : usages) out.add(usage == 2 ? "call" : usage == 1 ? "media" : String.valueOf(usage));
        return String.join(" ", out);
    }

    /** The share of the voice-call volume range a call never starts below: close to the ear, a speaker across the table (percent). */
    static final int FLOOR_EARPIECE = 70, FLOOR_SPEAKER = 90, FLOOR_BLUETOOTH = 70;

    /**
     * The voice-call volume (steps 0..max) a call on `route` gets: the present one, or the route's floor when that is louder – a
     * phone that never made a call here sits at Android's low default, which made the agent's voice almost inaudible. Never lowers.
     */
    public static int volumeFor(String route, int current, int max) {
        if (max <= 0) return current;
        int percent = SPEAKER.equals(route) ? FLOOR_SPEAKER : BLUETOOTH.equals(route) ? FLOOR_BLUETOOTH : FLOOR_EARPIECE;
        int floor = (max * percent + 99) / 100;
        return Math.min(max, Math.max(current, floor));
    }

    /**
     * One call's voice-call volume. The call stream is the phone's own call volume, so the level before the call comes back at its end
     * (`before`). Each route is lifted to its floor once, on the call's first arrival there: a turn-down with the volume keys during the
     * call stays, also after switching to the speaker and back. Pure, so the host test pins it.
     */
    static final class CallVolume {
        private final int before;
        private final Set<String> lifted = new HashSet<>();

        CallVolume(int before) { this.before = before; }

        /** The level the phone had before the call. */
        int before() { return before; }

        /** The level to set on arriving at `route` (now `now` of `max` steps), or -1 to leave it: only a route's first arrival lifts. */
        int arrive(String route, int now, int max) {
            if (route == null || !lifted.add(route)) return -1;
            int next = volumeFor(route, now, max);
            return next == now ? -1 : next;
        }
    }

    /**
     * The route the call is on now. `communication` is the type of the device Android uses for calls (API 31+; -1 when unknown);
     * below that `speakerphoneOn` and `scoOn` say it. A phone that knows nothing more is on its earpiece, or its speaker when it has no earpiece.
     */
    public static String current(int communication, boolean speakerphoneOn, boolean scoOn, List<String> available) {
        String known = communication >= 0 ? routeOf(communication) : null;
        if (known != null) return known;
        if (scoOn && available.contains(BLUETOOTH)) return BLUETOOTH;
        if (speakerphoneOn && available.contains(SPEAKER)) return SPEAKER;
        return available.contains(EARPIECE) ? EARPIECE : available.contains(SPEAKER) ? SPEAKER : available.isEmpty() ? EARPIECE : available.get(0);
    }
}

// Owns: the three audio routes of a call the page knows – 'earpiece', 'speaker', 'bluetooth' (DESIGN §5.7, the page's
// {t:'call.audioRoute', route} and {t:'call.audioRoutes'} → {routes, current}, which ui/chat/call/audio-devices.ts reads and
// the in-call screen's audio picker shows) – and which of Android's output device types belongs to which. Wired and USB
// headsets count as 'earpiece' (the personal route: sound in the ear, not in the room); a hearing aid and Bluetooth LE audio as
// 'bluetooth'. Also when a running call takes its mode and route back (free, lost: CallAudioRoute.mend) and the words the log
// gets for Android's modes and usages (CallSound). 23.12.2026 (2.1.193, 2.1.195): where a call's sound belongs from its start to its
// end (Plan), also while Telecom has the route, and the media volume while the web view plays the voice as media (MediaFollow).
// Pure, so a host test pins it. Never: Android classes (the types are AudioDeviceInfo's, AudioManager's, AudioAttributes' and
// CallAudioState's numbers, written here).
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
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

    /** Headsets a person may have on, one bit each. */
    static final int WIRE = 1, AIR = 2;

    /** The headsets among the output devices. Music-only Bluetooth (A2DP, which only Android before 12 lists here) has no way back for the voice and does not count. */
    static int headsets(Collection<Integer> deviceTypes) {
        int out = 0;
        for (int type : deviceTypes) {
            if (type == WIRED_HEADSET || type == WIRED_HEADPHONES || type == USB_HEADSET) out |= WIRE;
            else if (BLUETOOTH.equals(routeOf(type)) && type != BLUETOOTH_A2DP) out |= AIR;
        }
        return out;
    }

    /** A watch is on the wrist, not in the ear: as a call's Bluetooth device it does not keep the call off the loudspeaker (Android's own calls skip it too). */
    static boolean watch(CharSequence productName) { return productName != null && productName.toString().toLowerCase(Locale.ROOT).contains("watch"); }

    /**
     * The route a call starts on when nobody chose one (6S3, owner #25 "the speaker button is still there"; 2.1.195): a headset, Bluetooth
     * before the wire as in Android's own calls, else the loudspeaker, so the call needs no extra tap. The headset is named, because
     * Android sends an app's call to a Bluetooth headset only when the app asks. A phone without speaker keeps what it has (null).
     */
    public static String startRoute(Collection<Integer> deviceTypes) {
        int headsets = headsets(deviceTypes);
        if (headsets != 0) return (headsets & AIR) != 0 ? BLUETOOTH : EARPIECE;
        return routes(deviceTypes).contains(SPEAKER) ? SPEAKER : null;
    }

    /** Which of the present devices a call goes to for `route` (its place in the list, -1: none): a wired headset before the phone's own earpiece. */
    static int deviceFor(String route, List<Integer> deviceTypes) {
        int found = -1;
        for (int i = 0; i < deviceTypes.size(); i++) {
            if (!route.equals(routeOf(deviceTypes.get(i)))) continue;
            if (deviceTypes.get(i) != BUILTIN_EARPIECE) return i;
            if (found < 0) found = i;
        }
        return found;
    }

    // CallAudioState.ROUTE_*: Telecom's numbers, one bit each in the mask of what a call may use
    static final int TELECOM_EARPIECE = 1, TELECOM_BLUETOOTH = 2, TELECOM_WIRED = 4, TELECOM_SPEAKER = 8;

    /** The routes in Telecom's mask, in the page's order; one route's number is a mask of one. */
    static List<String> telecomRoutes(int mask) {
        List<String> out = new ArrayList<>();
        if ((mask & (TELECOM_EARPIECE | TELECOM_WIRED)) != 0) out.add(EARPIECE);
        if ((mask & TELECOM_SPEAKER) != 0) out.add(SPEAKER);
        if ((mask & TELECOM_BLUETOOTH) != 0) out.add(BLUETOOTH);
        return out;
    }

    /** Telecom's number for `route` among those in `mask`: with a wired headset in, 'earpiece' is the headset. */
    static int toTelecom(String route, int mask) {
        if (SPEAKER.equals(route)) return TELECOM_SPEAKER;
        if (BLUETOOTH.equals(route)) return TELECOM_BLUETOOTH;
        return (mask & TELECOM_WIRED) != 0 ? TELECOM_WIRED : TELECOM_EARPIECE;
    }

    /**
     * Where one call's sound belongs (2.1.195): at its start on the headset, else on the loudspeaker (startRoute); then where the person
     * sent it, for the rest of the call. A headset put on later is their newer choice; when it goes the sound returns to where it was.
     */
    static final class Plan {
        /** Telecom moves a call by itself as it begins and when a headset goes; only this long after it a wrong route is corrected. */
        static final long SETTLE_MS = 5_000;
        private static final int ASKS = 3;
        private String chosen;
        private int headsets;
        private long settled;
        private int asks;

        /** The call begins with these devices: the route to go to, null to leave it. */
        String begin(Collection<Integer> deviceTypes, long now) {
            headsets = headsets(deviceTypes);
            settle(now);
            return startRoute(deviceTypes);
        }

        /** The person chose `route`. With a wired headset in, 'earpiece' is the headset, and that choice goes with it. */
        void choose(String route) { chosen = EARPIECE.equals(route) && (headsets & WIRE) != 0 ? null : route; }

        /** Devices came or went: the route to go to, null to leave it. */
        String devices(Collection<Integer> deviceTypes, long now) {
            int had = headsets;
            headsets = headsets(deviceTypes);
            if (headsets == had) return null;
            settle(now);
            int came = headsets & ~had;
            if (came != 0) return (came & AIR) != 0 ? BLUETOOTH : EARPIECE;
            if (BLUETOOTH.equals(chosen) && (headsets & AIR) == 0) chosen = null;
            return chosen != null ? chosen : startRoute(deviceTypes);
        }

        /**
         * Telecom has the call on `route` (its number): the route to ask it for, null to leave it. The phone's own earpiece, or a
         * Bluetooth that is only a `watch`, is right only when the person chose it. A headset is Telecom's to pick, and what somebody
         * switches later elsewhere (Android's own call controls) stays.
         */
        String telecom(int route, boolean watch, long now) {
            boolean stray = route == TELECOM_EARPIECE ? headsets == 0 && !EARPIECE.equals(chosen)
                    : route == TELECOM_BLUETOOTH && watch && !BLUETOOTH.equals(chosen);
            if (!stray || now > settled || asks <= 0) return null;
            asks--;
            return SPEAKER;
        }

        private void settle(long now) { settled = now + SETTLE_MS; asks = ASKS; }
    }

    /** The call volume's share of the media volume's steps: at least one while the call volume is not zero, so a voice is never mute by rounding. */
    static int share(int call, int callMax, int mediaMax) {
        return call <= 0 || callMax <= 0 ? 0 : Math.min(mediaMax, Math.max(1, call * mediaMax / callMax));
    }

    /** True when a call's voice plays as media: then the media volume decides whether it is heard, not the call volume (2.1.193). */
    static boolean asMedia(Collection<Integer> usages) { return usages.contains(1) && !usages.contains(2); }

    /**
     * The media volume of one call whose voice the web view plays as media (2.1.193: at media volume 0 the agent was silent). It follows
     * the call volume, which the volume keys change in a call, so they change what the person hears. Moved by the person
     * themselves it stays until the next change of the call volume. Android keeps one media level per output device, so shortly after a
     * change of the route another level is the new device's own and is set again. The level before the call comes back at its end.
     */
    static final class MediaFollow {
        /** The output may move this long after the call's route did; longer than CallSound's look comes round. */
        static final long SETTLE_MS = 6_000;
        private int before = -1, last = -1;
        private String on;
        private long settled;

        /** The media level to set, or -1 to leave it. */
        int look(String route, int call, int callMax, int media, int mediaMax, long now) {
            if (callMax <= 0 || mediaMax <= 0) return -1;
            if (!route.equals(on)) { on = route; settled = now + SETTLE_MS; }
            int next = share(call, callMax, mediaMax);
            boolean fresh = media != last && now <= settled;
            if (next == last && !fresh) return -1;
            if (before < 0 || fresh) before = media;
            last = next;
            return next == media ? -1 : next;
        }

        /** Android did not set the level (Do Not Disturb): the next look tries again. */
        void refused() { last = -1; }

        /** The media level to give back at the call's end (now `media`), or -1: never followed, or the person moved it since. */
        int end(int media) { return before >= 0 && media == last && media != before ? before : -1; }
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

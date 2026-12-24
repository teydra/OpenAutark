// Owns: the three audio routes of a call the page knows – 'earpiece', 'speaker', 'bluetooth' (DESIGN §5.7, the page's
// {t:'call.audioRoute', route} and {t:'call.audioRoutes'} → {routes, current}, which ui/chat/call/audio-devices.ts reads and
// the in-call screen's audio picker shows) – and which of Android's output device types belongs to which. Wired and USB
// headsets count as 'earpiece' (the personal route: sound in the ear, not in the room); a hearing aid and Bluetooth LE audio as
// 'bluetooth'. Also when a running call takes its mode and route back (free, lost: CallAudioRoute.mend) and the words the log
// gets for Android's modes and usages (CallSound). 23.12.2026 (2.1.193, 2.1.195): where a call's sound belongs from its start to its
// end (Plan), also while Telecom has the route; and how loud the call is on each output: its lift (CallVolume), the media volume while
// the web view plays the voice as media (MediaVoice, MediaFollow), and what of it the phone gets back (Levels). 24.12.2026 (10.1.6): the
// call mode stays for the whole call (ModeKeeper), and so does its route (RouteKeeper); (10.1.7): an output's level counts once the
// output stayed (Settled).
// Pure, so a host test pins it. Never: Android classes (the types are AudioDeviceInfo's, AudioManager's, AudioAttributes' and
// CallAudioState's numbers, written here).
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

public final class CallAudioRouteRule {
    private CallAudioRouteRule() {}

    public static final String EARPIECE = "earpiece", SPEAKER = "speaker", BLUETOOTH = "bluetooth";
    /** The order the page lists the routes in. */
    static final String[] ORDER = { EARPIECE, SPEAKER, BLUETOOTH };

    // AudioDeviceInfo.TYPE_*
    static final int BUILTIN_EARPIECE = 1, BUILTIN_SPEAKER = 2, WIRED_HEADSET = 3, WIRED_HEADPHONES = 4, BLUETOOTH_SCO = 7, BLUETOOTH_A2DP = 8,
            USB_DEVICE = 11, USB_HEADSET = 22, HEARING_AID = 23, BUILTIN_SPEAKER_SAFE = 24, BLE_HEADSET = 26, BLE_SPEAKER = 27, BLE_BROADCAST = 30;

    /** The route an output device type is, or null for a type a call does not use (HDMI, line, telephony…). */
    public static String routeOf(int deviceType) {
        switch (deviceType) {
            case BUILTIN_EARPIECE: case WIRED_HEADSET: case WIRED_HEADPHONES: case USB_HEADSET: return EARPIECE;
            case BUILTIN_SPEAKER: case BUILTIN_SPEAKER_SAFE: return SPEAKER;
            case BLUETOOTH_SCO: case BLUETOOTH_A2DP: case HEARING_AID: case BLE_HEADSET: case BLE_SPEAKER: case BLE_BROADCAST: return BLUETOOTH;
            default: return null;
        }
    }

    // AudioManager.STREAM_*; the one of a Bluetooth headset's call has no public name
    static final int VOICE_CALL = 0, MUSIC = 3, BLUETOOTH_CALL = 6;

    /** The stream whose volume a call has on `output`: a classic Bluetooth headset's call has its own, and a level written to the other one lands on the wrong scale. */
    static int callStream(int output) { return output == BLUETOOTH_SCO ? BLUETOOTH_CALL : VOICE_CALL; }

    /** The phone's own loudspeaker or earpiece: there also after the call, unlike a headset. */
    static boolean builtIn(int output) { return output == BUILTIN_EARPIECE || output == BUILTIN_SPEAKER || output == BUILTIN_SPEAKER_SAFE; }

    /** The one output, of those a sound goes to, whose volume Android keeps and shows: the loudspeaker before others; 0 when there is none. */
    static int output(List<Integer> deviceTypes) {
        return deviceTypes.contains(BUILTIN_SPEAKER) ? BUILTIN_SPEAKER : deviceTypes.isEmpty() ? 0 : deviceTypes.get(0);
    }

    /** Before Android 13, in a call: the output `route` is among the call's devices, by its usual type when none is listed. */
    static int outputOf(String route, List<Integer> deviceTypes) {
        if (BLUETOOTH.equals(route)) return BLUETOOTH_SCO; // music-only Bluetooth may be listed first
        int at = deviceFor(route, deviceTypes);
        return at >= 0 ? deviceTypes.get(at) : SPEAKER.equals(route) ? BUILTIN_SPEAKER : BUILTIN_EARPIECE;
    }

    /** Before Android 13, outside a call: the output of media, or of a `call`'s sound – what is plugged in or paired, else the loudspeaker or the earpiece. */
    static int idleOutput(boolean call, Collection<Integer> deviceTypes) {
        for (int type : deviceTypes) if (MediaFollow.guarded(type) || type == HEARING_AID || type == BLE_SPEAKER || type == USB_DEVICE) return type;
        return call ? BUILTIN_EARPIECE : BUILTIN_SPEAKER;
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
         * Telecom has the call on `route` (its number): the route to ask it for, null to leave it. The phone's own earpiece is right
         * only when the person chose it, a Bluetooth that is only a `watch` never. A headset is Telecom's to pick, and what somebody
         * switches later elsewhere (Android's own call controls) stays.
         */
        String telecom(int route, boolean watch, long now) {
            boolean stray = route == TELECOM_EARPIECE ? headsets == 0 && !EARPIECE.equals(chosen) : route == TELECOM_BLUETOOTH && watch;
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
     * Whether the media sound of the moment is the call's voice. Android does not say whose a sound is, and another app's music must not
     * get loud: it counts START_MS after the page said its voice is connected – not after the sound began, because the page's own silent
     * player starts before the voice (recorded on Android 17, 23.12.2026) – and a voice that plays as a call's shows itself by then. On a
     * phone without an echo canceller the web view has no other kind, so there it counts at once (`only`), and a call's sound beside it is
     * another app's. Else after PATIENCE_MS, also when this
     * call's voice was seen as a call's sound before: a media sound alone is then likely another app's while the voice's output restarts.
     * Android 17 leaves out what plays at volume 0, so at media volume 0 nothing to be seen means the same as media.
     */
    static final class MediaVoice {
        static final long START_MS = 300, PATIENCE_MS = 3_000;
        private boolean asCall, only;
        private long since = -1, ready = -1;

        /** The page's voice is connected; `echo`: the phone has an echo canceller, or nobody knows. */
        void connected(boolean echo, long now) {
            if (ready >= 0) return;
            ready = now + (echo ? START_MS : 0);
            only = !echo;
            if (only) asCall = false; // what was seen before was another app's
        }

        /** This call's voice was seen as a call's sound. */
        boolean asCall() { return asCall; }

        /** 0: media is the voice; above 0: look again after so many ms; -1: the voice does not play as media. `mute`: the media volume is 0. */
        long in(Collection<Integer> usages, boolean mute, long now) {
            if (usages.contains(2) && !only) asCall = true;
            boolean said = ready >= 0 && !asCall, hidden = said && mute && !usages.contains(1), media = only ? usages.contains(1) : asMedia(usages);
            if (!media && !hidden) { since = -1; return -1; }
            if (since < 0) since = now;
            return Math.max(0, (said ? ready : since + PATIENCE_MS) - now);
        }
    }

    /**
     * The media volume of one call whose voice the web view plays as media (2.1.193: at media volume 0 the agent was silent). It follows
     * the call volume, which the volume keys change in a call, so they change what the person hears. Moved by the person themselves it
     * stays until the next change of the call volume. Android keeps one media level per output, so another output is set anew.
     * In a call Android plays media at most 3 dB above the call volume, and works that out when the media level is set or the output
     * changes, not when the call volume does (recorded on Android 16 and 17, 23.12.2026: the first switch to the earpiece was 3.4 dB too
     * soft). So a level that is right already is set again when the call volume or the output is new.
     * On a wired or LE headset Android guards the ear: above its safe level it refuses and shows a warning, even to an app that asks for
     * none. There the voice's loudest is SAFE percent (Android's own limit is about two thirds), or the person's music level when higher.
     */
    static final class MediaFollow {
        static final int SAFE = 60;
        private int on, target = -1, top, heard;

        /** True for an output on which Android guards the media volume. */
        static boolean guarded(int output) {
            return output == WIRED_HEADSET || output == WIRED_HEADPHONES || output == USB_HEADSET || output == BLUETOOTH_A2DP || output == BLE_HEADSET || output == BLE_BROADCAST;
        }

        /** The media level to set, also when it is that already, or -1 to leave it. `call` is the call volume, `output` where media plays now. */
        int look(int output, int call, int callMax, int media, int mediaMax) {
            if (callMax <= 0 || mediaMax <= 0) return -1;
            if (output != on) top = guarded(output) ? Math.max(media, mediaMax * SAFE / 100) : mediaMax;
            int next = share(call, callMax, top);
            boolean same = output == on && next == target;
            if (same && (call == heard || media != next)) return -1;
            on = output;
            target = next;
            heard = call;
            return next;
        }

        /** Android left the media volume at `level`: short of the target that is a headset's limit, else a refusal (Do Not Disturb), and the next look tries again. */
        void took(int level) {
            if (level == target) return;
            if (guarded(on) && level > 0 && level < target) top = target = level;
            else target = -1;
        }
    }

    /**
     * The volumes a call borrowed, one entry per stream and output, because Android keeps a level for each pair: the level before, and the
     * one it was left at. An output gets its level back when it is the current one again, so an entry can outlive its call and, as text,
     * the app's process. What the person moved since is theirs and stays.
     */
    static final class Levels {
        private final Map<String, int[]> owed = new TreeMap<>();
        /** The level this call set last, as it was told: `owed` may hold another output's, read just as the sound was switched. */
        private final Map<String, Integer> set = new TreeMap<>();
        /** Where every level counts as the call's (`arrived`); and what the last look found nothing to give back on. */
        private final Set<String> mine = new HashSet<>(), right = new HashSet<>();

        /** From the text of {@link #toString}; what is not one of its entries is left out. */
        Levels(String text) {
            for (String one : text == null ? new String[0] : text.split(" ")) {
                String[] part = one.split("[=:]");
                if (part.length != 3) continue;
                try { owed.put(part[0], new int[] { Integer.parseInt(part[1]), Integer.parseInt(part[2]) }); }
                catch (NumberFormatException broken) { /* left out */ }
            }
        }

        static String key(int stream, int output) { return stream + "@" + output; }

        /** Media plays there only in a call: the ear, and the call side of a classic headset, whose music is on BLUETOOTH_A2DP. */
        static boolean callOnly(int output) { return output == BUILTIN_EARPIECE || output == BLUETOOTH_SCO; }

        /**
         * The media level `output` gets back after the call when it read `was` before it. A 0 mutes media on every output: given back to the
         * ear, it silenced the person's music on the loudspeaker (10.1.8). Where media plays only in a call, an own 0 goes back as 1, which
         * nobody hears. Read while media was `muted`, the 0 is the whole stream's, and stays.
         */
        static int before(int output, int was, boolean muted) { return was == 0 && !muted && callOnly(output) ? 1 : was; }

        /** A call begins and media is not muted: a 0 still owed there, from an earlier call or an older app, is no mute of today and goes back as 1 too. */
        void heard() {
            for (int output : new int[] { BUILTIN_EARPIECE, BLUETOOTH_SCO }) {
                int[] one = owed.get(key(MUSIC, output));
                if (one != null) one[0] = before(output, one[0], false);
            }
        }

        /** This call set `key` from `was` to `now` (the same: it only arrived there). A `was` that is not the level left here is the person's newer one. */
        void moved(String key, int was, int now) {
            int[] one = owed.get(key);
            if (one != null && left(key, one, was)) one[1] = now;
            else owed.put(key, new int[] { was, now });
            set.put(key, now);
        }

        /** In a running call the volume keys moved `key`: that is the call's volume, so the level before still comes back. */
        void seen(String key, int now) {
            int[] one = owed.get(key);
            if (one != null) one[1] = now;
        }

        /**
         * A running call arrived on `key`, at `now`, or is about to set it. From here until `ended` or `theirs` every level there is the
         * call's, whatever was read in between: while Android switches the sound it can answer with the next output's level (10.1.7: the
         * earpiece's 3, read as the loudspeaker's, passed for the person's own move, and the loudspeaker kept the call's 10).
         */
        void arrived(String key, int now) {
            int[] one = owed.get(key);
            if (one != null && mine.contains(key)) one[1] = now;
            else moved(key, now, now);
            mine.add(key);
            right.remove(key);
        }

        /** The call and its end are over, or a phone call has the sound: a level that is not the one left here is the person's. */
        void theirs() { mine.clear(); set.clear(); }

        /** The same for `stream` alone: the call's voice does not use it after all. */
        void theirs(int stream) { ended(stream); set.keySet().removeIf(key -> key.startsWith(stream + "@")); }

        /** The call is over and the volume keys move `stream` again: there only the level the call set last still counts as the call's. */
        void ended(int stream) { mine.removeIf(key -> key.startsWith(stream + "@")); }

        /** True when `level` is the one the call left on `key`. */
        private boolean left(String key, int[] one, int level) { return one[1] == level || Integer.valueOf(level).equals(set.get(key)); }

        /**
         * The level `key` (now `now`) gets back, or -1: nothing borrowed, it has it, or the person moved it since. Only the second look in a
         * row that finds nothing to give back ends the debt, because one alone may have read another output's level.
         */
        int back(String key, int now) {
            int[] one = owed.get(key);
            if (one == null) return -1;
            if (one[0] != now && (mine.contains(key) || left(key, one, now))) { right.remove(key); return one[0]; }
            if (!right.add(key)) drop(key);
            return -1;
        }

        boolean owes(String key) { return owed.containsKey(key); }

        /**
         * The same while the stream is muted, by a mute key or by a level of 0. That is the whole stream's: each output reads 0, whatever it
         * keeps. One that had a level before the call waits for the end of it. One that was at 0 gets its 0 as long as the call's may be under it.
         */
        int muted(String key) {
            int[] one = owed.get(key);
            if (one == null || one[0] != 0) return -1;
            return one[1] != 0 ? 0 : back(key, 0);
        }

        private void drop(String key) { owed.remove(key); set.remove(key); mine.remove(key); right.remove(key); }

        @Override public String toString() {
            StringBuilder out = new StringBuilder();
            for (Map.Entry<String, int[]> one : owed.entrySet()) {
                if (out.length() > 0) out.append(' ');
                out.append(one.getKey()).append('=').append(one.getValue()[0]).append(':').append(one.getValue()[1]);
            }
            return out.toString();
        }
    }

    /** AudioManager.MODE_*: how the log names them. */
    private static final String[] MODES = { "normal", "ringtone", "phone-call", "communication", "screening", "redirect", "redirect" };

    public static String modeName(int mode) { return mode >= 0 && mode < MODES.length ? MODES[mode] : "mode-" + mode; }

    /** True when a call here may take the phone's sound mode: nobody has it, or an internet call; never from a phone call or its ring. */
    public static boolean free(int mode) { return mode == 0 || mode == 3; }

    /**
     * The call mode for as long as the call lasts. Android keeps it only for an app that plays or records as a call. Where the web view
     * plays the voice as media and records like a camera (a phone without an echo canceller, the emulator), each sound that starts or stops
     * and each change of a recording is looked at: the mode reads "normal" at once, and TAKEN_MS later the phone leaves it, the voice with
     * it from the ear to the loudspeaker. Set again before that, it stays, and for the sound that is no change (AudioService of Android 12
     * to 16: updateAudioModeHandlers, setMode, onUpdateAudioMode). So what nobody has is put back as often as it takes: SOON_MS after each
     * such change, because Android tells of it before it decides, and at a look every LOOK_MS, well within that time. The look alone is not
     * enough: setMode is checked TAKEN_MS later (MSG_CHECK_MODE_FOR_UID), an open microphone of any kind then counts again, the look finds
     * the mode in order, and the leave from before still stands and comes true at the next change.
     */
    static final class ModeKeeper {
        static final long TAKEN_MS = 6_000, LOOK_MS = 4_000, SOON_MS = 300;
        /** So many of each kind get a line of their own in the log; a long call may have hundreds. */
        private static final int TOLD = 3;
        private int modes, routes;

        /** What a look found: true when nobody has the phone's sound mode, and the call sets its own again. */
        boolean gone(int mode) {
            if (mode != 0) return false;
            modes++;
            return true;
        }

        /** The same for the route (RouteKeeper). */
        boolean strayed(boolean route) {
            if (route) routes++;
            return route;
        }

        boolean tells(boolean route) { return (route ? routes : modes) <= TOLD; }

        /** How often either was put back, or tried. */
        int mends() { return modes + routes; }
    }

    /**
     * The route for as long as the call lasts. The web view asks for a route of its own each time it opens the page's microphone – a
     * headset, else the loudspeaker – and takes back every request of this app when it closes the last one (Chromium's
     * CommunicationDeviceSelector; recorded on Android 16 and 17, 24.12.2026: the voice went from the ear to the loudspeaker and stayed
     * there, with the call mode in order), and again when a device comes or goes meanwhile. It never asks because the route changed, so
     * putting it back is no quarrel; should something ask each time, it is put back ASKS times between two looks and no more. Bluetooth takes a while to connect, and until
     * then the phone names another device: it is asked for again only SCO_MS later, and one that refuses ASKS times in a row is left.
     */
    static final class RouteKeeper {
        static final long SCO_MS = 5_000;
        static final int ASKS = 3;
        private int asks, refused;
        private long asked;

        /** The regular look begins. */
        void look() { asks = 0; }

        /** The call was sent to a route, `anew`: by the person or for a headset, not by this keeper. */
        void sent(boolean anew, long now) {
            asked = now;
            if (anew) refused = 0;
        }

        /** True when the call is to go back to `wanted`. */
        boolean strayed(String wanted, String current, Collection<String> available, long now) {
            if (!lost(wanted, current, available)) { refused = 0; return false; }
            boolean air = BLUETOOTH.equals(wanted);
            if (asks >= ASKS || air && (now - asked < SCO_MS || refused >= ASKS)) return false;
            asks++;
            if (air) refused++;
            return true;
        }
    }

    /**
     * Whether the call may send its route back by itself, by what Android last said about the focus (AudioManager.AUDIOFOCUS_*). An app
     * that takes the sound for a while (-2) is a call of its own or the like: its route is its own. Below Android 12 the speaker switch is
     * one for the whole phone, and somebody's private call would go to the loudspeaker with it, so there the focus has to be this call's.
     * From 12 on each app has a request of its own, and a focus that is gone (-1) may as well be the web view's: it takes it from this app
     * when the page plays the voice again (recorded 24.12.2026).
     */
    static boolean ours(int focus, int api) { return focus > 0 || api >= 31 && focus != -2; }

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
     * Whether the output a look found counts. Android answers for the output and for its level one after the other. While it switches the
     * sound it can hold the second answer back for about 200 ms and then give it, or set a level, for the next output. As a call that rang
     * starts, Telecom switches up to three times: the earpiece got the loudspeaker's 14 of 15 and kept it after the call (10.1.7). So an
     * output counts once it stayed for a while; the time a look waited for the output's name is no stay.
     */
    static final class Settled {
        private int output;
        private long since;

        /** A look that began at `asked` had `found` at `answered`: how long after `asked` one has to begin for it to count; 0: this one does. */
        long left(int found, long asked, long answered, long stay) {
            if (found != output) { output = found; since = answered; }
            return Math.max(0, since + stay - asked);
        }
    }

    /**
     * One call's lift of the call volume. Each output is lifted to its route's floor once, on the call's first arrival there: a turn-down
     * with the volume keys during the call stays, also after switching to the speaker and back.
     */
    static final class CallVolume {
        private final Set<Integer> lifted = new HashSet<>();

        /** The level for the call's first arrival on `output` (now `now` of `max` steps; `now` itself when loud enough), -1 on every later one. */
        int arrive(int output, int now, int max) {
            return output == 0 || !lifted.add(output) ? -1 : volumeFor(routeOf(output), now, max);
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

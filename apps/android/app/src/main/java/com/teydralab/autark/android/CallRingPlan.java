// Owns: what this phone does with an agent's ring – the decisions as pure Java so a host test proves them without a device
// (calls rebuild P3, DESIGN §5.7; owner 07.12.2026: an agent rings him with sound or on the display only, on the devices
// it chose, and Accept opens the call with audio in one tap). Input: the 'notify' event's call object {id, until, alert?,
// devices?, with?} (apps/desktop shared/api/events.ts) and what the phone says of itself (API level, a cellular call, locked,
// what Telecom and the full-screen permission allow). Output: the Ring (what to show) and the Plan (which channel, whether the
// tone repeats, whether Android's own call machinery – the self-managed Telecom connection – and its full-screen call screen
// are used, whether the CallStyle notification is). The route the Accept tap opens (#/chat/<id>?answer=<call>&autoAudio=1:
// the page answers that ring and starts its audio inside the tap's own start) and the "With: Avery" line are made here too.
// `volume` (0–100) and `vibrate` (bool) are the agent's own choice of how a sound ring feels; absent (an older PC) = full volume, vibrating.
// Rules: `alert` absent (an older PC) = sound; a word that is neither 'sound' nor 'display' = display (never louder than
// asked); `devices` present = this phone rings only when its own device id is listed, with that entry's alert (an id the phone
// does not know rings, a missed call is worse than a ring too many); a cellular call running = display only, never Telecom;
// Telecom's own call screen only for a sound ring; full screen only for a sound ring on a locked phone that may use it.
// Never: Android classes, a clock of its own, or a decision of the PC's RingPolicy (who rings when is the PC's).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class CallRingPlan {
    private CallRingPlan() {}

    /** The channel of a sound ring ("Calls"): silent itself – the tone and the vibration come from CallRinger, so the agent's volume and vibrate choice can follow each call.
     *  A fresh id on purpose: Android keeps a channel's sound and vibration when an app creates it again under the same id, so the ids below keep their old system ringtone. */
    public static final String CHANNEL_SOUND = "calls-silent-ring";
    /** Channels of older versions that were created WITH the system ringtone and vibration; CallNotice deletes them (once, the delete is a no-op after). */
    public static final String[] LEGACY_SOUND_CHANNELS = {"calls", "calls-ring"};
    /** The channel of a display-only ring ("Calls – quiet": a heads-up notice without sound or vibration). */
    public static final String CHANNEL_QUIET = "calls-quiet";
    public static final String SOUND = "sound";
    public static final String DISPLAY = "display";
    /** A ring lasts RING_MS (45 s) on the PC; a notice never rings longer than this, whatever the clocks say. */
    public static final long RING_MAX_MS = 60_000;
    /** Today's ring volume: the phone's own, unscaled. */
    public static final int VOLUME_FULL = 100;
    /** Vibration of a sound ring: wait, buzz, pause, buzz, then a long pause – repeated from index 0 until the ring ends (ms). */
    public static final long[] VIBRATION = {0, 400, 250, 400, 1950};
    /** The names of other agents in the line "With: …" are cut here, so a long ring still fits one line. */
    static final int WITH_MAX = 3;

    /** One ring for this phone. */
    public static final class Ring {
        public final String callId;
        /** When the ring ends (ms since the epoch); 0 or past = it is over, the notice goes. */
        public final long until;
        /** The loudness the PC asked of this phone: {@link #SOUND} or {@link #DISPLAY}. */
        public final String alert;
        /** Names of the other agents ringing along; empty for none. */
        public final List<String> with;
        /** False when the PC's device list does not name this phone: no ring (an end signal still clears one). */
        public final boolean forThisPhone;
        /** The agent's volume for a sound ring, 0–100 of the phone's ring volume ({@link #VOLUME_FULL} when the PC said none: an older PC). */
        public final int volume;
        /** The agent's choice to vibrate with a sound ring (true when the PC said none). */
        public final boolean vibrate;

        Ring(String callId, long until, String alert, List<String> with, boolean forThisPhone, int volume, boolean vibrate) {
            this.callId = callId;
            this.until = until;
            this.alert = alert;
            this.with = with;
            this.forThisPhone = forThisPhone;
            this.volume = volume;
            this.vibrate = vibrate;
        }

        /** The same ring on the display only (Telecom refused it, or a cellular call began). */
        public Ring display() { return new Ring(callId, until, DISPLAY, with, forThisPhone, volume, vibrate); }
    }

    /** What the phone says of itself when the ring comes. */
    public static final class Phone {
        public final int sdk;
        /** A cellular call is running or ringing (AudioManager mode IN_CALL / RINGTONE / CALL_SCREENING). */
        public final boolean cellular;
        /** The keyguard is up or the screen is off. */
        public final boolean locked;
        /** Telecom's self-managed account is registered and Telecom says an incoming call is permitted now. */
        public final boolean telecomPermitted;
        /** Android 14+ lets this app show a full-screen call screen (NotificationManager.canUseFullScreenIntent); before: true. */
        public final boolean fullScreenAllowed;
        /** The ringer is on silent (AudioManager.RINGER_MODE_SILENT): nothing to hear, nothing to feel. */
        public final boolean silent;
        /** The ringer is on vibrate (AudioManager.RINGER_MODE_VIBRATE): Android mutes the tone, so the person asked to feel the call. */
        public final boolean ringerVibrate;

        public Phone(int sdk, boolean cellular, boolean locked, boolean telecomPermitted, boolean fullScreenAllowed) {
            this(sdk, cellular, locked, telecomPermitted, fullScreenAllowed, false, false);
        }

        public Phone(int sdk, boolean cellular, boolean locked, boolean telecomPermitted, boolean fullScreenAllowed, boolean silent) {
            this(sdk, cellular, locked, telecomPermitted, fullScreenAllowed, silent, false);
        }

        public Phone(int sdk, boolean cellular, boolean locked, boolean telecomPermitted, boolean fullScreenAllowed, boolean silent, boolean ringerVibrate) {
            this.silent = silent;
            this.ringerVibrate = ringerVibrate;
            this.sdk = sdk;
            this.cellular = cellular;
            this.locked = locked;
            this.telecomPermitted = telecomPermitted;
            this.fullScreenAllowed = fullScreenAllowed;
        }
    }

    /** How the ring shows. */
    public static final class Plan {
        /** {@link #CHANNEL_SOUND} or {@link #CHANNEL_QUIET}. */
        public final String channel;
        /** The ring tone repeats until the notice is touched or its time is over. */
        public final boolean sound;
        /** Android's call machinery: a self-managed Telecom connection rings, answers and holds the call. */
        public final boolean telecom;
        /** Notification.CallStyle.forIncomingCall (Android 12+); older: the plain call notice with Accept and Decline. */
        public final boolean callStyle;
        /** The notice carries a full-screen intent: Android shows the call screen at once on a locked phone. */
        public final boolean fullScreen;
        /** The tone's volume, 0–100 of the phone's ring volume; 0 for a display ring, a ring the agent set to 0 and a phone on silent. */
        public final int volume;
        /** CallRinger vibrates (a sound ring on a phone not on silent, when the agent asked for it or the phone's ringer is on vibrate). */
        public final boolean vibrate;

        Plan(String channel, boolean sound, boolean telecom, boolean callStyle, boolean fullScreen, int volume, boolean vibrate) {
            this.volume = volume;
            this.vibrate = vibrate;
            this.channel = channel;
            this.sound = sound;
            this.telecom = telecom;
            this.callStyle = callStyle;
            this.fullScreen = fullScreen;
        }
    }

    /**
     * The ring of a 'notify' event's `call` object for the phone with `deviceId` (null: not known), or null when it has no usable id.
     * `now` is not needed: the ring's end is its `until`; the caller reads the clock.
     */
    public static Ring parse(Map<String, Object> call, String deviceId) {
        if (call == null) return null;
        String callId = Json.str(call, "id");
        if (callId == null || callId.isEmpty() || !callId.matches("[A-Za-z0-9._~-]{1,200}")) return null;
        String alert = alertOf(Json.str(call, "alert"));
        boolean forThisPhone = true;
        Object devices = call.get("devices");
        if (devices instanceof List && deviceId != null && !deviceId.isEmpty()) {
            forThisPhone = false;
            for (Object entry : (List<?>) devices) {
                if (!(entry instanceof Map)) continue;
                @SuppressWarnings("unchecked") Map<String, Object> row = (Map<String, Object>) entry;
                if (!deviceId.equals(Json.str(row, "device"))) continue;
                forThisPhone = true;
                String own = Json.str(row, "alert");
                if (own != null) alert = alertOf(own);
                break;
            }
        }
        List<String> with = new ArrayList<>();
        Object others = call.get("with");
        if (others instanceof List) {
            for (Object name : (List<?>) others) {
                if (name instanceof String && !((String) name).trim().isEmpty() && with.size() < WITH_MAX) with.add(((String) name).trim());
            }
        }
        return new Ring(callId, Json.num(call, "until", 0), alert, Collections.unmodifiableList(with), forThisPhone, volumeOf(call.get("volume")), !Boolean.FALSE.equals(call.get("vibrate")));
    }

    /** What a calls.live answer says: the ids ringing now, and for each the 'notify' data its ring had (original deadline). */
    public static final class Live {
        public final List<String> ringing = new ArrayList<>();
        public final List<Map<String, Object>> notices = new ArrayList<>();
    }

    /** The ringing calls of a calls.live result, or null when it is none (then nothing is ended on its word). A PC that sends
     *  no `phoneRing` still names what rings. */
    public static Live live(Object result) {
        Object calls = result instanceof Map ? ((Map<?, ?>) result).get("calls") : null;
        if (!(calls instanceof List)) return null;
        Live live = new Live();
        for (Object entry : (List<?>) calls) {
            if (!(entry instanceof Map)) continue;
            @SuppressWarnings("unchecked") Map<String, Object> call = (Map<String, Object>) entry;
            String id = Json.str(call, "callId");
            if (id == null || !"ringing".equals(Json.str(call, "state"))) continue;
            live.ringing.add(id);
            Object ring = call.get("phoneRing");
            if (!(ring instanceof Map)) continue;
            String name = Json.str(call, "agentName"), why = Json.str(call, "why");
            live.notices.add(Json.map("call", ring, "title", (name == null ? "Agent" : name) + " calls", "body", why == null ? "" : why,
                    "conversationId", Json.str(call, "conversationId")));
        }
        return live;
    }

    /** The agent's volume: a number 0–100 (cut to that); absent or not a number = full, as before the agent could choose. */
    static int volumeOf(Object value) {
        if (!(value instanceof Number)) return VOLUME_FULL;
        double v = ((Number) value).doubleValue();
        if (Double.isNaN(v)) return VOLUME_FULL;
        return (int) Math.round(Math.max(0, Math.min(100, v)));
    }

    /** The gain CallRinger puts on its tone: the volume squared, so 50 is clearly softer; on top of the phone's ring volume, never above it. */
    public static float gain(int volume) {
        double v = Math.max(0, Math.min(100, volume)) / 100.0;
        return (float) (v * v);
    }

    /** Absent = sound (an older PC); 'display' = display; any other word = display, never louder than asked. */
    static String alertOf(String word) {
        if (word == null) return SOUND;
        return SOUND.equals(word) ? SOUND : DISPLAY;
    }

    /** Milliseconds this ring still lasts at `now` (at most {@link #RING_MAX_MS}); 0 or less: it is over. */
    public static long left(Ring ring, long now) {
        return Math.min(RING_MAX_MS, ring.until - now);
    }

    /** The decision: channel, Telecom, CallStyle, full screen. */
    public static Plan plan(Ring ring, Phone phone) {
        boolean sound = SOUND.equals(ring.alert) && !phone.cellular; // a cellular call running: display only
        boolean telecom = sound && phone.telecomPermitted && phone.sdk >= 26;
        boolean callStyle = phone.sdk >= 31 && sound; // a display ring has no full-screen intent, so Android refuses CallStyle for it: Accept/Decline as plain actions
        // Android 12+ refuses a CallStyle notice that is neither a foreground service's nor carries a full-screen intent (seen on the
        // emulator, 07.12.2026), so every sound ring carries one where allowed; Android itself shows only a heads-up while the phone is in use.
        boolean fullScreen = sound && phone.fullScreenAllowed;
        // the agent's volume and vibrate only shape a sound ring: a display ring (the person's own "Display only", the night, a cellular call) is silent and still, whatever was asked
        int volume = sound && !phone.silent ? ring.volume : 0;
        // the person's ringer wins over the agent: a phone on vibrate has its tone muted by Android, so the call must still be felt
        boolean vibrate = sound && !phone.silent && (ring.vibrate || phone.ringerVibrate);
        return new Plan(sound ? CHANNEL_SOUND : CHANNEL_QUIET, sound, telecom, callStyle, fullScreen, volume, vibrate);
    }

    /** The place the Accept tap opens: the call's chat, answering this ring with audio ('autoAudio' = the page starts its media leg without a second tap). */
    public static String acceptRoute(String conversationId, String callId) {
        if (conversationId == null || !conversationId.matches("[A-Za-z0-9._~-]{1,200}") || callId == null || !callId.matches("[A-Za-z0-9._~-]{1,200}")) return null;
        return "#/chat/" + conversationId + "?answer=" + callId + "&autoAudio=1";
    }

    /** True when `route` is the Accept route of exactly this call (a chat, answering `callId`): an Accept tap whose ring the app no longer holds (it was killed meanwhile) still opens the call. */
    public static boolean isAcceptRoute(String route, String callId) {
        if (route == null || callId == null || !callId.matches("[A-Za-z0-9._~-]{1,200}")) return false;
        return route.matches("#/chat/[A-Za-z0-9._~-]{1,200}\\?answer=" + java.util.regex.Pattern.quote(callId) + "&autoAudio=1");
    }

    /** A shown ring that was posted while the app was open (quiet in-app channel) moves to the loud call channel with its full-screen
     *  intent once the app has left the screen: neither the app nor the call screen is in front any more (a locked phone, the home screen). */
    public static boolean backgroundNow(boolean posted, boolean postedInApp, boolean appOnScreen, boolean callScreenOnScreen) {
        return posted && postedInApp && !appOnScreen && !callScreenOnScreen;
    }

    /** "With: Avery, Rowan", or null for a ring alone. */
    public static String withLine(List<String> with) {
        if (with == null || with.isEmpty()) return null;
        return "With: " + String.join(", ", with);
    }
}

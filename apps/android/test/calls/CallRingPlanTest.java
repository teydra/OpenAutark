// Owns: host checks of how this phone treats an agent's ring (CallRingPlan; calls rebuild P3, DESIGN §5.7) – the event's call object
// {id, until, alert?, devices?, with?}, the plan's table (alert × API level × cellular call × locked × what Telecom and the full-screen
// permission allow), the Accept route and the "With: …" line – and the wiring that cannot be run here but can be read: the notice keeps
// "AI voice (machine-generated)" on every ring, Decline is calls.decline, the manifest holds the three permissions, the Telecom service and
// the phoneCall service type, the debug hook lives only in the debug source set. Never: claims a notice shows (that needs a phone).
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import java.util.List;
import java.util.Map;

public final class CallRingPlanTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** calls.live after a reconnect: the ringing ids, and each ring's own notice with the original deadline. */
    private static void restored() {
        CallRingPlan.Live live = CallRingPlan.live(call("{\"calls\":[{\"callId\":\"c1\",\"state\":\"ringing\",\"conversationId\":\"ch1\",\"agentName\":\"Ava\",\"why\":\"Build\","
                + "\"phoneRing\":{\"id\":\"c1\",\"until\":50000,\"alert\":\"sound\",\"volume\":40}},"
                + "{\"callId\":\"c2\",\"state\":\"ringing\",\"conversationId\":\"ch2\"},"
                + "{\"callId\":\"c3\",\"state\":\"running\",\"conversationId\":\"ch3\"}]}"));
        check(live.ringing.equals(java.util.Arrays.asList("c1", "c2")), "ringing calls only; one without a notice (an older PC) still counts");
        check(live.notices.size() == 1 && "ch1".equals(live.notices.get(0).get("conversationId")) && "Ava calls".equals(live.notices.get(0).get("title")), "the notice as the event had it");
        @SuppressWarnings("unchecked") Map<String, Object> ring = (Map<String, Object>) live.notices.get(0).get("call");
        CallRingPlan.Ring parsed = CallRingPlan.parse(ring, "phone");
        check(parsed.until == 50000 && CallRingPlan.left(parsed, 20000) == 30000 && parsed.volume == 40, "the original deadline and the agent's volume");
        check(CallRingPlan.live(call("{}")) == null && CallRingPlan.live(null) == null, "no list: nothing is ended on its word");
    }

    /** The number a source has right behind `before`. */
    private static long number(String text, String before) {
        java.util.regex.Matcher at = java.util.regex.Pattern.compile(java.util.regex.Pattern.quote(before) + "([0-9_]+)").matcher(text);
        check(at.find(), "a number stands behind: " + before);
        return Long.parseLong(at.group(1).replace("_", ""));
    }

    private static int count(String text, String part) {
        int n = 0;
        for (int at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length())) n++;
        return n;
    }

    private static Map<String, Object> call(String json) { return Json.object(json); }

    private static final CallRingPlan.Phone UNLOCKED = new CallRingPlan.Phone(34, false, false, true, true);
    private static final CallRingPlan.Phone LOCKED = new CallRingPlan.Phone(34, false, true, true, true);

    public static void main(String[] args) throws Exception {
        restored();
        parsing();
        plans();
        routeAndLine();
        feel();
        wiring();
        System.out.println(assertions + " call-ring assertions passed.");
    }

    private static void parsing() {
        CallRingPlan.Ring plain = CallRingPlan.parse(call("{\"id\":\"call_1\",\"until\":1000}"), "dev_a");
        check(plain != null && "call_1".equals(plain.callId) && plain.until == 1000 && plain.forThisPhone, "a ring of an older PC: id and until");
        check(CallRingPlan.SOUND.equals(plain.alert), "alert absent = sound (older PCs)");
        check(plain.with.isEmpty(), "no 'with' = rings alone");
        check(CallRingPlan.DISPLAY.equals(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"alert\":\"display\"}"), null).alert), "alert 'display'");
        check(CallRingPlan.SOUND.equals(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"alert\":\"sound\"}"), null).alert), "alert 'sound'");
        check(CallRingPlan.DISPLAY.equals(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"alert\":\"LOUD\"}"), null).alert), "a word nobody knows is never louder than 'display'");
        check(CallRingPlan.parse(call("{\"until\":5}"), null) == null && CallRingPlan.parse(call("{\"id\":\"\",\"until\":5}"), null) == null, "no id, no ring");
        check(CallRingPlan.parse(call("{\"id\":\"a'b\",\"until\":5}"), null) == null && CallRingPlan.parse(call("{\"id\":\"a b\",\"until\":5}"), null) == null, "an id a route cannot carry is no ring");
        check(CallRingPlan.parse(null, null) == null, "no call object");

        // devices: this phone rings only when its own id is listed, with that entry's alert
        String devices = "{\"id\":\"c\",\"until\":5,\"alert\":\"sound\",\"devices\":[{\"device\":\"dev_pc\",\"name\":\"PC\",\"alert\":\"display\"},{\"device\":\"dev_ph\",\"name\":\"Phone\",\"alert\":\"sound\"}]}";
        CallRingPlan.Ring mine = CallRingPlan.parse(call(devices), "dev_ph");
        check(mine.forThisPhone && CallRingPlan.SOUND.equals(mine.alert), "listed: its own entry's alert (sound)");
        CallRingPlan.Ring quietEntry = CallRingPlan.parse(call(devices), "dev_pc");
        check(quietEntry.forThisPhone && CallRingPlan.DISPLAY.equals(quietEntry.alert), "listed with 'display': display, whatever the call's own alert says");
        check(!CallRingPlan.parse(call(devices), "dev_other").forThisPhone, "not listed: this phone does not ring");
        check(!CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"devices\":[]}"), "dev_ph").forThisPhone, "an empty list: no phone rings");
        check(CallRingPlan.parse(call(devices), null).forThisPhone, "an id the phone does not know: it rings (a missed call is worse than one ring too many)");
        check(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"alert\":\"display\",\"devices\":[{\"device\":\"dev_ph\",\"name\":\"P\"}]}"), "dev_ph").alert.equals(CallRingPlan.DISPLAY), "an entry without its own alert keeps the call's alert");

        CallRingPlan.Ring with = CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"with\":[\"Paula\",\" Clara \",\"\",7,\"Emil\",\"Leo\"]}"), null);
        check(with.with.equals(List.of("Paula", "Clara", "Emil")), "names trimmed, empty and non-text dropped, at most " + CallRingPlan.WITH_MAX + ": " + with.with);

        check(CallRingPlan.left(plain, 400) == 600 && CallRingPlan.left(plain, 1000) == 0 && CallRingPlan.left(plain, 2000) < 0, "time left");
        CallRingPlan.Ring far = CallRingPlan.parse(call("{\"id\":\"c\",\"until\":10000000}"), null);
        check(CallRingPlan.left(far, 0) == 45_000, "a phone clock behind the PC cannot extend an unanswered ring beyond 45 seconds");
        check(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":0}"), null).until == 0, "until 0 = the ring is over");
    }

    private static CallRingPlan.Ring ring(String alert) {
        return CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5" + (alert == null ? "" : ",\"alert\":\"" + alert + "\"") + "}"), null);
    }

    private static void plans() {
        CallRingPlan.Plan sound = CallRingPlan.plan(ring("sound"), UNLOCKED);
        check(sound.sound && sound.telecom && sound.callStyle && sound.fullScreen, "sound, phone in use: Telecom + CallStyle on 'calls' with the full-screen intent CallStyle needs (Android shows a heads-up while the phone is in use)");
        CallRingPlan.Plan locked = CallRingPlan.plan(ring("sound"), LOCKED);
        check(locked.fullScreen && locked.sound && locked.telecom, "sound, phone locked: full-screen call");
        check(!CallRingPlan.plan(ring("sound"), new CallRingPlan.Phone(34, false, true, true, false)).fullScreen, "sound, locked, but Android 14 withheld the full-screen permission: heads-up only");
        check(CallRingPlan.plan(ring(null), LOCKED).sound, "no alert (an older PC) rings with sound");

        for (CallRingPlan.Phone phone : new CallRingPlan.Phone[] { UNLOCKED, LOCKED }) {
            CallRingPlan.Plan display = CallRingPlan.plan(ring("display"), phone);
            check(!display.sound && !display.telecom && !display.fullScreen, "display: the quiet channel, no Telecom call, never a full-screen takeover");
            check(!display.callStyle, "display: a plain notice with Accept/Decline (CallStyle needs a full-screen intent, which a display ring never carries)");
        }
        CallRingPlan.Plan cellular = CallRingPlan.plan(ring("sound"), new CallRingPlan.Phone(34, true, true, true, true));
        check(!cellular.sound && !cellular.telecom && !cellular.fullScreen, "a cellular call running: display only, no Telecom, no full screen");
        CallRingPlan.Plan refused = CallRingPlan.plan(ring("sound"), new CallRingPlan.Phone(34, false, false, false, true));
        check(refused.sound && !refused.telecom, "Telecom not permitted (no account, no permission): the notice rings alone, with sound");
        CallRingPlan.Plan old = CallRingPlan.plan(ring("sound"), new CallRingPlan.Phone(30, false, true, true, true));
        check(!old.callStyle && old.sound && old.telecom && old.fullScreen, "Android 11: the plain call notice (no CallStyle), the rest as on a newer phone");
        check(!CallRingPlan.plan(ring("sound"), new CallRingPlan.Phone(25, false, false, true, true)).telecom, "below Android 8 there is no self-managed Telecom");
        CallRingPlan.Ring toDisplay = ring("sound").display();
        check(CallRingPlan.DISPLAY.equals(toDisplay.alert) && "c".equals(toDisplay.callId), "Telecom refused: the same ring, display only");
    }

    private static void routeAndLine() throws Exception {
        check("#/chat/ch_1?answer=call_9&autoAudio=1".equals(CallRingPlan.acceptRoute("ch_1", "call_9")), "the Accept route");
        check(PhoneRoutes.valid("#/chat/ch_1?answer=call_9&autoAudio=1") != null, "PhoneRoutes lets the Accept route open");
        for (String bad : new String[] {"#/chat/ch_1?answer=call_9", "#/chat/ch_1?answer=call_9&autoAudio=0", "#/chat/ch_1?answer=a'b&autoAudio=1", "#/chat/ch_1?answer=&autoAudio=1",
                "#/chat/ch_1?autoAudio=1&answer=c", "#/chats?answer=c&autoAudio=1", "#/chat/ch_1?answer=c&autoAudio=1&x=2"}) check(PhoneRoutes.valid(bad) == null, "not a route: " + bad);
        check(PhoneRoutes.place("http://127.0.0.1:47920/#/chat/ch_1?answer=c&autoAudio=1") == null, "a recreated activity never answers again");
        check(CallRingPlan.acceptRoute(null, "c") == null && CallRingPlan.acceptRoute("a b", "c") == null && CallRingPlan.acceptRoute("ch", "c'd") == null, "an id the route cannot carry: no route");
        check("With: Avery".equals(CallRingPlan.withLine(List.of("Avery"))) &&
                "With: Avery, Rowan".equals(CallRingPlan.withLine(List.of("Avery", "Rowan"))), "the With line");
        check(CallRingPlan.withLine(List.of()) == null && CallRingPlan.withLine(null) == null, "nothing for a ring alone");
    }

    private static CallRingPlan.Ring feelRing(String alert, String extra) {
        return CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"alert\":\"" + alert + "\"" + extra + "}"), null);
    }

    /** The agent's own volume and vibrate (call.ring): a sound ring follows them; the person's Display only, the night and a cellular call win; an older PC's ring is as before. */
    private static void feel() {
        CallRingPlan.Plan old = CallRingPlan.plan(ring("sound"), UNLOCKED);
        check(old.volume == 100 && old.vibrate && old.sound, "no volume and no vibrate (an older PC): today's ring – full ring volume, vibrating");
        CallRingPlan.Plan soft = CallRingPlan.plan(feelRing("sound", ",\"volume\":30,\"vibrate\":false"), UNLOCKED);
        check(soft.sound && soft.volume == 30 && !soft.vibrate, "the agent's volume 30 and no vibration reach the plan");
        CallRingPlan.Plan buzz = CallRingPlan.plan(feelRing("sound", ",\"volume\":0,\"vibrate\":true"), UNLOCKED);
        check(buzz.sound && buzz.volume == 0 && buzz.vibrate && buzz.telecom, "volume 0: still a call (Telecom, full screen) that only vibrates");
        check(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"volume\":250}"), null).volume == 100 && CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"volume\":-4}"), null).volume == 0, "a volume outside 0–100 is cut to it");
        check(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"volume\":\"loud\",\"vibrate\":\"no\"}"), null).volume == 100 && CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"volume\":\"loud\",\"vibrate\":\"no\"}"), null).vibrate, "words instead of the numbers: today's ring");
        // Display only (the person's own device setting, the night: the PC says 'display') beats whatever the agent asked
        CallRingPlan.Plan shown = CallRingPlan.plan(feelRing("display", ",\"volume\":100,\"vibrate\":true"), UNLOCKED);
        check(!shown.sound && shown.volume == 0 && !shown.vibrate, "display only: no sound and no vibration, whatever volume and vibrate say");
        String devices = ",\"volume\":90,\"vibrate\":true,\"devices\":[{\"device\":\"dev_ph\",\"name\":\"P\",\"alert\":\"display\"}]";
        CallRingPlan.Plan listed = CallRingPlan.plan(CallRingPlan.parse(call("{\"id\":\"c\",\"until\":5,\"alert\":\"sound\"" + devices + "}"), "dev_ph"), UNLOCKED);
        check(!listed.sound && listed.volume == 0 && !listed.vibrate, "this phone's own entry says display (its Display only setting): silent and still");
        CallRingPlan.Plan cell = CallRingPlan.plan(feelRing("sound", ",\"volume\":80,\"vibrate\":true"), new CallRingPlan.Phone(34, true, false, true, true));
        check(!cell.sound && cell.volume == 0 && !cell.vibrate, "a cellular call running: no ring tone and no buzz");
        CallRingPlan.Plan silent = CallRingPlan.plan(feelRing("sound", ",\"volume\":80,\"vibrate\":true"), new CallRingPlan.Phone(34, false, false, true, true, CallRingPlan.RINGER_SILENT));
        check(silent.sound && silent.volume == 0 && !silent.vibrate, "the phone's ringer on silent: nothing to hear or feel (the call still shows)");
        // the person's ringer wins: on vibrate Android mutes the tone, so the phone buzzes even when the agent said vibrate:false
        CallRingPlan.Phone onVibrate = new CallRingPlan.Phone(34, false, true, true, true, CallRingPlan.RINGER_VIBRATE);
        CallRingPlan.Plan felt = CallRingPlan.plan(feelRing("sound", ",\"volume\":80,\"vibrate\":false"), onVibrate);
        check(felt.sound && felt.vibrate, "ringer on vibrate: the phone buzzes though the agent chose no vibration");
        check(!CallRingPlan.plan(feelRing("sound", ",\"volume\":80,\"vibrate\":false"), UNLOCKED).vibrate, "ringer normal: the agent's no vibration holds");
        check(!CallRingPlan.plan(feelRing("display", ",\"vibrate\":true"), onVibrate).vibrate, "Display only still wins over a phone on vibrate");
        check(!CallRingPlan.plan(feelRing("sound", ",\"vibrate\":true"), new CallRingPlan.Phone(34, true, false, true, true, CallRingPlan.RINGER_VIBRATE)).vibrate, "a cellular call running: no buzz even on vibrate");
        check(!CallRingPlan.plan(feelRing("sound", ",\"vibrate\":true"), new CallRingPlan.Phone(34, false, false, true, true, CallRingPlan.RINGER_SILENT)).vibrate, "silent wins over everything");
        // an Accept tap whose ring the killed app no longer holds still opens the call; only its own route is taken
        String route = CallRingPlan.acceptRoute("ch_1", "call_9");
        check(CallRingPlan.isAcceptRoute(route, "call_9") && !CallRingPlan.isAcceptRoute(route, "call_8") && !CallRingPlan.isAcceptRoute("#/chat/ch_1", "call_9")
                && !CallRingPlan.isAcceptRoute(null, "call_9") && !CallRingPlan.isAcceptRoute("#/chat/ch_1?answer=call_9&autoAudio=1&x=1", "call_9"), "the Accept route of exactly that call");
        // a ring posted while the app was open moves to the loud call channel once the app leaves; not while the call screen is in front, not twice
        check(CallRingPlan.backgroundNow(true, true, false, false), "app left: the in-app ring goes to the background");
        check(!CallRingPlan.backgroundNow(true, true, true, false) && !CallRingPlan.backgroundNow(true, true, false, true), "the app or its call screen in front: it stays");
        check(!CallRingPlan.backgroundNow(true, false, false, false) && !CallRingPlan.backgroundNow(false, true, false, false), "already a background ring, or not shown yet: nothing to move");
        check(CallRingPlan.gain(100) == 1f && CallRingPlan.gain(0) == 0f && CallRingPlan.gain(50) == 0.25f && CallRingPlan.gain(999) == 1f && CallRingPlan.gain(-3) == 0f, "gain: squared, never above 1");
        check(CallRingPlan.VIBRATION.length >= 3 && CallRingPlan.VIBRATION[0] == 0, "the vibration pattern starts at once");
    }

    /** What the device test proves on a phone, as far as the sources can say it. */
    private static void wiring() throws Exception {
        String base = "app/src/main/java/com/teydralab/autark/android/";
        String notice = source(base + "CallNotice.java");
        check(notice.contains("CallVoiceNote.TEXT"), "the machine-voice line stays on every ring notice");
        check(notice.contains("\"calls.decline\""), "Decline is calls.decline");
        check(notice.contains("CallRingPlan.CHANNEL") && source(base + "CallRingPlan.java").contains("\"calls-silent-ring\""), "one ring channel for sound and display-only rings (both silent heads-up, the tone is CallRinger's)");
        check(notice.contains("setFullScreenIntent") && notice.contains("Notification.CallStyle.forIncomingCall"), "CallStyle and the full-screen intent");
        check(notice.indexOf("channel.setSound(null, null)") > 0 && notice.indexOf("channel.enableVibration(false)") > 0, "the quiet channel has neither sound nor vibration");
        check(!notice.contains("RingtoneManager") && !notice.contains("FLAG_INSISTENT") && notice.contains("CallRinger.start(") && notice.contains("CallRinger.stop(") && notice.contains("CallRinger.stopAll()"), "the sound channel is silent: CallRinger starts with the notice and stops with it");
        String ringer = source(base + "CallRinger.java");
        check(ringer.contains("USAGE_NOTIFICATION_RINGTONE") && ringer.contains("R.raw.call_chime") && ringer.contains("CallRingPlan.gain(") && ringer.contains("CallRingPlan.VIBRATION"), "the ringer plays the chime on the ring stream with the plan's gain and vibration");
        check(!ringer.contains("setStreamVolume") && !ringer.contains("adjustStreamVolume"), "the person's system volume is never changed");
        java.io.File chime = new java.io.File(System.getProperty("autark.android"), "app/src/main/res/raw/call_chime.wav");
        check(chime.isFile() && chime.length() > 20_000 && chime.length() < 100_000, "the ring tone file is small (under 100 KB): " + chime.length());
        String manifest = source("app/src/main/AndroidManifest.xml");
        check(!manifest.contains("DebugRingLink") && source("app/src/debug/AndroidManifest.xml").contains(".DebugRingLink"),
                "the RingTest launcher is declared only in debug builds");
        // Upgrades: Android keeps a channel's sound and vibration when it is created again under the same id, so the silent ring channel needs a fresh id
        // and the older ones – created WITH the system ringtone – are deleted, else that ring plays on top of CallRinger (and at volume 0 it still rings).
        java.util.List<String> legacy = java.util.Arrays.asList(CallRingPlan.LEGACY_SOUND_CHANNELS);
        check(!legacy.contains(CallRingPlan.CHANNEL) && legacy.contains("calls-ring") && legacy.contains("calls") && legacy.contains("calls-quiet"), "the ring channel's id is none of the older ones (the old quiet channel included): " + CallRingPlan.CHANNEL);
        check(!notice.contains("\"calls-ring\"") && !notice.contains("\"calls\""), "CallNotice has no channel id of its own: CallRingPlan is the one source");
        String channel = notice.substring(notice.indexOf("private static NotificationChannel channel("));
        channel = channel.substring(0, channel.indexOf("\n    }"));
        check(channel.contains("new NotificationChannel(id,") && channel.contains("channel.setSound(null, null)") && channel.contains("channel.enableVibration(false)"),
                "every call channel is created silent and without vibration (CallRinger plays the tone)");
        check(!channel.contains("if (sound)") && !channel.contains("RingtoneManager") && !channel.contains("setVibrationPattern"), "no branch gives a channel a ringtone or a vibration");
        int deleteAt = notice.indexOf("manager.deleteNotificationChannel(legacy)");
        check(notice.contains("for (String legacy : CallRingPlan.LEGACY_SOUND_CHANNELS)") && deleteAt > 0 && deleteAt < notice.indexOf("manager.createNotificationChannel(channel("),
                "the older ringtone channels are deleted before the silent one is created");
        check(count(notice, "deleteNotificationChannel(") == 1 && count(notice, "createNotificationChannel(") == 1, "one delete loop, one create");
        for (String needed : new String[] {"android.permission.MANAGE_OWN_CALLS", "android.permission.USE_FULL_SCREEN_INTENT", "android.permission.FOREGROUND_SERVICE_PHONE_CALL",
                "android.permission.BIND_TELECOM_CONNECTION_SERVICE", "android.telecom.ConnectionService", "remoteMessaging|microphone|mediaProjection|phoneCall", ".CallConnectionService", ".CallScreen"}) {
            check(manifest.contains(needed), "manifest: " + needed);
        }
        check(source(base + "KeepAlive.java").contains("FOREGROUND_SERVICE_TYPE_PHONE_CALL"), "KeepAlive runs as a phone call");
        String port = source(base + "NativePort.java");
        check(port.contains("case \"call.audioRoute\"") && port.contains("case \"call.audioRoutes\""), "the page's two audio route messages");
        check(source(base + "MainActivity.java").contains("CallSession.accepted(this, accepted)"), "the Accept tap reaches CallSession");
        check(source(base + "CallAudioRoute.java").contains("setCommunicationDevice"), "audio route: Android 12's communication device");
        String route = source(base + "CallAudioRoute.java");
        String loudness = source(base + "CallLoudness.java");
        check(route.contains("MODE_IN_COMMUNICATION") && route.contains("CallLoudness.start(context)") && loudness.contains("volume.arrive("), "a call runs in call mode with a call volume that has a floor");
        check(route.contains("CallLoudness.stop()") && route.indexOf("CallLoudness.stop()") < route.indexOf("MODE_NORMAL);") && loudness.contains("levels.back("), "the call's end gives the phone its own volumes back, before its normal mode");
        String again = route.substring(route.indexOf("synchronized void leaveAgain("));
        check(route.contains("leaveIn(LEAVE_MS, context.getApplicationContext(), audio);") && again.contains("if (started || changed) { CallLoudness.owed(app); return; }") && again.contains("if (!over || ms == LEAVE_MS) leaveIn(Math.min(2 * ms, LEAVE_MAX_MS), app, audio);")
                && again.contains("if (over) leave(audio);") && again.indexOf("if (over) leave(audio);") < again.indexOf("if (over) CallLoudness.owed(app);"), "the route the web view asks for as it closes the call's sound goes too, however late it asks or the phone is back in its normal mode, and then the volumes of the phone's own output go back (2.1.195)");
        check(number(loudness, "PAY_MS = { ") > number(route, "LEAVE_MS = "), "the volumes go back after the route was let go, not before: older Androids would read the loudspeaker's level as the earpiece's (2.1.195)");
        check(loudness.contains("private static long unsettled("), "a look asks whether its output stayed (10.1.7)");
        String looks = loudness.substring(loudness.indexOf("static synchronized void look("), loudness.indexOf("private static long unsettled("));
        String asks = "int output = CallAudioRoute.output(audio, true); long answered = SystemClock.uptimeMillis(); int stream = CallAudioRouteRule.callStream(output), level = audio.getStreamVolume(stream);";
        String unsettled = loudness.substring(loudness.indexOf("private static long unsettled("), loudness.indexOf("private static void call("));
        check(loudness.contains("        settled = new CallAudioRouteRule.Settled();") && unsettled.contains("settled.left(output, asked, answered, Build.VERSION.SDK_INT >= 33 ? SOON_MS : SETTLE_MS)")
                && unsettled.contains("return left == 0 && CallAudioRoute.output(audio, true) != output ? SOON_MS : left;") && !loudness.contains("SystemClock.elapsedRealtime")
                && loudness.contains("MAIN.postAtTime(LOOK, due);"),
                "an output counts once it stayed, on every Android, by the clock its looks come by (10.1.7)");
        check(looks.replaceAll("\\s+", " ").contains(asks + " long left = unsettled(audio, output, now, answered); if (left > 0) { again(left, now); return; } call(audio, output, stream, level);")
                && looks.indexOf("long now = SystemClock.uptimeMillis();") > 0 && looks.indexOf("long now = SystemClock.uptimeMillis();") < looks.indexOf("audio.getMode()")
                && looks.indexOf("long left = unsettled(audio, output, now, answered);") < looks.indexOf("if (left > 0) { again(left, now); return; }")
                && looks.indexOf("if (left > 0) { again(left, now); return; }") < looks.indexOf("            call(audio, output, stream, level);"),
                "a volume is read and set in a call only on an output that stayed (10.1.7)");
        String stops = loudness.substring(loudness.indexOf("static synchronized boolean stop("), loudness.indexOf("static synchronized long last(")).replaceAll(" *//[^\n]*", "").replaceAll("\\s+", " ");
        check(stops.contains("long asked = SystemClock.uptimeMillis(); ours = asked + OURS_MS;") && stops.indexOf("long asked = ") < stops.indexOf("audio.getMode()")
                && stops.contains("int output = CallAudioRoute.output(audio, true); boolean stayed = unsettled(audio, output, asked, SystemClock.uptimeMillis()) == 0;")
                && stops.contains("now = Build.VERSION.SDK_INT < 33 || stayed && !CallAudioRouteRule.builtIn(output); if (stayed && now) pay(audio, true); if (stayed) pay(audio, false);")
                && stops.indexOf("owed(context);") > stops.indexOf("pay(audio, false);") && stops.contains("boolean now = true;") && stops.contains("return now;")
                && stops.indexOf("settled = new CallAudioRouteRule.Settled();") > stops.indexOf("owed(context);"),
                "at the hang-up the phone's own loudspeaker and earpiece wait for last: the web view is switching the sound just then (10.1.7)");
        String resets = route.substring(route.indexOf("static synchronized void reset("), route.indexOf("private static void leave(")).replaceAll("\\s+", " ");
        check(loudness.contains("private static CallAudioRouteRule.Settled settled = new CallAudioRouteRule.Settled();") && resets.contains("boolean paid = CallLoudness.stop();")
                && resets.contains("if (paid) leave(audio); audio.setMode(AudioManager.MODE_NORMAL);"), "until then the call keeps its route; its mode goes at once (10.1.7)");
        String last = loudness.substring(loudness.indexOf("static synchronized long last("), loudness.indexOf("private static boolean over(")).replaceAll("\\s+", " ");
        check(last.contains("Build.VERSION.SDK_INT < 33 || app != null || owing == null ? null") && last.contains("long asked = SystemClock.uptimeMillis(), left = 0;")
                && last.contains("if (!over(audio) || levels.toString().isEmpty()) return 0;") && last.contains("left = give(audio, asked);")
                && last.contains("if (left == 0 && looks > 0 && levels.owes(LOUDSPEAKER) && CallAudioRoute.output(audio, true) != CallAudioRouteRule.BUILTIN_SPEAKER && CallAudioRoute.speaker(audio)) { looks--; left = SOON_MS; }")
                && again.contains("long left = CallLoudness.last();\n            if (left > 0) { MAIN.postDelayed(leaving, left); return; }\n            if (over) leave(audio);"),
                "the outputs get their volumes before the route is let go, and the loudspeaker is asked for again when it is owed (10.1.7)");
        String gives = loudness.substring(loudness.indexOf("private static boolean over("), loudness.indexOf("static synchronized void owed(")).replaceAll("\\s+", " ");
        check(gives.contains("if (!CallAudioRouteRule.free(mode) || SystemClock.uptimeMillis() >= ours) levels.theirs();") && gives.contains("long left = unsettled(audio, output, asked, SystemClock.uptimeMillis());")
                && gives.contains("if (left == 0 && (pay(audio, true) | pay(audio, false))) left = SOON_MS; return left > 0 && looks-- > 0 ? left : 0;")
                && loudness.contains("if (SystemClock.uptimeMillis() >= ours) levels.theirs();\n        AudioManager audio") && loudness.contains("levels.arrived(key, now);")
                && loudness.contains("long left = over ? give(audio, asked) : 0;") && loudness.contains("        busy = false;\n        looks = LOOKS;"),
                "a level counts as given back only when a later look finds it there; until some seconds after the call every level is the call's (10.1.7)");
        check(again.replaceAll(" */\\*[^\n]*?\\*/", "").contains("if (over) leave(audio);\n        } catch (RuntimeException ignored) { }\n        if (over) CallLoudness.owed(app);\n        if (!over || ms == LEAVE_MS) leaveIn(") && again.contains("        boolean over = true;\n        try {"),
                "Android's sound service goes away in the last look: what is owed is asked for all the same (10.1.8)");
        String medias = loudness.substring(loudness.indexOf("private static void media("), loudness.indexOf("private static int write(")).replaceAll(" *//[^\n]*", "").replaceAll("\\s+", " ");
        check(medias.contains("if (got != was) { String key = CallAudioRouteRule.Levels.key(AudioManager.STREAM_MUSIC, output); int before = CallAudioRouteRule.Levels.before(output, was, muted); levels.arrived(key, before); levels.moved(key, before, got); }")
                && medias.contains("levels.theirs(AudioManager.STREAM_MUSIC); pay(audio, false);")
                && stops.contains("app = null; MAIN.removeCallbacks(LOOK); levels.ended(AudioManager.STREAM_MUSIC);") && stops.indexOf("levels.ended(") < stops.indexOf("pay(audio, false);"),
                "the media volume a call sets is the call's until the hang-up, and the person's at once when the voice does not use it (10.1.8)");
        String pays = loudness.substring(loudness.indexOf("private static boolean pay(")).replaceAll(" *//[^\n]*", "").replaceAll("\\s+", " ");
        check(pays.contains("if (!levels.owes(key)) return false; boolean muted = audio.isStreamMute(stream); int now =") && pays.contains("int back = muted ? levels.muted(key) : levels.back(key, now); if (back >= 0) levels.seen(key, write(audio, stream, now, back, false)); return levels.owes(key);"),
                "a 0 read under a mute is not taken for the output's own level (10.1.8)");
        check(loudness.substring(loudness.indexOf("static synchronized void start("), loudness.indexOf("static synchronized void connected(")).contains("load(app);\n        if (SystemClock.uptimeMillis() >= ours) levels.theirs();\n        AudioManager audio = CallAudioRoute.audio(app);\n        if (audio != null) {\n            if (!audio.isStreamMute(AudioManager.STREAM_MUSIC)) levels.heard();"),
                "as a call begins, a 0 an earlier one left owed to the ear is looked at again (10.1.8)");
        check(pays.contains("int now = audio.getStreamVolume(stream); if (CallAudioRoute.output(audio, call) != output) return true; int back =")
                && medias.contains("was = audio.getStreamVolume(AudioManager.STREAM_MUSIC); boolean muted = was == 0 && audio.isStreamMute(AudioManager.STREAM_MUSIC); if (CallAudioRoute.output(audio, false) != output) { again(SOON_MS, now); return; } long wait ="),
                "a level read while the sound was switched to another output is neither borrowed nor given back (10.1.8)");
        String watches = route.substring(route.indexOf("static AudioDeviceCallback watch(")).replaceAll("\\s+", " ");
        check(watches.contains("CallLoudness.owed(context); synchronized (CallAudioRoute.class) { if (CallLoudness.stranded()) leaveIn(LEAVE_MS, watch.app, audio); } return watch;")
                && loudness.contains("return Build.VERSION.SDK_INT >= 33 && app == null && levels != null && levels.owes(LOUDSPEAKER);"), "an app killed right after a hang-up gives the loudspeaker its volume back with its next page (10.1.8)");
        check(number(loudness, "OURS_MS = ") > number(loudness, "PAY_MS = { 1_500, "), "the call's levels stay the call's until the last look after it (10.1.7)");
        String keep = source(base + "KeepAlive.java");
        check(keep.contains("CallAudioRoute.begin(this)") && keep.contains("CallAudioRoute.reset(this)"), "a call's voice begins and ends the call audio (KeepAlive's call hold)");
        check(keep.contains("CallSound.start(this)") && keep.contains("CallSound.stop()") && port.contains("case \"call.sound\"") && source(base + "MainActivity.java").contains("CallSound.mend(\"back\", false)"), "a call's sound is watched while it runs and taken back on return and when the page asks (2.1.152)");
        String sound = source(base + "CallSound.java");
        check(sound.contains("boolean mode = keeper.gone(audio.getMode());") && sound.contains("CallAudioRoute.mode(app);\n        }\n        if (!mode && !CallAudioRouteRule.ours(focused, Build.VERSION.SDK_INT) || !keeper.strayed(CallAudioRoute.strayed(app))) return;") && sound.contains("MAIN.postDelayed(LOOK, CallAudioRouteRule.ModeKeeper.LOOK_MS);") && sound.contains("MAIN.postDelayed(SOON, CallAudioRouteRule.ModeKeeper.SOON_MS);")
                && sound.contains("audio.registerAudioPlaybackCallback(PLAYERS, MAIN);") && sound.contains("audio.registerAudioRecordingCallback(RECORDINGS, MAIN);"), "a call mode that nobody has comes back right after each sound or recording that changes, and at every look, as often as it takes (10.1.6)");
        check(route.contains("switched = device -> { CallSound.moved(); CallLoudness.moved(); changed.run(); };") && sound.contains("static void moved() { keep(); }")
                && sound.contains("CallAudioRoute.look();\n        keep();") && route.contains("if (audio == null || !started || CallConnectionService.accepted() != null) return false;"),
                "a route the web view changed goes back at once, also with the mode in order; Telecom's call and an ended one are left alone (10.1.6)");
        String begin = route.substring(route.indexOf("static synchronized void begin("), route.indexOf("static synchronized void mend("));
        check(begin.contains("keeper = new CallAudioRouteRule.RouteKeeper();") && begin.contains("if (chosen) keeper.sent(true, chosenAt);")
                && begin.indexOf("keeper.sent(true, chosenAt);") > begin.indexOf("keeper = new "), "a headset chosen just before the call starts gets its time to connect: the new call's keeper knows when it was asked for (10.1.6)");
        String mode = route.substring(route.indexOf("static synchronized void mode("), route.indexOf("static synchronized boolean strayed("));
        check(mode.contains("audio.setMode(AudioManager.MODE_IN_COMMUNICATION);") && !mode.contains("go("), "a lost call mode comes back without asking a connecting headset again (10.1.6)");
        String ended = sound.substring(sound.indexOf("static void stop() {"), sound.indexOf("static void connected()"));
        check(ended.contains("MAIN.removeCallbacks(LOOK);") && ended.contains("MAIN.removeCallbacks(SOON);") && ended.contains("coming = false;")
                && ended.contains("audio.unregisterAudioPlaybackCallback(PLAYERS);") && ended.contains("audio.unregisterAudioRecordingCallback(RECORDINGS);"), "after the hang-up nothing sets the call mode again (10.1.6)");
        check(source(base + "MainActivity.java").contains("KeepAlive.voice(this, on, kind, connected, starting)") && keep.contains("if (pageConnected) CallSound.connected(); // a call that already runs")
                && keep.indexOf("if (pageConnected) CallSound.connected();\n        }") > keep.indexOf("CallAudioRoute.begin(this)") && !source(base + "CallSound.java").contains("\"connected\".equals"), "every kind of call voice says that it is up, by one way: KeepAlive (2.1.193)");
        check(port.contains("in.optBoolean(\"starting\")") && port.contains("listener.voiceLive(on, kind, connected, starting);"), "the app hears that a call only starts: its sound waits for the voice (7.1.13; ShareEndsTest plays it through)");
        check(!new java.io.File(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/DebugRing.java").exists()
                && new java.io.File(System.getProperty("autark.android"), "app/src/debug/java/com/teydralab/autark/android/DebugRing.java").exists(), "the test hook lives in the debug source set only");
    }
}

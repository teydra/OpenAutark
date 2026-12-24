// Owns: where a call's sound goes on this phone (calls rebuild P3, DESIGN §5.7): the page's {t:'call.audioRoutes'} is answered
// {t:'call.audioRoutes', routes: ['earpiece'|'speaker'|'bluetooth'…], current}, and {t:'call.audioRoute', route} switches (the answer
// is the same message, with `error` when Android would not). Android 12+ (API 31): setCommunicationDevice among
// getAvailableCommunicationDevices; before it: the speakerphone and Bluetooth SCO switches. A change of the plugged or paired
// devices (AudioDeviceCallback) is pushed to the page again, so its audio picker never shows a route that went. Which device type is
// which route is CallAudioRouteRule (host-tested). The route a call ends on goes back to Android's own choice (reset), and once more a
// moment later: the web view, closing the call's sound, asks for the route it found at the call's start (recorded on Android 16 and 17,
// 23.12.2026: the loudspeaker stayed asked for until the app's process ended, and the earpiece never got its own volume back).
// 09.12.2026 (owner: the agent's voice was far too quiet, and the speaker was a menu away): while a call's voice is live (begin, from
// KeepAlive's call hold) the phone is in MODE_IN_COMMUNICATION, and CallLoudness keeps the volumes of the outputs the call reaches: it
// hears of every switch (moved), starts with begin and gives the phone its own levels back in reset, before the mode and route go; on
// Android 13+ the loudspeaker and the earpiece in leaveAgain, once the web view has closed the sound (24.12.2026, 10.1.7).
// 20.12.2026 (6S3, owner #25 "the speaker button is still there"): a call's first begin with no route chosen yet goes to the
// loudspeaker unless a headset is there (CallAudioRouteRule.startRoute).
// 22.12.2026 (task 2.1.152): another app, or the web view when it closes a microphone, can take the call's mode and route away in the
// middle of a call; mend (CallSound says when) sets both again, the route being the one last chosen here. 24.12.2026 (10.1.6): the
// route also when it went alone, the mode being in order (strayed), at once where Android tells of it.
// 23.12.2026 (2.1.195, owner: the voice came out at the ear, not at the main speaker): a call answered from a ring is Telecom's
// (AutarkConnection). Telecom then owns the phone's sound mode and route, and Android ignores this app's setCommunicationDevice; so the
// route is asked for there (AutarkConnection.route), and its answer (telecom) says where the sound is. Where it belongs, from the
// call's start to its end and as headsets come and go, is CallAudioRouteRule.Plan.
// A watch is no route: nobody holds a call at the wrist, and Android's own calls skip it too.
// Never: records or opens a microphone, or changes a volume (CallLoudness).
package com.teydralab.autark.android;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.telecom.CallAudioState;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class CallAudioRoute {
    private CallAudioRoute() {}

    /** Set once a route was chosen: the end of the call then lets Android choose again. */
    private static volatile boolean changed;
    /** When the person last chose one; before a call's begin it counts for that call only this long. */
    private static long chosenAt;
    private static final long CHOICE_MS = 60_000;
    /** Set while a call's voice is live (begin): the phone is in call mode until reset. */
    private static volatile boolean started;
    /** The route this call was last sent to, by this app or by Telecom; null: Android's own choice, which mend leaves. */
    private static String wanted;
    /** Where this call's sound belongs. */
    private static CallAudioRouteRule.Plan plan = new CallAudioRouteRule.Plan();
    private static CallAudioRouteRule.RouteKeeper keeper = new CallAudioRouteRule.RouteKeeper();
    /** The newest watch: its callback, and what tells its page that the route may have moved. */
    private static AudioDeviceCallback watching;
    private static Runnable moved;
    /** The web view has closed the call's sound this long after the end (0.74 s was the slowest of 36 recorded calls). */
    private static final long LEAVE_MS = 1_000;
    /** During somebody else's long call: looked at this often at least, so the route goes soon after it. */
    private static final long LEAVE_MAX_MS = 30_000;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Runnable leaving;
    /** Set while the loudspeaker is asked for only so that it gets its volume back (speaker): the next call does not begin there for it. */
    private static boolean lent;

    /**
     * The one AudioManager for a call's sound, the app's own and never an activity's or a service's: every context has another one, and
     * until Android 16 a route is let go only by the one that asked for it (recorded on 16, 23.12.2026: the speaker the person had tapped
     * stayed asked for 11 s after the call). It is the web view's too, so what that asks for goes as well.
     */
    static AudioManager audio(Context context) { return context.getApplicationContext().getSystemService(AudioManager.class); }

    /** The outputs a call may use now: Android 12+ names them itself, before it every output device. */
    private static List<AudioDeviceInfo> devices(AudioManager audio) {
        if (Build.VERSION.SDK_INT >= 31) return audio.getAvailableCommunicationDevices();
        List<AudioDeviceInfo> out = new ArrayList<>();
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) out.add(device);
        return out;
    }

    /** The devices without a watch: what is in the person's ear or in the room. */
    private static List<AudioDeviceInfo> withoutWatch(List<AudioDeviceInfo> devices) {
        List<AudioDeviceInfo> out = new ArrayList<>();
        for (AudioDeviceInfo device : devices) if (!CallAudioRouteRule.watch(device.getProductName())) out.add(device);
        return out;
    }

    private static List<Integer> types(List<AudioDeviceInfo> devices) {
        List<Integer> types = new ArrayList<>();
        for (AudioDeviceInfo device : devices) types.add(device.getType());
        return types;
    }

    /** What Telecom says about the running call's sound; null when it has no call of ours, or said nothing yet. */
    @SuppressWarnings("deprecation")
    private static CallAudioState telecomState() {
        AutarkConnection call = CallConnectionService.accepted();
        return call == null ? null : call.getCallAudioState();
    }

    /** True when the only Bluetooth device a call could use is a watch. */
    private static boolean onlyWatch(AudioManager audio) {
        List<AudioDeviceInfo> all = devices(audio);
        int air = CallAudioRouteRule.AIR;
        return (CallAudioRouteRule.headsets(types(all)) & air) != 0 && (CallAudioRouteRule.headsets(types(withoutWatch(all))) & air) == 0;
    }

    private static List<String> available(AudioManager audio) {
        CallAudioState telecom = telecomState();
        List<String> routes = telecom != null ? CallAudioRouteRule.telecomRoutes(telecom.getSupportedRouteMask()) : CallAudioRouteRule.routes(types(withoutWatch(devices(audio))));
        if (telecom != null && onlyWatch(audio)) routes.remove(CallAudioRouteRule.BLUETOOTH);
        if (routes.isEmpty()) { routes.add(CallAudioRouteRule.SPEAKER); } // every phone has a speaker, even when Android lists nothing
        return routes;
    }

    @SuppressWarnings("deprecation")
    private static String current(AudioManager audio, List<String> routes) {
        CallAudioState telecom = telecomState();
        List<String> on = telecom == null ? new ArrayList<>() : CallAudioRouteRule.telecomRoutes(telecom.getRoute());
        if (!on.isEmpty()) return on.get(0);
        int communication = -1;
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo device = audio.getCommunicationDevice();
            if (device != null) communication = device.getType();
        }
        return CallAudioRouteRule.current(communication, audio.isSpeakerphoneOn(), audio.isBluetoothScoOn(), routes);
    }

    /**
     * The device type the call's sound comes out of now, or with `call` false what plays as media: Android 13+ says it, before it the
     * route does. In a call media goes where the call goes, also outside this app's hand (AOSP's audio policy, Engine.cpp).
     */
    static int output(AudioManager audio, boolean call) {
        if (Build.VERSION.SDK_INT >= 33) {
            int usage = call ? AudioAttributes.USAGE_VOICE_COMMUNICATION : AudioAttributes.USAGE_MEDIA;
            int output = CallAudioRouteRule.output(types(audio.getAudioDevicesForAttributes(new AudioAttributes.Builder().setUsage(usage).build())));
            if (output != 0) return output;
        }
        if (audio.getMode() == AudioManager.MODE_NORMAL) return CallAudioRouteRule.idleOutput(call, types(Arrays.asList(audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS))));
        AudioDeviceInfo device = Build.VERSION.SDK_INT >= 31 ? audio.getCommunicationDevice() : null;
        return device != null ? device.getType() : CallAudioRouteRule.outputOf(current(audio, available(audio)), types(devices(audio)));
    }

    /** {t:'call.audioRoutes', routes, current}, plus `error` (a sentence) when `error` is not null. */
    static JSONObject message(Context context, String error) {
        JSONObject out = new JSONObject();
        AudioManager audio = audio(context);
        try {
            out.put("t", "call.audioRoutes");
            if (audio == null) return out.put("routes", new JSONArray()).put("current", JSONObject.NULL).put("error", error == null ? "No audio service." : error);
            List<String> routes = available(audio);
            out.put("routes", new JSONArray(routes)).put("current", current(audio, routes));
            if (error != null) out.put("error", error);
        } catch (JSONException ignored) { /* fixed keys and strings */ }
        return out;
    }

    /** The page asked for `route`, the person's choice; the answer is {@link #message}, and with Telecom another one once it switched. */
    static synchronized JSONObject set(Context context, String route) {
        AudioManager audio = audio(context);
        if (audio == null || !CallAudioRouteRule.valid(route)) return message(context, "Unknown route.");
        if (!available(audio).contains(route)) return message(context, "This phone has no " + route + " now.");
        boolean done = go(audio, route, true);
        if (done) { plan.choose(route); chosenAt = SystemClock.elapsedRealtime(); }
        return message(context, done ? null : "Android did not switch to " + route + ".");
    }

    /** Sends the call's sound to `route`, `anew` or back to it; false when the phone has none now or Android would not. */
    @SuppressWarnings("deprecation")
    private static boolean go(AudioManager audio, String route, boolean anew) {
        if (!available(audio).contains(route)) return false;
        keeper.sent(anew, SystemClock.elapsedRealtime());
        AutarkConnection telecom = CallConnectionService.accepted();
        if (telecom != null) {
            telecom.route(route);
        } else if (Build.VERSION.SDK_INT >= 31) {
            List<AudioDeviceInfo> devices = withoutWatch(devices(audio));
            int at = CallAudioRouteRule.deviceFor(route, types(devices));
            if (at < 0 || !audio.setCommunicationDevice(devices.get(at))) return false;
        } else {
            boolean bluetooth = CallAudioRouteRule.BLUETOOTH.equals(route);
            audio.setSpeakerphoneOn(CallAudioRouteRule.SPEAKER.equals(route));
            if (bluetooth) { audio.startBluetoothSco(); audio.setBluetoothScoOn(true); }
            else { audio.setBluetoothScoOn(false); audio.stopBluetoothSco(); }
        }
        changed = true;
        wanted = route;
        CallLoudness.moved();
        return true;
    }

    /** Telecom says where the running call's sound is now, by its number of the route. */
    static synchronized void telecom(Context context, int route) {
        AudioManager audio = audio(context);
        if (audio == null || !started) return;
        try {
            String next = plan.telecom(route, onlyWatch(audio), SystemClock.elapsedRealtime());
            List<String> on = CallAudioRouteRule.telecomRoutes(route);
            if (next != null) go(audio, next, true);
            else if (!on.isEmpty()) { wanted = on.get(0); CallLoudness.moved(); }
        } catch (RuntimeException ignored) { /* the audio service went */ }
        if (moved != null) moved.run();
    }

    /** An output device came or went during a call: the sound goes where it belongs now. */
    private static synchronized void devicesChanged(Context context) {
        AudioManager audio = audio(context);
        if (audio == null || !started) return;
        try {
            String next = plan.devices(types(withoutWatch(devices(audio))), SystemClock.elapsedRealtime());
            if (next != null) go(audio, next, true);
        } catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /**
     * A call's voice went live: the phone is in call mode (the volume keys change the call volume, the earpiece and the speaker switch
     * apply) and CallLoudness keeps the volumes. Without the mode the speaker switch of API < 31 did nothing and the voice stayed at
     * Android's low default call volume.
     */
    static synchronized void begin(Context context) {
        AudioManager audio = audio(context);
        if (audio == null) return;
        try {
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            CallLoudness.start(context);
            if (!started) {
                started = true;
                keeper = new CallAudioRouteRule.RouteKeeper();
                long now = SystemClock.elapsedRealtime();
                boolean chosen = changed && now - chosenAt < CHOICE_MS;
                if (chosen) keeper.sent(true, chosenAt); // a headset chosen a moment ago is still connecting
                else { plan = new CallAudioRouteRule.Plan(); wanted = null; }
                String start = plan.begin(types(withoutWatch(devices(audio))), now);
                if (start != null && !chosen) go(audio, start, true);
                else if (lent && !chosen) leave(audio); // a headset is there: Android's own choice again
            }
            CallLoudness.moved();
        } catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /** The call's mode and its chosen route again, where something else took them; nothing while a phone call has the sound. */
    static synchronized void mend(Context context) {
        AudioManager audio = audio(context);
        if (audio == null || !started) return;
        try {
            if (!CallAudioRouteRule.free(audio.getMode())) return;
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            List<String> routes = available(audio);
            if (CallAudioRouteRule.lost(wanted, current(audio, routes), routes)) go(audio, wanted, false);
        } catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /** The call mode alone, when nobody has it: whether the route goes back too is strayed's to say (a headset may be connecting). */
    static synchronized void mode(Context context) {
        AudioManager audio = audio(context);
        if (audio == null || !started) return;
        try { audio.setMode(AudioManager.MODE_IN_COMMUNICATION); }
        catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /** True when the running call left its route and mend is to send it back. Telecom's route is Telecom's, a phone call's the phone's. */
    static synchronized boolean strayed(Context context) {
        AudioManager audio = audio(context);
        if (audio == null || !started || CallConnectionService.accepted() != null) return false;
        try {
            List<String> routes = available(audio);
            return CallAudioRouteRule.free(audio.getMode()) && keeper.strayed(wanted, current(audio, routes), routes, SystemClock.elapsedRealtime());
        } catch (RuntimeException ignored) { return false; /* the audio service went */ }
    }

    /** CallSound's regular look begins. */
    static synchronized void look() { keeper.look(); }

    /** The route the call is on now. */
    static String route(Context context) {
        AudioManager audio = audio(context);
        return audio == null ? "" : current(audio, available(audio));
    }

    /** The routes the call may use now, in one line for the log. */
    static String routes(Context context) {
        AudioManager audio = audio(context);
        return audio == null ? "" : String.join(" ", available(audio));
    }

    /**
     * The call ended: the phone's own volumes first, while the sound is still where the call had it; then Android chooses route and mode
     * again. When the volumes could not go back yet, the route waits for leaveAgain.
     */
    static synchronized void reset(Context context) {
        boolean paid = CallLoudness.stop();
        if (!changed && !started) return;
        changed = false;
        started = false;
        wanted = null;
        plan = new CallAudioRouteRule.Plan();
        AudioManager audio = audio(context);
        if (audio == null) return;
        try {
            if (paid) leave(audio);
            audio.setMode(AudioManager.MODE_NORMAL);
        } catch (RuntimeException ignored) { /* the audio service went */ }
        leaveIn(LEAVE_MS, context.getApplicationContext(), audio);
    }

    /** This app asks for no route any more. */
    @SuppressWarnings("deprecation")
    private static void leave(AudioManager audio) {
        lent = false;
        if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
        else { audio.setSpeakerphoneOn(false); audio.setBluetoothScoOn(false); audio.stopBluetoothSco(); }
    }

    /** After a call the sound goes to the loudspeaker once more, for CallLoudness.last; leave takes it back. False: Android would not. */
    static boolean speaker(AudioManager audio) {
        if (Build.VERSION.SDK_INT < 31) return false;
        List<AudioDeviceInfo> devices = devices(audio);
        int at = CallAudioRouteRule.deviceFor(CallAudioRouteRule.SPEAKER, types(devices));
        if (at < 0 || !audio.setCommunicationDevice(devices.get(at))) return false;
        lent = true;
        return true;
    }

    private static void leaveIn(long ms, Context app, AudioManager audio) {
        if (leaving != null) MAIN.removeCallbacks(leaving);
        leaving = () -> leaveAgain(ms, app, audio);
        MAIN.postDelayed(leaving, ms);
    }

    /**
     * What the web view asked for after reset goes too, unless a call began or a route was chosen since, and then the output the phone
     * returns to gets its volumes. Looked at again after twice the time: once in any case, because the web view can be later than the first
     * look, and as long as the phone is not back in its normal mode (a slow end, or somebody else's call). The output in use until then gets
     * its volumes first: Android sets a level only where the sound is.
     */
    private static synchronized void leaveAgain(long ms, Context app, AudioManager audio) {
        if (started || changed) { CallLoudness.owed(app); return; }
        boolean over = true;
        try {
            over = audio.getMode() == AudioManager.MODE_NORMAL;
            long left = CallLoudness.last();
            if (left > 0) { MAIN.postDelayed(leaving, left); return; }
            if (over) leave(audio);
        } catch (RuntimeException ignored) { /* the audio service went: what is owed is asked for all the same */ }
        if (over) CallLoudness.owed(app);
        if (!over || ms == LEAVE_MS) leaveIn(Math.min(2 * ms, LEAVE_MAX_MS), app, audio);
    }

    /** A page's watch: devices that come and go, and on Android 12+ (`switched`) the call's device, whoever changed it. */
    private static final class Watch extends AudioDeviceCallback {
        private final Context app;
        private final Runnable changed;
        private Object switched;

        Watch(Context app, Runnable changed) { this.app = app; this.changed = changed; }

        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) { cameOrWent(); }
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) { cameOrWent(); }

        private void cameOrWent() {
            devicesChanged(app);
            CallLoudness.owed(app);
            changed.run();
        }
    }

    /**
     * `changed` runs on `handler` whenever an output device comes or goes and when the call moved to another; the returned callback goes to
     * {@link #unwatch}. A new page is also when the volumes a killed app left behind go back (CallLoudness.owed, and as after a call when
     * the loudspeaker is among them).
     */
    static AudioDeviceCallback watch(Context context, Handler handler, Runnable changed) {
        AudioManager audio = audio(context);
        if (audio == null) return null;
        Watch watch = new Watch(context.getApplicationContext(), changed);
        watching = watch;
        moved = changed;
        audio.registerAudioDeviceCallback(watch, handler);
        if (Build.VERSION.SDK_INT >= 31) {
            AudioManager.OnCommunicationDeviceChangedListener switched = device -> { CallSound.moved(); CallLoudness.moved(); changed.run(); };
            audio.addOnCommunicationDeviceChangedListener(handler::post, switched);
            watch.switched = switched;
        }
        CallLoudness.owed(context);
        synchronized (CallAudioRoute.class) { if (CallLoudness.stranded()) leaveIn(LEAVE_MS, watch.app, audio); }
        return watch;
    }

    static void unwatch(Context context, AudioDeviceCallback callback) {
        if (watching == callback) { watching = null; moved = null; }
        AudioManager audio = callback == null ? null : audio(context);
        if (audio == null) return;
        audio.unregisterAudioDeviceCallback(callback);
        if (Build.VERSION.SDK_INT >= 31 && callback instanceof Watch && ((Watch) callback).switched != null) {
            audio.removeOnCommunicationDeviceChangedListener((AudioManager.OnCommunicationDeviceChangedListener) ((Watch) callback).switched);
        }
    }
}

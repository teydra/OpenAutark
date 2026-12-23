// Owns: where a call's sound goes on this phone (calls rebuild P3, DESIGN §5.7): the page's {t:'call.audioRoutes'} is answered
// {t:'call.audioRoutes', routes: ['earpiece'|'speaker'|'bluetooth'…], current}, and {t:'call.audioRoute', route} switches (the answer
// is the same message, with `error` when Android would not). Android 12+ (API 31): setCommunicationDevice among
// getAvailableCommunicationDevices; before it: the speakerphone and Bluetooth SCO switches. A change of the plugged or paired
// devices (AudioDeviceCallback) is pushed to the page again, so its audio picker never shows a route that went. Which device type is
// which route is CallAudioRouteRule (host-tested). The route a call ends on goes back to Android's own choice (reset).
// 09.12.2026 (owner: the agent's voice was far too quiet, and the speaker was a menu away): while a call's voice is live (begin, from
// KeepAlive's call hold) the phone is in MODE_IN_COMMUNICATION and the call stream (the one the volume keys then change) is lifted to
// its route's floor (CallAudioRouteRule.volumeFor) on the call's first arrival on each route. The call stream is the phone's own call
// volume: the level before the call comes back in reset (CallAudioRouteRule.CallVolume), so his normal phone calls stay as he set them.
// 20.12.2026 (6S3, owner #25 "the speaker button is still there"): a call's first begin with no route chosen yet goes to the
// loudspeaker unless a Bluetooth device or a wired/USB headset is there (CallAudioRouteRule.startRoute); the in-call screen has no
// separate speaker button any more – the route stays in its Audio menu.
// 22.12.2026 (task 2.1.152): another app, or the web view when it closes a microphone, can take the call's mode and route away in the
// middle of a call; mend (CallSound says when) sets both again, the route being the one last chosen here.
// Never: records or opens a microphone, or lowers the volume during a call.
package com.teydralab.autark.android;

import android.content.Context;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class CallAudioRoute {
    private CallAudioRoute() {}

    /** Set once a route was chosen: the end of the call then lets Android choose again. */
    private static volatile boolean changed;
    /** Set while a call's voice is live (begin): the phone is in call mode until reset. */
    private static volatile boolean started;
    /** The route this call was last sent to; null: Android's own choice (a headset was there), which mend leaves. */
    private static String wanted;
    /** The call's volume from its first begin or route switch until reset: the level to give back, and the routes already lifted. */
    private static CallAudioRouteRule.CallVolume volume;

    /** The outputs a call may use now: Android 12+ names them itself, before it every output device. */
    private static List<AudioDeviceInfo> devices(AudioManager audio) {
        if (Build.VERSION.SDK_INT >= 31) return audio.getAvailableCommunicationDevices();
        List<AudioDeviceInfo> out = new ArrayList<>();
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) out.add(device);
        return out;
    }

    private static List<Integer> types(AudioManager audio) {
        List<Integer> types = new ArrayList<>();
        for (AudioDeviceInfo device : devices(audio)) types.add(device.getType());
        return types;
    }

    private static List<String> available(AudioManager audio) {
        List<String> routes = CallAudioRouteRule.routes(types(audio));
        if (routes.isEmpty()) { routes.add(CallAudioRouteRule.SPEAKER); } // every phone has a speaker, even when Android lists nothing
        return routes;
    }

    @SuppressWarnings("deprecation")
    private static String current(AudioManager audio, List<String> routes) {
        int communication = -1;
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo device = audio.getCommunicationDevice();
            if (device != null) communication = device.getType();
        }
        return CallAudioRouteRule.current(communication, audio.isSpeakerphoneOn(), audio.isBluetoothScoOn(), routes);
    }

    /** {t:'call.audioRoutes', routes, current}, plus `error` (a sentence) when `error` is not null. */
    static JSONObject message(Context context, String error) {
        JSONObject out = new JSONObject();
        AudioManager audio = context.getSystemService(AudioManager.class);
        try {
            out.put("t", "call.audioRoutes");
            if (audio == null) return out.put("routes", new JSONArray()).put("current", JSONObject.NULL).put("error", error == null ? "No audio service." : error);
            List<String> routes = available(audio);
            out.put("routes", new JSONArray(routes)).put("current", current(audio, routes));
            if (error != null) out.put("error", error);
        } catch (JSONException ignored) { /* fixed keys and strings */ }
        return out;
    }

    /** The page asked for `route`; the answer is {@link #message}. */
    @SuppressWarnings("deprecation")
    static synchronized JSONObject set(Context context, String route) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        if (audio == null || !CallAudioRouteRule.valid(route)) return message(context, "Unknown route.");
        if (!available(audio).contains(route)) return message(context, "This phone has no " + route + " now.");
        boolean done;
        if (Build.VERSION.SDK_INT >= 31) {
            done = false;
            for (AudioDeviceInfo device : audio.getAvailableCommunicationDevices()) {
                if (route.equals(CallAudioRouteRule.routeOf(device.getType()))) { done = audio.setCommunicationDevice(device); break; }
            }
        } else {
            boolean bluetooth = CallAudioRouteRule.BLUETOOTH.equals(route);
            audio.setSpeakerphoneOn(CallAudioRouteRule.SPEAKER.equals(route));
            if (bluetooth) { audio.startBluetoothSco(); audio.setBluetoothScoOn(true); }
            else { audio.setBluetoothScoOn(false); audio.stopBluetoothSco(); }
            done = true;
        }
        if (done) {
            changed = true;
            wanted = route;
            try { arrive(audio, route); } catch (RuntimeException ignored) { /* volume not allowed now: the route still switched */ }
        }
        return message(context, done ? null : "Android did not switch to " + route + ".");
    }

    /**
     * A call's voice went live: the phone is in call mode (the sound is the call stream – the volume keys change it, the earpiece and
     * the speaker switch apply) and the call starts at least at its route's floor. Without the mode the speaker switch of API < 31
     * did nothing and the voice stayed at Android's low default call volume.
     */
    static synchronized void begin(Context context) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        if (audio == null) return;
        try {
            boolean first = !started && !changed;
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            started = true;
            String start = first ? CallAudioRouteRule.startRoute(types(audio)) : null;
            if (start != null && !start.equals(current(audio, available(audio)))) { set(context, start); return; } // set lifts the volume too
            arrive(audio, current(audio, available(audio)));
        } catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /** The call's mode and its chosen route again, where something else took them; nothing while a phone call has the sound. */
    static synchronized void mend(Context context) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        if (audio == null || !started) return;
        try {
            if (!CallAudioRouteRule.free(audio.getMode())) return;
            audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            List<String> routes = available(audio);
            if (CallAudioRouteRule.lost(wanted, current(audio, routes), routes)) set(context, wanted);
        } catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /** The route the call is on now. */
    static String route(Context context) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        return audio == null ? "" : current(audio, available(audio));
    }

    /**
     * The call arrived on `route`: the first time on it, the call stream is raised to its floor (never lowered). The level before the
     * call is kept the first time any route is reached, for reset.
     */
    private static void arrive(AudioManager audio, String route) {
        int now = audio.getStreamVolume(AudioManager.STREAM_VOICE_CALL);
        if (volume == null) volume = new CallAudioRouteRule.CallVolume(now);
        int next = volume.arrive(route, now, audio.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL));
        if (next >= 0) audio.setStreamVolume(AudioManager.STREAM_VOICE_CALL, next, 0);
    }

    /** The call ended: the call volume the phone had before it, and Android chooses the route and the mode again. */
    @SuppressWarnings("deprecation")
    static synchronized void reset(Context context) {
        if (!changed && !started && volume == null) return;
        CallAudioRouteRule.CallVolume was = volume;
        changed = false;
        started = false;
        wanted = null;
        volume = null;
        AudioManager audio = context.getSystemService(AudioManager.class);
        if (audio == null) return;
        if (was != null) {
            try {
                if (audio.getStreamVolume(AudioManager.STREAM_VOICE_CALL) != was.before()) audio.setStreamVolume(AudioManager.STREAM_VOICE_CALL, was.before(), 0);
            } catch (RuntimeException ignored) { /* volume not allowed now (Do Not Disturb): the mode still goes back */ }
        }
        try {
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
            else { audio.setSpeakerphoneOn(false); audio.setBluetoothScoOn(false); audio.stopBluetoothSco(); }
            audio.setMode(AudioManager.MODE_NORMAL);
        } catch (RuntimeException ignored) { /* the audio service went */ }
    }

    /** `changed` runs on `handler` whenever an output device comes or goes; the returned callback goes to {@link #unwatch}. */
    static AudioDeviceCallback watch(Context context, Handler handler, Runnable changed) {
        AudioManager audio = context.getSystemService(AudioManager.class);
        if (audio == null) return null;
        AudioDeviceCallback callback = new AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) { changed.run(); }
            @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) { changed.run(); }
        };
        audio.registerAudioDeviceCallback(callback, handler);
        return callback;
    }

    static void unwatch(Context context, AudioDeviceCallback callback) {
        AudioManager audio = callback == null ? null : context.getSystemService(AudioManager.class);
        if (audio != null) audio.unregisterAudioDeviceCallback(callback);
    }
}

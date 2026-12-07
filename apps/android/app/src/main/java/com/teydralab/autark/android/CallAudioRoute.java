// Owns: where a call's sound goes on this phone (calls rebuild P3, DESIGN §5.7): the page's {t:'call.audioRoutes'} is answered
// {t:'call.audioRoutes', routes: ['earpiece'|'speaker'|'bluetooth'…], current}, and {t:'call.audioRoute', route} switches (the answer
// is the same message, with `error` when Android would not). Android 12+ (API 31): setCommunicationDevice among
// getAvailableCommunicationDevices; before it: the speakerphone and Bluetooth SCO switches. A change of the plugged or paired
// devices (AudioDeviceCallback) is pushed to the page again, so its audio picker never shows a route that went. Which device type is
// which route is CallAudioRouteRule (host-tested). The route a call ends on goes back to Android's own choice (reset).
// Never: records, opens a microphone, or changes the volume.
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

    /** The outputs a call may use now: Android 12+ names them itself, before it every output device. */
    private static List<AudioDeviceInfo> devices(AudioManager audio) {
        if (Build.VERSION.SDK_INT >= 31) return audio.getAvailableCommunicationDevices();
        List<AudioDeviceInfo> out = new ArrayList<>();
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) out.add(device);
        return out;
    }

    private static List<String> available(AudioManager audio) {
        List<Integer> types = new ArrayList<>();
        for (AudioDeviceInfo device : devices(audio)) types.add(device.getType());
        List<String> routes = CallAudioRouteRule.routes(types);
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
    static JSONObject set(Context context, String route) {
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
        if (done) changed = true;
        return message(context, done ? null : "Android did not switch to " + route + ".");
    }

    /** The call ended: Android chooses the route again. */
    @SuppressWarnings("deprecation")
    static void reset(Context context) {
        if (!changed) return;
        changed = false;
        AudioManager audio = context.getSystemService(AudioManager.class);
        if (audio == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice();
            else { audio.setSpeakerphoneOn(false); audio.setBluetoothScoOn(false); audio.stopBluetoothSco(); }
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

package com.teydralab.autark.android.shell;

// "Full access": this company's agents on linked PCs work on the phone with the rights of Android's own debugging, over the
// link the app already has (op `shell` of phoneUse.request; the contract is in apps/desktop/src/shared/api/methods-phone.ts).
// Owns: what a PC may ask and what it hears, the open adb streams of each company's link and their end, the notification when
// the person is needed, and taking everything back when the last company is switched off.
// Never: works while phone use is off, while agents may not use this phone (AgentsHere) or without the person's switch in
// ShellSetup; all are looked at on every request.

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.util.Base64;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.PhoneUseAsk;
import com.teydralab.autark.android.UpdatePhoneGate;
import com.teydralab.autark.android.phoneuse.UseConsent;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class FullAccess {
    private static final int NOTICE = 4112, NOTICE_GROUP = 4114, MOST_STREAMS = 16;
    /** The PC waits 25 seconds for this answer, an older one 20 (STATE_MS in app-shell.ts): the way there and back needs the rest. */
    private static final long COMES_MS = 17_000;
    private static final String OFF = "Full access is off on this phone.", FORGOTTEN = "Android has forgotten Autark. Tap to pair it again.";
    private static final Map<String, ShellStream> OPEN = new ConcurrentHashMap<>();
    private static volatile long ended;
    /** For what may take seconds; reads and writes answer from their stream's own threads. */
    private static final ExecutorService WORK = Executors.newFixedThreadPool(4, run -> {
        Thread thread = new Thread(run, "full-access-ask");
        thread.setDaemon(true);
        return thread;
    });

    private FullAccess() { }

    /** Android 12 is the first that lets an app pair with its adbd; debugging belongs to the phone's first user. */
    public static boolean available(Context context) {
        return Build.VERSION.SDK_INT >= 31 && Process.myUid() < 100_000 && UseConsent.available(context);
    }

    public static void open(Activity activity, String device) {
        if (available(activity) && device != null) activity.startActivity(ShellSetup.intent(activity, device));
    }

    private static boolean may(Context context, String device) {
        return available(context) && ShellState.granted(context, device) && UseService.current() != null && UseConsent.agreed(context) && AgentsHere.screen(context);
    }

    /** When a PC last worked on this phone this way, in ms since the phone started, now while a connection of it is open; 0: never yet. */
    public static long used() { return OPEN.isEmpty() ? ended : SystemClock.elapsedRealtime(); }

    // ---------------------------------------------------------------- what a PC asks

    /** One request (the link's thread, so nothing here waits). */
    public static void request(Context context, String device, Map<String, Object> request, PageLink.Reply reply) {
        Object input = request.get("args");
        @SuppressWarnings("unchecked") Map<String, Object> args = input instanceof Map ? (Map<String, Object>) input : Json.map();
        String what = String.valueOf(Json.str(args, "do")), stream = Json.str(args, "stream");
        if (!may(context, device)) {
            end(device);
            if (!AgentsHere.screen(context)) reply.error("off", AgentsHere.refusal(context)); // the person's no in its own words
            else if (what.equals("state")) reply.result(Json.map("state", available(context) ? "off" : "none")); else reply.error("off", OFF);
            return;
        }
        if (what.equals("state")) { WORK.execute(() -> state(context, device, reply)); return; }
        if (stream == null || stream.isEmpty()) { reply.error("bad_request", "No stream."); return; }
        String key = device + "/" + System.identityHashCode(reply.peer()) + "/" + stream; // two PCs never meet in one stream
        if (what.equals("open")) { WORK.execute(() -> opened(context, device, key, reply)); return; }
        ShellStream there = OPEN.get(key);
        if (what.equals("close")) { if (there != null) there.close(); reply.result(Json.map()); return; }
        if (!what.equals("read") && !what.equals("write")) { reply.error("bad_request", "Unknown step."); return; }
        if (there == null) { reply.result(Json.map("end", true)); return; }
        long seq = Json.num(args, "seq", -1);
        if (what.equals("read")) { there.read(seq, Json.num(args, "waitMs", 0), answer(reply)); return; }
        byte[] data;
        try { data = Base64.decode(String.valueOf(Json.str(args, "data")), Base64.DEFAULT); }
        catch (IllegalArgumentException broken) { data = null; }
        if (data == null || data.length > ShellStream.MOST) { there.close(); reply.error("bad_request", "That is no piece of a stream."); return; }
        there.write(seq, data, answer(reply));
    }

    private static ShellStream.Answer answer(PageLink.Reply reply) {
        return new ShellStream.Answer() {
            @Override public void ok(byte[] data) { reply.result(data == null ? Json.map() : Json.map("data", Base64.encodeToString(data, Base64.NO_WRAP))); }
            @Override public void ended() { reply.result(Json.map("end", true)); }
        };
    }

    private static void state(Context context, String device, PageLink.Reply reply) {
        if (ShellReturn.need(context, COMES_MS)) { reply.result(Json.map("state", "on", "sdk", Build.VERSION.SDK_INT)); return; }
        ShellWhy why = ShellReturn.why();
        if (why == ShellWhy.PAIR) ask(context, device, FORGOTTEN);
        else if (why == ShellWhy.SETUP) ask(context, device, "An AI agent needs it, and debugging is off. Tap to switch it on again.");
        else if (why == ShellWhy.TAP || why == ShellWhy.ELSEWHERE || why == ShellWhy.SILENT || why == ShellWhy.LOST || why == ShellWhy.HAND) ask(context, device, "An AI agent needs it. Tap to connect again.");
        reply.result(Json.map("state", "waiting", "why", why(why)));
    }

    /** For the agent, who tells the person or goes on without. */
    private static String why(ShellWhy why) {
        String ended = "Full access has ended on the phone, as at every restart. ";
        switch (why) {
            case WIFI: return ended + "Android starts it again only on Wi-Fi, and the phone is on none: by itself on one where the person allowed it, on another after Connect in Autark on the phone (Settings, Meetings, Full access).";
            case ELSEWHERE: return ended + "The phone is on a Wi-Fi where the person has not allowed it yet. They tap Autark's notification on the phone and, if Android asks, Allow. On a Wi-Fi where they allowed it, it starts again by itself.";
            case TAP: return ended + "Android 12 asks the person once after each restart: on Wi-Fi they tap Autark's notification on the phone, then Allow.";
            case PAIR: return "Android no longer knows Autark's key. The person taps Autark's notification on the phone and pairs again.";
            case SETUP: return "Full access is not running on the phone, because debugging is off there. On Wi-Fi the person taps Autark's notification there, and it connects again.";
            case SILENT: return "Full access is not running on the phone, and its debugging does not answer. On Wi-Fi the person taps Autark's notification there, and it tries again.";
            case LOST: return "Full access is not running on the phone: Android starts it, but it does not come up. On Wi-Fi the person taps Autark's notification there, and it tries again. If that does not help, they restart the phone.";
            case HAND: return "Full access is not running on the phone, and only the person can switch wireless debugging on there now. On Wi-Fi they tap Autark's notification on the phone, then Open Wireless debugging, and switch it on; Autark connects by itself and switches it off again.";
            default: return ended + "It is starting again; ask again in a minute.";
        }
    }

    /** Android dropped the key: the phone was away from an allowed Wi-Fi for about a week after a restart, or the person removed it. */
    static void forgotten(Context context) {
        String device = ShellState.some(context);
        if (device != null) ask(context, device, FORGOTTEN);
    }

    /** One tap has to reach the page. Android bundles an app's notifications from two on, and a tap on its bundle opens the app instead, so
     *  this one stands in a group of its own; a group without its summary is bundled too (Android 16). Android shows the two as one. */
    private static void ask(Context context, String device, String words) {
        PendingIntent open = PendingIntent.getActivity(context, NOTICE, ShellSetup.asked(context, device).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder notice = PhoneUseAsk.builder(context).setContentTitle("Full access is waiting for you")
            .setContentText(words).setContentIntent(open).setGroup("full-access");
        PhoneUseAsk.post(context, NOTICE, notice.build());
        PhoneUseAsk.post(context, NOTICE_GROUP, notice.setGroupSummary(true).setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).build());
    }

    /** Tapped, back, or no longer wanted: nothing left to ask. */
    static void settled(Context context) {
        NotificationManager notices = context.getSystemService(NotificationManager.class);
        if (notices == null) return;
        notices.cancel(NOTICE);
        notices.cancel(NOTICE_GROUP);
    }

    /** The bytes of one adb connection. An update of Autark waits for its end, as for every step on this phone. */
    private static void opened(Context context, String device, String key, PageLink.Reply reply) {
        if (OPEN.size() >= MOST_STREAMS || OPEN.containsKey(key)) { reply.error("conflict", "Too many ADB connections to this phone are open."); return; }
        if (!UpdatePhoneGate.beginStep()) { reply.error("unavailable", "Autark is installing its update. Try again when the phone reconnects."); return; }
        ParcelFileDescriptor end;
        try { end = ShellDoor.open(device); }
        catch (IOException failed) { UpdatePhoneGate.endStep(); reply.error("unavailable", "Full access on the phone did not answer. Try again in a moment."); return; }
        FileDescriptor socket = end.getFileDescriptor();
        ShellStream stream = new ShellStream(new FileInputStream(socket), new FileOutputStream(socket),
            () -> { try { Os.shutdown(socket, OsConstants.SHUT_RDWR); } catch (ErrnoException ended) { /* the helper went first */ } },
            () -> { ended = SystemClock.elapsedRealtime(); OPEN.remove(key); try { end.close(); } catch (IOException closed) { /* it is */ } UpdatePhoneGate.endStep(); });
        OPEN.put(key, stream);
        stream.start();
        if (!reply.connected() || !may(context, device)) { stream.close(); reply.error("off", OFF); return; } // changed while it opened
        ShellState.usedNow(context, device);
        reply.result(Json.map("maxData", ShellStream.MOST));
    }

    // ---------------------------------------------------------------- the end

    /** The company's link is gone: its streams end, and with them what they ran. What an agent put into the background goes on, as over a pulled cable. */
    public static void end(String device) {
        for (Map.Entry<String, ShellStream> one : OPEN.entrySet()) if (one.getKey().startsWith(device + "/")) one.getValue().close();
    }

    /** The person switched off agents or phone use here (any thread). Both switches are the whole phone's, so what an agent of
     *  any company left running ends, also of one that has no link right now. */
    public static void stopped() {
        for (ShellStream one : OPEN.values()) one.close();
        leftovers(null);
    }

    /** Ends what agents left running: this company's, null: every company's. */
    private static void leftovers(String device) {
        WORK.execute(() -> { try { ShellDoor.end(device); } catch (IOException none) { /* returned() makes up for it */ } });
    }

    /** The helper came: to an app that just started, or started anew itself. What the person switched off in the seconds without it still
     *  runs, so now only the agents' work of companies that may work here goes on. */
    static void returned(Context context) {
        WORK.execute(() -> { try { ShellDoor.keep(allowed(context)); } catch (IOException gone) { /* the next that comes is asked again */ } });
    }

    private static List<String> allowed(Context context) {
        return phoneUse(context) && UseConsent.agreed(context) && AgentsHere.screen(context) ? ShellState.all(context) : Collections.emptyList();
    }

    /** Android's own setting: at a start of the app, and after an update, its service is not there yet although phone use is on. */
    private static boolean phoneUse(Context context) {
        String on = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        ComponentName service = new ComponentName(context, UseService.class);
        if (on != null) for (String one : on.split(":")) if (service.equals(ComponentName.unflattenFromString(one))) return true;
        return false;
    }

    /** Switched off by the person, or the company left the phone (any thread). With the last company the phone is as it was before. */
    public static void off(Context context, String device) {
        if (device == null) return;
        boolean on = ShellState.granted(context, device);
        if (on) ShellState.revoke(context, device); // first: a stream that opens this moment looks once more
        end(device);
        leftovers(device);
        if (!on || ShellState.any(context)) return;
        settled(context);
        ShellPairing.stop();
        ShellReturn.undo(context);
    }
}

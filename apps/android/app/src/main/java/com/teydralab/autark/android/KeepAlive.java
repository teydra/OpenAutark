// Owns: the small foreground service while this phone is paired (B-084, decision 8; type remoteMessaging) and its one
// notice (owner 15.11.2026: only what matters belongs in the shade): title "Autark" and one fixed line, the Autark mark,
// silent, not on the lock screen, on the minimal channel "Background connection" (id "background"; owner 21.11.2026:
// the notice made the launcher icon show a "1" that looked like a message – it never counts on the badge, has no
// status-bar icon and sits folded at the bottom of the shade; the badge counts only messages, AppNotices). Feedback adeb22d4 (16.11.2026): the line read like a question to accept, and a tap only opened
// the app – the line now says what it is and what a tap does, and a tap opens Android's settings of exactly this
// channel, where the person can hide the notice (the service keeps running; below Android 13 Android may then show its
// own "running in the background" notice instead). The connection's state shows in the app's own status line, never here. It
// holds no socket of its own – it only keeps the app's process alive with the screen off, so the connection
// (relay/PhoneConnection) and the background socket with its notifications (phoneuse/UseLink, AppNotices) go on.
// MainActivity starts it once paired (a plain start, which then goes foreground), with its screen or, after a restart of the
// phone, an update or an ended process, without one (linkBehind); while it runs, start()
// does nothing, so a notice the person swiped away (Android 13+) stays away. "Forget this phone" stops it.
// Owner 19.11.2026 ("der Call soll weitergehen", the same for dictation): while the page's voice is live (NativePort
// 'voice.live', MainActivity → voice()) the service is also of type microphone – the page starts its voice while on
// screen, which is when Android 14+ lets a service take the microphone into the background – and its notice becomes
// "Call running" (its line "AI voice (machine-generated)", CallVoiceNote) / "Recording" with the time and End on the channel "voice" (End asks the page through
// MainActivity.voiceStop → {t:'voice.stop'}; with no page to ask the notice goes by itself). Meanwhile it holds a
// partial wake lock (when the manifest grants WAKE_LOCK) and, for a call, the audio focus; when the voice ends it is the
// plain service again. The to-do bubble's call is the page's call (PhoneRoutes.call), so it gets this hold through the
// page's voice – and the app steps back behind the person's app only while the microphone is held (holdsMicrophone,
// DotCall); the bubble's dot ends it like the notice's End (end()). 7.1.13, 24.12.2026: the page's call is held from its tap on
// (`starting`), so an End reaches the page while the start still waits for a link; the phone's sound stays as it is until the
// voice opens (sound). With the microphone type the call keeps hearing with the screen off, and where Android refuses that type,
// the plain type stays (foreground()). End ends it. What the page and the bubble want is kept in static fields that
// voice() and bubbleCall() always set and the created service follows (apply), so an 'off' that comes before the
// service exists is never lost. 28.11.2026 (task_ce8270pp, "Include phone audio"): while a dictation take hears the
// phone's sound (phoneAudio(), from phoneuse/PhoneAudioAsk right after the person's yes, while it is in front) the
// service is also of type mediaProjection – Android hands out a MediaProjection only to such a service – and of type
// microphone, its notice "Recording" with End (the take's own end); the type goes with the take (PhoneAudio.stop). Below
// Android 14 the manifest's types hold anyway. 19.12.2026: the phone's screen shared in a call (phoneuse/ScreenShare) holds the
// type the same way; meanwhile the call's notice says "Sharing your screen" with "Stop sharing" beside End, which ends both. A share
// counts as the call while its voice is away for a moment, and touches neither wake lock, audio focus nor route. When it ends from the
// background and Android refuses the call's smaller set of types, the service stays as it was and the call keeps its microphone. 07.12.2026 (calls rebuild P3): a call accepted from a ring (nativeCall, CallSession –
// the Accept tap has the app on screen) makes the service a phone call at once: types phoneCall and microphone, its notice "Call
// running" with End (which also ends the session and Telecom's connection), until the page's voice is over; a type Android refuses
// (phoneCall without a Telecom call, microphone from the background) goes first-refused-first and the plainer ones stay.
// 16.12.2026 (task 2.1.29, "Hey Autark"): while this phone's switch is on (phoneuse/Hotword) the service is also of type microphone
// – from the app in front, or by itself behind the accessibility service, which hands Android's right to the microphone on (after a
// restart or an update) – and, with no voice live, its notice is "Listening for “Hey Autark”" with Off, or why it does not listen
// just now (hears, 22.12.2026). The wake lock for the locked phone's listener (Hotword.locked) is TodoButton's, which knows when it
// is dark. holdsMicrophone stays the page's voice alone.
// 29.12.2026: it holds the half-hourly alarm of finding other devices without our server (FindSetup.Beat).
// 29.12.2026: a phone without a company runs it too as soon as its person has a friend by My ID (FriendNotice.keeps): their lines and rings
// come in over My ID, which lives as long as this service. A call with such a friend (friendTalk) holds what the page's call holds; no
// AI speaks in it, so its notice does not say so.
// Where the build holds no accessibility service, it also carries the bubble (phoneuse/FloatBubble).
// Never: connects, reads or sends anything, records itself, makes a projection, or posts its plain notice again while nothing changed.
package com.teydralab.autark.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import com.teydralab.autark.android.person.Start;
import com.teydralab.autark.android.phoneuse.FloatBubble;
import java.util.Objects;

public final class KeepAlive extends Service {
    private static final String TAG = "AutarkKeepAlive";
    private static final String CHANNEL = "background";
    private static final String VOICE_CHANNEL = "voice";
    private static final int ID = 4121;
    private static final String LINE = "Running in the background · tap to hide this notice";
    private static final String END = "com.teydralab.autark.android.VOICE_END";
    private static final String LIVE = "live";
    private static final String HOTWORD_OFF = "com.teydralab.autark.android.HOTWORD_OFF";
    private static final String SCREEN_STOP = "com.teydralab.autark.android.SCREEN_STOP";
    /** The wake lock lets go by itself after this long, should the page's 'off' never come. */
    private static final long HOLD_MAX_MS = 4 * 60 * 60_000L;
    private static volatile boolean running;
    /** The created service (main thread), so voice() reaches it without an intent. */
    private static KeepAlive service;
    /** What is wanted now (main thread): the page's voice and its kind – set even while
     *  no service exists yet; the service follows it in apply(). */
    private static boolean pageVoice;
    private static String pageKind;
    /** The page's voice is up, not only starting: its call's sound can be told from another app's (CallSound.connected). */
    private static boolean pageConnected;
    /** The page's call is only on its way, no voice of it is there yet: the service holds it, its sound is not taken (sound). */
    private static boolean pageStarting;
    /** The page's call with a friend by My ID has its sound, and whether the page's own voice (NativePort 'voice.live') is live beside it. */
    private static boolean friendTalk, ownVoice;
    /** A take with the phone's sound or a shared screen runs (its End), or null. */
    private static Runnable phoneEnd;
    /** The End of the latest shared screen (shares): while it is phoneEnd, the notice says that the screen is shared. */
    private static Runnable screenEnd;
    /** A call accepted from a ring runs (CallSession, calls rebuild P3): the service is also of type phoneCall, and a call. */
    private static boolean nativeCall;
    /** "Hey Autark" listens (phoneuse/Hotword): the microphone type, and its own notice while no voice is live. */
    private static boolean hotword;
    /** That notice's title: that it listens, or what keeps it from listening (WakeWhen). */
    private static String hears = "Listening for \u201cHey Autark\u201d";
    private boolean listening;
    private boolean live;
    /** The call's sound is taken (sound). */
    private boolean sounding;
    private String kind;
    /** The foreground type includes the microphone (the page's voice and the bubble's call). */
    private boolean mic;
    /** Whether the running foreground really has the microphone type (Android may refuse it). */
    private boolean micHeld;
    /** The mediaProjection type is wanted, and whether the running foreground has it. */
    private boolean projection;
    private boolean projecting;
    private boolean sharing;
    /** The notice is that of a call between people alone. */
    private boolean people;
    /** The phoneCall type is wanted (an accepted ring's call), and whether the running foreground has it. */
    private boolean phoneCallWanted;
    private boolean phoneCall;
    private long since;
    private PowerManager.WakeLock awake;
    /** The half-hourly look for the devices this phone misses; null where Android refused it. */
    private FindSetup.Beat beat;

    /** Starts the service (from the app on screen, or from MainActivity.linkBehind); nothing while it runs already. */
    public static void start(Context context) {
        if (running) return;
        Context app = context.getApplicationContext();
        // A plain start: from the app on screen, from a bound accessibility service, and since Android 12 for the seconds in which a
        // receiver of BOOT_COMPLETED or MY_PACKAGE_REPLACED may start services. A refused startForeground below then only ends the service. After
        // startForegroundService the same refusal would be a crash nothing can catch ("did not then call startForeground").
        try { app.startService(new Intent(app, KeepAlive.class)); }
        catch (RuntimeException refused) {
            // Android 8 to 11 refuse a receiver the plain start and allow every app the other one, and nothing there refuses the
            // startForeground that must follow. Later versions: the next time the app is open starts it.
            if (Build.VERSION.SDK_INT < 31) app.startForegroundService(new Intent(app, KeepAlive.class));
        }
    }

    /** "Forget this phone": no connection is left to keep. */
    public static void stop(Context context) {
        Context app = context.getApplicationContext();
        app.stopService(new Intent(app, KeepAlive.class));
    }

    /** The notice's End, from outside the app (the bubble's dot during its call): the page ends its voice. */
    public static void end(Context context) {
        Context app = context.getApplicationContext();
        try { app.startService(new Intent(app, KeepAlive.class).setAction(END)); }
        catch (RuntimeException refused) { /* no service may start: no voice is held */ }
    }

    /** The running foreground holds the microphone: the page's voice goes on behind other apps (main thread). */
    public static boolean holdsMicrophone() { return service != null && service.micHeld && service.live; }

    /** A voice of the app is live or about to be, whether or not Android gave the microphone type: "Hey Autark" waits for its end. */
    public static boolean voiceLive() { return pageVoice || nativeCall || phoneEnd != null; }

    /** A call of the app runs or begins, the page's or an accepted ring's. Android's call mode alone does not say so: it can go in a call's silence. */
    public static boolean callLive() { return nativeCall || (pageVoice && "call".equals(pageKind)); }

    /** What voiceLive() said when "Hey Autark" was last told of it (main thread). */
    private static boolean told;

    private static void tellVoice() {
        if (told == voiceLive()) return;
        told = !told;
        com.teydralab.autark.android.phoneuse.UseService.voiceChanged();
    }

    /** What "Hey Autark" does now, as its notice says it (main thread; TodoButton). One the person swiped away stays away. */
    public static void hears(String title) {
        if (title.equals(hears)) return;
        hears = title;
        if (service == null || !service.listening || !running) return;
        NotificationManager manager = service.getSystemService(NotificationManager.class);
        if (manager == null) return;
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == ID) { manager.notify(ID, service.voiceNotice()); return; }
        }
    }

    /** The running foreground has the microphone type at all (for the page's voice or "Hey Autark"): the log of a deaf listener. */
    public static boolean micTypeHeld() { return service != null && service.micHeld; }

    /** "Hey Autark" is on and may listen, or not (main thread). */
    public static void hotword(Context context, boolean on) {
        hotword = on;
        follow(context);
    }

    /** The page's voice went live, got `connected` or ended (main thread); kind 'call' takes the audio focus, any other is a recording.
     *  `starting`: that call has no voice yet; the page says so again without the word once it has. */
    static void voice(Context context, boolean on, String kind, boolean connected, boolean starting) {
        ownVoice = on;
        if (!on && friendTalk) { on = connected = true; kind = "call"; } // a recording beside the friend's call ended: the call goes on
        pageVoice = on;
        pageKind = on ? kind : null;
        pageConnected = on && connected;
        pageStarting = on && starting;
        follow(context);
        if (pageConnected) CallSound.connected(); // a call that already runs; one that begins with it says so in sound()
    }

    /** A call with a friend by My ID has its sound in the page, or ended (main thread). */
    static void friendTalk(Context context, boolean on) {
        friendTalk = on;
        if (!ownVoice) voice(context, false, null, false, false); // held by the line above it, or let go
    }

    /** Only people speak now. */
    private static boolean friendsAlone() { return friendTalk && !ownVoice && !nativeCall; }

    /** A take with the phone's sound starts (`end`: what the notice's End does; PhoneAudioAsk, in front, right after the
     *  person's yes) or ended (null). Main thread. True when the service now runs with the mediaProjection type (or the
     *  take ended); false when there is no service yet or Android refused the type – the take then hears the microphone alone. */
    public static boolean phoneAudio(Context context, Runnable end) {
        phoneEnd = end;
        KeepAlive created = service;
        if (created == null) { phoneEnd = null; tellVoice(); return end == null; } // a projection needs the running service now
        created.apply();
        if (end == null || created.projecting) return true;
        phoneEnd = null;
        created.apply();
        return false;
    }

    /** `end` is a shared screen's, not a take's (ScreenShare, before Android's question): the notice then says so. Main thread. */
    public static void shares(Runnable end) { screenEnd = end; }

    /** The shared screen whose End is `end` is over, or never began: the type goes, unless a newer projection holds it by now, and
     *  nothing here holds the share (and its activity) any longer. Main thread. */
    public static void phoneAudioEnded(Context context, Runnable end) {
        if (phoneEnd == end) phoneAudio(context, null);
        if (screenEnd == end) screenEnd = null;
    }

    /**
     * A call accepted from a ring (CallSession.accepted, from the Accept tap that has the app on screen) runs or ended (main thread):
     * the service is of type phoneCall and microphone and its notice "Call running" meanwhile – the page's own 'voice.live' then holds the
     * same, and the call goes on when the screen goes off.
     */
    static void nativeCall(Context context, boolean on) {
        nativeCall = on;
        follow(context);
    }

    /** Phone use no longer carries the bubble: it floats from here again, where this runs. Main thread. */
    public static void carry() {
        KeepAlive created = service;
        if (created != null) FloatBubble.look(created);
    }

    private static void follow(Context context) {
        tellVoice();
        KeepAlive created = service;
        if (created != null) { created.apply(); FloatBubble.look(created); return; }
        if (!pageVoice && !nativeCall && !hotword) return;
        Context app = context.getApplicationContext();
        try { app.startService(new Intent(app, KeepAlive.class).putExtra(LIVE, true)); }
        catch (RuntimeException refused) { /* not allowed from here: the voice runs as long as the app (or the bubble) stays */ }
    }

    /** My ID runs beside the companies for as long as this service does: its devices reach the phone without a second one. */
    @Override public void onCreate() {
        super.onCreate();
        service = this;
        try { beat = new FindSetup.Beat(this); } catch (RuntimeException refused) { /* the phone then looks again when something wakes it */ }
        if (com.teydralab.autark.android.person.Parts.ON) {
            try { Start.hold(this, Start.KEEP, new LoadedCompanies(), MyIdNotice.at(getApplicationContext())); }
            catch (RuntimeException unavailable) { /* independent of the company link */ }
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && END.equals(intent.getAction())) {
            Runnable phone = phoneEnd;
            if (phone != null) phone.run(); // a take with the phone's sound ends (its PhoneAudio.stop says so through phoneAudio)
            MainActivity shown = MainActivity.shown();
            if (pageVoice && (shown == null || !shown.voiceStop())) { pageVoice = friendTalk = ownVoice = false; pageKind = null; pageConnected = false; pageStarting = false; } // no page to ask: the notice goes by itself
            if (nativeCall) { if (shown != null && !pageVoice) shown.voiceStop(); CallSession.end(this); } // an accepted ring's call ends with the page's voice and Telecom's connection
            apply();
            if (!running) stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && SCREEN_STOP.equals(intent.getAction())) {
            if (phoneEnd != null && phoneEnd == screenEnd) phoneEnd.run(); // the share alone: the call goes on
            if (!running) stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null && HOTWORD_OFF.equals(intent.getAction())) { com.teydralab.autark.android.phoneuse.Hotword.off(this); return START_NOT_STICKY; }
        if (intent != null && intent.hasExtra(LIVE)) apply(); // what is wanted now – an 'off' that came meanwhile included
        else if (!running) foreground(); // already in the foreground: its notice is not posted again
        FloatBubble.look(this);
        // A killed process starts fresh from the launcher; the service then comes back with the connection.
        return START_NOT_STICKY;
    }

    @Override public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        FloatBubble.screenTurned();
    }

    @Override public void onDestroy() {
        FloatBubble.close();
        if (beat != null) beat.close();
        beat = null;
        if (com.teydralab.autark.android.person.Parts.ON) {
            try { Start.let(Start.KEEP); }
            catch (RuntimeException unavailable) { /* independent of the company link */ }
        }
        hold(false, false);
        live = false;
        mic = false;
        listening = false;
        micHeld = false;
        projection = false;
        projecting = false;
        sharing = false;
        phoneCall = false;
        phoneCallWanted = false;
        running = false;
        if (service == this) service = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    /** Follows the page's voice, an accepted call or a take with phone sound. */
    private void apply() {
        tellVoice();
        boolean on = pageVoice || phoneEnd != null || nativeCall;
        boolean share = phoneEnd != null && phoneEnd == screenEnd;
        String what = pageVoice ? pageKind : nativeCall || share ? "call" : on ? "dictation" : null;
        boolean heard = "call".equals(what) && (!pageStarting || nativeCall || share); // an accepted ring and a call that shares its screen have their sound already
        boolean project = phoneEnd != null;
        boolean phone = nativeCall;
        boolean listen = hotword && !on;
        boolean voiceSame = on == live && Objects.equals(what, kind) && phone == phoneCallWanted && people == friendsAlone();
        if (voiceSame && heard != sounding) sound(heard); // the started call's voice opened, or a call gave way to the start of another: the notice stays
        // a microphone type Android refused (from the background) is asked for again: without it the listener hears only silence
        if (voiceSame && project == projection && share == sharing && (on || hotword) == mic && listen == listening && micHeld == mic) return;
        if (on && !live) since = System.currentTimeMillis();
        live = on;
        kind = what;
        mic = on || hotword;
        listening = listen;
        projection = project;
        sharing = share;
        phoneCallWanted = phone;
        people = friendsAlone();
        if (!voiceSame) hold(on, heard); // the switch or a projection alone changes neither the wake lock nor a call's audio
        foreground();
    }

    /** Into the foreground with the notice and types of now; a refused mediaProjection or microphone type keeps the plainer ones. A voice
     *  that has the microphone never loses it to a refusal: the service then stays as it was, with the new notice. */
    private void foreground() {
        Notification notice = live || listening ? voiceNotice() : notification(this);
        if (Build.VERSION.SDK_INT < 34) {
            try { startForeground(ID, notice); held(mic, projection, phoneCallWanted); } // below 14: the manifest's types, microphone, mediaProjection and phoneCall included
            catch (RuntimeException refused) { Log.w(TAG, "Android refused the foreground", refused); if (!running) stopSelf(); }
            return;
        }
        // Android 14+ refuses mediaProjection without the person's yes just before, the microphone type without the microphone
        // permission or from the background, phoneCall without a Telecom call it belongs to: each refused type goes, in this order.
        boolean project = projection, call = phoneCallWanted, microphone = mic;
        boolean hearing = running && live && micHeld;
        while (true) {
            try {
                startForeground(ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING | (microphone ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0)
                        | (project ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION : 0) | (call ? ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL : 0));
                held(microphone, project, call);
                return;
            } catch (RuntimeException refused) {
                Log.w(TAG, "Android refused the foreground types: microphone " + microphone + ", mediaProjection " + project + ", phoneCall " + call, refused);
                if (project) project = false;
                else if (call) call = false;
                else if (microphone && !hearing) microphone = false;
                else break;
            }
        }
        if (!running) { stopSelf(); return; }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.notify(ID, notice); // the types Android gave before stay; what the notice says is of now
    }

    /** The foreground runs with these types now. */
    private void held(boolean microphone, boolean project, boolean call) {
        running = true;
        micHeld = microphone;
        projecting = project;
        phoneCall = call;
    }

    /** While voice is live: the CPU stays awake, and a call that can be `heard` has its sound. */
    private void hold(boolean on, boolean heard) {
        if (awake != null && awake.isHeld()) awake.release();
        awake = null;
        if (!on || !"call".equals(kind)) silent(); // the call (or anything but a call) went
        if (!on) return;
        PowerManager power = getSystemService(PowerManager.class);
        if (power != null && checkSelfPermission(Manifest.permission.WAKE_LOCK) == PackageManager.PERMISSION_GRANTED) {
            awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:voice");
            awake.setReferenceCounted(false);
            awake.acquire(HOLD_MAX_MS);
        }
        if ("call".equals(kind)) sound(heard);
    }

    /** The call's sound: taken when it can be heard, which a call without a voice yet cannot. Not taken, it leaves the phone's sound alone. */
    private void sound(boolean heard) {
        if (heard) {
            sounding = true;
            CallSound.start(this); // the audio focus (other sound pauses), and a look at the sound for as long as the call lasts
            CallAudioRoute.begin(this); // call mode and a call volume that can be heard; the speaker toggle then applies
            if (pageConnected) CallSound.connected();
        } else if (sounding) silent();
    }

    /** No call is heard: the focus goes, and Android has its own mode and route again. */
    private void silent() {
        sounding = false;
        CallSound.stop();
        CallAudioRoute.reset(this);
    }

    /** Android's settings screen of this notice's channel (API 26+), where it can be hidden. */
    static Intent channelSettings(Context context) {
        return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static Notification notification(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager != null) {
            // Android never changes a created channel's badge or importance: the old "connection" (badged on the launcher
            // icon) goes, so the "1" there only ever means messages.
            manager.deleteNotificationChannel("connection");
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Background connection", NotificationManager.IMPORTANCE_MIN);
            channel.setShowBadge(false);
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
            manager.createNotificationChannel(channel);
        }
        PendingIntent tap = PendingIntent.getActivity(context, ID, channelSettings(context), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        // Silent: a low-importance channel without sound or vibration, and the notice alerts at most once anyway.
        return AppNotices.branded(new Notification.Builder(context, CHANNEL))
                .setContentTitle("Autark").setContentText(LINE).setContentIntent(tap).setOngoing(true).setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_SECRET).setCategory(Notification.CATEGORY_SERVICE).setOnlyAlertOnce(true).build();
    }

    /** "Sharing your screen" (with "Stop sharing") / "Call running" / "Recording" with its running time; a tap opens the app, End asks
     *  the page to end its voice. */
    private Notification voiceNotice() {
        boolean call = "call".equals(kind);
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            NotificationChannel channel = new NotificationChannel(VOICE_CHANNEL, "Call and recording", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            channel.setSound(null, null);
            channel.enableVibration(false);
            manager.createNotificationChannel(channel);
        }
        Intent app = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent open = PendingIntent.getActivity(this, ID + 1, app, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent end = PendingIntent.getService(this, ID + 2, new Intent(this, KeepAlive.class).setAction(live ? END : HOTWORD_OFF), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (!live) return AppNotices.branded(new Notification.Builder(this, VOICE_CHANNEL)).setContentTitle(hears)
                .setContentIntent(open).setOngoing(true).setShowWhen(false).setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_SERVICE)
                .setOnlyAlertOnce(true).addAction(new Notification.Action.Builder(null, "Off", end).build()).build();
        String title = sharing ? "Sharing your screen" : call ? ("Call running") : ("Recording");
        Notification.Builder builder = AppNotices.branded(new Notification.Builder(this, VOICE_CHANNEL)).setContentTitle(title);
        if (call && !people) builder.setContentText(CallVoiceNote.TEXT); // Konrad 27.11.2026: the call's voice is machine-generated, said for as long as the call runs
        if (sharing) builder.addAction(new Notification.Action.Builder(null, "Stop sharing", PendingIntent.getService(this, ID + 3,
                new Intent(this, KeepAlive.class).setAction(SCREEN_STOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build());
        return builder.setContentIntent(open).setOngoing(true).setShowWhen(true).setWhen(since).setUsesChronometer(true)
                .setSortKey("live") // the second screen's helper reads it (PhoneDisplay.speaks): this window is not taken over there now
                .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(call ? Notification.CATEGORY_CALL : Notification.CATEGORY_SERVICE).setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null, "End", end).build()).build();
    }
}

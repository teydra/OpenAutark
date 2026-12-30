// Owns: what ends a shared phone screen and what does not, played through with the production classes (run.py; 19.12.2026): the
// page's link and voice, the notice's buttons, the screen going off, Android's stop and its refusals, and a dictation take with the
// phone's sound beside the share. Also that "Hey Autark" is told of every voice's start and end, and that a call takes the phone's
// sound when its voice opens, not at its tap (7.1.13). Every case runs, the failed ones are named. Never: a device test – Android itself is a stand-in here, so what it really refuses shows only on a phone.
package com.teydralab.autark.android;

import android.app.Notification;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.PowerManager;
import android.util.Log;
import com.teydralab.autark.android.phoneuse.ScreenShare;
import com.teydralab.autark.android.phoneuse.PhoneAudio;
import com.teydralab.autark.android.phoneuse.PhoneAudioAsk;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

public final class ShareEndsTest {
    private static final int PLAIN = ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING;
    private static final int MIC = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
    private static final int SCREEN = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;

    private interface Case { void run(Phone phone) throws Exception; }
    private static final List<String> failed = new ArrayList<>();
    private static int cases, checks;

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }

    private static void in(String name, Case test) {
        cases++;
        Phone phone = new Phone();
        try { test.run(phone); }
        catch (AssertionError | Exception error) { failed.add(name + ": " + error); }
        finally { phone.off(); }
    }

    /** A paired phone on Android 14 with its page open and linked, in a call. */
    private static final class Phone {
        final KeepAlive service = new KeepAlive();
        final PhoneConnection connection = new PhoneConnection();
        final NativePort port = new NativePort(connection);

        Phone() {
            Build.VERSION.SDK_INT = 34;
            Service.refuses = (types) -> false;
            Service.types = 0;
            PowerManager.refusesLit = false;
            MainActivity.voiceStops = 0;
            Log.lines.clear();
            CallSound.did.clear();
            service.onCreate();
            service.onStartCommand(null, 0, 1);
            connection.up();
            port.newPage();
            port.live(true);
        }

        MediaProjection share(String id) {
            port.screen().start(id);
            PhoneAudioAsk.answer(true);
            check(told("screen.started id " + id), id + " started");
            return MediaProjectionManager.given;
        }

        /** A dictation take with the phone's sound: its projection, which it lets go of when it ends (PhoneAudio). */
        MediaProjection take() {
            PhoneAudioAsk.ask(service, () -> {}, (projection, why) -> projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() { PhoneAudio.release(service, projection); }
            }, new Handler(null)));
            PhoneAudioAsk.answer(true);
            return MediaProjectionManager.given;
        }

        boolean told(String line) { return port.sent.contains(line); }
        void tap(String action) { service.onStartCommand(new Intent("com.teydralab.autark.android." + action), 0, 2); }

        void off() {
            Service.refuses = (types) -> false;
            port.close();
            service.onDestroy();
            Handler.pass(120_000);
        }
    }

    private static void runs(Phone phone, MediaProjection share, String when) {
        check(!share.stopped && !share.display.released && PowerManager.lit.isHeld(), "the share runs " + when);
    }

    /** Nothing of the share is left, and the page knows. */
    private static void over(Phone phone, MediaProjection share, String id, String when) {
        Handler.pass(0); // the capture's own thread
        check(share.stopped && share.display.released, "the capture ended " + when);
        check(!PowerManager.lit.isHeld(), "the screen may go dark " + when);
        check(Context.receivers.isEmpty(), "nothing listens for the screen " + when);
        check((Service.types & SCREEN) == 0, "the projection type went " + when);
        check(phone.told("screen.stopped id " + id), "the page heard it " + when);
    }

    /** What the service did with the phone's sound since the last look. */
    private static List<String> sound() {
        List<String> did = new ArrayList<>(CallSound.did);
        CallSound.did.clear();
        return did;
    }

    private static Object heldEnd() throws Exception {
        Field field = KeepAlive.class.getDeclaredField("screenEnd");
        field.setAccessible(true);
        return field.get(null);
    }

    public static void main(String[] args) {
        in("private windows stop sharing before they draw, until the person shares again", (phone) -> {
            Object first = new Object(), second = new Object();
            try {
                MediaProjection share = phone.share("before");
                ScreenShare.privateWindow(first, true);
                over(phone, share, "before", "when the editor opens");
                check(KeepAlive.holdsMicrophone() && MainActivity.voiceStops == 0, "the audio call continues");
                ScreenShare.privateWindow(second, true);
                ScreenShare.privateWindow(first, false);
                phone.port.screen().start("during");
                check(phone.told("screen.failed id during problem Close the private window before sharing the screen."), "another window still covers it");
            } finally {
                ScreenShare.privateWindow(first, false);
                ScreenShare.privateWindow(second, false);
            }
            check(!phone.share("again").stopped, "a new share with a fresh permission");
        });
        in("a private window also ends a pending share", (phone) -> {
            phone.port.screen().start("before");
            ScreenShare.privateWindow(phone, true);
            ScreenShare.privateWindow(phone, false);
            PhoneAudioAsk.answer(true);
            check(!phone.told("screen.started id before") && phone.told("screen.stopped id before"), "a late permission starts nothing");
        });
        in("a 20 s stall of the link keeps the share", (phone) -> {
            MediaProjection share = phone.share("s");
            phone.connection.down();
            Handler.pass(200);
            phone.port.live(false); // the realtime voice ends with the link
            Handler.pass(19_800);
            runs(phone, share, "while the link stalls");
            phone.connection.up();
            Handler.pass(2_000);
            phone.port.live(true); // the voice conversation took over
            Handler.pass(60_000);
            runs(phone, share, "after the link came back");
        });
        in("a link that flaps keeps the share while the page connects again", (phone) -> {
            MediaProjection share = phone.share("s");
            phone.connection.down();
            phone.connection.up(); // at once: the page still has to open its own connection and start a voice
            Handler.pass(100);
            phone.port.live(false);
            Handler.pass(6_000);
            runs(phone, share, "while the page connects");
            phone.port.live(true);
            Handler.pass(60_000);
            runs(phone, share, "in the voice that took over");
        });
        in("a link that stays away ends the share after 30 s, whenever the voice went", (phone) -> {
            MediaProjection share = phone.share("s");
            phone.connection.down();
            Handler.pass(10_000);
            phone.port.live(false);
            Handler.pass(19_900);
            runs(phone, share, "29.9 s after the link went");
            Handler.pass(100);
            over(phone, share, "s", "30 s after the link went");
        });
        in("a link that stays away ends the share also when no voice reports its end", (phone) -> {
            MediaProjection share = phone.share("s");
            phone.connection.down();
            Handler.pass(29_900);
            runs(phone, share, "29.9 s after the link went");
            Handler.pass(100);
            over(phone, share, "s", "30 s after the link went");
        });
        in("the call's end ends the share after 4 s, a change of voice does not", (phone) -> {
            MediaProjection share = phone.share("s");
            phone.port.live(false);
            Handler.pass(2_000);
            phone.port.live(true);
            Handler.pass(60_000);
            runs(phone, share, "after a change of voice");
            phone.port.live(false);
            Handler.pass(3_900);
            runs(phone, share, "3.9 s after the voice went");
            Handler.pass(100);
            over(phone, share, "s", "4 s after the voice went");
        });
        in("a page that goes ends its share at once, and its wait never ends the next page's", (phone) -> {
            MediaProjection first = phone.share("one");
            phone.port.newPage();
            over(phone, first, "one", "with its page");
            Handler.pass(1_000);
            MediaProjection second = phone.share("two");
            Handler.pass(30_000);
            runs(phone, second, "on the new page");
        });
        in("Stop sharing in another app: the call stays heard when Android refuses the smaller set", (phone) -> {
            MediaProjection share = phone.share("s");
            check(Service.types == (PLAIN | MIC | SCREEN) && "Sharing your screen".equals(Service.notice.title), "the share has its type and its notice");
            Service.refuses = (types) -> (types & MIC) != 0; // the microphone type from the background
            phone.tap("SCREEN_STOP");
            Handler.pass(0);
            check(share.stopped && phone.told("screen.stopped id s"), "the capture ended");
            check((Service.types & MIC) != 0 && KeepAlive.holdsMicrophone(), "the service keeps the microphone");
            check("Call running".equals(Service.notice.title) && !Service.notice.actions.contains("Stop sharing"), "the notice says the screen is no longer shared");
            check(Log.lines.stream().anyMatch((line) -> line.startsWith("Android refused the foreground types")), "the refusal is in the log");
            check(MainActivity.voiceStops == 0, "the call goes on");
            phone.port.live(false);
            check(Service.types == PLAIN && !KeepAlive.holdsMicrophone(), "the call's end gives the microphone back");
        });
        in("the screen going off: the share ends, the call stays heard when Android refuses the smaller set", (phone) -> {
            MediaProjection share = phone.share("s");
            Service.refuses = (types) -> (types & MIC) != 0;
            for (BroadcastReceiver dark : new ArrayList<>(Context.receivers)) dark.onReceive(null, null);
            Handler.pass(0);
            check(share.stopped && phone.told("screen.stopped id s"), "the capture ended");
            check((Service.types & MIC) != 0 && KeepAlive.holdsMicrophone(), "the service keeps the microphone");
        });
        in("below Android 14 a refusal leaves what the service had", (phone) -> {
            Build.VERSION.SDK_INT = 29;
            MediaProjection share = phone.share("s");
            Service.refuses = (types) -> true;
            phone.tap("SCREEN_STOP");
            check(share.stopped && KeepAlive.holdsMicrophone(), "the call still holds the microphone");
            check(!Log.lines.isEmpty(), "the refusal is in the log");
        });
        in("a call Android never gave the microphone runs on with the plain type", (phone) -> {
            phone.port.live(false);
            Service.refuses = (types) -> (types & MIC) != 0;
            phone.port.live(true);
            check(Service.types == PLAIN && !KeepAlive.holdsMicrophone(), "the plain type, and nobody is told that the microphone is held");
        });
        in("a share without the projection type fails and leaves the call alone", (phone) -> {
            Service.refuses = (types) -> (types & SCREEN) != 0;
            phone.port.screen().start("s");
            PhoneAudioAsk.answer(true);
            check(phone.told("screen.failed id s problem The phone did not share its screen."), "the page hears it");
            check(Service.types == (PLAIN | MIC) && KeepAlive.holdsMicrophone(), "the call keeps the microphone");
            check(heldEnd() == null, "nothing holds the share");
        });
        in("Stop sharing ends the share alone, End ends both", (phone) -> {
            MediaProjection first = phone.share("one");
            phone.tap("SCREEN_STOP");
            over(phone, first, "one", "with Stop sharing");
            check(MainActivity.voiceStops == 0 && Service.types == (PLAIN | MIC), "the call goes on");
            MediaProjection second = phone.share("two");
            phone.tap("VOICE_END");
            over(phone, second, "two", "with End");
            check(MainActivity.voiceStops == 1, "the page is asked to end its voice");
        });
        in("the screen going off and Android's own stop each end the share", (phone) -> {
            MediaProjection first = phone.share("one");
            for (BroadcastReceiver dark : new ArrayList<>(Context.receivers)) dark.onReceive(null, null);
            over(phone, first, "one", "with the screen off");
            MediaProjection second = phone.share("two");
            second.stop();
            over(phone, second, "two", "with Android's stop");
        });
        in("a dictation take that the share ended leaves the share its type, and the other way round", (phone) -> {
            MediaProjection take = phone.take(), share = phone.share("s");
            Handler.pass(1_000); // the take hears that its projection went, and lets go
            check(take.stopped, "Android ended the take's projection");
            runs(phone, share, "after the take's end");
            check((Service.types & SCREEN) != 0 && "Sharing your screen".equals(Service.notice.title), "the service keeps the projection type");
            MediaProjection later = phone.take();
            Handler.pass(1_000);
            check(share.stopped && phone.told("screen.stopped id s") && heldEnd() == null, "a newer take ends the share");
            check(!later.stopped && (Service.types & SCREEN) != 0, "and keeps the type for itself");
            later.stop();
            Handler.pass(0);
            check((Service.types & SCREEN) == 0, "the last one's end gives the type back");
        });
        in("a forgotten share keeps the screen lit for an hour at most", (phone) -> {
            phone.share("s");
            check(PowerManager.lit.ms == 3_600_000, "lit for " + PowerManager.lit.ms + " ms");
        });
        in("nothing holds a share that is over or was refused", (phone) -> {
            phone.share("one");
            check(heldEnd() != null, "the notice knows the share that runs");
            phone.port.screen().stop("one");
            check(heldEnd() == null, "nothing after its end");
            phone.port.screen().start("two");
            PhoneAudioAsk.answer(false);
            check(phone.told("screen.failed id two problem Screen sharing was not allowed."), "the page hears the person's no");
            check(heldEnd() == null, "nothing after a no");
            phone.port.screen().start("three");
            phone.port.screen().stop("three");
            PhoneAudioAsk.answer(false);
            check(heldEnd() == null, "nothing after a share that went while Android asked");
        });
        in("a share works also when Android keeps no screen lit for it", (phone) -> {
            PowerManager.refusesLit = true;
            phone.port.screen().start("s");
            PhoneAudioAsk.answer(true);
            check(phone.told("screen.started id s") && !MediaProjectionManager.given.stopped, "the share runs");
            check(Log.lines.contains("the screen is not kept lit"), "the log says why the screen may go dark");
            phone.port.screen().stop("s");
            Handler.pass(0);
            check(MediaProjectionManager.given.stopped, "and ends");
        });
        in("\"Hey Autark\" is told once when a voice begins and once when the last one is over", (phone) -> {
            UseService.voices.clear();
            phone.share("s");
            phone.port.live(false);
            Handler.pass(3_900);
            check(UseService.voices.isEmpty(), "nothing while the share still holds the service: " + UseService.voices);
            Handler.pass(100);
            check(UseService.voices.equals(List.of(false)), "the share's end was the last one's: " + UseService.voices);
            KeepAlive.nativeCall(phone.service, true); // an accepted ring; the page's own voice comes and goes inside it
            phone.port.live(true);
            phone.port.live(false);
            check(UseService.voices.equals(List.of(false, true)), "an accepted call began: " + UseService.voices);
            KeepAlive.nativeCall(phone.service, false);
            check(UseService.voices.equals(List.of(false, true, false)), "and ended: " + UseService.voices);
            MediaProjection take = phone.take();
            phone.service.onDestroy();
            take.stop(); // the take ends after its service
            Handler.pass(0);
            phone.port.live(true);
            check(UseService.voices.equals(List.of(false, true, false, true, false, true)), "a take that outlived the service, then a call: " + UseService.voices);
        });
        in("a call that starts has its notice, its End and the microphone from the tap on, and its sound once, when the voice opens", (phone) -> {
            check(sound().equals(List.of("focus", "mode", "connected", "connected")), "a call that begins with its voice takes the sound at once");
            phone.port.live(false);
            check(sound().equals(List.of("stop", "reset")), "and its end gives it back");
            phone.port.says("call", true);
            Notification tapped = Service.notice;
            check(Service.types == (PLAIN | MIC) && KeepAlive.holdsMicrophone() && "Call running".equals(tapped.title) && tapped.actions.contains("End"), "the call is held from its tap on");
            phone.tap("VOICE_END");
            check(MainActivity.voiceStops == 1, "an End before the voice reaches the page");
            phone.port.says("call", true); // the page shows again
            check(sound().isEmpty(), "the phone's sound is left alone until the voice opens");
            phone.port.says("call", false);
            phone.port.says("call", false);
            check(sound().equals(List.of("focus", "mode")), "the voice opened: taken once");
            phone.port.live(true);
            check(sound().equals(List.of("connected")) && Service.notice == tapped, "one notice from the tap to the voice");
            phone.port.live(false);
            check(sound().equals(List.of("stop", "reset")) && Service.types == PLAIN, "the call's end gives everything back");
        });
        in("a call with a friend holds the microphone and the sound as the company's does, and its notice speaks of no machine voice", (phone) -> {
            check("machine voice".equals(Service.notice.text), "the company's call says whose voice it is");
            phone.port.live(false);
            sound();
            phone.port.friend(true);
            check(Service.types == (PLAIN | MIC) && KeepAlive.holdsMicrophone() && "Call running".equals(Service.notice.title) && Service.notice.actions.contains("End"), "held while the friend speaks");
            check(Service.notice.text.isEmpty(), "only people speak: " + Service.notice.text);
            check(sound().containsAll(List.of("focus", "mode")), "with the phone's sound");
            MediaProjection share = phone.share("friend");
            phone.tap("SCREEN_STOP");
            over(phone, share, "friend", "beside the friend's call");
            check(Service.types == (PLAIN | MIC) && "Call running".equals(Service.notice.title), "and the call goes on");
            phone.port.says("dictation", false);
            phone.port.says(null, false);
            check(Service.types == (PLAIN | MIC) && KeepAlive.holdsMicrophone() && "Call running".equals(Service.notice.title), "a recording beside it ended, the call goes on");
            sound();
            phone.port.friend(false);
            check(Service.types == PLAIN && !KeepAlive.holdsMicrophone() && sound().containsAll(List.of("stop", "reset")), "its end gives everything back");
            phone.port.friend(true);
            phone.port.newPage();
            check(Service.types == PLAIN && !KeepAlive.holdsMicrophone(), "a page that went takes its call with it");
        });
        in("a call whose start failed never had the sound", (phone) -> {
            phone.port.live(false);
            sound();
            phone.port.says("call", true);
            phone.port.says(null, false);
            List<String> did = sound();
            check(!did.contains("focus") && !did.contains("mode") && Service.types == PLAIN && !KeepAlive.holdsMicrophone(), "nothing is left of it: " + did);
            phone.port.says("call", false);
            check(sound().equals(List.of("focus", "mode")), "the next call, of a page that does not know the word, takes it at once");
        });
        in("a call started during a dictation takes the sound when its voice opens", (phone) -> {
            phone.port.says("dictation", false);
            sound();
            phone.port.says("call", true);
            check(sound().isEmpty() && "Call running".equals(Service.notice.title), "a call for the notice, not for the sound");
            phone.port.says("dictation", false); // the start failed, the take goes on
            check(!sound().contains("focus") && "Recording".equals(Service.notice.title) && KeepAlive.holdsMicrophone(), "the take keeps the microphone");
            phone.port.says("call", true);
            phone.port.says("call", false);
            check(sound().equals(List.of("focus", "mode")), "taken with the voice");
        });
        in("an accepted ring has its sound from Accept on, whatever the page says of its start", (phone) -> {
            phone.port.live(false);
            sound();
            KeepAlive.nativeCall(phone.service, true);
            check(sound().equals(List.of("focus", "mode")), "taken at Accept");
            phone.port.says("call", true);
            phone.port.says("call", false);
            check(sound().isEmpty(), "and kept while the page starts its voice");
            phone.port.says(null, false);
            KeepAlive.nativeCall(phone.service, false);
            check(sound().equals(List.of("stop", "reset")), "given back once, at its end");
        });
        in("a call that gives way to the start of another gives the sound back until that one's voice opens; one that shares its screen keeps it", (phone) -> {
            sound();
            phone.port.says("call", true);
            check(sound().equals(List.of("stop", "reset")), "no voice is there any more");
            phone.port.says("call", false);
            check(sound().equals(List.of("focus", "mode")), "the other one's is");
            phone.share("s");
            phone.port.says(null, false);
            phone.port.says("call", true);
            phone.port.says("call", false);
            check(sound().isEmpty(), "the shared screen's call goes on while its voice changes");
        });
        for (String line : failed) System.out.println("FAILED " + line);
        if (!failed.isEmpty()) { System.out.println("ShareEndsTest: " + failed.size() + " of " + cases + " cases failed"); System.exit(1); }
        System.out.println("ShareEndsTest PASS (" + cases + " cases, " + checks + " checks)");
    }
}

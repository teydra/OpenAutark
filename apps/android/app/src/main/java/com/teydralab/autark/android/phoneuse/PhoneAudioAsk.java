// Owns: the person's yes for one dictation take with the phone's sound (task_ce8270pp) or one shared screen (ScreenShare) – Android's own MediaProjection
// question, asked when such a take starts and never when the switch goes on (Konrad 26.11.2026: from Android 14 on the
// yes holds for one take only). An invisible activity like BubblePick (one pixel, a task of its own, not in Recents), so
// the app's page (NativePort 'mix.start') and the bubble (TodoButton) ask the same way. On the yes, while this activity is
// in front, KeepAlive first takes the mediaProjection type (Android hands out a projection only to such a service) and
// then the projection is made here. Done hears once on the main thread: the projection, or null with the reason why the
// take hears the microphone alone (PhoneAudioText). Android 14+ asks for the whole screen only
// (MediaProjectionConfig.createConfigForDefaultDisplay): a single app's window would carry no sound of the others.
// Never: a projection without the person's tap, the capture itself (PhoneAudio: sound only, ScreenShare: pictures), or the
// question when the switch merely goes on.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.ColorDrawable;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import com.teydralab.autark.android.KeepAlive;

public final class PhoneAudioAsk extends Activity {
    /** The answer (main thread, once): a projection for this take or share, or null and why (PhoneAudioText's reasons). */
    public interface Done { void got(MediaProjection projection, String why); }

    private static final int ASK = 71;
    private static Done waiting;
    private static Runnable waitingEnd;
    private static MediaProjection newest;
    private Done done;
    private Runnable takeEnd;

    /** Whether this is the projection made last: Android ends the older one, whose KeepAlive type the newer one holds by then. Main thread. */
    static boolean newest(MediaProjection projection) { return newest == projection; }

    /** Asks Android for this sound take's projection, or hands back the yes ProjectionKeep kept from the last take (R26);
     *  `end` is what the recording notice's End does while it runs. Main thread. */
    public static void ask(Context context, Runnable end, Done to) {
        MediaProjection again = ProjectionKeep.take();
        if (again != null) {
            if (KeepAlive.phoneAudio(context, end != null ? end : () -> {})) { newest = again; to.got(again, null); return; }
            PhoneAudio.release(context, again); // the service went meanwhile: Android asks again
        }
        question(context, end, to);
    }

    /** Asks Android afresh, never with a kept yes: a shared screen needs a projection of its own (one virtual display each). */
    public static void askFresh(Context context, Runnable end, Done to) {
        ProjectionKeep.drop(context);
        question(context, end, to);
    }

    private static void question(Context context, Runnable end, Done to) {
        Done before = waiting;
        waiting = to;
        waitingEnd = end;
        if (before != null) before.got(null, PhoneAudioText.FAILED); // one question at a time: the older take hears its microphone alone
        Intent intent = new Intent(context, PhoneAudioAsk.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        try { context.startActivity(intent); }
        catch (RuntimeException failed) {
            waiting = null;
            waitingEnd = null;
            to.got(null, PhoneAudioText.FAILED);
        }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        done = waiting;
        takeEnd = waitingEnd;
        waiting = null;
        waitingEnd = null;
        if (done == null) { finish(); return; } // recreated by Android without a take asking
        overridePendingTransition(0, 0);
        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setFormat(PixelFormat.TRANSLUCENT);
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        WindowManager.LayoutParams at = window.getAttributes();
        at.width = BubblePick.SIZE; // phone use takes a window this small for the bubble's own (UseService.front)
        at.height = BubblePick.SIZE;
        at.gravity = Gravity.TOP | Gravity.START;
        window.setAttributes(at);
        MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
        if (manager == null) { end(null, PhoneAudioText.FAILED); return; }
        try {
            Intent question = Build.VERSION.SDK_INT >= 34
                    ? manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
                    : manager.createScreenCaptureIntent();
            startActivityForResult(question, ASK);
        } catch (RuntimeException failed) {
            end(null, PhoneAudioText.FAILED);
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code != ASK) return;
        if (result != Activity.RESULT_OK || data == null) { end(null, PhoneAudioText.REFUSED); return; }
        Runnable stop = takeEnd != null ? takeEnd : () -> {};
        if (!KeepAlive.phoneAudio(this, stop)) { end(null, PhoneAudioText.FAILED); return; } // the type first, while in front
        MediaProjection projection = null;
        try {
            MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
            if (manager != null) projection = manager.getMediaProjection(result, data);
        } catch (RuntimeException refused) { /* SecurityException: no service of that type after all */ }
        if (projection == null) { KeepAlive.phoneAudio(this, null); end(null, PhoneAudioText.FAILED); return; }
        newest = projection;
        end(projection, null);
    }

    /** Hands the answer over once and goes. */
    private void end(MediaProjection projection, String why) {
        Done to = done;
        done = null;
        if (!isFinishing()) finish();
        if (to != null) to.got(projection, why);
        else PhoneAudio.release(this, projection);
    }

    @Override public void finish() {
        super.finish();
        overridePendingTransition(0, 0);
    }

    @Override protected void onDestroy() {
        super.onDestroy();
        Done to = done;
        done = null;
        if (to != null) to.got(null, PhoneAudioText.FAILED); // Android closed it before an answer: the take hears its microphone alone
    }
}

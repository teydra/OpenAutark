package live.ear;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** Starts the service from a visible page, as the app does, so that it may use the microphone right later on. */
public final class Main extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        startForegroundService(new Intent(this, Ear.class));
    }
}

// THROWAWAY: starts the recorder's service while the phone is open, and leaves.
package rig.recorder;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public final class Main extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        startForegroundService(new Intent(this, Take.class));
        getWindow().getDecorView().postDelayed(this::finish, 1500);
    }
}

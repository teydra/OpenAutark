package com.autark.probe.mic;

import android.app.Activity;
import android.content.Intent;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.os.Bundle;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import java.io.File;
import java.io.FileOutputStream;

/** Throwaway: does this emulator's microphone hear? am start -n .../.Mic --es name x --es how 1,6,web --ei seconds 8. Raw 16 kHz mono files, one RESULT line each in the log. */
public final class Mic extends Activity {
    private WebView web;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) { runOnUiThread(() -> request.grant(request.getResources())); }
            @Override public boolean onConsoleMessage(ConsoleMessage said) { Log.i("MICPROBE", said.message()); return true; }
        });
        web.loadDataWithBaseURL("https://probe.invalid/", "<!doctype html><p>mic</p>", "text/html", "utf-8", null);
        setContentView(web);
        web.postDelayed(() -> take(getIntent()), 1500);
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); take(intent); }

    private void take(Intent intent) {
        if (intent.getBooleanExtra("hold", false)) startForegroundService(new Intent(this, Hold.class));
        String name = intent.getStringExtra("name"), how = intent.getStringExtra("how");
        int seconds = intent.getIntExtra("seconds", 8);
        if (name == null || how == null) return;
        for (String one : how.split(",")) {
            if (one.equals("web")) page(name, seconds); else new Thread(() -> plain(name, Integer.parseInt(one), seconds)).start();
        }
    }

    private void plain(String name, int source, int seconds) {
        try {
            AudioRecord record = new AudioRecord(source, 16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 32000);
            record.startRecording();
            byte[] block = new byte[3200];
            long zeros = 0, count = 0;
            double sum = 0;
            int sounding = 0;
            try (FileOutputStream out = new FileOutputStream(new File(getExternalFilesDir(null), name + "-" + source + ".pcm"))) {
                for (int i = 0; i < seconds * 10; i++) {
                    int got = record.read(block, 0, block.length);
                    if (got <= 0) { Log.i("MICPROBE", "read gave " + got); break; }
                    out.write(block, 0, got);
                    double part = 0;
                    for (int k = 0; k + 1 < got; k += 2) {
                        int v = (short) ((block[k] & 255) | (block[k + 1] << 8));
                        if (v == 0) zeros++;
                        part += (double) v * v;
                        count++;
                    }
                    sum += part;
                    if (Math.sqrt(part / (got / 2)) / 32768 > 0.003) sounding++;
                }
            }
            record.stop();
            record.release();
            Log.i("MICPROBE", String.format("RESULT %s source %d: zeros %.1f%%, rms %.4f, sounding %.1f of %d s", name, source, 100.0 * zeros / Math.max(1, count), Math.sqrt(sum / Math.max(1, count)) / 32768, sounding / 10.0, seconds));
        } catch (Exception error) { Log.i("MICPROBE", "RESULT " + name + " source " + source + " FAILED " + error); }
    }

    private void page(String name, int seconds) {
        web.evaluateJavascript("(async () => { try { const s = await navigator.mediaDevices.getUserMedia({audio: true}); const c = new AudioContext(); await c.resume();"
            + "const a = c.createAnalyser(); a.fftSize = 4096; c.createMediaStreamSource(s).connect(a); const b = new Float32Array(4096); let on = 0, zero = 0, all = 0, n = 0;"
            + "const t = setInterval(() => { a.getFloatTimeDomainData(b); let q = 0; for (const v of b) { q += v * v; if (v === 0) zero++; all++; } if (Math.sqrt(q / 4096) > 0.003) on++;"
            + "if (++n >= " + seconds * 10 + ") { clearInterval(t); s.getTracks().forEach(x => x.stop()); c.close(); console.log('RESULT " + name + " web: zeros ' + (100 * zero / all).toFixed(1) + '%, sounding ' + (on / 10).toFixed(1) + ' of " + seconds + " s'); } }, 100);"
            + "} catch (e) { console.log('RESULT " + name + " web FAILED ' + e); } })()", null);
    }
}

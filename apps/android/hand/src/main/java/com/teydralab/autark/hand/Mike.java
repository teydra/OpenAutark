// Owns: one recording for the app: Android silences an app beside another one that records, but not an accessibility service.
// The sound goes straight into a pipe; the recording ends when the app closes its end or stops reading. Never: keeps a sound.
package com.teydralab.autark.hand;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioRecord;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.Parcelable;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructPollfd;
import java.io.IOException;
import java.io.OutputStream;

final class Mike {
    /** The app reads all the time; a pipe that stays full this long has nobody behind it, and the microphone goes off. */
    private static final int UNREAD_MS = 10_000;

    private Mike() { }

    static void open(Context context, Parcel in, Parcel out) {
        int source = in.readInt(), rate = in.readInt(), channels = in.readInt(), encoding = in.readInt(), bytes = in.readInt();
        AudioRecord record = null;
        ParcelFileDescriptor[] pipe = null;
        try {
            if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { out.writeInt(0); return; }
            record = new AudioRecord(source, rate, channels, encoding, Math.max(AudioRecord.getMinBufferSize(rate, channels, encoding), bytes));
            if (record.getState() == AudioRecord.STATE_INITIALIZED) record.startRecording();
            if (record.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) { record.release(); out.writeInt(0); return; }
            pipe = ParcelFileDescriptor.createPipe();
            AudioDeviceInfo device = record.getRoutedDevice();
            out.writeInt(1);
            out.writeInt(record.getAudioSessionId());
            out.writeInt(device == null ? 0 : device.getType());
            out.writeString(device == null || device.getProductName() == null ? null : device.getProductName().toString());
            pipe[0].writeToParcel(out, Parcelable.PARCELABLE_WRITE_RETURN_VALUE);
            AudioRecord mine = record;
            ParcelFileDescriptor into = pipe[1];
            new Thread(() -> run(mine, into), "hand-mic").start();
        } catch (IOException | RuntimeException refused) {
            if (record != null) record.release();
            if (pipe != null) for (ParcelFileDescriptor end : pipe) try { end.close(); } catch (IOException already) { /* closed */ }
            throw new IllegalStateException("no recording: " + refused.getClass().getSimpleName());
        }
    }

    private static void run(AudioRecord record, ParcelFileDescriptor into) {
        byte[] block = new byte[2560];
        try (OutputStream pipe = new ParcelFileDescriptor.AutoCloseOutputStream(into)) {
            for (int got; (got = record.read(block, 0, block.length)) > 0 && room(into); ) pipe.write(block, 0, got);
        } catch (IOException | ErrnoException closed) { // the app has what it wanted
        } finally {
            try { record.stop(); } catch (RuntimeException already) { /* stopped */ }
            record.release();
        }
    }

    /** Whether the pipe takes a block again in time. Android says so only from a whole page (4096 bytes) on, so write() never waits. */
    private static boolean room(ParcelFileDescriptor into) throws ErrnoException {
        StructPollfd pipe = new StructPollfd();
        pipe.fd = into.getFileDescriptor();
        pipe.events = (short) OsConstants.POLLOUT;
        return Os.poll(new StructPollfd[] { pipe }, UNREAD_MS) > 0;
    }
}

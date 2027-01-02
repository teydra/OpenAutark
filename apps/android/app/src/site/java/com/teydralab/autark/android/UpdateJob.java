// Owns: loading the website APK's update ahead (flavor site, owner 2.1.2027: updating takes too long): a few times a day, on
// Wi-Fi and with enough battery, Android starts this also while Autark is closed; a newer release is loaded and checked into
// its install session (SelfUpdate.ahead), and the next opening only installs it.
// Never: installs, shows anything, or uses mobile data.
package com.teydralab.autark.android;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

public final class UpdateJob extends JobService {
    private static final int ID = 2119;
    private static final long EVERY_MS = 6 * 60 * 60_000L;

    /** Autark is in front: from here Android looks by itself. Once planned it stays, also after a restart of the phone. */
    static void plan(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs == null || jobs.getPendingJob(ID) != null) return;
        jobs.schedule(new JobInfo.Builder(ID, new ComponentName(context, UpdateJob.class)).setPeriodic(EVERY_MS)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED).setRequiresBatteryNotLow(true).setPersisted(true).build());
    }

    @Override public boolean onStartJob(JobParameters job) {
        Context context = getApplicationContext();
        new Thread(() -> SelfUpdate.ahead(context, () -> jobFinished(job, false)), "autark-update-ahead").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters job) { SelfUpdate.stopAhead(); return true; }
}

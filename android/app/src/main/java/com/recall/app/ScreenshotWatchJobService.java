package com.recall.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.util.List;
import org.json.JSONObject;

/**
 * Battery-free background screenshot detector powered by JobInfo.TriggerContentUri.
 * Queues newly captured screenshots and re-arms itself without any foreground-service spam.
 */
public class ScreenshotWatchJobService extends JobService {
    private static final String CHANNEL_ID = "recall_auto_index";
    private static final int NOTIFICATION_ID = 42902;

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            try {
                if (RecallIntakeStore.isWatcherEnabled(this)
                    && RecallIntakeStore.isBackgroundEnabled(this)
                    && RecallIntakeStore.hasReadableMediaPermission(this)) {
                    List<JSONObject> found = RecallIntakeStore.scanMediaStoreScreenshots(this, null, 15);
                    if (!found.isEmpty()) {
                        postQuietNotification(found.size());
                    }
                }
            } catch (Exception ignored) {
            } finally {
                // Re-schedule so TriggerContentUri keeps firing for subsequent screenshots.
                if (RecallIntakeStore.isWatcherEnabled(this)
                    && RecallIntakeStore.isBackgroundEnabled(this)
                    && RecallIntakeStore.hasReadableMediaPermission(this)) {
                    RecallIntakeStore.scheduleBackgroundWatchJob(this);
                }
                jobFinished(params, false);
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    private void postQuietNotification(int newCount) {
        if (!RecallIntakeStore.hasNotificationPermission(this)) return;
        try {
            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (manager == null) return;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Auto-Index Screenshots",
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Alerts when new screenshots are queued for RECALL indexing.");
                channel.setShowBadge(true);
                manager.createNotificationChannel(channel);
            }

            Intent launch = new Intent(this, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.putExtra("recall_open_queue", true);

            int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getActivity(this, 0, launch, pendingFlags);

            String title = newCount == 1
                ? "1 new screenshot ready to index"
                : newCount + " new screenshots ready to index";

            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText("Tap to sync & AI-index into your RECALL vault.")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setAutoCancel(true)
                .setSilent(true)
                .setContentIntent(pi);

            manager.notify(NOTIFICATION_ID, builder.build());
        } catch (Exception ignored) {}
    }
}

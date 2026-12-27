package com.recall.app;

import android.Manifest;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Thread-safe persistent queue for Android Share Sheet intake and MediaStore screenshot detection.
 * Copies shared URIs immediately into app-private cache so temporary URI grants never expire,
 * and deduplicates watcher scans via MediaStore IDs + a baseline timestamp cursor.
 */
public final class RecallIntakeStore {
    private static final String PREFS_NAME = "recall_intake_prefs";
    private static final String KEY_QUEUE = "pending_intake_queue";
    private static final String KEY_SEEN_IDS = "seen_media_ids";
    private static final String KEY_WATCHER_ENABLED = "watcher_enabled";
    private static final String KEY_BACKGROUND_ENABLED = "background_enabled";
    private static final String KEY_AUTO_UPLOAD_SHARES = "auto_upload_shares";
    private static final String KEY_LAST_SCAN_SEC = "last_scan_date_added_sec";
    private static final String KEY_LAST_SCAN_AT_MS = "last_scan_at_ms";
    private static final String KEY_TOTAL_AUTO_QUEUED = "total_auto_queued";
    private static final String KEY_PERMISSION_REQUESTED = "media_permission_requested";

    private static final String SHARE_CACHE_DIR = "recall_share_queue";
    private static final int MAX_SHARE_FILES = 25;
    private static final int MAX_FILE_BYTES = 18 * 1024 * 1024;
    private static final int MAX_SEEN_IDS = 400;
    private static final int MAX_QUEUE_SIZE = 60;
    private static final int MAX_DECODE_DIMENSION = 2048;
    private static final int MIN_SCREENSHOT_BYTES = 4096;
    public static final int WATCH_JOB_ID = 42901;

    private static final Object LOCK = new Object();

    private RecallIntakeStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static String getPermissionState(Context context) {
        Context app = context.getApplicationContext();
        if (Build.VERSION.SDK_INT >= 34) {
            boolean full = ContextCompat.checkSelfPermission(app, Manifest.permission.READ_MEDIA_IMAGES)
                == PackageManager.PERMISSION_GRANTED;
            if (full) return "granted";
            boolean partial = ContextCompat.checkSelfPermission(app, "android.permission.READ_MEDIA_VISUAL_USER_SELECTED")
                == PackageManager.PERMISSION_GRANTED;
            if (partial) return "limited";
        } else if (Build.VERSION.SDK_INT == 33) {
            if (ContextCompat.checkSelfPermission(app, Manifest.permission.READ_MEDIA_IMAGES)
                == PackageManager.PERMISSION_GRANTED) {
                return "granted";
            }
        } else {
            if (ContextCompat.checkSelfPermission(app, Manifest.permission.READ_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED) {
                return "granted";
            }
        }
        boolean asked = prefs(app).getBoolean(KEY_PERMISSION_REQUESTED, false);
        return asked ? "denied" : "prompt";
    }

    public static boolean hasReadableMediaPermission(Context context) {
        String state = getPermissionState(context);
        return "granted".equals(state) || "limited".equals(state);
    }

    public static void markPermissionRequested(Context context) {
        prefs(context).edit().putBoolean(KEY_PERMISSION_REQUESTED, true).apply();
    }

    public static boolean hasNotificationPermission(Context context) {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ContextCompat.checkSelfPermission(context.getApplicationContext(), Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean isWatcherEnabled(Context context) {
        return prefs(context).getBoolean(KEY_WATCHER_ENABLED, false);
    }

    public static boolean isBackgroundEnabled(Context context) {
        return prefs(context).getBoolean(KEY_BACKGROUND_ENABLED, false);
    }

    public static boolean isAutoUploadSharesEnabled(Context context) {
        return prefs(context).getBoolean(KEY_AUTO_UPLOAD_SHARES, true);
    }

    public static void setAutoUploadSharesEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_AUTO_UPLOAD_SHARES, enabled).apply();
    }

    public static void setWatcherConfig(Context context, boolean enabled, boolean backgroundEnabled) {
        Context app = context.getApplicationContext();
        SharedPreferences p = prefs(app);
        SharedPreferences.Editor editor = p.edit()
            .putBoolean(KEY_WATCHER_ENABLED, enabled)
            .putBoolean(KEY_BACKGROUND_ENABLED, enabled && backgroundEnabled);

        // Seed baseline cursor on first enable so old historical screenshots are NOT flooded automatically.
        if (enabled && p.getLong(KEY_LAST_SCAN_SEC, 0L) == 0L) {
            long nowSec = System.currentTimeMillis() / 1000L;
            editor.putLong(KEY_LAST_SCAN_SEC, Math.max(1L, nowSec - 2L));
        }
        editor.apply();

        if (enabled && backgroundEnabled && hasReadableMediaPermission(app)) {
            scheduleBackgroundWatchJob(app);
        } else {
            cancelBackgroundWatchJob(app);
        }
    }

    public static void scheduleBackgroundWatchJob(Context context) {
        Context app = context.getApplicationContext();
        if (!hasReadableMediaPermission(app)) return;
        try {
            JobScheduler scheduler = (JobScheduler) app.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler == null) return;
            ComponentName component = new ComponentName(app, ScreenshotWatchJobService.class);
            JobInfo.Builder builder = new JobInfo.Builder(WATCH_JOB_ID, component);
            builder.addTriggerContentUri(
                new JobInfo.TriggerContentUri(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    JobInfo.TriggerContentUri.FLAG_NOTIFY_FOR_DESCENDANTS
                )
            );
            builder.setTriggerContentUpdateDelay(1500L);
            builder.setTriggerContentMaxDelay(8000L);
            scheduler.schedule(builder.build());
        } catch (Exception ignored) {}
    }

    public static void cancelBackgroundWatchJob(Context context) {
        try {
            JobScheduler scheduler = (JobScheduler) context.getApplicationContext().getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (scheduler != null) {
                scheduler.cancel(WATCH_JOB_ID);
            }
        } catch (Exception ignored) {}
    }

    /**
     * Ingests ACTION_SEND / ACTION_SEND_MULTIPLE intents supporting EXTRA_STREAM, ClipData,
     * and Android 13+ typed Parcelable getters. Copies each URI into private cache immediately.
     */
    public static List<JSONObject> ingestShareIntent(Context context, Intent intent) {
        List<JSONObject> added = new ArrayList<>();
        if (intent == null) return added;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return added;
        }

        LinkedHashSet<Uri> uris = new LinkedHashSet<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri single = getParcelableUri(intent, Intent.EXTRA_STREAM);
            if (single != null) uris.add(single);
        } else {
            ArrayList<Uri> multi = getParcelableUriList(intent, Intent.EXTRA_STREAM);
            if (multi != null) {
                for (Uri u : multi) {
                    if (u != null) uris.add(u);
                }
            }
        }

        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri clipUri = clip.getItemAt(i).getUri();
                if (clipUri != null) uris.add(clipUri);
            }
        }

        if (uris.isEmpty()) return added;

        Context app = context.getApplicationContext();
        ContentResolver resolver = app.getContentResolver();
        File shareDir = new File(app.getCacheDir(), SHARE_CACHE_DIR);
        if (!shareDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            shareDir.mkdirs();
        }

        int count = 0;
        for (Uri uri : uris) {
            if (count >= MAX_SHARE_FILES) break;
            try {
                String mime = resolver.getType(uri);
                if (mime == null || !mime.startsWith("image/")) {
                    mime = guessMimeFromUri(uri);
                }
                if (mime == null || !mime.startsWith("image/")) {
                    mime = "image/jpeg";
                }

                String displayName = resolveDisplayName(resolver, uri, mime, count);
                String id = "share_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().substring(0, 8);
                String ext = extensionForMime(mime, displayName);
                File dest = new File(shareDir, id + ext);

                long written = copyUriToFile(resolver, uri, dest);
                if (written <= 0) {
                    if (dest.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        dest.delete();
                    }
                    continue;
                }

                JSONObject item = new JSONObject();
                item.put("id", id);
                item.put("source", "share");
                item.put("displayName", displayName);
                item.put("mimeType", mime);
                item.put("size", written);
                item.put("dateAdded", System.currentTimeMillis() / 1000L);
                item.put("localPath", dest.getAbsolutePath());
                added.add(item);
                count++;
            } catch (Exception ignored) {}
        }

        if (!added.isEmpty()) {
            synchronized (LOCK) {
                JSONArray queue = loadQueueUnlocked(app);
                for (JSONObject item : added) {
                    queue.put(item);
                }
                trimQueueUnlocked(app, queue);
                saveQueueUnlocked(app, queue);
            }
        }
        return added;
    }

    /**
     * Scans MediaStore for new screenshots (incremental delta since last cursor, or explicit lookbackHours backfill).
     */
    public static List<JSONObject> scanMediaStoreScreenshots(Context context, Integer lookbackHours, int maxItems) {
        List<JSONObject> discovered = new ArrayList<>();
        Context app = context.getApplicationContext();
        if (!hasReadableMediaPermission(app)) return discovered;

        long nowSec = System.currentTimeMillis() / 1000L;
        SharedPreferences p = prefs(app);
        long lastScanSec = p.getLong(KEY_LAST_SCAN_SEC, 0L);

        boolean isBackfill = lookbackHours != null && lookbackHours > 0;
        long sinceSec;
        if (isBackfill) {
            sinceSec = Math.max(0L, nowSec - (lookbackHours * 3600L));
        } else if (lastScanSec <= 0L) {
            // Never auto-flood historical screenshots if cursor was unset.
            p.edit()
                .putLong(KEY_LAST_SCAN_SEC, Math.max(1L, nowSec - 2L))
                .putLong(KEY_LAST_SCAN_AT_MS, System.currentTimeMillis())
                .apply();
            return discovered;
        } else {
            // Small overlap to catch rows whose IS_PENDING flipped 0 slightly after DATE_ADDED.
            sinceSec = Math.max(0L, lastScanSec - 20L);
        }

        Set<String> seenIds;
        Set<String> queuedMediaIds;
        synchronized (LOCK) {
            seenIds = loadSeenIdsUnlocked(app);
            queuedMediaIds = new LinkedHashSet<>();
            JSONArray q = loadQueueUnlocked(app);
            for (int i = 0; i < q.length(); i++) {
                JSONObject o = q.optJSONObject(i);
                if (o != null && o.has("mediaId")) {
                    queuedMediaIds.add(o.optString("mediaId"));
                }
            }
        }

        List<String> projection = new ArrayList<>();
        projection.add(MediaStore.Images.Media._ID);
        projection.add(MediaStore.Images.Media.DISPLAY_NAME);
        projection.add(MediaStore.Images.Media.MIME_TYPE);
        projection.add(MediaStore.Images.Media.SIZE);
        projection.add(MediaStore.Images.Media.DATE_ADDED);
        if (Build.VERSION.SDK_INT >= 29) {
            projection.add(MediaStore.Images.Media.RELATIVE_PATH);
            projection.add(MediaStore.Images.Media.IS_PENDING);
        } else {
            projection.add(MediaStore.Images.Media.DATA);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            projection.add(MediaStore.Images.Media.IS_TRASHED);
        }

        StringBuilder selection = new StringBuilder();
        selection.append(MediaStore.Images.Media.DATE_ADDED).append(" >= ?");
        if (Build.VERSION.SDK_INT >= 29) {
            selection.append(" AND ").append(MediaStore.Images.Media.IS_PENDING).append(" = 0");
        }
        if (Build.VERSION.SDK_INT >= 30) {
            selection.append(" AND ").append(MediaStore.Images.Media.IS_TRASHED).append(" = 0");
        }
        String[] selectionArgs = new String[] { String.valueOf(sinceSec) };
        String sortOrder = MediaStore.Images.Media.DATE_ADDED + " DESC";

        long highestFinishedDateSec = lastScanSec;
        int limit = Math.max(1, Math.min(maxItems <= 0 ? 15 : maxItems, 30));

        try (Cursor cursor = app.getContentResolver().query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            projection.toArray(new String[0]),
            selection.toString(),
            selectionArgs,
            sortOrder
        )) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndex(MediaStore.Images.Media._ID);
                int nameCol = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
                int mimeCol = cursor.getColumnIndex(MediaStore.Images.Media.MIME_TYPE);
                int sizeCol = cursor.getColumnIndex(MediaStore.Images.Media.SIZE);
                int dateCol = cursor.getColumnIndex(MediaStore.Images.Media.DATE_ADDED);
                int relCol = Build.VERSION.SDK_INT >= 29
                    ? cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)
                    : -1;
                int dataCol = Build.VERSION.SDK_INT < 29
                    ? cursor.getColumnIndex(MediaStore.Images.Media.DATA)
                    : -1;

                while (cursor.moveToNext() && discovered.size() < limit) {
                    if (idCol < 0 || dateCol < 0) continue;
                    long mediaId = cursor.getLong(idCol);
                    String mediaIdStr = String.valueOf(mediaId);
                    long dateAdded = cursor.getLong(dateCol);
                    long size = sizeCol >= 0 ? cursor.getLong(sizeCol) : 0L;
                    String displayName = nameCol >= 0 ? cursor.getString(nameCol) : ("Screenshot_" + mediaId + ".png");
                    String mimeType = mimeCol >= 0 ? cursor.getString(mimeCol) : "image/png";
                    String pathHint = relCol >= 0
                        ? cursor.getString(relCol)
                        : (dataCol >= 0 ? cursor.getString(dataCol) : "");

                    if (size < MIN_SCREENSHOT_BYTES || size > MAX_FILE_BYTES) continue;
                    if (!isLikelyScreenshot(displayName, pathHint)) continue;
                    if (mimeType == null || !mimeType.startsWith("image/")) {
                        mimeType = "image/png";
                    }
                    if (dateAdded > highestFinishedDateSec) {
                        highestFinishedDateSec = dateAdded;
                    }
                    if (seenIds.contains(mediaIdStr) || queuedMediaIds.contains(mediaIdStr)) {
                        continue;
                    }

                    Uri contentUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, mediaId);
                    JSONObject item = new JSONObject();
                    item.put("id", "watch_" + mediaIdStr);
                    item.put("mediaId", mediaIdStr);
                    item.put("source", "watcher");
                    item.put("displayName", displayName != null && !displayName.isEmpty() ? displayName : ("Screenshot_" + mediaIdStr + ".png"));
                    item.put("mimeType", mimeType);
                    item.put("size", size);
                    item.put("dateAdded", dateAdded);
                    item.put("contentUri", contentUri.toString());
                    discovered.add(item);
                    seenIds.add(mediaIdStr);
                }
            }
        } catch (Exception ignored) {}

        synchronized (LOCK) {
            if (!discovered.isEmpty()) {
                JSONArray queue = loadQueueUnlocked(app);
                for (JSONObject item : discovered) {
                    queue.put(item);
                }
                trimQueueUnlocked(app, queue);
                saveQueueUnlocked(app, queue);
                saveSeenIdsUnlocked(app, seenIds);

                int prevTotal = p.getInt(KEY_TOTAL_AUTO_QUEUED, 0);
                p.edit().putInt(KEY_TOTAL_AUTO_QUEUED, prevTotal + discovered.size()).apply();
            }

            SharedPreferences.Editor editor = p.edit().putLong(KEY_LAST_SCAN_AT_MS, System.currentTimeMillis());
            if (!isBackfill && highestFinishedDateSec > lastScanSec) {
                editor.putLong(KEY_LAST_SCAN_SEC, highestFinishedDateSec);
            }
            editor.apply();
        }
        return discovered;
    }

    public static JSONArray getPendingQueuePublic(Context context) {
        Context app = context.getApplicationContext();
        JSONArray result = new JSONArray();
        synchronized (LOCK) {
            JSONArray q = loadQueueUnlocked(app);
            for (int i = 0; i < q.length(); i++) {
                JSONObject item = q.optJSONObject(i);
                if (item == null) continue;
                try {
                    JSONObject pub = new JSONObject();
                    pub.put("id", item.optString("id"));
                    pub.put("source", item.optString("source", "share"));
                    pub.put("displayName", item.optString("displayName", "screenshot.png"));
                    pub.put("mimeType", item.optString("mimeType", "image/jpeg"));
                    pub.put("size", item.optLong("size", 0L));
                    pub.put("dateAdded", item.optLong("dateAdded", 0L));
                    result.put(pub);
                } catch (Exception ignored) {}
            }
        }
        return result;
    }

    public static JSONObject readQueuedItemPayload(Context context, String id) {
        if (id == null || id.isEmpty()) return null;
        Context app = context.getApplicationContext();
        JSONObject found = null;
        synchronized (LOCK) {
            JSONArray q = loadQueueUnlocked(app);
            for (int i = 0; i < q.length(); i++) {
                JSONObject item = q.optJSONObject(i);
                if (item != null && id.equals(item.optString("id"))) {
                    found = item;
                    break;
                }
            }
        }
        if (found == null) return null;

        String localPath = found.optString("localPath", "");
        String contentUriStr = found.optString("contentUri", "");
        String mimeType = found.optString("mimeType", "image/jpeg");
        String displayName = found.optString("displayName", "screenshot.jpg");
        String source = found.optString("source", "share");

        try {
            byte[] rawBytes;
            if (!localPath.isEmpty()) {
                File f = new File(localPath);
                if (!f.exists() || !f.canRead()) return null;
                try (InputStream is = new FileInputStream(f)) {
                    rawBytes = readStreamLimited(is, MAX_FILE_BYTES);
                }
            } else if (!contentUriStr.isEmpty()) {
                Uri uri = Uri.parse(contentUriStr);
                try (InputStream is = app.getContentResolver().openInputStream(uri)) {
                    if (is == null) return null;
                    rawBytes = readStreamLimited(is, MAX_FILE_BYTES);
                }
            } else {
                return null;
            }

            if (rawBytes == null || rawBytes.length == 0) return null;

            String finalMime = mimeType;
            String finalName = displayName;
            byte[] safeBytes = maybeDownscaleForWebView(rawBytes, mimeType);
            if (safeBytes != rawBytes) {
                finalMime = "image/jpeg";
                int dot = finalName.lastIndexOf('.');
                finalName = (dot > 0 ? finalName.substring(0, dot) : finalName) + ".jpg";
            }

            JSONObject out = new JSONObject();
            out.put("id", id);
            out.put("source", source);
            out.put("name", finalName);
            out.put("mimeType", finalMime);
            out.put("size", safeBytes.length);
            out.put("base64", Base64.encodeToString(safeBytes, Base64.NO_WRAP));
            return out;
        } catch (Exception ignored) {
            return null;
        }
    }

    public static void acknowledgeQueuedItem(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            JSONArray q = loadQueueUnlocked(app);
            JSONArray kept = new JSONArray();
            for (int i = 0; i < q.length(); i++) {
                JSONObject item = q.optJSONObject(i);
                if (item == null) continue;
                if (id.equals(item.optString("id"))) {
                    deleteLocalCacheIfPresent(item);
                } else {
                    kept.put(item);
                }
            }
            saveQueueUnlocked(app, kept);
        }
    }

    public static int clearQueuedItems(Context context, String sourceFilter) {
        Context app = context.getApplicationContext();
        String filter = (sourceFilter == null || sourceFilter.isEmpty()) ? "all" : sourceFilter;
        int removed = 0;
        synchronized (LOCK) {
            JSONArray q = loadQueueUnlocked(app);
            JSONArray kept = new JSONArray();
            for (int i = 0; i < q.length(); i++) {
                JSONObject item = q.optJSONObject(i);
                if (item == null) continue;
                String src = item.optString("source", "share");
                if ("all".equals(filter) || filter.equals(src)) {
                    deleteLocalCacheIfPresent(item);
                    removed++;
                } else {
                    kept.put(item);
                }
            }
            saveQueueUnlocked(app, kept);
        }
        return removed;
    }

    public static JSONObject buildStatusJson(Context context) {
        Context app = context.getApplicationContext();
        SharedPreferences p = prefs(app);
        int sharePending = 0;
        int watcherPending = 0;
        synchronized (LOCK) {
            JSONArray q = loadQueueUnlocked(app);
            for (int i = 0; i < q.length(); i++) {
                JSONObject item = q.optJSONObject(i);
                if (item == null) continue;
                if ("watcher".equals(item.optString("source"))) {
                    watcherPending++;
                } else {
                    sharePending++;
                }
            }
        }

        JSONObject status = new JSONObject();
        try {
            status.put("supported", true);
            status.put("permissionState", getPermissionState(app));
            status.put("watcherEnabled", isWatcherEnabled(app));
            status.put("backgroundEnabled", isBackgroundEnabled(app));
            status.put("autoUploadShares", isAutoUploadSharesEnabled(app));
            status.put("notificationsGranted", hasNotificationPermission(app));
            status.put("pendingShareCount", sharePending);
            status.put("pendingWatcherCount", watcherPending);
            long lastScanAtMs = p.getLong(KEY_LAST_SCAN_AT_MS, 0L);
            if (lastScanAtMs > 0L) {
                status.put("lastScanAt", lastScanAtMs);
            } else {
                status.put("lastScanAt", JSONObject.NULL);
            }
            status.put("totalAutoQueued", p.getInt(KEY_TOTAL_AUTO_QUEUED, 0));
        } catch (Exception ignored) {}
        return status;
    }

    public static JSONArray toPublicArray(List<JSONObject> items) {
        JSONArray arr = new JSONArray();
        for (JSONObject item : items) {
            try {
                JSONObject pub = new JSONObject();
                pub.put("id", item.optString("id"));
                pub.put("source", item.optString("source", "share"));
                pub.put("displayName", item.optString("displayName", "screenshot.png"));
                pub.put("mimeType", item.optString("mimeType", "image/jpeg"));
                pub.put("size", item.optLong("size", 0L));
                pub.put("dateAdded", item.optLong("dateAdded", 0L));
                arr.put(pub);
            } catch (Exception ignored) {}
        }
        return arr;
    }

    private static boolean isLikelyScreenshot(String displayName, String pathHint) {
        String name = displayName == null ? "" : displayName.toLowerCase(Locale.ROOT);
        String path = pathHint == null ? "" : pathHint.toLowerCase(Locale.ROOT);
        if (path.contains("screenshot") || path.contains("screen_shot") || path.contains("screen capture")) {
            return true;
        }
        return name.startsWith("screenshot")
            || name.startsWith("screen_shot")
            || name.startsWith("screen-shot")
            || name.startsWith("scr_");
    }

    @SuppressWarnings("deprecation")
    private static Uri getParcelableUri(Intent intent, String key) {
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                return intent.getParcelableExtra(key, Uri.class);
            }
            return intent.getParcelableExtra(key);
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static ArrayList<Uri> getParcelableUriList(Intent intent, String key) {
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                return intent.getParcelableArrayListExtra(key, Uri.class);
            }
            return intent.getParcelableArrayListExtra(key);
        } catch (Exception e) {
            return null;
        }
    }

    private static String resolveDisplayName(ContentResolver resolver, Uri uri, String mime, int index) {
        try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) {
                    return n.trim().replaceAll("[^a-zA-Z0-9._\\- ]", "_");
                }
            }
        } catch (Exception ignored) {}
        String ext = extensionForMime(mime, "");
        return "Shared_" + System.currentTimeMillis() + "_" + index + ext;
    }

    private static String guessMimeFromUri(Uri uri) {
        String s = uri.toString().toLowerCase(Locale.ROOT);
        if (s.endsWith(".png")) return "image/png";
        if (s.endsWith(".webp")) return "image/webp";
        if (s.endsWith(".heic") || s.endsWith(".heif")) return "image/heic";
        if (s.endsWith(".gif")) return "image/gif";
        return "image/jpeg";
    }

    private static String extensionForMime(String mime, String name) {
        String lowerName = name == null ? "" : name.toLowerCase(Locale.ROOT);
        if (lowerName.endsWith(".png") || lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")
            || lowerName.endsWith(".webp") || lowerName.endsWith(".heic") || lowerName.endsWith(".gif")) {
            return lowerName.substring(lowerName.lastIndexOf('.'));
        }
        String m = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        if (m.contains("png")) return ".png";
        if (m.contains("webp")) return ".webp";
        if (m.contains("heic") || m.contains("heif")) return ".heic";
        if (m.contains("gif")) return ".gif";
        return ".jpg";
    }

    private static long copyUriToFile(ContentResolver resolver, Uri uri, File dest) {
        long total = 0L;
        try (InputStream is = resolver.openInputStream(uri);
             FileOutputStream os = new FileOutputStream(dest)) {
            if (is == null) return 0L;
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > MAX_FILE_BYTES) {
                    return 0L;
                }
                os.write(buf, 0, n);
            }
            os.flush();
            return total;
        } catch (Exception e) {
            return 0L;
        }
    }

    private static byte[] readStreamLimited(InputStream is, int maxBytes) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) return null;
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private static byte[] maybeDownscaleForWebView(byte[] raw, String mime) {
        String lower = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        if (lower.contains("gif") || lower.contains("svg") || lower.contains("heic") || lower.contains("heif")) {
            return raw;
        }
        if (raw.length <= 2 * 1024 * 1024) {
            return raw;
        }
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
            int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
            if (maxSide <= 0 || (maxSide <= MAX_DECODE_DIMENSION && raw.length <= 4 * 1024 * 1024)) {
                return raw;
            }
            int sample = 1;
            while ((maxSide / sample) > MAX_DECODE_DIMENSION * 1.5) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
            if (bmp == null) return raw;

            int w = bmp.getWidth();
            int h = bmp.getHeight();
            int curMax = Math.max(w, h);
            Bitmap scaled = bmp;
            if (curMax > MAX_DECODE_DIMENSION) {
                float ratio = (float) MAX_DECODE_DIMENSION / (float) curMax;
                scaled = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)), true);
                if (scaled != bmp) bmp.recycle();
            }
            ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 86, jpeg);
            scaled.recycle();
            byte[] encoded = jpeg.toByteArray();
            return encoded.length < raw.length ? encoded : raw;
        } catch (Throwable ignored) {
            return raw;
        }
    }

    private static void deleteLocalCacheIfPresent(JSONObject item) {
        String path = item.optString("localPath", "");
        if (!path.isEmpty()) {
            try {
                File f = new File(path);
                if (f.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            } catch (Exception ignored) {}
        }
    }

    private static JSONArray loadQueueUnlocked(Context app) {
        String raw = prefs(app).getString(KEY_QUEUE, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static void saveQueueUnlocked(Context app, JSONArray queue) {
        prefs(app).edit().putString(KEY_QUEUE, queue.toString()).apply();
    }

    private static void trimQueueUnlocked(Context app, JSONArray queue) {
        while (queue.length() > MAX_QUEUE_SIZE) {
            JSONObject oldest = queue.optJSONObject(0);
            if (oldest != null) {
                deleteLocalCacheIfPresent(oldest);
            }
            queue.remove(0);
        }
    }

    private static Set<String> loadSeenIdsUnlocked(Context app) {
        LinkedHashSet<String> set = new LinkedHashSet<>();
        String raw = prefs(app).getString(KEY_SEEN_IDS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String v = arr.optString(i, "");
                if (!v.isEmpty()) set.add(v);
            }
        } catch (Exception ignored) {}
        return set;
    }

    private static void saveSeenIdsUnlocked(Context app, Set<String> seenIds) {
        List<String> list = new ArrayList<>(seenIds);
        int start = Math.max(0, list.size() - MAX_SEEN_IDS);
        JSONArray arr = new JSONArray();
        for (int i = start; i < list.size(); i++) {
            arr.put(list.get(i));
        }
        prefs(app).edit().putString(KEY_SEEN_IDS, arr.toString()).apply();
    }
}

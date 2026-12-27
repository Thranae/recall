package com.recall.app;

import android.Manifest;
import android.content.Context;
import android.database.ContentObserver;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "RecallIntake",
    permissions = {
        @Permission(alias = "mediaImages", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(alias = "mediaSelected", strings = { "android.permission.READ_MEDIA_VISUAL_USER_SELECTED" }),
        @Permission(alias = "legacyStorage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class RecallIntakePlugin extends Plugin {
    private static WeakReference<RecallIntakePlugin> activeInstance = new WeakReference<>(null);

    private ContentObserver screenshotObserver;
    private Handler mainHandler;
    private Runnable delayedScanRunnable;
    private boolean observerRegistered = false;

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        mainHandler = new Handler(Looper.getMainLooper());
        ensureObserverIfNeeded();
    }

    public static void notifySharesQueued(JSONArray publicItems) {
        RecallIntakePlugin instance = activeInstance.get();
        if (instance == null || publicItems == null || publicItems.length() == 0) return;
        try {
            JSObject payload = new JSObject();
            payload.put("count", publicItems.length());
            payload.put("items", new JSArray(publicItems.toString()));
            instance.notifyListeners("sharesQueued", payload, true);
        } catch (Exception ignored) {}
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        ensureObserverIfNeeded();
        if (RecallIntakeStore.isWatcherEnabled(getContext())
            && RecallIntakeStore.hasReadableMediaPermission(getContext())) {
            runIncrementalScanAsync(null, 15, true);
        }
    }

    @Override
    protected void handleOnDestroy() {
        unregisterScreenshotObserver();
        if (activeInstance.get() == this) {
            activeInstance.clear();
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            JSONObject status = RecallIntakeStore.buildStatusJson(getContext());
            call.resolve(JSObject.fromJSONObject(status));
        } catch (Exception e) {
            call.reject("Failed to read intake status", e);
        }
    }

    @PluginMethod
    public void requestMediaPermission(PluginCall call) {
        Context ctx = getContext();
        RecallIntakeStore.markPermissionRequested(ctx);
        if (RecallIntakeStore.hasReadableMediaPermission(ctx)
            && "granted".equals(RecallIntakeStore.getPermissionState(ctx))) {
            resolveStatus(call);
            return;
        }
        if (Build.VERSION.SDK_INT >= 34) {
            requestPermissionForAliases(new String[] { "mediaImages", "mediaSelected" }, call, "onMediaPermissionResult");
        } else if (Build.VERSION.SDK_INT == 33) {
            requestPermissionForAlias("mediaImages", call, "onMediaPermissionResult");
        } else {
            requestPermissionForAlias("legacyStorage", call, "onMediaPermissionResult");
        }
    }

    @PermissionCallback
    private void onMediaPermissionResult(PluginCall call) {
        ensureObserverIfNeeded();
        if (RecallIntakeStore.isWatcherEnabled(getContext())
            && RecallIntakeStore.isBackgroundEnabled(getContext())
            && RecallIntakeStore.hasReadableMediaPermission(getContext())) {
            RecallIntakeStore.scheduleBackgroundWatchJob(getContext());
        }
        resolveStatus(call);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || RecallIntakeStore.hasNotificationPermission(getContext())) {
            resolveStatus(call);
            return;
        }
        requestPermissionForAlias("notifications", call, "onNotificationPermissionResult");
    }

    @PermissionCallback
    private void onNotificationPermissionResult(PluginCall call) {
        resolveStatus(call);
    }

    @PluginMethod
    public void setWatcherEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        boolean background = Boolean.TRUE.equals(call.getBoolean("background", enabled));
        RecallIntakeStore.setWatcherConfig(getContext(), enabled, background);
        if (enabled) {
            ensureObserverIfNeeded();
        } else {
            unregisterScreenshotObserver();
        }
        resolveStatus(call);
    }

    @PluginMethod
    public void setAutoUploadShares(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        RecallIntakeStore.setAutoUploadSharesEnabled(getContext(), enabled);
        resolveStatus(call);
    }

    @PluginMethod
    public void scanRecentScreenshots(PluginCall call) {
        Context ctx = getContext();
        if (!RecallIntakeStore.hasReadableMediaPermission(ctx)) {
            call.reject("Media permission is required to scan screenshots.");
            return;
        }
        Integer hours = call.getInt("hours");
        int limit = call.getInt("limit", 15);

        new Thread(() -> {
            try {
                List<JSONObject> found = RecallIntakeStore.scanMediaStoreScreenshots(ctx, hours, limit);
                JSONArray pub = RecallIntakeStore.toPublicArray(found);
                JSObject result = new JSObject();
                result.put("count", pub.length());
                result.put("items", new JSArray(pub.toString()));
                result.put("status", JSObject.fromJSONObject(RecallIntakeStore.buildStatusJson(ctx)));
                if (pub.length() > 0) {
                    JSObject eventPayload = new JSObject();
                    eventPayload.put("count", pub.length());
                    eventPayload.put("items", new JSArray(pub.toString()));
                    notifyListeners("screenshotsDetected", eventPayload, true);
                }
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Screenshot scan failed", e);
            }
        }).start();
    }

    @PluginMethod
    public void getPendingQueue(PluginCall call) {
        try {
            JSONArray arr = RecallIntakeStore.getPendingQueuePublic(getContext());
            JSObject out = new JSObject();
            out.put("items", new JSArray(arr.toString()));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Failed to read pending queue", e);
        }
    }

    @PluginMethod
    public void readQueuedItem(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.isEmpty()) {
            call.reject("Missing queued item id");
            return;
        }
        new Thread(() -> {
            try {
                JSONObject payload = RecallIntakeStore.readQueuedItemPayload(getContext(), id);
                if (payload == null) {
                    call.reject("Queued image is no longer available");
                    return;
                }
                call.resolve(JSObject.fromJSONObject(payload));
            } catch (Exception e) {
                call.reject("Failed to read queued image", e);
            }
        }).start();
    }

    @PluginMethod
    public void acknowledgeQueuedItem(PluginCall call) {
        String id = call.getString("id");
        if (id != null && !id.isEmpty()) {
            RecallIntakeStore.acknowledgeQueuedItem(getContext(), id);
        }
        resolveStatus(call);
    }

    @PluginMethod
    public void clearQueuedItems(PluginCall call) {
        String source = call.getString("source", "all");
        int removed = RecallIntakeStore.clearQueuedItems(getContext(), source);
        try {
            JSObject out = new JSObject();
            out.put("removed", removed);
            out.put("status", JSObject.fromJSONObject(RecallIntakeStore.buildStatusJson(getContext())));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("Failed to clear pending queue", e);
        }
    }

    private void resolveStatus(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(RecallIntakeStore.buildStatusJson(getContext())));
        } catch (Exception e) {
            call.reject("Failed to build intake status", e);
        }
    }

    private synchronized void ensureObserverIfNeeded() {
        Context ctx = getContext();
        if (ctx == null) return;
        boolean shouldWatch = RecallIntakeStore.isWatcherEnabled(ctx)
            && RecallIntakeStore.hasReadableMediaPermission(ctx);
        if (!shouldWatch) {
            unregisterScreenshotObserver();
            return;
        }
        if (observerRegistered) return;
        if (mainHandler == null) {
            mainHandler = new Handler(Looper.getMainLooper());
        }
        delayedScanRunnable = () -> runIncrementalScanAsync(null, 15, true);
        screenshotObserver = new ContentObserver(mainHandler) {
            @Override
            public void onChange(boolean selfChange, Uri uri) {
                if (!RecallIntakeStore.isWatcherEnabled(getContext())) return;
                // Wait briefly for Android 10+ IS_PENDING to flush from 1 -> 0 before querying.
                mainHandler.removeCallbacks(delayedScanRunnable);
                mainHandler.postDelayed(delayedScanRunnable, 1300L);
            }
        };
        try {
            ctx.getContentResolver().registerContentObserver(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                true,
                screenshotObserver
            );
            observerRegistered = true;
        } catch (Exception ignored) {}
    }

    private synchronized void unregisterScreenshotObserver() {
        if (mainHandler != null && delayedScanRunnable != null) {
            mainHandler.removeCallbacks(delayedScanRunnable);
        }
        if (observerRegistered && screenshotObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(screenshotObserver);
            } catch (Exception ignored) {}
        }
        observerRegistered = false;
    }

    private void runIncrementalScanAsync(Integer hours, int limit, boolean emitEvent) {
        Context ctx = getContext();
        if (ctx == null) return;
        new Thread(() -> {
            try {
                List<JSONObject> found = RecallIntakeStore.scanMediaStoreScreenshots(ctx, hours, limit);
                if (!found.isEmpty() && emitEvent) {
                    JSONArray pub = RecallIntakeStore.toPublicArray(found);
                    JSObject payload = new JSObject();
                    payload.put("count", pub.length());
                    payload.put("items", new JSArray(pub.toString()));
                    notifyListeners("screenshotsDetected", payload, true);
                }
            } catch (Exception ignored) {}
        }).start();
    }
}
